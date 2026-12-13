use crate::{
    DamboRuntime,
    config::{Config, ConfigManager, SecurityMode},
    model::{RawBiliEvent, RoomInfoSnapshot},
    plugin_hub::spawn_hub_watchers,
    server::{AppState, build_router},
};
use serde_json::Value;
use std::{
    fs,
    net::SocketAddr,
    ops::Deref,
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::{net::TcpListener, task::JoinHandle};

pub(crate) struct TempDirGuard(tempfile::TempDir);

impl TempDirGuard {
    pub(crate) fn new(prefix: &str) -> Self {
        let dir = tempfile::Builder::new()
            .prefix(&format!("dambo_{prefix}_"))
            .tempdir()
            .expect("tempdir");
        Self(dir)
    }
}
impl Deref for TempDirGuard {
    type Target = Path;
    fn deref(&self) -> &Self::Target {
        self.0.path()
    }
}

pub(crate) fn write_plugin_raw(
    html: &Path,
    name: &str,
    manifest: Option<&str>,
    manage: bool,
) -> PathBuf {
    let dir = html.join(name);
    fs::create_dir_all(&dir).expect("mkdir");
    fs::write(dir.join("plugin.html"), format!("<h1>{name}</h1>")).expect("plugin.html");
    if manage {
        fs::write(dir.join("manage.html"), format!("<h1>{name} manage</h1>")).expect("manage.html");
    }
    if let Some(raw) = manifest {
        fs::write(dir.join("plugin.json"), raw).expect("plugin.json");
    }
    dir
}
pub(crate) fn write_plugin(
    html: &Path,
    name: &str,
    manifest: Option<&Value>,
    manage: bool,
) -> PathBuf {
    let raw = manifest.map(|v| serde_json::to_string_pretty(v).expect("json"));
    write_plugin_raw(html, name, raw.as_deref(), manage)
}

pub(crate) struct SpawnedTestServer {
    pub(crate) addr: SocketAddr,
    pub(crate) state: Arc<AppState>,
    rt: DamboRuntime,
    handle: JoinHandle<()>,
}
impl SpawnedTestServer {
    pub(crate) async fn stop(self) {
        self.rt.shutdown_and_wait().await;
        let _ = self.handle.await;
    }
}

pub(crate) async fn spawn_test_server(
    dir: &Path,
    html_dir: PathBuf,
    full_stores: bool,
) -> SpawnedTestServer {
    let mut cfg = Config::default();
    cfg.server.host = "127.0.0.1".into();
    cfg.server.security_mode = SecurityMode::Strict;
    cfg.server.html_dir = html_dir.to_string_lossy().into();
    cfg.event.window_ms = 80;
    cfg.record.enabled = false;

    let rt = DamboRuntime::from_parts(
        ConfigManager::new(dir.join("etc/config.toml")),
        dir.to_path_buf(),
        cfg,
    )
    .unwrap();
    if full_stores {
        crate::plugin::sync_declared_topics_for_plugins(&rt.plugin_store, &rt.plugins.list()).await;
        spawn_hub_watchers(
            rt.plugin_hub.clone(),
            rt.scene_store.clone(),
            rt.plugins.clone(),
            rt.plugin_store.clone(),
            rt.instances.clone(),
            rt.state_store.clone(),
            rt.cancel.child_token(),
        );
        let (ee, tok) = (rt.event_engine.clone(), rt.cancel.child_token());
        tokio::spawn(async move { ee.run(tok).await });
    }
    let state = rt.build_app_state();
    let ln = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = ln.local_addr().unwrap();
    let svc = build_router(state.clone()).into_make_service_with_connect_info::<SocketAddr>();
    let c = rt.cancel.child_token();
    let handle = tokio::spawn(async move {
        axum::serve(ln, svc)
            .with_graceful_shutdown(c.cancelled_owned())
            .await
            .unwrap();
    });
    SpawnedTestServer {
        addr,
        state,
        rt,
        handle,
    }
}

pub(crate) fn sample_room_info(
    room_id: u64,
    uname: &str,
    live: u8,
    start: Option<u64>,
) -> RoomInfoSnapshot {
    RoomInfoSnapshot {
        room_id,
        short_id: 0,
        uid: 888,
        uname: uname.into(),
        title: "测试直播间".into(),
        area_name: "虚拟日常".into(),
        parent_area_name: "虚拟主播".into(),
        live_status: live,
        start_time: start,
    }
}

pub(crate) fn sample_event(seq: u64, kind: &str, content: &str) -> RawBiliEvent {
    RawBiliEvent {
        seq,
        timestamp: 1_763_280_000_000,
        room_id: 21452505,
        room_uname: "主播A".into(),
        kind: kind.into(),
        uid: 101,
        uname: "观众甲".into(),
        face: Some("https://face/101.jpg".into()),
        medal_name: Some("星光".into()),
        medal_level: Some(12),
        content: content.into(),
        raw_cmd: kind.to_uppercase(),
        ..Default::default()
    }
}
