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
