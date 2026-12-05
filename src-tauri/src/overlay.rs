use crate::os::open_in_os;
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
const OVERLAY_MIN_WIDTH: f64 = 220.0;
const OVERLAY_MIN_HEIGHT: f64 = 120.0;
const OVERLAY_TOP_HOTZONE_HEIGHT: f64 = 46.0;
const OVERLAY_RESIZE_BORDER_PX: f64 = 8.0;
const OVERLAY_HOTZONE_POLL_INTERVAL: Duration = Duration::from_millis(33);
const OVERLAY_INTERACT_GRACE: Duration = Duration::from_millis(700);
const OVERLAY_GEOMETRY_GRACE: Duration = Duration::from_millis(300);
const OVERLAY_HOST_TARGET: &str = "document.getElementById('dambo-overlay-host')?.";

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
struct OverlayHotzoneHit {
    in_hotzone: bool,
    in_top_bar: bool,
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

    fn disable_passthrough(&mut self) {
        self.passthrough = false;
        self.ignoring_cursor = false;
        self.hotzone_visible = false;
        self.top_bar_hot = false;
        self.touch_interacting = false;
        self.interacting_until = None;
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

fn is_linux_wayland_session() -> bool {
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::env::var_os("WAYLAND_DISPLAY").is_some_and(|v| !v.is_empty())
            && !std::env::var("GDK_BACKEND")
                .ok()
                .is_some_and(|v| v.eq_ignore_ascii_case("x11"))
    }
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    false
}

#[derive(Clone, Copy, Debug)]
struct OverlayBounds {
    outer_x: i32,
    outer_y: i32,
    inner_w: u32,
    inner_h: u32,
    scale: f64,
}

fn valid_scale(s: f64, fallback: f64) -> f64 {
    if s > 0.0 && s.is_finite() {
        s
    } else {
        fallback
    }
}

fn compute_overlay_local_logical_point(
    cursor_physical: (f64, f64),
    cursor_scale: f64,
    bounds: OverlayBounds,
    macos_mixed_dpi_space: bool,
) -> (f64, f64, f64, f64) {
    let ws = valid_scale(bounds.scale, 1.0);
    let (w, h) = (
        f64::from(bounds.inner_w) / ws,
        f64::from(bounds.inner_h) / ws,
    );
    if macos_mixed_dpi_space {
        let cs = valid_scale(cursor_scale, ws);
        (
            cursor_physical.0 / cs - f64::from(bounds.outer_x) / ws,
            cursor_physical.1 / cs - f64::from(bounds.outer_y) / ws,
            w,
            h,
        )
    } else {
        (
            (cursor_physical.0 - f64::from(bounds.outer_x)) / ws,
            (cursor_physical.1 - f64::from(bounds.outer_y)) / ws,
            w,
            h,
        )
    }
}

fn evaluate_overlay_hotzone(lx: f64, ly: f64, w: f64, h: f64) -> OverlayHotzoneHit {
    if ![lx, ly, w, h].into_iter().all(f64::is_finite)
        || w <= 0.0
        || h <= 0.0
        || lx < 0.0
        || ly < 0.0
        || lx > w
        || ly > h
    {
        return OverlayHotzoneHit::default();
    }
    if ly <= OVERLAY_TOP_HOTZONE_HEIGHT {
        return OverlayHotzoneHit {
            in_hotzone: true,
            in_top_bar: true,
        };
    }
    let on_edge = lx <= OVERLAY_RESIZE_BORDER_PX
        || lx >= w - OVERLAY_RESIZE_BORDER_PX
        || ly >= h - OVERLAY_RESIZE_BORDER_PX;
    OverlayHotzoneHit {
        in_hotzone: on_edge,
        in_top_bar: false,
    }
}

pub(crate) fn overlay_plugin_name_from_label(label: &str) -> Option<&str> {
    label
        .strip_prefix(PLUGIN_OVERLAY_PREFIX)
        .filter(|name| !name.is_empty())
}

fn require_overlay_plugin(label: &str) -> Result<&str, String> {
    overlay_plugin_name_from_label(label)
        .ok_or_else(|| "Command is restricted to plugin overlay windows".to_string())
}

fn dispatch_overlay_event(
    win: &tauri::WebviewWindow,
    target: &str,
    event: &str,
    detail_json: &str,
) {
    let _ = win.eval(format!(
        "{target}dispatchEvent(new CustomEvent('{event}',{{detail:{detail_json}}}));"
    ));
}

fn set_overlay_hotzone_ui(win: &tauri::WebviewWindow, active: bool, in_top_bar: bool) {
    dispatch_overlay_event(
        win,
        OVERLAY_HOST_TARGET,
        "dambo-hotzone",
        &format!("{{active:{active},inTopBar:{in_top_bar}}}"),
    );
}

fn cursor_overlay_hotzone(
    win: &tauri::WebviewWindow,
    cursor_pos: tauri::PhysicalPosition<f64>,
    cursor_scale: f64,
) -> Option<OverlayHotzoneHit> {
    let (outer_pos, inner_size) = (win.outer_position().ok()?, win.inner_size().ok()?);
    let (lx, ly, w, h) = compute_overlay_local_logical_point(
        (cursor_pos.x, cursor_pos.y),
        cursor_scale,
        OverlayBounds {
            outer_x: outer_pos.x,
            outer_y: outer_pos.y,
            inner_w: inner_size.width,
            inner_h: inner_size.height,
            scale: win.scale_factor().unwrap_or(1.0),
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
        let mut need_unignore = false;
        if let Ok(mut guard) = self.inner.lock() {
            let st = guard.windows.entry(window.label().to_string()).or_default();
            if touch {
                st.touch_interacting = active;
            } else {
                st.interacting_until = active.then(|| Instant::now() + OVERLAY_INTERACT_GRACE);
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
        require_overlay_plugin(label)?;
        window
            .set_always_on_top(enabled)
            .map_err(|e| e.to_string())?;
        Ok(self.inner.lock().map_or(
            OverlayPinStateDto {
                pinned: enabled,
                passthrough: false,
            },
            |mut guard| {
                let st = guard.windows.entry(label.to_string()).or_default();
                st.pinned = enabled;
                st.pin_state()
            },
        ))
    }

    pub(crate) fn set_passthrough(
        &self,
        app: &AppHandle,
        window: &tauri::WebviewWindow,
        enabled: bool,
    ) -> Result<OverlayPinStateDto, String> {
        let label = window.label();
        require_overlay_plugin(label)?;

        if !enabled || is_linux_wayland_session() {
            let (should_warn, state) = self.inner.lock().map_or(
                (
                    false,
                    OverlayPinStateDto {
                        pinned: false,
                        passthrough: false,
                    },
                ),
                |mut guard| {
                    let st = guard.windows.entry(label.to_string()).or_default();
                    st.disable_passthrough();
                    let pin = st.pin_state();
                    let warn = enabled && !std::mem::replace(&mut guard.wayland_warned, true);
                    (warn, pin)
                },
            );
            if should_warn {
                log::warn!(
                    "Linux Wayland session detected: global cursor coordinates are unavailable for click-through hotzones; keeping mouse passthrough disabled"
                );
            }
            let _ = window.set_ignore_cursor_events(false);
            if !enabled {
                set_overlay_hotzone_ui(window, false, false);
            }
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

        let (spawn_monitor, state) = self.inner.lock().map_or(
            (
                false,
                OverlayPinStateDto {
                    pinned: false,
                    passthrough: true,
                },
            ),
            |mut guard| {
                let st = guard.windows.entry(label.to_string()).or_default();
                st.passthrough = true;
                st.ignoring_cursor = want_ignore;
                st.hotzone_visible = !want_ignore;
                st.top_bar_hot = hit.in_top_bar;
                let state = st.pin_state();
                (!std::mem::replace(&mut guard.monitor_running, true), state)
            },
        );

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
                        .filter(|(_, s)| s.passthrough)
                        .map(|(l, _)| l.clone())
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
                let (cursor_scale, now) = (primary_cursor_scale(&app), Instant::now());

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
                        let Some(st) = guard.windows.get_mut(&label).filter(|s| s.passthrough)
                        else {
                            continue;
                        };
                        let allow = hit.in_hotzone || st.is_interacting(now);
                        let ignore = !allow;
                        (st.ignoring_cursor != ignore
                            || st.hotzone_visible != allow
                            || st.top_bar_hot != hit.in_top_bar)
                            .then(|| {
                                let cursor_changed = st.ignoring_cursor != ignore;
                                st.ignoring_cursor = ignore;
                                st.hotzone_visible = allow;
                                st.top_bar_hot = hit.in_top_bar;
                                (cursor_changed, ignore, allow, hit.in_top_bar)
                            })
                    };
                    if let Some((cursor_changed, ignore, allow, top_bar)) = transition {
                        if cursor_changed {
                            let _ = win.set_ignore_cursor_events(ignore);
                        }
                        set_overlay_hotzone_ui(&win, allow, top_bar);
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
    require_overlay_plugin(window.label())?;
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
    open_plugin_manage_page(&ctx.runtime, require_overlay_plugin(window.label())?)
}

#[tauri::command]
async fn set_interacting(
    window: tauri::WebviewWindow,
    active: bool,
    touch: Option<bool>,
    ctx: State<'_, AppContext>,
) -> Result<(), String> {
    require_overlay_plugin(window.label())?;
    ctx.overlays
        .set_interacting(&window, active, touch.unwrap_or(false));
    Ok(())
}

#[tauri::command]
async fn get_overlay_meta(
    window: tauri::WebviewWindow,
    ctx: State<'_, AppContext>,
) -> Result<OverlayMetaDto, String> {
    let plugin_name = require_overlay_plugin(window.label())?;
    Ok(resolve_overlay_meta(
        &ctx.runtime,
        plugin_name,
        active_locale(&ctx.runtime),
    ))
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
    format!("{PLUGIN_OVERLAY_PREFIX}{plugin_name}")
}

pub(crate) fn is_plugin_desktop_open(
    app: &AppHandle,
    plugin_name: &str,
    excluding_label: Option<&str>,
) -> bool {
    let label = plugin_overlay_label(plugin_name);
    excluding_label != Some(label.as_str()) && app.get_webview_window(&label).is_some()
}

fn desktop_overlay_url(runtime: &DamboRuntime, name: &str, scene_id: u32) -> String {
    let scene_ref = runtime.scene_store.url_key_for_id(scene_id);
    if let Some(loopback) = runtime.local_loopback_host() {
        let base = format!("http://{loopback}:{}/{name}/", runtime.config.server.port);
        dambo_core::scene::append_scene_query_ref(&base, scene_ref.as_deref())
    } else {
        let fallback = runtime.plugin_url_for_scene(name, scene_id);
        log::warn!(
            "Companion loopback listener unavailable for '{name}'; opening overlay via {fallback} (window controls require localhost/127.0.0.1 capability)"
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
    let usage_map: HashMap<String, usize> = runtime
        .scene_store
        .list_summaries_sync(
            active_scene,
            &runtime.plugins,
            &runtime.plugin_store,
            &runtime.instances,
        )
        .into_iter()
        .find(|s| s.id == active_scene)
        .map(|s| {
            s.plugins
                .into_iter()
                .map(|u| (u.namedomain, u.override_count))
                .collect()
        })
        .unwrap_or_default();
    let active_map: HashMap<String, (bool, bool)> = runtime
        .active_plugins_snapshot()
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
            let active_flags = active_map.get(&p.name).copied();
            let (canvas_referenced, display_active_in_scene) =
                active_flags.unwrap_or((false, false));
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
                scene_override_count: usage_map.get(&p.namedomain).copied().unwrap_or(0),
                canvas_referenced,
                display_active_in_scene,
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
    runtime
        .scene_store
        .list()
        .into_iter()
        .find(|s| s.id == scene_id)
        .map_or_else(String::new, |s| {
            i18n::scene_display_name(locale, s.preset_key.as_deref(), &s.name).to_string()
        })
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
    OverlayMetaDto {
        plugin_title,
        scene_label: resolve_scene_display_label(runtime, runtime.active_scene(), locale),
    }
}

fn push_overlay_meta_to_window(win: &tauri::WebviewWindow, meta: &OverlayMetaDto) {
    if let Ok(detail_json) = serde_json::to_string(meta) {
        dispatch_overlay_event(win, OVERLAY_HOST_TARGET, "dambo-overlay-meta", &detail_json);
    }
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
    const TITLE_KEYS: &[(&str, &str, &str)] = &[
        (
            "__DAMBO_DRAG_TITLE__",
            "overlay.drag_title",
            "\"Drag window\"",
        ),
        (
            "__DAMBO_SETTINGS_TITLE__",
            "overlay.settings_title",
            "\"Plugin settings\"",
        ),
        (
            "__DAMBO_PIN_TITLE__",
            "overlay.pin_title",
            "\"Always on top\"",
        ),
        (
            "__DAMBO_UNPIN_TITLE__",
            "overlay.unpin_title",
            "\"Disable always on top\"",
        ),
        (
            "__DAMBO_PASSTHROUGH_TITLE__",
            "overlay.passthrough_title",
            "\"Enable click-through\"",
        ),
        (
            "__DAMBO_UNPASSTHROUGH_TITLE__",
            "overlay.unpassthrough_title",
            "\"Disable click-through\"",
        ),
        (
            "__DAMBO_CLOSE_TITLE__",
            "overlay.close_title",
            "\"Close window (Esc)\"",
        ),
    ];
    let title_json = serde_json::to_string(plugin_title).unwrap_or_else(|_| "\"\"".to_string());
    let scene_json = serde_json::to_string(scene_label).unwrap_or_else(|_| "\"\"".to_string());
    let base = include_str!("overlay_control.js")
        .replace("__DAMBO_PLUGIN_TITLE__", &title_json)
        .replace("__DAMBO_SCENE_LABEL__", &scene_json);
    TITLE_KEYS
        .iter()
        .fold(base, |acc, &(placeholder, key, fallback)| {
            let val = serde_json::to_string(i18n::t(locale, key))
                .unwrap_or_else(|_| fallback.to_string());
            acc.replace(placeholder, &val)
        })
}

pub(crate) fn open_plugin_desktop_window(
    app: &AppHandle,
    runtime: &DamboRuntime,
    plugin_name: &str,
) -> Result<(), String> {
    let plugin = runtime
        .plugins
        .get(plugin_name)
        .ok_or_else(|| format!("Plugin '{plugin_name}' not found"))?;
    let active_scene = runtime.active_scene();
    let raw_url = desktop_overlay_url(runtime, &plugin.name, active_scene);
    let parsed_url: tauri::Url = raw_url
        .parse()
        .map_err(|e| format!("Invalid plugin URL '{raw_url}': {e}"))?;

    let label = plugin_overlay_label(&plugin.name);
    if let Some(win) = app.get_webview_window(&label) {
        if win.url().ok().as_ref() != Some(&parsed_url) {
            let _ = win.navigate(parsed_url);
        }
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    } else {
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
        let is_canvas =
            plugin_name.eq_ignore_ascii_case("canvas") || plugin_name.eq_ignore_ascii_case("scene");
        if is_canvas && scene_id == dambo_core::scene::DEFAULT_SCENE_ID {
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

        if is_canvas {
            let scene_url_key = runtime
                .scene_store
                .url_key_for_id(scene_id)
                .unwrap_or_else(|| scene_id.to_string());
            let key_json =
                serde_json::to_string(&scene_url_key).unwrap_or_else(|_| "\"\"".to_string());
            dispatch_overlay_event(
                &win,
                "window.",
                "dambo-active-scene",
                &format!("{{active_scene:{scene_id},scene_url_key:{key_json}}}"),
            );
            push_overlay_meta_to_window(
                &win,
                &resolve_overlay_meta(runtime, plugin_name, active_locale(runtime)),
            );
            continue;
        }

        let raw_url = desktop_overlay_url(runtime, plugin_name, scene_id);
        match raw_url.parse::<tauri::Url>() {
            Ok(parsed) => {
                if let Err(e) = win.navigate(parsed) {
                    log::warn!("Failed to navigate overlay '{label}' to scene #{scene_id}: {e}");
                }
            }
            Err(e) => {
                log::warn!("Invalid overlay URL '{raw_url}' while switching scene #{scene_id}: {e}")
            }
        }
    }
}

pub(crate) fn open_url(url: String) -> String {
    open_in_os(&url);
    url
}

pub(crate) fn open_plugin_manage_page(
    runtime: &DamboRuntime,
    plugin_name: &str,
) -> Result<String, String> {
    let plugin = runtime
        .plugins
        .get(plugin_name)
        .ok_or_else(|| format!("Plugin '{plugin_name}' not found"))?;
    Ok(open_url(runtime.plugin_manage_url_for_scene(
        &plugin.name,
        runtime.active_scene(),
    )))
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
        for needle in [
            "window.self !== window.top",
            "dambo-overlay-host",
            "attachShadow",
            "plugin:window|start_dragging",
            "plugin:window|start_resize_dragging",
            "plugin:window|outer_position",
            "plugin:window|scale_factor",
            "plugin:window|set_position",
            "plugin:window|close",
            "plugin:dambo-overlay|get_overlay_state",
            "plugin:dambo-overlay|set_always_on_top",
            "plugin:dambo-overlay|set_passthrough",
            "plugin:dambo-overlay|open_manage",
            "plugin:dambo-overlay|set_interacting",
            "plugin:dambo-overlay|get_overlay_meta",
            "touch-action: none;",
            "setPointerCapture",
            "dambo-topbar",
            "dambo-pin-btn",
            "dambo-passthrough-btn",
            "dambo-settings-btn",
            "dambo-close-btn",
            "dambo-hotzone",
            "dambo-overlay-meta",
            "rotate(45deg)",
            "Escape",
            "透明弹幕",
            "杂谈",
            "拖动窗口",
            "插件设置",
            "置顶窗口",
            "取消置顶",
            "开启鼠标穿透",
            "关闭鼠标穿透",
            "关闭窗口 (Esc)",
        ] {
            assert!(
                zh_script.contains(needle),
                "Missing '{needle}' in zh script"
            );
        }
        assert!(!zh_script.contains("dambo-drag-btn"));
        let pos = [
            "id=\"dambo-pin-btn\"",
            "id=\"dambo-passthrough-btn\"",
            "id=\"dambo-settings-btn\"",
            "id=\"dambo-close-btn\"",
        ]
        .map(|id| zh_script.find(id).unwrap());
        assert!(pos.windows(2).all(|w| w[0] < w[1]));

        let ja_script = build_overlay_control_script(i18n::LOCALE_JA, "透過弾幕", "雑談");
        for needle in [
            "ウィンドウをドラッグ",
            "プラグイン設定",
            "常に手前に表示",
            "最前面表示を解除",
            "マウス透過をオン",
            "マウス透過をオフ",
            "ウィンドウを閉じる (Esc)",
        ] {
            assert!(
                ja_script.contains(needle),
                "Missing '{needle}' in ja script"
            );
        }
    }

    #[test]
    fn test_overlay_hotzone_geometry_and_mixed_dpi_coordinates() {
        let (w, h) = (420.0, 720.0);
        for (x, y, hot, top) in [
            (210.0, 360.0, false, false),
            (210.0, 24.0, true, true),
            (24.0, 24.0, true, true),
            (68.0, 32.0, true, true),
            (w - 24.0, 24.0, true, true),
            (w - 68.0, 32.0, true, true),
            (210.0, OVERLAY_TOP_HOTZONE_HEIGHT + 2.0, false, false),
            (-1.0, 10.0, false, false),
            (w + 1.0, 10.0, false, false),
            (210.0, 4.0, true, true),
            (210.0, h - 4.0, true, false),
            (4.0, 360.0, true, false),
            (w - 4.0, 360.0, true, false),
            (w - 3.0, h - 3.0, true, false),
        ] {
            let hit = evaluate_overlay_hotzone(x, y, w, h);
            assert_eq!((hit.in_hotzone, hit.in_top_bar), (hot, top));
        }

        for (cursor, c_scale, bounds, mixed_dpi) in [
            (
                (3240.0, 60.0),
                2.0,
                OverlayBounds {
                    outer_x: 1600,
                    outer_y: 10,
                    inner_w: 420,
                    inner_h: 720,
                    scale: 1.0,
                },
                true,
            ),
            (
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
            ),
        ] {
            let (lx, ly, lw, lh) =
                compute_overlay_local_logical_point(cursor, c_scale, bounds, mixed_dpi);
            assert!((lx - 20.0).abs() < 1e-6 && (ly - 20.0).abs() < 1e-6);
            assert!((lw - 420.0).abs() < 1e-6 && (lh - 720.0).abs() < 1e-6);
            assert!(evaluate_overlay_hotzone(lx, ly, lw, lh).in_hotzone);
        }
    }
}
