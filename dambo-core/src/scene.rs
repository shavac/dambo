use crate::db::{
    APP_META_TABLE, KEY_SCENES_PRESETS_SEEDED, PLUGIN_CONFIG_NAMESPACE, SCENE_CONFIGS_TABLE,
    SCENES_TABLE,
};
use crate::plugin::{PluginApiError, PluginRegistry};
use crate::plugin_hub::resolve_requester_display;
use pekv_web::{
    ConfigEntryView, DataMeta, DataType, TypedEntry, WebStateStore, WriteEntryInput, is_valid_key,
    schema::{
        infer_data_type, serialize_and_check_entry_size, validate_schema_definition,
        validate_value_against,
    },
};
use redb::{Database, ReadableTable, TableError};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::watch;

/// Built-in fallback Scene ID (`0` = `general`, omitted in generated URLs).
pub const DEFAULT_SCENE_ID: u32 = 0;

/// Built-in fallback Scene canonical name.
pub const DEFAULT_SCENE_NAME: &str = "general";

/// Internal self-topic used to push custom Scene config mutations over the existing SSE stream.
pub const SCENE_CONFIG_WATCH_TOPIC: &str = "dambo-scene-cfg";

/// Internal self-topic used to push global active Scene switches over the existing SSE stream.
pub const ACTIVE_SCENE_WATCH_TOPIC: &str = "dambo-active-scene";

/// Maximum character length allowed for a Scene display name.
pub const MAX_SCENE_NAME_CHARS: usize = 64;

/// Maximum character length allowed for a Scene description.
pub const MAX_SCENE_DESC_CHARS: usize = 256;

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Persisted Scene metadata record stored in `SCENES_TABLE`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneRecord {
    pub id: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub is_builtin: bool,
    /// Optional preset identifier (`"chat"`, `"game"`, `"singing"`, `"watch"`) used for dynamic localization
    /// until the user renames the scene.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset_key: Option<String>,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
}

impl SceneRecord {
    #[must_use]
    pub fn builtin_default() -> Self {
        Self {
            id: DEFAULT_SCENE_ID,
            name: DEFAULT_SCENE_NAME.to_string(),
            description: String::new(),
            is_builtin: true,
            preset_key: None,
            created_at: 0,
            updated_at: 0,
        }
    }

    /// Four editable/deletable starter scenes seeded once on first initialization.
    #[must_use]
    pub fn initial_presets(now: u64) -> Vec<Self> {
        vec![
            Self {
                id: 1,
                name: "杂谈".to_string(),
                description: String::new(),
                is_builtin: false,
                preset_key: Some("chat".to_string()),
                created_at: now,
                updated_at: now,
            },
            Self {
                id: 2,
                name: "游戏".to_string(),
                description: String::new(),
                is_builtin: false,
                preset_key: Some("game".to_string()),
                created_at: now,
                updated_at: now,
            },
            Self {
                id: 3,
                name: "歌回".to_string(),
                description: String::new(),
                is_builtin: false,
                preset_key: Some("singing".to_string()),
                created_at: now,
                updated_at: now,
            },
            Self {
                id: 4,
                name: "一起看".to_string(),
                description: String::new(),
                is_builtin: false,
                preset_key: Some("watch".to_string()),
                created_at: now,
                updated_at: now,
            },
        ]
    }
}

/// Summary of one plugin's independent config overrides and/or canvas references within a Scene.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScenePluginUsage {
    pub namedomain: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_name: Option<String>,
    pub name: String,
    pub installed: bool,
    pub override_count: usize,
    pub keys: Vec<String>,
    #[serde(default)]
    pub referenced_by_canvas: bool,
}

/// Rich Scene DTO returned by `GET /api/v1/scenes` and Tauri `get_scenes`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneSummaryDto {
    pub id: u32,
    pub name: String,
    pub description: String,
    pub is_builtin: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset_key: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub is_active: bool,
    pub plugin_count: usize,
    pub override_count: usize,
    pub plugins: Vec<ScenePluginUsage>,
}

/// Origin of a merged config entry value when evaluated under a Scene.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SceneConfigSource {
    PluginDefault,
    GeneralScene,
    SceneOverride,
}

/// Scene-aware merged config entry view (wire-compatible with `pekv_web::ConfigEntryView`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SceneConfigEntryView {
    #[serde(rename = "type")]
    pub data_type: DataType,
    pub value: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<DataMeta>,
    pub is_overridden: bool,
    pub source: SceneConfigSource,
}

/// Result of cascade-deleting a custom Scene.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeletedSceneResult {
    pub scene_id: u32,
    pub affected_namedomains: Vec<String>,
    pub deleted_entries: usize,
}

/// Parse a `?scene=...` query parameter into a numeric Scene ID.
///
/// - Absent / empty / `"0"` / `"general"` (case-insensitive) -> `Some(0)`
/// - Positive integer string -> `Some(id)`
/// - Unparseable / non-numeric -> `None`
#[must_use]
pub fn parse_scene_query(raw: Option<&str>) -> Option<u32> {
    let Some(s) = raw.map(str::trim) else {
        return Some(DEFAULT_SCENE_ID);
    };
    if s.is_empty() || s.eq_ignore_ascii_case(DEFAULT_SCENE_NAME) {
        return Some(DEFAULT_SCENE_ID);
    }
    s.parse::<u32>().ok()
}

/// Append `?scene=<id>` (or `&scene=<id>`) to `base` when `scene_id > 0`;
/// returns `base` unchanged for the built-in `general` Scene (`0`).
#[must_use]
pub fn append_scene_query(base: &str, scene_id: u32) -> String {
    if scene_id == DEFAULT_SCENE_ID {
        return base.to_string();
    }
    let (before_hash, hash_part) = match base.find('#') {
        Some(idx) => (&base[..idx], Some(&base[idx..])),
        None => (base, None),
    };
    let sep = if before_hash.contains('?') { '&' } else { '?' };
    match hash_part {
        Some(hash) => format!("{}{}scene={}{}", before_hash, sep, scene_id, hash),
        None => format!("{}{}scene={}", before_hash, sep, scene_id),
    }
}

/// Allocate the smallest available positive integer ID (`1, 2, 3, ...`).
#[must_use]
pub fn allocate_next_scene_id<'a>(existing_ids: impl IntoIterator<Item = &'a u32>) -> u32 {
    let used: BTreeSet<u32> = existing_ids.into_iter().copied().collect();
    (1u32..)
        .find(|candidate| !used.contains(candidate))
        .unwrap_or(u32::MAX)
}

/// Merge 3 layers (`plugin.json defaults` -> `default` Scene -> target Scene overrides).
#[must_use]
pub fn merge_config_for_scene(
    scene_id: u32,
    default_merged: BTreeMap<String, ConfigEntryView>,
    scene_overrides: BTreeMap<String, TypedEntry>,
) -> BTreeMap<String, SceneConfigEntryView> {
    let mut out = BTreeMap::new();

    for (key, base) in default_merged {
        let base_source = if base.is_overridden {
            SceneConfigSource::GeneralScene
        } else {
            SceneConfigSource::PluginDefault
        };
        out.insert(
            key,
            SceneConfigEntryView {
                data_type: base.data_type,
                value: base.value,
                meta: base.meta,
                is_overridden: scene_id == DEFAULT_SCENE_ID && base.is_overridden,
                source: base_source,
            },
        );
    }

    if scene_id > DEFAULT_SCENE_ID {
        for (key, ov) in scene_overrides {
            let merged_meta = ov
                .meta
                .or_else(|| out.get(&key).and_then(|existing| existing.meta.clone()));
            out.insert(
                key,
                SceneConfigEntryView {
                    data_type: ov.data_type,
                    value: ov.value,
                    meta: merged_meta,
                    is_overridden: true,
                    source: SceneConfigSource::SceneOverride,
                },
            );
        }
    }

    out
}

fn validate_scene_name(raw: &str) -> Result<String, PluginApiError> {
    let clean = raw.trim();
    if clean.is_empty() {
        return Err(PluginApiError::invalid_argument(
            "Scene name cannot be empty",
        ));
    }
    if clean.chars().count() > MAX_SCENE_NAME_CHARS {
        return Err(PluginApiError::invalid_argument(format!(
            "Scene name exceeds maximum {} characters",
            MAX_SCENE_NAME_CHARS
        )));
    }
    Ok(clean.to_string())
}

fn validate_scene_description(raw: &str) -> Result<String, PluginApiError> {
    let clean = raw.trim();
    if clean.chars().count() > MAX_SCENE_DESC_CHARS {
        return Err(PluginApiError::invalid_argument(format!(
            "Scene description exceeds maximum {} characters",
            MAX_SCENE_DESC_CHARS
        )));
    }
    Ok(clean.to_string())
}

fn validate_scene_entry(
    key: &str,
    input: WriteEntryInput,
    parsed_defaults: &BTreeMap<String, TypedEntry>,
) -> Result<(TypedEntry, Vec<u8>), PluginApiError> {
    if !is_valid_key(key) {
        return Err(PluginApiError::invalid_argument(format!(
            "Invalid config key '{}'",
            key
        )));
    }

    let entry = if let Some(def) = parsed_defaults.get(key) {
        if let Some(explicit_ty) = input.data_type
            && explicit_ty != def.data_type
        {
            return Err(PluginApiError::invalid_argument(format!(
                "Config key '{}' expects type {:?}, got {:?}",
                key, def.data_type, explicit_ty
            )));
        }
        validate_value_against(def.data_type, def.meta.as_ref(), &input.value, 0, key)?;
        TypedEntry {
            data_type: def.data_type,
            value: input.value,
            meta: def.meta.clone(),
        }
    } else {
        let data_type = match input.data_type {
            Some(dt) => dt,
            None => infer_data_type(&input.value)?,
        };
        validate_schema_definition(data_type, input.meta.as_ref(), 0)?;
        validate_value_against(data_type, input.meta.as_ref(), &input.value, 0, key)?;
        TypedEntry {
            data_type,
            value: input.value,
            meta: input.meta,
        }
    };

    let bytes = serialize_and_check_entry_size(&entry)?;
    Ok((entry, bytes))
}

fn scene_not_found_error(scene_id: u32) -> PluginApiError {
    PluginApiError::new(
        404u16,
        "SCENE_NOT_FOUND",
        format!("Scene #{} not found", scene_id),
    )
}

/// Thread-safe, ACID `redb`-backed store managing Scene definitions and per-Scene plugin config overrides.
pub struct SceneStore {
    db: Arc<Database>,
    write_lock: Mutex<()>,
    scenes_tx: watch::Sender<Vec<SceneRecord>>,
    config_rev_tx: watch::Sender<u64>,
}

impl SceneStore {
    /// Initialize [`SceneStore`] backed by a shared `redb::Database`, seeding the 4 editable
    /// starter scenes (`chat`, `game`, `singing`, `watch`) once on first initialization.
    pub fn from_db(db: Arc<Database>) -> Self {
        Self::seed_initial_presets_if_needed(&db);
        let initial = Self::load_all_scenes(&db);
        let (scenes_tx, _) = watch::channel(initial);
        let (config_rev_tx, _) = watch::channel(0u64);
        Self {
            db,
            write_lock: Mutex::new(()),
            scenes_tx,
            config_rev_tx,
        }
    }

    fn seed_initial_presets_if_needed(db: &Database) {
        let Ok(write_txn) = db.begin_write() else {
            return;
        };
        let seeded = write_txn
            .open_table(APP_META_TABLE)
            .ok()
            .is_some_and(|t| t.get(KEY_SCENES_PRESETS_SEEDED).ok().flatten().is_some());
        {
            let mut scenes_tbl = write_txn.open_table(SCENES_TABLE).ok();
            let _ = write_txn.open_table(SCENE_CONFIGS_TABLE);
            if !seeded {
                if let Some(ref mut tbl) = scenes_tbl
                    && tbl.iter().ok().is_none_or(|mut it| it.next().is_none())
                {
                    let now = now_unix_secs();
                    for preset in SceneRecord::initial_presets(now) {
                        if let Ok(bytes) = serde_json::to_vec(&preset) {
                            let _ = tbl.insert(preset.id, bytes.as_slice());
                        }
                    }
                }
                if let Ok(mut meta_tbl) = write_txn.open_table(APP_META_TABLE) {
                    let _ = meta_tbl.insert(KEY_SCENES_PRESETS_SEEDED, b"1".as_slice());
                }
            }
        }
        let _ = write_txn.commit();
    }

    fn load_all_scenes(db: &Database) -> Vec<SceneRecord> {
        let mut by_id: BTreeMap<u32, SceneRecord> = BTreeMap::new();
        by_id.insert(DEFAULT_SCENE_ID, SceneRecord::builtin_default());

        let Ok(read_txn) = db.begin_read() else {
            return by_id.into_values().collect();
        };
        let table = match read_txn.open_table(SCENES_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return by_id.into_values().collect(),
            Err(e) => {
                log::warn!("Failed to open scenes table: {}", e);
                return by_id.into_values().collect();
            }
        };

        if let Ok(iter) = table.iter() {
            for item in iter.flatten() {
                let id = item.0.value();
                if id == DEFAULT_SCENE_ID {
                    continue;
                }
                match serde_json::from_slice::<SceneRecord>(item.1.value()) {
                    Ok(mut rec) => {
                        rec.id = id;
                        rec.is_builtin = false;
                        by_id.insert(id, rec);
                    }
                    Err(e) => {
                        log::warn!("Skipping corrupt scene record #{}: {}", id, e);
                    }
                }
            }
        }

        by_id.into_values().collect()
    }

    pub fn list(&self) -> Vec<SceneRecord> {
        self.scenes_tx.borrow().clone()
    }

    pub fn subscribe(&self) -> watch::Receiver<Vec<SceneRecord>> {
        self.scenes_tx.subscribe()
    }

    pub fn subscribe_config_rev(&self) -> watch::Receiver<u64> {
        self.config_rev_tx.subscribe()
    }

    pub fn notify_config_changed(&self) {
        self.config_rev_tx.send_modify(|rev| {
            *rev = rev.wrapping_add(1);
        });
    }

    pub fn contains(&self, scene_id: u32) -> bool {
        self.scenes_tx.borrow().iter().any(|s| s.id == scene_id)
    }

    /// Resolve a requested Scene ID for read operations: falls back cleanly to `0` (`default`) if absent.
    pub fn resolve_effective_read_scene(&self, requested: Option<u32>) -> u32 {
        match requested {
            Some(id) if id > DEFAULT_SCENE_ID && self.contains(id) => id,
            _ => DEFAULT_SCENE_ID,
        }
    }

    /// Create a new custom Scene allocating the smallest available positive integer ID (`1, 2, ...`).
    pub fn create_scene(
        &self,
        name: &str,
        description: &str,
    ) -> Result<SceneRecord, PluginApiError> {
        let clean_name = validate_scene_name(name)?;
        self.create_scene_inner(Some(clean_name), description)
    }

    /// Create a new custom Scene; when `name` is empty/whitespace, automatically assigns `场景 <next_id>`.
    pub fn create_scene_with_optional_name(
        &self,
        name: &str,
        description: &str,
    ) -> Result<SceneRecord, PluginApiError> {
        let trimmed = name.trim();
        let explicit_name = if trimmed.is_empty() {
            None
        } else {
            Some(validate_scene_name(trimmed)?)
        };
        self.create_scene_inner(explicit_name, description)
    }

    fn create_scene_inner(
        &self,
        explicit_name: Option<String>,
        description: &str,
    ) -> Result<SceneRecord, PluginApiError> {
        let clean_desc = validate_scene_description(description)?;

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        let existing = self.list();
        let next_id = allocate_next_scene_id(existing.iter().map(|s| &s.id));
        let clean_name = explicit_name.unwrap_or_else(|| format!("场景 {}", next_id));
        let now = now_unix_secs();
        let record = SceneRecord {
            id: next_id,
            name: clean_name,
            description: clean_desc,
            is_builtin: false,
            preset_key: None,
            created_at: now,
            updated_at: now,
        };
        let bytes = serde_json::to_vec(&record)
            .map_err(|e| PluginApiError::internal(format!("Failed to serialize scene: {}", e)))?;

        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        {
            let mut table = write_txn
                .open_table(SCENES_TABLE)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
            table
                .insert(next_id, bytes.as_slice())
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
        }
        write_txn
            .commit()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;

        let mut next_list = existing;
        next_list.push(record.clone());
        next_list.sort_by_key(|s| s.id);
        self.scenes_tx.send_replace(next_list);

        Ok(record)
    }

    /// Update a custom Scene's display name and description (`general` Scene `id = 0` is read-only).
    pub fn update_scene(
        &self,
        scene_id: u32,
        name: &str,
        description: &str,
    ) -> Result<SceneRecord, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Err(PluginApiError::invalid_argument(
                "Built-in 'general' scene cannot be modified",
            ));
        }
        let clean_name = validate_scene_name(name)?;
        let clean_desc = validate_scene_description(description)?;

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        let mut next_list = self.list();
        let Some(existing) = next_list.iter_mut().find(|s| s.id == scene_id) else {
            return Err(scene_not_found_error(scene_id));
        };
        if existing.name != clean_name {
            existing.preset_key = None;
        }
        existing.name = clean_name;
        existing.description = clean_desc;
        existing.updated_at = now_unix_secs();
        let updated = existing.clone();

        let bytes = serde_json::to_vec(&updated)
            .map_err(|e| PluginApiError::internal(format!("Failed to serialize scene: {}", e)))?;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        {
            let mut table = write_txn
                .open_table(SCENES_TABLE)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
            table
                .insert(scene_id, bytes.as_slice())
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
        }
        write_txn
            .commit()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;

        self.scenes_tx.send_replace(next_list);
        Ok(updated)
    }

    /// Atomically delete a custom Scene and cascade-delete all plugin config overrides stored under it.
    pub fn delete_scene_cascade(
        &self,
        scene_id: u32,
    ) -> Result<DeletedSceneResult, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Err(PluginApiError::invalid_argument(
                "Built-in 'general' scene cannot be deleted",
            ));
        }

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        let mut next_list = self.list();
        let Some(pos) = next_list.iter().position(|s| s.id == scene_id) else {
            return Err(scene_not_found_error(scene_id));
        };

        let mut affected_domains = BTreeSet::new();
        let mut keys_to_remove: Vec<(u32, String, String)> = Vec::new();

        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        {
            let mut scenes_tbl = write_txn
                .open_table(SCENES_TABLE)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
            let _ = scenes_tbl
                .remove(scene_id)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;

            let mut cfg_tbl = write_txn
                .open_table(SCENE_CONFIGS_TABLE)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
            {
                let iter = cfg_tbl
                    .iter()
                    .map_err(|e| PluginApiError::internal(e.to_string()))?;
                for item in iter {
                    let (k, _) = item.map_err(|e| PluginApiError::internal(e.to_string()))?;
                    let (sid, domain, key) = k.value();
                    if sid == scene_id {
                        affected_domains.insert(domain.to_string());
                        keys_to_remove.push((sid, domain.to_string(), key.to_string()));
                    }
                }
            }
            for (sid, domain, key) in &keys_to_remove {
                let _ = cfg_tbl
                    .remove((*sid, domain.as_str(), key.as_str()))
                    .map_err(|e| PluginApiError::internal(e.to_string()))?;
            }
        }
        write_txn
            .commit()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;

        next_list.remove(pos);
        self.scenes_tx.send_replace(next_list);
        self.notify_config_changed();

        Ok(DeletedSceneResult {
            scene_id,
            affected_namedomains: affected_domains.into_iter().collect(),
            deleted_entries: keys_to_remove.len(),
        })
    }

    /// Read all sparse override entries for `(scene_id, namedomain)`.
    pub fn get_scene_overrides(
        &self,
        scene_id: u32,
        namedomain: &str,
    ) -> Result<BTreeMap<String, TypedEntry>, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Ok(BTreeMap::new());
        }
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        let table = match read_txn.open_table(SCENE_CONFIGS_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return Ok(BTreeMap::new()),
            Err(e) => return Err(PluginApiError::internal(e.to_string())),
        };

        let mut out = BTreeMap::new();
        let iter = table
            .iter()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        for item in iter {
            let (k, v) = item.map_err(|e| PluginApiError::internal(e.to_string()))?;
            let (sid, domain, key) = k.value();
            if sid == scene_id
                && domain == namedomain
                && let Ok(entry) = serde_json::from_slice::<TypedEntry>(v.value())
            {
                out.insert(key.to_string(), entry);
            }
        }
        Ok(out)
    }

    /// Write a single validated config override for a custom Scene (`scene_id > 0`).
    pub fn put_scene_entry(
        &self,
        scene_id: u32,
        namedomain: &str,
        key: &str,
        input: WriteEntryInput,
        parsed_defaults: &BTreeMap<String, TypedEntry>,
    ) -> Result<TypedEntry, PluginApiError> {
        let mut batch = BTreeMap::new();
        batch.insert(key.to_string(), input);
        let mut res = self.mset_scene_entries(scene_id, namedomain, batch, parsed_defaults)?;
        res.remove(key)
            .ok_or_else(|| PluginApiError::internal("Missing committed scene config entry"))
    }

    /// Atomically validate and write multiple config overrides for a custom Scene (`scene_id > 0`).
    pub fn mset_scene_entries(
        &self,
        scene_id: u32,
        namedomain: &str,
        entries: BTreeMap<String, WriteEntryInput>,
        parsed_defaults: &BTreeMap<String, TypedEntry>,
    ) -> Result<BTreeMap<String, TypedEntry>, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Err(PluginApiError::invalid_argument(
                "Default scene config writes must target persist/config",
            ));
        }

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        if !self.contains(scene_id) {
            return Err(scene_not_found_error(scene_id));
        }

        let mut validated: Vec<(String, TypedEntry, Vec<u8>)> = Vec::with_capacity(entries.len());
        for (key, input) in entries {
            let (entry, bytes) = validate_scene_entry(&key, input, parsed_defaults)?;
            validated.push((key, entry, bytes));
        }

        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        {
            let mut table = write_txn
                .open_table(SCENE_CONFIGS_TABLE)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
            for (key, _, bytes) in &validated {
                table
                    .insert((scene_id, namedomain, key.as_str()), bytes.as_slice())
                    .map_err(|e| PluginApiError::internal(e.to_string()))?;
            }
        }
        write_txn
            .commit()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;

        let mut out = BTreeMap::new();
        for (key, entry, _) in validated {
            out.insert(key, entry);
        }
        self.notify_config_changed();
        Ok(out)
    }

    /// Delete a single config override key in a custom Scene (`scene_id > 0`), falling back to `default`.
    pub fn delete_scene_entry(
        &self,
        scene_id: u32,
        namedomain: &str,
        key: &str,
    ) -> Result<bool, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Err(PluginApiError::invalid_argument(
                "Default scene config deletes must target persist/config",
            ));
        }
        if !is_valid_key(key) {
            return Err(PluginApiError::invalid_argument(format!(
                "Invalid config key '{}'",
                key
            )));
        }

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        if !self.contains(scene_id) {
            return Err(scene_not_found_error(scene_id));
        }

        let existed;
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        {
            let mut table = write_txn
                .open_table(SCENE_CONFIGS_TABLE)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
            existed = table
                .remove((scene_id, namedomain, key))
                .map_err(|e| PluginApiError::internal(e.to_string()))?
                .is_some();
        }
        write_txn
            .commit()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;

        if existed {
            self.notify_config_changed();
        }
        Ok(existed)
    }

    /// Clear all config overrides for one plugin in a custom Scene (`scene_id > 0`).
    pub fn clear_scene_plugin_config(
        &self,
        scene_id: u32,
        namedomain: &str,
    ) -> Result<usize, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Err(PluginApiError::invalid_argument(
                "Default scene config clear must target persist/config",
            ));
        }

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        if !self.contains(scene_id) {
            return Err(scene_not_found_error(scene_id));
        }

        let mut keys_to_remove: Vec<String> = Vec::new();
        let write_txn = self
            .db
            .begin_write()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        {
            let mut table = write_txn
                .open_table(SCENE_CONFIGS_TABLE)
                .map_err(|e| PluginApiError::internal(e.to_string()))?;
            {
                let iter = table
                    .iter()
                    .map_err(|e| PluginApiError::internal(e.to_string()))?;
                for item in iter {
                    let (k, _) = item.map_err(|e| PluginApiError::internal(e.to_string()))?;
                    let (sid, domain, key) = k.value();
                    if sid == scene_id && domain == namedomain {
                        keys_to_remove.push(key.to_string());
                    }
                }
            }
            for key in &keys_to_remove {
                let _ = table
                    .remove((scene_id, namedomain, key.as_str()))
                    .map_err(|e| PluginApiError::internal(e.to_string()))?;
            }
        }
        write_txn
            .commit()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;

        if !keys_to_remove.is_empty() {
            self.notify_config_changed();
        }
        Ok(keys_to_remove.len())
    }

    /// Extract unique non-`canvas` `plugin_id`s referenced by a `canvas` `layout` JSON value.
    fn extract_canvas_referenced_plugin_ids(layout_value: &serde_json::Value) -> BTreeSet<String> {
        let mut out = BTreeSet::new();
        let Some(layers) = layout_value.get("layers").and_then(|v| v.as_array()) else {
            return out;
        };
        for layer in layers {
            let Some(raw_pid) = layer.get("plugin_id").and_then(|v| v.as_str()) else {
                continue;
            };
            let pid = raw_pid.trim();
            if pid.is_empty() || pid.eq_ignore_ascii_case("canvas") {
                continue;
            }
            out.insert(pid.to_string());
        }
        out
    }

    /// Snapshot grouped custom Scene (`id > 0`) override keys AND `canvas` referenced plugin IDs
    /// in a single read transaction. `Scene 0` never computes canvas references.
    fn grouped_custom_scene_data(
        &self,
        plugins: &PluginRegistry,
    ) -> Result<CustomSceneSnapshot, PluginApiError> {
        let read_txn = self
            .db
            .begin_read()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        let table = match read_txn.open_table(SCENE_CONFIGS_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return Ok(CustomSceneSnapshot::default()),
            Err(e) => return Err(PluginApiError::internal(e.to_string())),
        };

        let canvas_namedomain = plugins
            .get("canvas")
            .or_else(|| plugins.resolve_target(None, "canvas"))
            .map(|p| p.namedomain);

        let mut snapshot = CustomSceneSnapshot::default();
        let iter = table
            .iter()
            .map_err(|e| PluginApiError::internal(e.to_string()))?;
        for item in iter {
            let (k, v) = item.map_err(|e| PluginApiError::internal(e.to_string()))?;
            let (sid, domain, key) = k.value();
            if sid == DEFAULT_SCENE_ID {
                continue;
            }
            snapshot
                .override_keys
                .entry(sid)
                .or_default()
                .entry(domain.to_string())
                .or_default()
                .push(key.to_string());

            let is_canvas_domain = match canvas_namedomain.as_deref() {
                Some(expected) => domain == expected,
                None => domain.starts_with("canvas@"),
            };
            if is_canvas_domain
                && key == "layout"
                && let Ok(entry) = serde_json::from_slice::<TypedEntry>(v.value())
            {
                let ref_ids = Self::extract_canvas_referenced_plugin_ids(&entry.value);
                if !ref_ids.is_empty() {
                    let target_domains = snapshot.canvas_ref_domains.entry(sid).or_default();
                    for pid in ref_ids {
                        if let Some(info) = plugins.resolve_target(None, &pid)
                            && !info.plugin_id.eq_ignore_ascii_case("canvas")
                            && !info.name.eq_ignore_ascii_case("canvas")
                        {
                            target_domains.insert(info.namedomain);
                        }
                    }
                }
            }
        }
        Ok(snapshot)
    }

    fn build_custom_scene_usages(
        plugins: &PluginRegistry,
        by_domain: BTreeMap<String, Vec<String>>,
        canvas_refs: BTreeSet<String>,
    ) -> Vec<ScenePluginUsage> {
        let mut usages_by_domain: BTreeMap<String, ScenePluginUsage> = BTreeMap::new();
        for (namedomain, mut keys) in by_domain {
            keys.sort();
            let display = resolve_requester_display(plugins, &namedomain);
            let label = display
                .name
                .or_else(|| display.plugin_name.clone())
                .unwrap_or_else(|| namedomain.clone());
            let referenced_by_canvas = canvas_refs.contains(&namedomain);
            usages_by_domain.insert(
                namedomain.clone(),
                ScenePluginUsage {
                    namedomain,
                    plugin_name: display.plugin_name,
                    name: label,
                    installed: display.installed,
                    override_count: keys.len(),
                    keys,
                    referenced_by_canvas,
                },
            );
        }
        for namedomain in canvas_refs {
            if let Some(existing) = usages_by_domain.get_mut(&namedomain) {
                existing.referenced_by_canvas = true;
                continue;
            }
            let display = resolve_requester_display(plugins, &namedomain);
            let label = display
                .name
                .or_else(|| display.plugin_name.clone())
                .unwrap_or_else(|| namedomain.clone());
            usages_by_domain.insert(
                namedomain.clone(),
                ScenePluginUsage {
                    namedomain,
                    plugin_name: display.plugin_name,
                    name: label,
                    installed: display.installed,
                    override_count: 0,
                    keys: Vec::new(),
                    referenced_by_canvas: true,
                },
            );
        }
        let mut usages: Vec<ScenePluginUsage> = usages_by_domain.into_values().collect();
        usages.sort_by(|a, b| {
            a.name
                .cmp(&b.name)
                .then_with(|| a.namedomain.cmp(&b.namedomain))
        });
        usages
    }

    /// Build rich summaries for all Scenes, including per-Scene configured plugin lists
    /// and business-Scene (`id > 0`) `canvas` plugin references.
    pub async fn list_summaries(
        &self,
        active_scene: u32,
        plugins: &PluginRegistry,
        plugin_store: &WebStateStore,
    ) -> Result<Vec<SceneSummaryDto>, PluginApiError> {
        let scenes = self.list();
        let mut custom = self.grouped_custom_scene_data(plugins)?;

        // Compute plugins that have custom overrides in default Scene (persist/config);
        // Scene 0 never computes canvas references.
        let installed_plugins = plugins.list();
        let installed_plugin_count = installed_plugins.len();
        let mut default_plugins: Vec<ScenePluginUsage> = Vec::new();
        let mut seen_default_domains = BTreeSet::new();
        for info in installed_plugins {
            if !seen_default_domains.insert(info.namedomain.clone()) {
                continue;
            }
            let merged = plugin_store
                .get_merged_config_cached(&info.namedomain, &info.namedomain, &info.parsed_defaults)
                .await?;
            let overridden_keys: Vec<String> = merged
                .into_iter()
                .filter_map(|(k, v)| v.is_overridden.then_some(k))
                .collect();
            if !overridden_keys.is_empty() {
                default_plugins.push(ScenePluginUsage {
                    namedomain: info.namedomain.clone(),
                    plugin_name: Some(info.name.clone()),
                    name: info.display_title().to_string(),
                    installed: true,
                    override_count: overridden_keys.len(),
                    keys: overridden_keys,
                    referenced_by_canvas: false,
                });
            }
        }
        default_plugins.sort_by(|a, b| {
            a.name
                .cmp(&b.name)
                .then_with(|| a.namedomain.cmp(&b.namedomain))
        });

        let mut out = Vec::with_capacity(scenes.len());
        for s in scenes {
            let plugin_usages = if s.id == DEFAULT_SCENE_ID {
                std::mem::take(&mut default_plugins)
            } else {
                let by_domain = custom.override_keys.remove(&s.id).unwrap_or_default();
                let canvas_refs = custom.canvas_ref_domains.remove(&s.id).unwrap_or_default();
                Self::build_custom_scene_usages(plugins, by_domain, canvas_refs)
            };
            let override_count = plugin_usages.iter().map(|u| u.override_count).sum();
            let plugin_count = if s.id == DEFAULT_SCENE_ID {
                installed_plugin_count
            } else {
                plugin_usages.len()
            };
            out.push(SceneSummaryDto {
                id: s.id,
                name: s.name,
                description: s.description,
                is_builtin: s.is_builtin,
                preset_key: s.preset_key,
                created_at: s.created_at,
                updated_at: s.updated_at,
                is_active: s.id == active_scene,
                plugin_count,
                override_count,
                plugins: plugin_usages,
            });
        }
        Ok(out)
    }

    /// Synchronous lightweight summary list (without querying async `pekv` for `default` overrides),
    /// convenient for Tauri IPC & tray menu rendering where custom Scene override & canvas reference
    /// counts are still exact.
    pub fn list_summaries_sync(
        &self,
        active_scene: u32,
        plugins: &PluginRegistry,
        plugin_store: &WebStateStore,
    ) -> Vec<SceneSummaryDto> {
        let scenes = self.list();
        let installed_plugin_count = plugins.len();
        let mut custom = self.grouped_custom_scene_data(plugins).unwrap_or_default();

        // Inspect persist/config scopes synchronously via PekvEngine key scan
        let mut default_domains: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let engine = plugin_store.engine();
        let pattern_str = format!(
            "{}:*:db:{}:*",
            crate::db::PLUGIN_SCOPE_PREFIX,
            PLUGIN_CONFIG_NAMESPACE
        );
        if let Ok(pattern) = pekv::ScopePattern::parse(&pattern_str)
            && let Ok(scopes) = engine.scan_keys(&pekv::CallerId::system(), &pattern)
        {
            for scope in scopes {
                // Format: plugin:<namedomain>:db:config:<key>
                let mut parts = scope.as_str().splitn(5, ':');
                let (Some(_prefix), Some(domain), Some(store_part), Some(ns), Some(key)) = (
                    parts.next(),
                    parts.next(),
                    parts.next(),
                    parts.next(),
                    parts.next(),
                ) else {
                    continue;
                };
                if store_part == "db" && ns == PLUGIN_CONFIG_NAMESPACE && !key.is_empty() {
                    default_domains
                        .entry(domain.to_string())
                        .or_default()
                        .push(key.to_string());
                }
            }
        }

        let mut out = Vec::with_capacity(scenes.len());
        for s in scenes {
            let usages = if s.id == DEFAULT_SCENE_ID {
                Self::build_custom_scene_usages(
                    plugins,
                    std::mem::take(&mut default_domains),
                    BTreeSet::new(),
                )
            } else {
                let by_domain = custom.override_keys.remove(&s.id).unwrap_or_default();
                let canvas_refs = custom.canvas_ref_domains.remove(&s.id).unwrap_or_default();
                Self::build_custom_scene_usages(plugins, by_domain, canvas_refs)
            };
            let override_count = usages.iter().map(|u| u.override_count).sum();
            let plugin_count = if s.id == DEFAULT_SCENE_ID {
                installed_plugin_count
            } else {
                usages.len()
            };
            out.push(SceneSummaryDto {
                id: s.id,
                name: s.name,
                description: s.description,
                is_builtin: s.is_builtin,
                preset_key: s.preset_key,
                created_at: s.created_at,
                updated_at: s.updated_at,
                is_active: s.id == active_scene,
                plugin_count,
                override_count,
                plugins: usages,
            });
        }
        out
    }
}

#[derive(Default)]
struct CustomSceneSnapshot {
    override_keys: BTreeMap<u32, BTreeMap<String, Vec<String>>>,
    canvas_ref_domains: BTreeMap<u32, BTreeSet<String>>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static SCENE_TEST_ID: AtomicU64 = AtomicU64::new(1);

    fn temp_db(tag: &str) -> (PathBuf, Arc<Database>) {
        let id = SCENE_TEST_ID.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "dambo_scene_test_{}_{}_{}",
            tag,
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        let db_path = dir.join("dambo.redb");
        let database = db::open_database(&db_path).unwrap();
        (dir, database)
    }

    #[test]
    fn test_parse_and_append_scene_query() {
        assert_eq!(parse_scene_query(None), Some(0));
        assert_eq!(parse_scene_query(Some("")), Some(0));
        assert_eq!(parse_scene_query(Some("0")), Some(0));
        assert_eq!(parse_scene_query(Some("general")), Some(0));
        assert_eq!(parse_scene_query(Some("GENERAL")), Some(0));
        assert_eq!(parse_scene_query(Some("1")), Some(1));
        assert_eq!(parse_scene_query(Some("42")), Some(42));
        assert_eq!(parse_scene_query(Some("gaming")), None);
        assert_eq!(parse_scene_query(Some("-1")), None);

        assert_eq!(
            append_scene_query("http://localhost:3838/default/", 0),
            "http://localhost:3838/default/"
        );
        assert_eq!(
            append_scene_query("http://localhost:3838/default/", 1),
            "http://localhost:3838/default/?scene=1"
        );
        assert_eq!(
            append_scene_query("/default/m?embed=1", 2),
            "/default/m?embed=1&scene=2"
        );
        assert_eq!(
            append_scene_query("/default/m#tab=config", 3),
            "/default/m?scene=3#tab=config"
        );
    }

    #[test]
    fn test_smallest_positive_id_allocation_and_cascade_cleanup() {
        let (dir, database) = temp_db("alloc_cascade");
        let store = SceneStore::from_db(database.clone());

        // Built-in general scene #0 plus 4 editable/deletable starter presets (#1 chat, #2 game, #3 singing, #4 watch)
        let init_list = store.list();
        assert_eq!(init_list.len(), 5);
        assert_eq!(init_list[0].id, 0);
        assert_eq!(init_list[0].name, "general");
        assert!(init_list[0].is_builtin);
        assert_eq!(init_list[1].id, 1);
        assert_eq!(init_list[1].preset_key.as_deref(), Some("chat"));
        assert!(!init_list[1].is_builtin);
        assert_eq!(init_list[2].id, 2);
        assert_eq!(init_list[2].preset_key.as_deref(), Some("game"));
        assert_eq!(init_list[3].id, 3);
        assert_eq!(init_list[3].preset_key.as_deref(), Some("singing"));
        assert_eq!(init_list[4].id, 4);
        assert_eq!(init_list[4].preset_key.as_deref(), Some("watch"));
        assert!(store.update_scene(0, "renamed", "").is_err());
        assert!(store.delete_scene_cascade(0).is_err());

        // Renaming a preset clears preset_key so user's custom name is preserved across locales
        let renamed_game = store.update_scene(2, "FPS专场", "高帧率").unwrap();
        assert_eq!(renamed_game.name, "FPS专场");
        assert_eq!(renamed_game.preset_key, None);

        // Creating a new custom scene allocates smallest available positive integer (#5)
        let s5 = store.create_scene("联动", "").unwrap();
        assert_eq!(s5.id, 5);

        // Write overrides into Scene #1 for two plugins
        let defs = BTreeMap::from([
            (
                "font_size".to_string(),
                TypedEntry {
                    data_type: DataType::Number,
                    value: json!(14),
                    meta: None,
                },
            ),
            (
                "theme".to_string(),
                TypedEntry {
                    data_type: DataType::String,
                    value: json!("dark"),
                    meta: None,
                },
            ),
        ]);
        store
            .put_scene_entry(
                1,
                "default@1",
                "font_size",
                WriteEntryInput {
                    data_type: None,
                    value: json!(20),
                    meta: None,
                },
                &defs,
            )
            .unwrap();
        store
            .put_scene_entry(
                1,
                "sc-ticker@1",
                "theme",
                WriteEntryInput {
                    data_type: None,
                    value: json!("neon"),
                    meta: None,
                },
                &defs,
            )
            .unwrap();

        // Type mismatch against defaults is rejected
        assert!(
            store
                .put_scene_entry(
                    1,
                    "default@1",
                    "font_size",
                    WriteEntryInput {
                        data_type: None,
                        value: json!("not-a-number"),
                        meta: None,
                    },
                    &defs,
                )
                .is_err()
        );

        // Delete preset Scene #1 -> cascades both plugins' overrides
        let del = store.delete_scene_cascade(1).unwrap();
        assert_eq!(del.scene_id, 1);
        assert_eq!(del.deleted_entries, 2);
        assert_eq!(
            del.affected_namedomains,
            vec!["default@1".to_string(), "sc-ticker@1".to_string()]
        );
        assert!(
            store
                .get_scene_overrides(1, "default@1")
                .unwrap()
                .is_empty()
        );

        // Deleting all custom scenes & reloading MUST NOT re-seed presets (one-shot marker)
        store.delete_scene_cascade(2).unwrap();
        store.delete_scene_cascade(3).unwrap();
        store.delete_scene_cascade(4).unwrap();
        store.delete_scene_cascade(5).unwrap();
        drop(store);
        let reloaded_empty = SceneStore::from_db(database.clone());
        assert_eq!(reloaded_empty.list().len(), 1);
        assert_eq!(reloaded_empty.list()[0].id, 0);

        // Re-creating a scene with blank name allocates smallest available positive integer (#1) and default name
        let s1_reused = reloaded_empty
            .create_scene_with_optional_name("", "")
            .unwrap();
        assert_eq!(s1_reused.id, 1);
        assert_eq!(s1_reused.name, "场景 1");
        assert!(
            reloaded_empty
                .get_scene_overrides(1, "default@1")
                .unwrap()
                .is_empty()
        );
        assert!(
            reloaded_empty
                .get_scene_overrides(1, "sc-ticker@1")
                .unwrap()
                .is_empty()
        );

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn test_merge_config_three_tier_sparse_inheritance() {
        let default_merged: BTreeMap<String, ConfigEntryView> = serde_json::from_value(json!({
            "font_size": { "type": "number", "value": 16, "is_overridden": true },
            "opacity": { "type": "number", "value": 0.8, "is_overridden": false },
            "theme": { "type": "string", "value": "dark", "is_overridden": true }
        }))
        .unwrap();

        let scene1_overrides = BTreeMap::from([(
            "theme".to_string(),
            TypedEntry {
                data_type: DataType::String,
                value: json!("transparent"),
                meta: None,
            },
        )]);

        let merged = merge_config_for_scene(1, default_merged, scene1_overrides);
        assert_eq!(merged["font_size"].value, json!(16));
        assert!(!merged["font_size"].is_overridden);
        assert_eq!(merged["font_size"].source, SceneConfigSource::GeneralScene);

        assert_eq!(merged["opacity"].value, json!(0.8));
        assert!(!merged["opacity"].is_overridden);
        assert_eq!(merged["opacity"].source, SceneConfigSource::PluginDefault);

        assert_eq!(merged["theme"].value, json!("transparent"));
        assert!(merged["theme"].is_overridden);
        assert_eq!(merged["theme"].source, SceneConfigSource::SceneOverride);
    }

    #[tokio::test]
    async fn test_canvas_layout_references_and_anti_nesting() {
        let (dir, database) = temp_db("canvas_refs");
        let store = SceneStore::from_db(database.clone());
        let plugin_store = db::open_plugin_store_from_db(database.clone()).unwrap();
        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = PluginRegistry::new(html_dir);
        let canvas = plugins.get("canvas").expect("canvas plugin must exist");

        let mut rev_rx = store.subscribe_config_rev();
        let initial_rev = *rev_rx.borrow();

        // Save a canvas layout in business Scene #1 referencing `default`, `scoreboard`, and (maliciously) `canvas`
        let layout_val = json!({
            "resolution": { "width": 1920, "height": 1080 },
            "layers": [
                {
                    "id": "l-1",
                    "plugin_id": "default",
                    "name": "Danmaku",
                    "x": 20, "y": 20, "width": 420, "height": 720,
                    "z_index": 1, "scale": 1, "opacity": 1, "visible": true,
                    "use_default_params": false
                },
                {
                    "id": "l-2",
                    "plugin_id": "scoreboard",
                    "name": "Scoreboard",
                    "x": 1400, "y": 40, "width": 420, "height": 640,
                    "z_index": 2, "scale": 1, "opacity": 1, "visible": true,
                    "use_default_params": true
                },
                {
                    "id": "l-self",
                    "plugin_id": "canvas",
                    "name": "Illegal Nested Canvas",
                    "x": 0, "y": 0, "width": 800, "height": 450,
                    "z_index": 3, "scale": 1, "opacity": 1, "visible": true
                }
            ]
        });

        store
            .put_scene_entry(
                1,
                &canvas.namedomain,
                "layout",
                WriteEntryInput {
                    data_type: Some(DataType::Struct),
                    value: layout_val,
                    meta: None,
                },
                &canvas.parsed_defaults,
            )
            .unwrap();
        assert!(*rev_rx.borrow_and_update() > initial_rev);

        let async_summaries = store
            .list_summaries(1, &plugins, &plugin_store)
            .await
            .unwrap();
        let sync_summaries = store.list_summaries_sync(1, &plugins, &plugin_store);

        for summaries in [&async_summaries, &sync_summaries] {
            // Scene 0 (Default) must NEVER report canvas references
            let s0 = summaries.iter().find(|s| s.id == 0).unwrap();
            assert!(s0.plugins.iter().all(|u| !u.referenced_by_canvas));

            // Scene 1 marks `default` and `scoreboard` as canvas-referenced, NEVER `canvas` itself
            let s1 = summaries.iter().find(|s| s.id == 1).unwrap();
            let def_usage = s1
                .plugins
                .iter()
                .find(|u| u.plugin_name.as_deref() == Some("default"))
                .expect("default must appear in Scene 1 usages");
            assert!(def_usage.referenced_by_canvas);
            assert_eq!(def_usage.override_count, 0);

            let sb_usage = s1
                .plugins
                .iter()
                .find(|u| u.plugin_name.as_deref() == Some("scoreboard"))
                .expect("scoreboard must appear in Scene 1 usages");
            assert!(sb_usage.referenced_by_canvas);

            let canvas_usage = s1
                .plugins
                .iter()
                .find(|u| u.plugin_name.as_deref() == Some("canvas"))
                .expect("canvas itself has override_count=1 for layout");
            assert!(!canvas_usage.referenced_by_canvas);
            assert_eq!(canvas_usage.override_count, 1);

            // Scene 2 has no canvas layout saved -> zero references
            let s2 = summaries.iter().find(|s| s.id == 2).unwrap();
            assert!(s2.plugins.iter().all(|u| !u.referenced_by_canvas));
        }

        let _ = fs::remove_dir_all(dir);
    }
}
