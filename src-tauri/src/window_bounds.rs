use crate::app_util::AppExt;
use dambo_core::DamboRuntime;
use dambo_core::state::WindowBounds;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Monitor, PhysicalPosition, PhysicalSize, Position, Size, WebviewWindow};

const BOUNDS_SAVE_DEBOUNCE_MS: u64 = 300;
const MIN_VISIBLE_OVERLAP_W: i32 = 80;
const MIN_VISIBLE_OVERLAP_H: i32 = 48;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct MonitorRect {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

impl MonitorRect {
    fn from_tauri(mon: &Monitor) -> Option<Self> {
        let wa = mon.work_area();
        if wa.size.width > 0 && wa.size.height > 0 {
            return Some(Self {
                x: wa.position.x,
                y: wa.position.y,
                width: wa.size.width,
                height: wa.size.height,
            });
        }
        let pos = mon.position();
        let size = mon.size();
        (size.width > 0 && size.height > 0).then_some(Self {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
        })
    }

    fn right(self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }

    fn bottom(self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }

    fn overlap_dims(self, b: WindowBounds) -> (i64, i64) {
        let bx2 = i64::from(b.x) + i64::from(b.width);
        let by2 = i64::from(b.y) + i64::from(b.height);
        let ox = (self.right().min(bx2) - i64::from(self.x).max(i64::from(b.x))).max(0);
        let oy = (self.bottom().min(by2) - i64::from(self.y).max(i64::from(b.y))).max(0);
        (ox, oy)
    }
}

fn clamp_dim(val: u32, min_v: u32, max_v: Option<u32>, default_v: u32, mon_limit: u32) -> u32 {
    let base = if val == 0 || val > 16_384 {
        default_v
    } else {
        val
    };
    let hi = max_v
        .map_or(mon_limit, |m| m.min(mon_limit))
        .max(min_v.min(mon_limit));
    let lo = min_v.min(hi);
    base.clamp(lo, hi)
}

/// Validate and clamp a persisted `WindowBounds` rectangle against the currently available monitors.
///
/// - If `saved` meaningfully overlaps an available monitor's work area (with reachable top edge),
///   its size and position are clamped cleanly inside that monitor's work area.
/// - If `saved` is off-screen (e.g. an external secondary monitor was disconnected or resolution
///   changed), it falls back to `default_size` centered safely inside the primary monitor's work area.
pub(crate) fn sanitize_and_clamp_bounds(
    saved: WindowBounds,
    min_size: (u32, u32),
    max_size: Option<(u32, u32)>,
    default_size: (u32, u32),
    monitors: &[MonitorRect],
    primary: Option<MonitorRect>,
) -> WindowBounds {
    let fallback_mon = primary.or_else(|| monitors.first().copied());
    let Some(primary_mon) = fallback_mon else {
        let w = clamp_dim(
            saved.width,
            min_size.0,
            max_size.map(|m| m.0),
            default_size.0,
            16_384,
        );
        let h = clamp_dim(
            saved.height,
            min_size.1,
            max_size.map(|m| m.1),
            default_size.1,
            16_384,
        );
        return WindowBounds {
            x: saved.x.max(0),
            y: saved.y.max(0),
            width: w,
            height: h,
        };
    };

    let req_ox = i64::from(MIN_VISIBLE_OVERLAP_W).min((i64::from(saved.width) / 2).max(1));
    let req_oy = i64::from(MIN_VISIBLE_OVERLAP_H).min((i64::from(saved.height) / 2).max(1));

    let best_monitor = saved.is_valid().then(|| {
        monitors
            .iter()
            .copied()
            .filter_map(|m| {
                let (ox, oy) = m.overlap_dims(saved);
                let top_reachable = i64::from(saved.y) >= i64::from(m.y) - 12;
                (ox >= req_ox && oy >= req_oy && top_reachable).then_some((ox * oy, m))
            })
            .max_by_key(|(area, _)| *area)
            .map(|(_, m)| m)
    });

    if let Some(Some(mon)) = best_monitor {
        let w = clamp_dim(
            saved.width,
            min_size.0,
            max_size.map(|m| m.0),
            default_size.0,
            mon.width,
        );
        let h = clamp_dim(
            saved.height,
            min_size.1,
            max_size.map(|m| m.1),
            default_size.1,
            mon.height,
        );
        let max_x = mon.x.saturating_add(mon.width.saturating_sub(w) as i32);
        let max_y = mon.y.saturating_add(mon.height.saturating_sub(h) as i32);
        return WindowBounds {
            x: saved.x.clamp(mon.x, max_x.max(mon.x)),
            y: saved.y.clamp(mon.y, max_y.max(mon.y)),
            width: w,
            height: h,
        };
    }

    // Off-screen or invalid dimensions -> safe default size centered inside primary monitor work area.
    let w = clamp_dim(
        default_size.0,
        min_size.0,
        max_size.map(|m| m.0),
        default_size.0,
        primary_mon.width,
    );
    let h = clamp_dim(
        default_size.1,
        min_size.1,
        max_size.map(|m| m.1),
        default_size.1,
        primary_mon.height,
    );
    let cx = primary_mon
        .x
        .saturating_add((primary_mon.width.saturating_sub(w) / 2) as i32);
    let cy = primary_mon
        .y
        .saturating_add((primary_mon.height.saturating_sub(h) / 2) as i32);
    WindowBounds {
        x: cx,
        y: cy,
        width: w,
        height: h,
    }
}

pub(crate) fn collect_monitor_rects(app: &AppHandle) -> (Vec<MonitorRect>, Option<MonitorRect>) {
    let monitors: Vec<MonitorRect> = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .filter_map(MonitorRect::from_tauri)
        .collect();
    let primary = app
        .primary_monitor()
        .ok()
        .flatten()
        .and_then(|m| MonitorRect::from_tauri(&m))
        .or_else(|| monitors.first().copied());
    (monitors, primary)
}

/// Debounced per-window bounds persistence controller so rapid drag/resize events never thrash disk.
#[derive(Clone, Default)]
pub(crate) struct BoundsDebouncer {
    gens: Arc<Mutex<HashMap<String, u64>>>,
}

impl BoundsDebouncer {
    fn bump(&self, window_key: &str) -> u64 {
        let mut guard = self.gens.lock().expect("BoundsDebouncer mutex poisoned");
        let next = guard.get(window_key).copied().unwrap_or(0).wrapping_add(1);
        guard.insert(window_key.to_string(), next);
        next
    }

    pub(crate) fn schedule_save(
        &self,
        runtime: Arc<DamboRuntime>,
        window_key: String,
        scene_id: u32,
        bounds: WindowBounds,
    ) {
        if !bounds.is_valid() {
            return;
        }
        let token = self.bump(&window_key);
        let gens = Arc::clone(&self.gens);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(BOUNDS_SAVE_DEBOUNCE_MS)).await;
            let still_latest =
                gens.lock().ok().and_then(|g| g.get(&window_key).copied()) == Some(token);
            if still_latest
                && let Err(e) = runtime
                    .state_store
                    .set_window_bounds(&window_key, scene_id, bounds)
            {
                log::warn!("Failed to persist window bounds for '{window_key}': {e:#}");
            }
        });
    }

    pub(crate) fn flush_save(
        &self,
        runtime: &DamboRuntime,
        window_key: &str,
        scene_id: u32,
        bounds: WindowBounds,
    ) {
        if !bounds.is_valid() {
            return;
        }
        self.bump(window_key);
        if let Err(e) = runtime
            .state_store
            .set_window_bounds(window_key, scene_id, bounds)
        {
            log::warn!("Failed to flush window bounds for '{window_key}': {e:#}");
        }
    }
}

pub(crate) fn overlay_bounds_key(plugin_name: &str) -> String {
    format!("plugin:{plugin_name}")
}

pub(crate) fn capture_overlay_bounds(win: &tauri::Window) -> Option<WindowBounds> {
    if win.is_minimized().unwrap_or(false) {
        return None;
    }
    let pos = win.outer_position().ok()?;
    let size = win.inner_size().ok()?;
    let b = WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    };
    b.is_valid().then_some(b)
}

pub(crate) fn capture_webview_overlay_bounds(win: &WebviewWindow) -> Option<WindowBounds> {
    if win.is_minimized().unwrap_or(false) {
        return None;
    }
    let pos = win.outer_position().ok()?;
    let size = win.inner_size().ok()?;
    let b = WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    };
    b.is_valid().then_some(b)
}

pub(crate) fn apply_bounds_to_webview(win: &WebviewWindow, bounds: WindowBounds) {
    let _ = win.set_size(Size::Physical(PhysicalSize::new(
        bounds.width,
        bounds.height,
    )));
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(
        bounds.x, bounds.y,
    )));
}

/// Resolve and apply saved bounds for a `plugin-overlay-*` window in `scene_id` (falling back to `@0`).
/// Returns `true` if saved bounds were found and applied.
pub(crate) fn restore_overlay_bounds_for_scene(
    app: &AppHandle,
    win: &WebviewWindow,
    runtime: &DamboRuntime,
    plugin_name: &str,
    scene_id: u32,
    default_logical: (f64, f64),
    min_logical: (f64, f64),
) -> bool {
    let key = overlay_bounds_key(plugin_name);
    let Some(saved) = runtime.state_store.get_window_bounds(&key, scene_id) else {
        return false;
    };
    let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
    let min_phys = (
        (min_logical.0 * scale).round() as u32,
        (min_logical.1 * scale).round() as u32,
    );
    let def_phys = (
        (default_logical.0 * scale).round() as u32,
        (default_logical.1 * scale).round() as u32,
    );
    let (monitors, primary) = collect_monitor_rects(app);
    let safe = sanitize_and_clamp_bounds(saved, min_phys, None, def_phys, &monitors, primary);
    apply_bounds_to_webview(win, safe);
    true
}

/// Restore saved bounds for the main control Panel (`main`) in `scene_id` (falling back to `@0`).
pub(crate) fn restore_panel_bounds_for_scene(
    app: &AppHandle,
    runtime: &DamboRuntime,
    scene_id: u32,
) {
    let Some(win) = app.main_win() else {
        return;
    };
    let Some(saved) = runtime.state_store.get_window_bounds("main", scene_id) else {
        return;
    };
    let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
    let (min_w_log, max_w_log, base_h_log, is_mini) =
        app.try_ctx().map_or((520.0, 860.0, 56.0, false), |ctx| {
            let g = ctx.panel.lock().expect("PanelGeometry mutex poisoned");
            g.bounds_snapshot()
        });
    let min_phys = (
        (min_w_log * scale).round() as u32,
        (base_h_log * scale).round() as u32,
    );
    let max_phys = (
        (max_w_log * scale).round() as u32,
        (crate::panel::PANEL_EXPANDED_HEIGHT * scale).round() as u32,
    );
    let def_phys = (
        (580.0 * scale).round() as u32,
        (base_h_log * scale).round() as u32,
    );
    let (monitors, primary) = collect_monitor_rects(app);
    let safe = sanitize_and_clamp_bounds(
        saved,
        min_phys,
        Some(max_phys),
        def_phys,
        &monitors,
        primary,
    );
    let restored_logical_w = f64::from(safe.width) / scale;

    if let Some(ctx) = app.try_ctx() {
        let mut g = ctx.panel.lock().expect("PanelGeometry mutex poisoned");
        g.set_restored_expanded_width(restored_logical_w);
    }

    if is_mini {
        // Keep mini-capsule dimensions intact; only move safely inside the target scene's screen position.
        let cur_size = win.inner_size().unwrap_or(PhysicalSize::new(
            (220.0 * scale).round() as u32,
            min_phys.1,
        ));
        let mini_clamped = sanitize_and_clamp_bounds(
            WindowBounds {
                x: safe.x,
                y: safe.y,
                width: cur_size.width,
                height: cur_size.height,
            },
            (cur_size.width.min(150), cur_size.height.min(48)),
            None,
            (cur_size.width, cur_size.height),
            &monitors,
            primary,
        );
        let _ = win.set_position(Position::Physical(PhysicalPosition::new(
            mini_clamped.x,
            mini_clamped.y,
        )));
    } else {
        // If a dropdown menu or danmaku input bar is currently open on the Panel,
        // keep the Panel anchored under the user's cursor instead of jumping away.
        let base_h = (base_h_log * scale).round().max(1.0) as u32;
        let cur_h = win.inner_size().map_or(base_h, |s| s.height);
        if cur_h > base_h.saturating_add(4) {
            return;
        }
        apply_bounds_to_webview(
            &win,
            WindowBounds {
                x: safe.x,
                y: safe.y,
                width: safe.width,
                height: base_h,
            },
        );
    }
}
