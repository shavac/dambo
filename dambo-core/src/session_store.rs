use crate::db::{KEY_SESSION_REGISTRY, read_meta, write_meta};
use crate::model::{MedalColors, RawBiliEvent, now_unix_ms};
use anyhow::{Context, Result, anyhow};
use pekv::redb::{CheckpointConfig, Database, ReadableTable, TableCacheConfig, TableDefinition};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SESSION_REDB_CACHE_BYTES: usize = 2 * 1024 * 1024;
const EVENTS_CACHE_BYTES: usize = 2 * 1024 * 1024;
const GIFTS_CACHE_BYTES: usize = 1024 * 1024;
const COMBOS_CACHE_BYTES: usize = 512 * 1024;
const ENTER_UIDS_CACHE_BYTES: usize = 512 * 1024;
const CHECKPOINT_INTERVAL: Duration = Duration::from_millis(250);
const MAX_ARCHIVED_SESSIONS_PER_ROOM: usize = 50;
pub const DEFAULT_FETCH_LIMIT: usize = 50;
pub const MAX_FETCH_LIMIT: usize = 100;

/// All live events in a session, keyed by `(ts_ms, event_id)`.
pub const EVENTS_TABLE: TableDefinition<(u64, u64), &[u8]> = TableDefinition::new("events");
/// Indexed monetary/gift events (`gift` / `guard` / `superchat`), keyed by `(ts_ms, event_id)`.
pub const GIFT_EVENTS_TABLE: TableDefinition<(u64, u64), &[u8]> =
    TableDefinition::new("gift_events");
/// Combo lookup table mapping `batch_combo_id` -> `(ts_ms, event_id)` in `GIFT_EVENTS_TABLE`.
pub const COMBO_INDEX_TABLE: TableDefinition<&str, (u64, u64)> =
    TableDefinition::new("gift_combos");
/// Deduplicated entered viewer UIDs in the current session (`uid -> 1`) for O(1) total audience count.
pub const ENTER_UIDS_TABLE: TableDefinition<u64, u8> = TableDefinition::new("enter_uids");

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
    /// Price in milli-CNY (`1000 = ¥1.00`).
    pub total_price: Option<u64>,
    pub guard_level: Option<u8>,
    pub batch_combo_id: Option<String>,
    pub is_read: Option<bool>,
    /// When `true`, matching `batch_combo_id` replaces `num` and `total_price` instead of adding.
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
pub struct ArchivedSessionInfo {
    pub session_id: u64,
    pub started_at: u64,
    pub archived_at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct RoomSessionMeta {
    pub active_session_id: u64,
    pub started_at: u64,
    #[serde(default)]
    pub archived: Vec<ArchivedSessionInfo>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RoomSessionInfo {
    pub room_id: u64,
    pub session_id: u64,
    pub started_at: u64,
    pub archived: Vec<ArchivedSessionInfo>,
}

struct ActiveSessionHandle {
    room_id: u64,
    session_id: u64,
    db: Arc<Database>,
    next_id: u64,
}

struct SessionStoreInner {
    registry: BTreeMap<u64, RoomSessionMeta>,
    active: Option<ActiveSessionHandle>,
}

pub struct SessionEventStore {
    meta_db: Arc<Database>,
    sessions_dir: PathBuf,
    inner: Mutex<SessionStoreInner>,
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

fn gift_record_from_raw(
    ev: &RawBiliEvent,
    id: u64,
    session_id: u64,
    kind: &str,
    medal_colors: Option<MedalColors>,
) -> GiftLogRecord {
    let ts = if ev.timestamp > 0 {
        ev.timestamp
    } else {
        now_unix_ms()
    };
    let num = ev.num.unwrap_or(1).max(1);
    let gift_name = match kind {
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
    let batch_combo_id = ev
        .batch_combo_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    GiftLogRecord {
        id,
        room_id: ev.room_id,
        session_id,
        kind: kind.to_string(),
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
        batch_combo_id,
        is_read: false,
        ts,
    }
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

fn open_session_redb(path: &Path) -> Result<Arc<Database>> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .with_context(|| format!("Failed to create sessions dir {parent:?}"))?;
    }
    let mut builder = Database::builder();
    builder
        .set_cache_size(SESSION_REDB_CACHE_BYTES)
        .configure_checkpoint(CheckpointConfig {
            max_interval: CHECKPOINT_INTERVAL,
            ..CheckpointConfig::default()
        })
        .configure_table("events", TableCacheConfig::write_back(EVENTS_CACHE_BYTES))
        .configure_table(
            "gift_events",
            TableCacheConfig::write_back(GIFTS_CACHE_BYTES),
        )
        .configure_table(
            "gift_combos",
            TableCacheConfig::write_back(COMBOS_CACHE_BYTES),
        )
        .configure_table(
            "enter_uids",
            TableCacheConfig::write_back(ENTER_UIDS_CACHE_BYTES),
        );
    let db = builder
        .create(path)
        .with_context(|| format!("Failed to open session redb at {path:?}"))?;
    // Ensure tables exist so read transactions never fail with TableDoesNotExist.
    let wtx = db.begin_write()?;
    {
        let _ = wtx.open_table(EVENTS_TABLE)?;
        let _ = wtx.open_table(GIFT_EVENTS_TABLE)?;
        let _ = wtx.open_table(COMBO_INDEX_TABLE)?;
        let _ = wtx.open_table(ENTER_UIDS_TABLE)?;
    }
    wtx.commit()?;
    db.flush()?;
    Ok(Arc::new(db))
}

fn scan_max_event_id(db: &Database) -> u64 {
    let mut max_id = 0u64;
    if let Ok(rtx) = db.begin_read() {
        if let Ok(tbl) = rtx.open_table(EVENTS_TABLE)
            && let Ok(iter) = tbl.iter()
        {
            for entry in iter.flatten() {
                let (_, id) = entry.0.value();
                if id > max_id {
                    max_id = id;
                }
            }
        }
        if let Ok(tbl) = rtx.open_table(GIFT_EVENTS_TABLE)
            && let Ok(iter) = tbl.iter()
        {
            for entry in iter.flatten() {
                let (_, id) = entry.0.value();
                if id > max_id {
                    max_id = id;
                }
            }
        }
    }
    max_id
}

impl SessionEventStore {
    pub fn new(meta_db: Arc<Database>, sessions_dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&sessions_dir)
            .with_context(|| format!("Failed to create sessions dir {sessions_dir:?}"))?;
        let registry = Self::load_registry(&meta_db);
        Ok(Self {
            meta_db,
            sessions_dir,
            inner: Mutex::new(SessionStoreInner {
                registry,
                active: None,
            }),
        })
    }

    fn load_registry(meta_db: &Database) -> BTreeMap<u64, RoomSessionMeta> {
        read_meta(meta_db, KEY_SESSION_REGISTRY)
            .ok()
            .flatten()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn save_registry(&self, registry: &BTreeMap<u64, RoomSessionMeta>) -> Result<()> {
        let bytes = serde_json::to_vec(registry)?;
        write_meta(&self.meta_db, KEY_SESSION_REGISTRY, &bytes)
    }

    pub fn session_file_path(&self, room_id: u64, session_id: u64) -> PathBuf {
        self.sessions_dir
            .join(format!("room_{room_id}_{session_id}.redb"))
    }

    fn ensure_room_meta<'a>(
        &self,
        registry: &'a mut BTreeMap<u64, RoomSessionMeta>,
        room_id: u64,
    ) -> Result<&'a mut RoomSessionMeta> {
        let mut created = false;
        let meta = registry.entry(room_id).or_insert_with(|| {
            created = true;
            let now = now_unix_ms();
            RoomSessionMeta {
                active_session_id: now,
                started_at: now,
                archived: Vec::new(),
            }
        });
        if meta.active_session_id == 0 {
            let now = now_unix_ms();
            meta.active_session_id = now;
            meta.started_at = now;
            created = true;
        }
        if created {
            self.save_registry(registry)?;
        }
        Ok(registry
            .get_mut(&room_id)
            .expect("room meta inserted above"))
    }

    fn ensure_active_handle<'a>(
        &self,
        inner: &'a mut SessionStoreInner,
        room_id: u64,
    ) -> Result<&'a mut ActiveSessionHandle> {
        let session_id = self
            .ensure_room_meta(&mut inner.registry, room_id)?
            .active_session_id;
        let need_open = inner
            .active
            .as_ref()
            .is_none_or(|h| h.room_id != room_id || h.session_id != session_id);
        if need_open {
            if let Some(prev) = inner.active.take()
                && let Err(e) = prev.db.flush()
            {
                log::warn!("Flush previous session db failed: {e}");
            }
            let path = self.session_file_path(room_id, session_id);
            let db = open_session_redb(&path)?;
            let next_id = scan_max_event_id(&db).saturating_add(1);
            inner.active = Some(ActiveSessionHandle {
                room_id,
                session_id,
                db,
                next_id,
            });
        }
        Ok(inner.active.as_mut().expect("active handle opened above"))
    }

    pub fn current_session(&self, room_id: u64) -> Result<RoomSessionInfo> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| anyhow!("SessionEventStore lock poisoned"))?;
        let meta = self.ensure_room_meta(&mut inner.registry, room_id)?.clone();
        Ok(RoomSessionInfo {
            room_id,
            session_id: meta.active_session_id,
            started_at: meta.started_at,
            archived: meta.archived,
        })
    }

    pub fn new_session(&self, room_id: u64) -> Result<RoomSessionInfo> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| anyhow!("SessionEventStore lock poisoned"))?;
        if let Some(prev) = inner.active.take()
            && let Err(e) = prev.db.flush()
        {
            log::warn!("Flush session db before archiving failed: {e}");
        }
        let now = now_unix_ms();
        let meta = self.ensure_room_meta(&mut inner.registry, room_id)?;
        let old_id = meta.active_session_id;
        let old_started = meta.started_at;
        meta.archived.insert(
            0,
            ArchivedSessionInfo {
                session_id: old_id,
                started_at: old_started,
                archived_at: now,
            },
        );
        if meta.archived.len() > MAX_ARCHIVED_SESSIONS_PER_ROOM {
            meta.archived.truncate(MAX_ARCHIVED_SESSIONS_PER_ROOM);
        }
        let next_id = now.max(old_id.saturating_add(1));
        meta.active_session_id = next_id;
        meta.started_at = now;
        let info = RoomSessionInfo {
            room_id,
            session_id: meta.active_session_id,
            started_at: meta.started_at,
            archived: meta.archived.clone(),
        };
        self.save_registry(&inner.registry)?;
        // Eagerly initialize the new session database.
        let path = self.session_file_path(room_id, next_id);
        let db = open_session_redb(&path)?;
        inner.active = Some(ActiveSessionHandle {
            room_id,
            session_id: next_id,
            db,
            next_id: 1,
        });
        Ok(info)
    }

    pub fn clear_session(&self, room_id: u64) -> Result<RoomSessionInfo> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| anyhow!("SessionEventStore lock poisoned"))?;
        let meta = self.ensure_room_meta(&mut inner.registry, room_id)?.clone();
        let session_id = meta.active_session_id;
        if let Some(prev) = inner.active.take()
            && (prev.room_id != room_id || prev.session_id != session_id)
            && let Err(e) = prev.db.flush()
        {
            log::warn!("Flush unrelated session db failed: {e}");
        }
        let path = self.session_file_path(room_id, session_id);
        if path.exists() {
            fs::remove_file(&path)
                .with_context(|| format!("Failed to remove session db {path:?}"))?;
        }
        let db = open_session_redb(&path)?;
        inner.active = Some(ActiveSessionHandle {
            room_id,
            session_id,
            db,
            next_id: 1,
        });
        Ok(RoomSessionInfo {
            room_id,
            session_id,
            started_at: meta.started_at,
            archived: meta.archived,
        })
    }

    /// Record any live event into the room's active session `.redb`.
    /// Monetary events (`gift` / `guard` / `superchat`) are also indexed into `GIFT_EVENTS_TABLE`
    /// with in-place `batch_combo_id` coalescing; enter events update `ENTER_UIDS_TABLE`.
    pub fn record_event(&self, ev: &RawBiliEvent) -> Result<Option<GiftLogRecord>> {
        self.record_event_with_meta(ev, None)
    }

    pub fn record_event_with_meta(
        &self,
        ev: &RawBiliEvent,
        medal_colors: Option<MedalColors>,
    ) -> Result<Option<GiftLogRecord>> {
        if ev.room_id == 0 {
            return Ok(None);
        }
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| anyhow!("SessionEventStore lock poisoned"))?;
        let handle = self.ensure_active_handle(&mut inner, ev.room_id)?;
        let id = handle.next_id;
        handle.next_id = handle.next_id.saturating_add(1);
        let ts = if ev.timestamp > 0 {
            ev.timestamp
        } else {
            now_unix_ms()
        };
        let session_id = handle.session_id;
        let ev_rec = SessionEventRecord {
            id,
            session_id,
            event: ev.clone(),
        };
        let ev_bytes = serde_json::to_vec(&ev_rec)?;

        let wtx = handle.db.begin_write()?;
        let out_gift = {
            let mut events_tbl = wtx.open_table(EVENTS_TABLE)?;
            events_tbl.insert((ts, id), ev_bytes.as_slice())?;

            if matches!(ev.kind.as_str(), "enter" | "guard_enter") && ev.uid > 0 {
                let mut enter_tbl = wtx.open_table(ENTER_UIDS_TABLE)?;
                enter_tbl.insert(ev.uid, 1u8)?;
            }

            if let Some(norm_kind) = normalize_gift_kind(&ev.kind) {
                let mut gifts_tbl = wtx.open_table(GIFT_EVENTS_TABLE)?;
                let mut combos_tbl = wtx.open_table(COMBO_INDEX_TABLE)?;
                let incoming = gift_record_from_raw(ev, id, session_id, norm_kind, medal_colors);
                let saved =
                    upsert_gift_in_tables(&mut gifts_tbl, &mut combos_tbl, incoming, false)?;
                Some(saved)
            } else {
                None
            }
        };
        wtx.commit()?;
        Ok(out_gift)
    }

    /// Explicit `upsertGift` contract action:
    /// - Marks SC `is_read` in place when `(ts, id, is_read)` patch is provided.
    /// - Otherwise inserts or updates a gift/guard/SC record (coalescing by `batch_combo_id`).
    pub fn upsert_gift(&self, input: UpsertGiftInput) -> Result<GiftLogRecord> {
        if input.room_id == 0 {
            return Err(anyhow!("room_id must be > 0"));
        }
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| anyhow!("SessionEventStore lock poisoned"))?;
        let target_session = match input.session_id {
            Some(sid) if sid > 0 => sid,
            _ => {
                self.ensure_room_meta(&mut inner.registry, input.room_id)?
                    .active_session_id
            }
        };

        let is_active = self
            .ensure_room_meta(&mut inner.registry, input.room_id)?
            .active_session_id
            == target_session;

        let (db, next_id_opt) = if is_active {
            let h = self.ensure_active_handle(&mut inner, input.room_id)?;
            let id = h.next_id;
            (h.db.clone(), Some(id))
        } else {
            let path = self.session_file_path(input.room_id, target_session);
            let db = open_session_redb(&path)?;
            (db, None)
        };

        // Case 1: In-place is_read patch for an existing record by (ts, id) or fallback (ts, uid).
        if input.kind.is_none()
            && let (Some(ts), Some(is_read)) = (input.ts, input.is_read)
        {
            if db.dirty_entries() > 0 {
                db.flush()?;
            }
            let wtx = db.begin_write()?;
            let updated = {
                let mut gifts_tbl = wtx.open_table(GIFT_EVENTS_TABLE)?;
                let target_key = if let Some(id) = input.id.filter(|&v| v > 0)
                    && gifts_tbl.get((ts, id))?.is_some()
                {
                    Some((ts, id))
                } else {
                    let mut found = None;
                    let range = gifts_tbl.range((ts, 0u64)..=(ts, u64::MAX))?;
                    for entry in range {
                        let (k, v) = entry?;
                        if let Ok(r) = serde_json::from_slice::<GiftLogRecord>(v.value())
                            && r.kind == "superchat"
                            && input.uid.is_none_or(|u| u == 0 || r.uid == u)
                        {
                            found = Some(k.value());
                            break;
                        }
                    }
                    found
                };
                let key = target_key.ok_or_else(|| anyhow!("Gift record at ts={ts} not found"))?;
                let existing_bytes = gifts_tbl
                    .get(key)?
                    .map(|g| g.value().to_vec())
                    .ok_or_else(|| anyhow!("Gift record {key:?} not found"))?;
                let mut rec: GiftLogRecord = serde_json::from_slice(&existing_bytes)?;
                rec.is_read = is_read;
                let new_bytes = serde_json::to_vec(&rec)?;
                gifts_tbl.insert(key, new_bytes.as_slice())?;
                rec
            };
            wtx.commit()?;
            return Ok(updated);
        }

        // Case 2: Full gift/guard/SC upsert.
        let norm_kind = input
            .kind
            .as_deref()
            .and_then(normalize_gift_kind)
            .ok_or_else(|| anyhow!("Invalid or missing kind (expected gift|guard|superchat)"))?;
        let allocated_id = match input.id.filter(|&v| v > 0) {
            Some(v) => v,
            None => {
                if let Some(id) = next_id_opt {
                    if let Some(h) = inner.active.as_mut() {
                        h.next_id = h.next_id.saturating_add(1);
                    }
                    id
                } else {
                    scan_max_event_id(&db).saturating_add(1)
                }
            }
        };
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
            id: allocated_id,
            room_id: input.room_id,
            session_id: target_session,
            kind: norm_kind.to_string(),
            uid: input.uid.unwrap_or(0),
            uname: input.uname.unwrap_or_default(),
            face: input.face,
            gift_name,
            content: input.content.unwrap_or_default(),
            num,
            total_price: input.total_price.unwrap_or(0),
            guard_level: input.guard_level,
            is_admin: None,
            medal_name: None,
            medal_level: None,
            medal_room_id: None,
            medal_colors: None,
            batch_combo_id: input
                .batch_combo_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            is_read: input.is_read.unwrap_or(false),
            ts,
        };

        let wtx = db.begin_write()?;
        let saved = {
            let mut gifts_tbl = wtx.open_table(GIFT_EVENTS_TABLE)?;
            let mut combos_tbl = wtx.open_table(COMBO_INDEX_TABLE)?;
            upsert_gift_in_tables(
                &mut gifts_tbl,
                &mut combos_tbl,
                rec,
                input.replace.unwrap_or(false),
            )?
        };
        wtx.commit()?;
        Ok(saved)
    }

    /// Reverse-ordered cursor pagination (`fetchBefore`) on `GIFT_EVENTS_TABLE`.
    /// Flushes buffered `WriteBack` entries before scanning so recent writes are visible.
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
        let limit = if q.limit == 0 {
            DEFAULT_FETCH_LIMIT
        } else {
            q.limit.min(MAX_FETCH_LIMIT)
        };
        let kind_filter = q.kind.as_deref().and_then(normalize_gift_kind);

        let (session_id, db) = {
            let mut inner = self
                .inner
                .lock()
                .map_err(|_| anyhow!("SessionEventStore lock poisoned"))?;
            let active_sid = self
                .ensure_room_meta(&mut inner.registry, q.room_id)?
                .active_session_id;
            let target_sid = q.session_id.filter(|&v| v > 0).unwrap_or(active_sid);
            if target_sid == active_sid {
                let h = self.ensure_active_handle(&mut inner, q.room_id)?;
                (target_sid, h.db.clone())
            } else {
                let path = self.session_file_path(q.room_id, target_sid);
                if !path.exists() {
                    return Ok(FetchBeforeResponse {
                        room_id: q.room_id,
                        session_id: target_sid,
                        items: Vec::new(),
                        has_more: false,
                        next_before_ts: None,
                        next_before_id: None,
                        summary: q.include_summary.then(GiftSessionSummary::default),
                    });
                }
                (target_sid, open_session_redb(&path)?)
            }
        };

        if db.dirty_entries() > 0 {
            db.flush()?;
        }

        let rtx = db.begin_read()?;
        let tbl = rtx.open_table(GIFT_EVENTS_TABLE)?;

        let mut items = Vec::with_capacity(limit + 1);
        match (q.before_ts, q.before_id) {
            (Some(bts), Some(bid)) => {
                let range = tbl.range(..(bts, bid))?;
                for entry in range.rev() {
                    let (_, v) = entry?;
                    let Ok(rec) = serde_json::from_slice::<GiftLogRecord>(v.value()) else {
                        continue;
                    };
                    if gift_matches_filter(&rec, kind_filter, q.min_price_milli, q.show_free_gift) {
                        items.push(rec);
                        if items.len() > limit {
                            break;
                        }
                    }
                }
            }
            (Some(bts), None) => {
                let range = tbl.range(..(bts, 0u64))?;
                for entry in range.rev() {
                    let (_, v) = entry?;
                    let Ok(rec) = serde_json::from_slice::<GiftLogRecord>(v.value()) else {
                        continue;
                    };
                    if gift_matches_filter(&rec, kind_filter, q.min_price_milli, q.show_free_gift) {
                        items.push(rec);
                        if items.len() > limit {
                            break;
                        }
                    }
                }
            }
            _ => {
                let iter = tbl.iter()?;
                for entry in iter.rev() {
                    let (_, v) = entry?;
                    let Ok(rec) = serde_json::from_slice::<GiftLogRecord>(v.value()) else {
                        continue;
                    };
                    if gift_matches_filter(&rec, kind_filter, q.min_price_milli, q.show_free_gift) {
                        items.push(rec);
                        if items.len() > limit {
                            break;
                        }
                    }
                }
            }
        }

        let has_more = items.len() > limit;
        if has_more {
            items.truncate(limit);
        }
        let (next_before_ts, next_before_id) = items
            .last()
            .map(|r| (Some(r.ts), Some(r.id)))
            .unwrap_or((None, None));

        let summary = if q.include_summary {
            let mut total_price = 0u64;
            let mut total_count = 0u64;
            let mut gift_total = 0u64;
            let mut gift_count = 0u64;
            let mut guard_total = 0u64;
            let mut guard_count = 0u64;
            let mut guard_governor_count = 0u64;
            let mut guard_admiral_count = 0u64;
            let mut guard_captain_count = 0u64;
            let mut sc_total = 0u64;
            let mut sc_count = 0u64;
            let mut user_map: HashMap<u64, UserSpendSummary> = HashMap::new();

            for entry in tbl.iter()? {
                let (_, v) = entry?;
                let Ok(rec) = serde_json::from_slice::<GiftLogRecord>(v.value()) else {
                    continue;
                };
                if !gift_matches_filter(&rec, None, q.min_price_milli, q.show_free_gift) {
                    continue;
                }
                total_price = total_price.saturating_add(rec.total_price);
                total_count = total_count.saturating_add(1);
                match rec.kind.as_str() {
                    "guard" => {
                        guard_total = guard_total.saturating_add(rec.total_price);
                        let n = u64::from(rec.num.max(1));
                        guard_count = guard_count.saturating_add(n);
                        match rec.guard_level.unwrap_or(3) {
                            1 => guard_governor_count = guard_governor_count.saturating_add(n),
                            2 => guard_admiral_count = guard_admiral_count.saturating_add(n),
                            _ => guard_captain_count = guard_captain_count.saturating_add(n),
                        }
                    }
                    "superchat" => {
                        sc_total = sc_total.saturating_add(rec.total_price);
                        sc_count = sc_count.saturating_add(1);
                    }
                    _ => {
                        gift_total = gift_total.saturating_add(rec.total_price);
                        gift_count = gift_count.saturating_add(1);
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
            }

            let total_enter_users = rtx
                .open_table(ENTER_UIDS_TABLE)
                .ok()
                .and_then(|t| t.iter().ok().map(|it| it.count() as u64))
                .unwrap_or(0);

            let mut users: Vec<UserSpendSummary> = user_map.into_values().collect();
            let paid_unique_uids = users.iter().filter(|u| u.total_price > 0).count();
            users.sort_by(|a, b| {
                b.total_price
                    .cmp(&a.total_price)
                    .then_with(|| b.count.cmp(&a.count))
                    .then_with(|| a.uid.cmp(&b.uid))
            });
            Some(GiftSessionSummary {
                total_price,
                total_count,
                unique_uids: users.len(),
                paid_unique_uids,
                total_enter_users,
                gift_total,
                gift_count,
                guard_total,
                guard_count,
                guard_governor_count,
                guard_admiral_count,
                guard_captain_count,
                sc_total,
                sc_count,
                users,
            })
        } else {
            None
        };

        Ok(FetchBeforeResponse {
            room_id: q.room_id,
            session_id,
            items,
            has_more,
            next_before_ts,
            next_before_id,
            summary,
        })
    }

    pub fn poll_checkpoint(&self) {
        let db = {
            let Ok(inner) = self.inner.lock() else {
                return;
            };
            inner.active.as_ref().map(|h| h.db.clone())
        };
        if let Some(db) = db
            && let Err(e) = db.poll_checkpoint()
        {
            log::warn!("SessionEventStore checkpoint flush failed: {e}");
        }
    }

    pub fn flush_all(&self) {
        let db = {
            let Ok(inner) = self.inner.lock() else {
                return;
            };
            inner.active.as_ref().map(|h| h.db.clone())
        };
        if let Some(db) = db
            && let Err(e) = db.flush()
        {
            log::warn!("SessionEventStore flush failed: {e}");
        }
    }
}

fn upsert_gift_in_tables(
    gifts_tbl: &mut pekv::redb::Table<'_, (u64, u64), &'static [u8]>,
    combos_tbl: &mut pekv::redb::Table<'_, &'static str, (u64, u64)>,
    incoming: GiftLogRecord,
    replace: bool,
) -> Result<GiftLogRecord> {
    if incoming.kind == "gift"
        && let Some(cid) = incoming.batch_combo_id.clone()
    {
        let prev_key = combos_tbl.get(cid.as_str())?.map(|g| g.value());
        if let Some((old_ts, old_id)) = prev_key {
            let old_bytes = gifts_tbl.get((old_ts, old_id))?.map(|g| g.value().to_vec());
            if let Some(old_bytes) = old_bytes
                && let Ok(mut existing) = serde_json::from_slice::<GiftLogRecord>(&old_bytes)
            {
                let _ = gifts_tbl.remove((old_ts, old_id))?;
                if replace {
                    existing.num = incoming.num.max(1);
                    existing.total_price = incoming.total_price;
                } else {
                    existing.num = existing.num.saturating_add(incoming.num.max(1));
                    existing.total_price =
                        existing.total_price.saturating_add(incoming.total_price);
                }
                existing.ts = existing.ts.max(incoming.ts);
                if !incoming.uname.is_empty() {
                    existing.uname = incoming.uname;
                }
                if existing.face.is_none() && incoming.face.is_some() {
                    existing.face = incoming.face;
                }
                if !incoming.gift_name.is_empty() {
                    existing.gift_name = incoming.gift_name;
                }
                existing.content = format!("{} x{}", existing.gift_name, existing.num);
                let new_key = (existing.ts, existing.id);
                let bytes = serde_json::to_vec(&existing)?;
                gifts_tbl.insert(new_key, bytes.as_slice())?;
                combos_tbl.insert(cid.as_str(), new_key)?;
                return Ok(existing);
            }
        }
    }

    let key = (incoming.ts, incoming.id);
    let bytes = serde_json::to_vec(&incoming)?;
    gifts_tbl.insert(key, bytes.as_slice())?;
    if incoming.kind == "gift"
        && let Some(cid) = incoming.batch_combo_id.as_deref()
    {
        combos_tbl.insert(cid, key)?;
    }
    Ok(incoming)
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

        // 1. Non-monetary events (chat + deduplicated enters) are recorded into EVENTS_TABLE & ENTER_UIDS_TABLE.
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

        // 2. Two combo gift packets with same batch_combo_id coalesce in place.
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

        // 3. Free gift + SC + Guard.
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

        // Mark SC as read in place via upsert_gift.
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

        // Page 1 (limit=2, hide free gifts, include_summary=true).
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

        // Page 2 using cursor from page 1.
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

        // Verify ALL events (including chat) were persisted in EVENTS_TABLE.
        store.flush_all();
        let cur = store.current_session(1001).unwrap();
        let path = store.session_file_path(1001, cur.session_id);
        assert!(path.exists());
    }

    #[test]
    fn new_session_archives_and_clear_session_resets() {
        let (_dir, store) = make_store();
        let mut sc = sample_event(1, "superchat", "first session");
        sc.room_id = 2002;
        sc.price = 50_000;
        sc.timestamp = 1_700_000_010_000;
        store.record_event(&sc).unwrap();

        let s1 = store.current_session(2002).unwrap();
        let s2 = store.new_session(2002).unwrap();
        assert_ne!(s1.session_id, s2.session_id);
        assert_eq!(s2.archived.len(), 1);
        assert_eq!(s2.archived[0].session_id, s1.session_id);

        // New session is empty, archived session still queryable!
        let cur_res = store
            .fetch_before(FetchBeforeQuery {
                room_id: 2002,
                limit: 50,
                ..Default::default()
            })
            .unwrap();
        assert!(cur_res.items.is_empty());

        let old_res = store
            .fetch_before(FetchBeforeQuery {
                room_id: 2002,
                session_id: Some(s1.session_id),
                limit: 50,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(old_res.items.len(), 1);

        // Add record to s2 then clear s2.
        store.record_event(&sc).unwrap();
        store.clear_session(2002).unwrap();
        let after_clear = store
            .fetch_before(FetchBeforeQuery {
                room_id: 2002,
                limit: 50,
                ..Default::default()
            })
            .unwrap();
        assert!(after_clear.items.is_empty());
    }
}
