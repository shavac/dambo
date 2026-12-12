use super::*;
use crate::model::RawBiliEvent;
use crate::test_util::{TempDirGuard, sample_event, write_plugin_raw};
use std::fs;

struct TestRuntimeEnv {
    dir: TempDirGuard,
    cfg_path: PathBuf,
}

impl TestRuntimeEnv {
    fn new(prefix: &str, plugins: &[&str], config_toml: &str) -> Self {
        let dir = TempDirGuard::new(prefix);
        fs::create_dir_all(dir.join("etc")).unwrap();
        let html_dir = dir.join("static/html");
        for name in plugins {
            write_plugin_raw(&html_dir, name, None, false);
        }
        let cfg_path = dir.join("etc/config.toml");
        fs::write(&cfg_path, config_toml).unwrap();
        Self { dir, cfg_path }
    }

    fn open(&self) -> DamboRuntime {
        DamboRuntime::from_config_path(&self.cfg_path).unwrap()
    }
}

async fn recv_b(rx: &mut broadcast::Receiver<ChannelBMessage>) -> ChannelBMessage {
    tokio::time::timeout(Duration::from_secs(2), rx.recv())
        .await
        .unwrap()
        .unwrap()
}

fn mock_raw_event(
    seq: u64,
    room_id: u64,
    kind: &str,
    uid: u64,
    uname: &str,
    content: &str,
) -> RawBiliEvent {
    RawBiliEvent {
        timestamp: 1_763_280_000_000 + seq * 1000,
        room_id,
        uid,
        uname: uname.to_string(),
        face: None,
        medal_name: None,
        medal_level: None,
        ..sample_event(seq, kind, content)
    }
}

#[tokio::test]
async fn test_runtime_isomorphic_pipeline_and_snapshot_protection() {
    let raw_toml = "[bilibili]\nroom_id = 0\n[server]\nport = 0\nhtml_dir = \"static/html\"\nstate_file = \"var/state.json\"\n[event]\nwindow_ms = 60\n[record]\nenabled = true\ndir = \"var/records\"\nfilename_pattern = \"dambo_{room_name}_%Y%m%d_%H%M%S.jsonl\"\n";
    let env = TestRuntimeEnv::new(
        "rt_test",
        &["transparent-danmu", "sc-ticker", "list"],
        raw_toml,
    );

    let rt = env.open();
    assert_eq!(rt.base_dir.as_path(), &*env.dir);
    let plugin_names: Vec<String> = rt.list_plugins().into_iter().map(|p| p.name).collect();
    assert_eq!(plugin_names, vec!["transparent-danmu", "list", "sc-ticker"]);
    rt.start().await.unwrap();

    let room_id = rt
        .switch_room("https://live.bilibili.com/21452505?from=test")
        .await
        .unwrap();
    assert_eq!(room_id, 21452505);
    rt.collector.disconnect(rt.hub.clone()).await;
    rt.recorder.close().unwrap();
    let _ = fs::remove_dir_all(&rt.rec_dir);

    let info = crate::model::RoomInfoSnapshot {
        room_id: 21452505,
        short_id: 0,
        uid: 100,
        uname: "主播A".into(),
        title: "测试".into(),
        area_name: "虚拟日常".into(),
        parent_area_name: "虚拟主播".into(),
        live_status: 1,
        start_time: Some(1763280000),
    };
    rt.event_engine.set_room(21452505, "主播A".into());
    let (mut ws_a_rx, mut event_rx) = (rt.hub.subscribe_ws(), rt.subscribe_event());

    rt.collector.inject_event(info.to_raw_event(1763280000500));
    let mut like_ev = mock_raw_event(1, 21452505, "like", 11, "点赞粉", "点赞");
    like_ev.raw_cmd = "LIKE_INFO_V3_CLICK".into();
    like_ev.face = Some("https://face/11.jpg".into());
    rt.collector.inject_event(like_ev);
    let mut sc_ev = mock_raw_event(2, 21452505, "superchat", 22, "老板", "支持一下");
    sc_ev.price = 30000;
    sc_ev.raw_cmd = "SUPER_CHAT_MESSAGE".into();
    sc_ev.face = Some("https://face/22.jpg".into());
    sc_ev.medal_name = Some("星光".into());
    sc_ev.medal_level = Some(15);
    rt.collector.inject_event(sc_ev);

    assert!(matches!(recv_b(&mut event_rx).await, ChannelBMessage::RoomInfo(r) if r.seq == 0));
    assert!(matches!(
        recv_b(&mut event_rx).await,
        ChannelBMessage::EventBatch(b) if b.priority == 2 && b.events[0].kind == "superchat" && b.events[0].face.as_deref() == Some("https://face/22.jpg")
    ));
    assert!(matches!(
        recv_b(&mut event_rx).await,
        ChannelBMessage::EventBatch(b) if b.priority == 0 && b.events[0].kind == "like" && b.events[0].face.is_none()
    ));

    let seen_ws_items: Vec<_> = std::iter::from_fn(|| ws_a_rx.try_recv().ok())
        .filter_map(|m| match m {
            crate::model::ChannelAMessage::Event(item) => Some((item.kind, item.face)),
            _ => None,
        })
        .collect();
    assert_eq!(
        seen_ws_items,
        vec![
            ("like".into(), Some("https://face/11.jpg".into())),
            ("superchat".into(), Some("https://face/22.jpg".into())),
        ]
    );
    assert_eq!(rt.hub.snapshot().items.len(), 1);
    assert_eq!(rt.hub.snapshot().items[0].kind, "superchat");

    rt.set_locale(Some("ja".into())).unwrap();
    rt.set_record_raw(true).unwrap();
    let persisted = rt.state_store.snapshot();
    assert_eq!(
        (
            persisted.locale.as_deref(),
            persisted.current_room_id,
            persisted.record_raw,
            persisted.room_history.len()
        ),
        (Some("ja"), Some(21452505), Some(true), 1)
    );
    assert_eq!(
        (
            persisted.room_history[0].room_id,
            persisted.room_history[0].uname.as_str(),
            persisted.room_history[0].title.as_str()
        ),
        (21452505, "主播A", "测试")
    );
    assert_eq!(fs::read_to_string(&env.cfg_path).unwrap(), raw_toml);

    let rec_dir = rt.rec_dir.clone();
    rt.shutdown_and_wait().await;
    drop(rt);
    assert!(env.dir.join("var/dambo.redb").exists() && !env.dir.join("var/state.json").exists());

    let rt_reloaded = env.open();
    assert_eq!(
        (
            rt_reloaded.state_store.locale().as_deref(),
            rt_reloaded.state_store.current_room_id(),
            rt_reloaded.is_record_raw_enabled()
        ),
        (Some("ja"), Some(21452505), true)
    );
    rt_reloaded.shutdown_and_wait().await;

    let rec_files: Vec<_> = fs::read_dir(&rec_dir)
        .unwrap()
        .filter_map(Result::ok)
        .collect();
    assert_eq!(rec_files.len(), 1);
    let content = fs::read_to_string(rec_files[0].path()).unwrap();
    let lines: Vec<&str> = content.lines().collect();
    assert_eq!(lines.len(), 4);
    assert!(lines[0].contains("\"kind\":\"room_info\""));
    assert!(lines[1].contains("\"kind\":\"like\"") && !lines[1].contains("\"face\""));
    assert!(
        lines[2].contains("\"kind\":\"superchat\"")
            && lines[2].contains("\"face\":\"https://face/22.jpg\"")
    );
    assert!(lines[3].contains("\"kind\":\"session_end\""));
}

#[tokio::test]
async fn test_combo_end_routes_only_to_event_engine() {
    let env = TestRuntimeEnv::new(
        "rt_combo",
        &["transparent-danmu"],
        "[bilibili]\nroom_id = 0\n[server]\nport = 0\nhtml_dir = \"static/html\"\n[event]\nwindow_ms = 60\nmax_combo_wait_secs = 5\n[record]\nenabled = true\ndir = \"var/records\"\nfilename_pattern = \"dambo_{room_name}_%Y%m%d_%H%M%S.jsonl\"\n",
    );
    let rt = env.open();
    rt.start().await.unwrap();
    rt.hub
        .reset_room(21465419, "主播A".into(), "测试".into(), true, true);
    rt.event_engine.set_room(21465419, "主播A".into());
    let mut event_rx = rt.subscribe_event();

    let mut gift1 = mock_raw_event(1, 21465419, "gift", 88, "连击侠", "小心心 x2");
    gift1.price = 200;
    gift1.raw_cmd = "SEND_GIFT".into();
    gift1.num = Some(2);
    gift1.batch_combo_id = Some("combo:88".into());
    gift1.combo_stay_time = 5;
    let gift2 = RawBiliEvent {
        seq: 2,
        timestamp: gift1.timestamp + 500,
        num: Some(3),
        price: 300,
        content: "小心心 x3".into(),
        ..gift1.clone()
    };
    let combo_end = RawBiliEvent {
        kind: "combo_end".into(),
        batch_combo_id: Some("combo:88".into()),
        raw_cmd: "COMBO_SEND".into(),
        ..Default::default()
    };

    for ev in [gift1, gift2, combo_end] {
        rt.collector.inject_event(ev);
    }
    let ChannelBMessage::EventBatch(batch) = recv_b(&mut event_rx).await else {
        panic!("expected EventBatch");
    };
    assert_eq!(
        (
            batch.events[0].content.as_str(),
            batch.events[0].count,
            batch.events[0].price
        ),
        ("小心心 x5", 5, 500)
    );

    tokio::time::sleep(Duration::from_millis(40)).await;
    assert_eq!(rt.hub.snapshot().items.len(), 2);

    let rec_dir = rt.rec_dir.clone();
    rt.shutdown_and_wait().await;
    drop(rt);
    let rec_files: Vec<_> = fs::read_dir(&rec_dir)
        .unwrap()
        .filter_map(Result::ok)
        .collect();
    let rec_content = fs::read_to_string(rec_files[0].path()).unwrap();
    assert!(!rec_content.contains("combo_end") && rec_content.contains("\"kind\":\"session_end\""));
}

#[tokio::test]
async fn test_runtime_lifecycle_connecting_and_shutdown() {
    let env = TestRuntimeEnv::new(
        "rt_life",
        &["transparent-danmu"],
        "[bilibili]\nroom_id = 0\n",
    );

    let rt = env.open();
    assert!(!rt.initial_ui_state().connecting && !rt.cancel.is_cancelled());
    rt.state_store.set_current_room(Some(21465419)).unwrap();
    rt.shutdown_and_wait().await;
    assert!(rt.cancel.is_cancelled());
    rt.switch_room("21452505").await.unwrap();
    assert_eq!(rt.collector.active_room_id().await, 0);
    drop(rt);

    let rt_resumed = env.open();
    assert!(rt_resumed.initial_ui_state().connecting);
    rt_resumed.disconnect_room().await.unwrap();
    assert!(!rt_resumed.initial_ui_state().connecting);
    rt_resumed.shutdown_and_wait().await;
    drop(rt_resumed);

    fs::write(&env.cfg_path, "[bilibili]\nroom_id = 777\n").unwrap();
    let rt_static = env.open();
    assert!(rt_static.initial_ui_state().connecting);
    rt_static.disconnect_room().await.unwrap();
    assert!(!rt_static.initial_ui_state().connecting);
    rt_static.shutdown_and_wait().await;
}

#[tokio::test]
async fn test_runtime_defaults_active_scene_to_chat() {
    let env = TestRuntimeEnv::new(
        "rt_default_scene",
        &["transparent-danmu"],
        "[bilibili]\nroom_id = 0\n",
    );
    let rt = env.open();
    assert_eq!(rt.active_scene(), 1);
    assert_eq!(
        rt.scene_store.slug_for_id(rt.active_scene()).as_deref(),
        Some("chat")
    );
    rt.shutdown_and_wait().await;
}

#[tokio::test]
async fn test_runtime_start_fails_fast_on_port_in_use() {
    let occupied = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let occupied_port = occupied.local_addr().unwrap().port();
    let env = TestRuntimeEnv::new(
        "rt_port_busy",
        &["transparent-danmu"],
        &format!(
            "[bilibili]\nroom_id = 0\n[server]\nhost = \"127.0.0.1\"\nport = {occupied_port}\nhtml_dir = \"static/html\"\n"
        ),
    );
    let rt = env.open();
    let err = rt.start().await.unwrap_err();
    assert_eq!(
        DamboRuntime::is_port_in_use_error(&err),
        Some(SocketAddr::new(
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            occupied_port
        ))
    );
    drop(occupied);
    rt.shutdown_and_wait().await;
}
