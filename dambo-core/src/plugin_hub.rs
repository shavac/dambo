use crate::active_plugins::compute_global_active_plugins;
use crate::model::now_unix_ms;
use crate::plugin::{
    PluginApiError, PluginInfo, PluginRegistry, is_valid_plugin_id, plugin_not_found_error,
};
use crate::presence::InstanceRegistry;
use crate::scene::SceneStore;
use crate::state::StateStore;
use pekv_web::{TenantIdentity, TenantResolver, TypedEntry, WebEventHub, WebStateStore};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

pub const LOCALE_WATCH_TOPIC: &str = "dambo-locale";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct RequesterDisplay {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub installed: bool,
}

pub fn publish_admin_event(hub: &WebEventHub, event: &'static str) {
    hub.publish_admin_json(event, &json!({ "ts": now_unix_ms() }));
}

fn broadcast_system_event(
    hub: &WebEventHub,
    plugins: &PluginRegistry,
    admin_event: &'static str,
    topic: &str,
    payload: &Value,
) {
    hub.publish_admin_json(admin_event, payload);
    let list = plugins.list();
    let _ = hub.broadcast_topic_message(list.iter().map(|i| i.namedomain.as_str()), topic, payload);
}

pub fn publish_active_scene_changed(
    hub: &WebEventHub,
    plugins: &PluginRegistry,
    id: u32,
    slug: Option<&str>,
) {
    let payload = json!({ "active_scene": id, "active_scene_slug": slug, "ts": now_unix_ms() });
    broadcast_system_event(
        hub,
        plugins,
        "scene.active_changed",
        crate::scene::ACTIVE_SCENE_WATCH_TOPIC,
        &payload,
    );
}

pub fn publish_locale_changed(hub: &WebEventHub, plugins: &PluginRegistry, locale: &str) {
    let payload = json!({ "locale": locale, "ts": now_unix_ms() });
    broadcast_system_event(
        hub,
        plugins,
        "system.locale_changed",
        LOCALE_WATCH_TOPIC,
        &payload,
    );
}

pub fn publish_scene_config_changed(
    hub: &WebEventHub,
    owner: &str,
    scene_id: u32,
    slug: Option<&str>,
    op: &str,
    keys: &[String],
) {
    let payload = json!({ "scene": scene_id, "scene_slug": slug, "op": op, "keys": keys, "ts": now_unix_ms() });
    let _ = hub.publish_topic_message(owner, crate::scene::SCENE_CONFIG_WATCH_TOPIC, &payload);
}

pub fn spawn_hub_watchers(
    hub: Arc<WebEventHub>,
    scene_store: Arc<SceneStore>,
    plugins: Arc<PluginRegistry>,
    plugin_store: Arc<WebStateStore>,
    instances: Arc<InstanceRegistry>,
    state_store: Arc<StateStore>,
    cancel: CancellationToken,
) {
    let (mut plugins_rx, mut inst_rx, mut scenes_rx, mut cfg_rx, mut state_rx) = (
        plugins.subscribe(),
        instances.subscribe(),
        scene_store.subscribe(),
        scene_store.subscribe_config_rev(),
        state_store.subscribe(),
    );
    let mut known: HashMap<String, String> = plugins_rx
        .borrow()
        .iter()
        .map(|p| (p.name.clone(), p.namedomain.clone()))
        .collect();

    tokio::spawn(async move {
        let mut last_active = compute_global_active_plugins(
            state_store.active_scene(),
            &scene_store,
            &plugins,
            &instances,
        );
        let mut last_inst_ver = *inst_rx.borrow();
        loop {
            let mut plugins_changed = false;
            let ok = tokio::select! {
                _ = cancel.cancelled() => break,
                res = plugins_rx.changed() => { plugins_changed = true; res.is_ok() }
                res = inst_rx.changed() => res.is_ok(),
                res = scenes_rx.changed() => res.is_ok(),
                res = cfg_rx.changed() => res.is_ok(),
                res = state_rx.changed() => res.is_ok(),
            };
            if !ok {
                break;
            }
            if plugins_changed {
                let snap = plugins_rx.borrow_and_update().clone();
                crate::plugin::sync_declared_topics_for_plugins(&plugin_store, &snap).await;
                let next: HashMap<_, _> = snap
                    .iter()
                    .map(|p| (p.name.clone(), p.namedomain.clone()))
                    .collect();
                for (name, prev) in &known {
                    if next.get(name) != Some(prev) {
                        hub.disconnect_caller_clients(name);
                    }
                }
                publish_admin_event(&hub, "plugins.changed");
                known = next;
            } else {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = tokio::time::sleep(std::time::Duration::from_millis(60)) => {}
                }
            }

            let cur_inst = *inst_rx.borrow_and_update();
            let _ = (
                scenes_rx.borrow_and_update(),
                *cfg_rx.borrow_and_update(),
                state_rx.borrow_and_update(),
            );
            if cur_inst != last_inst_ver {
                last_inst_ver = cur_inst;
                hub.publish_admin_json("instances.changed", &instances.snapshot());
            }
            let next_active = compute_global_active_plugins(
                state_store.active_scene(),
                &scene_store,
                &plugins,
                &instances,
            );
            if next_active != last_active {
                hub.publish_admin_json("active_plugins.changed", &next_active);
                last_active = next_active;
            }
        }
    });
}

#[must_use]
pub fn resolve_requester_display(plugins: &PluginRegistry, domain: &str) -> RequesterDisplay {
    plugins.find_by_namedomain(domain).map_or(
        RequesterDisplay {
            plugin_name: None,
            name: None,
            installed: false,
        },
        |i| RequesterDisplay {
            name: Some(i.display_title().into()),
            plugin_name: Some(i.name),
            installed: true,
        },
    )
}

pub(crate) fn plugin_to_identity(info: &PluginInfo) -> TenantIdentity {
    let mut id = TenantIdentity::with_domain(info.name.clone(), info.namedomain.clone());
    id.display_name = Some(info.display_title().into());
    id.extra_connected_fields.extend([
        ("plugin_name".into(), json!(info.name)),
        ("plugin_id".into(), json!(info.plugin_id)),
        ("version".into(), json!(info.version)),
        ("namedomain".into(), json!(info.namedomain)),
    ]);
    id
}

pub(crate) struct PluginTenantResolver {
    pub(crate) plugins: Arc<PluginRegistry>,
}

impl PluginTenantResolver {
    pub(crate) fn new(plugins: Arc<PluginRegistry>) -> Self {
        Self { plugins }
    }

    fn resolve_info(
        &self,
        caller: Option<&str>,
        target: &str,
        prefix: &str,
    ) -> Result<PluginInfo, PluginApiError> {
        self.plugins
            .resolve_target(caller, target)
            .ok_or_else(|| plugin_not_found_error(format!("{prefix} '{target}' not found")))
    }
}

impl TenantResolver for PluginTenantResolver {
    fn resolve_caller(&self, raw: &str) -> Result<TenantIdentity, PluginApiError> {
        let info = self.plugins.get(raw).ok_or_else(|| {
            plugin_not_found_error(format!("Caller plugin '{raw}' is not registered"))
        })?;
        Ok(plugin_to_identity(&info))
    }

    fn resolve_target(
        &self,
        caller: Option<&TenantIdentity>,
        raw: &str,
    ) -> Result<TenantIdentity, PluginApiError> {
        Ok(plugin_to_identity(&self.resolve_info(
            caller.map(|c| c.caller_key.as_str()),
            raw,
            "Target plugin",
        )?))
    }

    fn resolve_requester_domain(&self, raw: &str) -> Result<String, PluginApiError> {
        let t = raw.trim();
        if let Some((id, major)) = t.split_once('@') {
            if !is_valid_plugin_id(id) || major.parse::<u64>().is_err() {
                return Err(PluginApiError::invalid_argument(format!(
                    "Invalid requester namedomain '{t}'"
                )));
            }
            return Ok(t.into());
        }
        Ok(self.resolve_info(None, t, "Requester plugin")?.namedomain)
    }

    fn describe_domain_json(&self, domain: &str) -> Value {
        serde_json::to_value(resolve_requester_display(&self.plugins, domain))
            .unwrap_or(Value::Null)
    }

    fn default_entries(&self, domain: &str, ns: &str) -> Option<Arc<BTreeMap<String, TypedEntry>>> {
        (ns == crate::db::PLUGIN_CONFIG_NAMESPACE)
            .then(|| {
                self.plugins
                    .resolve_target(None, domain)
                    .map(|i| Arc::clone(&i.parsed_defaults))
            })
            .flatten()
    }

    fn has_default_config(&self, domain: &str) -> bool {
        self.plugins
            .resolve_target(None, domain)
            .is_some_and(|i| !i.defaults.is_empty())
    }

    fn is_manage_referer(&self, caller: &str, path: &str) -> bool {
        path == format!("/{caller}/m")
    }

    fn allow_manage_referer(&self, caller: &str, path: &str) -> bool {
        self.is_manage_referer(caller, path) || is_admin_referer(path)
    }

    fn allow_admin_referer(&self, path: &str) -> bool {
        is_admin_referer(path) || (path.starts_with('/') && path.ends_with("/m"))
    }
}

fn is_admin_referer(path: &str) -> bool {
    matches!(
        path.trim_end_matches('/'),
        "" | "/admin" | "/admin/scenes" | "/admin/plugins" | "/admin/acl" | "/admin/data"
    )
}
