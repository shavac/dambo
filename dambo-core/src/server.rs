use crate::api::{self, AdminSessionStore};
use crate::assets::{AssetStore, is_valid_uploaded_filename};
use crate::config::Config;
use crate::hub::StateHub;
use crate::model::{ChannelAMessage, ChannelBMessage};
use crate::plugin::{PluginRegistry, is_valid_plugin_name};
use crate::presence::{InstanceGuard, InstanceRegistry, PresenceQuery, classify_web_client};
use anyhow::{Context, Result};
use axum::Router;
use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{MethodRouter, get};
use http::{HeaderMap, HeaderValue, Request, StatusCode, Uri, header};
use pekv_web::{WebEventHub, WebStateStore};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::io::{AsyncReadExt, AsyncSeekExt, SeekFrom};
use tokio::net::TcpListener;
use tokio::sync::broadcast;
use tokio_util::io::ReaderStream;
use tokio_util::sync::CancellationToken;

/// Returns `true` when `host` is an all-interfaces wildcard bind address.
pub fn is_wildcard_host(host: &str) -> bool {
    matches!(host.trim(), "0.0.0.0" | "::" | "[::]")
}

/// Wrap bare IPv6 host literals in `[...]` for valid HTTP/WS URL authority formatting.
pub fn format_url_host(host: &str) -> String {
    let trimmed = host.trim();
    if trimmed.contains(':') && !trimmed.starts_with('[') && !trimmed.ends_with(']') {
        format!("[{}]", trimmed)
    } else {
        trimmed.to_string()
    }
}

/// Format the configured server bind host for display without replacing wildcard hosts.
pub fn display_listen_host(host: &str) -> String {
    let trimmed = host.trim();
    if trimmed.is_empty() {
        "localhost".to_string()
    } else {
        format_url_host(trimmed)
    }
}

/// Map wildcard or IPv6 loopback listen hosts (`0.0.0.0`, `::`, `::1`, etc.) to `"localhost"`.
pub fn connect_host(host: &str) -> &str {
    let trimmed = host.trim();
    if matches!(trimmed, "" | "0.0.0.0" | "::" | "[::]" | "::1" | "[::1]") {
        "localhost"
    } else {
        trimmed
    }
}

/// Shared state for Axum HTTP static serving, dual WebSocket channels, and Layer 1 plugin APIs.
pub struct AppState {
    pub config: Arc<Config>,
    pub plugins: Arc<PluginRegistry>,
    pub plugin_store: Arc<WebStateStore>,
    pub asset_store: Arc<AssetStore>,
    pub plugin_hub: Arc<WebEventHub>,
    pub instances: Arc<InstanceRegistry>,
    pub admin_sessions: Arc<AdminSessionStore>,
    pub hub: Arc<StateHub>,
    pub event_tx: broadcast::Sender<ChannelBMessage>,
    pub recorder: Option<Arc<crate::recorder::Recorder>>,
    pub auth: Option<Arc<crate::auth::AuthManager>>,
    pub collector: Option<Arc<crate::collector::CollectorManager>>,
    pub event_engine: Option<Arc<crate::event_engine::EventEngine>>,
    pub state_store: Option<Arc<crate::state::StateStore>>,
    pub scene_store: Option<Arc<crate::scene::SceneStore>>,
    pub last_danmaku_sent_at: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
    pub started_at: std::time::Instant,
    pub started_at_ms: u64,
    pub html_dir: PathBuf,
    pub cancel: CancellationToken,
}

/// Embedded official pure-Web Plugin SDK served at `GET /sdk/dambo.js` (appended after [`pekv_web::PEKV_WEB_JS`]).
pub const DAMBO_SDK_JS: &str = include_str!("../assets/dambo.js");

/// Combined browser SDK bundle (`pekv-web.js` + `dambo.js`) served at `GET /sdk/dambo.js`.
pub fn dambo_sdk_bundle_js() -> &'static str {
    static BUNDLE: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    BUNDLE
        .get_or_init(|| format!("{}\n{}", pekv_web::PEKV_WEB_JS, DAMBO_SDK_JS))
        .as_str()
}

/// Embedded unified control panel & admin console HTML served at `GET /`.
pub const ADMIN_CONSOLE_HTML: &str = include_str!("../assets/admin.html");

/// Embedded built-in fallback management page rendered at `GET /{plugin}/m` when `manage.html` is absent.
pub const MANAGE_FALLBACK_HTML: &str = include_str!("../assets/manage_fallback.html");

const SHARED_THEME_CSS: &str = include_str!("../assets/shared/theme.css");
const SHARED_MANAGE_KIT_CSS: &str = include_str!("../assets/shared/manage-kit.css");
const SHARED_MANAGE_KIT_JS: &str = include_str!("../assets/shared/manage-kit.js");

async fn serve_static_asset(content_type: &'static str, body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, content_type)], body).into_response()
}

async fn serve_sdk_js() -> Response {
    (
        [(
            header::CONTENT_TYPE,
            "application/javascript; charset=utf-8",
        )],
        dambo_sdk_bundle_js(),
    )
        .into_response()
}

async fn no_cache_middleware(req: Request<Body>, next: Next) -> Response {
    let mut res = next.run(req).await;
    if res.status() != StatusCode::SWITCHING_PROTOCOLS {
        let headers = res.headers_mut();
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, no-cache, must-revalidate"),
        );
        headers.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    }
    res
}

fn content_type_for_path(path: &Path) -> &'static str {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return "application/octet-stream";
    };
    if ext.eq_ignore_ascii_case("html") || ext.eq_ignore_ascii_case("htm") {
        return "text/html; charset=utf-8";
    }
    if ext.eq_ignore_ascii_case("css") {
        return "text/css; charset=utf-8";
    }
    if ext.eq_ignore_ascii_case("js") || ext.eq_ignore_ascii_case("mjs") {
        return "application/javascript; charset=utf-8";
    }
    if ext.eq_ignore_ascii_case("json") {
        return "application/json; charset=utf-8";
    }
    if ext.eq_ignore_ascii_case("apng") {
        return "image/png";
    }
    mime_guess::from_ext(ext)
        .first_raw()
        .unwrap_or("application/octet-stream")
}

/// Parse a single HTTP `Range: bytes=...` header against `file_len`.
///
/// Returns `None` for missing/multi-range/non-bytes headers (caller serves full 200),
/// `Some(Ok((start, end_inclusive)))` for a satisfiable range, or `Some(Err(()))` for 416.
fn parse_byte_range(raw: &str, file_len: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = raw.trim().strip_prefix("bytes=")?.trim();
    if spec.is_empty() || spec.contains(',') {
        return None;
    }
    let (start_str, end_str) = spec.split_once('-')?;
    let (start_str, end_str) = (start_str.trim(), end_str.trim());
    if file_len == 0 {
        return Some(Err(()));
    }
    if start_str.is_empty() {
        // Suffix byte range: bytes=-N
        let suffix: u64 = end_str.parse().ok()?;
        if suffix == 0 {
            return Some(Err(()));
        }
        let start = file_len.saturating_sub(suffix);
        return Some(Ok((start, file_len - 1)));
    }
    let start: u64 = start_str.parse().ok()?;
    if start >= file_len {
        return Some(Err(()));
    }
    let end = if end_str.is_empty() {
        file_len - 1
    } else {
        let parsed: u64 = end_str.parse().ok()?;
        if parsed < start {
            return Some(Err(()));
        }
        parsed.min(file_len - 1)
    };
    Some(Ok((start, end)))
}

/// Stream a file from disk with HTTP `Range` (`206 Partial Content`) support.
async fn serve_path_with_range(
    path: &Path,
    mime: &'static str,
    req_headers: &HeaderMap,
    extra_headers: &[(header::HeaderName, HeaderValue)],
) -> Response {
    let Ok(mut file) = tokio::fs::File::open(path).await else {
        return (StatusCode::NOT_FOUND, "Asset not found").into_response();
    };
    let Ok(meta) = file.metadata().await else {
        return (StatusCode::NOT_FOUND, "Asset not found").into_response();
    };
    let file_len = meta.len();

    let range_result = req_headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|raw| parse_byte_range(raw, file_len));

    match range_result {
        Some(Err(())) => {
            let mut res = (StatusCode::RANGE_NOT_SATISFIABLE, Body::empty()).into_response();
            let hdrs = res.headers_mut();
            hdrs.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            if let Ok(cr) = HeaderValue::from_str(&format!("bytes */{file_len}")) {
                hdrs.insert(header::CONTENT_RANGE, cr);
            }
            for (k, v) in extra_headers {
                hdrs.insert(k.clone(), v.clone());
            }
            res
        }
        Some(Ok((start, end))) => {
            if file.seek(SeekFrom::Start(start)).await.is_err() {
                return (StatusCode::INTERNAL_SERVER_ERROR, "Seek failed").into_response();
            }
            let chunk_len = end - start + 1;
            let stream = ReaderStream::new(file.take(chunk_len));
            let mut res = (StatusCode::PARTIAL_CONTENT, Body::from_stream(stream)).into_response();
            let hdrs = res.headers_mut();
            hdrs.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            hdrs.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            if let Ok(cr) = HeaderValue::from_str(&format!("bytes {start}-{end}/{file_len}")) {
                hdrs.insert(header::CONTENT_RANGE, cr);
            }
            if let Ok(cl) = HeaderValue::from_str(&chunk_len.to_string()) {
                hdrs.insert(header::CONTENT_LENGTH, cl);
            }
            for (k, v) in extra_headers {
                hdrs.insert(k.clone(), v.clone());
            }
            res
        }
        None => {
            let stream = ReaderStream::new(file);
            let mut res = (StatusCode::OK, Body::from_stream(stream)).into_response();
            let hdrs = res.headers_mut();
            hdrs.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
            hdrs.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            if let Ok(cl) = HeaderValue::from_str(&file_len.to_string()) {
                hdrs.insert(header::CONTENT_LENGTH, cl);
            }
            for (k, v) in extra_headers {
                hdrs.insert(k.clone(), v.clone());
            }
            res
        }
    }
}

async fn serve_file_response(path: &Path) -> Response {
    match tokio::fs::read(path).await {
        Ok(bytes) => {
            let mime = content_type_for_path(path);
            ([(header::CONTENT_TYPE, mime)], bytes).into_response()
        }
        Err(_) => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}

fn redirect_with_query(status: StatusCode, target_path: &str, uri: &Uri) -> Response {
    let location = match uri.query() {
        Some(q) if !q.is_empty() => format!("{}?{}", target_path, q),
        _ => target_path.to_string(),
    };
    match HeaderValue::from_str(&location) {
        Ok(val) => (status, [(header::LOCATION, val)]).into_response(),
        Err(_) => (StatusCode::BAD_REQUEST, "Invalid redirect target").into_response(),
    }
}

fn finalize_manage_response(
    state: &AppState,
    mut res: Response,
    set_cookie: Option<HeaderValue>,
    x_frame: &'static str,
    csp: &'static str,
) -> Response {
    if let Some(cookie_hdr) = set_cookie {
        res.headers_mut().append(header::SET_COOKIE, cookie_hdr);
    }
    if state.config.server.security_mode.is_strict() {
        let headers = res.headers_mut();
        headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static(x_frame));
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(csp),
        );
    }
    res
}

fn static_redirect(
    status: StatusCode,
    target: &'static str,
    preserve_query: bool,
) -> MethodRouter<Arc<AppState>> {
    get(move |uri: Uri| async move {
        if preserve_query {
            redirect_with_query(status, target, &uri)
        } else {
            (
                status,
                [(header::LOCATION, HeaderValue::from_static(target))],
            )
                .into_response()
        }
    })
}

fn is_manage_html_subpath(rel_path: &str) -> bool {
    if rel_path.contains('\0') || rel_path.contains('\\') {
        return false;
    }
    let trimmed = rel_path.trim_start_matches('/');
    let mut single_normal = None;
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(part) => {
                if single_normal.is_some() {
                    return false;
                }
                single_normal = Some(part);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return false,
        }
    }
    single_normal
        .and_then(|p| p.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("manage.html"))
}

async fn safe_join_subpath(plugin_dir: &Path, rel_path: &str) -> Option<PathBuf> {
    if rel_path.contains('\0') || rel_path.contains('\\') {
        return None;
    }
    let mut candidate = plugin_dir.to_path_buf();
    let trimmed = rel_path.trim_start_matches('/');
    if trimmed.is_empty() {
        candidate.push("plugin.html");
        return Some(candidate);
    }
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(part) => candidate.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    let canonical_base = tokio::fs::canonicalize(plugin_dir).await.ok()?;
    let canonical_target = tokio::fs::canonicalize(&candidate).await.ok()?;
    let meta = tokio::fs::metadata(&canonical_target).await.ok()?;
    (canonical_target.starts_with(&canonical_base) && meta.is_file()).then_some(canonical_target)
}

fn missing_plugin_response(state: &AppState, plugin: &str) -> Option<Response> {
    if is_valid_plugin_name(plugin) && state.plugins.contains(plugin) {
        None
    } else {
        Some((StatusCode::NOT_FOUND, "Plugin not found").into_response())
    }
}

async fn serve_admin_page(
    api::OptionalPeerIp(peer_ip): api::OptionalPeerIp,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Response {
    let set_cookie = match api::authorize_and_maybe_mint_manage_cookie(
        &headers,
        peer_ip,
        &state.config.server,
        &state.admin_sessions,
    ) {
        Ok(cookie) => cookie,
        Err(err) => return api::ApiError(err).into_response(),
    };
    let res = (
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        ADMIN_CONSOLE_HTML,
    )
        .into_response();
    finalize_manage_response(&state, res, set_cookie, "DENY", "frame-ancestors 'none'")
}

fn resolve_admin_scene_path_canonical(state: &AppState, raw_seg: &str) -> Option<String> {
    let seg = raw_seg.trim();
    if seg.is_empty() || seg == "0" || seg.eq_ignore_ascii_case("general") {
        return None;
    }
    if let Some(ref sc) = state.scene_store {
        return sc.resolve_scene_ref(seg).map(|r| r.url_key());
    }
    // Fallback when running minimal router without a SceneStore (e.g. static router unit test)
    if let Ok(id) = seg.parse::<u32>() {
        return (id > crate::scene::DEFAULT_SCENE_ID).then(|| id.to_string());
    }
    crate::scene::is_valid_scene_slug_syntax(seg).then(|| seg.to_ascii_lowercase())
}

async fn redirect_admin_scene_detail_to_canvas_manage(
    AxumPath(scene_ref): AxumPath<String>,
    State(state): State<Arc<AppState>>,
) -> Response {
    let Some(canonical_key) = resolve_admin_scene_path_canonical(&state, &scene_ref) else {
        return (StatusCode::NOT_FOUND, "Scene not found").into_response();
    };
    let target = format!("/canvas/m?scene={}", canonical_key);
    let mut res = StatusCode::FOUND.into_response();
    if let Ok(val) = HeaderValue::from_str(&target) {
        res.headers_mut().insert(header::LOCATION, val);
    }
    res
}

async fn redirect_plugin_root(
    AxumPath(plugin): AxumPath<String>,
    uri: Uri,
    State(state): State<Arc<AppState>>,
) -> Response {
    if let Some(err_res) = missing_plugin_response(&state, &plugin) {
        return err_res;
    }
    redirect_with_query(
        StatusCode::MOVED_PERMANENTLY,
        &format!("/{}/", plugin),
        &uri,
    )
}

async fn serve_plugin_view(
    AxumPath(plugin): AxumPath<String>,
    State(state): State<Arc<AppState>>,
) -> Response {
    if let Some(err_res) = missing_plugin_response(&state, &plugin) {
        return err_res;
    }
    let view_path = state.html_dir.join(&plugin).join("plugin.html");
    serve_file_response(&view_path).await
}

async fn serve_plugin_manage(
    AxumPath(plugin): AxumPath<String>,
    api::OptionalPeerIp(peer_ip): api::OptionalPeerIp,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Response {
    if let Some(err_res) = missing_plugin_response(&state, &plugin) {
        return err_res;
    }
    let set_cookie = match api::authorize_and_maybe_mint_manage_cookie(
        &headers,
        peer_ip,
        &state.config.server,
        &state.admin_sessions,
    ) {
        Ok(cookie) => cookie,
        Err(err) => return api::ApiError(err).into_response(),
    };
    let manage_path = state.html_dir.join(&plugin).join("manage.html");
    let res = if tokio::fs::metadata(&manage_path)
        .await
        .is_ok_and(|m| m.is_file())
    {
        serve_file_response(&manage_path).await
    } else {
        (
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            MANAGE_FALLBACK_HTML,
        )
            .into_response()
    };
    finalize_manage_response(
        &state,
        res,
        set_cookie,
        "SAMEORIGIN",
        "frame-ancestors 'self'",
    )
}

async fn redirect_plugin_manage_slash(
    AxumPath(plugin): AxumPath<String>,
    uri: Uri,
    State(state): State<Arc<AppState>>,
) -> Response {
    if let Some(err_res) = missing_plugin_response(&state, &plugin) {
        return err_res;
    }
    redirect_with_query(
        StatusCode::MOVED_PERMANENTLY,
        &format!("/{}/m", plugin),
        &uri,
    )
}

fn referer_first_segment(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(header::REFERER)?.to_str().ok()?.trim();
    let uri = raw.parse::<Uri>().ok()?;
    let seg = uri
        .path()
        .trim_matches('/')
        .split('/')
        .next()
        .filter(|s| !s.is_empty())?;
    Some(seg.to_string())
}

async fn serve_plugin_user_asset(
    AxumPath((plugin, filename)): AxumPath<(String, String)>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Response {
    let Some(info) = is_valid_plugin_name(&plugin)
        .then(|| state.plugins.get(&plugin))
        .flatten()
    else {
        return (StatusCode::NOT_FOUND, "Plugin not found").into_response();
    };
    if !is_valid_uploaded_filename(&filename) {
        return (StatusCode::NOT_FOUND, "Asset not found").into_response();
    }
    // Prevent cross-plugin hotlinking when a browser sends a Referer belonging to a different plugin
    if let Some(ref_seg) = referer_first_segment(&headers)
        && ref_seg != info.name
        && !matches!(ref_seg.as_str(), "scene" | "canvas" | "admin")
    {
        return (StatusCode::FORBIDDEN, "Cross-plugin asset access denied").into_response();
    }
    let Some((target_path, mime)) = state
        .asset_store
        .resolve_upload_path(&info.plugin_id, &filename)
        .await
    else {
        return (StatusCode::NOT_FOUND, "Asset not found").into_response();
    };
    let extra_headers = [
        (
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ),
        (
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("default-src 'none'; sandbox"),
        ),
    ];
    serve_path_with_range(&target_path, mime, &headers, &extra_headers).await
}

async fn serve_plugin_asset(
    AxumPath((plugin, subpath)): AxumPath<(String, String)>,
    headers: HeaderMap,
    uri: Uri,
    State(state): State<Arc<AppState>>,
) -> Response {
    if let Some(err_res) = missing_plugin_response(&state, &plugin) {
        return err_res;
    }
    if is_manage_html_subpath(&subpath) {
        return redirect_with_query(
            StatusCode::MOVED_PERMANENTLY,
            &format!("/{}/m", plugin),
            &uri,
        );
    }
    let plugin_dir = state.html_dir.join(&plugin);
    match safe_join_subpath(&plugin_dir, &subpath).await {
        Some(target) => {
            let mime = content_type_for_path(&target);
            serve_path_with_range(&target, mime, &headers, &[]).await
        }
        None => (StatusCode::NOT_FOUND, "Asset not found").into_response(),
    }
}

pub(crate) fn register_web_presence(
    state: &AppState,
    query: &PresenceQuery,
    headers: &HeaderMap,
    peer_ip: Option<IpAddr>,
) -> Option<InstanceGuard> {
    if query.is_desktop_overlay() {
        return None;
    }
    let raw_plugin = query
        .plugin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    let info = state
        .plugins
        .get(raw_plugin)
        .or_else(|| state.plugins.resolve_target(None, raw_plugin))?;
    let scene_id = state.scene_store.as_ref().map_or_else(
        || {
            crate::scene::parse_scene_query(query.scene.as_deref())
                .unwrap_or(crate::scene::DEFAULT_SCENE_ID)
        },
        |sc| sc.resolve_effective_read_scene_ref(query.scene.as_deref()),
    );
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok());
    let client_type = classify_web_client(ua, query.is_obs_injected(), peer_ip);
    Some(state.instances.connect_web(
        query.instance_id.as_deref(),
        &info.name,
        &info.plugin_id,
        scene_id,
        query.page_kind(),
        client_type,
    ))
}

#[derive(Clone, Copy)]
enum WsKind {
    ChannelA,
    ChannelB,
    Heartbeat,
}

fn ws_route(kind: WsKind) -> MethodRouter<Arc<AppState>> {
    get(
        move |ws: WebSocketUpgrade,
              api::OptionalPeerIp(peer_ip): api::OptionalPeerIp,
              headers: HeaderMap,
              Query(query): Query<PresenceQuery>,
              State(state): State<Arc<AppState>>| async move {
            ws.on_upgrade(move |socket| async move {
                let _presence = register_web_presence(&state, &query, &headers, peer_ip);
                match kind {
                    WsKind::ChannelA => handle_ws_a(socket, state).await,
                    WsKind::ChannelB => handle_ws_b(socket, state).await,
                    WsKind::Heartbeat => handle_ws_heartbeat(socket, state).await,
                }
            })
        },
    )
}

async fn send_ws_json<T: serde::Serialize>(socket: &mut WebSocket, payload: &T) -> bool {
    let Ok(json) = serde_json::to_string(payload) else {
        return true;
    };
    socket.send(Message::Text(json.into())).await.is_ok()
}

async fn run_ws_broadcast_loop<T, F>(
    socket: &mut WebSocket,
    mut rx: broadcast::Receiver<T>,
    cancel: &CancellationToken,
    mut on_lagged: F,
) where
    T: Clone + serde::Serialize,
    F: FnMut(u64) -> Option<T>,
{
    let mut ping_interval = tokio::time::interval(std::time::Duration::from_secs(15));
    ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ping_interval.tick().await;

    loop {
        tokio::select! {
            _ = cancel.cancelled() => {
                let _ = socket.send(Message::Close(None)).await;
                break;
            }
            _ = ping_interval.tick() => {
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
            recv = rx.recv() => match recv {
                Ok(msg) => {
                    if !send_ws_json(socket, &msg).await {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(skipped)) => {
                    if let Some(recovery) = on_lagged(skipped)
                        && !send_ws_json(socket, &recovery).await
                    {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Closed) => break,
            },
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                _ => {}
            },
        }
    }
}

async fn handle_ws_a(mut socket: WebSocket, state: Arc<AppState>) {
    let rx = state.hub.subscribe_ws();

    // Send initial Snapshot frame immediately upon connection
    let initial = ChannelAMessage::Snapshot(state.hub.snapshot());
    if !send_ws_json(&mut socket, &initial).await {
        return;
    }

    run_ws_broadcast_loop(&mut socket, rx, &state.cancel, |skipped| {
        log::warn!(
            "/ws client lagged by {} messages, resending Snapshot",
            skipped
        );
        Some(ChannelAMessage::Snapshot(state.hub.snapshot()))
    })
    .await;
}

fn resolve_server_active_scene(state: &AppState) -> u32 {
    let raw = state
        .state_store
        .as_ref()
        .map_or(crate::scene::DEFAULT_SCENE_ID, |s| s.active_scene());
    state
        .scene_store
        .as_ref()
        .map_or(crate::scene::DEFAULT_SCENE_ID, |sc| {
            sc.resolve_effective_read_scene(Some(raw))
        })
}

fn resolve_server_active_scene_slug(state: &AppState, scene_id: u32) -> Option<String> {
    if scene_id == crate::scene::DEFAULT_SCENE_ID {
        return None;
    }
    state
        .scene_store
        .as_ref()
        .and_then(|sc| sc.slug_for_id(scene_id))
}

async fn handle_ws_heartbeat(mut socket: WebSocket, state: Arc<AppState>) {
    let mut last_scene = resolve_server_active_scene(&state);
    let initial = serde_json::json!({
        "type": "connected",
        "active_scene": last_scene,
        "active_scene_slug": resolve_server_active_scene_slug(&state, last_scene),
    });
    if !send_ws_json(&mut socket, &initial).await {
        return;
    }

    let mut state_rx = state.state_store.as_ref().map(|s| s.subscribe());
    let mut ping_interval = tokio::time::interval(std::time::Duration::from_secs(15));
    ping_interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ping_interval.tick().await;

    loop {
        tokio::select! {
            _ = state.cancel.cancelled() => {
                let _ = socket.send(Message::Close(None)).await;
                break;
            }
            _ = ping_interval.tick() => {
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
            changed = async {
                match state_rx.as_mut() {
                    Some(rx) => rx.changed().await,
                    None => std::future::pending().await,
                }
            } => {
                if changed.is_err() {
                    break;
                }
                if let Some(rx) = state_rx.as_mut() {
                    let _ = rx.borrow_and_update();
                }
                let next_scene = resolve_server_active_scene(&state);
                if next_scene != last_scene {
                    last_scene = next_scene;
                    let msg = serde_json::json!({
                        "type": "active_scene",
                        "active_scene": next_scene,
                        "active_scene_slug": resolve_server_active_scene_slug(&state, next_scene),
                    });
                    if !send_ws_json(&mut socket, &msg).await {
                        break;
                    }
                }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                _ => {}
            },
        }
    }
}

async fn handle_ws_b(mut socket: WebSocket, state: Arc<AppState>) {
    let rx = state.event_tx.subscribe();

    // Send latest RoomInfo metadata immediately upon connecting to /ws/ev
    let initial_info = ChannelBMessage::RoomInfo(Box::new(state.hub.room_info_event()));
    if !send_ws_json(&mut socket, &initial_info).await {
        return;
    }

    run_ws_broadcast_loop(&mut socket, rx, &state.cancel, |skipped| {
        log::warn!("/ws/ev client lagged by {} batches", skipped);
        None
    })
    .await;
}

/// Build the unified Axum router serving `/` (status & index), `/admin` (301 -> `/`),
/// `/admin/plugins`, `/admin/acl`, `/admin/data`, `/admin/scene*` (302 -> `/canvas/m`),
/// `/sdk/dambo.js`, `/ws`, `/ws/ev`, `/ws/hb`, `/api/v1/*`,
/// `/{plugin}` (301), `/{plugin}/`, `/{plugin}/m`, `/{plugin}/m/` (301), and `/{plugin}/{*path}`.
pub fn build_router(state: Arc<AppState>) -> Router {
    let api = api::api_router(state.clone());
    Router::new()
        .route("/", get(serve_admin_page))
        .route(
            "/admin",
            static_redirect(StatusCode::MOVED_PERMANENTLY, "/", true),
        )
        .route(
            "/admin/",
            static_redirect(StatusCode::MOVED_PERMANENTLY, "/", true),
        )
        .route("/admin/plugins", get(serve_admin_page))
        .route(
            "/admin/plugins/",
            static_redirect(StatusCode::MOVED_PERMANENTLY, "/admin/plugins", true),
        )
        .route("/admin/acl", get(serve_admin_page))
        .route(
            "/admin/acl/",
            static_redirect(StatusCode::MOVED_PERMANENTLY, "/admin/acl", true),
        )
        .route("/admin/data", get(serve_admin_page))
        .route(
            "/admin/data/",
            static_redirect(StatusCode::MOVED_PERMANENTLY, "/admin/data", true),
        )
        .route(
            "/admin/scene",
            static_redirect(StatusCode::FOUND, "/canvas/m", true),
        )
        .route(
            "/admin/scene/",
            static_redirect(StatusCode::FOUND, "/canvas/m", true),
        )
        .route(
            "/admin/scene/new",
            static_redirect(StatusCode::FOUND, "/canvas/m?action=new", false),
        )
        .route(
            "/admin/scene/new/",
            static_redirect(StatusCode::FOUND, "/canvas/m?action=new", false),
        )
        .route(
            "/admin/scene/{id}",
            get(redirect_admin_scene_detail_to_canvas_manage),
        )
        .route(
            "/admin/scene/{id}/",
            get(redirect_admin_scene_detail_to_canvas_manage),
        )
        .route("/sdk/dambo.js", get(serve_sdk_js))
        .route(
            "/sdk/shared/theme.css",
            get(|| serve_static_asset("text/css; charset=utf-8", SHARED_THEME_CSS)),
        )
        .route(
            "/sdk/shared/manage-kit.css",
            get(|| serve_static_asset("text/css; charset=utf-8", SHARED_MANAGE_KIT_CSS)),
        )
        .route(
            "/sdk/shared/manage-kit.js",
            get(|| {
                serve_static_asset(
                    "application/javascript; charset=utf-8",
                    SHARED_MANAGE_KIT_JS,
                )
            }),
        )
        .route("/ws", ws_route(WsKind::ChannelA))
        .route("/ws/ev", ws_route(WsKind::ChannelB))
        .route("/ws/hb", ws_route(WsKind::Heartbeat))
        .nest_service("/api/v1", api)
        .route("/{plugin}", get(redirect_plugin_root))
        .route("/{plugin}/", get(serve_plugin_view))
        .route("/{plugin}/m", get(serve_plugin_manage))
        .route("/{plugin}/m/", get(redirect_plugin_manage_slash))
        .route("/{plugin}/_assets/{filename}", get(serve_plugin_user_asset))
        .route("/{plugin}/{*path}", get(serve_plugin_asset))
        .layer(middleware::from_fn(no_cache_middleware))
        .with_state(state)
}

/// Structured listener bind error surfaced before spawning background server loops.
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
        if self.kind == std::io::ErrorKind::AddrInUse {
            write!(
                f,
                "Port {} is already in use (another Dambo instance or service may be running): {}",
                self.addr, self.source
            )
        } else {
            write!(
                f,
                "Failed to bind dambo server to {}: {}",
                self.addr, self.source
            )
        }
    }
}

impl std::error::Error for ServerBindError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(&self.source)
    }
}

/// Already-bound HTTP/WS listeners ready to hand off to [`serve_bound`].
pub struct BoundServer {
    primary: TcpListener,
    companion: Option<TcpListener>,
}

async fn bind_companion_listener(
    companion_addr: SocketAddr,
    fail_on_addr_in_use: bool,
    bound_addr: SocketAddr,
    dual_stack: bool,
) -> std::result::Result<Option<TcpListener>, ServerBindError> {
    match TcpListener::bind(companion_addr).await {
        Ok(l) => {
            if dual_stack {
                log::info!("🔁 Dual-stack localhost listener bound on http://{companion_addr}");
            } else {
                log::info!(
                    "🔁 Companion loopback listener bound on http://{companion_addr} for local desktop overlay & management access"
                );
            }
            Ok(Some(l))
        }
        Err(e) if fail_on_addr_in_use && e.kind() == std::io::ErrorKind::AddrInUse => {
            Err(ServerBindError::new(companion_addr, e))
        }
        Err(e) => {
            if dual_stack {
                log::debug!("Skipping dual-stack localhost listener on {companion_addr} ({e})");
            } else {
                log::warn!(
                    "⚠️ Could not bind companion loopback listener on {companion_addr} ({e}); local overlays will fall back to {bound_addr}"
                );
            }
            Ok(None)
        }
    }
}

/// Bind primary HTTP/WS listener (and companion loopback listener when applicable) before spawning serve loops.
pub async fn bind_server(
    config_host: &str,
    addr: SocketAddr,
    loopback_accessible: Option<&AtomicBool>,
) -> std::result::Result<BoundServer, ServerBindError> {
    let primary = TcpListener::bind(addr)
        .await
        .map_err(|e| ServerBindError::new(addr, e))?;
    let bound_addr = primary.local_addr().unwrap_or(addr);
    log::info!("🌐 Dambo HTTP & WS server listening on http://{bound_addr}");

    let trimmed_host = config_host.trim();
    let host_is_localhost =
        trimmed_host.is_empty() || trimmed_host.eq_ignore_ascii_case("localhost");
    let primary_is_local = bound_addr.ip().is_loopback() || bound_addr.ip().is_unspecified();

    let companion = if host_is_localhost && bound_addr.ip().is_loopback() {
        let companion_ip = match bound_addr {
            SocketAddr::V4(_) => IpAddr::V6(Ipv6Addr::LOCALHOST),
            SocketAddr::V6(_) => IpAddr::V4(Ipv4Addr::LOCALHOST),
        };
        bind_companion_listener(
            SocketAddr::new(companion_ip, bound_addr.port()),
            addr.port() != 0,
            bound_addr,
            true,
        )
        .await?
    } else if !primary_is_local {
        let companion_ip = match bound_addr {
            SocketAddr::V4(_) => IpAddr::V4(Ipv4Addr::LOCALHOST),
            SocketAddr::V6(_) => IpAddr::V6(Ipv6Addr::LOCALHOST),
        };
        bind_companion_listener(
            SocketAddr::new(companion_ip, bound_addr.port()),
            false,
            bound_addr,
            false,
        )
        .await?
    } else {
        None
    };

    if let Some(flag) = loopback_accessible {
        flag.store(primary_is_local || companion.is_some(), Ordering::Release);
    }

    Ok(BoundServer { primary, companion })
}

/// Serve already-bound HTTP & dual WebSocket listeners until cancelled.
pub async fn serve_bound(
    state: Arc<AppState>,
    bound: BoundServer,
    cancel: CancellationToken,
) -> Result<()> {
    let router = build_router(state);
    if let Some(companion) = bound.companion {
        let primary_cancel = cancel.child_token();
        let companion_cancel = cancel.child_token();
        let (res_primary, res_companion) = tokio::join!(
            axum::serve(
                bound.primary,
                router
                    .clone()
                    .into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(primary_cancel.cancelled_owned()),
            axum::serve(
                companion,
                router.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .with_graceful_shutdown(companion_cancel.cancelled_owned()),
        );
        res_primary.context("Axum primary server error")?;
        res_companion.context("Axum companion loopback server error")?;
    } else {
        axum::serve(
            bound.primary,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(cancel.cancelled_owned())
        .await
        .context("Axum server error")?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::FeedConfig;
    use crate::model::{EventBatchData, EventItem};
    use crate::test_util::{
        TempDirGuard, assert_tokens, sample_event, sample_room_info, write_plugin_raw,
    };
    use futures_util::StreamExt;
    use std::fs;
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

    type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;
    async fn ws_next<T: serde::de::DeserializeOwned>(ws: &mut Ws) -> T {
        serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap()).unwrap()
    }

    #[tokio::test]
    async fn test_http_static_nocache_redirects_manage_and_dual_ws() {
        let dir = TempDirGuard::new("srv_test");
        let td = write_plugin_raw(&dir, "transparent-danmu", None, false);
        fs::write(td.join("style.css"), "body { color: white; }").unwrap();
        write_plugin_raw(&dir, "list", None, false);
        let custom = write_plugin_raw(&dir, "custom", None, true);
        fs::write(custom.join("app.js"), "console.log('custom');").unwrap();
        write_plugin_raw(&dir, "admin", None, true);
        fs::create_dir_all(dir.join("legacy-index")).unwrap();
        fs::write(dir.join("legacy-index/index.html"), "<html>Legacy</html>").unwrap();

        let mut cfg = Config::default();
        cfg.server.host = "127.0.0.1".into();
        cfg.server.security_mode = crate::config::SecurityMode::Strict;
        cfg.server.html_dir = dir.to_string_lossy().into();

        let hub = Arc::new(StateHub::new(&FeedConfig::default()));
        let mut info = sample_room_info(21452505, "主播A", 1, Some(1763280000));
        info.short_id = 512;
        hub.set_room_info(info, true);

        let (event_tx, _) = broadcast::channel(64);
        let cancel = CancellationToken::new();
        let state = Arc::new(AppState {
            config: Arc::new(cfg),
            plugins: Arc::new(PluginRegistry::new(dir.to_path_buf())),
            plugin_store: crate::db::open_plugin_store_at(&dir.join("plugins.redb")).unwrap(),
            asset_store: Arc::new(AssetStore::new(dir.join("var/assets"), Default::default())),
            plugin_hub: Arc::new(WebEventHub::new()),
            instances: Arc::new(InstanceRegistry::new()),
            admin_sessions: Arc::new(AdminSessionStore::new()),
            hub: hub.clone(),
            event_tx: event_tx.clone(),
            recorder: None,
            auth: None,
            collector: None,
            event_engine: None,
            state_store: None,
            scene_store: None,
            last_danmaku_sent_at: Arc::new(std::sync::Mutex::new(None)),
            started_at: std::time::Instant::now(),
            started_at_ms: 0,
            html_dir: dir.to_path_buf(),
            cancel: cancel.clone(),
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = build_router(state).into_make_service_with_connect_info::<SocketAddr>();
        let c_srv = cancel.clone();
        let srv = tokio::spawn(async move {
            let s = axum::serve(listener, router);
            s.with_graceful_shutdown(c_srv.cancelled_owned())
                .await
                .unwrap();
        });

        const NC: &str = "cache-control: no-store, no-cache, must-revalidate";
        const SO: &str =
            "x-frame-options: sameorigin|content-security-policy: frame-ancestors 'self'";
        const DENY: &str = "cache-control: no-store, no-cache, must-revalidate|x-frame-options: deny|content-security-policy: frame-ancestors 'none'";
        const R301: &str = "301 Moved Permanently";
        const R302: &str = "302 Found";

        for (path, ml, mr) in [
            ("/admin/plugins", "", "id=\"dambo-admin-root\""),
            (
                "/transparent-danmu/plugin.html",
                "",
                "<h1>transparent-danmu</h1>",
            ),
            ("/transparent-danmu/", NC, "<h1>transparent-danmu</h1>"),
            ("/transparent-danmu/style.css", "", "body { color: white; }"),
            ("/custom/m", SO, "<h1>custom manage</h1>"),
            ("/list/m", SO, "dambo-manage-root"),
            ("/custom/app.js", "", "console.log('custom');"),
            (
                "/sdk/dambo.js",
                NC,
                "class DamboClient|function connect(options)",
            ),
        ] {
            let res = http_get(addr, path).await;
            assert!(res.contains("200 OK"), "{path}: {res}");
            assert_tokens(path, &res.to_lowercase(), ml, "");
            assert_tokens(path, &res, mr, "");
        }
        let root = http_get(addr, "/?debug=1").await;
        assert!(root.contains("200 OK"));
        assert_tokens("/", &root.to_lowercase(), DENY, "location:");
        assert_tokens(
            "/",
            &root,
            "id=\"dambo-admin-root\"",
            "<h1>admin</h1>|OBS Default",
        );
        let sdk = http_get(addr, "/sdk/dambo.js").await.to_lowercase();
        assert!(sdk.contains("application/javascript"));

        for (path, status, loc) in [
            ("/admin?foo=1", R301, "/?foo=1"),
            ("/admin/", R301, "/\r\n"),
            ("/admin/plugins/", R301, "/admin/plugins\r\n"),
            ("/admin/scene", R302, "/canvas/m\r\n"),
            ("/admin/scene/new", R302, "/canvas/m?action=new\r\n"),
            ("/admin/scene/CHAT/", R302, "/canvas/m?scene=chat\r\n"),
            ("/admin/scene/1", R302, "/canvas/m?scene=1\r\n"),
            (
                "/list?timeout=60&solvable=true",
                R301,
                "/list/?timeout=60&solvable=true",
            ),
            ("/custom/m/?tab=acl", R301, "/custom/m?tab=acl"),
            ("/custom/manage.html?tab=acl", R301, "/custom/m?tab=acl"),
            ("/custom/./manage.html?tab=data", R301, "/custom/m?tab=data"),
            ("/custom/MANAGE.HTML", R301, "/custom/m"),
            ("/list/manage.html", R301, "/list/m"),
        ] {
            let res = http_get(addr, path).await;
            assert!(res.contains(status), "{path}: expected {status}");
            let want_loc = format!("location: {loc}");
            assert!(
                res.to_lowercase().contains(&want_loc),
                "{path}: missing {want_loc}"
            );
            assert!(
                !res.contains("<h1>custom manage</h1>"),
                "{path}: leaked body"
            );
        }

        for (path, no_cookie) in [
            ("/admin/scene/0", true),
            ("/admin/scene/general", true),
            ("/admin/scene/bad!slug", true),
            ("/admin/m", true),
            ("/admin/plugin.html", false),
            ("/legacy-index/", false),
            ("/transparent-danmu/..%2F..%2Fetc%2Fpasswd", false),
        ] {
            let res = http_get(addr, path).await;
            assert!(res.contains("404 Not Found"), "{path}");
            assert!(
                !no_cookie || !res.to_lowercase().contains("set-cookie:"),
                "{path}"
            );
        }

        // Dual WebSocket: /ws Snapshot + Event, /ws/ev RoomInfo + EventBatch
        let (mut ws_a, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws"))
            .await
            .unwrap();
        let snap: ChannelAMessage = ws_next(&mut ws_a).await;
        assert!(matches!(snap, ChannelAMessage::Snapshot(s) if s.room_id == 21452505 && s.is_live));
        hub.push_event(&sample_event(1, "chat", "测试弹幕"));
        let ev: ChannelAMessage = ws_next(&mut ws_a).await;
        assert!(matches!(ev, ChannelAMessage::Event(i) if i.content == "测试弹幕"));

        let (mut ws_b, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/ws/ev"))
            .await
            .unwrap();
        let ri: ChannelBMessage = ws_next(&mut ws_b).await;
        assert!(
            matches!(ri, ChannelBMessage::RoomInfo(r) if r.kind == "room_info" && r.seq == 0 && r.room_id == 21452505 && r.short_id == Some(512) && r.live_status == Some(1))
        );
        let item = EventItem {
            seq: 1,
            kind: "chat".into(),
            uid: 42,
            uname: "观众甲".into(),
            medal_level: 12,
            content: "666".into(),
            count: 5,
            sample_users: vec!["观众甲".into()],
            ..Default::default()
        };
        let batch = EventBatchData {
            batch_id: 1,
            room_id: 21452505,
            room_uname: "主播A".into(),
            priority: 0,
            timestamp: 1763280002500,
            events: vec![item],
        };
        event_tx.send(ChannelBMessage::EventBatch(batch)).unwrap();
        let eb: ChannelBMessage = ws_next(&mut ws_b).await;
        assert!(
            matches!(eb, ChannelBMessage::EventBatch(b) if b.batch_id == 1 && b.events[0].count == 5)
        );

        cancel.cancel();
        let _ = srv.await;
    }

    #[test]
    fn test_embedded_assets_security_and_contracts() {
        let sdk = "VERSION: '2.0.0'|class DamboClient|class DamboError|function connect(options)|plugin: pluginApi|scene: sceneApi|config: configApi|storage: storageApi|acl: aclApi|assets: assetsApi|system: systemApi";
        let m_ok = "id=\"dambo-manage-root\"|/sdk/dambo.js|Dambo.config|Dambo.acl|Dambo.plugin.unlockManage|Dambo.plugin.contract|is-embedded";
        let m_no = "innerHTML|no-referrer|fetch(|href=\"/admin\"|href=\"/\"|<a |open-view-link|Dambo.system";
        let a_ok = "id=\"dambo-admin-root\"|instances.changed|/admin/plugins|/canvas/m|embed=1|__TAURI_INTERNALS__|/api/v1/events?mode=admin|/api/v1/system/status|/api/v1/scenes|/api/v1/acl|/api/v1/admin/acl";
        let a_no = "room-switch-form|danmaku-form|/admin/scenes|id=\"link-portal\"|drawer-preview-link|innerHTML|no-referrer";
        for (name, content, must, forbid) in [
            ("sdk", DAMBO_SDK_JS, sdk, "let rootPlugin = 'default'"),
            ("manage_fallback", MANAGE_FALLBACK_HTML, m_ok, m_no),
            ("admin_console", ADMIN_CONSOLE_HTML, a_ok, a_no),
        ] {
            assert_tokens(name, content, must, forbid);
        }
    }

    #[test]
    fn test_content_type_and_manage_subpath_edge_cases() {
        for (file, mime) in [
            ("INDEX.HTML", "text/html; charset=utf-8"),
            ("app.Js", "application/javascript; charset=utf-8"),
            ("font.WOFF2", "font/woff2"),
            ("README", "application/octet-stream"),
            ("archive.tar.gz", "application/gzip"),
        ] {
            assert_eq!(content_type_for_path(Path::new(file)), mime, "file={file}");
        }
        for (sub, exp) in [
            ("./Manage.HTML", true),
            ("/manage.html", true),
            ("sub/manage.html", false),
            ("../manage.html", false),
            ("manage.html\0", false),
            ("manage.html\\evil", false),
        ] {
            assert_eq!(is_manage_html_subpath(sub), exp, "sub={sub}");
        }
    }

    #[tokio::test]
    async fn test_serve_path_with_range_supports_full_partial_and_unsatisfiable() {
        let dir = TempDirGuard::new("server_range_test");
        let file = dir.join("sample.mp4");
        let payload = b"0123456789abcdefghij";
        std::fs::write(&file, payload).unwrap();

        // 1. Full 200 response advertises Accept-Ranges
        let res_full = serve_path_with_range(&file, "video/mp4", &HeaderMap::new(), &[]).await;
        assert_eq!(res_full.status(), StatusCode::OK);
        assert_eq!(
            res_full.headers().get(header::ACCEPT_RANGES).unwrap(),
            "bytes"
        );
        assert_eq!(
            res_full.headers().get(header::CONTENT_LENGTH).unwrap(),
            "20"
        );
        let body_full = axum::body::to_bytes(res_full.into_body(), 1024)
            .await
            .unwrap();
        assert_eq!(&body_full[..], payload);

        // 2. Partial 206 response returns requested slice
        let mut range_hdrs = HeaderMap::new();
        range_hdrs.insert(header::RANGE, HeaderValue::from_static("bytes=4-9"));
        let res_part = serve_path_with_range(&file, "video/mp4", &range_hdrs, &[]).await;
        assert_eq!(res_part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            res_part.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes 4-9/20"
        );
        assert_eq!(res_part.headers().get(header::CONTENT_LENGTH).unwrap(), "6");
        let body_part = axum::body::to_bytes(res_part.into_body(), 1024)
            .await
            .unwrap();
        assert_eq!(&body_part[..], b"456789");

        // 3. Suffix range bytes=-4
        let mut suffix_hdrs = HeaderMap::new();
        suffix_hdrs.insert(header::RANGE, HeaderValue::from_static("bytes=-4"));
        let res_suf = serve_path_with_range(&file, "video/mp4", &suffix_hdrs, &[]).await;
        assert_eq!(res_suf.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            res_suf.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes 16-19/20"
        );
        let body_suf = axum::body::to_bytes(res_suf.into_body(), 1024)
            .await
            .unwrap();
        assert_eq!(&body_suf[..], b"ghij");

        // 4. Out-of-bounds range returns 416
        let mut bad_hdrs = HeaderMap::new();
        bad_hdrs.insert(header::RANGE, HeaderValue::from_static("bytes=100-200"));
        let res_bad = serve_path_with_range(&file, "video/mp4", &bad_hdrs, &[]).await;
        assert_eq!(res_bad.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(
            res_bad.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes */20"
        );
    }
}
