use crate::command::{
    CliCommand, FilterCommand, ParsedInput, complete_command, help_lines, parse_input,
};
use crate::format::{
    DisplayFilter, FeedEntry, FilterMode, display_listen_host, format_cli_log, format_history,
    format_lan_info, format_plugins, format_room_info_lines, format_room_options,
    format_send_danmaku_error, format_snapshot_item, format_user_info_lines, is_ephemeral_kind,
};
use crate::logger::{CliLogEntry, CliLoggerHandle};
use anyhow::Result;
use crossterm::cursor::Show;
use crossterm::event::{
    DisableMouseCapture, EnableMouseCapture, Event, EventStream, KeyCode, KeyEvent, KeyEventKind,
    KeyModifiers, MouseEventKind,
};
use crossterm::execute;
use crossterm::terminal::{
    EnterAlternateScreen, LeaveAlternateScreen, disable_raw_mode, enable_raw_mode,
};
use dambo_core::DamboRuntime;
use dambo_core::auth::{DANMAKU_MAX_CHARS, SendDanmakuError};
use dambo_core::model::{
    AuthState, ChannelAMessage, ChannelBMessage, RoomInfoSnapshot, RoomOptionsPayload,
    RoomQuickItem, RoomStateSnapshot, SnapshotData, SnapshotItem,
};
use futures_util::StreamExt;
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Constraint, Layout, Position, Rect};
use ratatui::style::{Color, Stylize};
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{Block, Paragraph, Wrap};
use ratatui::{Frame, Terminal};
use std::collections::{HashSet, VecDeque};
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Once};
use std::time::Duration;
use tokio::sync::{broadcast, mpsc, watch};
use tokio::time::Instant;
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

const MAX_FEED_ENTRIES: usize = 2000;
const MAX_INPUT_HISTORY: usize = 100;
const NOTICE_TTL: Duration = Duration::from_secs(4);
const EPHEMERAL_TTL: Duration = Duration::from_secs(5);

static TERMINAL_ACTIVE: AtomicBool = AtomicBool::new(false);
static PANIC_HOOK_ONCE: Once = Once::new();

fn restore_terminal_best_effort() {
    if TERMINAL_ACTIVE.swap(false, Ordering::SeqCst) {
        let _ = disable_raw_mode();
        let mut stdout = io::stdout();
        let _ = execute!(stdout, DisableMouseCapture, LeaveAlternateScreen, Show);
    }
}

struct TerminalGuard;

impl TerminalGuard {
    fn enter() -> Result<Self> {
        PANIC_HOOK_ONCE.call_once(|| {
            let prev = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                restore_terminal_best_effort();
                prev(info);
            }));
        });
        enable_raw_mode()?;
        let mut stdout = io::stdout();
        if let Err(e) = execute!(stdout, EnterAlternateScreen, EnableMouseCapture) {
            let _ = disable_raw_mode();
            return Err(e.into());
        }
        TERMINAL_ACTIVE.store(true, Ordering::SeqCst);
        Ok(Self)
    }
}

impl Drop for TerminalGuard {
    fn drop(&mut self) {
        restore_terminal_best_effort();
    }
}

/// UTF-8 / CJK-safe single-line bottom input state with history and horizontal scrolling.
#[derive(Debug, Default)]
pub struct InputState {
    text: String,
    cursor_char: usize,
    history: VecDeque<String>,
    history_idx: Option<usize>,
    draft_before_history: String,
}

impl InputState {
    pub fn text(&self) -> &str {
        &self.text
    }
    pub fn char_count(&self) -> usize {
        self.text.chars().count()
    }
    pub fn move_left(&mut self) {
        self.cursor_char = self.cursor_char.saturating_sub(1);
    }
    pub fn move_right(&mut self) {
        self.cursor_char = (self.cursor_char + 1).min(self.char_count());
    }
    pub fn move_home(&mut self) {
        self.cursor_char = 0;
    }
    pub fn move_end(&mut self) {
        self.cursor_char = self.char_count();
    }

    fn set_text(&mut self, text: String) {
        self.text = text;
        self.cursor_char = self.char_count();
    }

    fn byte_index(&self, char_idx: usize) -> usize {
        self.text
            .char_indices()
            .nth(char_idx)
            .map_or(self.text.len(), |(i, _)| i)
    }

    pub fn insert_char(&mut self, ch: char) {
        let idx = self.byte_index(self.cursor_char);
        self.text.insert(idx, ch);
        self.cursor_char += 1;
        self.history_idx = None;
    }

    pub fn backspace(&mut self) {
        if self.cursor_char == 0 {
            return;
        }
        let (start, end) = (
            self.byte_index(self.cursor_char - 1),
            self.byte_index(self.cursor_char),
        );
        self.text.drain(start..end);
        self.cursor_char -= 1;
        self.history_idx = None;
    }

    pub fn delete(&mut self) {
        if self.cursor_char >= self.char_count() {
            return;
        }
        let (start, end) = (
            self.byte_index(self.cursor_char),
            self.byte_index(self.cursor_char + 1),
        );
        self.text.drain(start..end);
        self.history_idx = None;
    }

    pub fn clear(&mut self) {
        self.text.clear();
        self.cursor_char = 0;
        self.history_idx = None;
        self.draft_before_history.clear();
    }

    pub fn apply_completion(&mut self, completed: String) {
        self.set_text(completed);
        self.history_idx = None;
    }

    pub fn history_prev(&mut self) {
        if self.history.is_empty() {
            return;
        }
        let next_idx = match self.history_idx {
            None => {
                self.draft_before_history = self.text.clone();
                self.history.len() - 1
            }
            Some(i) => i.saturating_sub(1),
        };
        self.history_idx = Some(next_idx);
        if let Some(item) = self.history.get(next_idx).cloned() {
            self.set_text(item);
        }
    }

    pub fn history_next(&mut self) {
        let Some(cur) = self.history_idx else { return };
        if let Some(item) = self.history.get(cur + 1).cloned() {
            self.history_idx = Some(cur + 1);
            self.set_text(item);
        } else {
            self.history_idx = None;
            let draft = std::mem::take(&mut self.draft_before_history);
            self.set_text(draft);
        }
    }

    pub fn take_submitted(&mut self) -> String {
        let submitted = std::mem::take(&mut self.text);
        self.clear();
        let trimmed = submitted.trim();
        if !trimmed.is_empty() && self.history.back().map(String::as_str) != Some(trimmed) {
            if self.history.len() >= MAX_INPUT_HISTORY {
                self.history.pop_front();
            }
            self.history.push_back(trimmed.to_string());
        }
        submitted
    }

    /// Compute the horizontally scrolled visible slice and cursor column offset inside `max_cols`.
    pub fn visible_slice(&self, max_cols: usize) -> (String, u16) {
        if max_cols == 0 {
            return (String::new(), 0);
        }
        let chars: Vec<char> = self.text.chars().collect();
        let cursor = self.cursor_char.min(chars.len());
        let target_cols = max_cols.saturating_sub(1);
        let mut start = 0usize;
        let mut cursor_width: usize = chars[..cursor].iter().map(|c| c.width().unwrap_or(0)).sum();
        while cursor_width > target_cols && start < cursor {
            cursor_width -= chars[start].width().unwrap_or(0);
            start += 1;
        }

        let mut visible = String::new();
        let mut used_width = 0usize;
        for &ch in &chars[start..] {
            let w = ch.width().unwrap_or(0);
            if used_width + w > max_cols {
                break;
            }
            visible.push(ch);
            used_width += w;
        }
        (visible, cursor_width as u16)
    }
}

enum ActionResult {
    DanmakuSent {
        msg: String,
        result: std::result::Result<(), SendDanmakuError>,
    },
    RoomSwitched {
        target: String,
        result: Result<u64, String>,
    },
    RoomLeft(Result<(), String>),
    RoomOptionsLoaded(RoomOptionsPayload),
    MyRoomLoaded {
        mid: u64,
        my_room: Option<RoomQuickItem>,
        show_full_card: bool,
    },
}

struct EphemeralNotice {
    kind: String,
    price: u64,
    line: Line<'static>,
    set_at: Instant,
}

impl EphemeralNotice {
    fn new(kind: String, price: u64, line: Line<'static>, set_at: Instant) -> Self {
        Self {
            kind,
            price,
            line,
            set_at,
        }
    }
    fn allowed(&self, filter: &DisplayFilter) -> bool {
        filter.allows_kind(&self.kind, self.price)
    }
    fn is_expired(&self, now: Instant, ttl: Duration) -> bool {
        now.saturating_duration_since(self.set_at) >= ttl
    }
}

fn active_ephemeral_line<'a>(
    slot: &'a Option<EphemeralNotice>,
    filter: &DisplayFilter,
) -> Option<&'a Line<'static>> {
    slot.as_ref().filter(|n| n.allowed(filter)).map(|n| &n.line)
}

struct TuiApp {
    runtime: Arc<DamboRuntime>,
    entries: VecDeque<FeedEntry>,
    ephemeral: Option<EphemeralNotice>,
    scroll_from_bottom: usize,
    last_total_lines: usize,
    filter: DisplayFilter,
    auth_state: AuthState,
    room_state: RoomStateSnapshot,
    room_info: RoomInfoSnapshot,
    seen_snapshot_ids: HashSet<u64>,
    announced_room_id: Option<u64>,
    last_announced_auth: Option<(u64, String)>,
    lan_path: Option<String>,
    lan_selected_idx: usize,
    input: InputState,
    status_notice: Option<(String, bool, Instant)>,
    pending_login: bool,
    should_quit: bool,
    dirty: bool,
}

impl TuiApp {
    fn new(runtime: Arc<DamboRuntime>) -> Self {
        let filter = DisplayFilter::new(runtime.config.feed.show_enter);
        let auth_state = runtime.auth.current_state();
        let room_state = runtime.hub.room_state();
        let room_info = runtime.hub.room_info();
        Self {
            runtime,
            entries: VecDeque::with_capacity(MAX_FEED_ENTRIES),
            ephemeral: None,
            scroll_from_bottom: 0,
            last_total_lines: 0,
            filter,
            auth_state,
            room_state,
            room_info,
            seen_snapshot_ids: HashSet::new(),
            announced_room_id: None,
            last_announced_auth: None,
            lan_path: None,
            lan_selected_idx: 0,
            input: InputState::default(),
            status_notice: None,
            pending_login: false,
            should_quit: false,
            dirty: true,
        }
    }

    fn spawn_action<F, Fut>(&self, action_tx: &mpsc::UnboundedSender<ActionResult>, f: F)
    where
        F: FnOnce(Arc<DamboRuntime>) -> Fut + Send + 'static,
        Fut: Future<Output = ActionResult> + Send + 'static,
    {
        let (rt, tx) = (self.runtime.clone(), action_tx.clone());
        tokio::spawn(async move {
            let _ = tx.send(f(rt).await);
        });
    }

    fn reset_room_state(&mut self) {
        self.announced_room_id = None;
        self.seen_snapshot_ids.clear();
        self.ephemeral = None;
    }

    fn set_notice(&mut self, msg: impl Into<String>, is_error: bool) {
        self.status_notice = Some((msg.into(), is_error, Instant::now()));
        self.dirty = true;
    }

    fn report_error(&mut self, msg: impl Into<String>) {
        let text = msg.into();
        self.set_notice(text.clone(), true);
        self.push_entry(FeedEntry::error(text));
    }

    fn push_entry(&mut self, entry: FeedEntry) {
        if self.entries.len() >= MAX_FEED_ENTRIES {
            self.entries.pop_front();
        }
        self.entries.push_back(entry);
        self.dirty = true;
    }

    fn push_entries(&mut self, entries: Vec<FeedEntry>) {
        for entry in entries {
            self.push_entry(entry);
        }
    }

    fn announce_user_info(&mut self, action_tx: &mpsc::UnboundedSender<ActionResult>, force: bool) {
        if self.auth_state.is_login {
            let mid = self.auth_state.mid;
            let key = (mid, self.auth_state.uname.clone());
            if !force && self.last_announced_auth.as_ref() == Some(&key) {
                return;
            }
            self.last_announced_auth = Some(key);
            if !force {
                self.push_entries(format_user_info_lines(&self.auth_state, None));
            }
            self.spawn_action(action_tx, move |rt| async move {
                ActionResult::MyRoomLoaded {
                    mid,
                    my_room: rt.auth.fetch_my_room().await.ok().flatten(),
                    show_full_card: force,
                }
            });
        } else if force || self.last_announced_auth.is_none() {
            self.last_announced_auth.get_or_insert((0, String::new()));
            self.push_entries(format_user_info_lines(&self.auth_state, None));
        }
    }

    fn announce_room_info_if_ready(&mut self, force: bool) {
        if self.room_state.room_id == 0 {
            if !force {
                return;
            }
        } else {
            if !force
                && (!self.room_state.connected
                    || self.announced_room_id == Some(self.room_state.room_id))
            {
                return;
            }
            self.announced_room_id = Some(self.room_state.room_id);
        }
        let lines = format_room_info_lines(
            &self.room_info,
            &self.room_state,
            &self.runtime.config.server.host,
            self.runtime.config.server.port,
            self.runtime.config.record.enabled,
            self.runtime.is_record_raw_enabled(),
        );
        self.push_entries(lines);
    }

    fn apply_snapshot(&mut self, snap: SnapshotData) {
        if snap.room_id != self.room_state.room_id {
            if snap.room_id == 0 {
                self.reset_room_state();
            } else {
                self.seen_snapshot_ids.clear();
                self.ephemeral = None;
            }
        }
        self.room_info = self.runtime.hub.room_info();
        self.room_state = RoomStateSnapshot {
            room_id: snap.room_id,
            room_uname: snap.room_uname,
            room_title: snap.room_title,
            is_live: snap.is_live,
            connected: snap.connected,
            live_start_time: snap
                .is_live
                .then_some(self.room_info.start_time)
                .flatten()
                .filter(|&t| t > 0),
        };
        self.announce_room_info_if_ready(false);
        for item in &snap.items {
            self.push_snapshot_item(item);
        }
        self.dirty = true;
    }

    fn push_snapshot_item(&mut self, item: &SnapshotItem) {
        if item.id > 0 && !self.seen_snapshot_ids.insert(item.id) {
            return;
        }
        if self.seen_snapshot_ids.len() > MAX_FEED_ENTRIES * 2 {
            self.seen_snapshot_ids.clear();
            if item.id > 0 {
                self.seen_snapshot_ids.insert(item.id);
            }
        }
        if is_ephemeral_kind(&item.kind) {
            if self.filter.allows_kind(&item.kind, item.price) {
                let entry = format_snapshot_item(item);
                self.ephemeral = Some(EphemeralNotice::new(
                    item.kind.clone(),
                    item.price,
                    entry.line,
                    Instant::now(),
                ));
                self.dirty = true;
            }
            return;
        }
        self.push_entry(format_snapshot_item(item));
    }

    fn handle_ws_lagged(&mut self, skipped: u64) {
        self.push_entry(FeedEntry::system(format!(
            "实时弹幕流滞后 {skipped} 条，已同步最新快照"
        )));
        self.apply_snapshot(self.runtime.hub.snapshot());
    }

    fn handle_ws_message(&mut self, msg: ChannelAMessage) {
        match msg {
            ChannelAMessage::Snapshot(snap) => self.apply_snapshot(snap),
            ChannelAMessage::Event(item) => self.push_snapshot_item(&item),
            ChannelAMessage::RoomState(state) => {
                let prev_id = self.room_state.room_id;
                self.room_state = state;
                self.room_info = self.runtime.hub.room_info();
                if self.room_state.room_id == 0 {
                    if prev_id > 0 && self.announced_room_id.is_some() {
                        self.push_entry(FeedEntry::system("已断开直播间连接"));
                    }
                    self.reset_room_state();
                } else {
                    self.announce_room_info_if_ready(false);
                }
                self.dirty = true;
            }
        }
    }

    fn handle_event_msg(&mut self, msg: ChannelBMessage) {
        if matches!(msg, ChannelBMessage::RoomInfo(_)) {
            self.room_state = self.runtime.hub.room_state();
            self.room_info = self.runtime.hub.room_info();
            self.announce_room_info_if_ready(false);
            self.dirty = true;
        }
    }

    fn handle_auth_change(
        &mut self,
        next_auth: AuthState,
        action_tx: &mpsc::UnboundedSender<ActionResult>,
    ) {
        let was_login = self.auth_state.is_login;
        self.auth_state = next_auth;
        if self.auth_state.is_login {
            self.announce_user_info(action_tx, false);
        } else if was_login {
            self.last_announced_auth = Some((0, String::new()));
            self.push_entry(FeedEntry::system("已退出登录（当前为游客模式）"));
        }
        self.dirty = true;
    }

    fn handle_action_result(&mut self, res: ActionResult) {
        match res {
            ActionResult::DanmakuSent {
                msg,
                result: Ok(()),
            } => self.set_notice(format!("✓ 弹幕已发送: {msg}"), false),
            ActionResult::DanmakuSent {
                result: Err(err), ..
            } => self.report_error(format_send_danmaku_error(&err)),
            ActionResult::RoomSwitched { result: Ok(id), .. } => {
                self.set_notice(format!("正在连接直播间 {id}..."), false)
            }
            ActionResult::RoomSwitched {
                target,
                result: Err(err),
            } => self.report_error(format!("切换房间 '{target}' 失败: {err}")),
            ActionResult::RoomLeft(Ok(())) => {
                self.reset_room_state();
                self.set_notice("已断开直播间", false);
                self.push_entry(FeedEntry::system("已断开直播间连接"));
            }
            ActionResult::RoomLeft(Err(err)) => self.report_error(format!("断开房间失败: {err}")),
            ActionResult::RoomOptionsLoaded(opts) => self.push_entries(format_room_options(&opts)),
            ActionResult::MyRoomLoaded {
                mid,
                my_room,
                show_full_card,
            } if self.auth_state.is_login && self.auth_state.mid == mid => {
                if show_full_card {
                    self.push_entries(format_user_info_lines(&self.auth_state, my_room.as_ref()));
                } else if let Some(room) = my_room {
                    let status = if room.is_live {
                        "直播中"
                    } else {
                        "未开播"
                    };
                    self.push_entry(FeedEntry::system(format!(
                        "我的直播间: {} · {} ({status})",
                        room.room_id, room.title
                    )));
                }
            }
            ActionResult::MyRoomLoaded { .. } => {}
        }
    }

    fn execute_submission(&mut self, raw: String, action_tx: &mpsc::UnboundedSender<ActionResult>) {
        match parse_input(&raw) {
            ParsedInput::Empty => {}
            ParsedInput::SendDanmaku(msg) => {
                let len = msg.chars().count();
                if len > DANMAKU_MAX_CHARS {
                    return self
                        .report_error(format!("弹幕超出长度限制（{len}/{DANMAKU_MAX_CHARS} 字）"));
                }
                if !self.auth_state.is_login {
                    return self.report_error("尚未登录 B 站账号，请先输入 /login 扫码登录");
                }
                if !self.room_state.connected || self.room_state.room_id == 0 {
                    return self.report_error("尚未连接直播间，请先输入 /room <房间号> 进入直播间");
                }
                self.set_notice(format!("正在发送: {msg}"), false);
                self.spawn_action(action_tx, move |rt| async move {
                    let result = rt.send_danmaku(&msg).await;
                    ActionResult::DanmakuSent { msg, result }
                });
            }
            ParsedInput::InvalidCommand(hint) => self.report_error(hint),
            ParsedInput::Command(cmd) => self.dispatch_command(cmd, action_tx),
        }
    }

    fn dispatch_command(
        &mut self,
        cmd: CliCommand,
        action_tx: &mpsc::UnboundedSender<ActionResult>,
    ) {
        match cmd {
            CliCommand::Help => {
                for &line in help_lines() {
                    self.push_entry(FeedEntry::always(Line::from(line.fg(Color::Gray))));
                }
            }
            CliCommand::Room(target) => {
                self.set_notice(format!("正在切换到房间 {target}..."), false);
                self.spawn_action(action_tx, move |rt| async move {
                    let result = rt.switch_room(&target).await.map_err(|e| e.to_string());
                    ActionResult::RoomSwitched { target, result }
                });
            }
            CliCommand::Leave => self.spawn_action(action_tx, |rt| async move {
                ActionResult::RoomLeft(rt.disconnect_room().await.map_err(|e| e.to_string()))
            }),
            CliCommand::Info => {
                self.room_state = self.runtime.hub.room_state();
                self.room_info = self.runtime.hub.room_info();
                self.announce_room_info_if_ready(true);
            }
            CliCommand::Me => {
                self.auth_state = self.runtime.auth.current_state();
                self.announce_user_info(action_tx, true);
            }
            CliCommand::Rooms => {
                self.set_notice("正在拉取房间列表...", false);
                self.spawn_action(action_tx, |rt| async move {
                    ActionResult::RoomOptionsLoaded(rt.fetch_room_options().await)
                });
            }
            CliCommand::History => {
                self.push_entries(format_history(&self.runtime.state_store.room_history()))
            }
            CliCommand::HistoryRemove(id) => match self.runtime.remove_history_room(id) {
                Ok(_) => self.push_entry(FeedEntry::success(format!("已从历史记录移除房间 {id}"))),
                Err(e) => self.push_entry(FeedEntry::error(format!("移除历史记录失败: {e}"))),
            },
            CliCommand::Plugins => {
                let lines = format_plugins(
                    &self.runtime.list_plugins(),
                    &self.runtime.config.server.host,
                    self.runtime.config.server.port,
                );
                self.push_entries(lines);
            }
            CliCommand::Lan { selector } => self.handle_lan_command(selector),
            CliCommand::RawStatus => {
                let state = if self.runtime.is_record_raw_enabled() {
                    "开启"
                } else {
                    "关闭"
                };
                self.push_entry(FeedEntry::system(format!(
                    "原始包旁路录制 (*_raw.jsonl): {state}（使用 /raw on 或 /raw off 切换）"
                )));
            }
            CliCommand::RawSet(enabled) => match self.runtime.set_record_raw(enabled) {
                Ok(()) => {
                    let state = if enabled { "开启" } else { "关闭" };
                    self.set_notice(format!("原始包录制已{state}"), false);
                    self.push_entry(FeedEntry::success(format!(
                        "已{state}原始包旁路录制 (*_raw.jsonl)"
                    )));
                }
                Err(e) => self.push_entry(FeedEntry::error(format!("切换原始包录制失败: {e}"))),
            },
            CliCommand::Filter(sub) => {
                match sub {
                    FilterCommand::Status => {}
                    FilterCommand::All => self.filter.mode = FilterMode::All,
                    FilterCommand::ChatOnly => self.filter.mode = FilterMode::ChatOnly,
                    FilterCommand::PaidOnly => self.filter.mode = FilterMode::PaidOnly,
                    FilterCommand::SetEnter(v) => self.filter.show_enter = v,
                    FilterCommand::SetLike(v) => self.filter.show_like = v,
                }
                self.ephemeral.take_if(|n| !n.allowed(&self.filter));
                self.scroll_from_bottom = 0;
                self.push_entry(FeedEntry::system(format!(
                    "当前过滤设置: {}",
                    self.filter.summary()
                )));
            }
            CliCommand::Login => self.pending_login = true,
            CliCommand::Logout => match self.runtime.auth.logout() {
                Ok(()) => self.set_notice("已退出当前账号", false),
                Err(e) => self.push_entry(FeedEntry::error(format!("退出登录失败: {e}"))),
            },
            CliCommand::Clear => {
                self.entries.clear();
                self.ephemeral = None;
                self.scroll_from_bottom = 0;
                self.last_total_lines = 0;
                self.set_notice("屏幕已清空", false);
            }
            CliCommand::Quit => self.should_quit = true,
        }
        self.dirty = true;
    }

    fn handle_key(&mut self, key: KeyEvent, action_tx: &mpsc::UnboundedSender<ActionResult>) {
        if key.kind == KeyEventKind::Release {
            return;
        }
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        match (ctrl, key.code) {
            (true, KeyCode::Char('c' | 'C')) => self.should_quit = true,
            (true, KeyCode::Char('d' | 'D')) if self.input.text().is_empty() => {
                self.should_quit = true
            }
            (true, KeyCode::Char('u' | 'U')) => self.input.clear(),
            (true, KeyCode::Char('l' | 'L')) => self.dispatch_command(CliCommand::Clear, action_tx),
            (true, KeyCode::Up) => self.scroll_up(3),
            (true, KeyCode::Down) => self.scroll_down(3),
            (true, KeyCode::End) => self.scroll_from_bottom = 0,
            (_, KeyCode::Enter) => {
                let submitted = self.input.take_submitted();
                self.scroll_from_bottom = 0;
                self.execute_submission(submitted, action_tx);
            }
            (_, KeyCode::Tab) => match complete_command(self.input.text()) {
                Some(completed) => self.input.apply_completion(completed),
                None => return,
            },
            (_, KeyCode::Backspace) => self.input.backspace(),
            (_, KeyCode::Delete) => self.input.delete(),
            (_, KeyCode::Left) => self.input.move_left(),
            (_, KeyCode::Right) => self.input.move_right(),
            (_, KeyCode::Home) => self.input.move_home(),
            (_, KeyCode::End) if self.scroll_from_bottom > 0 => self.scroll_from_bottom = 0,
            (_, KeyCode::End) => self.input.move_end(),
            (_, KeyCode::Up) => self.input.history_prev(),
            (_, KeyCode::Down) => self.input.history_next(),
            (_, KeyCode::PageUp) => self.scroll_up(10),
            (_, KeyCode::PageDown) => self.scroll_down(10),
            (false, KeyCode::Char(c)) if !key.modifiers.contains(KeyModifiers::ALT) => {
                self.input.insert_char(c)
            }
            _ => return,
        }
        self.dirty = true;
    }

    fn scroll_up(&mut self, lines: usize) {
        self.scroll_from_bottom = self.scroll_from_bottom.saturating_add(lines);
        self.dirty = true;
    }

    fn scroll_down(&mut self, lines: usize) {
        self.scroll_from_bottom = self.scroll_from_bottom.saturating_sub(lines);
        self.dirty = true;
    }

    fn handle_lan_command(&mut self, selector: Option<String>) {
        let Some(trimmed) = selector.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            let payload = self.runtime.lan_urls(self.lan_path.as_deref());
            return self.push_entries(format_lan_info(&payload, self.lan_selected_idx));
        };
        let payload = if let Ok(num) = trimmed.parse::<usize>() {
            let payload = self.runtime.lan_urls(self.lan_path.as_deref());
            if !payload.urls.is_empty() {
                if !(1..=payload.urls.len()).contains(&num) {
                    return self.push_entry(FeedEntry::error(format!(
                        "序号 {num} 超出范围（可用范围: 1..={}）",
                        payload.urls.len()
                    )));
                }
                self.lan_selected_idx = num - 1;
            }
            payload
        } else {
            self.lan_path = Some(trimmed.to_string());
            self.lan_selected_idx = 0;
            self.runtime.lan_urls(self.lan_path.as_deref())
        };
        self.push_entries(format_lan_info(&payload, self.lan_selected_idx));
    }

    fn draw(&mut self, frame: &mut Frame<'_>) {
        let [header, feed, input] = Layout::vertical([
            Constraint::Length(2),
            Constraint::Min(5),
            Constraint::Length(3),
        ])
        .areas(frame.area());
        self.draw_header(frame, header);
        self.draw_feed(frame, feed);
        self.draw_input(frame, input);
    }

    fn draw_header(&self, frame: &mut Frame<'_>, area: Rect) {
        let cfg = &self.runtime.config;
        let user_span = if self.auth_state.is_login {
            Span::styled(
                format!("● @{} ({})", self.auth_state.uname, self.auth_state.mid),
                Color::Green,
            )
        } else {
            "○ 游客模式".fg(Color::Yellow)
        };
        let rec_span = match (cfg.record.enabled, self.runtime.is_record_raw_enabled()) {
            (true, true) => "REC+RAW".fg(Color::Magenta),
            (true, false) => "REC".fg(Color::Green),
            (false, true) => "RAW".fg(Color::Magenta),
            (false, false) => "未录制".fg(Color::DarkGray),
        };
        let line1 = Line::from(vec![
            " dambo-cli ".bg(Color::Blue).fg(Color::White).bold(),
            Span::raw(" "),
            user_span,
            "  │  ".fg(Color::DarkGray),
            rec_span,
            "  │  ".fg(Color::DarkGray),
            Span::styled(
                format!(
                    "监听 {}:{}",
                    display_listen_host(&cfg.server.host),
                    cfg.server.port
                ),
                Color::Cyan,
            ),
        ]);

        let mut line2 = if self.room_state.room_id == 0 {
            vec![" ○ 未连接直播间（输入 /room <房间号> 连接）".fg(Color::DarkGray)]
        } else if !self.room_state.connected {
            vec![Span::styled(
                format!(" ◌ 正在连接房间 {} ...", self.room_state.room_id),
                Color::Yellow,
            )]
        } else {
            let (badge, color) = if self.room_state.is_live {
                (" ● 直播中 ", Color::Green)
            } else if self.room_info.live_status == 2 {
                (" ● 轮播中 ", Color::Yellow)
            } else {
                (" ○ 未开播 ", Color::DarkGray)
            };
            let uname = match self.room_state.room_uname.as_str() {
                "" => "-",
                u => u,
            };
            let title = match self.room_state.room_title.as_str() {
                "" => "(无标题)",
                t => t,
            };
            vec![
                badge.fg(color).bold(),
                Span::styled(format!("{} ", self.room_state.room_id), Color::White).bold(),
                Span::styled(format!("{uname} "), Color::Cyan),
                Span::styled(format!("· {title}"), Color::Gray),
            ]
        };
        if let Some(badge) = self.filter.short_badge() {
            line2.push(Span::styled(format!("  [过滤: {badge}]"), Color::Yellow));
        }
        frame.render_widget(
            Paragraph::new(Text::from(vec![line1, Line::from(line2)])),
            area,
        );
    }

    fn draw_feed(&mut self, frame: &mut Frame<'_>, area: Rect) {
        let visible_lines: Vec<Line<'_>> = self
            .entries
            .iter()
            .filter(|e| {
                e.kind_filter
                    .as_ref()
                    .is_none_or(|(k, p)| self.filter.allows_kind(k, *p))
            })
            .map(|e| {
                Line::from_iter(
                    e.line
                        .spans
                        .iter()
                        .map(|s| Span::styled(s.content.as_ref(), s.style)),
                )
                .style(e.line.style)
            })
            .collect();

        let title = if self.scroll_from_bottom > 0 {
            Span::styled(
                format!(
                    " 弹幕与动态 [暂停滚动 ↑{}行 · 按 End 回到底部] ",
                    self.scroll_from_bottom
                ),
                Color::Yellow,
            )
        } else {
            " 弹幕与动态 ".fg(Color::Gray)
        };
        let block = Block::bordered().border_style(Color::DarkGray).title(title);
        let inner = block.inner(area);
        frame.render_widget(block, area);

        let (feed_area, ephemeral_area) = if inner.height >= 2 {
            let [feed, eph] =
                Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);
            (feed, Some(eph))
        } else {
            (inner, None)
        };

        let total_lines = count_wrapped_lines(&visible_lines, feed_area.width.max(1));
        let paragraph = Paragraph::new(Text::from(visible_lines)).wrap(Wrap { trim: false });
        let max_scroll = total_lines.saturating_sub(feed_area.height as usize);
        if self.scroll_from_bottom > 0 && total_lines > self.last_total_lines {
            self.scroll_from_bottom = self
                .scroll_from_bottom
                .saturating_add(total_lines - self.last_total_lines);
        }
        self.last_total_lines = total_lines;
        self.scroll_from_bottom = self.scroll_from_bottom.min(max_scroll);

        let scroll_u16 = max_scroll
            .saturating_sub(self.scroll_from_bottom)
            .min(u16::MAX as usize) as u16;
        frame.render_widget(paragraph.scroll((scroll_u16, 0)), feed_area);

        if let Some(eph_area) = ephemeral_area
            && let Some(eph_line) = active_ephemeral_line(&self.ephemeral, &self.filter)
        {
            frame.render_widget(eph_line, eph_area);
        }
    }

    fn draw_input(&self, frame: &mut Frame<'_>, area: Rect) {
        let trimmed = self.input.text().trim_start();
        let is_cmd = trimmed.starts_with('/') && !trimmed.starts_with("//");
        let char_count = self.input.char_count();
        let (title_text, border_color) = if let Some((ref notice, is_err, _)) = self.status_notice {
            (
                format!(" {notice} "),
                if is_err { Color::Red } else { Color::Green },
            )
        } else if is_cmd {
            (
                " 命令模式 (Enter 执行 | Tab 补全 | /help 帮助) ".into(),
                Color::Yellow,
            )
        } else if !self.auth_state.is_login {
            (
                " 弹幕输入 (未登录 · 输入 /login 扫码登录 | /help 命令) ".into(),
                Color::DarkGray,
            )
        } else if !self.room_state.connected || self.room_state.room_id == 0 {
            (
                " 弹幕输入 (未进房 · 输入 /room <房间号> 连接 | /help 命令) ".into(),
                Color::DarkGray,
            )
        } else {
            let c = if char_count > DANMAKU_MAX_CHARS {
                Color::Red
            } else {
                Color::Cyan
            };
            (
                format!(" 发送弹幕 (Enter 发送 | /help 命令) [{char_count}/{DANMAKU_MAX_CHARS}] "),
                c,
            )
        };

        let prompt = if is_cmd { "> " } else { "💬 " };
        let prompt_width = prompt.width();
        let (visible_text, cursor_col) = self
            .input
            .visible_slice((area.width.saturating_sub(2) as usize).saturating_sub(prompt_width));
        let block = Block::bordered()
            .border_style(border_color)
            .title(Span::styled(title_text, border_color));
        let input_line = Line::from(vec![
            prompt.fg(border_color),
            Span::styled(visible_text, Color::White),
        ]);
        frame.render_widget(Paragraph::new(input_line).block(block), area);

        if area.width > 2 && area.height > 2 {
            let max_x = area.x + area.width.saturating_sub(2);
            frame.set_cursor_position(Position::new(
                (area.x + 1 + prompt_width as u16 + cursor_col).min(max_x),
                area.y + 1,
            ));
        }
    }
}

/// Interactive TUI parameters bundled cleanly for `run_tui`.
pub struct TuiChannels {
    pub ws_rx: broadcast::Receiver<ChannelAMessage>,
    pub room_rx: watch::Receiver<RoomStateSnapshot>,
    pub auth_rx: watch::Receiver<AuthState>,
    pub event_rx: broadcast::Receiver<ChannelBMessage>,
    pub logger_handle: CliLoggerHandle,
}

/// Run the full-screen interactive CLI until user quits or OS shutdown fires.
pub async fn run_tui(
    runtime: Arc<DamboRuntime>,
    mut ch: TuiChannels,
    shutdown_rx: &mut watch::Receiver<bool>,
) -> Result<()> {
    let (action_tx, mut action_rx) = mpsc::unbounded_channel::<ActionResult>();
    let (log_tx, mut log_rx) = mpsc::unbounded_channel::<CliLogEntry>();
    let mut app = TuiApp::new(runtime.clone());

    app.announce_user_info(&action_tx, false);
    app.push_entries(format_lan_info(&runtime.lan_urls(None), 0));
    app.push_entry(FeedEntry::system(
        "提示: 直接输入文本回车发送弹幕，输入 /help 查看命令，Ctrl+C 退出",
    ));
    let initial_snap = runtime.hub.snapshot();
    if initial_snap.room_id > 0 {
        app.apply_snapshot(initial_snap);
    }

    loop {
        if *shutdown_rx.borrow() || app.should_quit {
            break;
        }
        let guard = TerminalGuard::enter()?;
        let mut terminal = Terminal::new(CrosstermBackend::new(io::stdout()))?;
        terminal.clear()?;
        ch.logger_handle.set_tui(Some(log_tx.clone()));
        let mut term_events = EventStream::new();
        app.dirty = true;

        let mut tick = tokio::time::interval(Duration::from_millis(500));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

        loop {
            if app.dirty {
                terminal.draw(|f| app.draw(f))?;
                app.dirty = false;
            }
            tokio::select! {
                _ = crate::wait_for_shutdown(shutdown_rx) => { app.should_quit = true; break; }
                maybe_ev = term_events.next() => match maybe_ev {
                    Some(Ok(Event::Key(key))) => app.handle_key(key, &action_tx),
                    Some(Ok(Event::Mouse(m))) => match m.kind {
                        MouseEventKind::ScrollUp => app.scroll_up(3),
                        MouseEventKind::ScrollDown => app.scroll_down(3),
                        _ => {}
                    },
                    Some(Ok(Event::Resize(_, _))) => app.dirty = true,
                    Some(Ok(_)) => {}
                    Some(Err(_)) | None => { app.should_quit = true; break; }
                },
                ws_res = ch.ws_rx.recv() => match ws_res {
                    Ok(msg) => app.handle_ws_message(msg),
                    Err(broadcast::error::RecvError::Lagged(n)) => app.handle_ws_lagged(n),
                    Err(broadcast::error::RecvError::Closed) => {}
                },
                ev_res = ch.event_rx.recv() => if let Ok(ev) = ev_res { app.handle_event_msg(ev); },
                room_res = ch.room_rx.changed() => if room_res.is_ok() {
                    app.handle_ws_message(ChannelAMessage::RoomState(ch.room_rx.borrow().clone()));
                },
                auth_res = ch.auth_rx.changed() => if auth_res.is_ok() {
                    app.handle_auth_change(ch.auth_rx.borrow().clone(), &action_tx);
                },
                Some(entry) = log_rx.recv() => app.push_entry(format_cli_log(&entry)),
                Some(res) = action_rx.recv() => app.handle_action_result(res),
                _ = tick.tick() => {
                    let now = Instant::now();
                    if app.status_notice.take_if(|(_, _, t)| now.saturating_duration_since(*t) >= NOTICE_TTL).is_some()
                        || app.ephemeral.take_if(|n| n.is_expired(now, EPHEMERAL_TTL)).is_some()
                    {
                        app.dirty = true;
                    }
                }
            }
            if app.should_quit || app.pending_login {
                break;
            }
            drain_burst_channels(&mut app, &mut ch, &mut log_rx, &mut action_rx);
        }

        drop(term_events);
        ch.logger_handle.set_tui(None);
        drop(terminal);
        drop(guard);

        if app.should_quit || *shutdown_rx.borrow() {
            break;
        }
        if app.pending_login {
            app.pending_login = false;
            println!("\n正在获取 B 站登录二维码...");
            if !crate::run_cli_qr_login(&runtime, shutdown_rx).await || *shutdown_rx.borrow() {
                break;
            }
            app.handle_auth_change(runtime.auth.current_state(), &action_tx);
        }
    }
    Ok(())
}

fn drain_burst_channels(
    app: &mut TuiApp,
    ch: &mut TuiChannels,
    log_rx: &mut mpsc::UnboundedReceiver<CliLogEntry>,
    action_rx: &mut mpsc::UnboundedReceiver<ActionResult>,
) {
    for _ in 0..64 {
        let mut progressed = false;
        match ch.ws_rx.try_recv() {
            Ok(msg) => {
                app.handle_ws_message(msg);
                progressed = true;
            }
            Err(broadcast::error::TryRecvError::Lagged(n)) => {
                app.handle_ws_lagged(n);
                progressed = true;
            }
            Err(_) => {}
        }
        if let Ok(ev) = ch.event_rx.try_recv() {
            app.handle_event_msg(ev);
            progressed = true;
        }
        if let Ok(entry) = log_rx.try_recv() {
            app.push_entry(format_cli_log(&entry));
            progressed = true;
        }
        if let Ok(res) = action_rx.try_recv() {
            app.handle_action_result(res);
            progressed = true;
        }
        if !progressed {
            break;
        }
    }
}

fn count_wrapped_lines(lines: &[Line<'_>], width: u16) -> usize {
    let max_w = usize::from(width.max(1));
    lines
        .iter()
        .map(|line| {
            let (mut rows, mut col) = (1usize, 0usize);
            for ch in line.spans.iter().flat_map(|s| s.content.chars()) {
                let w = ch.width().unwrap_or(0);
                if col + w > max_w && col > 0 {
                    rows += 1;
                    col = w;
                } else {
                    col += w;
                }
            }
            rows
        })
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_snapshot_item(idx: u64) -> SnapshotItem {
        SnapshotItem {
            id: idx + 1,
            seq: idx + 1,
            kind: "chat".into(),
            msg_type: None,
            uid: 100 + idx,
            uname: format!("u{idx}"),
            face: None,
            medal_name: None,
            medal_level: None,
            content: format!("msg_{idx}"),
            emoticon: None,
            emots: None,
            price: 0,
            num: None,
            guard_level: None,
            ids: None,
            batch_combo_id: None,
            combo_stay_time: 0,
            timestamp: 1_700_000_000_000 + idx,
        }
    }

    #[test]
    fn test_input_state_cjk_editing_history_and_slices() {
        let mut input = InputState::default();
        for ch in "你好ab👋".chars() {
            input.insert_char(ch);
        }
        assert_eq!((input.text(), input.char_count()), ("你好ab👋", 5));

        input.move_left();
        input.backspace();
        assert_eq!(input.text(), "你好a👋");

        input.move_home();
        input.move_right();
        input.insert_char('啊');
        assert_eq!(input.text(), "你啊好a👋");

        input.move_end();
        input.backspace();
        assert_eq!(input.text(), "你啊好a");

        input.move_home();
        input.delete();
        assert_eq!(input.text(), "啊好a");

        assert_eq!(input.visible_slice(6), ("啊好a".into(), 0));
        input.move_end();
        let (vis_end, cursor_end) = input.visible_slice(5);
        assert!(usize::from(cursor_end) == vis_end.width() && vis_end.width() <= 5);

        assert_eq!(input.take_submitted(), "啊好a");
        assert_eq!(input.text(), "");
        input.insert_char('草');
        input.history_prev();
        assert_eq!(input.text(), "啊好a");
        input.history_next();
        assert_eq!(input.text(), "草");
    }

    #[test]
    fn test_ephemeral_notice_replace_filter_and_expire() {
        let mut filter = DisplayFilter::new(true);
        let t0 = Instant::now();
        let mut slot = Some(EphemeralNotice::new(
            "enter".into(),
            0,
            Line::from("→ 甲 进入了直播间"),
            t0,
        ));
        assert_eq!(
            active_ephemeral_line(&slot, &filter)
                .map(ToString::to_string)
                .as_deref(),
            Some("→ 甲 进入了直播间")
        );

        let t1 = t0 + Duration::from_secs(2);
        slot = Some(EphemeralNotice::new(
            "guard_enter".into(),
            0,
            Line::from("欢迎 舰长 乙 进入直播间"),
            t1,
        ));
        assert_eq!(
            active_ephemeral_line(&slot, &filter)
                .map(ToString::to_string)
                .as_deref(),
            Some("欢迎 舰长 乙 进入直播间")
        );
        assert!(
            slot.take_if(|n| n.is_expired(t1 + Duration::from_secs(4), EPHEMERAL_TTL))
                .is_none()
        );
        assert!(active_ephemeral_line(&slot, &filter).is_some());

        filter.show_enter = false;
        assert!(active_ephemeral_line(&slot, &filter).is_none());
        assert!(slot.take_if(|n| !n.allowed(&filter)).is_some() && slot.take().is_none());

        filter.show_enter = true;
        slot = Some(EphemeralNotice::new(
            "like".into(),
            0,
            Line::from("♥ 丙 为主播点赞了"),
            t1,
        ));
        assert!(
            slot.take_if(|n| n.is_expired(t1 + EPHEMERAL_TTL, EPHEMERAL_TTL))
                .is_some()
        );
        assert!(active_ephemeral_line(&slot, &filter).is_none());
    }

    #[test]
    fn test_input_state_visible_slice_zero_and_cjk_emoji_boundary() {
        let mut input = InputState::default();
        for ch in "你👋好a".chars() {
            input.insert_char(ch);
        }
        assert_eq!(input.visible_slice(0), (String::new(), 0));

        input.move_home();
        input.move_right();
        input.move_right();
        for max_cols in 1..=6 {
            let (vis, cursor) = input.visible_slice(max_cols);
            assert!(vis.width() <= max_cols && usize::from(cursor) <= vis.width());
        }
        input.move_end();
        let (vis_end, cursor_end) = input.visible_slice(4);
        assert!(vis_end.width() <= 4 && usize::from(cursor_end) == vis_end.width());
    }

    #[test]
    fn test_drain_burst_channels_lagged_resyncs_snapshot() {
        let tmp = std::env::temp_dir().join(format!("dambo_tui_lag_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let runtime =
            Arc::new(DamboRuntime::from_config_path(tmp.join("etc/config.toml")).unwrap());
        runtime.hub.update_room_state(
            true,
            true,
            Some("ResyncAnchor".into()),
            Some("ResyncTitle".into()),
        );

        let (ws_tx, ws_rx) = broadcast::channel::<ChannelAMessage>(1);
        for idx in 0..3 {
            let _ = ws_tx.send(ChannelAMessage::Event(Box::new(sample_snapshot_item(idx))));
        }

        let (_r_tx, room_rx) = watch::channel(RoomStateSnapshot::default());
        let (_a_tx, auth_rx) = watch::channel(AuthState::default());
        let (_e_tx, event_rx) = broadcast::channel::<ChannelBMessage>(1);
        let mut ch = TuiChannels {
            ws_rx,
            room_rx,
            auth_rx,
            event_rx,
            logger_handle: CliLoggerHandle::default(),
        };
        let (_l_tx, mut log_rx) = mpsc::unbounded_channel();
        let (_act_tx, mut action_rx) = mpsc::unbounded_channel();
        let mut app = TuiApp::new(Arc::clone(&runtime));
        app.room_state = RoomStateSnapshot::default();

        drain_burst_channels(&mut app, &mut ch, &mut log_rx, &mut action_rx);

        assert_eq!(
            (
                app.room_state.room_uname.as_str(),
                app.room_state.room_title.as_str()
            ),
            ("ResyncAnchor", "ResyncTitle")
        );
        assert!(app.room_state.is_live && app.room_state.connected);
        assert!(app.entries.iter().any(|e| {
            e.line
                .to_string()
                .contains("实时弹幕流滞后 2 条，已同步最新快照")
        }));
        assert!(
            app.entries
                .iter()
                .any(|e| e.line.to_string().contains("msg_2"))
        );

        drop(app);
        drop(runtime);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
