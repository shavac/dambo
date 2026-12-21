use crate::{
    auth::AuthManager,
    event_engine::EventEngine,
    hub::StateHub,
    model::{MedalColors, RawBiliEvent, RelationTail, RoomContext, RoomInfoSnapshot, now_unix_ms},
    recorder::Recorder,
};
pub use blive_proto::commands::{EventNormalizer as CollectorNormalizer, parse_room_input};
pub use blive_proto::pb::enrich_raw_json_with_pb_decoded;
use blive_proto::{
    api::BiliApiClient,
    commands::{append_cookie_kv, apply_room_meta_cmd, sanitize_live_timestamp},
    models::RoomMetaUpdate,
    websocket::{LiveWsPoll, LiveWsSession},
};
use std::{sync::Arc, time::Duration};
use tokio::sync::{Mutex, broadcast};
use tokio_util::sync::CancellationToken;

pub fn backoff_delay_secs(attempt: u32) -> u64 {
    1u64.checked_shl(attempt).unwrap_or(60).min(60)
}

#[derive(Clone)]
pub struct CollectorContext {
    pub auth: Arc<AuthManager>,
    pub hub: Arc<StateHub>,
    pub recorder: Arc<Recorder>,
    pub event_engine: Arc<EventEngine>,
    pub avatar_cache_size: usize,
}

struct ActiveCollector {
    cancel: CancellationToken,
    handle: tokio::task::JoinHandle<()>,
}

struct CollectorSessionState {
    meta: RoomInfoSnapshot,
    normalizer: CollectorNormalizer,
    active_live_start_time: Option<u64>,
}

#[derive(Clone, Debug)]
pub struct CollectorPacket {
    pub event: RawBiliEvent,
    pub contribution: Option<u64>,
    pub relation_tail: Option<RelationTail>,
    pub medal_colors: Option<MedalColors>,
}

impl From<RawBiliEvent> for CollectorPacket {
    fn from(event: RawBiliEvent) -> Self {
        Self {
            event,
            contribution: None,
            relation_tail: None,
            medal_colors: None,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct InteractMeta {
    pub contribution: Option<u64>,
    pub relation_tail: Option<RelationTail>,
}

fn extract_meta_from_obj(obj: &serde_json::Value) -> InteractMeta {
    let grade = |k| obj.get(k)?.get("grade")?.as_u64().filter(|&v| v > 0);
    let contribution = match (grade("contribution"), grade("contribution_v2")) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    };
    let relation_tail = obj.get("relation_tail").and_then(|rt| {
        let icon = rt
            .get("icon")?
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| {
                s.strip_prefix("http://")
                    .map_or_else(|| s.into(), |r| format!("https://{r}"))
            });
        let text = rt
            .get("tail_guide_text")
            .or_else(|| rt.get("text"))
            .and_then(|v| v.as_str())
            .map_or("", str::trim)
            .to_string();
        let tail_type = rt
            .get("tail_type")
            .and_then(|v| v.as_u64())
            .and_then(|v| u32::try_from(v).ok())
            .unwrap_or(0);
        (icon.is_some() || !text.is_empty()).then_some(RelationTail {
            icon,
            text,
            tail_type,
        })
    });
    InteractMeta {
        contribution,
        relation_tail,
    }
}

pub fn extract_interact_meta(
    cmd: &str,
    raw: &serde_json::Value,
    enriched: Option<&serde_json::Value>,
) -> InteractMeta {
    let base = cmd.split(':').next().unwrap_or(cmd).trim();
    if !matches!(base, "INTERACT_WORD" | "INTERACT_WORD_V2") {
        return InteractMeta::default();
    }
    if base == "INTERACT_WORD_V2" {
        if let Some(d) = enriched.and_then(|v| v.pointer("/data/pb_decoded")) {
            return extract_meta_from_obj(d);
        }
        let dec = enrich_raw_json_with_pb_decoded(raw);
        if let Some(d) = dec.pointer("/data/pb_decoded") {
            return extract_meta_from_obj(d);
        }
    }
    raw.get("data")
        .map_or_else(InteractMeta::default, extract_meta_from_obj)
}

fn norm_medal_color(v: Option<&serde_json::Value>) -> Option<String> {
    let v = v?;
    if let Some(s) = v.as_str() {
        let t = s.trim();
        if let Some(hex) = t.strip_prefix('#')
            && matches!(hex.len(), 3 | 6 | 8)
            && hex.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Some(t.to_ascii_lowercase());
        }
        return None;
    }
    v.as_u64()
        .filter(|&n| n > 0 && n <= 0x00ff_ffff)
        .map(|n| format!("#{n:06x}"))
}

fn extract_medal_colors_from_obj(obj: &serde_json::Value) -> Option<MedalColors> {
    let v2_start = norm_medal_color(obj.get("v2_medal_color_start"));
    let v2_end = norm_medal_color(obj.get("v2_medal_color_end"));
    let v2_border = norm_medal_color(obj.get("v2_medal_color_border"));
    if v2_start.is_some() || v2_end.is_some() || v2_border.is_some() {
        let start = v2_start
            .or_else(|| v2_end.clone())
            .or_else(|| v2_border.clone())?;
        let end = v2_end.unwrap_or_else(|| start.clone());
        let border = v2_border.unwrap_or_else(|| start.clone());
        return Some(MedalColors {
            start,
            end,
            border,
            text: norm_medal_color(
                obj.get("v2_medal_color_text")
                    .or_else(|| obj.get("color_v2")),
            ),
            level: norm_medal_color(obj.get("v2_medal_color_level")),
        });
    }
    let start = norm_medal_color(
        obj.get("color_start")
            .or_else(|| obj.get("medal_color_start")),
    );
    let end = norm_medal_color(obj.get("color_end").or_else(|| obj.get("medal_color_end")));
    let border = norm_medal_color(
        obj.get("color_border")
            .or_else(|| obj.get("medal_color_border")),
    );
    let base = norm_medal_color(obj.get("color").or_else(|| obj.get("medal_color")));
    let start = start.or_else(|| base.clone()).or_else(|| border.clone())?;
    let end = end.or(base).unwrap_or_else(|| start.clone());
    let border = border.unwrap_or_else(|| start.clone());
    Some(MedalColors {
        start,
        end,
        border,
        text: None,
        level: None,
    })
}

pub fn extract_medal_colors(
    cmd: &str,
    raw: &serde_json::Value,
    enriched: Option<&serde_json::Value>,
) -> Option<MedalColors> {
    let base = cmd.split(':').next().unwrap_or(cmd).trim();
    if base == "DANMU_MSG" {
        if let Some(m) = raw.pointer("/info/0/15/user/medal")
            && let Some(c) = extract_medal_colors_from_obj(m)
        {
            return Some(c);
        }
        if let Some(arr) = raw.pointer("/info/3").and_then(|v| v.as_array()) {
            let start = norm_medal_color(arr.get(8));
            let end = norm_medal_color(arr.get(9));
            let border = norm_medal_color(arr.get(7));
            let base_c = norm_medal_color(arr.get(4));
            if let Some(s) = start.or_else(|| base_c.clone()).or_else(|| border.clone()) {
                return Some(MedalColors {
                    end: end.or(base_c).unwrap_or_else(|| s.clone()),
                    border: border.unwrap_or_else(|| s.clone()),
                    start: s,
                    text: None,
                    level: None,
                });
            }
        }
        return None;
    }
    let decoded_owned;
    let decoded_ref = if enriched.is_some() {
        enriched
    } else if raw.pointer("/data/pb").is_some() {
        decoded_owned = enrich_raw_json_with_pb_decoded(raw);
        Some(&decoded_owned)
    } else {
        None
    };
    for root in [decoded_ref, Some(raw)].into_iter().flatten() {
        for ptr in [
            "/data/pb_decoded/uinfo/medal",
            "/data/pb_decoded/sender_uinfo/medal",
            "/data/pb_decoded/medal",
            "/data/pb_decoded/fans_medal",
            "/data/pb_decoded/medal_info",
            "/data/sender_uinfo/medal",
            "/data/uinfo/medal",
            "/data/fans_medal",
            "/data/medal_info",
        ] {
            if let Some(m) = root.pointer(ptr)
                && let Some(c) = extract_medal_colors_from_obj(m)
            {
                return Some(c);
            }
        }
    }
    None
}

pub struct CollectorManager {
    raw_tx: broadcast::Sender<CollectorPacket>,
    active: Mutex<Option<ActiveCollector>>,
    retired_handles: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    api: BiliApiClient,
    root_cancel: CancellationToken,
}

impl CollectorManager {
    pub fn with_cancel(root_cancel: CancellationToken) -> Self {
        let (raw_tx, _) = broadcast::channel(1024);
        Self {
            raw_tx,
            active: Mutex::new(None),
            retired_handles: Mutex::new(Vec::new()),
            api: BiliApiClient::new(),
            root_cancel,
        }
    }

    pub fn shutdown(&self) {
        self.root_cancel.cancel();
    }

    pub async fn shutdown_and_wait(&self) {
        self.shutdown();
        let mut handles = Vec::new();
        if let Some(prev) = self.active.lock().await.take() {
            prev.cancel.cancel();
            handles.push(prev.handle);
        }
        handles.append(&mut *self.retired_handles.lock().await);
        for h in handles {
            let _ = tokio::time::timeout(Duration::from_secs(2), h).await;
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<CollectorPacket> {
        self.raw_tx.subscribe()
    }
    #[cfg(test)]
    pub fn inject_event(&self, event: RawBiliEvent) {
        let _ = self.raw_tx.send(CollectorPacket::from(event));
    }

    async fn retire(&self, guard: &mut Option<ActiveCollector>) {
        if let Some(prev) = guard.take() {
            prev.cancel.cancel();
            let mut retired = self.retired_handles.lock().await;
            retired.retain(|h| !h.is_finished());
            while retired.len() >= 4 {
                if let Some(oldest) = retired.first() {
                    oldest.abort();
                }
                retired.remove(0);
            }
            retired.push(prev.handle);
        }
    }

    pub async fn connect_room(&self, room_id: u64, ctx: CollectorContext) {
        let mut guard = self.active.lock().await;
        self.retire(&mut guard).await;
        if let Err(e) = ctx.recorder.finish_session() {
            log::warn!("Finish recorder before room switch failed: {e}");
        }
        if room_id == 0 {
            ctx.hub
                .reset_room(0, String::new(), String::new(), false, false);
            return;
        }
        if self.root_cancel.is_cancelled() {
            return;
        }
        let cancel = self.root_cancel.child_token();
        ctx.hub
            .reset_room(room_id, String::new(), String::new(), false, false);
        let handle = tokio::spawn(run_collector_loop(
            ctx,
            room_id,
            cancel.clone(),
            self.api.clone(),
            self.raw_tx.clone(),
        ));
        *guard = Some(ActiveCollector { cancel, handle });
    }

    pub async fn disconnect(&self, hub: Arc<StateHub>) {
        let mut guard = self.active.lock().await;
        self.retire(&mut guard).await;
        hub.reset_room(0, String::new(), String::new(), false, false);
    }
}

impl CollectorSessionState {
    fn new(meta: RoomInfoSnapshot, cache_sz: usize) -> Self {
        let active_live_start_time = meta.is_live().then_some(meta.start_time).flatten();
        Self {
            meta,
            normalizer: CollectorNormalizer::new(cache_sz),
            active_live_start_time,
        }
    }
}

async fn run_collector_loop(
    ctx: CollectorContext,
    input_room_id: u64,
    cancel: CancellationToken,
    api: BiliApiClient,
    raw_tx: broadcast::Sender<CollectorPacket>,
) {
    let (mut attempt, mut cached_b3, mut session) =
        (0u32, String::new(), None::<CollectorSessionState>);

    while !cancel.is_cancelled() {
        let ck_str = ctx
            .auth
            .current_session()
            .map_or_default(|s| s.to_cookie_header());
        let fetched = tokio::select! {
            _ = cancel.cancelled() => break,
            b3 = api.fetch_buvid3(&ck_str) => b3,
        };
        if !fetched.trim().is_empty() {
            cached_b3 = fetched.trim().into();
        }
        let eff_ck = append_cookie_kv(&ck_str, "buvid3", &cached_b3);
        let opt_ck = (!eff_ck.is_empty()).then_some(eff_ck.as_str());

        let meta = tokio::select! {
            _ = cancel.cancelled() => break,
            res = api.fetch_room_meta(input_room_id, opt_ck) => match res {
                Ok(m) => m,
                Err(e) => {
                    let wait = backoff_delay_secs(attempt);
                    log::warn!("Fetch room {input_room_id} metadata failed ({e}); retry in {wait}s");
                    attempt = attempt.saturating_add(1);
                    tokio::select! {
                        _ = cancel.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_secs(wait)) => continue,
                    }
                }
            }
        };

        let now_ms = now_unix_ms();
        match session.as_mut() {
            None => {
                if let Err(e) = ctx.recorder.open_or_continue_session(&meta, now_ms) {
                    log::error!("Open recorder for room {} failed: {e}", meta.room_id);
                }
                ctx.event_engine.set_room(meta.room_id, meta.uname.clone());
                ctx.hub.set_room_info(meta.clone(), false);
                let _ = raw_tx.send(CollectorPacket::from(RawBiliEvent::from_room_info(
                    &meta, now_ms,
                )));
                session = Some(CollectorSessionState::new(
                    meta.clone(),
                    ctx.avatar_cache_size,
                ));

                let room_ctx = RoomContext::new(meta.room_id, meta.uid, &meta.uname);
                let (scs, likes) = tokio::select! {
                    _ = cancel.cancelled() => break,
                    pair = async {
                        tokio::join!(
                            api.fetch_active_super_chats(&room_ctx, opt_ck),
                            api.fetch_room_like_total(meta.room_id, opt_ck),
                        )
                    } => pair,
                };
                for env in scs {
                    if let Some(sc) = RawBiliEvent::from_envelope(env) {
                        ctx.hub.push_event(&sc);
                    }
                }
                if let Some(likes) = likes {
                    ctx.hub.update_room_like_count(likes);
                }
            }
            Some(st) => {
                let same = meta.live_status == 1
                    && meta.start_time.is_some()
                    && meta.start_time == st.active_live_start_time;
                st.meta = meta.clone();
                ctx.hub.set_room_info(meta.clone(), false);
                if !same && meta.live_status == 1 {
                    st.active_live_start_time = meta.start_time;
                    st.normalizer.reset_session();
                    let _ = raw_tx.send(CollectorPacket::from(RawBiliEvent::from_room_info(
                        &meta, now_ms,
                    )));
                } else {
                    if !same {
                        st.active_live_start_time = None;
                    }
                    let ev = RawBiliEvent {
                        seq: st.normalizer.next_seq(),
                        timestamp: now_ms,
                        room_id: meta.room_id,
                        room_uname: meta.uname.clone(),
                        kind: "reconnected".into(),
                        content: "网络重连恢复".into(),
                        raw_cmd: "RECONNECTED".into(),
                        ..Default::default()
                    };
                    let _ = raw_tx.send(CollectorPacket::from(ev));
                }
            }
        }

        let ws_sess = tokio::select! {
            _ = cancel.cancelled() => break,
            res = LiveWsSession::connect_with_cookie(
                &api,
                meta.room_id,
                &eff_ck,
                Duration::from_millis(250),
            ) => match res {
                Ok(s) => s,
                Err(e) => {
                    log::warn!("Bilibili WS connect error for room {}: {e}", meta.room_id);
                    ctx.hub
                        .update_room_state(ctx.hub.room_state().is_live, false, None, None);
                    let wait = backoff_delay_secs(attempt);
                    log::info!(
                        "Reconnecting to room {} in {wait}s (attempt {})",
                        meta.room_id,
                        attempt + 1
                    );
                    attempt = attempt.saturating_add(1);
                    tokio::select! {
                        _ = cancel.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_secs(wait)) => continue,
                    }
                }
            }
        };

        let st = session.take().expect("session initialized");
        let (c, hub, rec, tx) = (
            cancel.clone(),
            ctx.hub.clone(),
            ctx.recorder.clone(),
            raw_tx.clone(),
        );
        match tokio::task::spawn_blocking(move || run_ws_session(ws_sess, st, &c, &hub, &rec, &tx))
            .await
        {
            Ok((res, ret)) => {
                session = Some(ret);
                if cancel.is_cancelled() {
                    break;
                }
                match res {
                    Ok(()) => {
                        log::info!("Bilibili WS stream ended for room {}", meta.room_id);
                    }
                    Err(e) => {
                        log::warn!("Bilibili WS error for room {}: {e}", meta.room_id);
                    }
                }
                attempt = 0;
            }
            Err(e) => {
                log::error!("Collector blocking task join error: {e}");
                if cancel.is_cancelled() {
                    break;
                }
                session = Some(CollectorSessionState::new(
                    meta.clone(),
                    ctx.avatar_cache_size,
                ));
            }
        }

        ctx.hub
            .update_room_state(ctx.hub.room_state().is_live, false, None, None);
        let wait = backoff_delay_secs(attempt);
        log::info!(
            "Reconnecting to room {} in {wait}s (attempt {})",
            meta.room_id,
            attempt + 1
        );
        attempt = attempt.saturating_add(1);
        tokio::select! {
            _ = cancel.cancelled() => break,
            _ = tokio::time::sleep(Duration::from_secs(wait)) => {}
        }
    }
    log::info!("🛑 Collector stopped for room {input_room_id}");
}

fn run_ws_session(
    mut sess: LiveWsSession,
    mut st: CollectorSessionState,
    cancel: &CancellationToken,
    hub: &Arc<StateHub>,
    rec: &Arc<Recorder>,
    raw_tx: &broadcast::Sender<CollectorPacket>,
) -> (std::result::Result<(), String>, CollectorSessionState) {
    hub.set_room_info(st.meta.clone(), true);
    log::info!(
        "🟢 Connected room {}({}) live={} seq={} buvid={}",
        st.meta.room_id,
        st.meta.uname,
        st.meta.is_live(),
        st.normalizer.current_seq(),
        sess.has_buvid()
    );

    let mut jsons = Vec::new();
    while !cancel.is_cancelled() {
        match sess.poll_next(&mut jsons) {
            Ok(LiveWsPoll::Packets) => {
                let record_raw = rec.is_record_raw_enabled();
                for val in &jsons {
                    let cmd = val.get("cmd").and_then(|c| c.as_str()).unwrap_or("");
                    let needs_pb = val.pointer("/data/pb").is_some();
                    let enriched = (record_raw || needs_pb).then(|| {
                        let e = enrich_raw_json_with_pb_decoded(val);
                        if record_raw && let Err(err) = rec.record_raw_value(e.clone()) {
                            log::error!("Raw packet capture write failed: {err}");
                        }
                        e
                    });

                    let now_ms = now_unix_ms();
                    let upd = apply_room_meta_cmd(&mut st.meta, val, now_ms);
                    if !matches!(upd, RoomMetaUpdate::None) {
                        let started = matches!(upd, RoomMetaUpdate::LiveStarted { .. });
                        match upd {
                            RoomMetaUpdate::LiveStarted { start_time } => {
                                st.active_live_start_time = Some(start_time);
                                st.normalizer.reset_session();
                            }
                            RoomMetaUpdate::LiveStopped => st.active_live_start_time = None,
                            RoomMetaUpdate::InfoChanged | RoomMetaUpdate::None => {}
                        }
                        hub.set_room_info(st.meta.clone(), true);
                        if started {
                            if let Err(e) = rec.open_or_continue_session(&st.meta, now_ms) {
                                log::warn!("Rotate raw recorder on LIVE failed: {e}");
                            }
                            let _ = raw_tx.send(CollectorPacket::from(
                                RawBiliEvent::from_room_info(&st.meta, now_ms),
                            ));
                        }
                    }

                    let room_ctx = RoomContext::new(st.meta.room_id, st.meta.uid, &st.meta.uname);
                    let events = st.normalizer.process_payload(cmd, val, &room_ctx);
                    let meta = extract_interact_meta(cmd, val, enriched.as_ref());
                    let medal_colors = extract_medal_colors(cmd, val, enriched.as_ref());
                    for env in events {
                        let Some(mut ev) = RawBiliEvent::from_envelope(env) else {
                            continue;
                        };
                        ev.timestamp = sanitize_live_timestamp(ev.timestamp, now_ms);
                        if ev.kind == "live" && ev.start_time.is_none() {
                            ev.start_time = st.meta.start_time;
                        }
                        let is_enter = matches!(ev.kind.as_str(), "enter" | "guard_enter");
                        let has_medal = ev.medal_name.is_some();
                        let _ = raw_tx.send(CollectorPacket {
                            event: ev,
                            contribution: is_enter.then_some(meta.contribution).flatten(),
                            relation_tail: is_enter.then(|| meta.relation_tail.clone()).flatten(),
                            medal_colors: has_medal.then(|| medal_colors.clone()).flatten(),
                        });
                    }
                }
                if jsons.capacity() > 64 {
                    jsons.clear();
                    jsons.shrink_to(64);
                }
            }
            Ok(LiveWsPoll::Timeout) => continue,
            Ok(LiveWsPoll::Closed) => return (Ok(()), st),
            Err(e) => return (Err(e.to_string()), st),
        }
    }
    sess.close();
    (Ok(()), st)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_extract_interact_meta() {
        let v1 = json!({
            "cmd": "INTERACT_WORD",
            "data": {
                "contribution": {"grade": 120},
                "contribution_v2": {"grade": 350},
                "relation_tail": {"icon": "http://i0.hdslb.com/tail.png", "tail_guide_text": "常来看你", "tail_type": 2}
            }
        });
        let tail = RelationTail {
            icon: Some("https://i0.hdslb.com/tail.png".into()),
            text: "常来看你".into(),
            tail_type: 2,
        };
        assert_eq!(
            extract_interact_meta("INTERACT_WORD", &v1, None),
            InteractMeta {
                contribution: Some(350),
                relation_tail: Some(tail)
            }
        );
        let v2 = json!({"cmd": "INTERACT_WORD_V2", "data": {"pb_decoded": {"contribution": {"grade": 88}}}});
        assert_eq!(
            extract_interact_meta("INTERACT_WORD_V2", &v2, Some(&v2)).contribution,
            Some(88)
        );

        let dm_v2 = json!({
            "cmd": "DANMU_MSG",
            "info": [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, {
                "user": {
                    "medal": {
                        "v2_medal_color_start": "#4775EFCC",
                        "v2_medal_color_end": "#4775EFCC",
                        "v2_medal_color_border": "#58A1F8FF",
                        "v2_medal_color_text": "#FFFFFFFF",
                        "v2_medal_color_level": "#000B7099"
                    }
                }
            }]]
        });
        assert_eq!(
            extract_medal_colors("DANMU_MSG", &dm_v2, None),
            Some(MedalColors {
                start: "#4775efcc".into(),
                end: "#4775efcc".into(),
                border: "#58a1f8ff".into(),
                text: Some("#ffffffff".into()),
                level: Some("#000b7099".into()),
            })
        );

        let dm_v1 = json!({
            "cmd": "DANMU_MSG",
            "info": [[], "", [], [24, "团", "主播", 123, 0x1a544b, "", 0, 0x1a544b, 0x1a544b, 0x529d92]]
        });
        assert_eq!(
            extract_medal_colors("DANMU_MSG", &dm_v1, None),
            Some(MedalColors {
                start: "#1a544b".into(),
                end: "#529d92".into(),
                border: "#1a544b".into(),
                text: None,
                level: None,
            })
        );

        let iw_v2 = json!({
            "cmd": "INTERACT_WORD_V2",
            "data": {
                "pb_decoded": {
                    "medal": {
                        "color": 0x1a544b,
                        "color_start": 0x1a544b,
                        "color_end": 0x529d92,
                        "color_border": 0x1a544b
                    }
                }
            }
        });
        assert_eq!(
            extract_medal_colors("INTERACT_WORD_V2", &iw_v2, Some(&iw_v2)),
            Some(MedalColors {
                start: "#1a544b".into(),
                end: "#529d92".into(),
                border: "#1a544b".into(),
                text: None,
                level: None,
            })
        );
    }
}
