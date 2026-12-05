use serde_json::Value;
use std::fs;
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

pub(crate) struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    pub(crate) fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "dambo_{prefix}_{}_{nanos}_{id}",
            std::process::id()
        ));
        fs::create_dir_all(&path).expect("create temp test dir");
        Self { path }
    }
}

impl Deref for TempDirGuard {
    type Target = Path;

    fn deref(&self) -> &Self::Target {
        &self.path
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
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
