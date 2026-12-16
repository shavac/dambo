use crate::api::{self, AdminSessionStore, OptionalPeerIp as PeerIp};
use crate::assets::{AssetStore, is_valid_uploaded_filename, serve_path_with_range};
use crate::auth::AuthManager;
use crate::collector::CollectorManager;
use crate::config::Config;
use crate::event_engine::EventEngine;
use crate::hub::StateHub;
use crate::model::{ChannelAMessage, ChannelBMessage};
use crate::plugin::{PluginRegistry, is_valid_plugin_name};
use crate::presence::{InstanceGuard, InstanceRegistry, PresenceQuery, classify_web_client};
use crate::recorder::Recorder;
use crate::scene::{DEFAULT_SCENE_ID, SceneStore};
use crate::session_store::SessionEventStore;
use crate::state::StateStore;
use anyhow::{Context, Result};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{MethodRouter, get};
use axum::{Router, body::Body};
use http::{HeaderMap, HeaderValue, Request, StatusCode, Uri, header};
use pekv_web::{WebEventHub, WebStateStore};
use std::ffi::OsStr;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, atomic::AtomicBool, atomic::Ordering};
use std::time::{Duration, Instant};
use tokio::{net::TcpListener, sync::broadcast};
use tokio_util::sync::CancellationToken;

type St = State<Arc<AppState>>;
type P1 = AxumPath<String>;
type P2 = AxumPath<(String, String)>;

pub fn is_wildcard_host(host: &str) -> bool {
    matches!(host.trim(), "0.0.0.0" | "::" | "[::]")
}
pub fn format_url_host(host: &str) -> String {
    let t = host.trim();
    if t.contains(':') && !t.starts_with('[') && !t.ends_with(']') {
        format!("[{t}]")
    } else {
        t.into()
    }
}
pub fn display_listen_host(host: &str) -> String {
    let t = host.trim();
    if t.is_empty() {
        "localhost".into()
    } else {
        format_url_host(t)
    }
}
pub fn connect_host(host: &str) -> &str {
    match host.trim() {
        "" | "0.0.0.0" | "::" | "[::]" | "::1" | "[::1]" => "localhost",
        t => t,
    }
}

pub struct AppState {
    pub config: Arc<Config>,
    pub plugins: Arc<PluginRegistry>,
    pub plugin_store: Arc<WebStateStore>,
    pub asset_store: Arc<AssetStore>,
    pub plugin_hub: Arc<WebEventHub>,
    pub instances: Arc<InstanceRegistry>,
    pub admin_sessions: Arc<AdminSessionStore>,
    pub hub: Arc<StateHub>,
    pub recorder: Arc<Recorder>,
    pub auth: Arc<AuthManager>,
    pub collector: Arc<CollectorManager>,
    pub event_engine: Arc<EventEngine>,
    pub state_store: Arc<StateStore>,
    pub scene_store: Arc<SceneStore>,
    pub session_store: Arc<SessionEventStore>,
    pub last_danmaku_sent_at: Arc<Mutex<Option<Instant>>>,
    pub started_at: Instant,
    pub started_at_ms: u64,
    pub html_dir: PathBuf,
    pub cancel: CancellationToken,
}

impl AppState {
    pub(crate) fn active_scene_meta(&self) -> (u32, Option<String>) {
        let raw = self.state_store.active_scene();
        let id = self.scene_store.resolve_effective_read_scene(Some(raw));
        let slug = (id != DEFAULT_SCENE_ID)
            .then(|| self.scene_store.slug_for_id(id))
            .flatten();
        (id, slug)
    }
}

pub const DAMBO_SDK_JS: &str = include_str!("../assets/dambo.js");
pub const ADMIN_CONSOLE_HTML: &str = include_str!("../assets/admin.html");
pub const MANAGE_FALLBACK_HTML: &str = include_str!("../assets/manage_fallback.html");

const HTML: &str = "text/html; charset=utf-8";
const CSS: &str = "text/css; charset=utf-8";
const JS: &str = "application/javascript; charset=utf-8";
const SVG: &str = "image/svg+xml; charset=utf-8";

const SHARED_ASSETS: &[(&str, &str, &str)] = &[
    (
        "/sdk/shared/theme.css",
        CSS,
        include_str!("../assets/shared/theme.css"),
    ),
    (
        "/sdk/shared/manage-kit.css",
        CSS,
        include_str!("../assets/shared/manage-kit.css"),
    ),
    (
        "/sdk/shared/plugin-overlay.css",
        CSS,
        include_str!("../assets/shared/plugin-overlay.css"),
    ),
    (
        "/sdk/shared/manage-kit.js",
        JS,
        include_str!("../assets/shared/manage-kit.js"),
    ),
    (
        "/sdk/shared/icons.js",
        JS,
        include_str!("../assets/shared/icons.js"),
    ),
    (
        "/sdk/shared/icons.svg",
        SVG,
        include_str!("../assets/shared/icons.svg"),
    ),
];

pub fn dambo_sdk_bundle_js() -> &'static str {
    static BUNDLE: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    BUNDLE
        .get_or_init(|| format!("{}\n{}", pekv_web::PEKV_WEB_JS, DAMBO_SDK_JS))
        .as_str()
}

pub(crate) fn referer_segments(h: &HeaderMap) -> Option<Vec<String>> {
    let uri: Uri = h.get(header::REFERER)?.to_str().ok()?.trim().parse().ok()?;
    let segs = uri
        .path()
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty());
    Some(segs.map(str::to_string).collect())
}

async fn no_cache(req: Request<Body>, next: Next) -> Response {
    let mut res = next.run(req).await;
    if res.status() != StatusCode::SWITCHING_PROTOCOLS {
        let h = res.headers_mut();
        let val = HeaderValue::from_static("no-store, no-cache, must-revalidate");
        h.insert(header::CACHE_CONTROL, val);
        h.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    }
    res
}

fn content_type(path: &Path) -> &'static str {
    let Some(ext) = path.extension().and_then(OsStr::to_str) else {
        return "application/octet-stream";
    };
    match ext.to_ascii_lowercase().as_str() {
        "html" | "htm" => HTML,
        "css" => CSS,
        "js" | "mjs" => JS,
        "json" => "application/json; charset=utf-8",
        "apng" => "image/png",
        _ => mime_guess::from_ext(ext)
            .first_raw()
            .unwrap_or("application/octet-stream"),
    }
}

async fn serve_file(path: &Path) -> Response {
    match tokio::fs::read(path).await {
        Ok(b) => ([(header::CONTENT_TYPE, content_type(path))], b).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}

fn redirect(target: &str, uri: &Uri) -> Response {
    let loc = match uri.query().filter(|q| !q.is_empty()) {
        Some(q) => format!("{target}?{q}"),
        None => target.into(),
    };
    match HeaderValue::from_str(&loc) {
        Ok(v) => (StatusCode::MOVED_PERMANENTLY, [(header::LOCATION, v)]).into_response(),
        Err(_) => (StatusCode::BAD_REQUEST, "Invalid redirect target").into_response(),
    }
}

fn guard_manage(
    st: &AppState,
    h: &HeaderMap,
    ip: Option<IpAddr>,
    xfo: &'static str,
    csp: &'static str,
    mut res: Response,
) -> Response {
    let cfg = &st.config.server;
    let ck = match api::authorize_and_maybe_mint_manage_cookie(h, ip, cfg, &st.admin_sessions) {
        Ok(c) => c,
        Err(err) => return api::ApiError(err).into_response(),
    };
    if let Some(c) = ck {
        res.headers_mut().append(header::SET_COOKIE, c);
    }
    if cfg.security_mode.is_strict() {
        let hdrs = res.headers_mut();
        hdrs.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static(xfo));
        hdrs.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(csp),
        );
    }
    res
}

fn clean_rel_parts(rel: &str) -> Option<Vec<&OsStr>> {
    if rel.contains('\0') || rel.contains('\\') {
        return None;
    }
    let mut parts = Vec::new();
    for comp in Path::new(rel.trim_start_matches('/')).components() {
        match comp {
            Component::Normal(p) => parts.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(parts)
}

async fn safe_join_subpath(plugin_dir: &Path, rel: &str) -> Option<PathBuf> {
    let parts = clean_rel_parts(rel)?;
    if parts.is_empty() {
        return Some(plugin_dir.join("plugin.html"));
    }
    let mut cand = plugin_dir.to_path_buf();
    parts.into_iter().for_each(|p| cand.push(p));
    let base = tokio::fs::canonicalize(plugin_dir).await.ok()?;
    let target = tokio::fs::canonicalize(&cand).await.ok()?;
    let meta = tokio::fs::metadata(&target).await.ok()?;
    (target.starts_with(&base) && meta.is_file()).then_some(target)
}

fn missing_plugin(st: &AppState, p: &str) -> Option<Response> {
    if !(is_valid_plugin_name(p) && st.plugins.contains(p)) {
        return Some((StatusCode::NOT_FOUND, "Plugin not found").into_response());
    }
    if st.state_store.is_plugin_disabled(p) {
        return Some((StatusCode::FORBIDDEN, "Plugin is disabled").into_response());
    }
    None
}

async fn serve_admin(PeerIp(ip): PeerIp, h: HeaderMap, State(st): St) -> Response {
    let res = ([(header::CONTENT_TYPE, HTML)], ADMIN_CONSOLE_HTML).into_response();
    guard_manage(&st, &h, ip, "DENY", "frame-ancestors 'none'", res)
}

fn plugin_redirect(suf: &'static str) -> MethodRouter<Arc<AppState>> {
    get(move |AxumPath(p): P1, uri: Uri, State(st): St| async move {
        missing_plugin(&st, &p).unwrap_or_else(|| redirect(&format!("/{p}{suf}"), &uri))
    })
}

async fn serve_plugin_view(AxumPath(p): P1, State(st): St) -> Response {
    if let Some(err) = missing_plugin(&st, &p) {
        return err;
    }
    serve_file(&st.html_dir.join(&p).join("plugin.html")).await
}

async fn serve_plugin_manage(
    AxumPath(p): P1,
    PeerIp(ip): PeerIp,
    h: HeaderMap,
    State(st): St,
) -> Response {
    if let Some(err) = missing_plugin(&st, &p) {
        return err;
    }
    let path = st.html_dir.join(&p).join("manage.html");
    let res = if tokio::fs::metadata(&path).await.is_ok_and(|m| m.is_file()) {
        serve_file(&path).await
    } else {
        ([(header::CONTENT_TYPE, HTML)], MANAGE_FALLBACK_HTML).into_response()
    };
    guard_manage(&st, &h, ip, "SAMEORIGIN", "frame-ancestors 'self'", res)
}

async fn serve_user_asset(AxumPath((p, f)): P2, h: HeaderMap, State(st): St) -> Response {
    let Some(info) = is_valid_plugin_name(&p)
        .then(|| st.plugins.get(&p))
        .flatten()
    else {
        return (StatusCode::NOT_FOUND, "Plugin not found").into_response();
    };
    if st.state_store.is_plugin_disabled(&info.name) {
        return (StatusCode::FORBIDDEN, "Plugin is disabled").into_response();
    }
    if !is_valid_uploaded_filename(&f) {
        return (StatusCode::NOT_FOUND, "Asset not found").into_response();
    }
    if let Some(segs) = referer_segments(&h)
        && let Some(first) = segs.first()
        && first != &info.name
        && !matches!(first.as_str(), "scene" | "canvas" | "admin")
    {
        return (StatusCode::FORBIDDEN, "Cross-plugin asset access denied").into_response();
    }
    let Some((target, mime)) = st
        .asset_store
        .resolve_upload_path(&info.plugin_id, &f)
        .await
    else {
        return (StatusCode::NOT_FOUND, "Asset not found").into_response();
    };
    let extra = [
        (
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ),
        (
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("default-src 'none'; sandbox"),
        ),
    ];
    serve_path_with_range(&target, mime, &h, &extra).await
}

async fn serve_plugin_asset(
    AxumPath((p, sub)): P2,
    h: HeaderMap,
    uri: Uri,
    State(st): St,
) -> Response {
    if let Some(err) = missing_plugin(&st, &p) {
        return err;
    }
    let is_m = clean_rel_parts(&sub).is_some_and(|ps| {
        ps.len() == 1
            && ps[0]
                .to_str()
                .is_some_and(|s| s.eq_ignore_ascii_case("manage.html"))
    });
    if is_m {
        return redirect(&format!("/{p}/m"), &uri);
    }
    match safe_join_subpath(&st.html_dir.join(&p), &sub).await {
        Some(t) => serve_path_with_range(&t, content_type(&t), &h, &[]).await,
        None => (StatusCode::NOT_FOUND, "Asset not found").into_response(),
    }
}

pub(crate) fn register_web_presence(
    st: &AppState,
    q: &PresenceQuery,
    h: &HeaderMap,
    ip: Option<IpAddr>,
) -> Option<InstanceGuard> {
    if q.is_desktop_overlay() {
        return None;
    }
    let raw = q
        .plugin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let info = st
        .plugins
        .get(raw)
        .or_else(|| st.plugins.resolve_target(None, raw))?;
    let sid = st
        .scene_store
        .resolve_effective_read_scene_ref(q.scene.as_deref());
    let ua = h.get(header::USER_AGENT).and_then(|v| v.to_str().ok());
    let ct = classify_web_client(ua, q.is_obs_injected(), ip);
    let iid = q.instance_id.as_deref();
    Some(
        st.instances
            .connect_web(iid, &info.name, &info.plugin_id, sid, q.page_kind(), ct),
    )
}

#[derive(Clone, Copy)]
enum WsKind {
    A,
    B,
    Hb,
}

fn ws_route(kind: WsKind) -> MethodRouter<Arc<AppState>> {
    type PQ = Query<PresenceQuery>;
    get(
        move |ws: WebSocketUpgrade,
              PeerIp(ip): PeerIp,
              h: HeaderMap,
              Query(q): PQ,
              State(st): St| async move {
            ws.on_upgrade(move |mut sock| async move {
                let _g = register_web_presence(&st, &q, &h, ip);
                match kind {
                    WsKind::A => {
                        let init = ChannelAMessage::Snapshot(st.hub.snapshot());
                        run_ws_bcast(&mut sock, &init, st.hub.subscribe_ws(), &st.cancel, |n| {
                            log::warn!("/ws client lagged {n}, resending Snapshot");
                            Some(ChannelAMessage::Snapshot(st.hub.snapshot()))
                        })
                        .await;
                    }
                    WsKind::B => {
                        let init = ChannelBMessage::RoomInfo(Box::new(st.hub.room_info_event()));
                        run_ws_bcast(
                            &mut sock,
                            &init,
                            st.event_engine.subscribe(),
                            &st.cancel,
                            |n| {
                                log::warn!("/ws/ev client lagged {n} batches");
                                None
                            },
                        )
                        .await;
                    }
                    WsKind::Hb => handle_ws_hb(&mut sock, &st).await,
                }
            })
        },
    )
}

async fn send_ws<T: serde::Serialize>(sock: &mut WebSocket, payload: &T) -> bool {
    let Ok(json) = serde_json::to_string(payload) else {
        return true;
    };
    sock.send(Message::Text(json.into())).await.is_ok()
}

macro_rules! ws_select_loop {
    ($sock:expr, $cancel:expr, $next:expr) => {{
        let mut ping = tokio::time::interval(Duration::from_secs(15));
        ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping.tick().await;
        loop {
            tokio::select! {
                _ = $cancel.cancelled() => {
                    let _ = $sock.send(Message::Close(None)).await;
                    break;
                }
                _ = ping.tick() => {
                    if $sock.send(Message::Ping(Vec::new().into())).await.is_err() {
                        break;
                    }
                }
                out = $next => match out {
                    Some(Some(txt)) => {
                        if $sock.send(Message::Text(txt.into())).await.is_err() {
                            break;
                        }
                    }
                    Some(None) => {}
                    None => break,
                },
                inc = $sock.recv() => {
                    if matches!(inc, Some(Ok(Message::Close(_)) | Err(_)) | None) {
                        break;
                    }
                }
            }
        }
    }};
}

async fn run_ws_bcast<T: Clone + serde::Serialize>(
    sock: &mut WebSocket,
    init: &T,
    mut rx: broadcast::Receiver<T>,
    cancel: &CancellationToken,
    mut on_lag: impl FnMut(u64) -> Option<T>,
) {
    if !send_ws(sock, init).await {
        return;
    }
    ws_select_loop!(sock, cancel, async {
        match rx.recv().await {
            Ok(m) => Some(serde_json::to_string(&m).ok()),
            Err(broadcast::error::RecvError::Lagged(n)) => {
                Some(on_lag(n).and_then(|v| serde_json::to_string(&v).ok()))
            }
            Err(broadcast::error::RecvError::Closed) => None,
        }
    });
}

async fn handle_ws_hb(sock: &mut WebSocket, st: &AppState) {
    let (mut last, slug) = st.active_scene_meta();
    let hello =
        serde_json::json!({"type": "connected", "active_scene": last, "active_scene_slug": slug});
    if !send_ws(sock, &hello).await {
        return;
    }
    let mut rx = st.state_store.subscribe();
    ws_select_loop!(sock, st.cancel, async {
        rx.changed().await.ok()?;
        let _ = rx.borrow_and_update();
        let (next, nslug) = st.active_scene_meta();
        if next == last {
            return Some(None);
        }
        last = next;
        let m = serde_json::json!({"type": "active_scene", "active_scene": next, "active_scene_slug": nslug});
        Some(serde_json::to_string(&m).ok())
    });
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let mut r = Router::new().route("/", get(serve_admin));
    for (from, to) in [
        ("/admin", "/"),
        ("/admin/", "/"),
        ("/admin/scenes/", "/admin/scenes"),
        ("/admin/plugins/", "/admin/plugins"),
        ("/admin/acl/", "/admin/acl"),
        ("/admin/data/", "/admin/data"),
    ] {
        r = r.route(from, get(move |uri: Uri| async move { redirect(to, &uri) }));
    }
    for p in [
        "/admin/scenes",
        "/admin/plugins",
        "/admin/acl",
        "/admin/data",
    ] {
        r = r.route(p, get(serve_admin));
    }
    r = r.route(
        "/sdk/dambo.js",
        get(|| async { ([(header::CONTENT_TYPE, JS)], dambo_sdk_bundle_js()) }),
    );
    for &(p, mime, body) in SHARED_ASSETS {
        r = r.route(
            p,
            get(move || async move { ([(header::CONTENT_TYPE, mime)], body) }),
        );
    }
    r.route("/ws", ws_route(WsKind::A))
        .route("/ws/ev", ws_route(WsKind::B))
        .route("/ws/hb", ws_route(WsKind::Hb))
        .nest_service("/api/v1", api::api_router(state.clone()))
        .route("/{plugin}", plugin_redirect("/"))
        .route("/{plugin}/", get(serve_plugin_view))
        .route("/{plugin}/m", get(serve_plugin_manage))
        .route("/{plugin}/m/", plugin_redirect("/m"))
        .route("/{plugin}/_assets/{filename}", get(serve_user_asset))
        .route("/{plugin}/{*path}", get(serve_plugin_asset))
        .layer(middleware::from_fn(no_cache))
        .with_state(state)
}

#[derive(Debug)]
pub struct ServerBindError {
    pub addr: SocketAddr,
    pub kind: std::io::ErrorKind,
    pub source: std::io::Error,
}
impl ServerBindError {
    pub fn new(addr: SocketAddr, source: std::io::Error) -> Self {
        Self {
            addr,
            kind: source.kind(),
            source,
        }
    }
}
impl std::fmt::Display for ServerBindError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let msg = if self.kind == std::io::ErrorKind::AddrInUse {
            format!("Port {} is already in use", self.addr)
        } else {
            format!("Failed to bind dambo server to {}", self.addr)
        };
        write!(f, "{msg}: {}", self.source)
    }
}
impl std::error::Error for ServerBindError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(&self.source)
    }
}

pub struct BoundServer {
    primary: TcpListener,
    companion: Option<TcpListener>,
}

async fn bind_companion(
    addr: SocketAddr,
    fail_in_use: bool,
    dual: bool,
) -> std::result::Result<Option<TcpListener>, ServerBindError> {
    match TcpListener::bind(addr).await {
        Ok(l) => {
            let lbl = if dual {
                "Dual-stack localhost"
            } else {
                "Companion loopback"
            };
            log::info!("🔁 {lbl} listener bound on http://{addr}");
            Ok(Some(l))
        }
        Err(e) if fail_in_use && e.kind() == std::io::ErrorKind::AddrInUse => {
            Err(ServerBindError::new(addr, e))
        }
        Err(e) => {
            log::debug!("Skipping companion listener on {addr} ({e})");
            Ok(None)
        }
    }
}

pub async fn bind_server(
    config_host: &str,
    addr: SocketAddr,
    loopback_accessible: Option<&AtomicBool>,
) -> std::result::Result<BoundServer, ServerBindError> {
    let primary = TcpListener::bind(addr)
        .await
        .map_err(|e| ServerBindError::new(addr, e))?;
    let bound = primary.local_addr().unwrap_or(addr);
    log::info!("🌐 Dambo HTTP & WS server listening on http://{bound}");

    let t = config_host.trim();
    let is_lo = t.is_empty() || t.eq_ignore_ascii_case("localhost");
    let primary_local = bound.ip().is_loopback() || bound.ip().is_unspecified();
    let (v4, v6) = (
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(Ipv6Addr::LOCALHOST),
    );
    let companion = if is_lo && bound.ip().is_loopback() {
        let ip = if bound.is_ipv4() { v6 } else { v4 };
        bind_companion(SocketAddr::new(ip, bound.port()), addr.port() != 0, true).await?
    } else if !primary_local {
        let ip = if bound.is_ipv4() { v4 } else { v6 };
        bind_companion(SocketAddr::new(ip, bound.port()), false, false).await?
    } else {
        None
    };
    if let Some(flag) = loopback_accessible {
        flag.store(primary_local || companion.is_some(), Ordering::Release);
    }
    Ok(BoundServer { primary, companion })
}

pub async fn serve_bound(
    state: Arc<AppState>,
    bound: BoundServer,
    cancel: CancellationToken,
) -> Result<()> {
    let router = build_router(state);
    let serve = |ln, r: Router, c: CancellationToken| {
        axum::serve(ln, r.into_make_service_with_connect_info::<SocketAddr>())
            .with_graceful_shutdown(c.cancelled_owned())
    };
    if let Some(comp) = bound.companion {
        let (r1, r2) = tokio::join!(
            serve(bound.primary, router.clone(), cancel.child_token()),
            serve(comp, router, cancel.child_token()),
        );
        r1.context("Axum primary server error")?;
        r2.context("Axum companion server error")?;
    } else {
        serve(bound.primary, router, cancel)
            .await
            .context("Axum server error")?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{
        TempDirGuard, sample_event, sample_room_info, spawn_test_server, write_plugin_raw,
    };
    use futures_util::StreamExt;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    async fn http_get(addr: SocketAddr, path: &str) -> String {
        let mut s = TcpStream::connect(addr).await.unwrap();
        let req = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
        s.write_all(req.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        s.read_to_end(&mut buf).await.unwrap();
        String::from_utf8_lossy(&buf).into_owned()
    }

    #[tokio::test]
    async fn test_http_routing_security_headers_and_dual_ws() {
        let dir = TempDirGuard::new("srv_test");
        write_plugin_raw(&dir, "list", None, false);
        write_plugin_raw(&dir, "custom", None, true);
        let srv = spawn_test_server(&dir, dir.to_path_buf(), false).await;
        let info = sample_room_info(21452505, "主播A", 1, Some(1_763_280_000));
        srv.state.hub.set_room_info(info, true);
        let addr = srv.addr;

        let root = http_get(addr, "/").await;
        assert!(root.contains("200 OK") && root.to_lowercase().contains("x-frame-options: deny"));
        for (p, expect) in [
            ("/admin/scenes", "200 OK"),
            ("/sdk/shared/plugin-overlay.css", "200 OK"),
            ("/custom/m", "<h1>custom manage</h1>"),
            ("/list/m", "dambo-manage-root"),
            ("/list?a=1", "301 Moved Permanently"),
            ("/custom/manage.html", "301 Moved Permanently"),
            ("/list/..%2F..%2Fetc%2Fpasswd", "404 Not Found"),
        ] {
            assert!(http_get(addr, p).await.contains(expect), "failed on {p}");
        }
        srv.state
            .state_store
            .set_plugin_disabled("list", true)
            .unwrap();
        assert!(http_get(addr, "/list/").await.contains("403 Forbidden"));
        assert!(http_get(addr, "/list/m").await.contains("403 Forbidden"));
        srv.state
            .state_store
            .set_plugin_disabled("list", false)
            .unwrap();
        assert!(
            http_get(addr, "/list/m")
                .await
                .contains("dambo-manage-root")
        );

        let (mut ws_a, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws"))
            .await
            .unwrap();
        let t1 = ws_a.next().await.unwrap().unwrap().into_text().unwrap();
        let m1: ChannelAMessage = serde_json::from_str(&t1).unwrap();
        assert!(matches!(m1, ChannelAMessage::Snapshot(s) if s.room_id == 21452505));
        srv.state
            .hub
            .push_event(&sample_event(1, "chat", "测试弹幕"));
        let t2 = ws_a.next().await.unwrap().unwrap().into_text().unwrap();
        let m2: ChannelAMessage = serde_json::from_str(&t2).unwrap();
        assert!(matches!(m2, ChannelAMessage::Event(i) if i.content == "测试弹幕"));

        let (mut ws_b, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/ev"))
            .await
            .unwrap();
        let t3 = ws_b.next().await.unwrap().unwrap().into_text().unwrap();
        let m3: ChannelBMessage = serde_json::from_str(&t3).unwrap();
        assert!(matches!(m3, ChannelBMessage::RoomInfo(r) if r.room_id == 21452505));
        srv.stop().await;
    }

    #[test]
    fn test_embedded_assets_non_empty_and_no_inner_html() {
        for (n, b) in [
            ("sdk", DAMBO_SDK_JS),
            ("manage_fallback", MANAGE_FALLBACK_HTML),
            ("admin_console", ADMIN_CONSOLE_HTML),
        ] {
            assert!(!b.trim().is_empty() && !b.contains("innerHTML"), "{n}");
        }
    }
}
