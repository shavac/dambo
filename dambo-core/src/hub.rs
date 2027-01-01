use crate::config::FeedConfig;
use crate::model::{
    ChannelAMessage, MedalColors, RawBiliEvent, RelationTail, RoomInfoSnapshot, RoomStateSnapshot,
    SnapshotData, SnapshotItem, now_unix_ms,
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

fn resolve_live_start(is_live: bool, info_start: Option<u64>, prev: Option<u64>) -> Option<u64> {
    is_live
        .then(|| info_start.filter(|&t| t > 0).or(prev))
        .flatten()
}

fn state_to_snapshot(s: RoomStateSnapshot, items: Vec<SnapshotItem>) -> SnapshotData {
    SnapshotData {
        room_id: s.room_id,
        room_uname: s.room_uname,
        room_title: s.room_title,
        is_live: s.is_live,
        connected: s.connected,
        live_start_time: s.live_start_time,
        room_like_count: s.room_like_count,
        items,
    }
}

impl HubInner {
    fn apply_live_transition(
        &mut self,
        is_live: bool,
        start_override: Option<u64>,
        fallback_now: bool,
    ) -> bool {
        self.room_info.live_status = u8::from(is_live);
        if !is_live {
            self.room_info.start_time = None;
        } else if start_override.is_some_and(|t| t > 0) {
            self.room_info.start_time = start_override;
        }
        let mut next = resolve_live_start(
            is_live,
            self.room_info.start_time,
            self.room_state.live_start_time,
        );
        if fallback_now && next.is_none() && is_live {
            next = Some(now_unix_ms() / 1000);
        }
        let dirty = self.room_state.is_live != is_live || self.room_state.live_start_time != next;
        self.room_state.is_live = is_live;
        self.room_state.live_start_time = next;
        dirty
    }
}

impl SnapshotItem {
    pub(crate) fn from_raw(
        e: &RawBiliEvent,
        show_medal: bool,
        contribution: Option<u64>,
        relation_tail: Option<RelationTail>,
        medal_colors: Option<MedalColors>,
    ) -> Self {
        let (medal_name, medal_level, medal_room_id, medal_colors) = if show_medal {
            (
                e.medal_name.clone(),
                e.medal_level,
                e.medal_room_id,
                medal_colors,
            )
        } else {
            (None, None, None, None)
        };
        Self {
            id: 0,
            seq: e.seq,
            room_id: e.room_id,
            kind: e.kind.clone(),
            msg_type: e.msg_type,
            uid: e.uid,
            uname: e.uname.clone(),
            face: e.face.clone(),
            medal_name,
            medal_level,
            medal_room_id,
            medal_colors,
            is_admin: e.is_admin,
            contribution,
            relation_tail,
            content: e.content.clone(),
            emoticon: e.emoticon.clone(),
            emots: e.emots.clone(),
            price: e.price,
            num: e.num,
            guard_level: e.guard_level,
            ids: e.ids.clone(),
            batch_combo_id: e.batch_combo_id.clone(),
            combo_stay_time: e.combo_stay_time,
            timestamp: e.timestamp,
        }
    }
}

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
        let initial = RoomStateSnapshot::default();
        let (ws_tx, _) = broadcast::channel(512);
        let (room_state_tx, _) = watch::channel(initial.clone());
        Self {
            inner: RwLock::new(HubInner {
                room_state: initial,
                room_info: RoomInfoSnapshot::default(),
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
        self.inner.read().expect("StateHub poisoned")
    }
    fn write(&self) -> RwLockWriteGuard<'_, HubInner> {
        self.inner.write().expect("StateHub poisoned")
    }

    pub fn snapshot(&self) -> SnapshotData {
        let (room, items) = self.session_snapshot();
        state_to_snapshot(room, items)
    }
    pub(crate) fn session_snapshot(&self) -> (RoomStateSnapshot, Vec<SnapshotItem>) {
        let g = self.read();
        (g.room_state.clone(), g.history.iter().cloned().collect())
    }
    pub fn room_state(&self) -> RoomStateSnapshot {
        self.read().room_state.clone()
    }
    pub fn room_info(&self) -> RoomInfoSnapshot {
        self.read().room_info.clone()
    }
    pub fn room_info_event(&self) -> RawBiliEvent {
        RawBiliEvent::from_room_info(&self.room_info(), now_unix_ms())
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

    pub fn set_room_info(&self, info: RoomInfoSnapshot, connected: bool) {
        let changed = {
            let mut g = self.write();
            g.room_info = info.clone();
            let is_live = info.is_live();
            let next = RoomStateSnapshot {
                room_id: info.room_id,
                room_uname: info.uname,
                room_title: info.title,
                is_live,
                connected,
                live_start_time: resolve_live_start(
                    is_live,
                    info.start_time,
                    g.room_state.live_start_time,
                ),
                room_like_count: (g.room_state.room_id == info.room_id)
                    .then_some(g.room_state.room_like_count)
                    .flatten(),
            };
            (next != g.room_state).then(|| {
                g.room_state = next.clone();
                next
            })
        };
        if let Some(state) = changed {
            self.broadcast_room_state(state);
        }
    }

    pub fn reset_room(
        &self,
        room_id: u64,
        uname: String,
        title: String,
        is_live: bool,
        connected: bool,
    ) {
        let state = RoomStateSnapshot {
            room_id,
            room_uname: uname.clone(),
            room_title: title.clone(),
            is_live,
            connected,
            ..Default::default()
        };
        let snap =
            (self.ws_tx.receiver_count() > 0).then(|| state_to_snapshot(state.clone(), Vec::new()));
        {
            let mut g = self.write();
            g.history.clear();
            g.room_info = RoomInfoSnapshot {
                room_id,
                uname,
                title,
                live_status: u8::from(is_live),
                ..Default::default()
            };
            g.room_state = state.clone();
        }
        self.room_state_tx.send_replace(state);
        if let Some(s) = snap {
            let _ = self.ws_tx.send(ChannelAMessage::Snapshot(s));
        }
    }

    pub fn update_room_state(
        &self,
        is_live: bool,
        connected: bool,
        room_uname: Option<String>,
        room_title: Option<String>,
    ) {
        let changed = {
            let mut g = self.write();
            let mut dirty = g.apply_live_transition(is_live, None, false)
                || g.room_state.connected != connected;
            g.room_state.connected = connected;
            if let Some(u) = room_uname.filter(|s| !s.is_empty()) {
                dirty |= g.room_state.room_uname != u;
                g.room_state.room_uname = u.clone();
                g.room_info.uname = u;
            }
            if let Some(t) = room_title.filter(|s| !s.is_empty()) {
                dirty |= g.room_state.room_title != t;
                g.room_state.room_title = t.clone();
                g.room_info.title = t;
            }
            dirty.then(|| g.room_state.clone())
        };
        if let Some(state) = changed {
            self.broadcast_room_state(state);
        }
    }

    pub fn update_room_like_count(&self, count: u64) {
        if count == 0 {
            return;
        }
        let changed = {
            let mut g = self.write();
            (count > g.room_state.room_like_count.unwrap_or(0)).then(|| {
                g.room_state.room_like_count = Some(count);
                g.room_state.clone()
            })
        };
        if let Some(state) = changed {
            self.broadcast_room_state(state);
        }
    }

    pub fn push_event(&self, event: &RawBiliEvent) {
        self.push_event_with_meta(event, None, None, None);
    }

    /// Broadcast a transient `session_reset` event (`reason`: `"new" | "clear" | "live"`)
    /// on the real-time WebSocket stream without polluting `history`.
    pub fn broadcast_session_reset(&self, room_id: u64, session_id: u64, reason: &str) {
        let item = SnapshotItem {
            room_id,
            kind: "session_reset".into(),
            content: reason.into(),
            ids: (session_id > 0).then(|| vec![session_id]),
            timestamp: now_unix_ms(),
            ..Default::default()
        };
        let _ = self.ws_tx.send(ChannelAMessage::Event(Box::new(item)));
    }

    pub fn push_event_with_meta(
        &self,
        event: &RawBiliEvent,
        contribution: Option<u64>,
        relation_tail: Option<RelationTail>,
        medal_colors: Option<MedalColors>,
    ) {
        if event.kind == "like_update" {
            if let Some(c) = event.room_like_count {
                self.update_room_like_count(c);
            }
            return;
        }
        if matches!(event.kind.as_str(), "combo_end" | "room_info") {
            return;
        }
        let mut item_opt = (event.kind != "enter" || self.show_enter).then(|| {
            SnapshotItem::from_raw(
                event,
                self.show_medal,
                contribution,
                relation_tail,
                medal_colors,
            )
        });
        let keep = self.max_history > 0
            && matches!(event.kind.as_str(), "chat" | "gift" | "superchat" | "guard");
        let state_update = {
            let mut g = self.write();
            let mut changed = false;
            if g.room_state.room_uname.is_empty() && !event.room_uname.is_empty() {
                g.room_state.room_uname = event.room_uname.clone();
                g.room_info.uname = event.room_uname.clone();
                changed = true;
            }
            if matches!(event.kind.as_str(), "live" | "preparing") {
                changed |= g.apply_live_transition(event.kind == "live", event.start_time, true);
            }
            if let Some(ref mut item) = item_opt {
                item.id = g.next_id;
                g.next_id = g.next_id.saturating_add(1);
                if keep {
                    if g.history.len() >= self.max_history {
                        g.history.pop_front();
                    }
                    g.history.push_back(item.clone());
                }
            }
            changed.then(|| g.room_state.clone())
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
    fn test_hub_ring_buffer_broadcast_and_live_transitions() {
        let hub = StateHub::new(&FeedConfig {
            max_history: 2,
            show_enter: false,
            show_medal: false,
        });
        let (rx, mut ws_rx) = (hub.subscribe_room_state(), hub.subscribe_ws());

        hub.reset_room(21452505, "主播A".into(), "杂谈".into(), false, true);
        assert!(matches!(ws_rx.try_recv(), Ok(ChannelAMessage::Snapshot(_))));

        hub.push_event(&sample_event(1, "enter", ""));
        assert!(ws_rx.try_recv().is_err());

        for (seq, k, c) in [
            (2, "chat", "one"),
            (3, "like", "赞"),
            (4, "gift", "牛哇"),
            (5, "superchat", "加油"),
        ] {
            hub.push_event(&sample_event(seq, k, c));
        }
        let ChannelAMessage::Event(chat) = ws_rx.try_recv().unwrap() else {
            panic!("chat")
        };
        assert!(chat.medal_name.is_none());
        let snap = hub.snapshot();
        assert_eq!(snap.items.len(), 2);
        assert_eq!(
            (snap.items[0].kind.as_str(), snap.items[1].kind.as_str()),
            ("gift", "superchat")
        );

        hub.push_event(&sample_event(6, "live", "开播"));
        assert!(rx.borrow().is_live);
        hub.push_event(&sample_event(7, "preparing", "下播"));
        assert!(!rx.borrow().is_live);
    }
}
