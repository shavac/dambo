use dambo_core::config::SecurityMode;
use dambo_core::model::{AuthState, RoomInfoSnapshot, RoomStateSnapshot};
use dambo_core::net::LanUrlsPayload;
#[cfg(feature = "tui")]
use {
    crate::logger::CliLogEntry,
    chrono::{Local, TimeZone},
    dambo_core::auth::SendDanmakuError,
    dambo_core::model::{RoomOptionsPayload, RoomQuickItem, SnapshotItem},
    dambo_core::plugin::PluginInfo,
    dambo_core::state::RoomHistoryEntry,
    ratatui::{
        style::{Color, Color::*, Stylize},
        text::{Line, Span},
    },
};

pub use dambo_core::server::{connect_host, display_listen_host, is_wildcard_host};

pub(crate) fn display_url_host(host: &str) -> String {
    if is_wildcard_host(host) {
        connect_host(host).into()
    } else {
        display_listen_host(host)
    }
}

pub(crate) struct RoomDisplayMeta<'a> {
    pub(crate) room_id: u64,
    pub(crate) short_id: Option<u64>,
    pub(crate) uname: &'a str,
    pub(crate) title: &'a str,
    pub(crate) area: String,
    pub(crate) live_kind: u8,
}

impl<'a> RoomDisplayMeta<'a> {
    pub(crate) fn from(info: &'a RoomInfoSnapshot, st: &'a RoomStateSnapshot) -> Self {
        let room_id = if info.room_id > 0 {
            info.room_id
        } else {
            st.room_id
        };
        let pick = |a: &'a str, b: &'a str| {
            if !a.trim().is_empty() {
                a.trim()
            } else {
                b.trim()
            }
        };
        let live_kind = if info.live_status == 1 || st.is_live {
            1
        } else if info.live_status == 2 {
            2
        } else {
            0
        };
        let area = match (info.parent_area_name.trim(), info.area_name.trim()) {
            ("", "") => String::new(),
            (p, "") => p.into(),
            ("", a) => a.into(),
            (p, a) => format!("{p}/{a}"),
        };
        Self {
            room_id,
            short_id: (info.short_id > 0 && info.short_id != room_id).then_some(info.short_id),
            uname: pick(&info.uname, &st.room_uname),
            title: pick(&info.title, &st.room_title),
            area,
            live_kind,
        }
    }
}

pub fn format_user_info_plain(auth: &AuthState) -> String {
    if auth.is_login {
        format!("👤 已登录 B 站账号: @{} (UID: {})", auth.uname, auth.mid)
    } else {
        "👤 当前为游客模式（只读，未登录账号）".into()
    }
}

pub fn format_room_info_plain(info: &RoomInfoSnapshot, st: &RoomStateSnapshot) -> String {
    let m = RoomDisplayMeta::from(info, st);
    let short = m
        .short_id
        .map_or_else(String::new, |s| format!("(短号 {s})"));
    let area = if m.area.is_empty() {
        String::new()
    } else {
        format!(" [{}]", m.area)
    };
    let live = ["未开播", "直播中", "轮播中"][usize::from(m.live_kind.min(2))];
    format!(
        "📺 进入直播间 {}{short} · {} · 《{}》{area} ({live})",
        m.room_id, m.uname, m.title
    )
}

fn build_lan_lines(p: &LanUrlsPayload, sel: usize) -> Vec<(u8, String)> {
    let mode = match p.security_mode {
        SecurityMode::Open => "open (局域网便利模式)",
        SecurityMode::Scoped => "scoped (前缀隔离模式)",
        SecurityMode::Strict => "strict (零信任模式)",
        _ => p.security_mode.as_str(),
    };
    let mut out = vec![
        (
            0,
            format!(
                "── 局域网访问 & 二维码 [安全模式: {mode} | 路径: {}] ──",
                p.path
            ),
        ),
        (1, format!("  [本机访问] {}", p.local_url)),
    ];
    if p.local_only || p.urls.is_empty() {
        let msg = format!(
            "  [仅限本机访问] 当前监听 '{}' 或未检测到可用的 RFC 1918 私网 IPv4",
            p.host
        );
        out.push((2, msg));
        return out;
    }
    let idx = sel.min(p.urls.len().saturating_sub(1));
    for (i, e) in p.urls.iter().enumerate() {
        let (t, tag) = if i == idx {
            (3, "★ [已选")
        } else {
            (4, "• [备选")
        };
        out.push((t, format!("  {tag} #{}] {}", i + 1, e.url)));
    }
    if p.urls.len() > 1 {
        let n = p.urls.len();
        out.push((1, format!("  提示: 检测到 {n} 个私网地址，输入 /lan <序号> 切换二维码，或 /lan <路径> 更改入口")));
    }
    let qr = &p.urls[idx].terminal_qr;
    if !qr.trim().is_empty() {
        out.extend(qr.lines().map(|l| (4, format!("  {l}"))));
    }
    out
}

pub fn format_lan_info_plain(p: &LanUrlsPayload, sel: usize) -> Vec<String> {
    build_lan_lines(p, sel)
        .into_iter()
        .map(|(_, s)| s)
        .collect()
}

#[cfg(feature = "tui")]
pub(crate) fn sp(s: impl Into<String>, c: Color) -> Span<'static> {
    Span::styled(s.into(), c)
}

#[cfg(feature = "tui")]
pub(crate) fn spb(s: impl Into<String>, c: Color) -> Span<'static> {
    sp(s, c).bold()
}

#[cfg(feature = "tui")]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FilterMode {
    All,
    ChatOnly,
    PaidOnly,
}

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

    pub fn allows_kind(&self, k: &str, price: u64) -> bool {
        let status = matches!(
            k,
            "live"
                | "preparing"
                | "room_change"
                | "room_silent"
                | "room_block"
                | "warning"
                | "cut_off"
                | "superchat_delete"
                | "reconnected"
        );
        if status {
            return true;
        }
        match self.mode {
            FilterMode::ChatOnly => k == "chat",
            FilterMode::PaidOnly => {
                matches!(k, "superchat" | "super_chat" | "guard") || (k == "gift" && price > 0)
            }
            FilterMode::All => match k {
                "enter" | "guard_enter" => self.show_enter,
                "like" => self.show_like,
                _ => true,
            },
        }
    }

    pub fn summary(&self) -> String {
        let m = match self.mode {
            FilterMode::All => "all (全部)",
            FilterMode::ChatOnly => "chat (仅弹幕)",
            FilterMode::PaidOnly => "paid (仅礼物/SC/上舰)",
        };
        let f = |b| if b { "显示" } else { "隐藏" };
        format!(
            "模式: {m} | 进房: {} | 点赞: {}",
            f(self.show_enter),
            f(self.show_like)
        )
    }

    pub fn short_badge(&self) -> Option<String> {
        let mut p = Vec::new();
        if self.mode == FilterMode::ChatOnly {
            p.push("仅弹幕");
        } else if self.mode == FilterMode::PaidOnly {
            p.push("仅付费");
        }
        if !self.show_enter {
            p.push("隐藏进房");
        }
        if !self.show_like {
            p.push("隐藏点赞");
        }
        (!p.is_empty()).then(|| p.join("·"))
    }
}

#[cfg(feature = "tui")]
pub fn is_ephemeral_kind(k: &str) -> bool {
    matches!(k, "enter" | "guard_enter" | "like")
}

#[cfg(feature = "tui")]
#[derive(Clone, Debug)]
pub struct FeedEntry {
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
    pub fn row(spans: Vec<Span<'static>>) -> Self {
        Self::always(Line::from(spans))
    }
    pub fn system(s: impl Into<String>) -> Self {
        Self::row(vec!["ℹ ".fg(Cyan), sp(s, Gray)])
    }
    pub fn success(s: impl Into<String>) -> Self {
        Self::row(vec!["✓ ".fg(Green), sp(s, Green)])
    }
    pub fn error(s: impl Into<String>) -> Self {
        Self::row(vec!["✗ ".fg(Red), sp(s, Red)])
    }
}

#[cfg(feature = "tui")]
pub(crate) fn live_badge(live_kind: u8) -> (&'static str, Color) {
    [
        ("○ 未开播", DarkGray),
        ("● 直播中", Green),
        ("● 轮播中", Yellow),
    ][usize::from(live_kind.min(2))]
}

#[cfg(feature = "tui")]
fn fmt_ts(ms: Option<u64>, fmt: &str) -> String {
    ms.and_then(|m| {
        Local
            .timestamp_opt((m / 1000) as i64, ((m % 1000) * 1_000_000) as u32)
            .single()
    })
    .unwrap_or_else(Local::now)
    .format(fmt)
    .to_string()
}

#[cfg(feature = "tui")]
fn price_cny(seeds: u64) -> String {
    if seeds == 0 {
        String::new()
    } else if seeds.is_multiple_of(1000) {
        format!("¥{}", seeds / 1000)
    } else {
        let s = format!("{:.2}", seeds as f64 / 1000.0);
        format!("¥{}", s.trim_end_matches('0').trim_end_matches('.'))
    }
}

#[cfg(feature = "tui")]
fn guard_name(lv: Option<u8>) -> &'static str {
    match lv {
        Some(1) => "总督",
        Some(2) => "提督",
        Some(3) => "舰长",
        _ => "大航海",
    }
}

#[cfg(feature = "tui")]
fn card_row(label: &str, mut vals: Vec<Span<'static>>) -> FeedEntry {
    let mut s = vec!["│ ".fg(DarkGray), spb(format!("{label:<6}"), DarkGray)];
    s.append(&mut vals);
    FeedEntry::row(s)
}

#[cfg(feature = "tui")]
fn card_kv(label: &str, val: impl Into<String>, c: Color) -> FeedEntry {
    card_row(label, vec![sp(val, c)])
}

#[cfg(feature = "tui")]
fn card(title: &'static str, c: Color, rows: Vec<FeedEntry>) -> Vec<FeedEntry> {
    let mut out = vec![FeedEntry::row(vec!["┌─ ".fg(c), title.fg(c).bold()])];
    out.extend(rows);
    out.push(FeedEntry::always(Line::from(
        "└────────────────────────────────────────".fg(c),
    )));
    out
}

#[cfg(feature = "tui")]
fn room_row(ind: &str, id: u64, u: &str, c: Color, t: &str) -> FeedEntry {
    let u = if u.is_empty() { "-" } else { u };
    FeedEntry::row(vec![
        sp(format!("{ind}{id} "), White),
        sp(format!("{u} "), c),
        sp(t, Gray),
    ])
}

#[cfg(feature = "tui")]
pub fn format_user_info_lines(auth: &AuthState, my_room: Option<&RoomQuickItem>) -> Vec<FeedEntry> {
    if !auth.is_login {
        return vec![FeedEntry::row(vec![
            "┌─ ".fg(Yellow),
            "用户信息 · 游客模式".fg(Yellow).bold(),
            "（只读，不可发弹幕；输入 /login 可随时扫码登录）".fg(Gray),
        ])];
    }
    let nick = vec![
        spb(format!("@{}", auth.uname), Cyan),
        sp(format!("  (UID: {})", auth.mid), DarkGray),
    ];
    let mut rows = vec![card_row("昵称", nick)];
    if let Some(r) = my_room {
        let st = if r.is_live {
            "● 直播中".fg(Green)
        } else {
            "○ 未开播".fg(DarkGray)
        };
        let title = if r.title.trim().is_empty() {
            "(无标题)"
        } else {
            r.title.trim()
        };
        rows.push(card_row(
            "我的间",
            vec![sp(format!("{} · {title} ", r.room_id), Gray), st],
        ));
    }
    card("用户信息", Green, rows)
}

#[cfg(feature = "tui")]
pub fn format_room_info_lines(
    info: &RoomInfoSnapshot,
    st: &RoomStateSnapshot,
    host: &str,
    port: u16,
    rec_on: bool,
    rec_raw: bool,
) -> Vec<FeedEntry> {
    if info.room_id == 0 && st.room_id == 0 {
        return vec![FeedEntry::system(
            "当前未连接任何直播间，输入 /room <房间号或链接> 进入直播间",
        )];
    }
    let m = RoomDisplayMeta::from(info, st);
    let (badge, sc) = live_badge(m.live_kind);
    let status = match (m.live_kind, info.start_time.filter(|&t| t > 0)) {
        (1, Some(t)) => format!(
            "{badge}（开播于 {}）",
            fmt_ts(Some(t.saturating_mul(1000)), "%Y-%m-%d %H:%M:%S")
        ),
        _ => badge.into(),
    };
    let short = m
        .short_id
        .map_or_else(String::new, |sid| format!("  (短号: {sid})"));
    let conn = if st.connected {
        "  [已连接]".fg(Green)
    } else {
        "  [连接中/重连]".fg(Yellow)
    };
    let room = vec![spb(m.room_id.to_string(), White), sp(short, DarkGray), conn];
    let uname = if m.uname.is_empty() {
        "(未知主播)"
    } else {
        m.uname
    };
    let uid = if info.uid > 0 {
        format!("  (UID: {})", info.uid)
    } else {
        String::new()
    };
    let title = if m.title.is_empty() {
        "(无标题)"
    } else {
        m.title
    };
    let uh = display_url_host(host);
    let urls = format!(
        "控制面板 http://{uh}:{port}/ | 透明弹幕源 http://{uh}:{port}/transparent-danmu/ | 列表 http://{uh}:{port}/list/ | WS ws://{uh}:{port}/ws"
    );
    let srv = if is_wildcard_host(host) {
        format!("监听 {}:{port} | {urls}", display_listen_host(host))
    } else {
        urls
    };
    let rec = match (rec_on, rec_raw) {
        (true, true) => "开启 (.jsonl + *_raw.jsonl)",
        (true, false) => "开启 (.jsonl)",
        (false, true) => "仅原始包 (*_raw.jsonl)",
        (false, false) => "关闭",
    };
    let mut rows = vec![
        card_row("房间", room),
        card_row("主播", vec![spb(uname, Cyan), sp(uid, DarkGray)]),
        card_kv("标题", title, White),
    ];
    if !m.area.is_empty() {
        rows.push(card_kv("分区", m.area.replace('/', " / "), Gray));
    }
    rows.extend([
        card_kv("状态", status, sc),
        card_kv("服务", srv, DarkGray),
        card_kv("录制", rec, DarkGray),
    ]);
    card("直播间信息", Blue, rows)
}

#[cfg(feature = "tui")]
fn push_medal(s: &mut Vec<Span<'static>>, it: &SnapshotItem) {
    if let Some(lv) = it.medal_level.filter(|&lv| lv > 0) {
        let name = it
            .medal_name
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .unwrap_or("牌");
        s.push(sp(format!("[{name} {lv}] "), DarkGray));
    }
}

#[cfg(feature = "tui")]
pub fn format_snapshot_item(it: &SnapshotItem) -> FeedEntry {
    let ms = match it.timestamp {
        1_000_000_000_000_000_000.. => Some(it.timestamp / 1_000_000),
        1_000_000_000_000_000.. => Some(it.timestamp / 1_000),
        1_000_000_000_000.. => Some(it.timestamp),
        1_000_000_000.. => Some(it.timestamp.saturating_mul(1_000)),
        _ => None,
    };
    let mut s = vec![sp(format!("[{}] ", fmt_ts(ms, "%H:%M:%S")), DarkGray)];
    let body = (!it.content.trim().is_empty()).then_some(it.content.as_str());
    let (u, c, p, k) = (
        &it.uname,
        &it.content,
        price_cny(it.price),
        it.kind.as_str(),
    );
    match k {
        "chat" => {
            push_medal(&mut s, it);
            s.push(spb(format!("{u}: "), Cyan));
            let txt = match (it.emoticon.is_some(), body) {
                (true, Some(b)) => format!("[表情] {b}"),
                (true, None) => "[表情]".into(),
                (false, _) => c.clone(),
            };
            s.push(sp(txt, White));
        }
        "gift" => {
            push_medal(&mut s, it);
            let col = if it.price > 0 { Yellow } else { LightBlue };
            s.extend(["🎁 ".fg(col), spb(u, col), sp(format!(" 送出 {c}"), col)]);
            if !p.is_empty() {
                s.push(spb(format!(" ({p})"), LightYellow));
            }
        }
        "superchat" | "super_chat" => {
            s.push(spb(
                if p.is_empty() {
                    "[SC] ".into()
                } else {
                    format!("[SC {p}] ")
                },
                Red,
            ));
            push_medal(&mut s, it);
            s.extend([spb(format!("{u}: "), LightRed), sp(c, White)]);
        }
        "guard" => {
            let g = guard_name(it.guard_level);
            let det = body.map_or_else(|| format!(" 开通了{g}"), |b| format!(" {b}"));
            s.extend([
                spb(format!("[{g}] "), Magenta),
                spb(u, Magenta),
                sp(det, LightMagenta),
            ]);
            if !p.is_empty() {
                s.push(sp(format!(" ({p})"), Yellow));
            }
        }
        "enter" => {
            push_medal(&mut s, it);
            s.push(sp(format!("→ {u} 进入了直播间"), DarkGray));
        }
        "live" | "reconnected" => s.push(spb(format!("● {}", body.unwrap_or(k)), Green)),
        _ => {
            let (txt, col) = match k {
                "guard_enter" => (
                    format!("欢迎 {} {u} 进入直播间", guard_name(it.guard_level)),
                    Magenta,
                ),
                "follow" => (format!("★ {u} {}", body.unwrap_or("关注了直播间")), Green),
                "special_follow" => (
                    format!("★ {u} {}", body.unwrap_or("特别关注了直播间")),
                    Green,
                ),
                "mutual_follow" => (format!("★ {u} {}", body.unwrap_or("互粉了直播间")), Green),
                "share" => (format!("★ {u} {}", body.unwrap_or("分享了直播间")), Green),
                "like" => (
                    format!("♥ {u} {}", body.unwrap_or("为主播点赞了")),
                    DarkGray,
                ),
                "preparing" | "room_silent" | "room_block" | "warning" | "cut_off" => {
                    (format!("▲ {}", body.unwrap_or(k)), Yellow)
                }
                "room_change" => (format!("✎ 直播间信息变更: {c}"), Blue),
                "superchat_delete" => {
                    let ids = it.ids.as_ref().map_or_default(|v| {
                        v.iter()
                            .map(ToString::to_string)
                            .collect::<Vec<_>>()
                            .join(",")
                    });
                    (format!("✕ 撤回醒目留言 [{ids}]"), DarkGray)
                }
                _ if u.is_empty() => (format!("[{k}] {c}"), Gray),
                _ => (format!("[{k}] {u}: {c}"), Gray),
            };
            s.push(sp(txt, col));
        }
    }
    FeedEntry {
        kind_filter: Some((it.kind.clone(), it.price)),
        line: Line::from(s),
    }
}

#[cfg(feature = "tui")]
pub fn format_send_danmaku_error(e: &SendDanmakuError) -> String {
    match e {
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

#[cfg(feature = "tui")]
pub fn format_room_options(opts: &RoomOptionsPayload) -> Vec<FeedEntry> {
    let mut out = vec![FeedEntry::system(
        "── 房间列表 (/room <房间号> 快速进入) ──",
    )];
    if let Some(ref my) = opts.my_room {
        let st = if my.is_live { "直播中" } else { "未开播" };
        let desc = format!(" · {} · {} ({st})", my.room_uname, my.title);
        out.push(FeedEntry::row(vec![
            "  [我的直播间] ".fg(Green),
            sp(my.room_id.to_string(), White),
            Span::raw(desc),
        ]));
    }
    if !opts.following_live.is_empty() {
        let h = format!("  [关注开播中 ({})]", opts.following_live.len());
        out.push(FeedEntry::always(Line::from(sp(h, Cyan))));
        out.extend(
            opts.following_live
                .iter()
                .take(15)
                .map(|r| room_row("    ", r.room_id, &r.room_uname, Cyan, &r.title)),
        );
    }
    if !opts.history_rooms.is_empty() {
        let h = format!("  [最近历史 ({})]", opts.history_rooms.len());
        out.push(FeedEntry::always(Line::from(sp(h, Yellow))));
        out.extend(
            opts.history_rooms
                .iter()
                .take(10)
                .map(|h| room_row("    ", h.room_id, &h.uname, Yellow, &h.title)),
        );
    }
    if out.len() == 1 {
        out.push(FeedEntry::system("  暂无可选房间记录"));
    }
    out
}

#[cfg(feature = "tui")]
pub fn format_history(h: &[RoomHistoryEntry]) -> Vec<FeedEntry> {
    if h.is_empty() {
        return vec![FeedEntry::system("暂无历史房间记录")];
    }
    let hdr = format!("── 历史房间 ({}) · 删除: /history rm <房间号> ──", h.len());
    std::iter::once(FeedEntry::system(hdr))
        .chain(
            h.iter()
                .map(|e| room_row("  ", e.room_id, &e.uname, Cyan, &e.title)),
        )
        .collect()
}

#[cfg(feature = "tui")]
pub fn format_plugins(plugins: &[PluginInfo], host: &str, port: u16) -> Vec<FeedEntry> {
    if plugins.is_empty() {
        return vec![FeedEntry::system("插件目录中未发现有效插件")];
    }
    let uh = display_url_host(host);
    let hdr = if is_wildcard_host(host) {
        format!(
            "── 已加载插件 ({}) · 监听 {}:{port} ──",
            plugins.len(),
            display_listen_host(host)
        )
    } else {
        format!("── 已加载插件 ({}) ──", plugins.len())
    };
    std::iter::once(FeedEntry::system(hdr))
        .chain(plugins.iter().map(|p| {
            let tag = if p.is_builtin { "[内置]" } else { "[扩展]" };
            let sz = p
                .obs_width
                .zip(p.obs_height)
                .map_or_else(String::new, |(w, h)| format!(" ({w}x{h})"));
            let url = format!(
                " -> http://{uh}:{port}{}{sz}  [管理: {}]",
                p.route, p.manage_route
            );
            FeedEntry::row(vec![
                sp(format!("  {tag} "), DarkGray),
                sp(p.display_title(), Cyan),
                sp(url, Gray),
            ])
        }))
        .collect()
}

#[cfg(feature = "tui")]
pub fn format_lan_info(p: &LanUrlsPayload, sel: usize) -> Vec<FeedEntry> {
    build_lan_lines(p, sel)
        .into_iter()
        .map(|(t, s)| {
            let span = match t {
                0 => spb(s, Cyan),
                1 => sp(s, Gray),
                2 => sp(s, Yellow),
                3 => spb(s, Green),
                _ => sp(s, White),
            };
            FeedEntry::always(Line::from(span))
        })
        .collect()
}

#[cfg(feature = "tui")]
pub fn format_cli_log(e: &CliLogEntry) -> FeedEntry {
    let (tag, c) = match e.level {
        log::Level::Error => ("ERR", Red),
        log::Level::Warn => ("WRN", Yellow),
        log::Level::Info => ("INF", Cyan),
        log::Level::Debug => ("DBG", DarkGray),
        log::Level::Trace => ("TRC", DarkGray),
    };
    let ts = Local::now().format("%H:%M:%S");
    FeedEntry::row(vec![
        spb(format!("[{ts} {tag}] "), c),
        sp(format!("({}) {}", e.target, e.message), c),
    ])
}
