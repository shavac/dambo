use std::sync::{Arc, Mutex};
use tauri::{LogicalSize, PhysicalPosition, Position, Size};

pub(crate) const PANEL_DEFAULT_WIDTH: f64 = 580.0;
pub(crate) const PANEL_BASE_MIN_WIDTH: f64 = 520.0;
pub(crate) const PANEL_MAX_WIDTH: f64 = 860.0;
pub(crate) const PANEL_COLLAPSED_HEIGHT: f64 = 56.0;
pub(crate) const PANEL_EXPANDED_HEIGHT: f64 = 420.0;
pub(crate) const PANEL_MAX_HEIGHT: f64 = 1200.0;
pub(crate) const PANEL_MAX_SCREEN_HEIGHT_RATIO: f64 = 0.85;

pub(crate) const PANEL_MINI_MIN_WIDTH: f64 = 150.0;
pub(crate) const PANEL_MINI_MAX_WIDTH: f64 = 300.0;
pub(crate) const PANEL_MINI_DEFAULT_WIDTH: f64 = 220.0;
pub(crate) const PANEL_MINI_HEIGHT: f64 = PANEL_COLLAPSED_HEIGHT;

pub(crate) struct PanelGeometry {
    pub(crate) min_width: f64,
    pub(crate) base_height: f64,
    pub(crate) target_height: f64,
    pub(crate) drag_origin: Option<PhysicalPosition<i32>>,
    pub(crate) mini_mode: bool,
    pub(crate) mini_width: f64,
    pub(crate) expanded_width: f64,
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

pub(crate) fn compute_panel_width_bounds(requested_min_width: f64) -> (f64, f64) {
    let min_w = if requested_min_width.is_finite() {
        requested_min_width.max(PANEL_BASE_MIN_WIDTH).ceil()
    } else {
        PANEL_BASE_MIN_WIDTH
    };
    let max_w = PANEL_MAX_WIDTH.max(min_w);
    (min_w, max_w)
}

pub(crate) fn clamp_panel_width(requested_width: f64, requested_min_width: f64) -> f64 {
    let (min_w, max_w) = compute_panel_width_bounds(requested_min_width);
    if requested_width.is_finite() {
        requested_width.round().clamp(min_w, max_w)
    } else {
        min_w
    }
}

pub(crate) fn clamp_mini_width(requested_width: f64) -> f64 {
    if requested_width.is_finite() {
        requested_width
            .ceil()
            .clamp(PANEL_MINI_MIN_WIDTH, PANEL_MINI_MAX_WIDTH)
    } else {
        PANEL_MINI_DEFAULT_WIDTH
    }
}

pub(crate) fn clamp_expanded_x_to_monitor(
    win_x: i32,
    target_phys_width: i32,
    mon_x: i32,
    mon_width: i32,
) -> i32 {
    if mon_width <= 0 || target_phys_width <= 0 {
        return win_x;
    }
    let max_x = mon_x.saturating_add(mon_width.saturating_sub(target_phys_width));
    win_x.min(max_x).max(mon_x)
}

/// Compute the new physical top-left `x` so that the window's right edge (`cur_x + cur_phys_width`)
/// stays anchored across collapse/expand/width updates, clamped to the current monitor when available.
pub(crate) fn compute_right_anchored_x(
    cur_x: i32,
    cur_phys_width: i32,
    target_phys_width: i32,
    monitor_bounds: Option<(i32, i32)>,
) -> i32 {
    let right_edge = cur_x.saturating_add(cur_phys_width);
    let ideal_x = right_edge.saturating_sub(target_phys_width);
    match monitor_bounds {
        Some((mon_x, mon_width)) if mon_width > 0 && target_phys_width > 0 => {
            clamp_expanded_x_to_monitor(ideal_x, target_phys_width, mon_x, mon_width)
        }
        _ => ideal_x,
    }
}

fn current_physical_width(window: &tauri::WebviewWindow) -> Option<i32> {
    window
        .outer_size()
        .or_else(|_| window.inner_size())
        .ok()
        .and_then(|s| i32::try_from(s.width).ok())
}

fn monitor_x_bounds(window: &tauri::WebviewWindow) -> Option<(i32, i32)> {
    let mon = window.current_monitor().ok()??;
    let mon_w = i32::try_from(mon.size().width).ok()?;
    Some((mon.position().x, mon_w))
}

fn current_logical_width(window: &tauri::WebviewWindow) -> f64 {
    let scale = window.scale_factor().unwrap_or(1.0);
    match window.inner_size() {
        Ok(size) if scale > 0.0 => f64::from(size.width) / scale,
        _ => PANEL_DEFAULT_WIDTH,
    }
}

fn monitor_max_panel_height(window: &tauri::WebviewWindow) -> Option<f64> {
    let mon = window.current_monitor().ok()??;
    let scale = window.scale_factor().unwrap_or(1.0);
    if scale <= 0.0 {
        return None;
    }
    let logical_h = f64::from(mon.size().height) / scale;
    Some(
        (logical_h * PANEL_MAX_SCREEN_HEIGHT_RATIO)
            .floor()
            .max(PANEL_EXPANDED_HEIGHT),
    )
}

pub(crate) fn compute_panel_height_bounds_for_base(base_height: f64) -> (f64, f64) {
    compute_panel_height_bounds_with_max(base_height, PANEL_MAX_HEIGHT)
}

pub(crate) fn compute_panel_height_bounds_with_max(
    base_height: f64,
    max_height_cap: f64,
) -> (f64, f64) {
    let min_h = if base_height.is_finite() {
        base_height.max(PANEL_COLLAPSED_HEIGHT).ceil()
    } else {
        PANEL_COLLAPSED_HEIGHT
    };
    let cap = if max_height_cap.is_finite() {
        max_height_cap.floor().max(PANEL_EXPANDED_HEIGHT)
    } else {
        PANEL_MAX_HEIGHT
    };
    let max_h = cap.max(min_h);
    (min_h, max_h)
}

pub(crate) fn clamp_panel_height(requested_height: f64, base_height: f64) -> f64 {
    clamp_panel_height_with_max(requested_height, base_height, PANEL_MAX_HEIGHT)
}

pub(crate) fn clamp_panel_height_with_max(
    requested_height: f64,
    base_height: f64,
    max_height_cap: f64,
) -> f64 {
    let (min_h, max_h) = compute_panel_height_bounds_with_max(base_height, max_height_cap);
    if requested_height.is_finite() {
        requested_height.ceil().clamp(min_h, max_h)
    } else {
        min_h
    }
}

fn apply_panel_window_bounds_sync(
    window: &tauri::WebviewWindow,
    requested_min_width: f64,
    requested_base_height: f64,
    requested_height: f64,
    explicit_width: Option<f64>,
    keep_right_anchor: bool,
) -> Result<(), String> {
    let (min_w, max_w) = compute_panel_width_bounds(requested_min_width);
    let max_h_cap = monitor_max_panel_height(window).unwrap_or(PANEL_MAX_HEIGHT);
    let (min_h, max_h) = compute_panel_height_bounds_with_max(requested_base_height, max_h_cap);
    let target_h = clamp_panel_height_with_max(requested_height, requested_base_height, max_h_cap);
    let top_left = window.outer_position().ok();
    let cur_phys_w = current_physical_width(window);
    let scale = window.scale_factor().unwrap_or(1.0);
    let mon_bounds = monitor_x_bounds(window);
    let target_w = match explicit_width {
        Some(width) => clamp_panel_width(width, requested_min_width),
        None => current_logical_width(window).clamp(min_w, max_w),
    };

    window
        .set_min_size(Some(Size::Logical(LogicalSize::new(min_w, min_h))))
        .map_err(|e| e.to_string())?;
    window
        .set_max_size(Some(Size::Logical(LogicalSize::new(max_w, max_h))))
        .map_err(|e| e.to_string())?;
    window
        .set_size(Size::Logical(LogicalSize::new(target_w, target_h)))
        .map_err(|e| e.to_string())?;

    if let Some(pos) = top_left {
        let target_phys_w = (target_w * scale).round() as i32;
        let final_x = match cur_phys_w {
            Some(cur_w) if keep_right_anchor && target_phys_w != cur_w => {
                compute_right_anchored_x(pos.x, cur_w, target_phys_w, mon_bounds)
            }
            _ => pos.x,
        };
        if final_x != pos.x || cfg!(target_os = "macos") {
            let _ = window.set_position(Position::Physical(PhysicalPosition::new(final_x, pos.y)));
        }
    }

    Ok(())
}

async fn run_on_main_result<F, T>(
    window: &tauri::WebviewWindow,
    drop_err: &'static str,
    f: F,
) -> Result<T, String>
where
    F: FnOnce(&tauri::WebviewWindow) -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    let win = window.clone();
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<T, String>>();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(f(&win));
        })
        .map_err(|e| e.to_string())?;
    rx.await.map_err(|_| drop_err.to_string())?
}

pub(crate) async fn apply_panel_window_bounds_on_main(
    window: tauri::WebviewWindow,
    panel: &Arc<Mutex<PanelGeometry>>,
    explicit_width: Option<f64>,
    keep_right_anchor: bool,
) -> Result<(), String> {
    let panel = panel.clone();
    run_on_main_result(
        &window,
        "Panel resize task dropped before completing on main thread",
        move |win| {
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
            apply_panel_window_bounds_sync(
                win,
                min_w,
                base_h,
                target_h,
                explicit_width,
                keep_right_anchor,
            )?;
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

pub(crate) async fn set_panel_mini_mode_impl(
    window: tauri::WebviewWindow,
    enabled: bool,
    mini_width: Option<f64>,
    panel: &Arc<Mutex<PanelGeometry>>,
) -> Result<bool, String> {
    let panel = panel.clone();
    run_on_main_result(
        &window,
        "Panel mini-mode task dropped before completing on main thread",
        move |win| {
            let top_left = win.outer_position().ok();
            let cur_phys_w = current_physical_width(win);
            let scale = win.scale_factor().unwrap_or(1.0);
            let mon_bounds = monitor_x_bounds(win);

            if enabled {
                let target_mini_w = {
                    let mut guard = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
                    if !guard.mini_mode {
                        let cur_w = current_logical_width(win);
                        guard.expanded_width = clamp_panel_width(cur_w, guard.min_width);
                    }
                    guard.mini_mode = true;
                    guard.target_height = guard.base_height;
                    if let Some(w) = mini_width {
                        guard.mini_width = clamp_mini_width(w);
                    }
                    guard.mini_width
                };

                let mini_h = panel
                    .lock()
                    .map_or(PANEL_MINI_HEIGHT, |g| g.base_height.max(PANEL_MINI_HEIGHT));

                win.set_always_on_top(true).map_err(|e| e.to_string())?;
                win.set_min_size(Some(Size::Logical(LogicalSize::new(
                    PANEL_MINI_MIN_WIDTH,
                    mini_h,
                ))))
                .map_err(|e| e.to_string())?;
                win.set_max_size(Some(Size::Logical(LogicalSize::new(
                    PANEL_MINI_MAX_WIDTH,
                    mini_h,
                ))))
                .map_err(|e| e.to_string())?;
                win.set_size(Size::Logical(LogicalSize::new(target_mini_w, mini_h)))
                    .map_err(|e| e.to_string())?;
                let _ = win.set_resizable(false);

                if let Some(pos) = top_left {
                    let target_phys_w = (target_mini_w * scale).round() as i32;
                    let final_x = match cur_phys_w {
                        Some(cur_w) => {
                            compute_right_anchored_x(pos.x, cur_w, target_phys_w, mon_bounds)
                        }
                        None => pos.x,
                    };
                    if final_x != pos.x || cfg!(target_os = "macos") {
                        let _ = win.set_position(Position::Physical(PhysicalPosition::new(
                            final_x, pos.y,
                        )));
                    }
                }

                Ok(true)
            } else {
                let (min_w, max_w, min_h, max_h, target_w, target_h) = {
                    let mut guard = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
                    guard.mini_mode = false;
                    let (min_w, max_w) = compute_panel_width_bounds(guard.min_width);
                    let (min_h, max_h) = compute_panel_height_bounds_for_base(guard.base_height);
                    let target_w = clamp_panel_width(guard.expanded_width, guard.min_width);
                    let target_h = clamp_panel_height(guard.base_height, guard.base_height);
                    guard.target_height = target_h;
                    (min_w, max_w, min_h, max_h, target_w, target_h)
                };

                win.set_always_on_top(false).map_err(|e| e.to_string())?;
                let _ = win.set_resizable(true);
                win.set_min_size(Some(Size::Logical(LogicalSize::new(min_w, min_h))))
                    .map_err(|e| e.to_string())?;
                win.set_max_size(Some(Size::Logical(LogicalSize::new(max_w, max_h))))
                    .map_err(|e| e.to_string())?;
                win.set_size(Size::Logical(LogicalSize::new(target_w, target_h)))
                    .map_err(|e| e.to_string())?;

                if let Some(pos) = top_left {
                    let target_phys_w = (target_w * scale).round() as i32;
                    let final_x = match cur_phys_w {
                        Some(cur_w) => {
                            compute_right_anchored_x(pos.x, cur_w, target_phys_w, mon_bounds)
                        }
                        None => match mon_bounds {
                            Some((mon_x, mon_w)) => {
                                clamp_expanded_x_to_monitor(pos.x, target_phys_w, mon_x, mon_w)
                            }
                            None => pos.x,
                        },
                    };
                    if final_x != pos.x || cfg!(target_os = "macos") {
                        let _ = win.set_position(Position::Physical(PhysicalPosition::new(
                            final_x, pos.y,
                        )));
                    }
                }

                Ok(false)
            }
        },
    )
    .await
}

pub(crate) async fn set_panel_mini_width_impl(
    window: tauri::WebviewWindow,
    width: f64,
    panel: &Arc<Mutex<PanelGeometry>>,
) -> Result<(), String> {
    let panel = panel.clone();
    run_on_main_result(
        &window,
        "Panel mini-width task dropped before completing on main thread",
        move |win| {
            let (is_mini, target_w, mini_h) = {
                let mut guard = panel.lock().map_err(|_| "PanelGeometry lock poisoned")?;
                if !guard.mini_mode {
                    return Ok(());
                }
                guard.mini_width = clamp_mini_width(width);
                (
                    true,
                    guard.mini_width,
                    guard.base_height.max(PANEL_MINI_HEIGHT),
                )
            };
            if !is_mini {
                return Ok(());
            }
            let top_left = win.outer_position().ok();
            let cur_phys_w = current_physical_width(win);
            let scale = win.scale_factor().unwrap_or(1.0);
            let mon_bounds = monitor_x_bounds(win);

            win.set_size(Size::Logical(LogicalSize::new(target_w, mini_h)))
                .map_err(|e| e.to_string())?;

            if let Some(pos) = top_left {
                let target_phys_w = (target_w * scale).round() as i32;
                let final_x = match cur_phys_w {
                    Some(cur_w) => {
                        compute_right_anchored_x(pos.x, cur_w, target_phys_w, mon_bounds)
                    }
                    None => pos.x,
                };
                if final_x != pos.x || cfg!(target_os = "macos") {
                    let _ =
                        win.set_position(Position::Physical(PhysicalPosition::new(final_x, pos.y)));
                }
            }
            Ok(())
        },
    )
    .await
}

pub(crate) async fn set_panel_height_impl(
    window: tauri::WebviewWindow,
    height: f64,
    width: Option<f64>,
    base_height: Option<f64>,
    panel: &Arc<Mutex<PanelGeometry>>,
) -> Result<(), String> {
    if let Ok(mut guard) = panel.lock() {
        if let Some(bh) = base_height.filter(|v| v.is_finite()) {
            guard.base_height = guard.base_height.max(bh.max(PANEL_COLLAPSED_HEIGHT).ceil());
        }
        guard.target_height = clamp_panel_height(height, guard.base_height);
    }
    let explicit_width = width.filter(|w| w.is_finite());
    apply_panel_window_bounds_on_main(window, panel, explicit_width, true).await
}

pub(crate) async fn sync_panel_min_width_impl(
    window: tauri::WebviewWindow,
    min_width: f64,
    panel: &Arc<Mutex<PanelGeometry>>,
) -> Result<(), String> {
    if let Ok(mut guard) = panel.lock() {
        guard.min_width = min_width;
    }
    apply_panel_window_bounds_on_main(window, panel, None, true).await
}

pub(crate) async fn set_panel_width_impl(
    window: tauri::WebviewWindow,
    width: f64,
    panel: &Arc<Mutex<PanelGeometry>>,
) -> Result<(), String> {
    apply_panel_window_bounds_on_main(window, panel, Some(width), false).await
}

pub(crate) async fn begin_panel_move_impl(
    window: tauri::WebviewWindow,
    panel: &Arc<Mutex<PanelGeometry>>,
) -> Result<(), String> {
    let panel = panel.clone();
    run_on_main_result(
        &window,
        "Panel move init dropped before completing on main thread",
        move |win| match win.outer_position() {
            Ok(pos) => {
                if let Ok(mut guard) = panel.lock() {
                    guard.drag_origin = Some(pos);
                }
                Ok(())
            }
            Err(e) => Err(e.to_string()),
        },
    )
    .await
}

pub(crate) async fn move_panel_by_impl(
    window: tauri::WebviewWindow,
    dx: f64,
    dy: f64,
    panel: &Arc<Mutex<PanelGeometry>>,
) -> Result<(), String> {
    if !dx.is_finite() || !dy.is_finite() {
        return Ok(());
    }
    let panel = panel.clone();
    run_on_main_result(
        &window,
        "Panel move dropped before completing on main thread",
        move |win| {
            let origin = panel.lock().ok().and_then(|g| g.drag_origin).or_else(|| {
                let pos = win.outer_position().ok()?;
                if let Ok(mut guard) = panel.lock() {
                    guard.drag_origin = Some(pos);
                }
                Some(pos)
            });
            let Some(origin) = origin else {
                return Ok(());
            };
            let scale = win.scale_factor().unwrap_or(1.0);
            let target = PhysicalPosition::new(
                origin.x.saturating_add((dx * scale).round() as i32),
                origin.y.saturating_add((dy * scale).round() as i32),
            );
            win.set_position(Position::Physical(target))
                .map_err(|e| e.to_string())
        },
    )
    .await
}

pub(crate) fn end_panel_move_impl(panel: &Arc<Mutex<PanelGeometry>>) {
    if let Ok(mut guard) = panel.lock() {
        guard.drag_origin = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compute_panel_width_bounds() {
        assert_eq!(compute_panel_width_bounds(400.0), (520.0, 860.0));
        assert_eq!(compute_panel_width_bounds(600.2), (601.0, 860.0));
        assert_eq!(compute_panel_width_bounds(920.0), (920.0, 920.0));
        assert_eq!(compute_panel_width_bounds(f64::NAN), (520.0, 860.0));
        let (min_h, max_h) = compute_panel_height_bounds_for_base(PANEL_COLLAPSED_HEIGHT);
        assert_eq!((min_h, max_h), (56.0, PANEL_MAX_HEIGHT));
        assert!(min_h < max_h);
    }

    #[test]
    fn test_clamp_panel_width() {
        assert_eq!(clamp_panel_width(480.0, 520.0), 520.0);
        assert_eq!(clamp_panel_width(640.4, 520.0), 640.0);
        assert_eq!(clamp_panel_width(640.6, 520.0), 641.0);
        assert_eq!(clamp_panel_width(999.0, 520.0), 860.0);
        assert_eq!(clamp_panel_width(600.0, 620.0), 620.0);
        assert_eq!(clamp_panel_width(f64::NAN, 540.0), 540.0);
    }

    #[test]
    fn test_clamp_mini_width_and_monitor_x() {
        assert_eq!(clamp_mini_width(90.0), PANEL_MINI_MIN_WIDTH);
        assert_eq!(clamp_mini_width(214.2), 215.0);
        assert_eq!(clamp_mini_width(500.0), PANEL_MINI_MAX_WIDTH);
        assert_eq!(clamp_mini_width(f64::NAN), PANEL_MINI_DEFAULT_WIDTH);

        // Inside monitor -> stays anchored at top-left
        assert_eq!(clamp_expanded_x_to_monitor(200, 580, 0, 1920), 200);
        // Near right edge -> clamps left so right edge aligns with monitor right edge
        assert_eq!(clamp_expanded_x_to_monitor(1650, 580, 0, 1920), 1340);
        // Secondary monitor on left (-1920..0)
        assert_eq!(clamp_expanded_x_to_monitor(-200, 580, -1920, 1920), -580);
        assert_eq!(clamp_expanded_x_to_monitor(-2000, 580, -1920, 1920), -1920);

        // Right-edge anchoring: collapse -> keep right edge (1000 + 580 = 1580 -> 1360 + 220)
        assert_eq!(
            compute_right_anchored_x(1000, 580, 220, Some((0, 1920))),
            1360
        );
        // Right-edge anchoring: expand back -> exact round-trip (1360 + 220 = 1580 -> 1000 + 580)
        assert_eq!(
            compute_right_anchored_x(1360, 220, 580, Some((0, 1920))),
            1000
        );
        // Right-edge anchoring: dynamic mini-width update keeps right edge fixed
        assert_eq!(
            compute_right_anchored_x(1360, 220, 250, Some((0, 1920))),
            1330
        );
        // Right-edge anchoring: mini pill near left edge clamps to monitor left edge on expand
        assert_eq!(compute_right_anchored_x(40, 220, 580, Some((0, 1920))), 0);
        // Secondary monitor on left (-1920..0)
        assert_eq!(
            compute_right_anchored_x(-700, 580, 220, Some((-1920, 1920))),
            -340
        );
        assert_eq!(
            compute_right_anchored_x(-1880, 220, 580, Some((-1920, 1920))),
            -1920
        );
    }

    #[test]
    fn test_clamp_panel_height() {
        assert_eq!(clamp_panel_height(32.0, 56.0), 56.0);
        assert_eq!(clamp_panel_height(108.2, 56.0), 109.0);
        assert_eq!(clamp_panel_height(500.0, 56.0), 500.0);
        assert_eq!(clamp_panel_height(1500.0, 56.0), PANEL_MAX_HEIGHT);
        assert_eq!(clamp_panel_height(f64::NAN, 56.0), 56.0);
        assert_eq!(clamp_panel_height(32.0, 62.0), 62.0);
        assert_eq!(
            compute_panel_height_bounds_for_base(40.0),
            (56.0, PANEL_MAX_HEIGHT)
        );
        assert_eq!(
            compute_panel_height_bounds_for_base(61.2),
            (62.0, PANEL_MAX_HEIGHT)
        );
        assert_eq!(clamp_panel_height_with_max(800.0, 56.0, 765.0), 765.0);
        assert_eq!(clamp_panel_height_with_max(540.4, 56.0, 765.0), 541.0);
    }
}
