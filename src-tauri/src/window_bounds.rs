use crate::app_util::AppExt;
use dambo_core::{DamboRuntime, state::WindowBounds};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Monitor, PhysicalPosition, PhysicalSize, Position, Size, WebviewWindow};

const BOUNDS_SAVE_DEBOUNCE_MS: u64 = 300;
const MIN_OVERLAP: (i64, i64) = (80, 48);

pub(crate) fn valid_scale(s: f64, fallback: f64) -> f64 {
    if s > 0.0 && s.is_finite() {
        s
    } else {
        fallback
    }
}

pub(crate) fn compute_drag_pos(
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
        let (p, s) = (mon.position(), mon.size());
        (s.width > 0 && s.height > 0).then_some(Self {
            x: p.x,
            y: p.y,
            width: s.width,
            height: s.height,
        })
    }

    fn overlap_dims(self, b: WindowBounds) -> (i64, i64) {
        let ox = ((i64::from(self.x) + i64::from(self.width))
            .min(i64::from(b.x) + i64::from(b.width))
            - i64::from(self.x).max(i64::from(b.x)))
        .max(0);
        let oy = ((i64::from(self.y) + i64::from(self.height))
            .min(i64::from(b.y) + i64::from(b.height))
            - i64::from(self.y).max(i64::from(b.y)))
        .max(0);
        (ox, oy)
    }
}

fn clamp_dim(val: u32, min_v: u32, max_v: Option<u32>, def: u32, mon_limit: u32) -> u32 {
    let base = if val == 0 || val > 16_384 { def } else { val };
    let hi = max_v
        .map_or(mon_limit, |m| m.min(mon_limit))
        .max(min_v.min(mon_limit));
    base.clamp(min_v.min(hi), hi)
}

fn clamp_size(
    val: (u32, u32),
    min_s: (u32, u32),
    max_s: Option<(u32, u32)>,
    def: (u32, u32),
    limit: (u32, u32),
) -> (u32, u32) {
    (
        clamp_dim(val.0, min_s.0, max_s.map(|m| m.0), def.0, limit.0),
        clamp_dim(val.1, min_s.1, max_s.map(|m| m.1), def.1, limit.1),
    )
}

fn scale_pair(v: (f64, f64), scale: f64) -> (u32, u32) {
    ((v.0 * scale).round() as u32, (v.1 * scale).round() as u32)
}

pub(crate) fn sanitize_and_clamp_bounds(
    saved: WindowBounds,
    min_s: (u32, u32),
    max_s: Option<(u32, u32)>,
    def: (u32, u32),
    monitors: &[MonitorRect],
    primary: Option<MonitorRect>,
) -> WindowBounds {
    let Some(primary_mon) = primary.or_else(|| monitors.first().copied()) else {
        let (width, height) = clamp_size(
            (saved.width, saved.height),
            min_s,
            max_s,
            def,
            (16_384, 16_384),
        );
        return WindowBounds {
            x: saved.x.max(0),
            y: saved.y.max(0),
            width,
            height,
        };
    };
    let req_ox = MIN_OVERLAP.0.min((i64::from(saved.width) / 2).max(1));
    let req_oy = MIN_OVERLAP.1.min((i64::from(saved.height) / 2).max(1));
    let best = saved.is_valid().then(|| {
        monitors
            .iter()
            .copied()
            .filter_map(|m| {
                let (ox, oy) = m.overlap_dims(saved);
                (ox >= req_ox && oy >= req_oy && i64::from(saved.y) >= i64::from(m.y) - 12)
                    .then_some((ox * oy, m))
            })
            .max_by_key(|(area, _)| *area)
            .map(|(_, m)| m)
    });
    if let Some(Some(mon)) = best {
        let (w, h) = clamp_size(
            (saved.width, saved.height),
            min_s,
            max_s,
            def,
            (mon.width, mon.height),
        );
        let max_x = mon
            .x
            .saturating_add(mon.width.saturating_sub(w) as i32)
            .max(mon.x);
        let max_y = mon
            .y
            .saturating_add(mon.height.saturating_sub(h) as i32)
            .max(mon.y);
        return WindowBounds {
            x: saved.x.clamp(mon.x, max_x),
            y: saved.y.clamp(mon.y, max_y),
            width: w,
            height: h,
        };
    }
    let (w, h) = clamp_size(
        def,
        min_s,
        max_s,
        def,
        (primary_mon.width, primary_mon.height),
    );
    WindowBounds {
        x: primary_mon
            .x
            .saturating_add((primary_mon.width.saturating_sub(w) / 2) as i32),
        y: primary_mon
            .y
            .saturating_add((primary_mon.height.saturating_sub(h) / 2) as i32),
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

#[derive(Clone, Default)]
pub(crate) struct BoundsDebouncer {
    gens: Arc<Mutex<HashMap<String, u64>>>,
}

impl BoundsDebouncer {
    fn bump(&self, key: &str) -> u64 {
        let mut g = self.gens.lock().expect("BoundsDebouncer mutex poisoned");
        let next = g.get(key).copied().unwrap_or(0).wrapping_add(1);
        g.insert(key.into(), next);
        next
    }

    pub(crate) fn remove_key(&self, key: &str) {
        if let Ok(mut g) = self.gens.lock() {
            g.remove(key);
        }
    }

    pub(crate) fn schedule_save(
        &self,
        rt: Arc<DamboRuntime>,
        key: String,
        scope: String,
        bounds: WindowBounds,
    ) {
        if !bounds.is_valid() {
            return;
        }
        let token = self.bump(&key);
        let gens = Arc::clone(&self.gens);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(BOUNDS_SAVE_DEBOUNCE_MS)).await;
            let latest = gens.lock().ok().is_some_and(|mut g| {
                if g.get(&key).copied() == Some(token) {
                    g.remove(&key);
                    true
                } else {
                    false
                }
            });
            if latest && let Err(e) = rt.state_store.set_window_bounds(&key, &scope, bounds) {
                log::warn!("Failed to persist window bounds for '{key}': {e:#}");
            }
        });
    }

    pub(crate) fn flush_save(
        &self,
        rt: &DamboRuntime,
        key: &str,
        scope: &str,
        bounds: WindowBounds,
    ) {
        if !bounds.is_valid() {
            return;
        }
        self.remove_key(key);
        if let Err(e) = rt.state_store.set_window_bounds(key, scope, bounds) {
            log::warn!("Failed to flush window bounds for '{key}': {e:#}");
        }
    }
}

pub(crate) fn overlay_bounds_key(plugin_name: &str, role: &str) -> String {
    format!("plugin:{plugin_name}:{role}")
}

pub(crate) trait BoundsWindow {
    fn raw_minimized(&self) -> bool;
    fn raw_outer_pos(&self) -> Option<PhysicalPosition<i32>>;
    fn raw_inner_size(&self) -> Option<PhysicalSize<u32>>;
}

macro_rules! impl_bounds_window {
    ($($t:ty),+) => {$(
        impl BoundsWindow for $t {
            fn raw_minimized(&self) -> bool { self.is_minimized().unwrap_or(false) }
            fn raw_outer_pos(&self) -> Option<PhysicalPosition<i32>> { self.outer_position().ok() }
            fn raw_inner_size(&self) -> Option<PhysicalSize<u32>> { self.inner_size().ok() }
        }
    )+};
}
impl_bounds_window!(tauri::Window, WebviewWindow);

pub(crate) fn capture_overlay_bounds(win: &impl BoundsWindow) -> Option<WindowBounds> {
    if win.raw_minimized() {
        return None;
    }
    let (pos, size) = (win.raw_outer_pos()?, win.raw_inner_size()?);
    let b = WindowBounds {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    };
    b.is_valid().then_some(b)
}

pub(crate) fn apply_bounds_to_webview(win: &WebviewWindow, b: WindowBounds) {
    let _ = win.set_size(Size::Physical(PhysicalSize::new(b.width, b.height)));
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(b.x, b.y)));
}

pub(crate) fn restore_overlay_bounds(
    app: &AppHandle,
    win: &WebviewWindow,
    rt: &DamboRuntime,
    bounds_key: &str,
    preset: &str,
    default_logical: (f64, f64),
    min_logical: (f64, f64),
) -> bool {
    let Some(saved) = rt.state_store.get_window_bounds(bounds_key, preset) else {
        return false;
    };
    let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
    let (monitors, primary) = collect_monitor_rects(app);
    let safe = sanitize_and_clamp_bounds(
        saved,
        scale_pair(min_logical, scale),
        None,
        scale_pair(default_logical, scale),
        &monitors,
        primary,
    );
    apply_bounds_to_webview(win, safe);
    true
}

pub(crate) fn restore_panel_bounds(app: &AppHandle, rt: &DamboRuntime) {
    let (Some(win), Some(saved)) = (
        app.main_win(),
        rt.state_store.get_window_bounds("main", "default"),
    ) else {
        return;
    };
    let scale = win.scale_factor().unwrap_or(1.0).max(0.5);
    let (min_w, max_w, base_h, is_mini) =
        app.try_ctx().map_or((520.0, 860.0, 56.0, false), |ctx| {
            ctx.panel
                .lock()
                .expect("PanelGeometry mutex poisoned")
                .bounds_snapshot()
        });
    let (monitors, primary) = collect_monitor_rects(app);
    let min_phys = scale_pair((min_w, base_h), scale);
    let safe = sanitize_and_clamp_bounds(
        saved,
        min_phys,
        Some(scale_pair(
            (max_w, crate::panel::PANEL_EXPANDED_HEIGHT),
            scale,
        )),
        scale_pair((580.0, base_h), scale),
        &monitors,
        primary,
    );
    if let Some(ctx) = app.try_ctx() {
        ctx.panel
            .lock()
            .expect("PanelGeometry mutex poisoned")
            .set_restored_expanded_width(f64::from(safe.width) / scale);
    }
    if is_mini {
        let cur = win.inner_size().unwrap_or(PhysicalSize::new(
            (220.0 * scale).round() as u32,
            min_phys.1,
        ));
        let mini = sanitize_and_clamp_bounds(
            WindowBounds {
                x: safe.x,
                y: safe.y,
                width: cur.width,
                height: cur.height,
            },
            (cur.width.min(150), cur.height.min(48)),
            None,
            (cur.width, cur.height),
            &monitors,
            primary,
        );
        let _ = win.set_position(Position::Physical(PhysicalPosition::new(mini.x, mini.y)));
    } else {
        let base_phys_h = (base_h * scale).round().max(1.0) as u32;
        if win.inner_size().map_or(base_phys_h, |s| s.height) > base_phys_h.saturating_add(4) {
            return;
        }
        apply_bounds_to_webview(
            &win,
            WindowBounds {
                x: safe.x,
                y: safe.y,
                width: safe.width,
                height: base_phys_h,
            },
        );
    }
}
