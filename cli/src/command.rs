#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ParsedInput {
    Empty,
    SendDanmaku(String),
    Command(CliCommand),
    InvalidCommand(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum CliCommand {
    Help,
    Room(String),
    Leave,
    Info,
    Me,
    Rooms,
    History(Option<u64>),
    Plugins,
    Lan(Option<String>),
    Raw(Option<bool>),
    Filter(FilterCommand),
    Login,
    Logout,
    Clear,
    Quit,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum FilterCommand {
    Status,
    All,
    ChatOnly,
    PaidOnly,
    SetEnter(bool),
    SetLike(bool),
}

const CMDS: &[&str] = &[
    "/help", "/room ", "/leave", "/info", "/me", "/rooms", "/history", "/plugins", "/lan", "/raw ",
    "/filter ", "/login", "/logout", "/clear", "/say ", "/quit",
];

fn toggle(s: &str) -> Option<bool> {
    match s.trim().to_ascii_lowercase().as_str() {
        "on" | "true" | "1" | "yes" => Some(true),
        "off" | "false" | "0" | "no" => Some(false),
        _ => None,
    }
}

pub(crate) fn parse_input(raw: &str) -> ParsedInput {
    use {CliCommand as C, FilterCommand as F, ParsedInput as P};
    let s = raw.trim();
    if s.is_empty() {
        return P::Empty;
    }
    if let Some(esc) = s.strip_prefix("//") {
        return P::SendDanmaku(format!("/{esc}"));
    }
    if !s.starts_with('/') {
        return P::SendDanmaku(s.into());
    }
    let (cmd, rest) = s
        .split_once(char::is_whitespace)
        .map_or((s, ""), |(c, r)| (c, r.trim()));
    let err = |m: &str| P::InvalidCommand(m.into());
    let mut it = rest.split_whitespace();
    match cmd.to_ascii_lowercase().as_str() {
        "/help" | "/h" | "/?" => P::Command(C::Help),
        "/leave" | "/disconnect" => P::Command(C::Leave),
        "/info" | "/roominfo" | "/status" => P::Command(C::Info),
        "/me" | "/whoami" | "/user" => P::Command(C::Me),
        "/rooms" | "/ls" | "/list" => P::Command(C::Rooms),
        "/plugins" => P::Command(C::Plugins),
        "/login" => P::Command(C::Login),
        "/logout" => P::Command(C::Logout),
        "/clear" | "/cls" => P::Command(C::Clear),
        "/quit" | "/exit" | "/q" => P::Command(C::Quit),
        "/say" if rest.is_empty() => err("用法: /say <弹幕内容>"),
        "/say" => P::SendDanmaku(rest.into()),
        "/room" | "/join" | "/connect" | "/r" if rest.is_empty() => {
            err("用法: /room <房间号或直播间链接>")
        }
        "/room" | "/join" | "/connect" | "/r" => P::Command(C::Room(rest.into())),
        "/lan" => P::Command(C::Lan((!rest.is_empty()).then(|| rest.into()))),
        "/raw" if rest.is_empty() => P::Command(C::Raw(None)),
        "/raw" => toggle(rest).map_or_else(
            || err("用法: /raw [on|off]"),
            |v| P::Command(C::Raw(Some(v))),
        ),
        "/history" if rest.is_empty() => P::Command(C::History(None)),
        "/history" => match (
            it.next().map(str::to_ascii_lowercase).as_deref(),
            it.next(),
            it.next(),
        ) {
            (Some("rm" | "del" | "remove"), Some(id_s), None) => match id_s.parse::<u64>() {
                Ok(id) if id > 0 => P::Command(C::History(Some(id))),
                _ => err("用法: /history rm <数字房间号>"),
            },
            _ => err("用法: /history 或 /history rm <房间号>"),
        },
        "/filter" => match (
            it.next().map(str::to_ascii_lowercase).as_deref(),
            it.next(),
            it.next(),
        ) {
            (None, _, _) => P::Command(C::Filter(F::Status)),
            (Some("all"), _, _) => P::Command(C::Filter(F::All)),
            (Some("chat"), _, _) => P::Command(C::Filter(F::ChatOnly)),
            (Some("paid" | "gift"), _, _) => P::Command(C::Filter(F::PaidOnly)),
            (Some(k @ ("enter" | "like")), Some(val), None) => match toggle(val) {
                Some(v) => P::Command(C::Filter(if k == "enter" {
                    F::SetEnter(v)
                } else {
                    F::SetLike(v)
                })),
                None => P::InvalidCommand(format!("用法: /filter {k} <on|off>")),
            },
            _ => err("用法: /filter [all|chat|paid|enter <on|off>|like <on|off>]"),
        },
        _ => P::InvalidCommand(format!(
            "未知命令 '{cmd}'，输入 /help 查看可用命令，或使用 // 发送以 / 开头的弹幕"
        )),
    }
}

pub(crate) fn complete_command(input: &str) -> Option<String> {
    let t = input.trim_start();
    if !t.starts_with('/') || t.contains(char::is_whitespace) {
        return None;
    }
    let lo = t.to_ascii_lowercase();
    let (mut n, mut common) = (0usize, None::<&str>);
    for &c in CMDS.iter().filter(|c| c.starts_with(&lo)) {
        n += 1;
        common = Some(common.map_or(c, |p| {
            let l: usize = p
                .chars()
                .zip(c.chars())
                .take_while(|(a, b)| a == b)
                .map(|(x, _)| x.len_utf8())
                .sum();
            &p[..l]
        }));
    }
    let p = common?;
    (n == 1 || p.len() > lo.len()).then(|| p.into())
}

pub(crate) const HELP_TEXT: &str = "\
── 弹幕与交互命令帮助 ────────────────────────────
  直接输入文字回车      发送弹幕（最多 40 字）
  //文本 或 /say 文本   发送以 / 开头的弹幕
  /room <房间号|链接>   连接或切换直播间（别名 /join /r）
  /leave                断开当前直播间
  /info                 查看当前直播间详情与服务地址
  /me                   查看当前登录账号与我的直播间
  /rooms                查看我的房间 / 关注开播中 / 最近房间
  /history [rm <房间>]  查看或删除历史房间记录
  /plugins              查看已加载的 Web / OBS 插件列表
  /lan [序号|路径]      显示或切换局域网访问链接与终端二维码
  /raw [on|off]         查看或开关原始数据包录制 (*_raw.jsonl)
  /filter [模式]        消息过滤: all | chat | paid | enter on/off | like on/off
  /login / /logout      扫码登录或退出当前 B 站账号
  /clear                清空当前屏幕消息（别名 /cls）
  /quit                 退出 dambo-cli（别名 /exit /q）
  快捷键: Tab 补全命令 | ↑↓ 输入历史 | PgUp/PgDn/滚轮 翻页 | End 回到底部 | Ctrl+U 清空输入 | Ctrl+C 退出";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_command_parsing_and_completion() {
        use {CliCommand as C, FilterCommand as F, ParsedInput as P};
        let dm = |s: &str| P::SendDanmaku(s.into());
        let flt = |f| P::Command(C::Filter(f));
        let cases = [
            ("   ", P::Empty),
            ("  主播好呀  ", dm("主播好呀")),
            ("//666", dm("/666")),
            ("/say /help", dm("/help")),
            ("/?", P::Command(C::Help)),
            ("/r 512", P::Command(C::Room("512".into()))),
            ("/history", P::Command(C::History(None))),
            ("/history rm 9", P::Command(C::History(Some(9)))),
            ("/lan", P::Command(C::Lan(None))),
            ("/lan /m", P::Command(C::Lan(Some("/m".into())))),
            ("/raw", P::Command(C::Raw(None))),
            ("/raw on", P::Command(C::Raw(Some(true)))),
            ("/filter", flt(F::Status)),
            ("/filter all extra", flt(F::All)),
            ("/filter chat", flt(F::ChatOnly)),
            ("/filter paid", flt(F::PaidOnly)),
            ("/filter enter off", flt(F::SetEnter(false))),
            ("/filter like on", flt(F::SetLike(true))),
            ("/q", P::Command(C::Quit)),
        ];
        for (i, e) in cases {
            assert_eq!(parse_input(i), e, "{i}");
        }
        for bad in
            "/say|/room|/history rm abc|/raw maybe|/filter enter on extra|/unknown".split('|')
        {
            assert!(matches!(parse_input(bad), P::InvalidCommand(_)), "{bad}");
        }
        let comps = [
            ("/he", Some("/help")),
            ("/ro", Some("/room")),
            ("/r", None),
            ("/lo", Some("/log")),
            ("/room ", None),
            ("hello", None),
        ];
        for (i, e) in comps {
            assert_eq!(complete_command(i).as_deref(), e, "{i}");
        }
    }
}
