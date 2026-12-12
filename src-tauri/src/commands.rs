use crate::app_util::{AppExt, CmdError, CmdResult};
use crate::bridge::{
    AppContext, ScenesStateDto, active_locale, apply_locale_change, build_scenes_state, quit_app,
};
use crate::i18n;
use crate::os::{open_config_file_in_os, open_dir_in_os};
use crate::overlay::{PluginDto, build_plugin_dtos, open_url};
use dambo_core::api::AclStatus;
use dambo_core::auth::SendDanmakuError;
use dambo_core::model::{InitialUiState, RoomOptionsPayload};
use dambo_core::state::RoomHistoryEntry;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{
    AppHandle, Manager, PhysicalPosition, Position, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

#[tauri::command]
pub(crate) async fn get_initial_state(ctx: State<'_, AppContext>) -> CmdResult<InitialUiState> {
    Ok(ctx.runtime.initial_ui_state())
}

#[tauri::command]
pub(crate) async fn get_scenes(
    app: AppHandle,
    ctx: State<'_, AppContext>,
) -> CmdResult<ScenesStateDto> {
    Ok(build_scenes_state(&app, &ctx.runtime, None))
}

#[tauri::command]
pub(crate) async fn get_active_plugins(
    scene_ref: Option<String>,
    ctx: State<'_, AppContext>,
) -> CmdResult<serde_json::Value> {
    if let Some(trimmed) = scene_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if trimmed == "0" {
            return Ok(
                serde_json::json!({ "scene_id": 0, "active_plugin_count": 0, "active_plugins": [] }),
            );
        }
        let summary = ctx
            .runtime
            .active_plugins_for_scene(trimmed)
            .ok_or_else(|| format!("Scene '{trimmed}' not found"))?;
        return Ok(serde_json::to_value(summary)?);
    }
    Ok(serde_json::to_value(ctx.runtime.active_plugins_snapshot())?)
}

#[tauri::command]
pub(crate) async fn set_active_scene(
    app: AppHandle,
    scene_id: u32,
    ctx: State<'_, AppContext>,
) -> CmdResult<ScenesStateDto> {
    ctx.runtime.set_active_scene(scene_id)?;
    Ok(build_scenes_state(&app, &ctx.runtime, None))
}

#[tauri::command]
pub(crate) async fn open_scenes_manage(ctx: State<'_, AppContext>) -> CmdResult<String> {
    Ok(open_url(ctx.runtime.scenes_url()))
}

#[tauri::command]
pub(crate) async fn open_scene_detail(
    scene_id: u32,
    ctx: State<'_, AppContext>,
) -> CmdResult<String> {
    Ok(open_url(ctx.runtime.scene_detail_url(scene_id)))
}

#[tauri::command]
pub(crate) async fn get_plugins(app: AppHandle) -> CmdResult<Vec<PluginDto>> {
    let ctx = app.ctx();
    Ok(build_plugin_dtos(
        &app,
        &ctx.runtime,
        &ctx.runtime.list_plugins(),
        None,
    ))
}

#[tauri::command]
pub(crate) async fn get_lan_urls(
    path: Option<String>,
    include_token: Option<bool>,
    ctx: State<'_, AppContext>,
) -> CmdResult<dambo_core::net::LanUrlsPayload> {
    Ok(dambo_core::net::build_lan_urls(
        &ctx.runtime.config.server,
        path.as_deref(),
        include_token.unwrap_or(true),
    ))
}

#[tauri::command]
pub(crate) async fn open_plugins_dir(ctx: State<'_, AppContext>) -> CmdResult<()> {
    open_dir_in_os(&ctx.runtime.html_dir);
    Ok(())
}

#[tauri::command]
pub(crate) async fn open_admin_console(
    view: Option<String>,
    ctx: State<'_, AppContext>,
) -> CmdResult<String> {
    Ok(open_url(ctx.runtime.admin_url(view.as_deref())))
}

#[tauri::command]
pub(crate) async fn get_pending_acl_count(ctx: State<'_, AppContext>) -> CmdResult<usize> {
    Ok(ctx
        .runtime
        .plugin_store
        .list_all_acl()?
        .into_iter()
        .filter(|r| r.status == AclStatus::Pending)
        .count())
}

#[tauri::command]
pub(crate) async fn get_i18n(ctx: State<'_, AppContext>) -> CmdResult<i18n::I18nPayload> {
    Ok(i18n::build_payload(active_locale(&ctx.runtime)))
}

#[tauri::command]
pub(crate) async fn set_locale(app: AppHandle, locale: String) -> CmdResult<i18n::I18nPayload> {
    apply_locale_change(&app, &locale)
}

#[tauri::command]
pub(crate) async fn switch_room(target: String, ctx: State<'_, AppContext>) -> CmdResult<u64> {
    Ok(ctx.runtime.switch_room(&target).await?)
}

#[tauri::command]
pub(crate) async fn fetch_room_options(
    ctx: State<'_, AppContext>,
) -> CmdResult<RoomOptionsPayload> {
    Ok(ctx.runtime.fetch_room_options().await)
}

#[tauri::command]
pub(crate) async fn remove_history_room(
    room_id: u64,
    ctx: State<'_, AppContext>,
) -> CmdResult<Vec<RoomHistoryEntry>> {
    Ok(ctx.runtime.remove_history_room(room_id)?)
}

#[tauri::command]
pub(crate) async fn set_record_raw(enabled: bool, ctx: State<'_, AppContext>) -> CmdResult<bool> {
    ctx.runtime.set_record_raw(enabled)?;
    Ok(ctx.runtime.is_record_raw_enabled())
}

fn format_send_danmaku_error(locale: &str, err: SendDanmakuError) -> CmdError {
    let msg = match err {
        SendDanmakuError::NotLoggedIn => i18n::t(locale, "danmaku.err_not_logged_in").to_string(),
        SendDanmakuError::NotConnected => i18n::t(locale, "danmaku.err_not_connected").to_string(),
        SendDanmakuError::EmptyMessage => i18n::t(locale, "danmaku.err_empty").to_string(),
        SendDanmakuError::MessageTooLong { max } => {
            i18n::t_fmt(locale, "danmaku.err_too_long", &[("max", &max.to_string())])
        }
        SendDanmakuError::RateLimited(_) => i18n::t(locale, "danmaku.err_rate_limited").to_string(),
        SendDanmakuError::AuthExpired(_) => i18n::t(locale, "danmaku.err_auth_expired").to_string(),
        SendDanmakuError::Rejected(reason) | SendDanmakuError::Network(reason) => {
            i18n::t_fmt(locale, "danmaku.err_rejected", &[("reason", &reason)])
        }
    };
    CmdError(msg)
}

#[tauri::command]
pub(crate) async fn send_danmaku(msg: String, ctx: State<'_, AppContext>) -> CmdResult<()> {
    let locale = active_locale(&ctx.runtime);
    ctx.runtime
        .send_danmaku(&msg)
        .await
        .map_err(|e| format_send_danmaku_error(locale, e))
}

#[tauri::command]
pub(crate) async fn open_config_file(ctx: State<'_, AppContext>) -> CmdResult<()> {
    open_config_file_in_os(&ctx.runtime);
    Ok(())
}

#[tauri::command]
pub(crate) async fn open_folder(kind: String, ctx: State<'_, AppContext>) -> CmdResult<()> {
    match kind.as_str() {
        "config" => open_config_file_in_os(&ctx.runtime),
        "record" => open_dir_in_os(&ctx.runtime.rec_dir),
        "log" => open_dir_in_os(&ctx.runtime.log_dir),
        _ => return Err(format!("Unknown folder kind: {kind}").into()),
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn set_always_on_top(
    window: WebviewWindow,
    always_on_top: bool,
) -> CmdResult<bool> {
    window.set_always_on_top(always_on_top)?;
    Ok(always_on_top)
}

#[tauri::command]
pub(crate) async fn close_window(app: AppHandle) {
    quit_app(&app);
}

const TOAST_WINDOW_LABEL: &str = "toast";
const CONFIRM_CLOSE_WINDOW_LABEL: &str = "confirm-close";
const TOAST_LOGICAL_W: f64 = 520.0;
const TOAST_LOGICAL_H: f64 = 72.0;
const CONFIRM_LOGICAL_W: f64 = 400.0;
const CONFIRM_LOGICAL_H: f64 = 186.0;
static TOAST_SEQ: AtomicU64 = AtomicU64::new(0);

fn center_window_on_panel_monitor(
    app: &AppHandle,
    win: &WebviewWindow,
    logical_w: f64,
    logical_h: f64,
) {
    let monitor = app
        .main_win()
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(mon) = monitor else {
        let _ = win.center();
        return;
    };
    let scale = mon.scale_factor().max(0.5);
    let win_w = (logical_w * scale).round() as i32;
    let win_h = (logical_h * scale).round() as i32;
    let mon_pos = mon.position();
    let mon_size = mon.size();
    let x = mon_pos.x + (mon_size.width as i32 - win_w) / 2;
    let y = mon_pos.y + (mon_size.height as i32 - win_h) / 2;
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
}

#[tauri::command]
pub(crate) async fn open_close_confirm(
    app: AppHandle,
    ctx: State<'_, AppContext>,
) -> CmdResult<()> {
    let locale = active_locale(&ctx.runtime);
    let payload = serde_json::json!({
        "title": i18n::t(locale, "confirm.close_title"),
        "message": i18n::t(locale, "confirm.close_while_live"),
        "cancel": i18n::t(locale, "confirm.cancel"),
        "confirm": i18n::t(locale, "confirm.confirm_close"),
    });
    let payload_json = payload.to_string();
    let app_ui = app.clone();
    let _ = app.run_on_main_thread(move || {
        let win = if let Some(existing) = app_ui.get_webview_window(CONFIRM_CLOSE_WINDOW_LABEL) {
            let _ = existing.eval(format!("window.__applyConfirmCopy?.({payload_json});"));
            Some(existing)
        } else {
            let init_js = format!("window.__CONFIRM_DATA__ = {payload_json};");
            WebviewWindowBuilder::new(
                &app_ui,
                CONFIRM_CLOSE_WINDOW_LABEL,
                WebviewUrl::App("confirm-close.html".into()),
            )
            .title("Confirm Close")
            .inner_size(CONFIRM_LOGICAL_W, CONFIRM_LOGICAL_H)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .visible(false)
            .initialization_script(&init_js)
            .build()
            .ok()
        };
        if let Some(w) = win {
            center_window_on_panel_monitor(&app_ui, &w, CONFIRM_LOGICAL_W, CONFIRM_LOGICAL_H);
            let _ = w.show();
            let _ = w.set_focus();
        }
    });
    Ok(())
}

#[tauri::command]
pub(crate) async fn close_close_confirm(app: AppHandle) -> CmdResult<()> {
    let app_ui = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = app_ui.get_webview_window(CONFIRM_CLOSE_WINDOW_LABEL) {
            let _ = w.hide();
        }
    });
    Ok(())
}

#[tauri::command]
pub(crate) async fn show_toast(
    app: AppHandle,
    text: String,
    duration_ms: Option<u64>,
) -> CmdResult<()> {
    let clean = text.trim().to_string();
    if clean.is_empty() {
        return Ok(());
    }
    let dur = duration_ms.unwrap_or(1800).clamp(800, 6000);
    let seq = TOAST_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    let text_json = serde_json::to_string(&clean).unwrap_or_else(|_| "\"\"".to_string());

    let app_ui = app.clone();
    let _ = app.run_on_main_thread(move || {
        let win = if let Some(existing) = app_ui.get_webview_window(TOAST_WINDOW_LABEL) {
            let _ = existing.eval(format!("window.__showToast?.({text_json});"));
            Some(existing)
        } else {
            let init_js = format!("window.__INITIAL_TOAST__ = {text_json};");
            WebviewWindowBuilder::new(
                &app_ui,
                TOAST_WINDOW_LABEL,
                WebviewUrl::App("toast.html".into()),
            )
            .title("Dambo Toast")
            .inner_size(TOAST_LOGICAL_W, TOAST_LOGICAL_H)
            .decorations(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            .shadow(false)
            .visible(false)
            .initialization_script(&init_js)
            .build()
            .ok()
        };
        if let Some(w) = win {
            let _ = w.set_ignore_cursor_events(true);
            center_window_on_panel_monitor(&app_ui, &w, TOAST_LOGICAL_W, TOAST_LOGICAL_H);
            let _ = w.show();
        }
    });

    let app_hide = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(dur)).await;
        if TOAST_SEQ.load(Ordering::Relaxed) != seq {
            return;
        }
        let app_main = app_hide.clone();
        let _ = app_hide.run_on_main_thread(move || {
            if TOAST_SEQ.load(Ordering::Relaxed) == seq
                && let Some(w) = app_main.get_webview_window(TOAST_WINDOW_LABEL)
            {
                let _ = w.hide();
            }
        });
    });

    Ok(())
}
