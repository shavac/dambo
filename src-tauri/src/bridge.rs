use crate::app_util::{AppExt, CmdResult, EmitExt, MAIN_TRAY, MAIN_WINDOW};
use crate::overlay::{self, OverlayRegistry, PLUGIN_OVERLAY_PREFIX, parse_overlay_label};
use crate::panel::PanelGeometry;
use crate::qr::{QrPollSlot, cancel_qr_poll, ensure_qr_window};
use crate::window_bounds::{BoundsDebouncer, capture_overlay_bounds, overlay_bounds_key};
use crate::{i18n, os, tray};
use dambo_core::DamboRuntime;
use dambo_core::model::RoomStateSnapshot;
use dambo_core::state::normalize_locale;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

pub(crate) struct AppContext {
    pub(crate) runtime: Arc<DamboRuntime>,
    pub(crate) qr_poll_cancel: QrPollSlot,
    pub(crate) panel: Arc<Mutex<PanelGeometry>>,
    pub(crate) overlays: OverlayRegistry,
    pub(crate) bounds: BoundsDebouncer,
    pub(crate) quitting: Arc<AtomicBool>,
}

/// Cleanly terminate the entire Dambo desktop app from either the tray menu or panel close button.
pub(crate) fn quit_app(app: &AppHandle) {
    if let Some(ctx) = app.try_ctx() {
        if ctx.quitting.swap(true, Ordering::SeqCst) {
            return;
        }
        cancel_qr_poll(&ctx.qr_poll_cancel);
        let runtime = ctx.runtime.clone();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            runtime.shutdown_and_wait().await;
            finish_quit(&app);
        });
        return;
    }
    finish_quit(app);
}

fn finish_quit(app: &AppHandle) {
    let app_main = app.clone();
    if app
        .run_on_main_thread(move || {
            let _ = app_main.remove_tray_by_id(MAIN_TRAY);
            for (_, win) in app_main.webview_windows() {
                let _ = win.destroy();
            }
            app_main.exit(0);
        })
        .is_err()
    {
        app.exit(0);
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(600));
        std::process::exit(0);
    });
}

pub(crate) fn active_locale(runtime: &DamboRuntime) -> &'static str {
    i18n::resolve_locale(runtime.state_store.locale().as_deref())
}

pub(crate) fn sync_ui_state_excluding(app: &AppHandle, excluding_label: Option<&str>) {
    let runtime = &app.ctx().runtime;
    tray::sync_macos_dock_policy_with_main_visible(app, excluding_label, None);
    let list = runtime.list_plugins();
    app.emit_main(
        "plugins-updated",
        &overlay::build_plugin_dtos(app, runtime, &list, excluding_label),
    );
    tray::refresh_tray_ui_excluding(app, excluding_label);
}

pub(crate) fn apply_locale_change(
    app: &AppHandle,
    locale_raw: &str,
) -> CmdResult<i18n::I18nPayload> {
    let runtime = &app.ctx().runtime;
    let norm = normalize_locale(locale_raw)
        .ok_or_else(|| format!("Unsupported locale: '{locale_raw}'"))?;
    runtime.set_locale(Some(norm.to_string()))?;
    tray::refresh_tray_ui_excluding(app, None);
    if let Some(qr_win) = app.qr_win() {
        let _ = qr_win.set_title(i18n::t(norm, "qr.window_title"));
    }
    overlay::refresh_open_overlay_meta(app, runtime);
    let payload = i18n::build_payload(norm);
    let _ = app.emit("i18n-updated", &payload);
    sync_ui_state_excluding(app, None);
    Ok(payload)
}

pub(crate) fn handle_window_event(
    window: &tauri::Window,
    event: &WindowEvent,
    runtime: &Arc<DamboRuntime>,
    overlays: &OverlayRegistry,
) {
    let label = window.label();
    match event {
        WindowEvent::CloseRequested { api, .. } if label == MAIN_WINDOW => {
            if window
                .try_ctx()
                .is_some_and(|ctx| ctx.quitting.load(Ordering::SeqCst))
            {
                return;
            }
            api.prevent_close();
            if let Some(main_win) = window.main_win() {
                let _ = tray::hide_main_window_to_tray(&main_win);
            }
        }
        WindowEvent::Resized(_) | WindowEvent::Focused(false)
            if label == MAIN_WINDOW
                && window.is_visible().unwrap_or(false)
                && window.is_minimized().unwrap_or(false) =>
        {
            if let Some(main_win) = window.main_win() {
                let _ = tray::hide_main_window_to_tray(&main_win);
            }
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) if label == MAIN_WINDOW => {
            if window.is_visible().unwrap_or(false)
                && !window.is_minimized().unwrap_or(false)
                && let Some(ctx) = window.try_ctx()
                && let Ok(guard) = ctx.panel.lock()
                && !guard.is_dragging()
                && let Some(bounds) = guard.expanded_bounds_for_window(window)
            {
                ctx.bounds.schedule_save(
                    runtime.clone(),
                    MAIN_WINDOW.to_string(),
                    "default".to_string(),
                    bounds,
                );
            }
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_)
            if label.starts_with(PLUGIN_OVERLAY_PREFIX) =>
        {
            overlays.note_geometry_activity(label);
            if !overlays.is_touch_interacting(label)
                && let Some((plugin_name, role, preset)) = parse_overlay_label(label)
                && let Some(ctx) = window.try_ctx()
                && let Some(bounds) = capture_overlay_bounds(window)
            {
                ctx.bounds.schedule_save(
                    runtime.clone(),
                    overlay_bounds_key(plugin_name, role.as_str()),
                    preset.to_string(),
                    bounds,
                );
            }
        }
        WindowEvent::Destroyed if label.starts_with(PLUGIN_OVERLAY_PREFIX) => {
            let destroyed_label = label.to_string();
            let was_tracked = overlays.remove_window(&destroyed_label);
            if let Some((plugin_name, role, preset)) = parse_overlay_label(&destroyed_label) {
                if let Some(ctx) = window.app_handle().try_ctx() {
                    ctx.bounds
                        .remove_key(&overlay_bounds_key(plugin_name, role.as_str()));
                }
                runtime
                    .instances
                    .unregister_desktop(plugin_name, role, Some(preset));
            }
            if was_tracked {
                let app_c = window.app_handle().clone();
                tauri::async_runtime::spawn(async move {
                    sync_ui_state_excluding(&app_c, Some(&destroyed_label));
                });
            }
        }
        _ => {}
    }
}

pub(crate) fn spawn_runtime_startup(app: AppHandle, runtime: Arc<DamboRuntime>) {
    tauri::async_runtime::spawn(async move {
        if let Err(e) = runtime.start().await {
            log::error!("Failed to start DamboRuntime: {e:#}");
            if let Some(main_win) = app.main_win() {
                let _ = main_win.hide();
            }
            let locale = active_locale(&runtime);
            let title = i18n::t(locale, "startup.error_title");
            let message = if let Some(addr) = DamboRuntime::is_port_in_use_error(&e) {
                i18n::t_fmt(
                    locale,
                    "startup.port_in_use",
                    &[("addr", &addr.to_string())],
                )
            } else {
                i18n::t_fmt(
                    locale,
                    "startup.server_failed",
                    &[("error", &e.to_string())],
                )
            };
            eprintln!("❌ {title}: {message}");
            let _ =
                tokio::task::spawn_blocking(move || os::show_fatal_startup_dialog(title, &message))
                    .await;
            runtime.shutdown_and_wait().await;
            app.exit(1);
            return;
        }

        if runtime.auth.current_session().is_none() {
            let _ = ensure_qr_window(&app, active_locale(&runtime));
            return;
        }
        for (i, delay) in [Some(2u64), Some(5), Some(10), None]
            .into_iter()
            .enumerate()
        {
            match runtime.auth.validate_session().await {
                Ok(state) => {
                    if !state.is_login {
                        let _ = ensure_qr_window(&app, active_locale(&runtime));
                    }
                    return;
                }
                Err(e) => match delay {
                    Some(secs) => {
                        log::warn!(
                            "Startup Bilibili session validation attempt {} failed ({e:#}); retrying in {secs}s",
                            i + 1
                        );
                        tokio::time::sleep(Duration::from_secs(secs)).await;
                    }
                    None => {
                        log::warn!(
                            "Startup Bilibili session validation skipped after retries: {e:#}"
                        )
                    }
                },
            }
        }
    });
}

pub(crate) fn spawn_event_bridges(app: &AppHandle, runtime: &Arc<DamboRuntime>) {
    // 1. Room state, auth state & ACL change IPC forwarder
    let mut room_rx = runtime.room_state_rx();
    let mut auth_rx = runtime.auth_state_rx();
    let mut acl_rx = runtime.plugin_hub.subscribe_acl_changes();
    let (app_ev, rt_ev) = (app.clone(), runtime.clone());
    tauri::async_runtime::spawn(async move {
        let mut last_tooltip = String::new();
        let mut last_emitted: Option<RoomStateSnapshot> = None;
        let mut last_like_emit = std::time::Instant::now()
            .checked_sub(Duration::from_secs(2))
            .unwrap_or_else(std::time::Instant::now);
        let mut emit_room = |state: &RoomStateSnapshot| {
            let only_like_changed = last_emitted.as_ref().is_some_and(|prev| {
                prev.room_id == state.room_id
                    && prev.room_uname == state.room_uname
                    && prev.room_title == state.room_title
                    && prev.is_live == state.is_live
                    && prev.connected == state.connected
                    && prev.live_start_time == state.live_start_time
            });
            if only_like_changed && last_like_emit.elapsed() < Duration::from_secs(1) {
                return;
            }
            last_like_emit = std::time::Instant::now();
            last_emitted = Some(state.clone());
            app_ev.emit_main("room_state_changed", state);
            let tooltip = tray::format_tray_tooltip(active_locale(&rt_ev), state);
            if tooltip != last_tooltip {
                last_tooltip = tooltip.clone();
                let app_main = app_ev.clone();
                let _ = app_ev.run_on_main_thread(move || {
                    if app_main
                        .try_ctx()
                        .is_some_and(|ctx| ctx.quitting.load(Ordering::SeqCst))
                    {
                        return;
                    }
                    if let Some(tray) = app_main.tray_by_id(MAIN_TRAY) {
                        let _ = tray.set_tooltip(Some(&tooltip));
                    }
                });
            }
        };
        emit_room(&room_rx.borrow());
        app_ev.emit_main("auth_state_changed", &*auth_rx.borrow());
        loop {
            tokio::select! {
                res = room_rx.changed() => {
                    if res.is_err() { break; }
                    emit_room(&room_rx.borrow());
                }
                res = auth_rx.changed() => {
                    if res.is_err() { break; }
                    app_ev.emit_main("auth_state_changed", &*auth_rx.borrow());
                }
                res = acl_rx.recv() => match res {
                    Ok(()) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        app_ev.emit_main("acl-updated", ());
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    });

    // 2. Consolidated persisted state / preset / plugin / open-instance UI sync watcher
    let mut state_rx = runtime.state_rx();
    let mut presets_rx = runtime.presets_rx();
    let mut plugins_rx = runtime.plugins_rx();
    let mut inst_rx = runtime.instances.subscribe();
    let (app_sync, rt_sync) = (app.clone(), runtime.clone());
    let mut last_disabled = runtime.state_store.disabled_plugins();
    tauri::async_runtime::spawn(async move {
        loop {
            let should_sync = tokio::select! {
                res = state_rx.changed() => {
                    if res.is_err() { break; }
                    app_sync.emit_main("app_state_changed", &*state_rx.borrow());
                    let next_disabled = rt_sync.state_store.disabled_plugins();
                    let disabled_changed = next_disabled != last_disabled;
                    if disabled_changed {
                        for name in next_disabled.difference(&last_disabled) {
                            overlay::close_all_desktop_windows_for_plugin(&app_sync, &rt_sync, name);
                        }
                        last_disabled = next_disabled;
                        true
                    } else {
                        tray::refresh_tray_ui_excluding(&app_sync, None);
                        false
                    }
                }
                res = presets_rx.changed() => { if res.is_err() { break; } true }
                res = plugins_rx.changed() => { if res.is_err() { break; } true }
                res = inst_rx.changed() => {
                    if res.is_err() { break; }
                    tokio::time::sleep(Duration::from_millis(80)).await;
                    let _ = *inst_rx.borrow_and_update();
                    true
                }
            };
            if should_sync {
                sync_ui_state_excluding(&app_sync, None);
            }
        }
    });
}
