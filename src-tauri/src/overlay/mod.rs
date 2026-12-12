pub(crate) mod hotzone;

use crate::app_util::{AppExt, CmdResult, WindowSpec, build_webview_window};
use crate::bridge::{AppContext, active_locale, sync_scene_ui_state_excluding};
use crate::i18n;
use crate::os::open_in_os;
use dambo_core::DamboRuntime;
use dambo_core::plugin::PluginInfo;
use dambo_core::presence::PluginOpenSummary;
use hotzone::{
    OverlayHotzoneHit, cursor_overlay_hotzone, is_linux_wayland_session, primary_cursor_scale,
};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow};

pub(crate) const PLUGIN_OVERLAY_PREFIX: &str = "plugin-overlay-";
const OVERLAY_SCENE_LOCK_SEP: &str = "--scene-";
const OVERLAY_MIN_WIDTH: f64 = 136.0;
const OVERLAY_MIN_HEIGHT: f64 = 100.0;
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
    pub(crate) scene_color: String,
    pub(crate) locale: String,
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

/// Parse a `plugin-overlay-*` window label into `(plugin_name, optional_locked_scene_id)`.
pub(crate) fn parse_overlay_label(label: &str) -> Option<(&str, Option<u32>)> {
    let rest = label.strip_prefix(PLUGIN_OVERLAY_PREFIX)?;
    if rest.is_empty() {
        return None;
    }
    if let Some((plugin_name, sid_raw)) = rest.rsplit_once(OVERLAY_SCENE_LOCK_SEP)
        && !plugin_name.is_empty()
        && let Ok(sid) = sid_raw.parse::<u32>()
        && sid > dambo_core::scene::DEFAULT_SCENE_ID
    {
        return Some((plugin_name, Some(sid)));
    }
    Some((rest, None))
}

fn require_overlay_target(label: &str) -> CmdResult<(&str, Option<u32>)> {
    parse_overlay_label(label)
        .ok_or_else(|| "Command is restricted to plugin overlay windows".into())
}

fn require_overlay_plugin(label: &str) -> CmdResult<&str> {
    require_overlay_target(label).map(|(name, _)| name)
}

fn dispatch_overlay_event(win: &WebviewWindow, target: &str, event: &str, detail_json: &str) {
    let _ = win.eval(format!(
        "{target}dispatchEvent(new CustomEvent('{event}',{{detail:{detail_json}}}));"
    ));
}

fn set_overlay_hotzone_ui(win: &WebviewWindow, active: bool, in_top_bar: bool) {
    dispatch_overlay_event(
        win,
        OVERLAY_HOST_TARGET,
        "dambo-hotzone",
        &format!("{{active:{active},inTopBar:{in_top_bar}}}"),
    );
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

    pub(crate) fn set_interacting(&self, window: &WebviewWindow, active: bool, touch: bool) {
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
        window: &WebviewWindow,
        enabled: bool,
    ) -> CmdResult<OverlayPinStateDto> {
        let label = window.label();
        require_overlay_plugin(label)?;
        window.set_always_on_top(enabled)?;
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
        window: &WebviewWindow,
        enabled: bool,
    ) -> CmdResult<OverlayPinStateDto> {
        let label = window.label();
        require_overlay_plugin(label)?;

        if !enabled || is_linux_wayland_session() {
            let (should_warn, state) =
                self.inner
                    .lock()
                    .map_or((false, OverlayPinStateDto::default()), |mut guard| {
                        let st = guard.windows.entry(label.to_string()).or_default();
                        st.disable_passthrough();
                        let pin = st.pin_state();
                        let warn = enabled && !std::mem::replace(&mut guard.wayland_warned, true);
                        (warn, pin)
                    });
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
                    guard.windows.retain(|label, _| app.win(label).is_some());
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
                    let Some(win) = app.win(&label) else {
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
async fn get_overlay_state(window: WebviewWindow) -> CmdResult<OverlayPinStateDto> {
    require_overlay_plugin(window.label())?;
    Ok(window.ctx().overlays.pin_state(window.label()))
}

#[tauri::command]
async fn set_always_on_top(window: WebviewWindow, enabled: bool) -> CmdResult<OverlayPinStateDto> {
    window.ctx().overlays.set_always_on_top(&window, enabled)
}

#[tauri::command]
async fn set_passthrough(window: WebviewWindow, enabled: bool) -> CmdResult<OverlayPinStateDto> {
    window
        .ctx()
        .overlays
        .set_passthrough(window.app_handle(), &window, enabled)
}

#[tauri::command]
async fn open_manage(window: WebviewWindow) -> CmdResult<String> {
    let (plugin_name, locked_scene) = require_overlay_target(window.label())?;
    open_plugin_manage_page(&window.ctx().runtime, plugin_name, locked_scene)
}

#[tauri::command]
async fn set_interacting(
    window: WebviewWindow,
    active: bool,
    touch: Option<bool>,
) -> CmdResult<()> {
    require_overlay_plugin(window.label())?;
    window
        .ctx()
        .overlays
        .set_interacting(&window, active, touch.unwrap_or(false));
    Ok(())
}

#[tauri::command]
async fn get_overlay_meta(window: WebviewWindow) -> CmdResult<OverlayMetaDto> {
    let (plugin_name, locked_scene) = require_overlay_target(window.label())?;
    let rt = &window.ctx().runtime;
    let scene_id = locked_scene.unwrap_or_else(|| rt.active_scene());
    Ok(resolve_overlay_meta_for_scene(
        rt,
        plugin_name,
        scene_id,
        active_locale(rt),
    ))
}

#[tauri::command]
pub(crate) async fn open_plugin_desktop(
    app: AppHandle,
    plugin_name: String,
    scene_id: Option<u32>,
) -> CmdResult<()> {
    open_plugin_desktop_window(&app, &app.ctx().runtime, &plugin_name, scene_id)
}

#[tauri::command]
pub(crate) async fn close_plugin_desktop(
    app: AppHandle,
    plugin_name: String,
    scene_id: Option<u32>,
) -> CmdResult<()> {
    close_plugin_desktop_window(&app, &app.ctx().runtime, &plugin_name, scene_id)
}

#[tauri::command]
pub(crate) async fn open_plugin_manage(
    plugin_name: String,
    scene_id: Option<u32>,
    ctx: State<'_, AppContext>,
) -> CmdResult<String> {
    open_plugin_manage_page(&ctx.runtime, &plugin_name, scene_id)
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

pub(crate) fn plugin_overlay_label_for_scene(
    plugin_name: &str,
    locked_scene: Option<u32>,
) -> String {
    match locked_scene.filter(|&sid| sid > dambo_core::scene::DEFAULT_SCENE_ID) {
        Some(sid) => format!("{PLUGIN_OVERLAY_PREFIX}{plugin_name}{OVERLAY_SCENE_LOCK_SEP}{sid}"),
        None => plugin_overlay_label(plugin_name),
    }
}

pub(crate) fn is_plugin_desktop_open(
    app: &AppHandle,
    plugin_name: &str,
    excluding_label: Option<&str>,
) -> bool {
    let label = plugin_overlay_label(plugin_name);
    excluding_label != Some(label.as_str()) && app.win(&label).is_some()
}

pub(crate) fn list_desktop_open_canvas_scenes(
    app: &AppHandle,
    runtime: &DamboRuntime,
    excluding_label: Option<&str>,
) -> Vec<u32> {
    let mut ids = Vec::new();
    for (label, _) in app.webview_windows() {
        if excluding_label == Some(label.as_str()) {
            continue;
        }
        let Some((plugin_name, locked_scene)) = parse_overlay_label(&label) else {
            continue;
        };
        if !plugin_name.eq_ignore_ascii_case("canvas") {
            continue;
        }
        let sid = locked_scene.unwrap_or_else(|| runtime.active_scene());
        if sid > dambo_core::scene::DEFAULT_SCENE_ID {
            ids.push(sid);
        }
    }
    ids.sort_unstable();
    ids.dedup();
    ids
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

fn resolve_scene_display_meta(
    runtime: &DamboRuntime,
    scene_id: u32,
    locale: &str,
) -> (String, String) {
    if scene_id == dambo_core::scene::DEFAULT_SCENE_ID {
        return (String::new(), String::new());
    }
    runtime
        .scene_store
        .list()
        .into_iter()
        .find(|s| s.id == scene_id)
        .map_or_else(
            || (String::new(), String::new()),
            |s| {
                let label = i18n::scene_display_name(
                    locale,
                    s.preset_key.as_deref(),
                    s.slug.as_deref(),
                    &s.name,
                );
                let color = s.resolved_color();
                (label, color)
            },
        )
}

pub(crate) fn resolve_overlay_meta_for_scene(
    runtime: &DamboRuntime,
    plugin_name: &str,
    scene_id: u32,
    locale: &str,
) -> OverlayMetaDto {
    let plugin_title = runtime.plugins.get(plugin_name).map_or_else(
        || plugin_name.to_string(),
        |p| p.display_title_for_locale(locale).to_string(),
    );
    let (scene_label, scene_color) = resolve_scene_display_meta(runtime, scene_id, locale);
    OverlayMetaDto {
        plugin_title,
        scene_label,
        scene_color,
        locale: locale.to_string(),
    }
}

fn push_overlay_meta_to_window(win: &WebviewWindow, meta: &OverlayMetaDto) {
    if let Ok(detail_json) = serde_json::to_string(meta) {
        dispatch_overlay_event(win, OVERLAY_HOST_TARGET, "dambo-overlay-meta", &detail_json);
    }
}

pub(crate) fn refresh_open_overlay_meta(app: &AppHandle, runtime: &DamboRuntime) {
    let locale = active_locale(runtime);
    for (label, win) in app.webview_windows() {
        let Some((plugin_name, locked_scene)) = parse_overlay_label(&label) else {
            continue;
        };
        let scene_id = locked_scene.unwrap_or_else(|| runtime.active_scene());
        let meta = resolve_overlay_meta_for_scene(runtime, plugin_name, scene_id, locale);
        let _ = win.set_title(&meta.plugin_title);
        push_overlay_meta_to_window(&win, &meta);
    }
}

/// Build self-contained full-width top control strip & 8-way resize script injected into `plugin-overlay-*` windows.
pub(crate) fn build_overlay_control_script(
    locale: &str,
    plugin_title: &str,
    scene_label: &str,
    scene_color: &str,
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
    let color_json = serde_json::to_string(scene_color).unwrap_or_else(|_| "\"\"".to_string());
    let locale_json = serde_json::to_string(locale).unwrap_or_else(|_| "\"zh-CN\"".to_string());
    let base = include_str!("../overlay_control.js")
        .replace("__DAMBO_PLUGIN_TITLE__", &title_json)
        .replace("__DAMBO_SCENE_LABEL__", &scene_json)
        .replace("__DAMBO_SCENE_COLOR__", &color_json)
        .replace("__DAMBO_LOCALE__", &locale_json);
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
    scene_id: Option<u32>,
) -> CmdResult<()> {
    let plugin = runtime
        .plugins
        .get(plugin_name)
        .ok_or_else(|| format!("Plugin '{plugin_name}' not found"))?;
    let locked_scene = scene_id.filter(|&sid| sid > dambo_core::scene::DEFAULT_SCENE_ID);
    let effective_scene = locked_scene.unwrap_or_else(|| runtime.active_scene());
    let raw_url = desktop_overlay_url(runtime, &plugin.name, effective_scene);
    let parsed_url: tauri::Url = raw_url
        .parse()
        .map_err(|e| format!("Invalid plugin URL '{raw_url}': {e}"))?;

    let label = plugin_overlay_label_for_scene(&plugin.name, locked_scene);
    if let Some(win) = app.win(&label) {
        if win.url().ok().as_ref() != Some(&parsed_url) {
            let _ = win.navigate(parsed_url);
        }
        let _ = win.unminimize();
        let _ = win.show();
    } else {
        if plugin.name.eq_ignore_ascii_case("canvas")
            && effective_scene == dambo_core::scene::DEFAULT_SCENE_ID
        {
            return Err("Select a business scene first".into());
        }
        let width = f64::from(plugin.obs_width.unwrap_or(420)).max(OVERLAY_MIN_WIDTH);
        let height = f64::from(plugin.obs_height.unwrap_or(720)).max(OVERLAY_MIN_HEIGHT);
        let locale = active_locale(runtime);
        let meta = resolve_overlay_meta_for_scene(runtime, &plugin.name, effective_scene, locale);
        let script = build_overlay_control_script(
            locale,
            &meta.plugin_title,
            &meta.scene_label,
            &meta.scene_color,
        );
        let win = build_webview_window(
            app,
            WindowSpec {
                label: &label,
                url: WebviewUrl::External(parsed_url),
                title: &meta.plugin_title,
                size: (width, height),
                resizable: true,
                always_on_top: false,
            },
            |b| {
                b.min_inner_size(OVERLAY_MIN_WIDTH, OVERLAY_MIN_HEIGHT)
                    .decorations(false)
                    .transparent(true)
                    .shadow(false)
                    .focused(false)
                    .skip_taskbar(false)
                    .initialization_script(script)
            },
        )?;
        let _ = win.set_ignore_cursor_events(false);
        crate::window_bounds::restore_overlay_bounds_for_scene(
            app,
            &win,
            runtime,
            &plugin.name,
            effective_scene,
            (width, height),
            (OVERLAY_MIN_WIDTH, OVERLAY_MIN_HEIGHT),
        );
        let _ = win.show();
        if let Some(ctx) = app.try_ctx() {
            ctx.overlays.register_window(&label);
        }
    }

    runtime.instances.register_desktop_locked(
        &plugin.name,
        &plugin.plugin_id,
        effective_scene,
        locked_scene,
    );
    sync_scene_ui_state_excluding(app, None);
    Ok(())
}

pub(crate) fn close_plugin_desktop_window(
    app: &AppHandle,
    runtime: &DamboRuntime,
    plugin_name: &str,
    scene_id: Option<u32>,
) -> CmdResult<()> {
    let locked_scene = scene_id.filter(|&sid| sid > dambo_core::scene::DEFAULT_SCENE_ID);
    let effective_scene = locked_scene.unwrap_or_else(|| runtime.active_scene());
    let label = plugin_overlay_label_for_scene(plugin_name, locked_scene);
    if let Some(ctx) = app.try_ctx() {
        ctx.overlays.remove_window(&label);
    }
    runtime
        .instances
        .unregister_desktop_locked(plugin_name, locked_scene);
    if let Some(win) = app.win(&label) {
        if let Some(ctx) = app.try_ctx()
            && let Some(bounds) = crate::window_bounds::capture_webview_overlay_bounds(&win)
        {
            ctx.bounds.flush_save(
                runtime,
                &crate::window_bounds::overlay_bounds_key(plugin_name),
                effective_scene,
                bounds,
            );
        }
        if win.close().is_err() {
            win.destroy()?;
        }
    }
    sync_scene_ui_state_excluding(app, Some(&label));
    Ok(())
}

/// Reload-navigate all currently open `plugin-overlay-*` Desktop windows to the target Scene URL.
pub(crate) fn sync_open_overlays_to_scene(app: &AppHandle, runtime: &DamboRuntime, scene_id: u32) {
    for (label, win) in app.webview_windows() {
        let Some((plugin_name, locked_scene)) = parse_overlay_label(&label) else {
            continue;
        };
        // Scene-locked canvas overlays stay pinned to their explicit scene.
        if locked_scene.is_some() {
            continue;
        }
        let is_canvas = plugin_name.eq_ignore_ascii_case("canvas");
        if is_canvas && scene_id == dambo_core::scene::DEFAULT_SCENE_ID {
            let _ = close_plugin_desktop_window(app, runtime, plugin_name, None);
            continue;
        }
        let plugin_info = runtime.plugins.get(plugin_name);
        let plugin_id = plugin_info
            .as_ref()
            .map_or_else(|| plugin_name.to_string(), |p| p.plugin_id.clone());
        let def_w = f64::from(
            plugin_info
                .as_ref()
                .and_then(|p| p.obs_width)
                .unwrap_or(420),
        )
        .max(OVERLAY_MIN_WIDTH);
        let def_h = f64::from(
            plugin_info
                .as_ref()
                .and_then(|p| p.obs_height)
                .unwrap_or(720),
        )
        .max(OVERLAY_MIN_HEIGHT);
        runtime
            .instances
            .register_desktop(plugin_name, &plugin_id, scene_id);

        // Smoothly restore saved bounds for this plugin in the target scene (or fallback `@0`).
        crate::window_bounds::restore_overlay_bounds_for_scene(
            app,
            &win,
            runtime,
            plugin_name,
            scene_id,
            (def_w, def_h),
            (OVERLAY_MIN_WIDTH, OVERLAY_MIN_HEIGHT),
        );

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
                &resolve_overlay_meta_for_scene(
                    runtime,
                    plugin_name,
                    scene_id,
                    active_locale(runtime),
                ),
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
    scene_id: Option<u32>,
) -> CmdResult<String> {
    let plugin = runtime
        .plugins
        .get(plugin_name)
        .ok_or_else(|| format!("Plugin '{plugin_name}' not found"))?;
    let effective_scene = scene_id
        .filter(|&sid| sid > dambo_core::scene::DEFAULT_SCENE_ID)
        .unwrap_or_else(|| runtime.active_scene());
    Ok(open_url(runtime.plugin_manage_url_for_scene(
        &plugin.name,
        effective_scene,
    )))
}
