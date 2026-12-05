use anyhow::{Result, anyhow};
use env_logger::{Builder, Env, Logger};
use log::{LevelFilter, Log, Metadata, Record};
#[cfg(feature = "tui")]
use {
    log::Level,
    std::sync::{Arc, Mutex},
    tokio::sync::mpsc,
};

/// Structured log entry forwarded to the TUI message stream when interactive mode is active.
#[cfg(feature = "tui")]
#[derive(Clone, Debug)]
pub struct CliLogEntry {
    pub level: Level,
    pub target: String,
    pub message: String,
}

/// Handle allowing the TUI to attach/detach its log receiver around terminal mode transitions.
#[derive(Clone, Default)]
pub struct CliLoggerHandle {
    #[cfg(feature = "tui")]
    tui_tx: Arc<Mutex<Option<mpsc::UnboundedSender<CliLogEntry>>>>,
}

#[cfg(feature = "tui")]
impl CliLoggerHandle {
    /// Route subsequent log records to the TUI channel (`Some`), or resume `stderr` (`None`).
    pub fn set_tui(&self, tx: Option<mpsc::UnboundedSender<CliLogEntry>>) {
        if let Ok(mut guard) = self.tui_tx.lock() {
            *guard = tx;
        }
    }
}

struct CliLogger {
    inner: Logger,
    #[cfg(feature = "tui")]
    tui_tx: Arc<Mutex<Option<mpsc::UnboundedSender<CliLogEntry>>>>,
}

impl Log for CliLogger {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        self.inner.enabled(metadata)
    }

    fn log(&self, record: &Record<'_>) {
        if !self.inner.matches(record) {
            return;
        }
        #[cfg(feature = "tui")]
        if let Some(tx) = self.tui_tx.lock().ok().and_then(|g| g.clone()) {
            let entry = CliLogEntry {
                level: record.level(),
                target: record.target().to_string(),
                message: record.args().to_string(),
            };
            if tx.send(entry).is_ok() {
                return;
            }
            if let Ok(mut guard) = self.tui_tx.lock()
                && guard.as_ref().is_some_and(|cur| cur.same_channel(&tx))
            {
                *guard = None;
            }
        }
        self.inner.log(record);
    }

    fn flush(&self) {
        self.inner.flush();
    }
}

/// Build the `env_logger`-compatible default filter spec from `[log].level`.
pub fn build_default_filter(log_level: LevelFilter) -> String {
    let dep = log_level
        .min(LevelFilter::Warn)
        .as_str()
        .to_ascii_lowercase();
    let app = log_level.as_str().to_ascii_lowercase();
    format!("{dep},dambo_core={app},dambo_cli={app}")
}

/// Initialize the global logger once with dual `stderr` / TUI routing support.
pub fn init_logger(log_level: LevelFilter) -> Result<CliLoggerHandle> {
    let default_filter = build_default_filter(log_level);
    let inner = Builder::from_env(Env::default().default_filter_or(&default_filter)).build();
    let max_level = inner.filter();

    #[cfg(feature = "tui")]
    let tui_tx = Arc::new(Mutex::new(None));
    let logger = CliLogger {
        inner,
        #[cfg(feature = "tui")]
        tui_tx: tui_tx.clone(),
    };

    log::set_boxed_logger(Box::new(logger))
        .map_err(|e| anyhow!("Failed to install CLI logger: {e}"))?;
    log::set_max_level(max_level);
    Ok(CliLoggerHandle {
        #[cfg(feature = "tui")]
        tui_tx,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_build_default_filter() {
        assert_eq!(
            build_default_filter(LevelFilter::Warn),
            "warn,dambo_core=warn,dambo_cli=warn"
        );
        assert_eq!(
            build_default_filter(LevelFilter::Info),
            "warn,dambo_core=info,dambo_cli=info"
        );
    }

    #[cfg(feature = "tui")]
    #[test]
    fn test_logger_handle_attach_detach_routes_and_recovers() {
        let handle = CliLoggerHandle::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        handle.set_tui(Some(tx));
        let entry = CliLogEntry {
            level: Level::Warn,
            target: "dambo_cli".into(),
            message: "test".into(),
        };
        handle
            .tui_tx
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .send(entry)
            .unwrap();
        assert_eq!(rx.try_recv().unwrap().message, "test");
        handle.set_tui(None);
        assert!(handle.tui_tx.lock().unwrap().is_none());
    }
}
