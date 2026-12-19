pub mod active_plugins;
pub mod api;
pub(crate) mod assets;
pub mod auth;
pub(crate) mod collector;
pub mod config;
pub(crate) mod contract;
pub(crate) mod db;
pub(crate) mod db_init;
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
pub mod session_store;
pub mod state;
#[cfg(test)]
pub(crate) mod test_util;

use crate::{
    api::AdminSessionStore,
    assets::{AssetQuotaConfig, AssetStore},
    auth::{AuthManager, DANMAKU_MAX_CHARS, SendDanmakuError},
    collector::{CollectorContext, CollectorManager, CollectorPacket, parse_room_input},
    config::{Config, ConfigManager},
    event_engine::EventEngine,
    hub::StateHub,
    model::{
        AuthState, ChannelBMessage, InitialUiState, RoomOptionsPayload, RoomStateSnapshot,
        now_unix_ms,
    },
    plugin::{PluginInfo, PluginRegistry},
    presence::InstanceRegistry,
    recorder::Recorder,
    scene::{SceneRecord, SceneStore, append_scene_query_ref},
    server::AppState,
    session_store::SessionEventStore,
    state::{AppPersistedState, RoomHistoryEntry, StateStore},
};
use anyhow::{Context, Result, anyhow};
use pekv_web::{WebEventHub, WebStateStore};
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::{broadcast, watch};
use tokio_util::sync::CancellationToken;

fn resolve_base_dir(p: &Path) -> PathBuf {
    let dir = p.parent().map_or_default(Path::to_path_buf);
    if dir.file_name().and_then(|s| s.to_str()) == Some("etc") {
        dir.parent().map_or_default(Path::to_path_buf)
    } else {
        dir
    }
}
fn resolve_path(base: &Path, raw: &str) -> PathBuf {
    let p = Path::new(raw);
    if p.is_absolute() || base.as_os_str().is_empty() {
        p.to_path_buf()
    } else {
        base.join(p)
    }
}
fn resolve_bind_addr(host: &str, port: u16) -> SocketAddr {
    let lo = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port);
    if host.eq_ignore_ascii_case("localhost") {
        return lo;
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        return SocketAddr::new(ip, port);
    }
    (host, port)
        .to_socket_addrs()
        .ok()
        .and_then(|mut a| a.next())
        .unwrap_or(lo)
}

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
    pub session_store: Arc<SessionEventStore>,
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
        let p = path.as_ref().to_path_buf();
        let mgr = ConfigManager::new(&p);
        let cfg = if p.exists() {
            mgr.load()?
        } else {
            log::warn!("Config {p:?} not found, using defaults");
            Config::default()
        };
        Self::from_parts(mgr, resolve_base_dir(&p), cfg)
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
        let sessions_dir = db_path
            .parent()
            .unwrap_or(base_dir.as_path())
            .join("sessions");
        let state_store = Arc::new(StateStore::from_db(db.clone()));
        let scene_store = Arc::new(SceneStore::from_db(db.clone()));
        let session_store = Arc::new(SessionEventStore::new(db.clone(), sessions_dir)?);
        let saved = state_store.active_scene();
        if saved == scene::DEFAULT_SCENE_ID || !scene_store.contains(saved) {
            let def = scene_store
                .resolve_scene_ref("host")
                .or_else(|| scene_store.list().into_iter().next())
                .map_or(scene::DEFAULT_SCENE_ID, |s| s.id);
            if saved != def {
                let _ = state_store.set_active_scene(def);
            }
        }
        let auto =
            state_store.current_room_id().is_some_and(|id| id > 0) || cfg.bilibili.room_id > 0;
        let rec_raw = state_store.record_raw().unwrap_or(cfg.record.record_raw);
        let plugin_store = db::open_plugin_store_from_db(db.clone())?;
        let quota = AssetQuotaConfig {
            max_file_bytes: cfg.server.asset_max_file_bytes,
            max_plugin_bytes: cfg.server.asset_max_plugin_bytes,
            max_plugin_count: cfg.server.asset_max_plugin_count,
        };
        let cancel = CancellationToken::new();
        let ip = resolve_bind_addr(&cfg.server.host, cfg.server.port).ip();
        let lo = ip.is_loopback() || ip.is_unspecified();
        let rec = Recorder::new(
            cfg.record.enabled,
            rec_raw,
            rec_dir.clone(),
            cfg.record.filename_pattern.clone(),
        );
        Ok(Self {
            config_manager,
            base_dir,
            html_dir: html_dir.clone(),
            assets_dir: assets_dir.clone(),
            rec_dir,
            log_dir,
            state_store,
            scene_store,
            session_store,
            plugin_store,
            asset_store: Arc::new(AssetStore::new(assets_dir, quota)),
            plugins: Arc::new(PluginRegistry::new(html_dir)),
            plugin_hub: Arc::new(WebEventHub::new()),
            instances: Arc::new(InstanceRegistry::new()),
            admin_sessions: Arc::new(AdminSessionStore::new()),
            auth: Arc::new(AuthManager::from_db(db)),
            collector: Arc::new(CollectorManager::with_cancel(cancel.child_token())),
            recorder: Arc::new(rec),
            hub: Arc::new(StateHub::new(&cfg.feed)),
            event_engine: Arc::new(EventEngine::new(&cfg.event)),
            config: Arc::new(cfg),
            started_at: Instant::now(),
            started_at_ms: now_unix_ms(),
            startup_auto_connect: Arc::new(AtomicBool::new(auto)),
            loopback_accessible: Arc::new(AtomicBool::new(lo)),
            last_danmaku_sent_at: Arc::new(Mutex::new(None)),
            service_tasks: Mutex::new(Vec::new()),
            cancel,
        })
    }

    pub(crate) fn build_app_state(&self) -> Arc<AppState> {
        Arc::new(AppState {
            config: self.config.clone(),
            plugins: self.plugins.clone(),
            plugin_store: self.plugin_store.clone(),
            asset_store: self.asset_store.clone(),
            plugin_hub: self.plugin_hub.clone(),
            instances: self.instances.clone(),
            admin_sessions: self.admin_sessions.clone(),
            hub: self.hub.clone(),
            recorder: self.recorder.clone(),
            auth: self.auth.clone(),
            collector: self.collector.clone(),
            event_engine: self.event_engine.clone(),
            state_store: self.state_store.clone(),
            scene_store: self.scene_store.clone(),
            session_store: self.session_store.clone(),
            last_danmaku_sent_at: self.last_danmaku_sent_at.clone(),
            started_at: self.started_at,
            started_at_ms: self.started_at_ms,
            html_dir: self.html_dir.clone(),
            cancel: self.cancel.child_token(),
        })
    }

    pub fn is_loopback_accessible(&self) -> bool {
        self.loopback_accessible.load(Ordering::Acquire)
    }
    pub fn local_loopback_host(&self) -> Option<&'static str> {
        match self.config.server.host.trim() {
            "::" | "[::]" | "::1" | "[::1]" => Some("[::1]"),
            "" | "0.0.0.0" => Some("localhost"),
            "127.0.0.1" => Some("127.0.0.1"),
            s if s.eq_ignore_ascii_case("localhost") => Some("localhost"),
            s if self.is_loopback_accessible() => {
                let v6 = s
                    .trim_matches(['[', ']'])
                    .parse::<IpAddr>()
                    .is_ok_and(|ip| ip.is_ipv6());
                Some(if v6 { "[::1]" } else { "127.0.0.1" })
            }
            _ => None,
        }
    }
    pub fn local_http_origin(&self) -> String {
        let host = self.local_loopback_host().map_or_else(
            || server::format_url_host(server::connect_host(&self.config.server.host)),
            str::to_string,
        );
        format!("http://{host}:{}", self.config.server.port)
    }
    pub fn plugin_url_for_scene(&self, name: &str, scene_id: u32) -> String {
        let host = server::format_url_host(server::connect_host(&self.config.server.host));
        let base = format!("http://{host}:{}/{name}/", self.config.server.port);
        append_scene_query_ref(&base, self.scene_store.url_key_for_id(scene_id).as_deref())
    }
    pub fn plugin_manage_url_for_scene(&self, name: &str, scene_id: u32) -> String {
        let base = format!("{}/{name}/m", self.local_http_origin());
        append_scene_query_ref(&base, self.scene_store.url_key_for_id(scene_id).as_deref())
    }
    pub fn active_plugins_snapshot(&self) -> active_plugins::GlobalActivePluginsSnapshot {
        let sid = self.active_scene();
        active_plugins::compute_global_active_plugins(
            sid,
            &self.scene_store,
            &self.plugins,
            &self.instances,
        )
    }
    pub fn active_plugins_for_scene(
        &self,
        sref: &str,
    ) -> Option<active_plugins::SceneActiveSummaryDto> {
        let sid = self.active_scene();
        active_plugins::compute_scene_active_plugins(
            sref,
            sid,
            &self.scene_store,
            &self.plugins,
            &self.instances,
        )
    }
    pub fn scenes_url(&self) -> String {
        format!("{}/admin/scenes", self.local_http_origin())
    }
    pub fn scene_detail_url(&self, scene_id: u32) -> String {
        self.plugin_manage_url_for_scene("canvas", scene_id)
    }
    pub fn admin_url(&self, view: Option<&str>) -> String {
        let suf = match view.map(str::trim) {
            Some("plugins") => "/admin/plugins",
            Some("scene" | "scenes") => "/admin/scenes",
            Some("acl") => "/admin/acl",
            Some("data") => "/admin/data",
            _ => "/",
        };
        format!("{}{suf}", self.local_http_origin())
    }
    pub fn is_port_in_use_error(err: &anyhow::Error) -> Option<SocketAddr> {
        err.chain().find_map(|c| {
            let e = c.downcast_ref::<server::ServerBindError>()?;
            (e.kind == std::io::ErrorKind::AddrInUse).then_some(e.addr)
        })
    }
    pub fn is_record_raw_enabled(&self) -> bool {
        self.recorder.is_record_raw_enabled()
    }
    pub fn set_record_raw(&self, enabled: bool) -> Result<()> {
        self.recorder.set_record_raw(enabled);
        self.state_store.set_record_raw(Some(enabled))?;
        Ok(())
    }
    pub fn set_record_raw_override(&self, enabled: bool) {
        self.recorder.set_record_raw(enabled);
    }
    pub async fn start(&self) -> Result<()> {
        self.start_with_room_override(None).await
    }

    fn is_self_enter_event(ev: &crate::model::RawBiliEvent, self_mid: u64) -> bool {
        self_mid > 0 && ev.uid == self_mid && matches!(ev.kind.as_str(), "enter" | "guard_enter")
    }

    fn spawn_event_dispatcher(&self) -> tokio::task::JoinHandle<()> {
        let mut rx = self.collector.subscribe();
        let (rec, hub, ee, ss, sess, auth, cancel) = (
            self.recorder.clone(),
            self.hub.clone(),
            self.event_engine.clone(),
            self.state_store.clone(),
            self.session_store.clone(),
            self.auth.clone(),
            self.cancel.child_token(),
        );
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    recv = rx.recv() => match recv {
                        Ok(CollectorPacket { event: ev, contribution, relation_tail, medal_colors }) => {
                            if ev.kind == "combo_end" {
                                ee.enqueue(ev);
                                continue;
                            }
                            let std_ev = ev.sanitized_for_standard_stream();
                            if (rec.is_enabled() || rec.is_record_raw_enabled())
                                && let Err(e) = rec.record_sanitized_event(std_ev.clone())
                            {
                                log::error!("Recorder write failed: {e}");
                            }
                            if ev.kind == "room_info" {
                                let conn = hub.room_state().connected;
                                let snap = ev.to_room_info(ev.room_id, &ev.room_uname);
                                let room_name = if !snap.title.trim().is_empty() {
                                    snap.title.as_str()
                                } else {
                                    snap.uname.as_str()
                                };
                                sess.update_room_meta(snap.room_id, snap.uid, room_name);
                                if snap.live_status == 1
                                    && let Some(start_sec) = snap.start_time.filter(|&t| t > 0)
                                    && let Err(e) = sess.sync_live_start(snap.room_id, start_sec)
                                {
                                    log::warn!("SessionEventStore sync_live_start failed: {e}");
                                }
                                if let Err(e) = ss.record_room_info(&snap) {
                                    log::warn!("Persist room_info failed: {e}");
                                }
                                hub.set_room_info(snap, conn);
                                ee.emit_room_info(std_ev);
                                continue;
                            }
                            if ev.kind == "live" && ev.room_id > 0 {
                                let start_sec = if ev.timestamp > 0 {
                                    ev.timestamp / 1000
                                } else {
                                    now_unix_ms() / 1000
                                };
                                if let Err(e) = sess.on_live_started(ev.room_id, start_sec) {
                                    log::warn!("SessionEventStore on_live_started failed: {e}");
                                }
                            }
                            if ev.kind == "room_change" && ev.room_id > 0
                                && let Some(ref title) = ev.title
                            {
                                sess.update_room_meta(ev.room_id, 0, title);
                                if let Err(e) = ss.record_room_visit(ev.room_id, &ev.room_uname, title) {
                                    log::warn!("Persist room_change failed: {e}");
                                }
                            }
                            if Self::is_self_enter_event(&ev, auth.current_state().mid) {
                                continue;
                            }
                            if let Err(e) = sess.record_event_with_meta(
                                &std_ev,
                                contribution,
                                relation_tail.clone(),
                                medal_colors.clone(),
                            ) {
                                log::warn!("SessionEventStore record failed: {e}");
                            }
                            hub.push_event_with_meta(&ev, contribution, relation_tail, medal_colors);
                            ee.enqueue(std_ev);
                        }
                        Err(broadcast::error::RecvError::Lagged(n)) => log::warn!("Dispatcher lagged {n}"),
                        Err(broadcast::error::RecvError::Closed) => break,
                    },
                }
            }
            sess.flush_all();
        })
    }

    pub async fn start_with_room_override(&self, room_override: Option<&str>) -> Result<()> {
        let host = &self.config.server.host;
        let addr = resolve_bind_addr(host, self.config.server.port);
        let bound = server::bind_server(host, addr, Some(&self.loopback_accessible)).await?;

        let dispatch_h = self.spawn_event_dispatcher();
        let (ee, ec) = (self.event_engine.clone(), self.cancel.child_token());
        let engine_h = tokio::spawn(async move { ee.run(ec).await });
        if let Err(e) = self.plugins.start_watching(self.cancel.child_token()) {
            log::warn!("Plugin directory watcher disabled: {e}");
        }
        plugin::sync_declared_topics_for_plugins(&self.plugin_store, &self.plugins.list()).await;
        plugin_hub::spawn_hub_watchers(
            self.plugin_hub.clone(),
            self.scene_store.clone(),
            self.plugins.clone(),
            self.plugin_store.clone(),
            self.instances.clone(),
            self.state_store.clone(),
            self.cancel.child_token(),
        );
        let (app_state, sc) = (self.build_app_state(), self.cancel.child_token());
        let server_h = tokio::spawn(async move {
            if let Err(e) = server::serve_bound(app_state, bound, sc).await {
                log::error!("Server stopped with error: {e}");
            }
        });
        let lease_h = self
            .plugin_store
            .engine()
            .spawn_lease_reaper(Duration::from_millis(250), self.cancel.child_token());
        let session_cp_h = self
            .session_store
            .spawn_checkpoint_task(self.cancel.child_token());
        let (mut stream_rx, hub_bridge, bridge_cancel) = (
            self.session_store.stream_store().subscribe(),
            self.hub.clone(),
            self.cancel.child_token(),
        );
        let stream_bridge_h = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = bridge_cancel.cancelled() => break,
                    recv = stream_rx.recv() => match recv {
                        Ok(pekv::StreamFrame::SessionReset { partition, session_id, reason, .. }) => {
                            if let Some(rid) = partition.strip_prefix("room_").and_then(|s| s.parse::<u64>().ok()) {
                                hub_bridge.broadcast_session_reset(rid, session_id, &reason);
                            }
                        }
                        Ok(pekv::StreamFrame::Event(_)) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        });
        if let Ok(mut tasks) = self.service_tasks.lock() {
            tasks.extend([
                dispatch_h,
                engine_h,
                server_h,
                lease_h,
                session_cp_h,
                stream_bridge_h,
            ]);
        }

        let res = if let Some(raw) = room_override {
            self.switch_room(raw)
                .await
                .inspect(|id| log::info!("🎯 CLI room override connected: {id}"))
                .map(|_| ())
        } else if let Some(id) = self.state_store.current_room_id().filter(|&id| id > 0) {
            self.connect_room_internal(id, false).await
        } else if self.config.bilibili.room_id > 0 {
            self.connect_room_internal(self.config.bilibili.room_id, false)
                .await
        } else {
            Ok(())
        };
        self.startup_auto_connect.store(false, Ordering::Release);
        res
    }

    pub async fn switch_room(&self, input: &str) -> Result<u64> {
        let id = parse_room_input(input)
            .ok_or_else(|| anyhow!("无法解析房间号或直播间链接: '{input}'"))?;
        self.connect_room_internal(id, true).await?;
        Ok(id)
    }
    async fn connect_room_internal(&self, room_id: u64, persist: bool) -> Result<()> {
        let ctx = CollectorContext {
            auth: self.auth.clone(),
            hub: self.hub.clone(),
            recorder: self.recorder.clone(),
            event_engine: self.event_engine.clone(),
            avatar_cache_size: self.config.bilibili.avatar_cache_size,
        };
        connect_room_with(room_id, persist, &self.collector, &self.state_store, ctx).await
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
    pub fn active_scene(&self) -> u32 {
        self.scene_store
            .resolve_effective_read_scene(Some(self.state_store.active_scene()))
    }
    pub fn set_active_scene(&self, id: u32) -> Result<u32> {
        if id != scene::DEFAULT_SCENE_ID && !self.scene_store.contains(id) {
            return Err(anyhow!("Scene #{id} not found"));
        }
        self.state_store.set_active_scene(id)?;
        let slug = self.scene_store.slug_for_id(id);
        plugin_hub::publish_active_scene_changed(
            &self.plugin_hub,
            &self.plugins,
            id,
            slug.as_deref(),
        );
        Ok(id)
    }
    pub fn set_locale(&self, locale: Option<String>) -> Result<AppPersistedState> {
        let state = self.state_store.set_locale(locale)?;
        let eff = state.locale.as_deref().unwrap_or("zh-CN");
        plugin_hub::publish_locale_changed(&self.plugin_hub, &self.plugins, eff);
        Ok(state)
    }
    pub fn remove_history_room(&self, room_id: u64) -> Result<Vec<RoomHistoryEntry>> {
        self.state_store.remove_history_room(room_id)
    }
    pub async fn fetch_room_options(&self) -> RoomOptionsPayload {
        fetch_room_options_with(Some(&self.auth), &self.state_store).await
    }
    pub fn lan_urls(&self, path: Option<&str>) -> net::LanUrlsPayload {
        net::build_lan_urls(&self.config.server, path, true)
    }
    pub fn initial_ui_state(&self) -> InitialUiState {
        let persisted = self.state_store.snapshot();
        let rs = self.hub.room_state();
        let auto = self.startup_auto_connect.load(Ordering::Acquire);
        InitialUiState {
            connecting: !rs.connected && (rs.room_id > 0 || auto),
            room_state: rs,
            auth_state: self.auth.current_state(),
            server_host: self.config.server.host.clone(),
            server_port: self.config.server.port,
            security_mode: self.config.server.security_mode,
            history_rooms: persisted.room_history,
            record_raw: self.is_record_raw_enabled(),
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
        self.session_store.flush_all();
        if let Err(e) = self.recorder.finish_session() {
            log::warn!("Finish recorder session during shutdown failed: {e}");
        }
    }
    pub async fn shutdown_and_wait(&self) {
        self.shutdown();
        let tasks = self
            .service_tasks
            .lock()
            .map(|mut g| std::mem::take(&mut *g))
            .unwrap_or_default();
        for h in tasks {
            let _ = tokio::time::timeout(Duration::from_secs(2), h).await;
        }
        self.collector.shutdown_and_wait().await;
    }
}

pub(crate) async fn connect_room_with(
    room_id: u64,
    persist: bool,
    col: &CollectorManager,
    ss: &StateStore,
    ctx: CollectorContext,
) -> Result<()> {
    if persist {
        ss.set_current_room(Some(room_id))
            .context("Failed to persist room switch")?;
    }
    ctx.event_engine.set_room(room_id, String::new());
    col.connect_room(room_id, ctx).await;
    Ok(())
}

pub(crate) async fn disconnect_room_with(
    col: &CollectorManager,
    hub: &Arc<StateHub>,
    rec: &Recorder,
    ee: &EventEngine,
    ss: &StateStore,
) -> Result<()> {
    col.disconnect(hub.clone()).await;
    ee.set_room(0, String::new());
    rec.finish_session()?;
    ss.set_current_room(None)?;
    Ok(())
}

pub(crate) async fn fetch_room_options_with(
    auth: Option<&AuthManager>,
    ss: &StateStore,
) -> RoomOptionsPayload {
    let (my_room, following_live) = if let Some(auth) = auth {
        if auth.current_session().is_some() {
            let u = auth.current_state().uname;
            if u.trim().is_empty() || u.starts_with("UID:") {
                let _ = auth.validate_session().await;
            }
        }
        let (mine, live) = tokio::join!(auth.fetch_my_room(), auth.fetch_following_live());
        (mine.ok().flatten(), live.unwrap_or_default())
    } else {
        (None, Vec::new())
    };
    RoomOptionsPayload {
        my_room,
        following_live,
        history_rooms: ss.room_history(),
    }
}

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
    if last_sent
        .lock()
        .is_ok_and(|g| g.is_some_and(|p| p.elapsed() < Duration::from_secs(1)))
    {
        return Err(SendDanmakuError::RateLimited("cooldown".into()));
    }
    auth.send_danmaku(room.room_id, trimmed).await?;
    if let Ok(mut g) = last_sent.lock() {
        *g = Some(Instant::now());
    }
    Ok(())
}

#[cfg(test)]
mod tests;
