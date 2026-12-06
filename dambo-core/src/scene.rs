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
use redb::{Database, ReadableTable, TableError, WriteTransaction};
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

/// Curated 10-color high-distinction palette for Scene Color Signatures.
pub const SCENE_COLOR_PALETTE: &[&str] = &[
    "#38bdf8", // Sky Blue (chat)
    "#a855f7", // Electric Purple (game)
    "#fb7185", // Sakura Pink (sing / singing)
    "#f59e0b", // Amber Orange (watch)
    "#10b981", // Mint Green
    "#6366f1", // Indigo
    "#ef4444", // Coral Red
    "#facc15", // Bright Yellow
    "#ec4899", // Fuchsia Pink
    "#14b8a6", // Teal
];

/// Resolve the default signature hex color for a Scene based on its `preset_key` or numeric `id`.
#[must_use]
pub fn default_scene_color(id: u32, preset_key: Option<&str>) -> String {
    let hex = match preset_key {
        Some("chat") => SCENE_COLOR_PALETTE[0],
        Some("game") => SCENE_COLOR_PALETTE[1],
        Some("singing" | "sing") => SCENE_COLOR_PALETTE[2],
        Some("watch") => SCENE_COLOR_PALETTE[3],
        _ => {
            let idx = (id.saturating_sub(1) as usize) % SCENE_COLOR_PALETTE.len();
            SCENE_COLOR_PALETTE[idx]
        }
    };
    hex.to_string()
}

/// Validate and normalize an optional Scene theme color (`#RGB` or `#RRGGBB` -> lowercase `#rrggbb`).
pub fn validate_scene_color(raw: Option<&str>) -> Result<Option<String>, PluginApiError> {
    let Some(raw) = raw else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let Some(hex_digits) = trimmed.strip_prefix('#') else {
        return Err(PluginApiError::invalid_argument(format!(
            "Invalid scene color '{trimmed}' (expected #RGB or #RRGGBB hex)"
        )));
    };
    if !hex_digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(PluginApiError::invalid_argument(format!(
            "Invalid scene color '{trimmed}' (expected #RGB or #RRGGBB hex)"
        )));
    }
    match hex_digits.len() {
        3 => {
            let bytes = hex_digits.as_bytes();
            let expanded = format!(
                "#{}{}{}{}{}{}",
                (bytes[0] as char).to_ascii_lowercase(),
                (bytes[0] as char).to_ascii_lowercase(),
                (bytes[1] as char).to_ascii_lowercase(),
                (bytes[1] as char).to_ascii_lowercase(),
                (bytes[2] as char).to_ascii_lowercase(),
                (bytes[2] as char).to_ascii_lowercase(),
            );
            Ok(Some(expanded))
        }
        6 => Ok(Some(format!("#{}", hex_digits.to_ascii_lowercase()))),
        _ => Err(PluginApiError::invalid_argument(format!(
            "Invalid scene color '{trimmed}' (expected #RGB or #RRGGBB hex)"
        ))),
    }
}

fn allocate_scene_color(existing: &[SceneRecord], next_id: u32) -> String {
    let used: BTreeSet<String> = existing.iter().map(SceneRecord::resolved_color).collect();
    if let Some(&unused) = SCENE_COLOR_PALETTE.iter().find(|&&c| !used.contains(c)) {
        return unused.to_string();
    }
    default_scene_color(next_id, None)
}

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
    /// Optional Scene Color Signature (`#rrggbb` lowercase hex); falls back to palette default when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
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

    /// Resolved Scene Color Signature (`#rrggbb`), guaranteed non-empty.
    #[must_use]
    pub fn resolved_color(&self) -> String {
        self.color
            .as_deref()
            .and_then(|c| validate_scene_color(Some(c)).ok().flatten())
            .unwrap_or_else(|| default_scene_color(self.id, self.preset_key.as_deref()))
    }

    /// Four editable/deletable starter business scenes seeded once on first initialization.
    #[must_use]
    pub fn initial_presets(now: u64) -> Vec<Self> {
        [
            (1, "杂谈", "chat"),
            (2, "游戏", "game"),
            (3, "歌回", "singing"),
            (4, "一起看", "watch"),
        ]
        .into_iter()
        .map(|(id, name, key)| Self {
            id,
            name: name.to_string(),
            description: String::new(),
            slug: Some(key.to_string()),
            is_builtin: false,
            preset_key: Some(key.to_string()),
            color: Some(default_scene_color(id, Some(key))),
            created_at: now,
            updated_at: now,
        })
        .collect()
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
    pub color: String,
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

fn db_err(e: impl std::fmt::Display) -> PluginApiError {
    PluginApiError::internal(e.to_string())
}

fn scene_not_found_error(scene_id: u32) -> PluginApiError {
    PluginApiError::new(
        404u16,
        "SCENE_NOT_FOUND",
        format!("Scene #{scene_id} not found"),
    )
}

fn ensure_slug_unique(
    scenes: &[SceneRecord],
    slug: Option<&str>,
    exclude_id: Option<u32>,
) -> Result<(), PluginApiError> {
    if let Some(s) = slug
        && scenes.iter().any(|item| {
            exclude_id != Some(item.id)
                && item
                    .slug
                    .as_deref()
                    .is_some_and(|x| x.eq_ignore_ascii_case(s))
        })
    {
        return Err(PluginApiError::new(
            409u16,
            "SLUG_CONFLICT",
            format!("Scene slug '{s}' is already in use"),
        ));
    }
    Ok(())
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
        Self::migrate_legacy_scene_configs(&db);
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

    fn with_write_txn<T>(
        &self,
        f: impl FnOnce(&WriteTransaction) -> Result<T, PluginApiError>,
    ) -> Result<T, PluginApiError> {
        let write_txn = self.db.begin_write().map_err(db_err)?;
        let out = f(&write_txn)?;
        write_txn.commit().map_err(db_err)?;
        Ok(out)
    }

    fn rewrite_legacy_layout_default_pid(raw: &[u8]) -> Option<Vec<u8>> {
        let mut entry = serde_json::from_slice::<TypedEntry>(raw).ok()?;
        let layers = entry.value.get_mut("layers")?.as_array_mut()?;
        let mut changed = false;
        for layer in layers {
            let is_legacy = layer
                .get("plugin_id")
                .and_then(|v| v.as_str())
                .is_some_and(|s| s.trim().eq_ignore_ascii_case("default"));
            if is_legacy && let Some(obj) = layer.as_object_mut() {
                obj.insert(
                    "plugin_id".to_string(),
                    serde_json::Value::String("transparent-danmu".to_string()),
                );
                changed = true;
            }
        }
        changed.then(|| serde_json::to_vec(&entry).ok()).flatten()
    }

    /// Idempotent single-pass startup migration:
    /// 1. Moves legacy `(sid, "scene@1", "layout")` -> `(sid, "canvas@1", "layout")`.
    /// 2. Rewrites legacy `plugin_id: "default"` -> `"transparent-danmu"` inside saved layouts.
    /// 3. Moves legacy `(sid, "default@1", key)` -> `(sid, "transparent-danmu@1", key)`.
    fn migrate_legacy_scene_configs(db: &Database) {
        let Ok(write_txn) = db.begin_write() else {
            return;
        };
        let mut existing_canvas_layouts: BTreeSet<u32> = BTreeSet::new();
        let mut legacy_scene_layouts: Vec<(u32, Vec<u8>)> = Vec::new();
        let mut updated_canvas_layouts: Vec<(u32, Vec<u8>)> = Vec::new();
        let mut existing_danmu_keys: BTreeSet<(u32, String)> = BTreeSet::new();
        let mut legacy_default_entries: Vec<(u32, String, Vec<u8>)> = Vec::new();
        {
            let Ok(mut table) = write_txn.open_table(SCENE_CONFIGS_TABLE) else {
                return;
            };
            if let Ok(iter) = table.iter() {
                for item in iter.flatten() {
                    let (sid, domain, key) = item.0.value();
                    let val = item.1.value();
                    match (domain, key) {
                        ("canvas@1", "layout") => {
                            existing_canvas_layouts.insert(sid);
                            if let Some(bytes) = Self::rewrite_legacy_layout_default_pid(val) {
                                updated_canvas_layouts.push((sid, bytes));
                            }
                        }
                        ("scene@1", "layout") => legacy_scene_layouts.push((sid, val.to_vec())),
                        ("transparent-danmu@1", _) => {
                            existing_danmu_keys.insert((sid, key.to_string()));
                        }
                        ("default@1", _) => {
                            legacy_default_entries.push((sid, key.to_string(), val.to_vec()));
                        }
                        _ => {}
                    }
                }
            }
            if legacy_scene_layouts.is_empty()
                && updated_canvas_layouts.is_empty()
                && legacy_default_entries.is_empty()
            {
                return;
            }
            for (sid, bytes) in &updated_canvas_layouts {
                let _ = table.insert((*sid, "canvas@1", "layout"), bytes.as_slice());
            }
            for (sid, bytes) in legacy_scene_layouts {
                if !existing_canvas_layouts.contains(&sid) {
                    let migrated = Self::rewrite_legacy_layout_default_pid(&bytes).unwrap_or(bytes);
                    let _ = table.insert((sid, "canvas@1", "layout"), migrated.as_slice());
                }
                let _ = table.remove((sid, "scene@1", "layout"));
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
                        // Backfill Scene Color Signature for persisted scenes created before color support
                        rec.color = Some(rec.resolved_color());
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
        self.create_scene_inner(Some(clean_name), description, None, None)
    }

    /// Create a new custom Scene with optional display name (blank -> `场景 <next_id>`),
    /// optional unique English slug, and optional theme hex color (auto-assigned from palette if omitted).
    pub fn create_scene_with_options(
        &self,
        name: &str,
        description: &str,
        slug: Option<&str>,
        color: Option<&str>,
    ) -> Result<SceneRecord, PluginApiError> {
        let trimmed = name.trim();
        let explicit_name = (!trimmed.is_empty())
            .then(|| validate_scene_name(trimmed))
            .transpose()?;
        let clean_slug = validate_scene_slug(slug)?;
        let clean_color = validate_scene_color(color)?;
        self.create_scene_inner(explicit_name, description, clean_slug, clean_color)
    }

    fn create_scene_inner(
        &self,
        explicit_name: Option<String>,
        description: &str,
        clean_slug: Option<String>,
        clean_color: Option<String>,
    ) -> Result<SceneRecord, PluginApiError> {
        let clean_desc = validate_scene_description(description)?;

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        let existing = self.list();
        ensure_slug_unique(&existing, clean_slug.as_deref(), None)?;
        let next_id = allocate_next_scene_id(existing.iter().map(|s| &s.id));
        let clean_name = explicit_name.unwrap_or_else(|| format!("场景 {next_id}"));
        let final_color = clean_color.unwrap_or_else(|| allocate_scene_color(&existing, next_id));
        let now = now_unix_secs();
        let record = SceneRecord {
            id: next_id,
            name: clean_name,
            description: clean_desc,
            slug: clean_slug,
            is_builtin: false,
            preset_key: None,
            color: Some(final_color),
            created_at: now,
            updated_at: now,
        };
        let bytes = serde_json::to_vec(&record)
            .map_err(|e| PluginApiError::internal(format!("Failed to serialize scene: {e}")))?;

        self.with_write_txn(|txn| {
            txn.open_table(SCENES_TABLE)
                .map_err(db_err)?
                .insert(next_id, bytes.as_slice())
                .map_err(db_err)?;
            Ok(())
        })?;

        let mut next_list = existing;
        next_list.push(record.clone());
        next_list.sort_by_key(|s| s.id);
        self.scenes_tx.send_replace(next_list);
        Ok(record)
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
        self.update_scene_with_options(scene_id, name, description, slug, None)
    }

    /// Update a business Scene's display name, description, optional English `slug`, and optional `color`.
    ///
    /// - `color = None`: keep existing color unchanged
    /// - `color = Some(None)` or `Some(Some(""))`: reset to default palette color
    /// - `color = Some(Some(hex))`: validate & set normalized `#rrggbb` color
    pub fn update_scene_with_options(
        &self,
        scene_id: u32,
        name: &str,
        description: &str,
        slug: Option<Option<&str>>,
        color: Option<Option<&str>>,
    ) -> Result<SceneRecord, PluginApiError> {
        if scene_id == DEFAULT_SCENE_ID {
            return Err(scene_not_found_error(scene_id));
        }
        let clean_name = validate_scene_name(name)?;
        let clean_desc = validate_scene_description(description)?;
        let next_slug_opt = slug.map(validate_scene_slug).transpose()?;
        let next_color_opt = color.map(validate_scene_color).transpose()?;

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        let mut next_list = self.list();
        ensure_slug_unique(
            &next_list,
            next_slug_opt.as_ref().and_then(Option::as_deref),
            Some(scene_id),
        )?;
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
        if let Some(new_color) = next_color_opt {
            existing.color = Some(new_color.unwrap_or_else(|| {
                default_scene_color(existing.id, existing.preset_key.as_deref())
            }));
        }
        existing.updated_at = now_unix_secs();
        let updated = existing.clone();

        let bytes = serde_json::to_vec(&updated)
            .map_err(|e| PluginApiError::internal(format!("Failed to serialize scene: {e}")))?;
        self.with_write_txn(|txn| {
            txn.open_table(SCENES_TABLE)
                .map_err(db_err)?
                .insert(scene_id, bytes.as_slice())
                .map_err(db_err)?;
            Ok(())
        })?;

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

        let (affected_domains, deleted_entries) = self.with_write_txn(|txn| {
            txn.open_table(SCENES_TABLE)
                .map_err(db_err)?
                .remove(scene_id)
                .map_err(db_err)?;

            let mut cfg_tbl = txn.open_table(SCENE_CONFIGS_TABLE).map_err(db_err)?;
            let mut affected_domains = BTreeSet::new();
            let mut keys_to_remove = Vec::new();
            for item in cfg_tbl.iter().map_err(db_err)? {
                let (k, _) = item.map_err(db_err)?;
                let (sid, domain, key) = k.value();
                if sid == scene_id {
                    affected_domains.insert(domain.to_string());
                    keys_to_remove.push((sid, domain.to_string(), key.to_string()));
                }
            }
            for (sid, domain, key) in &keys_to_remove {
                cfg_tbl
                    .remove((*sid, domain.as_str(), key.as_str()))
                    .map_err(db_err)?;
            }
            Ok((affected_domains, keys_to_remove.len()))
        })?;

        next_list.remove(pos);
        self.scenes_tx.send_replace(next_list);
        self.notify_config_changed();

        Ok(DeletedSceneResult {
            scene_id,
            affected_namedomains: affected_domains.into_iter().collect(),
            deleted_entries,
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
        let read_txn = self.db.begin_read().map_err(db_err)?;
        let table = match read_txn.open_table(SCENE_CONFIGS_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return Ok(BTreeMap::new()),
            Err(e) => return Err(db_err(e)),
        };

        let mut out = BTreeMap::new();
        for item in table.iter().map_err(db_err)? {
            let (k, v) = item.map_err(db_err)?;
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
        let mut res = self.mset_scene_entries(
            scene_id,
            namedomain,
            BTreeMap::from([(key.to_string(), input)]),
            parsed_defaults,
        )?;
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

        let validated: Vec<(String, TypedEntry, Vec<u8>)> = entries
            .into_iter()
            .map(|(key, input)| {
                let (entry, bytes) = validate_scene_entry(&key, input, parsed_defaults)?;
                Ok((key, entry, bytes))
            })
            .collect::<Result<_, PluginApiError>>()?;

        self.with_write_txn(|txn| {
            let mut table = txn.open_table(SCENE_CONFIGS_TABLE).map_err(db_err)?;
            for (key, _, bytes) in &validated {
                table
                    .insert((scene_id, namedomain, key.as_str()), bytes.as_slice())
                    .map_err(db_err)?;
            }
            Ok(())
        })?;

        self.notify_config_changed();
        Ok(validated.into_iter().map(|(k, e, _)| (k, e)).collect())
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
                "Invalid config key '{key}'"
            )));
        }

        let _guard = self
            .write_lock
            .lock()
            .expect("SceneStore write_lock poisoned");
        if !self.contains(scene_id) {
            return Err(scene_not_found_error(scene_id));
        }

        let existed = self.with_write_txn(|txn| {
            Ok(txn
                .open_table(SCENE_CONFIGS_TABLE)
                .map_err(db_err)?
                .remove((scene_id, namedomain, key))
                .map_err(db_err)?
                .is_some())
        })?;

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

        let removed_count = self.with_write_txn(|txn| {
            let mut table = txn.open_table(SCENE_CONFIGS_TABLE).map_err(db_err)?;
            let mut keys_to_remove = Vec::new();
            for item in table.iter().map_err(db_err)? {
                let (k, _) = item.map_err(db_err)?;
                let (sid, domain, key) = k.value();
                if sid == scene_id && domain == namedomain {
                    keys_to_remove.push(key.to_string());
                }
            }
            for key in &keys_to_remove {
                table
                    .remove((scene_id, namedomain, key.as_str()))
                    .map_err(db_err)?;
            }
            Ok(keys_to_remove.len())
        })?;

        if removed_count > 0 {
            self.notify_config_changed();
        }
        Ok(removed_count)
    }

    /// Extract unique non-`scene`/non-`canvas` `plugin_id`s referenced by a scene `layout` JSON value.
    fn extract_canvas_referenced_plugin_ids(layout_value: &serde_json::Value) -> BTreeSet<String> {
        layout_value
            .get("layers")
            .and_then(|v| v.as_array())
            .into_iter()
            .flatten()
            .filter_map(|layer| {
                layer
                    .get("plugin_id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
            })
            .filter(|pid| {
                !pid.is_empty()
                    && !pid.eq_ignore_ascii_case("scene")
                    && !pid.eq_ignore_ascii_case("canvas")
            })
            .map(|pid| {
                if pid.eq_ignore_ascii_case("default") {
                    "transparent-danmu".to_string()
                } else {
                    pid.to_string()
                }
            })
            .collect()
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
        let read_txn = self.db.begin_read().map_err(db_err)?;
        let table = match read_txn.open_table(SCENE_CONFIGS_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return Ok(CustomSceneSnapshot::default()),
            Err(e) => return Err(db_err(e)),
        };

        let canvas_namedomain = plugins
            .get("canvas")
            .or_else(|| plugins.resolve_target(None, "canvas"))
            .or_else(|| plugins.get("scene"))
            .map(|p| p.namedomain);

        let mut snapshot = CustomSceneSnapshot::default();
        for item in table.iter().map_err(db_err)? {
            let (k, v) = item.map_err(db_err)?;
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

            let is_layout_domain = canvas_namedomain.as_deref() == Some(domain)
                || domain.starts_with("canvas@")
                || domain.starts_with("scene@");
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
        mut by_domain: BTreeMap<String, Vec<String>>,
        canvas_refs: BTreeSet<String>,
    ) -> Vec<ScenePluginUsage> {
        let all_domains: BTreeSet<String> = by_domain
            .keys()
            .cloned()
            .chain(canvas_refs.iter().cloned())
            .collect();
        let mut usages: Vec<ScenePluginUsage> = all_domains
            .into_iter()
            .map(|namedomain| {
                let mut keys = by_domain.remove(&namedomain).unwrap_or_default();
                keys.sort();
                let display = resolve_requester_display(plugins, &namedomain);
                let label = display
                    .name
                    .or_else(|| display.plugin_name.clone())
                    .unwrap_or_else(|| namedomain.clone());
                let referenced_by_canvas = canvas_refs.contains(&namedomain);
                ScenePluginUsage {
                    namedomain,
                    plugin_name: display.plugin_name,
                    name: label,
                    installed: display.installed,
                    override_count: keys.len(),
                    keys,
                    referenced_by_canvas,
                }
            })
            .collect();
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
        let mut active_by_scene: BTreeMap<u32, crate::active_plugins::SceneActiveSummaryDto> =
            crate::active_plugins::compute_global_active_plugins(
                active_scene,
                self,
                plugins,
                instances,
            )
            .scenes
            .into_iter()
            .map(|item| (item.scene_id, item))
            .collect();

        self.list()
            .into_iter()
            .map(|s| {
                let url_key = s.url_key();
                let color = s.resolved_color();
                let by_domain = custom.override_keys.remove(&s.id).unwrap_or_default();
                let canvas_refs = custom.canvas_ref_domains.remove(&s.id).unwrap_or_default();
                let usages = Self::build_custom_scene_usages(plugins, by_domain, canvas_refs);
                let override_count = usages.iter().map(|u| u.override_count).sum();
                let (active_plugin_count, active_plugins) =
                    active_by_scene.remove(&s.id).map_or((0, Vec::new()), |a| {
                        (a.active_plugin_count, a.active_plugins)
                    });
                SceneSummaryDto {
                    id: s.id,
                    name: s.name,
                    description: s.description,
                    slug: s.slug,
                    url_key,
                    is_builtin: false,
                    preset_key: s.preset_key,
                    color,
                    created_at: s.created_at,
                    updated_at: s.updated_at,
                    is_active: s.id == active_scene,
                    plugin_count: active_plugin_count,
                    active_plugin_count,
                    active_plugins,
                    override_count,
                    plugins: usages,
                }
            })
            .collect()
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
    use crate::test_util::{TempDirGuard, repo_html_dir};
    use serde_json::json;

    fn temp_db(tag: &str) -> (TempDirGuard, Arc<Database>) {
        let dir = TempDirGuard::new(&format!("scene_test_{tag}"));
        let db = db::open_database(&dir.join("dambo.redb")).unwrap();
        (dir, db)
    }

    fn typed(data_type: DataType, value: serde_json::Value) -> TypedEntry {
        TypedEntry {
            data_type,
            value,
            meta: None,
        }
    }

    fn w_in(data_type: Option<DataType>, value: serde_json::Value) -> WriteEntryInput {
        WriteEntryInput {
            data_type,
            value,
            meta: None,
        }
    }

    fn layer(id: &str, pid: &str, z: u32, use_def: Option<bool>) -> serde_json::Value {
        let mut o = json!({"id":id,"plugin_id":pid,"name":id,"x":0,"y":0,"width":420,"height":720,"z_index":z,"scale":1,"opacity":1,"visible":true});
        if let Some(f) = use_def {
            o["use_default_params"] = json!(f);
        }
        o
    }

    #[test]
    fn test_parse_and_append_scene_query() {
        for (i, exp) in [
            (None, Some(0)),
            (Some(""), Some(0)),
            (Some("0"), Some(0)),
            (Some("1"), Some(1)),
            (Some("general"), None),
            (Some("chat"), None),
            (Some("-1"), None),
        ] {
            assert_eq!(parse_scene_query(i), exp, "input={i:?}");
        }
        for (s, ok) in [
            ("chat", true),
            ("Game_2", true),
            ("general", false),
            ("default", false),
            ("new", false),
            ("123", false),
        ] {
            assert_eq!(is_valid_scene_slug_syntax(s), ok, "slug={s}");
        }
        assert_eq!(
            append_scene_query("http://localhost:3838/p/", 0),
            "http://localhost:3838/p/"
        );
        for (url, r, exp) in [
            (
                "http://localhost:3838/p/",
                Some("chat"),
                "http://localhost:3838/p/?scene=chat",
            ),
            ("/p/m?embed=1", Some("game"), "/p/m?embed=1&scene=game"),
            ("/p/m#tab=config", Some("3"), "/p/m?scene=3#tab=config"),
            ("/p/", Some("general"), "/p/"),
        ] {
            assert_eq!(append_scene_query_ref(url, r), exp, "url={url}");
        }
    }

    #[test]
    fn test_smallest_positive_id_allocation_and_cascade_cleanup() {
        let (_dir, db) = temp_db("alloc_cascade");
        let st = SceneStore::from_db(db.clone());

        let init = st.list();
        assert_eq!(init.len(), 4);
        for (i, (id, slug)) in [(1, "chat"), (2, "game"), (3, "singing"), (4, "watch")]
            .into_iter()
            .enumerate()
        {
            let s = &init[i];
            assert!(
                s.id == id
                    && s.slug.as_deref() == Some(slug)
                    && s.preset_key.as_deref() == Some(slug)
            );
            assert!(s.url_key() == slug && !s.is_builtin);
        }
        assert!(!st.contains(0) && st.resolve_scene_ref("0").is_none());
        assert!(st.resolve_scene_ref("general").is_none());
        assert_eq!(st.resolve_scene_ref("CHAT").unwrap().id, 1);
        assert_eq!(st.resolve_scene_ref("1").unwrap().id, 1);
        assert!(st.update_scene_with_slug(0, "r", "", None).is_err());
        assert!(st.delete_scene_cascade(0).is_err());

        let ren = st
            .update_scene_with_slug(2, "FPS专场", "高帧率", None)
            .unwrap();
        assert!(
            ren.name == "FPS专场"
                && ren.preset_key.is_none()
                && ren.slug.as_deref() == Some("game")
        );
        let err = st
            .create_scene_with_options("冲突", "", Some("CHAT"), None)
            .unwrap_err();
        assert_eq!(err.code, "SLUG_CONFLICT");
        let s5 = st
            .create_scene_with_options("联动", "", Some("Collab"), None)
            .unwrap();
        assert!(s5.id == 5 && s5.slug.as_deref() == Some("collab"));
        assert_eq!(st.resolve_scene_ref("collab").unwrap().id, 5);

        let defs = BTreeMap::from([
            ("font_size".into(), typed(DataType::Number, json!(14))),
            ("theme".into(), typed(DataType::String, json!("dark"))),
        ]);
        let put = |nd, k, v| st.put_scene_entry(1, nd, k, w_in(None, v), &defs);
        put("transparent-danmu@1", "font_size", json!(20)).unwrap();
        put("sc-ticker@1", "theme", json!("neon")).unwrap();
        assert!(put("transparent-danmu@1", "font_size", json!("bad")).is_err());

        let del = st.delete_scene_cascade(1).unwrap();
        assert_eq!((del.scene_id, del.deleted_entries), (1, 2));
        assert_eq!(
            del.affected_namedomains,
            ["sc-ticker@1", "transparent-danmu@1"]
        );
        assert!(
            st.get_scene_overrides(1, "transparent-danmu@1")
                .unwrap()
                .is_empty()
        );

        for sid in [2, 3, 4, 5] {
            st.delete_scene_cascade(sid).unwrap();
        }
        drop(st);
        let rel = SceneStore::from_db(db);
        assert!(rel.list().is_empty());
        let s1 = rel.create_scene_with_options("", "", None, None).unwrap();
        assert!(s1.id == 1 && s1.name == "场景 1" && s1.slug.is_none() && s1.url_key() == "1");
        assert!(
            rel.get_scene_overrides(1, "transparent-danmu@1")
                .unwrap()
                .is_empty()
        );
        assert!(
            rel.get_scene_overrides(1, "sc-ticker@1")
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn test_merge_config_three_tier_sparse_inheritance() {
        let base: BTreeMap<String, ConfigEntryView> = serde_json::from_value(json!({"font_size":{"type":"number","value":16,"is_overridden":true},"opacity":{"type":"number","value":0.8,"is_overridden":false},"theme":{"type":"string","value":"dark","is_overridden":true}})).unwrap();
        let ov = BTreeMap::from([(
            "theme".into(),
            typed(DataType::String, json!("transparent")),
        )]);
        let merged = merge_config_for_scene(1, base, ov);
        for (k, val, overridden, src) in [
            (
                "font_size",
                json!(16),
                false,
                SceneConfigSource::GeneralScene,
            ),
            (
                "opacity",
                json!(0.8),
                false,
                SceneConfigSource::PluginDefault,
            ),
            (
                "theme",
                json!("transparent"),
                true,
                SceneConfigSource::SceneOverride,
            ),
        ] {
            let e = &merged[k];
            assert!(
                e.value == val && e.is_overridden == overridden && e.source == src,
                "key={k}"
            );
        }
    }

    #[tokio::test]
    async fn test_canvas_layout_references_and_anti_nesting() {
        let (_dir, db) = temp_db("scene_refs");
        let st = SceneStore::from_db(db.clone());
        let pstore = db::open_plugin_store_from_db(db.clone()).unwrap();
        let inst = crate::presence::InstanceRegistry::new();
        let plugins = PluginRegistry::new(repo_html_dir());
        let cp = plugins.get("canvas").unwrap();

        let mut rev_rx = st.subscribe_config_rev();
        let init_rev = *rev_rx.borrow();
        let layout = json!({"resolution":{"width":1920,"height":1080},"layers":[layer("l-bg","background",0,None),layer("l-1","transparent-danmu",1,Some(false)),layer("l-2","scoreboard",2,Some(true)),layer("l-self","scene",3,None),layer("l-leg","canvas",4,None)]});
        let put_l = |sid, nd, v| {
            let i = w_in(Some(DataType::Struct), v);
            st.put_scene_entry(sid, nd, "layout", i, &cp.parsed_defaults)
                .unwrap()
        };
        put_l(1, &cp.namedomain, layout);
        assert!(*rev_rx.borrow_and_update() > init_rev);

        let async_s = st
            .list_summaries(1, &plugins, &pstore, &inst)
            .await
            .unwrap();
        let sync_s = st.list_summaries_sync(1, &plugins, &pstore, &inst);
        for sums in [&async_s, &sync_s] {
            assert!(sums.iter().all(|s| s.id > 0));
            let s1 = sums.iter().find(|s| s.id == 1).unwrap();
            assert!(s1.url_key == "chat" && s1.plugin_count == 3 && s1.active_plugin_count == 3);
            let u = |n: &str| {
                s1.plugins
                    .iter()
                    .find(|x| x.plugin_name.as_deref() == Some(n))
                    .unwrap()
            };
            assert!(u("transparent-danmu").referenced_by_canvas);
            assert_eq!(u("transparent-danmu").override_count, 0);
            assert!(u("scoreboard").referenced_by_canvas);
            assert!(!u("canvas").referenced_by_canvas && u("canvas").override_count == 1);

            let s2 = sums.iter().find(|s| s.id == 2).unwrap();
            assert!(s2.plugin_count == 0 && s2.active_plugin_count == 0);
            assert!(s2.plugins.iter().all(|x| !x.referenced_by_canvas));
        }

        let leg = json!({"resolution":{"width":1920,"height":1080},"layers":[layer("l-l","default",1,None)]});
        put_l(2, "scene@1", leg);
        let b_in = w_in(Some(DataType::Bool), json!(false));
        st.put_scene_entry(2, "default@1", "show_avatar", b_in, &BTreeMap::new())
            .unwrap();

        let mig = SceneStore::from_db(db);
        let c1 = mig.get_scene_overrides(2, "canvas@1").unwrap();
        assert_eq!(
            c1["layout"].value["layers"][0]["plugin_id"],
            json!("transparent-danmu")
        );
        assert!(mig.get_scene_overrides(2, "scene@1").unwrap().is_empty());
        let td1 = mig.get_scene_overrides(2, "transparent-danmu@1").unwrap();
        assert_eq!(td1["show_avatar"].value, json!(false));
        assert!(mig.get_scene_overrides(2, "default@1").unwrap().is_empty());
    }
}
