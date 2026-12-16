use super::auth::{
    ADMIN_COOKIE_NAME, ApiError, DamboRouterState, OptionalPeerIp, dambo_web_config,
    optional_caller_plugin,
};
use crate::{
    active_plugins::{
        GlobalActivePluginsSnapshot, compute_global_active_plugins, compute_scene_active_plugins,
    },
    auth::{QrPollStatus, SendDanmakuError as DmErr},
    collector::CollectorContext,
    contract::{merge_exported_topics, render_plugin_ai_contract_with_topics},
    db::PLUGIN_CONFIG_NAMESPACE,
    model::{RawBiliEvent, RoomStateSnapshot, SnapshotItem},
    plugin::{PluginApiError, PluginInfo, PluginRegistry, plugin_not_found_error},
    plugin_hub::{publish_active_scene_changed, publish_admin_event, publish_scene_config_changed},
    scene::{
        DEFAULT_SCENE_ID, SceneConfigEntryView, SceneStore, append_scene_query_ref,
        merge_config_for_scene,
    },
    server::{AppState, referer_segments},
    session_store::{DEFAULT_FETCH_LIMIT, FetchBeforeQuery, UpsertGiftInput},
};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router, body::Bytes, handler::Handler, middleware};
use http::{HeaderMap, StatusCode as Sc, header};
use pekv_web::{AclStatus, AdminGuard, NamespaceRef, StoreKind, TopicMeta, WriteEntryInput};
use pekv_web::{platform_routes, security};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::{Arc, atomic::AtomicU64, atomic::Ordering};

pub const API_MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
type St = State<Arc<AppState>>;
type P<T> = Path<T>;
type Q = Query<ApiQuery>;
type H = HeaderMap;
type J<T = Value> = Json<T>;
type Res<T = Json<Value>> = Result<T, ApiError>;

fn internal(e: impl std::fmt::Display) -> ApiError {
    PluginApiError::internal(e.to_string()).into()
}
fn bad_req(msg: impl Into<String>) -> ApiError {
    PluginApiError::invalid_argument(msg).into()
}
fn api_err(st: Sc, code: &'static str, msg: impl Into<String>) -> ApiError {
    ApiError(PluginApiError::new(st, code, msg))
}
fn forbidden(msg: impl Into<String>) -> ApiError {
    api_err(Sc::FORBIDDEN, "FORBIDDEN", msg)
}
fn scene_404(s: impl std::fmt::Display) -> ApiError {
    api_err(
        Sc::NOT_FOUND,
        "SCENE_NOT_FOUND",
        format!("Scene {s} not found"),
    )
}
fn upstream(lbl: &str, e: impl std::fmt::Display) -> ApiError {
    api_err(Sc::BAD_GATEWAY, "UPSTREAM_ERROR", format!("{lbl}: {e}"))
}
fn trimmed(opt: Option<&str>) -> Option<&str> {
    opt.map(str::trim).filter(|s| !s.is_empty())
}
fn req_str<'a>(v: &'a Value, k: &str) -> Result<&'a str, ApiError> {
    v.get(k)
        .and_then(Value::as_str)
        .ok_or_else(|| bad_req(format!("Missing required '{k}'")))
}
fn resolve_target(reg: &PluginRegistry, c: Option<&PluginInfo>, t: &str) -> Res<PluginInfo> {
    let cn = c.map(|x| x.name.as_str());
    reg.resolve_target(cn, t)
        .ok_or_else(|| plugin_not_found_error(format!("Target plugin '{t}' not found")).into())
}

fn plugin_json(
    info: &PluginInfo,
    topics: Vec<TopicMeta>,
    config: Option<BTreeMap<String, SceneConfigEntryView>>,
    sid: u32,
    url_key: Option<&str>,
    slug: Option<String>,
    disabled: bool,
) -> Value {
    let id_fb = (sid > DEFAULT_SCENE_ID).then(|| sid.to_string());
    let sref = url_key.or(id_fb.as_deref());
    let mut val = serde_json::to_value(info).unwrap_or_default();
    if let Some(m) = val.as_object_mut() {
        for k in ["title", "obs_width", "obs_height"] {
            m.remove(k);
        }
        let route = append_scene_query_ref(&info.route, sref);
        let mroute = append_scene_query_ref(&info.manage_route, sref);
        m.extend([
            ("plugin_name".into(), json!(info.name)),
            ("name".into(), json!(info.display_title())),
            ("route".into(), json!(route)),
            ("manage_route".into(), json!(mroute)),
            ("defaults".into(), json!(&*info.parsed_defaults)),
            ("scene".into(), json!(sid)),
            ("topics".into(), json!(topics)),
            ("disabled".into(), json!(disabled)),
        ]);
        if info.obs_width.is_some() || info.obs_height.is_some() {
            let mut obs = json!({"width": info.obs_width, "height": info.obs_height});
            if let Some(om) = obs.as_object_mut() {
                om.retain(|_, v| !v.is_null());
            }
            m.insert("obs".into(), obs);
        }
        if let Some(cfg) = config {
            m.insert("config".into(), json!(cfg));
        }
        if let Some(sl) = slug {
            m.insert("scene_slug".into(), json!(sl));
        }
    }
    val
}

#[derive(Deserialize, Default)]
struct ApiQuery {
    scene: Option<String>,
    format: Option<String>,
    include_hidden: Option<String>,
    path: Option<String>,
    lang: Option<String>,
    text: Option<String>,
    ec: Option<String>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct SceneUpsertBody {
    name: String,
    description: String,
    slug: Option<String>,
    color: Option<String>,
    visible: Option<bool>,
}
#[derive(Deserialize)]
struct BatchConfigBody {
    entries: BTreeMap<String, WriteEntryInput>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct SimulateBody {
    kind: Option<String>,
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

async fn sys_lan_urls(Query(q): Q, OptionalPeerIp(ip): OptionalPeerIp, h: H, State(st): St) -> J {
    let ck = security::extract_cookie(&h, ADMIN_COOKIE_NAME)
        .is_some_and(|t| st.admin_sessions.is_valid(&t));
    let inc = st.config.server.security_mode.is_strict() && (security::is_peer_loopback(ip) || ck);
    Json(json!(crate::net::build_lan_urls(
        &st.config.server,
        q.path.as_deref(),
        inc
    )))
}

async fn sys_skill(Path(kind): P<String>, Query(q): Q) -> Res {
    let Some((skill, lang, md)) =
        crate::contract::get_embedded_skill_wizard(&kind, q.lang.as_deref())
    else {
        return Err(api_err(
            Sc::NOT_FOUND,
            "SKILL_NOT_FOUND",
            format!("Skill wizard '{kind}' not found"),
        ));
    };
    let k = kind.trim().to_ascii_lowercase();
    Ok(Json(
        json!({"kind": k, "skill": skill, "lang": lang, "markdown": md}),
    ))
}

async fn sys_status(State(st): St) -> J {
    let f = st
        .recorder
        .current_path()
        .and_then(|p| p.file_name().map(|s| s.to_string_lossy().into_owned()));
    let rec = json!({"enabled": st.recorder.is_enabled(), "record_raw": st.recorder.is_record_raw_enabled(), "active": f.is_some(), "current_file": f});
    let a = st.auth.current_state();
    let (active_scene, active_scene_slug) = st.active_scene_meta();
    let pending = st.plugin_store.list_all_acl().map_or(0, |r| {
        r.into_iter()
            .filter(|x| x.status == AclStatus::Pending)
            .count()
    });
    let locale = st.state_store.locale().unwrap_or_else(|| "zh-CN".into());
    Json(json!({
        "room_state": st.hub.room_state(),
        "room_info": st.hub.room_info(),
        "history_rooms": st.state_store.room_history(),
        "recording": rec,
        "security_mode": st.config.server.security_mode,
        "plugin_count": st.plugins.len(),
        "active_scene": active_scene,
        "active_scene_slug": active_scene_slug,
        "scenes": st.scene_store.list(),
        "started_at_ms": st.started_at_ms,
        "uptime_secs": st.started_at.elapsed().as_secs(),
        "locale": locale,
        "pending_acl_count": pending,
        "active_instances": st.instances.snapshot(),
        "active_plugins": active_plugins_snap(&st),
        "auth": {"is_login": a.is_login, "mid": a.mid, "uname": a.uname},
    }))
}

async fn sys_danmaku(_: AdminGuard, State(st): St, Json(body): J) -> Res {
    let msg = req_str(&body, "msg")?;
    let res = crate::send_danmaku_with(&st.hub, &st.auth, &st.last_danmaku_sent_at, msg).await;
    res.map_err(|e| match e {
        DmErr::NotLoggedIn => api_err(
            Sc::PRECONDITION_FAILED,
            "BILIBILI_NOT_LOGGED_IN",
            "Not signed in to Bilibili",
        ),
        DmErr::AuthExpired(_) => api_err(
            Sc::PRECONDITION_FAILED,
            "BILIBILI_AUTH_EXPIRED",
            "Bilibili session expired",
        ),
        DmErr::NotConnected => api_err(
            Sc::CONFLICT,
            "NOT_CONNECTED",
            "Not connected to a live room",
        ),
        DmErr::EmptyMessage => bad_req("Danmaku message cannot be empty"),
        DmErr::MessageTooLong { max } => bad_req(format!("Danmaku exceeds {max} characters")),
        DmErr::RateLimited(_) => {
            PluginApiError::too_many_requests("Sending too fast; retry in 1s").into()
        }
        DmErr::Rejected(r) => bad_req(format!("Danmaku rejected: {r}")),
        DmErr::Network(r) => upstream("Failed to send danmaku", r),
    })?;
    Ok(Json(json!({"ok": true})))
}

static SIMULATE_SEQ: AtomicU64 = AtomicU64::new(1);
const SIM_PREFIXES: &[&str] = &[
    "https://",
    "http://",
    "data:image/svg+xml",
    "data:image/png",
    "data:image/webp",
    "data:image/gif",
    "data:image/jpeg",
];
fn valid_sim_url(raw: &str) -> bool {
    let t = raw.trim();
    let l = t.to_ascii_lowercase();
    !t.is_empty() && t.len() <= 16 * 1024 && SIM_PREFIXES.iter().any(|p| l.starts_with(p))
}
fn opt_sim_url(opt: Option<&str>, lbl: &str) -> Res<Option<String>> {
    match trimmed(opt) {
        Some(u) if valid_sim_url(u) => Ok(Some(u.into())),
        Some(_) => Err(bad_req(format!("Invalid {lbl} URL"))),
        None => Ok(None),
    }
}
fn check_len(s: &str, max: usize, lbl: &str) -> Res<()> {
    if s.chars().count() > max {
        return Err(bad_req(format!("Simulated {lbl} exceeds {max} characters")));
    }
    Ok(())
}

async fn sys_simulate(_: AdminGuard, State(st): St, Json(b): J<SimulateBody>) -> Res {
    let raw_kind = b.kind.as_deref().unwrap_or("chat").trim();
    let kind = raw_kind.to_ascii_lowercase();
    let ks = kind.as_str();
    if !matches!(
        ks,
        "chat" | "superchat" | "gift" | "guard" | "enter" | "like" | "follow"
    ) {
        return Err(bad_req(format!(
            "Unsupported simulated event kind '{raw_kind}'"
        )));
    }
    let content = b.content.trim().to_string();
    check_len(&content, 200, "content")?;
    let emoticon = opt_sim_url(b.emoticon.as_deref(), "emoticon image")?;
    if matches!(ks, "chat" | "superchat") && content.is_empty() && emoticon.is_none() {
        return Err(bad_req("Simulated chat requires content or emoticon"));
    }
    let face = opt_sim_url(b.face.as_deref(), "avatar face")?;
    let emots = match b.emots.filter(|m| !m.is_empty()) {
        None => None,
        Some(map) if map.len() > 16 => return Err(bad_req("Too many inline emots (max 16)")),
        Some(map) => {
            let mut clean = BTreeMap::new();
            for (k, v) in map {
                let (k, v) = (k.trim(), v.trim());
                if k.is_empty() || k.chars().count() > 24 || !valid_sim_url(v) {
                    return Err(bad_req("Invalid inline emots entry"));
                }
                clean.insert(k.into(), v.into());
            }
            Some(clean)
        }
    };
    let uname = trimmed(b.uname.as_deref())
        .unwrap_or("测试观众")
        .to_string();
    check_len(&uname, 40, "uname")?;
    let medal_name = trimmed(b.medal_name.as_deref()).map(str::to_string);
    if let Some(m) = medal_name.as_deref() {
        check_len(m, 20, "medal_name")?;
    }
    let medal_level = medal_name
        .as_ref()
        .map(|_| b.medal_level.unwrap_or(1).clamp(1, 240));
    let guard_level = match b.guard_level {
        None | Some(0) => None,
        Some(lvl @ 1..=3) => Some(lvl),
        Some(o) => {
            return Err(bad_req(format!(
                "Invalid guard_level '{o}' (expected 0..=3)"
            )));
        }
    };
    let uid = b.uid.filter(|&id| id > 0).unwrap_or_else(|| {
        let h = uname.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, x| {
            (h ^ u64::from(x)).wrapping_mul(0x0100_0000_01b3)
        });
        900_000_001 + (h % 99_999_998)
    });
    let (def_c, def_p) = match (ks, guard_level) {
        ("enter", _) => ("进入了直播间", 0),
        ("like", _) => ("为主播点赞了", 0),
        ("follow", _) => ("关注了直播间", 0),
        ("superchat", _) => ("", 30_000),
        ("guard", Some(1)) => ("开通了总督", 19_998_000),
        ("guard", Some(2)) => ("开通了提督", 1_998_000),
        ("guard", _) => ("开通了舰长", 198_000),
        ("gift", _) => ("小花花 x1", 0),
        _ => ("", 0),
    };
    let eff_content = if content.is_empty() {
        def_c.into()
    } else {
        content
    };
    let (rs, ts, seq) = (
        st.hub.room_state(),
        crate::model::now_unix_ms(),
        SIMULATE_SEQ.fetch_add(1, Ordering::Relaxed),
    );
    let ev = RawBiliEvent {
        seq,
        timestamp: ts,
        room_id: rs.room_id,
        room_uname: rs.room_uname,
        kind: kind.clone(),
        msg_type: match ks {
            "enter" => Some(1),
            "follow" => Some(2),
            _ => None,
        },
        uid,
        uname: uname.clone(),
        face,
        medal_name,
        medal_level,
        content: eff_content.clone(),
        dm_type: (ks == "chat").then_some(u8::from(emoticon.is_some())),
        emoticon,
        emots,
        price: b.price.unwrap_or(def_p),
        num: b.num.or(matches!(ks, "gift" | "guard").then_some(1)),
        guard_level,
        is_admin: b.is_admin,
        raw_cmd: "DAMBO_SIMULATE".into(),
        ..Default::default()
    };
    let std_ev = ev.sanitized_for_standard_stream();
    if ev.room_id > 0
        && let Err(e) = st.session_store.record_event(&std_ev)
    {
        log::warn!("SessionEventStore record simulated event failed: {e}");
    }
    st.hub
        .push_event_with_meta(&ev, b.contribution, b.relation_tail, None);
    st.event_engine.enqueue(std_ev);
    Ok(Json(json!({
        "ok": true,
        "event": {"seq": seq, "kind": kind, "uid": uid, "uname": uname, "content": eff_content, "timestamp": ts},
    })))
}

async fn room_options(_: AdminGuard, State(st): St) -> Res<impl IntoResponse> {
    Ok(Json(
        crate::fetch_room_options_with(Some(&st.auth), &st.state_store).await,
    ))
}

async fn room_connect(_: AdminGuard, State(st): St, Json(body): J) -> Res {
    let target = req_str(&body, "target")?;
    let id = crate::collector::parse_room_input(target)
        .ok_or_else(|| bad_req(format!("Cannot parse room ID or URL: '{}'", target.trim())))?;
    let ctx = CollectorContext {
        auth: st.auth.clone(),
        hub: st.hub.clone(),
        recorder: st.recorder.clone(),
        event_engine: st.event_engine.clone(),
        avatar_cache_size: st.config.bilibili.avatar_cache_size,
    };
    crate::connect_room_with(id, true, &st.collector, &st.state_store, ctx)
        .await
        .map_err(internal)?;
    Ok(Json(json!({"ok": true, "room_id": id})))
}

async fn room_disconnect(_: AdminGuard, State(st): St) -> Res {
    crate::disconnect_room_with(
        &st.collector,
        &st.hub,
        &st.recorder,
        &st.event_engine,
        &st.state_store,
    )
    .await
    .map_err(internal)?;
    Ok(Json(json!({"ok": true})))
}

async fn room_history_del(_: AdminGuard, Path(id): P<u64>, State(st): St) -> Res {
    Ok(Json(
        json!({"history_rooms": st.state_store.remove_history_room(id).map_err(internal)?}),
    ))
}

async fn put_record_raw(_: AdminGuard, State(st): St, Json(body): J) -> Res {
    let on = body
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| bad_req("Missing required 'enabled'"))?;
    st.recorder.set_record_raw(on);
    st.state_store.set_record_raw(Some(on)).map_err(internal)?;
    Ok(Json(json!({"ok": true, "record_raw": on})))
}

async fn auth_qr(_: AdminGuard, State(st): St) -> Res {
    let qr = st
        .auth
        .generate_qr()
        .await
        .map_err(|e| upstream("QR generate failed", e))?;
    Ok(Json(
        json!({"qrcode_key": qr.qrcode_key, "svg": qr.svg, "url": qr.url}),
    ))
}

async fn auth_qr_poll(_: AdminGuard, State(st): St, Json(body): J) -> Res {
    let key = trimmed(body.get("qrcode_key").and_then(Value::as_str))
        .ok_or_else(|| bad_req("Missing required 'qrcode_key'"))?;
    let payload = match st
        .auth
        .poll_qr(key)
        .await
        .map_err(|e| upstream("QR poll failed", e))?
    {
        QrPollStatus::Waiting => json!({"status": "waiting"}),
        QrPollStatus::Scanned => json!({"status": "scanned"}),
        QrPollStatus::Expired => json!({"status": "expired"}),
        QrPollStatus::Success(_) => {
            let s = st.auth.current_state();
            json!({"status": "success", "auth": {"is_login": s.is_login, "mid": s.mid, "uname": s.uname}})
        }
        QrPollStatus::Error(message) => json!({"status": "error", "message": message}),
    };
    Ok(Json(payload))
}

async fn auth_logout(_: AdminGuard, State(st): St) -> Res {
    st.auth.logout().map_err(internal)?;
    Ok(Json(json!({"ok": true})))
}

fn resolve_write_scene(st: &AppState, q: &ApiQuery) -> Res<u32> {
    let Some(raw) = trimmed(q.scene.as_deref()).filter(|&s| s != "0") else {
        return Ok(DEFAULT_SCENE_ID);
    };
    if raw.eq_ignore_ascii_case("general") {
        return Err(bad_req("'general' is not a valid scene"));
    }
    st.scene_store
        .resolve_write_scene_query(Some(raw))
        .map_err(ApiError)
}
fn resolve_scene_id(sc: &SceneStore, sref: &str) -> Res<u32> {
    sc.resolve_scene_ref(sref)
        .map(|r| r.id)
        .ok_or_else(|| scene_404(format!("'{sref}'")))
}
fn set_active_scene_and_pub(st: &AppState, sc: &SceneStore, id: u32) -> Res<Option<String>> {
    st.state_store.set_active_scene(id).map_err(internal)?;
    let slug = sc.slug_for_id(id);
    publish_active_scene_changed(&st.plugin_hub, &st.plugins, id, slug.as_deref());
    Ok(slug)
}
fn active_plugins_snap(st: &AppState) -> GlobalActivePluginsSnapshot {
    let (active, _) = st.active_scene_meta();
    compute_global_active_plugins(active, &st.scene_store, &st.plugins, &st.instances)
}

async fn active_plugins(Query(q): Q, State(st): St) -> Res {
    let (active_scene, active_scene_slug) = st.active_scene_meta();
    let Some(raw) = trimmed(q.scene.as_deref()) else {
        return Ok(Json(
            serde_json::to_value(active_plugins_snap(&st)).unwrap_or_default(),
        ));
    };
    if raw == "0" {
        return Ok(Json(json!({
            "active_scene": active_scene, "active_scene_slug": active_scene_slug,
            "scene_id": DEFAULT_SCENE_ID, "active_plugin_count": 0, "active_plugins": [],
        })));
    }
    let s = compute_scene_active_plugins(
        raw,
        active_scene,
        &st.scene_store,
        &st.plugins,
        &st.instances,
    )
    .ok_or_else(|| scene_404(format!("'{raw}'")))?;
    let mut val = serde_json::to_value(&s).unwrap_or_default();
    if let Some(m) = val.as_object_mut() {
        m.insert("active_scene".into(), json!(active_scene));
        m.insert("active_scene_slug".into(), json!(active_scene_slug));
    }
    Ok(Json(val))
}

async fn scenes_list(Query(q): Q, State(st): St) -> Res {
    let hidden = q
        .include_hidden
        .as_deref()
        .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"));
    let (active_scene, active_scene_slug) = st.active_scene_meta();
    let mut scenes = st.scene_store.list_summaries_sync(
        active_scene,
        &st.plugins,
        &st.plugin_store,
        &st.instances,
    );
    if !hidden {
        scenes.retain(|s| s.visible);
    }
    Ok(Json(
        json!({"active_scene": active_scene, "active_scene_slug": active_scene_slug, "scenes": scenes}),
    ))
}

async fn scenes_create(
    _: AdminGuard,
    State(st): St,
    Json(b): J<SceneUpsertBody>,
) -> Res<impl IntoResponse> {
    let created = st.scene_store.create_scene_with_options(
        &b.name,
        &b.description,
        b.slug.as_deref(),
        b.color.as_deref(),
    )?;
    publish_admin_event(&st.plugin_hub, "scenes.changed");
    Ok((Sc::CREATED, Json(json!({"scene": created}))))
}

async fn scenes_update(
    _: AdminGuard,
    Path(sref): P<String>,
    State(st): St,
    Json(b): J<SceneUpsertBody>,
) -> Res {
    let sc = &st.scene_store;
    let id = resolve_scene_id(sc, &sref)?;
    let slug = b.slug.as_deref().map(|s| trimmed(Some(s)));
    let color = b.color.as_deref().map(|s| trimmed(Some(s)));
    let updated = sc.update_scene_full(id, &b.name, &b.description, slug, color, b.visible)?;
    if !updated.visible
        && st.state_store.active_scene() == id
        && let Some(next) = sc.list().into_iter().find(|s| s.visible)
    {
        set_active_scene_and_pub(&st, sc, next.id)?;
    }
    publish_admin_event(&st.plugin_hub, "scenes.changed");
    Ok(Json(json!({"scene": updated})))
}

async fn scenes_delete(_: AdminGuard, Path(sref): P<String>, State(st): St) -> Res {
    let sc = &st.scene_store;
    let id = resolve_scene_id(sc, &sref)?;
    let del = sc.delete_scene_cascade(id)?;
    let _ = st.state_store.prune_scene_window_bounds(id);
    let (mut active_scene, mut active_scene_slug) = st.active_scene_meta();
    if st.state_store.active_scene() == id {
        active_scene = sc
            .list()
            .into_iter()
            .next()
            .map_or(DEFAULT_SCENE_ID, |s| s.id);
        active_scene_slug = set_active_scene_and_pub(&st, sc, active_scene)?;
    }
    for dom in &del.affected_namedomains {
        publish_scene_config_changed(&st.plugin_hub, dom, id, None, "clear", &[]);
    }
    publish_admin_event(&st.plugin_hub, "scenes.changed");
    Ok(Json(json!({
        "ok": true, "deleted_scene_id": del.scene_id, "deleted_entries": del.deleted_entries,
        "affected_namedomains": del.affected_namedomains, "active_scene": active_scene, "active_scene_slug": active_scene_slug,
    })))
}

async fn sys_active_scene(_: AdminGuard, State(st): St, Json(b): J) -> Res {
    let sc = &st.scene_store;
    let id = match b.get("scene").or_else(|| b.get("scene_id")) {
        None | Some(Value::Null) => DEFAULT_SCENE_ID,
        Some(Value::Number(n)) => {
            let id = u32::try_from(n.as_u64().unwrap_or(0)).unwrap_or(0);
            if id != DEFAULT_SCENE_ID && !sc.contains(id) {
                return Err(scene_404(format!("#{id}")));
            }
            id
        }
        Some(Value::String(raw)) => match raw.trim() {
            "" | "0" => DEFAULT_SCENE_ID,
            t => resolve_scene_id(sc, t)?,
        },
        _ => return Err(bad_req("Invalid scene parameter")),
    };
    let slug = set_active_scene_and_pub(&st, sc, id)?;
    Ok(Json(
        json!({"ok": true, "active_scene": id, "active_scene_slug": slug}),
    ))
}

async fn plugins_list(State(st): St) -> Res {
    let mut by_owner = st.plugin_store.list_all_topics_grouped()?;
    let disabled = st.state_store.disabled_plugins();
    let out: Vec<_> = st
        .plugins
        .list()
        .iter()
        .map(|i| {
            let topics = by_owner.remove(&i.namedomain).unwrap_or_default();
            plugin_json(
                i,
                topics,
                None,
                DEFAULT_SCENE_ID,
                None,
                None,
                disabled.contains(&i.name),
            )
        })
        .collect();
    Ok(Json(json!({"plugins": out})))
}

#[derive(Deserialize)]
struct PluginEnabledBody {
    enabled: bool,
}

async fn plugin_set_enabled(
    _: AdminGuard,
    Path(target): P<String>,
    State(st): St,
    Json(b): J<PluginEnabledBody>,
) -> Res {
    let info = resolve_target(&st.plugins, None, &target)?;
    if info.is_builtin && !b.enabled {
        return Err(bad_req(format!(
            "Builtin plugin '{}' cannot be disabled",
            info.name
        )));
    }
    st.state_store
        .set_plugin_disabled(&info.name, !b.enabled)
        .map_err(|e| internal(e.to_string()))?;
    publish_admin_event(&st.plugin_hub, "plugins.changed");
    Ok(Json(
        json!({"ok": true, "plugin_name": info.name, "disabled": !b.enabled}),
    ))
}

async fn plugin_get(Path(target): P<String>, Query(q): Q, h: H, State(st): St) -> Res {
    let caller = optional_caller_plugin(&h, &st.plugins)?;
    let info = resolve_target(&st.plugins, caller.as_ref(), &target)?;
    let topics = st.plugin_store.list_topics(&info.namedomain)?;
    let sc = &st.scene_store;
    let eff = sc.resolve_effective_read_scene_ref(q.scene.as_deref());
    let (url_key, slug) = (sc.url_key_for_id(eff), sc.slug_for_id(eff));
    let mut config = None;
    if let Some(ref c) = caller {
        let ps = &st.plugin_store;
        let ok = c.namedomain == info.namedomain
            || ps
                .check_effective_acl(&c.namedomain, &info.namedomain, "persist:config")
                .is_ok_and(|x| matches!(x.effective_level.as_str(), "read" | "write" | "self"));
        if ok {
            let base = ps
                .get_merged_config_cached(&c.namedomain, &info.namedomain, &info.parsed_defaults)
                .await?;
            let ov = if eff > DEFAULT_SCENE_ID {
                sc.get_scene_overrides(eff, &info.namedomain)?
            } else {
                BTreeMap::new()
            };
            config = Some(merge_config_for_scene(eff, base, ov));
        }
    }
    Ok(Json(plugin_json(
        &info,
        topics,
        config,
        eff,
        url_key.as_deref(),
        slug,
        st.state_store.is_plugin_disabled(&info.name),
    )))
}

async fn plugin_contract(Path(t): P<String>, Query(q): Q, h: H, State(st): St) -> Res<Response> {
    let caller = optional_caller_plugin(&h, &st.plugins)?;
    let info = resolve_target(&st.plugins, caller.as_ref(), &t)?;
    let live = st.plugin_store.list_topics(&info.namedomain)?;
    let topics = merge_exported_topics(&info.exports.topics, &live);
    let md = render_plugin_ai_contract_with_topics(&info, &topics);
    let is_md = q
        .format
        .as_deref()
        .is_some_and(|f| f.eq_ignore_ascii_case("text") || f.eq_ignore_ascii_case("markdown"));
    if is_md {
        return Ok(([(header::CONTENT_TYPE, "text/markdown; charset=utf-8")], md).into_response());
    }
    Ok(Json(json!({
        "plugin_name": info.name, "plugin_id": info.plugin_id, "version": info.version,
        "namedomain": info.namedomain, "name": info.display_title(),
        "exports": info.exports, "topics": topics, "contract_markdown": md,
    }))
    .into_response())
}

enum CfgOp {
    Put(String, Box<WriteEntryInput>),
    Batch(BTreeMap<String, WriteEntryInput>),
    Delete(String),
    Clear,
}

async fn exec_cfg(st: &AppState, q: &ApiQuery, h: &H, target_ref: &str, op: CfgOp) -> Res {
    let sid = resolve_write_scene(st, q)?;
    let caller = optional_caller_plugin(h, &st.plugins)?;
    let target = resolve_target(&st.plugins, caller.as_ref(), target_ref)?;
    if caller
        .as_ref()
        .is_some_and(|c| c.namedomain != target.namedomain)
    {
        return Err(forbidden(format!(
            "Cross-plugin writes to '{}' config are forbidden",
            target.namedomain
        )));
    }
    let actor = caller.as_ref().map_or("admin@0", |c| c.namedomain.as_str());
    let (dom, defs, ps, ph) = (
        &target.namedomain,
        &target.parsed_defaults,
        &st.plugin_store,
        &st.plugin_hub,
    );
    let (slug, mut body) = if sid == DEFAULT_SCENE_ID {
        let ns = NamespaceRef::new(StoreKind::Persist, dom, PLUGIN_CONFIG_NAMESPACE);
        let (mut_ev, body) = match op {
            CfgOp::Put(k, inp) => {
                let r = ps.put_entry_cached(dom, ns, &k, *inp, defs).await?;
                (Some(r.mutation), json!({"key": k, "entry": r.entry}))
            }
            CfgOp::Batch(entries) => {
                let r = ps.mset_entries_cached(dom, ns, entries, defs).await?;
                (r.mutation, json!({"entries": r.entries}))
            }
            CfgOp::Delete(k) => {
                let r = ps.delete_entry(dom, ns, &k).await?;
                (r.mutation, json!({"deleted": r.deleted}))
            }
            CfgOp::Clear => {
                let r = ps.clear_namespace(dom, ns).await?;
                (r.mutation, json!({"deleted": r.deleted_count}))
            }
        };
        if let Some(ref m) = mut_ev {
            ph.publish_data_changed(m, actor);
        }
        st.scene_store.notify_config_changed();
        publish_admin_event(ph, "scenes.changed");
        (None, body)
    } else {
        let sc = &st.scene_store;
        let slug = sc.slug_for_id(sid);
        let (op_name, keys, body) = match op {
            CfgOp::Put(k, inp) => {
                let e = sc.put_scene_entry(sid, dom, &k, *inp, defs)?;
                (Some("set"), vec![k.clone()], json!({"key": k, "entry": e}))
            }
            CfgOp::Batch(entries) => {
                let c = sc.mset_scene_entries(sid, dom, entries, defs)?;
                let ks: Vec<_> = c.keys().cloned().collect();
                (Some("mset"), ks, json!({"entries": c}))
            }
            CfgOp::Delete(k) => {
                let del = sc.delete_scene_entry(sid, dom, &k)?;
                (del.then_some("delete"), vec![k], json!({"deleted": del}))
            }
            CfgOp::Clear => {
                let del = sc.clear_scene_plugin_config(sid, dom)?;
                (
                    (del > 0).then_some("clear"),
                    Vec::new(),
                    json!({"deleted": del}),
                )
            }
        };
        if let Some(name) = op_name {
            publish_scene_config_changed(ph, dom, sid, slug.as_deref(), name, &keys);
            publish_admin_event(ph, "scenes.changed");
        }
        (Some(slug), body)
    };
    if let Some(m) = body.as_object_mut() {
        m.insert("scene".into(), json!(sid));
        if let Some(s) = slug {
            m.insert("scene_slug".into(), json!(s));
        }
    }
    Ok(Json(body))
}

async fn cfg_put(
    _: AdminGuard,
    Path((t, k)): P<(String, String)>,
    Query(q): Q,
    h: H,
    State(s): St,
    Json(i): J<WriteEntryInput>,
) -> Res {
    exec_cfg(&s, &q, &h, &t, CfgOp::Put(k, Box::new(i))).await
}
async fn cfg_batch(
    _: AdminGuard,
    Path(t): P<String>,
    Query(q): Q,
    h: H,
    State(s): St,
    Json(b): J<BatchConfigBody>,
) -> Res {
    exec_cfg(&s, &q, &h, &t, CfgOp::Batch(b.entries)).await
}
async fn cfg_del(
    _: AdminGuard,
    Path((t, k)): P<(String, String)>,
    Query(q): Q,
    h: H,
    State(s): St,
) -> Res {
    exec_cfg(&s, &q, &h, &t, CfgOp::Delete(k)).await
}
async fn cfg_clear(_: AdminGuard, Path(t): P<String>, Query(q): Q, h: H, State(s): St) -> Res {
    exec_cfg(&s, &q, &h, &t, CfgOp::Clear).await
}

fn require_asset_caller(h: &H, plugins: &PluginRegistry, manage: bool) -> Res<PluginInfo> {
    let caller = optional_caller_plugin(h, plugins)?
        .ok_or_else(|| bad_req("Missing required 'X-Dambo-Plugin' header"))?;
    let segs = referer_segments(h);
    if manage {
        let segs = segs.ok_or_else(|| forbidden("Asset writes require a manage page Referer"))?;
        if segs.len() != 2 || segs[0] != caller.name || segs[1] != "m" {
            return Err(forbidden(format!(
                "Asset writes only allowed from '/{}/m'",
                caller.name
            )));
        }
    } else if let Some(first) = segs.as_ref().and_then(|s| s.first())
        && crate::plugin::is_valid_plugin_name(first)
        && first != &caller.name
    {
        return Err(forbidden(format!(
            "Cross-plugin asset access from '{first}' forbidden"
        )));
    }
    Ok(caller)
}

async fn asset_list(h: H, State(st): St) -> Res<impl IntoResponse> {
    let c = require_asset_caller(&h, &st.plugins, false)?;
    Ok(Json(
        st.asset_store
            .list_assets(&c.plugin_id, &st.html_dir, &c.name)
            .await?,
    ))
}
async fn asset_upload(_: AdminGuard, h: H, State(st): St, body: Bytes) -> Res<impl IntoResponse> {
    let c = require_asset_caller(&h, &st.plugins, true)?;
    let name = h
        .get("x-dambo-asset-name")
        .and_then(|v| v.to_str().ok())
        .map(|raw| {
            percent_encoding::percent_decode_str(raw)
                .decode_utf8_lossy()
                .into_owned()
        });
    let saved = st
        .asset_store
        .save_upload(&c.plugin_id, &body, name.as_deref())
        .await?;
    Ok((Sc::CREATED, Json(saved)))
}
async fn asset_del(
    _: AdminGuard,
    Path(id): P<String>,
    h: H,
    State(st): St,
) -> Res<impl IntoResponse> {
    let c = require_asset_caller(&h, &st.plugins, true)?;
    Ok(Json(st.asset_store.delete_upload(&c.plugin_id, &id).await?))
}

fn snapshot_to_raw(it: SnapshotItem, rs: &RoomStateSnapshot) -> RawBiliEvent {
    RawBiliEvent {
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
}

async fn sys_current_session(State(st): St) -> Res {
    let (rs, snap) = (st.hub.room_state(), st.hub.snapshot());
    let r = st.recorder.clone();
    let from_rec = tokio::task::spawn_blocking(move || r.read_current_session_events(2000))
        .await
        .ok()
        .flatten();
    let (mut summary, mut events) = from_rec.unwrap_or_else(|| {
        let mut s = crate::model::SessionSummary::default();
        let evs = snap
            .items
            .iter()
            .cloned()
            .map(|it| {
                crate::recorder::accumulate_session_summary(&mut s, &it.kind, it.price);
                snapshot_to_raw(it, &rs)
            })
            .collect();
        (s, evs)
    });
    for it in snap
        .items
        .into_iter()
        .filter(|it| matches!(it.kind.as_str(), "superchat" | "super_chat"))
    {
        let dup = events.iter().any(|ev| {
            matches!(ev.kind.as_str(), "superchat" | "super_chat")
                && ev.uid == it.uid
                && ev.price == it.price
                && ev.content == it.content
                && ev.timestamp.abs_diff(it.timestamp) <= 5_000
        });
        if !dup {
            crate::recorder::accumulate_session_summary(&mut summary, &it.kind, it.price);
            events.push(snapshot_to_raw(it, &rs));
        }
    }
    events.sort_by_key(|ev| (ev.timestamp, ev.seq));
    if let Some(likes) = rs.room_like_count {
        summary.like_count = summary.like_count.max(likes);
    }
    Ok(Json(json!({
        "room_id": rs.room_id, "room_uname": rs.room_uname, "room_title": rs.room_title,
        "is_live": rs.is_live, "connected": rs.connected, "live_start_time": rs.live_start_time,
        "room_like_count": rs.room_like_count, "summary": summary, "events": events,
    })))
}

async fn qr_matrix(Query(q): Q) -> Res {
    let text = trimmed(q.text.as_deref())
        .filter(|t| t.len() <= 2048)
        .ok_or_else(|| bad_req("QR text must be 1..=2048 characters"))?;
    let level = match q.ec.as_deref().unwrap_or("M").to_ascii_uppercase().as_str() {
        "L" => qrcode::EcLevel::L,
        "Q" => qrcode::EcLevel::Q,
        "H" => qrcode::EcLevel::H,
        _ => qrcode::EcLevel::M,
    };
    let code = qrcode::QrCode::with_error_correction_level(text.as_bytes(), level)
        .map_err(|e| bad_req(format!("QR encode failed: {e}")))?;
    let size = code.width();
    let mods: Vec<u8> = code
        .into_colors()
        .into_iter()
        .map(|c| u8::from(matches!(c, qrcode::Color::Dark)))
        .collect();
    Ok(Json(json!({"size": size, "modules": mods})))
}

#[derive(Deserialize, Default)]
struct GiftLogBeforeQuery {
    room_id: Option<u64>,
    session_id: Option<u64>,
    kind: Option<String>,
    before_ts: Option<u64>,
    before_id: Option<u64>,
    limit: Option<usize>,
    min_price_cny: Option<f64>,
    show_free_gift: Option<bool>,
    include_summary: Option<bool>,
}

#[derive(Deserialize, Default)]
struct SessionRoomQuery {
    room_id: Option<u64>,
}

#[derive(Deserialize, Default)]
struct SessionRoomBody {
    room_id: Option<u64>,
}

fn resolve_target_room_id(st: &AppState, explicit: Option<u64>) -> u64 {
    explicit
        .filter(|&id| id > 0)
        .unwrap_or_else(|| st.hub.room_state().room_id)
}

async fn gift_log_upsert(State(st): St, Json(mut body): J<UpsertGiftInput>) -> Res {
    if body.room_id == 0 {
        body.room_id = st.hub.room_state().room_id;
    }
    if body.room_id == 0 {
        return Err(bad_req("Missing room_id and no active room connected"));
    }
    let store = st.session_store.clone();
    let rec = tokio::task::spawn_blocking(move || store.upsert_gift(body))
        .await
        .map_err(internal)?
        .map_err(|e| bad_req(e.to_string()))?;
    Ok(Json(json!({ "ok": true, "record": rec })))
}

async fn gift_log_before(State(st): St, Query(q): Query<GiftLogBeforeQuery>) -> Res {
    let room_id = resolve_target_room_id(&st, q.room_id);
    let min_cny = q
        .min_price_cny
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(0.0);
    let query = FetchBeforeQuery {
        room_id,
        session_id: q.session_id.filter(|&id| id > 0),
        kind: q.kind,
        before_ts: q.before_ts,
        before_id: q.before_id,
        limit: q.limit.unwrap_or(DEFAULT_FETCH_LIMIT),
        min_price_milli: (min_cny * 1000.0).round() as u64,
        show_free_gift: q.show_free_gift.unwrap_or(false),
        include_summary: q.include_summary.unwrap_or(false),
    };
    let store = st.session_store.clone();
    let resp = tokio::task::spawn_blocking(move || store.fetch_before(query))
        .await
        .map_err(internal)?
        .map_err(internal)?;
    Ok(Json(serde_json::to_value(resp).map_err(internal)?))
}

async fn sessions_current(State(st): St, Query(q): Query<SessionRoomQuery>) -> Res {
    let room_id = resolve_target_room_id(&st, q.room_id);
    if room_id == 0 {
        return Ok(Json(json!({
            "room_id": 0,
            "session_id": 0,
            "started_at": 0,
            "archived": [],
        })));
    }
    let store = st.session_store.clone();
    let info = tokio::task::spawn_blocking(move || store.current_session(room_id))
        .await
        .map_err(internal)?
        .map_err(internal)?;
    Ok(Json(serde_json::to_value(info).map_err(internal)?))
}

async fn sessions_new(_: AdminGuard, State(st): St, body: Option<Json<SessionRoomBody>>) -> Res {
    let room_id = resolve_target_room_id(&st, body.and_then(|b| b.0.room_id));
    if room_id == 0 {
        return Err(bad_req("Missing room_id and no active room connected"));
    }
    let store = st.session_store.clone();
    let info = tokio::task::spawn_blocking(move || store.new_session(room_id))
        .await
        .map_err(internal)?
        .map_err(internal)?;
    Ok(Json(serde_json::to_value(info).map_err(internal)?))
}

async fn sessions_clear(_: AdminGuard, State(st): St, Query(q): Query<SessionRoomQuery>) -> Res {
    let room_id = resolve_target_room_id(&st, q.room_id);
    if room_id == 0 {
        return Err(bad_req("Missing room_id and no active room connected"));
    }
    let store = st.session_store.clone();
    let info = tokio::task::spawn_blocking(move || store.clear_session(room_id))
        .await
        .map_err(internal)?
        .map_err(internal)?;
    Ok(Json(serde_json::to_value(info).map_err(internal)?))
}

pub fn api_router(state: Arc<AppState>) -> Router {
    let web_cfg = Arc::new(dambo_web_config(&state.config.server));
    let rs = DamboRouterState::new(state, web_cfg.clone());
    let upload = asset_upload.layer(DefaultBodyLimit::disable());
    Router::new()
        .route("/system/status", get(sys_status))
        .route("/system/session/current", get(sys_current_session))
        .route("/system/skills/{kind}", get(sys_skill))
        .route("/system/danmaku", post(sys_danmaku))
        .route("/system/simulate", post(sys_simulate))
        .route("/system/lan-urls", get(sys_lan_urls))
        .route("/system/room/options", get(room_options))
        .route("/system/room/connect", post(room_connect))
        .route("/system/room/disconnect", post(room_disconnect))
        .route("/system/room/history/{room_id}", delete(room_history_del))
        .route("/system/record-raw", put(put_record_raw))
        .route("/system/active-scene", put(sys_active_scene))
        .route("/system/auth/qr", post(auth_qr))
        .route("/system/auth/qr/poll", post(auth_qr_poll))
        .route("/system/auth/logout", post(auth_logout))
        .route("/active-plugins", get(active_plugins))
        .route("/gift-log/upsert", post(gift_log_upsert))
        .route("/gift-log/before", get(gift_log_before))
        .route(
            "/sessions/current",
            get(sessions_current).delete(sessions_clear),
        )
        .route("/sessions/new", post(sessions_new))
        .route("/qr", get(qr_matrix))
        .route("/scenes", get(scenes_list).post(scenes_create))
        .route(
            "/scenes/{scene_id}",
            put(scenes_update).delete(scenes_delete),
        )
        .route("/assets", get(asset_list).post(upload))
        .route("/assets/{asset_id}", delete(asset_del))
        .route("/plugins", get(plugins_list))
        .route("/admin/plugins/{target}/enabled", put(plugin_set_enabled))
        .route("/plugins/{target}", get(plugin_get))
        .route("/plugins/{target}/contract", get(plugin_contract))
        .route("/plugins/{target}/config", put(cfg_batch).delete(cfg_clear))
        .route(
            "/plugins/{target}/config/{key}",
            put(cfg_put).delete(cfg_del),
        )
        .merge(platform_routes::<DamboRouterState>())
        .layer(DefaultBodyLimit::max(API_MAX_BODY_BYTES))
        .layer(middleware::from_fn_with_state(
            web_cfg,
            security::api_security_middleware,
        ))
        .with_state(rs)
}
