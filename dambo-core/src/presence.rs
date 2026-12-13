use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    net::IpAddr,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicU64, Ordering},
    },
};
use tokio::sync::watch;

const MAX_INSTANCE_ID_LEN: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClientType {
    Desktop,
    Livehime,
    Obs,
    Lan,
    Browser,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PageKind {
    Display,
    Manage,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClientTypeCounts {
    pub desktop: usize,
    pub livehime: usize,
    pub obs: usize,
    pub lan: usize,
    pub browser: usize,
}

impl ClientTypeCounts {
    pub fn add(&mut self, ct: ClientType, delta: usize) {
        match ct {
            ClientType::Desktop => self.desktop += delta,
            ClientType::Livehime => self.livehime += delta,
            ClientType::Obs => self.obs += delta,
            ClientType::Lan => self.lan += delta,
            ClientType::Browser => self.browser += delta,
        }
    }
    pub fn total(&self) -> usize {
        self.desktop + self.non_desktop_total()
    }
    pub fn non_desktop_total(&self) -> usize {
        self.livehime + self.obs + self.lan + self.browser
    }
}

#[derive(Default)]
struct PageTypeCounts {
    by_type: ClientTypeCounts,
    display: ClientTypeCounts,
    manage: ClientTypeCounts,
}

impl PageTypeCounts {
    fn add(&mut self, pk: PageKind, ct: ClientType) {
        self.by_type.add(ct, 1);
        match pk {
            PageKind::Display => self.display.add(ct, 1),
            PageKind::Manage => self.manage.add(ct, 1),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginInstanceBreakdown {
    pub scene: u32,
    pub page_kind: PageKind,
    pub client_type: ClientType,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginOpenSummary {
    pub plugin_name: String,
    pub plugin_id: String,
    pub total: usize,
    pub desktop_running: bool,
    pub display_web_count: usize,
    pub manage_count: usize,
    pub by_type: ClientTypeCounts,
    pub display_by_type: ClientTypeCounts,
    pub manage_by_type: ClientTypeCounts,
    pub breakdown: Vec<PluginInstanceBreakdown>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActiveInstancesSnapshot {
    pub total: usize,
    pub desktop_count: usize,
    pub display_web_count: usize,
    pub manage_count: usize,
    pub by_type: ClientTypeCounts,
    pub display_by_type: ClientTypeCounts,
    pub manage_by_type: ClientTypeCounts,
    pub plugins: Vec<PluginOpenSummary>,
}

#[derive(Debug, Default, Deserialize)]
pub struct PresenceQuery {
    pub plugin: Option<String>,
    pub scene: Option<String>,
    pub instance_id: Option<String>,
    pub page_kind: Option<String>,
    pub mode: Option<String>,
    pub obs: Option<String>,
    pub desktop: Option<String>,
}

impl PresenceQuery {
    pub fn is_truthy(raw: Option<&str>) -> bool {
        raw.map(str::trim).is_some_and(|s| {
            s == "1" || s.eq_ignore_ascii_case("true") || s.eq_ignore_ascii_case("yes")
        })
    }
    pub fn is_desktop_overlay(&self) -> bool {
        Self::is_truthy(self.desktop.as_deref())
    }
    pub fn is_obs_injected(&self) -> bool {
        Self::is_truthy(self.obs.as_deref())
    }
    pub fn page_kind(&self) -> PageKind {
        let raw = self
            .page_kind
            .as_deref()
            .or(self.mode.as_deref())
            .map(str::trim);
        if raw.is_some_and(|s| s.eq_ignore_ascii_case("manage")) {
            PageKind::Manage
        } else {
            PageKind::Display
        }
    }
}

pub fn classify_web_client(ua: Option<&str>, obs: bool, ip: Option<IpAddr>) -> ClientType {
    let low = ua.map(str::to_ascii_lowercase);
    if low.as_deref().is_some_and(|u| u.contains("livehime")) {
        ClientType::Livehime
    } else if obs
        || ua.is_some_and(|u| u.contains("OBS"))
        || low.as_deref().is_some_and(|u| u.contains("obsstudio"))
    {
        ClientType::Obs
    } else if ip.is_some_and(|ip| !ip.to_canonical().is_loopback()) {
        ClientType::Lan
    } else {
        ClientType::Browser
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct InstanceEntry {
    plugin_name: String,
    plugin_id: String,
    scene: u32,
    page_kind: PageKind,
    client_type: ClientType,
    conn_count: usize,
    managed_desktop: bool,
}

pub struct InstanceGuard {
    registry: Arc<InstanceRegistry>,
    instance_key: String,
}

impl Drop for InstanceGuard {
    fn drop(&mut self) {
        self.registry.disconnect_web(&self.instance_key);
    }
}

pub struct InstanceRegistry {
    entries: Mutex<HashMap<String, InstanceEntry>>,
    next_ephemeral_id: AtomicU64,
    version_tx: watch::Sender<u64>,
}

impl Default for InstanceRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl InstanceRegistry {
    pub fn new() -> Self {
        let (version_tx, _) = watch::channel(0u64);
        Self {
            entries: Mutex::new(HashMap::new()),
            next_ephemeral_id: AtomicU64::new(1),
            version_tx,
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, InstanceEntry>> {
        self.entries.lock().expect("InstanceRegistry poisoned")
    }
    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.version_tx.subscribe()
    }
    fn notify(&self) {
        self.version_tx.send_modify(|v| *v = v.wrapping_add(1));
    }
    fn desktop_key(name: &str, locked: Option<u32>) -> String {
        match locked.filter(|&sid| sid > 0) {
            Some(sid) => format!("desktop:{name}@{sid}"),
            None => format!("desktop:{name}"),
        }
    }

    pub fn register_desktop(&self, name: &str, pid: &str, scene: u32) {
        self.register_desktop_locked(name, pid, scene, None);
    }

    pub fn register_desktop_locked(&self, name: &str, pid: &str, scene: u32, locked: Option<u32>) {
        let key = Self::desktop_key(name, locked);
        let next = InstanceEntry {
            plugin_name: name.into(),
            plugin_id: pid.into(),
            scene,
            page_kind: PageKind::Display,
            client_type: ClientType::Desktop,
            conn_count: 0,
            managed_desktop: true,
        };
        let changed = {
            let mut g = self.lock();
            let diff = g.get(&key) != Some(&next);
            if diff {
                g.insert(key, next);
            }
            diff
        };
        if changed {
            self.notify();
        }
    }

    pub fn unregister_desktop(&self, name: &str) {
        self.unregister_desktop_locked(name, None);
    }
    pub fn unregister_desktop_locked(&self, name: &str, locked: Option<u32>) {
        if self
            .lock()
            .remove(&Self::desktop_key(name, locked))
            .is_some()
        {
            self.notify();
        }
    }

    pub fn connect_web(
        self: &Arc<Self>,
        raw_id: Option<&str>,
        name: &str,
        pid: &str,
        scene: u32,
        page_kind: PageKind,
        client_type: ClientType,
    ) -> InstanceGuard {
        let key = match raw_id.map(str::trim).filter(|s| {
            !s.is_empty() && s.len() <= MAX_INSTANCE_ID_LEN && !s.chars().any(char::is_control)
        }) {
            Some(t) => format!("web:{t}"),
            None => format!(
                "conn:{}",
                self.next_ephemeral_id.fetch_add(1, Ordering::Relaxed)
            ),
        };
        let next = InstanceEntry {
            plugin_name: name.into(),
            plugin_id: pid.into(),
            scene,
            page_kind,
            client_type,
            conn_count: 1,
            managed_desktop: false,
        };
        let changed = {
            let mut g = self.lock();
            match g.get_mut(&key) {
                Some(e) if !e.managed_desktop => {
                    let prev = e.conn_count;
                    e.conn_count = 1;
                    let dirty = *e != next;
                    *e = next;
                    e.conn_count = prev.saturating_add(1);
                    dirty
                }
                _ => {
                    g.insert(key.clone(), next);
                    true
                }
            }
        };
        if changed {
            self.notify();
        }
        InstanceGuard {
            registry: self.clone(),
            instance_key: key,
        }
    }

    fn disconnect_web(&self, key: &str) {
        let removed = {
            let mut g = self.lock();
            match g.get_mut(key) {
                Some(e) if !e.managed_desktop => {
                    e.conn_count = e.conn_count.saturating_sub(1);
                    if e.conn_count == 0 {
                        g.remove(key);
                        true
                    } else {
                        false
                    }
                }
                _ => false,
            }
        };
        if removed {
            self.notify();
        }
    }

    pub fn display_instances_by_scene(&self) -> BTreeMap<u32, BTreeMap<String, ClientTypeCounts>> {
        let g = self.lock();
        let mut by_scene: BTreeMap<u32, BTreeMap<String, ClientTypeCounts>> = BTreeMap::new();
        for e in g.values().filter(|e| {
            e.scene != crate::scene::DEFAULT_SCENE_ID && e.page_kind == PageKind::Display
        }) {
            by_scene
                .entry(e.scene)
                .or_default()
                .entry(e.plugin_name.clone())
                .or_default()
                .add(e.client_type, 1);
        }
        by_scene
    }

    pub fn snapshot(&self) -> ActiveInstancesSnapshot {
        type Bd = BTreeMap<(u32, PageKind, ClientType), usize>;
        let g = self.lock();
        let mut tot = PageTypeCounts::default();
        let mut grouped: BTreeMap<String, (String, PageTypeCounts, Bd)> = BTreeMap::new();
        for e in g.values() {
            tot.add(e.page_kind, e.client_type);
            let (_, c, bd) = grouped.entry(e.plugin_name.clone()).or_insert_with(|| {
                (
                    e.plugin_id.clone(),
                    PageTypeCounts::default(),
                    BTreeMap::new(),
                )
            });
            c.add(e.page_kind, e.client_type);
            *bd.entry((e.scene, e.page_kind, e.client_type)).or_insert(0) += 1;
        }
        let plugins = grouped
            .into_iter()
            .map(|(plugin_name, (plugin_id, c, bd))| PluginOpenSummary {
                plugin_name,
                plugin_id,
                total: c.by_type.total(),
                desktop_running: c.display.desktop > 0,
                display_web_count: c.display.non_desktop_total(),
                manage_count: c.manage.total(),
                by_type: c.by_type,
                display_by_type: c.display,
                manage_by_type: c.manage,
                breakdown: bd
                    .into_iter()
                    .map(
                        |((scene, page_kind, client_type), count)| PluginInstanceBreakdown {
                            scene,
                            page_kind,
                            client_type,
                            count,
                        },
                    )
                    .collect(),
            })
            .collect();
        ActiveInstancesSnapshot {
            total: tot.by_type.total(),
            desktop_count: tot.display.desktop,
            display_web_count: tot.display.non_desktop_total(),
            manage_count: tot.manage.total(),
            by_type: tot.by_type,
            display_by_type: tot.display,
            manage_by_type: tot.manage,
            plugins,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    #[test]
    fn test_classify_and_registry_refcount() {
        let lo = Some(IpAddr::V4(Ipv4Addr::LOCALHOST));
        let lan = Some(IpAddr::V4(Ipv4Addr::new(192, 168, 1, 88)));
        assert_eq!(
            classify_web_client(Some("LiveHime/4.5 OBS/30"), true, lan),
            ClientType::Livehime
        );
        assert_eq!(
            classify_web_client(Some("Chrome"), true, lan),
            ClientType::Obs
        );
        assert_eq!(
            classify_web_client(Some("Safari"), false, lan),
            ClientType::Lan
        );
        assert_eq!(
            classify_web_client(Some("Chrome"), false, lo),
            ClientType::Browser
        );

        let reg = Arc::new(InstanceRegistry::new());
        reg.register_desktop("p", "p", 2);
        let g1 = reg.connect_web(Some("t1"), "p", "p", 1, PageKind::Display, ClientType::Obs);
        let g2 = reg.connect_web(Some("t1"), "p", "p", 1, PageKind::Display, ClientType::Obs);
        let g3 = reg.connect_web(Some("m1"), "p", "p", 1, PageKind::Manage, ClientType::Lan);
        let s = reg.snapshot();
        assert_eq!(
            (
                s.total,
                s.desktop_count,
                s.display_web_count,
                s.manage_count
            ),
            (3, 1, 1, 1)
        );
        drop(g1);
        assert_eq!(reg.snapshot().display_web_count, 1);
        drop((g2, g3));
        reg.unregister_desktop("p");
        assert_eq!(reg.snapshot().total, 0);
    }
}
