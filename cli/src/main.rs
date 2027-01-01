#[cfg(feature = "tui")]
mod command;
mod format;
mod logger;
#[cfg(feature = "tui")]
mod tui;

use crate::format::{
    display_listen_host, display_url_host, format_lan_info_plain, format_room_info_plain,
    format_user_info_plain,
};
use anyhow::Result;
use clap::Parser;
use dambo_core::{
    DamboRuntime,
    auth::QrPollStatus,
    model::{ChannelBMessage, RoomStateSnapshot},
};
#[cfg(feature = "tui")]
use std::io::IsTerminal;
use std::{sync::Arc, time::Duration};
use tokio::sync::{broadcast, watch};

pub(crate) async fn wait_for_shutdown(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|&v| v).await;
}

async fn or_shutdown<T>(rx: &mut watch::Receiver<bool>, fut: impl Future<Output = T>) -> Option<T> {
    tokio::select! { _ = wait_for_shutdown(rx) => None, res = fut => Some(res) }
}

#[derive(Parser, Debug)]
#[command(
    name = "dambo-cli",
    author = "kshava",
    version,
    about = "Bilibili live danmaku collector, session recorder, and interactive CLI"
)]
struct Args {
    /// Path to the dambo TOML configuration file
    #[arg(short, long, default_value = "etc/config.toml")]
    config: String,
    /// Optional room ID or live URL override
    #[arg(short, long)]
    room: Option<String>,
    /// Skip interactive terminal QR login check when unauthenticated
    #[arg(long)]
    no_login: bool,
    /// Enable sidecar raw Bilibili packet capture (*_raw.jsonl)
    #[arg(long)]
    record_raw: bool,
    /// Disable interactive TUI and run in headless logging mode
    #[cfg_attr(not(feature = "tui"), allow(dead_code))]
    #[arg(long)]
    headless: bool,
}

async fn next_signal() -> Result<()> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate())?;
        tokio::select! { r = tokio::signal::ctrl_c() => r?, _ = term.recv() => {} }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await?;
    Ok(())
}

pub(crate) async fn run_cli_qr_login(rt: &DamboRuntime, rx: &mut watch::Receiver<bool>) -> bool {
    let (mut qr, mut scanned) = (None, false);
    loop {
        if qr.is_none() {
            let Some(res) = or_shutdown(rx, rt.auth.generate_qr()).await else {
                return false;
            };
            match res {
                Ok(fresh) => {
                    println!(
                        "\n{}\n请使用哔哩哔哩手机客户端扫描上方二维码登录（按 Ctrl+C 取消）...\n",
                        fresh.terminal_qr
                    );
                    (qr, scanned) = (Some(fresh), false);
                }
                Err(e) => {
                    log::warn!("⚠️ 获取 B 站登录二维码失败 ({e}), 将以游客模式继续");
                    return true;
                }
            }
        }
        if or_shutdown(rx, tokio::time::sleep(Duration::from_secs(2)))
            .await
            .is_none()
        {
            return false;
        }
        let key = &qr.as_ref().unwrap().qrcode_key;
        let Some(poll) = or_shutdown(rx, rt.auth.poll_qr(key)).await else {
            return false;
        };
        match poll {
            Ok(QrPollStatus::Waiting) => {}
            Ok(QrPollStatus::Scanned) if !scanned => {
                println!("📱 已扫码，请在手机端确认登录...");
                scanned = true;
            }
            Ok(QrPollStatus::Scanned) => {}
            Ok(QrPollStatus::Expired) => {
                println!("⏳ 二维码已过期，正在自动刷新...");
                qr = None;
            }
            Ok(QrPollStatus::Success(_)) => {
                println!(
                    "✅ 登录成功！{}",
                    format_user_info_plain(&rt.auth.current_state())
                );
                return true;
            }
            Ok(QrPollStatus::Error(m)) => {
                log::warn!("⚠️ 扫码登录失败 ({m}), 将以游客模式继续");
                return true;
            }
            Err(e) => {
                log::warn!("⚠️ 轮询扫码状态失败 ({e}), 将以游客模式继续");
                return true;
            }
        }
    }
}

async fn ensure_startup_auth(
    rt: &DamboRuntime,
    no_login: bool,
    rx: &mut watch::Receiver<bool>,
) -> bool {
    if no_login {
        println!("{}", format_user_info_plain(&rt.auth.current_state()));
        return true;
    }
    if rt.auth.current_session().is_some() {
        let Some(res) = or_shutdown(rx, rt.auth.validate_session()).await else {
            return false;
        };
        match res {
            Ok(st) if st.is_login => {
                println!("{}", format_user_info_plain(&st));
                return true;
            }
            Ok(_) => log::warn!("⚠️ 本地 B 站会话已过期，需重新扫码登录"),
            Err(e) => {
                log::warn!("⚠️ 启动校验登录态失败 ({e:#}), 将直接尝试连接");
                return true;
            }
        }
    }
    run_cli_qr_login(rt, rx).await
}

fn announce_room(rt: &DamboRuntime, st: &RoomStateSnapshot, announced: &mut Option<u64>) {
    if st.room_id == 0 {
        *announced = None;
    } else if st.connected && *announced != Some(st.room_id) {
        println!("{}", format_room_info_plain(&rt.hub.room_info(), st));
        *announced = Some(st.room_id);
    }
}

async fn run_headless(
    rt: &DamboRuntime,
    mut room_rx: watch::Receiver<RoomStateSnapshot>,
    mut event_rx: broadcast::Receiver<ChannelBMessage>,
    rx: &mut watch::Receiver<bool>,
) {
    let (h, p) = (&rt.config.server.host, rt.config.server.port);
    let (listen, uh) = (
        format!("{}:{p}", display_listen_host(h)),
        display_url_host(h),
    );
    let banner = format!(
        "🚀 dambo-cli headless node started:\n   • Listen Address  : {listen}\n   • Control Panel   : http://{uh}:{p}/\n   • OBS Overlay     : http://{uh}:{p}/transparent-danmu/\n   • Danmaku Monitor : http://{uh}:{p}/list/\n   • Plugin Settings : http://{uh}:{p}/<plugin>/s\n   • Channel A       : ws://{uh}:{p}/ws\n   • Channel B       : ws://{uh}:{p}/ws/ev"
    );
    banner.lines().for_each(|l| log::info!("{l}"));
    format_lan_info_plain(&rt.lan_urls(None), 0)
        .iter()
        .for_each(|l| log::info!("{l}"));

    let mut announced = None;
    announce_room(rt, &room_rx.borrow(), &mut announced);
    loop {
        tokio::select! {
            _ = wait_for_shutdown(rx) => break,
            r = room_rx.changed() => { if r.is_err() { break; } announce_room(rt, &room_rx.borrow(), &mut announced); }
            Ok(ChannelBMessage::RoomInfo(_)) = event_rx.recv() => announce_room(rt, &rt.hub.room_state(), &mut announced),
        }
    }
}

async fn async_main(args: Args, mut rx: watch::Receiver<bool>) -> Result<()> {
    let rt = Arc::new(DamboRuntime::from_config_path(&args.config)?);
    #[cfg_attr(not(feature = "tui"), allow(unused_variables))]
    let logger_handle = logger::init_logger(rt.config.log.level_filter())?;
    if !ensure_startup_auth(&rt, args.no_login, &mut rx).await {
        log::info!("🛑 已取消登录，退出 dambo-cli");
        return Ok(());
    }
    if args.record_raw {
        rt.set_record_raw_override(true);
    }

    #[cfg(feature = "tui")]
    let tui_subs =
        (!args.headless && std::io::stdin().is_terminal() && std::io::stdout().is_terminal())
            .then(|| (rt.hub.subscribe_ws(), rt.auth_state_rx()));
    let (room_rx, event_rx) = (rt.room_state_rx(), rt.subscribe_event());

    let mut ret = Ok(());
    if let Some(res) = or_shutdown(&mut rx, rt.start_with_room_override(args.room.as_deref())).await
    {
        if let Err(err) = res {
            let msg = match DamboRuntime::is_port_in_use_error(&err) {
                Some(addr) => format!(
                    "❌ 无法启动 dambo-cli：端口 {addr} 已被占用（可能已有旧版 Dambo 或 dambo-ui 正在运行），请关闭占用进程或修改配置中的 [server].port。"
                ),
                None => format!("❌ 启动 dambo-cli 失败: {err:#}"),
            };
            log::error!("{msg}");
            eprintln!("{msg}");
            rt.shutdown_and_wait().await;
            return Err(err);
        }
        #[cfg(feature = "tui")]
        if let Some((ws_rx, auth_rx)) = tui_subs {
            let ch = tui::TuiChannels {
                ws_rx,
                room_rx,
                auth_rx,
                event_rx,
                logger_handle,
            };
            ret = tui::run_tui(rt.clone(), ch, &mut rx).await;
        } else {
            run_headless(&rt, room_rx, event_rx, &mut rx).await;
        }
        #[cfg(not(feature = "tui"))]
        run_headless(&rt, room_rx, event_rx, &mut rx).await;
    }
    log::info!("🛑 Shutting down dambo-cli...");
    rt.shutdown_and_wait().await;
    ret
}

fn main() -> Result<()> {
    let args = Args::parse();
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    let (tx, rx) = watch::channel(false);
    let res = rt.block_on(async move {
        tokio::spawn(async move {
            if let Err(e) = next_signal().await {
                log::warn!("Failed to listen for shutdown signal: {e}");
                return;
            }
            let _ = tx.send(true);
            if next_signal().await.is_ok() {
                log::warn!("⚠️ 收到第二次中断信号，强制退出 dambo-cli");
                std::process::exit(130);
            }
        });
        async_main(args, rx).await
    });
    rt.shutdown_timeout(Duration::from_secs(1));
    res
}
