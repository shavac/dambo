use dambo_core::config::SecurityMode;
use dambo_core::model::{AuthState, RoomInfoSnapshot, RoomStateSnapshot};
use dambo_core::net::LanUrlsPayload;
#[cfg(feature = "tui")]
use {
    crate::logger::CliLogEntry,
    chrono::{DateTime, Local, TimeZone},
    dambo_core::auth::SendDanmakuError,
    dambo_core::model::{RoomOptionsPayload, RoomQuickItem, SnapshotItem},
    dambo_core::plugin::PluginInfo,
    dambo_core::state::RoomHistoryEntry,
    ratatui::style::{Color, Stylize},
    ratatui::text::{Line, Span},
};

pub use dambo_core::server::{connect_host, display_listen_host, is_wildcard_host};

pub(crate) fn display_url_host(host: &str) -> String {
    if is_wildcard_host(host) {
        connect_host(host).to_string()
    } else {
        display_listen_host(host)
    }
}

/// Display filter mode for the live danmaku & event viewport.
#[cfg(feature = "tui")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FilterMode {
    All,
    ChatOnly,
    PaidOnly,
}

/// Active viewport visibility filter settings.
#[cfg(feature = "tui")]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DisplayFilter {
    pub mode: FilterMode,
    pub show_enter: bool,
    pub show_like: bool,
}

#[cfg(feature = "tui")]
impl DisplayFilter {
    pub fn new(show_enter: bool) -> Self {
        Self {
            mode: FilterMode::All,
            show_enter,
            show_like: true,
        }
    }

    /// Returns `true` if an incoming `SnapshotItem` should be rendered under current filters.
    pub fn allows_kind(&self, kind: &str, price: u64) -> bool {
        if is_status_kind(kind) {
            return true;
        }
        match self.mode {
            FilterMode::ChatOnly => kind == "chat",
            FilterMode::PaidOnly => {
                matches!(kind, "superchat" | "super_chat" | "guard")
                    || (kind == "gift" && price > 0)
            }
            FilterMode::All => match kind {
                "enter" | "guard_enter" => self.show_enter,
                "like" => self.show_like,
                _ => true,
            },
        }
    }

    pub fn summary(&self) -> String {
        let mode_str = match self.mode {
            FilterMode::All => "all (全部)",
            FilterMode::ChatOnly => "chat (仅弹幕)",
            FilterMode::PaidOnly => "paid (仅礼物/SC/上舰)",
        };
        let flag = |b| if b { "显示" } else { "隐藏" };
        format!(
            "模式: {mode_str} | 进房: {} | 点赞: {}",
            flag(self.show_enter),
            flag(self.show_like)
        )
    }

    pub fn short_badge(&self) -> Option<String> {
        let mut parts = Vec::new();
        match self.mode {
            FilterMode::All => {}
            FilterMode::ChatOnly => parts.push("仅弹幕"),
            FilterMode::PaidOnly => parts.push("仅付费"),
        }
        if !self.show_enter {
            parts.push("隐藏进房");
        }
        if !self.show_like {
            parts.push("隐藏点赞");
        }
        (!parts.is_empty()).then(|| parts.join("·"))
    }
}

#[cfg(feature = "tui")]
fn is_status_kind(kind: &str) -> bool {
    matches!(
        kind,
        "live"
            | "preparing"
            | "room_change"
            | "room_silent"
            | "room_block"
            | "warning"
            | "cut_off"
            | "superchat_delete"
            | "reconnected"
    )
}

/// Returns `true` for high-frequency ephemeral presence/activity events
/// rendered on the pinned bottom line instead of scrolling into the main feed.
#[cfg(feature = "tui")]
pub fn is_ephemeral_kind(kind: &str) -> bool {
    matches!(kind, "enter" | "guard_enter" | "like")
}

/// A single logical row stored in the TUI message buffer.
#[cfg(feature = "tui")]
#[derive(Clone, Debug)]
pub struct FeedEntry {
    /// `Some((kind, price))` for stream events subject to `/filter`; `None` for cards/system/errors.
    pub kind_filter: Option<(String, u64)>,
    pub line: Line<'static>,
}

#[cfg(feature = "tui")]
impl FeedEntry {
    pub fn always(line: Line<'static>) -> Self {
        Self {
            kind_filter: None,
            line,
        }
    }

    fn tagged(
        icon: &'static str,
        icon_color: Color,
        text: impl Into<String>,
        text_color: Color,
    ) -> Self {
        Self::always(Line::from(vec![
            icon.fg(icon_color),
            Span::styled(text.into(), text_color),
        ]))
    }

    pub fn system(text: impl Into<String>) -> Self {
        Self::tagged("ℹ ", Color::Cyan, text, Color::Gray)
    }

    pub fn success(text: impl Into<String>) -> Self {
        Self::tagged("✓ ", Color::Green, text, Color::Green)
    }

    pub fn error(text: impl Into<String>) -> Self {
        Self::tagged("✗ ", Color::Red, text, Color::Red)
    }
}

/// Normalize Unix timestamps in seconds / ms / µs / ns to 13-digit milliseconds.
#[cfg(feature = "tui")]
fn normalize_timestamp_to_ms(ts: u64) -> Option<u64> {
    match ts {
        1_000_000_000_000_000_000.. => Some(ts / 1_000_000),
        1_000_000_000_000_000.. => Some(ts / 1_000),
        1_000_000_000_000.. => Some(ts),
        1_000_000_000.. => Some(ts.saturating_mul(1_000)),
        _ => None,
    }
}

/// Format a Unix timestamp (ms, or normalized from s/µs/ns) as local `HH:MM:SS`.
#[cfg(feature = "tui")]
pub fn format_timestamp_hms(ts_raw: u64) -> String {
    let dt: DateTime<Local> = normalize_timestamp_to_ms(ts_raw)
        .and_then(|ms| {
            Local
                .timestamp_opt((ms / 1000) as i64, ((ms % 1000) * 1_000_000) as u32)
                .single()
        })
        .unwrap_or_else(Local::now);
    dt.format("%H:%M:%S").to_string()
}

/// Format Unix seconds timestamp as local `YYYY-MM-DD HH:MM:SS`.
#[cfg(feature = "tui")]
pub fn format_unix_secs_local(secs: u64) -> String {
    Local
        .timestamp_opt(secs as i64, 0)
        .single()
        .unwrap_or_else(Local::now)
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

/// Convert gold seeds (`1000` = `¥1`) to a compact CNY display string.
#[cfg(feature = "tui")]
pub fn format_price_cny(price_seeds: u64) -> String {
    if price_seeds == 0 {
        return String::new();
    }
    if price_seeds.is_multiple_of(1000) {
        return format!("¥{}", price_seeds / 1000);
    }
    let s = format!("{:.2}", price_seeds as f64 / 1000.0);
    format!("¥{}", s.trim_end_matches('0').trim_end_matches('.'))
}

/// Map Bilibili guard level (`1`/`2`/`3`) to its Chinese display name.
#[cfg(feature = "tui")]
pub fn format_guard_name(level: Option<u8>) -> &'static str {
    match level {
        Some(1) => "总督",
        Some(2) => "提督",
        Some(3) => "舰长",
        _ => "大航海",
    }
}

#[cfg(feature = "tui")]
fn card_header(title: &'static str, color: Color) -> FeedEntry {
    FeedEntry::always(Line::from(vec!["┌─ ".fg(color), title.fg(color).bold()]))
}

#[cfg(feature = "tui")]
fn card_footer(color: Color) -> FeedEntry {
    FeedEntry::always(Line::from(
        "└────────────────────────────────────────".fg(color),
    ))
}

#[cfg(feature = "tui")]
fn card_row(label: &str, value_spans: Vec<Span<'static>>) -> FeedEntry {
    let mut spans = vec![
        "│ ".fg(Color::DarkGray),
        Span::styled(format!("{label:<6}"), Color::DarkGray).bold(),
    ];
    spans.extend(value_spans);
    FeedEntry::always(Line::from(spans))
}

#[cfg(feature = "tui")]
fn room_list_row(
    indent: &str,
    room_id: u64,
    uname: &str,
    uname_color: Color,
    title: &str,
) -> FeedEntry {
    let uname = if uname.is_empty() { "-" } else { uname };
    FeedEntry::always(Line::from(vec![
        Span::styled(format!("{indent}{room_id} "), Color::White),
        Span::styled(format!("{uname} "), uname_color),
        Span::styled(title.to_string(), Color::Gray),
    ]))
}

struct RoomDisplayMeta<'a> {
    room_id: u64,
    short_id: Option<u64>,
    uname: &'a str,
    title: &'a str,
    parent_area: &'a str,
    area: &'a str,
    live_kind: u8,
}

impl<'a> RoomDisplayMeta<'a> {
    fn from(info: &'a RoomInfoSnapshot, state: &'a RoomStateSnapshot) -> Self {
        let room_id = if info.room_id > 0 {
            info.room_id
        } else {
            state.room_id
        };
        let pick =
            |a: &'a str, b: &'a str| [a, b].into_iter().map(str::trim).find(|s| !s.is_empty());
        let live_kind = if info.live_status == 1 || state.is_live {
            1
        } else if info.live_status == 2 {
            2
        } else {
            0
        };
        Self {
            room_id,
            short_id: (info.short_id > 0 && info.short_id != room_id).then_some(info.short_id),
            uname: pick(&info.uname, &state.room_uname).unwrap_or(""),
            title: pick(&info.title, &state.room_title).unwrap_or(""),
            parent_area: info.parent_area_name.trim(),
            area: info.area_name.trim(),
            live_kind,
        }
    }

    fn area_display(&self, sep: &str) -> Option<String> {
        match (self.parent_area, self.area) {
            ("", "") => None,
            (p, "") => Some(p.to_string()),
            ("", a) => Some(a.to_string()),
            (p, a) => Some(format!("{p}{sep}{a}")),
        }
    }
}

/// Render a structured User Info card when logged in (or guest status notice).
#[cfg(feature = "tui")]
pub fn format_user_info_lines(auth: &AuthState, my_room: Option<&RoomQuickItem>) -> Vec<FeedEntry> {
    if !auth.is_login {
        return vec![FeedEntry::always(Line::from(vec![
            "┌─ ".fg(Color::Yellow),
            "用户信息 · 游客模式".fg(Color::Yellow).bold(),
            "（只读，不可发弹幕；输入 /login 可随时扫码登录）".fg(Color::Gray),
        ]))];
    }

    let mut lines = vec![
        card_header("用户信息", Color::Green),
        card_row(
            "昵称",
            vec![
                Span::styled(format!("@{}", auth.uname), Color::Cyan).bold(),
                Span::styled(format!("  (UID: {})", auth.mid), Color::DarkGray),
            ],
        ),
    ];
    if let Some(room) = my_room {
        let status = if room.is_live {
            "● 直播中".fg(Color::Green)
        } else {
            "○ 未开播".fg(Color::DarkGray)
        };
        let title = match room.title.trim() {
            "" => "(无标题)",
            t => t,
        };
        lines.push(card_row(
            "我的间",
            vec![
                Span::styled(room.room_id.to_string(), Color::White),
                Span::raw(" · "),
                Span::styled(title.to_string(), Color::Gray),
                Span::raw(" "),
                status,
            ],
        ));
    }
    lines.push(card_footer(Color::Green));
    lines
}

/// Render a structured Room Info card upon entering/inspecting a live room.
#[cfg(feature = "tui")]
pub fn format_room_info_lines(
    info: &RoomInfoSnapshot,
    state: &RoomStateSnapshot,
    host: &str,
    port: u16,
    record_enabled: bool,
    record_raw: bool,
) -> Vec<FeedEntry> {
    if info.room_id == 0 && state.room_id == 0 {
        return vec![FeedEntry::system(
            "当前未连接任何直播间，输入 /room <房间号或链接> 进入直播间",
        )];
    }

    let meta = RoomDisplayMeta::from(info, state);
    let uname = if meta.uname.is_empty() {
        "(未知主播)"
    } else {
        meta.uname
    };
    let title = if meta.title.is_empty() {
        "(无标题)"
    } else {
        meta.title
    };
    let (status_text, status_color) = match meta.live_kind {
        1 => match info.start_time.filter(|&t| t > 0) {
            Some(st) => (
                format!("● 直播中（开播于 {}）", format_unix_secs_local(st)),
                Color::Green,
            ),
            None => ("● 直播中".into(), Color::Green),
        },
        2 => ("● 轮播中".into(), Color::Yellow),
        _ => ("○ 未开播".into(), Color::DarkGray),
    };

    let mut room_spans = vec![Span::styled(meta.room_id.to_string(), Color::White).bold()];
    if let Some(sid) = meta.short_id {
        room_spans.push(Span::styled(format!("  (短号: {sid})"), Color::DarkGray));
    }
    room_spans.push(if state.connected {
        "  [已连接]".fg(Color::Green)
    } else {
        "  [连接中/重连]".fg(Color::Yellow)
    });

    let mut anchor_spans = vec![Span::styled(uname.to_string(), Color::Cyan).bold()];
    if info.uid > 0 {
        anchor_spans.push(Span::styled(
            format!("  (UID: {})", info.uid),
            Color::DarkGray,
        ));
    }

    let url_host = display_url_host(host);
    let urls = format!(
        "控制面板 http://{url_host}:{port}/ | 透明弹幕源 http://{url_host}:{port}/transparent-danmu/ | 列表 http://{url_host}:{port}/list/ | WS ws://{url_host}:{port}/ws"
    );
    let service_text = if is_wildcard_host(host) {
        format!("监听 {}:{port} | {urls}", display_listen_host(host))
    } else {
        urls
    };
    let rec_desc = match (record_enabled, record_raw) {
        (true, true) => "开启 (.jsonl + *_raw.jsonl)",
        (true, false) => "开启 (.jsonl)",
        (false, true) => "仅原始包 (*_raw.jsonl)",
        (false, false) => "关闭",
    };

    let mut lines = vec![
        card_header("直播间信息", Color::Blue),
        card_row("房间", room_spans),
        card_row("主播", anchor_spans),
        card_row("标题", vec![Span::styled(title.to_string(), Color::White)]),
    ];
    if let Some(area_text) = meta.area_display(" / ") {
        lines.push(card_row("分区", vec![Span::styled(area_text, Color::Gray)]));
    }
    lines.extend([
        card_row("状态", vec![Span::styled(status_text, status_color)]),
        card_row("服务", vec![Span::styled(service_text, Color::DarkGray)]),
        card_row("录制", vec![rec_desc.fg(Color::DarkGray)]),
        card_footer(Color::Blue),
    ]);
    lines
}

/// Plain-text user summary suitable for headless stdout/log output.
pub fn format_user_info_plain(auth: &AuthState) -> String {
    if auth.is_login {
        format!("👤 已登录 B 站账号: @{} (UID: {})", auth.uname, auth.mid)
    } else {
        "👤 当前为游客模式（只读，未登录账号）".into()
    }
}

/// Plain-text room summary suitable for headless stdout/log output.
pub fn format_room_info_plain(info: &RoomInfoSnapshot, state: &RoomStateSnapshot) -> String {
    let meta = RoomDisplayMeta::from(info, state);
    let short = meta
        .short_id
        .map_or_else(String::new, |s| format!("(短号 {s})"));
    let status = match meta.live_kind {
        1 => "直播中",
        2 => "轮播中",
        _ => "未开播",
    };
    let area = meta
        .area_display("/")
        .map_or_else(String::new, |a| format!(" [{a}]"));
    format!(
        "📺 进入直播间 {}{} · {} · 《{}》{} ({})",
        meta.room_id, short, meta.uname, meta.title, area, status
    )
}

#[cfg(feature = "tui")]
fn push_medal_span(spans: &mut Vec<Span<'static>>, item: &SnapshotItem) {
    if let Some(lv) = item.medal_level.filter(|&lv| lv > 0) {
        let label = match item.medal_name.as_deref().map(str::trim) {
            Some(name) if !name.is_empty() => format!("[{name} {lv}] "),
            _ => format!("[牌 {lv}] "),
        };
        spans.push(Span::styled(label, Color::DarkGray));
    }
}

/// Format a live or replayed Channel A `SnapshotItem` into a styled TUI `FeedEntry`.
#[cfg(feature = "tui")]
pub fn format_snapshot_item(item: &SnapshotItem) -> FeedEntry {
    let mut spans = vec![Span::styled(
        format!("[{}] ", format_timestamp_hms(item.timestamp)),
        Color::DarkGray,
    )];
    let non_empty = (!item.content.trim().is_empty()).then_some(item.content.as_str());
    let push_price = |spans: &mut Vec<Span<'static>>, color: Color, bold: bool| {
        let p = format_price_cny(item.price);
        if !p.is_empty() {
            let span = Span::styled(format!(" ({p})"), color);
            spans.push(if bold { span.bold() } else { span });
        }
    };

    let kind = item.kind.as_str();
    match kind {
        "chat" => {
            push_medal_span(&mut spans, item);
            spans.push(Span::styled(format!("{}: ", item.uname), Color::Cyan).bold());
            let body = if item.emoticon.is_some() {
                if item.content.trim().is_empty() {
                    "[表情]".into()
                } else {
                    format!("[表情] {}", item.content)
                }
            } else {
                item.content.clone()
            };
            spans.push(Span::styled(body, Color::White));
        }
        "gift" => {
            push_medal_span(&mut spans, item);
            let c = if item.price > 0 {
                Color::Yellow
            } else {
                Color::LightBlue
            };
            spans.extend([
                "🎁 ".fg(c),
                Span::styled(item.uname.clone(), c).bold(),
                Span::styled(format!(" 送出 {}", item.content), c),
            ]);
            push_price(&mut spans, Color::LightYellow, true);
        }
        "superchat" | "super_chat" => {
            let p = format_price_cny(item.price);
            let badge = if p.is_empty() {
                "[SC] ".into()
            } else {
                format!("[SC {p}] ")
            };
            spans.push(Span::styled(badge, Color::Red).bold());
            push_medal_span(&mut spans, item);
            spans.extend([
                Span::styled(format!("{}: ", item.uname), Color::LightRed).bold(),
                Span::styled(item.content.clone(), Color::White),
            ]);
        }
        "guard" => {
            let gname = format_guard_name(item.guard_level);
            let detail = if item.content.trim().is_empty() {
                format!(" 开通了{gname}")
            } else {
                format!(" {}", item.content)
            };
            spans.extend([
                Span::styled(format!("[{gname}] "), Color::Magenta).bold(),
                Span::styled(item.uname.clone(), Color::Magenta).bold(),
                Span::styled(detail, Color::LightMagenta),
            ]);
            push_price(&mut spans, Color::Yellow, false);
        }
        "guard_enter" => spans.push(Span::styled(
            format!(
                "欢迎 {} {} 进入直播间",
                format_guard_name(item.guard_level),
                item.uname
            ),
            Color::Magenta,
        )),
        "enter" => {
            push_medal_span(&mut spans, item);
            spans.push(Span::styled(
                format!("→ {} 进入了直播间", item.uname),
                Color::DarkGray,
            ));
        }
        "follow" | "special_follow" | "mutual_follow" | "share" => {
            let default_action = match kind {
                "follow" => "关注了直播间",
                "special_follow" => "特别关注了直播间",
                "mutual_follow" => "互粉了直播间",
                _ => "分享了直播间",
            };
            spans.push(Span::styled(
                format!("★ {} {}", item.uname, non_empty.unwrap_or(default_action)),
                Color::Green,
            ));
        }
        "like" => spans.push(Span::styled(
            format!("♥ {} {}", item.uname, non_empty.unwrap_or("为主播点赞了")),
            Color::DarkGray,
        )),
        "live" | "reconnected" => spans
            .push(Span::styled(format!("● {}", non_empty.unwrap_or(kind)), Color::Green).bold()),
        "preparing" | "room_silent" | "room_block" | "warning" | "cut_off" => {
            spans.push(Span::styled(
                format!("▲ {}", non_empty.unwrap_or(kind)),
                Color::Yellow,
            ));
        }
        "room_change" => spans.push(Span::styled(
            format!("✎ 直播间信息变更: {}", item.content),
            Color::Blue,
        )),
        "superchat_delete" => {
            let ids = item.ids.as_ref().map_or_default(|v| {
                v.iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
                    .join(",")
            });
            spans.push(Span::styled(
                format!("✕ 撤回醒目留言 [{ids}]"),
                Color::DarkGray,
            ));
        }
        _ => {
            let text = if item.uname.is_empty() {
                format!("[{kind}] {}", item.content)
            } else {
                format!("[{kind}] {}: {}", item.uname, item.content)
            };
            spans.push(Span::styled(text, Color::Gray));
        }
    }

    FeedEntry {
        kind_filter: Some((item.kind.clone(), item.price)),
        line: Line::from(spans),
    }
}

/// Convert `SendDanmakuError` into a user-friendly Chinese error message.
#[cfg(feature = "tui")]
pub fn format_send_danmaku_error(err: &SendDanmakuError) -> String {
    match err {
        SendDanmakuError::NotLoggedIn => "尚未登录 B 站账号，请先输入 /login 扫码登录".into(),
        SendDanmakuError::NotConnected => {
            "尚未连接直播间，请先输入 /room <房间号> 进入直播间".into()
        }
        SendDanmakuError::EmptyMessage => "弹幕内容不能为空".into(),
        SendDanmakuError::MessageTooLong { max } => format!("弹幕超出长度限制（最多 {max} 字）"),
        SendDanmakuError::RateLimited(_) => "发送过于频繁，请稍等 1 秒后再试".into(),
        SendDanmakuError::AuthExpired(_) => "B 站登录状态已过期，请使用 /login 重新登录".into(),
        SendDanmakuError::Rejected(r) => format!("弹幕发送被拒绝: {r}"),
        SendDanmakuError::Network(r) => format!("发送弹幕网络异常: {r}"),
    }
}

/// Format `/rooms` output (My Room + Following Live + Recent Rooms).
#[cfg(feature = "tui")]
pub fn format_room_options(opts: &RoomOptionsPayload) -> Vec<FeedEntry> {
    let mut out = vec![FeedEntry::system(
        "── 房间列表 (/room <房间号> 快速进入) ──",
    )];
    if let Some(ref my) = opts.my_room {
        let status = if my.is_live { "直播中" } else { "未开播" };
        out.push(FeedEntry::always(Line::from(vec![
            "  [我的直播间] ".fg(Color::Green),
            Span::styled(my.room_id.to_string(), Color::White),
            Span::raw(format!(" · {} · {} ({status})", my.room_uname, my.title)),
        ])));
    }
    if !opts.following_live.is_empty() {
        out.push(FeedEntry::always(Line::from(Span::styled(
            format!("  [关注开播中 ({})]", opts.following_live.len()),
            Color::Cyan,
        ))));
        out.extend(
            opts.following_live
                .iter()
                .take(15)
                .map(|r| room_list_row("    ", r.room_id, &r.room_uname, Color::Cyan, &r.title)),
        );
    }
    if !opts.history_rooms.is_empty() {
        out.push(FeedEntry::always(Line::from(Span::styled(
            format!("  [最近历史 ({})]", opts.history_rooms.len()),
            Color::Yellow,
        ))));
        out.extend(
            opts.history_rooms
                .iter()
                .take(10)
                .map(|h| room_list_row("    ", h.room_id, &h.uname, Color::Yellow, &h.title)),
        );
    }
    if out.len() == 1 {
        out.push(FeedEntry::system("  暂无可选房间记录"));
    }
    out
}

/// Format `/history` output.
#[cfg(feature = "tui")]
pub fn format_history(history: &[RoomHistoryEntry]) -> Vec<FeedEntry> {
    if history.is_empty() {
        return vec![FeedEntry::system("暂无历史房间记录")];
    }
    std::iter::once(FeedEntry::system(format!(
        "── 历史房间 ({}) · 删除: /history rm <房间号> ──",
        history.len()
    )))
    .chain(
        history
            .iter()
            .map(|h| room_list_row("  ", h.room_id, &h.uname, Color::Cyan, &h.title)),
    )
    .collect()
}

/// Format `/plugins` output.
#[cfg(feature = "tui")]
pub fn format_plugins(plugins: &[PluginInfo], host: &str, port: u16) -> Vec<FeedEntry> {
    if plugins.is_empty() {
        return vec![FeedEntry::system("插件目录中未发现有效插件")];
    }
    let url_host = display_url_host(host);
    let header = if is_wildcard_host(host) {
        format!(
            "── 已加载插件 ({}) · 监听 {}:{port} ──",
            plugins.len(),
            display_listen_host(host)
        )
    } else {
        format!("── 已加载插件 ({}) ──", plugins.len())
    };
    std::iter::once(FeedEntry::system(header))
        .chain(plugins.iter().map(|p| {
            let tag = if p.is_builtin { "[内置]" } else { "[扩展]" };
            let size = match (p.obs_width, p.obs_height) {
                (Some(w), Some(h)) => format!(" ({w}x{h})"),
                _ => String::new(),
            };
            FeedEntry::always(Line::from(vec![
                Span::styled(format!("  {tag} "), Color::DarkGray),
                Span::styled(p.display_title().to_string(), Color::Cyan),
                Span::styled(
                    format!(
                        " -> http://{url_host}:{port}{}{size}  [管理: {}]",
                        p.route, p.manage_route
                    ),
                    Color::Gray,
                ),
            ]))
        }))
        .collect()
}

#[cfg_attr(not(feature = "tui"), allow(dead_code))]
#[derive(Clone, Copy)]
enum LanTone {
    Header,
    Info,
    LocalOnly,
    Selected,
    Plain,
}

fn build_lan_display_lines(
    payload: &LanUrlsPayload,
    selected_idx: usize,
) -> Vec<(LanTone, String)> {
    let mode_label = match payload.security_mode {
        SecurityMode::Open => "open (局域网便利模式)",
        SecurityMode::Scoped => "scoped (前缀隔离模式)",
        SecurityMode::Strict => "strict (零信任模式)",
        _ => payload.security_mode.as_str(),
    };
    let mut lines = vec![
        (
            LanTone::Header,
            format!(
                "── 局域网访问 & 二维码 [安全模式: {mode_label} | 路径: {}] ──",
                payload.path
            ),
        ),
        (LanTone::Info, format!("  [本机访问] {}", payload.local_url)),
    ];
    if payload.local_only || payload.urls.is_empty() {
        lines.push((
            LanTone::LocalOnly,
            format!(
                "  [仅限本机访问] 当前监听 '{}' 或未检测到可用的 RFC 1918 私网 IPv4",
                payload.host
            ),
        ));
        return lines;
    }

    let idx = selected_idx.min(payload.urls.len().saturating_sub(1));
    lines.extend(payload.urls.iter().enumerate().map(|(i, e)| {
        if i == idx {
            (
                LanTone::Selected,
                format!("  ★ [已选 #{}] {}", i + 1, e.url),
            )
        } else {
            (LanTone::Plain, format!("  • [备选 #{}] {}", i + 1, e.url))
        }
    }));
    if payload.urls.len() > 1 {
        lines.push((
            LanTone::Info,
            format!("  提示: 检测到 {} 个私网地址，输入 /lan <序号> 切换二维码，或 /lan <路径> 更改入口", payload.urls.len()),
        ));
    }
    let qr = &payload.urls[idx].terminal_qr;
    if !qr.trim().is_empty() {
        lines.extend(qr.lines().map(|l| (LanTone::Plain, format!("  {l}"))));
    }
    lines
}

/// Format LAN access links and terminal QR code as plain lines for headless startup logs.
pub fn format_lan_info_plain(payload: &LanUrlsPayload, selected_idx: usize) -> Vec<String> {
    build_lan_display_lines(payload, selected_idx)
        .into_iter()
        .map(|(_, s)| s)
        .collect()
}

/// Format LAN access links and terminal QR code for the TUI feed (`/lan`).
#[cfg(feature = "tui")]
pub fn format_lan_info(payload: &LanUrlsPayload, selected_idx: usize) -> Vec<FeedEntry> {
    build_lan_display_lines(payload, selected_idx)
        .into_iter()
        .map(|(tone, s)| {
            let span = match tone {
                LanTone::Header => Span::styled(s, Color::Cyan).bold(),
                LanTone::Info => Span::styled(s, Color::Gray),
                LanTone::LocalOnly => Span::styled(s, Color::Yellow),
                LanTone::Selected => Span::styled(s, Color::Green).bold(),
                LanTone::Plain => Span::styled(s, Color::White),
            };
            FeedEntry::always(Line::from(span))
        })
        .collect()
}

/// Format a routed `CliLogEntry` for display inside the TUI viewport.
#[cfg(feature = "tui")]
pub fn format_cli_log(entry: &CliLogEntry) -> FeedEntry {
    let (tag, color) = match entry.level {
        log::Level::Error => ("ERR", Color::Red),
        log::Level::Warn => ("WRN", Color::Yellow),
        log::Level::Info => ("INF", Color::Cyan),
        log::Level::Debug => ("DBG", Color::DarkGray),
        log::Level::Trace => ("TRC", Color::DarkGray),
    };
    let ts = Local::now().format("%H:%M:%S");
    FeedEntry::always(Line::from(vec![
        Span::styled(format!("[{ts} {tag}] "), color).bold(),
        Span::styled(format!("({}) {}", entry.target, entry.message), color),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "tui")]
    fn entry_text(entry: &FeedEntry) -> String {
        entry
            .line
            .spans
            .iter()
            .map(|s| s.content.as_ref())
            .collect()
    }

    #[cfg(feature = "tui")]
    fn join_entries(entries: &[FeedEntry]) -> String {
        entries
            .iter()
            .map(entry_text)
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[cfg(feature = "tui")]
    fn sample_item(kind: &str, content: &str, price: u64) -> SnapshotItem {
        SnapshotItem {
            id: 1,
            seq: 1,
            kind: kind.into(),
            msg_type: None,
            uid: 10,
            uname: "观众甲".into(),
            face: None,
            medal_name: Some("星光".into()),
            medal_level: Some(12),
            content: content.into(),
            emoticon: None,
            emots: None,
            price,
            num: None,
            guard_level: None,
            ids: None,
            batch_combo_id: None,
            combo_stay_time: 0,
            timestamp: 1_763_280_000_000,
        }
    }

    #[cfg(feature = "tui")]
    #[test]
    fn test_display_filter_modes() {
        let mut f = DisplayFilter::new(true);
        for k in ["chat", "enter", "guard_enter", "like"] {
            assert!(f.allows_kind(k, 0));
        }
        for (k, exp) in [
            ("enter", true),
            ("guard_enter", true),
            ("like", true),
            ("chat", false),
            ("gift", false),
            ("follow", false),
        ] {
            assert_eq!(is_ephemeral_kind(k), exp);
        }
        f.show_enter = false;
        f.show_like = false;
        for k in ["enter", "guard_enter", "like"] {
            assert!(!f.allows_kind(k, 0));
        }
        assert!(f.allows_kind("live", 0));

        f.mode = FilterMode::ChatOnly;
        assert!(
            f.allows_kind("chat", 0)
                && !f.allows_kind("gift", 1000)
                && f.allows_kind("preparing", 0)
        );

        f.mode = FilterMode::PaidOnly;
        assert!(!f.allows_kind("chat", 0) && !f.allows_kind("gift", 0));
        assert!(
            f.allows_kind("gift", 100)
                && f.allows_kind("superchat", 30000)
                && f.allows_kind("guard", 198000)
        );
    }

    #[cfg(feature = "tui")]
    #[test]
    fn test_price_and_guard_formatting() {
        for (s, exp) in [
            (0, ""),
            (1000, "¥1"),
            (30000, "¥30"),
            (100, "¥0.1"),
            (1550, "¥1.55"),
        ] {
            assert_eq!(format_price_cny(s), exp);
        }
        for (lv, exp) in [
            (Some(1), "总督"),
            (Some(2), "提督"),
            (Some(3), "舰长"),
            (None, "大航海"),
        ] {
            assert_eq!(format_guard_name(lv), exp);
        }
    }

    #[cfg(feature = "tui")]
    #[test]
    fn test_user_and_room_info_cards() {
        assert!(
            entry_text(&format_user_info_lines(&AuthState::default(), None)[0])
                .contains("游客模式")
        );
        let logged = AuthState {
            is_login: true,
            uname: "测试用户".into(),
            mid: 123456,
            face: String::new(),
        };
        let my_room = RoomQuickItem {
            room_id: 998877,
            room_uname: "测试用户".into(),
            title: "摸鱼中".into(),
            is_live: true,
        };
        let joined = join_entries(&format_user_info_lines(&logged, Some(&my_room)));
        for n in ["@测试用户", "123456", "998877", "直播中"] {
            assert!(joined.contains(n));
        }

        let info = RoomInfoSnapshot {
            room_id: 21452505,
            short_id: 512,
            uid: 888,
            uname: "主播A".into(),
            title: "歌回".into(),
            area_name: "虚拟日常".into(),
            parent_area_name: "虚拟主播".into(),
            live_status: 1,
            start_time: Some(1_763_280_000),
        };
        let state = RoomStateSnapshot {
            room_id: 21452505,
            room_uname: "主播A".into(),
            room_title: "歌回".into(),
            is_live: true,
            connected: true,
            live_start_time: Some(1_763_280_000),
        };
        let room_joined = join_entries(&format_room_info_lines(
            &info, &state, "0.0.0.0", 3838, true, false,
        ));
        for n in [
            "21452505",
            "短号: 512",
            "主播A",
            "虚拟主播 / 虚拟日常",
            "监听 0.0.0.0:3838",
            "控制面板 http://localhost:3838/",
            "透明弹幕源 http://localhost:3838/transparent-danmu/",
            "http://localhost:3838/list/",
        ] {
            assert!(room_joined.contains(n));
        }
    }

    #[test]
    fn test_display_listen_host_and_connect_host() {
        for (raw, exp) in [
            ("0.0.0.0", "0.0.0.0"),
            ("::", "[::]"),
            ("::1", "[::1]"),
            ("", "localhost"),
            ("192.168.1.5", "192.168.1.5"),
        ] {
            assert_eq!(display_listen_host(raw), exp);
        }
        assert!(
            is_wildcard_host("0.0.0.0") && is_wildcard_host("::") && !is_wildcard_host("127.0.0.1")
        );
        for (raw, exp) in [
            ("0.0.0.0", "localhost"),
            ("::", "localhost"),
            ("192.168.1.5", "192.168.1.5"),
        ] {
            assert_eq!(connect_host(raw), exp);
        }
    }

    #[cfg(feature = "tui")]
    #[test]
    fn test_format_snapshot_items() {
        let chat = entry_text(&format_snapshot_item(&sample_item("chat", "晚上好", 0)));
        assert!(chat.contains("[星光 12]") && chat.contains("观众甲: 晚上好"));
        let sc = entry_text(&format_snapshot_item(&sample_item(
            "superchat",
            "加油！",
            30000,
        )));
        assert!(sc.contains("[SC ¥30]") && sc.contains("加油！"));
        let mut g = sample_item("guard", "开通了舰长", 138000);
        g.guard_level = Some(3);
        let guard = entry_text(&format_snapshot_item(&g));
        assert!(guard.contains("[舰长]") && guard.contains("¥138"));
    }

    #[cfg(feature = "tui")]
    #[test]
    fn test_format_timestamp_hms_normalizes_units() {
        let secs = 1_795_479_892u64;
        let ms = secs * 1_000 + 456;
        let us = ms * 1_000 + 789;
        let ns = us * 1_000 + 123;
        let expected = format_timestamp_hms(ms);
        assert_eq!(expected.len(), 8);
        for ts in [secs, us, ns] {
            assert_eq!(format_timestamp_hms(ts), expected);
        }
        assert_eq!(format_timestamp_hms(0).len(), 8);
    }

    #[test]
    fn test_format_lan_info_multi_ip_selection_and_local_only() {
        let mut cfg = dambo_core::config::ServerConfig {
            host: "0.0.0.0".into(),
            port: 3838,
            security_mode: SecurityMode::Open,
            ..Default::default()
        };
        let multi = dambo_core::net::build_lan_urls_with_hosts(
            &cfg,
            Some("/game24/m"),
            true,
            vec!["192.168.1.20".into(), "10.0.0.5".into()],
            false,
        );
        let lines0 = format_lan_info_plain(&multi, 0);
        let joined0 = lines0.join("\n");
        for n in [
            "open (局域网便利模式)",
            "★ [已选 #1] http://192.168.1.20:3838/game24/m",
            "• [备选 #2] http://10.0.0.5:3838/game24/m",
            "/lan <序号>",
        ] {
            assert!(joined0.contains(n));
        }
        assert!(lines0.len() > 8);

        #[cfg(feature = "tui")]
        {
            let joined1 = join_entries(&format_lan_info(&multi, 1));
            assert!(joined1.contains("• [备选 #1] http://192.168.1.20:3838/game24/m"));
            assert!(joined1.contains("★ [已选 #2] http://10.0.0.5:3838/game24/m"));
        }

        cfg.host = "127.0.0.1".into();
        cfg.security_mode = SecurityMode::Strict;
        let local_joined =
            format_lan_info_plain(&dambo_core::net::build_lan_urls(&cfg, None, true), 0).join("\n");
        assert!(
            local_joined.contains("strict (零信任模式)") && local_joined.contains("仅限本机访问")
        );
    }
}
