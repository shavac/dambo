use crate::config::SecurityMode;
use crate::state::RoomHistoryEntry;
pub use blive_proto::models::{
    AuthState, RawBiliEvent, RoomInfoSnapshot, RoomQuickItem, SessionSummary, now_unix_ms,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct RelationTail {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text: String,
    pub tail_type: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct MedalColors {
    pub start: String,
    pub end: String,
    pub border: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct SnapshotItem {
    pub id: u64,
    pub seq: u64,
    #[serde(skip_serializing_if = "is_zero_u64")]
    pub room_id: u64,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msg_type: Option<u32>,
    pub uid: u64,
    pub uname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_level: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_room_id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_colors: Option<MedalColors>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_admin: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contribution: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relation_tail: Option<RelationTail>,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emoticon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emots: Option<BTreeMap<String, String>>,
    pub price: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guard_level: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<u64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_combo_id: Option<String>,
    #[serde(skip_serializing_if = "is_zero_u64")]
    pub combo_stay_time: u64,
    pub timestamp: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SnapshotData {
    pub room_id: u64,
    pub room_uname: String,
    #[serde(default)]
    pub room_title: String,
    pub is_live: bool,
    pub connected: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_start_time: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_like_count: Option<u64>,
    pub items: Vec<SnapshotItem>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "data")]
pub enum ChannelAMessage {
    Snapshot(SnapshotData),
    Event(Box<SnapshotItem>),
    RoomState(RoomStateSnapshot),
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct EventItem {
    pub seq: u64,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub msg_type: Option<u32>,
    pub uid: u64,
    pub uname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    pub medal_level: u32,
    pub content: String,
    pub count: u32,
    pub sample_users: Vec<String>,
    pub price: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guard_level: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contribution: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relation_tail: Option<RelationTail>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_combo_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<u64>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct EventBatchData {
    pub batch_id: u64,
    pub room_id: u64,
    pub room_uname: String,
    pub priority: u8,
    pub timestamp: u64,
    pub events: Vec<EventItem>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", content = "data")]
pub enum ChannelBMessage {
    RoomInfo(Box<RawBiliEvent>),
    EventBatch(EventBatchData),
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct RoomStateSnapshot {
    pub room_id: u64,
    pub room_uname: String,
    pub room_title: String,
    pub is_live: bool,
    pub connected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live_start_time: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room_like_count: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct RoomOptionsPayload {
    pub my_room: Option<RoomQuickItem>,
    pub following_live: Vec<RoomQuickItem>,
    pub history_rooms: Vec<RoomHistoryEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InitialUiState {
    pub room_state: RoomStateSnapshot,
    pub auth_state: AuthState,
    pub server_host: String,
    pub server_port: u16,
    #[serde(default)]
    pub security_mode: SecurityMode,
    pub history_rooms: Vec<RoomHistoryEntry>,
    pub record_raw: bool,
    #[serde(default)]
    pub connecting: bool,
    #[serde(default)]
    pub active_scene: u32,
}
