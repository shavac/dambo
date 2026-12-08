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
use tauri::{AppHandle, State, WebviewWindow};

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
