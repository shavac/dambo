use super::auth::{
    ADMIN_COOKIE_NAME, ApiError, DamboRouterState, OptionalPeerIp, dambo_web_config,
    optional_caller_plugin,
};
use crate::active_plugins::{
    GlobalActivePluginsSnapshot, compute_global_active_plugins, compute_scene_active_plugins,
};
use crate::auth::SendDanmakuError;
use crate::contract::{merge_exported_topics, render_plugin_ai_contract_with_topics};
use crate::db::PLUGIN_CONFIG_NAMESPACE;
use crate::plugin::{
    PluginApiError, PluginExports, PluginInfo, PluginRegistry, plugin_not_found_error,
};
use crate::plugin_hub::{
    publish_active_plugins_changed, publish_active_scene_changed, publish_scene_config_changed,
    publish_scenes_changed,
};
use crate::scene::{
    DEFAULT_SCENE_ID, SceneConfigEntryView, append_scene_query_ref, merge_config_for_scene,
};
use crate::server::AppState;
use axum::body::Bytes;
#[cfg(test)]
use axum::extract::FromRef;
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::handler::Handler;
use axum::response::IntoResponse;
#[cfg(test)]
use axum::response::Response;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router, middleware};
use http::{HeaderMap, StatusCode, Uri, header};
#[cfg(test)]
pub(super) use pekv_web::AuthManageBody;
use pekv_web::{
    AclStatus, AdminGuard, NamespaceRef, StoreKind, TopicMeta, TypedEntry, WriteEntryInput,
    platform_routes, security,
};
#[cfg(test)]
use pekv_web::{WebRouterState, router::handle_auth_manage};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::BTreeMap;
use std::fmt::Display;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

/// Global maximum JSON body size for `/api/v1/*` requests (2 MiB).
pub const API_MAX_BODY_BYTES: usize = 2 * 1024 * 1024;

// =============================================================================
// Shared Error, Context & Target Helpers
// =============================================================================

fn require_ctx<'a, T>(opt: Option<&'a T>, label: &str) -> Result<&'a T, ApiError> {
    opt.ok_or_else(|| {
        ApiError(PluginApiError::internal(format!(
            "{label} is unavailable in this runtime context"
        )))
    })
}

fn internal_err(e: impl Display) -> ApiError {
    ApiError(PluginApiError::internal(e.to_string()))
}

fn upstream_err(prefix: &str, e: impl Display) -> ApiError {
    ApiError(PluginApiError::new(
        StatusCode::BAD_GATEWAY,
        "UPSTREAM_ERROR",
        format!("{prefix}: {e}"),
    ))
}

fn invalid_arg(msg: impl Into<String>) -> ApiError {
    ApiError(PluginApiError::invalid_argument(msg))
}

fn forbidden_err(msg: impl Into<String>) -> ApiError {
    ApiError(PluginApiError::new(StatusCode::FORBIDDEN, "FORBIDDEN", msg))
}

fn scene_not_found(msg: impl Into<String>) -> ApiError {
    ApiError(PluginApiError::new(
        StatusCode::NOT_FOUND,
        "SCENE_NOT_FOUND",
        msg,
    ))
}

fn trimmed_non_empty(opt: Option<&str>) -> Option<&str> {
    opt.map(str::trim).filter(|s| !s.is_empty())
}

fn resolve_target_plugin(
    plugins: &PluginRegistry,
    caller: Option<&PluginInfo>,
    target: &str,
) -> Result<PluginInfo, ApiError> {
    plugins
        .resolve_target(caller.map(|c| c.name.as_str()), target)
        .ok_or_else(|| {
            ApiError(plugin_not_found_error(format!(
                "Target plugin '{target}' not found"
            )))
        })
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

fn active_scene_meta(state: &AppState) -> (u32, Option<String>) {
    let id = current_active_scene(state);
    let slug = state.scene_store.as_ref().and_then(|s| s.slug_for_id(id));
    (id, slug)
}

fn require_scene_store(state: &AppState) -> Result<&Arc<crate::scene::SceneStore>, ApiError> {
    require_ctx(state.scene_store.as_ref(), "Scene store")
}

// =============================================================================
// Request & Response DTOs
// =============================================================================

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
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    title_i18n: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    description_i18n: BTreeMap<String, String>,
    route: String,
    manage_route: String,
    has_custom_manage: bool,
    is_builtin: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    obs: Option<ObsDimensions>,
    defaults: BTreeMap<String, TypedEntry>,
    #[serde(skip_serializing_if = "PluginExports::is_empty")]
    exports: PluginExports,
    #[serde(skip_serializing_if = "Option::is_none")]
    config: Option<BTreeMap<String, SceneConfigEntryView>>,
    scene: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    scene_slug: Option<String>,
    topics: Vec<TopicMeta>,
}

fn build_plugin_dto(
    info: &PluginInfo,
    topics: Vec<TopicMeta>,
    config: Option<BTreeMap<String, SceneConfigEntryView>>,
    scene_id: u32,
    scene_url_key: Option<&str>,
    scene_slug: Option<String>,
) -> PluginSummaryDto {
    let obs = (info.obs_width.is_some() || info.obs_height.is_some()).then_some(ObsDimensions {
        width: info.obs_width,
        height: info.obs_height,
    });
    let id_fallback = (scene_id > DEFAULT_SCENE_ID).then(|| scene_id.to_string());
    let effective_ref = scene_url_key.or(id_fallback.as_deref());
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
        route: append_scene_query_ref(&info.route, effective_ref),
        manage_route: append_scene_query_ref(&info.manage_route, effective_ref),
        has_custom_manage: info.has_custom_manage,
        is_builtin: info.is_builtin,
        obs,
        defaults: (*info.parsed_defaults).clone(),
        exports: info.exports.clone(),
        config,
        scene: scene_id,
        scene_slug,
        topics,
    }
}

#[derive(Deserialize, Default)]
struct ContractQuery {
    format: Option<String>,
}

#[derive(Deserialize, Default)]
struct SceneQuery {
    scene: Option<String>,
}

#[derive(Deserialize)]
struct SceneUpsertBody {
    #[serde(default)]
    name: String,
    #[serde(default)]
    description: String,
    slug: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    visible: Option<bool>,
}

#[derive(Deserialize, Default)]
struct ListScenesQuery {
    #[serde(default)]
    include_hidden: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum SceneRefInput {
    Id(u32),
    Key(String),
}

#[derive(Deserialize)]
struct ActiveSceneBody {
    scene_id: Option<u32>,
    scene: Option<SceneRefInput>,
}

#[derive(Deserialize)]
struct BatchSceneConfigBody {
    entries: BTreeMap<String, WriteEntryInput>,
}

#[derive(Deserialize)]
pub(super) struct LanUrlsQuery {
    pub(super) path: Option<String>,
}

#[derive(Deserialize)]
struct SkillWizardQuery {
    lang: Option<String>,
}

#[derive(Deserialize)]
struct SystemDanmakuBody {
    msg: String,
}

fn default_sim_kind() -> String {
    "chat".to_string()
}

#[derive(Deserialize)]
struct SystemSimulateBody {
    #[serde(default = "default_sim_kind")]
    kind: String,
    #[serde(default)]
    content: String,
    uid: Option<u64>,
    uname: Option<String>,
    face: Option<String>,
    medal_name: Option<String>,
    medal_level: Option<u32>,
    guard_level: Option<u8>,
    emoticon: Option<String>,
    emots: Option<BTreeMap<String, String>>,
    price: Option<u64>,
    num: Option<u32>,
    is_admin: Option<bool>,
    contribution: Option<u64>,
    relation_tail: Option<crate::model::RelationTail>,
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
    let valid_cookie = security::extract_cookie(&headers, ADMIN_COOKIE_NAME)
        .is_some_and(|tok| state.admin_sessions.is_valid(&tok));
    let include_token = state.config.server.security_mode.is_strict()
        && (security::is_peer_loopback(peer_ip) || valid_cookie);
    Json(crate::net::build_lan_urls(
        &state.config.server,
        query.path.as_deref(),
        include_token,
    ))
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
            format!("Skill wizard '{kind}' not found"),
        )));
    };
    Ok(Json(json!({
        "kind": kind.trim().to_ascii_lowercase(),
        "skill": skill,
        "lang": lang,
        "markdown": markdown,
    })))
}

async fn get_system_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let (rec_enabled, rec_raw, rec_active, rec_file) = state.recorder.as_ref().map_or_else(
        || {
            (
                state.config.record.enabled,
                state.config.record.record_raw,
                false,
                None,
            )
        },
        |rec| {
            let file = rec
                .current_path()
                .and_then(|p| p.file_name().map(|s| s.to_string_lossy().into_owned()));
            (
                rec.is_enabled(),
                rec.is_record_raw_enabled(),
                file.is_some(),
                file,
            )
        },
    );
    let auth = state.auth.as_ref().map_or_else(
        || json!({ "is_login": false, "mid": 0, "uname": "" }),
        |a| {
            let s = a.current_state();
            json!({ "is_login": s.is_login, "mid": s.mid, "uname": s.uname })
        },
    );
    let (active_scene, active_scene_slug) = active_scene_meta(&state);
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

    Json(json!({
        "room_state": state.hub.room_state(),
        "room_info": state.hub.room_info(),
        "history_rooms": state.state_store.as_ref().map_or_default(|s| s.room_history()),
        "recording": {
            "enabled": rec_enabled,
            "record_raw": rec_raw,
            "active": rec_active,
            "current_file": rec_file,
        },
        "security_mode": state.config.server.security_mode,
        "plugin_count": state.plugins.len(),
        "active_scene": active_scene,
        "active_scene_slug": active_scene_slug,
        "scenes": state.scene_store.as_ref().map_or_default(|s| s.list()),
        "started_at_ms": state.started_at_ms,
        "uptime_secs": state.started_at.elapsed().as_secs(),
        "locale": locale,
        "pending_acl_count": pending_acl_count,
        "active_instances": state.instances.snapshot(),
        "active_plugins": build_active_plugins_snapshot(&state),
        "auth": auth,
    }))
}

async fn post_system_danmaku(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SystemDanmakuBody>,
) -> Result<impl IntoResponse, ApiError> {
    let auth = require_ctx(state.auth.as_ref(), "Danmaku sender")?;
    crate::send_danmaku_with(&state.hub, auth, &state.last_danmaku_sent_at, &body.msg)
        .await
        .map_err(|err| match err {
            SendDanmakuError::NotLoggedIn => ApiError(PluginApiError::new(
                StatusCode::PRECONDITION_FAILED,
                "BILIBILI_NOT_LOGGED_IN",
                "Not signed in to Bilibili",
            )),
            SendDanmakuError::AuthExpired(_) => ApiError(PluginApiError::new(
                StatusCode::PRECONDITION_FAILED,
                "BILIBILI_AUTH_EXPIRED",
                "Bilibili session expired",
            )),
            SendDanmakuError::NotConnected => ApiError(PluginApiError::new(
                StatusCode::CONFLICT,
                "NOT_CONNECTED",
                "Not connected to a live room",
            )),
            SendDanmakuError::EmptyMessage => invalid_arg("Danmaku message cannot be empty"),
            SendDanmakuError::MessageTooLong { max } => {
                invalid_arg(format!("Danmaku exceeds maximum {max} characters"))
            }
            SendDanmakuError::RateLimited(_) => ApiError(PluginApiError::too_many_requests(
                "Sending too fast; retry in 1s",
            )),
            SendDanmakuError::Rejected(reason) => {
                invalid_arg(format!("Danmaku rejected: {reason}"))
            }
            SendDanmakuError::Network(reason) => upstream_err("Failed to send danmaku", reason),
        })?;
    Ok(Json(json!({ "ok": true })))
}

static SIMULATE_SEQ: AtomicU64 = AtomicU64::new(1);

const MAX_SIM_CONTENT_CHARS: usize = 200;
const MAX_SIM_UNAME_CHARS: usize = 40;
const MAX_SIM_MEDAL_CHARS: usize = 20;
const MAX_SIM_URL_BYTES: usize = 16 * 1024;
const MAX_SIM_EMOTS_COUNT: usize = 16;

const ALLOWED_SIM_IMAGE_PREFIXES: &[&str] = &[
    "https://",
    "http://",
    "data:image/svg+xml",
    "data:image/png",
    "data:image/webp",
    "data:image/gif",
    "data:image/jpeg",
];

fn is_allowed_sim_image_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_SIM_URL_BYTES {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    ALLOWED_SIM_IMAGE_PREFIXES
        .iter()
        .any(|p| lower.starts_with(p))
}

fn parse_sim_image_url(opt: Option<&str>, err_msg: &str) -> Result<Option<String>, ApiError> {
    match trimmed_non_empty(opt) {
        Some(url) if is_allowed_sim_image_url(url) => Ok(Some(url.to_string())),
        Some(_) => Err(invalid_arg(err_msg)),
        None => Ok(None),
    }
}

fn validate_max_chars(val: &str, max: usize, field: &str) -> Result<(), ApiError> {
    if val.chars().count() > max {
        return Err(invalid_arg(format!(
            "Simulated {field} exceeds maximum {max} characters"
        )));
    }
    Ok(())
}

fn deterministic_mock_uid(uname: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in uname.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    900_000_001 + (hash % 99_999_998)
}

async fn post_system_simulate(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SystemSimulateBody>,
) -> Result<impl IntoResponse, ApiError> {
    let kind = body.kind.trim().to_ascii_lowercase();
    if !matches!(
        kind.as_str(),
        "chat" | "superchat" | "gift" | "guard" | "enter" | "like" | "follow"
    ) {
        return Err(invalid_arg(format!(
            "Unsupported simulated event kind '{}'",
            body.kind.trim()
        )));
    }

    let content = body.content.trim().to_string();
    validate_max_chars(&content, MAX_SIM_CONTENT_CHARS, "content")?;

    let emoticon = parse_sim_image_url(body.emoticon.as_deref(), "Invalid emoticon image URL")?;
    if matches!(kind.as_str(), "chat" | "superchat") && content.is_empty() && emoticon.is_none() {
        return Err(invalid_arg(
            "Simulated chat message requires non-empty content or emoticon",
        ));
    }

    let face = parse_sim_image_url(body.face.as_deref(), "Invalid avatar face URL")?;
    let emots = match body.emots {
        Some(map) if !map.is_empty() => {
            if map.len() > MAX_SIM_EMOTS_COUNT {
                return Err(invalid_arg(format!(
                    "Too many inline emots (max {MAX_SIM_EMOTS_COUNT})"
                )));
            }
            Some(
                map.into_iter()
                    .map(|(k, v)| {
                        let (key, val) = (k.trim(), v.trim());
                        if key.is_empty()
                            || key.chars().count() > 24
                            || !is_allowed_sim_image_url(val)
                        {
                            Err(invalid_arg("Invalid inline emots entry"))
                        } else {
                            Ok((key.to_string(), val.to_string()))
                        }
                    })
                    .collect::<Result<BTreeMap<_, _>, _>>()?,
            )
        }
        _ => None,
    };

    let uname = trimmed_non_empty(body.uname.as_deref())
        .unwrap_or("测试观众")
        .to_string();
    validate_max_chars(&uname, MAX_SIM_UNAME_CHARS, "uname")?;

    let medal_name = trimmed_non_empty(body.medal_name.as_deref()).map(ToString::to_string);
    if let Some(ref m) = medal_name {
        validate_max_chars(m, MAX_SIM_MEDAL_CHARS, "medal_name")?;
    }
    let medal_level = medal_name
        .as_ref()
        .map(|_| body.medal_level.unwrap_or(1).clamp(1, 240));

    let guard_level = match body.guard_level {
        None | Some(0) => None,
        Some(lvl @ 1..=3) => Some(lvl),
        Some(other) => {
            return Err(invalid_arg(format!(
                "Invalid guard_level '{other}' (expected 0..=3)"
            )));
        }
    };

    let uid = body
        .uid
        .filter(|&id| id > 0)
        .unwrap_or_else(|| deterministic_mock_uid(&uname));
    let msg_type = match kind.as_str() {
        "enter" => Some(1),
        "follow" => Some(2),
        _ => None,
    };
    let effective_content = if content.is_empty() {
        match kind.as_str() {
            "enter" => "进入了直播间",
            "like" => "为主播点赞了",
            "follow" => "关注了直播间",
            "guard" => match guard_level {
                Some(1) => "开通了总督",
                Some(2) => "开通了提督",
                _ => "开通了舰长",
            },
            "gift" => "小花花 x1",
            _ => "",
        }
        .to_string()
    } else {
        content
    };
    let price = body.price.unwrap_or(match kind.as_str() {
        "superchat" => 30_000,
        "guard" => match guard_level {
            Some(1) => 19_998_000,
            Some(2) => 1_998_000,
            _ => 198_000,
        },
        _ => 0,
    });
    let num = body.num.or(match kind.as_str() {
        "gift" | "guard" => Some(1),
        _ => None,
    });

    let room_state = state.hub.room_state();
    let timestamp = crate::model::now_unix_ms();
    let seq = SIMULATE_SEQ.fetch_add(1, Ordering::Relaxed);
    let dm_type = (kind == "chat").then_some(if emoticon.is_some() { 1 } else { 0 });

    let ev = crate::model::RawBiliEvent {
        seq,
        offset_ms: 0,
        timestamp,
        room_id: room_state.room_id,
        room_uname: room_state.room_uname,
        kind: kind.clone(),
        msg_type,
        uid,
        uname: uname.clone(),
        face,
        medal_name,
        medal_level,
        content: effective_content.clone(),
        dm_type,
        emoticon,
        emots,
        price,
        num,
        guard_level,
        is_admin: body.is_admin,
        raw_cmd: "DAMBO_SIMULATE".to_string(),
        ..Default::default()
    };

    // Inject into both Channel A (/ws) and Channel B (/ws/ev) WITHOUT writing to live JSONL recordings.
    state
        .hub
        .push_event_with_meta(&ev, body.contribution, body.relation_tail);
    if let Some(engine) = state.event_engine.as_ref() {
        engine.enqueue(ev.sanitized_for_standard_stream());
    }

    Ok(Json(json!({
        "ok": true,
        "event": {
            "seq": seq,
            "kind": kind,
            "uid": uid,
            "uname": uname,
            "content": effective_content,
            "timestamp": timestamp,
        }
    })))
}

async fn get_system_room_options(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let state_store = require_ctx(state.state_store.as_deref(), "Room state store")?;
    let options = crate::fetch_room_options_with(state.auth.as_deref(), state_store).await;
    Ok(Json(options))
}

async fn post_system_room_connect(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<RoomConnectBody>,
) -> Result<impl IntoResponse, ApiError> {
    let room_id = crate::collector::parse_room_input(&body.target).ok_or_else(|| {
        invalid_arg(format!(
            "Cannot parse room ID or URL: '{}'",
            body.target.trim()
        ))
    })?;
    let collector = require_ctx(state.collector.as_ref(), "Room controller")?;
    let auth = require_ctx(state.auth.as_ref(), "Room controller")?;
    let recorder = require_ctx(state.recorder.as_ref(), "Room controller")?;
    let event_engine = require_ctx(state.event_engine.as_ref(), "Room controller")?;
    let state_store = require_ctx(state.state_store.as_ref(), "Room controller")?;
    let ctx = crate::collector::CollectorContext {
        auth: auth.clone(),
        hub: state.hub.clone(),
        recorder: recorder.clone(),
        event_engine: event_engine.clone(),
        avatar_cache_size: state.config.bilibili.avatar_cache_size,
    };
    crate::connect_room_with(collector, state_store, ctx, room_id, true)
        .await
        .map_err(internal_err)?;
    Ok(Json(json!({ "ok": true, "room_id": room_id })))
}

async fn post_system_room_disconnect(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let collector = require_ctx(state.collector.as_ref(), "Room controller")?;
    let recorder = require_ctx(state.recorder.as_ref(), "Room controller")?;
    let event_engine = require_ctx(state.event_engine.as_ref(), "Room controller")?;
    let state_store = require_ctx(state.state_store.as_ref(), "Room controller")?;
    crate::disconnect_room_with(collector, &state.hub, recorder, event_engine, state_store)
        .await
        .map_err(internal_err)?;
    Ok(Json(json!({ "ok": true })))
}

async fn delete_system_room_history(
    _: AdminGuard,
    AxumPath(room_id): AxumPath<u64>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let state_store = require_ctx(state.state_store.as_ref(), "Room state store")?;
    let history_rooms = state_store
        .remove_history_room(room_id)
        .map_err(internal_err)?;
    Ok(Json(json!({ "history_rooms": history_rooms })))
}

async fn put_system_record_raw(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<RecordRawBody>,
) -> Result<impl IntoResponse, ApiError> {
    let recorder = require_ctx(state.recorder.as_ref(), "Recorder controller")?;
    let state_store = require_ctx(state.state_store.as_ref(), "Recorder controller")?;
    crate::set_record_raw_with(recorder, state_store, body.enabled).map_err(internal_err)?;
    Ok(Json(json!({ "ok": true, "record_raw": body.enabled })))
}

async fn post_system_auth_qr(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let auth = require_ctx(state.auth.as_ref(), "Auth manager")?;
    let qr = auth
        .generate_qr()
        .await
        .map_err(|e| upstream_err("Failed to generate Bilibili QR code", e))?;
    Ok(Json(json!({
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
        return Err(invalid_arg("Missing required 'qrcode_key'"));
    }
    let auth = require_ctx(state.auth.as_ref(), "Auth manager")?;
    let status = auth
        .poll_qr(key)
        .await
        .map_err(|e| upstream_err("Failed to poll Bilibili QR login status", e))?;
    let payload = match status {
        crate::auth::QrPollStatus::Waiting => json!({ "status": "waiting" }),
        crate::auth::QrPollStatus::Scanned => json!({ "status": "scanned" }),
        crate::auth::QrPollStatus::Expired => json!({ "status": "expired" }),
        crate::auth::QrPollStatus::Success(_) => {
            let s = auth.current_state();
            json!({
                "status": "success",
                "auth": { "is_login": s.is_login, "mid": s.mid, "uname": s.uname }
            })
        }
        crate::auth::QrPollStatus::Error(message) => {
            json!({ "status": "error", "message": message })
        }
    };
    Ok(Json(payload))
}

async fn post_system_auth_logout(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    require_ctx(state.auth.as_ref(), "Auth manager")?
        .logout()
        .map_err(internal_err)?;
    Ok(Json(json!({ "ok": true })))
}

// =============================================================================
// Scene & Active Plugin Handlers
// =============================================================================

fn resolve_write_scene_id(state: &AppState, query: &SceneQuery) -> Result<u32, ApiError> {
    let Some(raw) = trimmed_non_empty(query.scene.as_deref()) else {
        return Ok(DEFAULT_SCENE_ID);
    };
    if raw == "0" {
        return Ok(DEFAULT_SCENE_ID);
    }
    if raw.eq_ignore_ascii_case("general") {
        return Err(invalid_arg("'general' is not a valid scene"));
    }
    if let Some(sc) = state.scene_store.as_ref() {
        return sc.resolve_write_scene_query(Some(raw)).map_err(ApiError);
    }
    raw.parse::<u32>()
        .map_err(|_| invalid_arg(format!("Invalid scene parameter '{raw}'")))
}

fn resolve_scene_path_id(
    scene_store: &crate::scene::SceneStore,
    scene_ref: &str,
) -> Result<u32, ApiError> {
    scene_store
        .resolve_scene_ref(scene_ref)
        .map(|r| r.id)
        .ok_or_else(|| scene_not_found(format!("Scene '{scene_ref}' not found")))
}

fn build_active_plugins_snapshot(state: &AppState) -> GlobalActivePluginsSnapshot {
    let active_scene = current_active_scene(state);
    state.scene_store.as_ref().map_or_default(|store| {
        compute_global_active_plugins(active_scene, store, &state.plugins, &state.instances)
    })
}

fn notify_active_plugins_changed(state: &AppState) {
    let snap = build_active_plugins_snapshot(state);
    publish_active_plugins_changed(&state.plugin_hub, &snap);
}

async fn get_active_plugins(
    Query(query): Query<SceneQuery>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let (active_scene, active_scene_slug) = active_scene_meta(&state);
    if let Some(raw_ref) = trimmed_non_empty(query.scene.as_deref()) {
        if raw_ref == "0" {
            return Ok(Json(json!({
                "active_scene": active_scene,
                "active_scene_slug": active_scene_slug,
                "scene_id": DEFAULT_SCENE_ID,
                "active_plugin_count": 0,
                "active_plugins": [],
            })));
        }
        let scene_store = require_scene_store(&state)?;
        let summary = compute_scene_active_plugins(
            raw_ref,
            active_scene,
            scene_store,
            &state.plugins,
            &state.instances,
        )
        .ok_or_else(|| scene_not_found(format!("Scene '{raw_ref}' not found")))?;
        return Ok(Json(json!({
            "active_scene": active_scene,
            "active_scene_slug": active_scene_slug,
            "scene_id": summary.scene_id,
            "scene_name": summary.scene_name,
            "slug": summary.slug,
            "url_key": summary.url_key,
            "is_active": summary.is_active,
            "active_plugin_count": summary.active_plugin_count,
            "active_plugins": summary.active_plugins,
        })));
    }

    let snap = build_active_plugins_snapshot(&state);
    Ok(Json(serde_json::to_value(snap).unwrap_or_default()))
}

async fn list_scenes(
    Query(query): Query<ListScenesQuery>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let include_hidden = query
        .include_hidden
        .as_deref()
        .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"));
    let (active_scene, active_scene_slug) = active_scene_meta(&state);
    let mut scenes = match state.scene_store.as_ref() {
        Some(store) => {
            store
                .list_summaries(
                    active_scene,
                    &state.plugins,
                    &state.plugin_store,
                    &state.instances,
                )
                .await?
        }
        None => Vec::new(),
    };
    if !include_hidden {
        scenes.retain(|s| s.visible);
    }
    Ok(Json(json!({
        "active_scene": active_scene,
        "active_scene_slug": active_scene_slug,
        "scenes": scenes,
    })))
}

async fn post_scene(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SceneUpsertBody>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    let created = scene_store.create_scene_with_options(
        &body.name,
        &body.description,
        body.slug.as_deref(),
        body.color.as_deref(),
    )?;
    publish_scenes_changed(&state.plugin_hub);
    notify_active_plugins_changed(&state);
    Ok((StatusCode::CREATED, Json(json!({ "scene": created }))))
}

async fn put_scene(
    _: AdminGuard,
    AxumPath(scene_ref): AxumPath<String>,
    State(state): State<Arc<AppState>>,
    Json(body): Json<SceneUpsertBody>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    let scene_id = resolve_scene_path_id(scene_store, &scene_ref)?;
    let slug_update = body
        .slug
        .as_deref()
        .map(|s| Some(s.trim()).filter(|t| !t.is_empty()));
    let color_update = body
        .color
        .as_deref()
        .map(|c| Some(c.trim()).filter(|t| !t.is_empty()));
    let updated = scene_store.update_scene_full(
        scene_id,
        &body.name,
        &body.description,
        slug_update,
        color_update,
        body.visible,
    )?;
    let mut active_scene_changed = false;
    let mut active_scene = current_active_scene(&state);
    if !updated.visible
        && let Some(state_store) = state.state_store.as_ref()
        && state_store.active_scene() == scene_id
        && let Some(next_vis) = scene_store.list().into_iter().find(|s| s.visible)
    {
        state_store
            .set_active_scene(next_vis.id)
            .map_err(internal_err)?;
        active_scene = next_vis.id;
        active_scene_changed = true;
    }
    publish_scenes_changed(&state.plugin_hub);
    if active_scene_changed {
        let active_scene_slug = scene_store.slug_for_id(active_scene);
        publish_active_scene_changed(
            &state.plugin_hub,
            &state.plugins,
            active_scene,
            active_scene_slug.as_deref(),
        );
    }
    notify_active_plugins_changed(&state);
    Ok(Json(json!({ "scene": updated })))
}

async fn delete_scene(
    _: AdminGuard,
    AxumPath(scene_ref): AxumPath<String>,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    let scene_id = resolve_scene_path_id(scene_store, &scene_ref)?;
    let deleted = scene_store.delete_scene_cascade(scene_id)?;

    let mut active_scene = current_active_scene(&state);
    let mut active_scene_changed = false;
    if let Some(state_store) = state.state_store.as_ref()
        && state_store.active_scene() == scene_id
    {
        // Auto-switch to the smallest-ID remaining business scene; fall back to unselected (0) only when none remain
        let next_scene = scene_store
            .list()
            .into_iter()
            .next()
            .map_or(DEFAULT_SCENE_ID, |s| s.id);
        state_store
            .set_active_scene(next_scene)
            .map_err(internal_err)?;
        active_scene = next_scene;
        active_scene_changed = true;
    }

    for domain in &deleted.affected_namedomains {
        publish_scene_config_changed(&state.plugin_hub, domain, scene_id, None, "clear", &[]);
    }
    publish_scenes_changed(&state.plugin_hub);
    let active_scene_slug = scene_store.slug_for_id(active_scene);
    if active_scene_changed {
        publish_active_scene_changed(
            &state.plugin_hub,
            &state.plugins,
            active_scene,
            active_scene_slug.as_deref(),
        );
    }
    notify_active_plugins_changed(&state);

    Ok(Json(json!({
        "ok": true,
        "deleted_scene_id": deleted.scene_id,
        "deleted_entries": deleted.deleted_entries,
        "affected_namedomains": deleted.affected_namedomains,
        "active_scene": active_scene,
        "active_scene_slug": active_scene_slug,
    })))
}

async fn put_system_active_scene(
    _: AdminGuard,
    State(state): State<Arc<AppState>>,
    Json(body): Json<ActiveSceneBody>,
) -> Result<impl IntoResponse, ApiError> {
    let scene_store = require_scene_store(&state)?;
    let target_scene_id = match (body.scene, body.scene_id) {
        (Some(SceneRefInput::Id(0)), _) | (None, Some(0)) | (None, None) => DEFAULT_SCENE_ID,
        (Some(SceneRefInput::Id(id)), _) | (None, Some(id)) => {
            if !scene_store.contains(id) {
                return Err(scene_not_found(format!("Scene #{id} not found")));
            }
            id
        }
        (Some(SceneRefInput::Key(ref raw)), _) => match raw.trim() {
            "" | "0" => DEFAULT_SCENE_ID,
            trimmed => resolve_scene_path_id(scene_store, trimmed)?,
        },
    };
    require_ctx(state.state_store.as_ref(), "State store")?
        .set_active_scene(target_scene_id)
        .map_err(internal_err)?;
    let active_scene_slug = scene_store.slug_for_id(target_scene_id);
    publish_active_scene_changed(
        &state.plugin_hub,
        &state.plugins,
        target_scene_id,
        active_scene_slug.as_deref(),
    );
    notify_active_plugins_changed(&state);
    Ok(Json(json!({
        "ok": true,
        "active_scene": target_scene_id,
        "active_scene_slug": active_scene_slug,
    })))
}

// =============================================================================
// Plugin Discovery & Scene-Aware Config Handlers
// =============================================================================

async fn list_plugins(State(state): State<Arc<AppState>>) -> Result<impl IntoResponse, ApiError> {
    let list = state.plugins.list();
    let mut topics_by_owner = state.plugin_store.list_all_topics_grouped()?;
    let out: Vec<_> = list
        .iter()
        .map(|info| {
            let topics = topics_by_owner.remove(&info.namedomain).unwrap_or_default();
            build_plugin_dto(info, topics, None, DEFAULT_SCENE_ID, None, None)
        })
        .collect();
    Ok(Json(json!({ "plugins": out })))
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

    let sc = state.scene_store.as_ref();
    let effective_scene = sc.map_or(DEFAULT_SCENE_ID, |sc| {
        sc.resolve_effective_read_scene_ref(query.scene.as_deref())
    });
    let scene_url_key = sc.and_then(|sc| sc.url_key_for_id(effective_scene));
    let scene_slug = sc.and_then(|sc| sc.slug_for_id(effective_scene));

    let mut config = None;
    if let Some(ref c) = caller {
        let can_read_config = c.namedomain == target_info.namedomain
            || state
                .plugin_store
                .check_effective_acl(&c.namedomain, &target_info.namedomain, "persist:config")
                .is_ok_and(|chk| matches!(chk.effective_level.as_str(), "read" | "write" | "self"));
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
                sc.map(|sc| sc.get_scene_overrides(effective_scene, &target_info.namedomain))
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
        scene_url_key.as_deref(),
        scene_slug,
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
            [(header::CONTENT_TYPE, "text/markdown; charset=utf-8")],
            markdown,
        )
            .into_response());
    }

    Ok(Json(json!({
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

struct ConfigWriteCtx {
    scene_id: u32,
    caller: Option<PluginInfo>,
    target: PluginInfo,
}

impl ConfigWriteCtx {
    fn resolve(
        state: &AppState,
        query: &SceneQuery,
        headers: &HeaderMap,
        target: &str,
    ) -> Result<Self, ApiError> {
        let scene_id = resolve_write_scene_id(state, query)?;
        let caller = optional_caller_plugin(headers, &state.plugins)?;
        let target = resolve_target_plugin(&state.plugins, caller.as_ref(), target)?;
        if let Some(ref c) = caller
            && c.namedomain != target.namedomain
        {
            return Err(forbidden_err(format!(
                "Cross-plugin writes to '{}' config are not allowed",
                target.namedomain
            )));
        }
        Ok(Self {
            scene_id,
            caller,
            target,
        })
    }

    fn actor(&self) -> &str {
        self.caller
            .as_ref()
            .map_or("admin@0", |c| c.namedomain.as_str())
    }

    fn scene_target<'a>(
        &self,
        state: &'a AppState,
    ) -> Result<(&'a crate::scene::SceneStore, Option<String>), ApiError> {
        let store = require_scene_store(state)?;
        let slug = store.slug_for_id(self.scene_id);
        Ok((store.as_ref(), slug))
    }
}

fn notify_default_config_write(state: &AppState) {
    if let Some(sc) = state.scene_store.as_ref() {
        sc.notify_config_changed();
    }
    publish_scenes_changed(&state.plugin_hub);
}

fn notify_scene_config_write(
    state: &AppState,
    ctx: &ConfigWriteCtx,
    scene_slug: Option<&str>,
    op: &str,
    keys: &[String],
) {
    publish_scene_config_changed(
        &state.plugin_hub,
        &ctx.target.namedomain,
        ctx.scene_id,
        scene_slug,
        op,
        keys,
    );
    publish_scenes_changed(&state.plugin_hub);
    notify_active_plugins_changed(state);
}

async fn put_plugin_config_key(
    _: AdminGuard,
    AxumPath((target, key)): AxumPath<(String, String)>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(input): Json<WriteEntryInput>,
) -> Result<impl IntoResponse, ApiError> {
    let ctx = ConfigWriteCtx::resolve(&state, &query, &headers, &target)?;
    let domain = &ctx.target.namedomain;
    if ctx.scene_id == DEFAULT_SCENE_ID {
        let ns = NamespaceRef::new(StoreKind::Persist, domain, PLUGIN_CONFIG_NAMESPACE);
        let res = state
            .plugin_store
            .put_entry_cached(domain, ns, &key, input, &ctx.target.parsed_defaults)
            .await?;
        state
            .plugin_hub
            .publish_data_changed(&res.mutation, ctx.actor());
        notify_default_config_write(&state);
        return Ok(Json(
            json!({ "scene": DEFAULT_SCENE_ID, "key": key, "entry": res.entry }),
        ));
    }

    let (scene_store, scene_slug) = ctx.scene_target(&state)?;
    let entry = scene_store.put_scene_entry(
        ctx.scene_id,
        domain,
        &key,
        input,
        &ctx.target.parsed_defaults,
    )?;
    notify_scene_config_write(
        &state,
        &ctx,
        scene_slug.as_deref(),
        "set",
        std::slice::from_ref(&key),
    );
    Ok(Json(
        json!({ "scene": ctx.scene_id, "scene_slug": scene_slug, "key": key, "entry": entry }),
    ))
}

async fn put_plugin_config_batch(
    _: AdminGuard,
    AxumPath(target): AxumPath<String>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(body): Json<BatchSceneConfigBody>,
) -> Result<impl IntoResponse, ApiError> {
    let ctx = ConfigWriteCtx::resolve(&state, &query, &headers, &target)?;
    let domain = &ctx.target.namedomain;
    if ctx.scene_id == DEFAULT_SCENE_ID {
        let ns = NamespaceRef::new(StoreKind::Persist, domain, PLUGIN_CONFIG_NAMESPACE);
        let res = state
            .plugin_store
            .mset_entries_cached(domain, ns, body.entries, &ctx.target.parsed_defaults)
            .await?;
        if let Some(ref m) = res.mutation {
            state.plugin_hub.publish_data_changed(m, ctx.actor());
        }
        notify_default_config_write(&state);
        return Ok(Json(
            json!({ "scene": DEFAULT_SCENE_ID, "entries": res.entries }),
        ));
    }

    let (scene_store, scene_slug) = ctx.scene_target(&state)?;
    let committed = scene_store.mset_scene_entries(
        ctx.scene_id,
        domain,
        body.entries,
        &ctx.target.parsed_defaults,
    )?;
    let keys: Vec<String> = committed.keys().cloned().collect();
    notify_scene_config_write(&state, &ctx, scene_slug.as_deref(), "mset", &keys);
    Ok(Json(
        json!({ "scene": ctx.scene_id, "scene_slug": scene_slug, "entries": committed }),
    ))
}

async fn delete_plugin_config_key(
    _: AdminGuard,
    AxumPath((target, key)): AxumPath<(String, String)>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let ctx = ConfigWriteCtx::resolve(&state, &query, &headers, &target)?;
    let domain = &ctx.target.namedomain;
    if ctx.scene_id == DEFAULT_SCENE_ID {
        let ns = NamespaceRef::new(StoreKind::Persist, domain, PLUGIN_CONFIG_NAMESPACE);
        let res = state.plugin_store.delete_entry(domain, ns, &key).await?;
        if let Some(ref m) = res.mutation {
            state.plugin_hub.publish_data_changed(m, ctx.actor());
        }
        notify_default_config_write(&state);
        return Ok(Json(
            json!({ "scene": DEFAULT_SCENE_ID, "deleted": res.deleted }),
        ));
    }

    let (scene_store, scene_slug) = ctx.scene_target(&state)?;
    let deleted = scene_store.delete_scene_entry(ctx.scene_id, domain, &key)?;
    if deleted {
        notify_scene_config_write(
            &state,
            &ctx,
            scene_slug.as_deref(),
            "delete",
            std::slice::from_ref(&key),
        );
    }
    Ok(Json(
        json!({ "scene": ctx.scene_id, "scene_slug": scene_slug, "deleted": deleted }),
    ))
}

async fn clear_plugin_config(
    _: AdminGuard,
    AxumPath(target): AxumPath<String>,
    Query(query): Query<SceneQuery>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let ctx = ConfigWriteCtx::resolve(&state, &query, &headers, &target)?;
    let domain = &ctx.target.namedomain;
    if ctx.scene_id == DEFAULT_SCENE_ID {
        let ns = NamespaceRef::new(StoreKind::Persist, domain, PLUGIN_CONFIG_NAMESPACE);
        let res = state.plugin_store.clear_namespace(domain, ns).await?;
        if let Some(ref m) = res.mutation {
            state.plugin_hub.publish_data_changed(m, ctx.actor());
        }
        notify_default_config_write(&state);
        return Ok(Json(
            json!({ "scene": DEFAULT_SCENE_ID, "deleted": res.deleted_count }),
        ));
    }

    let (scene_store, scene_slug) = ctx.scene_target(&state)?;
    let deleted = scene_store.clear_scene_plugin_config(ctx.scene_id, domain)?;
    if deleted > 0 {
        notify_scene_config_write(&state, &ctx, scene_slug.as_deref(), "clear", &[]);
    }
    Ok(Json(
        json!({ "scene": ctx.scene_id, "scene_slug": scene_slug, "deleted": deleted }),
    ))
}

// =============================================================================
// Plugin Asset Handlers
// =============================================================================

fn parse_referer_path_segments(headers: &HeaderMap) -> Option<Vec<String>> {
    let raw = headers.get(header::REFERER)?.to_str().ok()?.trim();
    let uri = raw.parse::<Uri>().ok()?;
    Some(
        uri.path()
            .trim_matches('/')
            .split('/')
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .collect(),
    )
}

fn require_caller_plugin(
    headers: &HeaderMap,
    plugins: &PluginRegistry,
) -> Result<PluginInfo, ApiError> {
    optional_caller_plugin(headers, plugins)?
        .ok_or_else(|| invalid_arg("Missing required 'X-Dambo-Plugin' header"))
}

fn require_self_asset_caller(
    headers: &HeaderMap,
    plugins: &PluginRegistry,
) -> Result<PluginInfo, ApiError> {
    let caller = require_caller_plugin(headers, plugins)?;
    if let Some(segs) = parse_referer_path_segments(headers)
        && let Some(first) = segs.first()
        && crate::plugin::is_valid_plugin_name(first)
        && first != &caller.name
    {
        return Err(forbidden_err(format!(
            "Cross-plugin asset access from '{first}' to '{}' is not allowed",
            caller.name
        )));
    }
    Ok(caller)
}

fn require_manage_asset_caller(
    headers: &HeaderMap,
    plugins: &PluginRegistry,
) -> Result<PluginInfo, ApiError> {
    let caller = require_caller_plugin(headers, plugins)?;
    let segs = parse_referer_path_segments(headers).ok_or_else(|| {
        forbidden_err("Asset mutations require a valid plugin manage page Referer")
    })?;
    if segs.len() != 2 || segs[0] != caller.name || segs[1] != "m" {
        return Err(forbidden_err(format!(
            "Asset writes are only permitted from '/{}/m'",
            caller.name
        )));
    }
    Ok(caller)
}

fn percent_decode_utf8(raw: &str) -> String {
    percent_encoding::percent_decode_str(raw)
        .decode_utf8_lossy()
        .into_owned()
}

async fn list_plugin_assets(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let caller = require_self_asset_caller(&headers, &state.plugins)?;
    let resp = state
        .asset_store
        .list_assets(&caller.plugin_id, &state.html_dir, &caller.name)
        .await
        .map_err(ApiError)?;
    Ok(Json(resp))
}

async fn post_plugin_asset(
    _: AdminGuard,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    body: Bytes,
) -> Result<impl IntoResponse, ApiError> {
    let caller = require_manage_asset_caller(&headers, &state.plugins)?;
    let decoded_name = headers
        .get("x-dambo-asset-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode_utf8);
    let resp = state
        .asset_store
        .save_upload(&caller.plugin_id, &body, decoded_name.as_deref())
        .await
        .map_err(ApiError)?;
    Ok((StatusCode::CREATED, Json(resp)))
}

async fn delete_plugin_asset(
    _: AdminGuard,
    AxumPath(asset_id): AxumPath<String>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    let caller = require_manage_asset_caller(&headers, &state.plugins)?;
    let resp = state
        .asset_store
        .delete_upload(&caller.plugin_id, &asset_id)
        .await
        .map_err(ApiError)?;
    Ok(Json(resp))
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

async fn get_system_current_session(
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let rs = state.hub.room_state();
    let snap = state.hub.snapshot();
    let (mut summary, mut events) = if let Some(recorder) = state.recorder.as_ref() {
        let rec = Arc::clone(recorder);
        tokio::task::spawn_blocking(move || rec.read_current_session_events(2000))
            .await
            .ok()
            .flatten()
    } else {
        None
    }
    .unwrap_or_else(|| {
        let mut summary = crate::model::SessionSummary::default();
        let items: Vec<crate::model::RawBiliEvent> = snap
            .items
            .iter()
            .cloned()
            .map(|it| {
                crate::recorder::accumulate_session_summary(&mut summary, &it.kind, it.price);
                crate::model::RawBiliEvent {
                    seq: it.seq,
                    timestamp: it.timestamp,
                    room_id: if it.room_id > 0 {
                        it.room_id
                    } else {
                        rs.room_id
                    },
                    room_uname: rs.room_uname.clone(),
                    kind: it.kind,
                    msg_type: it.msg_type,
                    uid: it.uid,
                    uname: it.uname,
                    face: it.face,
                    medal_name: it.medal_name,
                    medal_level: it.medal_level,
                    medal_room_id: it.medal_room_id,
                    is_admin: it.is_admin,
                    content: it.content,
                    emoticon: it.emoticon,
                    emots: it.emots,
                    price: it.price,
                    num: it.num,
                    guard_level: it.guard_level,
                    ids: it.ids,
                    batch_combo_id: it.batch_combo_id,
                    combo_stay_time: it.combo_stay_time,
                    ..Default::default()
                }
            })
            .collect();
        (summary, items)
    });

    // Merge any active SuperChats seeded into StateHub on initial connect if not already in recorder
    for it in snap.items {
        if !matches!(it.kind.as_str(), "superchat" | "super_chat") {
            continue;
        }
        let already = events.iter().any(|ev| {
            matches!(ev.kind.as_str(), "superchat" | "super_chat")
                && ev.uid == it.uid
                && ev.price == it.price
                && ev.content == it.content
                && ev.timestamp.abs_diff(it.timestamp) <= 5_000
        });
        if !already {
            crate::recorder::accumulate_session_summary(&mut summary, &it.kind, it.price);
            events.push(crate::model::RawBiliEvent {
                seq: it.seq,
                timestamp: it.timestamp,
                room_id: if it.room_id > 0 {
                    it.room_id
                } else {
                    rs.room_id
                },
                room_uname: rs.room_uname.clone(),
                kind: it.kind,
                uid: it.uid,
                uname: it.uname,
                face: it.face,
                medal_name: it.medal_name,
                medal_level: it.medal_level,
                medal_room_id: it.medal_room_id,
                is_admin: it.is_admin,
                content: it.content,
                price: it.price,
                guard_level: it.guard_level,
                ..Default::default()
            });
        }
    }
    events.sort_by_key(|ev| (ev.timestamp, ev.seq));

    if let Some(room_likes) = rs.room_like_count {
        summary.like_count = summary.like_count.max(room_likes);
    }

    Ok(Json(json!({
        "room_id": rs.room_id,
        "room_uname": rs.room_uname,
        "room_title": rs.room_title,
        "is_live": rs.is_live,
        "connected": rs.connected,
        "live_start_time": rs.live_start_time,
        "room_like_count": rs.room_like_count,
        "summary": summary,
        "events": events,
    })))
}

/// Build the Layer 1 `/api/v1/*` Axum router (mounted via `.nest_service("/api/v1", api_router(state))`).
pub fn api_router(state: Arc<AppState>) -> Router {
    let web_cfg = Arc::new(dambo_web_config(&state.config.server));
    let router_state = DamboRouterState::new(state, Arc::clone(&web_cfg));
    Router::new()
        .route("/system/status", get(get_system_status))
        .route("/system/session/current", get(get_system_current_session))
        .route("/system/skills/{kind}", get(get_system_skill_wizard))
        .route("/system/danmaku", post(post_system_danmaku))
        .route("/system/simulate", post(post_system_simulate))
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
        .route("/active-plugins", get(get_active_plugins))
        .route("/scenes", get(list_scenes).post(post_scene))
        .route("/scenes/{scene_id}", put(put_scene).delete(delete_scene))
        .route(
            "/assets",
            get(list_plugin_assets).post(post_plugin_asset.layer(DefaultBodyLimit::disable())),
        )
        .route("/assets/{asset_id}", delete(delete_plugin_asset))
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
