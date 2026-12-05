use crate::model::{RawBiliEvent, RoomInfoSnapshot};
use serde_json::Value;
use std::fs;
use std::ops::Deref;
use std::path::{Path, PathBuf};

pub(crate) struct TempDirGuard(tempfile::TempDir);

impl TempDirGuard {
    pub(crate) fn new(prefix: &str) -> Self {
        let dir = tempfile::Builder::new()
            .prefix(&format!("dambo_{prefix}_"))
            .tempdir()
            .expect("create temp test dir");
        Self(dir)
    }
}

impl Deref for TempDirGuard {
    type Target = Path;

    fn deref(&self) -> &Self::Target {
        self.0.path()
    }
}

pub(crate) fn write_plugin_raw(
    html_dir: &Path,
    name: &str,
    manifest_raw: Option<&str>,
    has_manage: bool,
) -> PathBuf {
    let dir = html_dir.join(name);
    fs::create_dir_all(&dir).expect("create plugin dir");
    fs::write(dir.join("plugin.html"), format!("<h1>{name}</h1>")).expect("write plugin.html");
    if has_manage {
        fs::write(dir.join("manage.html"), format!("<h1>{name} manage</h1>"))
            .expect("write manage.html");
    }
    if let Some(raw) = manifest_raw {
        fs::write(dir.join("plugin.json"), raw).expect("write plugin.json");
    }
    dir
}

pub(crate) fn write_plugin(
    html_dir: &Path,
    name: &str,
    manifest: Option<&Value>,
    has_manage: bool,
) -> PathBuf {
    let raw = manifest.map(|v| serde_json::to_string_pretty(v).expect("serialize manifest"));
    write_plugin_raw(html_dir, name, raw.as_deref(), has_manage)
}

pub(crate) fn repo_html_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html")
}

pub(crate) fn assert_tokens(ctx: &str, haystack: &str, must: &str, forbid: &str) {
    for needle in must.split('|').filter(|s| !s.is_empty()) {
        assert!(haystack.contains(needle), "{ctx}: missing '{needle}'");
    }
    for needle in forbid.split('|').filter(|s| !s.is_empty()) {
        assert!(!haystack.contains(needle), "{ctx}: forbidden '{needle}'");
    }
}

pub(crate) fn sample_room_info(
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

pub(crate) fn sample_event(seq: u64, kind: &str, content: &str) -> RawBiliEvent {
    RawBiliEvent {
        seq,
        timestamp: 1_763_280_000_000,
        room_id: 21452505,
        room_uname: "主播A".to_string(),
        kind: kind.to_string(),
        uid: 101,
        uname: "观众甲".to_string(),
        face: Some("https://face/101.jpg".to_string()),
        medal_name: Some("星光".to_string()),
        medal_level: Some(12),
        content: content.to_string(),
        raw_cmd: kind.to_uppercase(),
        ..Default::default()
    }
}
