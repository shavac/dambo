#[cfg(feature = "file-watcher")]
use anyhow::Context;
use anyhow::Result;
#[cfg(feature = "file-watcher")]
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
#[cfg(feature = "file-watcher")]
use std::time::Duration;
#[cfg(feature = "file-watcher")]
use tokio::sync::mpsc;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

pub const RESERVED_PLUGIN_NAMES: &[&str] = &["ws", "api", "sdk", "admin"];
pub const MAX_PLUGIN_IDENT_LEN: usize = 64;
pub type PluginApiError = pekv_web::WebApiError;

pub fn plugin_not_found_error(message: impl Into<String>) -> PluginApiError {
    PluginApiError::new(404u16, "PLUGIN_NOT_FOUND", message)
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ExportStoreKind {
    Persist,
    Memory,
}
impl ExportStoreKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Persist => "persist",
            Self::Memory => "memory",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportVariableAccess {
    #[default]
    Write,
    Read,
}
impl ExportVariableAccess {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Write => "write",
            Self::Read => "read",
        }
    }
}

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
    pub fn acl_resource(&self) -> String {
        format!("{}:{}", self.store.as_str(), self.namespace)
    }
}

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

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PluginExports {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub variables: Vec<ExportedVariableSpec>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub topics: Vec<ExportedTopicSpec>,
}
impl PluginExports {
    pub fn is_empty(&self) -> bool {
        self.variables.is_empty() && self.topics.is_empty()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PluginInfo {
    pub name: String,
    pub plugin_id: String,
    pub version: String,
    pub major_version: u64,
    pub namedomain: String,
    pub route: String,
    pub input_route: String,
    pub control_route: String,
    pub settings_route: String,
    pub has_input: bool,
    pub has_control: bool,
    pub has_settings: bool,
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
    #[serde(default, skip_serializing_if = "PluginExports::is_empty")]
    pub exports: PluginExports,
    #[serde(skip)]
    pub parsed_defaults: Arc<BTreeMap<String, pekv_web::TypedEntry>>,
}

impl PluginInfo {
    pub fn display_title(&self) -> &str {
        self.title
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&self.name)
    }
    pub fn display_title_for_locale(&self, locale: &str) -> &str {
        let t = locale.trim();
        if let Some(exact) = self.title_i18n.get(t).filter(|s| !s.trim().is_empty()) {
            return exact;
        }
        let low = t.to_ascii_lowercase();
        let primary = low.split(['-', '_']).next().unwrap_or("");
        if !primary.is_empty()
            && let Some((_, v)) = self.title_i18n.iter().find(|(k, v)| {
                let kl = k.to_ascii_lowercase();
                !v.trim().is_empty()
                    && (k.eq_ignore_ascii_case(t) || kl.split(['-', '_']).next() == Some(primary))
            })
        {
            return v;
        }
        self.display_title()
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct PluginManifestObs {
    width: Option<u32>,
    height: Option<u32>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct PluginManifest {
    plugin_id: Option<String>,
    version: Option<serde_json::Value>,
    name: Option<String>,
    title: Option<String>,
    title_i18n: Option<BTreeMap<String, String>>,
    description: Option<String>,
    description_i18n: Option<BTreeMap<String, String>>,
    obs: Option<PluginManifestObs>,
    defaults: Option<serde_json::Value>,
    exports: Option<serde_json::Value>,
}

pub fn is_valid_plugin_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_PLUGIN_IDENT_LEN
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        && !RESERVED_PLUGIN_NAMES
            .iter()
            .any(|r| r.eq_ignore_ascii_case(id))
}
pub fn is_valid_plugin_name(name: &str) -> bool {
    is_valid_plugin_id(name)
}
fn non_empty_trim(raw: Option<String>) -> Option<String> {
    raw.and_then(|s| (!s.trim().is_empty()).then(|| s.trim().into()))
}
fn clean_i18n(raw: Option<BTreeMap<String, String>>) -> BTreeMap<String, String> {
    raw.into_iter()
        .flatten()
        .filter_map(|(k, v)| {
            let (k, v) = (k.trim(), v.trim());
            (!k.is_empty() && !v.is_empty()).then(|| (k.into(), v.into()))
        })
        .collect()
}

fn parse_version_str(raw: &str) -> Option<Vec<u64>> {
    let t = raw.trim();
    if t.is_empty() {
        return Some(vec![0]);
    }
    let s = t.strip_prefix(['v', 'V']).unwrap_or(t);
    if s.is_empty() {
        return None;
    }
    let mut segs: Vec<u64> = s
        .split('.')
        .map(|p| {
            (!p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
                .then(|| p.parse().ok())
                .flatten()
        })
        .collect::<Option<_>>()?;
    while segs.len() > 1 && segs.last() == Some(&0) {
        segs.pop();
    }
    Some(segs)
}

fn join_segs(segs: &[u64]) -> String {
    segs.iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(".")
}

pub fn normalize_version_value(raw: Option<&serde_json::Value>, name: &str) -> (String, u64) {
    let segs = match raw {
        Some(serde_json::Value::Number(n)) => vec![n.as_u64().unwrap_or(0)],
        Some(serde_json::Value::String(s)) => parse_version_str(s).unwrap_or_else(|| {
            log::warn!("Invalid version '{s}' for plugin '{name}'; using '0'");
            vec![0]
        }),
        _ => vec![0],
    };
    (join_segs(&segs), segs[0])
}

pub fn compare_version_strs(a: &str, b: &str) -> Ordering {
    let norm = |s| join_segs(&parse_version_str(s).unwrap_or_else(|| vec![0]));
    match version_compare::compare(norm(a), norm(b)) {
        Ok(version_compare::Cmp::Lt) => Ordering::Less,
        Ok(version_compare::Cmp::Gt) => Ordering::Greater,
        _ => Ordering::Equal,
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
    let Some(serde_json::Value::Object(mut obj)) = raw else {
        return PluginExports::default();
    };
    let mut exports = PluginExports::default();
    let (mut seen_v, mut seen_t) = (HashSet::new(), HashSet::new());
    if let Some(serde_json::Value::Array(vars)) = obj.remove("variables") {
        for item in vars {
            let Ok(mut s) = serde_json::from_value::<ExportedVariableSpec>(item) else {
                log::warn!("Skipping invalid exports.variables entry in plugin '{plugin_name}'");
                continue;
            };
            (s.namespace, s.key, s.description) = (
                s.namespace.trim().into(),
                s.key.trim().into(),
                non_empty_trim(s.description),
            );
            if s.schema.as_ref().is_some_and(|v| !v.is_object()) {
                s.schema = None;
            }
            let is_cfg = s.store == ExportStoreKind::Persist
                && s.namespace == crate::db::PLUGIN_CONFIG_NAMESPACE;
            if !is_valid_export_ident(&s.namespace)
                || is_cfg
                || s.key.is_empty()
                || s.key.len() > 128
                || s.key.contains('/')
                || s.key.chars().any(char::is_control)
            {
                continue;
            }
            if s.key.contains(['<', '>', '*']) {
                s.key_pattern = true;
            } else if !s.key_pattern && !pekv_web::is_valid_key(&s.key) {
                continue;
            }
            if seen_v.insert((s.store, s.namespace.clone(), s.key.clone())) {
                exports.variables.push(s);
            }
        }
    }
    if let Some(serde_json::Value::Array(topics)) = obj.remove("topics") {
        for item in topics {
            let Ok(mut s) = serde_json::from_value::<ExportedTopicSpec>(item) else {
                continue;
            };
            (s.name, s.description) = (s.name.trim().into(), non_empty_trim(s.description));
            if s.payload_schema.as_ref().is_some_and(|v| !v.is_object()) {
                s.payload_schema = None;
            }
            let res = matches!(
                s.name.as_str(),
                crate::preset::PRESET_CONFIG_WATCH_TOPIC | crate::plugin_hub::LOCALE_WATCH_TOPIC
            );
            if is_valid_export_ident(&s.name) && !res && seen_t.insert(s.name.clone()) {
                exports.topics.push(s);
            }
        }
    }
    exports
}

pub async fn sync_declared_topics_for_plugins(
    store: &pekv_web::WebStateStore,
    plugins: &[PluginInfo],
) {
    for info in plugins.iter().filter(|p| !p.exports.topics.is_empty()) {
        let Ok(list) = store.list_topics(&info.namedomain) else {
            continue;
        };
        let existing: HashSet<_> = list.into_iter().map(|t| t.name).collect();
        for t in info
            .exports
            .topics
            .iter()
            .filter(|t| !existing.contains(&t.name))
        {
            let vis = if t.public {
                pekv_web::TopicVisibility::Public
            } else {
                pekv_web::TopicVisibility::Private
            };
            if let Err(e) = store
                .configure_topic(&info.namedomain, &t.name, vis, t.description.clone())
                .await
            {
                log::warn!(
                    "Pre-register topic '{}:{}' failed: {}",
                    info.namedomain,
                    t.name,
                    e.message
                );
            }
        }
    }
}

pub fn scan_plugins(html_dir: &Path) -> Vec<PluginInfo> {
    let mut plugins = Vec::new();
    let Ok(entries) = fs::read_dir(html_dir) else {
        log::warn!("Plugins directory {html_dir:?} not readable; returning empty list");
        return plugins;
    };
    for path in entries.flatten().map(|e| e.path()) {
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !path.is_dir() || !is_valid_plugin_name(name) || !path.join("display.html").is_file() {
            continue;
        }
        let m = fs::read_to_string(path.join("plugin.json"))
            .ok()
            .and_then(|raw| serde_json::from_str::<PluginManifest>(&raw).ok())
            .unwrap_or_default();
        let plugin_id = non_empty_trim(m.plugin_id)
            .filter(|id| is_valid_plugin_id(id))
            .unwrap_or_else(|| name.into());
        let (version, major_version) = normalize_version_value(m.version.as_ref(), name);
        let namedomain = format!("{plugin_id}@{major_version}");
        let obs = m.obs.unwrap_or_default();
        let defaults: BTreeMap<_, _> = match m.defaults {
            Some(serde_json::Value::Object(map)) => map.into_iter().collect(),
            _ => BTreeMap::new(),
        };
        let parsed_defaults = Arc::new(pekv_web::parse_defaults_map(&defaults, &namedomain));
        plugins.push(PluginInfo {
            name: name.into(),
            plugin_id,
            version,
            major_version,
            namedomain,
            route: format!("/{name}/"),
            input_route: format!("/{name}/i"),
            control_route: format!("/{name}/c"),
            settings_route: format!("/{name}/s"),
            has_input: path.join("input.html").is_file(),
            has_control: path.join("control.html").is_file(),
            has_settings: path.join("settings.html").is_file(),
            is_builtin: name == "canvas",
            title: non_empty_trim(m.name).or_else(|| non_empty_trim(m.title)),
            title_i18n: clean_i18n(m.title_i18n),
            description: non_empty_trim(m.description),
            description_i18n: clean_i18n(m.description_i18n),
            obs_width: obs.width.filter(|&w| w > 0),
            obs_height: obs.height.filter(|&h| h > 0),
            defaults,
            exports: parse_exports_block(m.exports, name),
            parsed_defaults,
        });
    }
    let rank = |n: &str| match n {
        "canvas" => 0,
        "background" => 1,
        "transparent-danmu" => 2,
        "list" => 3,
        _ => 4,
    };
    plugins.sort_by(|a, b| {
        rank(&a.name)
            .cmp(&rank(&b.name))
            .then_with(|| a.name.cmp(&b.name))
    });
    let mut groups: HashMap<(&str, &str), Vec<&str>> = HashMap::new();
    for p in &plugins {
        groups
            .entry((&p.plugin_id, &p.version))
            .or_default()
            .push(&p.name);
    }
    for ((pid, ver), dirs) in groups.into_iter().filter(|(_, d)| d.len() > 1) {
        log::warn!("Duplicate plugin_id '{pid}' version '{ver}' across {dirs:?}");
    }
    plugins
}

fn pick_latest<'a>(iter: impl Iterator<Item = &'a PluginInfo>) -> Option<PluginInfo> {
    iter.max_by(|a, b| {
        compare_version_strs(&a.version, &b.version).then_with(|| b.name.cmp(&a.name))
    })
    .cloned()
}

pub struct PluginRegistry {
    html_dir: PathBuf,
    plugins_tx: watch::Sender<Vec<PluginInfo>>,
}

impl PluginRegistry {
    pub fn new(html_dir: PathBuf) -> Self {
        let (plugins_tx, _) = watch::channel(scan_plugins(&html_dir));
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
    pub fn find_by_namedomain(&self, nd: &str) -> Option<PluginInfo> {
        pick_latest(
            self.plugins_tx
                .borrow()
                .iter()
                .filter(|p| p.namedomain == nd),
        )
    }
    pub fn contains(&self, name: &str) -> bool {
        self.plugins_tx.borrow().iter().any(|p| p.name == name)
    }
    pub fn subscribe(&self) -> watch::Receiver<Vec<PluginInfo>> {
        self.plugins_tx.subscribe()
    }

    pub fn resolve_target(&self, caller_name: Option<&str>, target: &str) -> Option<PluginInfo> {
        let list = self.plugins_tx.borrow();
        if target == "@self" {
            let c = caller_name?;
            return list.iter().find(|p| p.name == c).cloned();
        }
        if let Some(c) = caller_name
            && target == c
            && let Some(f) = list.iter().find(|p| p.name == c)
        {
            return Some(f.clone());
        }
        if target.contains('@') {
            return pick_latest(list.iter().filter(|p| p.namedomain == target));
        }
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

    #[cfg(feature = "file-watcher")]
    pub fn start_watching(self: &Arc<Self>, cancel: CancellationToken) -> Result<()> {
        if !self.html_dir.exists() {
            fs::create_dir_all(&self.html_dir)
                .with_context(|| format!("Create plugins dir {:?}", self.html_dir))?;
        }
        let (fs_tx, mut fs_rx) = mpsc::unbounded_channel::<()>();
        let mut watcher: RecommendedWatcher =
            notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
                if let Ok(ev) = res
                    && !matches!(ev.kind, EventKind::Access(_))
                {
                    let _ = fs_tx.send(());
                }
            })
            .context("Init plugin directory watcher")?;
        watcher
            .watch(&self.html_dir, RecursiveMode::Recursive)
            .with_context(|| format!("Watch plugins dir {:?}", self.html_dir))?;

        let reg = self.clone();
        tokio::spawn(async move {
            let _watcher = watcher;
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    msg = fs_rx.recv() => {
                        if msg.is_none() { break; }
                        tokio::select! {
                            _ = cancel.cancelled() => break,
                            _ = tokio::time::sleep(Duration::from_millis(200)) => {}
                        }
                        while fs_rx.try_recv().is_ok() {}
                        reg.rescan();
                    }
                }
            }
        });
        Ok(())
    }

    #[cfg(not(feature = "file-watcher"))]
    pub fn start_watching(self: &Arc<Self>, _cancel: CancellationToken) -> Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{TempDirGuard, write_plugin, write_plugin_raw};
    use serde_json::json;

    #[test]
    fn test_version_scan_resolve_and_exports_validation() {
        assert_eq!(
            normalize_version_value(Some(&json!("v1.2.0")), "p"),
            ("1.2".into(), 1)
        );
        assert_eq!(compare_version_strs("1.10.2", "1.2.1"), Ordering::Greater);
        assert_eq!(compare_version_strs("1", "1.0.0"), Ordering::Equal);

        let dir = TempDirGuard::new("plugin_core");
        write_plugin(&dir, "canvas", None, false);
        write_plugin(
            &dir,
            "points",
            Some(&json!({"plugin_id": "points", "version": "1.0.0", "name": "P1"})),
            true,
        );
        write_plugin(
            &dir,
            "points_v2",
            Some(&json!({"plugin_id": "points", "version": "2.0.0"})),
            false,
        );
        write_plugin_raw(&dir, "bad_json", Some("{ invalid"), false);
        for ignored in ["ws", "api", "sdk", "admin", "bad.name"] {
            write_plugin(&dir, ignored, None, false);
        }
        let demo_m = json!({"plugin_id": "demo", "version": "1.0.0", "exports": {
            "variables": [{"store": "persist", "namespace": "scores", "key": "u:<uid>"}, {"store": "persist", "namespace": "config", "key": "x"}],
            "topics": [{"name": "events", "public": true}, {"name": "dambo-preset-cfg", "public": true}]
        }});
        write_plugin(&dir, "demo", Some(&demo_m), false);

        let reg = PluginRegistry::new(dir.to_path_buf());
        let names: Vec<_> = reg.list().into_iter().map(|p| p.name).collect();
        assert_eq!(
            names,
            vec!["canvas", "bad_json", "demo", "points", "points_v2"]
        );
        assert!(reg.get("canvas").unwrap().is_builtin);
        assert_eq!(
            reg.resolve_target(Some("points"), "@self")
                .unwrap()
                .namedomain,
            "points@1"
        );
        assert_eq!(
            reg.resolve_target(Some("demo"), "points")
                .unwrap()
                .namedomain,
            "points@2"
        );
        assert_eq!(
            reg.resolve_target(Some("demo"), "points@1")
                .unwrap()
                .namedomain,
            "points@1"
        );
        let demo = reg.get("demo").unwrap();
        assert_eq!(
            (demo.exports.variables.len(), demo.exports.topics.len()),
            (1, 1)
        );
        assert!(demo.exports.variables[0].key_pattern);
    }

    #[cfg(feature = "file-watcher")]
    #[tokio::test]
    async fn test_plugin_registry_hot_reload() {
        let dir = TempDirGuard::new("plugin_watch");
        write_plugin(&dir, "base", None, false);
        let reg = Arc::new(PluginRegistry::new(dir.to_path_buf()));
        let (mut rx, cancel) = (reg.subscribe(), CancellationToken::new());
        reg.start_watching(cancel.clone()).unwrap();
        tokio::time::sleep(Duration::from_millis(80)).await;
        write_plugin(&dir, "hot", None, false);
        tokio::time::timeout(Duration::from_secs(3), async {
            while rx.changed().await.is_ok() {
                if rx.borrow().iter().any(|p| p.name == "hot") {
                    return;
                }
            }
        })
        .await
        .expect("hot reload timeout");
        cancel.cancel();
    }
}
