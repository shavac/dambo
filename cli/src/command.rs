/// Parsed representation of a submitted line from the CLI bottom input bar.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ParsedInput {
    Empty,
    SendDanmaku(String),
    Command(CliCommand),
    InvalidCommand(String),
}

/// Interactive slash commands supported by `dambo-cli`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum CliCommand {
    Help,
    Room(String),
    Leave,
    Info,
    Me,
    Rooms,
    History,
    HistoryRemove(u64),
    Plugins,
    Lan { selector: Option<String> },
    RawStatus,
    RawSet(bool),
    Filter(FilterCommand),
    Login,
    Logout,
    Clear,
    Quit,
}

/// Subcommands for `/filter`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum FilterCommand {
    Status,
    All,
    ChatOnly,
    PaidOnly,
    SetEnter(bool),
    SetLike(bool),
}

const CANONICAL_COMMANDS: &[&str] = &[
    "/help", "/room ", "/leave", "/info", "/me", "/rooms", "/history", "/plugins", "/lan", "/raw ",
    "/filter ", "/login", "/logout", "/clear", "/say ", "/quit",
];

fn parse_toggle(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "on" | "true" | "1" | "yes" => Some(true),
        "off" | "false" | "0" | "no" => Some(false),
        _ => None,
    }
}

type SimpleCommandEntry = (&'static [&'static str], fn() -> CliCommand);

const SIMPLE_COMMANDS: &[SimpleCommandEntry] = &[
    (&["/help", "/h", "/?"], || CliCommand::Help),
    (&["/leave", "/disconnect"], || CliCommand::Leave),
    (&["/info", "/roominfo", "/status"], || CliCommand::Info),
    (&["/me", "/whoami", "/user"], || CliCommand::Me),
    (&["/rooms", "/ls", "/list"], || CliCommand::Rooms),
    (&["/plugins"], || CliCommand::Plugins),
    (&["/login"], || CliCommand::Login),
    (&["/logout"], || CliCommand::Logout),
    (&["/clear", "/cls"], || CliCommand::Clear),
    (&["/quit", "/exit", "/q"], || CliCommand::Quit),
];

/// Parse user input into a danmaku message, slash command, or usage error.
pub(crate) fn parse_input(raw: &str) -> ParsedInput {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return ParsedInput::Empty;
    }
    // Double leading slash escapes into literal danmaku starting with `/`.
    if let Some(escaped) = trimmed.strip_prefix("//") {
        return ParsedInput::SendDanmaku(format!("/{escaped}"));
    }
    if !trimmed.starts_with('/') {
        return ParsedInput::SendDanmaku(trimmed.to_string());
    }

    let (cmd_raw, rest) = trimmed
        .split_once(char::is_whitespace)
        .map_or((trimmed, ""), |(c, r)| (c, r.trim()));

    if let Some(ctor) = SIMPLE_COMMANDS.iter().find_map(|&(aliases, ctor)| {
        aliases
            .iter()
            .any(|a| cmd_raw.eq_ignore_ascii_case(a))
            .then_some(ctor)
    }) {
        return ParsedInput::Command(ctor());
    }

    match cmd_raw.to_ascii_lowercase().as_str() {
        "/say" if rest.is_empty() => ParsedInput::InvalidCommand("用法: /say <弹幕内容>".into()),
        "/say" => ParsedInput::SendDanmaku(rest.to_string()),
        "/room" | "/join" | "/connect" | "/r" if rest.is_empty() => {
            ParsedInput::InvalidCommand("用法: /room <房间号或直播间链接>".into())
        }
        "/room" | "/join" | "/connect" | "/r" => {
            ParsedInput::Command(CliCommand::Room(rest.to_string()))
        }
        "/history" => parse_history_args(rest),
        "/lan" => ParsedInput::Command(CliCommand::Lan {
            selector: (!rest.is_empty()).then(|| rest.to_string()),
        }),
        "/raw" if rest.is_empty() => ParsedInput::Command(CliCommand::RawStatus),
        "/raw" => parse_toggle(rest).map_or_else(
            || ParsedInput::InvalidCommand("用法: /raw [on|off]".into()),
            |v| ParsedInput::Command(CliCommand::RawSet(v)),
        ),
        "/filter" => parse_filter_args(rest),
        _ => ParsedInput::InvalidCommand(format!(
            "未知命令 '{cmd_raw}'，输入 /help 查看可用命令，或使用 // 发送以 / 开头的弹幕"
        )),
    }
}

fn parse_history_args(rest: &str) -> ParsedInput {
    if rest.is_empty() {
        return ParsedInput::Command(CliCommand::History);
    }
    let mut parts = rest.split_whitespace();
    if let (Some(sub), Some(id_str), None) = (parts.next(), parts.next(), parts.next())
        && matches!(sub.to_ascii_lowercase().as_str(), "rm" | "del" | "remove")
    {
        return match id_str.parse::<u64>() {
            Ok(id) if id > 0 => ParsedInput::Command(CliCommand::HistoryRemove(id)),
            _ => ParsedInput::InvalidCommand("用法: /history rm <数字房间号>".into()),
        };
    }
    ParsedInput::InvalidCommand("用法: /history 或 /history rm <房间号>".into())
}

fn parse_filter_args(rest: &str) -> ParsedInput {
    let mut parts = rest.split_whitespace();
    let Some(first) = parts.next() else {
        return ParsedInput::Command(CliCommand::Filter(FilterCommand::Status));
    };
    let sub = first.to_ascii_lowercase();
    match (sub.as_str(), parts.next(), parts.next()) {
        ("all", _, _) => ParsedInput::Command(CliCommand::Filter(FilterCommand::All)),
        ("chat", _, _) => ParsedInput::Command(CliCommand::Filter(FilterCommand::ChatOnly)),
        ("paid" | "gift", _, _) => {
            ParsedInput::Command(CliCommand::Filter(FilterCommand::PaidOnly))
        }
        (k @ ("enter" | "like"), Some(val_raw), None) => match parse_toggle(val_raw) {
            Some(v) if k == "enter" => {
                ParsedInput::Command(CliCommand::Filter(FilterCommand::SetEnter(v)))
            }
            Some(v) => ParsedInput::Command(CliCommand::Filter(FilterCommand::SetLike(v))),
            None => ParsedInput::InvalidCommand(format!("用法: /filter {k} <on|off>")),
        },
        _ => ParsedInput::InvalidCommand(
            "用法: /filter [all|chat|paid|enter <on|off>|like <on|off>]".into(),
        ),
    }
}

/// Complete a leading slash command prefix using Tab.
pub(crate) fn complete_command(input: &str) -> Option<String> {
    let trimmed = input.trim_start();
    if !trimmed.starts_with('/') || trimmed.contains(char::is_whitespace) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    let (count, common) = CANONICAL_COMMANDS
        .iter()
        .copied()
        .filter(|cmd| cmd.starts_with(&lower))
        .fold((0usize, None::<&str>), |(n, acc), cmd| {
            let next = acc.map_or(cmd, |prev| {
                let len: usize = prev
                    .chars()
                    .zip(cmd.chars())
                    .take_while(|(a, b)| a == b)
                    .map(|(ch, _)| ch.len_utf8())
                    .sum();
                &prev[..len]
            });
            (n + 1, Some(next))
        });
    let prefix = common?;
    (count == 1 || prefix.len() > lower.len()).then(|| prefix.to_string())
}

/// Concise Chinese help lines rendered when running `/help`.
pub(crate) fn help_lines() -> &'static [&'static str] {
    &[
        "── 弹幕与交互命令帮助 ────────────────────────────",
        "  直接输入文字回车      发送弹幕（最多 40 字）",
        "  //文本 或 /say 文本   发送以 / 开头的弹幕",
        "  /room <房间号|链接>   连接或切换直播间（别名 /join /r）",
        "  /leave                断开当前直播间",
        "  /info                 查看当前直播间详情与服务地址",
        "  /me                   查看当前登录账号与我的直播间",
        "  /rooms                查看我的房间 / 关注开播中 / 最近房间",
        "  /history [rm <房间>]  查看或删除历史房间记录",
        "  /plugins              查看已加载的 Web / OBS 插件列表",
        "  /lan [序号|路径]      显示或切换局域网访问链接与终端二维码",
        "  /raw [on|off]         查看或开关原始数据包录制 (*_raw.jsonl)",
        "  /filter [模式]        消息过滤: all | chat | paid | enter on/off | like on/off",
        "  /login / /logout      扫码登录或退出当前 B 站账号",
        "  /clear                清空当前屏幕消息（别名 /cls）",
        "  /quit                 退出 dambo-cli（别名 /exit /q）",
        "  快捷键: Tab 补全命令 | ↑↓ 输入历史 | PgUp/PgDn/滚轮 翻页 | End 回到底部 | Ctrl+U 清空输入 | Ctrl+C 退出",
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_command_parsing_and_completion() {
        use {CliCommand as C, FilterCommand as F, ParsedInput as P};
        let dm = |s: &str| P::SendDanmaku(s.into());
        let flt = |f| P::Command(C::Filter(f));
        for (input, expected) in [
            ("   ", P::Empty),
            ("  主播好呀  ", dm("主播好呀")),
            ("//666", dm("/666")),
            ("/say /help", dm("/help")),
            ("/?", P::Command(C::Help)),
            ("/r 512", P::Command(C::Room("512".into()))),
            ("/history", P::Command(C::History)),
            ("/history rm 9", P::Command(C::HistoryRemove(9))),
            ("/lan", P::Command(C::Lan { selector: None })),
            (
                "/lan /m",
                P::Command(C::Lan {
                    selector: Some("/m".into()),
                }),
            ),
            ("/raw", P::Command(C::RawStatus)),
            ("/raw on", P::Command(C::RawSet(true))),
            ("/filter", flt(F::Status)),
            ("/filter all extra", flt(F::All)),
            ("/filter chat", flt(F::ChatOnly)),
            ("/filter paid", flt(F::PaidOnly)),
            ("/filter enter off", flt(F::SetEnter(false))),
            ("/filter like on", flt(F::SetLike(true))),
            ("/q", P::Command(C::Quit)),
        ] {
            assert_eq!(parse_input(input), expected, "parse: {input}");
        }
        for bad in
            "/say|/room|/history rm abc|/raw maybe|/filter enter on extra|/unknown".split('|')
        {
            assert!(
                matches!(parse_input(bad), P::InvalidCommand(_)),
                "invalid: {bad}"
            );
        }
        for (input, expected) in [
            ("/he", Some("/help")),
            ("/ro", Some("/room")),
            ("/r", None),
            ("/lo", Some("/log")),
            ("/room ", None),
            ("hello", None),
        ] {
            assert_eq!(
                complete_command(input).as_deref(),
                expected,
                "complete: {input}"
            );
        }
    }
}
