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
    let sa = parse_version_str(a).unwrap_or_else(|| vec![0]);
    let sb = parse_version_str(b).unwrap_or_else(|| vec![0]);
    (0..sa.len().max(sb.len()))
        .find_map(|i| {
            let ord = sa
                .get(i)
                .copied()
                .unwrap_or(0)
                .cmp(&sb.get(i).copied().unwrap_or(0));
            (ord != Ordering::Equal).then_some(ord)
        })
        .unwrap_or(Ordering::Equal)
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
    use crate::test_util::{TempDirGuard, write_plugin, write_plugin_raw};
    use pekv_web::{is_valid_key, parse_default_entry};
    use serde_json::json;
    use std::collections::BTreeSet;

    fn repo_html_dir() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html")
    }

    #[test]
    fn test_version_normalization_and_comparison() {
        for (raw, expected_ver, expected_major) in [
            (None, "0", 0),
            (Some(json!(0)), "0", 0),
            (Some(json!(2)), "2", 2),
            (Some(json!("v1.0.0")), "1", 1),
            (Some(json!("1.2.0")), "1.2", 1),
            (Some(json!("0.0.0")), "0", 0),
            (Some(json!("bad-ver")), "0", 0),
        ] {
            assert_eq!(
                normalize_version_value(raw.as_ref(), "p"),
                (expected_ver.to_string(), expected_major)
            );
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
        write_plugin(
            &dir,
            "transparent-danmu",
            Some(&json!({
                "name": "透明弹幕", "version": "1.2.0", "description": "主力透明挂件",
                "obs": { "width": 420, "height": 720 }, "defaults": { "timeout": 300 }
            })),
            true,
        );
        write_plugin(
            &dir,
            "beta-widget",
            Some(&json!({"title": "Beta Widget", "description": "Custom", "plugin_id": "beta"})),
            false,
        );
        write_plugin_raw(&dir, "alpha_widget", Some("{ invalid json"), false);
        write_plugin(&dir, "assets", None, false);

        // Ignored directories: legacy index.html only, empty, reserved names, invalid chars
        fs::create_dir_all(dir.join("legacy-only")).unwrap();
        fs::write(dir.join("legacy-only/index.html"), "<html>legacy</html>").unwrap();
        fs::create_dir_all(dir.join("no-entry")).unwrap();
        for ignored in ["ws", "api", "sdk", "admin", "ADMIN", "bad.name"] {
            write_plugin(&dir, ignored, None, false);
        }
        for reserved in ["admin", "Admin", "sdk", "api", "ws"] {
            assert!(!is_valid_plugin_id(reserved));
        }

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

        assert!(list[0].is_builtin && list[0].name == "canvas");
        assert!(
            !list[1].is_builtin
                && list[1].has_custom_manage
                && list[1].route == "/transparent-danmu/"
                && list[1].manage_route == "/transparent-danmu/m"
                && list[1].plugin_id == "transparent-danmu"
                && list[1].version == "1.2"
                && list[1].major_version == 1
                && list[1].namedomain == "transparent-danmu@1"
                && list[1].display_title() == "透明弹幕"
                && list[1].obs_width == Some(420)
                && list[1].obs_height == Some(720)
                && list[1].defaults.get("timeout") == Some(&json!(300))
        );
        assert!(
            !list[2].is_builtin
                && !list[2].has_custom_manage
                && list[2].version == "0"
                && list[2].namedomain == "list@0"
                && list[2].display_title() == "list"
        );
        assert!(
            list[5].plugin_id == "beta"
                && list[5].namedomain == "beta@0"
                && list[5].display_title() == "Beta Widget"
        );
    }

    #[test]
    fn test_resolve_target_fast_paths_and_three_level_fallback() {
        let dir = TempDirGuard::new("plugin_resolve");

        write_plugin(
            &dir,
            "points",
            Some(&json!({"plugin_id": "points", "version": "1.0.0"})),
            false,
        );
        write_plugin(
            &dir,
            "points_v2",
            Some(&json!({"plugin_id": "points", "version": "2.0.0"})),
            false,
        );
        write_plugin(
            &dir,
            "dup_b",
            Some(&json!({"plugin_id": "dup", "version": "1.0"})),
            false,
        );
        write_plugin(
            &dir,
            "dup_a",
            Some(&json!({"plugin_id": "dup", "version": "1"})),
            false,
        );

        let registry = PluginRegistry::new(dir.to_path_buf());

        // Fast path 1: `@self` and caller accessing own name must NOT be hijacked by points_v2
        let self_p1 = registry.resolve_target(Some("points"), "@self").unwrap();
        assert_eq!(
            (self_p1.name.as_str(), self_p1.namedomain.as_str()),
            ("points", "points@1")
        );
        let own_p1 = registry.resolve_target(Some("points"), "points").unwrap();
        assert_eq!(
            (own_p1.name.as_str(), own_p1.namedomain.as_str()),
            ("points", "points@1")
        );

        // Cross-plugin lookup -> highest version (2.0 -> points_v2); explicit namedomain -> points@1
        let cross_p = registry.resolve_target(Some("dup_a"), "points").unwrap();
        assert_eq!(
            (cross_p.name.as_str(), cross_p.namedomain.as_str()),
            ("points_v2", "points@2")
        );
        assert_eq!(
            registry
                .resolve_target(Some("dup_a"), "points@1")
                .unwrap()
                .name,
            "points"
        );
        assert_eq!(
            registry
                .resolve_target(Some("dup_a"), "points_v2")
                .unwrap()
                .name,
            "points_v2"
        );
        assert_eq!(
            registry.resolve_target(Some("points"), "dup").unwrap().name,
            "dup_a"
        );
        assert!(registry.resolve_target(Some("points"), "missing").is_none());
    }

    #[cfg(feature = "file-watcher")]
    #[tokio::test]
    async fn test_plugin_registry_notify_hot_reload() {
        let dir = TempDirGuard::new("plugin_watch");
        write_plugin(&dir, "transparent-danmu", None, false);

        let registry = Arc::new(PluginRegistry::new(dir.to_path_buf()));
        assert_eq!(registry.list().len(), 1);
        let mut rx = registry.subscribe();
        let cancel = CancellationToken::new();
        registry.start_watching(cancel.clone()).unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;

        async fn wait_for(
            rx: &mut watch::Receiver<Vec<PluginInfo>>,
            label: &str,
            pred: impl Fn(&[PluginInfo]) -> bool,
        ) {
            tokio::time::timeout(Duration::from_secs(3), async {
                loop {
                    rx.changed().await.unwrap();
                    if pred(&rx.borrow()) {
                        break;
                    }
                }
            })
            .await
            .unwrap_or_else(|_| panic!("timed out waiting for {label}"));
        }

        write_plugin(&dir, "hot-plugin", None, false);
        wait_for(&mut rx, "hot-plugin creation", |list| {
            list.iter().any(|p| p.name == "hot-plugin")
        })
        .await;

        fs::write(
            dir.join("hot-plugin/plugin.json"),
            r#"{"name":"Hot Reloaded Title","version":"1.1.0"}"#,
        )
        .unwrap();
        wait_for(&mut rx, "hot-plugin manifest update", |list| {
            list.iter().any(|p| {
                p.name == "hot-plugin"
                    && p.title.as_deref() == Some("Hot Reloaded Title")
                    && p.namedomain == "hot-plugin@1"
            })
        })
        .await;

        fs::remove_dir_all(dir.join("hot-plugin")).unwrap();
        wait_for(&mut rx, "hot-plugin removal", |list| {
            !list.iter().any(|p| p.name == "hot-plugin")
        })
        .await;
        cancel.cancel();
    }

    #[test]
    fn test_builtin_plugin_manifests_and_defaults_are_valid() {
        const SHIPPED: &[&str] = &[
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
        ];
        let html_dir = repo_html_dir();
        let plugins = scan_plugins(&html_dir);
        let names: BTreeSet<&str> = plugins.iter().map(|p| p.name.as_str()).collect();
        for required in SHIPPED {
            assert!(
                names.contains(required),
                "Expected shipped plugin '{required}' in {html_dir:?}"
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
            assert!(
                SHIPPED.contains(&p.name.as_str()),
                "Unexpected plugin '{}'",
                p.name
            );
            assert_eq!(
                p.is_builtin,
                p.name == "canvas",
                "Plugin '{}' is_builtin mismatch",
                p.name
            );
            assert!(
                !p.plugin_id.is_empty()
                    && p.version != "0"
                    && p.title.is_some()
                    && !p.defaults.is_empty()
            );
            for (k, raw_v) in &p.defaults {
                let parsed = parse_default_entry(raw_v).unwrap_or_else(|e| {
                    panic!(
                        "Built-in plugin '{}' default '{k}' failed validation: {e}",
                        p.name
                    )
                });
                assert!(is_valid_key(k), "Invalid key '{k}' in '{}'", p.name);
                assert_ne!(parsed.value, serde_json::Value::Null);
            }
        }
    }

    struct ShippedPluginSpec<'a> {
        name: &'a str,
        is_builtin: bool,
        obs_dims: Option<(u32, u32)>,
        i18n_titles: &'a [(&'a str, &'a str)],
        extra_files: &'a [&'a str],
        extra_code_files: &'a [&'a str],
        required_defaults: &'a [&'a str],
        plugin_html_contains: &'a [&'a str],
        plugin_html_forbids: &'a [&'a str],
        manage_html_contains: &'a [&'a str],
        manage_html_forbids: &'a [&'a str],
        plugin_js_contains: &'a [&'a str],
        manage_js_contains: &'a [&'a str],
        extra_forbidden_in_code: &'a [&'a str],
    }

    fn assert_shipped_plugin(
        plugins: &[PluginInfo],
        html_dir: &Path,
        spec: &ShippedPluginSpec<'_>,
    ) {
        let dir = html_dir.join(spec.name);
        for file in [
            "plugin.json",
            "plugin.html",
            "plugin.css",
            "plugin.js",
            "manage.html",
            "manage.css",
            "manage.js",
        ]
        .into_iter()
        .chain(spec.extra_files.iter().copied())
        .chain(spec.extra_code_files.iter().copied())
        {
            assert!(
                dir.join(file).is_file(),
                "Missing {} asset file '{file}'",
                spec.name
            );
        }

        let p = plugins
            .iter()
            .find(|p| p.name == spec.name)
            .unwrap_or_else(|| panic!("{} plugin should be discovered by scan_plugins", spec.name));
        assert_eq!(p.plugin_id, spec.name);
        assert_eq!(p.version, "1");
        assert_eq!(p.namedomain, format!("{}@1", spec.name));
        assert_eq!(p.is_builtin, spec.is_builtin);
        assert!(p.has_custom_manage);
        assert_eq!(p.route, format!("/{}/", spec.name));
        assert_eq!(p.manage_route, format!("/{}/m", spec.name));
        if let Some((w, h)) = spec.obs_dims {
            assert_eq!((p.obs_width, p.obs_height), (Some(w), Some(h)));
        }
        for &(locale, expected) in spec.i18n_titles {
            assert_eq!(p.display_title_for_locale(locale), expected);
        }
        for &key in spec.required_defaults {
            assert!(
                p.defaults.contains_key(key),
                "{} missing default key '{key}'",
                spec.name
            );
        }

        let read = |f: &str| fs::read_to_string(dir.join(f)).unwrap();
        let (plugin_html, plugin_js, manage_html, manage_js) = (
            read("plugin.html"),
            read("plugin.js"),
            read("manage.html"),
            read("manage.js"),
        );
        let base_tag = format!("<base href=\"/{}/\"", spec.name);

        for needle in [
            "no-referrer",
            base_tag.as_str(),
            "<script src=\"/sdk/dambo.js\"></script>",
            "./plugin.js",
        ]
        .into_iter()
        .chain(spec.plugin_html_contains.iter().copied())
        {
            assert!(
                plugin_html.contains(needle),
                "{}/plugin.html missing '{needle}'",
                spec.name
            );
        }
        for needle in spec.plugin_html_forbids {
            assert!(
                !plugin_html.contains(needle),
                "{}/plugin.html must not contain '{needle}'",
                spec.name
            );
        }
        for needle in [
            base_tag.as_str(),
            "<script src=\"/sdk/dambo.js\"></script>",
            "./manage.js",
        ]
        .into_iter()
        .chain(spec.manage_html_contains.iter().copied())
        {
            assert!(
                manage_html.contains(needle),
                "{}/manage.html missing '{needle}'",
                spec.name
            );
        }
        for needle in ["no-referrer", "<a "]
            .into_iter()
            .chain(spec.manage_html_forbids.iter().copied())
        {
            assert!(
                !manage_html.contains(needle),
                "{}/manage.html must not contain '{needle}'",
                spec.name
            );
        }
        for needle in spec.plugin_js_contains {
            assert!(
                plugin_js.contains(needle),
                "{}/plugin.js missing '{needle}'",
                spec.name
            );
        }
        for needle in spec.manage_js_contains {
            assert!(
                manage_js.contains(needle),
                "{}/manage.js missing '{needle}'",
                spec.name
            );
        }

        let mut code_files: Vec<(&str, String)> = vec![
            ("plugin.html", plugin_html),
            ("plugin.js", plugin_js),
            ("manage.html", manage_html),
            ("manage.js", manage_js),
        ];
        for &extra in spec.extra_code_files {
            code_files.push((extra, read(extra)));
        }
        for (fname, content) in &code_files {
            for pat in ["innerHTML", "localhost", "127.0.0.1"]
                .into_iter()
                .chain(spec.extra_forbidden_in_code.iter().copied())
            {
                assert!(
                    !content.contains(pat),
                    "{}/{fname} must not contain '{pat}'",
                    spec.name
                );
            }
        }
    }

    #[test]
    fn test_shipped_plugins_assets_and_security_contracts() {
        let html_dir = repo_html_dir();
        let plugins = scan_plugins(&html_dir);

        let specs = [
            ShippedPluginSpec {
                name: "canvas",
                is_builtin: true,
                obs_dims: Some((960, 540)),
                i18n_titles: &[
                    ("zh-CN", "场景画布"),
                    ("en", "Scene Canvas"),
                    ("ja", "シーンキャンバス"),
                ],
                extra_files: &[],
                extra_code_files: &[],
                required_defaults: &["layout"],
                plugin_html_contains: &[],
                plugin_html_forbids: &[],
                manage_html_contains: &[
                    "btn-scene-create",
                    "btn-scene-edit",
                    "btn-scene-delete",
                    "scene-modal",
                    "scene-modal-name-input",
                    "scene-modal-slug-input",
                    "btn-insp-open-plugin-config",
                    "id=\"insp-filter-drawer\"",
                    "id=\"btn-toggle-filter-drawer\"",
                    "id=\"insp-filter-drawer-body\" class=\"insp-drawer-body hidden\"",
                ],
                manage_html_forbids: &[
                    "scene-meta-group",
                    "copy-source-select",
                    "btn-copy-from-scene",
                ],
                plugin_js_contains: &[
                    "isSelfCanvasId",
                    "use_default_params",
                    "Dambo.scene.onActiveChange",
                    "Dambo.config.watchAllScenes",
                    "buildLayerFilterCss",
                ],
                manage_js_contains: &[
                    "isSelfCanvasId",
                    "use_default_params",
                    "canvas_preview",
                    "Dambo.plugin.unlockManage",
                    "setForScene",
                    "Dambo.scene",
                    "buildLayerFilterCss",
                    "setFilterDrawerOpen(false)",
                ],
                extra_forbidden_in_code: &["fetch("],
            },
            ShippedPluginSpec {
                name: "background",
                is_builtin: false,
                obs_dims: None,
                i18n_titles: &[
                    ("zh-CN", "背景与边框"),
                    ("en", "Background & Frame"),
                    ("ja", "背景・フレーム"),
                ],
                extra_files: &[
                    "assets/preset-night-glow.png",
                    "assets/preset-vignette-soft.png",
                    "assets/preset-neon-frame.png",
                ],
                extra_code_files: &[],
                required_defaults: &["mode", "items", "slideshow", "style"],
                plugin_html_contains: &[],
                plugin_html_forbids: &[],
                manage_html_contains: &[],
                manage_html_forbids: &[],
                plugin_js_contains: &["Dambo.assets.url", "Dambo.config.watch"],
                manage_js_contains: &[
                    "Dambo.assets.list",
                    "Dambo.assets.upload",
                    "Dambo.assets.remove",
                    "Dambo.plugin.unlockManage",
                    "Dambo.scene.appendToUrl",
                ],
                extra_forbidden_in_code: &["fetch("],
            },
            ShippedPluginSpec {
                name: "clean-overlay-danmu",
                is_builtin: false,
                obs_dims: Some((420, 800)),
                i18n_titles: &[
                    ("zh-CN", "无框浮层弹幕"),
                    ("en", "Clean Overlay Danmaku"),
                    ("ja", "フレームレス弾幕"),
                ],
                extra_files: &[],
                extra_code_files: &[],
                required_defaults: &[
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
                ],
                plugin_html_contains: &[],
                plugin_html_forbids: &[],
                manage_html_contains: &[],
                manage_html_forbids: &[],
                plugin_js_contains: &[
                    "Dambo.connect",
                    "Dambo.config.followActive",
                    "Dambo.utils.renderContent",
                ],
                manage_js_contains: &[
                    "getEntryForScene",
                    "setForScene",
                    "Dambo.config.reset",
                    "Dambo.plugin.unlockManage",
                    "Dambo.scene.appendToUrl",
                ],
                extra_forbidden_in_code: &["outerHTML", "insertAdjacentHTML", "fetch("],
            },
            ShippedPluginSpec {
                name: "scoreboard",
                is_builtin: false,
                obs_dims: None,
                i18n_titles: &[],
                extra_files: &[],
                extra_code_files: &[],
                required_defaults: &["theme", "layout", "sources", "storage_mode"],
                plugin_html_contains: &[],
                plugin_html_forbids: &[],
                manage_html_contains: &[],
                manage_html_forbids: &[],
                plugin_js_contains: &[],
                manage_js_contains: &["Dambo.plugin.unlockManage", "Dambo.acl.set"],
                extra_forbidden_in_code: &["fetch("],
            },
            ShippedPluginSpec {
                name: "us-stock-hud",
                is_builtin: false,
                obs_dims: Some((1280, 720)),
                i18n_titles: &[],
                extra_files: &[],
                extra_code_files: &["engine.js", "market.js", "chart.js"],
                required_defaults: &[
                    "require_fan_medal",
                    "initial_balance",
                    "short_leverage",
                    "focus_lock_lv2_sec",
                    "pos_card_duration_sec",
                ],
                plugin_html_contains: &[
                    "开户(open)",
                    "买入(buy)",
                    "卖出(sell)",
                    "做空(short)",
                    "平空(cover)",
                    "查股(quote)",
                    "持仓(pos)",
                    "资产(bal)",
                ],
                plugin_html_forbids: &["data-mode-pill", "ws-link-pill", "topbar-safe-corner"],
                manage_html_contains: &[],
                manage_html_forbids: &[],
                plugin_js_contains: &[],
                manage_js_contains: &[],
                extra_forbidden_in_code: &["require(", "fetch('/api/", "fetch(\"/api/"],
            },
        ];

        for spec in &specs {
            assert_shipped_plugin(&plugins, &html_dir, spec);
        }

        // Plugin-specific default & schema assertions
        let find = |n: &str| plugins.iter().find(|p| p.name == n).unwrap();

        let canvas = find("canvas");
        let default_layout = &canvas.parsed_defaults["layout"].value;
        assert_eq!(
            (
                &default_layout["resolution"]["width"],
                &default_layout["resolution"]["height"]
            ),
            (&json!(1920), &json!(1080))
        );
        assert!(
            default_layout.get("scene_mode").is_none()
                && default_layout.get("locked_scene").is_none()
        );
        let filtered_layout = json!({
            "resolution": { "width": 1920, "height": 1080 },
            "layers": [{
                "id": "l-filtered-1", "plugin_id": "transparent-danmu", "name": "透明弹幕",
                "x": 20, "y": 40, "width": 420, "height": 720,
                "z_index": 1, "scale": 1, "opacity": 1, "visible": true,
                "use_default_params": false, "locked": false,
                "filters": {
                    "enabled": true, "blur": 2.5, "brightness": 110, "contrast": 105,
                    "saturate": 120, "hue_rotate": -15, "grayscale": 0, "sepia": 10, "invert": 0,
                    "drop_shadow_blur": 12, "drop_shadow_x": 0, "drop_shadow_y": 4,
                    "drop_shadow_color": "#000000", "blend_mode": "screen"
                }
            }]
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

        let bg = find("background");
        assert_eq!(bg.parsed_defaults["mode"].value, json!("stack"));
        assert_eq!(
            bg.parsed_defaults["style"].value["bg_color"],
            json!("transparent")
        );
        for preset in [
            "assets/preset-night-glow.png",
            "assets/preset-vignette-soft.png",
            "assets/preset-neon-frame.png",
        ] {
            let bytes = fs::read(html_dir.join("background").join(preset)).unwrap();
            let meta = crate::assets::inspect_image_bytes(&bytes).unwrap();
            assert_eq!(meta.format, crate::assets::ImageFormat::Png);
            assert!(meta.width >= 320 && meta.height >= 180);
        }

        let clean = find("clean-overlay-danmu");
        for (k, v) in [
            ("align", json!("right")),
            ("font_size", json!(22)),
            ("meta_font_size", json!(13)),
            ("fade_height", json!(96)),
        ] {
            assert_eq!(clean.parsed_defaults[k].value, v);
        }

        let hud = find("us-stock-hud");
        for (k, v) in [
            ("require_fan_medal", json!(true)),
            ("initial_balance", json!(100000)),
            ("short_leverage", json!(2)),
            ("focus_lock_lv2_sec", json!(20)),
            ("pos_card_duration_sec", json!(6)),
        ] {
            assert_eq!(hud.parsed_defaults.get(k).map(|e| &e.value), Some(&v));
        }
    }

    #[test]
    fn test_exports_manifest_parsing_validation_and_builtin_showcase() {
        let dir = TempDirGuard::new("plugin_exports_validation");
        write_plugin(
            &dir,
            "demo",
            Some(&json!({
                "plugin_id": "demo", "version": "1.0.0", "name": "Demo Provider",
                "exports": {
                    "variables": [
                        { "store": "persist", "namespace": "scores", "key": "src:<plugin>:uid:<uid>", "type": "struct", "description": "Write player score", "example": { "score": 10 } },
                        { "store": "persist", "namespace": "config", "key": "theme", "description": "Must be rejected (protected config)" },
                        { "store": "memory", "namespace": "bad/ns", "key": "ok" },
                        { "store": "persist", "namespace": "scores", "key": "src:<plugin>:uid:<uid>" }
                    ],
                    "topics": [
                        { "name": "events", "public": true, "description": "Public events" },
                        { "name": "alerts", "public": false, "description": "Controlled alerts" },
                        { "name": "dambo-scene-cfg", "public": true },
                        { "name": "events", "public": false }
                    ]
                }
            })),
            false,
        );

        let scanned = scan_plugins(&dir);
        let demo = scanned.iter().find(|p| p.name == "demo").unwrap();
        assert_eq!(demo.exports.variables.len(), 1);
        assert_eq!(
            (
                demo.exports.variables[0].store,
                demo.exports.variables[0].namespace.as_str(),
                demo.exports.variables[0].key_pattern,
                demo.exports.variables[0].access
            ),
            (
                ExportStoreKind::Persist,
                "scores",
                true,
                ExportVariableAccess::Write
            )
        );
        assert_eq!(demo.exports.topics.len(), 2);
        assert_eq!(
            (
                demo.exports.topics[0].name.as_str(),
                demo.exports.topics[0].public
            ),
            ("events", true)
        );
        assert_eq!(
            (
                demo.exports.topics[1].name.as_str(),
                demo.exports.topics[1].public
            ),
            ("alerts", false)
        );

        // Built-in game24 & scoreboard showcase exports are parsed cleanly
        let builtin = scan_plugins(&repo_html_dir());
        let game24 = builtin.iter().find(|p| p.name == "game24").unwrap();
        assert_eq!(
            (
                game24.exports.variables.len(),
                game24.exports.variables[0].acl_resource().as_str()
            ),
            (1, "memory:scores")
        );
        assert_eq!(
            (
                game24.exports.topics.len(),
                game24.exports.topics[0].name.as_str(),
                game24.exports.topics[0].public
            ),
            (1, "round", true)
        );

        let scoreboard = builtin.iter().find(|p| p.name == "scoreboard").unwrap();
        assert_eq!(
            (
                scoreboard.exports.variables.len(),
                scoreboard.exports.variables[0].acl_resource().as_str(),
                scoreboard.exports.variables[0].access
            ),
            (2, "persist:scores", ExportVariableAccess::Write)
        );
        assert_eq!(
            (
                scoreboard.exports.topics.len(),
                scoreboard.exports.topics[0].name.as_str(),
                scoreboard.exports.topics[0].public
            ),
            (1, "leaderboard", true)
        );
    }
}
