use crate::auth::AuthManager;
use crate::event_engine::EventEngine;
use crate::hub::StateHub;
use crate::model::{RawBiliEvent, RoomInfoSnapshot, now_unix_ms};
use crate::recorder::Recorder;
use blive_proto::api::BiliApiClient;
pub use blive_proto::commands::{EventNormalizer as CollectorNormalizer, parse_room_input};
use blive_proto::commands::{append_cookie_kv, apply_room_meta_cmd, sanitize_live_timestamp};
use blive_proto::models::RoomMetaUpdate;
pub use blive_proto::pb::enrich_raw_json_with_pb_decoded;
use blive_proto::websocket::{LiveWsPoll, LiveWsSession};
use serde_json::Value;
use std::borrow::Cow;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{Mutex, broadcast};
use tokio_util::sync::CancellationToken;

/// Exponential backoff delay in seconds capped at 60s.
pub fn backoff_delay_secs(attempt: u32) -> u64 {
    1u64.checked_shl(attempt).unwrap_or(60).min(60)
}

/// Dependencies needed by the live room collector loop.
#[derive(Clone)]
pub struct CollectorContext {
    pub auth: Arc<AuthManager>,
    pub hub: Arc<StateHub>,
    pub recorder: Arc<Recorder>,
    pub event_engine: Arc<EventEngine>,
    pub avatar_cache_size: usize,
}

struct ActiveCollector {
    #[cfg(test)]
    room_id: u64,
    cancel: CancellationToken,
    handle: tokio::task::JoinHandle<()>,
}

struct CollectorSessionState {
    meta: RoomInfoSnapshot,
    normalizer: CollectorNormalizer,
    active_live_start_time: Option<u64>,
}

/// Manages single-room live collection lifecycle, sequencing, and exponential backoff reconnection.
/// All Bilibili REST/WebSocket/Protobuf protocol handling lives in `blive-proto`.
pub struct CollectorManager {
    raw_tx: broadcast::Sender<RawBiliEvent>,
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

    /// Synchronously signal all active and future collector loops to stop.
    pub fn shutdown(&self) {
        self.root_cancel.cancel();
    }

    /// Signal all active collector tasks to stop and wait briefly for spawned tasks to exit
    /// so shared handles (such as `AuthManager`'s `redb::Database`) are released cleanly.
    pub async fn shutdown_and_wait(&self) {
        self.shutdown();
        let mut handles = Vec::new();
        {
            let mut guard = self.active.lock().await;
            if let Some(prev) = guard.take() {
                prev.cancel.cancel();
                handles.push(prev.handle);
            }
            let mut retired = self.retired_handles.lock().await;
            handles.append(&mut *retired);
        }
        for handle in handles {
            let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<RawBiliEvent> {
        self.raw_tx.subscribe()
    }

    /// Inject a normalized event into the collector broadcast (used by tests).
    #[cfg(test)]
    pub fn inject_event(&self, event: RawBiliEvent) {
        let _ = self.raw_tx.send(event);
    }

    #[cfg(test)]
    pub async fn active_room_id(&self) -> u64 {
        self.active.lock().await.as_ref().map_or(0, |a| a.room_id)
    }

    async fn retire_active_task(&self, guard: &mut Option<ActiveCollector>) {
        if let Some(prev) = guard.take() {
            prev.cancel.cancel();
            let mut retired = self.retired_handles.lock().await;
            retired.retain(|h| !h.is_finished());
            retired.push(prev.handle);
        }
    }

    /// Cancel any existing collector task and attach to `input_room_id` via `blive-proto`.
    pub async fn connect_room(&self, input_room_id: u64, ctx: CollectorContext) {
        let mut guard = self.active.lock().await;
        self.retire_active_task(&mut guard).await;

        if let Err(e) = ctx.recorder.finish_session() {
            log::warn!(
                "Failed to finish recorder session before room switch: {}",
                e
            );
        }

        if input_room_id == 0 {
            ctx.hub
                .reset_room(0, String::new(), String::new(), false, false);
            return;
        }

        if self.root_cancel.is_cancelled() {
            return;
        }

        let cancel = self.root_cancel.child_token();
        let task_cancel = cancel.clone();
        let api = self.api.clone();
        let raw_tx = self.raw_tx.clone();

        ctx.hub
            .reset_room(input_room_id, String::new(), String::new(), false, false);

        let handle = tokio::spawn(run_collector_loop(
            ctx,
            input_room_id,
            task_cancel,
            api,
            raw_tx,
        ));

        *guard = Some(ActiveCollector {
            #[cfg(test)]
            room_id: input_room_id,
            cancel,
            handle,
        });
    }

    /// Cancel active room collector and reset hub to disconnected.
    pub async fn disconnect(&self, hub: Arc<StateHub>) {
        let mut guard = self.active.lock().await;
        self.retire_active_task(&mut guard).await;
        hub.reset_room(0, String::new(), String::new(), false, false);
    }
}

impl CollectorSessionState {
    fn new(meta: RoomInfoSnapshot, avatar_cache_size: usize) -> Self {
        let active_live_start_time = meta.is_live().then_some(meta.start_time).flatten();
        Self {
            meta,
            normalizer: CollectorNormalizer::new(avatar_cache_size),
            active_live_start_time,
        }
    }
}

fn json_u64(v: &Value) -> Option<u64> {
    v.as_u64()
        .or_else(|| v.as_i64().and_then(|n| u64::try_from(n).ok()))
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
}

fn valid_guard_level(raw: u64) -> Option<u8> {
    (1..=3).contains(&raw).then_some(raw as u8)
}

fn field_guard_level(obj: &Value, key: &str) -> Option<u8> {
    obj.get(key).and_then(json_u64).and_then(valid_guard_level)
}

fn uinfo_room_guard_level(uinfo: &Value) -> Option<u8> {
    uinfo
        .get("guard")
        .and_then(|g| field_guard_level(g, "level"))
}

fn medal_matches_current_room(medal: &Value, room_id: u64, anchor_uid: u64) -> bool {
    let medal_room = medal
        .get("anchor_roomid")
        .or_else(|| medal.get("room_id"))
        .and_then(json_u64)
        .unwrap_or(0);
    if room_id > 0 && medal_room > 0 {
        return medal_room == room_id;
    }
    let medal_anchor_uid = medal
        .get("target_id")
        .or_else(|| medal.get("ruid"))
        .and_then(json_u64)
        .unwrap_or(0);
    anchor_uid > 0 && medal_anchor_uid > 0 && medal_anchor_uid == anchor_uid
}

fn medal_room_guard_level(medal: &Value, room_id: u64, anchor_uid: u64) -> Option<u8> {
    medal_matches_current_room(medal, room_id, anchor_uid)
        .then(|| field_guard_level(medal, "guard_level"))
        .flatten()
}

fn uinfo_medal_room_guard_level(uinfo: &Value, room_id: u64, anchor_uid: u64) -> Option<u8> {
    uinfo
        .get("medal")
        .or_else(|| uinfo.get("fans_medal"))
        .and_then(|m| medal_room_guard_level(m, room_id, anchor_uid))
}

fn resolve_enriched_pb<'a>(val: &'a Value, enriched: Option<&'a Value>) -> Cow<'a, Value> {
    match enriched {
        Some(existing) => Cow::Borrowed(existing),
        None => Cow::Owned(enrich_raw_json_with_pb_decoded(val)),
    }
}

fn resolve_guard_from_obj(
    obj: &Value,
    direct_level: Option<u8>,
    uinfo_keys: &[&str],
    medal_key: &str,
    room_id: u64,
    anchor_uid: u64,
) -> Option<u8> {
    let uinfo = uinfo_keys.iter().find_map(|k| obj.get(*k));
    direct_level
        .or_else(|| uinfo.and_then(uinfo_room_guard_level))
        .or_else(|| {
            obj.get(medal_key)
                .and_then(|m| medal_room_guard_level(m, room_id, anchor_uid))
        })
        .or_else(|| uinfo.and_then(|u| uinfo_medal_room_guard_level(u, room_id, anchor_uid)))
}

fn danmu_current_room_guard_level(
    val: &Value,
    enriched_pb: Option<&Value>,
    room_id: u64,
    anchor_uid: u64,
) -> Option<u8> {
    if let Some(info) = val.get("info").and_then(Value::as_array) {
        // Canonical current-room guard level in DANMU_MSG (`info[7]`: 1=总督, 2=提督, 3=舰长, 0=none)
        if let Some(level) = info.get(7).and_then(json_u64).and_then(valid_guard_level) {
            return Some(level);
        }
        // Fallback to `info[0][15].user.guard.level` (and nested `extra.user.guard.level`)
        if let Some(meta) = info.first().and_then(|v| v.get(15)) {
            if let Some(level) = meta.get("user").and_then(uinfo_room_guard_level) {
                return Some(level);
            }
            if let Some(extra_str) = meta.get("extra").and_then(Value::as_str)
                && let Ok(extra_val) = serde_json::from_str::<Value>(extra_str)
                && let Some(level) = extra_val.get("user").and_then(uinfo_room_guard_level)
            {
                return Some(level);
            }
        }
        // Fallback to medal array `info[3]` ONLY when the worn medal belongs to the current room
        if let Some(medal_arr) = info.get(3).and_then(Value::as_array) {
            let medal_room = medal_arr.get(3).and_then(json_u64).unwrap_or(0);
            let medal_uid = medal_arr.get(12).and_then(json_u64).unwrap_or(0);
            let same_room = (room_id > 0 && medal_room > 0 && medal_room == room_id)
                || (anchor_uid > 0 && medal_uid > 0 && medal_uid == anchor_uid);
            if same_room
                && let Some(level) = medal_arr
                    .get(10)
                    .and_then(json_u64)
                    .and_then(valid_guard_level)
            {
                return Some(level);
            }
        }
    }

    // Protobuf `dm_v2` current-room guard field (`user.guard.level`)
    if enriched_pb.is_none()
        && val.get("dm_v2").is_none()
        && val.get("data").and_then(|d| d.get("dm_v2")).is_none()
    {
        return None;
    }
    let decoded_root = resolve_enriched_pb(val, enriched_pb);
    decoded_root
        .get("dm_v2_decoded")
        .or_else(|| {
            decoded_root
                .get("data")
                .and_then(|d| d.get("dm_v2_decoded"))
        })
        .and_then(|dm| dm.get("user"))
        .and_then(uinfo_room_guard_level)
}

/// Normalize `guard_level` strictly to the current room's Captain/Admiral/Governor (`1..=3`),
/// filling `DANMU_MSG` current-room guard info and stripping cross-room worn-medal guard leakage.
pub(crate) fn normalize_current_room_guard_level(
    cmd: &str,
    val: &Value,
    enriched_pb: Option<&Value>,
    room_id: u64,
    anchor_uid: u64,
    ev: &mut RawBiliEvent,
) {
    let raw_cmd = val.get("cmd").and_then(Value::as_str).unwrap_or(cmd).trim();
    let base_cmd = raw_cmd.split(':').next().unwrap_or(raw_cmd);

    ev.guard_level = match base_cmd {
        "DANMU_MSG" => danmu_current_room_guard_level(val, enriched_pb, room_id, anchor_uid),
        "SUPER_CHAT_MESSAGE" => val.get("data").and_then(|d| {
            let direct = d
                .get("user_info")
                .and_then(|u| field_guard_level(u, "guard_level"));
            resolve_guard_from_obj(
                d,
                direct,
                &["uinfo", "sender_uinfo"],
                "medal_info",
                room_id,
                anchor_uid,
            )
        }),
        "SEND_GIFT" => val.get("data").and_then(|d| {
            let direct = field_guard_level(d, "guard_level");
            resolve_guard_from_obj(
                d,
                direct,
                &["sender_uinfo", "uinfo"],
                "medal_info",
                room_id,
                anchor_uid,
            )
        }),
        "SEND_GIFT_V2" => resolve_enriched_pb(val, enriched_pb)
            .get("data")
            .and_then(|d| d.get("pb_decoded"))
            .and_then(|pb| {
                let direct = field_guard_level(pb, "guard_level");
                resolve_guard_from_obj(
                    pb,
                    direct,
                    &["sender_uinfo"],
                    "medal_info",
                    room_id,
                    anchor_uid,
                )
            }),
        "INTERACT_WORD" | "LIKE_INFO_V3_CLICK" => val.get("data").and_then(|d| {
            resolve_guard_from_obj(d, None, &["uinfo"], "fans_medal", room_id, anchor_uid)
        }),
        "INTERACT_WORD_V2" => resolve_enriched_pb(val, enriched_pb)
            .get("data")
            .and_then(|d| d.get("pb_decoded"))
            .and_then(|pb| {
                let direct = field_guard_level(pb, "guard_type")
                    .or_else(|| field_guard_level(pb, "privilege_type"));
                resolve_guard_from_obj(pb, direct, &["uinfo"], "medal", room_id, anchor_uid)
            }),
        _ => ev.guard_level.filter(|l| (1..=3).contains(l)),
    };
}

fn reconnected_event(seq: u64, now_ms: u64, meta: &RoomInfoSnapshot) -> RawBiliEvent {
    RawBiliEvent {
        seq,
        timestamp: now_ms,
        room_id: meta.room_id,
        room_uname: meta.uname.clone(),
        kind: "reconnected".to_string(),
        content: "网络重连恢复".to_string(),
        raw_cmd: "RECONNECTED".to_string(),
        ..Default::default()
    }
}

async fn run_collector_loop(
    ctx: CollectorContext,
    input_room_id: u64,
    task_cancel: CancellationToken,
    api: BiliApiClient,
    raw_tx: broadcast::Sender<RawBiliEvent>,
) {
    let mut attempt: u32 = 0;
    let mut cached_buvid3 = String::new();
    let mut session_state: Option<CollectorSessionState> = None;

    while !task_cancel.is_cancelled() {
        let cookie_str = ctx
            .auth
            .current_session()
            .map_or_default(|s| s.to_cookie_header());

        let fetched_buvid3 = tokio::select! {
            _ = task_cancel.cancelled() => break,
            b3 = api.fetch_buvid3(&cookie_str) => b3,
        };
        let trimmed_buvid3 = fetched_buvid3.trim();
        if !trimmed_buvid3.is_empty() {
            cached_buvid3.clear();
            cached_buvid3.push_str(trimmed_buvid3);
        }

        let effective_cookie = append_cookie_kv(&cookie_str, "buvid3", &cached_buvid3);
        let opt_cookie = (!effective_cookie.is_empty()).then_some(effective_cookie.as_str());

        let meta_res = tokio::select! {
            _ = task_cancel.cancelled() => break,
            res = api.fetch_room_meta(input_room_id, opt_cookie) => res,
        };

        let meta = match meta_res {
            Ok(m) => m,
            Err(e) => {
                let wait_secs = backoff_delay_secs(attempt);
                log::warn!(
                    "Failed to fetch room {} metadata ({}); retrying in {}s",
                    input_room_id,
                    e,
                    wait_secs
                );
                attempt = attempt.saturating_add(1);
                tokio::select! {
                    _ = task_cancel.cancelled() => break,
                    _ = tokio::time::sleep(Duration::from_secs(wait_secs)) => continue,
                }
            }
        };

        let now_ms = now_unix_ms();
        match session_state.as_mut() {
            None => {
                if let Err(e) = ctx.recorder.open_or_continue_session(&meta, now_ms) {
                    log::error!("Failed to open recorder for room {}: {}", meta.room_id, e);
                }
                ctx.event_engine.set_room(meta.room_id, meta.uname.clone());
                ctx.hub.set_room_info(meta.clone(), false);
                let _ = raw_tx.send(meta.to_raw_event(now_ms));

                session_state = Some(CollectorSessionState::new(
                    meta.clone(),
                    ctx.avatar_cache_size,
                ));

                // Best-effort seed currently active SuperChats into Hub (Channel A history)
                let active_scs = tokio::select! {
                    _ = task_cancel.cancelled() => break,
                    scs = api.fetch_active_super_chats(meta.room_id, &meta.uname, opt_cookie) => scs,
                };
                for sc_ev in active_scs {
                    ctx.hub.push_event(&sc_ev);
                }
            }
            Some(state) => {
                let same_live = meta.live_status == 1
                    && meta.start_time.is_some()
                    && meta.start_time == state.active_live_start_time;

                state.meta = meta.clone();
                ctx.hub.set_room_info(meta.clone(), false);

                if !same_live && meta.live_status == 1 {
                    state.active_live_start_time = meta.start_time;
                    state.normalizer.reset_session();
                    let _ = raw_tx.send(meta.to_raw_event(now_ms));
                } else {
                    if !same_live {
                        state.active_live_start_time = None;
                    }
                    let _ = raw_tx.send(reconnected_event(
                        state.normalizer.next_seq(),
                        now_ms,
                        &meta,
                    ));
                }
            }
        }

        let state_for_blocking = session_state
            .take()
            .expect("session_state initialized above");
        let (buvid, cancel, hub, recorder, tx) = (
            cached_buvid3.clone(),
            task_cancel.clone(),
            ctx.hub.clone(),
            ctx.recorder.clone(),
            raw_tx.clone(),
        );
        let session_outcome = tokio::task::spawn_blocking(move || {
            run_blocking_ws_session(
                state_for_blocking,
                &effective_cookie,
                &buvid,
                &cancel,
                &hub,
                &recorder,
                &tx,
            )
        })
        .await;

        match session_outcome {
            Ok((outcome, returned_state)) => {
                session_state = Some(returned_state);
                if task_cancel.is_cancelled() {
                    break;
                }
                let was_connected = match outcome {
                    Ok(was_connected) => {
                        log::info!("Bilibili WS stream ended for room {}", meta.room_id);
                        was_connected
                    }
                    Err((err_msg, was_connected)) => {
                        log::warn!("Bilibili WS error for room {}: {}", meta.room_id, err_msg);
                        was_connected
                    }
                };
                if was_connected {
                    attempt = 0;
                }
            }
            Err(join_err) => {
                log::error!("Collector blocking task join error: {}", join_err);
                if task_cancel.is_cancelled() {
                    break;
                }
                session_state = Some(CollectorSessionState::new(
                    meta.clone(),
                    ctx.avatar_cache_size,
                ));
            }
        }

        let live_now = ctx.hub.room_state().is_live;
        ctx.hub.update_room_state(live_now, false, None, None);

        let wait_secs = backoff_delay_secs(attempt);
        log::info!(
            "Reconnecting to room {} in {}s (attempt {})",
            meta.room_id,
            wait_secs,
            attempt + 1
        );
        attempt = attempt.saturating_add(1);

        tokio::select! {
            _ = task_cancel.cancelled() => break,
            _ = tokio::time::sleep(Duration::from_secs(wait_secs)) => {}
        }
    }

    log::info!("🛑 Collector stopped for room {}", input_room_id);
}

fn run_blocking_ws_session(
    mut state: CollectorSessionState,
    cookie_str: &str,
    buvid3: &str,
    cancel: &CancellationToken,
    hub: &Arc<StateHub>,
    recorder: &Arc<Recorder>,
    raw_tx: &broadcast::Sender<RawBiliEvent>,
) -> (
    std::result::Result<bool, (String, bool)>,
    CollectorSessionState,
) {
    let mut session = match LiveWsSession::connect_with_cancel(
        state.meta.room_id,
        cookie_str,
        buvid3,
        Duration::from_millis(250),
        || cancel.is_cancelled(),
    ) {
        Ok(Some(s)) => s,
        Ok(None) => return (Ok(false), state),
        Err(e) => return (Err((e, false)), state),
    };

    hub.set_room_info(state.meta.clone(), true);
    log::info!(
        "🟢 Connected to Bilibili live room {}({}) live={} seq={} buvid={}",
        state.meta.room_id,
        state.meta.uname,
        state.meta.is_live(),
        state.normalizer.current_seq(),
        session.has_buvid()
    );

    let mut jsons = Vec::new();
    while !cancel.is_cancelled() {
        match session.poll_next(&mut jsons) {
            Ok(LiveWsPoll::Packets) => {
                let record_raw_enabled = recorder.is_record_raw_enabled();
                for val in &jsons {
                    let enriched_for_raw = if record_raw_enabled {
                        let enriched = enrich_raw_json_with_pb_decoded(val);
                        if let Err(e) = recorder.record_raw_value(enriched.clone()) {
                            log::error!("Raw packet capture write failed: {}", e);
                        }
                        Some(enriched)
                    } else {
                        None
                    };

                    let now_ms = now_unix_ms();
                    let update = apply_room_meta_cmd(&mut state.meta, val, now_ms);
                    if !matches!(update, RoomMetaUpdate::None) {
                        let live_started = matches!(update, RoomMetaUpdate::LiveStarted { .. });
                        match update {
                            RoomMetaUpdate::LiveStarted { start_time } => {
                                state.active_live_start_time = Some(start_time);
                                state.normalizer.reset_session();
                            }
                            RoomMetaUpdate::LiveStopped => state.active_live_start_time = None,
                            RoomMetaUpdate::InfoChanged | RoomMetaUpdate::None => {}
                        }
                        hub.set_room_info(state.meta.clone(), true);
                        if live_started {
                            let _ = raw_tx.send(state.meta.to_raw_event(now_ms));
                        }
                    }

                    let cmd = val.get("cmd").and_then(|c| c.as_str()).unwrap_or("");
                    let events = state.normalizer.process_payload(
                        cmd,
                        val,
                        state.meta.room_id,
                        &state.meta.uname,
                    );
                    for mut ev in events {
                        ev.timestamp = sanitize_live_timestamp(ev.timestamp, now_ms);
                        if ev.kind == "live" && ev.start_time.is_none() {
                            ev.start_time = state.meta.start_time;
                        }
                        normalize_current_room_guard_level(
                            cmd,
                            val,
                            enriched_for_raw.as_ref(),
                            state.meta.room_id,
                            state.meta.uid,
                            &mut ev,
                        );
                        let _ = raw_tx.send(ev);
                    }
                }
            }
            Ok(LiveWsPoll::Timeout) => continue,
            Ok(LiveWsPoll::Closed) => return (Ok(true), state),
            Err(e) => return (Err((e, true)), state),
        }
    }

    session.close();
    (Ok(true), state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_backoff_delay_secs() {
        assert_eq!(backoff_delay_secs(0), 1);
        assert_eq!(backoff_delay_secs(1), 2);
        assert_eq!(backoff_delay_secs(5), 32);
        assert_eq!(backoff_delay_secs(6), 60);
        assert_eq!(backoff_delay_secs(40), 60);
    }

    #[test]
    fn test_normalizer_reexport_and_interact_word_v2_timestamp() {
        let mut norm = CollectorNormalizer::new(64);
        let payload = json!({
            "cmd": "INTERACT_WORD_V2",
            "data": {
                "pb": "CKC/+fEDEhjoh7TmlazkvKDlpYfmipfljovnjos0ODYiAgMBKAEwpq+9DjjUspPYBkDKpafcoDRKMwjal4D27cOaBhAEGgnlsI/mnpXpsrggjq3yAiiOrfICMI6t8gI4jq3yAkABYKavvQ5oE2IAeLrdiqSs7rT1GJoBALIB4QEIoL/58QMSZgoY6Ie05pWs5Lyg5aWH5oqX5Y6L546LNDg2EkpodHRwczovL2kxLmhkc2xiLmNvbS9iZnMvZmFjZS80YWNmZTM1OTcxYzYxOGY0MzVkZjAxOTRmYjM2ZGQzMjJiYWZhMmY1LmpwZxprCgnlsI/mnpXpsrgQBBiOrfICII6t8gIojq3yAjCOrfICOKicSEgBUNqXgPbtw5oGYBN6CSM1NzYyQTc5OYIBCSM1NzYyQTc5OYoBCSM1NzYyQTc5OZIBByNGRkZGRkaaAQkjNTc2MkE3RTYiAggfMgC6AXYKSmh0dHBzOi8vaTAuaGRzbGIuY29tL2Jmcy9saXZlL2EwNGEwYmVmZGJiMWVjNThjYjFmMDBiZGIzMDA2NzIwMWVhN2I2MTUucG5nEibov5HmnJ/mipXlloLov4fvvIzlpJrlpJrkuI5UQeS6kuWKqOWQpxgCwgEA"
            }
        });
        let out = norm.process_payload("INTERACT_WORD_V2", &payload, 21465419, "主播A");
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].kind, "enter");
        assert_eq!(out[0].uname, "致敬传奇抗压王486");
        assert_eq!(out[0].timestamp, 1_795_479_891_337);
    }

    #[test]
    fn test_normalize_current_room_guard_level_extracts_danmu_and_strips_cross_room_medals() {
        let mut norm = CollectorNormalizer::new(64);
        let (room_id, anchor_uid) = (21465419u64, 10001u64);

        let cases = [
            // 1. DANMU_MSG with current-room Captain (`info[7] == 3`)
            (
                "DANMU_MSG",
                json!({
                    "cmd": "DANMU_MSG",
                    "info": [
                        [0, 1, 25, 16777215, 1730000000000u64, 0, 0, "", 0, 0, 0, "", 0, "{}", "{}", {}],
                        "舰长打卡",
                        [12345, "本房舰长", 0, 0, 0, 10000, 1, ""],
                        [24, "本房牌", "主播A", room_id, 0, "", 0, 0, 0, 0, 3, 1, anchor_uid],
                        [10, 0, 0, 0, 0], [], 0, 3
                    ]
                }),
                Some(3),
            ),
            // 2. DANMU_MSG wearing ANOTHER room's Governor medal with `info[7] == 0`
            (
                "DANMU_MSG",
                json!({
                    "cmd": "DANMU_MSG",
                    "info": [
                        [0, 1, 25, 16777215, 1730000000001u64, 0, 0, "", 0, 0, 0, "", 0, "{}", "{}", {
                            "user": {
                                "guard": { "level": 0 },
                                "medal": { "name": "别家牌", "level": 35, "ruid": 99999, "guard_level": 1 }
                            }
                        }],
                        "路过看看",
                        [23456, "外房总督", 0, 0, 0, 10000, 1, ""],
                        [35, "别家牌", "主播B", 88888888, 0, "", 0, 0, 0, 0, 1, 1, 99999],
                        [10, 0, 0, 0, 0], [], 0, 0
                    ]
                }),
                None,
            ),
            // 3. SUPER_CHAT_MESSAGE wearing cross-room Admiral medal must NOT leak
            (
                "SUPER_CHAT_MESSAGE",
                json!({
                    "cmd": "SUPER_CHAT_MESSAGE",
                    "data": {
                        "uid": 34567, "price": 30, "message": "路过投喂",
                        "user_info": { "uname": "外房提督", "guard_level": 0 },
                        "medal_info": { "medal_name": "别家牌", "medal_level": 28, "anchor_roomid": 88888888, "target_id": 99999, "guard_level": 2 },
                        "uinfo": {
                            "uid": 34567, "guard": { "level": 0 },
                            "medal": { "name": "别家牌", "level": 28, "ruid": 99999, "guard_level": 2 }
                        }
                    }
                }),
                None,
            ),
            // 4. SUPER_CHAT_MESSAGE with current-room Governor (`user_info.guard_level == 1`)
            (
                "SUPER_CHAT_MESSAGE",
                json!({
                    "cmd": "SUPER_CHAT_MESSAGE",
                    "data": {
                        "uid": 45678, "price": 100, "message": "本房总督支持",
                        "user_info": { "uname": "本房总督", "guard_level": 1 }
                    }
                }),
                Some(1),
            ),
            // 5. SEND_GIFT wearing cross-room Captain medal must NOT leak when `data.guard_level == 0`
            (
                "SEND_GIFT",
                json!({
                    "cmd": "SEND_GIFT",
                    "data": {
                        "uid": 56789, "uname": "外房舰长", "giftName": "小花花",
                        "num": 1, "price": 100, "coin_type": "gold", "guard_level": 0,
                        "medal_info": { "medal_name": "别家牌", "medal_level": 21, "anchor_roomid": 88888888, "target_id": 99999, "guard_level": 3 },
                        "sender_uinfo": {
                            "uid": 56789, "guard": { "level": 0 },
                            "medal": { "name": "别家牌", "level": 21, "ruid": 99999, "guard_level": 3 }
                        }
                    }
                }),
                None,
            ),
        ];

        for (idx, (cmd, payload, expected)) in cases.into_iter().enumerate() {
            let mut evs = norm.process_payload(cmd, &payload, room_id, "主播A");
            assert_eq!(evs.len(), 1, "case {idx}");
            normalize_current_room_guard_level(
                cmd,
                &payload,
                None,
                room_id,
                anchor_uid,
                &mut evs[0],
            );
            assert_eq!(evs[0].guard_level, expected, "case {idx}");
        }
    }
}
