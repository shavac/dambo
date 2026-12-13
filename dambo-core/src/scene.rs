use crate::active_plugins::{SceneActivePluginDto, compute_global_active_plugins};
use crate::db::{APP_META_TABLE, KEY_SCENES_PRESETS_SEEDED, SCENE_CONFIGS_TABLE, SCENES_TABLE};
use crate::model::now_unix_ms;
use crate::plugin::{PluginApiError, PluginRegistry};
use crate::plugin_hub::resolve_requester_display;
use pekv::redb::{Database, ReadableTable, TableError, WriteTransaction};
use pekv_web::schema::{
    infer_data_type, serialize_and_check_entry_size, validate_schema_definition,
    validate_value_against,
};
use pekv_web::{
    ConfigEntryView, DataMeta, DataType, TypedEntry, WebStateStore, WriteEntryInput, is_valid_key,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, MutexGuard};
use tokio::sync::watch;

pub const DEFAULT_SCENE_ID: u32 = 0;
pub const SCENE_CONFIG_WATCH_TOPIC: &str = "dambo-scene-cfg";
pub const ACTIVE_SCENE_WATCH_TOPIC: &str = "dambo-active-scene";
pub const MAX_SCENE_NAME_CHARS: usize = 64;
pub const MAX_SCENE_DESC_CHARS: usize = 256;
pub const MAX_SCENE_SLUG_LEN: usize = 32;
const RESERVED_SCENE_SLUGS: &[&str] = &["new", "general", "default", "null", "none"];
pub const SCENE_COLOR_PALETTE: &[&str] = &[
    "#38bdf8", "#a855f7", "#fb7185", "#f59e0b", "#10b981", "#6366f1", "#ef4444", "#facc15",
    "#ec4899", "#14b8a6",
];

type ApiResult<T> = Result<T, PluginApiError>;
type SceneCfgMap = BTreeMap<u32, BTreeMap<String, Vec<String>>>;
type CanvasRefMap = BTreeMap<u32, BTreeSet<String>>;

fn now_secs() -> u64 {
    now_unix_ms() / 1000
}
fn db_err(e: impl std::fmt::Display) -> PluginApiError {
    PluginApiError::internal(e.to_string())
}
fn bad_arg(msg: impl Into<String>) -> PluginApiError {
    PluginApiError::invalid_argument(msg)
}
fn not_found(id: impl std::fmt::Display) -> PluginApiError {
    PluginApiError::new(404u16, "SCENE_NOT_FOUND", format!("Scene {id} not found"))
}
fn default_scene_visible() -> bool {
    true
}

pub fn default_scene_color(id: u32, preset: Option<&str>) -> String {
    let idx = match preset {
        Some("host") => 4,
        Some("chat") => 0,
        Some("game") => 1,
        Some("sing") => 2,
        Some("watch") => 3,
        _ => (id.saturating_sub(1) as usize) % SCENE_COLOR_PALETTE.len(),
    };
    SCENE_COLOR_PALETTE[idx].into()
}

pub fn validate_scene_color(raw: Option<&str>) -> ApiResult<Option<String>> {
    let Some(t) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let err = || {
        bad_arg(format!(
            "Invalid scene color '{t}' (expected #RGB or #RRGGBB)"
        ))
    };
    let hex = t
        .strip_prefix('#')
        .filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(err)?;
    match hex.len() {
        3 => {
            let exp: String = hex
                .chars()
                .flat_map(|c| [c.to_ascii_lowercase(); 2])
                .collect();
            Ok(Some(format!("#{exp}")))
        }
        6 => Ok(Some(format!("#{}", hex.to_ascii_lowercase()))),
        _ => Err(err()),
    }
}

pub fn is_valid_scene_slug_syntax(raw: &str) -> bool {
    let l = raw.trim().to_ascii_lowercase();
    if l.is_empty() || l.len() > MAX_SCENE_SLUG_LEN || RESERVED_SCENE_SLUGS.contains(&l.as_str()) {
        return false;
    }
    let mut b = l.bytes();
    b.next().is_some_and(|c| c.is_ascii_lowercase())
        && b.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b'-'))
}

pub fn validate_scene_slug(raw: Option<&str>) -> ApiResult<Option<String>> {
    let Some(t) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let l = t.to_ascii_lowercase();
    if !is_valid_scene_slug_syntax(&l) {
        return Err(bad_arg(format!("Invalid scene slug '{t}'")));
    }
    Ok(Some(l))
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneRecord {
    pub id: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    #[serde(default)]
    pub is_builtin: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default = "default_scene_visible")]
    pub visible: bool,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
}

impl SceneRecord {
    pub fn url_key(&self) -> String {
        self.slug
            .as_deref()
            .filter(|s| !s.is_empty())
            .map_or_else(|| self.id.to_string(), str::to_string)
    }
    pub fn resolved_color(&self) -> String {
        self.color
            .as_deref()
            .and_then(|c| validate_scene_color(Some(c)).ok().flatten())
            .unwrap_or_else(|| default_scene_color(self.id, self.preset_key.as_deref()))
    }
    pub fn initial_presets(now: u64) -> Vec<Self> {
        [
            (1, "后台", "host"),
            (2, "杂谈", "chat"),
            (3, "游戏", "game"),
            (4, "歌回", "sing"),
            (5, "鉴赏", "watch"),
        ]
        .into_iter()
        .map(|(id, name, key)| Self {
            id,
            name: name.into(),
            description: String::new(),
            slug: Some(key.into()),
            is_builtin: false,
            preset_key: Some(key.into()),
            color: Some(default_scene_color(id, Some(key))),
            visible: true,
            created_at: now,
            updated_at: now,
        })
        .collect()
    }
}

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
    #[serde(default = "default_scene_visible")]
    pub visible: bool,
    pub created_at: u64,
    pub updated_at: u64,
    pub is_active: bool,
    pub plugin_count: usize,
    pub active_plugin_count: usize,
    pub active_plugins: Vec<SceneActivePluginDto>,
    pub override_count: usize,
    pub plugins: Vec<ScenePluginUsage>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SceneConfigSource {
    PluginDefault,
    GeneralScene,
    SceneOverride,
}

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

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeletedSceneResult {
    pub scene_id: u32,
    pub affected_namedomains: Vec<String>,
    pub deleted_entries: usize,
}

pub fn parse_scene_query(raw: Option<&str>) -> Option<u32> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        None => Some(DEFAULT_SCENE_ID),
        Some(s) => s.parse().ok(),
    }
}
pub fn append_scene_query_ref(base: &str, sref: Option<&str>) -> String {
    let Some(clean) = sref
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "0" && !s.eq_ignore_ascii_case("general"))
    else {
        return base.into();
    };
    let (head, hash) = base.find('#').map_or((base, ""), |i| base.split_at(i));
    let sep = if head.contains('?') { '&' } else { '?' };
    format!("{head}{sep}scene={clean}{hash}")
}
pub fn allocate_next_scene_id<'a>(ids: impl IntoIterator<Item = &'a u32>) -> u32 {
    let used: BTreeSet<u32> = ids.into_iter().copied().collect();
    (1u32..).find(|c| !used.contains(c)).unwrap_or(u32::MAX)
}

pub fn merge_config_for_scene(
    scene_id: u32,
    default_merged: BTreeMap<String, ConfigEntryView>,
    scene_overrides: BTreeMap<String, TypedEntry>,
) -> BTreeMap<String, SceneConfigEntryView> {
    let mut out: BTreeMap<_, _> = default_merged
        .into_iter()
        .map(|(k, b)| {
            let source = if b.is_overridden {
                SceneConfigSource::GeneralScene
            } else {
                SceneConfigSource::PluginDefault
            };
            let is_overridden = scene_id == DEFAULT_SCENE_ID && b.is_overridden;
            (
                k,
                SceneConfigEntryView {
                    data_type: b.data_type,
                    value: b.value,
                    meta: b.meta,
                    is_overridden,
                    source,
                },
            )
        })
        .collect();
    if scene_id > DEFAULT_SCENE_ID {
        for (k, ov) in scene_overrides {
            let meta = ov.meta.or_else(|| out.get(&k).and_then(|e| e.meta.clone()));
            let v = SceneConfigEntryView {
                data_type: ov.data_type,
                value: ov.value,
                meta,
                is_overridden: true,
                source: SceneConfigSource::SceneOverride,
            };
            out.insert(k, v);
        }
    }
    out
}

fn validate_text(raw: &str, max: usize, lbl: &str, allow_empty: bool) -> ApiResult<String> {
    let c = raw.trim();
    if !allow_empty && c.is_empty() {
        return Err(bad_arg(format!("{lbl} cannot be empty")));
    }
    if c.chars().count() > max {
        return Err(bad_arg(format!("{lbl} exceeds maximum {max} characters")));
    }
    Ok(c.into())
}

fn validate_entry(
    key: &str,
    inp: WriteEntryInput,
    defs: &BTreeMap<String, TypedEntry>,
) -> ApiResult<(TypedEntry, Vec<u8>)> {
    if !is_valid_key(key) {
        return Err(bad_arg(format!("Invalid config key '{key}'")));
    }
    let (data_type, meta) = if let Some(def) = defs.get(key) {
        if inp.data_type.is_some_and(|ty| ty != def.data_type) {
            return Err(bad_arg(format!(
                "Config key '{key}' expects {:?}",
                def.data_type
            )));
        }
        (def.data_type, def.meta.clone())
    } else {
        let dt = inp
            .data_type
            .map_or_else(|| infer_data_type(&inp.value), Ok)?;
        validate_schema_definition(dt, inp.meta.as_ref(), 0)?;
        (dt, inp.meta)
    };
    validate_value_against(data_type, meta.as_ref(), &inp.value, 0, key)?;
    let entry = TypedEntry {
        data_type,
        value: inp.value,
        meta,
    };
    let bytes = serialize_and_check_entry_size(&entry)?;
    Ok((entry, bytes))
}

fn remove_scene_entries(
    txn: &WriteTransaction,
    sid: u32,
    only_dom: Option<&str>,
) -> ApiResult<(BTreeSet<String>, usize)> {
    let mut tbl = txn.open_table(SCENE_CONFIGS_TABLE).map_err(db_err)?;
    let keys: Vec<(String, String)> = tbl
        .iter()
        .map_err(db_err)?
        .filter_map(|item| {
            let (k, _) = item.ok()?;
            let (s, d, key) = k.value();
            (s == sid && only_dom.is_none_or(|o| o == d)).then(|| (d.into(), key.into()))
        })
        .collect();
    let mut doms = BTreeSet::new();
    for (dom, key) in &keys {
        doms.insert(dom.clone());
        tbl.remove((sid, dom.as_str(), key.as_str()))
            .map_err(db_err)?;
    }
    Ok((doms, keys.len()))
}

fn ensure_slug_unique(
    scenes: &[SceneRecord],
    slug: Option<&str>,
    excl: Option<u32>,
) -> ApiResult<()> {
    let Some(s) = slug else { return Ok(()) };
    if scenes
        .iter()
        .any(|i| excl != Some(i.id) && i.slug.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(s)))
    {
        return Err(PluginApiError::new(
            409u16,
            "SLUG_CONFLICT",
            format!("Scene slug '{s}' is already in use"),
        ));
    }
    Ok(())
}

pub struct SceneStore {
    db: Arc<Database>,
    write_lock: Mutex<()>,
    scenes_tx: watch::Sender<Vec<SceneRecord>>,
    config_rev_tx: watch::Sender<u64>,
}

impl SceneStore {
    pub fn from_db(db: Arc<Database>) -> Self {
        Self::seed_presets(&db);
        let (scenes_tx, _) = watch::channel(Self::load_all(&db));
        let (config_rev_tx, _) = watch::channel(0u64);
        Self {
            db,
            write_lock: Mutex::new(()),
            scenes_tx,
            config_rev_tx,
        }
    }

    fn with_txn<T>(&self, f: impl FnOnce(&WriteTransaction) -> ApiResult<T>) -> ApiResult<T> {
        let txn = self.db.begin_write().map_err(db_err)?;
        let out = f(&txn)?;
        txn.commit().map_err(db_err)?;
        Ok(out)
    }

    fn mutate_scene(
        &self,
        f: impl FnOnce(&mut Vec<SceneRecord>) -> ApiResult<SceneRecord>,
    ) -> ApiResult<SceneRecord> {
        let _g = self.write_lock.lock().expect("SceneStore poisoned");
        let mut list = self.list();
        let rec = f(&mut list)?;
        let bytes = serde_json::to_vec(&rec).map_err(db_err)?;
        self.with_txn(|txn| {
            txn.open_table(SCENES_TABLE)
                .map_err(db_err)?
                .insert(rec.id, bytes.as_slice())
                .map_err(db_err)?;
            Ok(())
        })?;
        self.scenes_tx.send_replace(list);
        Ok(rec)
    }

    fn lock_custom(&self, id: u32, op: &str) -> ApiResult<MutexGuard<'_, ()>> {
        if id == DEFAULT_SCENE_ID {
            return Err(bad_arg(format!(
                "Default scene {op} must target persist/config"
            )));
        }
        let g = self.write_lock.lock().expect("SceneStore poisoned");
        if !self.contains(id) {
            return Err(not_found(format!("#{id}")));
        }
        Ok(g)
    }

    fn scan_configs(&self, mut f: impl FnMut(u32, &str, &str, &[u8])) -> ApiResult<()> {
        let txn = self.db.begin_read().map_err(db_err)?;
        let tbl = match txn.open_table(SCENE_CONFIGS_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return Ok(()),
            Err(e) => return Err(db_err(e)),
        };
        for item in tbl.iter().map_err(db_err)? {
            let (k, v) = item.map_err(db_err)?;
            let (sid, dom, key) = k.value();
            f(sid, dom, key, v.value());
        }
        Ok(())
    }

    fn seed_presets(db: &Database) {
        let Ok(txn) = db.begin_write() else { return };
        let seeded = txn
            .open_table(APP_META_TABLE)
            .ok()
            .is_some_and(|t| t.get(KEY_SCENES_PRESETS_SEEDED).ok().flatten().is_some());
        {
            let mut stbl = txn.open_table(SCENES_TABLE).ok();
            let _ = txn.open_table(SCENE_CONFIGS_TABLE);
            if !seeded {
                if let Some(ref mut tbl) = stbl
                    && tbl.iter().ok().is_none_or(|mut it| it.next().is_none())
                {
                    for p in SceneRecord::initial_presets(now_secs()) {
                        if let Ok(b) = serde_json::to_vec(&p) {
                            let _ = tbl.insert(p.id, b.as_slice());
                        }
                    }
                }
                if let Ok(mut meta) = txn.open_table(APP_META_TABLE) {
                    let _ = meta.insert(KEY_SCENES_PRESETS_SEEDED, b"1".as_slice());
                }
            }
        }
        let _ = txn.commit();
    }

    fn load_all(db: &Database) -> Vec<SceneRecord> {
        let Ok(txn) = db.begin_read() else {
            return Vec::new();
        };
        let Ok(tbl) = txn.open_table(SCENES_TABLE) else {
            return Vec::new();
        };
        let mut by_id = BTreeMap::new();
        for (k, v) in tbl.iter().into_iter().flatten().flatten() {
            let id = k.value();
            if id != DEFAULT_SCENE_ID
                && let Ok(mut rec) = serde_json::from_slice::<SceneRecord>(v.value())
            {
                (rec.id, rec.is_builtin) = (id, false);
                rec.slug = rec
                    .slug
                    .as_deref()
                    .and_then(|s| validate_scene_slug(Some(s)).ok().flatten());
                rec.color = Some(rec.resolved_color());
                by_id.insert(id, rec);
            }
        }
        by_id.into_values().collect()
    }

    pub fn list(&self) -> Vec<SceneRecord> {
        self.scenes_tx.borrow().clone()
    }
    pub fn get_by_id(&self, id: u32) -> Option<SceneRecord> {
        (id > DEFAULT_SCENE_ID)
            .then(|| self.scenes_tx.borrow().iter().find(|s| s.id == id).cloned())
            .flatten()
    }
    pub fn resolve_scene_ref(&self, raw: &str) -> Option<SceneRecord> {
        let t = raw.trim();
        if t.is_empty() || t == "0" || t.eq_ignore_ascii_case("general") {
            return None;
        }
        if let Ok(id) = t.parse::<u32>() {
            return self.get_by_id(id);
        }
        self.scenes_tx
            .borrow()
            .iter()
            .find(|s| {
                s.slug
                    .as_deref()
                    .is_some_and(|sl| sl.eq_ignore_ascii_case(t))
            })
            .cloned()
    }
    pub fn url_key_for_id(&self, id: u32) -> Option<String> {
        (id > DEFAULT_SCENE_ID).then(|| {
            self.get_by_id(id)
                .map_or_else(|| id.to_string(), |s| s.url_key())
        })
    }
    pub fn slug_for_id(&self, id: u32) -> Option<String> {
        self.get_by_id(id).and_then(|s| s.slug)
    }
    pub fn subscribe(&self) -> watch::Receiver<Vec<SceneRecord>> {
        self.scenes_tx.subscribe()
    }
    pub fn subscribe_config_rev(&self) -> watch::Receiver<u64> {
        self.config_rev_tx.subscribe()
    }
    pub fn notify_config_changed(&self) {
        self.config_rev_tx.send_modify(|r| *r = r.wrapping_add(1));
    }
    pub fn contains(&self, id: u32) -> bool {
        id > DEFAULT_SCENE_ID && self.scenes_tx.borrow().iter().any(|s| s.id == id)
    }
    pub fn resolve_effective_read_scene(&self, req: Option<u32>) -> u32 {
        req.filter(|&id| self.contains(id))
            .unwrap_or(DEFAULT_SCENE_ID)
    }
    pub fn resolve_effective_read_scene_ref(&self, raw: Option<&str>) -> u32 {
        raw.and_then(|r| self.resolve_scene_ref(r))
            .map_or(DEFAULT_SCENE_ID, |r| r.id)
    }
    pub fn resolve_write_scene_query(&self, raw: Option<&str>) -> ApiResult<u32> {
        let Some(t) = raw.map(str::trim).filter(|s| !s.is_empty() && *s != "0") else {
            return Ok(DEFAULT_SCENE_ID);
        };
        self.resolve_scene_ref(t)
            .map(|r| r.id)
            .ok_or_else(|| not_found(format!("'{t}'")))
    }

    pub fn create_scene_with_options(
        &self,
        name: &str,
        desc: &str,
        slug: Option<&str>,
        color: Option<&str>,
    ) -> ApiResult<SceneRecord> {
        let explicit = (!name.trim().is_empty())
            .then(|| validate_text(name, MAX_SCENE_NAME_CHARS, "Scene name", false))
            .transpose()?;
        let description = validate_text(desc, MAX_SCENE_DESC_CHARS, "Scene description", true)?;
        let (clean_slug, clean_color) = (validate_scene_slug(slug)?, validate_scene_color(color)?);
        self.mutate_scene(|list| {
            ensure_slug_unique(list, clean_slug.as_deref(), None)?;
            let id = allocate_next_scene_id(list.iter().map(|s| &s.id));
            let used: BTreeSet<_> = list.iter().map(SceneRecord::resolved_color).collect();
            let col = clean_color.unwrap_or_else(|| {
                SCENE_COLOR_PALETTE
                    .iter()
                    .find(|&&c| !used.contains(c))
                    .map_or_else(|| default_scene_color(id, None), |&c| c.into())
            });
            let now = now_secs();
            let rec = SceneRecord {
                id,
                name: explicit.unwrap_or_else(|| format!("场景 {id}")),
                description,
                slug: clean_slug,
                is_builtin: false,
                preset_key: None,
                color: Some(col),
                visible: true,
                created_at: now,
                updated_at: now,
            };
            list.push(rec.clone());
            list.sort_by_key(|s| s.id);
            Ok(rec)
        })
    }

    pub fn update_scene_full(
        &self,
        id: u32,
        name: &str,
        desc: &str,
        slug: Option<Option<&str>>,
        color: Option<Option<&str>>,
        visible: Option<bool>,
    ) -> ApiResult<SceneRecord> {
        if id == DEFAULT_SCENE_ID {
            return Err(not_found(format!("#{id}")));
        }
        let clean_name = validate_text(name, MAX_SCENE_NAME_CHARS, "Scene name", false)?;
        let clean_desc = validate_text(desc, MAX_SCENE_DESC_CHARS, "Scene description", true)?;
        let next_slug = slug.map(validate_scene_slug).transpose()?;
        let next_color = color.map(validate_scene_color).transpose()?;
        self.mutate_scene(|list| {
            ensure_slug_unique(
                list,
                next_slug.as_ref().and_then(Option::as_deref),
                Some(id),
            )?;
            let ex = list
                .iter_mut()
                .find(|s| s.id == id)
                .ok_or_else(|| not_found(format!("#{id}")))?;
            if ex.name != clean_name {
                ex.preset_key = None;
            }
            (ex.name, ex.description) = (clean_name, clean_desc);
            if let Some(s) = next_slug {
                ex.slug = s;
            }
            if let Some(c) = next_color {
                ex.color =
                    Some(c.unwrap_or_else(|| default_scene_color(ex.id, ex.preset_key.as_deref())));
            }
            if let Some(v) = visible {
                ex.visible = v;
            }
            ex.updated_at = now_secs();
            Ok(ex.clone())
        })
    }

    pub fn delete_scene_cascade(&self, id: u32) -> ApiResult<DeletedSceneResult> {
        if id == DEFAULT_SCENE_ID {
            return Err(bad_arg("Built-in 'general' scene cannot be deleted"));
        }
        let _g = self.write_lock.lock().expect("SceneStore poisoned");
        let mut list = self.list();
        let pos = list
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| not_found(format!("#{id}")))?;
        let (doms, deleted_entries) = self.with_txn(|txn| {
            txn.open_table(SCENES_TABLE)
                .map_err(db_err)?
                .remove(id)
                .map_err(db_err)?;
            remove_scene_entries(txn, id, None)
        })?;
        list.remove(pos);
        self.scenes_tx.send_replace(list);
        self.notify_config_changed();
        Ok(DeletedSceneResult {
            scene_id: id,
            affected_namedomains: doms.into_iter().collect(),
            deleted_entries,
        })
    }

    pub fn get_scene_overrides(
        &self,
        id: u32,
        dom: &str,
    ) -> ApiResult<BTreeMap<String, TypedEntry>> {
        let mut out = BTreeMap::new();
        if id == DEFAULT_SCENE_ID {
            return Ok(out);
        }
        self.scan_configs(|sid, d, key, val| {
            if sid == id
                && d == dom
                && let Ok(e) = serde_json::from_slice::<TypedEntry>(val)
            {
                out.insert(key.into(), e);
            }
        })?;
        Ok(out)
    }

    pub fn put_scene_entry(
        &self,
        id: u32,
        dom: &str,
        key: &str,
        inp: WriteEntryInput,
        defs: &BTreeMap<String, TypedEntry>,
    ) -> ApiResult<TypedEntry> {
        self.mset_scene_entries(id, dom, BTreeMap::from([(key.into(), inp)]), defs)?
            .remove(key)
            .ok_or_else(|| PluginApiError::internal("Missing committed scene config entry"))
    }

    pub fn mset_scene_entries(
        &self,
        id: u32,
        dom: &str,
        entries: BTreeMap<String, WriteEntryInput>,
        defs: &BTreeMap<String, TypedEntry>,
    ) -> ApiResult<BTreeMap<String, TypedEntry>> {
        let _g = self.lock_custom(id, "writes")?;
        let val: Vec<_> = entries
            .into_iter()
            .map(|(k, i)| validate_entry(&k, i, defs).map(|(e, b)| (k, e, b)))
            .collect::<Result<_, _>>()?;
        self.with_txn(|txn| {
            let mut tbl = txn.open_table(SCENE_CONFIGS_TABLE).map_err(db_err)?;
            for (k, _, b) in &val {
                tbl.insert((id, dom, k.as_str()), b.as_slice())
                    .map_err(db_err)?;
            }
            Ok(())
        })?;
        self.notify_config_changed();
        Ok(val.into_iter().map(|(k, e, _)| (k, e)).collect())
    }

    pub fn delete_scene_entry(&self, id: u32, dom: &str, key: &str) -> ApiResult<bool> {
        if !is_valid_key(key) {
            return Err(bad_arg(format!("Invalid config key '{key}'")));
        }
        let _g = self.lock_custom(id, "deletes")?;
        let ok = self.with_txn(|txn| {
            Ok(txn
                .open_table(SCENE_CONFIGS_TABLE)
                .map_err(db_err)?
                .remove((id, dom, key))
                .map_err(db_err)?
                .is_some())
        })?;
        if ok {
            self.notify_config_changed();
        }
        Ok(ok)
    }

    pub fn clear_scene_plugin_config(&self, id: u32, dom: &str) -> ApiResult<usize> {
        let _g = self.lock_custom(id, "clear")?;
        let (_, n) = self.with_txn(|txn| remove_scene_entries(txn, id, Some(dom)))?;
        if n > 0 {
            self.notify_config_changed();
        }
        Ok(n)
    }

    pub fn scene_layout_referenced_domains(&self, plugins: &PluginRegistry) -> CanvasRefMap {
        self.grouped_custom_scene_data(plugins)
            .map(|(_, refs)| refs)
            .unwrap_or_default()
    }

    fn grouped_custom_scene_data(
        &self,
        plugins: &PluginRegistry,
    ) -> ApiResult<(SceneCfgMap, CanvasRefMap)> {
        let canvas_nd = plugins
            .get("canvas")
            .or_else(|| plugins.resolve_target(None, "canvas"))
            .map(|p| p.namedomain);
        let (mut ov_keys, mut refs): (SceneCfgMap, CanvasRefMap) = Default::default();
        self.scan_configs(|sid, dom, key, val| {
            if sid == DEFAULT_SCENE_ID {
                return;
            }
            ov_keys
                .entry(sid)
                .or_default()
                .entry(dom.into())
                .or_default()
                .push(key.into());
            let is_c = canvas_nd.as_deref() == Some(dom) || dom.starts_with("canvas@");
            if is_c
                && key == "layout"
                && let Ok(e) = serde_json::from_slice::<TypedEntry>(val)
                && let Some(layers) = e.value.get("layers").and_then(|v| v.as_array())
            {
                let dst = refs.entry(sid).or_default();
                for pid in layers
                    .iter()
                    .filter_map(|l| l.get("plugin_id")?.as_str().map(str::trim))
                {
                    if !pid.is_empty()
                        && !pid.eq_ignore_ascii_case("canvas")
                        && let Some(info) = plugins.resolve_target(None, pid)
                        && !info.plugin_id.eq_ignore_ascii_case("canvas")
                        && !info.name.eq_ignore_ascii_case("canvas")
                    {
                        dst.insert(info.namedomain);
                    }
                }
            }
        })?;
        Ok((ov_keys, refs))
    }

    fn build_usages(
        plugins: &PluginRegistry,
        mut by_dom: BTreeMap<String, Vec<String>>,
        refs: BTreeSet<String>,
    ) -> Vec<ScenePluginUsage> {
        let all: BTreeSet<_> = by_dom.keys().cloned().chain(refs.iter().cloned()).collect();
        let mut out: Vec<_> = all
            .into_iter()
            .map(|nd| {
                let mut keys = by_dom.remove(&nd).unwrap_or_default();
                keys.sort();
                let d = resolve_requester_display(plugins, &nd);
                let name = d
                    .name
                    .or_else(|| d.plugin_name.clone())
                    .unwrap_or_else(|| nd.clone());
                let referenced_by_canvas = refs.contains(&nd);
                ScenePluginUsage {
                    namedomain: nd,
                    plugin_name: d.plugin_name,
                    name,
                    installed: d.installed,
                    override_count: keys.len(),
                    keys,
                    referenced_by_canvas,
                }
            })
            .collect();
        out.sort_by(|a, b| {
            a.name
                .cmp(&b.name)
                .then_with(|| a.namedomain.cmp(&b.namedomain))
        });
        out
    }

    pub fn list_summaries_sync(
        &self,
        active_scene: u32,
        plugins: &PluginRegistry,
        _plugin_store: &WebStateStore,
        instances: &crate::presence::InstanceRegistry,
    ) -> Vec<SceneSummaryDto> {
        let (mut ov_keys, mut refs) = self.grouped_custom_scene_data(plugins).unwrap_or_default();
        let mut act: BTreeMap<_, _> =
            compute_global_active_plugins(active_scene, self, plugins, instances)
                .scenes
                .into_iter()
                .map(|i| (i.scene_id, (i.active_plugin_count, i.active_plugins)))
                .collect();
        self.list()
            .into_iter()
            .map(|s| {
                let (url_key, color) = (s.url_key(), s.resolved_color());
                let usages = Self::build_usages(
                    plugins,
                    ov_keys.remove(&s.id).unwrap_or_default(),
                    refs.remove(&s.id).unwrap_or_default(),
                );
                let override_count = usages.iter().map(|u| u.override_count).sum();
                let (active_plugin_count, active_plugins) = act.remove(&s.id).unwrap_or_default();
                SceneSummaryDto {
                    id: s.id,
                    name: s.name,
                    description: s.description,
                    slug: s.slug,
                    url_key,
                    is_builtin: false,
                    preset_key: s.preset_key,
                    color,
                    visible: s.visible,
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{TempDirGuard, write_plugin};
    use serde_json::json;

    #[test]
    fn test_scene_crud_slug_cascade_and_three_tier_merge() {
        let dir = TempDirGuard::new("scene_all");
        let db = crate::db::open_database(&dir.join("dambo.redb")).unwrap();
        let st = SceneStore::from_db(db.clone());
        assert_eq!(
            (st.list().len(), st.resolve_scene_ref("HOST").unwrap().id),
            (5, 1)
        );
        assert!(st.resolve_scene_ref("general").is_none());
        assert_eq!(
            append_scene_query_ref("/p/m#tab", Some("game")),
            "/p/m?scene=game#tab"
        );

        let conflict = st
            .create_scene_with_options("冲突", "", Some("HOST"), None)
            .unwrap_err();
        assert_eq!(conflict.code, "SLUG_CONFLICT");
        let s6 = st
            .create_scene_with_options("联动", "", Some("Collab"), Some("#f0a"))
            .unwrap();
        assert_eq!(
            (s6.id, s6.slug.as_deref(), s6.color.as_deref()),
            (6, Some("collab"), Some("#ff00aa"))
        );

        let wi = |value, data_type| WriteEntryInput {
            data_type,
            value,
            meta: None,
        };
        let defs: BTreeMap<String, TypedEntry> =
            serde_json::from_value(json!({"font_size": {"type": "number", "value": 14}})).unwrap();
        st.put_scene_entry(1, "td@1", "font_size", wi(json!(20), None), &defs)
            .unwrap();
        assert!(
            st.put_scene_entry(1, "td@1", "font_size", wi(json!("bad"), None), &defs)
                .is_err()
        );

        let del = st.delete_scene_cascade(1).unwrap();
        assert_eq!((del.scene_id, del.deleted_entries), (1, 1));
        assert!(st.get_scene_overrides(1, "td@1").unwrap().is_empty());

        let base: BTreeMap<String, ConfigEntryView> = serde_json::from_value(json!({
            "a": {"type": "number", "value": 16, "is_overridden": true},
            "b": {"type": "string", "value": "dark", "is_overridden": false}
        }))
        .unwrap();
        let ov: BTreeMap<String, TypedEntry> =
            serde_json::from_value(json!({"b": {"type": "string", "value": "light"}})).unwrap();
        let m = merge_config_for_scene(2, base, ov);
        assert_eq!(
            (m["a"].source, m["b"].source, m["b"].is_overridden),
            (
                SceneConfigSource::GeneralScene,
                SceneConfigSource::SceneOverride,
                true
            )
        );

        let html = dir.join("html");
        for n in ["canvas", "td"] {
            write_plugin(
                &html,
                n,
                Some(&json!({"plugin_id": n, "version": "1"})),
                false,
            );
        }
        let plugins = PluginRegistry::new(html);
        let pstore = crate::db::open_plugin_store_from_db(db).unwrap();
        let inst = crate::presence::InstanceRegistry::new();
        let lay = wi(
            json!({"layers": [{"plugin_id": "td"}, {"plugin_id": "canvas"}]}),
            Some(DataType::Struct),
        );
        st.put_scene_entry(2, "canvas@1", "layout", lay, &BTreeMap::new())
            .unwrap();
        let sums = st.list_summaries_sync(2, &plugins, &pstore, &inst);
        assert_eq!(
            sums.iter().find(|s| s.id == 2).unwrap().active_plugin_count,
            1
        );
    }
}
