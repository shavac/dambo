use crate::preset::normalize_preset_name;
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
pub enum PageRole {
    Display,
    Input,
    Control,
    Settings,
}

impl PageRole {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Display => "display",
            Self::Input => "input",
            Self::Control => "control",
            Self::Settings => "settings",
        }
    }

    pub const fn route_suffix(self) -> &'static str {
        match self {
            Self::Display => "/",
            Self::Input => "/i",
            Self::Control => "/c",
            Self::Settings => "/s",
        }
    }

    pub fn from_raw(raw: Option<&str>) -> Self {
        match raw.map(str::trim).map(str::to_ascii_lowercase).as_deref() {
            Some("input" | "i") => Self::Input,
            Some("control" | "c") => Self::Control,
            Some("settings" | "s") => Self::Settings,
            _ => Self::Display,
        }
    }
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
struct RoleTypeCounts {
    by_type: ClientTypeCounts,
    display: ClientTypeCounts,
    input: ClientTypeCounts,
    control: ClientTypeCounts,
    settings: ClientTypeCounts,
}

impl RoleTypeCounts {
    fn add(&mut self, role: PageRole, ct: ClientType) {
        self.by_type.add(ct, 1);
        match role {
            PageRole::Display => self.display.add(ct, 1),
            PageRole::Input => self.input.add(ct, 1),
            PageRole::Control => self.control.add(ct, 1),
            PageRole::Settings => self.settings.add(ct, 1),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginInstanceBreakdown {
    pub preset: String,
    pub role: PageRole,
    pub client_type: ClientType,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginOpenSummary {
    pub plugin_name: String,
    pub plugin_id: String,
    pub total: usize,
    pub display_count: usize,
    pub input_count: usize,
    pub control_count: usize,
    pub settings_count: usize,
    pub desktop_running: bool,
    pub by_type: ClientTypeCounts,
    pub display_by_type: ClientTypeCounts,
    pub input_by_type: ClientTypeCounts,
    pub control_by_type: ClientTypeCounts,
    pub settings_by_type: ClientTypeCounts,
    pub breakdown: Vec<PluginInstanceBreakdown>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActiveInstancesSnapshot {
    pub total: usize,
    pub desktop_count: usize,
    pub display_count: usize,
    pub input_count: usize,
    pub control_count: usize,
    pub settings_count: usize,
    pub by_type: ClientTypeCounts,
    pub display_by_type: ClientTypeCounts,
    pub input_by_type: ClientTypeCounts,
    pub control_by_type: ClientTypeCounts,
    pub settings_by_type: ClientTypeCounts,
    pub plugins: Vec<PluginOpenSummary>,
}

#[derive(Debug, Default, Deserialize)]
pub struct PresenceQuery {
    pub plugin: Option<String>,
    pub preset: Option<String>,
    pub instance_id: Option<String>,
    pub role: Option<String>,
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
    pub fn page_role(&self) -> PageRole {
        PageRole::from_raw(self.role.as_deref())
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
    preset: String,
    role: PageRole,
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
    fn desktop_key(name: &str, role: PageRole, preset: &str) -> String {
        format!("desktop:{name}:{}:{}", role.as_str(), preset)
    }

    pub fn register_desktop(&self, name: &str, pid: &str, role: PageRole, preset: Option<&str>) {
        let norm_preset = normalize_preset_name(preset);
        let key = Self::desktop_key(name, role, &norm_preset);
        let next = InstanceEntry {
            plugin_name: name.into(),
            plugin_id: pid.into(),
            preset: norm_preset,
            role,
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

    pub fn unregister_desktop(&self, name: &str, role: PageRole, preset: Option<&str>) {
        let norm_preset = normalize_preset_name(preset);
        if self
            .lock()
            .remove(&Self::desktop_key(name, role, &norm_preset))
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
        preset: Option<&str>,
        role: PageRole,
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
            preset: normalize_preset_name(preset),
            role,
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

    /// Count active `display` instances for a plugin, optionally filtered to a specific preset.
    pub fn display_count_for(&self, plugin_name: &str, preset: Option<&str>) -> usize {
        let g = self.lock();
        let target_preset = preset.map(|p| normalize_preset_name(Some(p)));
        g.values()
            .filter(|e| {
                e.plugin_name == plugin_name
                    && e.role == PageRole::Display
                    && target_preset
                        .as_deref()
                        .is_none_or(|tp| e.preset.eq_ignore_ascii_case(tp))
            })
            .count()
    }

    pub fn snapshot(&self) -> ActiveInstancesSnapshot {
        type Bd = BTreeMap<(String, PageRole, ClientType), usize>;
        let g = self.lock();
        let mut tot = RoleTypeCounts::default();
        let mut grouped: BTreeMap<String, (String, RoleTypeCounts, Bd)> = BTreeMap::new();
        for e in g.values() {
            tot.add(e.role, e.client_type);
            let (_, c, bd) = grouped.entry(e.plugin_name.clone()).or_insert_with(|| {
                (
                    e.plugin_id.clone(),
                    RoleTypeCounts::default(),
                    BTreeMap::new(),
                )
            });
            c.add(e.role, e.client_type);
            *bd.entry((e.preset.clone(), e.role, e.client_type))
                .or_insert(0) += 1;
        }
        let plugins = grouped
            .into_iter()
            .map(|(plugin_name, (plugin_id, c, bd))| PluginOpenSummary {
                plugin_name,
                plugin_id,
                total: c.by_type.total(),
                display_count: c.display.total(),
                input_count: c.input.total(),
                control_count: c.control.total(),
                settings_count: c.settings.total(),
                desktop_running: c.by_type.desktop > 0,
                by_type: c.by_type,
                display_by_type: c.display,
                input_by_type: c.input,
                control_by_type: c.control,
                settings_by_type: c.settings,
                breakdown: bd
                    .into_iter()
                    .map(
                        |((preset, role, client_type), count)| PluginInstanceBreakdown {
                            preset,
                            role,
                            client_type,
                            count,
                        },
                    )
                    .collect(),
            })
            .collect();
        ActiveInstancesSnapshot {
            total: tot.by_type.total(),
            desktop_count: tot.by_type.desktop,
            display_count: tot.display.total(),
            input_count: tot.input.total(),
            control_count: tot.control.total(),
            settings_count: tot.settings.total(),
            by_type: tot.by_type,
            display_by_type: tot.display,
            input_by_type: tot.input,
            control_by_type: tot.control,
            settings_by_type: tot.settings,
            plugins,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    #[test]
    fn test_classify_and_four_role_registry() {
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
        reg.register_desktop("canvas", "canvas", PageRole::Display, Some("chat"));
        reg.register_desktop("canvas", "canvas", PageRole::Control, Some("chat"));
        let g1 = reg.connect_web(
            Some("t1"),
            "canvas",
            "canvas",
            Some("chat"),
            PageRole::Display,
            ClientType::Obs,
        );
        let g2 = reg.connect_web(
            Some("i1"),
            "canvas",
            "canvas",
            Some("chat"),
            PageRole::Input,
            ClientType::Browser,
        );
        let g3 = reg.connect_web(
            Some("s1"),
            "canvas",
            "canvas",
            Some("chat"),
            PageRole::Settings,
            ClientType::Lan,
        );
        assert_eq!(reg.display_count_for("canvas", Some("chat")), 2);
        assert_eq!(reg.display_count_for("canvas", Some("game")), 0);
        let s = reg.snapshot();
        assert_eq!(
            (
                s.total,
                s.display_count,
                s.input_count,
                s.control_count,
                s.settings_count
            ),
            (5, 2, 1, 1, 1)
        );
        drop((g1, g2, g3));
        reg.unregister_desktop("canvas", PageRole::Display, Some("chat"));
        reg.unregister_desktop("canvas", PageRole::Control, Some("chat"));
        assert_eq!(reg.snapshot().total, 0);
    }
}
