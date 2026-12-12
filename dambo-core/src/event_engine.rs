use crate::config::EventConfig;
use crate::model::{ChannelBMessage, EventBatchData, EventItem, RawBiliEvent, now_unix_ms};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tokio::sync::{Notify, broadcast};
use tokio::time::{Instant, MissedTickBehavior};
use tokio_util::sync::CancellationToken;

/// Strip `[emote]` placeholders and whitespace, collapsing consecutive case-insensitive runs
/// of 3+ identical characters into a single effective character (so spam like `66666`, `wwwww`,
/// `哈哈哈哈哈` enters the short-chat reservoir while normal reduplications like `谢谢老板` stay intact).
pub fn effective_chat_char_count(content: &str) -> usize {
    let mut count = 0usize;
    let mut prev: Option<char> = None;
    let mut run_len = 0usize;

    let mut feed_slice = |slice: &str| {
        for ch in slice
            .chars()
            .filter(|c| !c.is_whitespace())
            .flat_map(char::to_lowercase)
        {
            if Some(ch) == prev {
                run_len += 1;
            } else {
                if run_len > 0 {
                    count += if run_len >= 3 { 1 } else { run_len };
                }
                prev = Some(ch);
                run_len = 1;
            }
        }
    };

    // Single-pass zero-allocation scanner mirroring `[[^\[\]]+]` left-to-right.
    let bytes = content.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'[' {
            let Some(rel) = bytes[i + 1..].iter().position(|&b| b == b'[' || b == b']') else {
                feed_slice(&content[i..]);
                break;
            };
            if bytes[i + 1 + rel] == b']' && rel > 0 {
                i += 2 + rel;
                continue;
            }
            let advance = if bytes[i + 1 + rel] == b']' {
                2
            } else {
                1 + rel
            };
            feed_slice(&content[i..i + advance]);
            i += advance;
        } else {
            let next = bytes[i..]
                .iter()
                .position(|&b| b == b'[')
                .map_or(bytes.len(), |rel| i + rel);
            feed_slice(&content[i..next]);
            i = next;
        }
    }

    if run_len > 0 {
        count += if run_len >= 3 { 1 } else { run_len };
    }
    count
}

/// Returns `true` iff a chat message is pure text (`dm_type == 0`, no sticker)
/// with at least `min_passthrough_chars` effective characters.
pub fn is_passthrough_chat(ev: &RawBiliEvent, min_passthrough_chars: usize) -> bool {
    ev.dm_type.unwrap_or(0) == 0
        && ev.emoticon.is_none()
        && effective_chat_char_count(&ev.content) >= min_passthrough_chars
}

/// Normalize short/spam chat text for Reservoir aggregation (trim, lowercase, collapse consecutive duplicate chars).
pub fn normalize_short_chat_key(content: &str) -> String {
    let trimmed = content.trim();
    let mut out = String::with_capacity(trimmed.len());
    let mut prev: Option<char> = None;
    let push_ch = |ch: char| {
        if Some(ch) != prev {
            out.push(ch);
            prev = Some(ch);
        }
    };
    if trimmed.contains('Σ') {
        trimmed.to_lowercase().chars().for_each(push_ch);
    } else {
        trimmed
            .chars()
            .flat_map(char::to_lowercase)
            .for_each(push_ch);
    }
    out
}

const STATIC_INGRESS_TIERS: &[(&str, u8)] = &[
    ("superchat", 4),
    ("super_chat", 4),
    ("guard", 4),
    ("live", 4),
    ("preparing", 4),
    ("room_change", 4),
    ("room_silent", 4),
    ("superchat_delete", 4),
    ("room_block", 4),
    ("warning", 4),
    ("cut_off", 4),
    ("reconnected", 4),
    ("combo_end", 4),
    ("room_info", 4),
    ("gift", 3),
    ("guard_enter", 3),
    ("follow", 2),
    ("share", 2),
    ("special_follow", 2),
    ("mutual_follow", 2),
    ("like", 0),
];

fn ingress_tier(ev: &RawBiliEvent, min_passthrough_chars: usize) -> u8 {
    match ev.kind.as_str() {
        "chat" => u8::from(is_passthrough_chat(ev, min_passthrough_chars)) + 1,
        "enter" => u8::from(ev.medal_level.unwrap_or(0) > 0),
        other => STATIC_INGRESS_TIERS
            .iter()
            .find_map(|&(k, tier)| (k == other).then_some(tier))
            .unwrap_or(1),
    }
}

/// Non-blocking bounded queue enforcing tiered backpressure drop priority:
/// drop `like` / no-medal `enter` first -> then short `chat` / medal `enter` -> NEVER drop Tier-4 events.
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

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.inner.lock().expect("BackpressureQueue poisoned").len()
    }

    #[cfg(test)]
    pub fn is_empty(&self) -> bool {
        self.inner
            .lock()
            .expect("BackpressureQueue poisoned")
            .is_empty()
    }

    pub fn clear(&self) {
        self.inner
            .lock()
            .expect("BackpressureQueue poisoned")
            .clear();
    }

    /// Enqueue an event without blocking. Returns `true` if accepted, `false` if dropped.
    pub fn push(&self, ev: RawBiliEvent) -> bool {
        let incoming_tier = ingress_tier(&ev, self.min_passthrough_chars);
        let accepted = {
            let mut q = self.inner.lock().expect("BackpressureQueue poisoned");
            if q.len() < self.capacity {
                q.push_back((ev, incoming_tier));
                true
            } else {
                let victim = q
                    .iter()
                    .enumerate()
                    .filter(|&(_, &(_, t))| t < incoming_tier)
                    .reduce(|best, cur| if cur.1.1 < best.1.1 { cur } else { best })
                    .map(|(idx, _)| idx);

                if let Some(idx) = victim {
                    q.remove(idx);
                    q.push_back((ev, incoming_tier));
                    true
                } else if incoming_tier == 4 {
                    // Critical events (SC / Guard / Status / ComboEnd) are NEVER dropped
                    q.push_back((ev, incoming_tier));
                    true
                } else {
                    false
                }
            }
        };

        if accepted {
            self.notify.notify_one();
        }
        accepted
    }

    pub async fn pop(&self) -> RawBiliEvent {
        loop {
            {
                let mut q = self.inner.lock().expect("BackpressureQueue poisoned");
                if let Some((ev, _)) = q.pop_front() {
                    return ev;
                }
            }
            self.notify.notified().await;
        }
    }
}

fn initial_sample_users(uname: &str) -> Vec<String> {
    if uname.is_empty() {
        Vec::new()
    } else {
        vec![uname.to_string()]
    }
}

fn event_item_from_raw(ev: RawBiliEvent, face: Option<String>, count: u32) -> EventItem {
    let sample_users = initial_sample_users(&ev.uname);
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
        contribution: None,
        relation_tail: None,
        batch_combo_id: ev.batch_combo_id,
        ids: ev.ids,
    }
}

#[derive(Default)]
struct Reservoir {
    events: Vec<EventItem>,
    like_idx: Option<usize>,
    chat_indices: HashMap<String, usize>,
}

impl Reservoir {
    fn is_empty(&self) -> bool {
        self.events.is_empty()
    }

    fn clear(&mut self) {
        self.events.clear();
        self.like_idx = None;
        self.chat_indices.clear();
    }

    fn push_sample_user(sample_users: &mut Vec<String>, uname: &str) {
        if !uname.is_empty() && sample_users.len() < 5 && !sample_users.iter().any(|u| u == uname) {
            sample_users.push(uname.to_string());
        }
    }

    fn merge_into(&mut self, idx: usize, seq: u64, medal_level: u32, uname: &str) {
        let target = &mut self.events[idx];
        target.count = target.count.saturating_add(1);
        target.seq = target.seq.max(seq);
        target.medal_level = target.medal_level.max(medal_level);
        Self::push_sample_user(&mut target.sample_users, uname);
    }

    fn push(&mut self, mut ev: RawBiliEvent, dedup_enabled: bool) {
        let medal_level = ev.medal_level.unwrap_or(0);
        match ev.kind.as_str() {
            "like" => {
                if let Some(idx) = self.like_idx {
                    self.merge_into(idx, ev.seq, medal_level, &ev.uname);
                    return;
                }
                self.like_idx = Some(self.events.len());
                if ev.content.is_empty() {
                    ev.content = "为主播点赞了".to_string();
                }
                ev.price = 0;
                self.events.push(event_item_from_raw(ev, None, 1));
            }
            "chat" if dedup_enabled => {
                let key = normalize_short_chat_key(&ev.content);
                if let Some(&idx) = self.chat_indices.get(&key) {
                    self.merge_into(idx, ev.seq, medal_level, &ev.uname);
                } else {
                    self.chat_indices.insert(key, self.events.len());
                    ev.price = 0;
                    self.events.push(event_item_from_raw(ev, None, 1));
                }
            }
            _ => self.events.push(event_item_from_raw(ev, None, 1)),
        }
    }

    fn drain_events(&mut self) -> Vec<EventItem> {
        self.like_idx = None;
        self.chat_indices.clear();
        std::mem::take(&mut self.events)
    }
}

struct ComboBucket {
    room_id: u64,
    room_uname: String,
    uid: u64,
    uname: String,
    face: Option<String>,
    medal_level: u32,
    gift_name: String,
    total_num: u32,
    total_price: u64,
    last_seq: u64,
    timestamp: u64,
    first_seen_at: Instant,
    deadline: Instant,
}

fn trimmed_combo_id(ev: &RawBiliEvent) -> Option<&str> {
    ev.batch_combo_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn extract_gift_base_name(content: &str) -> String {
    if let Some((name, suffix)) = content.rsplit_once(" x")
        && suffix.chars().all(|c| c.is_ascii_digit())
    {
        return name.trim().to_string();
    }
    content.trim().to_string()
}

/// Channel B: 3-lane traffic shaper, reservoir aggregator, and dynamic gift combo engine feeding `/ws/ev`.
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
        Self {
            window_ms: cfg.window_ms,
            dedup_enabled: cfg.dedup_enabled,
            min_passthrough_chars: cfg.min_passthrough_chars,
            max_combo_wait_secs: cfg.max_combo_wait_secs,
            queue: Arc::new(BackpressureQueue::new(
                cfg.buffer_capacity,
                cfg.min_passthrough_chars,
            )),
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

    /// Broadcast a `room_info` metadata event directly to `/ws/ev` subscribers.
    pub fn emit_room_info(&self, ev: RawBiliEvent) {
        let _ = self.tx.send(ChannelBMessage::RoomInfo(Box::new(ev)));
    }

    /// Update active room metadata and flush queued pre-switch events.
    pub fn set_room(&self, room_id: u64, room_uname: String) {
        {
            let mut meta = self.room_meta.write().expect("EventEngine meta poisoned");
            *meta = (room_id, room_uname);
        }
        self.queue.clear();
        self.generation.fetch_add(1, Ordering::SeqCst);
    }

    fn sync_generation(
        &self,
        seen_gen: &mut u64,
        reservoir: &mut Reservoir,
        combo_buckets: &mut HashMap<String, ComboBucket>,
    ) -> bool {
        let cur_gen = self.generation.load(Ordering::SeqCst);
        if cur_gen != *seen_gen {
            reservoir.clear();
            combo_buckets.clear();
            *seen_gen = cur_gen;
            return true;
        }
        false
    }

    /// Run the 3-lane event shaping, reservoir flush, and combo deadline loop until cancelled.
    pub async fn run(&self, cancel: CancellationToken) {
        let mut reservoir = Reservoir::default();
        let mut combo_buckets: HashMap<String, ComboBucket> = HashMap::new();
        let period = Duration::from_millis(self.window_ms.max(50));
        let mut interval = tokio::time::interval_at(Instant::now() + period, period);
        interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let mut seen_gen = self.generation.load(Ordering::SeqCst);

        loop {
            let next_combo_deadline = combo_buckets.values().map(|b| b.deadline).min();

            tokio::select! {
                _ = cancel.cancelled() => {
                    break;
                }
                ev = self.queue.pop() => {
                    self.sync_generation(&mut seen_gen, &mut reservoir, &mut combo_buckets);
                    self.dispatch_event(ev, &mut reservoir, &mut combo_buckets);
                }
                _ = interval.tick() => {
                    if self.sync_generation(&mut seen_gen, &mut reservoir, &mut combo_buckets) {
                        continue;
                    }
                    if !reservoir.is_empty() {
                        let events = reservoir.drain_events();
                        self.emit_batch(events, 0, now_unix_ms(), None);
                    }
                }
                _ = async {
                    if let Some(dl) = next_combo_deadline {
                        tokio::time::sleep_until(dl).await;
                    } else {
                        std::future::pending::<()>().await;
                    }
                } => {
                    let now = Instant::now();
                    for (combo_id, bucket) in combo_buckets.extract_if(|_, b| b.deadline <= now) {
                        self.emit_combo_bucket(combo_id, bucket);
                    }
                }
            }
        }
    }

    fn dispatch_event(
        &self,
        ev: RawBiliEvent,
        reservoir: &mut Reservoir,
        combo_buckets: &mut HashMap<String, ComboBucket>,
    ) {
        match ev.kind.as_str() {
            "room_info" => self.emit_room_info(ev),
            "combo_end" => {
                if let Some(combo_id) = trimmed_combo_id(&ev)
                    && let Some((key, bucket)) = combo_buckets.remove_entry(combo_id)
                {
                    self.emit_combo_bucket(key, bucket);
                }
            }
            "chat" if is_passthrough_chat(&ev, self.min_passthrough_chars) => {
                self.emit_single(ev, 1);
            }
            "chat" | "like" => reservoir.push(ev, self.dedup_enabled),
            "enter" | "follow" | "share" | "special_follow" | "mutual_follow" | "guard_enter" => {
                self.emit_single(ev, 1);
            }
            "gift" => {
                let Some(combo_id) = (ev.combo_stay_time > 0)
                    .then(|| trimmed_combo_id(&ev))
                    .flatten()
                else {
                    self.emit_single(ev, 1);
                    return;
                };

                let now = Instant::now();
                let stay = Duration::from_secs(ev.combo_stay_time);
                let max_wait = Duration::from_secs(self.max_combo_wait_secs.max(1));
                let add_num = ev.num.unwrap_or(1).max(1);
                let medal_level = ev.medal_level.unwrap_or(0);

                if let Some(bucket) = combo_buckets.get_mut(combo_id) {
                    bucket.total_num = bucket.total_num.saturating_add(add_num);
                    bucket.total_price = bucket.total_price.saturating_add(ev.price);
                    if bucket.face.is_none() {
                        bucket.face = ev.face;
                    }
                    bucket.last_seq = ev.seq;
                    bucket.timestamp = ev.timestamp;
                    bucket.medal_level = bucket.medal_level.max(medal_level);
                    bucket.deadline = (now + stay).min(bucket.first_seen_at + max_wait);
                } else {
                    let gift_name = extract_gift_base_name(&ev.content);
                    combo_buckets.insert(
                        combo_id.to_string(),
                        ComboBucket {
                            room_id: ev.room_id,
                            room_uname: ev.room_uname,
                            uid: ev.uid,
                            uname: ev.uname,
                            face: ev.face,
                            medal_level,
                            gift_name,
                            total_num: add_num,
                            total_price: ev.price,
                            last_seq: ev.seq,
                            timestamp: ev.timestamp,
                            first_seen_at: now,
                            deadline: (now + stay).min(now + max_wait),
                        },
                    );
                }
            }
            _ if ingress_tier(&ev, self.min_passthrough_chars) == 4 => self.emit_single(ev, 2),
            _ => reservoir.push(ev, self.dedup_enabled),
        }
    }

    fn emit_combo_bucket(&self, batch_combo_id: String, bucket: ComboBucket) {
        let ts = if bucket.timestamp > 0 {
            bucket.timestamp
        } else {
            now_unix_ms()
        };
        let room_override = (bucket.room_id > 0).then_some((bucket.room_id, bucket.room_uname));
        let sample_users = initial_sample_users(&bucket.uname);
        let item = EventItem {
            seq: bucket.last_seq,
            kind: "gift".to_string(),
            uid: bucket.uid,
            uname: bucket.uname,
            face: (bucket.total_price > 0).then_some(bucket.face).flatten(),
            medal_level: bucket.medal_level,
            content: format!("{} x{}", bucket.gift_name, bucket.total_num),
            count: bucket.total_num,
            sample_users,
            price: bucket.total_price,
            batch_combo_id: Some(batch_combo_id),
            ..Default::default()
        };
        self.emit_batch(vec![item], 1, ts, room_override);
    }

    fn emit_single(&self, mut ev: RawBiliEvent, priority: u8) {
        let ts = if ev.timestamp > 0 {
            ev.timestamp
        } else {
            now_unix_ms()
        };
        let keep_face = ev.is_paid_event_for_face();
        let face = ev.face.take().filter(|_| keep_face);
        let count = if ev.kind == "gift" {
            ev.num.unwrap_or(1).max(1)
        } else {
            1
        };
        let room_override =
            (ev.room_id > 0).then(|| (ev.room_id, std::mem::take(&mut ev.room_uname)));
        let item = event_item_from_raw(ev, face, count);
        self.emit_batch(vec![item], priority, ts, room_override);
    }

    fn emit_batch(
        &self,
        events: Vec<EventItem>,
        priority: u8,
        timestamp: u64,
        room_override: Option<(u64, String)>,
    ) {
        let (room_id, room_uname) = match room_override {
            Some((id, name)) if !name.is_empty() => (id, name),
            Some((id, _)) => {
                let guard = self.room_meta.read().expect("EventEngine meta poisoned");
                (id, guard.1.clone())
            }
            None => self
                .room_meta
                .read()
                .expect("EventEngine meta poisoned")
                .clone(),
        };

        let batch_id = self.next_batch_id.fetch_add(1, Ordering::Relaxed);
        let msg = ChannelBMessage::EventBatch(EventBatchData {
            batch_id,
            room_id,
            room_uname,
            priority,
            timestamp,
            events,
        });
        let _ = self.tx.send(msg);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::sample_event;

    fn mk_ev(seq: u64, kind: &str, content: &str, medal: Option<u32>, price: u64) -> RawBiliEvent {
        RawBiliEvent {
            uid: seq,
            uname: format!("用户{seq}"),
            face: Some("https://face/should_strip.jpg".into()),
            medal_level: medal,
            price,
            ..sample_event(seq, kind, content)
        }
    }

    fn combo(seq: u64, content: &str, price: u64, num: u32, id: &str, stay: u64) -> RawBiliEvent {
        RawBiliEvent {
            num: Some(num),
            batch_combo_id: Some(id.into()),
            combo_stay_time: stay,
            ..mk_ev(seq, "gift", content, Some(10), price)
        }
    }

    fn combo_end(id: &str) -> RawBiliEvent {
        RawBiliEvent {
            kind: "combo_end".into(),
            batch_combo_id: Some(id.into()),
            raw_cmd: "COMBO_SEND".into(),
            ..Default::default()
        }
    }

    struct Harness {
        engine: Arc<EventEngine>,
        rx: broadcast::Receiver<ChannelBMessage>,
        cancel: CancellationToken,
        handle: tokio::task::JoinHandle<()>,
    }

    impl Harness {
        fn start(window_ms: u64, max_combo_wait_secs: u64) -> Self {
            let cfg = EventConfig {
                window_ms,
                dedup_enabled: true,
                buffer_capacity: 512,
                min_passthrough_chars: 4,
                max_combo_wait_secs,
            };
            let engine = Arc::new(EventEngine::new(&cfg));
            engine.set_room(21452505, "主播A".into());
            let (rx, cancel) = (engine.subscribe(), CancellationToken::new());
            let (e, c) = (engine.clone(), cancel.clone());
            let handle = tokio::spawn(async move { e.run(c).await });
            Self {
                engine,
                rx,
                cancel,
                handle,
            }
        }

        async fn recv(&mut self, ms: u64) -> EventBatchData {
            let msg = tokio::time::timeout(Duration::from_millis(ms), self.rx.recv())
                .await
                .unwrap()
                .unwrap();
            let ChannelBMessage::EventBatch(b) = msg else {
                panic!("expected EventBatch")
            };
            b
        }

        async fn stop(self) {
            self.cancel.cancel();
            let _ = self.handle.await;
        }
    }

    #[test]
    fn test_effective_chat_char_count_and_normalization() {
        for (s, exp) in [
            ("[喝彩][打call]   ", 0),
            ("abc [喝彩] ", 3),
            ("好耶 [喝彩] 冲啊", 4),
            ("66666", 1),
            ("谢谢老板", 4),
            ("[", 1),
            ("[]", 2),
            ("[unclosed", 9),
            ("a[b]c[d]", 2),
            ("[[b]]", 2),
            ("ΣΣΣ", 1),
        ] {
            assert_eq!(effective_chat_char_count(s), exp, "input={s}");
        }
        for (c, dm_type, exp) in [
            ("哈哈 [喝彩]", None, false),
            ("足够长的表情包文字", Some(1), false),
            ("这波操作太细节了 [喝彩]", None, true),
            ("66666", None, false),
            ("谢谢老板", None, true),
        ] {
            let ev = RawBiliEvent {
                dm_type,
                ..mk_ev(1, "chat", c, None, 0)
            };
            assert_eq!(is_passthrough_chat(&ev, 4), exp, "content={c}");
        }
        for (s, exp) in [
            ("  666666 ", "6"),
            ("WWWWW", "w"),
            ("  ΣΣσ ", "σ"),
            ("ΣΑ", "σα"),
        ] {
            assert_eq!(normalize_short_chat_key(s), exp, "input={s}");
        }
    }

    #[test]
    fn test_backpressure_queue_drop_priority() {
        let q = BackpressureQueue::new(3, 4);
        assert!(q.is_empty());
        assert!(q.push(mk_ev(1, "like", "赞", None, 0)) && q.push(mk_ev(2, "chat", "hi", None, 0)));
        assert!(q.push(mk_ev(3, "enter", "", Some(10), 0)) && q.len() == 3);
        assert!(q.push(mk_ev(4, "gift", "火箭 x1", None, 10000)) && q.len() == 3);
        assert!(!q.push(mk_ev(5, "chat", "66", None, 0)));
        assert!(q.push(mk_ev(6, "superchat", "SC!", None, 30000)));
        assert!(q.push(mk_ev(7, "live", "直播开始", None, 0)));
        assert!(q.push(mk_ev(8, "guard", "上舰", None, 198000)) && q.len() == 3);
        assert!(q.push(mk_ev(9, "preparing", "直播结束", None, 0)) && q.len() == 4);
    }

    #[tokio::test]
    async fn test_three_lane_shaping_reservoir_and_combo_buckets() {
        let mut h = Harness::start(150, 1);
        for ev in [
            mk_ev(1, "live", "直播开始", None, 0),
            mk_ev(2, "chat", "这波操作太细节了 [喝彩]", Some(8), 0),
            mk_ev(3, "guard_enter", "欢迎舰长甲", Some(20), 0),
            mk_ev(4, "gift", "摩天大楼 x1", Some(5), 50000),
            mk_ev(5, "superchat", "加油", Some(20), 30000),
        ] {
            h.engine.enqueue(ev);
        }
        for (kind, prio, seq) in [
            ("live", 2, 1),
            ("chat", 1, 2),
            ("guard_enter", 1, 3),
            ("gift", 1, 4),
            ("superchat", 2, 5),
        ] {
            let b = h.recv(1000).await;
            assert!(b.events[0].kind == kind && b.priority == prio && b.events[0].seq == seq);
        }

        for ev in [
            mk_ev(6, "chat", "666", Some(3), 0),
            mk_ev(7, "chat", "66666", Some(6), 0),
            mk_ev(8, "like", "赞", Some(2), 0),
            mk_ev(9, "like", "赞", Some(9), 0),
        ] {
            h.engine.enqueue(ev);
        }
        let b = h.recv(1000).await;
        let (c, l) = (&b.events[0], &b.events[1]);
        assert!(b.priority == 0 && b.events.len() == 2);
        assert!(c.kind == "chat" && c.count == 2 && c.medal_level == 6 && c.seq == 7);
        assert!(l.kind == "like" && l.count == 2 && l.medal_level == 9);
        assert!(!serde_json::to_string(&b).unwrap().contains("face"));

        h.engine
            .enqueue(combo(12, "小心心 x2", 200, 2, "combo:A", 3));
        h.engine
            .enqueue(combo(13, "小心心 x3", 300, 3, "combo:A", 3));
        h.engine.enqueue(combo_end("combo:A"));
        let cb = h.recv(1000).await;
        let ce = &cb.events[0];
        assert!(cb.priority == 1 && cb.events.len() == 1 && ce.content == "小心心 x5");
        assert!(ce.count == 5 && ce.price == 500 && ce.seq == 13);

        h.engine
            .enqueue(combo(14, "小花花 x1", 100, 1, "combo:B", 5));
        h.engine
            .enqueue(combo(15, "小花花 x4", 400, 4, "combo:B", 5));
        let tb = h.recv(1500).await;
        assert!(
            tb.priority == 1 && tb.events[0].content == "小花花 x5" && tb.events[0].price == 500
        );
        h.engine.enqueue(combo_end("combo:B"));
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(h.rx.try_recv().is_err());
        h.stop().await;
    }

    #[tokio::test]
    async fn test_interact_passthrough_and_paid_face_retention() {
        // 1. All 5 interact kinds passthrough immediately without merging
        let mut h = Harness::start(2500, 8);
        let kinds = [
            (1u64, "enter", Some(1u32)),
            (2, "enter", Some(1)),
            (3, "follow", Some(2)),
            (4, "share", Some(3)),
            (5, "special_follow", Some(4)),
            (6, "mutual_follow", Some(5)),
        ];
        for (seq, kind, msg_type) in kinds {
            h.engine.enqueue(RawBiliEvent {
                msg_type,
                ..mk_ev(seq, kind, "", Some(5), 0)
            });
        }
        for (seq, kind, msg_type) in kinds {
            let b = h.recv(300).await;
            let it = &b.events[0];
            assert!(
                b.priority == 1 && b.events.len() == 1 && it.count == 1,
                "seq={seq}"
            );
            assert!(
                it.seq == seq && it.kind == kind && it.msg_type == msg_type,
                "seq={seq}"
            );
        }
        h.stop().await;

        // 2. Paid vs unpaid face retention (passthrough + combo)
        let mut h2 = Harness::start(80, 2);
        let cases = [
            (mk_ev(1, "chat", "这是一条优质文本弹幕", Some(5), 0), false),
            (mk_ev(2, "enter", "", None, 0), false),
            (mk_ev(3, "follow", "关注了直播间", None, 0), false),
            (mk_ev(4, "gift", "辣条 x1", None, 0), false),
            (mk_ev(5, "gift", "摩天大楼 x1", Some(10), 50000), true),
            (mk_ev(6, "superchat", "加油支持", Some(20), 30000), true),
            (mk_ev(7, "guard", "开通了舰长", Some(21), 168000), true),
        ];
        for (ev, _) in &cases {
            h2.engine.enqueue(ev.clone());
        }
        for (i, &(_, keep)) in cases.iter().enumerate() {
            let b = h2.recv(500).await;
            assert_eq!(b.events[0].seq, (i + 1) as u64);
            let j = serde_json::to_string(&b).unwrap();
            assert_eq!(j.contains("\"face\""), keep, "seq={}", i + 1);
        }
        for (seq, id, content, price, keep) in [
            (8u64, "combo:paid", "灯牌 x2", 200u64, true),
            (9, "combo:free", "辣条 x2", 0, false),
        ] {
            h2.engine.enqueue(combo(seq, content, price, 2, id, 3));
            h2.engine.enqueue(combo_end(id));
            let j = serde_json::to_string(&h2.recv(500).await).unwrap();
            assert_eq!(
                j.contains("\"face\":\"https://face/should_strip.jpg\""),
                keep,
                "id={id}"
            );
        }
        h2.stop().await;
    }
}
