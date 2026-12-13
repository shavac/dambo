use crate::{
    config::EventConfig,
    model::{ChannelBMessage, EventBatchData, EventItem, RawBiliEvent, now_unix_ms},
};
use std::{
    collections::{HashMap, VecDeque},
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    sync::{Notify, broadcast},
    time::{Instant, MissedTickBehavior},
};
use tokio_util::sync::CancellationToken;

const MAX_ACTIVE_COMBOS: usize = 512;

pub fn effective_chat_char_count(content: &str) -> usize {
    let (mut count, mut prev, mut run) = (0usize, None, 0usize);
    let mut feed = |slice: &str| {
        for ch in slice
            .chars()
            .filter(|c| !c.is_whitespace())
            .flat_map(char::to_lowercase)
        {
            if Some(ch) == prev {
                run += 1;
            } else {
                count += if run >= 3 { 1 } else { run };
                (prev, run) = (Some(ch), 1);
            }
        }
    };
    let mut rest = content;
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix('[') {
            match after.find(['[', ']']) {
                None => {
                    feed(rest);
                    break;
                }
                Some(rel) if after.as_bytes()[rel] == b']' && rel > 0 => rest = &after[rel + 1..],
                Some(rel) => {
                    let adv = if after.as_bytes()[rel] == b']' {
                        2
                    } else {
                        1 + rel
                    };
                    feed(&rest[..adv]);
                    rest = &rest[adv..];
                }
            }
        } else {
            let split = rest.find('[').unwrap_or(rest.len());
            feed(&rest[..split]);
            rest = &rest[split..];
        }
    }
    count + if run >= 3 { 1 } else { run }
}

pub fn is_passthrough_chat(ev: &RawBiliEvent, min_chars: usize) -> bool {
    ev.dm_type.unwrap_or(0) == 0
        && ev.emoticon.is_none()
        && effective_chat_char_count(&ev.content) >= min_chars
}

pub fn normalize_short_chat_key(content: &str) -> String {
    let mut out = String::with_capacity(content.len());
    let mut prev = None;
    for ch in content.trim().to_lowercase().chars() {
        if Some(ch) != prev {
            out.push(ch);
            prev = Some(ch);
        }
    }
    out
}

fn ingress_tier(ev: &RawBiliEvent, min_chars: usize) -> u8 {
    match ev.kind.as_str() {
        "superchat" | "super_chat" | "guard" | "live" | "preparing" | "room_change"
        | "room_silent" | "superchat_delete" | "room_block" | "warning" | "cut_off"
        | "reconnected" | "combo_end" | "room_info" => 4,
        "gift" | "guard_enter" => 3,
        "follow" | "share" | "special_follow" | "mutual_follow" => 2,
        "chat" => u8::from(is_passthrough_chat(ev, min_chars)) + 1,
        "enter" => u8::from(ev.medal_level.unwrap_or(0) > 0),
        "like" => 0,
        _ => 1,
    }
}

pub struct BackpressureQueue {
    capacity: usize,
    min_passthrough_chars: usize,
    inner: Mutex<VecDeque<(RawBiliEvent, u8)>>,
    notify: Notify,
}

impl BackpressureQueue {
    pub fn new(capacity: usize, min_passthrough_chars: usize) -> Self {
        let cap = capacity.max(1);
        Self {
            capacity: cap,
            min_passthrough_chars,
            inner: Mutex::new(VecDeque::with_capacity(cap)),
            notify: Notify::new(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, VecDeque<(RawBiliEvent, u8)>> {
        self.inner.lock().expect("BackpressureQueue poisoned")
    }
    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.lock().len()
    }
    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    pub fn clear(&self) {
        self.lock().clear();
    }

    pub fn push(&self, ev: RawBiliEvent) -> bool {
        let tier = ingress_tier(&ev, self.min_passthrough_chars);
        let accepted = {
            let mut q = self.lock();
            if q.len() >= self.capacity {
                let victim = q
                    .iter()
                    .enumerate()
                    .filter(|&(_, &(_, t))| t < tier)
                    .min_by_key(|&(_, &(_, t))| t)
                    .map(|(i, _)| i);
                if let Some(idx) = victim {
                    q.remove(idx);
                    q.push_back((ev, tier));
                    true
                } else if tier == 4 {
                    let hard_cap = self.capacity.saturating_mul(2);
                    if q.len() >= hard_cap {
                        q.pop_front();
                    }
                    q.push_back((ev, tier));
                    true
                } else {
                    false
                }
            } else {
                q.push_back((ev, tier));
                true
            }
        };
        if accepted {
            self.notify.notify_one();
        }
        accepted
    }

    pub async fn pop(&self) -> RawBiliEvent {
        loop {
            if let Some((ev, _)) = self.lock().pop_front() {
                return ev;
            }
            self.notify.notified().await;
        }
    }
}

fn item_from_raw(ev: RawBiliEvent, face: Option<String>, count: u32) -> EventItem {
    let sample_users = if !ev.uname.is_empty() {
        vec![ev.uname.clone()]
    } else {
        Vec::new()
    };
    EventItem {
        seq: ev.seq,
        kind: ev.kind,
        msg_type: ev.msg_type,
        uid: ev.uid,
        uname: ev.uname,
        face,
        medal_level: ev.medal_level.unwrap_or(0),
        content: ev.content,
        count,
        sample_users,
        price: ev.price,
        guard_level: ev.guard_level,
        batch_combo_id: ev.batch_combo_id,
        ids: ev.ids,
        ..Default::default()
    }
}

#[derive(Default)]
struct Reservoir {
    events: Vec<EventItem>,
    like_idx: Option<usize>,
    chat_indices: HashMap<String, usize>,
}

impl Reservoir {
    fn clear(&mut self) {
        self.events.clear();
        self.like_idx = None;
        self.chat_indices.clear();
        if self.chat_indices.capacity() > 256 {
            self.chat_indices.shrink_to_fit();
        }
    }

    fn merge(&mut self, idx: usize, seq: u64, medal: u32, uname: &str) {
        let t = &mut self.events[idx];
        t.count = t.count.saturating_add(1);
        t.seq = t.seq.max(seq);
        t.medal_level = t.medal_level.max(medal);
        if !uname.is_empty()
            && t.sample_users.len() < 5
            && !t.sample_users.iter().any(|u| u == uname)
        {
            t.sample_users.push(uname.into());
        }
    }

    fn push(&mut self, mut ev: RawBiliEvent, dedup: bool) {
        let medal = ev.medal_level.unwrap_or(0);
        match ev.kind.as_str() {
            "like" => {
                if let Some(idx) = self.like_idx {
                    return self.merge(idx, ev.seq, medal, &ev.uname);
                }
                self.like_idx = Some(self.events.len());
                if ev.content.is_empty() {
                    ev.content = "为主播点赞了".into();
                }
                ev.price = 0;
                self.events.push(item_from_raw(ev, None, 1));
            }
            "chat" if dedup => {
                let key = normalize_short_chat_key(&ev.content);
                if let Some(&idx) = self.chat_indices.get(&key) {
                    self.merge(idx, ev.seq, medal, &ev.uname);
                } else {
                    self.chat_indices.insert(key, self.events.len());
                    ev.price = 0;
                    self.events.push(item_from_raw(ev, None, 1));
                }
            }
            _ => self.events.push(item_from_raw(ev, None, 1)),
        }
    }

    fn drain(&mut self) -> Vec<EventItem> {
        self.like_idx = None;
        self.chat_indices.clear();
        if self.chat_indices.capacity() > 256 {
            self.chat_indices.shrink_to_fit();
        }
        std::mem::take(&mut self.events)
    }
}

struct ComboBucket {
    ev: RawBiliEvent,
    gift_name: String,
    total_num: u32,
    first_seen_at: Instant,
    deadline: Instant,
}

fn combo_id(ev: &RawBiliEvent) -> Option<&str> {
    ev.batch_combo_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn gift_base_name(content: &str) -> String {
    if let Some((name, suf)) = content.rsplit_once(" x")
        && suf.chars().all(|c| c.is_ascii_digit())
    {
        return name.trim().into();
    }
    content.trim().into()
}

pub struct EventEngine {
    pub window_ms: u64,
    pub dedup_enabled: bool,
    pub min_passthrough_chars: usize,
    pub max_combo_wait_secs: u64,
    queue: Arc<BackpressureQueue>,
    tx: broadcast::Sender<ChannelBMessage>,
    room_meta: Arc<RwLock<(u64, String)>>,
    next_batch_id: Arc<AtomicU64>,
    generation: Arc<AtomicU64>,
}

impl EventEngine {
    pub fn new(cfg: &EventConfig) -> Self {
        let (tx, _) = broadcast::channel(512);
        let q = BackpressureQueue::new(cfg.buffer_capacity, cfg.min_passthrough_chars);
        Self {
            window_ms: cfg.window_ms,
            dedup_enabled: cfg.dedup_enabled,
            min_passthrough_chars: cfg.min_passthrough_chars,
            max_combo_wait_secs: cfg.max_combo_wait_secs,
            queue: Arc::new(q),
            tx,
            room_meta: Arc::new(RwLock::new((0, String::new()))),
            next_batch_id: Arc::new(AtomicU64::new(1)),
            generation: Arc::new(AtomicU64::new(0)),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ChannelBMessage> {
        self.tx.subscribe()
    }
    pub fn sender(&self) -> broadcast::Sender<ChannelBMessage> {
        self.tx.clone()
    }
    pub fn enqueue(&self, ev: RawBiliEvent) -> bool {
        self.queue.push(ev)
    }
    pub fn emit_room_info(&self, ev: RawBiliEvent) {
        let _ = self.tx.send(ChannelBMessage::RoomInfo(Box::new(ev)));
    }
    pub fn set_room(&self, room_id: u64, room_uname: String) {
        *self.room_meta.write().expect("EventEngine poisoned") = (room_id, room_uname);
        self.queue.clear();
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    fn sync_gen(
        &self,
        seen: &mut u64,
        res: &mut Reservoir,
        combos: &mut HashMap<String, ComboBucket>,
    ) -> bool {
        let cur = self.generation.load(Ordering::SeqCst);
        if cur != *seen {
            res.clear();
            combos.clear();
            if combos.capacity() > 128 {
                combos.shrink_to_fit();
            }
            *seen = cur;
            return true;
        }
        false
    }

    pub async fn run(&self, cancel: CancellationToken) {
        let (mut res, mut combos) = (Reservoir::default(), HashMap::new());
        let period = Duration::from_millis(self.window_ms.max(50));
        let mut iv = tokio::time::interval_at(Instant::now() + period, period);
        iv.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut seen = self.generation.load(Ordering::SeqCst);

        loop {
            let next_dl = combos.values().map(|b: &ComboBucket| b.deadline).min();
            tokio::select! {
                _ = cancel.cancelled() => break,
                ev = self.queue.pop() => {
                    self.sync_gen(&mut seen, &mut res, &mut combos);
                    self.dispatch(ev, &mut res, &mut combos);
                }
                _ = iv.tick() => {
                    if !self.sync_gen(&mut seen, &mut res, &mut combos) && !res.events.is_empty() {
                        self.emit_batch(res.drain(), 0, now_unix_ms(), None);
                    }
                }
                _ = async {
                    match next_dl {
                        Some(dl) => tokio::time::sleep_until(dl).await,
                        None => std::future::pending::<()>().await,
                    }
                } => {
                    let now = Instant::now();
                    for (id, b) in combos.extract_if(|_, b| b.deadline <= now) {
                        self.emit_combo(id, b);
                    }
                }
            }
        }
    }

    fn dispatch(
        &self,
        ev: RawBiliEvent,
        res: &mut Reservoir,
        combos: &mut HashMap<String, ComboBucket>,
    ) {
        match ev.kind.as_str() {
            "room_info" => self.emit_room_info(ev),
            "combo_end" => {
                if let Some(id) = combo_id(&ev)
                    && let Some((k, b)) = combos.remove_entry(id)
                {
                    self.emit_combo(k, b);
                }
            }
            "chat" if is_passthrough_chat(&ev, self.min_passthrough_chars) => {
                self.emit_single(ev, 1)
            }
            "chat" | "like" => res.push(ev, self.dedup_enabled),
            "enter" | "follow" | "share" | "special_follow" | "mutual_follow" | "guard_enter" => {
                self.emit_single(ev, 1);
            }
            "gift" => {
                let Some(cid) = (ev.combo_stay_time > 0).then(|| combo_id(&ev)).flatten() else {
                    return self.emit_single(ev, 1);
                };
                let (now, stay) = (Instant::now(), Duration::from_secs(ev.combo_stay_time));
                let max_w = Duration::from_secs(self.max_combo_wait_secs.max(1));
                let num = ev.num.unwrap_or(1).max(1);
                if let Some(b) = combos.get_mut(cid) {
                    b.total_num = b.total_num.saturating_add(num);
                    b.ev.price = b.ev.price.saturating_add(ev.price);
                    if b.ev.face.is_none() {
                        b.ev.face = ev.face;
                    }
                    (b.ev.seq, b.ev.timestamp) = (ev.seq, ev.timestamp);
                    let m =
                        b.ev.medal_level
                            .unwrap_or(0)
                            .max(ev.medal_level.unwrap_or(0));
                    b.ev.medal_level = Some(m);
                    b.deadline = (now + stay).min(b.first_seen_at + max_w);
                } else {
                    if combos.len() >= MAX_ACTIVE_COMBOS
                        && let Some(oldest_key) = combos
                            .iter()
                            .min_by_key(|(_, b)| b.deadline)
                            .map(|(k, _)| k.clone())
                        && let Some((k, b)) = combos.remove_entry(&oldest_key)
                    {
                        self.emit_combo(k, b);
                    }
                    let (cid, gift_name) = (cid.to_string(), gift_base_name(&ev.content));
                    let b = ComboBucket {
                        ev,
                        gift_name,
                        total_num: num,
                        first_seen_at: now,
                        deadline: (now + stay).min(now + max_w),
                    };
                    combos.insert(cid, b);
                }
            }
            _ if ingress_tier(&ev, self.min_passthrough_chars) == 4 => self.emit_single(ev, 2),
            _ => res.push(ev, self.dedup_enabled),
        }
    }

    fn emit_combo(&self, cid: String, mut b: ComboBucket) {
        let ts = if b.ev.timestamp > 0 {
            b.ev.timestamp
        } else {
            now_unix_ms()
        };
        let ov = (b.ev.room_id > 0).then(|| (b.ev.room_id, std::mem::take(&mut b.ev.room_uname)));
        let face = (b.ev.price > 0).then(|| b.ev.face.take()).flatten();
        b.ev.kind = "gift".into();
        b.ev.content = format!("{} x{}", b.gift_name, b.total_num);
        b.ev.batch_combo_id = Some(cid);
        self.emit_batch(vec![item_from_raw(b.ev, face, b.total_num)], 1, ts, ov);
    }

    fn emit_single(&self, mut ev: RawBiliEvent, prio: u8) {
        let ts = if ev.timestamp > 0 {
            ev.timestamp
        } else {
            now_unix_ms()
        };
        let keep = ev.is_paid_event_for_face();
        let face = ev.face.take().filter(|_| keep);
        let count = if ev.kind == "gift" {
            ev.num.unwrap_or(1).max(1)
        } else {
            1
        };
        let ov = (ev.room_id > 0).then(|| (ev.room_id, std::mem::take(&mut ev.room_uname)));
        self.emit_batch(vec![item_from_raw(ev, face, count)], prio, ts, ov);
    }

    fn emit_batch(
        &self,
        events: Vec<EventItem>,
        priority: u8,
        timestamp: u64,
        ov: Option<(u64, String)>,
    ) {
        let (room_id, room_uname) = match ov {
            Some((id, name)) if !name.is_empty() => (id, name),
            ov => {
                let meta = self.room_meta.read().expect("EventEngine poisoned");
                match ov {
                    Some((id, _)) => (id, meta.1.clone()),
                    None => meta.clone(),
                }
            }
        };
        let batch_id = self.next_batch_id.fetch_add(1, Ordering::Relaxed);
        let data = EventBatchData {
            batch_id,
            room_id,
            room_uname,
            priority,
            timestamp,
            events,
        };
        let _ = self.tx.send(ChannelBMessage::EventBatch(data));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::sample_event;

    fn mk(seq: u64, kind: &str, content: &str, medal: Option<u32>, price: u64) -> RawBiliEvent {
        RawBiliEvent {
            uid: seq,
            uname: format!("u{seq}"),
            face: Some("https://face/x.jpg".into()),
            medal_level: medal,
            price,
            ..sample_event(seq, kind, content)
        }
    }

    #[test]
    fn test_char_count_normalization_and_backpressure() {
        assert_eq!(effective_chat_char_count("好耶 [喝彩] 冲啊"), 4);
        assert_eq!(effective_chat_char_count("66666"), 1);
        assert_eq!(normalize_short_chat_key("  WWWWW "), "w");

        let q = BackpressureQueue::new(2, 4);
        assert!(q.is_empty());
        assert!(q.push(mk(1, "like", "赞", None, 0)) && q.push(mk(2, "chat", "hi", None, 0)));
        assert!(q.push(mk(3, "gift", "花 x1", None, 100)) && q.len() == 2);
        assert!(!q.push(mk(4, "like", "赞", None, 0)));
        assert!(q.push(mk(5, "superchat", "SC", None, 30_000)));
        assert!(q.push(mk(6, "guard", "上舰", None, 198_000)) && q.len() == 2);
        assert!(q.push(mk(7, "live", "开播", None, 0)) && q.len() == 3);
        assert!(q.push(mk(8, "live", "开播2", None, 0)) && q.len() == 4);
        assert!(q.push(mk(9, "live", "开播3", None, 0)) && q.len() == 4);
    }

    #[tokio::test]
    async fn test_shaping_reservoir_and_combo() {
        let cfg = EventConfig {
            window_ms: 100,
            max_combo_wait_secs: 2,
            ..Default::default()
        };
        let ee = Arc::new(EventEngine::new(&cfg));
        ee.set_room(21452505, "主播A".into());
        let (mut rx, cancel) = (ee.subscribe(), CancellationToken::new());
        let (e2, c2) = (ee.clone(), cancel.clone());
        let handle = tokio::spawn(async move { e2.run(c2).await });

        ee.enqueue(mk(1, "superchat", "加油", Some(20), 30_000));
        ee.enqueue(mk(2, "chat", "666", Some(3), 0));
        ee.enqueue(mk(3, "chat", "66666", Some(6), 0));
        let mut g = mk(4, "gift", "小心心 x2", Some(5), 200);
        (g.num, g.batch_combo_id, g.combo_stay_time) = (Some(2), Some("c1".into()), 5);
        ee.enqueue(g);
        ee.enqueue(RawBiliEvent {
            kind: "combo_end".into(),
            batch_combo_id: Some("c1".into()),
            ..Default::default()
        });

        async fn next(rx: &mut broadcast::Receiver<ChannelBMessage>) -> EventBatchData {
            let msg = tokio::time::timeout(Duration::from_secs(1), rx.recv())
                .await
                .unwrap()
                .unwrap();
            let ChannelBMessage::EventBatch(b) = msg else {
                panic!("expected batch")
            };
            b
        }
        let b1 = next(&mut rx).await;
        assert_eq!((b1.priority, b1.events[0].kind.as_str()), (2, "superchat"));
        assert!(b1.events[0].face.is_some());
        let b2 = next(&mut rx).await;
        assert_eq!(
            (b2.priority, b2.events[0].count, b2.events[0].price),
            (1, 2, 200)
        );
        let b3 = next(&mut rx).await;
        assert_eq!(
            (b3.priority, b3.events[0].count, b3.events[0].medal_level),
            (0, 2, 6)
        );
        assert!(b3.events[0].face.is_none());

        cancel.cancel();
        let _ = handle.await;
    }
}
