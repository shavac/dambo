pub(crate) mod hotzone;

use crate::app_util::{AppExt, CmdResult, WindowSpec, build_webview_window};
use crate::bridge::{AppContext, active_locale, sync_scene_ui_state_excluding};
use crate::i18n;
use crate::os::open_in_os;
use crate::window_bounds::{
    capture_overlay_bounds, overlay_bounds_key, restore_overlay_bounds_for_scene,
};
use dambo_core::{
    DamboRuntime,
    plugin::PluginInfo,
    presence::PluginOpenSummary,
    scene::{DEFAULT_SCENE_ID, append_scene_query_ref},
};
use hotzone::{
    OverlayHotzoneHit, cursor_overlay_hotzone, is_linux_wayland_session, primary_cursor_scale,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow};

pub(crate) const PLUGIN_OVERLAY_PREFIX: &str = "plugin-overlay-";
const OVERLAY_SCENE_LOCK_SEP: &str = "--scene-";
const OVERLAY_MIN_SIZE: (f64, f64) = (136.0, 100.0);
const HOTZONE_POLL: Duration = Duration::from_millis(33);
const INTERACT_GRACE: Duration = Duration::from_millis(700);
const GEOMETRY_GRACE: Duration = Duration::from_millis(300);
const OVERLAY_HOST_TARGET: &str = "document.getElementById('dambo-overlay-host')?.";

#[derive(Clone, Serialize)]
pub(crate) struct PluginDto {
    pub(crate) name: String,
    pub(crate) route: String,
    pub(crate) url: String,
    pub(crate) manage_route: String,
    pub(crate) manage_url: String,
    pub(crate) is_builtin: bool,
    pub(crate) disabled: bool,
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
    fn pin_state(&self) -> OverlayPinStateDto {
        OverlayPinStateDto {
            pinned: self.pinned,
            passthrough: self.passthrough,
        }
    }
    fn disable_passthrough(&mut self) {
        *self = Self {
            pinned: self.pinned,
            ..Self::default()
        };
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

pub(crate) fn parse_overlay_label(label: &str) -> Option<(&str, Option<u32>)> {
    let rest = label
        .strip_prefix(PLUGIN_OVERLAY_PREFIX)
        .filter(|s| !s.is_empty())?;
    if let Some((name, sid_raw)) = rest.rsplit_once(OVERLAY_SCENE_LOCK_SEP)
        && !name.is_empty()
        && let Ok(sid) = sid_raw.parse::<u32>()
        && sid > DEFAULT_SCENE_ID
    {
        return Some((name, Some(sid)));
    }
    Some((rest, None))
}

fn require_overlay_target(label: &str) -> CmdResult<(&str, Option<u32>)> {
    parse_overlay_label(label)
        .ok_or_else(|| "Command is restricted to plugin overlay windows".into())
}

fn dispatch_overlay_event(win: &WebviewWindow, target: &str, event: &str, detail_json: &str) {
    let _ = win.eval(format!(
        "{target}dispatchEvent(new CustomEvent('{event}',{{detail:{detail_json}}}));"
    ));
}

fn set_hotzone_ui(win: &WebviewWindow, active: bool, in_top_bar: bool) {
    dispatch_overlay_event(
        win,
        OVERLAY_HOST_TARGET,
        "dambo-hotzone",
        &format!("{{active:{active},inTopBar:{in_top_bar}}}"),
    );
}

fn default_overlay_size(plugin: Option<&PluginInfo>) -> (f64, f64) {
    let w = f64::from(plugin.and_then(|p| p.obs_width).unwrap_or(420)).max(OVERLAY_MIN_SIZE.0);
    let h = f64::from(plugin.and_then(|p| p.obs_height).unwrap_or(720)).max(OVERLAY_MIN_SIZE.1);
    (w, h)
}

impl OverlayRegistry {
    pub(crate) fn register_window(&self, label: &str) {
        if let Ok(mut g) = self.inner.lock() {
            g.windows
                .insert(label.into(), OverlayWindowState::default());
        }
    }

    pub(crate) fn remove_window(&self, label: &str) -> bool {
        self.inner
            .lock()
            .ok()
            .is_some_and(|mut g| g.windows.remove(label).is_some())
    }

    pub(crate) fn pin_state(&self, label: &str) -> OverlayPinStateDto {
        self.inner
            .lock()
            .ok()
            .and_then(|g| g.windows.get(label).map(OverlayWindowState::pin_state))
            .unwrap_or_default()
    }

    pub(crate) fn note_geometry_activity(&self, label: &str) {
        if let Ok(mut g) = self.inner.lock()
            && let Some(st) = g.windows.get_mut(label).filter(|s| s.passthrough)
        {
            st.interacting_until = Some(Instant::now() + GEOMETRY_GRACE);
        }
    }

    pub(crate) fn set_interacting(&self, win: &WebviewWindow, active: bool, touch: bool) {
        let label = win.label();
        if win.app_handle().get_webview_window(label).is_none() {
            return;
        }
        let mut unignore = false;
        if let Ok(mut g) = self.inner.lock() {
            let st = g.windows.entry(label.into()).or_default();
            if touch {
                st.touch_interacting = active;
            } else {
                st.interacting_until = active.then(|| Instant::now() + INTERACT_GRACE);
            }
            if active && st.passthrough && st.ignoring_cursor {
                (st.ignoring_cursor, st.hotzone_visible, unignore) = (false, true, true);
            }
        }
        if unignore {
            let _ = win.set_ignore_cursor_events(false);
            set_hotzone_ui(win, true, false);
        }
    }

    pub(crate) fn set_always_on_top(
        &self,
        win: &WebviewWindow,
        enabled: bool,
    ) -> CmdResult<OverlayPinStateDto> {
        let label = win.label();
        require_overlay_target(label)?;
        if win.app_handle().get_webview_window(label).is_none() {
            return Ok(OverlayPinStateDto {
                pinned: enabled,
                passthrough: false,
            });
        }
        win.set_always_on_top(enabled)?;
        Ok(self.inner.lock().map_or(
            OverlayPinStateDto {
                pinned: enabled,
                passthrough: false,
            },
            |mut g| {
                let st = g.windows.entry(label.into()).or_default();
                st.pinned = enabled;
                st.pin_state()
            },
        ))
    }

    pub(crate) fn set_passthrough(
        &self,
        app: &AppHandle,
        win: &WebviewWindow,
        enabled: bool,
    ) -> CmdResult<OverlayPinStateDto> {
        let label = win.label();
        require_overlay_target(label)?;
        if app.get_webview_window(label).is_none() {
            return Ok(OverlayPinStateDto::default());
        }
        if !enabled || is_linux_wayland_session() {
            let (warn, state) =
                self.inner
                    .lock()
                    .map_or((false, OverlayPinStateDto::default()), |mut g| {
                        let st = g.windows.entry(label.into()).or_default();
                        st.disable_passthrough();
                        let pin = st.pin_state();
                        (
                            enabled && !std::mem::replace(&mut g.wayland_warned, true),
                            pin,
                        )
                    });
            if warn {
                log::warn!(
                    "Linux Wayland session detected: global cursor coordinates unavailable; keeping mouse passthrough disabled"
                );
            }
            let _ = win.set_ignore_cursor_events(false);
            if !enabled {
                set_hotzone_ui(win, false, false);
            }
            return Ok(state);
        }

        let scale = primary_cursor_scale(app);
        let hit = app
            .cursor_position()
            .ok()
            .and_then(|pos| cursor_overlay_hotzone(win, pos, scale))
            .unwrap_or(OverlayHotzoneHit {
                in_hotzone: true,
                in_top_bar: true,
            });
        let ignore = !hit.in_hotzone;
        let (spawn, state) = self.inner.lock().map_or(
            (
                false,
                OverlayPinStateDto {
                    pinned: false,
                    passthrough: true,
                },
            ),
            |mut g| {
                let st = g.windows.entry(label.into()).or_default();
                (
                    st.passthrough,
                    st.ignoring_cursor,
                    st.hotzone_visible,
                    st.top_bar_hot,
                ) = (true, ignore, !ignore, hit.in_top_bar);
                let pin = st.pin_state();
                (!std::mem::replace(&mut g.monitor_running, true), pin)
            },
        );
        let _ = win.set_ignore_cursor_events(ignore);
        set_hotzone_ui(win, !ignore, hit.in_top_bar);
        if spawn {
            self.spawn_hotzone_monitor(app.clone());
        }
        Ok(state)
    }

    fn spawn_hotzone_monitor(&self, app: AppHandle) {
        let reg = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut ticker = tokio::time::interval(HOTZONE_POLL);
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                ticker.tick().await;
                let labels: Vec<String> = {
                    let Ok(mut g) = reg.inner.lock() else { break };
                    g.windows.retain(|l, _| app.win(l).is_some());
                    let ls: Vec<String> = g
                        .windows
                        .iter()
                        .filter(|(_, s)| s.passthrough)
                        .map(|(l, _)| l.clone())
                        .collect();
                    if ls.is_empty() {
                        g.monitor_running = false;
                        break;
                    }
                    ls
                };
                let Ok(pos) = app.cursor_position() else {
                    continue;
                };
                let (scale, now) = (primary_cursor_scale(&app), Instant::now());
                for label in labels {
                    let Some(win) = app.win(&label) else {
                        reg.remove_window(&label);
                        continue;
                    };
                    if !win.is_visible().unwrap_or(false) || win.is_minimized().unwrap_or(false) {
                        continue;
                    }
                    let Some(hit) = cursor_overlay_hotzone(&win, pos, scale) else {
                        continue;
                    };
                    let delta = {
                        let Ok(mut g) = reg.inner.lock() else { break };
                        let Some(st) = g.windows.get_mut(&label).filter(|s| s.passthrough) else {
                            continue;
                        };
                        let allow = hit.in_hotzone
                            || st.touch_interacting
                            || st.interacting_until.is_some_and(|u| now < u);
                        let ignore = !allow;
                        (st.ignoring_cursor != ignore
                            || st.hotzone_visible != allow
                            || st.top_bar_hot != hit.in_top_bar)
                            .then(|| {
                                let cur_chg = st.ignoring_cursor != ignore;
                                (st.ignoring_cursor, st.hotzone_visible, st.top_bar_hot) =
                                    (ignore, allow, hit.in_top_bar);
                                (cur_chg, ignore, allow, hit.in_top_bar)
                            })
                    };
                    if let Some((cur_chg, ignore, allow, top)) = delta {
                        if cur_chg {
                            let _ = win.set_ignore_cursor_events(ignore);
                        }
                        set_hotzone_ui(&win, allow, top);
                    }
                }
            }
        });
    }
}

#[tauri::command]
async fn get_overlay_state(window: WebviewWindow) -> CmdResult<OverlayPinStateDto> {
    require_overlay_target(window.label())?;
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
    let (name, locked) = require_overlay_target(window.label())?;
    open_plugin_manage_page(&window.ctx().runtime, name, locked)
}

#[tauri::command]
async fn set_interacting(
    window: WebviewWindow,
    active: bool,
    touch: Option<bool>,
) -> CmdResult<()> {
    require_overlay_target(window.label())?;
    window
        .ctx()
        .overlays
        .set_interacting(&window, active, touch.unwrap_or(false));
    Ok(())
}

#[tauri::command]
async fn get_overlay_meta(window: WebviewWindow) -> CmdResult<OverlayMetaDto> {
    let (name, locked) = require_overlay_target(window.label())?;
    let rt = &window.ctx().runtime;
    let sid = locked.unwrap_or_else(|| rt.active_scene());
    Ok(resolve_overlay_meta_for_scene(
        rt,
        name,
        sid,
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

pub(crate) fn plugin_overlay_label(name: &str) -> String {
    format!("{PLUGIN_OVERLAY_PREFIX}{name}")
}

pub(crate) fn plugin_overlay_label_for_scene(name: &str, locked: Option<u32>) -> String {
    match locked.filter(|&sid| sid > DEFAULT_SCENE_ID) {
        Some(sid) => format!("{PLUGIN_OVERLAY_PREFIX}{name}{OVERLAY_SCENE_LOCK_SEP}{sid}"),
        None => plugin_overlay_label(name),
    }
}

pub(crate) fn is_plugin_desktop_open(app: &AppHandle, name: &str, excl: Option<&str>) -> bool {
    let label = plugin_overlay_label(name);
    excl != Some(label.as_str()) && app.win(&label).is_some()
}

pub(crate) fn list_desktop_open_canvas_scenes(
    app: &AppHandle,
    rt: &DamboRuntime,
    excl: Option<&str>,
) -> Vec<u32> {
    let mut ids: Vec<u32> = app
        .webview_windows()
        .into_keys()
        .filter(|l| excl != Some(l.as_str()))
        .filter_map(|l| {
            let (name, locked) = parse_overlay_label(&l)?;
            name.eq_ignore_ascii_case("canvas")
                .then(|| locked.unwrap_or_else(|| rt.active_scene()))
                .filter(|&sid| sid > DEFAULT_SCENE_ID)
        })
        .collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

fn desktop_overlay_url(rt: &DamboRuntime, name: &str, scene_id: u32) -> String {
    let scene_ref = rt.scene_store.url_key_for_id(scene_id);
    if let Some(loopback) = rt.local_loopback_host() {
        let base = format!("http://{loopback}:{}/{name}/", rt.config.server.port);
        append_scene_query_ref(&base, scene_ref.as_deref())
    } else {
        let fb = rt.plugin_url_for_scene(name, scene_id);
        log::warn!("Companion loopback unavailable for '{name}'; opening overlay via {fb}");
        fb
    }
}

pub(crate) fn build_plugin_dtos(
    app: &AppHandle,
    rt: &DamboRuntime,
    list: &[PluginInfo],
    excl: Option<&str>,
) -> Vec<PluginDto> {
    let active_scene = rt.active_scene();
    let summaries = rt.scene_store.list_summaries_sync(
        active_scene,
        &rt.plugins,
        &rt.plugin_store,
        &rt.instances,
    );
    let active_snap = rt.active_plugins_snapshot();
    build_plugin_dtos_with_snapshot(app, rt, list, excl, active_scene, &summaries, &active_snap)
}

pub(crate) fn build_plugin_dtos_with_snapshot(
    app: &AppHandle,
    rt: &DamboRuntime,
    list: &[PluginInfo],
    excl: Option<&str>,
    active_scene: u32,
    summaries: &[dambo_core::scene::SceneSummaryDto],
    active_snap: &dambo_core::active_plugins::GlobalActivePluginsSnapshot,
) -> Vec<PluginDto> {
    let scene_ref = rt.scene_store.url_key_for_id(active_scene);
    let usage: HashMap<String, usize> = summaries
        .iter()
        .find(|s| s.id == active_scene)
        .map(|s| {
            s.plugins
                .iter()
                .map(|u| (u.namedomain.clone(), u.override_count))
                .collect()
        })
        .unwrap_or_default();
    let active: HashMap<String, (bool, bool)> = active_snap
        .active_scene_plugins
        .iter()
        .map(|p| {
            (
                p.plugin_name.clone(),
                (p.referenced_by_canvas, p.has_active_display),
            )
        })
        .collect();
    let mut open: HashMap<String, PluginOpenSummary> = rt
        .instances
        .snapshot()
        .plugins
        .into_iter()
        .map(|s| (s.plugin_name.clone(), s))
        .collect();

    let disabled = rt.state_store.disabled_plugins();
    list.iter()
        .map(|p| {
            let flags = active.get(&p.name).copied();
            let (canvas_referenced, display_active_in_scene) = flags.unwrap_or((false, false));
            PluginDto {
                name: p.name.clone(),
                route: append_scene_query_ref(&p.route, scene_ref.as_deref()),
                url: rt.plugin_url_for_scene(&p.name, active_scene),
                manage_route: append_scene_query_ref(&p.manage_route, scene_ref.as_deref()),
                manage_url: rt.plugin_manage_url_for_scene(&p.name, active_scene),
                is_builtin: p.is_builtin,
                disabled: disabled.contains(&p.name),
                is_desktop_open: is_plugin_desktop_open(app, &p.name, excl),
                title: p.title.clone(),
                title_i18n: p.title_i18n.clone(),
                description: p.description.clone(),
                obs_width: p.obs_width,
                obs_height: p.obs_height,
                active_scene,
                scene_override_count: usage.get(&p.namedomain).copied().unwrap_or(0),
                canvas_referenced,
                display_active_in_scene,
                is_active_in_scene: flags.is_some(),
                open_instances: open.remove(&p.name),
            }
        })
        .collect()
}

pub(crate) fn resolve_overlay_meta_for_scene(
    rt: &DamboRuntime,
    name: &str,
    scene_id: u32,
    locale: &str,
) -> OverlayMetaDto {
    let plugin_title = rt.plugins.get(name).map_or_else(
        || name.into(),
        |p| p.display_title_for_locale(locale).into(),
    );
    let (scene_label, scene_color) = if scene_id == DEFAULT_SCENE_ID {
        (String::new(), String::new())
    } else {
        rt.scene_store
            .list()
            .into_iter()
            .find(|s| s.id == scene_id)
            .map_or_else(
                || (String::new(), String::new()),
                |s| {
                    (
                        i18n::scene_display_name(
                            locale,
                            s.preset_key.as_deref(),
                            s.slug.as_deref(),
                            &s.name,
                        ),
                        s.resolved_color(),
                    )
                },
            )
    };
    OverlayMetaDto {
        plugin_title,
        scene_label,
        scene_color,
        locale: locale.into(),
    }
}

fn push_overlay_meta(win: &WebviewWindow, meta: &OverlayMetaDto) {
    if let Ok(json) = serde_json::to_string(meta) {
        dispatch_overlay_event(win, OVERLAY_HOST_TARGET, "dambo-overlay-meta", &json);
    }
}

pub(crate) fn refresh_open_overlay_meta(app: &AppHandle, rt: &DamboRuntime) {
    let locale = active_locale(rt);
    for (label, win) in app.webview_windows() {
        let Some((name, locked)) = parse_overlay_label(&label) else {
            continue;
        };
        let meta = resolve_overlay_meta_for_scene(
            rt,
            name,
            locked.unwrap_or_else(|| rt.active_scene()),
            locale,
        );
        let _ = win.set_title(&meta.plugin_title);
        push_overlay_meta(&win, &meta);
    }
}

pub(crate) fn build_overlay_control_script(
    locale: &str,
    plugin_title: &str,
    scene_label: &str,
    scene_color: &str,
) -> String {
    let init = serde_json::json!({
        "plugin_title": plugin_title,
        "scene_label": scene_label,
        "scene_color": scene_color,
        "locale": locale,
        "titles": {
            "drag": i18n::t(locale, "overlay.drag_title"),
            "settings": i18n::t(locale, "overlay.settings_title"),
            "pin": i18n::t(locale, "overlay.pin_title"),
            "unpin": i18n::t(locale, "overlay.unpin_title"),
            "passthrough": i18n::t(locale, "overlay.passthrough_title"),
            "unpassthrough": i18n::t(locale, "overlay.unpassthrough_title"),
            "close": i18n::t(locale, "overlay.close_title"),
        }
    });
    format!(
        "window.__DAMBO_OVERLAY_INIT__ = {init};\n{}",
        include_str!("../overlay_control.js")
    )
}

pub(crate) fn open_plugin_desktop_window(
    app: &AppHandle,
    rt: &DamboRuntime,
    name: &str,
    scene_id: Option<u32>,
) -> CmdResult<()> {
    let plugin = rt
        .plugins
        .get(name)
        .ok_or_else(|| format!("Plugin '{name}' not found"))?;
    if rt.state_store.is_plugin_disabled(&plugin.name) {
        return Err(format!("Plugin '{}' is disabled", plugin.name).into());
    }
    let locked = scene_id.filter(|&sid| sid > DEFAULT_SCENE_ID);
    let sid = locked.unwrap_or_else(|| rt.active_scene());
    let raw_url = desktop_overlay_url(rt, &plugin.name, sid);
    let parsed_url: tauri::Url = raw_url
        .parse()
        .map_err(|e| format!("Invalid plugin URL '{raw_url}': {e}"))?;
    let label = plugin_overlay_label_for_scene(&plugin.name, locked);

    if let Some(win) = app.win(&label) {
        if win.url().ok().as_ref() != Some(&parsed_url) {
            let _ = win.navigate(parsed_url);
        }
        let _ = win.unminimize();
        let _ = win.show();
    } else {
        if plugin.name.eq_ignore_ascii_case("canvas") && sid == DEFAULT_SCENE_ID {
            return Err("Select a business scene first".into());
        }
        let size = default_overlay_size(Some(&plugin));
        let locale = active_locale(rt);
        let meta = resolve_overlay_meta_for_scene(rt, &plugin.name, sid, locale);
        let script = build_overlay_control_script(
            locale,
            &meta.plugin_title,
            &meta.scene_label,
            &meta.scene_color,
        );
        let spec = WindowSpec {
            label: &label,
            url: WebviewUrl::External(parsed_url),
            title: &meta.plugin_title,
            size,
            resizable: true,
            always_on_top: false,
        };
        let win = build_webview_window(app, spec, |b| {
            b.min_inner_size(OVERLAY_MIN_SIZE.0, OVERLAY_MIN_SIZE.1)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .focused(false)
                .skip_taskbar(false)
                .initialization_script(script)
        })?;
        let _ = win.set_ignore_cursor_events(false);
        restore_overlay_bounds_for_scene(app, &win, rt, &plugin.name, sid, size, OVERLAY_MIN_SIZE);
        let _ = win.show();
        if let Some(ctx) = app.try_ctx() {
            ctx.overlays.register_window(&label);
        }
    }
    rt.instances
        .register_desktop_locked(&plugin.name, &plugin.plugin_id, sid, locked);
    sync_scene_ui_state_excluding(app, None);
    Ok(())
}

pub(crate) fn close_plugin_desktop_window(
    app: &AppHandle,
    rt: &DamboRuntime,
    name: &str,
    scene_id: Option<u32>,
) -> CmdResult<()> {
    let locked = scene_id.filter(|&sid| sid > DEFAULT_SCENE_ID);
    let sid = locked.unwrap_or_else(|| rt.active_scene());
    let label = plugin_overlay_label_for_scene(name, locked);
    if let Some(ctx) = app.try_ctx() {
        ctx.overlays.remove_window(&label);
    }
    rt.instances.unregister_desktop_locked(name, locked);
    if let Some(win) = app.win(&label) {
        if let Some(ctx) = app.try_ctx()
            && let Some(bounds) = capture_overlay_bounds(&win)
        {
            ctx.bounds
                .flush_save(rt, &overlay_bounds_key(name), sid, bounds);
        }
        if win.close().is_err() {
            win.destroy()?;
        }
    }
    sync_scene_ui_state_excluding(app, Some(&label));
    Ok(())
}

pub(crate) fn close_all_desktop_windows_for_plugin(
    app: &AppHandle,
    rt: &DamboRuntime,
    plugin_name: &str,
) {
    let labels: Vec<(String, Option<u32>)> = app
        .webview_windows()
        .keys()
        .filter_map(|label| {
            let (name, locked) = parse_overlay_label(label)?;
            (name == plugin_name).then(|| (label.clone(), locked))
        })
        .collect();
    for (_, locked) in labels {
        let _ = close_plugin_desktop_window(app, rt, plugin_name, locked);
    }
}

pub(crate) fn sync_open_overlays_to_scene(app: &AppHandle, rt: &DamboRuntime, scene_id: u32) {
    for (label, win) in app.webview_windows() {
        let Some((name, None)) = parse_overlay_label(&label) else {
            continue;
        };
        let is_canvas = name.eq_ignore_ascii_case("canvas");
        if is_canvas && scene_id == DEFAULT_SCENE_ID {
            let _ = close_plugin_desktop_window(app, rt, name, None);
            continue;
        }
        let info = rt.plugins.get(name);
        let pid = info
            .as_ref()
            .map_or_else(|| name.into(), |p| p.plugin_id.clone());
        let def_size = default_overlay_size(info.as_ref());
        rt.instances.register_desktop(name, &pid, scene_id);
        restore_overlay_bounds_for_scene(app, &win, rt, name, scene_id, def_size, OVERLAY_MIN_SIZE);
        if is_canvas {
            let key = rt
                .scene_store
                .url_key_for_id(scene_id)
                .unwrap_or_else(|| scene_id.to_string());
            let key_json = serde_json::to_string(&key).unwrap_or_else(|_| "\"\"".into());
            dispatch_overlay_event(
                &win,
                "window.",
                "dambo-active-scene",
                &format!("{{active_scene:{scene_id},scene_url_key:{key_json}}}"),
            );
            push_overlay_meta(
                &win,
                &resolve_overlay_meta_for_scene(rt, name, scene_id, active_locale(rt)),
            );
            continue;
        }
        let raw_url = desktop_overlay_url(rt, name, scene_id);
        match raw_url.parse::<tauri::Url>() {
            Ok(url) => {
                if let Err(e) = win.navigate(url) {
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
    rt: &DamboRuntime,
    name: &str,
    scene_id: Option<u32>,
) -> CmdResult<String> {
    let plugin = rt
        .plugins
        .get(name)
        .ok_or_else(|| format!("Plugin '{name}' not found"))?;
    if rt.state_store.is_plugin_disabled(&plugin.name) {
        return Err(format!("Plugin '{}' is disabled", plugin.name).into());
    }
    let sid = scene_id
        .filter(|&s| s > DEFAULT_SCENE_ID)
        .unwrap_or_else(|| rt.active_scene());
    Ok(open_url(rt.plugin_manage_url_for_scene(&plugin.name, sid)))
}
