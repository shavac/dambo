use crate::app_util::{AppExt, CmdError, CmdResult};
use crate::bridge::{
    AppContext, ScenesStateDto, active_locale, apply_locale_change, build_scenes_state, quit_app,
};
use crate::i18n;
use crate::os::{open_config_file_in_os, open_dir_in_os};
use crate::overlay::{PluginDto, build_plugin_dtos, open_url};
use dambo_core::{
    DamboRuntime,
    api::AclStatus,
    auth::SendDanmakuError,
    model::{InitialUiState, RoomOptionsPayload},
    state::RoomHistoryEntry,
};
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tauri::{
    AppHandle, PhysicalPosition, Position, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const TOAST_LABEL: &str = "toast";
const CONFIRM_LABEL: &str = "confirm-close";
static TOAST_SEQ: AtomicU64 = AtomicU64::new(0);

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

#[tauri::command]
pub(crate) async fn send_danmaku(msg: String, ctx: State<'_, AppContext>) -> CmdResult<()> {
    let loc = active_locale(&ctx.runtime);
    ctx.runtime.send_danmaku(&msg).await.map_err(|err| {
        let text = match err {
            SendDanmakuError::NotLoggedIn => i18n::t(loc, "danmaku.err_not_logged_in").into(),
            SendDanmakuError::NotConnected => i18n::t(loc, "danmaku.err_not_connected").into(),
            SendDanmakuError::EmptyMessage => i18n::t(loc, "danmaku.err_empty").into(),
            SendDanmakuError::MessageTooLong { max } => {
                i18n::t_fmt(loc, "danmaku.err_too_long", &[("max", &max.to_string())])
            }
            SendDanmakuError::RateLimited(_) => i18n::t(loc, "danmaku.err_rate_limited").into(),
            SendDanmakuError::AuthExpired(_) => i18n::t(loc, "danmaku.err_auth_expired").into(),
            SendDanmakuError::Rejected(r) | SendDanmakuError::Network(r) => {
                i18n::t_fmt(loc, "danmaku.err_rejected", &[("reason", &r)])
            }
        };
        CmdError(text)
    })
}

fn open_os_target(kind: &str, rt: &DamboRuntime) -> CmdResult<()> {
    match kind {
        "config" => open_config_file_in_os(rt),
        "plugins" => open_dir_in_os(&rt.html_dir),
        "record" => open_dir_in_os(&rt.rec_dir),
        "log" => open_dir_in_os(&rt.log_dir),
        _ => return Err(format!("Unknown folder kind: {kind}").into()),
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn open_plugins_dir(ctx: State<'_, AppContext>) -> CmdResult<()> {
    open_os_target("plugins", &ctx.runtime)
}

#[tauri::command]
pub(crate) async fn open_config_file(ctx: State<'_, AppContext>) -> CmdResult<()> {
    open_os_target("config", &ctx.runtime)
}

#[tauri::command]
pub(crate) async fn open_folder(kind: String, ctx: State<'_, AppContext>) -> CmdResult<()> {
    open_os_target(&kind, &ctx.runtime)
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

struct PopupSpec {
    label: &'static str,
    page: &'static str,
    title: &'static str,
    size: (f64, f64),
    init_js: String,
    update_js: String,
    focus: bool,
    ignore_cursor: bool,
}

fn show_popup_window(app: &AppHandle, spec: PopupSpec) {
    let app_ui = app.clone();
    let _ = app.run_on_main_thread(move || {
        let win = if let Some(existing) = app_ui.win(spec.label) {
            let _ = existing.eval(&spec.update_js);
            Some(existing)
        } else {
            let mut b =
                WebviewWindowBuilder::new(&app_ui, spec.label, WebviewUrl::App(spec.page.into()))
                    .title(spec.title)
                    .inner_size(spec.size.0, spec.size.1)
                    .decorations(false)
                    .transparent(true)
                    .always_on_top(true)
                    .skip_taskbar(true)
                    .resizable(false)
                    .shadow(false)
                    .visible(false)
                    .initialization_script(&spec.init_js);
            if !spec.focus {
                b = b.focused(false);
            }
            b.build().ok()
        };
        if let Some(w) = win {
            if spec.ignore_cursor {
                let _ = w.set_ignore_cursor_events(true);
            }
            let mon = app_ui
                .main_win()
                .and_then(|m| m.current_monitor().ok().flatten())
                .or_else(|| app_ui.primary_monitor().ok().flatten());
            if let Some(m) = mon {
                let s = m.scale_factor().max(0.5);
                let (pw, ph) = (
                    (spec.size.0 * s).round() as i32,
                    (spec.size.1 * s).round() as i32,
                );
                let (x, y) = (
                    m.position().x + (m.size().width as i32 - pw) / 2,
                    m.position().y + (m.size().height as i32 - ph) / 2,
                );
                let _ = w.set_position(Position::Physical(PhysicalPosition::new(x, y)));
            } else {
                let _ = w.center();
            }
            let _ = w.show();
            if spec.focus {
                let _ = w.set_focus();
            }
        }
    });
}

#[tauri::command]
pub(crate) async fn open_close_confirm(
    app: AppHandle,
    ctx: State<'_, AppContext>,
) -> CmdResult<()> {
    let loc = active_locale(&ctx.runtime);
    let json = serde_json::json!({
        "title": i18n::t(loc, "confirm.close_title"),
        "message": i18n::t(loc, "confirm.close_while_live"),
        "cancel": i18n::t(loc, "confirm.cancel"),
        "confirm": i18n::t(loc, "confirm.confirm_close"),
    })
    .to_string();
    show_popup_window(
        &app,
        PopupSpec {
            label: CONFIRM_LABEL,
            page: "confirm-close.html",
            title: "Confirm Close",
            size: (400.0, 186.0),
            init_js: format!("window.__CONFIRM_DATA__ = {json};"),
            update_js: format!("window.__applyConfirmCopy?.({json});"),
            focus: true,
            ignore_cursor: false,
        },
    );
    Ok(())
}

#[tauri::command]
pub(crate) async fn close_close_confirm(app: AppHandle) -> CmdResult<()> {
    let app_ui = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = app_ui.win(CONFIRM_LABEL) {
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
    let json = serde_json::to_string(&clean).unwrap_or_else(|_| "\"\"".into());
    show_popup_window(
        &app,
        PopupSpec {
            label: TOAST_LABEL,
            page: "toast.html",
            title: "Dambo Toast",
            size: (520.0, 72.0),
            init_js: format!("window.__INITIAL_TOAST__ = {json};"),
            update_js: format!("window.__showToast?.({json});"),
            focus: false,
            ignore_cursor: true,
        },
    );
    let app_hide = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(dur)).await;
        if TOAST_SEQ.load(Ordering::Relaxed) != seq {
            return;
        }
        let app_m = app_hide.clone();
        let _ = app_hide.run_on_main_thread(move || {
            if TOAST_SEQ.load(Ordering::Relaxed) == seq
                && let Some(w) = app_m.win(TOAST_LABEL)
            {
                let _ = w.hide();
            }
        });
    });
    Ok(())
}
