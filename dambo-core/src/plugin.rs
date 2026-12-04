#[cfg(feature = "file-watcher")]
use anyhow::Context;
use anyhow::Result;
#[cfg(feature = "file-watcher")]
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
#[cfg(feature = "file-watcher")]
use std::time::Duration;
#[cfg(feature = "file-watcher")]
use tokio::sync::mpsc;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

/// Reserved top-level route segments that cannot be claimed as plugin directories or plugin IDs.
pub const RESERVED_PLUGIN_NAMES: &[&str] = &["ws", "api", "sdk", "admin"];

/// Maximum allowed byte length for `plugin_name` and `plugin_id`.
pub const MAX_PLUGIN_IDENT_LEN: usize = 64;

/// Unified HTTP/storage/ACL/schema error returned by Dambo's platform APIs.
pub type PluginApiError = pekv_web::WebApiError;

/// Construct a `404 PLUGIN_NOT_FOUND` error preserving Dambo's historical error code.
#[must_use]
pub fn plugin_not_found_error(message: impl Into<String>) -> PluginApiError {
    PluginApiError::new(404u16, "PLUGIN_NOT_FOUND", message)
}

/// Store tier referenced by an exported plugin variable declaration.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ExportStoreKind {
    Persist,
    Memory,
}

impl ExportStoreKind {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Persist => "persist",
            Self::Memory => "memory",
        }
    }
}

/// Access level declared for an exported cross-plugin state variable.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportVariableAccess {
    #[default]
    Write,
    Read,
}

impl ExportVariableAccess {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Write => "write",
            Self::Read => "read",
        }
    }
}

/// Static manifest declaration of a cross-plugin writable (or readable) state variable.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ExportedVariableSpec {
    pub store: ExportStoreKind,
    pub namespace: String,
    pub key: String,
    #[serde(default)]
    pub key_pattern: bool,
    #[serde(rename = "type", default, skip_serializing_if = "Option::is_none")]
    pub data_type: Option<pekv_web::DataType>,
    #[serde(default)]
    pub access: ExportVariableAccess,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub example: Option<serde_json::Value>,
}

impl ExportedVariableSpec {
    /// Canonical ACL resource string (`persist:<namespace>` or `memory:<namespace>`).
    #[must_use]
    pub fn acl_resource(&self) -> String {
        format!("{}:{}", self.store.as_str(), self.namespace)
    }
}

/// Static manifest declaration of a subscribable plugin Topic.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ExportedTopicSpec {
    pub name: String,
    #[serde(default)]
    pub public: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_schema: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_example: Option<serde_json::Value>,
}

/// Cross-plugin integration contract declared in `plugin.json`'s `exports` block.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct PluginExports {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variables: Vec<ExportedVariableSpec>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub topics: Vec<ExportedTopicSpec>,
}

impl PluginExports {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.variables.is_empty() && self.topics.is_empty()
    }
}

/// Metadata describing an auto-discovered web/OBS plugin under `static/html/<plugin_name>/`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PluginInfo {
    /// Directory name (`plugin_name`), unique on disk and used in URL routes.
    pub name: String,
    /// Optional logical ID from `plugin.json`, falling back to `name`.
    pub plugin_id: String,
    /// Canonical full version string (trailing `.0` stripped; defaults to `"0"`).
    pub version: String,
    /// Leading major version number derived from `version` (defaults to `0`).
    pub major_version: u64,
    /// Storage & ACL ownership domain formatted as `{plugin_id}@{major_version}`.
    pub namedomain: String,
    /// Canonical view route `/{plugin_name}/`.
    pub route: String,
    /// Canonical management route `/{plugin_name}/m`.
    pub manage_route: String,
    /// Whether `static/html/{plugin_name}/manage.html` exists on disk.
    pub has_custom_manage: bool,
    pub is_builtin: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub title_i18n: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub description_i18n: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub obs_width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub obs_height: Option<u32>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub defaults: BTreeMap<String, serde_json::Value>,
    /// Declared cross-plugin integration exports (externally writable variables & subscribable topics).
    #[serde(default, skip_serializing_if = "PluginExports::is_empty")]
    pub exports: PluginExports,
    /// Pre-parsed and schema-validated `defaults` cached at scan time to avoid repeated parsing on hot paths.
    #[serde(skip)]
    pub parsed_defaults: Arc<BTreeMap<String, pekv_web::TypedEntry>>,
}

impl PluginInfo {
    /// Human-friendly display title, falling back to directory `name` when absent.
    pub fn display_title(&self) -> &str {
        self.title
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&self.name)
    }

    /// Locale-aware display title resolving `title_i18n[locale]` -> prefix match -> `display_title()`.
    pub fn display_title_for_locale(&self, locale: &str) -> &str {
        let trimmed = locale.trim();
        if let Some(exact) = self
            .title_i18n
            .get(trimmed)
            .map(String::as_str)
            .filter(|s| !s.trim().is_empty())
        {
            return exact;
        }
        let lower = trimmed.to_ascii_lowercase();
        let primary = lower.split(['-', '_']).next().unwrap_or("");
        if !primary.is_empty()
            && let Some((_, val)) = self.title_i18n.iter().find(|(k, v)| {
                !v.trim().is_empty()
                    && (k.eq_ignore_ascii_case(trimmed)
                        || k.to_ascii_lowercase()
                            .split(['-', '_'])
                            .next()
                            .is_some_and(|p| p == primary))
            })
        {
            return val.as_str();
        }
        self.display_title()
    }
}

#[derive(Debug, Default, Deserialize)]
struct PluginManifestObs {
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
}

#[derive(Debug, Default, Deserialize)]
struct PluginManifest {
    #[serde(default)]
    plugin_id: Option<String>,
    #[serde(default)]
    version: Option<serde_json::Value>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    title_i18n: Option<BTreeMap<String, String>>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    description_i18n: Option<BTreeMap<String, String>>,
    #[serde(default)]
    obs: Option<PluginManifestObs>,
    #[serde(default)]
    defaults: Option<serde_json::Value>,
    #[serde(default)]
    exports: Option<serde_json::Value>,
}

/// Validates a logical `plugin_id` (`[A-Za-z0-9_-]`, 1..=64 bytes, excluding reserved routes).
pub fn is_valid_plugin_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_PLUGIN_IDENT_LEN
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        && !RESERVED_PLUGIN_NAMES
            .iter()
            .any(|reserved| reserved.eq_ignore_ascii_case(id))
}

/// Validates a plugin directory name (`[A-Za-z0-9_-]`, 1..=64 bytes, excluding reserved routes).
pub fn is_valid_plugin_name(name: &str) -> bool {
    is_valid_plugin_id(name)
}

fn non_empty_trimmed(raw: Option<String>) -> Option<String> {
    raw.and_then(|s| {
        let clean = s.trim();
        if clean.is_empty() {
            None
        } else {
            Some(clean.to_string())
        }
    })
}

fn clean_i18n_map(raw: Option<BTreeMap<String, String>>) -> BTreeMap<String, String> {
    let Some(map) = raw else {
        return BTreeMap::new();
    };
    let mut out = BTreeMap::new();
    for (k, v) in map {
        let key = k.trim();
        let val = v.trim();
        if !key.is_empty() && !val.is_empty() {
            out.insert(key.to_string(), val.to_string());
        }
    }
    out
}

/// Parse a raw version string into canonical numeric segments (trailing zeros stripped).
fn parse_version_str(raw: &str) -> Option<Vec<u64>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Some(vec![0]);
    }
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    if stripped.is_empty() {
        return None;
    }
    let mut segs = Vec::new();
    for part in stripped.split('.') {
        if part.is_empty() || !part.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        segs.push(part.parse::<u64>().ok()?);
    }
    while segs.len() > 1 && segs.last() == Some(&0) {
        segs.pop();
    }
    Some(segs)
}

/// Normalize a JSON `version` field into `(canonical_version, major_version)`.
/// Missing/empty/invalid values degrade safely to `("0", 0)`.
pub fn normalize_version_value(
    raw: Option<&serde_json::Value>,
    plugin_name: &str,
) -> (String, u64) {
    let segs = match raw {
        None | Some(serde_json::Value::Null) => vec![0],
        Some(serde_json::Value::Number(n)) => {
            if let Some(v) = n.as_u64() {
                vec![v]
            } else {
                log::warn!(
                    "Invalid numeric version '{}' for plugin '{}'; falling back to '0'",
                    n,
                    plugin_name
                );
                vec![0]
            }
        }
        Some(serde_json::Value::String(s)) => match parse_version_str(s) {
            Some(segs) => segs,
            None => {
                log::warn!(
                    "Invalid version string '{}' for plugin '{}'; falling back to '0'",
                    s,
                    plugin_name
                );
                vec![0]
            }
        },
        Some(other) => {
            log::warn!(
                "Unsupported version value '{}' for plugin '{}'; falling back to '0'",
                other,
                plugin_name
            );
            vec![0]
        }
    };
    let major = segs[0];
    let canonical = segs
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(".");
    (canonical, major)
}

/// Compare two version strings numerically segment-by-segment (missing trailing segments = 0).
pub fn compare_version_strs(a: &str, b: &str) -> Ordering {
    let sa = parse_version_str(a).unwrap_or_else(|| vec![0]);
    let sb = parse_version_str(b).unwrap_or_else(|| vec![0]);
    let max_len = sa.len().max(sb.len());
    for i in 0..max_len {
        let va = sa.get(i).copied().unwrap_or(0);
        let vb = sb.get(i).copied().unwrap_or(0);
        match va.cmp(&vb) {
            Ordering::Equal => continue,
            non_eq => return non_eq,
        }
    }
    Ordering::Equal
}

fn parse_defaults_map(
    raw: Option<serde_json::Value>,
    plugin_name: &str,
) -> BTreeMap<String, serde_json::Value> {
    match raw {
        None | Some(serde_json::Value::Null) => BTreeMap::new(),
        Some(serde_json::Value::Object(map)) => map.into_iter().collect(),
        Some(_) => {
            log::warn!(
                "Invalid 'defaults' in plugin.json for plugin '{}' (expected JSON object); ignoring",
                plugin_name
            );
            BTreeMap::new()
        }
    }
}

fn is_valid_export_ident(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 128
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn parse_exports_block(raw: Option<serde_json::Value>, plugin_name: &str) -> PluginExports {
    let mut obj = match raw {
        None | Some(serde_json::Value::Null) => return PluginExports::default(),
        Some(serde_json::Value::Object(map)) => map,
        Some(_) => {
            log::warn!(
                "Invalid 'exports' in plugin.json for plugin '{}' (expected JSON object); ignoring",
                plugin_name
            );
            return PluginExports::default();
        }
    };

    let mut exports = PluginExports::default();
    let mut seen_vars: std::collections::HashSet<(ExportStoreKind, String, String)> =
        std::collections::HashSet::new();
    let mut seen_topics: std::collections::HashSet<String> = std::collections::HashSet::new();

    match obj.remove("variables") {
        None | Some(serde_json::Value::Null) => {}
        Some(serde_json::Value::Array(arr)) => {
            for item in arr {
                let mut spec: ExportedVariableSpec = match serde_json::from_value(item) {
                    Ok(v) => v,
                    Err(e) => {
                        log::warn!(
                            "Skipping invalid exports.variables entry in plugin '{}': {}",
                            plugin_name,
                            e
                        );
                        continue;
                    }
                };
                spec.namespace = spec.namespace.trim().to_string();
                spec.key = spec.key.trim().to_string();
                spec.description = non_empty_trimmed(spec.description);
                if spec.schema.as_ref().is_some_and(|v| !v.is_object()) {
                    spec.schema = None;
                }

                if !is_valid_export_ident(&spec.namespace) {
                    log::warn!(
                        "Skipping exports.variables entry with invalid namespace '{}' in plugin '{}'",
                        spec.namespace,
                        plugin_name
                    );
                    continue;
                }
                if spec.store == ExportStoreKind::Persist
                    && spec.namespace == crate::db::PLUGIN_CONFIG_NAMESPACE
                {
                    log::warn!(
                        "Skipping exports.variables entry targeting protected 'persist:config' in plugin '{}'",
                        plugin_name
                    );
                    continue;
                }
                if spec.key.is_empty()
                    || spec.key.len() > 128
                    || spec.key.contains('/')
                    || spec.key.chars().any(|c| c.is_control())
                {
                    log::warn!(
                        "Skipping exports.variables entry with invalid key '{}' in plugin '{}'",
                        spec.key,
                        plugin_name
                    );
                    continue;
                }
                if spec.key.contains('<') || spec.key.contains('>') || spec.key.contains('*') {
                    spec.key_pattern = true;
                } else if !spec.key_pattern && !pekv_web::is_valid_key(&spec.key) {
                    log::warn!(
                        "Skipping exports.variables entry with invalid key '{}' in plugin '{}'",
                        spec.key,
                        plugin_name
                    );
                    continue;
                }
                let dedup_key = (spec.store, spec.namespace.clone(), spec.key.clone());
                if seen_vars.insert(dedup_key) {
                    exports.variables.push(spec);
                }
            }
        }
        Some(_) => {
            log::warn!(
                "Invalid 'exports.variables' in plugin.json for plugin '{}' (expected JSON array); ignoring",
                plugin_name
            );
        }
    }

    match obj.remove("topics") {
        None | Some(serde_json::Value::Null) => {}
        Some(serde_json::Value::Array(arr)) => {
            for item in arr {
                let mut spec: ExportedTopicSpec = match serde_json::from_value(item) {
                    Ok(t) => t,
                    Err(e) => {
                        log::warn!(
                            "Skipping invalid exports.topics entry in plugin '{}': {}",
                            plugin_name,
                            e
                        );
                        continue;
                    }
                };
                spec.name = spec.name.trim().to_string();
                spec.description = non_empty_trimmed(spec.description);
                if spec.payload_schema.as_ref().is_some_and(|v| !v.is_object()) {
                    spec.payload_schema = None;
                }

                if !is_valid_export_ident(&spec.name)
                    || spec.name == crate::scene::SCENE_CONFIG_WATCH_TOPIC
                    || spec.name == crate::scene::ACTIVE_SCENE_WATCH_TOPIC
                {
                    log::warn!(
                        "Skipping exports.topics entry with invalid/reserved name '{}' in plugin '{}'",
                        spec.name,
                        plugin_name
                    );
                    continue;
                }
                if seen_topics.insert(spec.name.clone()) {
                    exports.topics.push(spec);
                }
            }
        }
        Some(_) => {
            log::warn!(
                "Invalid 'exports.topics' in plugin.json for plugin '{}' (expected JSON array); ignoring",
                plugin_name
            );
        }
    }

    exports
}

/// Pre-register statically declared `exports.topics` from `plugin.json` into `WebStateStore`
/// if not already present, while preserving any runtime visibility toggles persisted in `redb`.
pub async fn sync_declared_topics_for_plugins(
    store: &pekv_web::WebStateStore,
    plugins: &[PluginInfo],
) {
    for info in plugins {
        if info.exports.topics.is_empty() {
            continue;
        }
        let existing_names: std::collections::HashSet<String> = match store
            .list_topics(&info.namedomain)
        {
            Ok(list) => list.into_iter().map(|t| t.name).collect(),
            Err(e) => {
                log::warn!(
                    "Failed to list existing topics for '{}' while syncing manifest exports: {}",
                    info.namedomain,
                    e.message
                );
                continue;
            }
        };

        for topic in &info.exports.topics {
            if existing_names.contains(&topic.name) {
                continue;
            }
            let vis = if topic.public {
                pekv_web::TopicVisibility::Public
            } else {
                pekv_web::TopicVisibility::Private
            };
            if let Err(e) = store
                .configure_topic(
                    &info.namedomain,
                    &topic.name,
                    vis,
                    topic.description.clone(),
                )
                .await
            {
                log::warn!(
                    "Failed to pre-register declared topic '{}:{}': {}",
                    info.namedomain,
                    topic.name,
                    e.message
                );
            }
        }
    }
}

fn parse_plugin_manifest(plugin_dir: &Path, name: &str) -> PluginManifest {
    let manifest_path = plugin_dir.join("plugin.json");
    if !manifest_path.is_file() {
        return PluginManifest::default();
    }
    let raw = match fs::read_to_string(&manifest_path) {
        Ok(raw) => raw,
        Err(e) => {
            log::warn!(
                "Failed to read plugin.json for plugin '{}' at {:?} ({}); falling back to defaults",
                name,
                manifest_path,
                e
            );
            return PluginManifest::default();
        }
    };
    match serde_json::from_str::<PluginManifest>(&raw) {
        Ok(m) => m,
        Err(e) => {
            log::warn!(
                "Invalid plugin.json for plugin '{}' at {:?} ({}); falling back to directory name",
                name,
                manifest_path,
                e
            );
            PluginManifest::default()
        }
    }
}

/// Scan first-level subdirectories of `html_dir` containing `plugin.html` (strictly no `index.html` compat).
/// `default` and `list` are ordered first as built-in plugins; remaining plugins follow alphabetically.
pub fn scan_plugins(html_dir: &Path) -> Vec<PluginInfo> {
    let mut plugins = Vec::new();
    let Ok(entries) = fs::read_dir(html_dir) else {
        log::warn!(
            "Plugins directory {:?} not readable during scan; returning empty plugin list",
            html_dir
        );
        return plugins;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !is_valid_plugin_name(name) {
            continue;
        }
        let view_path = path.join("plugin.html");
        if !view_path.is_file() {
            continue;
        }

        let manifest = parse_plugin_manifest(&path, name);
        let plugin_id = match non_empty_trimmed(manifest.plugin_id) {
            Some(id) if is_valid_plugin_id(&id) => id,
            Some(bad_id) => {
                log::warn!(
                    "Invalid plugin_id '{}' in plugin '{}'; falling back to directory name",
                    bad_id,
                    name
                );
                name.to_string()
            }
            None => name.to_string(),
        };
        let (version, major_version) = normalize_version_value(manifest.version.as_ref(), name);
        let namedomain = format!("{}@{}", plugin_id, major_version);
        let title = non_empty_trimmed(manifest.name).or_else(|| non_empty_trimmed(manifest.title));
        let title_i18n = clean_i18n_map(manifest.title_i18n);
        let description_i18n = clean_i18n_map(manifest.description_i18n);
        let has_custom_manage = path.join("manage.html").is_file();
        let is_builtin = name == "canvas";
        let obs = manifest.obs.unwrap_or_default();
        let defaults = parse_defaults_map(manifest.defaults, name);
        let exports = parse_exports_block(manifest.exports, name);
        let parsed_defaults = Arc::new(pekv_web::parse_defaults_map(&defaults, &namedomain));

        plugins.push(PluginInfo {
            name: name.to_string(),
            plugin_id,
            version,
            major_version,
            namedomain,
            route: format!("/{}/", name),
            manage_route: format!("/{}/m", name),
            has_custom_manage,
            is_builtin,
            title,
            title_i18n,
            description: non_empty_trimmed(manifest.description),
            description_i18n,
            obs_width: obs.width.filter(|&w| w > 0),
            obs_height: obs.height.filter(|&h| h > 0),
            defaults,
            exports,
            parsed_defaults,
        });
    }

    plugins.sort_by(|a, b| {
        fn rank(name: &str) -> u8 {
            match name {
                "canvas" => 0,
                "background" => 1,
                "transparent-danmu" => 2,
                "list" => 3,
                _ => 4,
            }
        }
        rank(&a.name)
            .cmp(&rank(&b.name))
            .then_with(|| a.name.cmp(&b.name))
    });

    // Warn if multiple plugin directories declare identical (plugin_id, version)
    let mut id_ver_groups: HashMap<(&str, &str), Vec<&str>> = HashMap::new();
    for p in &plugins {
        id_ver_groups
            .entry((p.plugin_id.as_str(), p.version.as_str()))
            .or_default()
            .push(p.name.as_str());
    }
    for ((pid, ver), dirs) in id_ver_groups {
        if dirs.len() > 1 {
            log::warn!(
                "Duplicate plugin_id '{}' with identical version '{}' across directories {:?}; lookup will fallback by plugin_name",
                pid,
                ver,
                dirs
            );
        }
    }

    plugins
}

#[cfg(feature = "file-watcher")]
fn is_relevant_fs_event(kind: &EventKind) -> bool {
    !matches!(kind, EventKind::Access(_))
}

/// Auto-discovering registry and `notify` file watcher for `static/html/` plugins.
pub struct PluginRegistry {
    html_dir: PathBuf,
    plugins_tx: watch::Sender<Vec<PluginInfo>>,
}

impl PluginRegistry {
    /// Construct a `PluginRegistry` and perform the initial synchronous scan.
    pub fn new(html_dir: PathBuf) -> Self {
        let initial = scan_plugins(&html_dir);
        let (plugins_tx, _) = watch::channel(initial);
        Self {
            html_dir,
            plugins_tx,
        }
    }

    pub fn list(&self) -> Vec<PluginInfo> {
        self.plugins_tx.borrow().clone()
    }

    pub fn len(&self) -> usize {
        self.plugins_tx.borrow().len()
    }

    pub fn is_empty(&self) -> bool {
        self.plugins_tx.borrow().is_empty()
    }

    pub fn get(&self, name: &str) -> Option<PluginInfo> {
        self.plugins_tx
            .borrow()
            .iter()
            .find(|p| p.name == name)
            .cloned()
    }

    /// Find the best installed plugin matching `namedomain` (highest full `version`, tie-break `name` asc).
    pub fn find_by_namedomain(&self, namedomain: &str) -> Option<PluginInfo> {
        self.plugins_tx
            .borrow()
            .iter()
            .filter(|p| p.namedomain == namedomain)
            .max_by(|a, b| {
                compare_version_strs(&a.version, &b.version).then_with(|| b.name.cmp(&a.name))
            })
            .cloned()
    }

    pub fn contains(&self, name: &str) -> bool {
        self.plugins_tx.borrow().iter().any(|p| p.name == name)
    }

    /// Resolve a target plugin identifier using:
    /// - Fast path 1: `@self` or exact match with `caller_plugin_name` -> caller's own directory instance.
    /// - Fast path 2: `target` containing `@` -> direct `namedomain` match (highest full `version`, tie-break `plugin_name` asc).
    /// - 3-level auto-fallback: `plugin_id` -> highest full `version` -> `plugin_name` (`name == target` preferred, else ASCII asc);
    ///   if 0 match `plugin_id`, fallback to exact `plugin_name == target`.
    pub fn resolve_target(
        &self,
        caller_plugin_name: Option<&str>,
        target: &str,
    ) -> Option<PluginInfo> {
        let list = self.plugins_tx.borrow();

        // Fast path 1: self access (never hijacked by higher-version sibling with same plugin_id)
        if target == "@self" {
            let caller = caller_plugin_name?;
            return list.iter().find(|p| p.name == caller).cloned();
        }
        if let Some(caller) = caller_plugin_name
            && target == caller
            && let Some(found) = list.iter().find(|p| p.name == caller)
        {
            return Some(found.clone());
        }

        // Fast path 2: explicit namedomain `{plugin_id}@{major}`
        if target.contains('@') {
            return list
                .iter()
                .filter(|p| p.namedomain == target)
                .max_by(|a, b| {
                    compare_version_strs(&a.version, &b.version).then_with(|| b.name.cmp(&a.name))
                })
                .cloned();
        }

        // Level 1: match effective `plugin_id`; fallback to exact `plugin_name`
        // Level 2 & 3: highest full version, then `plugin_name == target`, then ASCII ascending `plugin_name`
        list.iter()
            .filter(|p| p.plugin_id == target)
            .max_by(|a, b| {
                compare_version_strs(&a.version, &b.version)
                    .then_with(|| (a.name == target).cmp(&(b.name == target)))
                    .then_with(|| b.name.cmp(&a.name))
            })
            .or_else(|| list.iter().find(|p| p.name == target))
            .cloned()
    }

    pub fn subscribe(&self) -> watch::Receiver<Vec<PluginInfo>> {
        self.plugins_tx.subscribe()
    }

    /// Re-scan `html_dir` and broadcast via watch channel if the plugin list changed.
    pub fn rescan(&self) -> bool {
        let next = scan_plugins(&self.html_dir);
        let changed = *self.plugins_tx.borrow() != next;
        if changed {
            log::info!(
                "🧩 Plugin registry updated ({} plugins in {:?})",
                next.len(),
                self.html_dir
            );
            self.plugins_tx.send_replace(next);
        }
        changed
    }

    /// Start recursive `notify` watching on `html_dir` with ~200ms debounce until `cancel` fires.
    #[cfg(feature = "file-watcher")]
    pub fn start_watching(self: &Arc<Self>, cancel: CancellationToken) -> Result<()> {
        if !self.html_dir.exists() {
            fs::create_dir_all(&self.html_dir).with_context(|| {
                format!("Failed to create plugins directory {:?}", self.html_dir)
            })?;
        }

        let (fs_tx, mut fs_rx) = mpsc::unbounded_channel::<()>();
        let mut watcher: RecommendedWatcher =
            notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
                if let Ok(event) = res
                    && is_relevant_fs_event(&event.kind)
                {
                    let _ = fs_tx.send(());
                }
            })
            .context("Failed to initialize plugin directory watcher")?;

        watcher
            .watch(&self.html_dir, RecursiveMode::Recursive)
            .with_context(|| format!("Failed to watch plugins directory {:?}", self.html_dir))?;

        let registry = self.clone();
        tokio::spawn(async move {
            let _watcher = watcher;
            let debounce = Duration::from_millis(200);
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    msg = fs_rx.recv() => {
                        if msg.is_none() {
                            break;
                        }
                        // Coalesce burst file events over ~200ms
                        tokio::select! {
                            _ = cancel.cancelled() => break,
                            _ = tokio::time::sleep(debounce) => {}
                        }
                        while fs_rx.try_recv().is_ok() {}
                        registry.rescan();
                    }
                }
            }
        });

        Ok(())
    }

    /// No-op stub when compiled without the `file-watcher` feature.
    #[cfg(not(feature = "file-watcher"))]
    pub fn start_watching(self: &Arc<Self>, _cancel: CancellationToken) -> Result<()> {
        log::debug!(
            "Plugin directory watcher compiled without 'file-watcher' feature; skipping watch on {:?}",
            self.html_dir
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pekv_web::{is_valid_key, parse_default_entry};
    use serde_json::json;
    use std::collections::BTreeSet;
    use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

    static PLUGIN_TEST_ID: AtomicU64 = AtomicU64::new(1);

    fn temp_html_dir(tag: &str) -> PathBuf {
        let id = PLUGIN_TEST_ID.fetch_add(1, AtomicOrdering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "dambo_plugin_test_{}_{}_{}",
            tag,
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_version_normalization_and_comparison() {
        assert_eq!(normalize_version_value(None, "p"), ("0".to_string(), 0));
        assert_eq!(
            normalize_version_value(Some(&serde_json::json!(0)), "p"),
            ("0".to_string(), 0)
        );
        assert_eq!(
            normalize_version_value(Some(&serde_json::json!(2)), "p"),
            ("2".to_string(), 2)
        );
        assert_eq!(
            normalize_version_value(Some(&serde_json::json!("v1.0.0")), "p"),
            ("1".to_string(), 1)
        );
        assert_eq!(
            normalize_version_value(Some(&serde_json::json!("1.2.0")), "p"),
            ("1.2".to_string(), 1)
        );
        assert_eq!(
            normalize_version_value(Some(&serde_json::json!("0.0.0")), "p"),
            ("0".to_string(), 0)
        );
        assert_eq!(
            normalize_version_value(Some(&serde_json::json!("bad-ver")), "p"),
            ("0".to_string(), 0)
        );

        assert_eq!(compare_version_strs("1", "1.0.0"), Ordering::Equal);
        assert_eq!(compare_version_strs("1.10.2", "1.2.1"), Ordering::Greater);
        assert_eq!(compare_version_strs("1.2.1", "1.2"), Ordering::Greater);
        assert_eq!(compare_version_strs("0.1", "0"), Ordering::Greater);
    }

    #[test]
    fn test_scan_plugins_discovery_reserved_filtering_manifest_fallback_and_sorting() {
        let dir = temp_html_dir("scan");

        // Builtin (canvas) & external (transparent-danmu with plugin.json, list without plugin.json)
        fs::create_dir_all(dir.join("canvas")).unwrap();
        fs::write(dir.join("canvas/plugin.html"), "<html>canvas</html>").unwrap();

        fs::create_dir_all(dir.join("list")).unwrap();
        fs::write(dir.join("list/plugin.html"), "<html>list</html>").unwrap();

        fs::create_dir_all(dir.join("transparent-danmu")).unwrap();
        fs::write(
            dir.join("transparent-danmu/plugin.html"),
            "<html>transparent-danmu</html>",
        )
        .unwrap();
        fs::write(
            dir.join("transparent-danmu/manage.html"),
            "<html>manage</html>",
        )
        .unwrap();
        fs::write(
            dir.join("transparent-danmu/plugin.json"),
            r#"{"name":"透明弹幕","version":"1.2.0","description":"主力透明挂件","obs":{"width":420,"height":720},"defaults":{"timeout":300}}"#,
        )
        .unwrap();

        // Custom plugins: beta (legacy title), alpha (corrupt json), assets (no longer reserved!)
        fs::create_dir_all(dir.join("beta-widget")).unwrap();
        fs::write(dir.join("beta-widget/plugin.html"), "<html>beta</html>").unwrap();
        fs::write(
            dir.join("beta-widget/plugin.json"),
            r#"{"title":"Beta Widget","description":"Custom","plugin_id":"beta"}"#,
        )
        .unwrap();

        fs::create_dir_all(dir.join("alpha_widget")).unwrap();
        fs::write(dir.join("alpha_widget/plugin.html"), "<html>alpha</html>").unwrap();
        fs::write(dir.join("alpha_widget/plugin.json"), "{ invalid json").unwrap();

        fs::create_dir_all(dir.join("assets")).unwrap();
        fs::write(dir.join("assets/plugin.html"), "<html>assets plugin</html>").unwrap();

        // Ignored directories: legacy index.html only (no plugin.html), reserved ws/api/sdk/admin, invalid chars
        fs::create_dir_all(dir.join("legacy-only")).unwrap();
        fs::write(dir.join("legacy-only/index.html"), "<html>legacy</html>").unwrap();
        fs::create_dir_all(dir.join("no-entry")).unwrap();
        fs::create_dir_all(dir.join("ws")).unwrap();
        fs::write(dir.join("ws/plugin.html"), "<html>reserved</html>").unwrap();
        fs::create_dir_all(dir.join("api")).unwrap();
        fs::write(dir.join("api/plugin.html"), "<html>reserved</html>").unwrap();
        fs::create_dir_all(dir.join("sdk")).unwrap();
        fs::write(dir.join("sdk/plugin.html"), "<html>reserved</html>").unwrap();
        fs::create_dir_all(dir.join("admin")).unwrap();
        fs::write(dir.join("admin/plugin.html"), "<html>reserved</html>").unwrap();
        fs::create_dir_all(dir.join("ADMIN")).unwrap();
        fs::write(dir.join("ADMIN/plugin.html"), "<html>reserved</html>").unwrap();
        assert!(!is_valid_plugin_id("admin"));
        assert!(!is_valid_plugin_id("Admin"));
        assert!(!is_valid_plugin_id("sdk"));
        assert!(!is_valid_plugin_id("api"));
        assert!(!is_valid_plugin_id("ws"));
        fs::create_dir_all(dir.join("bad.name")).unwrap();
        fs::write(dir.join("bad.name/plugin.html"), "<html>dot</html>").unwrap();

        let list = scan_plugins(&dir);
        let names: Vec<&str> = list.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "canvas",
                "transparent-danmu",
                "list",
                "alpha_widget",
                "assets",
                "beta-widget"
            ]
        );

        assert!(list[0].is_builtin);
        assert_eq!(list[0].name, "canvas");

        assert!(!list[1].is_builtin);
        assert_eq!(list[1].route, "/transparent-danmu/");
        assert_eq!(list[1].manage_route, "/transparent-danmu/m");
        assert!(list[1].has_custom_manage);
        assert_eq!(list[1].plugin_id, "transparent-danmu");
        assert_eq!(list[1].version, "1.2");
        assert_eq!(list[1].major_version, 1);
        assert_eq!(list[1].namedomain, "transparent-danmu@1");
        assert_eq!(list[1].display_title(), "透明弹幕");
        assert_eq!(list[1].obs_width, Some(420));
        assert_eq!(list[1].obs_height, Some(720));
        assert_eq!(
            list[1].defaults.get("timeout"),
            Some(&serde_json::json!(300))
        );

        assert!(!list[2].is_builtin);
        assert!(!list[2].has_custom_manage);
        assert_eq!(list[2].version, "0");
        assert_eq!(list[2].namedomain, "list@0");
        assert_eq!(list[2].display_title(), "list");

        assert_eq!(list[5].plugin_id, "beta");
        assert_eq!(list[5].namedomain, "beta@0");
        assert_eq!(list[5].display_title(), "Beta Widget");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_resolve_target_fast_paths_and_three_level_fallback() {
        let dir = temp_html_dir("resolve");

        // points (1.0 -> points@1) and points_v2 (2.0 -> points@2) share plugin_id "points"
        fs::create_dir_all(dir.join("points")).unwrap();
        fs::write(dir.join("points/plugin.html"), "<html>p1</html>").unwrap();
        fs::write(
            dir.join("points/plugin.json"),
            r#"{"plugin_id":"points","version":"1.0.0"}"#,
        )
        .unwrap();

        fs::create_dir_all(dir.join("points_v2")).unwrap();
        fs::write(dir.join("points_v2/plugin.html"), "<html>p2</html>").unwrap();
        fs::write(
            dir.join("points_v2/plugin.json"),
            r#"{"plugin_id":"points","version":"2.0.0"}"#,
        )
        .unwrap();

        // Same plugin_id and identical version (tie -> fallback by plugin_name)
        fs::create_dir_all(dir.join("dup_b")).unwrap();
        fs::write(dir.join("dup_b/plugin.html"), "<html>b</html>").unwrap();
        fs::write(
            dir.join("dup_b/plugin.json"),
            r#"{"plugin_id":"dup","version":"1.0"}"#,
        )
        .unwrap();

        fs::create_dir_all(dir.join("dup_a")).unwrap();
        fs::write(dir.join("dup_a/plugin.html"), "<html>a</html>").unwrap();
        fs::write(
            dir.join("dup_a/plugin.json"),
            r#"{"plugin_id":"dup","version":"1"}"#,
        )
        .unwrap();

        let registry = PluginRegistry::new(dir.clone());

        // Fast path 1: `@self` and caller accessing own name must NOT be hijacked by points_v2
        let self_p1 = registry.resolve_target(Some("points"), "@self").unwrap();
        assert_eq!(self_p1.name, "points");
        assert_eq!(self_p1.namedomain, "points@1");

        let own_p1 = registry.resolve_target(Some("points"), "points").unwrap();
        assert_eq!(own_p1.name, "points");
        assert_eq!(own_p1.namedomain, "points@1");

        // Cross-plugin lookup for "points": hits plugin_id "points", selects highest version (2.0 -> points_v2)
        let cross_p = registry.resolve_target(Some("dup_a"), "points").unwrap();
        assert_eq!(cross_p.name, "points_v2");
        assert_eq!(cross_p.namedomain, "points@2");

        // Fast path 2: explicit namedomain `points@1` hits points@1 even from another plugin
        let by_domain = registry.resolve_target(Some("dup_a"), "points@1").unwrap();
        assert_eq!(by_domain.name, "points");

        // Level 1 miss -> fallback exact plugin_name
        let by_dir = registry.resolve_target(Some("dup_a"), "points_v2").unwrap();
        assert_eq!(by_dir.name, "points_v2");

        // Level 2 tie -> Level 3 ASCII ascending `dup_a` over `dup_b`
        let tie = registry.resolve_target(Some("points"), "dup").unwrap();
        assert_eq!(tie.name, "dup_a");

        // Non-existent returns None
        assert!(registry.resolve_target(Some("points"), "missing").is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(feature = "file-watcher")]
    #[tokio::test]
    async fn test_plugin_registry_notify_hot_reload() {
        let dir = temp_html_dir("watch");
        fs::create_dir_all(dir.join("transparent-danmu")).unwrap();
        fs::write(
            dir.join("transparent-danmu/plugin.html"),
            "<html>transparent-danmu</html>",
        )
        .unwrap();

        let registry = Arc::new(PluginRegistry::new(dir.clone()));
        assert_eq!(registry.list().len(), 1);
        let mut rx = registry.subscribe();

        let cancel = CancellationToken::new();
        registry.start_watching(cancel.clone()).unwrap();

        // Give OS watcher a brief moment to register directory descriptor
        tokio::time::sleep(Duration::from_millis(100)).await;

        // 1. Dynamically add a new plugin
        fs::create_dir_all(dir.join("hot-plugin")).unwrap();
        fs::write(dir.join("hot-plugin/plugin.html"), "<html>hot</html>").unwrap();

        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                rx.changed().await.unwrap();
                if rx.borrow().iter().any(|p| p.name == "hot-plugin") {
                    break;
                }
            }
        })
        .await
        .expect("timed out waiting for hot-plugin creation");

        // 2. Dynamically update plugin.json manifest
        fs::write(
            dir.join("hot-plugin/plugin.json"),
            r#"{"name":"Hot Reloaded Title","version":"1.1.0"}"#,
        )
        .unwrap();

        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                rx.changed().await.unwrap();
                if let Some(p) = rx.borrow().iter().find(|p| p.name == "hot-plugin")
                    && p.title.as_deref() == Some("Hot Reloaded Title")
                    && p.namedomain == "hot-plugin@1"
                {
                    break;
                }
            }
        })
        .await
        .expect("timed out waiting for hot-plugin manifest update");

        // 3. Dynamically remove the plugin
        fs::remove_dir_all(dir.join("hot-plugin")).unwrap();

        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                rx.changed().await.unwrap();
                if !rx.borrow().iter().any(|p| p.name == "hot-plugin") {
                    break;
                }
            }
        })
        .await
        .expect("timed out waiting for hot-plugin removal");

        cancel.cancel();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_builtin_plugin_manifests_and_defaults_are_valid() {
        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = scan_plugins(&html_dir);
        let names: BTreeSet<&str> = plugins.iter().map(|p| p.name.as_str()).collect();
        for required in [
            "canvas",
            "background",
            "transparent-danmu",
            "clean-overlay-danmu",
            "danmu-sender",
            "list",
            "sc-ticker",
            "game24",
            "scoreboard",
            "us-stock-hud",
        ] {
            assert!(
                names.contains(required),
                "Expected shipped plugin '{}' in {:?}, got {:?}",
                required,
                html_dir,
                names
            );
        }
        assert!(
            !names.contains("default"),
            "Legacy 'default' plugin directory must no longer exist"
        );
        assert!(
            !names.contains("scene"),
            "Legacy 'scene' plugin directory must no longer exist"
        );

        for p in &plugins {
            assert!(matches!(
                p.name.as_str(),
                "canvas"
                    | "background"
                    | "transparent-danmu"
                    | "clean-overlay-danmu"
                    | "danmu-sender"
                    | "list"
                    | "sc-ticker"
                    | "game24"
                    | "scoreboard"
                    | "us-stock-hud"
            ));
            // Strictly only `canvas` is classified as a built-in plugin; all other plugins (including `background`) are external
            let expected_builtin = p.name == "canvas";
            assert_eq!(
                p.is_builtin, expected_builtin,
                "Plugin '{}' is_builtin mismatch",
                p.name
            );
            assert!(
                !p.plugin_id.is_empty(),
                "Plugin '{}' should declare plugin_id",
                p.name
            );
            assert_ne!(
                p.version, "0",
                "Built-in plugin '{}' should declare non-zero version",
                p.name
            );
            assert!(
                p.title.is_some(),
                "Built-in plugin '{}' should declare name/title",
                p.name
            );
            assert!(
                !p.defaults.is_empty(),
                "Built-in plugin '{}' should expose v2 defaults",
                p.name
            );
            for (k, raw_v) in &p.defaults {
                let parsed = parse_default_entry(raw_v).unwrap_or_else(|e| {
                    panic!(
                        "Built-in plugin '{}' default '{}' failed validation: {}",
                        p.name, k, e
                    )
                });
                assert!(is_valid_key(k), "Invalid key '{}' in '{}'", k, p.name);
                assert_ne!(parsed.value, serde_json::Value::Null);
            }
        }
    }

    #[test]
    fn test_canvas_plugin_assets_and_security_contract() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html/canvas");
        for file in [
            "plugin.json",
            "plugin.html",
            "plugin.css",
            "plugin.js",
            "manage.html",
            "manage.css",
            "manage.js",
        ] {
            assert!(
                dir.join(file).is_file(),
                "Missing canvas asset file '{}'",
                file
            );
        }

        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = scan_plugins(&html_dir);
        let canvas = plugins
            .iter()
            .find(|p| p.name == "canvas")
            .expect("canvas plugin should be discovered by scan_plugins");
        assert_eq!(canvas.plugin_id, "canvas");
        assert_eq!(canvas.version, "1");
        assert_eq!(canvas.namedomain, "canvas@1");
        assert!(canvas.is_builtin);
        assert!(canvas.has_custom_manage);
        assert_eq!(canvas.obs_width, Some(960));
        assert_eq!(canvas.obs_height, Some(540));
        assert_eq!(canvas.display_title_for_locale("zh-CN"), "场景画布");
        assert_eq!(canvas.display_title_for_locale("en"), "Scene Canvas");
        assert_eq!(canvas.display_title_for_locale("ja"), "シーンキャンバス");
        assert!(canvas.defaults.contains_key("layout"));
        let default_layout = &canvas.parsed_defaults["layout"].value;
        assert_eq!(default_layout["resolution"]["width"], json!(1920));
        assert_eq!(default_layout["resolution"]["height"], json!(1080));
        assert!(default_layout.get("scene_mode").is_none());
        assert!(default_layout.get("locked_scene").is_none());

        let plugin_html = fs::read_to_string(dir.join("plugin.html")).unwrap();
        let plugin_js = fs::read_to_string(dir.join("plugin.js")).unwrap();
        let manage_html = fs::read_to_string(dir.join("manage.html")).unwrap();
        let manage_js = fs::read_to_string(dir.join("manage.js")).unwrap();

        assert!(plugin_html.contains("no-referrer"));
        assert!(plugin_html.contains("<base href=\"/canvas/\""));
        assert!(plugin_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(plugin_html.contains("./plugin.js"));

        assert!(!manage_html.contains("no-referrer"));
        assert!(!manage_html.contains("<a "));
        assert!(manage_html.contains("<base href=\"/canvas/\""));
        assert!(manage_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(manage_html.contains("./manage.js"));

        assert!(plugin_js.contains("isSelfCanvasId"));
        assert!(plugin_js.contains("use_default_params"));
        assert!(plugin_js.contains("Dambo.scene.onActiveChange"));
        assert!(plugin_js.contains("Dambo.config.watchAllScenes"));
        assert!(plugin_js.contains("buildLayerFilterCss"));

        assert!(manage_js.contains("isSelfCanvasId"));
        assert!(manage_js.contains("use_default_params"));
        assert!(manage_js.contains("canvas_preview"));
        assert!(manage_js.contains("Dambo.plugin.unlockManage"));
        assert!(manage_js.contains("setForScene"));
        assert!(manage_js.contains("Dambo.scene"));
        assert!(manage_js.contains("buildLayerFilterCss"));
        assert!(manage_js.contains("setFilterDrawerOpen(false)"));
        assert!(manage_html.contains("btn-scene-create"));
        assert!(manage_html.contains("btn-scene-edit"));
        assert!(manage_html.contains("btn-scene-delete"));
        assert!(manage_html.contains("scene-modal"));
        assert!(manage_html.contains("scene-modal-name-input"));
        assert!(manage_html.contains("scene-modal-slug-input"));
        assert!(manage_html.contains("btn-insp-open-plugin-config"));
        assert!(manage_html.contains("id=\"insp-filter-drawer\""));
        assert!(manage_html.contains("id=\"btn-toggle-filter-drawer\""));
        assert!(
            manage_html
                .contains("id=\"insp-filter-drawer-body\" class=\"insp-drawer-body hidden\"")
        );
        assert!(!manage_html.contains("scene-meta-group"));
        assert!(!manage_html.contains("copy-source-select"));
        assert!(!manage_html.contains("btn-copy-from-scene"));

        // Verify a layer containing per-layer `filters` validates cleanly against `canvas` layout schema
        let filtered_layout = json!({
            "resolution": { "width": 1920, "height": 1080 },
            "layers": [
                {
                    "id": "l-filtered-1",
                    "plugin_id": "transparent-danmu",
                    "name": "透明弹幕",
                    "x": 20, "y": 40, "width": 420, "height": 720,
                    "z_index": 1, "scale": 1, "opacity": 1, "visible": true,
                    "use_default_params": false, "locked": false,
                    "filters": {
                        "enabled": true,
                        "blur": 2.5,
                        "brightness": 110,
                        "contrast": 105,
                        "saturate": 120,
                        "hue_rotate": -15,
                        "grayscale": 0,
                        "sepia": 10,
                        "invert": 0,
                        "drop_shadow_blur": 12,
                        "drop_shadow_x": 0,
                        "drop_shadow_y": 4,
                        "drop_shadow_color": "#000000",
                        "blend_mode": "screen"
                    }
                }
            ]
        });
        let layout_def = &canvas.parsed_defaults["layout"];
        pekv_web::schema::validate_value_against(
            layout_def.data_type,
            layout_def.meta.as_ref(),
            &filtered_layout,
            0,
            "layout",
        )
        .expect("canvas layout with per-layer filters must pass schema validation");

        for (name, content) in [
            ("plugin.html", &plugin_html),
            ("plugin.js", &plugin_js),
            ("manage.html", &manage_html),
            ("manage.js", &manage_js),
        ] {
            assert!(
                !content.contains("innerHTML"),
                "{} must never use innerHTML",
                name
            );
            assert!(
                !content.contains("fetch("),
                "{} must use Dambo SDK rather than raw fetch()",
                name
            );
            assert!(
                !content.contains("localhost") && !content.contains("127.0.0.1"),
                "{} must not hardcode hostnames",
                name
            );
        }
    }

    #[test]
    fn test_background_plugin_assets_and_security_contract() {
        let dir =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html/background");
        for file in [
            "plugin.json",
            "plugin.html",
            "plugin.css",
            "plugin.js",
            "manage.html",
            "manage.css",
            "manage.js",
            "assets/preset-night-glow.png",
            "assets/preset-vignette-soft.png",
            "assets/preset-neon-frame.png",
        ] {
            assert!(
                dir.join(file).is_file(),
                "Missing background plugin asset file '{}'",
                file
            );
        }

        for preset in [
            "assets/preset-night-glow.png",
            "assets/preset-vignette-soft.png",
            "assets/preset-neon-frame.png",
        ] {
            let bytes = fs::read(dir.join(preset)).unwrap();
            let meta = crate::assets::inspect_image_bytes(&bytes).unwrap_or_else(|e| {
                panic!(
                    "Bundled preset '{}' failed image validation: {}",
                    preset, e.message
                )
            });
            assert_eq!(meta.format, crate::assets::ImageFormat::Png);
            assert!(meta.width >= 320 && meta.height >= 180);
        }

        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = scan_plugins(&html_dir);
        let bg = plugins
            .iter()
            .find(|p| p.name == "background")
            .expect("background plugin should be discovered by scan_plugins");
        assert_eq!(bg.plugin_id, "background");
        assert_eq!(bg.version, "1");
        assert_eq!(bg.namedomain, "background@1");
        assert!(!bg.is_builtin);
        assert!(bg.has_custom_manage);
        assert_eq!(bg.display_title_for_locale("zh-CN"), "背景与边框");
        assert_eq!(bg.display_title_for_locale("en"), "Background & Frame");
        assert_eq!(bg.display_title_for_locale("ja"), "背景・フレーム");
        for key in ["mode", "items", "slideshow", "style"] {
            assert!(
                bg.defaults.contains_key(key),
                "background plugin missing default key '{}'",
                key
            );
        }
        assert_eq!(bg.parsed_defaults["mode"].value, json!("stack"));
        assert_eq!(
            bg.parsed_defaults["style"].value["bg_color"],
            json!("transparent")
        );

        let plugin_html = fs::read_to_string(dir.join("plugin.html")).unwrap();
        let plugin_js = fs::read_to_string(dir.join("plugin.js")).unwrap();
        let manage_html = fs::read_to_string(dir.join("manage.html")).unwrap();
        let manage_js = fs::read_to_string(dir.join("manage.js")).unwrap();

        assert!(plugin_html.contains("no-referrer"));
        assert!(plugin_html.contains("<base href=\"/background/\""));
        assert!(plugin_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(plugin_html.contains("./plugin.js"));

        assert!(!manage_html.contains("no-referrer"));
        assert!(!manage_html.contains("<a "));
        assert!(manage_html.contains("<base href=\"/background/\""));
        assert!(manage_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(manage_html.contains("./manage.js"));

        assert!(plugin_js.contains("Dambo.assets.url"));
        assert!(plugin_js.contains("Dambo.config.watch"));
        assert!(manage_js.contains("Dambo.assets.list"));
        assert!(manage_js.contains("Dambo.assets.upload"));
        assert!(manage_js.contains("Dambo.assets.remove"));
        assert!(manage_js.contains("Dambo.plugin.unlockManage"));
        assert!(manage_js.contains("Dambo.scene.appendToUrl"));

        for (name, content) in [
            ("plugin.html", &plugin_html),
            ("plugin.js", &plugin_js),
            ("manage.html", &manage_html),
            ("manage.js", &manage_js),
        ] {
            assert!(
                !content.contains("innerHTML"),
                "{} must never use innerHTML",
                name
            );
            assert!(
                !content.contains("fetch("),
                "{} must use Dambo SDK rather than raw fetch()",
                name
            );
            assert!(
                !content.contains("localhost") && !content.contains("127.0.0.1"),
                "{} must not hardcode hostnames",
                name
            );
        }
    }

    #[test]
    fn test_clean_overlay_danmu_plugin_assets_and_security_contract() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../static/html/clean-overlay-danmu");
        for file in [
            "plugin.json",
            "plugin.html",
            "plugin.css",
            "plugin.js",
            "manage.html",
            "manage.css",
            "manage.js",
        ] {
            assert!(
                dir.join(file).is_file(),
                "Missing clean-overlay-danmu plugin asset file '{}'",
                file
            );
        }

        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = scan_plugins(&html_dir);
        let plugin = plugins
            .iter()
            .find(|p| p.name == "clean-overlay-danmu")
            .expect("clean-overlay-danmu plugin should be discovered by scan_plugins");
        assert_eq!(plugin.plugin_id, "clean-overlay-danmu");
        assert_eq!(plugin.version, "1");
        assert_eq!(plugin.namedomain, "clean-overlay-danmu@1");
        assert!(!plugin.is_builtin);
        assert!(plugin.has_custom_manage);
        assert_eq!(plugin.route, "/clean-overlay-danmu/");
        assert_eq!(plugin.manage_route, "/clean-overlay-danmu/m");
        assert_eq!(plugin.obs_width, Some(420));
        assert_eq!(plugin.obs_height, Some(800));
        assert_eq!(plugin.display_title_for_locale("zh-CN"), "无框浮层弹幕");
        assert_eq!(
            plugin.display_title_for_locale("en"),
            "Clean Overlay Danmaku"
        );
        assert_eq!(plugin.display_title_for_locale("ja"), "フレームレス弾幕");

        for key in [
            "align",
            "font_size",
            "meta_font_size",
            "text_color",
            "meta_color",
            "stroke_width",
            "stroke_color",
            "line_height",
            "item_gap",
            "show_avatar",
            "show_medal",
            "show_guard",
            "max_items",
            "fade_height",
            "sticker_size",
        ] {
            assert!(
                plugin.defaults.contains_key(key),
                "clean-overlay-danmu plugin missing default key '{}'",
                key
            );
        }
        assert_eq!(plugin.parsed_defaults["align"].value, json!("right"));
        assert_eq!(plugin.parsed_defaults["font_size"].value, json!(22));
        assert_eq!(plugin.parsed_defaults["meta_font_size"].value, json!(13));
        assert_eq!(plugin.parsed_defaults["fade_height"].value, json!(96));

        let plugin_html = fs::read_to_string(dir.join("plugin.html")).unwrap();
        let plugin_js = fs::read_to_string(dir.join("plugin.js")).unwrap();
        let manage_html = fs::read_to_string(dir.join("manage.html")).unwrap();
        let manage_js = fs::read_to_string(dir.join("manage.js")).unwrap();

        assert!(plugin_html.contains("no-referrer"));
        assert!(plugin_html.contains("<base href=\"/clean-overlay-danmu/\""));
        assert!(plugin_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(plugin_html.contains("./plugin.js"));

        assert!(!manage_html.contains("no-referrer"));
        assert!(!manage_html.contains("<a "));
        assert!(manage_html.contains("<base href=\"/clean-overlay-danmu/\""));
        assert!(manage_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(manage_html.contains("./manage.js"));

        assert!(plugin_js.contains("Dambo.connect"));
        assert!(plugin_js.contains("Dambo.scene.onActiveChange"));
        assert!(plugin_js.contains("Dambo.config.watchAllScenes"));
        assert!(plugin_js.contains("Dambo.utils.renderContent"));
        assert!(manage_js.contains("getEntryForScene"));
        assert!(manage_js.contains("setForScene"));
        assert!(manage_js.contains("Dambo.config.reset"));
        assert!(manage_js.contains("Dambo.plugin.unlockManage"));
        assert!(manage_js.contains("Dambo.scene.appendToUrl"));

        for (name, content) in [
            ("plugin.html", &plugin_html),
            ("plugin.js", &plugin_js),
            ("manage.html", &manage_html),
            ("manage.js", &manage_js),
        ] {
            assert!(
                !content.contains("innerHTML"),
                "{} must never use innerHTML",
                name
            );
            assert!(
                !content.contains("outerHTML"),
                "{} must never use outerHTML",
                name
            );
            assert!(
                !content.contains("insertAdjacentHTML"),
                "{} must never use insertAdjacentHTML",
                name
            );
            assert!(
                !content.contains("fetch("),
                "{} must use Dambo SDK rather than raw fetch()",
                name
            );
            assert!(
                !content.contains("localhost") && !content.contains("127.0.0.1"),
                "{} must not hardcode hostnames",
                name
            );
        }
    }

    #[test]
    fn test_scoreboard_plugin_assets_and_security_contract() {
        let dir =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html/scoreboard");
        for file in [
            "plugin.json",
            "plugin.html",
            "plugin.css",
            "plugin.js",
            "manage.html",
            "manage.css",
            "manage.js",
        ] {
            assert!(
                dir.join(file).is_file(),
                "Missing scoreboard asset file '{}'",
                file
            );
        }

        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = scan_plugins(&html_dir);
        let sb = plugins
            .iter()
            .find(|p| p.name == "scoreboard")
            .expect("scoreboard plugin should be discovered by scan_plugins");
        assert_eq!(sb.plugin_id, "scoreboard");
        assert_eq!(sb.namedomain, "scoreboard@1");
        assert!(sb.has_custom_manage);
        assert!(sb.defaults.contains_key("theme"));
        assert!(sb.defaults.contains_key("layout"));
        assert!(sb.defaults.contains_key("sources"));
        assert!(sb.defaults.contains_key("storage_mode"));

        let plugin_html = fs::read_to_string(dir.join("plugin.html")).unwrap();
        let plugin_js = fs::read_to_string(dir.join("plugin.js")).unwrap();
        let manage_html = fs::read_to_string(dir.join("manage.html")).unwrap();
        let manage_js = fs::read_to_string(dir.join("manage.js")).unwrap();

        assert!(plugin_html.contains("no-referrer"));
        assert!(plugin_html.contains("<base href=\"/scoreboard/\""));
        assert!(plugin_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(plugin_html.contains("./plugin.js"));

        assert!(!manage_html.contains("no-referrer"));
        assert!(!manage_html.contains("<a "));
        assert!(manage_html.contains("<base href=\"/scoreboard/\""));
        assert!(manage_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(manage_html.contains("./manage.js"));

        assert!(manage_js.contains("Dambo.plugin.unlockManage"));
        assert!(manage_js.contains("Dambo.acl.set"));

        for (name, content) in [
            ("plugin.html", &plugin_html),
            ("plugin.js", &plugin_js),
            ("manage.html", &manage_html),
            ("manage.js", &manage_js),
        ] {
            assert!(
                !content.contains("innerHTML"),
                "{} must never use innerHTML",
                name
            );
            assert!(
                !content.contains("fetch("),
                "{} must use Dambo SDK rather than raw fetch()",
                name
            );
            assert!(
                !content.contains("localhost") && !content.contains("127.0.0.1"),
                "{} must not hardcode hostnames",
                name
            );
        }
    }

    #[test]
    fn test_us_stock_hud_plugin_assets_and_security_contract() {
        let dir =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html/us-stock-hud");
        for file in [
            "plugin.json",
            "plugin.html",
            "plugin.css",
            "plugin.js",
            "engine.js",
            "market.js",
            "chart.js",
            "manage.html",
            "manage.css",
            "manage.js",
        ] {
            assert!(
                dir.join(file).is_file(),
                "Missing us-stock-hud asset file '{}'",
                file
            );
        }

        let html_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let plugins = scan_plugins(&html_dir);
        let hud = plugins
            .iter()
            .find(|p| p.name == "us-stock-hud")
            .expect("us-stock-hud plugin should be discovered by scan_plugins");
        assert_eq!(hud.plugin_id, "us-stock-hud");
        assert_eq!(hud.version, "1");
        assert_eq!(hud.namedomain, "us-stock-hud@1");
        assert!(hud.has_custom_manage);
        assert_eq!(hud.obs_width, Some(1280));
        assert_eq!(hud.obs_height, Some(720));
        assert_eq!(
            hud.parsed_defaults
                .get("require_fan_medal")
                .map(|e| &e.value),
            Some(&json!(true))
        );
        assert_eq!(
            hud.parsed_defaults.get("initial_balance").map(|e| &e.value),
            Some(&json!(100000))
        );
        assert_eq!(
            hud.parsed_defaults.get("short_leverage").map(|e| &e.value),
            Some(&json!(2))
        );
        assert_eq!(
            hud.parsed_defaults
                .get("focus_lock_lv2_sec")
                .map(|e| &e.value),
            Some(&json!(20))
        );
        assert_eq!(
            hud.parsed_defaults
                .get("pos_card_duration_sec")
                .map(|e| &e.value),
            Some(&json!(6))
        );

        let plugin_html = fs::read_to_string(dir.join("plugin.html")).unwrap();
        let plugin_js = fs::read_to_string(dir.join("plugin.js")).unwrap();
        let engine_js = fs::read_to_string(dir.join("engine.js")).unwrap();
        let market_js = fs::read_to_string(dir.join("market.js")).unwrap();
        let chart_js = fs::read_to_string(dir.join("chart.js")).unwrap();
        let manage_html = fs::read_to_string(dir.join("manage.html")).unwrap();
        let manage_js = fs::read_to_string(dir.join("manage.js")).unwrap();

        assert!(plugin_html.contains("no-referrer"));
        assert!(plugin_html.contains("<base href=\"/us-stock-hud/\""));
        assert!(plugin_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(plugin_html.contains("./plugin.js"));
        for cmd in [
            "开户(open)",
            "买入(buy)",
            "卖出(sell)",
            "做空(short)",
            "平空(cover)",
            "查股(quote)",
            "持仓(pos)",
            "资产(bal)",
        ] {
            assert!(plugin_html.contains(cmd), "Missing command chip: {}", cmd);
        }
        assert!(!plugin_html.contains("data-mode-pill"));
        assert!(!plugin_html.contains("ws-link-pill"));
        assert!(!plugin_html.contains("topbar-safe-corner"));

        assert!(!manage_html.contains("no-referrer"));
        assert!(!manage_html.contains("<a "));
        assert!(manage_html.contains("<base href=\"/us-stock-hud/\""));
        assert!(manage_html.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(manage_html.contains("./manage.js"));

        for (name, content) in [
            ("plugin.html", &plugin_html),
            ("plugin.js", &plugin_js),
            ("engine.js", &engine_js),
            ("market.js", &market_js),
            ("chart.js", &chart_js),
            ("manage.html", &manage_html),
            ("manage.js", &manage_js),
        ] {
            assert!(
                !content.contains("innerHTML"),
                "{} must never use innerHTML",
                name
            );
            assert!(
                !content.contains("require("),
                "{} must never use require()",
                name
            );
            assert!(
                !content.contains("fetch('/api/") && !content.contains("fetch(\"/api/"),
                "{} must use Dambo SDK for platform APIs",
                name
            );
            assert!(
                !content.contains("localhost") && !content.contains("127.0.0.1"),
                "{} must not hardcode hostnames",
                name
            );
        }
    }

    #[test]
    fn test_exports_manifest_parsing_validation_and_builtin_showcase() {
        let dir = std::env::temp_dir().join(format!(
            "dambo_plugin_exports_validation_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("demo")).unwrap();
        fs::write(dir.join("demo/plugin.html"), "<html>demo</html>").unwrap();
        fs::write(
            dir.join("demo/plugin.json"),
            r#"{
                "plugin_id": "demo",
                "version": "1.0.0",
                "name": "Demo Provider",
                "exports": {
                    "variables": [
                        {
                            "store": "persist",
                            "namespace": "scores",
                            "key": "src:<plugin>:uid:<uid>",
                            "type": "struct",
                            "description": "Write player score",
                            "example": { "score": 10 }
                        },
                        {
                            "store": "persist",
                            "namespace": "config",
                            "key": "theme",
                            "description": "Must be rejected (protected config)"
                        },
                        {
                            "store": "memory",
                            "namespace": "bad/ns",
                            "key": "ok"
                        },
                        {
                            "store": "persist",
                            "namespace": "scores",
                            "key": "src:<plugin>:uid:<uid>"
                        }
                    ],
                    "topics": [
                        {
                            "name": "events",
                            "public": true,
                            "description": "Public events"
                        },
                        {
                            "name": "alerts",
                            "public": false,
                            "description": "Controlled alerts"
                        },
                        {
                            "name": "dambo-scene-cfg",
                            "public": true
                        },
                        {
                            "name": "events",
                            "public": false
                        }
                    ]
                }
            }"#,
        )
        .unwrap();

        let scanned = scan_plugins(&dir);
        let demo = scanned.iter().find(|p| p.name == "demo").unwrap();
        assert_eq!(demo.exports.variables.len(), 1);
        assert_eq!(demo.exports.variables[0].store, ExportStoreKind::Persist);
        assert_eq!(demo.exports.variables[0].namespace, "scores");
        assert!(demo.exports.variables[0].key_pattern);
        assert_eq!(
            demo.exports.variables[0].access,
            ExportVariableAccess::Write
        );

        assert_eq!(demo.exports.topics.len(), 2);
        assert_eq!(demo.exports.topics[0].name, "events");
        assert!(demo.exports.topics[0].public);
        assert_eq!(demo.exports.topics[1].name, "alerts");
        assert!(!demo.exports.topics[1].public);

        let _ = fs::remove_dir_all(&dir);

        // Built-in game24 & scoreboard showcase exports are parsed cleanly
        let repo_html = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html");
        let builtin = scan_plugins(&repo_html);
        let game24 = builtin.iter().find(|p| p.name == "game24").unwrap();
        assert_eq!(game24.exports.variables.len(), 1);
        assert_eq!(game24.exports.variables[0].acl_resource(), "memory:scores");
        assert_eq!(game24.exports.topics.len(), 1);
        assert_eq!(game24.exports.topics[0].name, "round");
        assert!(game24.exports.topics[0].public);

        let scoreboard = builtin.iter().find(|p| p.name == "scoreboard").unwrap();
        assert_eq!(scoreboard.exports.variables.len(), 2);
        assert_eq!(
            scoreboard.exports.variables[0].acl_resource(),
            "persist:scores"
        );
        assert_eq!(
            scoreboard.exports.variables[0].access,
            ExportVariableAccess::Write
        );
        assert_eq!(scoreboard.exports.topics.len(), 1);
        assert_eq!(scoreboard.exports.topics[0].name, "leaderboard");
        assert!(scoreboard.exports.topics[0].public);
    }
}
