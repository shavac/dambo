use crate::config::{QrHostMode, SecurityMode};
use crate::state::RoomHistoryEntry;
pub use blive_proto::models::{
    AuthState, BiliEvent, EventEnvelope, GuardLevel, InteractType, RoomContext, RoomInfoSnapshot,
    RoomQuickItem, UserBrief, now_unix_ms,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

fn is_zero_u64(v: &u64) -> bool {
    *v == 0
}

/// Aggregated statistics written into the `session_end` summary event.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct SessionSummary {
    pub chat_count: u64,
    pub like_count: u64,
    pub guard_count: u64,
    pub gift_total_coin: u64,
    pub superchat_total_coin: u64,
    #[serde(default)]
    pub enter_count: u64,
    #[serde(default)]
    pub follow_count: u64,
    #[serde(default)]
    pub share_count: u64,
}

impl SessionSummary {
    pub(crate) fn accumulate(&mut self, kind: &str, price: u64) {
        match kind {
            "chat" => self.chat_count = self.chat_count.saturating_add(1),
            "like" => self.like_count = self.like_count.saturating_add(1),
            "guard" => self.guard_count = self.guard_count.saturating_add(1),
            "enter" => self.enter_count = self.enter_count.saturating_add(1),
            "follow" | "special_follow" | "mutual_follow" => {
                self.follow_count = self.follow_count.saturating_add(1)
            }
            "share" => self.share_count = self.share_count.saturating_add(1),
            "gift" => self.gift_total_coin = self.gift_total_coin.saturating_add(price),
            "superchat" => {
                self.superchat_total_coin = self.superchat_total_coin.saturating_add(price)
            }
            _ => {}
        }
    }
}

/// Canonical normalized Bilibili live event shared across recorder and streams.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct RawBiliEvent {
    #[serde(default)]
    pub seq: u64,
    pub timestamp: u64,
    pub room_id: u64,
    pub room_uname: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub msg_type: Option<u32>,
    pub uid: u64,
    pub uname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub medal_level: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub medal_room_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_admin: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_like_count: Option<u64>,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dm_type: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emoticon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emots: Option<BTreeMap<String, String>>,
    pub price: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub num: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_level: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payflow_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub batch_combo_id: Option<String>,
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub combo_stay_time: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_time: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ids: Option<Vec<u64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub short_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_area_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub live_status: Option<u8>,
    pub raw_cmd: String,
}

fn apply_user_brief(ev: &mut RawBiliEvent, user: UserBrief) {
    ev.uid = user.uid;
    ev.uname = user.uname;
    ev.face = user.face;
    if let Some(m) = user.medal {
        ev.medal_name = Some(m.name);
        ev.medal_level = (m.level > 0).then_some(m.level);
        ev.medal_room_id = m.room_id;
    }
    ev.guard_level = user.guard_level.map(GuardLevel::as_u8);
}

impl RawBiliEvent {
    /// Build the canonical `kind: "room_info"` event (`seq = 0`).
    pub fn from_room_info(info: &RoomInfoSnapshot, timestamp_ms: u64) -> Self {
        Self {
            seq: 0,
            timestamp: timestamp_ms,
            room_id: info.room_id,
            room_uname: info.uname.clone(),
            kind: "room_info".to_string(),
            uid: info.uid,
            uname: info.uname.clone(),
            content: info.title.clone(),
            short_id: Some(info.short_id),
            title: Some(info.title.clone()),
            area_name: Some(info.area_name.clone()),
            parent_area_name: Some(info.parent_area_name.clone()),
            live_status: Some(info.live_status),
            start_time: info.start_time,
            raw_cmd: "ROOM_INFO".to_string(),
            ..Default::default()
        }
    }

    /// Reconstruct a [`RoomInfoSnapshot`] from a normalized `room_info` [`RawBiliEvent`].
    pub fn to_room_info(&self, fallback_room_id: u64, fallback_uname: &str) -> RoomInfoSnapshot {
        RoomInfoSnapshot {
            room_id: if self.room_id > 0 {
                self.room_id
            } else {
                fallback_room_id
            },
            short_id: self.short_id.unwrap_or(0),
            uid: self.uid,
            uname: if self.room_uname.is_empty() {
                fallback_uname.to_string()
            } else {
                self.room_uname.clone()
            },
            title: self.title.clone().unwrap_or_else(|| self.content.clone()),
            area_name: self.area_name.clone().unwrap_or_default(),
            parent_area_name: self.parent_area_name.clone().unwrap_or_default(),
            live_status: self.live_status.unwrap_or(0),
            start_time: self.start_time,
        }
    }

    /// Convert a strongly-typed `blive-proto` [`EventEnvelope`] into dambo's [`RawBiliEvent`].
    pub fn from_envelope(env: EventEnvelope) -> Option<Self> {
        let mut ev = Self {
            seq: env.seq,
            timestamp: env.timestamp_ms,
            room_id: env.room_id,
            room_uname: env.room_uname,
            raw_cmd: env.raw_cmd,
            ..Default::default()
        };
        match env.event {
            BiliEvent::RoomInfo(info) => {
                let mut out = Self::from_room_info(&info, ev.timestamp);
                out.seq = ev.seq;
                if !ev.raw_cmd.is_empty() {
                    out.raw_cmd = ev.raw_cmd;
                }
                return Some(out);
            }
            BiliEvent::Live { start_time } => {
                ev.kind = "live".to_string();
                ev.content = "直播开始".to_string();
                ev.start_time = Some(start_time);
            }
            BiliEvent::Preparing { is_round } => {
                ev.kind = "preparing".to_string();
                ev.content = if is_round {
                    "直播结束（进入轮播）".to_string()
                } else {
                    "直播结束".to_string()
                };
            }
            BiliEvent::RoomChange {
                title,
                area_name,
                parent_area_name,
            } => {
                ev.kind = "room_change".to_string();
                let area_label = area_name
                    .as_deref()
                    .or(parent_area_name.as_deref())
                    .unwrap_or("");
                let title_str = title.as_deref().unwrap_or("");
                ev.content = match (title_str.is_empty(), area_label.is_empty()) {
                    (false, false) => format!("{title_str} [{area_label}]"),
                    (false, true) => title_str.to_string(),
                    (true, false) => area_label.to_string(),
                    (true, true) => "房间信息变更".to_string(),
                };
                ev.title = title;
                ev.area_name = area_name;
                ev.parent_area_name = parent_area_name;
            }
            BiliEvent::RoomSilent {
                enabled,
                silent_type,
                level,
                second,
            } => {
                ev.kind = "room_silent".to_string();
                ev.content = if !enabled {
                    "关闭房间禁言".to_string()
                } else if level > 0 {
                    format!(
                        "开启房间禁言 (类型:{} 等级:{})",
                        silent_type.as_deref().unwrap_or(""),
                        level
                    )
                } else if second > 0 {
                    format!("开启房间禁言 ({second}s)")
                } else {
                    "开启房间禁言".to_string()
                };
            }
            BiliEvent::RoomBlock { uid, uname } => {
                ev.kind = "room_block".to_string();
                ev.uid = uid;
                ev.uname = uname;
                ev.content = "被禁言".to_string();
            }
            BiliEvent::Warning { message } => {
                ev.kind = "warning".to_string();
                ev.content = message;
            }
            BiliEvent::CutOff { message } => {
                ev.kind = "cut_off".to_string();
                ev.content = message;
            }
            BiliEvent::Danmu(d) => {
                ev.kind = "chat".to_string();
                apply_user_brief(&mut ev, d.user);
                ev.is_admin = d.is_admin.then_some(true);
                ev.content = d.content;
                ev.dm_type = Some(d.dm_type);
                ev.emoticon = d.emoticon;
                ev.emots = (!d.emots.is_empty()).then_some(d.emots);
            }
            BiliEvent::SuperChat(sc) => {
                ev.kind = "superchat".to_string();
                apply_user_brief(&mut ev, sc.user);
                ev.content = sc.message;
                ev.price = sc.price_gold;
                ev.start_time = sc.start_time;
            }
            BiliEvent::SuperChatDelete { ids } => {
                ev.kind = "superchat_delete".to_string();
                ev.ids = Some(ids);
                ev.content = "撤回醒目留言".to_string();
            }
            BiliEvent::Gift(g) => {
                ev.kind = "gift".to_string();
                let paid = g.is_paid();
                let num = g.num.max(1);
                apply_user_brief(&mut ev, g.user);
                ev.content = format!("{} x{}", g.gift_name, num);
                ev.num = Some(num);
                ev.price = if paid { g.total_coin } else { 0 };
                ev.batch_combo_id = g.batch_combo_id;
                ev.combo_stay_time = g.combo_stay_time;
            }
            BiliEvent::ComboEnd(c) => {
                ev.kind = "combo_end".to_string();
                ev.seq = 0;
                apply_user_brief(&mut ev, c.user);
                ev.batch_combo_id = Some(c.batch_combo_id);
            }
            BiliEvent::Guard(g) => {
                ev.kind = "guard".to_string();
                apply_user_brief(&mut ev, g.user);
                ev.guard_level = Some(g.guard_level.as_u8());
                ev.num = Some(g.num);
                ev.price = g.price_gold;
                ev.payflow_id = g.payflow_id;
                ev.start_time = g.start_time;
                ev.content = g.toast_msg.unwrap_or_else(|| {
                    if g.num > 1 {
                        format!("{} x{}", g.role_name, g.num)
                    } else {
                        g.role_name
                    }
                });
            }
            BiliEvent::GuardEnter { user, copy_writing } => {
                ev.kind = "guard_enter".to_string();
                apply_user_brief(&mut ev, user);
                ev.content = copy_writing;
            }
            BiliEvent::Interact {
                user,
                interact_type,
            } => {
                apply_user_brief(&mut ev, user);
                ev.msg_type = Some(interact_type.as_u32());
                let (kind, content) = match interact_type {
                    InteractType::Enter => ("enter", ""),
                    InteractType::Follow => ("follow", "关注了直播间"),
                    InteractType::Share => ("share", "分享了直播间"),
                    InteractType::SpecialFollow => ("special_follow", "特别关注了直播间"),
                    InteractType::MutualFollow => ("mutual_follow", "互粉了直播间"),
                };
                ev.kind = kind.to_string();
                ev.content = content.to_string();
            }
            BiliEvent::LikeClick { user, like_text } => {
                ev.kind = "like".to_string();
                apply_user_brief(&mut ev, user);
                ev.content = like_text;
            }
            BiliEvent::LikeUpdate { click_count } => {
                ev.kind = "like_update".to_string();
                ev.room_like_count = Some(click_count);
            }
            BiliEvent::OnlineRankCount { .. } => return None,
        }
        Some(ev)
    }

    /// Returns `true` iff this event is a paid event (`superchat`, `guard`, or paid `gift` with `price > 0`)
    /// that retains its `face` avatar URL in session recordings and `/ws/ev`.
    pub fn is_paid_event_for_face(&self) -> bool {
        match self.kind.as_str() {
            "superchat" | "guard" => true,
            "gift" => self.price > 0,
            _ => false,
        }
    }

    /// Return a cloned event with `face` stripped (`None`) unless `is_paid_event_for_face()` is `true`.
    pub fn sanitized_for_standard_stream(&self) -> Self {
        let mut out = self.clone();
        if !out.is_paid_event_for_face() {
            out.face = None;
        }
        out
    }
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
    #[serde(default)]
    pub qr_host_mode: QrHostMode,
    pub history_rooms: Vec<RoomHistoryEntry>,
    pub record_raw: bool,
    #[serde(default)]
    pub connecting: bool,
    #[serde(default)]
    pub role_last_actions: BTreeMap<String, String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use blive_proto::models::{
        CoinType, ComboEndEvent, DanmuEvent, FanMedal, GiftEvent, GuardEvent, SuperChatEvent,
    };

    fn make_env(seq: u64, raw_cmd: &str, event: BiliEvent) -> EventEnvelope {
        EventEnvelope {
            seq,
            timestamp_ms: 1_763_280_001_000,
            room_id: 21465419,
            room_uname: "主播A".to_string(),
            raw_cmd: raw_cmd.to_string(),
            event,
        }
    }

    #[test]
    fn test_room_info_roundtrip() {
        let info = RoomInfoSnapshot {
            room_id: 21465419,
            short_id: 100,
            uid: 10001,
            uname: "主播A".to_string(),
            title: "测试直播".to_string(),
            area_name: "虚拟主播".to_string(),
            parent_area_name: "虚拟主播".to_string(),
            live_status: 1,
            start_time: Some(1_763_280_000),
        };
        let raw = RawBiliEvent::from_room_info(&info, 1_763_280_000_500);
        assert_eq!(raw.kind, "room_info");
        assert_eq!(raw.seq, 0);
        assert_eq!(raw.raw_cmd, "ROOM_INFO");
        assert_eq!(raw.to_room_info(0, ""), info);

        let from_env =
            RawBiliEvent::from_envelope(info.to_envelope(1_763_280_000_500)).expect("room_info");
        assert_eq!(from_env, raw);
    }

    #[test]
    fn test_from_envelope_event_variants() {
        let user = UserBrief {
            uid: 42,
            uname: "观众甲".to_string(),
            face: Some("https://i0.hdslb.com/face.jpg".to_string()),
            medal: Some(FanMedal {
                name: "粉丝团".to_string(),
                level: 12,
                room_id: Some(21465419),
                anchor_uid: Some(10001),
                guard_level: Some(GuardLevel::Captain),
            }),
            guard_level: Some(GuardLevel::Captain),
        };

        let dm = RawBiliEvent::from_envelope(make_env(
            1,
            "DANMU_MSG",
            BiliEvent::Danmu(DanmuEvent {
                user: user.clone(),
                is_admin: true,
                content: "晚上好".to_string(),
                dm_type: 0,
                ..Default::default()
            }),
        ))
        .unwrap();
        assert_eq!(dm.kind, "chat");
        assert_eq!(dm.uid, 42);
        assert_eq!(dm.medal_name.as_deref(), Some("粉丝团"));
        assert_eq!(dm.medal_level, Some(12));
        assert_eq!(dm.medal_room_id, Some(21465419));
        assert_eq!(dm.guard_level, Some(3));
        assert_eq!(dm.is_admin, Some(true));
        assert_eq!(dm.dm_type, Some(0));

        let gift_paid = RawBiliEvent::from_envelope(make_env(
            2,
            "SEND_GIFT",
            BiliEvent::Gift(GiftEvent {
                user: user.clone(),
                gift_name: "牛哇牛哇".to_string(),
                num: 3,
                coin_type: CoinType::Gold,
                total_coin: 300,
                batch_combo_id: Some("combo:1".to_string()),
                combo_stay_time: 4,
                ..Default::default()
            }),
        ))
        .unwrap();
        assert_eq!(gift_paid.kind, "gift");
        assert_eq!(gift_paid.content, "牛哇牛哇 x3");
        assert_eq!(gift_paid.num, Some(3));
        assert_eq!(gift_paid.price, 300);
        assert_eq!(gift_paid.batch_combo_id.as_deref(), Some("combo:1"));

        let combo_end = RawBiliEvent::from_envelope(make_env(
            99,
            "COMBO_SEND",
            BiliEvent::ComboEnd(ComboEndEvent {
                user: user.clone(),
                batch_combo_id: "combo:1".to_string(),
                ..Default::default()
            }),
        ))
        .unwrap();
        assert_eq!(combo_end.kind, "combo_end");
        assert_eq!(combo_end.seq, 0);

        let guard = RawBiliEvent::from_envelope(make_env(
            3,
            "USER_TOAST_MSG",
            BiliEvent::Guard(GuardEvent {
                user: user.clone(),
                guard_level: GuardLevel::Admiral,
                num: 2,
                price_gold: 1_998_000,
                payflow_id: Some("pf-1".to_string()),
                start_time: Some(1_763_280_000),
                toast_msg: None,
                role_name: "提督".to_string(),
            }),
        ))
        .unwrap();
        assert_eq!(guard.kind, "guard");
        assert_eq!(guard.guard_level, Some(2));
        assert_eq!(guard.content, "提督 x2");
        assert_eq!(guard.payflow_id.as_deref(), Some("pf-1"));

        let sc = RawBiliEvent::from_envelope(make_env(
            4,
            "SUPER_CHAT_MESSAGE",
            BiliEvent::SuperChat(SuperChatEvent {
                user: user.clone(),
                message: "加油".to_string(),
                price_cny: 30,
                price_gold: 30_000,
                start_time: Some(1_763_280_000),
                ..Default::default()
            }),
        ))
        .unwrap();
        assert_eq!(sc.kind, "superchat");
        assert_eq!(sc.price, 30_000);
        assert_eq!(sc.content, "加油");

        let interact = RawBiliEvent::from_envelope(make_env(
            5,
            "INTERACT_WORD_V2",
            BiliEvent::Interact {
                user,
                interact_type: InteractType::Follow,
            },
        ))
        .unwrap();
        assert_eq!(interact.kind, "follow");
        assert_eq!(interact.msg_type, Some(2));
        assert_eq!(interact.content, "关注了直播间");

        let like_upd = RawBiliEvent::from_envelope(make_env(
            6,
            "LIKE_INFO_V3_UPDATE",
            BiliEvent::LikeUpdate { click_count: 1234 },
        ))
        .unwrap();
        assert_eq!(like_upd.kind, "like_update");
        assert_eq!(like_upd.room_like_count, Some(1234));

        assert!(
            RawBiliEvent::from_envelope(make_env(
                7,
                "ONLINE_RANK_COUNT",
                BiliEvent::OnlineRankCount {
                    count: 10,
                    online_count: 50,
                },
            ))
            .is_none()
        );
    }
}
