use crate::db::{
    APP_META_TABLE, KEY_APP_STATE, KEY_CANVAS_PRESETS_SEEDED, PLUGIN_PRESET_CONFIGS_TABLE,
    PLUGIN_PRESETS_TABLE,
};
use crate::model::now_unix_ms;
use crate::preset::{CANVAS_INITIAL_PRESETS, PresetRecord};
use crate::state::AppPersistedState;
use anyhow::{Context, Result};
use pekv::redb::{Database, ReadableTable};
use pekv_web::{DataType, TypedEntry};
use serde_json::json;

pub const CANVAS_NAMEDOMAIN: &str = "canvas@1";

/// Bundled plugins disabled by default on fresh database initialization.
pub const DEFAULT_DISABLED_PLUGINS: &[&str] = &[
    "activity-feed",
    "gift-guard-hub",
    "live-stats",
    "scoreboard",
    "us-stock-hud",
];

pub fn initial_app_state() -> AppPersistedState {
    AppPersistedState {
        disabled_plugins: DEFAULT_DISABLED_PLUGINS
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
        ..Default::default()
    }
}

pub fn initial_canvas_presets(now_secs: u64) -> Vec<PresetRecord> {
    CANVAS_INITIAL_PRESETS
        .iter()
        .map(|&(name, label)| PresetRecord {
            name: name.into(),
            label: label.into(),
            description: String::new(),
            created_at: now_secs,
            updated_at: now_secs,
        })
        .collect()
}

pub fn initial_desktop_canvas_layout() -> serde_json::Value {
    json!({
        "resolution": { "width": 3840, "height": 2160 },
        "layers": [
            {
                "id": "desktop_guest_radar",
                "plugin_id": "guest-radar",
                "name": "访客雷达",
                "role": "display",
                "preset": "desktop",
                "x": 48,
                "y": 48,
                "width": 276,
                "height": 220,
                "z_index": 1,
                "scale": 2,
                "opacity": 1,
                "visible": true,
                "locked": false
            },
            {
                "id": "desktop_gift_log",
                "plugin_id": "gift-log",
                "name": "礼物流水",
                "role": "display",
                "preset": "desktop",
                "x": 48,
                "y": 520,
                "width": 276,
                "height": 460,
                "z_index": 2,
                "scale": 2,
                "opacity": 1,
                "visible": true,
                "locked": false
            },
            {
                "id": "desktop_transparent_danmu",
                "plugin_id": "transparent-danmu",
                "name": "透明弹幕",
                "role": "display",
                "preset": "desktop",
                "x": 2952,
                "y": 672,
                "width": 420,
                "height": 720,
                "z_index": 3,
                "scale": 2,
                "opacity": 1,
                "visible": true,
                "locked": false
            }
        ]
    })
}

pub fn initialize_database(db: &Database) -> Result<()> {
    let txn = db.begin_write()?;
    {
        let mut meta_tbl = txn.open_table(APP_META_TABLE)?;
        let mut presets_tbl = txn.open_table(PLUGIN_PRESETS_TABLE)?;
        let mut configs_tbl = txn.open_table(PLUGIN_PRESET_CONFIGS_TABLE)?;

        if meta_tbl.get(KEY_CANVAS_PRESETS_SEEDED)?.is_none() {
            let has_canvas_presets = presets_tbl
                .iter()?
                .flatten()
                .any(|(k, _)| k.value().0 == CANVAS_NAMEDOMAIN);
            if !has_canvas_presets {
                let now_secs = now_unix_ms() / 1000;
                for preset in initial_canvas_presets(now_secs) {
                    let bytes = serde_json::to_vec(&preset)
                        .context("Failed to serialize initial canvas PresetRecord")?;
                    presets_tbl
                        .insert((CANVAS_NAMEDOMAIN, preset.name.as_str()), bytes.as_slice())?;
                }
                let desktop_layout = TypedEntry {
                    data_type: DataType::Struct,
                    value: initial_desktop_canvas_layout(),
                    meta: None,
                };
                let layout_bytes = serde_json::to_vec(&desktop_layout)
                    .context("Failed to serialize initial desktop canvas layout")?;
                configs_tbl.insert(
                    (CANVAS_NAMEDOMAIN, "desktop", "layout"),
                    layout_bytes.as_slice(),
                )?;
            }
            meta_tbl.insert(KEY_CANVAS_PRESETS_SEEDED, b"1".as_slice())?;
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
    use crate::preset::PresetStore;
    use crate::state::StateStore;
    use crate::test_util::TempDirGuard;

    #[test]
    fn test_initialize_database_seeds_once_and_preserves_user_changes() {
        let dir = TempDirGuard::new("db_init");
        let db_path = dir.join("dambo.redb");

        let db = db::open_database(&db_path).unwrap();
        let presets = PresetStore::from_db(db.clone());
        let state = StateStore::from_db(db.clone());

        assert_eq!(
            presets.list(CANVAS_NAMEDOMAIN).len(),
            CANVAS_INITIAL_PRESETS.len()
        );
        let desktop_ov = presets.get_overrides(CANVAS_NAMEDOMAIN, "desktop").unwrap();
        let desktop_layout = &desktop_ov.get("layout").expect("desktop layout").value;
        assert_eq!(desktop_layout["resolution"]["width"], 3840);
        assert_eq!(desktop_layout["resolution"]["height"], 2160);
        let desktop_layers = desktop_layout
            .get("layers")
            .and_then(|v| v.as_array())
            .expect("desktop scene should seed default layout layers");
        let layer_ids: Vec<&str> = desktop_layers
            .iter()
            .filter_map(|l| l.get("plugin_id").and_then(|v| v.as_str()))
            .collect();
        assert_eq!(
            layer_ids,
            vec!["guest-radar", "gift-log", "transparent-danmu"]
        );
        for name in DEFAULT_DISABLED_PLUGINS {
            assert!(
                state.is_plugin_disabled(name),
                "{name} should start disabled"
            );
        }
        assert!(!state.is_plugin_disabled("guest-radar"));

        for name in DEFAULT_DISABLED_PLUGINS {
            state.set_plugin_disabled(name, false).unwrap();
        }
        for &(pname, _) in CANVAS_INITIAL_PRESETS {
            presets.delete_cascade(CANVAS_NAMEDOMAIN, pname).unwrap();
        }
        drop(presets);
        drop(state);
        drop(db);

        let reopened_db = db::open_database(&db_path).unwrap();
        let reopened_presets = PresetStore::from_db(reopened_db.clone());
        let reopened_state = StateStore::from_db(reopened_db);
        assert!(reopened_presets.list(CANVAS_NAMEDOMAIN).is_empty());
        assert!(reopened_state.disabled_plugins().is_empty());
    }
}
