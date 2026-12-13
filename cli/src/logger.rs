use anyhow::{Result, anyhow};
use env_logger::{Builder, Env, Logger};
use log::{LevelFilter, Log, Metadata, Record};
#[cfg(feature = "tui")]
use {
    log::Level,
    std::sync::{Arc, Mutex},
    tokio::sync::mpsc,
};

#[cfg(feature = "tui")]
#[derive(Clone, Debug)]
pub struct CliLogEntry {
    pub level: Level,
    pub target: String,
    pub message: String,
}

#[cfg(feature = "tui")]
type TuiLogTx = Arc<Mutex<Option<mpsc::UnboundedSender<CliLogEntry>>>>;

#[derive(Clone, Default)]
pub struct CliLoggerHandle {
    #[cfg(feature = "tui")]
    tui_tx: TuiLogTx,
}

#[cfg(feature = "tui")]
impl CliLoggerHandle {
    pub fn set_tui(&self, tx: Option<mpsc::UnboundedSender<CliLogEntry>>) {
        if let Ok(mut g) = self.tui_tx.lock() {
            *g = tx;
        }
    }
}

struct CliLogger {
    inner: Logger,
    #[cfg(feature = "tui")]
    tui_tx: TuiLogTx,
}

impl Log for CliLogger {
    fn enabled(&self, m: &Metadata<'_>) -> bool {
        self.inner.enabled(m)
    }
    fn flush(&self) {
        self.inner.flush();
    }
    fn log(&self, rec: &Record<'_>) {
        if !self.inner.matches(rec) {
            return;
        }
        #[cfg(feature = "tui")]
        if let Some(tx) = self.tui_tx.lock().ok().and_then(|g| g.clone()) {
            let entry = CliLogEntry {
                level: rec.level(),
                target: rec.target().into(),
                message: rec.args().to_string(),
            };
            if tx.send(entry).is_ok() {
                return;
            }
            if let Ok(mut g) = self.tui_tx.lock()
                && g.as_ref().is_some_and(|c| c.same_channel(&tx))
            {
                *g = None;
            }
        }
        self.inner.log(rec);
    }
}

pub fn init_logger(lvl: LevelFilter) -> Result<CliLoggerHandle> {
    let dep = lvl.min(LevelFilter::Warn).as_str().to_ascii_lowercase();
    let app = lvl.as_str().to_ascii_lowercase();
    let spec = format!("{dep},dambo_core={app},dambo_cli={app}");
    let inner = Builder::from_env(Env::default().default_filter_or(&spec)).build();
    let max = inner.filter();
    #[cfg(feature = "tui")]
    let tui_tx = Arc::new(Mutex::new(None));
    let logger = CliLogger {
        inner,
        #[cfg(feature = "tui")]
        tui_tx: tui_tx.clone(),
    };
    log::set_boxed_logger(Box::new(logger))
        .map_err(|e| anyhow!("Failed to install CLI logger: {e}"))?;
    log::set_max_level(max);
    Ok(CliLoggerHandle {
        #[cfg(feature = "tui")]
        tui_tx,
    })
}
