use crate::bridge::AppContext;
use serde::{Serialize, Serializer};
use std::fmt;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub(crate) const MAIN_WINDOW: &str = "main";
pub(crate) const QR_WINDOW: &str = "bili-qr-login";
pub(crate) const MAIN_TRAY: &str = "main-tray";

/// Uniform IPC command error that transparently serializes as a JSON string for the frontend.
#[derive(Debug)]
pub(crate) struct CmdError(pub(crate) String);

impl CmdError {
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

impl Serialize for CmdError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<E: fmt::Display> From<E> for CmdError {
    fn from(err: E) -> Self {
        Self(err.to_string())
    }
}

pub(crate) type CmdResult<T> = Result<T, CmdError>;

pub(crate) trait AppExt: Manager<tauri::Wry> {
    fn ctx(&self) -> State<'_, AppContext> {
        self.state::<AppContext>()
    }

    fn try_ctx(&self) -> Option<State<'_, AppContext>> {
        self.try_state::<AppContext>()
    }

    fn win(&self, label: &str) -> Option<WebviewWindow> {
        self.get_webview_window(label)
    }

    fn main_win(&self) -> Option<WebviewWindow> {
        self.get_webview_window(MAIN_WINDOW)
    }

    fn qr_win(&self) -> Option<WebviewWindow> {
        self.get_webview_window(QR_WINDOW)
    }
}

impl<T: Manager<tauri::Wry>> AppExt for T {}

pub(crate) trait EmitExt: Emitter<tauri::Wry> {
    fn emit_main<S: Serialize + Clone>(&self, event: &str, payload: S) {
        let _ = self.emit_to(MAIN_WINDOW, event, payload);
    }

    fn emit_qr<S: Serialize + Clone>(&self, event: &str, payload: S) {
        let _ = self.emit_to(QR_WINDOW, event, payload);
    }
}

impl<T: Emitter<tauri::Wry>> EmitExt for T {}

pub(crate) fn focus_window(win: &WebviewWindow) {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}

pub(crate) struct WindowSpec<'a> {
    pub(crate) label: &'a str,
    pub(crate) url: WebviewUrl,
    pub(crate) title: &'a str,
    pub(crate) size: (f64, f64),
    pub(crate) resizable: bool,
    pub(crate) always_on_top: bool,
}

pub(crate) fn build_webview_window<'a>(
    app: &'a AppHandle,
    spec: WindowSpec<'a>,
    configure: impl FnOnce(
        WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
    ) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) -> CmdResult<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, spec.label, spec.url)
        .title(spec.title)
        .inner_size(spec.size.0, spec.size.1)
        .resizable(spec.resizable)
        .always_on_top(spec.always_on_top);
    Ok(configure(builder).build()?)
}
