pub(crate) mod hotzone;

use crate::app_util::{AppExt, CmdResult, WindowSpec, build_webview_window};
use crate::bridge::{AppContext, active_locale, sync_ui_state_excluding};
use crate::i18n;
use crate::os::open_in_os;
use crate::window_bounds::{capture_overlay_bounds, overlay_bounds_key, restore_overlay_bounds};
use dambo_core::{
    DamboRuntime,
    plugin::PluginInfo,
    presence::{PageRole, PluginOpenSummary},
    preset::{DEFAULT_PRESET_NAME, normalize_preset_name},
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
use tauri::{AppHandle, Manager, PhysicalPosition, Position, State, WebviewUrl, WebviewWindow};

pub(crate) const PLUGIN_OVERLAY_PREFIX: &str = "plugin-overlay-";
const OVERLAY_SEP: &str = "--";
const OVERLAY_MIN_SIZE: (f64, f64) = (136.0, 100.0);
const HOTZONE_POLL: Duration = Duration::from_millis(33);
const INTERACT_GRACE: Duration = Duration::from_millis(700);
const GEOMETRY_GRACE: Duration = Duration::from_millis(300);
const OVERLAY_HOST_TARGET: &str = "document.getElementById('dambo-overlay-host')?.";

#[derive(Clone, Serialize)]
pub(crate) struct PresetRowDto {
    pub(crate) name: String,
    pub(crate) label: String,
    pub(crate) display_count: usize,
    pub(crate) open_overlay_roles: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) layer_count: Option<usize>,
}

#[derive(Clone, Serialize)]
pub(crate) struct PluginDto {
    pub(crate) name: String,
    pub(crate) route: String,
    pub(crate) input_route: String,
    pub(crate) control_route: String,
    pub(crate) settings_route: String,
    pub(crate) has_input: bool,
    pub(crate) has_control: bool,
    pub(crate) has_settings: bool,
    pub(crate) is_builtin: bool,
    pub(crate) disabled: bool,
    pub(crate) display_count: usize,
    pub(crate) open_overlay_roles: Vec<String>,
    pub(crate) presets: Vec<PresetRowDto>,
    pub(crate) title: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) title_i18n: BTreeMap<String, String>,
    pub(crate) description: Option<String>,
    pub(crate) obs_width: Option<u32>,
    pub(crate) obs_height: Option<u32>,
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
    pub(crate) preset_label: String,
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
    drag_origin: Option<(PhysicalPosition<i32>, f64)>,
    pending_drag_delta: Option<(f64, f64)>,
    drag_dispatch_scheduled: bool,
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

/// Overlay window label format: `plugin-overlay-<plugin>--<role>--<preset>`
pub(crate) fn plugin_overlay_label(name: &str, role: PageRole, preset: Option<&str>) -> String {
    let p = normalize_preset_name(preset);
    format!(
        "{PLUGIN_OVERLAY_PREFIX}{name}{OVERLAY_SEP}{}{OVERLAY_SEP}{p}",
        role.as_str()
    )
}

pub(crate) fn parse_overlay_label(label: &str) -> Option<(&str, PageRole, &str)> {
    let rest = label
        .strip_prefix(PLUGIN_OVERLAY_PREFIX)
        .filter(|s| !s.is_empty())?;
    let (head, preset) = rest.rsplit_once(OVERLAY_SEP)?;
    let (name, role_raw) = head.rsplit_once(OVERLAY_SEP)?;
    if name.is_empty() || preset.is_empty() {
        return None;
    }
    let role = match role_raw {
        "display" => PageRole::Display,
        "input" => PageRole::Input,
        "control" => PageRole::Control,
        _ => return None,
    };
    Some((name, role, preset))
}

fn require_overlay_target(label: &str) -> CmdResult<(&str, PageRole, &str)> {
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

fn valid_scale(s: f64) -> f64 {
    if s > 0.0 && s.is_finite() { s } else { 1.0 }
}

fn compute_drag_pos(
    origin: PhysicalPosition<i32>,
    scale: f64,
    dx: f64,
    dy: f64,
) -> PhysicalPosition<i32> {
    PhysicalPosition::new(
        origin.x.saturating_add((dx * scale).round() as i32),
        origin.y.saturating_add((dy * scale).round() as i32),
    )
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

    pub(crate) fn is_touch_interacting(&self, label: &str) -> bool {
        self.inner
            .lock()
            .ok()
            .and_then(|g| g.windows.get(label).map(|s| s.touch_interacting))
            .unwrap_or(false)
    }

    pub(crate) fn begin_touch_drag(&self, win: &WebviewWindow) {
        let label = win.label().to_string();
        if win.app_handle().get_webview_window(&label).is_none() {
            return;
        }
        let mut unignore = false;
        if let Ok(mut g) = self.inner.lock() {
            let st = g.windows.entry(label.clone()).or_default();
            st.touch_interacting = true;
            st.drag_origin = None;
            st.pending_drag_delta = None;
            st.drag_dispatch_scheduled = false;
            if st.passthrough && st.ignoring_cursor {
                (st.ignoring_cursor, st.hotzone_visible, unignore) = (false, true, true);
            }
        }
        if unignore {
            let _ = win.set_ignore_cursor_events(false);
            set_hotzone_ui(win, true, false);
        }
        let reg = self.clone();
        let win_c = win.clone();
        let _ = win.run_on_main_thread(move || {
            let Ok(pos) = win_c.outer_position() else {
                return;
            };
            let scale = valid_scale(win_c.scale_factor().unwrap_or(1.0));
            if let Ok(mut g) = reg.inner.lock()
                && let Some(st) = g.windows.get_mut(&label)
                && st.touch_interacting
                && st.drag_origin.is_none()
            {
                st.drag_origin = Some((pos, scale));
            }
        });
    }

    pub(crate) fn move_touch_drag(&self, win: &WebviewWindow, dx: f64, dy: f64) {
        if !dx.is_finite() || !dy.is_finite() {
            return;
        }
        let label = win.label().to_string();
        let should_dispatch = if let Ok(mut g) = self.inner.lock() {
            let st = g.windows.entry(label.clone()).or_default();
            st.touch_interacting = true;
            st.pending_drag_delta = Some((dx, dy));
            if st.drag_dispatch_scheduled {
                false
            } else {
                st.drag_dispatch_scheduled = true;
                true
            }
        } else {
            return;
        };
        if !should_dispatch {
            return;
        }
        let reg = self.clone();
        let reg_err = self.clone();
        let label_err = label.clone();
        let win_c = win.clone();
        if win
            .run_on_main_thread(move || {
                let next = {
                    let Ok(mut g) = reg.inner.lock() else {
                        return;
                    };
                    let Some(st) = g.windows.get_mut(&label) else {
                        return;
                    };
                    st.drag_dispatch_scheduled = false;
                    match st.pending_drag_delta.take() {
                        Some(delta) => (delta, st.drag_origin),
                        None => return,
                    }
                };
                let ((dx, dy), origin_opt) = next;
                let (origin, scale) = match origin_opt {
                    Some(v) => v,
                    None => {
                        let Ok(pos) = win_c.outer_position() else {
                            return;
                        };
                        let s = valid_scale(win_c.scale_factor().unwrap_or(1.0));
                        if let Ok(mut g) = reg.inner.lock()
                            && let Some(st) = g.windows.get_mut(&label)
                        {
                            st.drag_origin = Some((pos, s));
                        }
                        (pos, s)
                    }
                };
                let pos = compute_drag_pos(origin, scale, dx, dy);
                let _ = win_c.set_position(Position::Physical(pos));
            })
            .is_err()
            && let Ok(mut g) = reg_err.inner.lock()
            && let Some(st) = g.windows.get_mut(&label_err)
        {
            st.drag_dispatch_scheduled = false;
        }
    }

    pub(crate) fn end_touch_drag(&self, win: &WebviewWindow, dx: Option<f64>, dy: Option<f64>) {
        let label = win.label().to_string();
        let final_delta = match (dx, dy) {
            (Some(x), Some(y)) if x.is_finite() && y.is_finite() => Some((x, y)),
            _ => None,
        };
        let (origin_opt, pending) = if let Ok(mut g) = self.inner.lock() {
            if let Some(st) = g.windows.get_mut(&label) {
                let origin = st.drag_origin.take();
                let pend = final_delta.or_else(|| st.pending_drag_delta.take());
                st.touch_interacting = false;
                st.drag_dispatch_scheduled = false;
                (origin, pend)
            } else {
                (None, None)
            }
        } else {
            (None, None)
        };
        let win_c = win.clone();
        let _ = win.run_on_main_thread(move || {
            if let (Some((origin, scale)), Some((dx, dy))) = (origin_opt, pending) {
                let _ =
                    win_c.set_position(Position::Physical(compute_drag_pos(origin, scale, dx, dy)));
            }
            if let Some((plugin_name, role, preset)) = parse_overlay_label(&label)
                && let Some(ctx) = win_c.app_handle().try_ctx()
                && let Some(bounds) = capture_overlay_bounds(&win_c)
            {
                ctx.bounds.schedule_save(
                    ctx.runtime.clone(),
                    overlay_bounds_key(plugin_name, role.as_str()),
                    preset.to_string(),
                    bounds,
                );
            }
        });
    }

    pub(crate) fn set_interacting(&self, win: &WebviewWindow, active: bool) {
        let label = win.label();
        if win.app_handle().get_webview_window(label).is_none() {
            return;
        }
        let mut unignore = false;
        if let Ok(mut g) = self.inner.lock() {
            let st = g.windows.entry(label.into()).or_default();
            st.interacting_until = active.then(|| Instant::now() + INTERACT_GRACE);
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
async fn open_settings(window: WebviewWindow) -> CmdResult<String> {
    let (name, _role, preset) = require_overlay_target(window.label())?;
    open_plugin_settings_page(&window.ctx().runtime, name, Some(preset))
}

#[tauri::command]
async fn set_interacting(window: WebviewWindow, active: bool) -> CmdResult<()> {
    require_overlay_target(window.label())?;
    window.ctx().overlays.set_interacting(&window, active);
    Ok(())
}

#[tauri::command]
async fn begin_touch_drag(window: WebviewWindow) -> CmdResult<()> {
    require_overlay_target(window.label())?;
    window.ctx().overlays.begin_touch_drag(&window);
    Ok(())
}

#[tauri::command]
async fn move_touch_drag(window: WebviewWindow, dx: f64, dy: f64) -> CmdResult<()> {
    require_overlay_target(window.label())?;
    window.ctx().overlays.move_touch_drag(&window, dx, dy);
    Ok(())
}

#[tauri::command]
async fn end_touch_drag(window: WebviewWindow, dx: Option<f64>, dy: Option<f64>) -> CmdResult<()> {
    require_overlay_target(window.label())?;
    window.ctx().overlays.end_touch_drag(&window, dx, dy);
    Ok(())
}

#[tauri::command]
async fn get_overlay_meta(window: WebviewWindow) -> CmdResult<OverlayMetaDto> {
    let (name, _role, preset) = require_overlay_target(window.label())?;
    let rt = &window.ctx().runtime;
    Ok(resolve_overlay_meta(rt, name, preset, active_locale(rt)))
}

#[tauri::command]
pub(crate) async fn open_plugin_desktop(
    app: AppHandle,
    plugin_name: String,
    role: Option<String>,
    preset: Option<String>,
) -> CmdResult<()> {
    let page_role = parse_overlay_role(role.as_deref());
    open_plugin_desktop_window(
        &app,
        &app.ctx().runtime,
        &plugin_name,
        page_role,
        preset.as_deref(),
    )
}

#[tauri::command]
pub(crate) async fn close_plugin_desktop(
    app: AppHandle,
    plugin_name: String,
    role: Option<String>,
    preset: Option<String>,
) -> CmdResult<()> {
    let page_role = parse_overlay_role(role.as_deref());
    close_plugin_desktop_window(
        &app,
        &app.ctx().runtime,
        &plugin_name,
        page_role,
        preset.as_deref(),
    )
}

#[tauri::command]
pub(crate) async fn open_plugin_settings(
    plugin_name: String,
    preset: Option<String>,
    ctx: State<'_, AppContext>,
) -> CmdResult<String> {
    open_plugin_settings_page(&ctx.runtime, &plugin_name, preset.as_deref())
}

#[tauri::command]
pub(crate) async fn open_plugin_web(
    plugin_name: String,
    role: Option<String>,
    preset: Option<String>,
    ctx: State<'_, AppContext>,
) -> CmdResult<String> {
    let r = PageRole::from_raw(role.as_deref());
    let plugin = ctx
        .runtime
        .plugins
        .get(&plugin_name)
        .ok_or_else(|| format!("Plugin '{plugin_name}' not found"))?;
    if ctx.runtime.state_store.is_plugin_disabled(&plugin.name) {
        return Err(format!("Plugin '{}' is disabled", plugin.name).into());
    }
    let url = if r == PageRole::Settings {
        ctx.runtime
            .plugin_external_url(&plugin.name, PageRole::Settings, preset.as_deref(), true)
    } else {
        // display / input / control local browser open uses 127.0.0.1:<port>
        ctx.runtime
            .plugin_local_url(&plugin.name, r, preset.as_deref())
    };
    Ok(open_url(url))
}

fn parse_overlay_role(raw: Option<&str>) -> PageRole {
    match PageRole::from_raw(raw) {
        PageRole::Input => PageRole::Input,
        PageRole::Control => PageRole::Control,
        _ => PageRole::Display,
    }
}

pub(crate) fn init_overlay_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("dambo-overlay")
        .invoke_handler(tauri::generate_handler![
            get_overlay_state,
            set_always_on_top,
            set_passthrough,
            open_settings,
            set_interacting,
            get_overlay_meta,
            begin_touch_drag,
            move_touch_drag,
            end_touch_drag,
        ])
        .build()
}

pub(crate) fn is_overlay_open(
    app: &AppHandle,
    name: &str,
    role: PageRole,
    preset: Option<&str>,
    excl: Option<&str>,
) -> bool {
    let label = plugin_overlay_label(name, role, preset);
    excl != Some(label.as_str()) && app.win(&label).is_some()
}

fn open_roles_for(app: &AppHandle, name: &str, preset: &str, excl: Option<&str>) -> Vec<String> {
    [PageRole::Display, PageRole::Input, PageRole::Control]
        .into_iter()
        .filter(|&r| is_overlay_open(app, name, r, Some(preset), excl))
        .map(|r| r.as_str().to_string())
        .collect()
}

pub(crate) fn build_plugin_dtos(
    app: &AppHandle,
    rt: &DamboRuntime,
    list: &[PluginInfo],
    excl: Option<&str>,
) -> Vec<PluginDto> {
    let locale = active_locale(rt);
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
            let presets: Vec<PresetRowDto> = rt
                .preset_store
                .list(&p.namedomain)
                .into_iter()
                .map(|pr| {
                    let label = i18n::preset_display_name(locale, &pr.name, &pr.label);
                    let display_count = rt.instances.display_count_for(&p.name, Some(&pr.name));
                    let open_overlay_roles = open_roles_for(app, &p.name, &pr.name, excl);
                    let layer_count = (p.name == "canvas").then(|| {
                        rt.preset_store
                            .get_overrides(&p.namedomain, &pr.name)
                            .ok()
                            .and_then(|ov| ov.get("layout").cloned())
                            .and_then(|e| {
                                e.value
                                    .get("layers")
                                    .and_then(|v| v.as_array())
                                    .map(Vec::len)
                            })
                            .unwrap_or(0)
                    });
                    PresetRowDto {
                        name: pr.name,
                        label,
                        display_count,
                        open_overlay_roles,
                        layer_count,
                    }
                })
                .collect();
            let display_count = rt.instances.display_count_for(&p.name, None);
            let open_overlay_roles = open_roles_for(app, &p.name, DEFAULT_PRESET_NAME, excl);
            PluginDto {
                name: p.name.clone(),
                route: p.route.clone(),
                input_route: p.input_route.clone(),
                control_route: p.control_route.clone(),
                settings_route: p.settings_route.clone(),
                has_input: p.has_input,
                has_control: p.has_control,
                has_settings: p.has_settings,
                is_builtin: p.is_builtin,
                disabled: disabled.contains(&p.name),
                display_count,
                open_overlay_roles,
                presets,
                title: p.title.clone(),
                title_i18n: p.title_i18n.clone(),
                description: p.description.clone(),
                obs_width: p.obs_width,
                obs_height: p.obs_height,
                open_instances: open.remove(&p.name),
            }
        })
        .collect()
}

pub(crate) fn resolve_overlay_meta(
    rt: &DamboRuntime,
    name: &str,
    preset: &str,
    locale: &str,
) -> OverlayMetaDto {
    let plugin = rt.plugins.get(name);
    let plugin_title = plugin.as_ref().map_or_else(
        || name.into(),
        |p| p.display_title_for_locale(locale).into(),
    );
    let preset_label = if preset == DEFAULT_PRESET_NAME {
        String::new()
    } else {
        let fb = plugin
            .as_ref()
            .and_then(|p| rt.preset_store.get(&p.namedomain, preset))
            .map(|r| r.label)
            .unwrap_or_default();
        i18n::preset_display_name(locale, preset, &fb)
    };
    OverlayMetaDto {
        plugin_title,
        preset_label,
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
        let Some((name, _role, preset)) = parse_overlay_label(&label) else {
            continue;
        };
        let meta = resolve_overlay_meta(rt, name, preset, locale);
        let _ = win.set_title(&meta.plugin_title);
        push_overlay_meta(&win, &meta);
    }
}

pub(crate) fn build_overlay_control_script(
    locale: &str,
    plugin_title: &str,
    preset_label: &str,
) -> String {
    let init = serde_json::json!({
        "plugin_title": plugin_title,
        "preset_label": preset_label,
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
    role: PageRole,
    preset: Option<&str>,
) -> CmdResult<()> {
    let plugin = rt
        .plugins
        .get(name)
        .ok_or_else(|| format!("Plugin '{name}' not found"))?;
    if rt.state_store.is_plugin_disabled(&plugin.name) {
        return Err(format!("Plugin '{}' is disabled", plugin.name).into());
    }
    let norm_preset = normalize_preset_name(preset);
    let raw_url = rt.plugin_local_url(&plugin.name, role, Some(&norm_preset));
    let parsed_url: tauri::Url = raw_url
        .parse()
        .map_err(|e| format!("Invalid plugin URL '{raw_url}': {e}"))?;
    let label = plugin_overlay_label(&plugin.name, role, Some(&norm_preset));

    if let Some(win) = app.win(&label) {
        if win.url().ok().as_ref() != Some(&parsed_url) {
            let _ = win.navigate(parsed_url);
        }
        let _ = win.unminimize();
        let _ = win.show();
    } else {
        let size = default_overlay_size(Some(&plugin));
        let locale = active_locale(rt);
        let meta = resolve_overlay_meta(rt, &plugin.name, &norm_preset, locale);
        let script = build_overlay_control_script(locale, &meta.plugin_title, &meta.preset_label);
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
        let bounds_key = overlay_bounds_key(&plugin.name, role.as_str());
        restore_overlay_bounds(
            app,
            &win,
            rt,
            &bounds_key,
            &norm_preset,
            size,
            OVERLAY_MIN_SIZE,
        );
        let _ = win.show();
        if let Some(ctx) = app.try_ctx() {
            ctx.overlays.register_window(&label);
        }
    }
    rt.instances
        .register_desktop(&plugin.name, &plugin.plugin_id, role, Some(&norm_preset));
    sync_ui_state_excluding(app, None);
    Ok(())
}

pub(crate) fn close_plugin_desktop_window(
    app: &AppHandle,
    rt: &DamboRuntime,
    name: &str,
    role: PageRole,
    preset: Option<&str>,
) -> CmdResult<()> {
    let norm_preset = normalize_preset_name(preset);
    let label = plugin_overlay_label(name, role, Some(&norm_preset));
    if let Some(ctx) = app.try_ctx() {
        ctx.overlays.remove_window(&label);
    }
    rt.instances
        .unregister_desktop(name, role, Some(&norm_preset));
    if let Some(win) = app.win(&label) {
        if let Some(ctx) = app.try_ctx()
            && let Some(bounds) = capture_overlay_bounds(&win)
        {
            ctx.bounds.flush_save(
                rt,
                &overlay_bounds_key(name, role.as_str()),
                &norm_preset,
                bounds,
            );
        }
        if win.close().is_err() {
            win.destroy()?;
        }
    }
    sync_ui_state_excluding(app, Some(&label));
    Ok(())
}

pub(crate) fn close_all_desktop_windows_for_plugin(
    app: &AppHandle,
    rt: &DamboRuntime,
    plugin_name: &str,
) {
    let targets: Vec<(String, PageRole, String)> = app
        .webview_windows()
        .keys()
        .filter_map(|label| {
            let (name, role, preset) = parse_overlay_label(label)?;
            (name == plugin_name).then(|| (label.clone(), role, preset.to_string()))
        })
        .collect();
    for (_, role, preset) in targets {
        let _ = close_plugin_desktop_window(app, rt, plugin_name, role, Some(&preset));
    }
}

pub(crate) fn open_url(url: String) -> String {
    open_in_os(&url);
    url
}

pub(crate) fn open_plugin_settings_page(
    rt: &DamboRuntime,
    name: &str,
    preset: Option<&str>,
) -> CmdResult<String> {
    let plugin = rt
        .plugins
        .get(name)
        .ok_or_else(|| format!("Plugin '{name}' not found"))?;
    if rt.state_store.is_plugin_disabled(&plugin.name) {
        return Err(format!("Plugin '{}' is disabled", plugin.name).into());
    }
    Ok(open_url(rt.plugin_external_url(
        &plugin.name,
        PageRole::Settings,
        preset,
        true,
    )))
}
