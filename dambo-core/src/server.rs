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
use crate::preset::PresetStore;
use crate::recorder::Recorder;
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
use std::sync::{Arc, Mutex};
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
        "" | "0.0.0.0" | "::" | "[::]" | "::1" | "[::1]" => "127.0.0.1",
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
    pub preset_store: Arc<PresetStore>,
    pub session_store: Arc<SessionEventStore>,
    pub last_danmaku_sent_at: Arc<Mutex<Option<Instant>>>,
    pub started_at: Instant,
    pub started_at_ms: u64,
    pub html_dir: PathBuf,
    pub cancel: CancellationToken,
}

pub const DAMBO_SDK_JS: &str = include_str!("../assets/dambo.js");
pub const ADMIN_CONSOLE_HTML: &str = include_str!("../assets/admin.html");
pub const SETTINGS_FALLBACK_HTML: &str = include_str!("../assets/settings_fallback.html");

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

async fn is_existing_file(path: &Path) -> bool {
    tokio::fs::metadata(path).await.is_ok_and(|m| m.is_file())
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
        return Some(plugin_dir.join("display.html"));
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

async fn serve_plugin_display(AxumPath(p): P1, State(st): St) -> Response {
    if let Some(err) = missing_plugin(&st, &p) {
        return err;
    }
    serve_file(&st.html_dir.join(&p).join("display.html")).await
}

/// `/<plugin>/i` -> `input.html`, silently falling back internally (200) to `display.html`.
async fn serve_plugin_input(AxumPath(p): P1, State(st): St) -> Response {
    if let Some(err) = missing_plugin(&st, &p) {
        return err;
    }
    let dir = st.html_dir.join(&p);
    let inp = dir.join("input.html");
    if is_existing_file(&inp).await {
        serve_file(&inp).await
    } else {
        serve_file(&dir.join("display.html")).await
    }
}

/// `/<plugin>/c` -> `control.html`, silently falling back internally (200) to `input.html` then `display.html`.
/// Protected by `guard_manage` (Strict mode requires admin token).
async fn serve_plugin_control(
    AxumPath(p): P1,
    PeerIp(ip): PeerIp,
    h: HeaderMap,
    State(st): St,
) -> Response {
    if let Some(err) = missing_plugin(&st, &p) {
        return err;
    }
    let dir = st.html_dir.join(&p);
    let ctrl = dir.join("control.html");
    let inp = dir.join("input.html");
    let res = if is_existing_file(&ctrl).await {
        serve_file(&ctrl).await
    } else if is_existing_file(&inp).await {
        serve_file(&inp).await
    } else {
        serve_file(&dir.join("display.html")).await
    };
    guard_manage(&st, &h, ip, "SAMEORIGIN", "frame-ancestors 'self'", res)
}

/// `/<plugin>/s` -> `settings.html`, silently falling back internally (200) to `SETTINGS_FALLBACK_HTML`.
/// Protected by `guard_manage` (Strict mode requires admin token).
async fn serve_plugin_settings(
    AxumPath(p): P1,
    PeerIp(ip): PeerIp,
    h: HeaderMap,
    State(st): St,
) -> Response {
    if let Some(err) = missing_plugin(&st, &p) {
        return err;
    }
    let path = st.html_dir.join(&p).join("settings.html");
    let res = if is_existing_file(&path).await {
        serve_file(&path).await
    } else {
        ([(header::CONTENT_TYPE, HTML)], SETTINGS_FALLBACK_HTML).into_response()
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
        && !matches!(first.as_str(), "canvas" | "admin")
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
    // Redirect direct access to guarded entry HTML files through their canonical guarded routes.
    if let Some(ps) = clean_rel_parts(&sub)
        && ps.len() == 1
        && let Some(fname) = ps[0].to_str()
    {
        if fname.eq_ignore_ascii_case("settings.html") {
            return redirect(&format!("/{p}/s"), &uri);
        }
        if fname.eq_ignore_ascii_case("control.html") {
            return redirect(&format!("/{p}/c"), &uri);
        }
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
    let ua = h.get(header::USER_AGENT).and_then(|v| v.to_str().ok());
    let ct = classify_web_client(ua, q.is_obs_injected(), ip);
    let iid = q.instance_id.as_deref();
    Some(st.instances.connect_web(
        iid,
        &info.name,
        &info.plugin_id,
        q.preset.as_deref(),
        q.page_role(),
        ct,
    ))
}

#[derive(Clone, Copy)]
enum WsKind {
    A,
    B,
    Hb,
}

fn validate_ws_origin(h: &HeaderMap, cfg: &crate::config::ServerConfig) -> Result<(), Response> {
    let Some(origin_hdr) = h.get(header::ORIGIN) else {
        return Ok(());
    };
    let Ok(origin_str) = origin_hdr.to_str() else {
        return Err((StatusCode::FORBIDDEN, "Invalid Origin header").into_response());
    };
    let origin_str = origin_str.trim();
    if origin_str.is_empty() || origin_str.eq_ignore_ascii_case("null") {
        return if cfg.security_mode.is_strict() {
            Err((
                StatusCode::FORBIDDEN,
                "Null Origin forbidden in strict mode",
            )
                .into_response())
        } else {
            Ok(())
        };
    }
    let Ok(origin_uri) = origin_str.parse::<Uri>() else {
        return Err((StatusCode::FORBIDDEN, "Malformed Origin header").into_response());
    };
    let Some(origin_auth) = origin_uri.authority().map(|a| a.as_str()) else {
        return Err((StatusCode::FORBIDDEN, "Origin missing authority").into_response());
    };
    if let Some(host_str) = h
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        && origin_auth.eq_ignore_ascii_case(host_str)
    {
        return Ok(());
    }
    if !cfg.security_mode.is_strict() {
        return Ok(());
    }
    let origin_host = origin_uri.host().unwrap_or("");
    let allowed = cfg.allowed_hosts.iter().any(|allowed| {
        let a = allowed.trim();
        !a.is_empty()
            && (a.eq_ignore_ascii_case(origin_auth) || a.eq_ignore_ascii_case(origin_host))
    });
    if allowed {
        Ok(())
    } else {
        Err((
            StatusCode::FORBIDDEN,
            "Cross-origin WebSocket upgrade rejected in strict mode",
        )
            .into_response())
    }
}

fn ws_route(kind: WsKind) -> MethodRouter<Arc<AppState>> {
    type PQ = Query<PresenceQuery>;
    get(
        move |ws: WebSocketUpgrade,
              PeerIp(ip): PeerIp,
              h: HeaderMap,
              Query(q): PQ,
              State(st): St| async move {
            if let Err(resp) = validate_ws_origin(&h, &st.config.server) {
                return resp;
            }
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
    let hello = serde_json::json!({"type": "connected"});
    if !send_ws(sock, &hello).await {
        return;
    }
    ws_select_loop!(
        sock,
        st.cancel,
        std::future::pending::<Option<Option<String>>>()
    );
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let mut r = Router::new().route("/", get(serve_admin));
    for (from, to) in [
        ("/admin", "/"),
        ("/admin/", "/"),
        ("/admin/plugins/", "/admin/plugins"),
        ("/admin/acl/", "/admin/acl"),
        ("/admin/data/", "/admin/data"),
    ] {
        r = r.route(from, get(move |uri: Uri| async move { redirect(to, &uri) }));
    }
    for p in ["/admin/plugins", "/admin/acl", "/admin/data"] {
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
        .route("/{plugin}/", get(serve_plugin_display))
        .route("/{plugin}/i", get(serve_plugin_input))
        .route("/{plugin}/i/", plugin_redirect("/i"))
        .route("/{plugin}/c", get(serve_plugin_control))
        .route("/{plugin}/c/", plugin_redirect("/c"))
        .route("/{plugin}/s", get(serve_plugin_settings))
        .route("/{plugin}/s/", plugin_redirect("/s"))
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
    async fn test_four_end_routing_fallbacks_and_dual_ws() {
        let dir = TempDirGuard::new("srv_test");
        write_plugin_raw(&dir, "minimal", None, false);
        write_plugin_raw(&dir, "custom", None, true);
        std::fs::write(
            dir.join("custom").join("input.html"),
            "<h1>custom input</h1>",
        )
        .unwrap();
        std::fs::write(
            dir.join("custom").join("control.html"),
            "<h1>custom control</h1>",
        )
        .unwrap();
        let srv = spawn_test_server(&dir, dir.to_path_buf(), false).await;
        let info = sample_room_info(21452505, "主播A", 1, Some(1_763_280_000));
        srv.state.hub.set_room_info(info, true);
        let addr = srv.addr;

        let root = http_get(addr, "/").await;
        assert!(root.contains("200 OK") && root.to_lowercase().contains("x-frame-options: deny"));
        for (p, expect) in [
            ("/admin/plugins", "200 OK"),
            ("/sdk/shared/plugin-overlay.css", "200 OK"),
            ("/custom/", "<h1>custom</h1>"),
            ("/custom/i", "<h1>custom input</h1>"),
            ("/custom/c", "<h1>custom control</h1>"),
            ("/custom/s", "<h1>custom settings</h1>"),
            // Silent internal 200 fallbacks
            ("/minimal/i?preset=chat", "<h1>minimal</h1>"),
            ("/minimal/c?preset=chat", "<h1>minimal</h1>"),
            ("/minimal/s?preset=chat", "dambo-settings-root"),
            // Old /m route is gone (404)
            ("/custom/m", "404 Not Found"),
            ("/minimal?a=1", "301 Moved Permanently"),
            ("/custom/settings.html", "301 Moved Permanently"),
            ("/custom/control.html", "301 Moved Permanently"),
            ("/minimal/..%2F..%2Fetc%2Fpasswd", "404 Not Found"),
        ] {
            assert!(http_get(addr, p).await.contains(expect), "failed on {p}");
        }
        srv.state
            .state_store
            .set_plugin_disabled("minimal", true)
            .unwrap();
        assert!(http_get(addr, "/minimal/").await.contains("403 Forbidden"));
        assert!(http_get(addr, "/minimal/s").await.contains("403 Forbidden"));
        srv.state
            .state_store
            .set_plugin_disabled("minimal", false)
            .unwrap();
        assert!(
            http_get(addr, "/minimal/s")
                .await
                .contains("dambo-settings-root")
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
            ("settings_fallback", SETTINGS_FALLBACK_HTML),
            ("admin_console", ADMIN_CONSOLE_HTML),
        ] {
            assert!(!b.trim().is_empty() && !b.contains("innerHTML"), "{n}");
        }
    }

    #[test]
    fn test_validate_ws_origin() {
        let mut strict = crate::config::ServerConfig {
            security_mode: crate::config::SecurityMode::Strict,
            ..Default::default()
        };
        let open = crate::config::ServerConfig {
            security_mode: crate::config::SecurityMode::Open,
            ..Default::default()
        };
        let mk = |host: Option<&str>, origin: Option<&str>| {
            let mut h = HeaderMap::new();
            if let Some(v) = host {
                h.insert(header::HOST, HeaderValue::from_str(v).unwrap());
            }
            if let Some(v) = origin {
                h.insert(header::ORIGIN, HeaderValue::from_str(v).unwrap());
            }
            h
        };
        // No Origin (CLI / native client) is allowed
        assert!(validate_ws_origin(&mk(Some("127.0.0.1:3838"), None), &strict).is_ok());
        // Same-origin browser upgrade is allowed in Strict mode
        assert!(
            validate_ws_origin(
                &mk(Some("127.0.0.1:3838"), Some("http://127.0.0.1:3838")),
                &strict
            )
            .is_ok()
        );
        // Cross-origin & null Origin rejected in Strict mode, allowed in Open mode
        assert!(
            validate_ws_origin(
                &mk(Some("127.0.0.1:3838"), Some("https://evil.example")),
                &strict
            )
            .is_err()
        );
        assert!(validate_ws_origin(&mk(Some("127.0.0.1:3838"), Some("null")), &strict).is_err());
        assert!(
            validate_ws_origin(
                &mk(Some("127.0.0.1:3838"), Some("https://evil.example")),
                &open
            )
            .is_ok()
        );
        // Explicit allowed_hosts permits cross-origin in Strict mode
        strict.allowed_hosts.push("studio.local".into());
        assert!(
            validate_ws_origin(
                &mk(Some("127.0.0.1:3838"), Some("http://studio.local:3838")),
                &strict
            )
            .is_ok()
        );
    }
}
