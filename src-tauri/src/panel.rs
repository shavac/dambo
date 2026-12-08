use crate::app_util::{AppExt, CmdResult};
use crate::bridge::AppContext;
use std::sync::{Arc, Mutex};
use tauri::{LogicalSize, PhysicalPosition, Position, Size, State, WebviewWindow};

const PANEL_DEFAULT_WIDTH: f64 = 580.0;
const PANEL_BASE_MIN_WIDTH: f64 = 520.0;
const PANEL_MAX_WIDTH: f64 = 860.0;
const PANEL_COLLAPSED_HEIGHT: f64 = 56.0;
pub(crate) const PANEL_EXPANDED_HEIGHT: f64 = 440.0;
pub(crate) const PANEL_MINI_MIN_WIDTH: f64 = 150.0;
pub(crate) const PANEL_MINI_MAX_WIDTH: f64 = 300.0;
pub(crate) const PANEL_MINI_DEFAULT_WIDTH: f64 = 220.0;

pub(crate) struct PanelGeometry {
    min_width: f64,
    base_height: f64,
    target_height: f64,
    drag_origin: Option<PhysicalPosition<i32>>,
    mini_mode: bool,
    mini_width: f64,
    expanded_width: f64,
}

impl PanelGeometry {
    pub(crate) fn bounds_snapshot(&self) -> (f64, f64, f64, bool) {
        let (min_w, max_w) = compute_panel_width_bounds(self.min_width);
        (min_w, max_w, self.base_height, self.mini_mode)
    }

    pub(crate) fn set_restored_expanded_width(&mut self, logical_w: f64) {
        self.expanded_width = clamp_panel_width(logical_w, self.min_width);
    }

    /// Capture full expanded bounds (using `expanded_width` & `base_height`, never mini or dropdown height).
    pub(crate) fn expanded_bounds_for_window(
        &self,
        win: &tauri::Window,
    ) -> Option<dambo_core::state::WindowBounds> {
        if self.mini_mode || win.is_minimized().unwrap_or(false) {
            return None;
        }
        let pos = win.outer_position().ok()?;
        let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
        let cur_w = win
            .inner_size()
            .ok()
            .map(|s| f64::from(s.width) / scale)
            .unwrap_or(self.expanded_width);
        let logical_w = clamp_panel_width(cur_w, self.min_width);
        let b = dambo_core::state::WindowBounds {
            x: pos.x,
            y: pos.y,
            width: (logical_w * scale).round().max(1.0) as u32,
            height: (self.base_height.max(PANEL_COLLAPSED_HEIGHT) * scale)
                .round()
                .max(1.0) as u32,
        };
        b.is_valid().then_some(b)
    }
}

impl Default for PanelGeometry {
    fn default() -> Self {
        Self {
            min_width: PANEL_BASE_MIN_WIDTH,
            base_height: PANEL_COLLAPSED_HEIGHT,
            target_height: PANEL_COLLAPSED_HEIGHT,
            drag_origin: None,
            mini_mode: false,
            mini_width: PANEL_MINI_DEFAULT_WIDTH,
            expanded_width: PANEL_DEFAULT_WIDTH,
        }
    }
}

fn finite_bounds(requested_min: f64, floor: f64, ceiling: f64) -> (f64, f64) {
    let min_v = if requested_min.is_finite() {
        requested_min.max(floor).ceil()
    } else {
        floor
    };
    (min_v, ceiling.max(min_v))
}

pub(crate) fn compute_panel_width_bounds(min_w: f64) -> (f64, f64) {
    finite_bounds(min_w, PANEL_BASE_MIN_WIDTH, PANEL_MAX_WIDTH)
}

pub(crate) fn compute_panel_height_bounds(base_h: f64) -> (f64, f64) {
    finite_bounds(base_h, PANEL_COLLAPSED_HEIGHT, PANEL_EXPANDED_HEIGHT)
}

pub(crate) fn clamp_panel_width(req: f64, min_w: f64) -> f64 {
    let (lo, hi) = compute_panel_width_bounds(min_w);
    if req.is_finite() {
        req.round().clamp(lo, hi)
    } else {
        lo
    }
}

pub(crate) fn clamp_panel_height(req: f64, base_h: f64) -> f64 {
    let (lo, hi) = compute_panel_height_bounds(base_h);
    if req.is_finite() {
        req.ceil().clamp(lo, hi)
    } else {
        lo
    }
}

pub(crate) fn clamp_mini_width(req: f64) -> f64 {
    if req.is_finite() {
        req.ceil().clamp(PANEL_MINI_MIN_WIDTH, PANEL_MINI_MAX_WIDTH)
    } else {
        PANEL_MINI_DEFAULT_WIDTH
    }
}

pub(crate) fn clamp_expanded_x_to_monitor(
    win_x: i32,
    target_w: i32,
    mon_x: i32,
    mon_w: i32,
) -> i32 {
    if mon_w <= 0 || target_w <= 0 {
        return win_x;
    }
    let max_x = mon_x.saturating_add(mon_w.saturating_sub(target_w));
    win_x.min(max_x).max(mon_x)
}

/// Keep the window's right edge anchored across collapse/expand/width updates, clamped to the current monitor.
pub(crate) fn compute_right_anchored_x(
    cur_x: i32,
    cur_w: i32,
    target_w: i32,
    mon_bounds: Option<(i32, i32)>,
) -> i32 {
    let ideal_x = cur_x.saturating_add(cur_w).saturating_sub(target_w);
    match mon_bounds {
        Some((mon_x, mon_w)) if mon_w > 0 && target_w > 0 => {
            clamp_expanded_x_to_monitor(ideal_x, target_w, mon_x, mon_w)
        }
        _ => ideal_x,
    }
}

fn current_logical_width(window: &tauri::WebviewWindow) -> f64 {
    let scale = window.scale_factor().unwrap_or(1.0);
    match window.inner_size() {
        Ok(size) if scale > 0.0 => f64::from(size.width) / scale,
        _ => PANEL_DEFAULT_WIDTH,
    }
}

struct WindowAnchorSnapshot {
    top_left: Option<PhysicalPosition<i32>>,
    cur_phys_w: Option<i32>,
    scale: f64,
    mon_bounds: Option<(i32, i32)>,
}

impl WindowAnchorSnapshot {
    fn capture(win: &tauri::WebviewWindow) -> Self {
        let cur_phys_w = win
            .outer_size()
            .or_else(|_| win.inner_size())
            .ok()
            .and_then(|s| i32::try_from(s.width).ok());
        let mon_bounds = win
            .current_monitor()
            .ok()
            .flatten()
            .and_then(|m| Some((m.position().x, i32::try_from(m.size().width).ok()?)));
        Self {
            top_left: win.outer_position().ok(),
            cur_phys_w,
            scale: win.scale_factor().unwrap_or(1.0),
            mon_bounds,
        }
    }

    fn apply(
        &self,
        win: &tauri::WebviewWindow,
        target_logical_w: f64,
        keep_right_anchor: bool,
        clamp_without_cur_w: bool,
    ) {
        let Some(pos) = self.top_left else { return };
        let target_phys_w = (target_logical_w * self.scale).round() as i32;
        let final_x = match (keep_right_anchor, self.cur_phys_w) {
            (true, Some(cur_w)) if target_phys_w != cur_w => {
                compute_right_anchored_x(pos.x, cur_w, target_phys_w, self.mon_bounds)
            }
            (true, None) if clamp_without_cur_w => self.mon_bounds.map_or(pos.x, |(mx, mw)| {
                clamp_expanded_x_to_monitor(pos.x, target_phys_w, mx, mw)
            }),
            _ => pos.x,
        };
        if final_x != pos.x || cfg!(target_os = "macos") {
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(final_x, pos.y)));
        }
    }
}

fn apply_logical_bounds(
    win: &WebviewWindow,
    min: (f64, f64),
    max: (f64, f64),
    size: (f64, f64),
) -> CmdResult<()> {
    win.set_min_size(Some(Size::Logical(LogicalSize::new(min.0, min.1))))?;
    win.set_max_size(Some(Size::Logical(LogicalSize::new(max.0, max.1))))?;
    win.set_size(Size::Logical(LogicalSize::new(size.0, size.1)))?;
    Ok(())
}

async fn run_on_main_result<F, T>(
    window: &WebviewWindow,
    drop_err: &'static str,
    f: F,
) -> CmdResult<T>
where
    F: FnOnce(&WebviewWindow) -> CmdResult<T> + Send + 'static,
    T: Send + 'static,
{
    let win = window.clone();
    let (tx, rx) = tokio::sync::oneshot::channel::<CmdResult<T>>();
    window.run_on_main_thread(move || {
        let _ = tx.send(f(&win));
    })?;
    rx.await.map_err(|_| drop_err)?
}

async fn run_panel_on_main<T, F>(
    window: &WebviewWindow,
    drop_err: &'static str,
    f: F,
) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce(&WebviewWindow, &Arc<Mutex<PanelGeometry>>) -> CmdResult<T> + Send + 'static,
{
    let panel = window.ctx().panel.clone();
    run_on_main_result(window, drop_err, move |win| f(win, &panel)).await
}

async fn apply_panel_window_bounds_on_main(
    window: WebviewWindow,
    explicit_width: Option<f64>,
    keep_right_anchor: bool,
) -> CmdResult<()> {
    run_panel_on_main(
        &window,
        "Panel resize task dropped before completing on main thread",
        move |win, panel| {
            let (mini_mode, min_w, base_h, target_h) = panel.lock().map_or(
                (
                    false,
                    PANEL_BASE_MIN_WIDTH,
                    PANEL_COLLAPSED_HEIGHT,
                    PANEL_COLLAPSED_HEIGHT,
                ),
                |g| (g.mini_mode, g.min_width, g.base_height, g.target_height),
            );
            if mini_mode {
                return Ok(());
            }
            let (min_bw, max_bw) = compute_panel_width_bounds(min_w);
            let (min_bh, max_bh) = compute_panel_height_bounds(base_h);
            let clamped_h = clamp_panel_height(target_h, base_h);
            let anchor = WindowAnchorSnapshot::capture(win);
            let target_w = explicit_width.map_or_else(
                || current_logical_width(win).clamp(min_bw, max_bw),
                |w| clamp_panel_width(w, min_w),
            );
            apply_logical_bounds(
                win,
                (min_bw, min_bh),
                (max_bw, max_bh),
                (target_w, clamped_h),
            )?;
            anchor.apply(win, target_w, keep_right_anchor, false);
            if let Some(w) = explicit_width
                && let Ok(mut guard) = panel.lock()
            {
                guard.expanded_width = clamp_panel_width(w, guard.min_width);
            }
            Ok(())
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn set_panel_mini_mode(
    window: WebviewWindow,
    enabled: bool,
    width: Option<f64>,
) -> CmdResult<bool> {
    run_panel_on_main(
        &window,
        "Panel mini-mode task dropped before completing on main thread",
        move |win, panel| {
            let anchor = WindowAnchorSnapshot::capture(win);
            if enabled {
                let (target_mini_w, mini_h, pre_collapse_bounds) = {
                    let mut guard = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
                    let pre_bounds = if !guard.mini_mode {
                        guard.expanded_width =
                            clamp_panel_width(current_logical_width(win), guard.min_width);
                        win.outer_position().ok().map(|pos| {
                            let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
                            dambo_core::state::WindowBounds {
                                x: pos.x,
                                y: pos.y,
                                width: (guard.expanded_width * scale).round().max(1.0) as u32,
                                height: (guard.base_height.max(PANEL_COLLAPSED_HEIGHT) * scale)
                                    .round()
                                    .max(1.0) as u32,
                            }
                        })
                    } else {
                        None
                    };
                    guard.mini_mode = true;
                    guard.target_height = guard.base_height;
                    if let Some(w) = width {
                        guard.mini_width = clamp_mini_width(w);
                    }
                    (
                        guard.mini_width,
                        guard.base_height.max(PANEL_COLLAPSED_HEIGHT),
                        pre_bounds,
                    )
                };
                if let (Some(ctx), Some(bounds)) = (win.try_ctx(), pre_collapse_bounds) {
                    ctx.bounds
                        .flush_save(&ctx.runtime, "main", ctx.runtime.active_scene(), bounds);
                }
                win.set_always_on_top(true)?;
                apply_logical_bounds(
                    win,
                    (PANEL_MINI_MIN_WIDTH, mini_h),
                    (PANEL_MINI_MAX_WIDTH, mini_h),
                    (target_mini_w, mini_h),
                )?;
                let _ = win.set_resizable(false);
                anchor.apply(win, target_mini_w, true, false);
                return Ok(true);
            }

            let (min_w, max_w, min_h, max_h, target_w, target_h) = {
                let mut guard = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
                guard.mini_mode = false;
                let (min_w, max_w) = compute_panel_width_bounds(guard.min_width);
                let (min_h, max_h) = compute_panel_height_bounds(guard.base_height);
                let target_w = clamp_panel_width(guard.expanded_width, guard.min_width);
                let target_h = clamp_panel_height(guard.base_height, guard.base_height);
                guard.target_height = target_h;
                (min_w, max_w, min_h, max_h, target_w, target_h)
            };
            win.set_always_on_top(false)?;
            let _ = win.set_resizable(true);
            apply_logical_bounds(win, (min_w, min_h), (max_w, max_h), (target_w, target_h))?;
            anchor.apply(win, target_w, true, true);
            Ok(false)
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn set_panel_mini_width(window: WebviewWindow, width: f64) -> CmdResult<()> {
    run_panel_on_main(
        &window,
        "Panel mini-width task dropped before completing on main thread",
        move |win, panel| {
            let (target_w, mini_h) = {
                let mut guard = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
                if !guard.mini_mode {
                    return Ok(());
                }
                guard.mini_width = clamp_mini_width(width);
                (
                    guard.mini_width,
                    guard.base_height.max(PANEL_COLLAPSED_HEIGHT),
                )
            };
            let anchor = WindowAnchorSnapshot::capture(win);
            win.set_size(Size::Logical(LogicalSize::new(target_w, mini_h)))?;
            anchor.apply(win, target_w, true, false);
            Ok(())
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn set_panel_height(
    window: WebviewWindow,
    height: f64,
    width: Option<f64>,
    base_height: Option<f64>,
) -> CmdResult<()> {
    if let Ok(mut guard) = window.ctx().panel.lock() {
        if let Some(bh) = base_height.filter(|v| v.is_finite()) {
            guard.base_height = guard.base_height.max(bh.max(PANEL_COLLAPSED_HEIGHT).ceil());
        }
        guard.target_height = clamp_panel_height(height, guard.base_height);
    }
    apply_panel_window_bounds_on_main(window, width.filter(|w| w.is_finite()), true).await
}

#[tauri::command]
pub(crate) async fn sync_panel_min_width(window: WebviewWindow, min_width: f64) -> CmdResult<()> {
    if let Ok(mut guard) = window.ctx().panel.lock() {
        guard.min_width = min_width;
    }
    apply_panel_window_bounds_on_main(window, None, true).await
}

#[tauri::command]
pub(crate) async fn set_panel_width(window: WebviewWindow, width: f64) -> CmdResult<()> {
    apply_panel_window_bounds_on_main(window, Some(width), false).await
}

#[tauri::command]
pub(crate) async fn begin_panel_move(window: WebviewWindow) -> CmdResult<()> {
    run_panel_on_main(
        &window,
        "Panel move init dropped before completing on main thread",
        move |win, panel| {
            let pos = win.outer_position()?;
            if let Ok(mut guard) = panel.lock() {
                guard.drag_origin = Some(pos);
            }
            Ok(())
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn move_panel_by(window: WebviewWindow, dx: f64, dy: f64) -> CmdResult<()> {
    if !dx.is_finite() || !dy.is_finite() {
        return Ok(());
    }
    run_panel_on_main(
        &window,
        "Panel move dropped before completing on main thread",
        move |win, panel| {
            let origin = panel.lock().ok().and_then(|g| g.drag_origin).or_else(|| {
                let pos = win.outer_position().ok()?;
                if let Ok(mut guard) = panel.lock() {
                    guard.drag_origin = Some(pos);
                }
                Some(pos)
            });
            let Some(origin) = origin else { return Ok(()) };
            let scale = win.scale_factor().unwrap_or(1.0);
            let target = PhysicalPosition::new(
                origin.x.saturating_add((dx * scale).round() as i32),
                origin.y.saturating_add((dy * scale).round() as i32),
            );
            win.set_position(Position::Physical(target))?;
            Ok(())
        },
    )
    .await
}

#[tauri::command]
pub(crate) async fn end_panel_move(ctx: State<'_, AppContext>) -> CmdResult<()> {
    if let Ok(mut guard) = ctx.panel.lock() {
        guard.drag_origin = None;
    }
    Ok(())
}
