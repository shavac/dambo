//! One handle per gesture. Never call a window API with a drag or registry lock held.
use crate::window_bounds::{compute_drag_pos, valid_scale};
use std::sync::{Arc, Mutex};
use tauri::{PhysicalPosition, Position, WebviewWindow};

type Origin = (PhysicalPosition<i32>, f64);
type Delta = (f64, f64);

#[derive(Debug, Default)]
struct Gesture {
    origin: Option<Origin>,
    pending: Option<Delta>,
    finished: bool,
}

impl Gesture {
    // Deltas are relative to pointer-down. Only the latest one needs dispatch.
    fn queue(&mut self, dx: f64, dy: f64) -> bool {
        !self.finished
            && dx.is_finite()
            && dy.is_finite()
            && self.pending.replace((dx, dy)).is_none()
    }

    fn finish(&mut self, dx: Option<f64>, dy: Option<f64>) -> Option<Delta> {
        if self.finished {
            return None;
        }
        self.finished = true;
        dx.zip(dy)
            .filter(|(x, y)| x.is_finite() && y.is_finite())
            .or(self.pending.take())
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct WindowDrag(Arc<Mutex<Gesture>>);

impl WindowDrag {
    pub fn capture(&self, win: &WebviewWindow) {
        let drag = Arc::downgrade(&self.0);
        let window = win.clone();
        let _ = win.run_on_main_thread(move || {
            if let Some(state) = drag.upgrade()
                && let Some(origin) = read_origin(&window)
                && let Ok(mut gesture) = state.lock()
                && !gesture.finished
            {
                gesture.origin.get_or_insert(origin);
            }
        });
    }

    pub fn move_by(&self, win: &WebviewWindow, dx: f64, dy: f64) {
        if !self.0.lock().is_ok_and(|mut state| state.queue(dx, dy)) {
            return;
        }
        let drag = Arc::downgrade(&self.0);
        let window = win.clone();
        if win
            .run_on_main_thread(move || {
                let Some(state) = drag.upgrade() else {
                    return;
                };
                let Some((delta, origin)) = state
                    .lock()
                    .ok()
                    .and_then(|mut g| Some((g.pending.take()?, g.origin)))
                else {
                    return;
                };
                let Some(origin) = origin.or_else(|| read_origin(&window)) else {
                    return;
                };
                if let Ok(mut g) = state.lock() {
                    if g.finished {
                        return;
                    }
                    g.origin.get_or_insert(origin);
                }
                apply(&window, origin, delta);
            })
            .is_err()
            && let Ok(mut state) = self.0.lock()
        {
            state.pending = None;
        }
    }

    // Called on the UI thread immediately before the caller persists the bounds.
    pub fn finish(self, win: &WebviewWindow, dx: Option<f64>, dy: Option<f64>) {
        let Some((delta, origin)) = self
            .0
            .lock()
            .ok()
            .and_then(|mut g| Some((g.finish(dx, dy)?, g.origin)))
        else {
            return;
        };
        if let Some(origin) = origin.or_else(|| read_origin(win)) {
            apply(win, origin, delta);
        }
    }
}

fn read_origin(win: &WebviewWindow) -> Option<Origin> {
    Some((
        win.outer_position().ok()?,
        valid_scale(win.scale_factor().unwrap_or(1.0), 1.0),
    ))
}

fn apply(win: &WebviewWindow, (origin, scale): Origin, (dx, dy): Delta) {
    let _ = win.set_position(Position::Physical(compute_drag_pos(origin, scale, dx, dy)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_coalesce_and_final_delta_clears_pending_motion() {
        let mut g = Gesture::default();
        assert!(!g.queue(f64::NAN, 0.0));
        assert!(g.queue(2.0, 1.0));
        assert!(!g.queue(3.0, 4.0));
        assert_eq!(g.pending.take(), Some((3.0, 4.0)));
        assert!(g.queue(5.0, 6.0));
        assert_eq!(g.finish(Some(8.0), Some(9.0)), Some((8.0, 9.0)));
        assert!(g.pending.is_none());
        assert!(!g.queue(1.0, 1.0));
        assert_eq!(g.finish(Some(0.0), Some(0.0)), None);
    }

    #[test]
    fn quick_release_uses_pending_delta_and_old_callbacks_cannot_access_new_drag() {
        let drag = WindowDrag::default();
        let callback = Arc::downgrade(&drag.0);
        {
            let mut g = drag.0.lock().unwrap();
            assert!(g.queue(2.0, 3.0));
            assert_eq!(g.finish(Some(f64::INFINITY), Some(1.0)), Some((2.0, 3.0)));
        }
        drop(drag);
        let next = WindowDrag::default();
        assert!(callback.upgrade().is_none());
        assert!(next.0.lock().unwrap().pending.is_none());
    }
}
