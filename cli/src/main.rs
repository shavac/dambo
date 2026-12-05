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
#[cfg(feature = "tui")]
use crate::tui::TuiChannels;
use anyhow::Result;
use clap::Parser;
use dambo_core::DamboRuntime;
use dambo_core::auth::QrPollStatus;
use dambo_core::model::{ChannelBMessage, RoomStateSnapshot};
#[cfg(feature = "tui")]
use std::io::IsTerminal;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, watch};

pub(crate) async fn wait_for_shutdown(rx: &mut watch::Receiver<bool>) {
    let _ = rx.wait_for(|&v| v).await;
}

async fn select_or_shutdown<T>(
    shutdown_rx: &mut watch::Receiver<bool>,
    fut: impl Future<Output = T>,
) -> Option<T> {
    tokio::select! {
        _ = wait_for_shutdown(shutdown_rx) => None,
        res = fut => Some(res),
    }
}

#[derive(Parser, Debug)]
#[command(
    name = "dambo-cli",
    author = "kshava",
    version,
    about = "Bilibili live danmaku collector, lossless recorder, and interactive CLI"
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
    /// Enable sidecar raw Bilibili packet capture (*_raw.jsonl with pb_decoded/dm_v2_decoded)
    #[arg(long)]
    record_raw: bool,
    /// Disable interactive TUI and run in headless logging mode
    #[cfg_attr(not(feature = "tui"), allow(dead_code))]
    #[arg(long)]
    headless: bool,
}

async fn next_os_shutdown_signal() -> Result<()> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut sigterm = signal(SignalKind::terminate())?;
        tokio::select! {
            res = tokio::signal::ctrl_c() => res?,
            _ = sigterm.recv() => {}
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await?;
    Ok(())
}

fn spawn_shutdown_watcher(shutdown_tx: watch::Sender<bool>) {
    tokio::spawn(async move {
        if let Err(e) = next_os_shutdown_signal().await {
            log::warn!("Failed to listen for shutdown signal: {e}");
            return;
        }
        let _ = shutdown_tx.send(true);
        // Second Ctrl+C / SIGTERM force-exits if an external blocking call stalls.
        if next_os_shutdown_signal().await.is_ok() {
            log::warn!("⚠️ 收到第二次中断信号，强制退出 dambo-cli");
            std::process::exit(130);
        }
    });
}

pub(crate) async fn run_cli_qr_login(
    runtime: &DamboRuntime,
    shutdown_rx: &mut watch::Receiver<bool>,
) -> bool {
    let mut qr = None;
    let mut notified_scan = false;

    loop {
        if qr.is_none() {
            let Some(res) = select_or_shutdown(shutdown_rx, runtime.auth.generate_qr()).await
            else {
                return false;
            };
            match res {
                Ok(fresh) => {
                    println!(
                        "\n{}\n请使用哔哩哔哩手机客户端扫描上方二维码登录（按 Ctrl+C 取消）...\n",
                        fresh.terminal_qr
                    );
                    qr = Some(fresh);
                    notified_scan = false;
                }
                Err(e) => {
                    log::warn!("⚠️ 获取 B 站登录二维码失败 ({e}), 将以游客模式继续");
                    return true;
                }
            }
        }

        if select_or_shutdown(shutdown_rx, tokio::time::sleep(Duration::from_secs(2)))
            .await
            .is_none()
        {
            return false;
        }
        let key = &qr.as_ref().unwrap().qrcode_key;
        let Some(poll_res) = select_or_shutdown(shutdown_rx, runtime.auth.poll_qr(key)).await
        else {
            return false;
        };
        match poll_res {
            Ok(QrPollStatus::Waiting) => {}
            Ok(QrPollStatus::Scanned) if !notified_scan => {
                println!("📱 已扫码，请在手机端确认登录...");
                notified_scan = true;
            }
            Ok(QrPollStatus::Scanned) => {}
            Ok(QrPollStatus::Expired) => {
                println!("⏳ 二维码已过期，正在自动刷新...");
                qr = None;
            }
            Ok(QrPollStatus::Success(_)) => {
                println!(
                    "✅ 登录成功！{}",
                    format_user_info_plain(&runtime.auth.current_state())
                );
                return true;
            }
            Ok(QrPollStatus::Error(msg)) => {
                log::warn!("⚠️ 扫码登录失败 ({msg}), 将以游客模式继续");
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
    runtime: &DamboRuntime,
    no_login: bool,
    shutdown_rx: &mut watch::Receiver<bool>,
) -> bool {
    if no_login {
        println!("{}", format_user_info_plain(&runtime.auth.current_state()));
        return true;
    }
    let should_prompt_qr = if runtime.auth.current_session().is_some() {
        let Some(val_res) = select_or_shutdown(shutdown_rx, runtime.auth.validate_session()).await
        else {
            return false;
        };
        match val_res {
            Ok(state) if state.is_login => {
                println!("{}", format_user_info_plain(&state));
                false
            }
            Ok(_) => {
                log::warn!("⚠️ 本地 B 站会话已过期，需重新扫码登录");
                true
            }
            Err(e) => {
                log::warn!("⚠️ 启动校验登录态失败 ({e:#}), 将直接尝试连接");
                false
            }
        }
    } else {
        true
    };
    !should_prompt_qr || run_cli_qr_login(runtime, shutdown_rx).await
}

fn announce_room_if_connected(
    runtime: &DamboRuntime,
    state: &RoomStateSnapshot,
    announced_room_id: &mut Option<u64>,
) {
    if state.room_id == 0 {
        *announced_room_id = None;
    } else if state.connected && *announced_room_id != Some(state.room_id) {
        println!(
            "{}",
            format_room_info_plain(&runtime.hub.room_info(), state)
        );
        *announced_room_id = Some(state.room_id);
    }
}

async fn run_headless(
    runtime: &DamboRuntime,
    mut room_rx: watch::Receiver<RoomStateSnapshot>,
    mut event_rx: broadcast::Receiver<ChannelBMessage>,
    shutdown_rx: &mut watch::Receiver<bool>,
) {
    let cfg = &runtime.config;
    let listen = format!(
        "{}:{}",
        display_listen_host(&cfg.server.host),
        cfg.server.port
    );
    let url_host = display_url_host(&cfg.server.host);
    let base_http = format!("http://{url_host}:{}", cfg.server.port);
    let base_ws = format!("ws://{url_host}:{}", cfg.server.port);

    for line in [
        "🚀 dambo-cli headless node started:".to_string(),
        format!("   • Listen Address  : {listen}"),
        format!("   • Control Panel   : {base_http}/"),
        format!("   • OBS Overlay     : {base_http}/transparent-danmu/"),
        format!("   • Danmaku Monitor : {base_http}/list/"),
        format!("   • Plugin Manage   : {base_http}/<plugin>/m"),
        format!("   • Channel A       : {base_ws}/ws"),
        format!("   • Channel B       : {base_ws}/ws/ev"),
    ]
    .into_iter()
    .chain(format_lan_info_plain(&runtime.lan_urls(None), 0))
    {
        log::info!("{line}");
    }

    let mut announced_room_id = None;
    announce_room_if_connected(runtime, &room_rx.borrow(), &mut announced_room_id);

    loop {
        tokio::select! {
            _ = wait_for_shutdown(shutdown_rx) => break,
            res = room_rx.changed() => {
                if res.is_err() {
                    break;
                }
                announce_room_if_connected(runtime, &room_rx.borrow(), &mut announced_room_id);
            }
            res = event_rx.recv() => if let Ok(ChannelBMessage::RoomInfo(_)) = res {
                announce_room_if_connected(runtime, &runtime.hub.room_state(), &mut announced_room_id);
            },
        }
    }
}

async fn async_main(args: Args, mut shutdown_rx: watch::Receiver<bool>) -> Result<()> {
    let runtime = Arc::new(DamboRuntime::from_config_path(&args.config)?);
    #[cfg_attr(not(feature = "tui"), allow(unused_variables))]
    let logger_handle = logger::init_logger(runtime.config.log.level_filter())?;

    if !ensure_startup_auth(&runtime, args.no_login, &mut shutdown_rx).await {
        log::info!("🛑 已取消登录，退出 dambo-cli");
        return Ok(());
    }
    if args.record_raw {
        runtime.set_record_raw_override(true);
    }

    #[cfg(feature = "tui")]
    let tui_subs =
        (!args.headless && std::io::stdin().is_terminal() && std::io::stdout().is_terminal())
            .then(|| (runtime.hub.subscribe_ws(), runtime.auth_state_rx()));

    let room_rx = runtime.room_state_rx();
    let event_rx = runtime.subscribe_event();

    if let Some(start_res) = select_or_shutdown(
        &mut shutdown_rx,
        runtime.start_with_room_override(args.room.as_deref()),
    )
    .await
    {
        if let Err(err) = start_res {
            if let Some(addr) = DamboRuntime::is_port_in_use_error(&err) {
                log::error!(
                    "❌ 端口 {addr} 已被占用（可能已有 dambo / dambo-ui 正在运行），dambo-cli 退出。"
                );
                eprintln!(
                    "❌ 无法启动 dambo-cli：端口 {addr} 已被占用（可能已有旧版 Dambo 或 dambo-ui 正在运行），请关闭占用进程或修改配置中的 [server].port。"
                );
            } else {
                log::error!("❌ 启动 dambo-cli 失败: {err:#}");
                eprintln!("❌ 启动 dambo-cli 失败: {err:#}");
            }
            runtime.shutdown();
            return Err(err);
        }

        #[cfg(feature = "tui")]
        if let Some((ws_rx, auth_rx)) = tui_subs {
            let ch = TuiChannels {
                ws_rx,
                room_rx,
                auth_rx,
                event_rx,
                logger_handle,
            };
            let res = tui::run_tui(runtime.clone(), ch, &mut shutdown_rx).await;
            log::info!("🛑 Shutting down dambo-cli...");
            runtime.shutdown();
            return res;
        }
        run_headless(&runtime, room_rx, event_rx, &mut shutdown_rx).await;
    }

    log::info!("🛑 Shutting down dambo-cli...");
    runtime.shutdown();
    Ok(())
}

fn main() -> Result<()> {
    let args = Args::parse();
    let tokio_rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let res = tokio_rt.block_on(async move {
        spawn_shutdown_watcher(shutdown_tx);
        async_main(args, shutdown_rx).await
    });
    // Bound runtime teardown so external blocking syscalls (e.g. blivedm DNS/TCP)
    // cannot hang Ctrl-C exit after DamboRuntime::shutdown() has flushed sessions.
    tokio_rt.shutdown_timeout(Duration::from_secs(1));
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cli_binary_name_and_shutdown_watch() {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async {
                let (tx, mut rx) = watch::channel(false);
                let waiter = tokio::spawn(async move { wait_for_shutdown(&mut rx).await });
                let _ = tx.send(true);
                tokio::time::timeout(Duration::from_millis(200), waiter)
                    .await
                    .unwrap()
                    .unwrap();
            });
    }

    #[test]
    fn test_cli_args_parsing() {
        let args = Args::try_parse_from([
            "dambo-cli",
            "--config",
            "custom.toml",
            "--room",
            "21452505",
            "--no-login",
            "--record-raw",
            "--headless",
        ])
        .unwrap();
        assert_eq!(
            (args.config.as_str(), args.room.as_deref()),
            ("custom.toml", Some("21452505"))
        );
        assert!(args.no_login && args.record_raw && args.headless);
    }
}
