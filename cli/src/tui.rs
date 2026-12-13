use crate::command::{
    CliCommand, FilterCommand, HELP_TEXT, ParsedInput, complete_command, parse_input,
};
use crate::format::{
    DisplayFilter, FeedEntry, FilterMode, RoomDisplayMeta, display_listen_host, format_cli_log,
    format_history, format_lan_info, format_plugins, format_room_info_lines, format_room_options,
    format_send_danmaku_error, format_snapshot_item, format_user_info_lines, is_ephemeral_kind,
    live_badge, sp, spb,
};
use crate::logger::{CliLogEntry, CliLoggerHandle};
use anyhow::Result;
use crossterm::{
    cursor::Show,
    event::{
        DisableMouseCapture, EnableMouseCapture, Event, EventStream, KeyCode, KeyEvent,
        KeyEventKind, KeyModifiers, MouseEventKind,
    },
    execute,
    terminal::{EnterAlternateScreen, LeaveAlternateScreen, disable_raw_mode, enable_raw_mode},
};
use dambo_core::{
    DamboRuntime,
    auth::DANMAKU_MAX_CHARS,
    model::{
        AuthState, ChannelAMessage, ChannelBMessage, RoomInfoSnapshot, RoomStateSnapshot,
        SnapshotData, SnapshotItem,
    },
};
use futures_util::StreamExt;
use ratatui::{
    Frame, Terminal,
    backend::CrosstermBackend,
    layout::{Constraint, Layout, Position, Rect},
    style::{Color::*, Stylize},
    text::{Line, Span, Text},
    widgets::{Block, Paragraph, Wrap},
};
use std::{
    collections::{HashSet, VecDeque},
    io,
    sync::{
        Arc, Once,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::{
    sync::{broadcast, mpsc, watch},
    time::Instant,
};
use unicode_width::{UnicodeWidthChar, UnicodeWidthStr};

const MAX_FEED: usize = 2000;
const MAX_HISTORY: usize = 100;
const NOTICE_TTL: Duration = Duration::from_secs(4);
const EPHEMERAL_TTL: Duration = Duration::from_secs(5);
static TERM_ACTIVE: AtomicBool = AtomicBool::new(false);
static PANIC_HOOK: Once = Once::new();

fn restore_terminal() {
    if TERM_ACTIVE.swap(false, Ordering::SeqCst) {
        let _ = disable_raw_mode();
        let _ = execute!(
            io::stdout(),
            DisableMouseCapture,
            LeaveAlternateScreen,
            Show
        );
    }
}

struct TerminalGuard;
impl TerminalGuard {
    fn enter() -> Result<Self> {
        PANIC_HOOK.call_once(|| {
            let prev = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                restore_terminal();
                prev(info);
            }));
        });
        enable_raw_mode()?;
        if let Err(e) = execute!(io::stdout(), EnterAlternateScreen, EnableMouseCapture) {
            let _ = disable_raw_mode();
            return Err(e.into());
        }
        TERM_ACTIVE.store(true, Ordering::SeqCst);
        Ok(Self)
    }
}
impl Drop for TerminalGuard {
    fn drop(&mut self) {
        restore_terminal();
    }
}

#[derive(Debug, Default)]
struct InputState {
    text: String,
    cursor: usize,
    history: VecDeque<String>,
    hist_idx: Option<usize>,
    draft: String,
}

impl InputState {
    fn len(&self) -> usize {
        self.text.chars().count()
    }
    fn byte_idx(&self, ci: usize) -> usize {
        self.text
            .char_indices()
            .nth(ci)
            .map_or(self.text.len(), |(i, _)| i)
    }
    fn set(&mut self, s: String) {
        self.text = s;
        self.cursor = self.len();
    }
    fn insert(&mut self, ch: char) {
        let i = self.byte_idx(self.cursor);
        self.text.insert(i, ch);
        self.cursor += 1;
        self.hist_idx = None;
    }
    fn delete_at(&mut self, ci: usize) {
        let (a, b) = (self.byte_idx(ci), self.byte_idx(ci + 1));
        self.text.drain(a..b);
        self.hist_idx = None;
    }
    fn clear(&mut self) {
        self.text.clear();
        self.cursor = 0;
        self.hist_idx = None;
        self.draft.clear();
    }
    fn step_history(&mut self, prev: bool) {
        if prev && !self.history.is_empty() {
            let i = match self.hist_idx {
                None => {
                    self.draft = self.text.clone();
                    self.history.len() - 1
                }
                Some(i) => i.saturating_sub(1),
            };
            self.hist_idx = Some(i);
            if let Some(s) = self.history.get(i).cloned() {
                self.set(s);
            }
        } else if !prev && let Some(cur) = self.hist_idx {
            if let Some(s) = self.history.get(cur + 1).cloned() {
                self.hist_idx = Some(cur + 1);
                self.set(s);
            } else {
                self.hist_idx = None;
                let d = std::mem::take(&mut self.draft);
                self.set(d);
            }
        }
    }
    fn take_submitted(&mut self) -> String {
        let out = std::mem::take(&mut self.text);
        self.clear();
        let t = out.trim();
        if !t.is_empty() && self.history.back().map(String::as_str) != Some(t) {
            if self.history.len() >= MAX_HISTORY {
                self.history.pop_front();
            }
            self.history.push_back(t.into());
        }
        out
    }
    fn visible_slice(&self, max_cols: usize) -> (String, u16) {
        if max_cols == 0 {
            return (String::new(), 0);
        }
        let chars: Vec<char> = self.text.chars().collect();
        let cur = self.cursor.min(chars.len());
        let mut start = 0;
        let mut cur_w: usize = chars[..cur].iter().map(|c| c.width().unwrap_or(0)).sum();
        while cur_w > max_cols.saturating_sub(1) && start < cur {
            cur_w -= chars[start].width().unwrap_or(0);
            start += 1;
        }
        let (mut vis, mut used) = (String::new(), 0);
        for &ch in &chars[start..] {
            let w = ch.width().unwrap_or(0);
            if used + w > max_cols {
                break;
            }
            vis.push(ch);
            used += w;
        }
        (vis, cur_w as u16)
    }
}

type UiTask = Box<dyn FnOnce(&mut TuiApp) + Send>;

struct EphemeralNotice {
    kind: String,
    price: u64,
    line: Line<'static>,
    set_at: Instant,
}

struct TuiApp {
    rt: Arc<DamboRuntime>,
    tx: mpsc::UnboundedSender<UiTask>,
    entries: VecDeque<FeedEntry>,
    filter: DisplayFilter,
    auth: AuthState,
    room: RoomStateSnapshot,
    info: RoomInfoSnapshot,
    scroll: usize,
    last_lines: usize,
    seen_ids: HashSet<u64>,
    announced_room: Option<u64>,
    announced_auth: Option<(u64, String)>,
    lan_path: Option<String>,
    lan_idx: usize,
    input: InputState,
    notice: Option<(String, bool, Instant)>,
    ephemeral: Option<EphemeralNotice>,
    pending_login: bool,
    should_quit: bool,
    dirty: bool,
}

impl TuiApp {
    fn new(rt: Arc<DamboRuntime>, tx: mpsc::UnboundedSender<UiTask>) -> Self {
        Self {
            filter: DisplayFilter::new(rt.config.feed.show_enter),
            auth: rt.auth.current_state(),
            room: rt.hub.room_state(),
            info: rt.hub.room_info(),
            rt,
            tx,
            entries: VecDeque::with_capacity(MAX_FEED),
            scroll: 0,
            last_lines: 0,
            seen_ids: HashSet::new(),
            announced_room: None,
            announced_auth: None,
            lan_path: None,
            lan_idx: 0,
            input: InputState::default(),
            notice: None,
            ephemeral: None,
            pending_login: false,
            should_quit: false,
            dirty: true,
        }
    }

    fn spawn<F, Fut, T>(&self, f: F)
    where
        F: FnOnce(Arc<DamboRuntime>) -> Fut + Send + 'static,
        Fut: Future<Output = T> + Send + 'static,
        T: FnOnce(&mut TuiApp) + Send + 'static,
    {
        let (rt, tx) = (self.rt.clone(), self.tx.clone());
        tokio::spawn(async move {
            let _ = tx.send(Box::new(f(rt).await));
        });
    }

    fn notice(&mut self, msg: impl Into<String>, err: bool) {
        let s = msg.into();
        if err {
            self.push(FeedEntry::error(s.clone()));
        }
        self.notice = Some((s, err, Instant::now()));
        self.dirty = true;
    }

    fn push(&mut self, e: FeedEntry) {
        if self.entries.len() >= MAX_FEED {
            self.entries.pop_front();
        }
        self.entries.push_back(e);
        self.dirty = true;
    }

    fn push_all(&mut self, v: Vec<FeedEntry>) {
        v.into_iter().for_each(|e| self.push(e));
    }

    fn reset_room(&mut self) {
        self.announced_room = None;
        self.seen_ids.clear();
        self.ephemeral = None;
    }

    fn announce_user(&mut self, force: bool) {
        if self.auth.is_login {
            let (mid, key) = (self.auth.mid, (self.auth.mid, self.auth.uname.clone()));
            if !force && self.announced_auth.as_ref() == Some(&key) {
                return;
            }
            self.announced_auth = Some(key);
            if !force {
                self.push_all(format_user_info_lines(&self.auth, None));
            }
            self.spawn(move |rt| async move {
                let my = rt.auth.fetch_my_room().await.ok().flatten();
                Box::new(move |a: &mut TuiApp| {
                    if !a.auth.is_login || a.auth.mid != mid {
                        return;
                    }
                    if force {
                        a.push_all(format_user_info_lines(&a.auth, my.as_ref()));
                    } else if let Some(r) = my {
                        let st = if r.is_live { "直播中" } else { "未开播" };
                        a.push(FeedEntry::system(format!(
                            "我的直播间: {} · {} ({st})",
                            r.room_id, r.title
                        )));
                    }
                })
            });
        } else if force || self.announced_auth.is_none() {
            self.announced_auth.get_or_insert((0, String::new()));
            self.push_all(format_user_info_lines(&self.auth, None));
        }
    }

    fn announce_room(&mut self, force: bool) {
        if self.room.room_id == 0 {
            if !force {
                return;
            }
        } else {
            if !force && (!self.room.connected || self.announced_room == Some(self.room.room_id)) {
                return;
            }
            self.announced_room = Some(self.room.room_id);
        }
        let c = &self.rt.config;
        let lines = format_room_info_lines(
            &self.info,
            &self.room,
            &c.server.host,
            c.server.port,
            c.record.enabled,
            self.rt.is_record_raw_enabled(),
        );
        self.push_all(lines);
    }

    fn apply_snapshot(&mut self, snap: SnapshotData) {
        if snap.room_id != self.room.room_id {
            if snap.room_id == 0 {
                self.reset_room();
            } else {
                self.seen_ids.clear();
                self.ephemeral = None;
            }
        }
        self.info = self.rt.hub.room_info();
        let live_start_time = snap
            .is_live
            .then_some(self.info.start_time)
            .flatten()
            .filter(|&t| t > 0);
        self.room = RoomStateSnapshot {
            room_id: snap.room_id,
            room_uname: snap.room_uname,
            room_title: snap.room_title,
            is_live: snap.is_live,
            connected: snap.connected,
            live_start_time,
            room_like_count: snap.room_like_count,
        };
        self.announce_room(false);
        snap.items.iter().for_each(|it| self.push_item(it));
        self.dirty = true;
    }

    fn push_item(&mut self, it: &SnapshotItem) {
        if it.id > 0 && !self.seen_ids.insert(it.id) {
            return;
        }
        if self.seen_ids.len() > MAX_FEED * 2 {
            self.seen_ids.clear();
            if it.id > 0 {
                self.seen_ids.insert(it.id);
            }
        }
        if is_ephemeral_kind(&it.kind) {
            if self.filter.allows_kind(&it.kind, it.price) {
                self.ephemeral = Some(EphemeralNotice {
                    kind: it.kind.clone(),
                    price: it.price,
                    line: format_snapshot_item(it).line,
                    set_at: Instant::now(),
                });
                self.dirty = true;
            }
            return;
        }
        self.push(format_snapshot_item(it));
    }

    fn on_ws(&mut self, msg: ChannelAMessage) {
        match msg {
            ChannelAMessage::Snapshot(s) => self.apply_snapshot(s),
            ChannelAMessage::Event(it) => self.push_item(&it),
            ChannelAMessage::RoomState(st) => {
                let prev = self.room.room_id;
                (self.room, self.info) = (st, self.rt.hub.room_info());
                if self.room.room_id == 0 {
                    if prev > 0 && self.announced_room.is_some() {
                        self.push(FeedEntry::system("已断开直播间连接"));
                    }
                    self.reset_room();
                } else {
                    self.announce_room(false);
                }
                self.dirty = true;
            }
        }
    }

    fn on_ws_lagged(&mut self, n: u64) {
        self.push(FeedEntry::system(format!(
            "实时弹幕流滞后 {n} 条，已同步最新快照"
        )));
        self.apply_snapshot(self.rt.hub.snapshot());
    }

    fn on_event(&mut self, msg: ChannelBMessage) {
        if matches!(msg, ChannelBMessage::RoomInfo(_)) {
            (self.room, self.info) = (self.rt.hub.room_state(), self.rt.hub.room_info());
            self.announce_room(false);
            self.dirty = true;
        }
    }

    fn on_auth(&mut self, next: AuthState) {
        let was = self.auth.is_login;
        self.auth = next;
        if self.auth.is_login {
            self.announce_user(false);
        } else if was {
            self.announced_auth = Some((0, String::new()));
            self.push(FeedEntry::system("已退出登录（当前为游客模式）"));
        }
        self.dirty = true;
    }

    fn submit(&mut self, raw: String) {
        match parse_input(&raw) {
            ParsedInput::Empty => {}
            ParsedInput::InvalidCommand(h) => self.notice(h, true),
            ParsedInput::Command(cmd) => self.dispatch(cmd),
            ParsedInput::SendDanmaku(msg) => {
                let len = msg.chars().count();
                if len > DANMAKU_MAX_CHARS {
                    return self.notice(
                        format!("弹幕超出长度限制（{len}/{DANMAKU_MAX_CHARS} 字）"),
                        true,
                    );
                }
                if !self.auth.is_login {
                    return self.notice("尚未登录 B 站账号，请先输入 /login 扫码登录", true);
                }
                if !self.room.connected || self.room.room_id == 0 {
                    return self.notice("尚未连接直播间，请先输入 /room <房间号> 进入直播间", true);
                }
                self.notice(format!("正在发送: {msg}"), false);
                self.spawn(move |rt| async move {
                    let r = rt.send_danmaku(&msg).await;
                    Box::new(move |a: &mut TuiApp| match r {
                        Ok(()) => a.notice(format!("✓ 弹幕已发送: {msg}"), false),
                        Err(e) => a.notice(format_send_danmaku_error(&e), true),
                    })
                });
            }
        }
    }

    fn dispatch(&mut self, cmd: CliCommand) {
        match cmd {
            CliCommand::Help => {
                for l in HELP_TEXT.lines() {
                    self.push(FeedEntry::always(Line::from(l.fg(Gray))));
                }
            }
            CliCommand::Room(target) => {
                self.notice(format!("正在切换到房间 {target}..."), false);
                self.spawn(move |rt| async move {
                    let r = rt.switch_room(&target).await.map_err(|e| e.to_string());
                    Box::new(move |a: &mut TuiApp| match r {
                        Ok(id) => a.notice(format!("正在连接直播间 {id}..."), false),
                        Err(e) => a.notice(format!("切换房间 '{target}' 失败: {e}"), true),
                    })
                });
            }
            CliCommand::Leave => self.spawn(|rt| async move {
                let r = rt.disconnect_room().await.map_err(|e| e.to_string());
                Box::new(move |a: &mut TuiApp| match r {
                    Ok(()) => {
                        a.reset_room();
                        a.notice("已断开直播间", false);
                        a.push(FeedEntry::system("已断开直播间连接"));
                    }
                    Err(e) => a.notice(format!("断开房间失败: {e}"), true),
                })
            }),
            CliCommand::Info => {
                (self.room, self.info) = (self.rt.hub.room_state(), self.rt.hub.room_info());
                self.announce_room(true);
            }
            CliCommand::Me => {
                self.auth = self.rt.auth.current_state();
                self.announce_user(true);
            }
            CliCommand::Rooms => {
                self.notice("正在拉取房间列表...", false);
                self.spawn(|rt| async move {
                    let o = rt.fetch_room_options().await;
                    Box::new(move |a: &mut TuiApp| a.push_all(format_room_options(&o)))
                });
            }
            CliCommand::History(None) => {
                self.push_all(format_history(&self.rt.state_store.room_history()))
            }
            CliCommand::History(Some(id)) => match self.rt.remove_history_room(id) {
                Ok(_) => self.push(FeedEntry::success(format!("已从历史记录移除房间 {id}"))),
                Err(e) => self.push(FeedEntry::error(format!("移除历史记录失败: {e}"))),
            },
            CliCommand::Plugins => {
                let c = &self.rt.config.server;
                self.push_all(format_plugins(&self.rt.list_plugins(), &c.host, c.port));
            }
            CliCommand::Lan(sel) => self.handle_lan(sel),
            CliCommand::Raw(None) => {
                let st = if self.rt.is_record_raw_enabled() {
                    "开启"
                } else {
                    "关闭"
                };
                self.push(FeedEntry::system(format!(
                    "原始包旁路录制 (*_raw.jsonl): {st}（使用 /raw on 或 /raw off 切换）"
                )));
            }
            CliCommand::Raw(Some(on)) => match self.rt.set_record_raw(on) {
                Ok(()) => {
                    let st = if on { "开启" } else { "关闭" };
                    self.notice(format!("原始包录制已{st}"), false);
                    self.push(FeedEntry::success(format!(
                        "已{st}原始包旁路录制 (*_raw.jsonl)"
                    )));
                }
                Err(e) => self.push(FeedEntry::error(format!("切换原始包录制失败: {e}"))),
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
                self.ephemeral
                    .take_if(|n| !self.filter.allows_kind(&n.kind, n.price));
                self.scroll = 0;
                self.push(FeedEntry::system(format!(
                    "当前过滤设置: {}",
                    self.filter.summary()
                )));
            }
            CliCommand::Login => self.pending_login = true,
            CliCommand::Logout => match self.rt.auth.logout() {
                Ok(()) => self.notice("已退出当前账号", false),
                Err(e) => self.push(FeedEntry::error(format!("退出登录失败: {e}"))),
            },
            CliCommand::Clear => {
                self.entries.clear();
                self.ephemeral = None;
                (self.scroll, self.last_lines) = (0, 0);
                self.notice("屏幕已清空", false);
            }
            CliCommand::Quit => self.should_quit = true,
        }
        self.dirty = true;
    }

    fn handle_lan(&mut self, sel: Option<String>) {
        let Some(s) = sel.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            return self.push_all(format_lan_info(
                &self.rt.lan_urls(self.lan_path.as_deref()),
                self.lan_idx,
            ));
        };
        let p = if let Ok(n) = s.parse::<usize>() {
            let p = self.rt.lan_urls(self.lan_path.as_deref());
            if !p.urls.is_empty() {
                if !(1..=p.urls.len()).contains(&n) {
                    let max = p.urls.len();
                    return self.push(FeedEntry::error(format!(
                        "序号 {n} 超出范围（可用范围: 1..={max}）"
                    )));
                }
                self.lan_idx = n - 1;
            }
            p
        } else {
            (self.lan_path, self.lan_idx) = (Some(s.into()), 0);
            self.rt.lan_urls(self.lan_path.as_deref())
        };
        self.push_all(format_lan_info(&p, self.lan_idx));
    }

    fn handle_key(&mut self, key: KeyEvent) {
        if key.kind == KeyEventKind::Release {
            return;
        }
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        match (ctrl, key.code) {
            (true, KeyCode::Char('c' | 'C')) => self.should_quit = true,
            (true, KeyCode::Char('d' | 'D')) if self.input.text.is_empty() => {
                self.should_quit = true
            }
            (true, KeyCode::Char('u' | 'U')) => self.input.clear(),
            (true, KeyCode::Char('l' | 'L')) => self.dispatch(CliCommand::Clear),
            (true, KeyCode::Up) => self.scroll = self.scroll.saturating_add(3),
            (true, KeyCode::Down) => self.scroll = self.scroll.saturating_sub(3),
            (true, KeyCode::End) => self.scroll = 0,
            (_, KeyCode::Enter) => {
                let s = self.input.take_submitted();
                self.scroll = 0;
                self.submit(s);
            }
            (_, KeyCode::Tab) => match complete_command(&self.input.text) {
                Some(c) => {
                    self.input.set(c);
                    self.input.hist_idx = None;
                }
                None => return,
            },
            (_, KeyCode::Backspace) if self.input.cursor > 0 => {
                self.input.cursor -= 1;
                self.input.delete_at(self.input.cursor);
            }
            (_, KeyCode::Delete) if self.input.cursor < self.input.len() => {
                self.input.delete_at(self.input.cursor)
            }
            (_, KeyCode::Left) => self.input.cursor = self.input.cursor.saturating_sub(1),
            (_, KeyCode::Right) => {
                self.input.cursor = (self.input.cursor + 1).min(self.input.len())
            }
            (_, KeyCode::Home) => self.input.cursor = 0,
            (_, KeyCode::End) if self.scroll > 0 => self.scroll = 0,
            (_, KeyCode::End) => self.input.cursor = self.input.len(),
            (_, KeyCode::Up) => self.input.step_history(true),
            (_, KeyCode::Down) => self.input.step_history(false),
            (_, KeyCode::PageUp) => self.scroll = self.scroll.saturating_add(10),
            (_, KeyCode::PageDown) => self.scroll = self.scroll.saturating_sub(10),
            (false, KeyCode::Char(c)) if !key.modifiers.contains(KeyModifiers::ALT) => {
                self.input.insert(c)
            }
            _ => return,
        }
        self.dirty = true;
    }

    fn draw(&mut self, frame: &mut Frame<'_>) {
        let layout = Layout::vertical([
            Constraint::Length(2),
            Constraint::Min(5),
            Constraint::Length(3),
        ]);
        let [hdr, feed, inp] = layout.areas(frame.area());
        self.draw_header(frame, hdr);
        self.draw_feed(frame, feed);
        self.draw_input(frame, inp);
    }

    fn draw_header(&self, frame: &mut Frame<'_>, area: Rect) {
        let cfg = &self.rt.config;
        let user = if self.auth.is_login {
            sp(format!("● @{} ({})", self.auth.uname, self.auth.mid), Green)
        } else {
            "○ 游客模式".fg(Yellow)
        };
        let rec = match (cfg.record.enabled, self.rt.is_record_raw_enabled()) {
            (true, true) => "REC+RAW".fg(Magenta),
            (true, false) => "REC".fg(Green),
            (false, true) => "RAW".fg(Magenta),
            (false, false) => "未录制".fg(DarkGray),
        };
        let listen = format!(
            "监听 {}:{}",
            display_listen_host(&cfg.server.host),
            cfg.server.port
        );
        let sep = "  │  ".fg(DarkGray);
        let line1 = Line::from(vec![
            " dambo-cli ".bg(Blue).fg(White).bold(),
            Span::raw(" "),
            user,
            sep.clone(),
            rec,
            sep,
            sp(listen, Cyan),
        ]);
        let mut line2 = if self.room.room_id == 0 {
            vec![" ○ 未连接直播间（输入 /room <房间号> 连接）".fg(DarkGray)]
        } else if !self.room.connected {
            vec![sp(
                format!(" ◌ 正在连接房间 {} ...", self.room.room_id),
                Yellow,
            )]
        } else {
            let m = RoomDisplayMeta::from(&self.info, &self.room);
            let (b, c) = live_badge(m.live_kind);
            let u = if m.uname.is_empty() { "-" } else { m.uname };
            let t = if m.title.is_empty() {
                "(无标题)"
            } else {
                m.title
            };
            vec![
                spb(format!(" {b} "), c),
                spb(format!("{} ", m.room_id), White),
                sp(format!("{u} "), Cyan),
                sp(format!("· {t}"), Gray),
            ]
        };
        if let Some(b) = self.filter.short_badge() {
            line2.push(sp(format!("  [过滤: {b}]"), Yellow));
        }
        frame.render_widget(
            Paragraph::new(Text::from(vec![line1, Line::from(line2)])),
            area,
        );
    }

    fn draw_feed(&mut self, frame: &mut Frame<'_>, area: Rect) {
        let visible: Vec<Line<'_>> = self
            .entries
            .iter()
            .filter(|e| {
                e.kind_filter
                    .as_ref()
                    .is_none_or(|(k, p)| self.filter.allows_kind(k, *p))
            })
            .map(|e| e.line.clone())
            .collect();
        let title = if self.scroll > 0 {
            sp(
                format!(
                    " 弹幕与动态 [暂停滚动 ↑{}行 · 按 End 回到底部] ",
                    self.scroll
                ),
                Yellow,
            )
        } else {
            " 弹幕与动态 ".fg(Gray)
        };
        let block = Block::bordered().border_style(DarkGray).title(title);
        let inner = block.inner(area);
        frame.render_widget(block, area);
        let (feed_area, eph_area) = if inner.height >= 2 {
            let [f, e] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);
            (f, Some(e))
        } else {
            (inner, None)
        };
        let max_w = usize::from(feed_area.width.max(1));
        let total: usize = visible
            .iter()
            .map(|l| {
                let (mut rows, mut col) = (1usize, 0usize);
                for ch in l.spans.iter().flat_map(|s| s.content.chars()) {
                    let w = ch.width().unwrap_or(0);
                    if col + w > max_w && col > 0 {
                        (rows, col) = (rows + 1, w);
                    } else {
                        col += w;
                    }
                }
                rows
            })
            .sum();
        let max_s = total.saturating_sub(feed_area.height as usize);
        if self.scroll > 0 && total > self.last_lines {
            self.scroll = self.scroll.saturating_add(total - self.last_lines);
        }
        (self.last_lines, self.scroll) = (total, self.scroll.min(max_s));
        let scroll = max_s.saturating_sub(self.scroll).min(u16::MAX as usize) as u16;
        let para = Paragraph::new(Text::from(visible))
            .wrap(Wrap { trim: false })
            .scroll((scroll, 0));
        frame.render_widget(para, feed_area);
        if let Some(ea) = eph_area
            && let Some(eph) = self
                .ephemeral
                .as_ref()
                .filter(|n| self.filter.allows_kind(&n.kind, n.price))
        {
            frame.render_widget(&eph.line, ea);
        }
    }

    fn draw_input(&self, frame: &mut Frame<'_>, area: Rect) {
        let t = self.input.text.trim_start();
        let is_cmd = t.starts_with('/') && !t.starts_with("//");
        let n = self.input.len();
        let (title, color) = if let Some((ref msg, err, _)) = self.notice {
            (format!(" {msg} "), if err { Red } else { Green })
        } else if is_cmd {
            (
                " 命令模式 (Enter 执行 | Tab 补全 | /help 帮助) ".into(),
                Yellow,
            )
        } else if !self.auth.is_login {
            (
                " 弹幕输入 (未登录 · 输入 /login 扫码登录 | /help 命令) ".into(),
                DarkGray,
            )
        } else if !self.room.connected || self.room.room_id == 0 {
            (
                " 弹幕输入 (未进房 · 输入 /room <房间号> 连接 | /help 命令) ".into(),
                DarkGray,
            )
        } else {
            let c = if n > DANMAKU_MAX_CHARS { Red } else { Cyan };
            (
                format!(" 发送弹幕 (Enter 发送 | /help 命令) [{n}/{DANMAKU_MAX_CHARS}] "),
                c,
            )
        };
        let prompt = if is_cmd { "> " } else { "💬 " };
        let pw = prompt.width();
        let cols = (area.width.saturating_sub(2) as usize).saturating_sub(pw);
        let (vis, cur) = self.input.visible_slice(cols);
        let block = Block::bordered()
            .border_style(color)
            .title(sp(title, color));
        let line = Line::from(vec![prompt.fg(color), sp(vis, White)]);
        frame.render_widget(Paragraph::new(line).block(block), area);
        if area.width > 2 && area.height > 2 {
            let x = (area.x + 1 + pw as u16 + cur).min(area.x + area.width.saturating_sub(2));
            frame.set_cursor_position(Position::new(x, area.y + 1));
        }
    }
}

pub struct TuiChannels {
    pub ws_rx: broadcast::Receiver<ChannelAMessage>,
    pub room_rx: watch::Receiver<RoomStateSnapshot>,
    pub auth_rx: watch::Receiver<AuthState>,
    pub event_rx: broadcast::Receiver<ChannelBMessage>,
    pub logger_handle: CliLoggerHandle,
}

fn drain_burst(
    app: &mut TuiApp,
    ch: &mut TuiChannels,
    log_rx: &mut mpsc::UnboundedReceiver<CliLogEntry>,
    task_rx: &mut mpsc::UnboundedReceiver<UiTask>,
) {
    for _ in 0..64 {
        let mut any = false;
        match ch.ws_rx.try_recv() {
            Ok(m) => {
                app.on_ws(m);
                any = true;
            }
            Err(broadcast::error::TryRecvError::Lagged(n)) => {
                app.on_ws_lagged(n);
                any = true;
            }
            Err(_) => {}
        }
        if let Ok(e) = ch.event_rx.try_recv() {
            app.on_event(e);
            any = true;
        }
        if let Ok(l) = log_rx.try_recv() {
            app.push(format_cli_log(&l));
            any = true;
        }
        if let Ok(t) = task_rx.try_recv() {
            t(app);
            any = true;
        }
        if !any {
            break;
        }
    }
}

pub async fn run_tui(
    rt: Arc<DamboRuntime>,
    mut ch: TuiChannels,
    shutdown_rx: &mut watch::Receiver<bool>,
) -> Result<()> {
    let ((task_tx, mut task_rx), (log_tx, mut log_rx)) =
        (mpsc::unbounded_channel(), mpsc::unbounded_channel());
    let mut app = TuiApp::new(rt.clone(), task_tx);
    app.announce_user(false);
    app.push_all(format_lan_info(&rt.lan_urls(None), 0));
    app.push(FeedEntry::system(
        "提示: 直接输入文本回车发送弹幕，输入 /help 查看命令，Ctrl+C 退出",
    ));
    let snap = rt.hub.snapshot();
    if snap.room_id > 0 {
        app.apply_snapshot(snap);
    }

    while !*shutdown_rx.borrow() && !app.should_quit {
        let guard = TerminalGuard::enter()?;
        let mut term = Terminal::new(CrosstermBackend::new(io::stdout()))?;
        term.clear()?;
        ch.logger_handle.set_tui(Some(log_tx.clone()));
        let mut events = EventStream::new();
        app.dirty = true;
        let mut tick = tokio::time::interval(Duration::from_millis(500));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

        loop {
            if app.dirty {
                term.draw(|f| app.draw(f))?;
                app.dirty = false;
            }
            tokio::select! {
                _ = crate::wait_for_shutdown(shutdown_rx) => { app.should_quit = true; break; }
                ev = events.next() => match ev {
                    Some(Ok(Event::Key(k))) => app.handle_key(k),
                    Some(Ok(Event::Mouse(m))) => match m.kind {
                        MouseEventKind::ScrollUp => { app.scroll = app.scroll.saturating_add(3); app.dirty = true; }
                        MouseEventKind::ScrollDown => { app.scroll = app.scroll.saturating_sub(3); app.dirty = true; }
                        _ => {}
                    },
                    Some(Ok(Event::Resize(_, _))) => app.dirty = true,
                    Some(Ok(_)) => {}
                    Some(Err(_)) | None => { app.should_quit = true; break; }
                },
                res = ch.ws_rx.recv() => match res {
                    Ok(m) => app.on_ws(m),
                    Err(broadcast::error::RecvError::Lagged(n)) => app.on_ws_lagged(n),
                    Err(broadcast::error::RecvError::Closed) => {}
                },
                Ok(e) = ch.event_rx.recv() => app.on_event(e),
                Ok(()) = ch.room_rx.changed() => app.on_ws(ChannelAMessage::RoomState(ch.room_rx.borrow().clone())),
                Ok(()) = ch.auth_rx.changed() => app.on_auth(ch.auth_rx.borrow().clone()),
                Some(l) = log_rx.recv() => app.push(format_cli_log(&l)),
                Some(t) = task_rx.recv() => t(&mut app),
                _ = tick.tick() => {
                    let now = Instant::now();
                    let a = app.notice.take_if(|(_, _, t)| now.saturating_duration_since(*t) >= NOTICE_TTL).is_some();
                    let b = app.ephemeral.take_if(|n| now.saturating_duration_since(n.set_at) >= EPHEMERAL_TTL).is_some();
                    if a || b { app.dirty = true; }
                }
            }
            if app.should_quit || app.pending_login {
                break;
            }
            drain_burst(&mut app, &mut ch, &mut log_rx, &mut task_rx);
        }

        drop(events);
        ch.logger_handle.set_tui(None);
        drop((term, guard));
        if app.pending_login && !app.should_quit && !*shutdown_rx.borrow() {
            app.pending_login = false;
            println!("\n正在获取 B 站登录二维码...");
            if !crate::run_cli_qr_login(&rt, shutdown_rx).await || *shutdown_rx.borrow() {
                break;
            }
            app.on_auth(rt.auth.current_state());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_input_state_and_ephemeral_notice() {
        let mut inp = InputState::default();
        "你好ab👋".chars().for_each(|c| inp.insert(c));
        assert_eq!((inp.text.as_str(), inp.len()), ("你好ab👋", 5));
        inp.delete_at(3);
        inp.cursor = 1;
        inp.insert('啊');
        inp.delete_at(inp.len() - 1);
        inp.delete_at(0);
        inp.cursor = 0;
        assert_eq!(
            (inp.text.as_str(), inp.visible_slice(6)),
            ("啊好a", ("啊好a".into(), 0))
        );

        inp.clear();
        "你👋好a".chars().for_each(|c| inp.insert(c));
        assert_eq!(inp.visible_slice(0), (String::new(), 0));
        inp.cursor = 2;
        for w in 1..=6 {
            let (v, c) = inp.visible_slice(w);
            assert!(v.width() <= w && usize::from(c) <= v.width(), "w={w}");
        }
        assert_eq!(inp.take_submitted(), "你👋好a");
        inp.insert('草');
        inp.step_history(true);
        assert_eq!(inp.text, "你👋好a");
        inp.step_history(false);
        assert_eq!(inp.text, "草");

        let mut f = DisplayFilter::new(true);
        let t1 = Instant::now() + Duration::from_secs(2);
        let mk = |k: &str, l: &'static str| {
            Some(EphemeralNotice {
                kind: k.into(),
                price: 0,
                line: l.into(),
                set_at: t1,
            })
        };
        let mut slot = mk("guard_enter", "欢迎 舰长 乙 进入直播间");
        assert!(
            slot.take_if(
                |n| (t1 + Duration::from_secs(4)).saturating_duration_since(n.set_at)
                    >= EPHEMERAL_TTL
            )
            .is_none()
        );
        f.show_enter = false;
        assert!(slot.take_if(|n| !f.allows_kind(&n.kind, n.price)).is_some());
        slot = mk("like", "♥ 丙 为主播点赞了");
        assert!(
            slot.take_if(
                |n| (t1 + EPHEMERAL_TTL).saturating_duration_since(n.set_at) >= EPHEMERAL_TTL
            )
            .is_some()
        );
    }

    #[test]
    fn test_drain_burst_lagged_resyncs_snapshot() {
        let tmp = std::env::temp_dir().join(format!("dambo_tui_lag_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let rt = Arc::new(DamboRuntime::from_config_path(tmp.join("etc/config.toml")).unwrap());
        rt.hub
            .update_room_state(true, true, Some("Anchor".into()), Some("Title".into()));
        let (ws_tx, ws_rx) = broadcast::channel::<ChannelAMessage>(1);
        for i in 0..3u64 {
            let mut it = dambo_core::model::SnapshotItem::default();
            (it.id, it.seq, it.kind, it.content) = (i + 1, i + 1, "chat".into(), format!("m{i}"));
            let _ = ws_tx.send(ChannelAMessage::Event(Box::new(it)));
        }
        let mut ch = TuiChannels {
            ws_rx,
            room_rx: watch::channel(RoomStateSnapshot::default()).1,
            auth_rx: watch::channel(AuthState::default()).1,
            event_rx: broadcast::channel::<ChannelBMessage>(1).1,
            logger_handle: CliLoggerHandle::default(),
        };
        let ((task_tx, mut task_rx), (_, mut log_rx)) =
            (mpsc::unbounded_channel(), mpsc::unbounded_channel());
        let mut app = TuiApp::new(Arc::clone(&rt), task_tx);
        app.room = RoomStateSnapshot::default();
        drain_burst(&mut app, &mut ch, &mut log_rx, &mut task_rx);
        assert_eq!(
            (app.room.room_uname.as_str(), app.room.room_title.as_str()),
            ("Anchor", "Title")
        );
        assert!(app.room.is_live && app.room.connected);
        let joined: String = app.entries.iter().map(|e| e.line.to_string()).collect();
        assert!(joined.contains("滞后 2 条，已同步最新快照"));
        drop((app, rt));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
