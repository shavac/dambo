use super::auth::{
    ADMIN_COOKIE_NAME, ApiError, DamboRouterState, OptionalPeerIp, dambo_web_config,
    optional_caller_plugin,
};
use crate::{
    auth::{QrPollStatus, SendDanmakuError as DmErr},
    collector::CollectorContext,
    contract::{merge_exported_topics, render_plugin_ai_contract_with_topics},
    db::PLUGIN_CONFIG_NAMESPACE,
    model::{RawBiliEvent, RoomStateSnapshot, SnapshotItem},
    plugin::{PluginApiError, PluginInfo, PluginRegistry, plugin_not_found_error},
    plugin_hub::{publish_admin_event, publish_preset_config_changed},
    preset::{
        DEFAULT_PRESET_NAME, PresetConfigEntryView, PresetRecord, append_preset_query,
        is_default_preset, merge_config_for_preset, normalize_preset_name,
        validate_custom_preset_name,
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
use pekv_web::{platform_routes, security, stream_routes};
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
    presets: Vec<PresetRecord>,
    config: Option<BTreeMap<String, PresetConfigEntryView>>,
    preset: &str,
    disabled: bool,
) -> Value {
    let p_opt = (!is_default_preset(preset)).then_some(preset);
    let mut val = serde_json::to_value(info).unwrap_or_default();
    if let Some(m) = val.as_object_mut() {
        for k in ["title", "obs_width", "obs_height"] {
            m.remove(k);
        }
        m.extend([
            ("plugin_name".into(), json!(info.name)),
            ("name".into(), json!(info.display_title())),
            (
                "route".into(),
                json!(append_preset_query(&info.route, p_opt)),
            ),
            (
                "input_route".into(),
                json!(append_preset_query(&info.input_route, p_opt)),
            ),
            (
                "control_route".into(),
                json!(append_preset_query(&info.control_route, p_opt)),
            ),
            (
                "settings_route".into(),
                json!(append_preset_query(&info.settings_route, p_opt)),
            ),
            ("defaults".into(), json!(&*info.parsed_defaults)),
            ("preset".into(), json!(preset)),
            ("presets".into(), json!(presets)),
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
    }
    val
}

#[derive(Deserialize, Default)]
struct ApiQuery {
    preset: Option<String>,
    format: Option<String>,
    path: Option<String>,
    lang: Option<String>,
    text: Option<String>,
    ec: Option<String>,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct PresetCreateBody {
    name: String,
    label: String,
    description: String,
}
#[derive(Deserialize, Default)]
#[serde(default)]
struct PresetUpdateBody {
    label: String,
    description: String,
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

async fn sys_lan_urls(Query(q): Q, OptionalPeerIp(ip): OptionalPeerIp, h: H, State(st): St) -> Res {
    let ck = security::extract_cookie(&h, ADMIN_COOKIE_NAME)
        .is_some_and(|t| st.admin_sessions.is_valid(&t));
    let inc = st.config.server.security_mode.is_strict() && (security::is_peer_loopback(ip) || ck);
    let srv = st.config.server.clone();
    let path = q.path;
    let payload =
        tokio::task::spawn_blocking(move || crate::net::build_lan_urls(&srv, path.as_deref(), inc))
            .await
            .map_err(internal)?;
    Ok(Json(json!(payload)))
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
    let raw_on = st.recorder.is_record_raw_enabled();
    let rec =
        json!({"enabled": raw_on, "record_raw": raw_on, "active": f.is_some(), "current_file": f});
    let a = st.auth.current_state();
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
        "qr_host_mode": st.config.server.qr_host_mode,
        "plugin_count": st.plugins.len(),
        "started_at_ms": st.started_at_ms,
        "uptime_secs": st.started_at.elapsed().as_secs(),
        "locale": locale,
        "pending_acl_count": pending,
        "active_instances": st.instances.snapshot(),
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
        && let Err(e) = st.session_store.record_event_with_meta(
            &std_ev,
            b.contribution,
            b.relation_tail.clone(),
            None,
        )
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

async fn plugins_list(State(st): St) -> Res {
    let mut by_owner = st.plugin_store.list_all_topics_grouped()?;
    let disabled = st.state_store.disabled_plugins();
    let out: Vec<_> = st
        .plugins
        .list()
        .iter()
        .map(|i| {
            let topics = by_owner.remove(&i.namedomain).unwrap_or_default();
            let presets = st.preset_store.list(&i.namedomain);
            plugin_json(
                i,
                topics,
                presets,
                None,
                DEFAULT_PRESET_NAME,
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
    let presets = st.preset_store.list(&info.namedomain);
    let preset = normalize_preset_name(q.preset.as_deref());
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
            let ov = if !is_default_preset(&preset) {
                st.preset_store.get_overrides(&info.namedomain, &preset)?
            } else {
                BTreeMap::new()
            };
            config = Some(merge_config_for_preset(&preset, base, ov));
        }
    }
    Ok(Json(plugin_json(
        &info,
        topics,
        presets,
        config,
        &preset,
        st.state_store.is_plugin_disabled(&info.name),
    )))
}

async fn plugin_presets_list(Path(target): P<String>, h: H, State(st): St) -> Res {
    let caller = optional_caller_plugin(&h, &st.plugins)?;
    let info = resolve_target(&st.plugins, caller.as_ref(), &target)?;
    let presets = st.preset_store.list(&info.namedomain);
    let counts = st.preset_store.override_counts_for_plugin(&info.namedomain);
    Ok(Json(json!({
        "plugin_name": info.name,
        "namedomain": info.namedomain,
        "presets": presets,
        "override_counts": counts,
    })))
}

fn resolve_writable_target(
    h: &H,
    plugins: &crate::plugin::PluginRegistry,
    target_ref: &str,
    action: &str,
) -> Result<(Option<PluginInfo>, PluginInfo), ApiError> {
    let caller = optional_caller_plugin(h, plugins)?;
    let info = resolve_target(plugins, caller.as_ref(), target_ref)?;
    if caller
        .as_ref()
        .is_some_and(|c| c.namedomain != info.namedomain)
    {
        return Err(forbidden(format!(
            "Cross-plugin {action} on '{}' is forbidden",
            info.namedomain
        )));
    }
    Ok((caller, info))
}

async fn plugin_presets_create(
    _: AdminGuard,
    Path(target): P<String>,
    h: H,
    State(st): St,
    Json(b): J<PresetCreateBody>,
) -> Res<impl IntoResponse> {
    let (_, info) = resolve_writable_target(&h, &st.plugins, &target, "preset creation")?;
    let created = st
        .preset_store
        .create(&info.namedomain, &b.name, &b.label, &b.description)?;
    publish_preset_config_changed(
        &st.plugin_hub,
        &info.namedomain,
        &created.name,
        "create",
        &[],
    );
    Ok((Sc::CREATED, Json(json!({"preset": created}))))
}

async fn plugin_presets_update(
    _: AdminGuard,
    Path((target, pname)): P<(String, String)>,
    h: H,
    State(st): St,
    Json(b): J<PresetUpdateBody>,
) -> Res {
    let (_, info) = resolve_writable_target(&h, &st.plugins, &target, "preset update")?;
    let updated = st
        .preset_store
        .update(&info.namedomain, &pname, &b.label, &b.description)?;
    publish_preset_config_changed(
        &st.plugin_hub,
        &info.namedomain,
        &updated.name,
        "update",
        &[],
    );
    Ok(Json(json!({"preset": updated})))
}

async fn plugin_presets_delete(
    _: AdminGuard,
    Path((target, pname)): P<(String, String)>,
    h: H,
    State(st): St,
) -> Res {
    let (_, info) = resolve_writable_target(&h, &st.plugins, &target, "preset deletion")?;
    let clean = validate_custom_preset_name(&pname)?;
    let deleted_entries = st.preset_store.delete_cascade(&info.namedomain, &clean)?;
    publish_preset_config_changed(&st.plugin_hub, &info.namedomain, &clean, "delete", &[]);
    Ok(Json(json!({
        "ok": true,
        "deleted_preset": clean,
        "deleted_entries": deleted_entries,
    })))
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
    let preset = match trimmed(q.preset.as_deref()) {
        None => DEFAULT_PRESET_NAME.to_string(),
        Some(raw) if is_default_preset(raw) => DEFAULT_PRESET_NAME.to_string(),
        Some(raw) => validate_custom_preset_name(raw)?,
    };
    let (caller, target) = resolve_writable_target(h, &st.plugins, target_ref, "config write")?;
    let actor = caller.as_ref().map_or("admin@0", |c| c.namedomain.as_str());
    let (dom, defs, ps, ph) = (
        &target.namedomain,
        &target.parsed_defaults,
        &st.plugin_store,
        &st.plugin_hub,
    );
    let mut body = if is_default_preset(&preset) {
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
        publish_preset_config_changed(ph, dom, DEFAULT_PRESET_NAME, "set", &[]);
        body
    } else {
        let pstore = &st.preset_store;
        let (op_name, keys, body) = match op {
            CfgOp::Put(k, inp) => {
                let e = pstore.put_entry(dom, &preset, &k, *inp, defs)?;
                (Some("set"), vec![k.clone()], json!({"key": k, "entry": e}))
            }
            CfgOp::Batch(entries) => {
                let c = pstore.mset_entries(dom, &preset, entries, defs)?;
                let ks: Vec<_> = c.keys().cloned().collect();
                (Some("mset"), ks, json!({"entries": c}))
            }
            CfgOp::Delete(k) => {
                let del = pstore.delete_entry(dom, &preset, &k)?;
                (del.then_some("delete"), vec![k], json!({"deleted": del}))
            }
            CfgOp::Clear => {
                let del = pstore.clear_preset_config(dom, &preset)?;
                (
                    (del > 0).then_some("clear"),
                    Vec::new(),
                    json!({"deleted": del}),
                )
            }
        };
        if let Some(name) = op_name {
            publish_preset_config_changed(ph, dom, &preset, name, &keys);
        }
        body
    };
    if let Some(m) = body.as_object_mut() {
        m.insert("preset".into(), json!(preset));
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
        let segs =
            segs.ok_or_else(|| forbidden("Asset writes require a settings/control page Referer"))?;
        if segs.len() != 2 || segs[0] != caller.name || !matches!(segs[1].as_str(), "s" | "c") {
            return Err(forbidden(format!(
                "Asset writes only allowed from '/{}/s' or '/{}/c'",
                caller.name, caller.name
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
    let sess = st.session_store.clone();
    let rid = rs.room_id;
    let from_store =
        tokio::task::spawn_blocking(move || sess.read_current_session_events(rid, 2000))
            .await
            .ok()
            .flatten();
    let (mut summary, mut events) = from_store.unwrap_or_else(|| {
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
    for it in snap.items.into_iter().filter(|it| it.kind == "superchat") {
        let dup = events.iter().any(|ev| {
            ev.kind == "superchat"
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
struct RoomGiftsQuery {
    session_id: Option<u64>,
    kind: Option<String>,
    before_ts: Option<u64>,
    before_id: Option<u64>,
    limit: Option<usize>,
    min_price_cny: Option<f64>,
    show_free_gift: Option<bool>,
    include_summary: Option<bool>,
}

async fn room_gifts_upsert(
    Path(room_id): P<u64>,
    h: H,
    OptionalPeerIp(ip): OptionalPeerIp,
    State(st): St,
    Json(mut body): J<UpsertGiftInput>,
) -> Res {
    if room_id == 0 {
        return Err(bad_req("room_id must be > 0"));
    }
    if !body.is_read_only_toggle() {
        super::auth::authorize_and_maybe_mint_manage_cookie(
            &h,
            ip,
            &st.config.server,
            &st.admin_sessions,
        )?;
    }
    body.room_id = room_id;
    let store = st.session_store.clone();
    let rec = tokio::task::spawn_blocking(move || store.upsert_gift(body))
        .await
        .map_err(internal)?
        .map_err(|e| bad_req(e.to_string()))?;
    Ok(Json(json!({ "ok": true, "record": rec })))
}

async fn room_gifts_list(
    Path(room_id): P<u64>,
    State(st): St,
    Query(q): Query<RoomGiftsQuery>,
) -> Res {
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

pub fn api_router(state: Arc<AppState>) -> Router {
    let max_file = if state.config.server.asset_max_file_bytes > 0 {
        state.config.server.asset_max_file_bytes
    } else {
        crate::assets::AssetQuotaConfig::default().max_file_bytes
    };
    let max_upload_bytes = usize::try_from(max_file.saturating_add(1024))
        .unwrap_or(usize::MAX)
        .max(API_MAX_BODY_BYTES);
    let web_cfg = Arc::new(dambo_web_config(&state.config.server));
    let rs = DamboRouterState::new(state, web_cfg.clone());
    let upload = asset_upload.layer(DefaultBodyLimit::max(max_upload_bytes));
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
        .route("/system/auth/qr", post(auth_qr))
        .route("/system/auth/qr/poll", post(auth_qr_poll))
        .route("/system/auth/logout", post(auth_logout))
        .route(
            "/rooms/{room_id}/gifts",
            get(room_gifts_list).post(room_gifts_upsert),
        )
        .route("/qr", get(qr_matrix))
        .route("/assets", get(asset_list).post(upload))
        .route("/assets/{asset_id}", delete(asset_del))
        .route("/plugins", get(plugins_list))
        .route("/admin/plugins/{target}/enabled", put(plugin_set_enabled))
        .route("/plugins/{target}", get(plugin_get))
        .route("/plugins/{target}/contract", get(plugin_contract))
        .route(
            "/plugins/{target}/presets",
            get(plugin_presets_list).post(plugin_presets_create),
        )
        .route(
            "/plugins/{target}/presets/{preset}",
            put(plugin_presets_update).delete(plugin_presets_delete),
        )
        .route("/plugins/{target}/config", put(cfg_batch).delete(cfg_clear))
        .route(
            "/plugins/{target}/config/{key}",
            put(cfg_put).delete(cfg_del),
        )
        .merge(platform_routes::<DamboRouterState>())
        .merge(stream_routes::<DamboRouterState>())
        .layer(DefaultBodyLimit::max(API_MAX_BODY_BYTES))
        .layer(middleware::from_fn_with_state(
            web_cfg,
            security::api_security_middleware,
        ))
        .with_state(rs)
}
