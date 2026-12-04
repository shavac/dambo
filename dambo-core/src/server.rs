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
use axum::routing::get;
use http::{HeaderMap, HeaderValue, Request, StatusCode, Uri, header};
use pekv_web::{WebEventHub, WebStateStore};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::net::TcpListener;
use tokio::sync::broadcast;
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
    if trimmed.is_empty()
        || trimmed == "0.0.0.0"
        || trimmed == "::"
        || trimmed == "[::]"
        || trimmed == "::1"
        || trimmed == "[::1]"
    {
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
    const MIME_TYPES: &[(&[&str], &str)] = &[
        (&["html", "htm"], "text/html; charset=utf-8"),
        (&["css"], "text/css; charset=utf-8"),
        (&["js", "mjs"], "application/javascript; charset=utf-8"),
        (&["json"], "application/json; charset=utf-8"),
        (&["svg"], "image/svg+xml"),
        (&["png", "apng"], "image/png"),
        (&["jpg", "jpeg"], "image/jpeg"),
        (&["gif"], "image/gif"),
        (&["webp"], "image/webp"),
        (&["ico"], "image/x-icon"),
        (&["woff2"], "font/woff2"),
        (&["woff"], "font/woff"),
        (&["ttf"], "font/ttf"),
        (&["mp3"], "audio/mpeg"),
        (&["wav"], "audio/wav"),
    ];
    MIME_TYPES
        .iter()
        .find(|(exts, _)| {
            exts.iter()
                .any(|candidate| ext.eq_ignore_ascii_case(candidate))
        })
        .map_or("application/octet-stream", |&(_, mime)| mime)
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

fn attach_frame_headers(
    mut res: Response,
    x_frame_options: &'static str,
    csp: &'static str,
) -> Response {
    let headers = res.headers_mut();
    headers.insert(
        header::X_FRAME_OPTIONS,
        HeaderValue::from_static(x_frame_options),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(csp),
    );
    res
}

fn attach_admin_security_headers(res: Response) -> Response {
    attach_frame_headers(res, "DENY", "frame-ancestors 'none'")
}

fn attach_manage_security_headers(res: Response) -> Response {
    attach_frame_headers(res, "SAMEORIGIN", "frame-ancestors 'self'")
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
    let mut res = (
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        ADMIN_CONSOLE_HTML,
    )
        .into_response();
    if let Some(cookie_hdr) = set_cookie {
        res.headers_mut().append(header::SET_COOKIE, cookie_hdr);
    }
    if state.config.server.security_mode.is_strict() {
        attach_admin_security_headers(res)
    } else {
        res
    }
}

async fn redirect_admin_to_root(uri: Uri) -> Response {
    redirect_with_query(StatusCode::MOVED_PERMANENTLY, "/", &uri)
}

async fn redirect_admin_plugins_slash(uri: Uri) -> Response {
    redirect_with_query(StatusCode::MOVED_PERMANENTLY, "/admin/plugins", &uri)
}

async fn redirect_admin_acl_slash(uri: Uri) -> Response {
    redirect_with_query(StatusCode::MOVED_PERMANENTLY, "/admin/acl", &uri)
}

async fn redirect_admin_data_slash(uri: Uri) -> Response {
    redirect_with_query(StatusCode::MOVED_PERMANENTLY, "/admin/data", &uri)
}

async fn redirect_admin_scene_to_canvas_manage(uri: Uri) -> Response {
    redirect_with_query(StatusCode::FOUND, "/canvas/m", &uri)
}

async fn redirect_admin_scene_new_to_canvas_manage() -> Response {
    (
        StatusCode::FOUND,
        [(
            header::LOCATION,
            HeaderValue::from_static("/canvas/m?action=new"),
        )],
    )
        .into_response()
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
    let mut res = if tokio::fs::metadata(&manage_path)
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
    if let Some(cookie_hdr) = set_cookie {
        res.headers_mut().append(header::SET_COOKIE, cookie_hdr);
    }
    if state.config.server.security_mode.is_strict() {
        attach_manage_security_headers(res)
    } else {
        res
    }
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
        && ref_seg != "scene"
        && ref_seg != "canvas"
        && ref_seg != "admin"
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
    match tokio::fs::read(&target_path).await {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, HeaderValue::from_static(mime)),
                (
                    header::X_CONTENT_TYPE_OPTIONS,
                    HeaderValue::from_static("nosniff"),
                ),
                (
                    header::CONTENT_SECURITY_POLICY,
                    HeaderValue::from_static("default-src 'none'; sandbox"),
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Asset not found").into_response(),
    }
}

async fn serve_plugin_asset(
    AxumPath((plugin, subpath)): AxumPath<(String, String)>,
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
        Some(target) => serve_file_response(&target).await,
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

async fn ws_channel_a(
    ws: WebSocketUpgrade,
    api::OptionalPeerIp(peer_ip): api::OptionalPeerIp,
    headers: HeaderMap,
    Query(query): Query<PresenceQuery>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| async move {
        let _presence = register_web_presence(&state, &query, &headers, peer_ip);
        handle_ws_a(socket, state).await;
    })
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

async fn ws_channel_b(
    ws: WebSocketUpgrade,
    api::OptionalPeerIp(peer_ip): api::OptionalPeerIp,
    headers: HeaderMap,
    Query(query): Query<PresenceQuery>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| async move {
        let _presence = register_web_presence(&state, &query, &headers, peer_ip);
        handle_ws_b(socket, state).await;
    })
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

/// Lightweight WebSocket heartbeat & active-scene push channel (`/ws/hb`).
/// Avoids occupying browser HTTP/1.1 6-connection SSE slots while tracking active plugin instances
/// and pushing live `active_scene` changes to follow-mode pages such as `/canvas/`.
async fn ws_heartbeat(
    ws: WebSocketUpgrade,
    api::OptionalPeerIp(peer_ip): api::OptionalPeerIp,
    headers: HeaderMap,
    Query(query): Query<PresenceQuery>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| async move {
        let _presence = register_web_presence(&state, &query, &headers, peer_ip);
        handle_ws_heartbeat(socket, state).await;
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
        .route("/admin", get(redirect_admin_to_root))
        .route("/admin/", get(redirect_admin_to_root))
        .route("/admin/plugins", get(serve_admin_page))
        .route("/admin/plugins/", get(redirect_admin_plugins_slash))
        .route("/admin/acl", get(serve_admin_page))
        .route("/admin/acl/", get(redirect_admin_acl_slash))
        .route("/admin/data", get(serve_admin_page))
        .route("/admin/data/", get(redirect_admin_data_slash))
        .route("/admin/scene", get(redirect_admin_scene_to_canvas_manage))
        .route("/admin/scene/", get(redirect_admin_scene_to_canvas_manage))
        .route(
            "/admin/scene/new",
            get(redirect_admin_scene_new_to_canvas_manage),
        )
        .route(
            "/admin/scene/new/",
            get(redirect_admin_scene_new_to_canvas_manage),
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
        .route("/ws", get(ws_channel_a))
        .route("/ws/ev", get(ws_channel_b))
        .route("/ws/hb", get(ws_heartbeat))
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
    log::info!(
        "🌐 Dambo HTTP & WS server listening on http://{}",
        bound_addr
    );

    let trimmed_host = config_host.trim();
    let host_is_localhost =
        trimmed_host.is_empty() || trimmed_host.eq_ignore_ascii_case("localhost");
    let primary_is_local = bound_addr.ip().is_loopback() || bound_addr.ip().is_unspecified();

    let companion = if host_is_localhost && bound_addr.ip().is_loopback() {
        let companion_ip = match bound_addr {
            SocketAddr::V4(_) => IpAddr::V6(Ipv6Addr::LOCALHOST),
            SocketAddr::V6(_) => IpAddr::V4(Ipv4Addr::LOCALHOST),
        };
        let companion_addr = SocketAddr::new(companion_ip, bound_addr.port());
        match TcpListener::bind(companion_addr).await {
            Ok(l) => {
                log::info!(
                    "🔁 Dual-stack localhost listener bound on http://{}",
                    companion_addr
                );
                Some(l)
            }
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && addr.port() != 0 => {
                return Err(ServerBindError::new(companion_addr, e));
            }
            Err(e) => {
                log::debug!(
                    "Skipping dual-stack localhost listener on {} ({})",
                    companion_addr,
                    e
                );
                None
            }
        }
    } else if !primary_is_local {
        let companion_ip = match bound_addr {
            SocketAddr::V4(_) => IpAddr::V4(Ipv4Addr::LOCALHOST),
            SocketAddr::V6(_) => IpAddr::V6(Ipv6Addr::LOCALHOST),
        };
        let companion_addr = SocketAddr::new(companion_ip, bound_addr.port());
        match TcpListener::bind(companion_addr).await {
            Ok(l) => {
                log::info!(
                    "🔁 Companion loopback listener bound on http://{} for local desktop overlay & management access",
                    companion_addr
                );
                Some(l)
            }
            Err(e) => {
                log::warn!(
                    "⚠️ Could not bind companion loopback listener on {} ({}); local overlays will fall back to {}",
                    companion_addr,
                    e,
                    bound_addr
                );
                None
            }
        }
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

/// Bind and serve HTTP + dual WebSocket endpoints until cancelled.
#[cfg(test)]
pub async fn serve(
    state: Arc<AppState>,
    addr: SocketAddr,
    cancel: CancellationToken,
) -> Result<()> {
    let host = state.config.server.host.clone();
    let bound = bind_server(&host, addr, None).await?;
    serve_bound(state, bound, cancel).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::FeedConfig;
    use crate::model::{EventBatchData, EventItem, RawBiliEvent, RoomInfoSnapshot};
    use futures_util::StreamExt;
    use std::fs;
    use std::sync::atomic::AtomicU64;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    static SERVER_TEST_ID: AtomicU64 = AtomicU64::new(1);

    async fn http_get_raw(addr: SocketAddr, path: &str) -> String {
        let mut stream = TcpStream::connect(addr).await.unwrap();
        let req = format!(
            "GET {} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
            path, addr
        );
        stream.write_all(req.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        stream.read_to_end(&mut buf).await.unwrap();
        String::from_utf8_lossy(&buf).to_string()
    }

    #[tokio::test]
    async fn test_http_static_nocache_redirects_manage_and_dual_ws() {
        let id = SERVER_TEST_ID.fetch_add(1, Ordering::Relaxed);
        let temp_dir =
            std::env::temp_dir().join(format!("dambo_srv_test_{}_{}", std::process::id(), id));
        let _ = fs::remove_dir_all(&temp_dir);
        fs::create_dir_all(temp_dir.join("transparent-danmu")).unwrap();
        fs::create_dir_all(temp_dir.join("list")).unwrap();
        fs::create_dir_all(temp_dir.join("custom")).unwrap();
        fs::create_dir_all(temp_dir.join("legacy-index")).unwrap();
        fs::write(
            temp_dir.join("transparent-danmu/plugin.html"),
            "<html>OBS Transparent Danmu</html>",
        )
        .unwrap();
        fs::write(
            temp_dir.join("transparent-danmu/style.css"),
            "body { color: white; }",
        )
        .unwrap();
        fs::write(temp_dir.join("list/plugin.html"), "<html>Feed List</html>").unwrap();
        fs::write(temp_dir.join("list/feed.js"), "console.log('feed');").unwrap();
        fs::write(
            temp_dir.join("custom/plugin.html"),
            "<html>Custom Plugin</html>",
        )
        .unwrap();
        fs::write(
            temp_dir.join("custom/manage.html"),
            "<html>Custom Manage</html>",
        )
        .unwrap();
        fs::write(temp_dir.join("custom/app.js"), "console.log('custom');").unwrap();
        fs::write(
            temp_dir.join("legacy-index/index.html"),
            "<html>Legacy Index Ignored</html>",
        )
        .unwrap();
        fs::create_dir_all(temp_dir.join("admin")).unwrap();
        fs::write(
            temp_dir.join("admin/plugin.html"),
            "<html>Reserved Admin Plugin Ignored</html>",
        )
        .unwrap();
        fs::write(
            temp_dir.join("admin/manage.html"),
            "<html>Reserved Admin Manage Ignored</html>",
        )
        .unwrap();

        let mut cfg = Config::default();
        cfg.server.host = "127.0.0.1".to_string();
        cfg.server.security_mode = crate::config::SecurityMode::Strict;
        cfg.server.html_dir = temp_dir.to_string_lossy().to_string();
        let plugins = Arc::new(PluginRegistry::new(temp_dir.clone()));
        let plugin_store = crate::db::open_plugin_store_at(&temp_dir.join("plugins.redb")).unwrap();
        let plugin_hub = Arc::new(WebEventHub::new());
        let admin_sessions = Arc::new(AdminSessionStore::new());

        let hub = Arc::new(StateHub::new(&FeedConfig::default()));
        hub.set_room_info(
            RoomInfoSnapshot {
                room_id: 21452505,
                short_id: 512,
                uid: 888,
                uname: "主播A".to_string(),
                title: "测试直播间".to_string(),
                area_name: "虚拟日常".to_string(),
                parent_area_name: "虚拟主播".to_string(),
                live_status: 1,
                start_time: Some(1763280000),
            },
            true,
        );
        let (event_tx, _) = broadcast::channel(64);

        let cancel = CancellationToken::new();
        let state = Arc::new(AppState {
            config: Arc::new(cfg),
            plugins,
            plugin_store,
            asset_store: Arc::new(AssetStore::new(
                temp_dir.join("var/assets"),
                crate::assets::AssetQuotaConfig::default(),
            )),
            plugin_hub,
            instances: Arc::new(InstanceRegistry::new()),
            admin_sessions,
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
            html_dir: temp_dir.clone(),
            cancel: cancel.clone(),
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let cancel_srv = cancel.clone();
        let router = build_router(state).into_make_service_with_connect_info::<SocketAddr>();
        let srv_handle = tokio::spawn(async move {
            axum::serve(listener, router)
                .with_graceful_shutdown(cancel_srv.cancelled_owned())
                .await
                .unwrap();
        });

        // 1. Verify GET / serves the unified control panel (Strict headers + no redirect to default plugin)
        let root_res = http_get_raw(addr, "/?debug=1").await;
        assert!(root_res.contains("200 OK"));
        assert!(
            root_res
                .to_lowercase()
                .contains("cache-control: no-store, no-cache, must-revalidate")
        );
        assert!(!root_res.to_lowercase().contains("location:"));
        assert!(root_res.to_lowercase().contains("x-frame-options: deny"));
        assert!(
            root_res
                .to_lowercase()
                .contains("content-security-policy: frame-ancestors 'none'")
        );
        assert!(root_res.contains("id=\"dambo-admin-root\""));
        assert!(!root_res.contains("Reserved Admin Plugin Ignored"));
        assert!(!root_res.contains("OBS Default"));

        // Verify GET /admin and GET /admin/ -> 301 redirect to /
        let admin_redir = http_get_raw(addr, "/admin?foo=1").await;
        assert!(admin_redir.contains("301 Moved Permanently"));
        assert!(admin_redir.to_lowercase().contains("location: /?foo=1"));

        let admin_slash = http_get_raw(addr, "/admin/").await;
        assert!(admin_slash.contains("301 Moved Permanently"));
        assert!(admin_slash.to_lowercase().contains("location: /\r\n"));

        // Verify unified /admin/* routes & trailing-slash normalization
        let admin_plugins = http_get_raw(addr, "/admin/plugins").await;
        assert!(admin_plugins.contains("200 OK"));
        assert!(admin_plugins.contains("id=\"dambo-admin-root\""));
        let admin_plugins_slash = http_get_raw(addr, "/admin/plugins/").await;
        assert!(admin_plugins_slash.contains("301 Moved Permanently"));
        assert!(
            admin_plugins_slash
                .to_lowercase()
                .contains("location: /admin/plugins\r\n")
        );

        let admin_scene_noslash = http_get_raw(addr, "/admin/scene").await;
        assert!(admin_scene_noslash.contains("302 Found"));
        assert!(
            admin_scene_noslash
                .to_lowercase()
                .contains("location: /canvas/m\r\n")
        );

        let admin_scene_index = http_get_raw(addr, "/admin/scene/").await;
        assert!(admin_scene_index.contains("302 Found"));
        assert!(
            admin_scene_index
                .to_lowercase()
                .contains("location: /canvas/m\r\n")
        );

        let admin_scene_new = http_get_raw(addr, "/admin/scene/new").await;
        assert!(admin_scene_new.contains("302 Found"));
        assert!(
            admin_scene_new
                .to_lowercase()
                .contains("location: /canvas/m?action=new\r\n")
        );

        let admin_scene_0 = http_get_raw(addr, "/admin/scene/0").await;
        assert!(admin_scene_0.contains("404 Not Found"));
        assert!(!admin_scene_0.to_lowercase().contains("set-cookie:"));

        let admin_scene_general = http_get_raw(addr, "/admin/scene/general").await;
        assert!(admin_scene_general.contains("404 Not Found"));
        assert!(!admin_scene_general.to_lowercase().contains("set-cookie:"));

        let admin_scene_slug = http_get_raw(addr, "/admin/scene/chat").await;
        assert!(admin_scene_slug.contains("302 Found"));
        assert!(
            admin_scene_slug
                .to_lowercase()
                .contains("location: /canvas/m?scene=chat\r\n")
        );
        let admin_scene_id = http_get_raw(addr, "/admin/scene/1").await;
        assert!(admin_scene_id.contains("302 Found"));
        assert!(
            admin_scene_id
                .to_lowercase()
                .contains("location: /canvas/m?scene=1\r\n")
        );
        let admin_scene_slash = http_get_raw(addr, "/admin/scene/CHAT/").await;
        assert!(admin_scene_slash.contains("302 Found"));
        assert!(
            admin_scene_slash
                .to_lowercase()
                .contains("location: /canvas/m?scene=chat\r\n")
        );

        let admin_scene_bad = http_get_raw(addr, "/admin/scene/bad!slug").await;
        assert!(admin_scene_bad.contains("404 Not Found"));
        assert!(!admin_scene_bad.to_lowercase().contains("set-cookie:"));

        // Verify /admin/m, /admin/m/, and /admin/plugin.html strictly return 404 without minting admin cookies
        let admin_m = http_get_raw(addr, "/admin/m").await;
        assert!(admin_m.contains("404 Not Found"));
        assert!(!admin_m.to_lowercase().contains("set-cookie:"));
        let admin_m_slash = http_get_raw(addr, "/admin/m/").await;
        assert!(admin_m_slash.contains("404 Not Found"));
        let admin_plugin_html = http_get_raw(addr, "/admin/plugin.html").await;
        assert!(admin_plugin_html.contains("404 Not Found"));

        // Verify explicit /transparent-danmu/plugin.html OBS Browser Source URL works
        let td_plugin_html = http_get_raw(addr, "/transparent-danmu/plugin.html").await;
        assert!(td_plugin_html.contains("200 OK"));
        assert!(td_plugin_html.contains("OBS Transparent Danmu"));

        // 2. Verify GET /{plugin} -> 301 /{plugin}/ preserving Query String
        let list_redir = http_get_raw(addr, "/list?timeout=60&solvable=true").await;
        assert!(list_redir.contains("301 Moved Permanently"));
        assert!(
            list_redir
                .to_lowercase()
                .contains("location: /list/?timeout=60&solvable=true")
        );

        // 3. Verify GET /{plugin}/ serves plugin.html with no-cache
        let td_res = http_get_raw(addr, "/transparent-danmu/").await;
        assert!(td_res.contains("200 OK"));
        assert!(
            td_res
                .to_lowercase()
                .contains("cache-control: no-store, no-cache, must-revalidate")
        );
        assert!(td_res.contains("OBS Transparent Danmu"));

        let td_css = http_get_raw(addr, "/transparent-danmu/style.css").await;
        assert!(td_css.contains("200 OK"));
        assert!(td_css.contains("body { color: white; }"));

        // 4. Verify /{plugin}/m (custom manage.html + built-in fallback + security headers) and /{plugin}/m/ -> 301
        let custom_manage = http_get_raw(addr, "/custom/m").await;
        assert!(custom_manage.contains("200 OK"));
        assert!(custom_manage.contains("Custom Manage"));
        assert!(
            custom_manage
                .to_lowercase()
                .contains("x-frame-options: sameorigin")
        );
        assert!(
            custom_manage
                .to_lowercase()
                .contains("content-security-policy: frame-ancestors 'self'")
        );

        let fallback_manage = http_get_raw(addr, "/list/m").await;
        assert!(fallback_manage.contains("200 OK"));
        assert!(fallback_manage.contains("dambo-manage-root"));
        assert!(
            fallback_manage
                .to_lowercase()
                .contains("x-frame-options: sameorigin")
        );
        assert!(
            fallback_manage
                .to_lowercase()
                .contains("content-security-policy: frame-ancestors 'self'")
        );

        let manage_redir = http_get_raw(addr, "/custom/m/?tab=acl").await;
        assert!(manage_redir.contains("301 Moved Permanently"));
        assert!(
            manage_redir
                .to_lowercase()
                .contains("location: /custom/m?tab=acl")
        );

        let bypass_custom = http_get_raw(addr, "/custom/manage.html?tab=acl").await;
        assert!(bypass_custom.contains("301 Moved Permanently"));
        assert!(
            bypass_custom
                .to_lowercase()
                .contains("location: /custom/m?tab=acl")
        );
        assert!(!bypass_custom.contains("Custom Manage"));

        let bypass_dot = http_get_raw(addr, "/custom/./manage.html?tab=data").await;
        assert!(bypass_dot.contains("301 Moved Permanently"));
        assert!(
            bypass_dot
                .to_lowercase()
                .contains("location: /custom/m?tab=data")
        );

        let bypass_upper = http_get_raw(addr, "/custom/MANAGE.HTML").await;
        assert!(bypass_upper.contains("301 Moved Permanently"));
        assert!(bypass_upper.to_lowercase().contains("location: /custom/m"));

        let bypass_fallback = http_get_raw(addr, "/list/manage.html").await;
        assert!(bypass_fallback.contains("301 Moved Permanently"));
        assert!(bypass_fallback.to_lowercase().contains("location: /list/m"));

        let admin_manage_html = http_get_raw(addr, "/admin/manage.html").await;
        assert!(admin_manage_html.contains("404 Not Found"));

        // 5. Verify assets, index.html-only rejection, and traversal protection
        let custom_js = http_get_raw(addr, "/custom/app.js").await;
        assert!(custom_js.contains("200 OK"));
        assert!(custom_js.contains("console.log('custom');"));

        let legacy_res = http_get_raw(addr, "/legacy-index/").await;
        assert!(legacy_res.contains("404 Not Found"));

        let traversal_res = http_get_raw(addr, "/transparent-danmu/..%2F..%2Fetc%2Fpasswd").await;
        assert!(traversal_res.contains("404 Not Found"));

        let sdk_res = http_get_raw(addr, "/sdk/dambo.js").await;
        assert!(sdk_res.contains("200 OK"));
        let sdk_res_lower = sdk_res.to_lowercase();
        assert!(sdk_res_lower.contains("content-type: application/javascript; charset=utf-8"));
        assert!(sdk_res_lower.contains("cache-control: no-store, no-cache, must-revalidate"));
        assert!(sdk_res.contains("class DamboClient"));
        assert!(sdk_res.contains("function connect(options)"));

        // 6. Verify /ws Snapshot + real-time Event
        let ws_a_url = format!("ws://{}/ws", addr);
        let (mut ws_a, _) = tokio_tungstenite::connect_async(&ws_a_url).await.unwrap();
        let first_frame = ws_a.next().await.unwrap().unwrap().into_text().unwrap();
        let parsed_snap: ChannelAMessage = serde_json::from_str(&first_frame).unwrap();
        assert!(matches!(
            parsed_snap,
            ChannelAMessage::Snapshot(ref s) if s.room_id == 21452505 && s.is_live
        ));

        hub.push_event(&RawBiliEvent {
            offset_ms: 0,
            timestamp: 1763280001000,
            room_id: 21452505,
            room_uname: "主播A".to_string(),
            kind: "chat".to_string(),
            uid: 42,
            uname: "观众甲".to_string(),
            content: "测试弹幕".to_string(),
            raw_cmd: "DANMU_MSG".to_string(),
            ..Default::default()
        });

        let second_frame = ws_a.next().await.unwrap().unwrap().into_text().unwrap();
        let parsed_ev: ChannelAMessage = serde_json::from_str(&second_frame).unwrap();
        assert!(matches!(
            parsed_ev,
            ChannelAMessage::Event(ref item) if item.content == "测试弹幕"
        ));

        // 7. Verify /ws/ev initial RoomInfo frame + EventBatch forwarding
        let ws_b_url = format!("ws://{}/ws/ev", addr);
        let (mut ws_b, _) = tokio_tungstenite::connect_async(&ws_b_url).await.unwrap();
        let room_info_frame = ws_b.next().await.unwrap().unwrap().into_text().unwrap();
        let parsed_info: ChannelBMessage = serde_json::from_str(&room_info_frame).unwrap();
        assert!(matches!(
            parsed_info,
            ChannelBMessage::RoomInfo(ref info)
                if info.kind == "room_info"
                    && info.seq == 0
                    && info.room_id == 21452505
                    && info.short_id == Some(512)
                    && info.live_status == Some(1)
        ));

        event_tx
            .send(ChannelBMessage::EventBatch(EventBatchData {
                batch_id: 1,
                room_id: 21452505,
                room_uname: "主播A".to_string(),
                priority: 0,
                timestamp: 1763280002500,
                events: vec![EventItem {
                    seq: 1,
                    kind: "chat".to_string(),
                    uid: 42,
                    uname: "观众甲".to_string(),
                    medal_level: 12,
                    content: "666".to_string(),
                    count: 5,
                    sample_users: vec!["观众甲".to_string()],
                    price: 0,
                    ..Default::default()
                }],
            }))
            .unwrap();

        let event_frame = ws_b.next().await.unwrap().unwrap().into_text().unwrap();
        let parsed_event: ChannelBMessage = serde_json::from_str(&event_frame).unwrap();
        assert!(matches!(
            parsed_event,
            ChannelBMessage::EventBatch(ref b) if b.batch_id == 1 && b.events[0].count == 5
        ));

        cancel.cancel();
        let _ = srv_handle.await;
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_embedded_sdk_exports_core_api_and_utils() {
        assert!(!DAMBO_SDK_JS.is_empty());
        assert!(DAMBO_SDK_JS.contains("VERSION: '2.0.0'"));
        assert!(DAMBO_SDK_JS.contains("class DamboClient"));
        assert!(DAMBO_SDK_JS.contains("class DamboError"));
        assert!(DAMBO_SDK_JS.contains("function connect(options)"));
        assert!(DAMBO_SDK_JS.contains("DamboError: DamboError"));
        assert!(DAMBO_SDK_JS.contains("plugin: pluginApi"));
        assert!(DAMBO_SDK_JS.contains("plugins: pluginsApi"));
        assert!(DAMBO_SDK_JS.contains("scene: sceneApi"));
        assert!(DAMBO_SDK_JS.contains("contract: function"));
        assert!(DAMBO_SDK_JS.contains("config: configApi"));
        assert!(DAMBO_SDK_JS.contains("storage: storageApi"));
        assert!(DAMBO_SDK_JS.contains("memory: memoryApi"));
        assert!(DAMBO_SDK_JS.contains("topics: topicsApi"));
        assert!(DAMBO_SDK_JS.contains("acl: aclApi"));
        assert!(DAMBO_SDK_JS.contains("assets: assetsApi"));
        assert!(DAMBO_SDK_JS.contains("system: systemApi"));
        assert!(DAMBO_SDK_JS.contains("formatGuard: formatGuard"));
        assert!(DAMBO_SDK_JS.contains("formatInteract: formatInteract"));
        assert!(DAMBO_SDK_JS.contains("formatGift: formatGift"));
        assert!(DAMBO_SDK_JS.contains("remainingDurationMs: remainingDurationMs"));
        assert!(DAMBO_SDK_JS.contains("createAvatar: createAvatar"));
        assert!(DAMBO_SDK_JS.contains("createGiftComboTracker: createGiftComboTracker"));
        assert!(DAMBO_SDK_JS.contains("createAutoScroll: createAutoScroll"));
        assert!(DAMBO_SDK_JS.contains("createTimerBag: createTimerBag"));
        assert!(DAMBO_SDK_JS.contains("normalizeUrl: normalizeUrl"));
        assert!(!DAMBO_SDK_JS.contains("let rootPlugin = 'default'"));
    }

    #[test]
    fn test_embedded_manage_fallback_security_and_sdk_only() {
        assert!(MANAGE_FALLBACK_HTML.contains("id=\"dambo-manage-root\""));
        assert!(MANAGE_FALLBACK_HTML.contains("<script src=\"/sdk/dambo.js\"></script>"));
        assert!(MANAGE_FALLBACK_HTML.contains("Dambo.config"));
        assert!(MANAGE_FALLBACK_HTML.contains("Dambo.acl"));
        assert!(MANAGE_FALLBACK_HTML.contains("Dambo.topics"));
        assert!(MANAGE_FALLBACK_HTML.contains("Dambo.storage"));
        assert!(MANAGE_FALLBACK_HTML.contains("Dambo.memory"));
        assert!(MANAGE_FALLBACK_HTML.contains("Dambo.plugin.unlockManage"));
        assert!(MANAGE_FALLBACK_HTML.contains("Dambo.plugin.contract"));
        assert!(MANAGE_FALLBACK_HTML.contains("id=\"sec-interfaces\""));
        assert!(MANAGE_FALLBACK_HTML.contains("id=\"copy-contract-btn\""));
        assert!(MANAGE_FALLBACK_HTML.contains("is-embedded"));
        assert!(MANAGE_FALLBACK_HTML.contains("data-main-tab"));
        assert!(MANAGE_FALLBACK_HTML.contains("unsavedConfigDrafts"));
        assert!(MANAGE_FALLBACK_HTML.contains("save-all-cfg-btn"));
        // Strict XSS, Referer, and pure single-plugin surface safety guarantees
        assert!(!MANAGE_FALLBACK_HTML.contains("innerHTML"));
        assert!(!MANAGE_FALLBACK_HTML.contains("no-referrer"));
        assert!(!MANAGE_FALLBACK_HTML.contains("fetch("));
        assert!(!MANAGE_FALLBACK_HTML.contains("href=\"/admin\""));
        assert!(!MANAGE_FALLBACK_HTML.contains("href=\"/\""));
        assert!(!MANAGE_FALLBACK_HTML.contains("<a "));
        assert!(!MANAGE_FALLBACK_HTML.contains("open-view-link"));
        assert!(!MANAGE_FALLBACK_HTML.contains("Dambo.system"));
    }

    #[test]
    fn test_embedded_admin_html_security() {
        assert!(ADMIN_CONSOLE_HTML.contains("id=\"dambo-admin-root\""));
        assert!(ADMIN_CONSOLE_HTML.contains("popstate"));
        assert!(ADMIN_CONSOLE_HTML.contains("module-index-grid"));
        assert!(ADMIN_CONSOLE_HTML.contains("ov-instances-card"));
        assert!(ADMIN_CONSOLE_HTML.contains("var activePlugins = Array.isArray(snap.plugins)"));
        assert!(ADMIN_CONSOLE_HTML.contains("topbar-locale-select"));
        assert!(ADMIN_CONSOLE_HTML.contains("instances.changed"));
        assert!(ADMIN_CONSOLE_HTML.contains("btn-jump-plugins-acl"));
        assert!(ADMIN_CONSOLE_HTML.contains("source_desktop"));
        assert!(ADMIN_CONSOLE_HTML.contains("source_livehime"));
        assert!(ADMIN_CONSOLE_HTML.contains("source_obs"));
        assert!(ADMIN_CONSOLE_HTML.contains("source_lan"));
        assert!(ADMIN_CONSOLE_HTML.contains("source_browser"));
        assert!(ADMIN_CONSOLE_HTML.contains("role_display"));
        assert!(ADMIN_CONSOLE_HTML.contains("role_manage"));
        assert!(ADMIN_CONSOLE_HTML.contains("display_by_type"));
        assert!(ADMIN_CONSOLE_HTML.contains("manage_by_type"));
        assert!(ADMIN_CONSOLE_HTML.contains("scene-detail-canvas-card"));
        assert!(ADMIN_CONSOLE_HTML.contains("btn-scene-detail-copy-canvas-locked"));
        assert!(ADMIN_CONSOLE_HTML.contains("btn-scene-detail-copy-canvas-follow"));
        assert!(ADMIN_CONSOLE_HTML.contains("/admin/plugins"));
        assert!(ADMIN_CONSOLE_HTML.contains("/canvas/m"));
        assert!(ADMIN_CONSOLE_HTML.contains("resolveCanvasManageRedirect"));
        assert!(ADMIN_CONSOLE_HTML.contains("view-scene-detail"));
        assert!(ADMIN_CONSOLE_HTML.contains("view-scene-new"));
        assert!(ADMIN_CONSOLE_HTML.contains("plugin-origin-filter"));
        assert!(ADMIN_CONSOLE_HTML.contains("embed=1"));
        assert!(ADMIN_CONSOLE_HTML.contains("__TAURI_INTERNALS__"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/events?mode=admin"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/system/status"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/scenes"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/system/active-scene"));
        assert!(ADMIN_CONSOLE_HTML.contains("drawer-copy-contract"));
        assert!(ADMIN_CONSOLE_HTML.contains("/contract"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/system/skills/"));
        assert!(ADMIN_CONSOLE_HTML.contains("btn-copy-skill-new"));
        assert!(ADMIN_CONSOLE_HTML.contains("btn-copy-skill-edit"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/acl"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/admin/acl"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/admin/data/"));
        assert!(ADMIN_CONSOLE_HTML.contains("/api/v1/admin/topics/"));
        assert!(!ADMIN_CONSOLE_HTML.contains("room-switch-form"));
        assert!(!ADMIN_CONSOLE_HTML.contains("danmaku-form"));
        assert!(!ADMIN_CONSOLE_HTML.contains("/admin/scenes"));
        assert!(!ADMIN_CONSOLE_HTML.contains("id=\"link-portal\""));
        assert!(!ADMIN_CONSOLE_HTML.contains("drawer-preview-link"));
        assert!(!ADMIN_CONSOLE_HTML.contains("innerHTML"));
        assert!(!ADMIN_CONSOLE_HTML.contains("no-referrer"));
    }

    #[test]
    fn test_content_type_and_manage_subpath_edge_cases() {
        assert_eq!(
            content_type_for_path(Path::new("INDEX.HTML")),
            "text/html; charset=utf-8"
        );
        assert_eq!(
            content_type_for_path(Path::new("app.Js")),
            "application/javascript; charset=utf-8"
        );
        assert_eq!(content_type_for_path(Path::new("font.WOFF2")), "font/woff2");
        assert_eq!(
            content_type_for_path(Path::new("README")),
            "application/octet-stream"
        );
        assert_eq!(
            content_type_for_path(Path::new("archive.tar.gz")),
            "application/octet-stream"
        );

        assert!(is_manage_html_subpath("./Manage.HTML"));
        assert!(is_manage_html_subpath("/manage.html"));
        assert!(!is_manage_html_subpath("sub/manage.html"));
        assert!(!is_manage_html_subpath("../manage.html"));
        assert!(!is_manage_html_subpath("manage.html\0"));
        assert!(!is_manage_html_subpath("manage.html\\evil"));
    }
}
