mod app_util;
mod bridge;
mod commands;
mod i18n;
mod os;
mod overlay;
mod panel;
mod qr;
#[cfg(test)]
mod tests;
mod tray;
mod window_bounds;

use crate::app_util::AppExt;
use crate::bridge::{AppContext, handle_window_event, spawn_event_bridges, spawn_runtime_startup};
use crate::panel::PanelGeometry;
use crate::qr::QrPollSlot;
use dambo_core::DamboRuntime;
use dambo_core::config::parse_log_level;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};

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
        .plugin(build_log_plugin(
            runtime.config.log.level_filter(),
            &runtime.log_dir,
        ))
        .plugin(overlay::init_overlay_plugin())
        .manage(AppContext {
            runtime: runtime.clone(),
            qr_poll_cancel: qr_poll_cancel.clone(),
            panel: Arc::new(Mutex::new(PanelGeometry::default())),
            overlays,
            bounds: window_bounds::BoundsDebouncer::default(),
            quitting: Arc::new(AtomicBool::new(false)),
        })
        .on_window_event(move |window, event| {
            handle_window_event(window, event, &rt_win_event, &overlays_win_event);
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_initial_state,
            commands::get_scenes,
            commands::get_active_plugins,
            commands::set_active_scene,
            commands::open_scenes_manage,
            commands::open_scene_detail,
            commands::get_plugins,
            commands::get_lan_urls,
            overlay::open_plugin_desktop,
            overlay::close_plugin_desktop,
            overlay::open_plugin_manage,
            commands::open_plugins_dir,
            commands::open_admin_console,
            commands::get_pending_acl_count,
            commands::get_i18n,
            commands::set_locale,
            commands::switch_room,
            commands::fetch_room_options,
            commands::remove_history_room,
            commands::set_record_raw,
            commands::send_danmaku,
            panel::set_panel_height,
            panel::sync_panel_min_width,
            panel::set_panel_width,
            panel::set_panel_mini_mode,
            panel::set_panel_mini_width,
            panel::begin_panel_move,
            panel::move_panel_by,
            panel::end_panel_move,
            commands::open_config_file,
            commands::open_folder,
            commands::set_always_on_top,
            commands::show_toast,
            commands::open_close_confirm,
            commands::close_close_confirm,
            qr::open_qr_login,
            qr::refresh_qr_code,
            tray::minimize_window,
            commands::close_window,
        ])
        .setup(move |app| {
            let app_handle = app.handle().clone();
            if let Some(main_win) = app_handle.main_win() {
                let _ = main_win.set_shadow(false);
            }
            window_bounds::restore_panel_bounds_for_scene(
                &app_handle,
                &runtime,
                runtime.active_scene(),
            );
            spawn_runtime_startup(app_handle.clone(), runtime.clone());
            tray::init_tray(app, &runtime, &qr_poll_cancel)?;
            spawn_event_bridges(&app_handle, &runtime);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running dambo tauri application");
}
