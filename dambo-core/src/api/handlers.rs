use super::auth::{
    ApiError, DamboRouterState, OptionalPeerIp, dambo_web_config, extract_admin_cookie,
    optional_caller_plugin,
};
use crate::auth::SendDanmakuError;
use crate::contract::{merge_exported_topics, render_plugin_ai_contract_with_topics};
use crate::db::PLUGIN_CONFIG_NAMESPACE;
use crate::plugin::{
    PluginApiError, PluginExports, PluginInfo, PluginRegistry, plugin_not_found_error,
};
use crate::plugin_hub::{
    publish_active_scene_changed, publish_scene_config_changed, publish_scenes_changed,
};
use crate::presence::{InstanceGuard, PresenceQuery, classify_web_client};
use crate::scene::{
    DEFAULT_SCENE_ID, SceneConfigEntryView, SceneRecord, append_scene_query,
    merge_config_for_scene, parse_scene_query,
};
use crate::server::AppState;
#[cfg(test)]
use axum::extract::FromRef;
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router, middleware};
use futures_util::stream;
use http::{HeaderMap, StatusCode};
#[cfg(test)]
pub(super) use pekv_web::AuthManageBody;
use pekv_web::{
    AclStatus, AdminGuard, NamespaceRef, StoreKind, TopicMeta, TypedEntry, WriteEntryInput,
    platform_routes, security,
};
#[cfg(test)]
use pekv_web::{WebRouterState, router::handle_auth_manage};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

/// Global maximum JSON body size for `/api/v1/*` requests (2 MiB).
pub const API_MAX_BODY_BYTES: usize = 2 * 1024 * 1024;

fn resolve_target_plugin(
    plugins: &PluginRegistry,
    caller: Option<&PluginInfo>,
    target: &str,
) -> Result<PluginInfo, ApiError> {
    plugins
        .resolve_target(caller.map(|c| c.name.as_str()), target)
        .ok_or_else(|| {
            ApiError(plugin_not_found_error(format!(
                "Target plugin '{}' not found",
                target
            )))
        })
}

#[derive(Serialize)]
struct ObsDimensions {
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<u32>,
}

#[derive(Serialize)]
struct PluginSummaryDto {
    plugin_name: String,
    plugin_id: String,
    version: String,
    major_version: u64,
    namedomain: String,
    name: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    title_i18n: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    description_i18n: BTreeMap<String, String>,
    route: String,
    manage_route: String,
    has_custom_manage: bool,
    is_builtin: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    obs: Option<ObsDimensions>,
    defaults: BTreeMap<String, TypedEntry>,
    #[serde(default, skip_serializing_if = "PluginExports::is_empty")]
    exports: PluginExports,
    #[serde(skip_serializing_if = "Option::is_none")]
    config: Option<BTreeMap<String, SceneConfigEntryView>>,
    scene: u32,
    topics: Vec<TopicMeta>,
}

fn build_plugin_dto(
    info: &PluginInfo,
    topics: Vec<TopicMeta>,
    config: Option<BTreeMap<String, SceneConfigEntryView>>,
    scene_id: u32,
) -> PluginSummaryDto {
    let obs = if info.obs_width.is_some() || info.obs_height.is_some() {
        Some(ObsDimensions {
            width: info.obs_width,
            height: info.obs_height,
        })
    } else {
        None
    };
    PluginSummaryDto {
        plugin_name: info.name.clone(),
        plugin_id: info.plugin_id.clone(),
        version: info.version.clone(),
        major_version: info.major_version,
        namedomain: info.namedomain.clone(),
        name: info.display_title().to_string(),
        title_i18n: info.title_i18n.clone(),
        description: info.description.clone(),
        description_i18n: info.description_i18n.clone(),
        route: append_scene_query(&info.route, scene_id),
        manage_route: append_scene_query(&info.manage_route, scene_id),
        has_custom_manage: info.has_custom_manage,
        is_builtin: info.is_builtin,
        obs,
        defaults: (*info.parsed_defaults).clone(),
        exports: info.exports.clone(),
        config,
        scene: scene_id,
        topics,
    }
}

#[derive(Deserialize, Default)]
struct ContractQuery {
    #[serde(default)]
    format: Option<String>,
}

#[derive(Deserialize, Default)]
struct SceneQuery {
    #[serde(default)]
    scene: Option<String>,
}

#[derive(Deserialize)]
struct SceneUpsertBody {
    #[serde(default)]
    name: String,
    #[serde(default)]
    description: String,
}

#[derive(Deserialize)]
struct ActiveSceneBody {
    scene_id: u32,
}

#[derive(Deserialize)]
struct BatchSceneConfigBody {
    entries: BTreeMap<String, WriteEntryInput>,
}

#[derive(Deserialize)]
pub(super) struct LanUrlsQuery {
    #[serde(default)]
    pub(super) path: Option<String>,
}

#[derive(Deserialize)]
struct SystemDanmakuBody {
    msg: String,
}

#[derive(Deserialize)]
struct RoomConnectBody {
    target: String,
}

#[derive(Deserialize)]
struct RecordRawBody {
    enabled: bool,
}

#[derive(Deserialize)]
struct QrPollBody {
    qrcode_key: String,
}

// =============================================================================
// Dambo System & Plugin Discovery Handlers (KV/ACL/Topics/SSE delegated to pekv-web)
// =============================================================================

pub(super) async fn get_system_lan_urls(
    Query(query): Query<LanUrlsQuery>,
    OptionalPeerIp(peer_ip): OptionalPeerIp,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    let valid_cookie =
        extract_admin_cookie(&headers).is_some_and(|tok| state.admin_sessions.is_valid(&tok));
    let include_token = state.config.server.security_mode.is_strict()
        && (security::is_peer_loopback(peer_ip) || valid_cookie);
    Json(crate::net::build_lan_urls(
        &state.config.server,
        query.path.as_deref(),
        include_token,
    ))
}

#[derive(Deserialize)]
struct SkillWizardQuery {
    #[serde(default)]
    lang: Option<String>,
}

async fn get_system_skill_wizard(
    AxumPath(kind): AxumPath<String>,
    Query(query): Query<SkillWizardQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let Some((skill, lang, markdown)) =
        crate::contract::get_embedded_skill_wizard(&kind, query.lang.as_deref())
    else {
        return Err(ApiError(PluginApiError::new(
            StatusCode::NOT_FOUND,
            "SKILL_NOT_FOUND",
            format!("Skill wizard '{}' not found", kind),
        )));
    };
    Ok(Json(serde_json::json!({
        "kind": kind.trim().to_ascii_lowercase(),
        "skill": skill,
        "lang": lang,
        "markdown": markdown,
    })))
}

async fn get_system_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let room_state = state.hub.room_state();
    let room_info = state.hub.room_info();
    let plugin_count = state.plugins.len();

    let (rec_enabled, rec_raw, rec_active, rec_file) = match state.recorder.as_ref() {
        Some(rec) => {
            let current_path = rec.current_path();
            let file_name = current_path
                .as_ref()
                .and_then(|p| p.file_name())
                .map(|s| s.to_string_lossy().to_string());
            (
                rec.is_enabled(),
                rec.is_record_raw_enabled(),
                file_name.is_some(),
                file_name,
            )
        }
        None => (
            state.config.record.enabled,
            state.config.record.record_raw,
            false,
            None,
        ),
    };

    let auth_dto = state.auth.as_ref().map(|a| {
        let s = a.current_state();
        serde_json::json!({
            "is_login": s.is_login,
            "mid": s.mid,
            "uname": s.uname,
        })
    });

    let active_scene = current_active_scene(&state);
    let scenes: Vec<SceneRecord> = state
        .scene_store
        .as_ref()
        .map_or_else(|| vec![SceneRecord::builtin_default()], |s| s.list());
    let pending_acl_count = state.plugin_store.list_all_acl().map_or(0, |records| {
        records
            .into_iter()
            .filter(|r| r.status == AclStatus::Pending)
            .count()
    });
    let locale = state
        .state_store
        .as_ref()
        .and_then(|s| s.locale())
        .unwrap_or_else(|| "zh-CN".to_string());
    let active_instances = state.instances.snapshot();

    Json(serde_json::json!({
        "room_state": room_state,
        "room_info": room_info,
        "history_rooms": state
            .state_store
            .as_ref()
            .map_or_default(|s| s.room_history()),
        "recording": {
            "enabled": rec_enabled,
            "record_raw": rec_raw,
            "active": rec_active,
            "current_file": rec_file,
        },
        "security_mode": state.config.server.security_mode,
        "plugin_count": plugin_count,
        "active_scene": active_scene,
        "scenes": scenes,
        "started_at_ms": state.started_at_ms,
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "locale": locale,
        "pending_acl_count": pending_acl_count,
        "active_instances": active_instances,
        "auth": auth_dto.unwrap_or_else(|| serde_json::json!({
            "is_login": false,
            "mid": 0,
            "uname": "",
        })),
    }))
}

struct PresenceStreamState {
    initial: Option<String>,
    _guard: InstanceGuard,
    cancel: tokio_util::sync::CancellationToken,
}

async fn get_system_presence(
    OptionalPeerIp(peer_ip): OptionalPeerIp,
    headers: HeaderMap,
    Query(query): Query<PresenceQuery>,
    State(state): State<Arc<AppState>>,
) -> Result<Response, ApiError> {
    if query.is_desktop_overlay() {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    let raw_plugin = query
        .plugin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError(PluginApiError::invalid_argument(
                "Missing required 'plugin' query parameter",
            ))
        })?;
    let info = state
        .plugins
        .get(raw_plugin)
        .or_else(|| state.plugins.resolve_target(None, raw_plugin))
        .ok_or_else(|| {
            ApiError(plugin_not_found_error(format!(
                "Plugin '{}' not found",
                raw_plugin
            )))
        })?;

    let scene_id = parse_scene_query(query.scene.as_deref()).unwrap_or(DEFAULT_SCENE_ID);
    let page_kind = query.page_kind();
    let ua = headers
        .get(http::header::USER_AGENT)
        .and_then(|v| v.to_str().ok());
    let client_type = classify_web_client(ua, query.is_obs_injected(), peer_ip);
    let guard = state.instances.connect_web(
        query.instance_id.as_deref(),
        &info.name,
        &info.plugin_id,
        scene_id,
        page_kind,
        client_type,
    );

    let initial_data = serde_json::json!({
        "plugin_name": info.name,
        "plugin_id": info.plugin_id,
        "scene": scene_id,
        "page_kind": page_kind,
        "client_type": client_type,
    })
    .to_string();

    let st = PresenceStreamState {
        initial: Some(initial_data),
        _guard: guard,
        cancel: state.cancel.child_token(),
    };

    let event_stream = stream::unfold(st, |mut s| async move {
        if let Some(first) = s.initial.take() {
            let ev = Event::default().event("connected").data(first);
            return Some((Ok::<Event, Infallible>(ev), s));
        }
        s.cancel.cancelled().await;
        None
    });

    Ok(Sse::new(event_stream)
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(15))
                .text("ping"),
        )
        .into_response())
}

struct SceneEventsStreamState {
    initial: Option<u32>,
    last_sent: u32,
    state_rx: Option<tokio::sync::watch::Receiver<crate::state::AppPersistedState>>,
    state: Arc<AppState>,
    cancel: tokio_util::sync::CancellationToken,
}

async fn get_system_scene_events(State(state): State<Arc<AppState>>) -> Response {
    let initial_scene = current_active_scene(&state);
    let state_rx = state.state_store.as_ref().map(|s| s.subscribe());
    let st = SceneEventsStreamState {
        initial: Some(initial_scene),
        last_sent: initial_scene,
        state_rx,
        cancel: state.cancel.child_token(),
        state,
    };

    let event_stream = stream::unfold(st, |mut s| async move {
        if let Some(first) = s.initial.take() {
            let payload = serde_json::json!({ "active_scene": first }).to_string();
            let ev = Event::default().event("active_scene").data(payload);
            return Some((Ok::<Event, Infallible>(ev), s));
        }
        loop {
            let Some(ref mut rx) = s.state_rx else {
                s.cancel.cancelled().await;
                return None;
            };
            tokio::select! {
                _ = s.cancel.cancelled() => return None,
                changed = rx.changed() => {
                    if changed.is_err() {
                        return None;
                    }
                    let _ = rx.borrow_and_update();
                    let next_scene = current_active_scene(&s.state);
                    if next_scene != s.last_sent {
                        s.last_sent = next_scene;
                        let payload = serde_json::json!({ "active_scene": next_scene }).to_string();
                        let ev = Event::default().event("active_scene").data(payload);
                        return Some((Ok::<Event, Infallible>(ev), s));
                    }
                }
            }
        }
    });

    Sse::new(event_stream)
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(15))
                .text("ping"),
        )
        .into_response()
}

async fn post_system_danmaku(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SystemDanmakuBody>,
) -> Result<impl IntoResponse, ApiError> {
    let Some(auth) = state.auth.as_ref() else {
        return Err(ApiError(PluginApiError::internal(
            "Danmaku sender is unavailable in this runtime context",
        )));
    };
    crate::send_danmaku_with(&state.hub, auth, &state.last_danmaku_sent_at, &body.msg)
        .await
        .map_err(|err| {
            let api_err = match err {
                SendDanmakuError::NotLoggedIn => PluginApiError::new(
                    StatusCode::PRECONDITION_FAILED,
                    "BILIBILI_NOT_LOGGED_IN",
                    "Not signed in to Bilibili",
                ),
                SendDanmakuError::AuthExpired(_) => PluginApiError::new(
                    StatusCode::PRECONDITION_FAILED,
                    "BILIBILI_AUTH_EXPIRED",
                    "Bilibili session expired",
                ),
                SendDanmakuError::NotConnected => PluginApiError::new(
                    StatusCode::CONFLICT,
                    "NOT_CONNECTED",
                    "Not connected to a live room",
                ),
                SendDanmakuError::EmptyMessage => {
                    PluginApiError::invalid_argument("Danmaku message cannot be empty")
                }
                SendDanmakuError::MessageTooLong { max } => PluginApiError::invalid_argument(
                    format!("Danmaku exceeds maximum {} characters", max),
                ),
                SendDanmakuError::RateLimited(_) => {
                    PluginApiError::too_many_requests("Sending too fast; retry in 1s")
                }
                SendDanmakuError::Rejected(reason) => {
                    PluginApiError::invalid_argument(format!("Danmaku rejected: {}", reason))
                }
                SendDanmakuError::Network(reason) => PluginApiError::new(
                    StatusCode::BAD_GATEWAY,
                    "UPSTREAM_ERROR",
                    format!("Failed to send danmaku: {}", reason),
                ),
            };
            ApiError(api_err)
        })?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn get_system_room_options(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let Some(state_store) = state.state_store.as_deref() else {
        return Err(ApiError(PluginApiError::internal(
            "Room state store is unavailable in this runtime context",
        )));
    };
    let options = crate::fetch_room_options_with(state.auth.as_deref(), state_store).await;
    Ok(Json(options))
}

async fn post_system_room_connect(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<RoomConnectBody>,
) -> Result<impl IntoResponse, ApiError> {
    let room_id = crate::collector::parse_room_input(&body.target).ok_or_else(|| {
        ApiError(PluginApiError::invalid_argument(format!(
            "Cannot parse room ID or URL: '{}'",
            body.target.trim()
        )))
    })?;
    let (Some(collector), Some(auth), Some(recorder), Some(event_engine), Some(state_store)) = (
        state.collector.as_ref(),
        state.auth.as_ref(),
        state.recorder.as_ref(),
        state.event_engine.as_ref(),
        state.state_store.as_ref(),
    ) else {
        return Err(ApiError(PluginApiError::internal(
            "Room controller is unavailable in this runtime context",
        )));
    };
    let ctx = crate::collector::CollectorContext {
        auth: auth.clone(),
        hub: state.hub.clone(),
        recorder: recorder.clone(),
        event_engine: event_engine.clone(),
        avatar_cache_size: state.config.bilibili.avatar_cache_size,
    };
    crate::connect_room_with(collector, state_store, ctx, room_id, true)
        .await
        .map_err(|e| ApiError(PluginApiError::internal(e.to_string())))?;
    Ok(Json(serde_json::json!({
        "ok": true,
        "room_id": room_id
    })))
}

async fn post_system_room_disconnect(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let (Some(collector), Some(recorder), Some(event_engine), Some(state_store)) = (
        state.collector.as_ref(),
        state.recorder.as_ref(),
        state.event_engine.as_ref(),
        state.state_store.as_ref(),
    ) else {
        return Err(ApiError(PluginApiError::internal(
            "Room controller is unavailable in this runtime context",
        )));
    };
    crate::disconnect_room_with(collector, &state.hub, recorder, event_engine, state_store)
        .await
        .map_err(|e| ApiError(PluginApiError::internal(e.to_string())))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn delete_system_room_history(
    _: AdminGuard,
    AxumPath(room_id): AxumPath<u64>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let Some(state_store) = state.state_store.as_ref() else {
        return Err(ApiError(PluginApiError::internal(
            "Room state store is unavailable in this runtime context",
        )));
    };
    let history_rooms = state_store
        .remove_history_room(room_id)
        .map_err(|e| ApiError(PluginApiError::internal(e.to_string())))?;
    Ok(Json(serde_json::json!({ "history_rooms": history_rooms })))
}

async fn put_system_record_raw(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<RecordRawBody>,
) -> Result<impl IntoResponse, ApiError> {
    let (Some(recorder), Some(state_store)) = (state.recorder.as_ref(), state.state_store.as_ref())
    else {
        return Err(ApiError(PluginApiError::internal(
            "Recorder controller is unavailable in this runtime context",
        )));
    };
    crate::set_record_raw_with(recorder, state_store, body.enabled)
        .map_err(|e| ApiError(PluginApiError::internal(e.to_string())))?;
    Ok(Json(serde_json::json!({
        "ok": true,
        "record_raw": body.enabled
    })))
}

async fn post_system_auth_qr(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let Some(auth) = state.auth.as_ref() else {
        return Err(ApiError(PluginApiError::internal(
            "Auth manager is unavailable in this runtime context",
        )));
    };
    let qr = auth.generate_qr().await.map_err(|e| {
        ApiError(PluginApiError::new(
            StatusCode::BAD_GATEWAY,
            "UPSTREAM_ERROR",
            format!("Failed to generate Bilibili QR code: {}", e),
        ))
    })?;
    Ok(Json(serde_json::json!({
        "qrcode_key": qr.qrcode_key,
        "svg": qr.svg,
        "url": qr.url,
    })))
}

async fn post_system_auth_qr_poll(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<QrPollBody>,
) -> Result<impl IntoResponse, ApiError> {
    let key = body.qrcode_key.trim();
    if key.is_empty() {
        return Err(ApiError(PluginApiError::invalid_argument(
            "Missing required 'qrcode_key'",
        )));
    }
    let Some(auth) = state.auth.as_ref() else {
        return Err(ApiError(PluginApiError::internal(
            "Auth manager is unavailable in this runtime context",
        )));
    };
    let status = auth.poll_qr(key).await.map_err(|e| {
        ApiError(PluginApiError::new(
            StatusCode::BAD_GATEWAY,
            "UPSTREAM_ERROR",
            format!("Failed to poll Bilibili QR login status: {}", e),
        ))
    })?;
    let payload = match status {
        crate::auth::QrPollStatus::Waiting => serde_json::json!({ "status": "waiting" }),
        crate::auth::QrPollStatus::Scanned => serde_json::json!({ "status": "scanned" }),
        crate::auth::QrPollStatus::Expired => serde_json::json!({ "status": "expired" }),
        crate::auth::QrPollStatus::Success(_) => {
            let s = auth.current_state();
            serde_json::json!({
                "status": "success",
                "auth": {
                    "is_login": s.is_login,
                    "mid": s.mid,
                    "uname": s.uname,
                }
            })
        }
        crate::auth::QrPollStatus::Error(message) => {
            serde_json::json!({ "status": "error", "message": message })
        }
    };
    Ok(Json(payload))
}

async fn post_system_auth_logout(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let Some(auth) = state.auth.as_ref() else {
        return Err(ApiError(PluginApiError::internal(
            "Auth manager is unavailable in this runtime context",
        )));
    };
    auth.logout()
        .map_err(|e| ApiError(PluginApiError::internal(e.to_string())))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

fn current_active_scene(state: &AppState) -> u32 {
    let raw = state
        .state_store
        .as_ref()
        .map_or(DEFAULT_SCENE_ID, |s| s.active_scene());
    state.scene_store.as_ref().map_or(DEFAULT_SCENE_ID, |sc| {
        sc.resolve_effective_read_scene(Some(raw))
    })
}

fn require_scene_store(state: &AppState) -> Result<&Arc<crate::scene::SceneStore>, ApiError> {
    state.scene_store.as_ref().ok_or_else(|| {
        ApiError(PluginApiError::internal(
            "Scene store is unavailable in this runtime context",
        ))
    })
}

fn parse_write_scene_id(query: &SceneQuery) -> Result<u32, ApiError> {
    parse_scene_query(query.scene.as_deref()).ok_or_else(|| {
        ApiError(PluginApiError::invalid_argument(format!(
            "Invalid scene parameter '{}'",
            query.scene.as_deref().unwrap_or("")
        )))
    })
}

fn resolve_config_write_target(
    headers: &HeaderMap,
    plugins: &PluginRegistry,
    target: &str,
) -> Result<(Option<PluginInfo>, PluginInfo), ApiError> {
    let caller = optional_caller_plugin(headers, plugins)?;
    let target_info = resolve_target_plugin(plugins, caller.as_ref(), target)?;
    if let Some(ref c) = caller
        && c.namedomain != target_info.namedomain
    {
        return Err(ApiError(PluginApiError::new(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            format!(
                "Cross-plugin writes to '{}' config are not allowed",
                target_info.namedomain
            ),
        )));
    }
    Ok((caller, target_info))
}

async fn list_scenes(State(state): State<Arc<AppState>>) -> Result<impl IntoResponse, ApiError> {
    let active_scene = current_active_scene(&state);
    let scenes = match state.scene_store.as_ref() {
        Some(store) => {
            store
                .list_summaries(active_scene, &state.plugins, &state.plugin_store)
                .await?
        }
        None => vec![crate::scene::SceneSummaryDto {
            id: DEFAULT_SCENE_ID,
            name: crate::scene::DEFAULT_SCENE_NAME.to_string(),
            description: String::new(),
            is_builtin: true,
            preset_key: None,
            created_at: 0,
            updated_at: 0,
            is_active: true,
            plugin_count: state.plugins.len(),
            override_count: 0,
            plugins: Vec::new(),
        }],
    };
    Ok(Json(serde_json::json!({
        "active_scene": active_scene,
        "scenes": scenes,
    })))
}

async fn post_scene(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SceneUpsertBody>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    let created = scene_store.create_scene_with_optional_name(&body.name, &body.description)?;
    publish_scenes_changed(&state.plugin_hub);
    Ok((
        StatusCode::CREATED,
        Json(serde_json::json!({ "scene": created })),
    ))
}

async fn put_scene(
    _: AdminGuard,
    AxumPath(scene_id): AxumPath<u32>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SceneUpsertBody>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    let updated = scene_store.update_scene(scene_id, &body.name, &body.description)?;
    publish_scenes_changed(&state.plugin_hub);
    Ok(Json(serde_json::json!({ "scene": updated })))
}

async fn delete_scene(
    _: AdminGuard,
    AxumPath(scene_id): AxumPath<u32>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    let deleted = scene_store.delete_scene_cascade(scene_id)?;

    let mut active_scene = current_active_scene(&state);
    let mut fell_back_to_default = false;
    if let Some(state_store) = state.state_store.as_ref()
        && state_store.active_scene() == scene_id
    {
        state_store
            .set_active_scene(DEFAULT_SCENE_ID)
            .map_err(|e| ApiError(PluginApiError::internal(e.to_string())))?;
        active_scene = DEFAULT_SCENE_ID;
        fell_back_to_default = true;
    }

    for domain in &deleted.affected_namedomains {
        publish_scene_config_changed(&state.plugin_hub, domain, scene_id, "clear", &[]);
    }
    publish_scenes_changed(&state.plugin_hub);
    if fell_back_to_default {
        publish_active_scene_changed(&state.plugin_hub, active_scene);
    }

    Ok(Json(serde_json::json!({
        "ok": true,
        "deleted_scene_id": deleted.scene_id,
        "deleted_entries": deleted.deleted_entries,
        "affected_namedomains": deleted.affected_namedomains,
        "active_scene": active_scene,
    })))
}

async fn put_system_active_scene(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<ActiveSceneBody>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    if !scene_store.contains(body.scene_id) {
        return Err(ApiError(PluginApiError::new(
            StatusCode::NOT_FOUND,
            "SCENE_NOT_FOUND",
            format!("Scene #{} not found", body.scene_id),
        )));
    }
    let Some(state_store) = state.state_store.as_ref() else {
        return Err(ApiError(PluginApiError::internal(
            "State store is unavailable in this runtime context",
        )));
    };
    state_store
        .set_active_scene(body.scene_id)
        .map_err(|e| ApiError(PluginApiError::internal(e.to_string())))?;
    publish_active_scene_changed(&state.plugin_hub, body.scene_id);
    Ok(Json(serde_json::json!({
        "ok": true,
        "active_scene": body.scene_id,
    })))
}

async fn list_plugins(State(state): State<Arc<AppState>>) -> Result<impl IntoResponse, ApiError> {
    let list = state.plugins.list();
    let mut topics_by_owner = state.plugin_store.list_all_topics_grouped()?;
    let mut out = Vec::with_capacity(list.len());
    for info in &list {
        let topics = topics_by_owner.remove(&info.namedomain).unwrap_or_default();
        out.push(build_plugin_dto(info, topics, None, DEFAULT_SCENE_ID));
    }
    Ok(Json(serde_json::json!({ "plugins": out })))
}

async fn get_plugin(
    AxumPath(target): AxumPath<String>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let caller = optional_caller_plugin(&headers, &state.plugins)?;
    let target_info = resolve_target_plugin(&state.plugins, caller.as_ref(), &target)?;
    let topics = state.plugin_store.list_topics(&target_info.namedomain)?;

    let requested_scene = parse_scene_query(query.scene.as_deref());
    let effective_scene = state.scene_store.as_ref().map_or(DEFAULT_SCENE_ID, |sc| {
        sc.resolve_effective_read_scene(requested_scene)
    });

    let mut config = None;
    if let Some(ref c) = caller {
        let can_read_config = if c.namedomain == target_info.namedomain {
            true
        } else {
            state
                .plugin_store
                .check_effective_acl(&c.namedomain, &target_info.namedomain, "persist:config")
                .is_ok_and(|chk| matches!(chk.effective_level.as_str(), "read" | "write" | "self"))
        };
        if can_read_config {
            let default_merged = state
                .plugin_store
                .get_merged_config_cached(
                    &c.namedomain,
                    &target_info.namedomain,
                    &target_info.parsed_defaults,
                )
                .await?;
            let scene_overrides = if effective_scene > DEFAULT_SCENE_ID {
                state
                    .scene_store
                    .as_ref()
                    .map(|sc| sc.get_scene_overrides(effective_scene, &target_info.namedomain))
                    .transpose()?
                    .unwrap_or_default()
            } else {
                BTreeMap::new()
            };
            config = Some(merge_config_for_scene(
                effective_scene,
                default_merged,
                scene_overrides,
            ));
        }
    }

    Ok(Json(build_plugin_dto(
        &target_info,
        topics,
        config,
        effective_scene,
    )))
}

async fn get_plugin_contract(
    AxumPath(target): AxumPath<String>,
    Query(query): Query<ContractQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<axum::response::Response, ApiError> {
    let caller = optional_caller_plugin(&headers, &state.plugins)?;
    let target_info = resolve_target_plugin(&state.plugins, caller.as_ref(), &target)?;
    let runtime_topics = state.plugin_store.list_topics(&target_info.namedomain)?;
    let merged_topics = merge_exported_topics(&target_info.exports.topics, &runtime_topics);
    let markdown = render_plugin_ai_contract_with_topics(&target_info, &merged_topics);

    let wants_text = query
        .format
        .as_deref()
        .is_some_and(|f| f.eq_ignore_ascii_case("text") || f.eq_ignore_ascii_case("markdown"));

    if wants_text {
        return Ok((
            [(http::header::CONTENT_TYPE, "text/markdown; charset=utf-8")],
            markdown,
        )
            .into_response());
    }

    Ok(Json(serde_json::json!({
        "plugin_name": target_info.name,
        "plugin_id": target_info.plugin_id,
        "version": target_info.version,
        "namedomain": target_info.namedomain,
        "name": target_info.display_title(),
        "exports": target_info.exports,
        "topics": merged_topics,
        "contract_markdown": markdown,
    }))
    .into_response())
}

async fn put_plugin_config_key(
    _: AdminGuard,
    AxumPath((target, key)): AxumPath<(String, String)>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(input): Json<WriteEntryInput>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_id = parse_write_scene_id(&query)?;
    let (caller, target_info) = resolve_config_write_target(&headers, &state.plugins, &target)?;
    let actor = caller.as_ref().map_or("admin@0", |c| c.namedomain.as_str());

    if scene_id == DEFAULT_SCENE_ID {
        let res = state
            .plugin_store
            .put_entry_cached(
                &target_info.namedomain,
                NamespaceRef::new(
                    StoreKind::Persist,
                    &target_info.namedomain,
                    PLUGIN_CONFIG_NAMESPACE,
                ),
                &key,
                input,
                &target_info.parsed_defaults,
            )
            .await?;
        state.plugin_hub.publish_data_changed(&res.mutation, actor);
        if let Some(ref sc) = state.scene_store {
            sc.notify_config_changed();
        }
        publish_scenes_changed(&state.plugin_hub);
        return Ok(Json(serde_json::json!({
            "scene": DEFAULT_SCENE_ID,
            "key": key,
            "entry": res.entry,
        })));
    }

    let scene_store = require_scene_store(&state)?;
    let entry = scene_store.put_scene_entry(
        scene_id,
        &target_info.namedomain,
        &key,
        input,
        &target_info.parsed_defaults,
    )?;
    publish_scene_config_changed(
        &state.plugin_hub,
        &target_info.namedomain,
        scene_id,
        "set",
        std::slice::from_ref(&key),
    );
    publish_scenes_changed(&state.plugin_hub);
    Ok(Json(serde_json::json!({
        "scene": scene_id,
        "key": key,
        "entry": entry,
    })))
}

async fn put_plugin_config_batch(
    _: AdminGuard,
    AxumPath(target): AxumPath<String>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<BatchSceneConfigBody>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_id = parse_write_scene_id(&query)?;
    let (caller, target_info) = resolve_config_write_target(&headers, &state.plugins, &target)?;
    let actor = caller.as_ref().map_or("admin@0", |c| c.namedomain.as_str());

    if scene_id == DEFAULT_SCENE_ID {
        let res = state
            .plugin_store
            .mset_entries_cached(
                &target_info.namedomain,
                NamespaceRef::new(
                    StoreKind::Persist,
                    &target_info.namedomain,
                    PLUGIN_CONFIG_NAMESPACE,
                ),
                body.entries,
                &target_info.parsed_defaults,
            )
            .await?;
        if let Some(ref mutation) = res.mutation {
            state.plugin_hub.publish_data_changed(mutation, actor);
        }
        if let Some(ref sc) = state.scene_store {
            sc.notify_config_changed();
        }
        publish_scenes_changed(&state.plugin_hub);
        return Ok(Json(serde_json::json!({
            "scene": DEFAULT_SCENE_ID,
            "entries": res.entries,
        })));
    }

    let scene_store = require_scene_store(&state)?;
    let committed = scene_store.mset_scene_entries(
        scene_id,
        &target_info.namedomain,
        body.entries,
        &target_info.parsed_defaults,
    )?;
    let keys: Vec<String> = committed.keys().cloned().collect();
    publish_scene_config_changed(
        &state.plugin_hub,
        &target_info.namedomain,
        scene_id,
        "mset",
        &keys,
    );
    publish_scenes_changed(&state.plugin_hub);
    Ok(Json(serde_json::json!({
        "scene": scene_id,
        "entries": committed,
    })))
}

async fn delete_plugin_config_key(
    _: AdminGuard,
    AxumPath((target, key)): AxumPath<(String, String)>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_id = parse_write_scene_id(&query)?;
    let (caller, target_info) = resolve_config_write_target(&headers, &state.plugins, &target)?;
    let actor = caller.as_ref().map_or("admin@0", |c| c.namedomain.as_str());

    if scene_id == DEFAULT_SCENE_ID {
        let res = state
            .plugin_store
            .delete_entry(
                &target_info.namedomain,
                NamespaceRef::new(
                    StoreKind::Persist,
                    &target_info.namedomain,
                    PLUGIN_CONFIG_NAMESPACE,
                ),
                &key,
            )
            .await?;
        if let Some(ref mutation) = res.mutation {
            state.plugin_hub.publish_data_changed(mutation, actor);
        }
        if let Some(ref sc) = state.scene_store {
            sc.notify_config_changed();
        }
        publish_scenes_changed(&state.plugin_hub);
        return Ok(Json(serde_json::json!({
            "scene": DEFAULT_SCENE_ID,
            "deleted": res.deleted,
        })));
    }

    let scene_store = require_scene_store(&state)?;
    let deleted = scene_store.delete_scene_entry(scene_id, &target_info.namedomain, &key)?;
    if deleted {
        publish_scene_config_changed(
            &state.plugin_hub,
            &target_info.namedomain,
            scene_id,
            "delete",
            std::slice::from_ref(&key),
        );
        publish_scenes_changed(&state.plugin_hub);
    }
    Ok(Json(serde_json::json!({
        "scene": scene_id,
        "deleted": deleted,
    })))
}

async fn clear_plugin_config(
    _: AdminGuard,
    AxumPath(target): AxumPath<String>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_id = parse_write_scene_id(&query)?;
    let (caller, target_info) = resolve_config_write_target(&headers, &state.plugins, &target)?;
    let actor = caller.as_ref().map_or("admin@0", |c| c.namedomain.as_str());

    if scene_id == DEFAULT_SCENE_ID {
        let res = state
            .plugin_store
            .clear_namespace(
                &target_info.namedomain,
                NamespaceRef::new(
                    StoreKind::Persist,
                    &target_info.namedomain,
                    PLUGIN_CONFIG_NAMESPACE,
                ),
            )
            .await?;
        if let Some(ref mutation) = res.mutation {
            state.plugin_hub.publish_data_changed(mutation, actor);
        }
        if let Some(ref sc) = state.scene_store {
            sc.notify_config_changed();
        }
        publish_scenes_changed(&state.plugin_hub);
        return Ok(Json(serde_json::json!({
            "scene": DEFAULT_SCENE_ID,
            "deleted": res.deleted_count,
        })));
    }

    let scene_store = require_scene_store(&state)?;
    let deleted = scene_store.clear_scene_plugin_config(scene_id, &target_info.namedomain)?;
    if deleted > 0 {
        publish_scene_config_changed(
            &state.plugin_hub,
            &target_info.namedomain,
            scene_id,
            "clear",
            &[],
        );
        publish_scenes_changed(&state.plugin_hub);
    }
    Ok(Json(serde_json::json!({
        "scene": scene_id,
        "deleted": deleted,
    })))
}

#[cfg(test)]
pub(super) async fn auth_manage(
    OptionalPeerIp(peer_ip): OptionalPeerIp,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<AuthManageBody>,
) -> Result<Response, ApiError> {
    let web_cfg = Arc::new(dambo_web_config(&state.config.server));
    let web = Arc::<WebRouterState>::from_ref(&DamboRouterState::new(state, web_cfg));
    handle_auth_manage(peer_ip, &headers, &web, &body)
}

/// Build the Layer 1 `/api/v1/*` Axum router (mounted via `.nest_service("/api/v1", api_router(state))`).
pub fn api_router(state: Arc<AppState>) -> Router {
    let web_cfg = Arc::new(dambo_web_config(&state.config.server));
    let router_state = DamboRouterState::new(state, Arc::clone(&web_cfg));
    Router::new()
        .route("/system/status", get(get_system_status))
        .route("/system/presence", get(get_system_presence))
        .route("/system/scene-events", get(get_system_scene_events))
        .route("/system/skills/{kind}", get(get_system_skill_wizard))
        .route("/system/danmaku", post(post_system_danmaku))
        .route("/system/lan-urls", get(get_system_lan_urls))
        .route("/system/room/options", get(get_system_room_options))
        .route("/system/room/connect", post(post_system_room_connect))
        .route("/system/room/disconnect", post(post_system_room_disconnect))
        .route(
            "/system/room/history/{room_id}",
            delete(delete_system_room_history),
        )
        .route("/system/record-raw", put(put_system_record_raw))
        .route("/system/active-scene", put(put_system_active_scene))
        .route("/system/auth/qr", post(post_system_auth_qr))
        .route("/system/auth/qr/poll", post(post_system_auth_qr_poll))
        .route("/system/auth/logout", post(post_system_auth_logout))
        .route("/scenes", get(list_scenes).post(post_scene))
        .route("/scenes/{scene_id}", put(put_scene).delete(delete_scene))
        .route("/plugins", get(list_plugins))
        .route("/plugins/{target}", get(get_plugin))
        .route("/plugins/{target}/contract", get(get_plugin_contract))
        .route(
            "/plugins/{target}/config",
            put(put_plugin_config_batch).delete(clear_plugin_config),
        )
        .route(
            "/plugins/{target}/config/{key}",
            put(put_plugin_config_key).delete(delete_plugin_config_key),
        )
        .merge(platform_routes::<DamboRouterState>())
        .layer(DefaultBodyLimit::max(API_MAX_BODY_BYTES))
        .layer(middleware::from_fn_with_state(
            web_cfg,
            security::api_security_middleware,
        ))
        .with_state(router_state)
}
