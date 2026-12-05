use crate::model::{RawBiliEvent, RoomInfoSnapshot, SessionSummary, now_unix_ms};
use anyhow::{Context, Result};
use chrono::{DateTime, Local, TimeZone};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const WRITER_BUF_CAPACITY: usize = 64 * 1024;
const WRITER_CHANNEL_CAPACITY: usize = 8192;
const FLUSH_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Clone, Default)]
struct RecorderPaths {
    current_path: Option<PathBuf>,
    raw_path: Option<PathBuf>,
}

enum SyncOp {
    Flush,
    FinishSession,
    Close,
}

enum RecorderCmd {
    SetRecordRaw(bool, SyncSender<()>),
    OpenOrContinue {
        info: Box<RoomInfoSnapshot>,
        now_ms: u64,
        ack: SyncSender<Result<bool>>,
    },
    RecordEvent {
        event: Box<RawBiliEvent>,
        already_sanitized: bool,
    },
    RecordRawJson(Value),
    Sync(SyncOp, SyncSender<Result<()>>),
    Shutdown,
}

/// Non-blocking, single-consumer background writer handle for isomorphic JSONL event recording
/// and optional sidecar `*_raw.jsonl` capture.
pub struct Recorder {
    enabled: bool,
    record_raw: Arc<AtomicBool>,
    paths: Arc<RwLock<RecorderPaths>>,
    tx: SyncSender<RecorderCmd>,
    join_handle: Mutex<Option<JoinHandle<()>>>,
}

#[derive(Default)]
struct RecorderInner {
    enabled: bool,
    record_raw: bool,
    output_dir: PathBuf,
    filename_pattern: String,
    paths: Arc<RwLock<RecorderPaths>>,
    current_file: Option<BufWriter<File>>,
    current_path: Option<PathBuf>,
    raw_file: Option<BufWriter<File>>,
    raw_path: Option<PathBuf>,
    current_room_id: u64,
    current_room_uname: String,
    current_live_start_time: Option<u64>,
    session_start_ms: u64,
    last_seq: u64,
    stats: SessionSummary,
    session_end_written: bool,
}

impl Recorder {
    pub fn new(
        enabled: bool,
        record_raw: bool,
        output_dir: PathBuf,
        filename_pattern: String,
    ) -> Self {
        let paths = Arc::new(RwLock::new(RecorderPaths::default()));
        let record_raw_flag = Arc::new(AtomicBool::new(record_raw));
        let (tx, rx) = mpsc::sync_channel::<RecorderCmd>(WRITER_CHANNEL_CAPACITY);

        let mut inner = RecorderInner {
            enabled,
            record_raw,
            output_dir,
            filename_pattern,
            paths: paths.clone(),
            ..Default::default()
        };

        let join_handle = thread::Builder::new()
            .name("dambo-recorder".to_string())
            .spawn(move || run_writer_loop(&mut inner, rx))
            .expect("Failed to spawn dambo-recorder writer thread");

        Self {
            enabled,
            record_raw: record_raw_flag,
            paths,
            tx,
            join_handle: Mutex::new(Some(join_handle)),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled
    }

    pub fn is_record_raw_enabled(&self) -> bool {
        self.record_raw.load(Ordering::Acquire)
    }

    pub fn set_record_raw(&self, record_raw: bool) {
        self.record_raw.store(record_raw, Ordering::Release);
        let _ = self.send_with_ack(|ack| RecorderCmd::SetRecordRaw(record_raw, ack));
    }

    /// Replace cross-platform illegal filename characters and control chars with `_`.
    pub fn sanitize_filename_part(name: &str) -> String {
        let sanitized: String = name
            .trim()
            .chars()
            .map(|c| match c {
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
                c if c.is_control() => '_',
                _ => c,
            })
            .collect();
        sanitized.trim().to_string()
    }

    /// Render the filename template using `{room_name}`, `{room_id}`, and chrono strftime placeholders.
    /// Falls back to `{room_id}` if sanitized `{room_name}` is empty.
    pub fn build_filename(
        pattern: &str,
        room_id: u64,
        room_uname: &str,
        dt: DateTime<Local>,
    ) -> String {
        let clean_name = Self::sanitize_filename_part(room_uname);
        let room_name_part = if clean_name.is_empty() {
            room_id.to_string()
        } else {
            clean_name
        };

        let replaced = pattern
            .replace("{room_name}", &room_name_part)
            .replace("{room_id}", &room_id.to_string());

        let formatted = dt.format(&replaced).to_string();
        let final_name = Self::sanitize_filename_part(&formatted);
        if final_name.is_empty() {
            format!("dambo_{}.jsonl", room_id)
        } else {
            final_name
        }
    }

    fn derive_raw_filename(main_filename: &str) -> String {
        let stem = main_filename
            .strip_suffix(".jsonl")
            .unwrap_or(main_filename);
        format!("{}_raw.jsonl", stem)
    }

    pub fn current_path(&self) -> Option<PathBuf> {
        self.paths.read().ok().and_then(|p| p.current_path.clone())
    }

    #[cfg(test)]
    pub fn current_raw_path(&self) -> Option<PathBuf> {
        self.paths.read().ok().and_then(|p| p.raw_path.clone())
    }

    fn send_with_ack<T>(
        &self,
        build_cmd: impl FnOnce(mpsc::SyncSender<T>) -> RecorderCmd,
    ) -> Result<T> {
        let (ack_tx, ack_rx) = mpsc::sync_channel(1);
        self.tx
            .send(build_cmd(ack_tx))
            .map_err(|_| anyhow::anyhow!("Recorder writer thread stopped"))?;
        ack_rx
            .recv()
            .map_err(|_| anyhow::anyhow!("Recorder writer thread dropped ack"))
    }

    /// Write `session_end` summary if an active session is open, then flush and close all writers.
    pub fn finish_session(&self) -> Result<()> {
        self.send_with_ack(|ack| RecorderCmd::Sync(SyncOp::FinishSession, ack))?
    }

    /// Flush buffered writers to disk without ending or closing the active session.
    pub fn flush(&self) -> Result<()> {
        self.send_with_ack(|ack| RecorderCmd::Sync(SyncOp::Flush, ack))?
    }

    /// Flush and close open main & raw writers without emitting `session_end`.
    pub fn close(&self) -> Result<()> {
        self.send_with_ack(|ack| RecorderCmd::Sync(SyncOp::Close, ack))?
    }

    /// Open a new recording session or continue appending the existing file when `(room_id, start_time)` matches.
    /// Returns `Ok(true)` if a new session file was opened, `Ok(false)` if continuing the existing session.
    pub fn open_or_continue_session(&self, info: &RoomInfoSnapshot, now_ms: u64) -> Result<bool> {
        self.send_with_ack(|ack| RecorderCmd::OpenOrContinue {
            info: Box::new(info.clone()),
            now_ms,
            ack,
        })?
    }

    fn enqueue_event(&self, event: RawBiliEvent, already_sanitized: bool) -> Result<()> {
        if event.kind == "combo_end" || (!self.enabled && !self.is_record_raw_enabled()) {
            return Ok(());
        }
        self.tx
            .send(RecorderCmd::RecordEvent {
                event: Box::new(event),
                already_sanitized,
            })
            .map_err(|_| anyhow::anyhow!("Recorder writer thread stopped"))
    }

    /// Queue an event to the background recorder writer (cloning & sanitizing unpaid `face` if needed).
    #[cfg(test)]
    pub fn record_event(&self, event: &RawBiliEvent) -> Result<()> {
        self.enqueue_event(event.clone(), false)
    }

    /// Queue an already-sanitized owned event to the background writer without re-cloning or re-sanitizing.
    pub fn record_sanitized_event(&self, event: RawBiliEvent) -> Result<()> {
        self.enqueue_event(event, true)
    }

    /// Queue an enriched Bilibili raw packet JSON value to `*_raw.jsonl` when `record_raw == true`.
    #[cfg(test)]
    pub fn record_raw_json(&self, enriched_val: &Value) -> Result<()> {
        if !self.is_record_raw_enabled() {
            return Ok(());
        }
        self.record_raw_value(enriched_val.clone())
    }

    /// Move an owned enriched Bilibili raw packet JSON value into the background writer without cloning.
    pub fn record_raw_value(&self, enriched_val: Value) -> Result<()> {
        if !self.is_record_raw_enabled() {
            return Ok(());
        }
        self.tx
            .send(RecorderCmd::RecordRawJson(enriched_val))
            .map_err(|_| anyhow::anyhow!("Recorder writer thread stopped"))
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        let _ = self.tx.send(RecorderCmd::Shutdown);
        if let Ok(mut guard) = self.join_handle.lock()
            && let Some(handle) = guard.take()
        {
            let _ = handle.join();
        }
    }
}

fn mark_dirty_or_flush(
    inner: &mut RecorderInner,
    dirty: &mut bool,
    last_flush: &mut Instant,
    err_ctx: &str,
) {
    if !*dirty {
        *dirty = true;
        *last_flush = Instant::now();
    } else if last_flush.elapsed() >= FLUSH_INTERVAL {
        if let Err(e) = inner.flush_writers() {
            log::error!("{}: {}", err_ctx, e);
        }
        *dirty = false;
        *last_flush = Instant::now();
    }
}

fn run_writer_loop(inner: &mut RecorderInner, rx: mpsc::Receiver<RecorderCmd>) {
    let mut dirty = false;
    let mut last_flush = Instant::now();

    loop {
        let cmd = if dirty {
            let wait = FLUSH_INTERVAL.saturating_sub(last_flush.elapsed());
            match rx.recv_timeout(wait) {
                Ok(cmd) => cmd,
                Err(RecvTimeoutError::Timeout) => {
                    if let Err(e) = inner.flush_writers() {
                        log::error!("Recorder batch flush failed: {}", e);
                    }
                    dirty = false;
                    last_flush = Instant::now();
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        } else {
            let Ok(cmd) = rx.recv() else {
                break;
            };
            cmd
        };

        match cmd {
            RecorderCmd::SetRecordRaw(enabled, ack) => {
                inner.set_record_raw(enabled);
                let _ = ack.send(());
            }
            RecorderCmd::OpenOrContinue { info, now_ms, ack } => {
                let res = inner.open_or_continue_session(&info, now_ms);
                if res.is_ok() {
                    let _ = inner.flush_writers();
                }
                dirty = false;
                last_flush = Instant::now();
                let _ = ack.send(res);
            }
            RecorderCmd::RecordEvent {
                event,
                already_sanitized,
            } => match inner.record_event_owned(*event, already_sanitized) {
                Ok(true) => {
                    if let Err(e) = inner.flush_writers() {
                        log::error!("Recorder immediate flush failed: {}", e);
                    }
                    dirty = false;
                    last_flush = Instant::now();
                }
                Ok(false) if inner.current_file.is_some() => mark_dirty_or_flush(
                    inner,
                    &mut dirty,
                    &mut last_flush,
                    "Recorder periodic flush failed",
                ),
                Ok(false) => {}
                Err(e) => log::error!("Recorder write failed: {}", e),
            },
            RecorderCmd::RecordRawJson(val) => {
                if let Err(e) = inner.record_raw_json(&val) {
                    log::error!("Raw packet capture write failed: {}", e);
                } else if inner.raw_file.is_some() {
                    mark_dirty_or_flush(
                        inner,
                        &mut dirty,
                        &mut last_flush,
                        "Recorder raw periodic flush failed",
                    );
                }
            }
            RecorderCmd::Sync(op, ack) => {
                let res = match op {
                    SyncOp::Flush => inner.flush_writers(),
                    SyncOp::FinishSession => inner.finish_session(),
                    SyncOp::Close => inner.close_writers(),
                };
                dirty = false;
                last_flush = Instant::now();
                let _ = ack.send(res);
            }
            RecorderCmd::Shutdown => {
                let _ = inner.finish_session();
                break;
            }
        }
    }
}

impl RecorderInner {
    fn sync_paths(&self) {
        if let Ok(mut guard) = self.paths.write() {
            guard.current_path = self.current_path.clone();
            guard.raw_path = self.raw_path.clone();
        }
    }

    fn set_record_raw(&mut self, record_raw: bool) {
        self.record_raw = record_raw;
        if !record_raw {
            if let Some(mut raw_writer) = self.raw_file.take() {
                let _ = raw_writer.flush();
            }
            self.raw_path = None;
            self.sync_paths();
        }
    }

    fn flush_writers(&mut self) -> Result<()> {
        if let Some(w) = &mut self.current_file {
            w.flush().context("Failed to flush JSONL recording file")?;
        }
        if let Some(w) = &mut self.raw_file {
            w.flush()
                .context("Failed to flush raw JSONL recording file")?;
        }
        Ok(())
    }

    fn finish_session(&mut self) -> Result<()> {
        if self.current_file.is_some() && !self.session_end_written {
            self.write_session_end(now_unix_ms())?;
        }
        self.close_writers()
    }

    fn close_writers(&mut self) -> Result<()> {
        self.flush_writers()?;
        self.current_file = None;
        self.current_path = None;
        self.raw_file = None;
        self.raw_path = None;
        self.sync_paths();
        Ok(())
    }

    fn write_jsonl_line<T: serde::Serialize + ?Sized>(
        writer: &mut BufWriter<File>,
        val: &T,
        label: &str,
    ) -> Result<()> {
        serde_json::to_writer(&mut *writer, val)
            .with_context(|| format!("Failed to serialize {label}"))?;
        writer
            .write_all(b"\n")
            .with_context(|| format!("Failed to write {label} newline"))
    }

    fn write_event_line(
        &mut self,
        event: &mut RawBiliEvent,
        already_sanitized: bool,
    ) -> Result<()> {
        let Some(writer) = self.current_file.as_mut() else {
            return Ok(());
        };
        if !already_sanitized {
            *event = event.sanitized_for_standard_stream();
        }
        event.offset_ms = event.timestamp.saturating_sub(self.session_start_ms);
        Self::write_jsonl_line(writer, event, "RawBiliEvent to JSONL")
    }

    fn write_session_end(&mut self, ts_ms: u64) -> Result<()> {
        if self.current_file.is_none() || self.session_end_written {
            return Ok(());
        }
        let mut summary_ev = RawBiliEvent {
            seq: self.last_seq.saturating_add(1),
            timestamp: ts_ms,
            room_id: self.current_room_id,
            room_uname: self.current_room_uname.clone(),
            kind: "session_end".to_string(),
            content: "场次结束汇总".to_string(),
            summary: Some(self.stats.clone()),
            raw_cmd: "SESSION_END".to_string(),
            ..Default::default()
        };
        self.write_event_line(&mut summary_ev, true)?;
        self.flush_writers()?;
        self.session_end_written = true;
        Ok(())
    }

    fn open_raw_sidecar_for_main(&mut self, main_path: &Path) -> Result<PathBuf> {
        let stem_name = main_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("dambo.jsonl");
        self.open_raw_file_with_name(&Recorder::derive_raw_filename(stem_name))
    }

    fn reset_session_counters(&mut self) {
        self.stats = SessionSummary::default();
        self.last_seq = 0;
        self.session_end_written = false;
    }

    fn open_or_continue_session(&mut self, info: &RoomInfoSnapshot, now_ms: u64) -> Result<bool> {
        let same_session = (self.current_file.is_some() || self.raw_file.is_some())
            && self.current_room_id == info.room_id
            && ((info.live_status == 1
                && info.start_time.is_some()
                && self.current_live_start_time == info.start_time)
                || (info.live_status != 1 && self.current_live_start_time.is_none()));

        if same_session {
            if !info.uname.is_empty() {
                self.current_room_uname = info.uname.clone();
            }
            return Ok(false);
        }

        self.finish_session()?;
        self.reset_session_counters();
        self.current_room_id = info.room_id;
        self.current_room_uname = info.uname.clone();
        self.current_live_start_time = (info.live_status == 1).then_some(info.start_time).flatten();

        if info.room_id == 0 || (!self.enabled && !self.record_raw) {
            return Ok(false);
        }

        self.session_start_ms = match (info.live_status, info.start_time) {
            (1, Some(st)) if st > 0 => st.saturating_mul(1000),
            _ => now_ms,
        };

        let anchor_ms = self.session_start_ms;
        if self.enabled {
            let main_path = self.open_new_main_file(info.room_id, &info.uname, anchor_ms)?;
            let mut room_info_ev = info.to_raw_event(now_ms);
            self.write_event_line(&mut room_info_ev, true)?;
            if self.record_raw {
                self.open_raw_sidecar_for_main(&main_path)?;
            }
        } else if self.record_raw {
            self.open_new_raw_file(info.room_id, &info.uname, anchor_ms)?;
        }

        Ok(true)
    }

    fn resolve_event_room(&mut self, event: &RawBiliEvent) -> (u64, String) {
        if event.room_id > 0 {
            self.current_room_id = event.room_id;
        }
        if !event.room_uname.is_empty() {
            self.current_room_uname = event.room_uname.clone();
        }
        (self.current_room_id, self.current_room_uname.clone())
    }

    /// Returns `Ok(true)` if an immediate flush occurred/should occur (rotation or `preparing`).
    fn record_event_owned(
        &mut self,
        mut event: RawBiliEvent,
        already_sanitized: bool,
    ) -> Result<bool> {
        if event.kind == "combo_end" || (!self.enabled && event.kind != "room_info") {
            return Ok(false);
        }

        let ts = if event.timestamp > 0 {
            event.timestamp
        } else {
            now_unix_ms()
        };

        if event.kind == "room_info" {
            let snap = crate::model::room_info_snapshot_from_event(
                &event,
                self.current_room_id,
                &self.current_room_uname,
            );
            self.open_or_continue_session(&snap, ts)?;
            return Ok(true);
        }

        let mut rotated = false;
        if event.kind == "live"
            && (self.current_file.is_none() || self.current_live_start_time.is_none())
        {
            self.finish_session()?;
            self.reset_session_counters();
            let (room_id, room_uname) = self.resolve_event_room(&event);
            let start_sec = event.start_time.filter(|&s| s > 0).unwrap_or(ts / 1000);
            self.current_live_start_time = Some(start_sec);
            self.session_start_ms = if event.start_time.is_some_and(|s| s > 0) {
                start_sec.saturating_mul(1000)
            } else {
                ts
            };
            let main_path = self.open_new_main_file(room_id, &room_uname, self.session_start_ms)?;
            if self.record_raw && self.raw_file.is_none() {
                self.open_raw_sidecar_for_main(&main_path)?;
            }
            rotated = true;
        } else if self.current_file.is_none() {
            let (room_id, room_uname) = self.resolve_event_room(&event);
            self.session_start_ms = ts;
            self.session_end_written = false;
            self.open_new_main_file(room_id, &room_uname, ts)?;
            rotated = true;
        }

        event.timestamp = ts;
        self.write_event_line(&mut event, already_sanitized)?;

        self.last_seq = self.last_seq.max(event.seq);
        let mut is_critical = rotated;
        match event.kind.as_str() {
            "chat" => self.stats.chat_count = self.stats.chat_count.saturating_add(1),
            "like" => self.stats.like_count = self.stats.like_count.saturating_add(1),
            "guard" => self.stats.guard_count = self.stats.guard_count.saturating_add(1),
            "enter" => self.stats.enter_count = self.stats.enter_count.saturating_add(1),
            "follow" | "special_follow" | "mutual_follow" => {
                self.stats.follow_count = self.stats.follow_count.saturating_add(1);
            }
            "share" => self.stats.share_count = self.stats.share_count.saturating_add(1),
            "gift" => {
                self.stats.gift_total_coin = self.stats.gift_total_coin.saturating_add(event.price);
            }
            "superchat" | "super_chat" => {
                self.stats.superchat_total_coin =
                    self.stats.superchat_total_coin.saturating_add(event.price);
            }
            "preparing" => {
                self.write_session_end(ts)?;
                is_critical = true;
            }
            _ => {}
        }

        Ok(is_critical)
    }

    fn record_raw_json(&mut self, enriched_val: &Value) -> Result<()> {
        if !self.record_raw {
            return Ok(());
        }

        if self.raw_file.is_none() {
            if let Some(main_path) = self.current_path.clone() {
                self.open_raw_sidecar_for_main(&main_path)?;
            } else {
                let ts = if self.session_start_ms > 0 {
                    self.session_start_ms
                } else {
                    now_unix_ms()
                };
                let room_id = self.current_room_id;
                let room_uname = self.current_room_uname.clone();
                self.open_new_raw_file(room_id, &room_uname, ts)?;
            }
        }

        if let Some(writer) = self.raw_file.as_mut() {
            Self::write_jsonl_line(writer, enriched_val, "raw Bilibili JSON")?;
        }
        Ok(())
    }

    fn build_filename_for_ts(&self, room_id: u64, room_uname: &str, timestamp_ms: u64) -> String {
        let dt = Local
            .timestamp_millis_opt(timestamp_ms as i64)
            .single()
            .unwrap_or_else(Local::now);
        Recorder::build_filename(&self.filename_pattern, room_id, room_uname, dt)
    }

    fn open_jsonl_writer(
        output_dir: &Path,
        filename: &str,
        file_label: &str,
    ) -> Result<(BufWriter<File>, PathBuf)> {
        fs::create_dir_all(output_dir)
            .with_context(|| format!("Failed to create recording dir {:?}", output_dir))?;
        let target_path = Self::unique_path(output_dir, filename);
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&target_path)
            .with_context(|| format!("Failed to open {} {:?}", file_label, target_path))?;
        Ok((
            BufWriter::with_capacity(WRITER_BUF_CAPACITY, file),
            target_path,
        ))
    }

    fn open_new_main_file(
        &mut self,
        room_id: u64,
        room_uname: &str,
        timestamp_ms: u64,
    ) -> Result<PathBuf> {
        let filename = self.build_filename_for_ts(room_id, room_uname, timestamp_ms);
        let (writer, target_path) =
            Self::open_jsonl_writer(&self.output_dir, &filename, "JSONL file")?;

        self.current_file = Some(writer);
        self.current_path = Some(target_path.clone());
        self.sync_paths();
        log::info!("📼 Recording JSONL to {:?}", target_path);
        Ok(target_path)
    }

    fn open_new_raw_file(
        &mut self,
        room_id: u64,
        room_uname: &str,
        timestamp_ms: u64,
    ) -> Result<PathBuf> {
        let base_filename = self.build_filename_for_ts(room_id, room_uname, timestamp_ms);
        self.open_raw_file_with_name(&Recorder::derive_raw_filename(&base_filename))
    }

    fn open_raw_file_with_name(&mut self, raw_filename: &str) -> Result<PathBuf> {
        let (writer, target_path) =
            Self::open_jsonl_writer(&self.output_dir, raw_filename, "raw JSONL file")?;
        self.raw_file = Some(writer);
        self.raw_path = Some(target_path.clone());
        self.sync_paths();
        log::info!("📦 Recording raw packets to {:?}", target_path);
        Ok(target_path)
    }

    fn unique_path(dir: &Path, filename: &str) -> PathBuf {
        let candidate = dir.join(filename);
        if !candidate.exists() {
            return candidate;
        }

        let path = Path::new(filename);
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("dambo");
        let ext = path.extension().and_then(|e| e.to_str());

        (1..10000)
            .map(|idx| match ext {
                Some(e) => dir.join(format!("{stem}_{idx}.{e}")),
                None => dir.join(format!("{stem}_{idx}")),
            })
            .find(|p| !p.exists())
            .unwrap_or(candidate)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;
    use serde_json::json;

    fn sample_event(
        seq: u64,
        kind: &str,
        timestamp: u64,
        room_id: u64,
        room_uname: &str,
    ) -> RawBiliEvent {
        RawBiliEvent {
            seq,
            timestamp,
            room_id,
            room_uname: room_uname.to_string(),
            kind: kind.to_string(),
            uid: 1001,
            uname: "观众A".to_string(),
            content: format!("content_{kind}"),
            raw_cmd: kind.to_uppercase(),
            ..Default::default()
        }
    }

    fn sample_room_info(
        room_id: u64,
        uname: &str,
        live_status: u8,
        start_time: Option<u64>,
    ) -> RoomInfoSnapshot {
        RoomInfoSnapshot {
            room_id,
            short_id: 0,
            uid: 888,
            uname: uname.to_string(),
            title: "测试直播间".to_string(),
            area_name: "虚拟日常".to_string(),
            parent_area_name: "虚拟主播".to_string(),
            live_status,
            start_time,
        }
    }

    #[test]
    fn test_sanitize_filename_and_fallback() {
        assert_eq!(
            Recorder::sanitize_filename_part("  主/播\\A:*?\"<>|\x07B  "),
            "主_播_A________B"
        );
        let dt = Local.timestamp_millis_opt(1763280000000).single().unwrap();
        assert_eq!(
            Recorder::build_filename(
                "dambo_{room_name}_{room_id}.jsonl",
                21452505,
                "主播:A/B",
                dt
            ),
            "dambo_主播_A_B_21452505.jsonl"
        );
        assert_eq!(
            Recorder::build_filename("dambo_{room_name}.jsonl", 21452505, "   ", dt),
            "dambo_21452505.jsonl"
        );
    }

    #[test]
    fn test_live_session_anchor_reconnect_continuity_and_summary() {
        let dir = TempDirGuard::new("recorder_continuity");
        let rec = Recorder::new(
            true,
            false,
            dir.to_path_buf(),
            "dambo_{room_name}_%Y%m%d_%H%M%S.jsonl".to_string(),
        );

        let info = sample_room_info(21465419, "主播A", 1, Some(1_763_280_000));
        // Joined mid-stream 5s after start_time; reconnect with same (room_id, start_time) continues file.
        assert!(
            rec.open_or_continue_session(&info, 1_763_280_005_000)
                .unwrap()
        );
        let path1 = rec.current_path().unwrap();
        assert!(
            !rec.open_or_continue_session(&info, 1_763_280_010_000)
                .unwrap()
        );
        assert_eq!(rec.current_path().unwrap(), path1);

        // (seq, kind, ts_ms, price, face_tag, raw_cmd_override, keep_face)
        type EventCase<'a> = (u64, &'a str, u64, u64, &'a str, Option<&'a str>, bool);
        let events: &[EventCase<'_>] = &[
            (
                1,
                "chat",
                1_763_280_012_000,
                0,
                "chat",
                Some("DANMU_MSG"),
                false,
            ),
            (2, "like", 1_763_280_013_000, 0, "like", None, false),
            (3, "gift", 1_763_280_014_000, 5000, "gift_paid", None, true),
            (4, "gift", 1_763_280_014_500, 0, "gift_free", None, false),
            (5, "superchat", 1_763_280_015_000, 30000, "sc", None, true),
            (6, "guard", 1_763_280_016_000, 168000, "guard", None, true),
            (7, "enter", 1_763_280_016_500, 0, "enter", None, false),
            (8, "follow", 1_763_280_017_000, 0, "follow", None, false),
            (
                9,
                "special_follow",
                1_763_280_017_500,
                0,
                "special_follow",
                None,
                false,
            ),
            (
                10,
                "mutual_follow",
                1_763_280_018_000,
                0,
                "mutual_follow",
                None,
                false,
            ),
            (11, "share", 1_763_280_018_500, 0, "share", None, false),
        ];
        for &(seq, kind, ts, price, face_tag, raw_cmd, _) in events {
            let mut ev = sample_event(seq, kind, ts, 21465419, "主播A");
            ev.price = price;
            ev.face = Some(format!("https://i0.hdslb.com/bfs/face/{face_tag}.jpg"));
            if let Some(cmd) = raw_cmd {
                ev.raw_cmd = cmd.to_string();
            }
            rec.record_event(&ev).unwrap();
        }

        // Preparing triggers immediate session_end flush
        rec.record_event(&sample_event(
            12,
            "preparing",
            1_763_280_020_000,
            21465419,
            "主播A",
        ))
        .unwrap();
        rec.finish_session().unwrap();

        let content = fs::read_to_string(&path1).unwrap();
        let lines: Vec<&str> = content.lines().collect();
        assert_eq!(lines.len(), 14);

        let line0: RawBiliEvent = serde_json::from_str(lines[0]).unwrap();
        assert_eq!(
            (
                line0.kind.as_str(),
                line0.seq,
                line0.offset_ms,
                line0.start_time
            ),
            ("room_info", 0, 5000, Some(1_763_280_000))
        );
        let line1: RawBiliEvent = serde_json::from_str(lines[1]).unwrap();
        assert_eq!(
            (line1.kind.as_str(), line1.seq, line1.offset_ms),
            ("chat", 1, 12000)
        );

        // Verify face retention: ONLY paid gift, superchat, and guard preserve `face`
        for (i, &(_, _, _, _, face_tag, _, keep_face)) in events.iter().enumerate() {
            let line = lines[i + 1];
            if keep_face {
                assert!(line.contains(&format!(
                    "\"face\":\"https://i0.hdslb.com/bfs/face/{face_tag}.jpg\""
                )));
            } else {
                assert!(
                    !line.contains("\"face\""),
                    "unexpected face on line {}: {line}",
                    i + 1
                );
            }
        }

        let end_ev: RawBiliEvent = serde_json::from_str(lines[13]).unwrap();
        assert_eq!((end_ev.kind.as_str(), end_ev.seq), ("session_end", 13));
        let s = end_ev.summary.unwrap();
        assert_eq!(
            (
                s.chat_count,
                s.like_count,
                s.guard_count,
                s.gift_total_coin,
                s.superchat_total_coin,
                s.enter_count,
                s.follow_count,
                s.share_count
            ),
            (1, 1, 1, 5000, 30000, 1, 3, 1)
        );

        assert!(rec.current_raw_path().is_none());
        assert_eq!(fs::read_dir(&*dir).unwrap().count(), 1);
    }

    #[test]
    fn test_live_signal_rotation_and_independent_record_raw() {
        let dir = TempDirGuard::new("recorder_raw_sidecar");
        let rec = Recorder::new(
            false,
            true,
            dir.to_path_buf(),
            "dambo_{room_name}_%Y%m%d_%H%M%S.jsonl".to_string(),
        );

        let info = sample_room_info(21452505, "主播B", 0, None);
        assert!(
            rec.open_or_continue_session(&info, 1_763_280_000_000)
                .unwrap()
        );
        assert!(rec.current_path().is_none());
        let raw_path = rec.current_raw_path().unwrap();

        rec.record_raw_json(&json!({"cmd": "ONLINE_RANK_COUNT", "data": {"count": 10}}))
            .unwrap();
        rec.finish_session().unwrap();
        assert!(
            fs::read_to_string(&raw_path)
                .unwrap()
                .contains("ONLINE_RANK_COUNT")
        );
    }

    #[test]
    fn test_batched_background_flush_and_sanitized_passthrough() {
        let dir = TempDirGuard::new("recorder_batch_flush");
        let rec = Recorder::new(
            true,
            true,
            dir.to_path_buf(),
            "dambo_{room_name}.jsonl".to_string(),
        );

        let info = sample_room_info(778899, "批处理主播", 1, Some(1_763_280_000));
        assert!(
            rec.open_or_continue_session(&info, 1_763_280_001_000)
                .unwrap()
        );
        let path = rec.current_path().unwrap();
        let raw_path = rec.current_raw_path().unwrap();

        let sanitized = sample_event(1, "chat", 1_763_280_002_000, 778899, "批处理主播")
            .sanitized_for_standard_stream();
        rec.record_sanitized_event(sanitized).unwrap();
        rec.record_raw_value(json!({"cmd": "DANMU_MSG", "seq": 1}))
            .unwrap();

        // Wait past the 250ms background batch interval so data flushes without calling finish_session()
        thread::sleep(Duration::from_millis(380));
        assert_eq!(fs::read_to_string(&path).unwrap().lines().count(), 2);
        assert!(fs::read_to_string(&raw_path).unwrap().contains("DANMU_MSG"));

        drop(rec);
        let end_content = fs::read_to_string(&path).unwrap();
        assert_eq!(end_content.lines().count(), 3);
        assert!(end_content.lines().last().unwrap().contains("session_end"));
    }

    #[test]
    fn test_disabled_recorder_creates_no_files() {
        let dir = TempDirGuard::new("recorder_disabled");
        let out = dir.join("out");
        let rec = Recorder::new(
            false,
            false,
            out.clone(),
            "dambo_{room_name}.jsonl".to_string(),
        );
        let info = sample_room_info(123, "主播", 1, Some(1000));
        assert!(!rec.open_or_continue_session(&info, 1000).unwrap());
        rec.record_event(&sample_event(1, "live", 2000, 123, "主播"))
            .unwrap();
        rec.flush().unwrap();
        assert!(!out.exists());
    }
}
