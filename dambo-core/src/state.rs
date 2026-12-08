use crate::db;
use crate::model::RoomInfoSnapshot;
use anyhow::{Context, Result, anyhow};
use redb::Database;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::watch;

pub const MAX_ROOM_HISTORY: usize = 20;

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Normalizes an arbitrary locale tag (e.g. `zh_CN.UTF-8`, `ja-JP`, `en_US`) into
/// one of the supported host locales (`"zh-CN"`, `"ja"`, `"en"`), or returns `None`.
pub fn normalize_locale(raw: &str) -> Option<&'static str> {
    let trimmed = raw.trim().as_bytes();
    if trimmed.len() < 2 {
        return None;
    }
    match [
        trimmed[0].to_ascii_lowercase(),
        trimmed[1].to_ascii_lowercase(),
    ] {
        [b'z', b'h'] => Some("zh-CN"),
        [b'j', b'a'] => Some("ja"),
        [b'e', b'n'] => Some("en"),
        _ => None,
    }
}

/// Entry stored in `redb` representing a recently connected room.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct RoomHistoryEntry {
    pub room_id: u64,
    #[serde(default)]
    pub uname: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub last_used_at: u64,
}

/// Persisted physical window geometry (`x`, `y`, `width`, `height`) for Desktop windows.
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

/// Build the canonical storage key `"{window_key}@{scene_id}"` for per-scene window bounds.
pub fn window_bounds_key(window_key: &str, scene_id: u32) -> String {
    format!("{}@{}", window_key.trim(), scene_id)
}

/// Runtime state persisted separately from the strictly read-only `etc/config.toml`.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct AppPersistedState {
    #[serde(default)]
    pub current_room_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locale: Option<String>,
    #[serde(default)]
    pub room_history: Vec<RoomHistoryEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub record_raw: Option<bool>,
    #[serde(default)]
    pub active_scene: u32,
    /// Per-window × per-scene persisted Desktop bounds (`"{window_key}@{scene_id}"`, with `@0` fallback).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub window_bounds: BTreeMap<String, WindowBounds>,
}

/// Thread-safe, fault-tolerant, ACID `redb` persistence store for runtime host state.
pub struct StateStore {
    db: Arc<Database>,
    write_lock: Mutex<()>,
    state_tx: watch::Sender<AppPersistedState>,
}

fn non_empty_trim(s: &str) -> Option<&str> {
    let trimmed = s.trim();
    (!trimmed.is_empty()).then_some(trimmed)
}

fn try_migrate_legacy_state(db: &Database, legacy_path: &Path) -> Option<AppPersistedState> {
    db::migrate_legacy_json(
        db,
        legacy_path,
        db::KEY_APP_STATE,
        db::KEY_APP_STATE_MIGRATED,
        "state.json",
        |path| {
            let raw = fs::read_to_string(path)
                .map_err(|e| {
                    log::warn!(
                        "Failed to read legacy state file {:?} ({}); falling back to default runtime state",
                        path,
                        e
                    );
                })
                .ok()?;
            let parsed = serde_json::from_str::<AppPersistedState>(&raw)
                .map_err(|e| {
                    log::warn!(
                        "Failed to parse legacy state file {:?} ({}); falling back to default runtime state",
                        path,
                        e
                    );
                })
                .ok()?;
            Some(StateStore::sanitize_state(
                parsed,
                &path.display().to_string(),
            ))
        },
    )
}

impl StateStore {
    /// Open a dedicated `redb` database at `db_path` (with optional legacy `state.json` migration).
    pub fn open<P: AsRef<Path>>(db_path: P, legacy_state_path: Option<&Path>) -> Result<Self> {
        let db = db::open_database(db_path.as_ref())?;
        Ok(Self::from_db(db, legacy_state_path))
    }

    /// Initialize [`StateStore`] backed by a shared `redb::Database`, performing a one-time
    /// migration from `legacy_state_path` if `redb` has no persisted state yet and has not migrated before.
    pub fn from_db(db: Arc<Database>, legacy_state_path: Option<&Path>) -> Self {
        let state = match db::read_meta(&db, db::KEY_APP_STATE) {
            Ok(Some(bytes)) => serde_json::from_slice::<AppPersistedState>(&bytes)
                .map(|parsed| Self::sanitize_state(parsed, "redb:app_state"))
                .map_err(|e| {
                    log::warn!(
                        "Failed to parse app_state JSON from redb ({}); falling back to default runtime state",
                        e
                    );
                })
                .unwrap_or_default(),
            Err(e) => {
                log::warn!(
                    "Failed to read app_state from redb ({}); falling back to default runtime state",
                    e
                );
                AppPersistedState::default()
            }
            Ok(None) => legacy_state_path
                .and_then(|p| try_migrate_legacy_state(&db, p))
                .unwrap_or_default(),
        };

        let (state_tx, _) = watch::channel(state);
        Self {
            db,
            write_lock: Mutex::new(()),
            state_tx,
        }
    }

    fn sanitize_state(mut state: AppPersistedState, source: &str) -> AppPersistedState {
        state.locale = state
            .locale
            .filter(|raw| !raw.trim().is_empty())
            .and_then(|raw| {
                normalize_locale(&raw).map(str::to_string).or_else(|| {
                    log::warn!(
                        "Unsupported persisted locale {:?} in {}; resetting to auto (None)",
                        raw,
                        source
                    );
                    None
                })
            });
        state.current_room_id = state.current_room_id.filter(|&id| id > 0);

        let mut seen = HashSet::new();
        state.room_history = state
            .room_history
            .into_iter()
            .filter(|e| e.room_id > 0 && seen.insert(e.room_id))
            .take(MAX_ROOM_HISTORY)
            .map(|mut e| {
                e.uname = e.uname.trim().to_string();
                e.title = e.title.trim().to_string();
                e
            })
            .collect();
        state
            .window_bounds
            .retain(|k, b| !k.trim().is_empty() && b.is_valid());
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

    pub fn active_scene(&self) -> u32 {
        self.state_tx.borrow().active_scene
    }

    /// Look up saved bounds for `(window_key, scene_id)`, falling back to `(window_key, 0)` (default/general).
    pub fn get_window_bounds(&self, window_key: &str, scene_id: u32) -> Option<WindowBounds> {
        let key = window_key.trim();
        if key.is_empty() {
            return None;
        }
        let guard = self.state_tx.borrow();
        guard
            .window_bounds
            .get(&window_bounds_key(key, scene_id))
            .or_else(|| {
                (scene_id != 0)
                    .then(|| guard.window_bounds.get(&window_bounds_key(key, 0)))
                    .flatten()
            })
            .copied()
            .filter(|b| b.is_valid())
    }

    /// Persist bounds for `(window_key, scene_id)` and refresh the per-window `@0` general fallback
    /// without firing redundant `state_tx` change notifications.
    pub fn set_window_bounds(
        &self,
        window_key: &str,
        scene_id: u32,
        bounds: WindowBounds,
    ) -> Result<()> {
        let key = window_key.trim();
        if key.is_empty() || !bounds.is_valid() {
            return Ok(());
        }
        let _guard = self
            .write_lock
            .lock()
            .expect("StateStore write_lock poisoned");
        let scene_k = window_bounds_key(key, scene_id);
        let fallback_k = window_bounds_key(key, 0);
        let mut next = self.snapshot();
        if next.window_bounds.get(&scene_k) == Some(&bounds)
            && next.window_bounds.get(&fallback_k) == Some(&bounds)
        {
            return Ok(());
        }
        next.window_bounds.insert(scene_k.clone(), bounds);
        next.window_bounds.insert(fallback_k.clone(), bounds);
        let bytes = serde_json::to_vec(&next).context("Failed to serialize AppPersistedState")?;
        db::write_meta(&self.db, db::KEY_APP_STATE, &bytes)
            .context("Failed to persist window_bounds to redb")?;
        self.state_tx.send_if_modified(|s| {
            s.window_bounds.insert(scene_k, bounds);
            s.window_bounds.insert(fallback_k, bounds);
            false
        });
        Ok(())
    }

    /// Persist active room ID (and move it to top of `room_history` when connected).
    pub fn set_current_room(&self, room_id: Option<u64>) -> Result<AppPersistedState> {
        let normalized = room_id.filter(|&id| id > 0);
        self.update_and_persist(|state| {
            state.current_room_id = normalized;
            if let Some(id) = normalized {
                Self::upsert_history_entry(&mut state.room_history, id, "", "", now_unix_secs());
            }
        })
    }

    /// Deduplicate, update metadata, promote to top of `room_history` (cap 20), and persist.
    pub fn record_room_visit(
        &self,
        room_id: u64,
        uname: &str,
        title: &str,
    ) -> Result<AppPersistedState> {
        if room_id == 0 {
            return Ok(self.snapshot());
        }
        self.update_and_persist(|state| {
            Self::upsert_history_entry(
                &mut state.room_history,
                room_id,
                uname,
                title,
                now_unix_secs(),
            );
        })
    }

    /// Update `room_history` and reconcile any short room ID alias upon fetching `RoomInfoSnapshot`.
    pub fn record_room_info(&self, info: &RoomInfoSnapshot) -> Result<AppPersistedState> {
        if info.room_id == 0 {
            return Ok(self.snapshot());
        }
        self.update_and_persist(|state| {
            let mut fallback_uname = String::new();
            let mut fallback_title = String::new();
            if info.short_id > 0 && info.short_id != info.room_id {
                if state.current_room_id == Some(info.short_id) {
                    state.current_room_id = Some(info.room_id);
                }
                if let Some(pos) = state
                    .room_history
                    .iter()
                    .position(|entry| entry.room_id == info.short_id)
                {
                    let removed = state.room_history.remove(pos);
                    fallback_uname = removed.uname;
                    fallback_title = removed.title;
                }
            }
            let uname = non_empty_trim(&info.uname).unwrap_or(&fallback_uname);
            let title = non_empty_trim(&info.title).unwrap_or(&fallback_title);
            Self::upsert_history_entry(
                &mut state.room_history,
                info.room_id,
                uname,
                title,
                now_unix_secs(),
            );
        })
    }

    /// Remove a room from `room_history`, persist, and return the updated list.
    pub fn remove_history_room(&self, room_id: u64) -> Result<Vec<RoomHistoryEntry>> {
        let next = self.update_and_persist(|state| {
            state.room_history.retain(|entry| entry.room_id != room_id);
        })?;
        Ok(next.room_history)
    }

    /// Validate and atomically persist the active host UI locale (`None` resets to system auto).
    pub fn set_locale(&self, locale: Option<String>) -> Result<AppPersistedState> {
        let normalized = match locale {
            Some(ref raw) if !raw.trim().is_empty() => {
                let norm = normalize_locale(raw)
                    .ok_or_else(|| anyhow!("Unsupported UI locale: '{}'", raw))?;
                Some(norm.to_string())
            }
            _ => None,
        };
        self.update_and_persist(|state| {
            state.locale = normalized;
        })
    }

    /// Atomically persist the runtime `record_raw` toggle override.
    pub fn set_record_raw(&self, record_raw: Option<bool>) -> Result<AppPersistedState> {
        self.update_and_persist(|state| {
            state.record_raw = record_raw;
        })
    }

    /// Atomically persist the currently active Scene ID (`0` = built-in `default`).
    pub fn set_active_scene(&self, scene_id: u32) -> Result<AppPersistedState> {
        self.update_and_persist(|state| {
            state.active_scene = scene_id;
        })
    }

    fn upsert_history_entry(
        history: &mut Vec<RoomHistoryEntry>,
        room_id: u64,
        uname: &str,
        title: &str,
        timestamp_secs: u64,
    ) {
        let mut entry = if let Some(pos) = history.iter().position(|e| e.room_id == room_id) {
            history.remove(pos)
        } else {
            RoomHistoryEntry {
                room_id,
                uname: String::new(),
                title: String::new(),
                last_used_at: 0,
            }
        };

        if let Some(clean_uname) = non_empty_trim(uname) {
            entry.uname = clean_uname.to_string();
        }
        if let Some(clean_title) = non_empty_trim(title) {
            entry.title = clean_title.to_string();
        }
        entry.last_used_at = timestamp_secs;

        history.insert(0, entry);
        history.truncate(MAX_ROOM_HISTORY);
    }

    fn update_and_persist<F>(&self, mutator: F) -> Result<AppPersistedState>
    where
        F: FnOnce(&mut AppPersistedState),
    {
        let _guard = self
            .write_lock
            .lock()
            .expect("StateStore write_lock poisoned");
        let mut next = self.snapshot();
        mutator(&mut next);
        let bytes = serde_json::to_vec(&next).context("Failed to serialize AppPersistedState")?;
        db::write_meta(&self.db, db::KEY_APP_STATE, &bytes)
            .context("Failed to persist app_state to redb")?;
        self.state_tx.send_replace(next.clone());
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{TempDirGuard, sample_room_info};
    use std::path::PathBuf;

    fn temp_state_paths(tag: &str) -> (TempDirGuard, PathBuf, PathBuf) {
        let dir = TempDirGuard::new(&format!("state_{tag}"));
        let var = dir.join("var");
        (dir, var.join("dambo.redb"), var.join("state.json"))
    }

    #[test]
    fn test_state_store_missing_file_and_corrupt_json_fallback() {
        let (_dir, db_path, legacy_path) = temp_state_paths("missing_corrupt");

        let store = StateStore::open(&db_path, Some(&legacy_path)).unwrap();
        assert!(db_path.exists() && !legacy_path.exists());
        assert_eq!(store.snapshot(), AppPersistedState::default());
        drop(store);

        let corrupt_db = db_path.parent().unwrap().join("corrupt.redb");
        fs::write(&legacy_path, "{ not valid json !!!").unwrap();
        let corrupt = StateStore::open(&corrupt_db, Some(&legacy_path)).unwrap();
        assert!(corrupt.snapshot() == AppPersistedState::default() && legacy_path.exists());
        drop(corrupt);

        let migrate_db = db_path.parent().unwrap().join("migrated.redb");
        let raw = r#"{"current_room_id":0,"theme":"default","locale":"fr-FR","room_history":[{"room_id":0,"uname":"invalid"},{"room_id":101,"uname":"主播A","title":"第一"},{"room_id":101,"uname":"重复","title":"旧"}]}"#;
        fs::write(&legacy_path, raw).unwrap();
        let sanitized = StateStore::open(&migrate_db, Some(&legacy_path)).unwrap();
        let s = sanitized.snapshot();
        assert!(s.current_room_id.is_none() && s.locale.is_none() && s.room_history.len() == 1);
        assert!(s.room_history[0].room_id == 101 && s.room_history[0].uname == "主播A");
        assert!(!legacy_path.exists());
        drop(sanitized);
        assert_eq!(
            StateStore::open(&migrate_db, Some(&legacy_path))
                .unwrap()
                .snapshot(),
            s
        );
    }

    #[test]
    fn test_normalize_locale_and_set_locale_persistence() {
        for (raw, expected) in [
            ("zh-CN", Some("zh-CN")),
            ("zh_TW.UTF-8", Some("zh-CN")),
            ("ZH", Some("zh-CN")),
            ("ja_JP", Some("ja")),
            ("ja-JP", Some("ja")),
            ("en-US", Some("en")),
            ("fr-FR", None),
            ("   ", None),
            ("", None),
            ("中文", None),
        ] {
            assert_eq!(normalize_locale(raw), expected, "locale={raw:?}");
        }

        let (_dir, db_path, _) = temp_state_paths("locale_persist");
        let store = StateStore::open(&db_path, None).unwrap();
        assert!(store.set_locale(Some("fr-FR".into())).is_err());
        assert_eq!(
            store
                .set_locale(Some("ja_JP".into()))
                .unwrap()
                .locale
                .as_deref(),
            Some("ja")
        );
        store.set_record_raw(Some(true)).unwrap();
        drop(store);

        let rel = StateStore::open(&db_path, None).unwrap();
        assert!(rel.locale().as_deref() == Some("ja") && rel.record_raw() == Some(true));
        assert_eq!(rel.set_locale(None).unwrap().locale, None);
    }

    #[test]
    fn test_state_store_room_history_dedup_reorder_and_cap_20() {
        let (_dir, db_path, _) = temp_state_paths("history_cap");
        let store = StateStore::open(&db_path, None).unwrap();
        for id in 1..=25u64 {
            store
                .record_room_visit(id, &format!("主播{id}"), &format!("标题{id}"))
                .unwrap();
        }
        let hist = store.room_history();
        assert!(hist.len() == MAX_ROOM_HISTORY && hist[0].room_id == 25 && hist[19].room_id == 6);

        store.record_room_visit(10, "", "新标题10").unwrap();
        let h2 = store.room_history();
        assert!(h2.len() == MAX_ROOM_HISTORY && h2[0].room_id == 10);
        assert!(h2[0].uname == "主播10" && h2[0].title == "新标题10");
        assert_eq!(h2.iter().filter(|e| e.room_id == 10).count(), 1);

        store.set_current_room(Some(512)).unwrap();
        let mut info = sample_room_info(21452505, "大主播", 1, Some(1763280000));
        info.short_id = 512;
        info.title = "歌回中".into();
        let after = store.record_room_info(&info).unwrap();
        assert!(
            after.current_room_id == Some(21452505)
                && after.room_history.iter().all(|e| e.room_id != 512)
        );
        let top = &after.room_history[0];
        assert!(top.room_id == 21452505 && top.uname == "大主播" && top.title == "歌回中");

        store.remove_history_room(25).unwrap();
        drop(store);
        assert!(
            StateStore::open(&db_path, None)
                .unwrap()
                .room_history()
                .iter()
                .all(|e| e.room_id != 25)
        );
    }

    #[test]
    fn test_window_bounds_per_scene_persistence_and_fallback() {
        let dir = TempDirGuard::new("window_bounds");
        let db_path = dir.join("dambo.redb");
        let store = StateStore::open(&db_path, None).unwrap();
        let rx = store.subscribe();

        let b1 = WindowBounds {
            x: 120,
            y: 80,
            width: 500,
            height: 760,
        };
        let b2 = WindowBounds {
            x: 900,
            y: 40,
            width: 420,
            height: 600,
        };
        store.set_window_bounds("plugin:live-stats", 1, b1).unwrap();
        // Should not trigger spurious watch notifications
        assert!(!rx.has_changed().unwrap());
        // Scene 1 returns exact bounds; Scene 3 falls back to latest general `@0`
        assert_eq!(store.get_window_bounds("plugin:live-stats", 1), Some(b1));
        assert_eq!(store.get_window_bounds("plugin:live-stats", 3), Some(b1));

        store.set_window_bounds("plugin:live-stats", 2, b2).unwrap();
        assert_eq!(store.get_window_bounds("plugin:live-stats", 1), Some(b1));
        assert_eq!(store.get_window_bounds("plugin:live-stats", 2), Some(b2));
        assert_eq!(store.get_window_bounds("plugin:live-stats", 5), Some(b2));
        drop(store);

        let reopened = StateStore::open(&db_path, None).unwrap();
        assert_eq!(reopened.get_window_bounds("plugin:live-stats", 1), Some(b1));
        assert_eq!(reopened.get_window_bounds("plugin:live-stats", 2), Some(b2));
        assert_eq!(reopened.get_window_bounds("plugin:live-stats", 4), Some(b2));
    }
}
