use crate::app_util::{AppExt, CmdResult, MAIN_WINDOW};
use crate::bridge::AppContext;
use dambo_core::state::WindowBounds;
use std::sync::{Arc, Mutex};
use tauri::{LogicalSize, Manager, PhysicalPosition, Position, Size, State, WebviewWindow};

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
    dragging: bool,
    drag_origin: Option<(PhysicalPosition<i32>, f64)>,
    pending_drag_delta: Option<(f64, f64)>,
    drag_dispatch_scheduled: bool,
    mini_mode: bool,
    mini_width: f64,
    expanded_width: f64,
}

impl Default for PanelGeometry {
    fn default() -> Self {
        Self {
            min_width: PANEL_BASE_MIN_WIDTH,
            base_height: PANEL_COLLAPSED_HEIGHT,
            target_height: PANEL_COLLAPSED_HEIGHT,
            dragging: false,
            drag_origin: None,
            pending_drag_delta: None,
            drag_dispatch_scheduled: false,
            mini_mode: false,
            mini_width: PANEL_MINI_DEFAULT_WIDTH,
            expanded_width: PANEL_DEFAULT_WIDTH,
        }
    }
}

impl PanelGeometry {
    pub(crate) fn is_dragging(&self) -> bool {
        self.dragging
    }

    pub(crate) fn bounds_snapshot(&self) -> (f64, f64, f64, bool) {
        let (min_w, max_w) = compute_panel_width_bounds(self.min_width);
        (min_w, max_w, self.base_height, self.mini_mode)
    }

    pub(crate) fn set_restored_expanded_width(&mut self, logical_w: f64) {
        self.expanded_width = clamp_panel_width(logical_w, self.min_width);
    }

    fn make_expanded_bounds(
        &self,
        pos: PhysicalPosition<i32>,
        scale: f64,
        logical_w: f64,
    ) -> WindowBounds {
        WindowBounds {
            x: pos.x,
            y: pos.y,
            width: (logical_w * scale).round().max(1.0) as u32,
            height: (self.base_height.max(PANEL_COLLAPSED_HEIGHT) * scale)
                .round()
                .max(1.0) as u32,
        }
    }

    pub(crate) fn expanded_bounds_from(
        &self,
        minimized: bool,
        pos: Option<PhysicalPosition<i32>>,
        scale: f64,
        inner_width: Option<u32>,
    ) -> Option<WindowBounds> {
        if self.mini_mode || minimized {
            return None;
        }
        let pos = pos?;
        let scale = scale.max(0.5);
        let cur_w = inner_width
            .map(|w| f64::from(w) / scale)
            .unwrap_or(self.expanded_width);
        let b = self.make_expanded_bounds(pos, scale, clamp_panel_width(cur_w, self.min_width));
        b.is_valid().then_some(b)
    }

    pub(crate) fn expanded_bounds_for_window(&self, win: &tauri::Window) -> Option<WindowBounds> {
        self.expanded_bounds_from(
            win.is_minimized().unwrap_or(false),
            win.outer_position().ok(),
            win.scale_factor().unwrap_or(1.0),
            win.inner_size().ok().map(|s| s.width),
        )
    }
}

fn finite_bounds(req: f64, floor: f64, ceil: f64) -> (f64, f64) {
    let lo = if req.is_finite() {
        req.max(floor).ceil()
    } else {
        floor
    };
    (lo, ceil.max(lo))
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
    win_x
        .min(mon_x.saturating_add(mon_w.saturating_sub(target_w)))
        .max(mon_x)
}

pub(crate) fn compute_right_anchored_x(
    cur_x: i32,
    cur_w: i32,
    target_w: i32,
    mon: Option<(i32, i32)>,
) -> i32 {
    let ideal = cur_x.saturating_add(cur_w).saturating_sub(target_w);
    match mon {
        Some((mx, mw)) if mw > 0 && target_w > 0 => {
            clamp_expanded_x_to_monitor(ideal, target_w, mx, mw)
        }
        _ => ideal,
    }
}

fn current_logical_width(win: &WebviewWindow) -> f64 {
    let scale = win.scale_factor().unwrap_or(1.0);
    match win.inner_size() {
        Ok(s) if scale > 0.0 => f64::from(s.width) / scale,
        _ => PANEL_DEFAULT_WIDTH,
    }
}

struct WindowAnchor {
    top_left: Option<PhysicalPosition<i32>>,
    cur_phys_w: Option<i32>,
    scale: f64,
    mon: Option<(i32, i32)>,
}

impl WindowAnchor {
    fn capture(win: &WebviewWindow) -> Self {
        let cur_phys_w = win
            .outer_size()
            .or_else(|_| win.inner_size())
            .ok()
            .and_then(|s| i32::try_from(s.width).ok());
        let mon = win
            .current_monitor()
            .ok()
            .flatten()
            .and_then(|m| Some((m.position().x, i32::try_from(m.size().width).ok()?)));
        Self {
            top_left: win.outer_position().ok(),
            cur_phys_w,
            scale: win.scale_factor().unwrap_or(1.0),
            mon,
        }
    }

    fn apply(&self, win: &WebviewWindow, target_w: f64, keep_right: bool, clamp_if_no_cur: bool) {
        let Some(pos) = self.top_left else { return };
        let tw = (target_w * self.scale).round() as i32;
        let x = match (keep_right, self.cur_phys_w) {
            (true, Some(cw)) if tw != cw => compute_right_anchored_x(pos.x, cw, tw, self.mon),
            (true, None) if clamp_if_no_cur => self.mon.map_or(pos.x, |(mx, mw)| {
                clamp_expanded_x_to_monitor(pos.x, tw, mx, mw)
            }),
            _ => pos.x,
        };
        if x != pos.x || cfg!(target_os = "macos") {
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, pos.y)));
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

async fn run_panel_on_main<T, F>(window: &WebviewWindow, f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce(&WebviewWindow, &Arc<Mutex<PanelGeometry>>) -> CmdResult<T> + Send + 'static,
{
    let (win, panel) = (window.clone(), window.ctx().panel.clone());
    let (tx, rx) = tokio::sync::oneshot::channel();
    window.run_on_main_thread(move || {
        let _ = tx.send(f(&win, &panel));
    })?;
    rx.await
        .map_err(|_| "Panel task dropped before completing on main thread")?
}

async fn apply_expanded_bounds(
    window: WebviewWindow,
    explicit_w: Option<f64>,
    keep_right: bool,
    update: impl FnOnce(&mut PanelGeometry) + Send + 'static,
) -> CmdResult<()> {
    run_panel_on_main(&window, move |win, panel| {
        let (mini, min_w, base_h, target_h) = {
            let mut g = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
            update(&mut g);
            (g.mini_mode, g.min_width, g.base_height, g.target_height)
        };
        if mini {
            return Ok(());
        }
        let ((min_bw, max_bw), (min_bh, max_bh)) = (
            compute_panel_width_bounds(min_w),
            compute_panel_height_bounds(base_h),
        );
        let anchor = WindowAnchor::capture(win);
        let w = explicit_w.map_or_else(
            || current_logical_width(win).clamp(min_bw, max_bw),
            |w| clamp_panel_width(w, min_w),
        );
        apply_logical_bounds(
            win,
            (min_bw, min_bh),
            (max_bw, max_bh),
            (w, clamp_panel_height(target_h, base_h)),
        )?;
        anchor.apply(win, w, keep_right, false);
        if let Some(ew) = explicit_w
            && let Ok(mut g) = panel.lock()
        {
            g.expanded_width = clamp_panel_width(ew, g.min_width);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn set_panel_mini_mode(
    window: WebviewWindow,
    enabled: bool,
    width: Option<f64>,
) -> CmdResult<bool> {
    run_panel_on_main(&window, move |win, panel| {
        let anchor = WindowAnchor::capture(win);
        if enabled {
            let (target_w, mini_h, pre_bounds) = {
                let mut g = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
                let pre = (!g.mini_mode)
                    .then(|| {
                        g.expanded_width =
                            clamp_panel_width(current_logical_width(win), g.min_width);
                        let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
                        win.outer_position()
                            .ok()
                            .map(|p| g.make_expanded_bounds(p, scale, g.expanded_width))
                    })
                    .flatten();
                g.mini_mode = true;
                g.target_height = g.base_height;
                if let Some(w) = width {
                    g.mini_width = clamp_mini_width(w);
                }
                (g.mini_width, g.base_height.max(PANEL_COLLAPSED_HEIGHT), pre)
            };
            if let (Some(ctx), Some(b)) = (win.try_ctx(), pre_bounds) {
                ctx.bounds.flush_save(&ctx.runtime, "main", "default", b);
            }
            win.set_always_on_top(true)?;
            apply_logical_bounds(
                win,
                (PANEL_MINI_MIN_WIDTH, mini_h),
                (PANEL_MINI_MAX_WIDTH, mini_h),
                (target_w, mini_h),
            )?;
            let _ = win.set_resizable(false);
            anchor.apply(win, target_w, true, false);
            return Ok(true);
        }
        let (min, max, size) = {
            let mut g = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
            g.mini_mode = false;
            let ((min_w, max_w), (min_h, max_h)) = (
                compute_panel_width_bounds(g.min_width),
                compute_panel_height_bounds(g.base_height),
            );
            let (tw, th) = (
                clamp_panel_width(g.expanded_width, g.min_width),
                clamp_panel_height(g.base_height, g.base_height),
            );
            g.target_height = th;
            ((min_w, min_h), (max_w, max_h), (tw, th))
        };
        win.set_always_on_top(false)?;
        let _ = win.set_resizable(true);
        apply_logical_bounds(win, min, max, size)?;
        anchor.apply(win, size.0, true, true);
        Ok(false)
    })
    .await
}

#[tauri::command]
pub(crate) async fn set_panel_mini_width(window: WebviewWindow, width: f64) -> CmdResult<()> {
    run_panel_on_main(&window, move |win, panel| {
        let (tw, mh) = {
            let mut g = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
            if !g.mini_mode {
                return Ok(());
            }
            g.mini_width = clamp_mini_width(width);
            (g.mini_width, g.base_height.max(PANEL_COLLAPSED_HEIGHT))
        };
        let anchor = WindowAnchor::capture(win);
        win.set_size(Size::Logical(LogicalSize::new(tw, mh)))?;
        anchor.apply(win, tw, true, false);
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn set_panel_height(
    window: WebviewWindow,
    height: f64,
    width: Option<f64>,
    base_height: Option<f64>,
) -> CmdResult<()> {
    apply_expanded_bounds(window, width.filter(|w| w.is_finite()), true, move |g| {
        if let Some(bh) = base_height.filter(|v| v.is_finite()) {
            g.base_height = g.base_height.max(bh.max(PANEL_COLLAPSED_HEIGHT).ceil());
        }
        g.target_height = clamp_panel_height(height, g.base_height);
    })
    .await
}

#[tauri::command]
pub(crate) async fn sync_panel_min_width(window: WebviewWindow, min_width: f64) -> CmdResult<()> {
    apply_expanded_bounds(window, None, true, move |g| g.min_width = min_width).await
}

#[tauri::command]
pub(crate) async fn set_panel_width(window: WebviewWindow, width: f64) -> CmdResult<()> {
    apply_expanded_bounds(window, Some(width), false, |_| {}).await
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

#[tauri::command]
pub(crate) fn begin_panel_move(window: WebviewWindow) -> CmdResult<()> {
    let panel = window.ctx().panel.clone();
    if let Ok(mut g) = panel.lock() {
        g.dragging = true;
        g.drag_origin = None;
        g.pending_drag_delta = None;
        g.drag_dispatch_scheduled = false;
    }
    let win_c = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(pos) = win_c.outer_position() else {
            return;
        };
        let scale = valid_scale(win_c.scale_factor().unwrap_or(1.0));
        if let Ok(mut g) = panel.lock()
            && g.dragging
            && g.drag_origin.is_none()
        {
            g.drag_origin = Some((pos, scale));
        }
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn move_panel_by(window: WebviewWindow, dx: f64, dy: f64) -> CmdResult<()> {
    if !dx.is_finite() || !dy.is_finite() {
        return Ok(());
    }
    let panel = window.ctx().panel.clone();
    let should_dispatch = if let Ok(mut g) = panel.lock() {
        g.dragging = true;
        g.pending_drag_delta = Some((dx, dy));
        if g.drag_dispatch_scheduled {
            false
        } else {
            g.drag_dispatch_scheduled = true;
            true
        }
    } else {
        return Ok(());
    };
    if !should_dispatch {
        return Ok(());
    }
    let panel_err = panel.clone();
    let win_c = window.clone();
    if window
        .run_on_main_thread(move || {
            loop {
                let next = {
                    let Ok(mut g) = panel.lock() else {
                        return;
                    };
                    match g.pending_drag_delta.take() {
                        Some(delta) => (delta, g.drag_origin),
                        None => {
                            g.drag_dispatch_scheduled = false;
                            return;
                        }
                    }
                };
                let ((dx, dy), origin_opt) = next;
                let (origin, scale) = match origin_opt {
                    Some(v) => v,
                    None => {
                        let Ok(pos) = win_c.outer_position() else {
                            if let Ok(mut g) = panel.lock() {
                                g.drag_dispatch_scheduled = false;
                            }
                            return;
                        };
                        let s = valid_scale(win_c.scale_factor().unwrap_or(1.0));
                        if let Ok(mut g) = panel.lock() {
                            g.drag_origin = Some((pos, s));
                        }
                        (pos, s)
                    }
                };
                let _ =
                    win_c.set_position(Position::Physical(compute_drag_pos(origin, scale, dx, dy)));
            }
        })
        .is_err()
        && let Ok(mut g) = panel_err.lock()
    {
        g.drag_dispatch_scheduled = false;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn end_panel_move(
    window: WebviewWindow,
    dx: Option<f64>,
    dy: Option<f64>,
    ctx: State<'_, AppContext>,
) -> CmdResult<()> {
    let final_delta = match (dx, dy) {
        (Some(x), Some(y)) if x.is_finite() && y.is_finite() => Some((x, y)),
        _ => None,
    };
    let (origin_opt, pending) = if let Ok(mut g) = ctx.panel.lock() {
        let origin = g.drag_origin.take();
        let pend = final_delta.or_else(|| g.pending_drag_delta.take());
        g.dragging = false;
        g.drag_dispatch_scheduled = false;
        (origin, pend)
    } else {
        (None, None)
    };
    let win_c = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let (Some((origin, scale)), Some((dx, dy))) = (origin_opt, pending) {
            let _ = win_c.set_position(Position::Physical(compute_drag_pos(origin, scale, dx, dy)));
        }
        if let Some(ctx) = win_c.app_handle().try_ctx()
            && let Ok(guard) = ctx.panel.lock()
            && let Some(bounds) = guard.expanded_bounds_from(
                win_c.is_minimized().unwrap_or(false),
                win_c.outer_position().ok(),
                win_c.scale_factor().unwrap_or(1.0),
                win_c.inner_size().ok().map(|s| s.width),
            )
        {
            ctx.bounds.schedule_save(
                ctx.runtime.clone(),
                MAIN_WINDOW.to_string(),
                "default".to_string(),
                bounds,
            );
        }
    });
    Ok(())
}
