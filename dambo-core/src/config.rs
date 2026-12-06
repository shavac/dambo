use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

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

    /// Load and deserialize static configuration from disk (strictly read-only).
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

macro_rules! default_fns {
    ($( $fn_name:ident -> $ty:ty = $val:expr; )*) => {
        $(
            fn $fn_name() -> $ty {
                $val
            }
        )*
    };
}

macro_rules! impl_default {
    ($ty:ident { $( $field:ident $(: $val:expr)? ),* $(,)? }) => {
        impl Default for $ty {
            fn default() -> Self {
                Self {
                    $( $field: impl_default!(@val $($val)?), )*
                }
            }
        }
    };
    (@val) => { Default::default() };
    (@val $val:expr) => { $val };
}

/// Root configuration structure for dambo
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
pub struct Config {
    #[serde(default)]
    pub bilibili: BilibiliConfig,
    #[serde(default)]
    pub feed: FeedConfig,
    #[serde(default, alias = "dam")]
    pub event: EventConfig,
    #[serde(default)]
    pub server: ServerConfig,
    #[serde(default)]
    pub log: LogConfig,
    #[serde(default)]
    pub record: RecordConfig,
}

/// Default path for the unified embedded `redb` database file.
pub const DEFAULT_DB_FILE: &str = "var/dambo.redb";

/// Default root directory for persistent per-plugin user-uploaded assets.
pub const DEFAULT_ASSETS_DIR: &str = "var/assets";

/// Legacy path previously used solely for plugin storage prior to unified `var/dambo.redb`.
pub const LEGACY_PLUGIN_DB_FILE: &str = "var/plugins.redb";

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct BilibiliConfig {
    #[serde(default)]
    pub room_id: u64,
    /// Deprecated: login sessions are now stored in `redb`; kept for legacy one-time `session.json` migration.
    #[serde(default = "default_session_file")]
    pub session_file: String,
    #[serde(default = "default_avatar_cache_size")]
    pub avatar_cache_size: usize,
}

impl_default!(BilibiliConfig {
    room_id,
    session_file: default_session_file(),
    avatar_cache_size: default_avatar_cache_size(),
});

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct FeedConfig {
    #[serde(default = "default_max_history")]
    pub max_history: usize,
    #[serde(default = "default_true")]
    pub show_enter: bool,
    #[serde(default = "default_true")]
    pub show_medal: bool,
}

impl_default!(FeedConfig {
    max_history: default_max_history(),
    show_enter: true,
    show_medal: true,
});

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct EventConfig {
    #[serde(default = "default_window_ms")]
    pub window_ms: u64,
    #[serde(default = "default_true")]
    pub dedup_enabled: bool,
    #[serde(default = "default_buffer_capacity")]
    pub buffer_capacity: usize,
    #[serde(default = "default_min_passthrough_chars")]
    pub min_passthrough_chars: usize,
    #[serde(default = "default_max_combo_wait_secs")]
    pub max_combo_wait_secs: u64,
}

impl_default!(EventConfig {
    window_ms: default_window_ms(),
    dedup_enabled: true,
    buffer_capacity: default_buffer_capacity(),
    min_passthrough_chars: default_min_passthrough_chars(),
    max_combo_wait_secs: default_max_combo_wait_secs(),
});

pub use pekv::acl::SecurityMode;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct ServerConfig {
    #[serde(default = "default_host")]
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "default_html_dir")]
    pub html_dir: String,
    /// Deprecated: runtime state is now stored in `redb`; kept for legacy one-time `state.json` migration.
    #[serde(default = "default_state_file")]
    pub state_file: String,
    /// Unified embedded redb database file (session, runtime state, plugin storage, ACLs, and topics).
    #[serde(default = "default_db_file", alias = "plugin_db_file")]
    pub db_file: String,
    /// Persistent root directory for user-uploaded plugin assets (`var/assets/<plugin_id>/`).
    #[serde(default = "default_assets_dir")]
    pub assets_dir: String,
    /// Optional single-file upload limit in bytes (`0` = unlimited).
    #[serde(default)]
    pub asset_max_file_bytes: u64,
    /// Optional per-plugin total asset storage limit in bytes (`0` = unlimited).
    #[serde(default)]
    pub asset_max_plugin_bytes: u64,
    /// Optional per-plugin uploaded asset count limit (`0` = unlimited).
    #[serde(default)]
    pub asset_max_plugin_count: usize,
    /// IP-based HTTP/management-UI access boundary (`open` vs `strict`).
    ///
    /// Strictly governs network access to management interfaces (preventing untrusted public IPs
    /// from entering management pages):
    /// - `open`: allows loopback & private LAN IPs to access management UIs directly while still
    ///   blocking public IPs unless `admin_token` / `allow_remote_manage` is configured.
    /// - `strict`: restricts management access to loopback unless `admin_token` /
    ///   `allow_remote_manage` is configured, and enforces strict Host/Origin/CSP headers.
    ///
    /// Note: Cross-plugin ACLs are always strictly enforced (explicit user `approve` required)
    /// regardless of `security_mode`.
    #[serde(default)]
    pub security_mode: SecurityMode,
    #[serde(default)]
    pub allow_remote_manage: bool,
    #[serde(default)]
    pub admin_token: Option<String>,
    #[serde(default)]
    pub allowed_hosts: Vec<String>,
}

impl_default!(ServerConfig {
    host: default_host(),
    port: default_port(),
    html_dir: default_html_dir(),
    state_file: default_state_file(),
    db_file: default_db_file(),
    assets_dir: default_assets_dir(),
    asset_max_file_bytes,
    asset_max_plugin_bytes,
    asset_max_plugin_count,
    security_mode,
    allow_remote_manage,
    admin_token,
    allowed_hosts,
});

impl ServerConfig {
    /// Returns the trimmed non-empty `admin_token` if configured.
    pub fn trimmed_admin_token(&self) -> Option<&str> {
        self.admin_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct LogConfig {
    #[serde(default = "default_log_level")]
    pub level: String,
    #[serde(default = "default_log_path")]
    pub path: String,
}

impl_default!(LogConfig {
    level: default_log_level(),
    path: default_log_path(),
});

const LOG_LEVEL_MAP: &[(&str, log::LevelFilter)] = &[
    ("off", log::LevelFilter::Off),
    ("error", log::LevelFilter::Error),
    ("warn", log::LevelFilter::Warn),
    ("warning", log::LevelFilter::Warn),
    ("info", log::LevelFilter::Info),
    ("debug", log::LevelFilter::Debug),
    ("trace", log::LevelFilter::Trace),
];

/// Parses a `[log].level` string into a `log::LevelFilter`, falling back to `Info` on invalid values.
pub fn parse_log_level(raw: &str) -> log::LevelFilter {
    let trimmed = raw.trim();
    LOG_LEVEL_MAP
        .iter()
        .find_map(|&(name, level)| trimmed.eq_ignore_ascii_case(name).then_some(level))
        .unwrap_or(log::LevelFilter::Info)
}

impl LogConfig {
    /// Returns the configured log level filter parsed from `self.level`.
    pub fn level_filter(&self) -> log::LevelFilter {
        parse_log_level(&self.level)
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct RecordConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, alias = "dump_raw")]
    pub record_raw: bool,
    #[serde(default = "default_record_dir")]
    pub dir: String,
    #[serde(default = "default_filename_pattern")]
    pub filename_pattern: String,
}

impl_default!(RecordConfig {
    enabled: true,
    record_raw,
    dir: default_record_dir(),
    filename_pattern: default_filename_pattern(),
});

default_fns! {
    default_true -> bool = true;
    default_session_file -> String = "var/session.json".to_string();
    default_avatar_cache_size -> usize = 2000;
    default_max_history -> usize = 300;
    default_window_ms -> u64 = 2500;
    default_buffer_capacity -> usize = 512;
    default_min_passthrough_chars -> usize = 4;
    default_max_combo_wait_secs -> u64 = 8;
    default_host -> String = "0.0.0.0".to_string();
    default_port -> u16 = 3838;
    default_html_dir -> String = "static/html".to_string();
    default_state_file -> String = "var/state.json".to_string();
    default_db_file -> String = DEFAULT_DB_FILE.to_string();
    default_assets_dir -> String = DEFAULT_ASSETS_DIR.to_string();
    default_log_level -> String = "info".to_string();
    default_log_path -> String = "var/logs".to_string();
    default_record_dir -> String = "var/records".to_string();
    default_filename_pattern -> String = "dambo_{room_name}_%Y%m%d_%H%M%S.jsonl".to_string();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_log_level() {
        for (raw, expected) in [
            ("OFF", log::LevelFilter::Off),
            (" error ", log::LevelFilter::Error),
            ("WARNING", log::LevelFilter::Warn),
            ("info", log::LevelFilter::Info),
            ("debug", log::LevelFilter::Debug),
            ("Trace", log::LevelFilter::Trace),
            ("unknown", log::LevelFilter::Info),
            ("", log::LevelFilter::Info),
        ] {
            assert_eq!(parse_log_level(raw), expected, "input={raw:?}");
        }
        let cfg = LogConfig {
            level: " Warn ".into(),
            path: "./logs".into(),
        };
        assert_eq!(cfg.level_filter(), log::LevelFilter::Warn);
    }

    #[test]
    fn test_event_and_record_raw_config_defaults_and_aliases() {
        let d = Config::default();
        assert!(
            d.event.window_ms == 2500 && d.event.dedup_enabled && d.event.buffer_capacity == 512
        );
        assert!(d.event.min_passthrough_chars == 4 && d.event.max_combo_wait_secs == 8);
        assert!(d.server.host == "0.0.0.0" && d.server.security_mode == SecurityMode::Open);
        assert!(
            !d.server.allow_remote_manage
                && d.server.admin_token.is_none()
                && d.server.allowed_hosts.is_empty()
        );
        assert!(d.server.db_file == "var/dambo.redb" && !d.record.record_raw);

        let strict_toml = concat!(
            "[event]\nwindow_ms = 1800\nmin_passthrough_chars = 6\nmax_combo_wait_secs = 12\n",
            "[server]\ndb_file = \"/tmp/c.redb\"\nsecurity_mode = \"strict\"\n",
            "allow_remote_manage = true\nadmin_token = \"secret123\"\nallowed_hosts = [\"dambo.local\"]\n",
            "[record]\nenabled = false\nrecord_raw = true\n",
        );
        let s: Config = toml::from_str(strict_toml).unwrap();
        assert!(
            s.event.window_ms == 1800
                && s.event.min_passthrough_chars == 6
                && s.event.max_combo_wait_secs == 12
        );
        assert!(
            s.server.db_file == "/tmp/c.redb" && s.server.security_mode == SecurityMode::Strict
        );
        assert!(
            s.server.allow_remote_manage && s.server.admin_token.as_deref() == Some("secret123")
        );
        assert!(
            s.server.allowed_hosts == ["dambo.local"] && !s.record.enabled && s.record.record_raw
        );

        let leg: Config = toml::from_str("[dam]\nwindow_ms = 3000\n[server]\nplugin_db_file = \"/tmp/p.redb\"\nsecurity_mode = \"open\"\n[record]\ndump_raw = true\n").unwrap();
        assert!(leg.event.window_ms == 3000 && leg.event.min_passthrough_chars == 4);
        assert!(
            leg.server.db_file == "/tmp/p.redb"
                && leg.server.security_mode == SecurityMode::Open
                && leg.record.record_raw
        );
    }
}
