use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub use pekv::acl::SecurityMode;

pub const DEFAULT_DB_FILE: &str = "var/dambo.redb";
pub const DEFAULT_ASSETS_DIR: &str = "var/assets";

#[derive(Clone, Debug)]
pub struct ConfigManager {
    pub path: PathBuf,
}

impl ConfigManager {
    pub fn new<P: AsRef<Path>>(path: P) -> Self {
        Self {
            path: path.as_ref().to_path_buf(),
        }
    }

    pub fn load(&self) -> Result<Config> {
        let content = fs::read_to_string(&self.path).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                anyhow::anyhow!("Configuration file does not exist at {:?}", self.path)
            } else {
                anyhow::Error::new(e)
                    .context(format!("Failed to read config file at {:?}", self.path))
            }
        })?;
        toml::from_str(&content)
            .with_context(|| format!("Failed to parse TOML configuration from {:?}", self.path))
    }
}

macro_rules! cfg_struct {
    ($name:ident { $( $field:ident : $ty:ty $( = $val:expr )? ),* $(,)? }) => {
        #[derive(Clone, Serialize, Deserialize, Debug)]
        #[serde(default)]
        pub struct $name { $( pub $field: $ty, )* }
        impl Default for $name {
            fn default() -> Self { Self { $( $field: cfg_struct!(@val $($val)?), )* } }
        }
    };
    (@val) => { Default::default() };
    (@val $val:expr) => { $val };
}

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default)]
pub struct Config {
    pub bilibili: BilibiliConfig,
    pub feed: FeedConfig,
    pub event: EventConfig,
    pub server: ServerConfig,
    pub log: LogConfig,
    pub record: RecordConfig,
}

cfg_struct!(BilibiliConfig {
    room_id: u64,
    avatar_cache_size: usize = 2000,
});

cfg_struct!(FeedConfig {
    max_history: usize = 300,
    show_enter: bool = true,
    show_medal: bool = true,
});

cfg_struct!(EventConfig {
    window_ms: u64 = 2500,
    dedup_enabled: bool = true,
    buffer_capacity: usize = 512,
    min_passthrough_chars: usize = 4,
    max_combo_wait_secs: u64 = 8,
});

cfg_struct!(ServerConfig {
    host: String = "0.0.0.0".into(),
    port: u16 = 3838,
    html_dir: String = "static/html".into(),
    db_file: String = DEFAULT_DB_FILE.into(),
    assets_dir: String = DEFAULT_ASSETS_DIR.into(),
    asset_max_file_bytes: u64,
    asset_max_plugin_bytes: u64,
    asset_max_plugin_count: usize,
    security_mode: SecurityMode,
    allow_remote_manage: bool,
    admin_token: Option<String>,
    allowed_hosts: Vec<String>,
});

impl ServerConfig {
    pub fn trimmed_admin_token(&self) -> Option<&str> {
        self.admin_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }
}

cfg_struct!(LogConfig {
    level: String = "info".into(),
    path: String = "var/logs".into(),
});

pub fn parse_log_level(raw: &str) -> log::LevelFilter {
    match raw.trim().to_ascii_lowercase().as_str() {
        "off" => log::LevelFilter::Off,
        "error" => log::LevelFilter::Error,
        "warn" | "warning" => log::LevelFilter::Warn,
        "debug" => log::LevelFilter::Debug,
        "trace" => log::LevelFilter::Trace,
        _ => log::LevelFilter::Info,
    }
}

impl LogConfig {
    pub fn level_filter(&self) -> log::LevelFilter {
        parse_log_level(&self.level)
    }
}

cfg_struct!(RecordConfig {
    enabled: bool = true,
    record_raw: bool,
    dir: String = "var/records".into(),
    filename_pattern: String = "dambo_{room_name}_%Y%m%d_%H%M%S.jsonl".into(),
});

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_config_defaults_and_parse() {
        let d = Config::default();
        assert_eq!(
            (d.event.window_ms, d.server.port, d.server.security_mode),
            (2500, 3838, SecurityMode::Open)
        );
        assert_eq!(parse_log_level("WARNING"), log::LevelFilter::Warn);
        let s: Config = toml::from_str(
            "[event]\nwindow_ms = 1800\n[server]\nsecurity_mode = \"strict\"\nadmin_token = \" sec \"\n[record]\nrecord_raw = true\n",
        )
        .unwrap();
        assert_eq!(
            (
                s.event.window_ms,
                s.server.security_mode,
                s.record.record_raw
            ),
            (1800, SecurityMode::Strict, true)
        );
        assert_eq!(s.server.trimmed_admin_token(), Some("sec"));
        assert!(s.event.dedup_enabled && s.record.enabled);
    }
}
