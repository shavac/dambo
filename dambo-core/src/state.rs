use crate::db;
use crate::model::{RoomInfoSnapshot, now_unix_ms};
use anyhow::{Context, Result, anyhow};
use pekv::redb::Database;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tokio::sync::watch;

pub const MAX_ROOM_HISTORY: usize = 20;
const MAX_WINDOW_BOUNDS: usize = 256;

pub fn normalize_locale(raw: &str) -> Option<&'static str> {
    let [a, b, ..] = raw.trim().as_bytes() else {
        return None;
    };
    match [a.to_ascii_lowercase(), b.to_ascii_lowercase()] {
        [b'z', b'h'] => Some("zh-CN"),
        [b'j', b'a'] => Some("ja"),
        [b'e', b'n'] => Some("en"),
        _ => None,
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct RoomHistoryEntry {
    pub room_id: u64,
    pub uname: String,
    pub title: String,
    pub last_used_at: u64,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl WindowBounds {
    pub fn is_valid(self) -> bool {
        self.width > 0 && self.height > 0 && self.width <= 16_384 && self.height <= 16_384
    }
}

pub fn window_bounds_key(window_key: &str, scope: &str) -> String {
    let s = scope.trim();
    if s.is_empty() {
        window_key.trim().to_string()
    } else {
        format!("{}@{s}", window_key.trim())
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct AppPersistedState {
    pub current_room_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locale: Option<String>,
    pub room_history: Vec<RoomHistoryEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub record_raw: Option<bool>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub window_bounds: BTreeMap<String, WindowBounds>,
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    pub disabled_plugins: BTreeSet<String>,
    /// Last-used quick action per role (`display` | `input` | `control` -> `overlay` | `copy` | `web`).
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub role_last_action: BTreeMap<String, String>,
}

pub struct StateStore {
    db: Arc<Database>,
    write_lock: Mutex<()>,
    state_tx: watch::Sender<AppPersistedState>,
}

fn non_empty_trim(s: &str) -> Option<&str> {
    let t = s.trim();
    (!t.is_empty()).then_some(t)
}

impl StateStore {
    pub fn open<P: AsRef<Path>>(db_path: P) -> Result<Self> {
        Ok(Self::from_db(db::open_database(db_path.as_ref())?))
    }

    pub fn from_db(db: Arc<Database>) -> Self {
        let state = match db::read_meta(&db, db::KEY_APP_STATE) {
            Ok(Some(bytes)) => serde_json::from_slice::<AppPersistedState>(&bytes)
                .inspect_err(|e| {
                    log::warn!("Failed to parse app_state from redb ({e}); using defaults")
                })
                .map(Self::sanitize_state)
                .unwrap_or_default(),
            Ok(None) => AppPersistedState::default(),
            Err(e) => {
                log::warn!("Failed to read app_state from redb ({e}); using defaults");
                AppPersistedState::default()
            }
        };
        let (state_tx, _) = watch::channel(state);
        Self {
            db,
            write_lock: Mutex::new(()),
            state_tx,
        }
    }

    fn sanitize_state(mut state: AppPersistedState) -> AppPersistedState {
        state.locale = state
            .locale
            .and_then(|r| normalize_locale(&r).map(str::to_string));
        state.current_room_id = state.current_room_id.filter(|&id| id > 0);
        let mut seen = HashSet::new();
        state.room_history = state
            .room_history
            .into_iter()
            .filter(|e| e.room_id > 0 && seen.insert(e.room_id))
            .take(MAX_ROOM_HISTORY)
            .map(|mut e| {
                e.uname = e.uname.trim().into();
                e.title = e.title.trim().into();
                e
            })
            .collect();
        state
            .window_bounds
            .retain(|k, b| !k.trim().is_empty() && b.is_valid());
        while state.window_bounds.len() > MAX_WINDOW_BOUNDS {
            state.window_bounds.pop_first();
        }
        state.disabled_plugins = state
            .disabled_plugins
            .into_iter()
            .filter_map(|n| non_empty_trim(&n).map(str::to_string))
            .filter(|n| n != "canvas")
            .collect();
        state.role_last_action.retain(|k, v| {
            matches!(k.as_str(), "display" | "input" | "control")
                && matches!(v.as_str(), "overlay" | "copy" | "web")
        });
        state
    }

    pub fn snapshot(&self) -> AppPersistedState {
        self.state_tx.borrow().clone()
    }
    pub fn subscribe(&self) -> watch::Receiver<AppPersistedState> {
        self.state_tx.subscribe()
    }
    pub fn current_room_id(&self) -> Option<u64> {
        self.state_tx.borrow().current_room_id
    }
    pub fn locale(&self) -> Option<String> {
        self.state_tx.borrow().locale.clone()
    }
    pub fn room_history(&self) -> Vec<RoomHistoryEntry> {
        self.state_tx.borrow().room_history.clone()
    }
    pub fn record_raw(&self) -> Option<bool> {
        self.state_tx.borrow().record_raw
    }
    pub fn disabled_plugins(&self) -> BTreeSet<String> {
        self.state_tx.borrow().disabled_plugins.clone()
    }
    pub fn is_plugin_disabled(&self, name: &str) -> bool {
        non_empty_trim(name).is_some_and(|k| self.state_tx.borrow().disabled_plugins.contains(k))
    }
    pub fn role_last_actions(&self) -> BTreeMap<String, String> {
        self.state_tx.borrow().role_last_action.clone()
    }

    pub fn set_role_last_action(
        &self,
        role: &str,
        action: &str,
    ) -> Result<BTreeMap<String, String>> {
        let r = role.trim().to_ascii_lowercase();
        let a = action.trim().to_ascii_lowercase();
        if !matches!(r.as_str(), "display" | "input" | "control") {
            return Err(anyhow!("Invalid role '{role}'"));
        }
        if !matches!(a.as_str(), "overlay" | "copy" | "web") {
            return Err(anyhow!("Invalid action '{action}'"));
        }
        Ok(self
            .update_and_persist(|s| {
                s.role_last_action.insert(r, a);
            })?
            .role_last_action)
    }

    pub fn get_window_bounds(&self, window_key: &str, scope: &str) -> Option<WindowBounds> {
        let key = non_empty_trim(window_key)?;
        let g = self.state_tx.borrow();
        g.window_bounds
            .get(&window_bounds_key(key, scope))
            .or_else(|| {
                (!scope.trim().is_empty())
                    .then(|| g.window_bounds.get(&window_bounds_key(key, "")))
                    .flatten()
            })
            .copied()
            .filter(|b| b.is_valid())
    }

    pub fn set_window_bounds(
        &self,
        window_key: &str,
        scope: &str,
        bounds: WindowBounds,
    ) -> Result<()> {
        let Some(key) = non_empty_trim(window_key).filter(|_| bounds.is_valid()) else {
            return Ok(());
        };
        let (sk, fk) = (window_bounds_key(key, scope), window_bounds_key(key, ""));
        let _guard = self.write_lock.lock().expect("StateStore poisoned");
        let mut next = self.snapshot();
        if next.window_bounds.get(&sk) == Some(&bounds)
            && next.window_bounds.get(&fk) == Some(&bounds)
        {
            return Ok(());
        }
        next.window_bounds.insert(sk, bounds);
        next.window_bounds.insert(fk, bounds);
        while next.window_bounds.len() > MAX_WINDOW_BOUNDS {
            next.window_bounds.pop_first();
        }
        self.write_state(&next)?;
        self.state_tx.send_if_modified(|s| {
            s.window_bounds = next.window_bounds;
            false
        });
        Ok(())
    }

    pub fn set_current_room(&self, room_id: Option<u64>) -> Result<AppPersistedState> {
        let norm = room_id.filter(|&id| id > 0);
        self.update_and_persist(|s| {
            s.current_room_id = norm;
            if let Some(id) = norm {
                Self::upsert_history(&mut s.room_history, id, "", "");
            }
        })
    }

    pub fn record_room_visit(
        &self,
        room_id: u64,
        uname: &str,
        title: &str,
    ) -> Result<AppPersistedState> {
        if room_id == 0 {
            return Ok(self.snapshot());
        }
        self.update_and_persist(|s| {
            Self::upsert_history(&mut s.room_history, room_id, uname, title)
        })
    }

    pub fn record_room_info(&self, info: &RoomInfoSnapshot) -> Result<AppPersistedState> {
        if info.room_id == 0 {
            return Ok(self.snapshot());
        }
        self.update_and_persist(|s| {
            let (mut fb_u, mut fb_t) = (String::new(), String::new());
            if info.short_id > 0 && info.short_id != info.room_id {
                if s.current_room_id == Some(info.short_id) {
                    s.current_room_id = Some(info.room_id);
                }
                if let Some(pos) = s
                    .room_history
                    .iter()
                    .position(|e| e.room_id == info.short_id)
                {
                    let removed = s.room_history.remove(pos);
                    (fb_u, fb_t) = (removed.uname, removed.title);
                }
            }
            let uname = non_empty_trim(&info.uname).unwrap_or(&fb_u);
            let title = non_empty_trim(&info.title).unwrap_or(&fb_t);
            Self::upsert_history(&mut s.room_history, info.room_id, uname, title);
        })
    }

    pub fn remove_history_room(&self, room_id: u64) -> Result<Vec<RoomHistoryEntry>> {
        Ok(self
            .update_and_persist(|s| s.room_history.retain(|e| e.room_id != room_id))?
            .room_history)
    }

    pub fn set_locale(&self, locale: Option<String>) -> Result<AppPersistedState> {
        let normalized = locale
            .as_deref()
            .and_then(non_empty_trim)
            .map(|raw| {
                normalize_locale(raw)
                    .map(str::to_string)
                    .ok_or_else(|| anyhow!("Unsupported UI locale: '{raw}'"))
            })
            .transpose()?;
        self.update_and_persist(|s| s.locale = normalized)
    }

    pub fn set_record_raw(&self, record_raw: Option<bool>) -> Result<AppPersistedState> {
        self.update_and_persist(|s| s.record_raw = record_raw)
    }

    pub fn set_plugin_disabled(&self, name: &str, disabled: bool) -> Result<AppPersistedState> {
        let Some(key) = non_empty_trim(name) else {
            return Err(anyhow!("Plugin name cannot be empty"));
        };
        if disabled && key == "canvas" {
            return Err(anyhow!("Builtin plugin 'canvas' cannot be disabled"));
        }
        self.update_and_persist(|s| {
            if disabled {
                s.disabled_plugins.insert(key.to_string());
            } else {
                s.disabled_plugins.remove(key);
            }
        })
    }

    fn upsert_history(history: &mut Vec<RoomHistoryEntry>, room_id: u64, uname: &str, title: &str) {
        let mut entry = history
            .iter()
            .position(|e| e.room_id == room_id)
            .map(|pos| history.remove(pos))
            .unwrap_or(RoomHistoryEntry {
                room_id,
                ..Default::default()
            });
        if let Some(u) = non_empty_trim(uname) {
            entry.uname = u.into();
        }
        if let Some(t) = non_empty_trim(title) {
            entry.title = t.into();
        }
        entry.last_used_at = now_unix_ms() / 1000;
        history.insert(0, entry);
        history.truncate(MAX_ROOM_HISTORY);
    }

    fn write_state(&self, next: &AppPersistedState) -> Result<()> {
        let bytes = serde_json::to_vec(next).context("Failed to serialize AppPersistedState")?;
        db::write_meta(&self.db, db::KEY_APP_STATE, &bytes)
            .context("Failed to persist app_state to redb")
    }

    fn update_and_persist<F: FnOnce(&mut AppPersistedState)>(
        &self,
        mutator: F,
    ) -> Result<AppPersistedState> {
        let _guard = self.write_lock.lock().expect("StateStore poisoned");
        let mut next = self.snapshot();
        mutator(&mut next);
        self.write_state(&next)?;
        self.state_tx.send_replace(next.clone());
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{TempDirGuard, sample_room_info};

    #[test]
    fn test_state_store_persistence_history_and_bounds() {
        let dir = TempDirGuard::new("state_all");
        let db_path = dir.join("dambo.redb");
        let store = StateStore::open(&db_path).unwrap();

        assert_eq!(normalize_locale("zh_TW.UTF-8"), Some("zh-CN"));
        assert_eq!(normalize_locale("ja-JP"), Some("ja"));
        assert_eq!(normalize_locale("fr-FR"), None);
        assert!(store.set_locale(Some("fr-FR".into())).is_err());
        assert_eq!(
            store
                .set_locale(Some("ja_JP".into()))
                .unwrap()
                .locale
                .as_deref(),
            Some("ja")
        );

        for id in 1..=25u64 {
            store
                .record_room_visit(id, &format!("u{id}"), &format!("t{id}"))
                .unwrap();
        }
        assert_eq!(
            (store.room_history().len(), store.room_history()[0].room_id),
            (MAX_ROOM_HISTORY, 25)
        );

        store.set_current_room(Some(512)).unwrap();
        let mut info = sample_room_info(21452505, "主播", 1, Some(1763280000));
        info.short_id = 512;
        let after = store.record_room_info(&info).unwrap();
        assert_eq!(after.current_room_id, Some(21452505));
        assert!(after.room_history.iter().all(|e| e.room_id != 512));

        let rx = store.subscribe();
        let b1 = WindowBounds {
            x: 10,
            y: 20,
            width: 400,
            height: 600,
        };
        store
            .set_window_bounds("plugin:stats:display", "default", b1)
            .unwrap();
        assert!(!rx.has_changed().unwrap());
        assert_eq!(
            store.get_window_bounds("plugin:stats:display", "default"),
            Some(b1)
        );
        assert_eq!(
            store.get_window_bounds("plugin:stats:display", "night"),
            Some(b1)
        );
        assert!(store.set_plugin_disabled("canvas", true).is_err());
        store.set_plugin_disabled("guest-radar", true).unwrap();
        assert!(store.is_plugin_disabled("guest-radar"));
        store.set_role_last_action("display", "overlay").unwrap();
        assert_eq!(
            store.role_last_actions().get("display").map(String::as_str),
            Some("overlay")
        );
        drop(store);

        let reopened = StateStore::open(&db_path).unwrap();
        assert_eq!(reopened.locale().as_deref(), Some("ja"));
        assert_eq!(
            reopened.get_window_bounds("plugin:stats:display", "default"),
            Some(b1)
        );
        assert!(reopened.is_plugin_disabled("guest-radar"));
        assert_eq!(
            reopened
                .role_last_actions()
                .get("display")
                .map(String::as_str),
            Some("overlay")
        );
    }
}
