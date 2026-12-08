use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use tokio::sync::watch;

const MAX_INSTANCE_ID_LEN: usize = 128;

/// Normalized client source classification with strict precedence:
/// `desktop` > `livehime` > `obs` > `lan` > `browser`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClientType {
    Desktop,
    Livehime,
    Obs,
    Lan,
    Browser,
}

/// Logical page role for an active plugin instance:
/// - `display`: overlay/view page (`/<plugin>/` or Desktop overlay)
/// - `manage`: parameter configuration page (`/<plugin>/m`)
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PageKind {
    Display,
    Manage,
}

/// Aggregated active instance counts grouped by [`ClientType`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClientTypeCounts {
    pub desktop: usize,
    pub livehime: usize,
    pub obs: usize,
    pub lan: usize,
    pub browser: usize,
}

impl ClientTypeCounts {
    pub fn add(&mut self, client_type: ClientType, delta: usize) {
        match client_type {
            ClientType::Desktop => self.desktop += delta,
            ClientType::Livehime => self.livehime += delta,
            ClientType::Obs => self.obs += delta,
            ClientType::Lan => self.lan += delta,
            ClientType::Browser => self.browser += delta,
        }
    }

    #[must_use]
    pub fn total(&self) -> usize {
        self.desktop + self.livehime + self.obs + self.lan + self.browser
    }

    /// Count of non-Desktop web/streaming clients (`livehime + obs + lan + browser`).
    #[must_use]
    pub fn non_desktop_total(&self) -> usize {
        self.livehime + self.obs + self.lan + self.browser
    }
}

/// Per-`(scene, page_kind, client_type)` open count breakdown item for a plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginInstanceBreakdown {
    pub scene: u32,
    pub page_kind: PageKind,
    pub client_type: ClientType,
    pub count: usize,
}

/// Aggregated active open counts for a single installed plugin.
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

/// Global snapshot of all currently open plugin instances across all sources, page kinds & scenes.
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

/// Query parameters accepted by WebSocket (`/ws`, `/ws/ev`, `/ws/hb`)
/// handshakes for tracking active plugin instances without polluting user-facing plugin URLs.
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
    #[must_use]
    pub fn is_truthy(raw: Option<&str>) -> bool {
        raw.map(str::trim).is_some_and(|s| {
            s == "1" || s.eq_ignore_ascii_case("true") || s.eq_ignore_ascii_case("yes")
        })
    }

    #[must_use]
    pub fn is_desktop_overlay(&self) -> bool {
        Self::is_truthy(self.desktop.as_deref())
    }

    #[must_use]
    pub fn is_obs_injected(&self) -> bool {
        Self::is_truthy(self.obs.as_deref())
    }

    #[must_use]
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

/// Classify a non-Desktop HTTP / WebSocket / SSE client according to strict precedence:
/// 2. `livehime` (`User-Agent` contains `LiveHime` / `livehime`)
/// 3. `obs` (frontend `window.obsstudio` detected OR `User-Agent` contains `OBS`)
/// 4. `lan` (non-loopback peer IP, handling IPv4-mapped IPv6 cleanly)
/// 5. `browser` (loopback fallback)
#[must_use]
pub fn classify_web_client(
    user_agent: Option<&str>,
    obs_injected: bool,
    peer_ip: Option<IpAddr>,
) -> ClientType {
    if let Some(ua) = user_agent
        && ua.to_ascii_lowercase().contains("livehime")
    {
        return ClientType::Livehime;
    }
    if obs_injected
        || user_agent
            .is_some_and(|ua| ua.contains("OBS") || ua.to_ascii_lowercase().contains("obsstudio"))
    {
        return ClientType::Obs;
    }
    if peer_ip.is_some_and(|ip| !ip.to_canonical().is_loopback()) {
        return ClientType::Lan;
    }
    ClientType::Browser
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

struct PluginAccumulator {
    plugin_id: String,
    by_type: ClientTypeCounts,
    display_by_type: ClientTypeCounts,
    manage_by_type: ClientTypeCounts,
    breakdown: BTreeMap<(u32, PageKind, ClientType), usize>,
}

impl PluginAccumulator {
    fn new(plugin_id: String) -> Self {
        Self {
            plugin_id,
            by_type: ClientTypeCounts::default(),
            display_by_type: ClientTypeCounts::default(),
            manage_by_type: ClientTypeCounts::default(),
            breakdown: BTreeMap::new(),
        }
    }

    fn record(&mut self, entry: &InstanceEntry) {
        self.by_type.add(entry.client_type, 1);
        match entry.page_kind {
            PageKind::Display => self.display_by_type.add(entry.client_type, 1),
            PageKind::Manage => self.manage_by_type.add(entry.client_type, 1),
        }
        *self
            .breakdown
            .entry((entry.scene, entry.page_kind, entry.client_type))
            .or_insert(0) += 1;
    }

    fn into_summary(self, plugin_name: String) -> PluginOpenSummary {
        let breakdown = self
            .breakdown
            .into_iter()
            .map(
                |((scene, page_kind, client_type), count)| PluginInstanceBreakdown {
                    scene,
                    page_kind,
                    client_type,
                    count,
                },
            )
            .collect();
        PluginOpenSummary {
            plugin_name,
            plugin_id: self.plugin_id,
            total: self.by_type.total(),
            desktop_running: self.display_by_type.desktop > 0,
            display_web_count: self.display_by_type.non_desktop_total(),
            manage_count: self.manage_by_type.total(),
            by_type: self.by_type,
            display_by_type: self.display_by_type,
            manage_by_type: self.manage_by_type,
            breakdown,
        }
    }
}

/// RAII connection handle that automatically decrements/removes a web instance when dropped.
pub struct InstanceGuard {
    registry: Arc<InstanceRegistry>,
    instance_key: String,
}

impl Drop for InstanceGuard {
    fn drop(&mut self) {
        self.registry.disconnect_web(&self.instance_key);
    }
}

/// Thread-safe unified active instance registry aggregating Desktop overlays and
/// WebSocket / SSE plugin connections by `plugin_name`/`plugin_id`, `scene`, [`PageKind`], and [`ClientType`].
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
    #[must_use]
    pub fn new() -> Self {
        let (version_tx, _) = watch::channel(0u64);
        Self {
            entries: Mutex::new(HashMap::new()),
            next_ephemeral_id: AtomicU64::new(1),
            version_tx,
        }
    }

    pub fn subscribe(&self) -> watch::Receiver<u64> {
        self.version_tx.subscribe()
    }

    fn lock_entries(&self) -> MutexGuard<'_, HashMap<String, InstanceEntry>> {
        self.entries.lock().expect("InstanceRegistry poisoned")
    }

    fn notify_changed(&self) {
        let next = self.version_tx.borrow().wrapping_add(1);
        self.version_tx.send_replace(next);
    }

    fn desktop_key(plugin_name: &str, locked_scene: Option<u32>) -> String {
        match locked_scene.filter(|&sid| sid > 0) {
            Some(sid) => format!("desktop:{plugin_name}@{sid}"),
            None => format!("desktop:{plugin_name}"),
        }
    }

    fn normalize_web_instance_key(&self, raw_instance_id: Option<&str>) -> String {
        if let Some(trimmed) = raw_instance_id.map(str::trim).filter(|s| {
            !s.is_empty() && s.len() <= MAX_INSTANCE_ID_LEN && !s.chars().any(char::is_control)
        }) {
            return format!("web:{trimmed}");
        }
        let seq = self.next_ephemeral_id.fetch_add(1, Ordering::Relaxed);
        format!("conn:{seq}")
    }

    /// Register or update a live `dambo-ui` Desktop overlay window (idempotent overwrite).
    pub fn register_desktop(&self, plugin_name: &str, plugin_id: &str, scene: u32) {
        self.register_desktop_locked(plugin_name, plugin_id, scene, None);
    }

    /// Register or update a live `dambo-ui` Desktop overlay window, optionally keyed by a locked Scene ID.
    pub fn register_desktop_locked(
        &self,
        plugin_name: &str,
        plugin_id: &str,
        scene: u32,
        locked_scene: Option<u32>,
    ) {
        let key = Self::desktop_key(plugin_name, locked_scene);
        let next = InstanceEntry {
            plugin_name: plugin_name.to_string(),
            plugin_id: plugin_id.to_string(),
            scene,
            page_kind: PageKind::Display,
            client_type: ClientType::Desktop,
            conn_count: 0,
            managed_desktop: true,
        };
        let changed = {
            let mut guard = self.lock_entries();
            if guard.get(&key) == Some(&next) {
                false
            } else {
                guard.insert(key, next);
                true
            }
        };
        if changed {
            self.notify_changed();
        }
    }

    /// Remove a `dambo-ui` Desktop overlay window upon close / `WindowEvent::Destroyed`.
    pub fn unregister_desktop(&self, plugin_name: &str) {
        self.unregister_desktop_locked(plugin_name, None);
    }

    /// Remove a `dambo-ui` Desktop overlay window, optionally keyed by a locked Scene ID.
    pub fn unregister_desktop_locked(&self, plugin_name: &str, locked_scene: Option<u32>) {
        let key = Self::desktop_key(plugin_name, locked_scene);
        let removed = self.lock_entries().remove(&key).is_some();
        if removed {
            self.notify_changed();
        }
    }

    /// Register an active WebSocket/SSE connection for a plugin display or manage page.
    ///
    /// Reconnections or parallel channels carrying the same `instance_id` overwrite metadata
    /// in-place and increment an internal connection refcount without duplicating the open count.
    /// Dropping the returned [`InstanceGuard`] decrements the refcount and removes the instance
    /// when its last transport connection closes.
    #[must_use]
    pub fn connect_web(
        self: &Arc<Self>,
        raw_instance_id: Option<&str>,
        plugin_name: &str,
        plugin_id: &str,
        scene: u32,
        page_kind: PageKind,
        client_type: ClientType,
    ) -> InstanceGuard {
        let instance_key = self.normalize_web_instance_key(raw_instance_id);
        let changed = {
            let mut guard = self.lock_entries();
            match guard.get_mut(&instance_key) {
                Some(entry) if !entry.managed_desktop => {
                    let meta_changed = entry.plugin_name != plugin_name
                        || entry.plugin_id != plugin_id
                        || entry.scene != scene
                        || entry.page_kind != page_kind
                        || entry.client_type != client_type;
                    entry.plugin_name = plugin_name.to_string();
                    entry.plugin_id = plugin_id.to_string();
                    entry.scene = scene;
                    entry.page_kind = page_kind;
                    entry.client_type = client_type;
                    entry.conn_count = entry.conn_count.saturating_add(1);
                    meta_changed
                }
                _ => {
                    guard.insert(
                        instance_key.clone(),
                        InstanceEntry {
                            plugin_name: plugin_name.to_string(),
                            plugin_id: plugin_id.to_string(),
                            scene,
                            page_kind,
                            client_type,
                            conn_count: 1,
                            managed_desktop: false,
                        },
                    );
                    true
                }
            }
        };
        if changed {
            self.notify_changed();
        }
        InstanceGuard {
            registry: Arc::clone(self),
            instance_key,
        }
    }

    fn disconnect_web(&self, instance_key: &str) {
        let removed = {
            let mut guard = self.lock_entries();
            match guard.get_mut(instance_key) {
                Some(entry) if !entry.managed_desktop => {
                    entry.conn_count = entry.conn_count.saturating_sub(1);
                    if entry.conn_count == 0 {
                        guard.remove(instance_key);
                        true
                    } else {
                        false
                    }
                }
                _ => false,
            }
        };
        if removed {
            self.notify_changed();
        }
    }

    /// Aggregate active `PageKind::Display` instances for real business Scenes (`scene > 0`),
    /// grouped as `scene_id -> plugin_name -> ClientTypeCounts`.
    ///
    /// Strictly excludes `scene == 0` fallback instances and `PageKind::Manage` (`/m`) pages.
    #[must_use]
    pub fn display_instances_by_scene(&self) -> BTreeMap<u32, BTreeMap<String, ClientTypeCounts>> {
        let guard = self.lock_entries();
        let mut by_scene: BTreeMap<u32, BTreeMap<String, ClientTypeCounts>> = BTreeMap::new();
        for entry in guard.values().filter(|e| {
            e.scene != crate::scene::DEFAULT_SCENE_ID && e.page_kind == PageKind::Display
        }) {
            by_scene
                .entry(entry.scene)
                .or_default()
                .entry(entry.plugin_name.clone())
                .or_default()
                .add(entry.client_type, 1);
        }
        by_scene
    }

    /// Build a deterministic aggregated snapshot of all currently open plugin instances.
    #[must_use]
    pub fn snapshot(&self) -> ActiveInstancesSnapshot {
        let guard = self.lock_entries();
        let mut total_by_type = ClientTypeCounts::default();
        let mut total_display_by_type = ClientTypeCounts::default();
        let mut total_manage_by_type = ClientTypeCounts::default();
        let mut grouped: BTreeMap<String, PluginAccumulator> = BTreeMap::new();

        for entry in guard.values() {
            total_by_type.add(entry.client_type, 1);
            match entry.page_kind {
                PageKind::Display => total_display_by_type.add(entry.client_type, 1),
                PageKind::Manage => total_manage_by_type.add(entry.client_type, 1),
            }
            grouped
                .entry(entry.plugin_name.clone())
                .or_insert_with(|| PluginAccumulator::new(entry.plugin_id.clone()))
                .record(entry);
        }

        let plugins = grouped
            .into_iter()
            .map(|(name, acc)| acc.into_summary(name))
            .collect();

        ActiveInstancesSnapshot {
            total: total_by_type.total(),
            desktop_count: total_display_by_type.desktop,
            display_web_count: total_display_by_type.non_desktop_total(),
            manage_count: total_manage_by_type.total(),
            by_type: total_by_type,
            display_by_type: total_display_by_type,
            manage_by_type: total_manage_by_type,
            plugins,
        }
    }

    /// Look up the aggregated open summary for a single plugin by `plugin_name`.
    #[must_use]
    pub fn summary_for_plugin(&self, plugin_name: &str) -> Option<PluginOpenSummary> {
        let guard = self.lock_entries();
        let mut acc: Option<PluginAccumulator> = None;
        for entry in guard.values().filter(|e| e.plugin_name == plugin_name) {
            acc.get_or_insert_with(|| PluginAccumulator::new(entry.plugin_id.clone()))
                .record(entry);
        }
        acc.map(|a| a.into_summary(plugin_name.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{Ipv4Addr, Ipv6Addr};

    #[test]
    fn test_classify_web_client_precedence() {
        let lo_v4 = Some(IpAddr::V4(Ipv4Addr::LOCALHOST));
        let lo_v6 = Some(IpAddr::V6(Ipv6Addr::LOCALHOST));
        let mapped = Some(IpAddr::V6(Ipv4Addr::LOCALHOST.to_ipv6_mapped()));
        let lan = Some(IpAddr::V4(Ipv4Addr::new(192, 168, 1, 88)));

        let cases = [
            (
                "Mozilla/5.0 LiveHime/4.52.0 OBS/30.0",
                true,
                lan,
                ClientType::Livehime,
            ),
            ("Mozilla/5.0 Chrome/120.0", true, lan, ClientType::Obs),
            ("Mozilla/5.0 OBS/30.2.3", false, lo_v4, ClientType::Obs),
            (
                "Mozilla/5.0 iPhone Mobile Safari",
                false,
                lan,
                ClientType::Lan,
            ),
            (
                "Mozilla/5.0 Chrome/120.0",
                false,
                lo_v4,
                ClientType::Browser,
            ),
            (
                "Mozilla/5.0 Chrome/120.0",
                false,
                lo_v6,
                ClientType::Browser,
            ),
            (
                "Mozilla/5.0 Chrome/120.0",
                false,
                mapped,
                ClientType::Browser,
            ),
        ];
        for (ua, obs, ip, expected) in cases {
            assert_eq!(classify_web_client(Some(ua), obs, ip), expected);
        }
    }

    #[test]
    fn test_desktop_and_web_display_manage_dedup_and_refcount_release() {
        let reg = Arc::new(InstanceRegistry::new());
        let rx = reg.subscribe();
        assert_eq!(*rx.borrow(), 0);

        let counts = |s: &ActiveInstancesSnapshot| {
            (
                s.total,
                s.desktop_count,
                s.display_web_count,
                s.manage_count,
            )
        };

        // Register Desktop overlay & update scene without double-counting
        reg.register_desktop("default", "default", 0);
        reg.register_desktop("default", "default", 2);
        let snap = reg.snapshot();
        assert_eq!(counts(&snap), (1, 1, 0, 0));
        assert!(snap.plugins[0].desktop_running);
        assert_eq!(snap.plugins[0].breakdown[0].scene, 2);
        assert_eq!(snap.plugins[0].breakdown[0].page_kind, PageKind::Display);

        // Overlapping reconnect with same instance_id counts as 1 display OBS client
        let g1 = reg.connect_web(
            Some("tab-1"),
            "default",
            "default",
            0,
            PageKind::Display,
            ClientType::Obs,
        );
        let g2 = reg.connect_web(
            Some("tab-1"),
            "default",
            "default",
            0,
            PageKind::Display,
            ClientType::Obs,
        );
        let g3 = reg.connect_web(
            Some("tab-manage-1"),
            "default",
            "default",
            1,
            PageKind::Manage,
            ClientType::Lan,
        );

        let snap = reg.snapshot();
        assert_eq!(counts(&snap), (3, 1, 1, 1));
        let p = &snap.plugins[0];
        assert!(p.desktop_running);
        assert_eq!(
            (
                p.display_web_count,
                p.manage_count,
                p.display_by_type.obs,
                p.manage_by_type.lan
            ),
            (1, 1, 1, 1)
        );

        // Dropping 1st overlapping connection keeps tab-1 alive; dropping 2nd releases cleanly
        drop(g1);
        assert_eq!(reg.snapshot().display_web_count, 1);

        drop(g2);
        assert_eq!(counts(&reg.snapshot()), (2, 1, 0, 1));

        // Unregister Desktop & drop LAN manage page -> back to 0
        reg.unregister_desktop("default");
        drop(g3);
        let snap = reg.snapshot();
        assert_eq!(counts(&snap), (0, 0, 0, 0));
        assert!(snap.plugins.is_empty());
        assert!(reg.summary_for_plugin("default").is_none());

        // Per-scene locked canvas desktop windows track independently without colliding
        reg.register_desktop_locked("canvas", "canvas", 1, Some(1));
        reg.register_desktop_locked("canvas", "canvas", 5, Some(5));
        let snap = reg.snapshot();
        assert_eq!(snap.desktop_count, 2);
        let canvas = reg.summary_for_plugin("canvas").unwrap();
        assert_eq!(canvas.by_type.desktop, 2);
        reg.unregister_desktop_locked("canvas", Some(1));
        assert_eq!(reg.snapshot().desktop_count, 1);
        reg.unregister_desktop_locked("canvas", Some(5));
        assert_eq!(reg.snapshot().desktop_count, 0);
    }
}
