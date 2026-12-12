pub mod active_plugins;
pub mod api;
pub(crate) mod assets;
pub mod auth;
pub(crate) mod collector;
pub mod config;
pub(crate) mod contract;
pub(crate) mod db;
pub(crate) mod event_engine;
pub(crate) mod hub;
pub mod model;
pub mod net;
pub mod plugin;
pub(crate) mod plugin_hub;
pub mod presence;
pub(crate) mod recorder;
pub mod scene;
pub mod server;
pub mod state;
#[cfg(test)]
pub(crate) mod test_util;

use crate::api::AdminSessionStore;
use crate::assets::{AssetQuotaConfig, AssetStore};
use crate::auth::{AuthManager, DANMAKU_MAX_CHARS, SendDanmakuError};
use crate::collector::{CollectorContext, CollectorManager, parse_room_input};
use crate::config::{Config, ConfigManager};
use crate::event_engine::EventEngine;
use crate::hub::StateHub;
use crate::model::{
    AuthState, ChannelBMessage, InitialUiState, RoomOptionsPayload, RoomStateSnapshot,
};
use crate::plugin::{PluginInfo, PluginRegistry};
use crate::presence::InstanceRegistry;
use crate::recorder::Recorder;
use crate::scene::{SceneRecord, SceneStore, append_scene_query_ref};
use crate::server::AppState;
use crate::state::{AppPersistedState, RoomHistoryEntry, StateStore};
use anyhow::{Context, Result, anyhow};
use pekv_web::{WebEventHub, WebStateStore};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, watch};
use tokio_util::sync::CancellationToken;

fn resolve_base_dir(cfg_path: &Path) -> PathBuf {
    let parent = cfg_path.parent().map_or_default(Path::to_path_buf);
    if parent.file_name().and_then(|s| s.to_str()) == Some("etc") {
        parent.parent().map_or_default(Path::to_path_buf)
    } else {
        parent
    }
}

fn resolve_path(base_dir: &Path, raw: &str) -> PathBuf {
    let p = Path::new(raw);
    if p.is_absolute() || base_dir.as_os_str().is_empty() {
        p.to_path_buf()
    } else {
        base_dir.join(p)
    }
}

fn resolve_bind_addr(host: &str, port: u16) -> SocketAddr {
    if host.eq_ignore_ascii_case("localhost") {
        return SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        return SocketAddr::new(ip, port);
    }
    if let Ok(mut addrs) = (host, port).to_socket_addrs()
        && let Some(addr) = addrs.next()
    {
        return addr;
    }
    SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)
}

/// Central orchestrator owning the `dambo` pipeline, read-only configuration, persisted runtime state, and lifecycle.
pub struct DamboRuntime {
    pub config_manager: ConfigManager,
    pub base_dir: PathBuf,
    pub html_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub rec_dir: PathBuf,
    pub log_dir: PathBuf,
    pub config: Arc<Config>,
    pub state_store: Arc<StateStore>,
    pub scene_store: Arc<SceneStore>,
    pub plugin_store: Arc<WebStateStore>,
    pub asset_store: Arc<AssetStore>,
    pub plugins: Arc<PluginRegistry>,
    pub plugin_hub: Arc<WebEventHub>,
    pub instances: Arc<InstanceRegistry>,
    pub admin_sessions: Arc<AdminSessionStore>,
    pub auth: Arc<AuthManager>,
    pub collector: Arc<CollectorManager>,
    pub recorder: Arc<Recorder>,
    pub hub: Arc<StateHub>,
    pub event_engine: Arc<EventEngine>,
    pub started_at: Instant,
    pub started_at_ms: u64,
    startup_auto_connect: Arc<AtomicBool>,
    loopback_accessible: Arc<AtomicBool>,
    last_danmaku_sent_at: Arc<Mutex<Option<Instant>>>,
    service_tasks: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    cancel: CancellationToken,
}

impl DamboRuntime {
    pub fn from_config_path<P: AsRef<Path>>(path: P) -> Result<Self> {
        let cfg_path = path.as_ref().to_path_buf();
        let manager = ConfigManager::new(&cfg_path);
        let cfg = if cfg_path.exists() {
            manager.load()?
        } else {
            log::warn!("Config {:?} not found, using defaults", cfg_path);
            Config::default()
        };

        let base_dir = resolve_base_dir(&cfg_path);

        Self::from_parts(manager, base_dir, cfg)
    }

    pub fn from_parts(
        config_manager: ConfigManager,
        base_dir: PathBuf,
        cfg: Config,
    ) -> Result<Self> {
        let db_path = resolve_path(&base_dir, &cfg.server.db_file);
        let html_dir = resolve_path(&base_dir, &cfg.server.html_dir);
        let assets_dir = resolve_path(&base_dir, &cfg.server.assets_dir);
        let rec_dir = resolve_path(&base_dir, &cfg.record.dir);
        let log_dir = resolve_path(&base_dir, &cfg.log.path);

        let db = db::open_database(&db_path)?;
        let state_store = Arc::new(StateStore::from_db(db.clone()));
        let scene_store = Arc::new(SceneStore::from_db(db.clone()));
        let saved_scene = state_store.active_scene();
        if saved_scene == scene::DEFAULT_SCENE_ID || !scene_store.contains(saved_scene) {
            let default_scene_id = scene_store
                .resolve_scene_ref("chat")
                .or_else(|| scene_store.list().into_iter().next())
                .map_or(scene::DEFAULT_SCENE_ID, |s| s.id);
            if saved_scene != default_scene_id {
                let _ = state_store.set_active_scene(default_scene_id);
            }
        }
        let startup_auto_connect = Arc::new(AtomicBool::new(
            state_store.current_room_id().is_some_and(|id| id > 0) || cfg.bilibili.room_id > 0,
        ));
        let effective_record_raw = state_store.record_raw().unwrap_or(cfg.record.record_raw);
        let plugin_store = db::open_plugin_store_from_db(db.clone())?;
        if let Ok(scope) = pekv::NameScope::parse("sys:persist:app_state")
            && let Ok(val) = serde_json::to_value(state_store.snapshot())
        {
            let _ = plugin_store
                .engine()
                .put(&pekv::CallerId::system(), scope, val);
        }
        let asset_store = Arc::new(AssetStore::new(
            assets_dir.clone(),
            AssetQuotaConfig {
                max_file_bytes: cfg.server.asset_max_file_bytes,
                max_plugin_bytes: cfg.server.asset_max_plugin_bytes,
                max_plugin_count: cfg.server.asset_max_plugin_count,
            },
        ));
        let plugins = Arc::new(PluginRegistry::new(html_dir.clone()));
        let plugin_hub = Arc::new(WebEventHub::new());
        let instances = Arc::new(InstanceRegistry::new());
        let admin_sessions = Arc::new(AdminSessionStore::new());
        let started_at = Instant::now();
        let started_at_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;

        let cancel = CancellationToken::new();
        let auth = Arc::new(AuthManager::from_db(db));
        let collector = Arc::new(CollectorManager::with_cancel(cancel.child_token()));
        let recorder = Arc::new(Recorder::new(
            cfg.record.enabled,
            effective_record_raw,
            rec_dir.clone(),
            cfg.record.filename_pattern.clone(),
        ));
        let hub = Arc::new(StateHub::new(&cfg.feed));
        let event_engine = Arc::new(EventEngine::new(&cfg.event));
        let initial_bind_addr = resolve_bind_addr(&cfg.server.host, cfg.server.port);
        let loopback_accessible = Arc::new(AtomicBool::new(
            initial_bind_addr.ip().is_loopback() || initial_bind_addr.ip().is_unspecified(),
        ));

        Ok(Self {
            config_manager,
            base_dir,
            html_dir,
            assets_dir,
            rec_dir,
            log_dir,
            config: Arc::new(cfg),
            state_store,
            scene_store,
            plugin_store,
            asset_store,
            plugins,
            plugin_hub,
            instances,
            admin_sessions,
            auth,
            collector,
            recorder,
            hub,
            event_engine,
            started_at,
            started_at_ms,
            startup_auto_connect,
            loopback_accessible,
            last_danmaku_sent_at: Arc::new(Mutex::new(None)),
            service_tasks: Mutex::new(Vec::new()),
            cancel,
        })
    }

    /// Returns whether local loopback access (`localhost` / `127.0.0.1` / `[::1]`) is bound for HTTP/WS services.
    pub fn is_loopback_accessible(&self) -> bool {
        self.loopback_accessible.load(Ordering::Acquire)
    }

    /// Resolve the preferred local loopback authority host (`"localhost"`, `"127.0.0.1"`, or `"[::1]"`)
    /// when a primary or companion loopback listener is available.
    pub fn local_loopback_host(&self) -> Option<&'static str> {
        let trimmed = self.config.server.host.trim();
        match trimmed {
            "::" | "[::]" | "::1" | "[::1]" => Some("[::1]"),
            "" | "0.0.0.0" => Some("localhost"),
            "127.0.0.1" => Some("127.0.0.1"),
            s if s.eq_ignore_ascii_case("localhost") => Some("localhost"),
            s if self.is_loopback_accessible() => {
                let is_v6 = s
                    .trim_start_matches('[')
                    .trim_end_matches(']')
                    .parse::<IpAddr>()
                    .is_ok_and(|ip| ip.is_ipv6());
                Some(if is_v6 { "[::1]" } else { "127.0.0.1" })
            }
            _ => None,
        }
    }

    /// Build the canonical view URL (`http://{host}:{port}/{plugin}/[?scene=<slug_or_id>]`) for a plugin.
    pub fn plugin_url_for_scene(&self, name: &str, scene_id: u32) -> String {
        let host = server::format_url_host(server::connect_host(&self.config.server.host));
        let base = format!("http://{}:{}/{}/", host, self.config.server.port, name);
        let url_key = self.scene_store.url_key_for_id(scene_id);
        append_scene_query_ref(&base, url_key.as_deref())
    }

    pub fn local_http_origin(&self) -> String {
        if let Some(host) = self.local_loopback_host() {
            return format!("http://{}:{}", host, self.config.server.port);
        }
        let host = server::format_url_host(server::connect_host(&self.config.server.host));
        format!("http://{}:{}", host, self.config.server.port)
    }

    /// Build the canonical management URL (`http://{host}:{port}/{plugin}/m[?scene=<slug_or_id>]`) for a plugin,
    /// preferring a local loopback host when accessible so local admin cookies auto-mint.
    pub fn plugin_manage_url_for_scene(&self, name: &str, scene_id: u32) -> String {
        let base = format!("{}/{}/m", self.local_http_origin(), name);
        let url_key = self.scene_store.url_key_for_id(scene_id);
        append_scene_query_ref(&base, url_key.as_deref())
    }

    /// Compute the authoritative global Active **external** plugins snapshot (Single Source of Truth).
    pub fn active_plugins_snapshot(&self) -> crate::active_plugins::GlobalActivePluginsSnapshot {
        crate::active_plugins::compute_global_active_plugins(
            self.active_scene(),
            &self.scene_store,
            &self.plugins,
            &self.instances,
        )
    }

    /// Compute the authoritative Active **external** plugins summary for one business Scene (`slug` or numeric ID).
    pub fn active_plugins_for_scene(
        &self,
        scene_ref: &str,
    ) -> Option<crate::active_plugins::SceneActiveSummaryDto> {
        crate::active_plugins::compute_scene_active_plugins(
            scene_ref,
            self.active_scene(),
            &self.scene_store,
            &self.plugins,
            &self.instances,
        )
    }

    /// Build the direct URL to the standalone Scene Management page (`http://{host}:{port}/admin/scenes`).
    pub fn scenes_url(&self) -> String {
        format!("{}/admin/scenes", self.local_http_origin())
    }

    /// Build the direct URL to manage a specific business Scene (`http://{host}:{port}/canvas/m?scene={slug_or_id}`).
    /// Falls back to `/canvas/m` if `scene_id == 0`.
    pub fn scene_detail_url(&self, scene_id: u32) -> String {
        self.plugin_manage_url_for_scene("canvas", scene_id)
    }

    /// Build the direct URL to create a new Scene inside `/canvas/m` (`http://{host}:{port}/canvas/m?action=new`).
    pub fn scene_new_url(&self) -> String {
        format!("{}/canvas/m?action=new", self.local_http_origin())
    }

    /// Build the unified control-panel URL (`http://{host}:{port}/` or `/admin/<module>`),
    /// preferring a local loopback host when accessible so local admin cookies auto-mint.
    pub fn admin_url(&self, view: Option<&str>) -> String {
        let origin = self.local_http_origin();
        match view.map(str::trim) {
            Some("plugins") => format!("{}/admin/plugins", origin),
            Some("scene" | "scenes") => self.scenes_url(),
            Some("acl") => format!("{}/admin/acl", origin),
            Some("data") => format!("{}/admin/data", origin),
            _ => format!("{}/", origin),
        }
    }

    /// Inspect an error chain to extract the occupied address when binding failed with `AddrInUse`.
    pub fn is_port_in_use_error(err: &anyhow::Error) -> Option<SocketAddr> {
        err.chain().find_map(|cause| {
            cause
                .downcast_ref::<server::ServerBindError>()
                .filter(|bind_err| bind_err.kind == std::io::ErrorKind::AddrInUse)
                .map(|bind_err| bind_err.addr)
        })
    }

    /// Returns whether sidecar `*_raw.jsonl` packet capture is currently enabled.
    pub fn is_record_raw_enabled(&self) -> bool {
        self.recorder.is_record_raw_enabled()
    }

    /// Update and atomically persist the runtime `record_raw` toggle into `redb`.
    pub fn set_record_raw(&self, enabled: bool) -> Result<()> {
        set_record_raw_with(&self.recorder, &self.state_store, enabled)
    }

    /// Per-process in-memory override for `[record].record_raw` (e.g. CLI `--record-raw`).
    pub fn set_record_raw_override(&self, enabled: bool) {
        self.recorder.set_record_raw(enabled);
    }

    /// Start isomorphic dispatcher, `EventEngine` loop, Axum HTTP/WS server,
    /// and auto-connect persisted or fallback `room_id`.
    pub async fn start(&self) -> Result<()> {
        self.start_with_room_override(None).await
    }

    fn spawn_event_dispatcher(&self) -> tokio::task::JoinHandle<()> {
        let mut raw_rx = self.collector.subscribe();
        let recorder = self.recorder.clone();
        let hub = self.hub.clone();
        let event_engine = self.event_engine.clone();
        let state_store = self.state_store.clone();
        let pekv_engine = self.plugin_store.engine().clone();
        let tap_cancel = self.cancel.child_token();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = tap_cancel.cancelled() => break,
                    recv = raw_rx.recv() => match recv {
                        Ok(packet) => {
                            let crate::collector::CollectorPacket {
                                event: ev,
                                contribution,
                                relation_tail,
                            } = packet;
                            if ev.kind == "combo_end" {
                                event_engine.enqueue(ev);
                                continue;
                            }

                            let standard_ev = ev.sanitized_for_standard_stream();

                            if (recorder.is_enabled() || recorder.is_record_raw_enabled())
                                && let Err(e) = recorder.record_sanitized_event(standard_ev.clone())
                            {
                                log::error!("Recorder write failed: {}", e);
                            }

                            if ev.kind == "room_info" {
                                let connected = hub.room_state().connected;
                                let snap = crate::model::room_info_snapshot_from_event(
                                    &ev,
                                    ev.room_id,
                                    &ev.room_uname,
                                );
                                if let Err(e) = state_store.record_room_info(&snap) {
                                    log::warn!("Failed to persist room_info into StateStore: {}", e);
                                }
                                hub.set_room_info(snap, connected);
                                if let Ok(scope) = pekv::NameScope::parse("sys:room:status")
                                    && let Ok(val) = serde_json::to_value(hub.room_state())
                                {
                                    let _ = pekv_engine.put(&pekv::CallerId::system(), scope, val);
                                }
                                event_engine.emit_room_info(standard_ev);
                                continue;
                            }

                            if ev.kind == "room_change"
                                && ev.room_id > 0
                                && let Some(ref title) = ev.title
                                && let Err(e) = state_store.record_room_visit(
                                    ev.room_id,
                                    &ev.room_uname,
                                    title,
                                )
                            {
                                log::warn!(
                                    "Failed to persist room_change metadata into StateStore: {}",
                                    e
                                );
                            }

                            // Channel A (/ws) retains full `face` for OBS visual rendering;
                            // Channel B (/ws/ev) receives paid-only `face` sanitized events.
                            hub.push_event_with_meta(&ev, contribution, relation_tail);
                            event_engine.enqueue(standard_ev);
                        }
                        Err(broadcast::error::RecvError::Lagged(n)) => {
                            log::warn!("Dispatcher lagged by {} collector events", n);
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    },
                }
            }
        })
    }

    /// Start runtime services with an optional CLI room override taking precedence over persisted state.
    pub async fn start_with_room_override(&self, room_override: Option<&str>) -> Result<()> {
        // Bind HTTP/WS listeners synchronously first so port conflicts fail fast before spawning
        // background tasks, watchers, or connecting to Bilibili.
        let addr = resolve_bind_addr(&self.config.server.host, self.config.server.port);
        let bound_server = server::bind_server(
            &self.config.server.host,
            addr,
            Some(&self.loopback_accessible),
        )
        .await?;

        // 1. Isomorphic dispatcher: Collector -> Recorder + StateHub (/ws) + EventEngine (/ws/ev)
        let dispatch_handle = self.spawn_event_dispatcher();

        // 2. Event Engine loop
        let event_runner = self.event_engine.clone();
        let event_cancel = self.cancel.child_token();
        let engine_handle = tokio::spawn(async move {
            event_runner.run(event_cancel).await;
        });

        // 3. Plugin hot watcher, storage DB, SSE hub & Axum HTTP/WS server
        if let Err(e) = self.plugins.start_watching(self.cancel.child_token()) {
            log::warn!("Plugin directory watcher disabled: {}", e);
        }
        crate::plugin::sync_declared_topics_for_plugins(&self.plugin_store, &self.plugins.list())
            .await;
        crate::plugin_hub::spawn_registry_watcher(
            Arc::clone(&self.plugin_hub),
            self.plugins.clone(),
            self.plugin_store.clone(),
            self.cancel.child_token(),
        );
        crate::plugin_hub::spawn_instances_watcher(
            Arc::clone(&self.plugin_hub),
            Arc::clone(&self.instances),
            self.cancel.child_token(),
        );
        crate::plugin_hub::spawn_active_plugins_watcher(
            Arc::clone(&self.plugin_hub),
            Arc::clone(&self.scene_store),
            self.plugins.clone(),
            Arc::clone(&self.instances),
            Arc::clone(&self.state_store),
            self.cancel.child_token(),
        );

        let app_state = Arc::new(AppState {
            config: self.config.clone(),
            plugins: self.plugins.clone(),
            plugin_store: self.plugin_store.clone(),
            asset_store: self.asset_store.clone(),
            plugin_hub: self.plugin_hub.clone(),
            instances: self.instances.clone(),
            admin_sessions: self.admin_sessions.clone(),
            hub: self.hub.clone(),
            event_tx: self.event_engine.sender(),
            recorder: Some(self.recorder.clone()),
            auth: Some(self.auth.clone()),
            collector: Some(self.collector.clone()),
            event_engine: Some(self.event_engine.clone()),
            state_store: Some(self.state_store.clone()),
            scene_store: Some(self.scene_store.clone()),
            last_danmaku_sent_at: self.last_danmaku_sent_at.clone(),
            started_at: self.started_at,
            started_at_ms: self.started_at_ms,
            html_dir: self.html_dir.clone(),
            cancel: self.cancel.child_token(),
        });
        let srv_cancel = self.cancel.child_token();
        let server_handle = tokio::spawn(async move {
            if let Err(e) = server::serve_bound(app_state, bound_server, srv_cancel).await {
                log::error!("Server stopped with error: {}", e);
            }
        });

        let lease_handle = self
            .plugin_store
            .engine()
            .spawn_lease_reaper(Duration::from_millis(250), self.cancel.child_token());

        if let Ok(mut tasks) = self.service_tasks.lock() {
            tasks.extend([dispatch_handle, engine_handle, server_handle, lease_handle]);
        }

        // 4. Auto-connect: CLI override > persisted current_room_id > static config.bilibili.room_id
        let connect_result = if let Some(raw) = room_override {
            self.switch_room(raw)
                .await
                .inspect(|room_id| log::info!("🎯 CLI room override connected: {}", room_id))
                .map(|_| ())
        } else if let Some(saved_room) = self.state_store.current_room_id().filter(|&id| id > 0) {
            self.connect_room_internal(saved_room, false).await
        } else if self.config.bilibili.room_id > 0 {
            self.connect_room_internal(self.config.bilibili.room_id, false)
                .await
        } else {
            Ok(())
        };
        self.startup_auto_connect.store(false, Ordering::Release);
        connect_result?;

        Ok(())
    }

    pub async fn switch_room(&self, input: &str) -> Result<u64> {
        let room_id = parse_room_input(input)
            .ok_or_else(|| anyhow!("无法解析房间号或直播间链接: '{}'", input))?;
        self.connect_room_internal(room_id, true).await?;
        Ok(room_id)
    }

    async fn connect_room_internal(&self, room_id: u64, persist: bool) -> Result<()> {
        let ctx = CollectorContext {
            auth: self.auth.clone(),
            hub: self.hub.clone(),
            recorder: self.recorder.clone(),
            event_engine: self.event_engine.clone(),
            avatar_cache_size: self.config.bilibili.avatar_cache_size,
        };
        connect_room_with(&self.collector, &self.state_store, ctx, room_id, persist).await
    }

    pub async fn disconnect_room(&self) -> Result<()> {
        self.startup_auto_connect.store(false, Ordering::Release);
        disconnect_room_with(
            &self.collector,
            &self.hub,
            &self.recorder,
            &self.event_engine,
            &self.state_store,
        )
        .await
    }

    /// Validate logged-in session and live room connection, enforce cooldown, and send a danmaku message.
    pub async fn send_danmaku(&self, msg: &str) -> std::result::Result<(), SendDanmakuError> {
        send_danmaku_with(&self.hub, &self.auth, &self.last_danmaku_sent_at, msg).await
    }

    pub fn list_plugins(&self) -> Vec<PluginInfo> {
        self.plugins.list()
    }

    pub fn plugins_rx(&self) -> watch::Receiver<Vec<PluginInfo>> {
        self.plugins.subscribe()
    }

    pub fn scenes_rx(&self) -> watch::Receiver<Vec<SceneRecord>> {
        self.scene_store.subscribe()
    }

    /// Returns the currently active business Scene ID (`0` = none selected), falling back to `0` if deleted.
    pub fn active_scene(&self) -> u32 {
        self.scene_store
            .resolve_effective_read_scene(Some(self.state_store.active_scene()))
    }

    /// Validate, persist, and broadcast a global active Scene change (`0` clears active selection).
    pub fn set_active_scene(&self, scene_id: u32) -> Result<u32> {
        if scene_id != scene::DEFAULT_SCENE_ID && !self.scene_store.contains(scene_id) {
            return Err(anyhow!("Scene #{} not found", scene_id));
        }
        self.state_store.set_active_scene(scene_id)?;
        let slug = self.scene_store.slug_for_id(scene_id);
        crate::plugin_hub::publish_active_scene_changed(
            &self.plugin_hub,
            &self.plugins,
            scene_id,
            slug.as_deref(),
        );
        Ok(scene_id)
    }

    pub fn set_locale(&self, locale: Option<String>) -> Result<AppPersistedState> {
        let state = self.state_store.set_locale(locale)?;
        let effective = state.locale.as_deref().unwrap_or("zh-CN");
        crate::plugin_hub::publish_locale_changed(&self.plugin_hub, &self.plugins, effective);
        Ok(state)
    }

    pub fn remove_history_room(&self, room_id: u64) -> Result<Vec<RoomHistoryEntry>> {
        self.state_store.remove_history_room(room_id)
    }

    pub async fn fetch_room_options(&self) -> RoomOptionsPayload {
        fetch_room_options_with(Some(&self.auth), &self.state_store).await
    }

    /// Build LAN discovery URLs & SVG/terminal QR codes for the configured server and requested path.
    pub fn lan_urls(&self, path: Option<&str>) -> crate::net::LanUrlsPayload {
        crate::net::build_lan_urls(&self.config.server, path, true)
    }

    pub fn initial_ui_state(&self) -> InitialUiState {
        let persisted = self.state_store.snapshot();
        let room_state = self.hub.room_state();
        let connecting = !room_state.connected
            && (room_state.room_id > 0 || self.startup_auto_connect.load(Ordering::Acquire));
        InitialUiState {
            room_state,
            auth_state: self.auth.current_state(),
            server_host: self.config.server.host.clone(),
            server_port: self.config.server.port,
            security_mode: self.config.server.security_mode,
            history_rooms: persisted.room_history,
            record_raw: self.is_record_raw_enabled(),
            connecting,
            active_scene: self.active_scene(),
        }
    }

    pub fn room_state_rx(&self) -> watch::Receiver<RoomStateSnapshot> {
        self.hub.subscribe_room_state()
    }

    pub fn auth_state_rx(&self) -> watch::Receiver<AuthState> {
        self.auth.subscribe()
    }

    pub fn state_rx(&self) -> watch::Receiver<AppPersistedState> {
        self.state_store.subscribe()
    }

    pub fn subscribe_event(&self) -> broadcast::Receiver<ChannelBMessage> {
        self.event_engine.subscribe()
    }

    pub fn shutdown(&self) {
        self.cancel.cancel();
        self.collector.shutdown();
        if let Err(e) = self.recorder.finish_session() {
            log::warn!("Failed to finish recorder session during shutdown: {}", e);
        }
    }

    /// Cancel all runtime tasks and wait briefly for background loops to exit cleanly.
    pub async fn shutdown_and_wait(&self) {
        self.shutdown();
        let tasks = self
            .service_tasks
            .lock()
            .map(|mut g| std::mem::take(&mut *g))
            .unwrap_or_default();
        for handle in tasks {
            let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
        }
        self.collector.shutdown_and_wait().await;
    }
}

pub(crate) async fn connect_room_with(
    collector: &CollectorManager,
    state_store: &StateStore,
    ctx: CollectorContext,
    room_id: u64,
    persist: bool,
) -> Result<()> {
    if persist {
        state_store
            .set_current_room(Some(room_id))
            .context("Failed to persist room switch")?;
    }

    ctx.event_engine.set_room(room_id, String::new());
    collector.connect_room(room_id, ctx).await;
    Ok(())
}

pub(crate) async fn disconnect_room_with(
    collector: &CollectorManager,
    hub: &Arc<StateHub>,
    recorder: &Recorder,
    event_engine: &EventEngine,
    state_store: &StateStore,
) -> Result<()> {
    collector.disconnect(hub.clone()).await;
    event_engine.set_room(0, String::new());
    recorder.finish_session()?;
    state_store.set_current_room(None)?;
    Ok(())
}

pub(crate) async fn fetch_room_options_with(
    auth: Option<&AuthManager>,
    state_store: &StateStore,
) -> RoomOptionsPayload {
    let (my_room, following_live) = if let Some(auth) = auth {
        if auth.current_session().is_some() {
            let auth_state = auth.current_state();
            if auth_state.uname.trim().is_empty() || auth_state.uname.starts_with("UID:") {
                let _ = auth.validate_session().await;
            }
        }
        let (my_room, following_live) =
            tokio::join!(auth.fetch_my_room(), auth.fetch_following_live());
        (my_room.ok().flatten(), following_live.unwrap_or_default())
    } else {
        (None, Vec::new())
    };
    RoomOptionsPayload {
        my_room,
        following_live,
        history_rooms: state_store.room_history(),
    }
}

pub(crate) fn set_record_raw_with(
    recorder: &Recorder,
    state_store: &StateStore,
    enabled: bool,
) -> Result<()> {
    recorder.set_record_raw(enabled);
    state_store.set_record_raw(Some(enabled))?;
    Ok(())
}

/// Shared danmaku validation, cooldown enforcement, and upstream dispatch used by both
/// Tauri/CLI runtime callers and HTTP `POST /api/v1/system/danmaku`.
pub(crate) async fn send_danmaku_with(
    hub: &StateHub,
    auth: &AuthManager,
    last_sent: &Mutex<Option<Instant>>,
    msg: &str,
) -> std::result::Result<(), SendDanmakuError> {
    let room = hub.room_state();
    if !room.connected || room.room_id == 0 {
        return Err(SendDanmakuError::NotConnected);
    }
    if !auth.current_state().is_login || auth.current_session().is_none() {
        return Err(SendDanmakuError::NotLoggedIn);
    }

    let trimmed = msg.trim();
    if trimmed.is_empty() {
        return Err(SendDanmakuError::EmptyMessage);
    }
    if trimmed.chars().count() > DANMAKU_MAX_CHARS {
        return Err(SendDanmakuError::MessageTooLong {
            max: DANMAKU_MAX_CHARS,
        });
    }

    if let Ok(guard) = last_sent.lock()
        && let Some(prev) = *guard
        && prev.elapsed() < Duration::from_millis(1000)
    {
        return Err(SendDanmakuError::RateLimited("cooldown".to_string()));
    }

    auth.send_danmaku(room.room_id, trimmed).await?;
    if let Ok(mut guard) = last_sent.lock() {
        *guard = Some(Instant::now());
    }
    Ok(())
}

#[cfg(test)]
mod tests;
