use crate::active_plugins::{GlobalActivePluginsSnapshot, compute_global_active_plugins};
use crate::plugin::{
    PluginApiError, PluginInfo, PluginRegistry, is_valid_plugin_id, plugin_not_found_error,
};
use crate::presence::{ActiveInstancesSnapshot, InstanceRegistry};
use crate::scene::SceneStore;
use crate::state::StateStore;
use chrono::Utc;
use pekv_web::{TenantIdentity, TenantResolver, TypedEntry, WebEventHub};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

/// Enriched requester identity metadata attached to `incoming` ACL entries and `acl.changed` events.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct RequesterDisplay {
    /// Installed plugin directory/instance name, if currently installed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_name: Option<String>,
    /// Human-friendly plugin display title, if available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Whether the requester plugin is currently installed.
    pub installed: bool,
}

fn publish_ts_admin_event(hub: &WebEventHub, event: &'static str) {
    hub.publish_admin_json(
        event,
        &serde_json::json!({ "ts": Utc::now().timestamp_millis() }),
    );
}

/// Broadcast a `plugins.changed` frame to active admin subscribers on [`WebEventHub`].
pub fn publish_plugins_changed(hub: &WebEventHub) {
    publish_ts_admin_event(hub, "plugins.changed");
}

/// Broadcast a `scenes.changed` frame to active admin subscribers on [`WebEventHub`].
pub fn publish_scenes_changed(hub: &WebEventHub) {
    publish_ts_admin_event(hub, "scenes.changed");
}

/// Broadcast a `scene.active_changed` frame to active admin subscribers AND push a
/// `dambo-active-scene` self-topic message to installed plugins on [`WebEventHub`]
/// so plugins (e.g. `/canvas/`) receive instant Scene switches over their existing SSE stream.
pub fn publish_active_scene_changed(
    hub: &WebEventHub,
    plugins: &PluginRegistry,
    active_scene: u32,
    active_scene_slug: Option<&str>,
) {
    let payload = serde_json::json!({
        "active_scene": active_scene,
        "active_scene_slug": active_scene_slug,
        "ts": Utc::now().timestamp_millis(),
    });
    hub.publish_admin_json("scene.active_changed", &payload);

    let list = plugins.list();
    let _ = hub.broadcast_topic_message(
        list.iter().map(|info| info.namedomain.as_str()),
        crate::scene::ACTIVE_SCENE_WATCH_TOPIC,
        &payload,
    );
}

/// Reserved system topic broadcast to all plugins when the Panel/App locale changes.
pub const LOCALE_WATCH_TOPIC: &str = "dambo-locale";

/// Broadcast a `system.locale_changed` frame to admin SSE subscribers and push a
/// `dambo-locale` topic event to all plugin subscribers so every open plugin page
/// (desktop overlay, `/canvas/` iframe, browser, OBS, and `/m` manage page) stays in sync.
pub fn publish_locale_changed(hub: &WebEventHub, plugins: &PluginRegistry, locale: &str) {
    let payload = serde_json::json!({
        "locale": locale,
        "ts": Utc::now().timestamp_millis(),
    });
    hub.publish_admin_json("system.locale_changed", &payload);

    let list = plugins.list();
    let _ = hub.broadcast_topic_message(
        list.iter().map(|info| info.namedomain.as_str()),
        LOCALE_WATCH_TOPIC,
        &payload,
    );
}

/// Broadcast an `instances.changed` frame carrying the latest [`ActiveInstancesSnapshot`]
/// to active admin SSE subscribers on [`WebEventHub`].
pub fn publish_instances_changed(hub: &WebEventHub, snapshot: &ActiveInstancesSnapshot) {
    hub.publish_admin_json("instances.changed", snapshot);
}

/// Broadcast an `active_plugins.changed` frame carrying the authoritative
/// [`GlobalActivePluginsSnapshot`] to active admin SSE subscribers on [`WebEventHub`].
pub fn publish_active_plugins_changed(hub: &WebEventHub, snapshot: &GlobalActivePluginsSnapshot) {
    hub.publish_admin_json("active_plugins.changed", snapshot);
}

/// Coalesce burst state transitions over 60ms; returns `false` if cancelled.
async fn coalesce_wait(cancel: &CancellationToken) -> bool {
    tokio::select! {
        _ = cancel.cancelled() => false,
        _ = tokio::time::sleep(std::time::Duration::from_millis(60)) => true,
    }
}

/// Background task watching all inputs to the Active Plugins Single Source of Truth
/// (`InstanceRegistry`, `SceneStore`, scene config revisions, `PluginRegistry`, and `StateStore`)
/// and pushing coalesced `active_plugins.changed` updates over Admin SSE.
pub fn spawn_active_plugins_watcher(
    hub: Arc<WebEventHub>,
    scene_store: Arc<SceneStore>,
    plugins: Arc<PluginRegistry>,
    instances: Arc<InstanceRegistry>,
    state_store: Arc<StateStore>,
    cancel: CancellationToken,
) {
    let mut inst_rx = instances.subscribe();
    let mut scenes_rx = scene_store.subscribe();
    let mut cfg_rx = scene_store.subscribe_config_rev();
    let mut plugins_rx = plugins.subscribe();
    let mut state_rx = state_store.subscribe();

    tokio::spawn(async move {
        let mut last_snapshot = compute_global_active_plugins(
            state_store.active_scene(),
            &scene_store,
            &plugins,
            &instances,
        );
        loop {
            let triggered = tokio::select! {
                _ = cancel.cancelled() => break,
                res = inst_rx.changed() => res.is_ok(),
                res = scenes_rx.changed() => res.is_ok(),
                res = cfg_rx.changed() => res.is_ok(),
                res = plugins_rx.changed() => res.is_ok(),
                res = state_rx.changed() => res.is_ok(),
            };
            if !triggered || !coalesce_wait(&cancel).await {
                break;
            }
            let _ = *inst_rx.borrow_and_update();
            let _ = scenes_rx.borrow_and_update();
            let _ = *cfg_rx.borrow_and_update();
            let _ = plugins_rx.borrow_and_update();
            let _ = state_rx.borrow_and_update();

            let next_snapshot = compute_global_active_plugins(
                state_store.active_scene(),
                &scene_store,
                &plugins,
                &instances,
            );
            if next_snapshot != last_snapshot {
                publish_active_plugins_changed(&hub, &next_snapshot);
                last_snapshot = next_snapshot;
            }
        }
    });
}

/// Background task watching [`InstanceRegistry`] changes and pushing coalesced
/// `instances.changed` updates to admin SSE subscribers.
pub fn spawn_instances_watcher(
    hub: Arc<WebEventHub>,
    instances: Arc<InstanceRegistry>,
    cancel: CancellationToken,
) {
    let mut rx = instances.subscribe();
    tokio::spawn(async move {
        loop {
            let changed = tokio::select! {
                _ = cancel.cancelled() => break,
                res = rx.changed() => res.is_ok(),
            };
            if !changed || !coalesce_wait(&cancel).await {
                break;
            }
            let _ = *rx.borrow_and_update();
            publish_instances_changed(&hub, &instances.snapshot());
        }
    });
}

/// Notify plugin `Dambo.config.watch` subscribers of a custom Scene config mutation via the
/// internal self-topic (`dambo-scene-cfg`) multiplexed on the existing single SSE connection.
pub fn publish_scene_config_changed(
    hub: &WebEventHub,
    owner_domain: &str,
    scene_id: u32,
    scene_slug: Option<&str>,
    op: &str,
    keys: &[String],
) {
    let payload = serde_json::json!({
        "scene": scene_id,
        "scene_slug": scene_slug,
        "op": op,
        "keys": keys,
        "ts": Utc::now().timestamp_millis(),
    });
    let _ = hub.publish_topic_message(
        owner_domain,
        crate::scene::SCENE_CONFIG_WATCH_TOPIC,
        &payload,
    );
}

/// Background task watching a [`PluginRegistry`], syncing newly declared manifest topics,
/// and disconnecting SSE clients whenever a plugin is removed or its `namedomain` changes
/// across a hot reload.
pub fn spawn_registry_watcher(
    hub: Arc<WebEventHub>,
    plugins: Arc<PluginRegistry>,
    plugin_store: Arc<pekv_web::WebStateStore>,
    cancel: CancellationToken,
) {
    let mut rx = plugins.subscribe();
    let mut known_domains = extract_domains(&rx.borrow());

    tokio::spawn(async move {
        loop {
            let changed = tokio::select! {
                _ = cancel.cancelled() => break,
                res = rx.changed() => res.is_ok(),
            };
            if !changed {
                break;
            }
            let snapshot = rx.borrow().clone();
            crate::plugin::sync_declared_topics_for_plugins(&plugin_store, &snapshot).await;
            let next_domains = extract_domains(&snapshot);
            for (name, prev_domain) in &known_domains {
                if next_domains.get(name) != Some(prev_domain) {
                    hub.disconnect_caller_clients(name);
                }
            }
            publish_plugins_changed(&hub);
            known_domains = next_domains;
        }
    });
}

fn extract_domains(snapshot: &[PluginInfo]) -> HashMap<String, String> {
    snapshot
        .iter()
        .map(|p| (p.name.clone(), p.namedomain.clone()))
        .collect()
}

/// Look up UI display metadata for a requester `namedomain` from currently installed plugins.
#[must_use]
pub fn resolve_requester_display(
    plugins: &PluginRegistry,
    requester_namedomain: &str,
) -> RequesterDisplay {
    plugins.find_by_namedomain(requester_namedomain).map_or(
        RequesterDisplay {
            plugin_name: None,
            name: None,
            installed: false,
        },
        |info| RequesterDisplay {
            name: Some(info.display_title().to_string()),
            plugin_name: Some(info.name),
            installed: true,
        },
    )
}

pub(crate) fn plugin_to_identity(info: &PluginInfo) -> TenantIdentity {
    let mut id = TenantIdentity::with_domain(info.name.clone(), info.namedomain.clone());
    id.display_name = Some(info.display_title().to_string());
    id.extra_connected_fields.extend([
        ("plugin_name".to_string(), serde_json::json!(info.name)),
        ("plugin_id".to_string(), serde_json::json!(info.plugin_id)),
        ("version".to_string(), serde_json::json!(info.version)),
        ("namedomain".to_string(), serde_json::json!(info.namedomain)),
    ]);
    id
}

/// Bridge [`PluginRegistry`] into `pekv_web::TenantResolver`.
pub(crate) struct PluginTenantResolver {
    pub(crate) plugins: Arc<PluginRegistry>,
}

impl PluginTenantResolver {
    pub(crate) fn new(plugins: Arc<PluginRegistry>) -> Self {
        Self { plugins }
    }

    fn resolve_target_info(
        &self,
        caller_key: Option<&str>,
        raw_target: &str,
        err_prefix: &str,
    ) -> Result<PluginInfo, PluginApiError> {
        self.plugins
            .resolve_target(caller_key, raw_target)
            .ok_or_else(|| plugin_not_found_error(format!("{err_prefix} '{raw_target}' not found")))
    }
}

impl TenantResolver for PluginTenantResolver {
    fn resolve_caller(&self, raw_caller: &str) -> Result<TenantIdentity, PluginApiError> {
        let info = self.plugins.get(raw_caller).ok_or_else(|| {
            plugin_not_found_error(format!(
                "Caller plugin '{raw_caller}' is not installed or registered"
            ))
        })?;
        Ok(plugin_to_identity(&info))
    }

    fn resolve_target(
        &self,
        caller: Option<&TenantIdentity>,
        raw_target: &str,
    ) -> Result<TenantIdentity, PluginApiError> {
        let info = self.resolve_target_info(
            caller.map(|c| c.caller_key.as_str()),
            raw_target,
            "Target plugin",
        )?;
        Ok(plugin_to_identity(&info))
    }

    fn resolve_requester_domain(&self, raw_requester: &str) -> Result<String, PluginApiError> {
        let trimmed = raw_requester.trim();
        if let Some((id, major_str)) = trimmed.split_once('@') {
            if !is_valid_plugin_id(id)
                || major_str.is_empty()
                || !major_str.chars().all(|c| c.is_ascii_digit())
                || major_str.parse::<u64>().is_err()
            {
                return Err(PluginApiError::invalid_argument(format!(
                    "Invalid requester namedomain '{trimmed}'"
                )));
            }
            return Ok(trimmed.to_string());
        }

        Ok(self
            .resolve_target_info(None, trimmed, "Requester plugin")?
            .namedomain)
    }

    fn describe_domain_json(&self, domain: &str) -> serde_json::Value {
        serde_json::to_value(resolve_requester_display(&self.plugins, domain))
            .unwrap_or(serde_json::Value::Null)
    }

    fn default_entries(
        &self,
        domain: &str,
        namespace: &str,
    ) -> Option<Arc<BTreeMap<String, TypedEntry>>> {
        if namespace == crate::db::PLUGIN_CONFIG_NAMESPACE {
            self.plugins
                .resolve_target(None, domain)
                .map(|info| Arc::clone(&info.parsed_defaults))
        } else {
            None
        }
    }

    fn has_default_config(&self, domain: &str) -> bool {
        self.plugins
            .resolve_target(None, domain)
            .is_some_and(|info| !info.defaults.is_empty())
    }

    fn is_manage_referer(&self, caller_key: &str, referer_path: &str) -> bool {
        referer_path == format!("/{caller_key}/m")
    }

    fn allow_manage_referer(&self, caller_key: &str, referer_path: &str) -> bool {
        referer_path == format!("/{caller_key}/m") || is_admin_console_referer_path(referer_path)
    }

    fn allow_admin_referer(&self, referer_path: &str) -> bool {
        is_admin_console_referer_path(referer_path)
            || (referer_path.starts_with('/') && referer_path.ends_with("/m"))
    }
}

fn is_admin_console_referer_path(referer_path: &str) -> bool {
    let trimmed = referer_path.trim_end_matches('/');
    if trimmed.is_empty()
        || matches!(
            trimmed,
            "/admin"
                | "/admin/plugins"
                | "/admin/acl"
                | "/admin/data"
                | "/admin/scene"
                | "/admin/scene/new"
        )
    {
        return true;
    }
    let Some(scene_seg) = trimmed.strip_prefix("/admin/scene/") else {
        return false;
    };
    if scene_seg.is_empty() || scene_seg.contains('/') {
        return false;
    }
    scene_seg.parse::<u32>().map_or_else(
        |_| crate::scene::is_valid_scene_slug_syntax(scene_seg),
        |id| id > crate::scene::DEFAULT_SCENE_ID,
    )
}
