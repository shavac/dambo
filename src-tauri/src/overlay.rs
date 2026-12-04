use crate::os::{open_dir_in_os, open_in_os};
use crate::{AppContext, active_locale, i18n, sync_scene_ui_state_excluding};
use dambo_core::DamboRuntime;
use dambo_core::plugin::PluginInfo;
use dambo_core::presence::PluginOpenSummary;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub(crate) const PLUGIN_OVERLAY_PREFIX: &str = "plugin-overlay-";
pub(crate) const OVERLAY_MIN_WIDTH: f64 = 220.0;
pub(crate) const OVERLAY_MIN_HEIGHT: f64 = 120.0;
pub(crate) const OVERLAY_TOP_HOTZONE_HEIGHT: f64 = 46.0;
pub(crate) const OVERLAY_RESIZE_BORDER_PX: f64 = 8.0;

const OVERLAY_HOTZONE_POLL_INTERVAL: Duration = Duration::from_millis(33);
const OVERLAY_INTERACT_GRACE: Duration = Duration::from_millis(700);
const OVERLAY_GEOMETRY_GRACE: Duration = Duration::from_millis(300);

#[derive(Clone, Serialize)]
pub(crate) struct PluginDto {
    pub(crate) name: String,
    pub(crate) route: String,
    pub(crate) url: String,
    pub(crate) manage_route: String,
    pub(crate) manage_url: String,
    pub(crate) is_builtin: bool,
    pub(crate) is_desktop_open: bool,
    pub(crate) title: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) title_i18n: BTreeMap<String, String>,
    pub(crate) description: Option<String>,
    pub(crate) obs_width: Option<u32>,
    pub(crate) obs_height: Option<u32>,
    pub(crate) active_scene: u32,
    pub(crate) scene_override_count: usize,
    pub(crate) canvas_referenced: bool,
    pub(crate) display_active_in_scene: bool,
    pub(crate) is_active_in_scene: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) open_instances: Option<PluginOpenSummary>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub(crate) struct OverlayPinStateDto {
    pub(crate) pinned: bool,
    pub(crate) passthrough: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub(crate) struct OverlayMetaDto {
    pub(crate) plugin_title: String,
    pub(crate) scene_label: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct OverlayHotzoneHit {
    pub(crate) in_hotzone: bool,
    pub(crate) in_top_bar: bool,
}

#[derive(Debug, Default)]
struct OverlayWindowState {
    pinned: bool,
    passthrough: bool,
    ignoring_cursor: bool,
    hotzone_visible: bool,
    top_bar_hot: bool,
    touch_interacting: bool,
    interacting_until: Option<Instant>,
}

impl OverlayWindowState {
    fn is_interacting(&self, now: Instant) -> bool {
        self.touch_interacting || self.interacting_until.is_some_and(|until| now < until)
    }

    fn pin_state(&self) -> OverlayPinStateDto {
        OverlayPinStateDto {
            pinned: self.pinned,
            passthrough: self.passthrough,
        }
    }
}

#[derive(Default)]
struct OverlayRegistryInner {
    windows: HashMap<String, OverlayWindowState>,
    monitor_running: bool,
    wayland_warned: bool,
}

#[derive(Clone, Default)]
pub(crate) struct OverlayRegistry {
    inner: Arc<Mutex<OverlayRegistryInner>>,
}

pub(crate) fn is_linux_wayland_session() -> bool {
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let has_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty());
        let forced_x11 = std::env::var("GDK_BACKEND")
            .ok()
            .is_some_and(|v| v.eq_ignore_ascii_case("x11"));
        has_wayland && !forced_x11
    }
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    {
        false
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct OverlayBounds {
    pub(crate) outer_x: i32,
    pub(crate) outer_y: i32,
    pub(crate) inner_w: u32,
    pub(crate) inner_h: u32,
    pub(crate) scale: f64,
}

pub(crate) fn compute_overlay_local_logical_point(
    cursor_physical: (f64, f64),
    cursor_scale: f64,
    bounds: OverlayBounds,
    macos_mixed_dpi_space: bool,
) -> (f64, f64, f64, f64) {
    let ws = if bounds.scale > 0.0 && bounds.scale.is_finite() {
        bounds.scale
    } else {
        1.0
    };
    let w = f64::from(bounds.inner_w) / ws;
    let h = f64::from(bounds.inner_h) / ws;
    if macos_mixed_dpi_space {
        let cs = if cursor_scale > 0.0 && cursor_scale.is_finite() {
            cursor_scale
        } else {
            ws
        };
        let cx = cursor_physical.0 / cs;
        let cy = cursor_physical.1 / cs;
        let wx = f64::from(bounds.outer_x) / ws;
        let wy = f64::from(bounds.outer_y) / ws;
        (cx - wx, cy - wy, w, h)
    } else {
        let lx = (cursor_physical.0 - f64::from(bounds.outer_x)) / ws;
        let ly = (cursor_physical.1 - f64::from(bounds.outer_y)) / ws;
        (lx, ly, w, h)
    }
}

pub(crate) fn evaluate_overlay_hotzone(
    local_x: f64,
    local_y: f64,
    width: f64,
    height: f64,
) -> OverlayHotzoneHit {
    if !local_x.is_finite()
        || !local_y.is_finite()
        || !width.is_finite()
        || !height.is_finite()
        || width <= 0.0
        || height <= 0.0
    {
        return OverlayHotzoneHit::default();
    }
    if local_x < 0.0 || local_y < 0.0 || local_x > width || local_y > height {
        return OverlayHotzoneHit::default();
    }
    // Full-width top control bar strip
    let in_top_bar = local_y <= OVERLAY_TOP_HOTZONE_HEIGHT;
    if in_top_bar {
        return OverlayHotzoneHit {
            in_hotzone: true,
            in_top_bar: true,
        };
    }
    // Remaining three resize edges (and corners by union with top bar)
    let on_edge = local_x <= OVERLAY_RESIZE_BORDER_PX
        || local_x >= (width - OVERLAY_RESIZE_BORDER_PX)
        || local_y >= (height - OVERLAY_RESIZE_BORDER_PX);
    OverlayHotzoneHit {
        in_hotzone: on_edge,
        in_top_bar: false,
    }
}

#[cfg(test)]
pub(crate) fn is_point_in_overlay_hotzone(
    local_x: f64,
    local_y: f64,
    width: f64,
    height: f64,
) -> bool {
    evaluate_overlay_hotzone(local_x, local_y, width, height).in_hotzone
}

pub(crate) fn overlay_plugin_name_from_label(label: &str) -> Option<&str> {
    label
        .strip_prefix(PLUGIN_OVERLAY_PREFIX)
        .filter(|name| !name.is_empty())
}

fn set_overlay_hotzone_ui(win: &tauri::WebviewWindow, active: bool, in_top_bar: bool) {
    let active_js = if active { "true" } else { "false" };
    let top_js = if in_top_bar { "true" } else { "false" };
    let script = format!(
        "document.getElementById('dambo-overlay-host')?.dispatchEvent(new CustomEvent('dambo-hotzone',{{detail:{{active:{active_js},inTopBar:{top_js}}}}}));"
    );
    let _ = win.eval(&script);
}

fn cursor_overlay_hotzone(
    win: &tauri::WebviewWindow,
    cursor_pos: tauri::PhysicalPosition<f64>,
    cursor_scale: f64,
) -> Option<OverlayHotzoneHit> {
    let outer_pos = win.outer_position().ok()?;
    let inner_size = win.inner_size().ok()?;
    let win_scale = win.scale_factor().unwrap_or(1.0);
    let (lx, ly, w, h) = compute_overlay_local_logical_point(
        (cursor_pos.x, cursor_pos.y),
        cursor_scale,
        OverlayBounds {
            outer_x: outer_pos.x,
            outer_y: outer_pos.y,
            inner_w: inner_size.width,
            inner_h: inner_size.height,
            scale: win_scale,
        },
        cfg!(target_os = "macos"),
    );
    Some(evaluate_overlay_hotzone(lx, ly, w, h))
}

fn primary_cursor_scale(app: &AppHandle) -> f64 {
    #[cfg(target_os = "macos")]
    {
        app.primary_monitor()
            .ok()
            .flatten()
            .map_or(1.0, |m| m.scale_factor())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        1.0
    }
}

impl OverlayRegistry {
    pub(crate) fn register_window(&self, label: &str) {
        if let Ok(mut guard) = self.inner.lock() {
            guard
                .windows
                .insert(label.to_string(), OverlayWindowState::default());
        }
    }

    pub(crate) fn remove_window(&self, label: &str) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.windows.remove(label);
        }
    }

    pub(crate) fn pin_state(&self, label: &str) -> OverlayPinStateDto {
        self.inner
            .lock()
            .ok()
            .and_then(|g| g.windows.get(label).map(OverlayWindowState::pin_state))
            .unwrap_or_default()
    }

    pub(crate) fn note_geometry_activity(&self, label: &str) {
        if let Ok(mut guard) = self.inner.lock()
            && let Some(st) = guard.windows.get_mut(label)
            && st.passthrough
        {
            st.interacting_until = Some(Instant::now() + OVERLAY_GEOMETRY_GRACE);
        }
    }

    pub(crate) fn set_interacting(&self, window: &tauri::WebviewWindow, active: bool, touch: bool) {
        let label = window.label();
        let mut need_unignore = false;
        if let Ok(mut guard) = self.inner.lock() {
            let st = guard.windows.entry(label.to_string()).or_default();
            if touch {
                st.touch_interacting = active;
            } else if active {
                st.interacting_until = Some(Instant::now() + OVERLAY_INTERACT_GRACE);
            } else {
                st.interacting_until = None;
            }
            if active && st.passthrough && st.ignoring_cursor {
                st.ignoring_cursor = false;
                st.hotzone_visible = true;
                need_unignore = true;
            }
        }
        if need_unignore {
            let _ = window.set_ignore_cursor_events(false);
            set_overlay_hotzone_ui(window, true, false);
        }
    }

    pub(crate) fn set_always_on_top(
        &self,
        window: &tauri::WebviewWindow,
        enabled: bool,
    ) -> Result<OverlayPinStateDto, String> {
        let label = window.label();
        if overlay_plugin_name_from_label(label).is_none() {
            return Err("Command is restricted to plugin overlay windows".to_string());
        }

        window
            .set_always_on_top(enabled)
            .map_err(|e| e.to_string())?;

        let state = if let Ok(mut guard) = self.inner.lock() {
            let st = guard.windows.entry(label.to_string()).or_default();
            st.pinned = enabled;
            st.pin_state()
        } else {
            OverlayPinStateDto {
                pinned: enabled,
                passthrough: false,
            }
        };

        Ok(state)
    }

    pub(crate) fn set_passthrough(
        &self,
        app: &AppHandle,
        window: &tauri::WebviewWindow,
        enabled: bool,
    ) -> Result<OverlayPinStateDto, String> {
        let label = window.label();
        if overlay_plugin_name_from_label(label).is_none() {
            return Err("Command is restricted to plugin overlay windows".to_string());
        }

        if !enabled {
            let state = if let Ok(mut guard) = self.inner.lock() {
                let st = guard.windows.entry(label.to_string()).or_default();
                st.passthrough = false;
                st.ignoring_cursor = false;
                st.hotzone_visible = false;
                st.top_bar_hot = false;
                st.touch_interacting = false;
                st.interacting_until = None;
                st.pin_state()
            } else {
                OverlayPinStateDto::default()
            };
            let _ = window.set_ignore_cursor_events(false);
            set_overlay_hotzone_ui(window, false, false);
            return Ok(state);
        }

        if is_linux_wayland_session() {
            let (should_warn, state) = if let Ok(mut guard) = self.inner.lock() {
                let st = guard.windows.entry(label.to_string()).or_default();
                st.passthrough = false;
                st.ignoring_cursor = false;
                st.hotzone_visible = false;
                st.top_bar_hot = false;
                let state = st.pin_state();
                (!std::mem::replace(&mut guard.wayland_warned, true), state)
            } else {
                (false, OverlayPinStateDto::default())
            };
            if should_warn {
                log::warn!(
                    "Linux Wayland session detected: global cursor coordinates are unavailable for click-through hotzones; keeping mouse passthrough disabled"
                );
            }
            let _ = window.set_ignore_cursor_events(false);
            return Ok(state);
        }

        let cursor_scale = primary_cursor_scale(app);
        let hit = app
            .cursor_position()
            .ok()
            .and_then(|pos| cursor_overlay_hotzone(window, pos, cursor_scale))
            .unwrap_or(OverlayHotzoneHit {
                in_hotzone: true,
                in_top_bar: true,
            });
        let want_ignore = !hit.in_hotzone;

        let (spawn_monitor, state) = if let Ok(mut guard) = self.inner.lock() {
            let st = guard.windows.entry(label.to_string()).or_default();
            st.passthrough = true;
            st.ignoring_cursor = want_ignore;
            st.hotzone_visible = !want_ignore;
            st.top_bar_hot = hit.in_top_bar;
            let state = st.pin_state();
            (!std::mem::replace(&mut guard.monitor_running, true), state)
        } else {
            (
                false,
                OverlayPinStateDto {
                    pinned: false,
                    passthrough: true,
                },
            )
        };

        let _ = window.set_ignore_cursor_events(want_ignore);
        set_overlay_hotzone_ui(window, !want_ignore, hit.in_top_bar);

        if spawn_monitor {
            self.spawn_hotzone_monitor(app.clone());
        }

        Ok(state)
    }

    fn spawn_hotzone_monitor(&self, app: AppHandle) {
        let registry = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut ticker = tokio::time::interval(OVERLAY_HOTZONE_POLL_INTERVAL);
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                ticker.tick().await;
                let active_labels: Vec<String> = {
                    let Ok(mut guard) = registry.inner.lock() else {
                        break;
                    };
                    guard
                        .windows
                        .retain(|label, _| app.get_webview_window(label).is_some());
                    let labels: Vec<String> = guard
                        .windows
                        .iter()
                        .filter(|(_, st)| st.passthrough)
                        .map(|(label, _)| label.clone())
                        .collect();
                    if labels.is_empty() {
                        guard.monitor_running = false;
                        break;
                    }
                    labels
                };

                let Ok(cursor_pos) = app.cursor_position() else {
                    continue;
                };
                let cursor_scale = primary_cursor_scale(&app);
                let now = Instant::now();

                for label in active_labels {
                    let Some(win) = app.get_webview_window(&label) else {
                        registry.remove_window(&label);
                        continue;
                    };
                    if !win.is_visible().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
                        continue;
                    }
                    let Some(hit) = cursor_overlay_hotzone(&win, cursor_pos, cursor_scale) else {
                        continue;
                    };

                    let transition = {
                        let Ok(mut guard) = registry.inner.lock() else {
                            break;
                        };
                        let Some(st) = guard.windows.get_mut(&label) else {
                            continue;
                        };
                        if !st.passthrough {
                            continue;
                        }
                        let should_allow_input = hit.in_hotzone || st.is_interacting(now);
                        let want_ignore = !should_allow_input;
                        let next_top_bar_hot = hit.in_top_bar;
                        if st.ignoring_cursor != want_ignore
                            || st.hotzone_visible != should_allow_input
                            || st.top_bar_hot != next_top_bar_hot
                        {
                            let cursor_changed = st.ignoring_cursor != want_ignore;
                            st.ignoring_cursor = want_ignore;
                            st.hotzone_visible = should_allow_input;
                            st.top_bar_hot = next_top_bar_hot;
                            Some((
                                cursor_changed,
                                want_ignore,
                                should_allow_input,
                                next_top_bar_hot,
                            ))
                        } else {
                            None
                        }
                    };

                    if let Some((cursor_changed, want_ignore, show_hotzone, top_bar_hot)) =
                        transition
                    {
                        if cursor_changed {
                            let _ = win.set_ignore_cursor_events(want_ignore);
                        }
                        set_overlay_hotzone_ui(&win, show_hotzone, top_bar_hot);
                    }
                }
            }
        });
    }
}

#[tauri::command]
async fn get_overlay_state(
    window: tauri::WebviewWindow,
    ctx: State<'_, AppContext>,
) -> Result<OverlayPinStateDto, String> {
    if overlay_plugin_name_from_label(window.label()).is_none() {
        return Err("Command is restricted to plugin overlay windows".to_string());
    }
    Ok(ctx.overlays.pin_state(window.label()))
}

#[tauri::command]
async fn set_always_on_top(
    window: tauri::WebviewWindow,
    enabled: bool,
    ctx: State<'_, AppContext>,
) -> Result<OverlayPinStateDto, String> {
    ctx.overlays.set_always_on_top(&window, enabled)
}

#[tauri::command]
async fn set_passthrough(
    window: tauri::WebviewWindow,
    enabled: bool,
    ctx: State<'_, AppContext>,
) -> Result<OverlayPinStateDto, String> {
    ctx.overlays
        .set_passthrough(window.app_handle(), &window, enabled)
}

#[tauri::command]
async fn open_manage(
    window: tauri::WebviewWindow,
    ctx: State<'_, AppContext>,
) -> Result<String, String> {
    let plugin_name = overlay_plugin_name_from_label(window.label())
        .ok_or_else(|| "Command is restricted to plugin overlay windows".to_string())?;
    open_plugin_manage_page(&ctx.runtime, plugin_name)
}

#[tauri::command]
async fn set_interacting(
    window: tauri::WebviewWindow,
    active: bool,
    touch: Option<bool>,
    ctx: State<'_, AppContext>,
) -> Result<(), String> {
    if overlay_plugin_name_from_label(window.label()).is_none() {
        return Err("Command is restricted to plugin overlay windows".to_string());
    }
    ctx.overlays
        .set_interacting(&window, active, touch.unwrap_or(false));
    Ok(())
}

#[tauri::command]
async fn get_overlay_meta(
    window: tauri::WebviewWindow,
    ctx: State<'_, AppContext>,
) -> Result<OverlayMetaDto, String> {
    let plugin_name = overlay_plugin_name_from_label(window.label())
        .ok_or_else(|| "Command is restricted to plugin overlay windows".to_string())?;
    let locale = active_locale(&ctx.runtime);
    Ok(resolve_overlay_meta(&ctx.runtime, plugin_name, locale))
}

pub(crate) fn init_overlay_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("dambo-overlay")
        .invoke_handler(tauri::generate_handler![
            get_overlay_state,
            set_always_on_top,
            set_passthrough,
            open_manage,
            set_interacting,
            get_overlay_meta,
        ])
        .build()
}

pub(crate) fn plugin_overlay_label(plugin_name: &str) -> String {
    format!("{}{}", PLUGIN_OVERLAY_PREFIX, plugin_name)
}

pub(crate) fn is_plugin_desktop_open(
    app: &AppHandle,
    plugin_name: &str,
    excluding_label: Option<&str>,
) -> bool {
    let label = plugin_overlay_label(plugin_name);
    if excluding_label == Some(label.as_str()) {
        return false;
    }
    app.get_webview_window(&label).is_some()
}

fn desktop_overlay_url(runtime: &DamboRuntime, name: &str, scene_id: u32) -> String {
    let scene_ref = runtime.scene_store.url_key_for_id(scene_id);
    if let Some(loopback) = runtime.local_loopback_host() {
        let port = runtime.config.server.port;
        let base = format!("http://{}:{}/{}/", loopback, port, name);
        dambo_core::scene::append_scene_query_ref(&base, scene_ref.as_deref())
    } else {
        let fallback = runtime.plugin_url_for_scene(name, scene_id);
        log::warn!(
            "Companion loopback listener unavailable for '{}'; opening overlay via {} (window controls require localhost/127.0.0.1 capability)",
            name,
            fallback
        );
        fallback
    }
}

pub(crate) fn build_plugin_dtos(
    app: &AppHandle,
    runtime: &DamboRuntime,
    list: &[PluginInfo],
    excluding_label: Option<&str>,
) -> Vec<PluginDto> {
    let active_scene = runtime.active_scene();
    let active_scene_ref = runtime.scene_store.url_key_for_id(active_scene);
    let summaries = runtime.scene_store.list_summaries_sync(
        active_scene,
        &runtime.plugins,
        &runtime.plugin_store,
        &runtime.instances,
    );
    let usage_map: HashMap<String, usize> = summaries
        .into_iter()
        .find(|s| s.id == active_scene)
        .map(|s| {
            s.plugins
                .into_iter()
                .map(|u| (u.namedomain, u.override_count))
                .collect()
        })
        .unwrap_or_default();

    let active_snap = runtime.active_plugins_snapshot();
    let active_map: HashMap<String, (bool, bool)> = active_snap
        .active_scene_plugins
        .into_iter()
        .map(|p| {
            (
                p.plugin_name,
                (p.referenced_by_canvas, p.has_active_display),
            )
        })
        .collect();

    let mut open_map: HashMap<String, PluginOpenSummary> = runtime
        .instances
        .snapshot()
        .plugins
        .into_iter()
        .map(|s| (s.plugin_name.clone(), s))
        .collect();

    list.iter()
        .map(|p| {
            let override_count = usage_map.get(&p.namedomain).copied().unwrap_or(0);
            let active_flags = active_map.get(&p.name).copied();
            let (canvas_ref, display_active) = active_flags.unwrap_or((false, false));
            PluginDto {
                name: p.name.clone(),
                route: dambo_core::scene::append_scene_query_ref(
                    &p.route,
                    active_scene_ref.as_deref(),
                ),
                url: runtime.plugin_url_for_scene(&p.name, active_scene),
                manage_route: dambo_core::scene::append_scene_query_ref(
                    &p.manage_route,
                    active_scene_ref.as_deref(),
                ),
                manage_url: runtime.plugin_manage_url_for_scene(&p.name, active_scene),
                is_builtin: p.is_builtin,
                is_desktop_open: is_plugin_desktop_open(app, &p.name, excluding_label),
                title: p.title.clone(),
                title_i18n: p.title_i18n.clone(),
                description: p.description.clone(),
                obs_width: p.obs_width,
                obs_height: p.obs_height,
                active_scene,
                scene_override_count: override_count,
                canvas_referenced: canvas_ref,
                display_active_in_scene: display_active,
                is_active_in_scene: active_flags.is_some(),
                open_instances: open_map.remove(&p.name),
            }
        })
        .collect()
}

fn resolve_scene_display_label(runtime: &DamboRuntime, scene_id: u32, locale: &str) -> String {
    if scene_id == dambo_core::scene::DEFAULT_SCENE_ID {
        return String::new();
    }
    let Some(scene) = runtime
        .scene_store
        .list()
        .into_iter()
        .find(|s| s.id == scene_id)
    else {
        return String::new();
    };
    match scene.preset_key.as_deref() {
        Some("chat") => i18n::t(locale, "scene.preset_chat").to_string(),
        Some("game") => i18n::t(locale, "scene.preset_game").to_string(),
        Some("singing") => i18n::t(locale, "scene.preset_singing").to_string(),
        Some("watch") => i18n::t(locale, "scene.preset_watch").to_string(),
        _ => scene.name,
    }
}

pub(crate) fn resolve_overlay_meta(
    runtime: &DamboRuntime,
    plugin_name: &str,
    locale: &str,
) -> OverlayMetaDto {
    let plugin_title = runtime.plugins.get(plugin_name).map_or_else(
        || plugin_name.to_string(),
        |p| p.display_title_for_locale(locale).to_string(),
    );
    let scene_label = resolve_scene_display_label(runtime, runtime.active_scene(), locale);
    OverlayMetaDto {
        plugin_title,
        scene_label,
    }
}

fn push_overlay_meta_to_window(win: &tauri::WebviewWindow, meta: &OverlayMetaDto) {
    let Ok(detail_json) = serde_json::to_string(meta) else {
        return;
    };
    let script = format!(
        "document.getElementById('dambo-overlay-host')?.dispatchEvent(new CustomEvent('dambo-overlay-meta',{{detail:{detail_json}}}));"
    );
    let _ = win.eval(&script);
}

pub(crate) fn refresh_open_overlay_meta(app: &AppHandle, runtime: &DamboRuntime) {
    let locale = active_locale(runtime);
    for (label, win) in app.webview_windows() {
        let Some(plugin_name) = overlay_plugin_name_from_label(&label) else {
            continue;
        };
        let meta = resolve_overlay_meta(runtime, plugin_name, locale);
        let _ = win.set_title(&meta.plugin_title);
        push_overlay_meta_to_window(&win, &meta);
    }
}

/// Build self-contained full-width top control strip & 8-way resize script injected into `plugin-overlay-*` windows.
pub(crate) fn build_overlay_control_script(
    locale: &str,
    plugin_title: &str,
    scene_label: &str,
) -> String {
    let json_title = |key: &str, fallback: &str| {
        serde_json::to_string(i18n::t(locale, key)).unwrap_or_else(|_| fallback.to_string())
    };
    let title_json = serde_json::to_string(plugin_title).unwrap_or_else(|_| "\"\"".to_string());
    let scene_json = serde_json::to_string(scene_label).unwrap_or_else(|_| "\"\"".to_string());
    include_str!("overlay_control.js")
        .replace(
            "__DAMBO_DRAG_TITLE__",
            &json_title("overlay.drag_title", "\"Drag window\""),
        )
        .replace(
            "__DAMBO_SETTINGS_TITLE__",
            &json_title("overlay.settings_title", "\"Plugin settings\""),
        )
        .replace(
            "__DAMBO_PIN_TITLE__",
            &json_title("overlay.pin_title", "\"Always on top\""),
        )
        .replace(
            "__DAMBO_UNPIN_TITLE__",
            &json_title("overlay.unpin_title", "\"Disable always on top\""),
        )
        .replace(
            "__DAMBO_PASSTHROUGH_TITLE__",
            &json_title("overlay.passthrough_title", "\"Enable click-through\""),
        )
        .replace(
            "__DAMBO_UNPASSTHROUGH_TITLE__",
            &json_title("overlay.unpassthrough_title", "\"Disable click-through\""),
        )
        .replace(
            "__DAMBO_CLOSE_TITLE__",
            &json_title("overlay.close_title", "\"Close window (Esc)\""),
        )
        .replace("__DAMBO_PLUGIN_TITLE__", &title_json)
        .replace("__DAMBO_SCENE_LABEL__", &scene_json)
}

pub(crate) fn open_plugin_desktop_window(
    app: &AppHandle,
    runtime: &DamboRuntime,
    plugin_name: &str,
) -> Result<(), String> {
    let plugin = runtime
        .plugins
        .get(plugin_name)
        .ok_or_else(|| format!("Plugin '{}' not found", plugin_name))?;

    let active_scene = runtime.active_scene();
    let raw_url = desktop_overlay_url(runtime, &plugin.name, active_scene);
    let parsed_url: tauri::Url = raw_url
        .parse()
        .map_err(|e| format!("Invalid plugin URL '{}': {}", raw_url, e))?;

    let label = plugin_overlay_label(&plugin.name);
    if let Some(win) = app.get_webview_window(&label) {
        if win.url().ok().as_ref() != Some(&parsed_url) {
            let _ = win.navigate(parsed_url);
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        runtime
            .instances
            .register_desktop(&plugin.name, &plugin.plugin_id, active_scene);
        sync_scene_ui_state_excluding(app, runtime, None);
        return Ok(());
    }

    if (plugin.name.eq_ignore_ascii_case("scene") || plugin.name.eq_ignore_ascii_case("canvas"))
        && active_scene == dambo_core::scene::DEFAULT_SCENE_ID
    {
        return Err("Select a business scene first".to_string());
    }

    let width = f64::from(plugin.obs_width.unwrap_or(420)).max(OVERLAY_MIN_WIDTH);
    let height = f64::from(plugin.obs_height.unwrap_or(720)).max(OVERLAY_MIN_HEIGHT);
    let locale = active_locale(runtime);
    let meta = resolve_overlay_meta(runtime, &plugin.name, locale);

    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed_url))
        .title(&meta.plugin_title)
        .inner_size(width, height)
        .min_inner_size(OVERLAY_MIN_WIDTH, OVERLAY_MIN_HEIGHT)
        .resizable(true)
        .decorations(false)
        .transparent(true)
        .always_on_top(false)
        .shadow(false)
        .skip_taskbar(false)
        .initialization_script(build_overlay_control_script(
            locale,
            &meta.plugin_title,
            &meta.scene_label,
        ))
        .build()
        .map_err(|e| e.to_string())?;

    let _ = win.set_ignore_cursor_events(false);
    if let Some(ctx) = app.try_state::<AppContext>() {
        ctx.overlays.register_window(&label);
    }
    runtime
        .instances
        .register_desktop(&plugin.name, &plugin.plugin_id, active_scene);

    sync_scene_ui_state_excluding(app, runtime, None);
    Ok(())
}

pub(crate) fn close_plugin_desktop_window(
    app: &AppHandle,
    runtime: &DamboRuntime,
    plugin_name: &str,
) -> Result<(), String> {
    let label = plugin_overlay_label(plugin_name);
    if let Some(ctx) = app.try_state::<AppContext>() {
        ctx.overlays.remove_window(&label);
    }
    runtime.instances.unregister_desktop(plugin_name);
    if let Some(win) = app.get_webview_window(&label)
        && win.close().is_err()
    {
        win.destroy().map_err(|e| e.to_string())?;
    }
    sync_scene_ui_state_excluding(app, runtime, Some(&label));
    Ok(())
}

/// Reload-navigate all currently open `plugin-overlay-*` Desktop windows to the target Scene URL.
pub(crate) fn sync_open_overlays_to_scene(app: &AppHandle, runtime: &DamboRuntime, scene_id: u32) {
    for (label, win) in app.webview_windows() {
        let Some(plugin_name) = overlay_plugin_name_from_label(&label) else {
            continue;
        };
        if plugin_name.eq_ignore_ascii_case("canvas") || plugin_name.eq_ignore_ascii_case("scene") {
            if scene_id == dambo_core::scene::DEFAULT_SCENE_ID {
                let _ = close_plugin_desktop_window(app, runtime, plugin_name);
                continue;
            }
            let plugin_id = runtime
                .plugins
                .get(plugin_name)
                .map_or_else(|| plugin_name.to_string(), |p| p.plugin_id);
            runtime
                .instances
                .register_desktop(plugin_name, &plugin_id, scene_id);
            let scene_url_key = runtime
                .scene_store
                .url_key_for_id(scene_id)
                .unwrap_or_else(|| scene_id.to_string());
            let key_json =
                serde_json::to_string(&scene_url_key).unwrap_or_else(|_| "\"\"".to_string());
            let script = format!(
                "window.dispatchEvent(new CustomEvent('dambo-active-scene',{{detail:{{active_scene:{scene_id},scene_url_key:{key_json}}}}}));"
            );
            let _ = win.eval(&script);
            let meta = resolve_overlay_meta(runtime, plugin_name, active_locale(runtime));
            push_overlay_meta_to_window(&win, &meta);
            continue;
        }
        let plugin_id = runtime
            .plugins
            .get(plugin_name)
            .map_or_else(|| plugin_name.to_string(), |p| p.plugin_id);
        runtime
            .instances
            .register_desktop(plugin_name, &plugin_id, scene_id);
        let raw_url = desktop_overlay_url(runtime, plugin_name, scene_id);
        match raw_url.parse::<tauri::Url>() {
            Ok(parsed) => {
                if let Err(e) = win.navigate(parsed) {
                    log::warn!(
                        "Failed to navigate overlay '{}' to scene #{}: {}",
                        label,
                        scene_id,
                        e
                    );
                }
            }
            Err(e) => {
                log::warn!(
                    "Invalid overlay URL '{}' while switching scene #{}: {}",
                    raw_url,
                    scene_id,
                    e
                );
            }
        }
    }
}

pub(crate) fn open_plugin_manage_page(
    runtime: &DamboRuntime,
    plugin_name: &str,
) -> Result<String, String> {
    let plugin = runtime
        .plugins
        .get(plugin_name)
        .ok_or_else(|| format!("Plugin '{}' not found", plugin_name))?;
    let url = runtime.plugin_manage_url_for_scene(&plugin.name, runtime.active_scene());
    open_in_os(&url);
    Ok(url)
}

pub(crate) fn open_scenes_manage_page(runtime: &DamboRuntime) -> String {
    let url = runtime.scenes_url();
    open_in_os(&url);
    url
}

pub(crate) fn open_scene_detail_page(runtime: &DamboRuntime, scene_id: u32) -> String {
    let url = runtime.scene_detail_url(scene_id);
    open_in_os(&url);
    url
}

pub(crate) fn open_scene_new_page(runtime: &DamboRuntime) -> String {
    let url = runtime.scene_new_url();
    open_in_os(&url);
    url
}

pub(crate) fn open_admin_console_page(runtime: &DamboRuntime, view: Option<&str>) -> String {
    let url = runtime.admin_url(view);
    open_in_os(&url);
    url
}

pub(crate) fn open_plugins_directory(runtime: &DamboRuntime) {
    open_dir_in_os(&runtime.html_dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_plugin_overlay_label_and_injected_control_script() {
        assert_eq!(
            plugin_overlay_label("transparent-danmu"),
            "plugin-overlay-transparent-danmu"
        );
        assert_eq!(
            overlay_plugin_name_from_label("plugin-overlay-scoreboard"),
            Some("scoreboard")
        );
        assert_eq!(overlay_plugin_name_from_label("plugin-overlay-"), None);
        assert_eq!(overlay_plugin_name_from_label("main"), None);

        let zh_script = build_overlay_control_script(i18n::LOCALE_ZH_CN, "透明弹幕", "杂谈");
        assert!(zh_script.contains("window.self !== window.top"));
        assert!(zh_script.contains("dambo-overlay-host"));
        assert!(zh_script.contains("attachShadow"));
        assert!(zh_script.contains("plugin:window|start_dragging"));
        assert!(zh_script.contains("plugin:window|start_resize_dragging"));
        assert!(zh_script.contains("plugin:window|outer_position"));
        assert!(zh_script.contains("plugin:window|scale_factor"));
        assert!(zh_script.contains("plugin:window|set_position"));
        assert!(zh_script.contains("plugin:window|close"));
        assert!(zh_script.contains("plugin:dambo-overlay|get_overlay_state"));
        assert!(zh_script.contains("plugin:dambo-overlay|set_always_on_top"));
        assert!(zh_script.contains("plugin:dambo-overlay|set_passthrough"));
        assert!(zh_script.contains("plugin:dambo-overlay|open_manage"));
        assert!(zh_script.contains("plugin:dambo-overlay|set_interacting"));
        assert!(zh_script.contains("plugin:dambo-overlay|get_overlay_meta"));
        assert!(zh_script.contains("touch-action: none;"));
        assert!(zh_script.contains("setPointerCapture"));
        assert!(zh_script.contains("dambo-topbar"));
        assert!(!zh_script.contains("dambo-drag-btn"));
        assert!(zh_script.contains("dambo-pin-btn"));
        assert!(zh_script.contains("dambo-passthrough-btn"));
        assert!(zh_script.contains("dambo-settings-btn"));
        assert!(zh_script.contains("dambo-close-btn"));
        // Strict right-side order: Pin -> Passthrough -> Setup -> Close
        let pin_pos = zh_script.find("id=\"dambo-pin-btn\"").unwrap();
        let passthrough_pos = zh_script.find("id=\"dambo-passthrough-btn\"").unwrap();
        let setup_pos = zh_script.find("id=\"dambo-settings-btn\"").unwrap();
        let close_pos = zh_script.find("id=\"dambo-close-btn\"").unwrap();
        assert!(pin_pos < passthrough_pos && passthrough_pos < setup_pos && setup_pos < close_pos);
        assert!(zh_script.contains("dambo-hotzone"));
        assert!(zh_script.contains("dambo-overlay-meta"));
        assert!(zh_script.contains("rotate(45deg)"));
        assert!(zh_script.contains("Escape"));
        assert!(zh_script.contains("透明弹幕"));
        assert!(zh_script.contains("杂谈"));
        assert!(zh_script.contains("拖动窗口"));
        assert!(zh_script.contains("插件设置"));
        assert!(zh_script.contains("置顶窗口"));
        assert!(zh_script.contains("取消置顶"));
        assert!(zh_script.contains("开启鼠标穿透"));
        assert!(zh_script.contains("关闭鼠标穿透"));
        assert!(zh_script.contains("关闭窗口 (Esc)"));

        let ja_script = build_overlay_control_script(i18n::LOCALE_JA, "透過弾幕", "雑談");
        assert!(ja_script.contains("ウィンドウをドラッグ"));
        assert!(ja_script.contains("プラグイン設定"));
        assert!(ja_script.contains("常に手前に表示"));
        assert!(ja_script.contains("最前面表示を解除"));
        assert!(ja_script.contains("マウス透過をオン"));
        assert!(ja_script.contains("マウス透過をオフ"));
        assert!(ja_script.contains("ウィンドウを閉じる (Esc)"));
    }

    #[test]
    fn test_overlay_hotzone_geometry_and_mixed_dpi_coordinates() {
        let w = 420.0;
        let h = 720.0;

        // Center body should pass through (not in hotzone)
        let body_hit = evaluate_overlay_hotzone(210.0, 360.0, w, h);
        assert!(!body_hit.in_hotzone);
        assert!(!body_hit.in_top_bar);
        assert!(!is_point_in_overlay_hotzone(210.0, 360.0, w, h));

        // Full top control strip (left, middle, and right) must ALL be captured in hotzone
        let top_mid_hit = evaluate_overlay_hotzone(210.0, 24.0, w, h);
        assert!(top_mid_hit.in_hotzone);
        assert!(top_mid_hit.in_top_bar);
        assert!(is_point_in_overlay_hotzone(24.0, 24.0, w, h));
        assert!(is_point_in_overlay_hotzone(68.0, 32.0, w, h));
        assert!(is_point_in_overlay_hotzone(w - 24.0, 24.0, w, h));
        assert!(is_point_in_overlay_hotzone(w - 68.0, 32.0, w, h));
        // Just below top bar in the middle should pass through
        assert!(!is_point_in_overlay_hotzone(
            210.0,
            OVERLAY_TOP_HOTZONE_HEIGHT + 2.0,
            w,
            h
        ));

        // Outside window should not match
        assert!(!is_point_in_overlay_hotzone(-1.0, 10.0, w, h));
        assert!(!is_point_in_overlay_hotzone(w + 1.0, 10.0, w, h));

        // Four resize edges & corners
        assert!(is_point_in_overlay_hotzone(210.0, 4.0, w, h)); // North
        let south_hit = evaluate_overlay_hotzone(210.0, h - 4.0, w, h);
        assert!(south_hit.in_hotzone && !south_hit.in_top_bar); // South
        assert!(is_point_in_overlay_hotzone(4.0, 360.0, w, h)); // West
        assert!(is_point_in_overlay_hotzone(w - 4.0, 360.0, w, h)); // East
        assert!(is_point_in_overlay_hotzone(w - 3.0, h - 3.0, w, h)); // SouthEast

        // Mixed-DPI macOS space (primary 2x Retina, window on 1x external display at logical x=1600)
        let (lx, ly, lw, lh) = compute_overlay_local_logical_point(
            (3240.0, 60.0), // (1620, 30) logical * 2.0 primary scale
            2.0,
            OverlayBounds {
                outer_x: 1600,
                outer_y: 10,
                inner_w: 420,
                inner_h: 720,
                scale: 1.0,
            },
            true,
        );
        assert!((lx - 20.0).abs() < 1e-6);
        assert!((ly - 20.0).abs() < 1e-6);
        assert!((lw - 420.0).abs() < 1e-6);
        assert!((lh - 720.0).abs() < 1e-6);
        assert!(is_point_in_overlay_hotzone(lx, ly, lw, lh));

        // Standard physical-pixel space (Windows / Linux X11 at 1.5x DPI)
        let (lx2, ly2, lw2, lh2) = compute_overlay_local_logical_point(
            (180.0, 180.0),
            1.0,
            OverlayBounds {
                outer_x: 150,
                outer_y: 150,
                inner_w: 630,
                inner_h: 1080,
                scale: 1.5,
            },
            false,
        );
        assert!((lx2 - 20.0).abs() < 1e-6);
        assert!((ly2 - 20.0).abs() < 1e-6);
        assert!((lw2 - 420.0).abs() < 1e-6);
        assert!((lh2 - 720.0).abs() < 1e-6);
        assert!(is_point_in_overlay_hotzone(lx2, ly2, lw2, lh2));
    }

    #[test]
    fn test_scene_url_query_omitted_for_default_and_appended_for_custom() {
        assert_eq!(
            dambo_core::scene::append_scene_query("http://127.0.0.1:3838/transparent-danmu/", 0),
            "http://127.0.0.1:3838/transparent-danmu/"
        );
        assert_eq!(
            dambo_core::scene::append_scene_query("http://127.0.0.1:3838/transparent-danmu/", 2),
            "http://127.0.0.1:3838/transparent-danmu/?scene=2"
        );
        assert_eq!(
            dambo_core::scene::append_scene_query_ref(
                "http://127.0.0.1:3838/transparent-danmu/",
                Some("chat")
            ),
            "http://127.0.0.1:3838/transparent-danmu/?scene=chat"
        );
        assert_eq!(
            dambo_core::scene::append_scene_query("http://127.0.0.1:3838/transparent-danmu/m", 0),
            "http://127.0.0.1:3838/transparent-danmu/m"
        );
        assert_eq!(
            dambo_core::scene::append_scene_query_ref(
                "http://127.0.0.1:3838/transparent-danmu/m",
                Some("game")
            ),
            "http://127.0.0.1:3838/transparent-danmu/m?scene=game"
        );
    }
}
