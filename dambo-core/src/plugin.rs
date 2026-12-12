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
        (!clean.is_empty()).then(|| clean.to_string())
    })
}

fn clean_i18n_map(raw: Option<BTreeMap<String, String>>) -> BTreeMap<String, String> {
    raw.into_iter()
        .flatten()
        .filter_map(|(k, v)| {
            let (key, val) = (k.trim(), v.trim());
            (!key.is_empty() && !val.is_empty()).then(|| (key.to_string(), val.to_string()))
        })
        .collect()
}

/// Parse a raw version string into canonical numeric segments (trailing zeros stripped).
fn parse_version_str(raw: &str) -> Option<Vec<u64>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Some(vec![0]);
    }
    let stripped = trimmed.strip_prefix(['v', 'V']).unwrap_or(trimmed);
    if stripped.is_empty() {
        return None;
    }
    let mut segs: Vec<u64> = stripped
        .split('.')
        .map(|part| {
            (!part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
                .then(|| part.parse::<u64>().ok())
                .flatten()
        })
        .collect::<Option<Vec<_>>>()?;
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
        Some(serde_json::Value::Number(n)) => n.as_u64().map_or_else(
            || {
                log::warn!(
                    "Invalid numeric version '{n}' for plugin '{plugin_name}'; falling back to '0'"
                );
                vec![0]
            },
            |v| vec![v],
        ),
        Some(serde_json::Value::String(s)) => parse_version_str(s).unwrap_or_else(|| {
            log::warn!(
                "Invalid version string '{s}' for plugin '{plugin_name}'; falling back to '0'"
            );
            vec![0]
        }),
        Some(other) => {
            log::warn!(
                "Unsupported version value '{other}' for plugin '{plugin_name}'; falling back to '0'"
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
    let norm = |s: &str| {
        parse_version_str(s)
            .unwrap_or_else(|| vec![0])
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(".")
    };
    match version_compare::compare(norm(a), norm(b)) {
        Ok(version_compare::Cmp::Lt) => Ordering::Less,
        Ok(version_compare::Cmp::Gt) => Ordering::Greater,
        _ => Ordering::Equal,
    }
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
                "Invalid 'defaults' in plugin.json for plugin '{plugin_name}' (expected JSON object); ignoring"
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

fn parse_json_array_field(
    obj: &mut serde_json::Map<String, serde_json::Value>,
    field: &str,
    plugin_name: &str,
) -> Vec<serde_json::Value> {
    match obj.remove(field) {
        None | Some(serde_json::Value::Null) => Vec::new(),
        Some(serde_json::Value::Array(arr)) => arr,
        Some(_) => {
            log::warn!(
                "Invalid 'exports.{field}' in plugin.json for plugin '{plugin_name}' (expected JSON array); ignoring"
            );
            Vec::new()
        }
    }
}

fn parse_exports_block(raw: Option<serde_json::Value>, plugin_name: &str) -> PluginExports {
    let mut obj = match raw {
        None | Some(serde_json::Value::Null) => return PluginExports::default(),
        Some(serde_json::Value::Object(map)) => map,
        Some(_) => {
            log::warn!(
                "Invalid 'exports' in plugin.json for plugin '{plugin_name}' (expected JSON object); ignoring"
            );
            return PluginExports::default();
        }
    };

    let mut exports = PluginExports::default();
    let mut seen_vars = std::collections::HashSet::new();
    let mut seen_topics = std::collections::HashSet::new();

    for item in parse_json_array_field(&mut obj, "variables", plugin_name) {
        let Ok(mut spec) = serde_json::from_value::<ExportedVariableSpec>(item) else {
            log::warn!("Skipping invalid exports.variables entry in plugin '{plugin_name}'");
            continue;
        };
        spec.namespace = spec.namespace.trim().to_string();
        spec.key = spec.key.trim().to_string();
        spec.description = non_empty_trimmed(spec.description);
        if spec.schema.as_ref().is_some_and(|v| !v.is_object()) {
            spec.schema = None;
        }
        if !is_valid_export_ident(&spec.namespace)
            || (spec.store == ExportStoreKind::Persist
                && spec.namespace == crate::db::PLUGIN_CONFIG_NAMESPACE)
        {
            log::warn!(
                "Skipping exports.variables entry with invalid/protected namespace '{}' in plugin '{plugin_name}'",
                spec.namespace
            );
            continue;
        }
        if spec.key.is_empty()
            || spec.key.len() > 128
            || spec.key.contains('/')
            || spec.key.chars().any(char::is_control)
        {
            log::warn!(
                "Skipping exports.variables entry with invalid key '{}' in plugin '{plugin_name}'",
                spec.key
            );
            continue;
        }
        if spec.key.contains(['<', '>', '*']) {
            spec.key_pattern = true;
        } else if !spec.key_pattern && !pekv_web::is_valid_key(&spec.key) {
            log::warn!(
                "Skipping exports.variables entry with invalid key '{}' in plugin '{plugin_name}'",
                spec.key
            );
            continue;
        }
        if seen_vars.insert((spec.store, spec.namespace.clone(), spec.key.clone())) {
            exports.variables.push(spec);
        }
    }

    for item in parse_json_array_field(&mut obj, "topics", plugin_name) {
        let Ok(mut spec) = serde_json::from_value::<ExportedTopicSpec>(item) else {
            log::warn!("Skipping invalid exports.topics entry in plugin '{plugin_name}'");
            continue;
        };
        spec.name = spec.name.trim().to_string();
        spec.description = non_empty_trimmed(spec.description);
        if spec.payload_schema.as_ref().is_some_and(|v| !v.is_object()) {
            spec.payload_schema = None;
        }
        if !is_valid_export_ident(&spec.name)
            || spec.name == crate::scene::SCENE_CONFIG_WATCH_TOPIC
            || spec.name == crate::scene::ACTIVE_SCENE_WATCH_TOPIC
            || spec.name == crate::plugin_hub::LOCALE_WATCH_TOPIC
        {
            log::warn!(
                "Skipping exports.topics entry with invalid/reserved name '{}' in plugin '{plugin_name}'",
                spec.name
            );
            continue;
        }
        if seen_topics.insert(spec.name.clone()) {
            exports.topics.push(spec);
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
                "Failed to read plugin.json for plugin '{name}' at {manifest_path:?} ({e}); falling back to defaults"
            );
            return PluginManifest::default();
        }
    };
    serde_json::from_str::<PluginManifest>(&raw).unwrap_or_else(|e| {
        log::warn!(
            "Invalid plugin.json for plugin '{name}' at {manifest_path:?} ({e}); falling back to directory name"
        );
        PluginManifest::default()
    })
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

fn pick_latest<'a>(iter: impl Iterator<Item = &'a PluginInfo>) -> Option<PluginInfo> {
    iter.max_by(|a, b| {
        compare_version_strs(&a.version, &b.version).then_with(|| b.name.cmp(&a.name))
    })
    .cloned()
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
        pick_latest(
            self.plugins_tx
                .borrow()
                .iter()
                .filter(|p| p.namedomain == namedomain),
        )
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
            return pick_latest(list.iter().filter(|p| p.namedomain == target));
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
    use crate::test_util::{
        TempDirGuard, assert_tokens, repo_html_dir, write_plugin, write_plugin_raw,
    };
    use pekv_web::{is_valid_key, parse_default_entry};
    use serde_json::json;
    use std::collections::BTreeSet;

    #[test]
    fn test_version_normalization_and_comparison() {
        for (raw, ver, major) in [
            (None, "0", 0),
            (Some(json!(0)), "0", 0),
            (Some(json!(2)), "2", 2),
            (Some(json!("v1.0.0")), "1", 1),
            (Some(json!("1.2.0")), "1.2", 1),
            (Some(json!("bad-ver")), "0", 0),
        ] {
            let got = normalize_version_value(raw.as_ref(), "p");
            assert_eq!(got, (ver.to_string(), major), "raw={raw:?}");
        }
        for (a, b, ord) in [
            ("1", "1.0.0", Ordering::Equal),
            ("1.10.2", "1.2.1", Ordering::Greater),
            ("1.2.1", "1.2", Ordering::Greater),
            ("0.1", "0", Ordering::Greater),
        ] {
            assert_eq!(compare_version_strs(a, b), ord, "{a} vs {b}");
        }
    }

    #[test]
    fn test_scan_plugins_discovery_reserved_filtering_manifest_fallback_and_sorting() {
        let dir = TempDirGuard::new("plugin_scan");
        write_plugin(&dir, "canvas", None, false);
        write_plugin(&dir, "list", None, false);
        let td_m = json!({"name":"透明弹幕","version":"1.2.0","obs":{"width":420,"height":720},"defaults":{"timeout":300}});
        write_plugin(&dir, "transparent-danmu", Some(&td_m), true);
        let bm = json!({"title":"Beta Widget","plugin_id":"beta"});
        write_plugin(&dir, "beta-widget", Some(&bm), false);
        write_plugin_raw(&dir, "alpha_widget", Some("{ invalid json"), false);
        write_plugin(&dir, "assets", None, false);

        fs::create_dir_all(dir.join("legacy-only")).unwrap();
        fs::write(dir.join("legacy-only/index.html"), "<html>legacy</html>").unwrap();
        fs::create_dir_all(dir.join("no-entry")).unwrap();
        for ignored in ["ws", "api", "sdk", "admin", "ADMIN", "bad.name"] {
            write_plugin(&dir, ignored, None, false);
        }
        for r in ["admin", "Admin", "sdk", "api", "ws"] {
            assert!(!is_valid_plugin_id(r), "reserved={r}");
        }

        let list = scan_plugins(&dir);
        let names: Vec<&str> = list.iter().map(|p| p.name.as_str()).collect();
        let want = [
            "canvas",
            "transparent-danmu",
            "list",
            "alpha_widget",
            "assets",
            "beta-widget",
        ];
        assert_eq!(names, want);
        assert!(list[0].is_builtin && list[0].name == "canvas");

        let td = &list[1];
        assert!(!td.is_builtin && td.has_custom_manage && td.route == "/transparent-danmu/");
        assert!(
            td.manage_route == "/transparent-danmu/m" && td.namedomain == "transparent-danmu@1"
        );
        assert!(td.version == "1.2" && td.major_version == 1 && td.display_title() == "透明弹幕");
        assert_eq!((td.obs_width, td.obs_height), (Some(420), Some(720)));
        assert_eq!(td.defaults.get("timeout"), Some(&json!(300)));
        assert!(
            !list[2].is_builtin && !list[2].has_custom_manage && list[2].namedomain == "list@0"
        );
        assert!(list[5].namedomain == "beta@0" && list[5].display_title() == "Beta Widget");
    }

    #[test]
    fn test_resolve_target_fast_paths_and_three_level_fallback() {
        let dir = TempDirGuard::new("plugin_resolve");
        for (name, pid, ver) in [
            ("points", "points", "1.0.0"),
            ("points_v2", "points", "2.0.0"),
            ("dup_b", "dup", "1.0"),
            ("dup_a", "dup", "1"),
        ] {
            write_plugin(
                &dir,
                name,
                Some(&json!({"plugin_id": pid, "version": ver})),
                false,
            );
        }
        let reg = PluginRegistry::new(dir.to_path_buf());
        for (caller, target, exp) in [
            ("points", "@self", Some(("points", "points@1"))),
            ("points", "points", Some(("points", "points@1"))),
            ("dup_a", "points", Some(("points_v2", "points@2"))),
            ("dup_a", "points@1", Some(("points", "points@1"))),
            ("dup_a", "points_v2", Some(("points_v2", "points@2"))),
            ("points", "dup", Some(("dup_a", "dup@1"))),
            ("points", "missing", None),
        ] {
            let got = reg
                .resolve_target(Some(caller), target)
                .map(|p| (p.name, p.namedomain));
            let want = exp.map(|(n, nd)| (n.to_string(), nd.to_string()));
            assert_eq!(got, want, "caller={caller}, target={target}");
        }
    }

    #[cfg(feature = "file-watcher")]
    #[tokio::test]
    async fn test_plugin_registry_notify_hot_reload() {
        let dir = TempDirGuard::new("plugin_watch");
        write_plugin(&dir, "transparent-danmu", None, false);
        let reg = Arc::new(PluginRegistry::new(dir.to_path_buf()));
        assert_eq!(reg.list().len(), 1);
        let mut rx = reg.subscribe();
        let cancel = CancellationToken::new();
        reg.start_watching(cancel.clone()).unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;

        async fn wait(
            rx: &mut watch::Receiver<Vec<PluginInfo>>,
            pred: impl Fn(&[PluginInfo]) -> bool,
        ) {
            let fut = async {
                while rx.changed().await.is_ok() {
                    if pred(&rx.borrow()) {
                        return;
                    }
                }
            };
            tokio::time::timeout(Duration::from_secs(3), fut)
                .await
                .expect("hot reload timeout");
        }

        write_plugin(&dir, "hot-plugin", None, false);
        wait(&mut rx, |l| l.iter().any(|p| p.name == "hot-plugin")).await;
        let m = r#"{"name":"Hot Reloaded Title","version":"1.1.0"}"#;
        fs::write(dir.join("hot-plugin/plugin.json"), m).unwrap();
        wait(&mut rx, |l| {
            l.iter().any(|p| {
                p.name == "hot-plugin"
                    && p.title.as_deref() == Some("Hot Reloaded Title")
                    && p.namedomain == "hot-plugin@1"
            })
        })
        .await;
        fs::remove_dir_all(dir.join("hot-plugin")).unwrap();
        wait(&mut rx, |l| !l.iter().any(|p| p.name == "hot-plugin")).await;
        cancel.cancel();
    }

    #[test]
    fn test_shipped_plugins_manifests_assets_and_security_contracts() {
        let shipped = [
            "canvas",
            "background",
            "transparent-danmu",
            "clean-overlay-danmu",
            "danmu-sender",
            "scoreboard",
            "live-stats",
            "activity-feed",
            "gift-guard-hub",
            "guest-radar",
            "qr-code",
            "us-stock-hud",
        ];
        let html_dir = repo_html_dir();
        let plugins = scan_plugins(&html_dir);
        let find = |n: &str| plugins.iter().find(|p| p.name == n).unwrap();
        let names: BTreeSet<&str> = plugins.iter().map(|p| p.name.as_str()).collect();
        for req in shipped {
            assert!(names.contains(req), "missing shipped plugin '{req}'");
        }
        assert!(!names.contains("default") && !names.contains("scene"));

        for p in &plugins {
            assert!(
                shipped.contains(&p.name.as_str()),
                "unexpected '{}'",
                p.name
            );
            assert_eq!(p.is_builtin, p.name == "canvas", "{}", p.name);
            assert!(
                !p.plugin_id.is_empty()
                    && p.version != "0"
                    && p.title.is_some()
                    && !p.defaults.is_empty()
            );
            for loc in ["zh-CN", "en", "ja"] {
                assert!(
                    p.title_i18n.get(loc).is_some_and(|s| !s.trim().is_empty()),
                    "missing title_i18n[{loc}] for '{}'",
                    p.name
                );
            }
            for (k, raw_v) in &p.defaults {
                let v =
                    parse_default_entry(raw_v).unwrap_or_else(|e| panic!("{} {k}: {e}", p.name));
                assert!(
                    is_valid_key(k) && v.value != serde_json::Value::Null,
                    "{}.{k}",
                    p.name
                );
            }
        }

        let core = "plugin.json|plugin.html|plugin.css|plugin.js|manage.html|manage.css|manage.js";
        let read_p = |rel: &str| fs::read_to_string(html_dir.join(rel)).unwrap();
        for (name, obs, xcode, code_no) in [
            ("canvas", Some((960, 540)), "", "fetch("),
            ("background", None, "", "fetch("),
            (
                "clean-overlay-danmu",
                Some((420, 800)),
                "",
                "outerHTML|insertAdjacentHTML|fetch(",
            ),
            ("scoreboard", None, "", "fetch("),
            (
                "live-stats",
                Some((520, 760)),
                "shared.js",
                "outerHTML|insertAdjacentHTML|fetch(",
            ),
            (
                "activity-feed",
                Some((420, 640)),
                "shared.js",
                "outerHTML|insertAdjacentHTML|fetch(",
            ),
            (
                "gift-guard-hub",
                Some((460, 680)),
                "shared.js",
                "outerHTML|insertAdjacentHTML|fetch(",
            ),
            (
                "qr-code",
                Some((280, 340)),
                "shared.js",
                "outerHTML|insertAdjacentHTML|fetch(",
            ),
            (
                "us-stock-hud",
                Some((1280, 720)),
                "engine.js|market.js|chart.js",
                "require(|fetch('/api/|fetch(\"/api/",
            ),
        ] {
            let dir = html_dir.join(name);
            for f in core
                .split('|')
                .chain(xcode.split('|'))
                .filter(|s| !s.is_empty())
            {
                assert!(dir.join(f).is_file(), "missing {name}/{f}");
            }
            let p = find(name);
            assert!(p.plugin_id == name && p.version == "1" && p.has_custom_manage);
            assert!(p.namedomain == format!("{name}@1") && p.route == format!("/{name}/"));
            assert_eq!(p.manage_route, format!("/{name}/m"));
            if let Some((w, h)) = obs {
                assert_eq!((p.obs_width, p.obs_height), (Some(w), Some(h)), "{name}");
            }
            let p_req = format!("no-referrer|<base href=\"/{name}/\"|/sdk/dambo.js|./plugin.js");
            let m_req = format!("<base href=\"/{name}/\"|/sdk/dambo.js|./manage.js");
            assert_tokens(name, &read_p(&format!("{name}/plugin.html")), &p_req, "");
            assert_tokens(
                name,
                &read_p(&format!("{name}/manage.html")),
                &m_req,
                "no-referrer|<a ",
            );
            let forbid = format!("innerHTML|localhost|127.0.0.1|{code_no}");
            for f in ["plugin.html", "plugin.js", "manage.html", "manage.js"]
                .into_iter()
                .chain(xcode.split('|').filter(|s| !s.is_empty()))
            {
                let rel = format!("{name}/{f}");
                assert_tokens(&rel, &read_p(&rel), "", &forbid);
            }
        }

        // Plugin-specific JS/HTML contracts
        for (rel, m, no) in [
            (
                "canvas/plugin.js",
                "isSelfCanvasId|Dambo.scene.onActiveChange|buildLayerFilterCss",
                "",
            ),
            (
                "canvas/manage.js",
                "isSelfCanvasId|Dambo.plugin.unlockManage|setForScene",
                "",
            ),
            (
                "canvas/manage.html",
                "",
                "scene-meta-group|copy-source-select",
            ),
            (
                "background/plugin.js",
                "Dambo.assets.url|Dambo.config.watch",
                "",
            ),
            (
                "background/manage.js",
                "Dambo.assets.upload|Dambo.plugin.unlockManage",
                "",
            ),
            (
                "clean-overlay-danmu/plugin.js",
                "Dambo.connect|Dambo.config.followActive",
                "",
            ),
            (
                "clean-overlay-danmu/manage.js",
                "setForScene|Dambo.plugin.unlockManage",
                "",
            ),
            (
                "scoreboard/manage.js",
                "Dambo.plugin.unlockManage|Dambo.acl.set",
                "",
            ),
            (
                "us-stock-hud/plugin.html",
                "开户(open)|买入(buy)|做空(short)|资产(bal)",
                "data-mode-pill|ws-link-pill",
            ),
        ] {
            assert_tokens(rel, &read_p(rel), m, no);
        }

        // Trilingual i18n, canvas layout filter schema, and background preset PNGs
        let canvas = find("canvas");
        for (loc, title) in [
            ("zh-CN", "场景画布"),
            ("en", "Scene Canvas"),
            ("ja", "シーンキャンバス"),
        ] {
            assert_eq!(canvas.display_title_for_locale(loc), title, "canvas/{loc}");
        }
        let dl = &canvas.parsed_defaults["layout"];
        assert!(
            dl.value["resolution"]["width"] == json!(1920)
                && dl.value["resolution"]["height"] == json!(1080)
        );
        assert!(dl.value.get("scene_mode").is_none() && dl.value.get("locked_scene").is_none());
        let fl = json!({"resolution":{"width":1920,"height":1080},"layers":[{"id":"l-1","plugin_id":"transparent-danmu","name":"透明弹幕","x":20,"y":40,"width":420,"height":720,"z_index":1,"scale":1,"opacity":1,"visible":true,"use_default_params":false,"locked":false,"filters":{"enabled":true,"blur":2.5,"brightness":110,"contrast":105,"saturate":120,"hue_rotate":-15,"grayscale":0,"sepia":10,"invert":0,"drop_shadow_blur":12,"drop_shadow_x":0,"drop_shadow_y":4,"drop_shadow_color":"#000000","blend_mode":"screen"}}]});
        pekv_web::schema::validate_value_against(dl.data_type, dl.meta.as_ref(), &fl, 0, "layout")
            .unwrap();

        for p in [
            "preset-night-glow.png",
            "preset-vignette-soft.png",
            "preset-neon-frame.png",
        ] {
            let bytes = fs::read(html_dir.join("background/assets").join(p)).unwrap();
            let m = crate::assets::inspect_image_bytes(&bytes).unwrap();
            assert!(
                m.format == crate::assets::ImageFormat::Png && m.width >= 320 && m.height >= 180,
                "{p}"
            );
        }
    }

    #[test]
    fn test_exports_manifest_parsing_validation_and_builtin_showcase() {
        let dir = TempDirGuard::new("plugin_exports_validation");
        let manifest = json!({"plugin_id":"demo","version":"1.0.0","name":"Demo","exports":{"variables":[{"store":"persist","namespace":"scores","key":"src:<plugin>:uid:<uid>","type":"struct"},{"store":"persist","namespace":"config","key":"theme"},{"store":"memory","namespace":"bad/ns","key":"ok"},{"store":"persist","namespace":"scores","key":"src:<plugin>:uid:<uid>"}],"topics":[{"name":"events","public":true},{"name":"alerts","public":false},{"name":"dambo-scene-cfg","public":true},{"name":"events","public":false}]}});
        write_plugin(&dir, "demo", Some(&manifest), false);

        let demo = scan_plugins(&dir)
            .into_iter()
            .find(|p| p.name == "demo")
            .unwrap();
        assert_eq!(demo.exports.variables.len(), 1);
        let v0 = &demo.exports.variables[0];
        assert!(v0.store == ExportStoreKind::Persist && v0.namespace == "scores");
        assert!(v0.key_pattern && v0.access == ExportVariableAccess::Write);
        let topics: Vec<(&str, bool)> = demo
            .exports
            .topics
            .iter()
            .map(|t| (t.name.as_str(), t.public))
            .collect();
        assert_eq!(topics, [("events", true), ("alerts", false)]);

        let builtin = scan_plugins(&repo_html_dir());
        let sb = builtin.iter().find(|p| p.name == "scoreboard").unwrap();
        assert!(
            sb.exports.variables.len() == 2
                && sb.exports.variables[0].acl_resource() == "persist:scores",
            "scoreboard"
        );
        let t0 = &sb.exports.topics[0];
        assert!(
            sb.exports.topics.len() == 1 && t0.name == "leaderboard" && t0.public,
            "scoreboard"
        );
    }
}
