use crate::db::{
    APP_META_TABLE, KEY_APP_STATE, KEY_SCENES_PRESETS_SEEDED, SCENE_CONFIGS_TABLE, SCENES_TABLE,
};
use crate::model::now_unix_ms;
use crate::scene::{SceneRecord, default_scene_color};
use crate::state::AppPersistedState;
use anyhow::{Context, Result};
use pekv::redb::{Database, ReadableTable};

/// Default active scene ID on fresh database initialization (`"host"` / 「后台」).
pub const DEFAULT_INITIAL_SCENE_ID: u32 = 1;

/// Preset scenes seeded once into `SCENES_TABLE` on fresh database initialization:
/// `(scene_id, display_name, slug_and_preset_key)`.
pub const INITIAL_SCENE_PRESETS: &[(u32, &str, &str)] = &[
    (1, "后台", "host"),
    (2, "杂谈", "chat"),
    (3, "游戏", "game"),
    (4, "歌回", "sing"),
    (5, "鉴赏", "watch"),
];

/// Bundled plugins disabled by default on fresh database initialization.
/// All other bundled plugins (`background`, `transparent-danmu`, `clean-overlay-danmu`,
/// `danmu-sender`, `guest-radar`, `qr-code`) and builtin `canvas` start enabled.
pub const DEFAULT_DISABLED_PLUGINS: &[&str] = &[
    "activity-feed",
    "gift-guard-hub",
    "live-stats",
    "scoreboard",
    "us-stock-hud",
];

/// Build the initial `AppPersistedState` written to `APP_META_TABLE[KEY_APP_STATE]`
/// when initializing a brand-new database.
pub fn initial_app_state() -> AppPersistedState {
    AppPersistedState {
        active_scene: DEFAULT_INITIAL_SCENE_ID,
        disabled_plugins: DEFAULT_DISABLED_PLUGINS
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
        ..Default::default()
    }
}

/// Build the initial preset `SceneRecord` list written to `SCENES_TABLE`
/// when initializing a brand-new database.
pub fn initial_scene_presets(now_secs: u64) -> Vec<SceneRecord> {
    INITIAL_SCENE_PRESETS
        .iter()
        .map(|&(id, name, key)| SceneRecord {
            id,
            name: name.into(),
            description: String::new(),
            slug: Some(key.into()),
            is_builtin: false,
            preset_key: Some(key.into()),
            color: Some(default_scene_color(id, Some(key))),
            visible: true,
            created_at: now_secs,
            updated_at: now_secs,
        })
        .collect()
}

/// Ensure all host redb tables exist and seed initial non-module records once
/// inside a single atomic write transaction.
pub fn initialize_database(db: &Database) -> Result<()> {
    let txn = db.begin_write()?;
    {
        let mut meta_tbl = txn.open_table(APP_META_TABLE)?;
        let mut scenes_tbl = txn.open_table(SCENES_TABLE)?;
        let _ = txn.open_table(SCENE_CONFIGS_TABLE)?;

        if meta_tbl.get(KEY_SCENES_PRESETS_SEEDED)?.is_none() {
            if scenes_tbl.iter()?.next().is_none() {
                let now_secs = now_unix_ms() / 1000;
                for preset in initial_scene_presets(now_secs) {
                    let bytes = serde_json::to_vec(&preset)
                        .context("Failed to serialize initial preset SceneRecord")?;
                    scenes_tbl.insert(preset.id, bytes.as_slice())?;
                }
            }
            meta_tbl.insert(KEY_SCENES_PRESETS_SEEDED, b"1".as_slice())?;
        }

        if meta_tbl.get(KEY_APP_STATE)?.is_none() {
            let state = initial_app_state();
            let bytes = serde_json::to_vec(&state)
                .context("Failed to serialize initial AppPersistedState")?;
            meta_tbl.insert(KEY_APP_STATE, bytes.as_slice())?;
        }
    }
    txn.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::scene::SceneStore;
    use crate::state::StateStore;
    use crate::test_util::TempDirGuard;

    #[test]
    fn test_initialize_database_seeds_once_and_preserves_user_changes() {
        let dir = TempDirGuard::new("db_init");
        let db_path = dir.join("dambo.redb");

        let db = db::open_database(&db_path).unwrap();
        let scenes = SceneStore::from_db(db.clone());
        let state = StateStore::from_db(db.clone());

        assert_eq!(scenes.list().len(), INITIAL_SCENE_PRESETS.len());
        assert_eq!(state.active_scene(), DEFAULT_INITIAL_SCENE_ID);
        for name in DEFAULT_DISABLED_PLUGINS {
            assert!(
                state.is_plugin_disabled(name),
                "{name} should start disabled"
            );
        }
        assert!(!state.is_plugin_disabled("guest-radar"));

        // Re-enable all plugins and delete all preset scenes; reopening must not re-seed them.
        for name in DEFAULT_DISABLED_PLUGINS {
            state.set_plugin_disabled(name, false).unwrap();
        }
        for &(id, _, _) in INITIAL_SCENE_PRESETS {
            scenes.delete_scene_cascade(id).unwrap();
        }
        drop(scenes);
        drop(state);
        drop(db);

        let reopened_db = db::open_database(&db_path).unwrap();
        let reopened_scenes = SceneStore::from_db(reopened_db.clone());
        let reopened_state = StateStore::from_db(reopened_db);
        assert!(reopened_scenes.list().is_empty());
        assert!(reopened_state.disabled_plugins().is_empty());
    }
}
