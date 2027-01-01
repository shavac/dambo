use crate::model::{RoomInfoSnapshot, now_unix_ms};
use anyhow::{Context, Result};
use chrono::{DateTime, Local, TimeZone};
use serde_json::Value;
use std::{
    fs::{self, File, OpenOptions},
    io::{BufWriter, Write},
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

/// Optional raw Bilibili WebSocket packet recorder (`*_raw.jsonl`) for protocol debugging.
///
/// Regular normalized event persistence is handled by [`crate::session_store::SessionEventStore`]
/// (per-session `.redb` files). When `record_raw` is disabled (the default), no files are opened.
pub struct Recorder {
    record_raw: Arc<AtomicBool>,
    inner: Arc<Mutex<RecorderInner>>,
    stop_signal: Arc<(Mutex<bool>, Condvar)>,
    flusher: Mutex<Option<JoinHandle<()>>>,
}

#[derive(Default)]
struct RecorderInner {
    record_raw: bool,
    dirty: bool,
    output_dir: PathBuf,
    filename_pattern: String,
    raw_file: Option<BufWriter<File>>,
    raw_path: Option<PathBuf>,
    current_room_id: u64,
    current_room_uname: String,
    current_live_start_time: Option<u64>,
    session_start_ms: u64,
}

impl Recorder {
    pub fn new(record_raw: bool, output_dir: PathBuf, filename_pattern: String) -> Self {
        let inner = Arc::new(Mutex::new(RecorderInner {
            record_raw,
            output_dir,
            filename_pattern,
            ..Default::default()
        }));
        let stop_signal = Arc::new((Mutex::new(false), Condvar::new()));
        let rec = Self {
            record_raw: Arc::new(AtomicBool::new(record_raw)),
            inner,
            stop_signal,
            flusher: Mutex::new(None),
        };
        if record_raw {
            rec.ensure_flusher();
        }
        rec
    }

    fn ensure_flusher(&self) {
        let mut slot = self.flusher.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_some() {
            return;
        }
        let (f_inner, f_stop) = (self.inner.clone(), self.stop_signal.clone());
        *slot = thread::Builder::new()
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
                        log::error!("Raw recorder periodic flush failed: {e}");
                    }
                }
            })
            .ok();
    }

    fn lock(&self) -> MutexGuard<'_, RecorderInner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_record_raw_enabled(&self) -> bool {
        self.record_raw.load(Ordering::Acquire)
    }

    pub(crate) fn set_persisted(
        &self,
        state: &crate::state::StateStore,
        enabled: bool,
    ) -> Result<()> {
        self.update_recording(enabled, || state.set_record_raw(Some(enabled)).map(|_| ()))
    }

    /// Process-local override (e.g. CLI --record-raw).
    pub fn set_record_raw(&self, enabled: bool) {
        if let Err(e) = self.update_recording(enabled, || Ok(())) {
            log::warn!("Set raw capture failed: {e}");
        }
    }

    fn update_recording(&self, enabled: bool, persist: impl FnOnce() -> Result<()>) -> Result<()> {
        // Serialize the commit and toggle with other writers. A failed flush or
        // database write leaves both the active file and enabled flag intact.
        let mut inner = self.lock();
        if !enabled {
            inner.flush_writers()?;
        }
        persist()?;
        if !enabled {
            inner.raw_file = None;
            inner.raw_path = None;
        }
        inner.record_raw = enabled;
        self.record_raw.store(enabled, Ordering::Release);
        drop(inner);
        if enabled {
            self.ensure_flusher();
        }
        Ok(())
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
        // Parse only the configured template. A room name may contain literal
        // percent signs or even text that resembles another placeholder.
        let mut formatted = String::new();
        if std::fmt::write(&mut formatted, format_args!("{}", dt.format(pattern))).is_err() {
            log::warn!("Invalid recording filename pattern, using default name");
            return format!("dambo_{room_id}_{}.jsonl", dt.format("%Y%m%d_%H%M%S"));
        }
        let formatted = formatted
            .replace("{room_id}", &room_id.to_string())
            .replace("{room_name}", &name_part);
        let out = Self::sanitize_filename_part(&formatted);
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
        self.inner.lock().ok().and_then(|g| g.raw_path.clone())
    }

    pub fn finish_session(&self) -> Result<()> {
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
            let _ = g.close_writers();
        }
    }
}

impl RecorderInner {
    fn flush_writers(&mut self) -> Result<()> {
        if let Some(w) = &mut self.raw_file {
            w.flush().context("Flush raw JSONL recording file")?;
        }
        self.dirty = false;
        Ok(())
    }

    fn close_writers(&mut self) -> Result<()> {
        self.flush_writers()?;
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

    fn open_or_continue_session(&mut self, info: &RoomInfoSnapshot, now_ms: u64) -> Result<bool> {
        let live_match = info.live_status == 1
            && info.start_time.is_some()
            && self.current_live_start_time == info.start_time;
        let idle_match = info.live_status != 1 && self.current_live_start_time.is_none();
        if self.raw_file.is_some()
            && self.current_room_id == info.room_id
            && (live_match || idle_match)
        {
            if !info.uname.is_empty() {
                self.current_room_uname = info.uname.clone();
            }
            return Ok(false);
        }
        self.close_writers()?;
        self.current_room_id = info.room_id;
        self.current_room_uname = info.uname.clone();
        self.current_live_start_time = (info.live_status == 1).then_some(info.start_time).flatten();
        if info.room_id == 0 || !self.record_raw {
            return Ok(false);
        }
        self.session_start_ms = match (info.live_status, info.start_time) {
            (1, Some(st)) if st > 0 => st.saturating_mul(1000),
            _ => now_ms,
        };
        let base = self.filename_for_ts(info.room_id, &info.uname, self.session_start_ms);
        self.open_raw(&Recorder::derive_raw(&base))?;
        Ok(true)
    }

    fn record_raw_json(&mut self, val: &Value) -> Result<()> {
        if !self.record_raw {
            return Ok(());
        }
        if self.raw_file.is_none() {
            let ts = if self.session_start_ms > 0 {
                self.session_start_ms
            } else {
                now_unix_ms()
            };
            let name = self.filename_for_ts(self.current_room_id, &self.current_room_uname, ts);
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

    fn open_raw(&mut self, raw_filename: &str) -> Result<PathBuf> {
        let (w, path) = self.open_jsonl(raw_filename)?;
        (self.raw_file, self.raw_path) = (Some(w), Some(path.clone()));
        log::info!("📦 Recording raw packets to {path:?}");
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{TempDirGuard, sample_room_info};
    use serde_json::json;

    #[test]
    fn filename_treats_names_as_literals_and_handles_invalid_formats() {
        let dt = Local::now();
        let name = Recorder::build_filename(
            "{room_name}_{room_id}_%Y.jsonl",
            123,
            "100%_%Y_{room_id}",
            dt,
        );
        assert_eq!(
            name,
            format!("100%_%Y_{{room_id}}_123_{}.jsonl", dt.format("%Y"))
        );
        for pattern in ["bad%", "%#z"] {
            assert_eq!(
                Recorder::build_filename(pattern, 123, "A", dt),
                format!("dambo_123_{}.jsonl", dt.format("%Y%m%d_%H%M%S"))
            );
        }
    }

    #[test]
    fn failed_persistence_keeps_raw_writer_and_flag() {
        let dir = TempDirGuard::new("rec_fail");
        let rec = Recorder::new(true, dir.to_path_buf(), "raw.jsonl".into());
        rec.record_raw_json(&json!({"cmd":"before"})).unwrap();
        let path = rec.current_path().unwrap();
        assert!(
            rec.update_recording(false, || anyhow::bail!("write failed"))
                .is_err()
        );
        assert!(rec.is_record_raw_enabled());
        assert_eq!(rec.current_path().as_ref(), Some(&path));
        rec.record_raw_json(&json!({"cmd":"after"})).unwrap();
        rec.finish_session().unwrap();
        assert_eq!(fs::read_to_string(path).unwrap().lines().count(), 2);
    }

    #[test]
    fn test_raw_recorder_continuity_and_toggle() {
        let dir = TempDirGuard::new("rec_raw");
        let rec = Recorder::new(false, dir.to_path_buf(), "dambo_{room_name}.jsonl".into());
        let info = sample_room_info(21465419, "主播A", 1, Some(1_763_280_000));
        assert!(
            !rec.open_or_continue_session(&info, 1_763_280_005_000)
                .unwrap()
        );
        assert!(rec.current_path().is_none());

        rec.set_record_raw(true);
        assert!(
            rec.open_or_continue_session(&info, 1_763_280_006_000)
                .unwrap()
        );
        let raw_path = rec.current_path().unwrap();
        assert!(raw_path.to_string_lossy().ends_with("_raw.jsonl"));
        assert!(
            !rec.open_or_continue_session(&info, 1_763_280_010_000)
                .unwrap()
        );

        rec.record_raw_json(&json!({"cmd": "DANMU_MSG"})).unwrap();
        rec.finish_session().unwrap();
        assert!(fs::read_to_string(&raw_path).unwrap().contains("DANMU_MSG"));
    }
}
