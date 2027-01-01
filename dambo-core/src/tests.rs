use super::*;
use crate::model::RawBiliEvent;
use crate::test_util::{TempDirGuard, sample_event, sample_room_info, write_plugin_raw};
use std::fs;

fn setup_env(prefix: &str, plugins: &[&str], toml: &str) -> (TempDirGuard, PathBuf) {
    let dir = TempDirGuard::new(prefix);
    fs::create_dir_all(dir.join("etc")).unwrap();
    let html = dir.join("static/html");
    for name in plugins {
        write_plugin_raw(&html, name, None, false);
    }
    let cfg = dir.join("etc/config.toml");
    fs::write(&cfg, toml).unwrap();
    (dir, cfg)
}

async fn recv_b(rx: &mut broadcast::Receiver<ChannelBMessage>) -> ChannelBMessage {
    tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap()
}

#[tokio::test]
async fn test_runtime_pipeline_persistence_and_combo_end() {
    let toml = "[bilibili]\nroom_id = 0\n[server]\nport = 0\nhtml_dir = \"static/html\"\n[event]\nwindow_ms = 60\n[record]\nrecord_raw = false\ndir = \"var/records\"\n";
    let (_dir, cfg) = setup_env("rt_pipe", &["transparent-danmu", "list"], toml);
    let rt = DamboRuntime::from_config_path(&cfg).unwrap();
    assert_eq!(
        rt.preset_store.list("canvas@1").len(),
        crate::preset::CANVAS_INITIAL_PRESETS.len()
    );
    rt.start().await.unwrap();

    rt.hub
        .reset_room(21452505, "主播A".into(), "测试".into(), true, true);
    rt.event_engine.set_room(21452505, "主播A".into());
    let (mut ws_a_rx, mut ev_rx) = (rt.hub.subscribe_ws(), rt.subscribe_event());

    let info = sample_room_info(21452505, "主播A", 1, Some(1_763_280_000));
    rt.collector
        .inject_event(RawBiliEvent::from_room_info(&info, 1_763_280_000_500))
        .await;
    let mut like_ev = sample_event(1, "like", "点赞");
    like_ev.raw_cmd = "LIKE_INFO_V3_CLICK".into();
    rt.collector.inject_event(like_ev).await;
    let mut sc_ev = sample_event(2, "superchat", "支持一下");
    (sc_ev.price, sc_ev.raw_cmd) = (30_000, "SUPER_CHAT_MESSAGE".into());
    rt.collector.inject_event(sc_ev).await;

    assert!(matches!(recv_b(&mut ev_rx).await, ChannelBMessage::RoomInfo(r) if r.seq == 0));
    assert!(
        matches!(recv_b(&mut ev_rx).await, ChannelBMessage::EventBatch(b) if b.priority == 2 && b.events[0].kind == "superchat")
    );
    assert!(
        matches!(recv_b(&mut ev_rx).await, ChannelBMessage::EventBatch(b) if b.priority == 0 && b.events[0].kind == "like")
    );
    assert_eq!(rt.hub.snapshot().items.len(), 1);
    assert!(ws_a_rx.try_recv().is_ok());

    let mut gift = sample_event(3, "gift", "小心心 x2");
    (
        gift.price,
        gift.num,
        gift.batch_combo_id,
        gift.combo_stay_time,
    ) = (200, Some(2), Some("combo:1".into()), 5);
    rt.collector.inject_event(gift).await;
    let ce = RawBiliEvent {
        kind: "combo_end".into(),
        batch_combo_id: Some("combo:1".into()),
        raw_cmd: "COMBO_SEND".into(),
        ..Default::default()
    };
    rt.collector.inject_event(ce).await;
    assert!(
        matches!(recv_b(&mut ev_rx).await, ChannelBMessage::EventBatch(b) if b.events[0].count == 2)
    );

    rt.set_locale(Some("ja".into())).unwrap();
    rt.set_record_raw(true).unwrap();
    let rec_dir = rt.rec_dir.clone();
    rt.shutdown_and_wait().await;
    drop(rt);

    let rt2 = DamboRuntime::from_config_path(&cfg).unwrap();
    assert_eq!(rt2.state_store.locale().as_deref(), Some("ja"));
    assert!(rt2.is_record_raw_enabled());
    let (summary, events) = rt2
        .session_store
        .read_current_session_events(21452505, 2000)
        .expect("session events persisted in redb");
    assert_eq!(summary.superchat_total_coin, 30_000);
    assert!(events.iter().any(|e| e.kind == "superchat"));
    assert!(!events.iter().any(|e| e.kind == "combo_end"));
    rt2.shutdown_and_wait().await;

    assert!(
        !rec_dir.exists() || fs::read_dir(&rec_dir).unwrap().next().is_none(),
        "no regular .jsonl file should be created when record_raw is false"
    );
}

#[tokio::test]
async fn test_runtime_lifecycle_and_port_in_use() {
    let occ = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = occ.local_addr().unwrap().port();
    let toml = format!("[bilibili]\nroom_id = 0\n[server]\nhost = \"127.0.0.1\"\nport = {port}\n");
    let (_dir, cfg) = setup_env("rt_port", &["transparent-danmu"], &toml);
    let rt = DamboRuntime::from_config_path(&cfg).unwrap();
    let err = rt.start().await.unwrap_err();
    let want = Some(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port));
    assert_eq!(DamboRuntime::is_port_in_use_error(&err), want);
    rt.shutdown_and_wait().await;
    assert!(rt.cancel.is_cancelled());
}

#[tokio::test]
async fn burst_is_persisted_through_immediate_shutdown() {
    let (_dir, cfg) = setup_env("rt_burst", &["list"], "[server]\nport=0\n");
    let rt = DamboRuntime::from_config_path(&cfg).unwrap();
    rt.spawn_event_dispatcher().unwrap();
    for seq in 1..=1100 {
        rt.collector
            .inject_event(sample_event(seq, "chat", "msg"))
            .await;
    }
    let mut sc = sample_event(1101, "superchat", "SC");
    sc.price = 30_000;
    rt.collector.inject_event(sc).await;
    rt.shutdown_and_wait().await;
    drop(rt);

    let reopened = DamboRuntime::from_config_path(&cfg).unwrap();
    let (summary, events) = reopened
        .session_store
        .read_current_session_events(21452505, 1100)
        .unwrap();
    assert_eq!(summary.chat_count, 1100);
    assert_eq!(summary.superchat_total_coin, 30_000);
    let mut ids: Vec<_> = events.into_iter().map(|ev| ev.seq).collect();
    ids.sort_unstable();
    assert_eq!(ids, (1..=1101).collect::<Vec<_>>());
}

#[tokio::test]
async fn disconnect_drains_old_room_before_reset() {
    let (_dir, cfg) = setup_env("rt_disconnect", &["list"], "[server]\nport=0\n");
    let rt = DamboRuntime::from_config_path(&cfg).unwrap();
    rt.spawn_event_dispatcher().unwrap();
    rt.hub
        .reset_room(21452505, "A".into(), "X".into(), true, true);
    let info = sample_room_info(21452505, "A", 1, Some(1_763_280_000));
    rt.collector
        .inject_event(RawBiliEvent::from_room_info(&info, 1_763_280_000_500))
        .await;
    rt.collector
        .inject_event(sample_event(1, "chat", "msg"))
        .await;
    rt.disconnect_room().await.unwrap();
    assert_eq!(rt.hub.room_state().room_id, 0);
    assert_eq!(rt.state_store.current_room_id(), None);
    assert_eq!(
        rt.session_store
            .read_current_session_events(21452505, 1)
            .unwrap()
            .0
            .chat_count,
        1
    );
    rt.shutdown_and_wait().await;
    assert_eq!(rt.hub.room_state().room_id, 0);
}

#[tokio::test]
async fn manual_disconnect_supersedes_startup_and_cli_override_is_temporary() {
    let (_dir, cfg) = setup_env(
        "rt_manual",
        &["list"],
        "[bilibili]\nroom_id=21452505\n[record]\nrecord_raw=false\n",
    );
    let rt = DamboRuntime::from_config_path(&cfg).unwrap();
    rt.spawn_event_dispatcher().unwrap();
    assert!(rt.initial_ui_state().connecting);
    let web = rt.build_app_state();
    web.collector.change_room(0, true).await.unwrap();
    assert!(!rt.initial_ui_state().connecting);
    rt.collector.change_room(21452505, false).await.unwrap();
    assert_eq!(rt.hub.room_state().room_id, 0);

    rt.set_record_raw(false).unwrap();
    rt.set_record_raw_override(true);
    assert!(web.recorder.is_record_raw_enabled());
    assert_eq!(web.state_store.record_raw(), Some(false));
    rt.shutdown_and_wait().await;
}
