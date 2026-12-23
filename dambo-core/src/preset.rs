use crate::db::{PLUGIN_PRESET_CONFIGS_TABLE, PLUGIN_PRESETS_TABLE};
use crate::model::now_unix_ms;
use crate::plugin::PluginApiError;
use pekv::redb::{Database, ReadableTable, TableError, WriteTransaction};
use pekv_web::schema::{
    infer_data_type, serialize_and_check_entry_size, validate_schema_definition,
    validate_value_against,
};
use pekv_web::{ConfigEntryView, DataMeta, DataType, TypedEntry, WriteEntryInput, is_valid_key};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};
use tokio::sync::watch;

pub const DEFAULT_PRESET_NAME: &str = "default";
pub const PRESET_CONFIG_WATCH_TOPIC: &str = "dambo-preset-cfg";
pub const MAX_PRESET_NAME_LEN: usize = 32;
pub const MAX_PRESET_LABEL_CHARS: usize = 64;
pub const MAX_PRESET_DESC_CHARS: usize = 256;

/// Built-in preset keys seeded once for `canvas@1` on fresh database initialization.
pub const CANVAS_INITIAL_PRESETS: &[(&str, &str)] = &[
    ("chat", "杂谈"),
    ("game", "游戏"),
    ("sing", "歌回"),
    ("watch", "鉴赏"),
    ("desktop", "桌面"),
];

type ApiResult<T> = Result<T, PluginApiError>;

fn now_secs() -> u64 {
    now_unix_ms() / 1000
}
fn db_err(e: impl std::fmt::Display) -> PluginApiError {
    PluginApiError::internal(e.to_string())
}
fn bad_arg(msg: impl Into<String>) -> PluginApiError {
    PluginApiError::invalid_argument(msg)
}
fn not_found(name: impl std::fmt::Display) -> PluginApiError {
    PluginApiError::new(
        404u16,
        "PRESET_NOT_FOUND",
        format!("Preset '{name}' not found"),
    )
}

pub fn is_default_preset(raw: &str) -> bool {
    let t = raw.trim();
    t.is_empty() || t.eq_ignore_ascii_case(DEFAULT_PRESET_NAME)
}

pub fn normalize_preset_name(raw: Option<&str>) -> String {
    let Some(t) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return DEFAULT_PRESET_NAME.into();
    };
    if t.eq_ignore_ascii_case(DEFAULT_PRESET_NAME) {
        return DEFAULT_PRESET_NAME.into();
    }
    let lower = t.to_ascii_lowercase();
    if is_valid_custom_preset_name(&lower) {
        lower
    } else {
        DEFAULT_PRESET_NAME.into()
    }
}

pub fn is_valid_custom_preset_name(raw: &str) -> bool {
    let l = raw.trim().to_ascii_lowercase();
    if l.is_empty() || l.len() > MAX_PRESET_NAME_LEN || l == DEFAULT_PRESET_NAME {
        return false;
    }
    let mut b = l.bytes();
    b.next()
        .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && b.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b'-'))
}

pub fn validate_custom_preset_name(raw: &str) -> ApiResult<String> {
    let l = raw.trim().to_ascii_lowercase();
    if !is_valid_custom_preset_name(&l) {
        return Err(bad_arg(format!(
            "Invalid preset name '{raw}' (expected 1..={MAX_PRESET_NAME_LEN} chars of a-z, 0-9, '-', '_', not 'default')"
        )));
    }
    Ok(l)
}

pub fn append_preset_query(base: &str, preset: Option<&str>) -> String {
    let Some(clean) = preset
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(DEFAULT_PRESET_NAME))
    else {
        return base.into();
    };
    let (head, hash) = base.find('#').map_or((base, ""), |i| base.split_at(i));
    let sep = if head.contains('?') { '&' } else { '?' };
    format!("{head}{sep}preset={clean}{hash}")
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct PresetRecord {
    pub name: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub updated_at: u64,
}

impl PresetRecord {
    pub fn display_label(&self) -> &str {
        let t = self.label.trim();
        if t.is_empty() { &self.name } else { t }
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PresetConfigSource {
    PluginDefault,
    DefaultOverride,
    PresetOverride,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PresetConfigEntryView {
    #[serde(rename = "type")]
    pub data_type: DataType,
    pub value: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<DataMeta>,
    pub is_overridden: bool,
    pub source: PresetConfigSource,
}

pub fn merge_config_for_preset(
    preset_name: &str,
    default_merged: BTreeMap<String, ConfigEntryView>,
    preset_overrides: BTreeMap<String, TypedEntry>,
) -> BTreeMap<String, PresetConfigEntryView> {
    let is_default = is_default_preset(preset_name);
    let mut out: BTreeMap<_, _> = default_merged
        .into_iter()
        .map(|(k, b)| {
            let source = if b.is_overridden {
                PresetConfigSource::DefaultOverride
            } else {
                PresetConfigSource::PluginDefault
            };
            let is_overridden = is_default && b.is_overridden;
            (
                k,
                PresetConfigEntryView {
                    data_type: b.data_type,
                    value: b.value,
                    meta: b.meta,
                    is_overridden,
                    source,
                },
            )
        })
        .collect();
    if !is_default {
        for (k, ov) in preset_overrides {
            let meta = ov.meta.or_else(|| out.get(&k).and_then(|e| e.meta.clone()));
            out.insert(
                k,
                PresetConfigEntryView {
                    data_type: ov.data_type,
                    value: ov.value,
                    meta,
                    is_overridden: true,
                    source: PresetConfigSource::PresetOverride,
                },
            );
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

fn preset_sort_rank<'a>(namedomain: &str, name: &'a str) -> (usize, &'a str) {
    if namedomain.starts_with("canvas@") {
        let idx = CANVAS_INITIAL_PRESETS
            .iter()
            .position(|(k, _)| *k == name)
            .unwrap_or(CANVAS_INITIAL_PRESETS.len());
        (idx, name)
    } else {
        (0, name)
    }
}

pub struct PresetStore {
    db: Arc<Database>,
    write_lock: Mutex<()>,
    rev_tx: watch::Sender<u64>,
}

impl PresetStore {
    pub fn from_db(db: Arc<Database>) -> Self {
        let (rev_tx, _) = watch::channel(0u64);
        Self {
            db,
            write_lock: Mutex::new(()),
            rev_tx,
        }
    }

    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.rev_tx.subscribe()
    }

    pub fn notify_changed(&self) {
        self.rev_tx.send_modify(|r| *r = r.wrapping_add(1));
    }

    fn with_txn<T>(&self, f: impl FnOnce(&WriteTransaction) -> ApiResult<T>) -> ApiResult<T> {
        let txn = self.db.begin_write().map_err(db_err)?;
        let out = f(&txn)?;
        txn.commit().map_err(db_err)?;
        Ok(out)
    }

    pub fn list(&self, namedomain: &str) -> Vec<PresetRecord> {
        let Ok(txn) = self.db.begin_read() else {
            return Vec::new();
        };
        let mut by_name: BTreeMap<String, PresetRecord> = BTreeMap::new();
        if let Ok(tbl) = txn.open_table(PLUGIN_PRESETS_TABLE) {
            for item in tbl.iter().into_iter().flatten().flatten() {
                let (dom, pname) = item.0.value();
                if dom == namedomain
                    && let Ok(mut rec) = serde_json::from_slice::<PresetRecord>(item.1.value())
                {
                    rec.name = pname.to_string();
                    by_name.insert(pname.to_string(), rec);
                }
            }
        }
        // Also surface any preset that has config overrides even if metadata wasn't explicitly inserted.
        if let Ok(tbl) = txn.open_table(PLUGIN_PRESET_CONFIGS_TABLE) {
            for item in tbl.iter().into_iter().flatten().flatten() {
                let (dom, pname, _) = item.0.value();
                if dom == namedomain && !by_name.contains_key(pname) && !is_default_preset(pname) {
                    by_name.insert(
                        pname.to_string(),
                        PresetRecord {
                            name: pname.to_string(),
                            label: pname.to_string(),
                            description: String::new(),
                            created_at: 0,
                            updated_at: 0,
                        },
                    );
                }
            }
        }
        let mut out: Vec<_> = by_name.into_values().collect();
        out.sort_by(|a, b| {
            preset_sort_rank(namedomain, &a.name)
                .cmp(&preset_sort_rank(namedomain, &b.name))
                .then_with(|| a.created_at.cmp(&b.created_at))
                .then_with(|| a.name.cmp(&b.name))
        });
        out
    }

    pub fn get(&self, namedomain: &str, name: &str) -> Option<PresetRecord> {
        let clean = name.trim().to_ascii_lowercase();
        if !is_valid_custom_preset_name(&clean) {
            return None;
        }
        let txn = self.db.begin_read().ok()?;
        let tbl = txn.open_table(PLUGIN_PRESETS_TABLE).ok()?;
        let val = tbl.get((namedomain, clean.as_str())).ok()??;
        let mut rec = serde_json::from_slice::<PresetRecord>(val.value()).ok()?;
        rec.name = clean;
        Some(rec)
    }

    pub fn contains(&self, namedomain: &str, name: &str) -> bool {
        self.get(namedomain, name).is_some()
    }

    pub fn create(
        &self,
        namedomain: &str,
        name: &str,
        label: &str,
        description: &str,
    ) -> ApiResult<PresetRecord> {
        let clean_name = validate_custom_preset_name(name)?;
        let clean_label = if label.trim().is_empty() {
            clean_name.clone()
        } else {
            validate_text(label, MAX_PRESET_LABEL_CHARS, "Preset label", false)?
        };
        let clean_desc = validate_text(
            description,
            MAX_PRESET_DESC_CHARS,
            "Preset description",
            true,
        )?;
        let _g = self.write_lock.lock().expect("PresetStore poisoned");
        let rec = self.with_txn(|txn| {
            let mut tbl = txn.open_table(PLUGIN_PRESETS_TABLE).map_err(db_err)?;
            if tbl
                .get((namedomain, clean_name.as_str()))
                .map_err(db_err)?
                .is_some()
            {
                return Err(PluginApiError::new(
                    409u16,
                    "PRESET_EXISTS",
                    format!("Preset '{clean_name}' already exists"),
                ));
            }
            let now = now_secs();
            let rec = PresetRecord {
                name: clean_name.clone(),
                label: clean_label,
                description: clean_desc,
                created_at: now,
                updated_at: now,
            };
            let bytes = serde_json::to_vec(&rec).map_err(db_err)?;
            tbl.insert((namedomain, clean_name.as_str()), bytes.as_slice())
                .map_err(db_err)?;
            Ok(rec)
        })?;
        self.notify_changed();
        Ok(rec)
    }

    pub fn update(
        &self,
        namedomain: &str,
        name: &str,
        label: &str,
        description: &str,
    ) -> ApiResult<PresetRecord> {
        let clean_name = validate_custom_preset_name(name)?;
        let clean_label = validate_text(label, MAX_PRESET_LABEL_CHARS, "Preset label", false)?;
        let clean_desc = validate_text(
            description,
            MAX_PRESET_DESC_CHARS,
            "Preset description",
            true,
        )?;
        let _g = self.write_lock.lock().expect("PresetStore poisoned");
        let rec = self.with_txn(|txn| {
            let mut tbl = txn.open_table(PLUGIN_PRESETS_TABLE).map_err(db_err)?;
            let existing = tbl
                .get((namedomain, clean_name.as_str()))
                .map_err(db_err)?
                .and_then(|v| serde_json::from_slice::<PresetRecord>(v.value()).ok())
                .ok_or_else(|| not_found(&clean_name))?;
            let next = PresetRecord {
                name: clean_name.clone(),
                label: clean_label,
                description: clean_desc,
                created_at: existing.created_at,
                updated_at: now_secs(),
            };
            let bytes = serde_json::to_vec(&next).map_err(db_err)?;
            tbl.insert((namedomain, clean_name.as_str()), bytes.as_slice())
                .map_err(db_err)?;
            Ok(next)
        })?;
        self.notify_changed();
        Ok(rec)
    }

    pub fn delete_cascade(&self, namedomain: &str, name: &str) -> ApiResult<usize> {
        let clean_name = validate_custom_preset_name(name)?;
        let _g = self.write_lock.lock().expect("PresetStore poisoned");
        let deleted_entries = self.with_txn(|txn| {
            let mut meta_tbl = txn.open_table(PLUGIN_PRESETS_TABLE).map_err(db_err)?;
            let had_meta = meta_tbl
                .remove((namedomain, clean_name.as_str()))
                .map_err(db_err)?
                .is_some();
            let mut cfg_tbl = txn
                .open_table(PLUGIN_PRESET_CONFIGS_TABLE)
                .map_err(db_err)?;
            let keys: Vec<String> = cfg_tbl
                .iter()
                .map_err(db_err)?
                .filter_map(|item| {
                    let (k, _) = item.ok()?;
                    let (d, p, key) = k.value();
                    (d == namedomain && p == clean_name).then(|| key.to_string())
                })
                .collect();
            for key in &keys {
                cfg_tbl
                    .remove((namedomain, clean_name.as_str(), key.as_str()))
                    .map_err(db_err)?;
            }
            if !had_meta && keys.is_empty() {
                return Err(not_found(&clean_name));
            }
            Ok(keys.len())
        })?;
        self.notify_changed();
        Ok(deleted_entries)
    }

    pub fn get_overrides(
        &self,
        namedomain: &str,
        preset_name: &str,
    ) -> ApiResult<BTreeMap<String, TypedEntry>> {
        let mut out = BTreeMap::new();
        if is_default_preset(preset_name) {
            return Ok(out);
        }
        let clean = preset_name.trim().to_ascii_lowercase();
        let txn = self.db.begin_read().map_err(db_err)?;
        let tbl = match txn.open_table(PLUGIN_PRESET_CONFIGS_TABLE) {
            Ok(t) => t,
            Err(TableError::TableDoesNotExist(_)) => return Ok(out),
            Err(e) => return Err(db_err(e)),
        };
        for item in tbl.iter().map_err(db_err)? {
            let (k, v) = item.map_err(db_err)?;
            let (d, p, key) = k.value();
            if d == namedomain
                && p == clean
                && let Ok(e) = serde_json::from_slice::<TypedEntry>(v.value())
            {
                out.insert(key.into(), e);
            }
        }
        Ok(out)
    }

    pub fn put_entry(
        &self,
        namedomain: &str,
        preset_name: &str,
        key: &str,
        inp: WriteEntryInput,
        defs: &BTreeMap<String, TypedEntry>,
    ) -> ApiResult<TypedEntry> {
        self.mset_entries(
            namedomain,
            preset_name,
            BTreeMap::from([(key.into(), inp)]),
            defs,
        )?
        .remove(key)
        .ok_or_else(|| PluginApiError::internal("Missing committed preset config entry"))
    }

    pub fn mset_entries(
        &self,
        namedomain: &str,
        preset_name: &str,
        entries: BTreeMap<String, WriteEntryInput>,
        defs: &BTreeMap<String, TypedEntry>,
    ) -> ApiResult<BTreeMap<String, TypedEntry>> {
        let clean = validate_custom_preset_name(preset_name)?;
        let _g = self.write_lock.lock().expect("PresetStore poisoned");
        let val: Vec<_> = entries
            .into_iter()
            .map(|(k, i)| validate_entry(&k, i, defs).map(|(e, b)| (k, e, b)))
            .collect::<Result<_, _>>()?;
        self.with_txn(|txn| {
            let mut meta_tbl = txn.open_table(PLUGIN_PRESETS_TABLE).map_err(db_err)?;
            if meta_tbl
                .get((namedomain, clean.as_str()))
                .map_err(db_err)?
                .is_none()
            {
                let now = now_secs();
                let rec = PresetRecord {
                    name: clean.clone(),
                    label: clean.clone(),
                    description: String::new(),
                    created_at: now,
                    updated_at: now,
                };
                let bytes = serde_json::to_vec(&rec).map_err(db_err)?;
                meta_tbl
                    .insert((namedomain, clean.as_str()), bytes.as_slice())
                    .map_err(db_err)?;
            }
            let mut tbl = txn
                .open_table(PLUGIN_PRESET_CONFIGS_TABLE)
                .map_err(db_err)?;
            for (k, _, b) in &val {
                tbl.insert((namedomain, clean.as_str(), k.as_str()), b.as_slice())
                    .map_err(db_err)?;
            }
            Ok(())
        })?;
        self.notify_changed();
        Ok(val.into_iter().map(|(k, e, _)| (k, e)).collect())
    }

    pub fn delete_entry(&self, namedomain: &str, preset_name: &str, key: &str) -> ApiResult<bool> {
        let clean = validate_custom_preset_name(preset_name)?;
        if !is_valid_key(key) {
            return Err(bad_arg(format!("Invalid config key '{key}'")));
        }
        let _g = self.write_lock.lock().expect("PresetStore poisoned");
        let ok = self.with_txn(|txn| {
            Ok(txn
                .open_table(PLUGIN_PRESET_CONFIGS_TABLE)
                .map_err(db_err)?
                .remove((namedomain, clean.as_str(), key))
                .map_err(db_err)?
                .is_some())
        })?;
        if ok {
            self.notify_changed();
        }
        Ok(ok)
    }

    pub fn clear_preset_config(&self, namedomain: &str, preset_name: &str) -> ApiResult<usize> {
        let clean = validate_custom_preset_name(preset_name)?;
        let _g = self.write_lock.lock().expect("PresetStore poisoned");
        let n = self.with_txn(|txn| {
            let mut tbl = txn
                .open_table(PLUGIN_PRESET_CONFIGS_TABLE)
                .map_err(db_err)?;
            let keys: Vec<String> = tbl
                .iter()
                .map_err(db_err)?
                .filter_map(|item| {
                    let (k, _) = item.ok()?;
                    let (d, p, key) = k.value();
                    (d == namedomain && p == clean).then(|| key.to_string())
                })
                .collect();
            for key in &keys {
                tbl.remove((namedomain, clean.as_str(), key.as_str()))
                    .map_err(db_err)?;
            }
            Ok(keys.len())
        })?;
        if n > 0 {
            self.notify_changed();
        }
        Ok(n)
    }

    pub fn override_counts_for_plugin(&self, namedomain: &str) -> BTreeMap<String, usize> {
        let mut counts = BTreeMap::new();
        let Ok(txn) = self.db.begin_read() else {
            return counts;
        };
        let Ok(tbl) = txn.open_table(PLUGIN_PRESET_CONFIGS_TABLE) else {
            return counts;
        };
        for item in tbl.iter().into_iter().flatten().flatten() {
            let (d, p, _) = item.0.value();
            if d == namedomain {
                *counts.entry(p.to_string()).or_insert(0) += 1;
            }
        }
        counts
    }

    pub fn list_all_plugin_preset_names(&self) -> BTreeMap<String, BTreeSet<String>> {
        let mut map: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        let Ok(txn) = self.db.begin_read() else {
            return map;
        };
        if let Ok(tbl) = txn.open_table(PLUGIN_PRESETS_TABLE) {
            for item in tbl.iter().into_iter().flatten().flatten() {
                let (d, p) = item.0.value();
                map.entry(d.to_string()).or_default().insert(p.to_string());
            }
        }
        map
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::test_util::TempDirGuard;
    use serde_json::json;

    #[test]
    fn test_preset_validation_merge_and_crud() {
        assert_eq!(normalize_preset_name(None), "default");
        assert_eq!(normalize_preset_name(Some("  ")), "default");
        assert_eq!(normalize_preset_name(Some("DEFAULT")), "default");
        assert_eq!(normalize_preset_name(Some("Chat")), "chat");
        assert!(!is_valid_custom_preset_name("default"));
        assert!(is_valid_custom_preset_name("chat"));
        assert!(is_valid_custom_preset_name("game_2"));
        assert_eq!(append_preset_query("/canvas/", None), "/canvas/");
        assert_eq!(append_preset_query("/canvas/", Some("default")), "/canvas/");
        assert_eq!(
            append_preset_query("/canvas/", Some("chat")),
            "/canvas/?preset=chat"
        );
        assert_eq!(
            append_preset_query("/canvas/?a=1#h", Some("chat")),
            "/canvas/?a=1&preset=chat#h"
        );

        let dir = TempDirGuard::new("preset_store");
        let db = db::open_database(&dir.join("dambo.redb")).unwrap();
        let store = PresetStore::from_db(db);

        // Fresh DB seeds canvas@1 with chat/game/sing/watch (no dashboard/host).
        let canvas_presets: Vec<String> =
            store.list("canvas@1").into_iter().map(|p| p.name).collect();
        assert_eq!(
            canvas_presets,
            vec!["chat", "game", "sing", "watch", "desktop"]
        );

        // Create, update, override, merge, delete.
        store.create("demo@1", "night", "夜间模式", "desc").unwrap();
        assert!(store.contains("demo@1", "night"));
        let upd = store.update("demo@1", "night", "深夜模式", "new").unwrap();
        assert_eq!(upd.label, "深夜模式");

        let defs = BTreeMap::from([
            (
                "font_size".to_string(),
                TypedEntry {
                    data_type: DataType::Number,
                    value: json!(16),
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
            .put_entry(
                "demo@1",
                "night",
                "font_size",
                WriteEntryInput {
                    data_type: None,
                    value: json!(20),
                    meta: None,
                },
                &defs,
            )
            .unwrap();
        let base: BTreeMap<String, ConfigEntryView> = serde_json::from_value(json!({
            "font_size": { "type": "number", "value": 16, "is_overridden": false },
            "theme": { "type": "string", "value": "dark", "is_overridden": true }
        }))
        .unwrap();
        let ov = store.get_overrides("demo@1", "night").unwrap();
        let merged = merge_config_for_preset("night", base, ov);
        assert_eq!(merged["font_size"].value, json!(20));
        assert_eq!(
            merged["font_size"].source,
            PresetConfigSource::PresetOverride
        );
        assert_eq!(merged["theme"].value, json!("dark"));
        assert_eq!(merged["theme"].source, PresetConfigSource::DefaultOverride);

        assert_eq!(store.delete_cascade("demo@1", "night").unwrap(), 1);
        assert!(!store.contains("demo@1", "night"));
    }
}
