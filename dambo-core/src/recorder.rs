use crate::model::{RawBiliEvent, RoomInfoSnapshot, SessionSummary, now_unix_ms};
use anyhow::{Context, Result};
use chrono::{DateTime, Local, TimeZone};
use serde_json::Value;
use std::{
    collections::VecDeque,
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, BufWriter, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Condvar, Mutex, MutexGuard,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::Duration,
};

const WRITER_BUF_CAPACITY: usize = 64 * 1024;
const FLUSH_INTERVAL: Duration = Duration::from_millis(250);

pub struct Recorder {
    enabled: bool,
    record_raw: Arc<AtomicBool>,
    inner: Arc<Mutex<RecorderInner>>,
    stop_signal: Arc<(Mutex<bool>, Condvar)>,
    flusher: Mutex<Option<JoinHandle<()>>>,
}

#[derive(Default)]
struct RecorderInner {
    enabled: bool,
    record_raw: bool,
    dirty: bool,
    output_dir: PathBuf,
    filename_pattern: String,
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
        let inner = Arc::new(Mutex::new(RecorderInner {
            enabled,
            record_raw,
            output_dir,
            filename_pattern,
            ..Default::default()
        }));
        let stop_signal = Arc::new((Mutex::new(false), Condvar::new()));
        let (f_inner, f_stop) = (inner.clone(), stop_signal.clone());
        let flusher = thread::Builder::new()
            .name("dambo-recorder-flush".into())
            .spawn(move || {
                let (lock, cv) = &*f_stop;
                let mut stopped = lock.lock().unwrap_or_else(|e| e.into_inner());
                while !*stopped {
                    stopped = cv
                        .wait_timeout(stopped, FLUSH_INTERVAL)
                        .unwrap_or_else(|e| e.into_inner())
                        .0;
                    if let Ok(mut st) = f_inner.lock()
                        && st.dirty
                        && let Err(e) = st.flush_writers()
                    {
                        log::error!("Recorder periodic flush failed: {e}");
                    }
                }
            })
            .ok();
        Self {
            enabled,
            record_raw: Arc::new(AtomicBool::new(record_raw)),
            inner,
            stop_signal,
            flusher: Mutex::new(flusher),
        }
    }

    fn lock(&self) -> MutexGuard<'_, RecorderInner> {
        self.inner.lock().expect("Recorder poisoned")
    }
    pub fn is_enabled(&self) -> bool {
        self.enabled
    }
    pub fn is_record_raw_enabled(&self) -> bool {
        self.record_raw.load(Ordering::Acquire)
    }

    pub fn set_record_raw(&self, record_raw: bool) {
        self.record_raw.store(record_raw, Ordering::Release);
        if let Ok(mut g) = self.inner.lock() {
            g.record_raw = record_raw;
            if !record_raw {
                if let Some(mut w) = g.raw_file.take() {
                    let _ = w.flush();
                }
                g.raw_path = None;
            }
        }
    }

    pub fn sanitize_filename_part(name: &str) -> String {
        let bad = |c: char| {
            matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()
        };
        name.trim()
            .chars()
            .map(|c| if bad(c) { '_' } else { c })
            .collect::<String>()
            .trim()
            .into()
    }

    pub fn build_filename(pattern: &str, room_id: u64, uname: &str, dt: DateTime<Local>) -> String {
        let clean = Self::sanitize_filename_part(uname);
        let name_part = if clean.is_empty() {
            room_id.to_string()
        } else {
            clean
        };
        let rep = pattern
            .replace("{room_name}", &name_part)
            .replace("{room_id}", &room_id.to_string());
        let out = Self::sanitize_filename_part(&dt.format(&rep).to_string());
        if out.is_empty() {
            format!("dambo_{room_id}.jsonl")
        } else {
            out
        }
    }

    fn derive_raw(name: &str) -> String {
        format!("{}_raw.jsonl", name.strip_suffix(".jsonl").unwrap_or(name))
    }

    pub fn current_path(&self) -> Option<PathBuf> {
        self.inner.lock().ok().and_then(|g| g.current_path.clone())
    }
    #[cfg(test)]
    pub fn current_raw_path(&self) -> Option<PathBuf> {
        self.inner.lock().ok().and_then(|g| g.raw_path.clone())
    }

    pub fn read_current_session_events(
        &self,
        max_non_paid: usize,
    ) -> Option<(SessionSummary, Vec<RawBiliEvent>)> {
        let _ = self.flush();
        let file = File::open(self.current_path()?).ok()?;
        let (mut summary, mut paid) = (SessionSummary::default(), Vec::new());
        let mut tail = VecDeque::with_capacity(max_non_paid.min(2048));
        for line in BufReader::new(file).lines().map_while(Result::ok) {
            let Ok(ev) = serde_json::from_str::<RawBiliEvent>(line.trim()) else {
                continue;
            };
            if matches!(ev.kind.as_str(), "room_info" | "session_end") {
                continue;
            }
            accumulate_session_summary(&mut summary, &ev.kind, ev.price);
            if matches!(
                ev.kind.as_str(),
                "superchat" | "super_chat" | "guard" | "gift"
            ) {
                paid.push(ev);
            } else if max_non_paid > 0 {
                if tail.len() >= max_non_paid {
                    tail.pop_front();
                }
                tail.push_back(ev);
            }
        }
        paid.extend(tail);
        paid.sort_by_key(|ev| (ev.timestamp, ev.seq));
        Some((summary, paid))
    }

    pub fn finish_session(&self) -> Result<()> {
        self.lock().finish_session()
    }
    pub fn flush(&self) -> Result<()> {
        self.lock().flush_writers()
    }
    pub fn close(&self) -> Result<()> {
        self.lock().close_writers()
    }

    pub fn open_or_continue_session(&self, info: &RoomInfoSnapshot, now_ms: u64) -> Result<bool> {
        let mut g = self.lock();
        let res = g.open_or_continue_session(info, now_ms);
        if res.is_ok() {
            let _ = g.flush_writers();
        }
        res
    }

    fn record_impl(&self, event: RawBiliEvent, sanitized: bool) -> Result<()> {
        if event.kind == "combo_end" || (!self.enabled && !self.is_record_raw_enabled()) {
            return Ok(());
        }
        let mut g = self.lock();
        if g.record_event_owned(event, sanitized)? {
            g.flush_writers()?;
        } else if g.current_file.is_some() {
            g.dirty = true;
        }
        Ok(())
    }

    #[cfg(test)]
    pub fn record_event(&self, event: &RawBiliEvent) -> Result<()> {
        self.record_impl(event.clone(), false)
    }
    pub fn record_sanitized_event(&self, event: RawBiliEvent) -> Result<()> {
        self.record_impl(event, true)
    }
    #[cfg(test)]
    pub fn record_raw_json(&self, val: &Value) -> Result<()> {
        self.record_raw_value(val.clone())
    }

    pub fn record_raw_value(&self, val: Value) -> Result<()> {
        if !self.is_record_raw_enabled() {
            return Ok(());
        }
        let mut g = self.lock();
        g.record_raw_json(&val)?;
        if g.raw_file.is_some() {
            g.dirty = true;
        }
        Ok(())
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        let (lock, cv) = &*self.stop_signal;
        if let Ok(mut stopped) = lock.lock() {
            *stopped = true;
            cv.notify_all();
        }
        if let Ok(mut g) = self.flusher.lock()
            && let Some(h) = g.take()
        {
            let _ = h.join();
        }
        if let Ok(mut g) = self.inner.lock() {
            let _ = g.finish_session();
        }
    }
}

impl RecorderInner {
    fn flush_writers(&mut self) -> Result<()> {
        if let Some(w) = &mut self.current_file {
            w.flush().context("Flush JSONL recording file")?;
        }
        if let Some(w) = &mut self.raw_file {
            w.flush().context("Flush raw JSONL recording file")?;
        }
        self.dirty = false;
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
        Ok(())
    }

    fn write_line<T: serde::Serialize + ?Sized>(
        w: &mut BufWriter<File>,
        v: &T,
        lbl: &str,
    ) -> Result<()> {
        serde_json::to_writer(&mut *w, v).with_context(|| format!("serialize {lbl}"))?;
        w.write_all(b"\n")
            .with_context(|| format!("write {lbl} newline"))
    }

    fn write_event(&mut self, ev: &mut RawBiliEvent, sanitized: bool) -> Result<()> {
        let Some(w) = self.current_file.as_mut() else {
            return Ok(());
        };
        if !sanitized {
            *ev = ev.sanitized_for_standard_stream();
        }
        ev.offset_ms = ev.timestamp.saturating_sub(self.session_start_ms);
        Self::write_line(w, ev, "RawBiliEvent")
    }

    fn write_session_end(&mut self, ts_ms: u64) -> Result<()> {
        if self.current_file.is_none() || self.session_end_written {
            return Ok(());
        }
        let mut ev = RawBiliEvent {
            seq: self.last_seq.saturating_add(1),
            timestamp: ts_ms,
            room_id: self.current_room_id,
            room_uname: self.current_room_uname.clone(),
            kind: "session_end".into(),
            content: "场次结束汇总".into(),
            summary: Some(self.stats.clone()),
            raw_cmd: "SESSION_END".into(),
            ..Default::default()
        };
        self.write_event(&mut ev, true)?;
        self.flush_writers()?;
        self.session_end_written = true;
        Ok(())
    }

    fn reset_counters(&mut self) {
        self.stats = SessionSummary::default();
        self.last_seq = 0;
        self.session_end_written = false;
    }

    fn open_or_continue_session(&mut self, info: &RoomInfoSnapshot, now_ms: u64) -> Result<bool> {
        let live_match = info.live_status == 1
            && info.start_time.is_some()
            && self.current_live_start_time == info.start_time;
        let idle_match = info.live_status != 1 && self.current_live_start_time.is_none();
        let has_file = self.current_file.is_some() || self.raw_file.is_some();
        if has_file && self.current_room_id == info.room_id && (live_match || idle_match) {
            if !info.uname.is_empty() {
                self.current_room_uname = info.uname.clone();
            }
            return Ok(false);
        }
        self.finish_session()?;
        self.reset_counters();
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
        let anchor = self.session_start_ms;
        if self.enabled {
            self.open_main_and_raw(info.room_id, &info.uname, anchor)?;
            let mut ev = info.to_raw_event(now_ms);
            self.write_event(&mut ev, true)?;
        } else if self.record_raw {
            let base = self.filename_for_ts(info.room_id, &info.uname, anchor);
            self.open_raw(&Recorder::derive_raw(&base))?;
        }
        Ok(true)
    }

    fn record_event_owned(&mut self, mut ev: RawBiliEvent, sanitized: bool) -> Result<bool> {
        if ev.kind == "combo_end" || (!self.enabled && ev.kind != "room_info") {
            return Ok(false);
        }
        let ts = if ev.timestamp > 0 {
            ev.timestamp
        } else {
            now_unix_ms()
        };
        if ev.kind == "room_info" {
            let snap = RoomInfoSnapshot::from_raw_event(
                &ev,
                self.current_room_id,
                &self.current_room_uname,
            );
            self.open_or_continue_session(&snap, ts)?;
            return Ok(true);
        }
        if ev.room_id > 0 {
            self.current_room_id = ev.room_id;
        }
        if !ev.room_uname.is_empty() {
            self.current_room_uname = ev.room_uname.clone();
        }
        let (rid, uname) = (self.current_room_id, self.current_room_uname.clone());

        let mut rotated = false;
        if ev.kind == "live"
            && (self.current_file.is_none() || self.current_live_start_time.is_none())
        {
            self.finish_session()?;
            self.reset_counters();
            let start = ev.start_time.filter(|&s| s > 0).unwrap_or(ts / 1000);
            self.current_live_start_time = Some(start);
            self.session_start_ms = if ev.start_time.is_some_and(|s| s > 0) {
                start.saturating_mul(1000)
            } else {
                ts
            };
            self.open_main_and_raw(rid, &uname, self.session_start_ms)?;
            rotated = true;
        } else if self.current_file.is_none() {
            self.session_start_ms = ts;
            self.session_end_written = false;
            self.open_main(rid, &uname, ts)?;
            rotated = true;
        }

        ev.timestamp = ts;
        self.write_event(&mut ev, sanitized)?;
        self.last_seq = self.last_seq.max(ev.seq);
        accumulate_session_summary(&mut self.stats, &ev.kind, ev.price);
        if ev.kind == "preparing" {
            self.write_session_end(ts)?;
            return Ok(true);
        }
        Ok(rotated)
    }

    fn record_raw_json(&mut self, val: &Value) -> Result<()> {
        if !self.record_raw {
            return Ok(());
        }
        if self.raw_file.is_none() {
            let name = match &self.current_path {
                Some(p) => p
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("dambo.jsonl")
                    .into(),
                None => {
                    let ts = if self.session_start_ms > 0 {
                        self.session_start_ms
                    } else {
                        now_unix_ms()
                    };
                    self.filename_for_ts(self.current_room_id, &self.current_room_uname, ts)
                }
            };
            self.open_raw(&Recorder::derive_raw(&name))?;
        }
        if let Some(w) = self.raw_file.as_mut() {
            Self::write_line(w, val, "raw Bilibili JSON")?;
        }
        Ok(())
    }

    fn filename_for_ts(&self, room_id: u64, uname: &str, ts_ms: u64) -> String {
        let dt = Local
            .timestamp_millis_opt(ts_ms as i64)
            .single()
            .unwrap_or_else(Local::now);
        Recorder::build_filename(&self.filename_pattern, room_id, uname, dt)
    }

    fn open_jsonl(&self, filename: &str) -> Result<(BufWriter<File>, PathBuf)> {
        fs::create_dir_all(&self.output_dir)?;
        let cand = self.output_dir.join(filename);
        let path = if !cand.exists() {
            cand
        } else {
            let p = Path::new(filename);
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("dambo");
            let ext = p.extension().and_then(|e| e.to_str());
            (1..10_000)
                .map(|i| match ext {
                    Some(e) => self.output_dir.join(format!("{stem}_{i}.{e}")),
                    None => self.output_dir.join(format!("{stem}_{i}")),
                })
                .find(|p| !p.exists())
                .unwrap_or(cand)
        };
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        Ok((BufWriter::with_capacity(WRITER_BUF_CAPACITY, file), path))
    }

    fn open_main(&mut self, room_id: u64, uname: &str, ts_ms: u64) -> Result<PathBuf> {
        let name = self.filename_for_ts(room_id, uname, ts_ms);
        let (w, path) = self.open_jsonl(&name)?;
        (self.current_file, self.current_path) = (Some(w), Some(path.clone()));
        log::info!("📼 Recording JSONL to {path:?}");
        Ok(path)
    }

    fn open_raw(&mut self, raw_filename: &str) -> Result<PathBuf> {
        let (w, path) = self.open_jsonl(raw_filename)?;
        (self.raw_file, self.raw_path) = (Some(w), Some(path.clone()));
        log::info!("📦 Recording raw packets to {path:?}");
        Ok(path)
    }

    fn open_main_and_raw(&mut self, room_id: u64, uname: &str, anchor_ms: u64) -> Result<()> {
        let main = self.open_main(room_id, uname, anchor_ms)?;
        if self.record_raw && self.raw_file.is_none() {
            let name = main
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("dambo.jsonl");
            self.open_raw(&Recorder::derive_raw(name))?;
        }
        Ok(())
    }
}

pub(crate) fn accumulate_session_summary(s: &mut SessionSummary, kind: &str, price: u64) {
    match kind {
        "chat" => s.chat_count = s.chat_count.saturating_add(1),
        "like" => s.like_count = s.like_count.saturating_add(1),
        "guard" => s.guard_count = s.guard_count.saturating_add(1),
        "enter" => s.enter_count = s.enter_count.saturating_add(1),
        "follow" | "special_follow" | "mutual_follow" => {
            s.follow_count = s.follow_count.saturating_add(1)
        }
        "share" => s.share_count = s.share_count.saturating_add(1),
        "gift" => s.gift_total_coin = s.gift_total_coin.saturating_add(price),
        "superchat" | "super_chat" => {
            s.superchat_total_coin = s.superchat_total_coin.saturating_add(price)
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{TempDirGuard, sample_event, sample_room_info};
    use serde_json::json;

    #[test]
    fn test_recorder_continuity_sanitization_and_raw_sidecar() {
        let dir = TempDirGuard::new("rec_all");
        let rec = Recorder::new(
            true,
            true,
            dir.to_path_buf(),
            "dambo_{room_name}.jsonl".into(),
        );
        let info = sample_room_info(21465419, "主播A", 1, Some(1_763_280_000));
        assert!(
            rec.open_or_continue_session(&info, 1_763_280_005_000)
                .unwrap()
        );
        let (path, raw_path) = (rec.current_path().unwrap(), rec.current_raw_path().unwrap());
        assert!(
            !rec.open_or_continue_session(&info, 1_763_280_010_000)
                .unwrap()
        );

        let mut chat = sample_event(1, "chat", "hi");
        chat.timestamp = 1_763_280_012_000;
        rec.record_event(&chat).unwrap();
        let mut sc = sample_event(2, "superchat", "支持");
        (sc.price, sc.timestamp) = (30_000, 1_763_280_013_000);
        rec.record_event(&sc).unwrap();
        rec.record_raw_json(&json!({"cmd": "DANMU_MSG"})).unwrap();
        rec.finish_session().unwrap();

        let body = fs::read_to_string(&path).unwrap();
        let lines: Vec<_> = body.lines().collect();
        assert_eq!(lines.len(), 4);
        assert!(!lines[1].contains("\"face\"") && lines[2].contains("\"face\""));
        let end: RawBiliEvent = serde_json::from_str(lines[3]).unwrap();
        assert_eq!(end.summary.unwrap().superchat_total_coin, 30_000);
        assert!(fs::read_to_string(&raw_path).unwrap().contains("DANMU_MSG"));
    }
}
