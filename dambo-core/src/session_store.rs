//! Dambo live-session event store built on top of [`pekv::StreamStore`].
//!
//! All per-session `.redb` lifecycle, `redb-simple-cache` `WriteBack` coalescing,
//! periodic checkpoint flushing, reverse B-Tree pagination, deduplicated actor counting,
//! B-Tree key histograms, and ordered `StreamFrame` broadcasting are delegated to `pekv::stream`.

use crate::db::KEY_SESSION_REGISTRY;
use crate::model::{MedalColors, RawBiliEvent, RelationTail, SessionSummary, now_unix_ms};
use anyhow::{Result, anyhow};
use chrono::{Local, TimeZone};
use pekv::redb::Database;
use pekv::{
    AppendEventInput, ArchivedPartitionSession, PartitionSessionInfo, PatchIndexedTarget,
    StreamEvent, StreamIndexSpec, StreamQuery, StreamStore, StreamStoreConfig,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

pub const DEFAULT_FETCH_LIMIT: usize = pekv::DEFAULT_STREAM_FETCH_LIMIT;
const LIVE_START_DEDUP_SECS: u64 = 60;
/// Going offline and back online within this window continues the same live session.
pub const LIVE_RECONNECT_GRACE_SECS: u64 = 30 * 60;
const SPARKLINE_BUCKET_COUNT: usize = 24;
const INDEX_GIFTS: &str = "gifts";
const INDEX_ENTERS: &str = "enters";

pub fn room_partition(room_id: u64) -> String {
    format!("room_{room_id}")
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionEventRecord {
    pub id: u64,
    pub session_id: u64,
    pub event: RawBiliEvent,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct GiftLogRecord {
    pub id: u64,
    pub room_id: u64,
    pub session_id: u64,
    pub kind: String,
    pub uid: u64,
    pub uname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    pub gift_name: String,
    pub content: String,
    pub num: u32,
    /// Total price in milli-CNY (`1000 = ¥1.00`).
    pub total_price: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guard_level: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_admin: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_level: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_room_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_colors: Option<MedalColors>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_combo_id: Option<String>,
    pub is_read: bool,
    pub ts: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct UpsertGiftInput {
    pub room_id: u64,
    pub session_id: Option<u64>,
    pub id: Option<u64>,
    pub ts: Option<u64>,
    pub kind: Option<String>,
    pub uid: Option<u64>,
    pub uname: Option<String>,
    pub face: Option<String>,
    pub gift_name: Option<String>,
    pub content: Option<String>,
    pub num: Option<u32>,
    pub total_price: Option<u64>,
    pub guard_level: Option<u8>,
    pub batch_combo_id: Option<String>,
    pub is_read: Option<bool>,
    pub replace: Option<bool>,
}

#[derive(Clone, Debug, Default)]
pub struct FetchBeforeQuery {
    pub room_id: u64,
    pub session_id: Option<u64>,
    pub kind: Option<String>,
    pub before_ts: Option<u64>,
    pub before_id: Option<u64>,
    pub limit: usize,
    pub min_price_milli: u64,
    pub show_free_gift: bool,
    pub include_summary: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct UserSpendSummary {
    pub uid: u64,
    pub uname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    pub total_price: u64,
    pub count: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct GiftSessionSummary {
    pub total_price: u64,
    pub total_count: u64,
    pub unique_uids: usize,
    pub paid_unique_uids: usize,
    pub total_enter_users: u64,
    pub gift_total: u64,
    pub gift_count: u64,
    pub guard_total: u64,
    pub guard_count: u64,
    pub guard_governor_count: u64,
    pub guard_admiral_count: u64,
    pub guard_captain_count: u64,
    pub sc_total: u64,
    pub sc_count: u64,
    pub users: Vec<UserSpendSummary>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FetchBeforeResponse {
    pub room_id: u64,
    pub session_id: u64,
    pub items: Vec<GiftLogRecord>,
    pub has_more: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_before_ts: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_before_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<GiftSessionSummary>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct EnterLogRecord {
    pub id: u64,
    pub room_id: u64,
    pub session_id: u64,
    pub uid: u64,
    pub uname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guard_level: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_admin: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_level: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_room_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_colors: Option<MedalColors>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contribution: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relation_tail: Option<RelationTail>,
    pub ts: u64,
}

#[derive(Clone, Debug, Default)]
pub struct FetchEventsBeforeQuery {
    pub room_id: u64,
    pub session_id: Option<u64>,
    pub kinds: Vec<String>,
    pub uid: Option<u64>,
    pub before_ts: Option<u64>,
    pub before_id: Option<u64>,
    pub limit: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FetchEventsBeforeResponse {
    pub room_id: u64,
    pub session_id: u64,
    pub started_at: u64,
    pub items: Vec<SessionEventRecord>,
    pub has_more: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_before_ts: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_before_id: Option<u64>,
}

#[derive(Clone, Debug, Default)]
pub struct FetchEntersBeforeQuery {
    pub room_id: u64,
    pub session_id: Option<u64>,
    pub before_ts: Option<u64>,
    pub before_id: Option<u64>,
    pub limit: usize,
    pub include_buckets: bool,
    pub window_ms: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FetchEntersBeforeResponse {
    pub room_id: u64,
    pub session_id: u64,
    pub started_at: u64,
    pub total_enters: u64,
    pub items: Vec<EnterLogRecord>,
    pub has_more: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_before_ts: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_before_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub buckets: Option<Vec<u32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bucket_total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bucket_span_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RoomSessionInfo {
    pub room_id: u64,
    pub session_id: u64,
    pub started_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live_start_time: Option<u64>,
    pub archived: Vec<ArchivedPartitionSession>,
}

impl RoomSessionInfo {
    fn from_partition(room_id: u64, info: PartitionSessionInfo) -> Self {
        Self {
            room_id,
            session_id: info.session_id,
            started_at: info.started_at,
            live_start_time: info.marker,
            archived: info.archived,
        }
    }
}

#[derive(Clone, Debug, Default)]
struct RoomPathMeta {
    anchor_uid: u64,
    room_name: String,
}

fn sanitize_room_filename(raw: &str, fallback_room_id: u64) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .take(48)
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        format!("room_{fallback_room_id}")
    } else {
        trimmed.to_string()
    }
}

fn build_session_rel_path(
    partition: &str,
    session_id_ms: u64,
    meta_map: &RwLock<HashMap<u64, RoomPathMeta>>,
) -> PathBuf {
    let room_id = partition
        .strip_prefix("room_")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let (anchor_id, room_name) = meta_map
        .read()
        .ok()
        .and_then(|g| g.get(&room_id).cloned())
        .map(|m| {
            let aid = if m.anchor_uid > 0 {
                m.anchor_uid
            } else {
                room_id
            };
            (aid, m.room_name)
        })
        .unwrap_or((room_id, String::new()));

    let dt = Local
        .timestamp_millis_opt(i64::try_from(session_id_ms).unwrap_or(0))
        .single()
        .unwrap_or_else(Local::now);
    let yymm = dt.format("%y%m").to_string();
    let hhmm = dt.format("%H%M").to_string();
    let safe_name = sanitize_room_filename(&room_name, room_id);
    PathBuf::from(anchor_id.to_string())
        .join(yymm)
        .join(format!("{hhmm}_{safe_name}.redb"))
}

#[derive(Clone, Copy, Debug, Default)]
struct RoomLiveState {
    session_id: u64,
    accepted_start_sec: Option<u64>,
    ended_at_sec: Option<u64>,
    last_live_seen_sec: Option<u64>,
}

pub struct SessionEventStore {
    inner: Arc<StreamStore>,
    room_meta: Arc<RwLock<HashMap<u64, RoomPathMeta>>>,
    live_state: Arc<RwLock<HashMap<u64, RoomLiveState>>>,
}

pub fn normalize_gift_kind(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "gift" => Some("gift"),
        "guard" => Some("guard"),
        "superchat" | "super_chat" | "sc" => Some("superchat"),
        _ => None,
    }
}

fn guard_name_for_level(level: Option<u8>) -> &'static str {
    match level.unwrap_or(3) {
        1 => "总督",
        2 => "提督",
        _ => "舰长",
    }
}

fn strip_gift_count_suffix(content: &str) -> String {
    if let Some((name, suf)) = content.rsplit_once(" x")
        && !suf.is_empty()
        && suf.chars().all(|c| c.is_ascii_digit())
    {
        return name.trim().to_string();
    }
    content.trim().to_string()
}

pub fn gift_matches_filter(
    rec: &GiftLogRecord,
    kind_filter: Option<&str>,
    min_price_milli: u64,
    show_free_gift: bool,
) -> bool {
    if let Some(kf) = kind_filter
        && rec.kind != kf
    {
        return false;
    }
    if rec.kind == "gift" && rec.total_price == 0 {
        return show_free_gift && min_price_milli == 0;
    }
    rec.total_price >= min_price_milli
}

fn stream_event_to_gift(ev: StreamEvent) -> Option<GiftLogRecord> {
    let mut rec: GiftLogRecord = serde_json::from_value(ev.payload).ok()?;
    rec.id = ev.id;
    rec.session_id = ev.session_id;
    rec.ts = ev.ts;
    Some(rec)
}

fn stream_event_to_enter(ev: StreamEvent) -> Option<EnterLogRecord> {
    let mut rec: EnterLogRecord = serde_json::from_value(ev.payload).ok()?;
    rec.id = ev.id;
    rec.session_id = ev.session_id;
    rec.ts = ev.ts;
    Some(rec)
}

fn merge_gift_stream_event(existing: &mut StreamEvent, incoming: StreamEvent, replace: bool) {
    let Ok(mut old_rec) = serde_json::from_value::<GiftLogRecord>(existing.payload.clone()) else {
        existing.ts = existing.ts.max(incoming.ts);
        existing.payload = incoming.payload;
        return;
    };
    let Ok(new_rec) = serde_json::from_value::<GiftLogRecord>(incoming.payload) else {
        return;
    };
    if replace {
        old_rec.num = new_rec.num.max(1);
        old_rec.total_price = new_rec.total_price;
    } else {
        old_rec.num = old_rec.num.saturating_add(new_rec.num.max(1));
        old_rec.total_price = old_rec.total_price.saturating_add(new_rec.total_price);
    }
    old_rec.ts = existing.ts.max(incoming.ts);
    if !new_rec.uname.is_empty() {
        old_rec.uname = new_rec.uname;
    }
    if old_rec.face.is_none() && new_rec.face.is_some() {
        old_rec.face = new_rec.face;
    }
    if !new_rec.gift_name.is_empty() {
        old_rec.gift_name = new_rec.gift_name;
    }
    old_rec.content = format!("{} x{}", old_rec.gift_name, old_rec.num);
    existing.ts = old_rec.ts;
    if let Ok(val) = serde_json::to_value(&old_rec) {
        existing.payload = val;
    }
}

impl SessionEventStore {
    pub fn new(meta_db: Arc<Database>, sessions_dir: PathBuf) -> Result<Self> {
        let room_meta: Arc<RwLock<HashMap<u64, RoomPathMeta>>> =
            Arc::new(RwLock::new(HashMap::new()));
        let resolver_meta = Arc::clone(&room_meta);
        let cfg = StreamStoreConfig {
            meta_registry_key: KEY_SESSION_REGISTRY.to_string(),
            indexes: vec![
                StreamIndexSpec {
                    name: INDEX_GIFTS,
                    table_name: "idx_gifts",
                    dedup_table_name: Some("dedup_gifts"),
                    actors_table_name: None,
                    kinds: vec![
                        "gift".into(),
                        "guard".into(),
                        "superchat".into(),
                        "super_chat".into(),
                        "sc".into(),
                    ],
                },
                StreamIndexSpec {
                    name: INDEX_ENTERS,
                    table_name: "idx_enters",
                    dedup_table_name: None,
                    actors_table_name: Some("actors_enters"),
                    kinds: vec!["enter".into(), "guard_enter".into()],
                },
            ],
            path_resolver: Some(Arc::new(move |partition, session_id| {
                build_session_rel_path(partition, session_id, &resolver_meta)
            })),
            ..StreamStoreConfig::default()
        };
        let inner = StreamStore::new(meta_db, sessions_dir, cfg)?;
        Ok(Self {
            inner: Arc::new(inner),
            room_meta,
            live_state: Arc::new(RwLock::new(HashMap::new())),
        })
    }

    /// Update cached anchor UID & room display name used when naming new session `.redb` files
    /// (`<anchor_id>/<yymm>/<hhmm>_<room_name>.redb`).
    pub fn update_room_meta(&self, room_id: u64, anchor_uid: u64, room_name: &str) {
        if room_id == 0 {
            return;
        }
        if let Ok(mut g) = self.room_meta.write() {
            let entry = g.entry(room_id).or_default();
            if anchor_uid > 0 {
                entry.anchor_uid = anchor_uid;
            }
            let trimmed = room_name.trim();
            if !trimmed.is_empty() {
                entry.room_name = trimmed.to_string();
            }
        }
    }

    pub fn stream_store(&self) -> &Arc<StreamStore> {
        &self.inner
    }

    pub fn session_file_path(&self, room_id: u64, session_id: u64) -> PathBuf {
        self.inner
            .session_file_path(&room_partition(room_id), session_id)
            .unwrap_or_default()
    }

    pub fn current_session(&self, room_id: u64) -> Result<RoomSessionInfo> {
        let info = self.inner.current_session(&room_partition(room_id))?;
        Ok(RoomSessionInfo::from_partition(room_id, info))
    }

    pub fn new_session(&self, room_id: u64) -> Result<RoomSessionInfo> {
        let info = self
            .inner
            .new_session(&room_partition(room_id), "new", None)?;
        if let Ok(mut g) = self.live_state.write() {
            g.remove(&room_id);
        }
        Ok(RoomSessionInfo::from_partition(room_id, info))
    }

    pub fn clear_session(&self, room_id: u64) -> Result<RoomSessionInfo> {
        let info = self.inner.clear_session(&room_partition(room_id))?;
        if let Ok(mut g) = self.live_state.write() {
            g.remove(&room_id);
        }
        Ok(RoomSessionInfo::from_partition(room_id, info))
    }

    pub fn on_live_ended(&self, room_id: u64, ended_at_sec: u64) {
        if room_id == 0 || ended_at_sec == 0 {
            return;
        }
        let Ok(cur) = self.current_session(room_id) else {
            return;
        };
        if cur.live_start_time.is_none() {
            return;
        }
        if let Ok(mut g) = self.live_state.write() {
            let st = g.entry(room_id).or_default();
            if st.session_id != cur.session_id {
                *st = RoomLiveState {
                    session_id: cur.session_id,
                    accepted_start_sec: cur.live_start_time,
                    ended_at_sec: Some(ended_at_sec),
                    last_live_seen_sec: Some(ended_at_sec),
                };
            } else {
                st.ended_at_sec = Some(ended_at_sec);
                st.last_live_seen_sec = Some(
                    st.last_live_seen_sec
                        .map_or(ended_at_sec, |prev| prev.max(ended_at_sec)),
                );
            }
        }
    }

    fn try_continue_live_session(&self, room_id: u64, live_start_sec: u64) -> bool {
        let Ok(cur) = self.current_session(room_id) else {
            return false;
        };
        let Some(marker) = cur.live_start_time else {
            return false;
        };
        let Ok(mut g) = self.live_state.write() else {
            return false;
        };
        let st = g.entry(room_id).or_insert(RoomLiveState {
            session_id: cur.session_id,
            accepted_start_sec: Some(marker),
            ended_at_sec: None,
            last_live_seen_sec: Some(marker),
        });
        if st.session_id != cur.session_id {
            *st = RoomLiveState {
                session_id: cur.session_id,
                accepted_start_sec: Some(marker),
                ended_at_sec: None,
                last_live_seen_sec: Some(marker),
            };
        }

        let now_sec = now_unix_ms() / 1000;
        let same_accepted = st
            .accepted_start_sec
            .is_some_and(|prev| live_start_sec.abs_diff(prev) <= LIVE_START_DEDUP_SECS);
        let within_offline_grace = st
            .ended_at_sec
            .is_some_and(|ended| live_start_sec.saturating_sub(ended) <= LIVE_RECONNECT_GRACE_SECS);
        let within_recent_live = st.ended_at_sec.is_none()
            && st.last_live_seen_sec.is_some_and(|seen| {
                live_start_sec.saturating_sub(seen) <= LIVE_RECONNECT_GRACE_SECS
            });

        if same_accepted || within_offline_grace || within_recent_live {
            if !same_accepted {
                st.accepted_start_sec = Some(live_start_sec);
            }
            st.ended_at_sec = None;
            st.last_live_seen_sec = Some(
                st.last_live_seen_sec
                    .map_or(live_start_sec.max(now_sec), |p| {
                        p.max(live_start_sec).max(now_sec)
                    }),
            );
            return true;
        }
        false
    }

    fn record_accepted_live_start(&self, room_id: u64, live_start_sec: u64) {
        if let Ok(cur) = self.current_session(room_id)
            && let Ok(mut g) = self.live_state.write()
        {
            g.insert(
                room_id,
                RoomLiveState {
                    session_id: cur.session_id,
                    accepted_start_sec: Some(live_start_sec),
                    ended_at_sec: None,
                    last_live_seen_sec: Some(live_start_sec),
                },
            );
        }
    }

    pub fn on_live_started(&self, room_id: u64, live_start_sec: u64) -> Result<bool> {
        if room_id == 0 {
            return Ok(false);
        }
        if live_start_sec > 0 && self.try_continue_live_session(room_id, live_start_sec) {
            return Ok(false);
        }
        let rotated = self.inner.sync_session_marker(
            &room_partition(room_id),
            live_start_sec,
            LIVE_START_DEDUP_SECS,
            "live",
            true,
        )?;
        if live_start_sec > 0 {
            self.record_accepted_live_start(room_id, live_start_sec);
        }
        Ok(rotated)
    }

    pub fn sync_live_start(&self, room_id: u64, live_start_sec: u64) -> Result<bool> {
        if room_id == 0 || live_start_sec == 0 {
            return Ok(false);
        }
        if self.try_continue_live_session(room_id, live_start_sec) {
            return Ok(false);
        }
        let rotated = self.inner.sync_session_marker(
            &room_partition(room_id),
            live_start_sec,
            LIVE_START_DEDUP_SECS,
            "live",
            false,
        )?;
        self.record_accepted_live_start(room_id, live_start_sec);
        Ok(rotated)
    }

    pub fn record_event(&self, ev: &RawBiliEvent) -> Result<Option<GiftLogRecord>> {
        self.record_event_with_meta(ev, None, None, None)
    }

    pub fn record_event_with_meta(
        &self,
        ev: &RawBiliEvent,
        contribution: Option<u64>,
        relation_tail: Option<RelationTail>,
        medal_colors: Option<MedalColors>,
    ) -> Result<Option<GiftLogRecord>> {
        if ev.room_id == 0 {
            return Ok(None);
        }
        let ts = if ev.timestamp > 0 {
            ev.timestamp
        } else {
            now_unix_ms()
        };
        let norm_gift = normalize_gift_kind(&ev.kind);
        let is_enter = matches!(ev.kind.as_str(), "enter" | "guard_enter");
        let indexed_payload = if let Some(gk) = norm_gift {
            let num = ev.num.unwrap_or(1).max(1);
            let gift_name = match gk {
                "guard" => guard_name_for_level(ev.guard_level).to_string(),
                "superchat" => "SC".to_string(),
                _ => {
                    let base = strip_gift_count_suffix(&ev.content);
                    if base.is_empty() {
                        "礼物".to_string()
                    } else {
                        base
                    }
                }
            };
            let rec = GiftLogRecord {
                id: 0,
                room_id: ev.room_id,
                session_id: 0,
                kind: gk.to_string(),
                uid: ev.uid,
                uname: ev.uname.clone(),
                face: ev.face.clone(),
                gift_name,
                content: ev.content.clone(),
                num,
                total_price: ev.price,
                guard_level: ev.guard_level,
                is_admin: ev.is_admin,
                medal_name: ev.medal_name.clone(),
                medal_level: ev.medal_level,
                medal_room_id: ev.medal_room_id,
                medal_colors,
                batch_combo_id: ev
                    .batch_combo_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string),
                is_read: false,
                ts,
            };
            Some(serde_json::to_value(rec)?)
        } else if is_enter {
            let rec = EnterLogRecord {
                id: 0,
                room_id: ev.room_id,
                session_id: 0,
                uid: ev.uid,
                uname: ev.uname.clone(),
                guard_level: ev.guard_level,
                is_admin: ev.is_admin,
                medal_name: ev.medal_name.clone(),
                medal_level: ev.medal_level,
                medal_room_id: ev.medal_room_id,
                medal_colors,
                contribution,
                relation_tail,
                ts,
            };
            Some(serde_json::to_value(rec)?)
        } else {
            None
        };

        let input = AppendEventInput {
            kind: norm_gift.unwrap_or(ev.kind.as_str()).to_string(),
            ts: Some(ts),
            actor_id: (ev.uid > 0).then_some(ev.uid),
            dedup_key: if norm_gift == Some("gift") {
                ev.batch_combo_id.clone()
            } else {
                None
            },
            payload: serde_json::to_value(ev)?,
            indexed_payload,
            broadcast: true,
        };
        let saved =
            self.inner
                .append_with_coalesce(&room_partition(ev.room_id), input, |old, inc| {
                    merge_gift_stream_event(old, inc, false);
                })?;
        Ok(if norm_gift.is_some() {
            stream_event_to_gift(saved)
        } else {
            None
        })
    }

    pub fn upsert_gift(&self, input: UpsertGiftInput) -> Result<GiftLogRecord> {
        if input.room_id == 0 {
            return Err(anyhow!("room_id must be > 0"));
        }
        let part = room_partition(input.room_id);
        // Case 1: In-place is_read toggle/patch by (ts, id) or fallback (ts, uid).
        if input.kind.is_none()
            && let (Some(ts), Some(is_read)) = (input.ts, input.is_read)
        {
            let updated = self.inner.patch_indexed(
                PatchIndexedTarget {
                    partition: &part,
                    session_id: input.session_id.filter(|&v| v > 0),
                    index_name: INDEX_GIFTS,
                    ts,
                    id: input.id,
                    actor_id: input.uid,
                },
                |ev| {
                    if let Some(obj) = ev.payload.as_object_mut() {
                        obj.insert("is_read".into(), json!(is_read));
                    }
                },
            )?;
            return stream_event_to_gift(updated)
                .ok_or_else(|| anyhow!("Failed to decode patched gift record"));
        }

        // Case 2: Full gift/guard/SC upsert.
        let norm_kind = input
            .kind
            .as_deref()
            .and_then(normalize_gift_kind)
            .ok_or_else(|| anyhow!("Invalid or missing kind (expected gift|guard|superchat)"))?;
        let ts = input.ts.filter(|&v| v > 0).unwrap_or_else(now_unix_ms);
        let num = input.num.unwrap_or(1).max(1);
        let gift_name = input
            .gift_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| match norm_kind {
                "guard" => guard_name_for_level(input.guard_level).to_string(),
                "superchat" => "SC".to_string(),
                _ => "礼物".to_string(),
            });
        let rec = GiftLogRecord {
            id: input.id.unwrap_or(0),
            room_id: input.room_id,
            session_id: input.session_id.unwrap_or(0),
            kind: norm_kind.to_string(),
            uid: input.uid.unwrap_or(0),
            uname: input.uname.unwrap_or_default(),
            face: input.face,
            gift_name,
            content: input.content.unwrap_or_default(),
            num,
            total_price: input.total_price.unwrap_or(0),
            guard_level: input.guard_level,
            batch_combo_id: input
                .batch_combo_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            is_read: input.is_read.unwrap_or(false),
            ts,
            ..Default::default()
        };
        let payload_val = serde_json::to_value(&rec)?;
        let replace = input.replace.unwrap_or(false);
        let saved = self.inner.append_with_coalesce(
            &part,
            AppendEventInput {
                kind: norm_kind.to_string(),
                ts: Some(ts),
                actor_id: (rec.uid > 0).then_some(rec.uid),
                dedup_key: if norm_kind == "gift" {
                    rec.batch_combo_id.clone()
                } else {
                    None
                },
                payload: payload_val.clone(),
                indexed_payload: Some(payload_val),
                broadcast: false,
            },
            |old, inc| merge_gift_stream_event(old, inc, replace),
        )?;
        stream_event_to_gift(saved).ok_or_else(|| anyhow!("Failed to decode upserted gift record"))
    }

    pub fn fetch_before(&self, q: FetchBeforeQuery) -> Result<FetchBeforeResponse> {
        if q.room_id == 0 {
            return Ok(FetchBeforeResponse {
                room_id: 0,
                session_id: 0,
                items: Vec::new(),
                has_more: false,
                next_before_ts: None,
                next_before_id: None,
                summary: q.include_summary.then(GiftSessionSummary::default),
            });
        }
        let part = room_partition(q.room_id);
        let kind_filter = q.kind.as_deref().and_then(normalize_gift_kind);
        let min_price = q.min_price_milli;
        let show_free = q.show_free_gift;

        let page = self.inner.fetch_before_with(
            StreamQuery {
                partition: part.clone(),
                session_id: q.session_id.filter(|&v| v > 0),
                index: Some(INDEX_GIFTS.into()),
                kinds: kind_filter.map(|k| vec![k.to_string()]).unwrap_or_default(),
                actor_id: None,
                before_ts: q.before_ts,
                before_id: q.before_id,
                limit: q.limit,
            },
            |ev| {
                stream_event_to_gift(ev.clone())
                    .is_some_and(|rec| gift_matches_filter(&rec, kind_filter, min_price, show_free))
            },
        )?;

        let items: Vec<GiftLogRecord> = page
            .items
            .into_iter()
            .filter_map(stream_event_to_gift)
            .collect();

        let summary = if q.include_summary {
            let mut s = GiftSessionSummary::default();
            let mut user_map: HashMap<u64, UserSpendSummary> = HashMap::new();
            self.inner
                .scan_index(&part, Some(page.session_id), Some(INDEX_GIFTS), |ev| {
                    let Some(rec) = stream_event_to_gift(ev) else {
                        return;
                    };
                    if !gift_matches_filter(&rec, None, min_price, show_free) {
                        return;
                    }
                    s.total_price = s.total_price.saturating_add(rec.total_price);
                    s.total_count = s.total_count.saturating_add(1);
                    match rec.kind.as_str() {
                        "guard" => {
                            s.guard_total = s.guard_total.saturating_add(rec.total_price);
                            let n = u64::from(rec.num.max(1));
                            s.guard_count = s.guard_count.saturating_add(n);
                            match rec.guard_level.unwrap_or(3) {
                                1 => {
                                    s.guard_governor_count =
                                        s.guard_governor_count.saturating_add(n)
                                }
                                2 => {
                                    s.guard_admiral_count = s.guard_admiral_count.saturating_add(n)
                                }
                                _ => {
                                    s.guard_captain_count = s.guard_captain_count.saturating_add(n)
                                }
                            }
                        }
                        "superchat" => {
                            s.sc_total = s.sc_total.saturating_add(rec.total_price);
                            s.sc_count = s.sc_count.saturating_add(1);
                        }
                        _ => {
                            s.gift_total = s.gift_total.saturating_add(rec.total_price);
                            s.gift_count = s.gift_count.saturating_add(1);
                        }
                    }
                    let u = user_map.entry(rec.uid).or_insert_with(|| UserSpendSummary {
                        uid: rec.uid,
                        uname: rec.uname.clone(),
                        face: rec.face.clone(),
                        total_price: 0,
                        count: 0,
                    });
                    if !rec.uname.is_empty() {
                        u.uname.clone_from(&rec.uname);
                    }
                    if u.face.is_none() && rec.face.is_some() {
                        u.face.clone_from(&rec.face);
                    }
                    u.total_price = u.total_price.saturating_add(rec.total_price);
                    u.count = u.count.saturating_add(1);
                })?;
            s.total_enter_users =
                self.inner
                    .unique_actor_count(&part, Some(page.session_id), INDEX_ENTERS)?;
            let mut users: Vec<UserSpendSummary> = user_map.into_values().collect();
            s.paid_unique_uids = users.iter().filter(|u| u.total_price > 0).count();
            s.unique_uids = users.len();
            users.sort_by(|a, b| {
                b.total_price
                    .cmp(&a.total_price)
                    .then_with(|| b.count.cmp(&a.count))
                    .then_with(|| a.uid.cmp(&b.uid))
            });
            s.users = users;
            Some(s)
        } else {
            None
        };

        Ok(FetchBeforeResponse {
            room_id: q.room_id,
            session_id: page.session_id,
            items,
            has_more: page.has_more,
            next_before_ts: page.next_before_ts,
            next_before_id: page.next_before_id,
            summary,
        })
    }

    pub fn fetch_events_before(
        &self,
        q: FetchEventsBeforeQuery,
    ) -> Result<FetchEventsBeforeResponse> {
        if q.room_id == 0 {
            return Ok(FetchEventsBeforeResponse {
                room_id: 0,
                session_id: 0,
                started_at: 0,
                items: Vec::new(),
                has_more: false,
                next_before_ts: None,
                next_before_id: None,
            });
        }
        let page = self.inner.fetch_before(StreamQuery {
            partition: room_partition(q.room_id),
            session_id: q.session_id.filter(|&v| v > 0),
            index: None,
            kinds: q.kinds,
            actor_id: q.uid.filter(|&u| u > 0),
            before_ts: q.before_ts,
            before_id: q.before_id,
            limit: q.limit,
        })?;
        let items = page
            .items
            .into_iter()
            .filter_map(|ev| {
                let raw: RawBiliEvent = serde_json::from_value(ev.payload).ok()?;
                Some(SessionEventRecord {
                    id: ev.id,
                    session_id: ev.session_id,
                    event: raw,
                })
            })
            .collect();
        Ok(FetchEventsBeforeResponse {
            room_id: q.room_id,
            session_id: page.session_id,
            started_at: page.started_at,
            items,
            has_more: page.has_more,
            next_before_ts: page.next_before_ts,
            next_before_id: page.next_before_id,
        })
    }

    pub fn read_current_session_events(
        &self,
        room_id: u64,
        max_non_paid: usize,
    ) -> Option<(SessionSummary, Vec<RawBiliEvent>)> {
        if room_id == 0 {
            return None;
        }
        let mut summary = SessionSummary::default();
        let mut paid = Vec::new();
        let mut tail = std::collections::VecDeque::with_capacity(max_non_paid.min(2048));
        let mut any = false;
        self.inner
            .scan_index(&room_partition(room_id), None, None, |stream_ev| {
                let Ok(ev) = serde_json::from_value::<RawBiliEvent>(stream_ev.payload) else {
                    return;
                };
                if matches!(ev.kind.as_str(), "room_info" | "session_end") {
                    return;
                }
                any = true;
                crate::recorder::accumulate_session_summary(&mut summary, &ev.kind, ev.price);
                if matches!(
                    ev.kind.as_str(),
                    "superchat" | "super_chat" | "guard" | "gift"
                ) {
                    paid.push(ev);
                } else if max_non_paid > 0 {
                    if tail.len() >= max_non_paid {
                        tail.pop_front();
                    }
                    tail.push_back(ev);
                }
            })
            .ok()?;
        if !any {
            return None;
        }
        paid.extend(tail);
        paid.sort_by_key(|ev| (ev.timestamp, ev.seq));
        Some((summary, paid))
    }

    pub fn fetch_enters_before(
        &self,
        q: FetchEntersBeforeQuery,
    ) -> Result<FetchEntersBeforeResponse> {
        if q.room_id == 0 {
            return Ok(FetchEntersBeforeResponse {
                room_id: 0,
                session_id: 0,
                started_at: 0,
                total_enters: 0,
                items: Vec::new(),
                has_more: false,
                next_before_ts: None,
                next_before_id: None,
                buckets: q
                    .include_buckets
                    .then(|| vec![0u32; SPARKLINE_BUCKET_COUNT]),
                bucket_total: q.include_buckets.then_some(0),
                bucket_span_ms: q.include_buckets.then_some(q.window_ms.max(60_000)),
            });
        }
        let part = room_partition(q.room_id);
        let page = self.inner.fetch_before(StreamQuery {
            partition: part.clone(),
            session_id: q.session_id.filter(|&v| v > 0),
            index: Some(INDEX_ENTERS.into()),
            kinds: Vec::new(),
            actor_id: None,
            before_ts: q.before_ts,
            before_id: q.before_id,
            limit: q.limit,
        })?;
        let items = page
            .items
            .into_iter()
            .filter_map(stream_event_to_enter)
            .collect();
        let hist = self.inner.histogram_buckets(
            &part,
            Some(page.session_id),
            Some(INDEX_ENTERS),
            q.window_ms,
            SPARKLINE_BUCKET_COUNT,
        )?;
        Ok(FetchEntersBeforeResponse {
            room_id: q.room_id,
            session_id: page.session_id,
            started_at: page.started_at,
            total_enters: hist.total_entries,
            items,
            has_more: page.has_more,
            next_before_ts: page.next_before_ts,
            next_before_id: page.next_before_id,
            buckets: q.include_buckets.then_some(hist.buckets),
            bucket_total: q.include_buckets.then_some(hist.window_total),
            bucket_span_ms: q.include_buckets.then_some(hist.span_ms),
        })
    }

    pub fn spawn_checkpoint_task(&self, cancel: CancellationToken) -> JoinHandle<()> {
        self.inner.spawn_checkpoint_task(cancel)
    }

    pub fn flush_all(&self) {
        self.inner.flush_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_database;
    use crate::test_util::{TempDirGuard, sample_event};

    fn make_store() -> (TempDirGuard, SessionEventStore) {
        let dir = TempDirGuard::new("session_store");
        let meta_db = open_database(&dir.join("dambo.redb")).unwrap();
        let store = SessionEventStore::new(meta_db, dir.join("sessions")).unwrap();
        (dir, store)
    }

    #[test]
    fn records_all_events_coalesces_combos_and_paginates_reverse() {
        let (_dir, store) = make_store();

        let mut chat = sample_event(1, "chat", "hello world");
        chat.room_id = 1001;
        chat.timestamp = 1_700_000_001_000;
        assert!(store.record_event(&chat).unwrap().is_none());

        for (seq, uid) in [(11, 42), (12, 42), (13, 77), (14, 99)] {
            let mut ent = sample_event(seq, "enter", "进入了直播间");
            ent.room_id = 1001;
            ent.uid = uid;
            ent.timestamp = 1_700_000_001_000 + seq;
            assert!(store.record_event(&ent).unwrap().is_none());
        }

        let mut g1 = sample_event(2, "gift", "小花花 x1");
        g1.room_id = 1001;
        g1.uid = 42;
        g1.uname = "Alice".into();
        g1.price = 100;
        g1.num = Some(1);
        g1.batch_combo_id = Some("combo-abc".into());
        g1.timestamp = 1_700_000_002_000;
        let saved1 = store.record_event(&g1).unwrap().unwrap();
        assert_eq!(saved1.num, 1);
        assert_eq!(saved1.total_price, 100);

        let mut g2 = g1.clone();
        g2.seq = 3;
        g2.price = 200;
        g2.num = Some(2);
        g2.timestamp = 1_700_000_003_000;
        let saved2 = store.record_event(&g2).unwrap().unwrap();
        assert_eq!(saved2.id, saved1.id);
        assert_eq!(saved2.num, 3);
        assert_eq!(saved2.total_price, 300);

        let mut free_g = sample_event(4, "gift", "辣条 x5");
        free_g.room_id = 1001;
        free_g.uid = 99;
        free_g.uname = "Bob".into();
        free_g.price = 0;
        free_g.num = Some(5);
        free_g.timestamp = 1_700_000_004_000;
        store.record_event(&free_g).unwrap();

        let mut sc = sample_event(5, "superchat", "加油！");
        sc.room_id = 1001;
        sc.uid = 77;
        sc.uname = "Carol".into();
        sc.price = 30_000;
        sc.timestamp = 1_700_000_005_000;
        let saved_sc = store.record_event(&sc).unwrap().unwrap();

        let mut guard = sample_event(6, "guard", "开通舰长");
        guard.room_id = 1001;
        guard.uid = 42;
        guard.uname = "Alice".into();
        guard.price = 138_000;
        guard.guard_level = Some(3);
        guard.timestamp = 1_700_000_006_000;
        store.record_event(&guard).unwrap();

        let patched = store
            .upsert_gift(UpsertGiftInput {
                room_id: 1001,
                id: Some(saved_sc.id),
                ts: Some(saved_sc.ts),
                is_read: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert!(patched.is_read);

        let page1 = store
            .fetch_before(FetchBeforeQuery {
                room_id: 1001,
                limit: 2,
                show_free_gift: false,
                include_summary: true,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(page1.items.len(), 2);
        assert!(page1.has_more);
        assert_eq!(page1.items[0].kind, "guard");
        assert_eq!(page1.items[1].kind, "superchat");
        assert!(page1.items[1].is_read);

        let sum = page1.summary.unwrap();
        assert_eq!(sum.total_price, 138_000 + 30_000 + 300);
        assert_eq!(sum.gift_total, 300);
        assert_eq!(sum.gift_count, 1);
        assert_eq!(sum.guard_total, 138_000);
        assert_eq!(sum.guard_captain_count, 1);
        assert_eq!(sum.sc_total, 30_000);
        assert_eq!(sum.sc_count, 1);
        assert_eq!(sum.unique_uids, 2);
        assert_eq!(sum.paid_unique_uids, 2);
        assert_eq!(sum.total_enter_users, 3);
        assert_eq!(sum.users[0].uid, 42);
        assert_eq!(sum.users[0].total_price, 138_300);

        let page2 = store
            .fetch_before(FetchBeforeQuery {
                room_id: 1001,
                before_ts: page1.next_before_ts,
                before_id: page1.next_before_id,
                limit: 2,
                show_free_gift: false,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(page2.items.len(), 1);
        assert!(!page2.has_more);
        assert_eq!(page2.items[0].kind, "gift");
        assert_eq!(page2.items[0].num, 3);
    }

    #[test]
    fn enters_pagination_buckets_and_live_start_rollover() {
        let (_dir, store) = make_store();
        let now = now_unix_ms();

        for i in 0..5u64 {
            let mut ent = sample_event(i + 1, "enter", "进入了直播间");
            ent.room_id = 3003;
            ent.uid = 100 + i;
            ent.uname = format!("User{i}");
            ent.timestamp = now - (5 - i) * 10_000;
            store.record_event(&ent).unwrap();
        }

        let p1 = store
            .fetch_enters_before(FetchEntersBeforeQuery {
                room_id: 3003,
                limit: 2,
                include_buckets: true,
                window_ms: 300_000,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(p1.total_enters, 5);
        assert_eq!(p1.items.len(), 2);
        assert!(p1.has_more);
        assert_eq!(p1.items[0].uid, 104);
        assert_eq!(p1.buckets.as_ref().unwrap().len(), SPARKLINE_BUCKET_COUNT);
        assert_eq!(p1.bucket_total, Some(5));

        let t1 = (now / 1000) + 120;
        assert!(store.on_live_started(3003, t1).unwrap());
        assert!(!store.on_live_started(3003, t1 + 10).unwrap());
        assert!(!store.sync_live_start(3003, t1 + 15).unwrap());

        // Short offline + back online within grace window stays in the same session.
        let s1 = store.current_session(3003).unwrap().session_id;
        store.on_live_ended(3003, t1 + 3600);
        let t_reconnect = t1 + 3600 + 600;
        assert!(!store.on_live_started(3003, t_reconnect).unwrap());
        assert!(!store.sync_live_start(3003, t_reconnect).unwrap());
        assert_eq!(store.current_session(3003).unwrap().session_id, s1);

        // Long offline beyond grace window rolls over to a new session.
        let t_end_long = t_reconnect + 3600;
        store.on_live_ended(3003, t_end_long);
        let t_next_stream = t_end_long + LIVE_RECONNECT_GRACE_SECS + 1;
        assert!(store.on_live_started(3003, t_next_stream).unwrap());
        assert_ne!(store.current_session(3003).unwrap().session_id, s1);

        let fresh = store
            .fetch_enters_before(FetchEntersBeforeQuery {
                room_id: 3003,
                limit: 50,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(fresh.total_enters, 0);

        let evs = store
            .fetch_events_before(FetchEventsBeforeQuery {
                room_id: 3003,
                session_id: Some(p1.session_id),
                kinds: vec!["enter".into()],
                uid: Some(102),
                limit: 10,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(evs.items.len(), 1);
        assert_eq!(evs.items[0].event.uid, 102);

        // Verify <anchor_id>/<yymm>/<hhmm>_<room_name>.redb directory hierarchy
        store.update_room_meta(4004, 88888, "星光/歌回:夜班");
        let s_named = store.current_session(4004).unwrap();
        let fpath = store.session_file_path(4004, s_named.session_id);
        let comps: Vec<String> = fpath
            .iter()
            .map(|c| c.to_string_lossy().into_owned())
            .collect();
        let n = comps.len();
        assert_eq!(comps[n - 3], "88888");
        assert_eq!(comps[n - 2].len(), 4);
        assert!(comps[n - 1].ends_with("_星光_歌回_夜班.redb"));
    }
}
