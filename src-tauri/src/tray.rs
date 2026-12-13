use crate::app_util::{AppExt, CmdError, CmdResult, MAIN_TRAY, focus_window};
use crate::bridge::{active_locale, apply_locale_change, quit_app};
use crate::i18n;
use crate::os::{copy_to_clipboard, open_config_file_in_os, open_dir_in_os};
use crate::overlay::{
    close_plugin_desktop_window, is_plugin_desktop_open, open_plugin_desktop_window,
    open_plugin_manage_page, open_url,
};
use crate::qr::{self, QrPollSlot};
use dambo_core::DamboRuntime;
use dambo_core::model::RoomStateSnapshot;
use dambo_core::plugin::PluginInfo;
use dambo_core::state::RoomHistoryEntry;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use tauri::menu::{
    CheckMenuItemBuilder, Menu, MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem,
    SubmenuBuilder,
};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewWindow};

pub(crate) fn format_room_identity(state: &RoomStateSnapshot) -> String {
    let head = if state.room_uname.is_empty() {
        state.room_id.to_string()
    } else {
        format!("{}({})", state.room_id, state.room_uname)
    };
    if state.room_title.is_empty() {
        head
    } else {
        format!("{head}: {}", state.room_title)
    }
}

pub(crate) fn format_tray_tooltip(locale: &str, state: &RoomStateSnapshot) -> String {
    if state.room_id == 0 {
        return i18n::t(locale, "tray.tooltip_disconnected").to_string();
    }
    let identity = format_room_identity(state);
    let key = if !state.connected {
        "tray.tooltip_offline_room"
    } else if state.is_live {
        "tray.tooltip_live"
    } else {
        "tray.tooltip_standby"
    };
    i18n::t_fmt(locale, key, &[("room", &identity)])
}

pub(crate) fn format_history_menu_label(entry: &RoomHistoryEntry) -> String {
    match (entry.uname.is_empty(), entry.title.is_empty()) {
        (true, true) => entry.room_id.to_string(),
        (false, true) => format!("{} ({})", entry.room_id, entry.uname),
        (true, false) => format!("{}: {}", entry.room_id, entry.title),
        (false, false) => format!("{} ({}) - {}", entry.room_id, entry.uname, entry.title),
    }
}

fn disabled_menu_item(
    app: &AppHandle,
    id: &str,
    label: &str,
) -> tauri::Result<MenuItem<tauri::Wry>> {
    MenuItemBuilder::with_id(id, label)
        .enabled(false)
        .build(app)
}

fn append_plugin_submenus<'a>(
    app: &'a AppHandle,
    plugin_sub: SubmenuBuilder<'a, tauri::Wry, AppHandle>,
    plugins: &[&PluginInfo],
    locale: &str,
    excluding_label: Option<&str>,
) -> tauri::Result<SubmenuBuilder<'a, tauri::Wry, AppHandle>> {
    plugins.iter().try_fold(plugin_sub, |sub, p| {
        let is_open = is_plugin_desktop_open(app, &p.name, excluding_label);
        let title = p.display_title_for_locale(locale);
        let sub_label = if is_open {
            format!("● {title} ({})", p.route)
        } else {
            format!("{title} ({})", p.route)
        };
        let (toggle_id, toggle_label) = if is_open {
            (
                format!("plugin:close_desktop:{}", p.name),
                i18n::t(locale, "tray.plugin_close_desktop"),
            )
        } else {
            (
                format!("plugin:open_desktop:{}", p.name),
                i18n::t(locale, "tray.plugin_open_desktop"),
            )
        };
        let item_sub = SubmenuBuilder::new(app, sub_label)
            .text(toggle_id, toggle_label)
            .text(
                format!("plugin:open_manage:{}", p.name),
                i18n::t(locale, "tray.plugin_open_manage"),
            )
            .text(
                format!("plugin:copy_url:{}", p.name),
                i18n::t(locale, "tray.plugin_copy_url"),
            )
            .build()?;
        Ok(sub.item(&item_sub))
    })
}

pub(crate) fn build_tray_menu_excluding(
    app: &AppHandle,
    runtime: &DamboRuntime,
    excluding_label: Option<&str>,
) -> tauri::Result<Menu<tauri::Wry>> {
    let persisted = runtime.state_store.snapshot();
    let locale = i18n::resolve_locale(persisted.locale.as_deref());
    let plugins = runtime.list_plugins();

    let recent_sub = SubmenuBuilder::new(app, i18n::t(locale, "tray.recent_rooms"));
    let recent_menu = if persisted.room_history.is_empty() {
        recent_sub
            .item(&disabled_menu_item(
                app,
                "recent_empty",
                i18n::t(locale, "tray.recent_empty"),
            )?)
            .build()?
    } else {
        persisted
            .room_history
            .iter()
            .try_fold(recent_sub, |sub, entry| {
                let item = CheckMenuItemBuilder::with_id(
                    format!("room:{}", entry.room_id),
                    format_history_menu_label(entry),
                )
                .checked(persisted.current_room_id == Some(entry.room_id))
                .build(app)?;
                Ok::<_, tauri::Error>(sub.item(&item))
            })?
            .build()?
    };

    let active_scene = runtime.active_scene();
    let scene_menu = runtime
        .scene_store
        .list()
        .iter()
        .filter(|s| s.visible)
        .try_fold(
            SubmenuBuilder::new(app, i18n::t(locale, "tray.scene_menu")),
            |sub, s| {
                let name = i18n::scene_display_name(
                    locale,
                    s.preset_key.as_deref(),
                    s.slug.as_deref(),
                    &s.name,
                );
                let label = match s.slug.as_deref() {
                    Some(slug) if !slug.is_empty() => format!("{name} ({slug})"),
                    _ => format!("{name} (#{})", s.id),
                };
                let item = CheckMenuItemBuilder::with_id(format!("scene:select:{}", s.id), label)
                    .checked(s.id == active_scene)
                    .build(app)?;
                Ok::<_, tauri::Error>(sub.item(&item))
            },
        )?
        .item(&PredefinedMenuItem::separator(app)?)
        .text(
            "scene:open_manage",
            i18n::t(locale, "tray.scene_open_manage"),
        )
        .build()?;

    let mut plugin_sub = SubmenuBuilder::new(app, i18n::t(locale, "tray.plugin_menu"));
    let enabled_plugins: Vec<&PluginInfo> = plugins
        .iter()
        .filter(|p| !runtime.state_store.is_plugin_disabled(&p.name))
        .collect();
    if enabled_plugins.is_empty() {
        plugin_sub = plugin_sub.item(&disabled_menu_item(
            app,
            "plugin_empty",
            i18n::t(locale, "tray.plugin_empty"),
        )?);
    } else {
        let (builtin, custom): (Vec<&PluginInfo>, Vec<&PluginInfo>) =
            enabled_plugins.into_iter().partition(|p| p.is_builtin);
        plugin_sub = append_plugin_submenus(app, plugin_sub, &builtin, locale, excluding_label)?;
        if !builtin.is_empty() && !custom.is_empty() {
            plugin_sub = plugin_sub.item(&PredefinedMenuItem::separator(app)?);
        }
        plugin_sub = append_plugin_submenus(app, plugin_sub, &custom, locale, excluding_label)?;
    }
    let plugin_menu = plugin_sub
        .item(&PredefinedMenuItem::separator(app)?)
        .text("plugin:open_dir", i18n::t(locale, "tray.plugin_open_dir"))
        .build()?;

    let lang_menu = i18n::SUPPORTED_LOCALES
        .iter()
        .try_fold(
            SubmenuBuilder::new(app, i18n::t(locale, "tray.language_menu")),
            |sub, &(code, native_label)| {
                let item =
                    CheckMenuItemBuilder::with_id(format!("i18n:set_locale:{code}"), native_label)
                        .checked(locale == code)
                        .build(app)?;
                Ok::<_, tauri::Error>(sub.item(&item))
            },
        )?
        .build()?;

    let record_raw_item =
        CheckMenuItemBuilder::with_id("toggle_record_raw", i18n::t(locale, "tray.record_raw"))
            .checked(runtime.is_record_raw_enabled())
            .build(app)?;

    MenuBuilder::new(app)
        .item(&lang_menu)
        .item(&PredefinedMenuItem::separator(app)?)
        .text("toggle_panel", i18n::t(locale, "tray.toggle_panel"))
        .text("open_admin_console", i18n::t(locale, "tray.open_admin"))
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&recent_menu)
        .item(&scene_menu)
        .item(&plugin_menu)
        .text("relogin", i18n::t(locale, "tray.relogin"))
        .item(&PredefinedMenuItem::separator(app)?)
        .item(&record_raw_item)
        .text("open_config_file", i18n::t(locale, "tray.open_config"))
        .text("open_rec_dir", i18n::t(locale, "tray.open_records"))
        .text("open_log_dir", i18n::t(locale, "tray.open_logs"))
        .item(&PredefinedMenuItem::separator(app)?)
        .text("quit", i18n::t(locale, "tray.quit"))
        .build()
}

pub(crate) fn init_tray(
    app: &tauri::App,
    runtime: &Arc<DamboRuntime>,
    qr_slot: &QrPollSlot,
) -> tauri::Result<()> {
    let app_handle = app.handle();
    let menu = build_tray_menu_excluding(app_handle, runtime, None)?;
    let (rt_menu, qr_menu) = (runtime.clone(), qr_slot.clone());
    let mut tray_builder = TrayIconBuilder::with_id(MAIN_TRAY)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip(i18n::t(active_locale(runtime), "tray.tooltip_disconnected"))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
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
    Ok(())
}

pub(crate) fn refresh_tray_ui_excluding(app: &AppHandle, excluding_label: Option<&str>) {
    let app_main = app.clone();
    let excluding = excluding_label.map(str::to_string);
    let _ = app.run_on_main_thread(move || {
        let Some(ctx) = app_main.try_ctx() else {
            return;
        };
        if ctx.quitting.load(Ordering::SeqCst) {
            return;
        }
        let runtime = &ctx.runtime;
        if let Some(tray) = app_main.tray_by_id(MAIN_TRAY) {
            let _ = tray.set_tooltip(Some(&format_tray_tooltip(
                active_locale(runtime),
                &runtime.hub.room_state(),
            )));
            if let Ok(next_menu) =
                build_tray_menu_excluding(&app_main, runtime, excluding.as_deref())
            {
                let _ = tray.set_menu(Some(next_menu));
            }
        }
    });
}

#[cfg(target_os = "macos")]
pub(crate) fn has_open_overlay_labels<'a>(
    labels: impl IntoIterator<Item = &'a str>,
    excluding_label: Option<&str>,
) -> bool {
    labels
        .into_iter()
        .any(|l| l.starts_with(crate::overlay::PLUGIN_OVERLAY_PREFIX) && excluding_label != Some(l))
}

#[cfg(target_os = "macos")]
const MACOS_APP_ICON_ICNS: &[u8] = include_bytes!("../icons/icon.icns");

#[cfg(target_os = "macos")]
const MACOS_DOCK_ICON_REFRESH_DELAY: std::time::Duration = std::time::Duration::from_millis(120);

#[cfg(target_os = "macos")]
fn apply_macos_dock_icon(ns_app: &objc2_app_kit::NSApplication) {
    use objc2::AllocAnyThread;
    use objc2_app_kit::NSImage;
    use objc2_foundation::NSData;

    let data = NSData::with_bytes(MACOS_APP_ICON_ICNS);
    if let Some(app_icon) = NSImage::initWithData(NSImage::alloc(), &data) {
        // SAFETY: `app_icon` is a valid non-null `NSImage` created from the embedded `.icns` asset on the main thread.
        unsafe {
            ns_app.setApplicationIconImage(Some(&app_icon));
        }
        ns_app.dockTile().display();
    } else {
        log::warn!("Failed to decode embedded icon.icns for macOS Dock tile");
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn sync_macos_dock_policy_with_main_visible(
    app: &AppHandle,
    excluding_label: Option<&str>,
    main_visible_override: Option<bool>,
) {
    use crate::app_util::MAIN_WINDOW;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};

    let windows = app.webview_windows();
    let main_visible = main_visible_override.unwrap_or_else(|| {
        windows
            .get(MAIN_WINDOW)
            .is_some_and(|w| w.is_visible().unwrap_or(false))
    });
    let show_dock = main_visible
        || has_open_overlay_labels(windows.keys().map(String::as_str), excluding_label);
    let target_policy = if show_dock {
        NSApplicationActivationPolicy::Regular
    } else {
        NSApplicationActivationPolicy::Accessory
    };

    let app_for_delayed = app.clone();
    if let Err(e) = app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            log::warn!("Skipping macOS activation policy update outside main thread");
            return;
        };
        let ns_app = NSApplication::sharedApplication(mtm);
        let policy_changed = ns_app.activationPolicy() != target_policy;
        if policy_changed && !ns_app.setActivationPolicy(target_policy) {
            log::warn!("Failed to update macOS activation policy ({show_dock})");
            return;
        }
        if policy_changed && show_dock {
            apply_macos_dock_icon(&ns_app);
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(MACOS_DOCK_ICON_REFRESH_DELAY).await;
                let _ = app_for_delayed.run_on_main_thread(|| {
                    if let Some(mtm) = MainThreadMarker::new() {
                        let ns_app = NSApplication::sharedApplication(mtm);
                        if ns_app.activationPolicy() == NSApplicationActivationPolicy::Regular {
                            apply_macos_dock_icon(&ns_app);
                        }
                    }
                });
            });
        }
    }) {
        log::warn!("Failed to schedule macOS Dock policy update ({show_dock}): {e}");
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn sync_macos_dock_policy_with_main_visible(
    _app: &AppHandle,
    _excluding_label: Option<&str>,
    _main_visible_override: Option<bool>,
) {
}

pub(crate) fn hide_main_window_to_tray(win: &WebviewWindow) -> CmdResult<()> {
    #[cfg(not(target_os = "macos"))]
    let _ = win.set_skip_taskbar(true);
    win.hide()?;
    sync_macos_dock_policy_with_main_visible(win.app_handle(), None, Some(false));
    Ok(())
}

#[tauri::command]
pub(crate) async fn minimize_window(window: WebviewWindow) -> CmdResult<()> {
    hide_main_window_to_tray(&window)
}

pub(crate) fn show_main_window_from_tray(win: &WebviewWindow) {
    #[cfg(not(target_os = "macos"))]
    let _ = win.set_skip_taskbar(false);
    sync_macos_dock_policy_with_main_visible(win.app_handle(), None, Some(true));
    focus_window(win);
}

pub(crate) fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.main_win() {
        if win.is_visible().unwrap_or(true) && !win.is_minimized().unwrap_or(false) {
            let _ = hide_main_window_to_tray(&win);
        } else {
            show_main_window_from_tray(&win);
        }
    }
}

fn warn_err<T, E: Into<CmdError>>(res: Result<T, E>, ctx: &str) {
    if let Err(e) = res {
        log::warn!("Tray {ctx} failed: {}", e.into().as_str());
    }
}

pub(crate) fn handle_tray_menu_event(
    app: &AppHandle,
    menu_id: &str,
    runtime: &Arc<DamboRuntime>,
    qr_slot: &QrPollSlot,
) {
    let mut parts = menu_id.splitn(3, ':');
    match (parts.next().unwrap_or(""), parts.next(), parts.next()) {
        ("room", Some(room_str), None) => {
            let (rt_c, target) = (runtime.clone(), room_str.to_string());
            tauri::async_runtime::spawn(async move {
                warn_err(
                    rt_c.switch_room(&target).await,
                    &format!("switch_room({target})"),
                );
            });
        }
        ("plugin", Some("open_desktop"), Some(name)) => {
            let (app_c, rt_c, plugin_name) = (app.clone(), runtime.clone(), name.to_string());
            tauri::async_runtime::spawn(async move {
                warn_err(
                    open_plugin_desktop_window(&app_c, &rt_c, &plugin_name, None),
                    &format!("open_plugin_desktop('{plugin_name}')"),
                );
            });
        }
        ("plugin", Some("close_desktop"), Some(name)) => {
            let (app_c, rt_c, plugin_name) = (app.clone(), runtime.clone(), name.to_string());
            tauri::async_runtime::spawn(async move {
                warn_err(
                    close_plugin_desktop_window(&app_c, &rt_c, &plugin_name, None),
                    &format!("close_plugin_desktop('{plugin_name}')"),
                );
            });
        }
        ("plugin", Some("copy_url"), Some(name)) => {
            copy_to_clipboard(&runtime.plugin_url_for_scene(name, runtime.active_scene()));
        }
        ("plugin", Some("open_manage"), Some(name)) => {
            warn_err(
                open_plugin_manage_page(runtime, name, None),
                &format!("open_plugin_manage('{name}')"),
            );
        }
        ("plugin", Some("open_dir"), None) => open_dir_in_os(&runtime.html_dir),
        ("scene", Some("select"), Some(s)) => {
            if let Ok(id) = s.parse::<u32>() {
                warn_err(
                    runtime.set_active_scene(id),
                    &format!("set_active_scene({id})"),
                );
            }
        }
        ("scene", Some("open_manage"), None) => {
            open_url(runtime.scenes_url());
        }
        ("i18n", Some("set_locale"), Some(code)) => {
            warn_err(
                apply_locale_change(app, code),
                &format!("set_locale('{code}')"),
            );
        }
        ("toggle_panel", None, None) => toggle_main_window(app),
        ("open_admin_console", None, None) => {
            open_url(runtime.admin_url(None));
        }
        ("toggle_record_raw", None, None) => {
            let next = !runtime.is_record_raw_enabled();
            warn_err(
                runtime.set_record_raw(next),
                &format!("set_record_raw({next})"),
            );
        }
        ("relogin", None, None) => {
            let (app_c, rt_c, qr_c) = (app.clone(), runtime.clone(), qr_slot.clone());
            tauri::async_runtime::spawn(async move {
                if rt_c.auth.current_state().is_login {
                    let _ = rt_c.auth.logout();
                }
                if let Ok(false) = qr::ensure_qr_window(&app_c, active_locale(&rt_c)) {
                    let _ = qr::start_qr_poll_flow(app_c, rt_c, qr_c).await;
                }
            });
        }
        ("open_config_file", None, None) => open_config_file_in_os(runtime),
        ("open_rec_dir", None, None) => open_dir_in_os(&runtime.rec_dir),
        ("open_log_dir", None, None) => open_dir_in_os(&runtime.log_dir),
        ("quit", None, None) => {
            quit_app(app);
        }
        _ => {}
    }
}
