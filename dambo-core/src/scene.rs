use crate::db::{APP_META_TABLE, KEY_SCENES_PRESETS_SEEDED, SCENE_CONFIGS_TABLE, SCENES_TABLE};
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

/// Sentinel Scene ID (`0`) representing "no active business scene selected" / plugin default fallback.
///
/// `0` is strictly NOT a live scene and never appears in Scene lists or `/admin/scene/*` routes.
pub const DEFAULT_SCENE_ID: u32 = 0;

/// Internal self-topic used to push custom Scene config mutations over the existing SSE stream.
pub const SCENE_CONFIG_WATCH_TOPIC: &str = "dambo-scene-cfg";

/// Internal self-topic used to push global active Scene switches over the existing SSE stream.
pub const ACTIVE_SCENE_WATCH_TOPIC: &str = "dambo-active-scene";

/// Maximum character length allowed for a Scene display name.
pub const MAX_SCENE_NAME_CHARS: usize = 64;

/// Maximum character length allowed for a Scene description.
pub const MAX_SCENE_DESC_CHARS: usize = 256;

/// Maximum ASCII byte length allowed for a Scene English slug (`^[a-z][a-z0-9_-]{0,31}$`).
pub const MAX_SCENE_SLUG_LEN: usize = 32;

/// Reserved English identifiers that cannot be claimed as a Scene slug.
const RESERVED_SCENE_SLUGS: &[&str] = &["new", "general", "default", "null", "none"];

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Check whether `raw` is a syntactically valid Scene English slug (`^[a-z][a-z0-9_-]{0,31}$`, case-insensitive)
/// and not a reserved keyword (`new`, `general`, `default`, `null`, `none`).
#[must_use]
pub fn is_valid_scene_slug_syntax(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_SCENE_SLUG_LEN {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    if RESERVED_SCENE_SLUGS.contains(&lower.as_str()) {
        return false;
    }
    let mut bytes = lower.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    if !first.is_ascii_lowercase() {
        return false;
    }
    bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

/// Validate and normalize an optional Scene English slug to lowercase ASCII.
pub fn validate_scene_slug(raw: Option<&str>) -> Result<Option<String>, PluginApiError> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let lower = trimmed.to_ascii_lowercase();
    if !is_valid_scene_slug_syntax(&lower) {
        return Err(PluginApiError::invalid_argument(format!(
            "Invalid scene slug '{}' (must start with a letter, use 1..={} ASCII letters/digits/'_'/'-', and avoid reserved words)",
            trimmed, MAX_SCENE_SLUG_LEN
        )));
    }
    Ok(Some(lower))
}

/// Persisted business Scene metadata record stored in `SCENES_TABLE` (`id >= 1`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneRecord {
    pub id: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// Optional unique lowercase English identifier (e.g. `"chat"`, `"game"`, `"singing"`, `"watch"`),
    /// preferred over numeric ID in generated URLs when present.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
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
    /// Canonical URL key for this Scene: English `slug` if set, otherwise numeric `id`.
    #[must_use]
    pub fn url_key(&self) -> String {
        self.slug
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| self.id.to_string())
    }

    /// Four editable/deletable starter business scenes seeded once on first initialization.
    #[must_use]
    pub fn initial_presets(now: u64) -> Vec<Self> {
        vec![
            Self {
                id: 1,
                name: "杂谈".to_string(),
                description: String::new(),
                slug: Some("chat".to_string()),
                is_builtin: false,
                preset_key: Some("chat".to_string()),
                created_at: now,
                updated_at: now,
            },
            Self {
                id: 2,
                name: "游戏".to_string(),
                description: String::new(),
                slug: Some("game".to_string()),
                is_builtin: false,
                preset_key: Some("game".to_string()),
                created_at: now,
                updated_at: now,
            },
            Self {
                id: 3,
                name: "歌回".to_string(),
                description: String::new(),
                slug: Some("singing".to_string()),
                is_builtin: false,
                preset_key: Some("singing".to_string()),
                created_at: now,
                updated_at: now,
            },
            Self {
                id: 4,
                name: "一起看".to_string(),
                description: String::new(),
                slug: Some("watch".to_string()),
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

/// Rich business Scene DTO returned by `GET /api/v1/scenes` and Tauri `get_scenes`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneSummaryDto {
    pub id: u32,
    pub name: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    pub url_key: String,
    pub is_builtin: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset_key: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub is_active: bool,
    /// Authoritative count of Active **external** plugins in this business Scene
    /// (scene layout references ∪ active Display instances; excludes built-in `scene` & `background`).
    pub plugin_count: usize,
    /// Explicit alias matching `plugin_count` from the Active Plugins Single Source of Truth.
    pub active_plugin_count: usize,
    pub active_plugins: Vec<crate::active_plugins::SceneActivePluginDto>,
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

/// Parse a numeric `?scene=...` query parameter into a numeric Scene ID.
///
/// - Absent / empty / `"0"` -> `Some(0)` (plugin default fallback, not a live scene)
/// - Positive integer string -> `Some(id)`
/// - Non-numeric (such as an English slug) -> `None` (resolve via [`SceneStore::resolve_scene_ref`])
#[must_use]
pub fn parse_scene_query(raw: Option<&str>) -> Option<u32> {
    let Some(s) = raw.map(str::trim) else {
        return Some(DEFAULT_SCENE_ID);
    };
    if s.is_empty() {
        return Some(DEFAULT_SCENE_ID);
    }
    s.parse::<u32>().ok()
}

/// Append `?scene=<ref>` (or `&scene=<ref>`) to `base` when `scene_ref` is non-empty and not `"0"`.
#[must_use]
pub fn append_scene_query_ref(base: &str, scene_ref: Option<&str>) -> String {
    let Some(clean) = scene_ref
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "0" && !s.eq_ignore_ascii_case("general"))
    else {
        return base.to_string();
    };
    let (before_hash, hash_part) = match base.find('#') {
        Some(idx) => (&base[..idx], Some(&base[idx..])),
        None => (base, None),
    };
    let sep = if before_hash.contains('?') { '&' } else { '?' };
    match hash_part {
        Some(hash) => format!("{}{}scene={}{}", before_hash, sep, clean, hash),
        None => format!("{}{}scene={}", before_hash, sep, clean),
    }
}

/// Append `?scene=<id>` (or `&scene=<id>`) to `base` when `scene_id > 0`;
/// returns `base` unchanged when `scene_id == 0`.
#[must_use]
pub fn append_scene_query(base: &str, scene_id: u32) -> String {
    if scene_id == DEFAULT_SCENE_ID {
        return base.to_string();
    }
    let id_str = scene_id.to_string();
    append_scene_query_ref(base, Some(&id_str))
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
        Self::migrate_legacy_scene_layout_domain(&db);
        Self::migrate_legacy_default_danmu_plugin(&db);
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

    /// Idempotent startup migration moving legacy `(sid, "scene@1", "layout")` entries
    /// to `(sid, "canvas@1", "layout")` so users keep all previously composed layouts.
    fn migrate_legacy_scene_layout_domain(db: &Database) {
        let Ok(write_txn) = db.begin_write() else {
            return;
        };
        let mut to_migrate: Vec<(u32, Vec<u8>)> = Vec::new();
        let mut existing_canvas_layouts: BTreeSet<u32> = BTreeSet::new();
        {
            let Ok(mut table) = write_txn.open_table(SCENE_CONFIGS_TABLE) else {
                return;
            };
            if let Ok(iter) = table.iter() {
                for item in iter.flatten() {
                    let (sid, domain, key) = item.0.value();
                    if key != "layout" {
                        continue;
                    }
                    if domain == "canvas@1" {
                        existing_canvas_layouts.insert(sid);
                    } else if domain == "scene@1" {
                        to_migrate.push((sid, item.1.value().to_vec()));
                    }
                }
            }
            if to_migrate.is_empty() {
                return;
            }
            for (sid, bytes) in &to_migrate {
                if !existing_canvas_layouts.contains(sid) {
                    let _ = table.insert((*sid, "canvas@1", "layout"), bytes.as_slice());
                }
                let _ = table.remove((*sid, "scene@1", "layout"));
            }
        }
        let _ = write_txn.commit();
    }

    /// Idempotent startup migration updating legacy `default` transparent-danmu plugin references
    /// inside saved `canvas@1` layouts (`plugin_id: "default"` -> `"transparent-danmu"`) and
    /// migrating legacy `(sid, "default@1", key)` scene overrides to `"transparent-danmu@1"`.
    fn migrate_legacy_default_danmu_plugin(db: &Database) {
        let Ok(write_txn) = db.begin_write() else {
            return;
        };
        let mut updated_layouts: Vec<(u32, Vec<u8>)> = Vec::new();
        let mut legacy_default_entries: Vec<(u32, String, Vec<u8>)> = Vec::new();
        let mut existing_danmu_keys: BTreeSet<(u32, String)> = BTreeSet::new();
        {
            let Ok(mut table) = write_txn.open_table(SCENE_CONFIGS_TABLE) else {
                return;
            };
            if let Ok(iter) = table.iter() {
                for item in iter.flatten() {
                    let (sid, domain, key) = item.0.value();
                    if domain == "transparent-danmu@1" {
                        existing_danmu_keys.insert((sid, key.to_string()));
                    } else if domain == "default@1" {
                        legacy_default_entries.push((
                            sid,
                            key.to_string(),
                            item.1.value().to_vec(),
                        ));
                    } else if domain == "canvas@1"
                        && key == "layout"
                        && let Ok(mut entry) = serde_json::from_slice::<TypedEntry>(item.1.value())
                    {
                        let mut changed = false;
                        if let Some(layers) =
                            entry.value.get_mut("layers").and_then(|v| v.as_array_mut())
                        {
                            for layer in layers {
                                let is_legacy_default = layer
                                    .get("plugin_id")
                                    .and_then(|v| v.as_str())
                                    .is_some_and(|s| s.trim().eq_ignore_ascii_case("default"));
                                if is_legacy_default && let Some(obj) = layer.as_object_mut() {
                                    obj.insert(
                                        "plugin_id".to_string(),
                                        serde_json::Value::String("transparent-danmu".to_string()),
                                    );
                                    changed = true;
                                }
                            }
                        }
                        if changed && let Ok(bytes) = serde_json::to_vec(&entry) {
                            updated_layouts.push((sid, bytes));
                        }
                    }
                }
            }
            if updated_layouts.is_empty() && legacy_default_entries.is_empty() {
                return;
            }
            for (sid, bytes) in &updated_layouts {
                let _ = table.insert((*sid, "canvas@1", "layout"), bytes.as_slice());
            }
            for (sid, key, bytes) in &legacy_default_entries {
                if !existing_danmu_keys.contains(&(*sid, key.clone())) {
                    let _ = table.insert(
                        (*sid, "transparent-danmu@1", key.as_str()),
                        bytes.as_slice(),
                    );
                }
                let _ = table.remove((*sid, "default@1", key.as_str()));
            }
        }
        let _ = write_txn.commit();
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

        let Ok(read_txn) = db.begin_read() else {
            return Vec::new();
        };
        let table = match read_txn.open_table(SCENES_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return Vec::new(),
            Err(e) => {
                log::warn!("Failed to open scenes table: {}", e);
                return Vec::new();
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
                        // Backfill English slug from preset_key for persisted starter scenes
                        if rec.slug.is_none()
                            && let Some(ref pk) = rec.preset_key
                            && let Ok(valid) = validate_scene_slug(Some(pk))
                        {
                            rec.slug = valid;
                        } else if let Some(ref existing_slug) = rec.slug {
                            rec.slug = validate_scene_slug(Some(existing_slug)).ok().flatten();
                        }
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

    /// Return all real business Scenes (`id >= 1`). Never includes fallback sentinel `0`.
    pub fn list(&self) -> Vec<SceneRecord> {
        self.scenes_tx.borrow().clone()
    }

    pub fn get_by_id(&self, scene_id: u32) -> Option<SceneRecord> {
        if scene_id == DEFAULT_SCENE_ID {
            return None;
        }
        self.scenes_tx
            .borrow()
            .iter()
            .find(|s| s.id == scene_id)
            .cloned()
    }

    /// Resolve a business Scene reference by either positive numeric ID (`"1"`) or case-insensitive
    /// English slug (`"chat"`, `"CHAT"`). Returns `None` for `"0"`, `"general"`, or unknown refs.
    pub fn resolve_scene_ref(&self, raw: &str) -> Option<SceneRecord> {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed == "0" || trimmed.eq_ignore_ascii_case("general") {
            return None;
        }
        let guard = self.scenes_tx.borrow();
        if let Ok(id) = trimmed.parse::<u32>() {
            if id == DEFAULT_SCENE_ID {
                return None;
            }
            return guard.iter().find(|s| s.id == id).cloned();
        }
        guard
            .iter()
            .find(|s| {
                s.slug
                    .as_deref()
                    .is_some_and(|slug| slug.eq_ignore_ascii_case(trimmed))
            })
            .cloned()
    }

    /// Return canonical URL key (`slug` if set, otherwise numeric ID string) for a business Scene.
    /// Returns `None` for `scene_id == 0`.
    pub fn url_key_for_id(&self, scene_id: u32) -> Option<String> {
        if scene_id == DEFAULT_SCENE_ID {
            return None;
        }
        Some(
            self.get_by_id(scene_id)
                .map_or_else(|| scene_id.to_string(), |s| s.url_key()),
        )
    }

    /// Return the English slug (if configured) for a business Scene ID.
    pub fn slug_for_id(&self, scene_id: u32) -> Option<String> {
        self.get_by_id(scene_id).and_then(|s| s.slug)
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
        scene_id > DEFAULT_SCENE_ID && self.scenes_tx.borrow().iter().any(|s| s.id == scene_id)
    }

    /// Resolve a requested numeric Scene ID for read operations: falls back cleanly to `0` if absent.
    pub fn resolve_effective_read_scene(&self, requested: Option<u32>) -> u32 {
        match requested {
            Some(id) if id > DEFAULT_SCENE_ID && self.contains(id) => id,
            _ => DEFAULT_SCENE_ID,
        }
    }

    /// Resolve a raw `?scene=...` string (English slug or numeric ID) for read operations.
    /// Absent / `"0"` / unknown refs fall back cleanly to `0` (plugin default params).
    pub fn resolve_effective_read_scene_ref(&self, raw: Option<&str>) -> u32 {
        let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
            return DEFAULT_SCENE_ID;
        };
        self.resolve_scene_ref(trimmed)
            .map_or(DEFAULT_SCENE_ID, |rec| rec.id)
    }

    /// Resolve a raw `?scene=...` query param for config write operations.
    /// Absent / empty / `"0"` target plugin base defaults (`persist/config`); otherwise must resolve
    /// to an existing business Scene by English slug or numeric ID.
    pub fn resolve_write_scene_query(&self, raw: Option<&str>) -> Result<u32, PluginApiError> {
        let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(DEFAULT_SCENE_ID);
        };
        if trimmed == "0" {
            return Ok(DEFAULT_SCENE_ID);
        }
        self.resolve_scene_ref(trimmed)
            .map(|r| r.id)
            .ok_or_else(|| {
                PluginApiError::new(
                    404u16,
                    "SCENE_NOT_FOUND",
                    format!("Scene '{}' not found", trimmed),
                )
            })
    }

    /// Create a new custom Scene allocating the smallest available positive integer ID (`1, 2, ...`).
    pub fn create_scene(
        &self,
        name: &str,
        description: &str,
    ) -> Result<SceneRecord, PluginApiError> {
        let clean_name = validate_scene_name(name)?;
        self.create_scene_inner(Some(clean_name), description, None)
    }

    /// Create a new custom Scene; when `name` is empty/whitespace, automatically assigns `场景 <next_id>`.
    pub fn create_scene_with_optional_name(
        &self,
        name: &str,
        description: &str,
    ) -> Result<SceneRecord, PluginApiError> {
        self.create_scene_with_options(name, description, None)
    }

    /// Create a new custom Scene with optional display name and optional unique English slug.
    pub fn create_scene_with_options(
        &self,
        name: &str,
        description: &str,
        slug: Option<&str>,
    ) -> Result<SceneRecord, PluginApiError> {
        let trimmed = name.trim();
        let explicit_name = if trimmed.is_empty() {
            None
        } else {
            Some(validate_scene_name(trimmed)?)
        };
        let clean_slug = validate_scene_slug(slug)?;
        self.create_scene_inner(explicit_name, description, clean_slug)
    }

    fn create_scene_inner(
        &self,
        explicit_name: Option<String>,
        description: &str,
        clean_slug: Option<String>,
    ) -> Result<SceneRecord, PluginApiError> {
        let clean_desc = validate_scene_description(description)?;

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        let existing = self.list();
        if let Some(ref s) = clean_slug
            && existing.iter().any(|item| {
                item.slug
                    .as_deref()
                    .is_some_and(|x| x.eq_ignore_ascii_case(s))
            })
        {
            return Err(PluginApiError::new(
                409u16,
                "SLUG_CONFLICT",
                format!("Scene slug '{}' is already in use", s),
            ));
        }
        let next_id = allocate_next_scene_id(existing.iter().map(|s| &s.id));
        let clean_name = explicit_name.unwrap_or_else(|| format!("场景 {}", next_id));
        let now = now_unix_secs();
        let record = SceneRecord {
            id: next_id,
            name: clean_name,
            description: clean_desc,
            slug: clean_slug,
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

    /// Update a business Scene's display name and description (preserving existing English `slug`).
    pub fn update_scene(
        &self,
        scene_id: u32,
        name: &str,
        description: &str,
    ) -> Result<SceneRecord, PluginApiError> {
        self.update_scene_with_slug(scene_id, name, description, None)
    }

    /// Update a business Scene's display name, description, and optionally its English `slug`.
    ///
    /// - `slug = None`: keep existing slug unchanged
    /// - `slug = Some(None)` or `Some(Some(""))`: clear slug (URL falls back to numeric ID)
    /// - `slug = Some(Some(s))`: validate & set unique lowercase English slug
    pub fn update_scene_with_slug(
        &self,
        scene_id: u32,
        name: &str,
        description: &str,
        slug: Option<Option<&str>>,
    ) -> Result<SceneRecord, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Err(scene_not_found_error(scene_id));
        }
        let clean_name = validate_scene_name(name)?;
        let clean_desc = validate_scene_description(description)?;
        let next_slug_opt = match slug {
            None => None,
            Some(inner) => Some(validate_scene_slug(inner)?),
        };

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        let mut next_list = self.list();
        if let Some(Some(ref new_slug)) = next_slug_opt
            && next_list.iter().any(|s| {
                s.id != scene_id
                    && s.slug
                        .as_deref()
                        .is_some_and(|x| x.eq_ignore_ascii_case(new_slug))
            })
        {
            return Err(PluginApiError::new(
                409u16,
                "SLUG_CONFLICT",
                format!("Scene slug '{}' is already in use", new_slug),
            ));
        }
        let Some(existing) = next_list.iter_mut().find(|s| s.id == scene_id) else {
            return Err(scene_not_found_error(scene_id));
        };
        if existing.name != clean_name {
            existing.preset_key = None;
        }
        existing.name = clean_name;
        existing.description = clean_desc;
        if let Some(new_slug) = next_slug_opt {
            existing.slug = new_slug;
        }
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

    /// Extract unique non-`scene`/non-`canvas` `plugin_id`s referenced by a scene `layout` JSON value.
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
            if pid.is_empty()
                || pid.eq_ignore_ascii_case("scene")
                || pid.eq_ignore_ascii_case("canvas")
            {
                continue;
            }
            if pid.eq_ignore_ascii_case("default") {
                out.insert("transparent-danmu".to_string());
            } else {
                out.insert(pid.to_string());
            }
        }
        out
    }

    /// Return a map of `scene_id -> referenced plugin namedomains` extracted from each business
    /// Scene's saved `scene` (`scene@*` / legacy `canvas@*`) `layout` configuration.
    #[must_use]
    pub fn scene_layout_referenced_domains(
        &self,
        plugins: &PluginRegistry,
    ) -> BTreeMap<u32, BTreeSet<String>> {
        self.grouped_custom_scene_data(plugins)
            .map(|snap| snap.canvas_ref_domains)
            .unwrap_or_default()
    }

    /// Snapshot grouped custom Scene (`id > 0`) override keys AND scene `layout` referenced plugin
    /// domains in a single read transaction. `Scene 0` never computes layout references.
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
            .or_else(|| plugins.get("scene"))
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

            let is_layout_domain = match canvas_namedomain.as_deref() {
                Some(expected) => {
                    domain == expected
                        || domain.starts_with("canvas@")
                        || domain.starts_with("scene@")
                }
                None => domain.starts_with("canvas@") || domain.starts_with("scene@"),
            };
            if is_layout_domain
                && key == "layout"
                && let Ok(entry) = serde_json::from_slice::<TypedEntry>(v.value())
            {
                let ref_ids = Self::extract_canvas_referenced_plugin_ids(&entry.value);
                if !ref_ids.is_empty() {
                    let target_domains = snapshot.canvas_ref_domains.entry(sid).or_default();
                    for pid in ref_ids {
                        if let Some(info) = plugins.resolve_target(None, &pid)
                            && !info.plugin_id.eq_ignore_ascii_case("scene")
                            && !info.name.eq_ignore_ascii_case("scene")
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

    fn build_summaries_internal(
        &self,
        active_scene: u32,
        plugins: &PluginRegistry,
        instances: &crate::presence::InstanceRegistry,
        mut custom: CustomSceneSnapshot,
    ) -> Vec<SceneSummaryDto> {
        let active_snap = crate::active_plugins::compute_global_active_plugins(
            active_scene,
            self,
            plugins,
            instances,
        );
        let mut active_by_scene: BTreeMap<u32, crate::active_plugins::SceneActiveSummaryDto> =
            active_snap
                .scenes
                .into_iter()
                .map(|item| (item.scene_id, item))
                .collect();

        let scenes = self.list();
        let mut out = Vec::with_capacity(scenes.len());
        for s in scenes {
            let url_key = s.url_key();
            let by_domain = custom.override_keys.remove(&s.id).unwrap_or_default();
            let canvas_refs = custom.canvas_ref_domains.remove(&s.id).unwrap_or_default();
            let usages = Self::build_custom_scene_usages(plugins, by_domain, canvas_refs);
            let override_count = usages.iter().map(|u| u.override_count).sum();
            let (active_plugin_count, active_plugins) =
                active_by_scene.remove(&s.id).map_or((0, Vec::new()), |a| {
                    (a.active_plugin_count, a.active_plugins)
                });
            out.push(SceneSummaryDto {
                id: s.id,
                name: s.name,
                description: s.description,
                slug: s.slug,
                url_key,
                is_builtin: false,
                preset_key: s.preset_key,
                created_at: s.created_at,
                updated_at: s.updated_at,
                is_active: s.id == active_scene,
                plugin_count: active_plugin_count,
                active_plugin_count,
                active_plugins,
                override_count,
                plugins: usages,
            });
        }
        out
    }

    /// Build rich summaries for all real business Scenes (`id >= 1`), aligned with the global
    /// Active Plugins Single Source of Truth (`plugin_count == active_plugin_count`).
    pub async fn list_summaries(
        &self,
        active_scene: u32,
        plugins: &PluginRegistry,
        _plugin_store: &WebStateStore,
        instances: &crate::presence::InstanceRegistry,
    ) -> Result<Vec<SceneSummaryDto>, PluginApiError> {
        let custom = self.grouped_custom_scene_data(plugins)?;
        Ok(self.build_summaries_internal(active_scene, plugins, instances, custom))
    }

    /// Synchronous summary list for Tauri IPC & tray menu rendering (real business Scenes only).
    pub fn list_summaries_sync(
        &self,
        active_scene: u32,
        plugins: &PluginRegistry,
        _plugin_store: &WebStateStore,
        instances: &crate::presence::InstanceRegistry,
    ) -> Vec<SceneSummaryDto> {
        let custom = self.grouped_custom_scene_data(plugins).unwrap_or_default();
        self.build_summaries_internal(active_scene, plugins, instances, custom)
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
        assert_eq!(parse_scene_query(Some("general")), None);
        assert_eq!(parse_scene_query(Some("1")), Some(1));
        assert_eq!(parse_scene_query(Some("42")), Some(42));
        assert_eq!(parse_scene_query(Some("chat")), None);
        assert_eq!(parse_scene_query(Some("-1")), None);

        assert!(is_valid_scene_slug_syntax("chat"));
        assert!(is_valid_scene_slug_syntax("Game_2"));
        assert!(is_valid_scene_slug_syntax("just-chatting"));
        assert!(!is_valid_scene_slug_syntax("general"));
        assert!(!is_valid_scene_slug_syntax("default"));
        assert!(!is_valid_scene_slug_syntax("new"));
        assert!(!is_valid_scene_slug_syntax("123"));

        assert_eq!(
            append_scene_query("http://localhost:3838/transparent-danmu/", 0),
            "http://localhost:3838/transparent-danmu/"
        );
        assert_eq!(
            append_scene_query_ref("http://localhost:3838/transparent-danmu/", Some("chat")),
            "http://localhost:3838/transparent-danmu/?scene=chat"
        );
        assert_eq!(
            append_scene_query_ref("/transparent-danmu/m?embed=1", Some("game")),
            "/transparent-danmu/m?embed=1&scene=game"
        );
        assert_eq!(
            append_scene_query_ref("/transparent-danmu/m#tab=config", Some("3")),
            "/transparent-danmu/m?scene=3#tab=config"
        );
        assert_eq!(
            append_scene_query_ref("/transparent-danmu/", Some("general")),
            "/transparent-danmu/"
        );
    }

    #[test]
    fn test_smallest_positive_id_allocation_and_cascade_cleanup() {
        let (dir, database) = temp_db("alloc_cascade");
        let store = SceneStore::from_db(database.clone());

        // Only 4 editable/deletable real business starter presets (#1 chat, #2 game, #3 singing, #4 watch); NO Scene #0
        let init_list = store.list();
        assert_eq!(init_list.len(), 4);
        assert_eq!(init_list[0].id, 1);
        assert_eq!(init_list[0].slug.as_deref(), Some("chat"));
        assert_eq!(init_list[0].preset_key.as_deref(), Some("chat"));
        assert_eq!(init_list[0].url_key(), "chat");
        assert!(!init_list[0].is_builtin);
        assert_eq!(init_list[1].id, 2);
        assert_eq!(init_list[1].slug.as_deref(), Some("game"));
        assert_eq!(init_list[2].id, 3);
        assert_eq!(init_list[2].slug.as_deref(), Some("singing"));
        assert_eq!(init_list[3].id, 4);
        assert_eq!(init_list[3].slug.as_deref(), Some("watch"));
        assert!(!store.contains(0));
        assert!(store.resolve_scene_ref("0").is_none());
        assert!(store.resolve_scene_ref("general").is_none());
        assert_eq!(store.resolve_scene_ref("CHAT").unwrap().id, 1);
        assert_eq!(store.resolve_scene_ref("1").unwrap().id, 1);
        assert!(store.update_scene(0, "renamed", "").is_err());
        assert!(store.delete_scene_cascade(0).is_err());

        // Renaming a preset clears preset_key while preserving its English slug
        let renamed_game = store.update_scene(2, "FPS专场", "高帧率").unwrap();
        assert_eq!(renamed_game.name, "FPS专场");
        assert_eq!(renamed_game.preset_key, None);
        assert_eq!(renamed_game.slug.as_deref(), Some("game"));

        // Creating a new custom scene with duplicate slug fails with 409; valid custom slug succeeds
        assert_eq!(
            store
                .create_scene_with_options("冲突", "", Some("CHAT"))
                .unwrap_err()
                .code,
            "SLUG_CONFLICT"
        );
        let s5 = store
            .create_scene_with_options("联动", "", Some("Collab"))
            .unwrap();
        assert_eq!(s5.id, 5);
        assert_eq!(s5.slug.as_deref(), Some("collab"));
        assert_eq!(store.resolve_scene_ref("collab").unwrap().id, 5);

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
                "transparent-danmu@1",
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
                    "transparent-danmu@1",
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
            vec!["sc-ticker@1".to_string(), "transparent-danmu@1".to_string()]
        );
        assert!(
            store
                .get_scene_overrides(1, "transparent-danmu@1")
                .unwrap()
                .is_empty()
        );

        // Deleting all business scenes & reloading MUST NOT re-seed presets (one-shot marker) and list is empty
        store.delete_scene_cascade(2).unwrap();
        store.delete_scene_cascade(3).unwrap();
        store.delete_scene_cascade(4).unwrap();
        store.delete_scene_cascade(5).unwrap();
        drop(store);
        let reloaded_empty = SceneStore::from_db(database.clone());
        assert!(reloaded_empty.list().is_empty());

        // Re-creating a scene with blank name allocates smallest available positive integer (#1), fallback url_key "1"
        let s1_reused = reloaded_empty
            .create_scene_with_optional_name("", "")
            .unwrap();
        assert_eq!(s1_reused.id, 1);
        assert_eq!(s1_reused.name, "场景 1");
        assert_eq!(s1_reused.slug, None);
        assert_eq!(s1_reused.url_key(), "1");
        assert!(
            reloaded_empty
                .get_scene_overrides(1, "transparent-danmu@1")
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
        let (dir, database) = temp_db("scene_refs");
        let store = SceneStore::from_db(database.clone());
        let plugin_store = db::open_plugin_store_from_db(database.clone()).unwrap();
        let instances = crate::presence::InstanceRegistry::new();
        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = PluginRegistry::new(html_dir);
        let canvas_plugin = plugins.get("canvas").expect("canvas plugin must exist");

        let mut rev_rx = store.subscribe_config_rev();
        let initial_rev = *rev_rx.borrow();

        // Save a scene layout in business Scene #1 referencing `transparent-danmu`, `scoreboard`, `background`, and (maliciously) `scene` + legacy `canvas`
        let layout_val = json!({
            "resolution": { "width": 1920, "height": 1080 },
            "layers": [
                {
                    "id": "l-bg",
                    "plugin_id": "background",
                    "name": "Background",
                    "x": 0, "y": 0, "width": 1920, "height": 1080,
                    "z_index": 0, "scale": 1, "opacity": 1, "visible": true
                },
                {
                    "id": "l-1",
                    "plugin_id": "transparent-danmu",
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
                    "plugin_id": "scene",
                    "name": "Illegal Nested Scene",
                    "x": 0, "y": 0, "width": 800, "height": 450,
                    "z_index": 3, "scale": 1, "opacity": 1, "visible": true
                },
                {
                    "id": "l-legacy-self",
                    "plugin_id": "canvas",
                    "name": "Illegal Legacy Nested Canvas",
                    "x": 0, "y": 0, "width": 800, "height": 450,
                    "z_index": 4, "scale": 1, "opacity": 1, "visible": true
                }
            ]
        });

        store
            .put_scene_entry(
                1,
                &canvas_plugin.namedomain,
                "layout",
                WriteEntryInput {
                    data_type: Some(DataType::Struct),
                    value: layout_val.clone(),
                    meta: None,
                },
                &canvas_plugin.parsed_defaults,
            )
            .unwrap();
        assert!(*rev_rx.borrow_and_update() > initial_rev);

        let async_summaries = store
            .list_summaries(1, &plugins, &plugin_store, &instances)
            .await
            .unwrap();
        let sync_summaries = store.list_summaries_sync(1, &plugins, &plugin_store, &instances);

        for summaries in [&async_summaries, &sync_summaries] {
            // Scene 0 (Default) must NEVER appear in summaries
            assert!(summaries.iter().all(|s| s.id > 0));

            // Scene 1 marks `transparent-danmu`, `scoreboard`, `background` as referenced, NEVER `scene`/`canvas` itself
            // and `plugin_count == active_plugin_count` counts ONLY external plugins (background + transparent-danmu + scoreboard = 3)
            let s1 = summaries.iter().find(|s| s.id == 1).unwrap();
            assert_eq!(s1.url_key, "chat");
            assert_eq!(s1.plugin_count, 3);
            assert_eq!(s1.active_plugin_count, 3);

            let danmu_usage = s1
                .plugins
                .iter()
                .find(|u| u.plugin_name.as_deref() == Some("transparent-danmu"))
                .expect("transparent-danmu must appear in Scene 1 usages");
            assert!(danmu_usage.referenced_by_canvas);
            assert_eq!(danmu_usage.override_count, 0);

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

            // Scene 2 has no layout saved -> zero references
            let s2 = summaries.iter().find(|s| s.id == 2).unwrap();
            assert_eq!(s2.plugin_count, 0);
            assert_eq!(s2.active_plugin_count, 0);
            assert!(s2.plugins.iter().all(|u| !u.referenced_by_canvas));
        }

        // Verify legacy `scene@1` -> `canvas@1` and `default` -> `transparent-danmu` startup migrations
        let legacy_layout_val = json!({
            "resolution": { "width": 1920, "height": 1080 },
            "layers": [
                {
                    "id": "l-legacy-danmu",
                    "plugin_id": "default",
                    "name": "透明弹幕",
                    "x": 20, "y": 20, "width": 420, "height": 720,
                    "z_index": 1, "scale": 1, "opacity": 1, "visible": true
                }
            ]
        });
        store
            .put_scene_entry(
                2,
                "scene@1",
                "layout",
                WriteEntryInput {
                    data_type: Some(DataType::Struct),
                    value: legacy_layout_val,
                    meta: None,
                },
                &canvas_plugin.parsed_defaults,
            )
            .unwrap();
        store
            .put_scene_entry(
                2,
                "default@1",
                "show_avatar",
                WriteEntryInput {
                    data_type: Some(DataType::Bool),
                    value: json!(false),
                    meta: None,
                },
                &BTreeMap::new(),
            )
            .unwrap();
        let migrated_store = SceneStore::from_db(database.clone());
        let s2_overrides = migrated_store.get_scene_overrides(2, "canvas@1").unwrap();
        let s2_layout = s2_overrides.get("layout").expect("migrated canvas layout");
        assert_eq!(
            s2_layout.value["layers"][0]["plugin_id"],
            json!("transparent-danmu")
        );
        let legacy_overrides = migrated_store.get_scene_overrides(2, "scene@1").unwrap();
        assert!(legacy_overrides.is_empty());
        let s2_danmu_overrides = migrated_store
            .get_scene_overrides(2, "transparent-danmu@1")
            .unwrap();
        assert_eq!(s2_danmu_overrides["show_avatar"].value, json!(false));
        assert!(
            migrated_store
                .get_scene_overrides(2, "default@1")
                .unwrap()
                .is_empty()
        );

        let _ = fs::remove_dir_all(dir);
    }
}
