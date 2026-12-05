/// Parsed representation of a submitted line from the CLI bottom input bar.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ParsedInput {
    Empty,
    SendDanmaku(String),
    Command(CliCommand),
    InvalidCommand(String),
}

/// Interactive slash commands supported by `dambo-cli`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CliCommand {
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
pub enum FilterCommand {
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

/// Parse user input into a danmaku message, slash command, or usage error.
pub fn parse_input(raw: &str) -> ParsedInput {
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

    match cmd_raw.to_ascii_lowercase().as_str() {
        "/help" | "/h" | "/?" => ParsedInput::Command(CliCommand::Help),
        "/say" if rest.is_empty() => ParsedInput::InvalidCommand("用法: /say <弹幕内容>".into()),
        "/say" => ParsedInput::SendDanmaku(rest.to_string()),
        "/room" | "/join" | "/connect" | "/r" if rest.is_empty() => {
            ParsedInput::InvalidCommand("用法: /room <房间号或直播间链接>".into())
        }
        "/room" | "/join" | "/connect" | "/r" => {
            ParsedInput::Command(CliCommand::Room(rest.to_string()))
        }
        "/leave" | "/disconnect" => ParsedInput::Command(CliCommand::Leave),
        "/info" | "/roominfo" | "/status" => ParsedInput::Command(CliCommand::Info),
        "/me" | "/whoami" | "/user" => ParsedInput::Command(CliCommand::Me),
        "/rooms" | "/ls" | "/list" => ParsedInput::Command(CliCommand::Rooms),
        "/history" => parse_history_args(rest),
        "/plugins" => ParsedInput::Command(CliCommand::Plugins),
        "/lan" => ParsedInput::Command(CliCommand::Lan {
            selector: (!rest.is_empty()).then(|| rest.to_string()),
        }),
        "/raw" if rest.is_empty() => ParsedInput::Command(CliCommand::RawStatus),
        "/raw" => parse_toggle(rest).map_or_else(
            || ParsedInput::InvalidCommand("用法: /raw [on|off]".into()),
            |v| ParsedInput::Command(CliCommand::RawSet(v)),
        ),
        "/filter" => parse_filter_args(rest),
        "/login" => ParsedInput::Command(CliCommand::Login),
        "/logout" => ParsedInput::Command(CliCommand::Logout),
        "/clear" | "/cls" => ParsedInput::Command(CliCommand::Clear),
        "/quit" | "/exit" | "/q" => ParsedInput::Command(CliCommand::Quit),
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
pub fn complete_command(input: &str) -> Option<String> {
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
pub fn help_lines() -> &'static [&'static str] {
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
    fn test_parse_inputs_and_commands() {
        use {CliCommand as C, FilterCommand as F, ParsedInput as P};
        let cases = [
            ("   ", P::Empty),
            ("  主播好呀  ", P::SendDanmaku("主播好呀".into())),
            ("//666", P::SendDanmaku("/666".into())),
            ("//", P::SendDanmaku("/".into())),
            ("///", P::SendDanmaku("//".into())),
            ("/say /help", P::SendDanmaku("/help".into())),
            ("/help", P::Command(C::Help)),
            ("/?", P::Command(C::Help)),
            (
                "/room https://live.bilibili.com/21452505",
                P::Command(C::Room("https://live.bilibili.com/21452505".into())),
            ),
            ("/r 512", P::Command(C::Room("512".into()))),
            ("/leave", P::Command(C::Leave)),
            ("/info", P::Command(C::Info)),
            ("/me", P::Command(C::Me)),
            ("/rooms", P::Command(C::Rooms)),
            ("/history", P::Command(C::History)),
            (
                "/history rm 21452505",
                P::Command(C::HistoryRemove(21452505)),
            ),
            ("/plugins", P::Command(C::Plugins)),
            ("/lan", P::Command(C::Lan { selector: None })),
            (
                "/lan 2",
                P::Command(C::Lan {
                    selector: Some("2".into()),
                }),
            ),
            (
                "/lan /game24/m",
                P::Command(C::Lan {
                    selector: Some("/game24/m".into()),
                }),
            ),
            ("/raw", P::Command(C::RawStatus)),
            ("/raw on", P::Command(C::RawSet(true))),
            ("/raw off", P::Command(C::RawSet(false))),
            ("/filter", P::Command(C::Filter(F::Status))),
            ("/filter all extra", P::Command(C::Filter(F::All))),
            ("/filter chat", P::Command(C::Filter(F::ChatOnly))),
            ("/filter paid", P::Command(C::Filter(F::PaidOnly))),
            (
                "/filter enter off",
                P::Command(C::Filter(F::SetEnter(false))),
            ),
            ("/filter like on", P::Command(C::Filter(F::SetLike(true)))),
            ("/login", P::Command(C::Login)),
            ("/logout", P::Command(C::Logout)),
            ("/clear", P::Command(C::Clear)),
            ("/q", P::Command(C::Quit)),
        ];
        for (input, expected) in cases {
            assert_eq!(parse_input(input), expected, "input: {input}");
        }
        for invalid in [
            "/say",
            "/room",
            "/history rm abc",
            "/raw maybe",
            "/filter enter on extra",
            "/unknown",
        ] {
            assert!(
                matches!(parse_input(invalid), P::InvalidCommand(_)),
                "expected invalid: {invalid}"
            );
        }
    }

    #[test]
    fn test_complete_command() {
        for (input, expected) in [
            ("/he", Some("/help")),
            ("/help", Some("/help")),
            ("/pl", Some("/plugins")),
            ("/la", Some("/lan")),
            ("/ro", Some("/room")),
            ("/r", None),
            ("/lo", Some("/log")),
            ("/room ", None),
            ("/中文", None),
            ("hello", None),
            ("/xyz", None),
        ] {
            assert_eq!(
                complete_command(input).as_deref(),
                expected,
                "input: {input}"
            );
        }
    }
}
