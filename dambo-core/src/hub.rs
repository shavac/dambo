use crate::config::FeedConfig;
use crate::model::{
    ChannelAMessage, RawBiliEvent, RelationTail, RoomInfoSnapshot, RoomStateSnapshot, SnapshotData,
    SnapshotItem, now_unix_ms,
};
use std::collections::VecDeque;
use std::sync::{RwLock, RwLockReadGuard, RwLockWriteGuard};
use tokio::sync::{broadcast, watch};

struct HubInner {
    room_state: RoomStateSnapshot,
    room_info: RoomInfoSnapshot,
    history: VecDeque<SnapshotItem>,
    next_id: u64,
}

fn is_snapshot_history_kind(kind: &str) -> bool {
    matches!(kind, "chat" | "gift" | "superchat" | "super_chat" | "guard")
}

fn resolve_live_start(is_live: bool, info_start: Option<u64>, prev: Option<u64>) -> Option<u64> {
    is_live
        .then(|| info_start.filter(|&t| t > 0).or(prev))
        .flatten()
}

impl SnapshotItem {
    pub(crate) fn from_raw(
        event: &RawBiliEvent,
        show_medal: bool,
        contribution: Option<u64>,
        relation_tail: Option<RelationTail>,
    ) -> Self {
        let (medal_name, medal_level, medal_room_id) = if show_medal {
            (
                event.medal_name.clone(),
                event.medal_level,
                event.medal_room_id,
            )
        } else {
            (None, None, None)
        };
        Self {
            id: 0,
            seq: event.seq,
            room_id: event.room_id,
            kind: event.kind.clone(),
            msg_type: event.msg_type,
            uid: event.uid,
            uname: event.uname.clone(),
            face: event.face.clone(),
            medal_name,
            medal_level,
            medal_room_id,
            is_admin: event.is_admin,
            contribution,
            relation_tail,
            content: event.content.clone(),
            emoticon: event.emoticon.clone(),
            emots: event.emots.clone(),
            price: event.price,
            num: event.num,
            guard_level: event.guard_level,
            ids: event.ids.clone(),
            batch_combo_id: event.batch_combo_id.clone(),
            combo_stay_time: event.combo_stay_time,
            timestamp: event.timestamp,
        }
    }
}

/// Channel A: Real-time state hub and ring buffer feeding `/ws` and Tauri IPC `room_state_changed`.
pub struct StateHub {
    inner: RwLock<HubInner>,
    ws_tx: broadcast::Sender<ChannelAMessage>,
    room_state_tx: watch::Sender<RoomStateSnapshot>,
    max_history: usize,
    show_enter: bool,
    show_medal: bool,
}

impl StateHub {
    pub fn new(cfg: &FeedConfig) -> Self {
        let initial_state = RoomStateSnapshot::default();
        let initial_info = RoomInfoSnapshot::default();
        let (ws_tx, _) = broadcast::channel(512);
        let (room_state_tx, _) = watch::channel(initial_state.clone());
        Self {
            inner: RwLock::new(HubInner {
                room_state: initial_state,
                room_info: initial_info,
                history: VecDeque::with_capacity(cfg.max_history),
                next_id: 1,
            }),
            ws_tx,
            room_state_tx,
            max_history: cfg.max_history,
            show_enter: cfg.show_enter,
            show_medal: cfg.show_medal,
        }
    }

    fn read(&self) -> RwLockReadGuard<'_, HubInner> {
        self.inner.read().expect("StateHub RwLock poisoned")
    }

    fn write(&self) -> RwLockWriteGuard<'_, HubInner> {
        self.inner.write().expect("StateHub RwLock poisoned")
    }

    pub fn snapshot(&self) -> SnapshotData {
        let guard = self.read();
        SnapshotData {
            room_id: guard.room_state.room_id,
            room_uname: guard.room_state.room_uname.clone(),
            room_title: guard.room_state.room_title.clone(),
            is_live: guard.room_state.is_live,
            connected: guard.room_state.connected,
            live_start_time: guard.room_state.live_start_time,
            room_like_count: guard.room_state.room_like_count,
            items: guard.history.iter().cloned().collect(),
        }
    }

    pub fn room_state(&self) -> RoomStateSnapshot {
        self.read().room_state.clone()
    }

    pub fn room_info(&self) -> RoomInfoSnapshot {
        self.read().room_info.clone()
    }

    pub fn room_info_event(&self) -> RawBiliEvent {
        self.room_info().to_raw_event(now_unix_ms())
    }

    pub fn subscribe_ws(&self) -> broadcast::Receiver<ChannelAMessage> {
        self.ws_tx.subscribe()
    }

    pub fn subscribe_room_state(&self) -> watch::Receiver<RoomStateSnapshot> {
        self.room_state_tx.subscribe()
    }

    fn broadcast_room_state(&self, state: RoomStateSnapshot) {
        self.room_state_tx.send_replace(state.clone());
        if self.ws_tx.receiver_count() > 0 {
            let _ = self.ws_tx.send(ChannelAMessage::RoomState(state));
        }
    }

    /// Update full `RoomInfoSnapshot` and sync `RoomStateSnapshot` if changed.
    pub fn set_room_info(&self, info: RoomInfoSnapshot, connected: bool) {
        let changed_state = {
            let mut guard = self.write();
            guard.room_info = info.clone();
            let is_live = info.is_live();
            let live_start_time =
                resolve_live_start(is_live, info.start_time, guard.room_state.live_start_time);
            let next = RoomStateSnapshot {
                room_id: info.room_id,
                room_uname: info.uname,
                room_title: info.title,
                is_live,
                connected,
                live_start_time,
                room_like_count: if guard.room_state.room_id == info.room_id {
                    guard.room_state.room_like_count
                } else {
                    None
                },
            };
            if next != guard.room_state {
                guard.room_state = next.clone();
                Some(next)
            } else {
                None
            }
        };

        if let Some(state) = changed_state {
            self.broadcast_room_state(state);
        }
    }

    /// Clear ring buffer history and switch room state, notifying both `/ws` and Tauri IPC watch.
    pub fn reset_room(
        &self,
        room_id: u64,
        room_uname: String,
        room_title: String,
        is_live: bool,
        connected: bool,
    ) {
        let state = RoomStateSnapshot {
            room_id,
            room_uname: room_uname.clone(),
            room_title: room_title.clone(),
            is_live,
            connected,
            live_start_time: None,
            room_like_count: None,
        };
        let has_ws_receivers = self.ws_tx.receiver_count() > 0;
        let snapshot = has_ws_receivers.then(|| SnapshotData {
            room_id,
            room_uname: room_uname.clone(),
            room_title: room_title.clone(),
            is_live,
            connected,
            live_start_time: None,
            room_like_count: None,
            items: Vec::new(),
        });
        {
            let mut guard = self.write();
            guard.history.clear();
            guard.room_info = RoomInfoSnapshot {
                room_id,
                uname: room_uname,
                title: room_title,
                live_status: if is_live { 1 } else { 0 },
                ..Default::default()
            };
            guard.room_state = state.clone();
        }

        self.room_state_tx.send_replace(state);
        if let Some(snapshot) = snapshot {
            let _ = self.ws_tx.send(ChannelAMessage::Snapshot(snapshot));
        }
    }

    /// Update live/connection state (and optionally room_uname / room_title) if changed,
    /// notifying `/ws` and IPC watch.
    pub fn update_room_state(
        &self,
        is_live: bool,
        connected: bool,
        room_uname: Option<String>,
        room_title: Option<String>,
    ) {
        let changed_state = {
            let mut guard = self.write();
            guard.room_info.live_status = if is_live { 1 } else { 0 };
            if !is_live {
                guard.room_info.start_time = None;
            }
            let next_start_time = resolve_live_start(
                is_live,
                guard.room_info.start_time,
                guard.room_state.live_start_time,
            );
            let mut changed = guard.room_state.is_live != is_live
                || guard.room_state.connected != connected
                || guard.room_state.live_start_time != next_start_time;
            guard.room_state.is_live = is_live;
            guard.room_state.connected = connected;
            guard.room_state.live_start_time = next_start_time;
            if let Some(uname) = room_uname.filter(|u| !u.is_empty()) {
                if guard.room_state.room_uname != uname {
                    guard.room_state.room_uname = uname.clone();
                    changed = true;
                }
                guard.room_info.uname = uname;
            }
            if let Some(title) = room_title.filter(|t| !t.is_empty()) {
                if guard.room_state.room_title != title {
                    guard.room_state.room_title = title.clone();
                    changed = true;
                }
                guard.room_info.title = title;
            }
            changed.then(|| guard.room_state.clone())
        };

        if let Some(state) = changed_state {
            self.broadcast_room_state(state);
        }
    }

    /// Monotonically update the room's cumulative like count and broadcast `RoomState` if increased.
    pub fn update_room_like_count(&self, count: u64) {
        if count == 0 {
            return;
        }
        let changed_state = {
            let mut guard = self.write();
            let prev = guard.room_state.room_like_count.unwrap_or(0);
            if count > prev {
                guard.room_state.room_like_count = Some(count);
                Some(guard.room_state.clone())
            } else {
                None
            }
        };
        if let Some(state) = changed_state {
            self.broadcast_room_state(state);
        }
    }

    /// Broadcast an event in real time to `/ws` subscribers while keeping the `Snapshot`
    /// ring buffer focused on core visual events (`chat`, `gift`, `superchat`, `guard`).
    pub fn push_event(&self, event: &RawBiliEvent) {
        self.push_event_with_meta(event, None, None);
    }

    /// Broadcast an event in real time to `/ws` subscribers with optional protocol metadata
    /// (such as `INTERACT_WORD` / `INTERACT_WORD_V2` contribution value score and `relation_tail`).
    pub fn push_event_with_meta(
        &self,
        event: &RawBiliEvent,
        contribution: Option<u64>,
        relation_tail: Option<RelationTail>,
    ) {
        if event.kind == "like_update" {
            if let Some(count) = event.room_like_count {
                self.update_room_like_count(count);
            }
            return;
        }
        if matches!(
            event.kind.as_str(),
            "combo_end" | "room_info" | "session_end"
        ) {
            return;
        }

        let mut item_opt = (event.kind != "enter" || self.show_enter)
            .then(|| SnapshotItem::from_raw(event, self.show_medal, contribution, relation_tail));

        let keep_in_history = self.max_history > 0 && is_snapshot_history_kind(&event.kind);
        let state_update = {
            let mut guard = self.write();
            let mut state_changed = false;

            if guard.room_state.room_uname.is_empty() && !event.room_uname.is_empty() {
                guard.room_state.room_uname = event.room_uname.clone();
                guard.room_info.uname = event.room_uname.clone();
                state_changed = true;
            }
            if matches!(event.kind.as_str(), "live" | "preparing") {
                let is_live = event.kind == "live";
                guard.room_info.live_status = if is_live { 1 } else { 0 };
                if !is_live {
                    guard.room_info.start_time = None;
                } else if event.start_time.is_some_and(|t| t > 0) {
                    guard.room_info.start_time = event.start_time;
                }
                let next_start = resolve_live_start(
                    is_live,
                    guard.room_info.start_time,
                    guard.room_state.live_start_time,
                )
                .or_else(|| is_live.then(|| now_unix_ms() / 1000));
                if guard.room_state.is_live != is_live
                    || guard.room_state.live_start_time != next_start
                {
                    guard.room_state.is_live = is_live;
                    guard.room_state.live_start_time = next_start;
                    state_changed = true;
                }
            }

            if let Some(ref mut item) = item_opt {
                item.id = guard.next_id;
                guard.next_id = guard.next_id.saturating_add(1);
                if keep_in_history {
                    if guard.history.len() >= self.max_history {
                        guard.history.pop_front();
                    }
                    guard.history.push_back(item.clone());
                }
            }

            state_changed.then(|| guard.room_state.clone())
        };

        if let Some(state) = state_update {
            self.broadcast_room_state(state);
        }

        if let Some(item) = item_opt
            && self.ws_tx.receiver_count() > 0
        {
            let _ = self.ws_tx.send(ChannelAMessage::Event(Box::new(item)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::sample_event;

    #[test]
    fn test_ring_buffer_protection_and_realtime_broadcast() {
        let hub = StateHub::new(&FeedConfig {
            max_history: 2,
            show_enter: true,
            show_medal: true,
        });
        let mut ws_rx = hub.subscribe_ws();
        hub.reset_room(21452505, "主播A".into(), "杂谈".into(), false, true);
        assert!(matches!(ws_rx.try_recv(), Ok(ChannelAMessage::Snapshot(_))));

        let mut gift = sample_event(6, "gift", "牛哇 x1");
        gift.batch_combo_id = Some("combo:gift:1".into());
        gift.combo_stay_time = 5;
        for ev in [
            sample_event(1, "chat", "one"),
            sample_event(2, "like", "赞"),
            RawBiliEvent {
                msg_type: Some(1),
                ..sample_event(3, "enter", "")
            },
            RawBiliEvent {
                msg_type: Some(4),
                ..sample_event(4, "special_follow", "特关")
            },
            RawBiliEvent {
                msg_type: Some(5),
                ..sample_event(5, "mutual_follow", "互粉")
            },
            gift,
            sample_event(7, "superchat", "加油"),
        ] {
            hub.push_event(&ev);
        }

        for kind in [
            "chat",
            "like",
            "enter",
            "special_follow",
            "mutual_follow",
            "gift",
            "superchat",
        ] {
            let ChannelAMessage::Event(it) = ws_rx.try_recv().unwrap() else {
                panic!("{kind}")
            };
            assert_eq!(it.kind, kind);
            if kind == "gift" {
                assert!(
                    it.batch_combo_id.as_deref() == Some("combo:gift:1") && it.combo_stay_time == 5
                );
            }
        }
        let snap = hub.snapshot();
        assert!(snap.room_title == "杂谈" && snap.items.len() == 2);
        assert!(snap.items[0].kind == "gift" && snap.items[1].kind == "superchat");

        hub.reset_room(999, "主播B".into(), "歌回".into(), true, true);
        let s2 = hub.snapshot();
        assert!(s2.room_id == 999 && s2.room_title == "歌回" && s2.items.is_empty() && s2.is_live);
    }

    #[test]
    fn test_live_and_preparing_watch_updates_and_flags() {
        let hub = StateHub::new(&FeedConfig::default());
        let rx = hub.subscribe_room_state();
        let mut ws_rx = hub.subscribe_ws();

        hub.reset_room(21452505, "主播A".into(), "原标题".into(), false, true);
        assert!(
            !rx.borrow().is_live && matches!(ws_rx.try_recv(), Ok(ChannelAMessage::Snapshot(_)))
        );

        hub.push_event(&sample_event(1, "live", "直播开始"));
        assert!(rx.borrow().is_live);
        assert!(matches!(ws_rx.try_recv(), Ok(ChannelAMessage::RoomState(s)) if s.is_live));
        assert!(matches!(ws_rx.try_recv(), Ok(ChannelAMessage::Event(_))));

        hub.update_room_state(true, true, None, Some("新标题".into()));
        assert_eq!(rx.borrow().room_title, "新标题");
        assert!(
            matches!(ws_rx.try_recv(), Ok(ChannelAMessage::RoomState(s)) if s.room_title == "新标题")
        );

        hub.push_event(&sample_event(2, "preparing", "直播结束"));
        assert!(!rx.borrow().is_live);
        assert!(matches!(ws_rx.try_recv(), Ok(ChannelAMessage::RoomState(s)) if !s.is_live));

        // show_enter = false & show_medal = false
        let hub2 = StateHub::new(&FeedConfig {
            max_history: 10,
            show_enter: false,
            show_medal: false,
        });
        let mut rx2 = hub2.subscribe_ws();
        hub2.reset_room(21452505, "主播A".into(), String::new(), true, true);
        let _ = rx2.try_recv();
        hub2.push_event(&sample_event(1, "enter", ""));
        assert!(rx2.try_recv().is_err());
        hub2.push_event(&sample_event(2, "chat", "hello"));
        let ChannelAMessage::Event(chat) = rx2.try_recv().unwrap() else {
            panic!("chat")
        };
        assert!(chat.medal_name.is_none() && chat.medal_level.is_none());
    }
}
