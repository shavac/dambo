use tauri::AppHandle;

pub(crate) const OVERLAY_TOP_HOTZONE_HEIGHT: f64 = 46.0;
const OVERLAY_RESIZE_BORDER_PX: f64 = 16.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct OverlayHotzoneHit {
    pub(crate) in_hotzone: bool,
    pub(crate) in_top_bar: bool,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct OverlayBounds {
    pub(crate) outer_x: i32,
    pub(crate) outer_y: i32,
    pub(crate) inner_w: u32,
    pub(crate) inner_h: u32,
    pub(crate) scale: f64,
}

pub(super) fn is_linux_wayland_session() -> bool {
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

fn valid_scale(s: f64, fallback: f64) -> f64 {
    if s > 0.0 && s.is_finite() {
        s
    } else {
        fallback
    }
}

pub(crate) fn compute_overlay_local_logical_point(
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

pub(crate) fn evaluate_overlay_hotzone(lx: f64, ly: f64, w: f64, h: f64) -> OverlayHotzoneHit {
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

pub(super) fn cursor_overlay_hotzone(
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

pub(super) fn primary_cursor_scale(app: &AppHandle) -> f64 {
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
