mod i18n;
mod os;
mod overlay;
mod panel;
mod qr;
mod tray;

use crate::os::{open_config_file_in_os, open_dir_in_os};
use crate::overlay::{
    PluginDto, build_plugin_dtos, close_plugin_desktop_window, open_plugin_desktop_window,
    open_plugin_manage_page, open_url, sync_open_overlays_to_scene,
};
use crate::panel::PanelGeometry;
use crate::qr::{QrPollSlot, cancel_qr_poll, ensure_qr_window, start_qr_poll_flow};
use crate::tray::{
    build_tray_menu_excluding, handle_tray_menu_event, refresh_tray_ui_excluding,
    toggle_main_window,
};
use dambo_core::DamboRuntime;
use dambo_core::active_plugins::GlobalActivePluginsSnapshot;
use dambo_core::api::AclStatus;
use dambo_core::auth::SendDanmakuError;
use dambo_core::config::parse_log_level;
use dambo_core::model::{InitialUiState, RoomOptionsPayload, RoomStateSnapshot};
use dambo_core::scene::SceneSummaryDto;
use dambo_core::state::{RoomHistoryEntry, normalize_locale};
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};

pub(crate) struct AppContext {
    pub(crate) runtime: Arc<DamboRuntime>,
    qr_poll_cancel: QrPollSlot,
    pub(crate) panel: Arc<Mutex<PanelGeometry>>,
    pub(crate) overlays: overlay::OverlayRegistry,
}

pub(crate) fn active_locale(runtime: &DamboRuntime) -> &'static str {
    i18n::resolve_locale(runtime.state_store.locale().as_deref())
}

pub(crate) fn sync_plugin_ui_state(
    app: &AppHandle,
    runtime: &DamboRuntime,
    excluding_label: Option<&str>,
) {
    #[cfg(target_os = "macos")]
    tray::sync_macos_dock_policy_with_main_visible(app, excluding_label, None);
    let list = runtime.list_plugins();
    let _ = app.emit_to(
        "main",
        "plugins-updated",
        &build_plugin_dtos(app, runtime, &list, excluding_label),
    );
    refresh_tray_ui_excluding(app, runtime, excluding_label);
}

pub(crate) fn apply_locale_change(
    app: &AppHandle,
    runtime: &DamboRuntime,
    locale_raw: &str,
) -> Result<i18n::I18nPayload, String> {
    let norm = normalize_locale(locale_raw)
        .ok_or_else(|| format!("Unsupported locale: '{locale_raw}'"))?;
    runtime
        .set_locale(Some(norm.to_string()))
        .map_err(|e| e.to_string())?;
    refresh_tray_ui_excluding(app, runtime, None);
    if let Some(qr_win) = app.get_webview_window("bili-qr-login") {
        let _ = qr_win.set_title(i18n::t(norm, "qr.window_title"));
    }
    overlay::refresh_open_overlay_meta(app, runtime);
    let payload = i18n::build_payload(norm);
    let _ = app.emit("i18n-updated", &payload);
    Ok(payload)
}

#[derive(Clone, Serialize)]
pub(crate) struct ScenesStateDto {
    pub(crate) active_scene: u32,
    pub(crate) active_scene_slug: Option<String>,
    pub(crate) scenes: Vec<SceneSummaryDto>,
    pub(crate) active_plugins: GlobalActivePluginsSnapshot,
}

pub(crate) fn build_scenes_state(runtime: &DamboRuntime) -> ScenesStateDto {
    let active_scene = runtime.active_scene();
    ScenesStateDto {
        active_scene,
        active_scene_slug: runtime.scene_store.slug_for_id(active_scene),
        scenes: runtime.scene_store.list_summaries_sync(
            active_scene,
            &runtime.plugins,
            &runtime.plugin_store,
            &runtime.instances,
        ),
        active_plugins: runtime.active_plugins_snapshot(),
    }
}

pub(crate) fn sync_scene_ui_state_excluding(
    app: &AppHandle,
    runtime: &DamboRuntime,
    excluding_label: Option<&str>,
) {
    let payload = build_scenes_state(runtime);
    let _ = app.emit_to("main", "scenes-updated", &payload);
    let _ = app.emit_to("main", "active-plugins-updated", &payload.active_plugins);
    sync_plugin_ui_state(app, runtime, excluding_label);
}

#[tauri::command]
async fn get_initial_state(ctx: State<'_, AppContext>) -> Result<InitialUiState, String> {
    Ok(ctx.runtime.initial_ui_state())
}

#[tauri::command]
async fn get_scenes(ctx: State<'_, AppContext>) -> Result<ScenesStateDto, String> {
    Ok(build_scenes_state(&ctx.runtime))
}

#[tauri::command]
async fn get_active_plugins(
    scene_ref: Option<String>,
    ctx: State<'_, AppContext>,
) -> Result<serde_json::Value, String> {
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
        return serde_json::to_value(summary).map_err(|e| e.to_string());
    }
    serde_json::to_value(ctx.runtime.active_plugins_snapshot()).map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_active_scene(
    scene_id: u32,
    ctx: State<'_, AppContext>,
) -> Result<ScenesStateDto, String> {
    ctx.runtime
        .set_active_scene(scene_id)
        .map_err(|e| e.to_string())?;
    Ok(build_scenes_state(&ctx.runtime))
}

#[tauri::command]
async fn open_scenes_manage(ctx: State<'_, AppContext>) -> Result<String, String> {
    Ok(open_url(ctx.runtime.scenes_url()))
}

#[tauri::command]
async fn open_scene_detail(scene_id: u32, ctx: State<'_, AppContext>) -> Result<String, String> {
    Ok(open_url(ctx.runtime.scene_detail_url(scene_id)))
}

#[tauri::command]
async fn get_plugins(app: AppHandle, ctx: State<'_, AppContext>) -> Result<Vec<PluginDto>, String> {
    Ok(build_plugin_dtos(
        &app,
        &ctx.runtime,
        &ctx.runtime.list_plugins(),
        None,
    ))
}

#[tauri::command]
async fn get_lan_urls(
    path: Option<String>,
    include_token: Option<bool>,
    ctx: State<'_, AppContext>,
) -> Result<dambo_core::net::LanUrlsPayload, String> {
    Ok(dambo_core::net::build_lan_urls(
        &ctx.runtime.config.server,
        path.as_deref(),
        include_token.unwrap_or(true),
    ))
}

#[tauri::command]
async fn open_plugin_desktop(
    app: AppHandle,
    plugin_name: String,
    ctx: State<'_, AppContext>,
) -> Result<(), String> {
    open_plugin_desktop_window(&app, &ctx.runtime, &plugin_name)
}

#[tauri::command]
async fn close_plugin_desktop(
    app: AppHandle,
    plugin_name: String,
    ctx: State<'_, AppContext>,
) -> Result<(), String> {
    close_plugin_desktop_window(&app, &ctx.runtime, &plugin_name)
}

#[tauri::command]
async fn open_plugin_manage(
    plugin_name: String,
    ctx: State<'_, AppContext>,
) -> Result<String, String> {
    open_plugin_manage_page(&ctx.runtime, &plugin_name)
}

#[tauri::command]
async fn open_plugins_dir(ctx: State<'_, AppContext>) -> Result<(), String> {
    open_dir_in_os(&ctx.runtime.html_dir);
    Ok(())
}

#[tauri::command]
async fn open_admin_console(
    view: Option<String>,
    ctx: State<'_, AppContext>,
) -> Result<String, String> {
    Ok(open_url(ctx.runtime.admin_url(view.as_deref())))
}

#[tauri::command]
async fn get_pending_acl_count(ctx: State<'_, AppContext>) -> Result<usize, String> {
    Ok(ctx
        .runtime
        .plugin_store
        .list_all_acl()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|r| r.status == AclStatus::Pending)
        .count())
}

#[tauri::command]
async fn get_i18n(ctx: State<'_, AppContext>) -> Result<i18n::I18nPayload, String> {
    Ok(i18n::build_payload(active_locale(&ctx.runtime)))
}

#[tauri::command]
async fn set_locale(
    app: AppHandle,
    locale: String,
    ctx: State<'_, AppContext>,
) -> Result<i18n::I18nPayload, String> {
    apply_locale_change(&app, &ctx.runtime, &locale)
}

#[tauri::command]
async fn switch_room(target: String, ctx: State<'_, AppContext>) -> Result<u64, String> {
    ctx.runtime
        .switch_room(&target)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn fetch_room_options(ctx: State<'_, AppContext>) -> Result<RoomOptionsPayload, String> {
    Ok(ctx.runtime.fetch_room_options().await)
}

#[tauri::command]
async fn remove_history_room(
    room_id: u64,
    ctx: State<'_, AppContext>,
) -> Result<Vec<RoomHistoryEntry>, String> {
    ctx.runtime
        .remove_history_room(room_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_record_raw(enabled: bool, ctx: State<'_, AppContext>) -> Result<bool, String> {
    ctx.runtime
        .set_record_raw(enabled)
        .map_err(|e| e.to_string())?;
    Ok(ctx.runtime.is_record_raw_enabled())
}

fn format_send_danmaku_error(locale: &str, err: SendDanmakuError) -> String {
    match err {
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
    }
}

#[tauri::command]
async fn send_danmaku(msg: String, ctx: State<'_, AppContext>) -> Result<(), String> {
    let locale = active_locale(&ctx.runtime);
    ctx.runtime
        .send_danmaku(&msg)
        .await
        .map_err(|e| format_send_danmaku_error(locale, e))
}

#[tauri::command]
async fn open_config_file(ctx: State<'_, AppContext>) -> Result<(), String> {
    open_config_file_in_os(&ctx.runtime);
    Ok(())
}

#[tauri::command]
async fn open_folder(kind: String, ctx: State<'_, AppContext>) -> Result<(), String> {
    match kind.as_str() {
        "config" => open_config_file_in_os(&ctx.runtime),
        "record" => open_dir_in_os(&ctx.runtime.rec_dir),
        "log" => open_dir_in_os(&ctx.runtime.log_dir),
        _ => return Err(format!("Unknown folder kind: {kind}")),
    }
    Ok(())
}

#[tauri::command]
async fn set_always_on_top(
    window: tauri::WebviewWindow,
    always_on_top: bool,
) -> Result<bool, String> {
    window
        .set_always_on_top(always_on_top)
        .map_err(|e| e.to_string())?;
    Ok(always_on_top)
}

#[tauri::command]
async fn open_qr_login(app: AppHandle, ctx: State<'_, AppContext>) -> Result<(), String> {
    if ctx.runtime.auth.current_state().is_login {
        let _ = ctx.runtime.auth.logout();
    }
    if !ensure_qr_window(&app, active_locale(&ctx.runtime))? {
        start_qr_poll_flow(app, ctx.runtime.clone(), ctx.qr_poll_cancel.clone()).await?;
    }
    Ok(())
}

#[tauri::command]
async fn refresh_qr_code(app: AppHandle, ctx: State<'_, AppContext>) -> Result<(), String> {
    start_qr_poll_flow(app, ctx.runtime.clone(), ctx.qr_poll_cancel.clone()).await
}

#[tauri::command]
async fn minimize_window(window: tauri::WebviewWindow) -> Result<(), String> {
    tray::hide_main_window_to_tray(&window)
}

#[tauri::command]
async fn close_window(app: AppHandle, ctx: State<'_, AppContext>) -> Result<(), String> {
    cancel_qr_poll(&ctx.qr_poll_cancel);
    ctx.runtime.shutdown();
    app.exit(0);
    Ok(())
}

fn build_log_plugin(
    log_level: log::LevelFilter,
    log_dir: &Path,
) -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let builder = tauri_plugin_log::Builder::new().level(log_level.min(log::LevelFilter::Warn));
    let builder = match std::env::var("RUST_LOG") {
        Ok(val) if !val.trim().is_empty() => val
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .fold(builder, |b, d| match d.split_once('=') {
                Some((target, lvl)) => b.level_for(target.trim().to_string(), parse_log_level(lvl)),
                None => b.level(parse_log_level(d)),
            }),
        _ => ["dambo_core", "dambo_ui", "dambo"]
            .into_iter()
            .fold(builder, |b, target| b.level_for(target, log_level)),
    };

    let file_target = if std::fs::create_dir_all(log_dir).is_ok() {
        Target::new(TargetKind::Folder {
            path: log_dir.to_path_buf(),
            file_name: Some("dambo".to_string()),
        })
    } else {
        Target::new(TargetKind::LogDir {
            file_name: Some("dambo".to_string()),
        })
    };

    builder
        .clear_targets()
        .target(Target::new(TargetKind::Stdout))
        .target(file_target)
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .max_file_size(5 * 1024 * 1024)
        .rotation_strategy(RotationStrategy::KeepSome(5))
        .build()
}

pub fn run(config_path: &str) {
    let runtime = Arc::new(
        DamboRuntime::from_config_path(config_path)
            .expect("Failed to initialize DamboRuntime from config"),
    );
    let qr_poll_cancel: QrPollSlot = Arc::new(Mutex::new(None));
    let overlays = overlay::OverlayRegistry::default();
    let (rt_win_event, overlays_win_event) = (runtime.clone(), overlays.clone());

    tauri::Builder::default()
        .plugin(build_log_plugin(runtime.config.log.level_filter(), &runtime.log_dir))
        .plugin(overlay::init_overlay_plugin())
        .manage(AppContext {
            runtime: runtime.clone(),
            qr_poll_cancel: qr_poll_cancel.clone(),
            panel: Arc::new(Mutex::new(PanelGeometry::default())),
            overlays,
        })
        .on_window_event(move |window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                if let Some(main_win) = window.app_handle().get_webview_window("main") {
                    let _ = tray::hide_main_window_to_tray(&main_win);
                }
            }
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(false) if window.label() == "main" => {
                if window.is_visible().unwrap_or(false)
                    && window.is_minimized().unwrap_or(false)
                    && let Some(main_win) = window.app_handle().get_webview_window("main")
                {
                    let _ = tray::hide_main_window_to_tray(&main_win);
                }
            }
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
                if window.label().starts_with(overlay::PLUGIN_OVERLAY_PREFIX) =>
            {
                overlays_win_event.note_geometry_activity(window.label());
            }
            tauri::WindowEvent::Destroyed if window.label().starts_with(overlay::PLUGIN_OVERLAY_PREFIX) => {
                let destroyed_label = window.label().to_string();
                overlays_win_event.remove_window(&destroyed_label);
                if let Some(plugin_name) = overlay::overlay_plugin_name_from_label(&destroyed_label) {
                    rt_win_event.instances.unregister_desktop(plugin_name);
                }
                let (app_c, rt_c) = (window.app_handle().clone(), rt_win_event.clone());
                tauri::async_runtime::spawn(async move {
                    sync_scene_ui_state_excluding(&app_c, &rt_c, Some(&destroyed_label));
                });
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            get_initial_state, get_scenes, get_active_plugins, set_active_scene,
            open_scenes_manage, open_scene_detail, get_plugins, get_lan_urls,
            open_plugin_desktop, close_plugin_desktop, open_plugin_manage, open_plugins_dir,
            open_admin_console, get_pending_acl_count, get_i18n, set_locale,
            switch_room, fetch_room_options, remove_history_room, set_record_raw, send_danmaku,
            panel::set_panel_height, panel::sync_panel_min_width, panel::set_panel_width,
            panel::set_panel_mini_mode, panel::set_panel_mini_width,
            panel::begin_panel_move, panel::move_panel_by, panel::end_panel_move,
            open_config_file, open_folder, set_always_on_top,
            open_qr_login, refresh_qr_code, minimize_window, close_window,
        ])
        .setup(move |app| {
            let app_handle = app.handle().clone();
            if let Some(main_win) = app_handle.get_webview_window("main") {
                let _ = main_win.set_shadow(false);
            }

            // 1. Start dambo-core pipeline, plugin watcher & Axum dual-channel server
            let (rt_start, app_start) = (runtime.clone(), app_handle.clone());
            tauri::async_runtime::spawn(async move {
                if let Err(e) = rt_start.start().await {
                    log::error!("Failed to start DamboRuntime: {e:#}");
                    if let Some(main_win) = app_start.get_webview_window("main") {
                        let _ = main_win.hide();
                    }
                    let locale = active_locale(&rt_start);
                    let title = i18n::t(locale, "startup.error_title");
                    let message = if let Some(addr) = DamboRuntime::is_port_in_use_error(&e) {
                        i18n::t_fmt(locale, "startup.port_in_use", &[("addr", &addr.to_string())])
                    } else {
                        i18n::t_fmt(locale, "startup.server_failed", &[("error", &e.to_string())])
                    };
                    eprintln!("❌ {title}: {message}");
                    let _ = tokio::task::spawn_blocking(move || os::show_fatal_startup_dialog(title, &message)).await;
                    rt_start.shutdown();
                    app_start.exit(1);
                    return;
                }

                // 2. Startup silent Bilibili cookie check with retries; pop up QR window if missing or expired
                if rt_start.auth.current_session().is_none() {
                    let _ = ensure_qr_window(&app_start, active_locale(&rt_start));
                    return;
                }
                for (i, delay) in [Some(2u64), Some(5), Some(10), None].into_iter().enumerate() {
                    match rt_start.auth.validate_session().await {
                        Ok(state) => {
                            if !state.is_login {
                                let _ = ensure_qr_window(&app_start, active_locale(&rt_start));
                            }
                            return;
                        }
                        Err(e) => match delay {
                            Some(secs) => {
                                log::warn!("Startup Bilibili session validation attempt {} failed ({e:#}); retrying in {secs}s", i + 1);
                                tokio::time::sleep(Duration::from_secs(secs)).await;
                            }
                            None => log::warn!("Startup Bilibili session validation skipped after retries: {e:#}"),
                        },
                    }
                }
            });

            // 3. Build system tray icon & localized Plugin / Language submenus
            let menu = build_tray_menu_excluding(&app_handle, &runtime, None)?;
            let (rt_menu, qr_menu) = (runtime.clone(), qr_poll_cancel.clone());
            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .tooltip(i18n::t(active_locale(&runtime), "tray.tooltip_disconnected"))
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        toggle_main_window(tray.app_handle());
                    }
                })
                .on_menu_event(move |app, event| {
                    handle_tray_menu_event(app, event.id().as_ref(), &rt_menu, &qr_menu);
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            // 4. IPC forwarders for room_state_changed, auth_state_changed & acl-updated
            let mut room_rx = runtime.room_state_rx();
            let mut auth_rx = runtime.auth_state_rx();
            let mut acl_rx = runtime.plugin_hub.subscribe_acl_changes();
            let (app_ev, rt_ev) = (app_handle.clone(), runtime.clone());
            tauri::async_runtime::spawn(async move {
                let emit_room = |state: &RoomStateSnapshot| {
                    let _ = app_ev.emit_to("main", "room_state_changed", state);
                    if let Some(tray) = app_ev.tray_by_id("main-tray") {
                        let _ = tray.set_tooltip(Some(&tray::format_tray_tooltip(active_locale(&rt_ev), state)));
                    }
                };
                emit_room(&room_rx.borrow().clone());
                let _ = app_ev.emit_to("main", "auth_state_changed", &auth_rx.borrow().clone());
                loop {
                    tokio::select! {
                        res = room_rx.changed() => {
                            if res.is_err() { break; }
                            emit_room(&room_rx.borrow().clone());
                        }
                        res = auth_rx.changed() => {
                            if res.is_err() { break; }
                            let _ = app_ev.emit_to("main", "auth_state_changed", &auth_rx.borrow().clone());
                        }
                        res = acl_rx.recv() => match res {
                            Ok(()) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                                let _ = app_ev.emit_to("main", "acl-updated", ());
                            }
                            Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                        }
                    }
                }
            });

            // 5. Consolidated persisted state / scene / config / plugin / open-instance UI sync watcher
            let mut state_rx = runtime.state_rx();
            let mut scenes_rx = runtime.scenes_rx();
            let mut scene_cfg_rx = runtime.scene_store.subscribe_config_rev();
            let mut plugins_rx = runtime.plugins_rx();
            let mut inst_rx = runtime.instances.subscribe();
            let (app_sync, rt_sync) = (app_handle.clone(), runtime.clone());
            let mut last_active_scene = runtime.active_scene();
            tauri::async_runtime::spawn(async move {
                loop {
                    let should_sync_scene = tokio::select! {
                        res = state_rx.changed() => {
                            if res.is_err() { break; }
                            let persisted = state_rx.borrow().clone();
                            let next_scene = rt_sync.active_scene();
                            let _ = app_sync.emit_to("main", "app_state_changed", &persisted);
                            if next_scene != last_active_scene {
                                last_active_scene = next_scene;
                                sync_open_overlays_to_scene(&app_sync, &rt_sync, next_scene);
                                true
                            } else {
                                refresh_tray_ui_excluding(&app_sync, &rt_sync, None);
                                false
                            }
                        }
                        res = scenes_rx.changed() => { if res.is_err() { break; } true }
                        res = scene_cfg_rx.changed() => { if res.is_err() { break; } true }
                        res = plugins_rx.changed() => { if res.is_err() { break; } true }
                        res = inst_rx.changed() => {
                            if res.is_err() { break; }
                            tokio::time::sleep(Duration::from_millis(80)).await;
                            let _ = *inst_rx.borrow_and_update();
                            true
                        }
                    };
                    if should_sync_scene {
                        sync_scene_ui_state_excluding(&app_sync, &rt_sync, None);
                    }
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running dambo tauri application");
}
