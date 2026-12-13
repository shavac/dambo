use crate::{
    plugin_hub::publish_admin_event,
    test_util::{SpawnedTestServer, TempDirGuard, spawn_test_server, write_plugin_raw},
};
use futures_util::StreamExt;
use http::{StatusCode, header};
use reqwest::Method;
use serde_json::{Value, json};
use std::{fs, net::SocketAddr, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpStream,
};

struct TestServer {
    srv: SpawnedTestServer,
    base: String,
    _dir: TempDirGuard,
    client: reqwest::Client,
}

struct ApiClient<'a> {
    ts: &'a TestServer,
    plugin: Option<&'a str>,
    cookie: Option<&'a str>,
    referer: Option<String>,
}

impl ApiClient<'_> {
    async fn send(&self, m: Method, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut rb = self
            .ts
            .client
            .request(m.clone(), format!("{}/api/v1{path}", self.ts.base));
        if matches!(m, Method::POST | Method::PUT | Method::DELETE) {
            rb = rb.header(header::ORIGIN, &self.ts.base);
        }
        if let Some(p) = self.plugin {
            rb = rb.header("X-Dambo-Plugin", p);
        }
        if let Some(c) = self.cookie {
            rb = rb.header(header::COOKIE, c);
        }
        if let Some(r) = &self.referer {
            rb = rb.header(header::REFERER, format!("{}{r}", self.ts.base));
        }
        if let Some(b) = body {
            rb = rb.json(&b);
        }
        let resp = rb.send().await.unwrap();
        let st = resp.status();
        (st, resp.json::<Value>().await.unwrap_or(Value::Null))
    }
    async fn get(&self, p: &str) -> (StatusCode, Value) {
        self.send(Method::GET, p, None).await
    }
    async fn post(&self, p: &str, b: Value) -> (StatusCode, Value) {
        self.send(Method::POST, p, Some(b)).await
    }
    async fn put(&self, p: &str, b: Value) -> (StatusCode, Value) {
        self.send(Method::PUT, p, Some(b)).await
    }
    async fn del(&self, p: &str) -> (StatusCode, Value) {
        self.send(Method::DELETE, p, None).await
    }
}

impl TestServer {
    async fn start_default() -> Self {
        let g24 = r#"{"plugin_id":"game24","version":"1.0.0","name":"扑克24点","defaults":{"timeout":{"type":"number","value":300,"meta":{"min":10,"max":3600}}},"exports":{"variables":[{"store":"persist","namespace":"scores","key":"u:<uid>","type":"struct"}],"topics":[{"name":"round","public":true}]}}"#;
        let sb = r#"{"plugin_id":"scoreboard","version":"1.0.0","name":"计分板"}"#;
        let dir = TempDirGuard::new("api_test");
        let html = dir.join("html");
        fs::create_dir_all(&html).unwrap();
        write_plugin_raw(&html, "game24", Some(g24), false);
        write_plugin_raw(&html, "scoreboard", Some(sb), false);
        let srv = spawn_test_server(&dir, html, true).await;
        let base = format!("http://{}", srv.addr);
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        Self {
            srv,
            base,
            _dir: dir,
            client,
        }
    }
    fn anon(&self) -> ApiClient<'_> {
        ApiClient {
            ts: self,
            plugin: None,
            cookie: None,
            referer: None,
        }
    }
    fn admin<'a>(&'a self, ck: &'a str) -> ApiClient<'a> {
        ApiClient {
            ts: self,
            plugin: None,
            cookie: Some(ck),
            referer: Some("/".into()),
        }
    }
    fn plug<'a>(&'a self, p: &'a str) -> ApiClient<'a> {
        ApiClient {
            ts: self,
            plugin: Some(p),
            cookie: None,
            referer: None,
        }
    }
    fn manage<'a>(&'a self, p: &'a str, ck: &'a str) -> ApiClient<'a> {
        ApiClient {
            ts: self,
            plugin: Some(p),
            cookie: Some(ck),
            referer: Some(format!("/{p}/m")),
        }
    }

    async fn mint_cookie(&self) -> String {
        let url = format!("{}/api/v1/auth/manage", self.base);
        let resp = self
            .client
            .post(url)
            .header(header::ORIGIN, &self.base)
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        resp.headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .find_map(|s| {
                s.split(';')
                    .next()
                    .filter(|p| p.starts_with("dambo_admin="))
            })
            .expect("dambo_admin cookie")
            .into()
    }
    async fn stop(self) {
        self.srv.stop().await;
    }
}

async fn open_sse(addr: SocketAddr, path: &str, ck: Option<&str>) -> BufReader<TcpStream> {
    let mut s = TcpStream::connect(addr).await.unwrap();
    let ck = ck.map_or(String::new(), |c| format!("Cookie: {c}\r\n"));
    let req = format!(
        "GET /api/v1{path} HTTP/1.0\r\nHost: {addr}\r\nAccept: text/event-stream\r\n{ck}\r\n"
    );
    s.write_all(req.as_bytes()).await.unwrap();
    let mut br = BufReader::new(s);
    let mut line = String::new();
    br.read_line(&mut line).await.unwrap();
    assert!(line.contains("200"), "SSE {path} failed: {line}");
    loop {
        line.clear();
        br.read_line(&mut line).await.unwrap();
        if line == "\r\n" || line == "\n" || line.is_empty() {
            return br;
        }
    }
}

async fn next_sse(br: &mut BufReader<TcpStream>, want: &str) -> Value {
    tokio::time::timeout(Duration::from_secs(3), async {
        let (mut ev, mut data) = (String::new(), String::new());
        loop {
            let mut line = String::new();
            assert!(
                br.read_line(&mut line).await.unwrap() > 0,
                "SSE closed: '{want}'"
            );
            let t = line.trim_end_matches(['\r', '\n']);
            if let Some(v) = t.strip_prefix("event:") {
                ev = v.trim().into();
            } else if let Some(v) = t.strip_prefix("data:") {
                data.push_str(v.trim());
            } else if t.is_empty() {
                if ev == want {
                    return serde_json::from_str(&data).unwrap_or(Value::String(data));
                }
                ev.clear();
                data.clear();
            }
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timeout waiting for SSE '{want}'"))
}

#[tokio::test]
async fn test_plugins_scenes_config_inheritance_and_contract() {
    let ts = TestServer::start_default().await;
    let ck = ts.mint_cookie().await;
    let (anon, adm) = (ts.anon(), ts.admin(&ck));
    let (g24, g24m, sb) = (
        ts.plug("game24"),
        ts.manage("game24", &ck),
        ts.plug("scoreboard"),
    );

    let (st, list) = anon.get("/plugins").await;
    assert_eq!(
        (st, list["plugins"].as_array().unwrap().len()),
        (StatusCode::OK, 2)
    );

    let (st, cj) = sb.get("/plugins/game24/contract").await;
    assert!(st == StatusCode::OK && cj["contract_markdown"].as_str().unwrap().contains("game24"));

    let (st, cr) = adm
        .post("/scenes", json!({"name": "测试场", "slug": "demo"}))
        .await;
    assert_eq!(st, StatusCode::CREATED);
    let sid = cr["scene"]["id"].as_u64().unwrap();

    let p = "/plugins/@self/config/timeout";
    let pd = "/plugins/@self/config/timeout?scene=demo";
    assert_eq!(g24m.put(p, json!({"value": 240})).await.0, StatusCode::OK);
    assert_eq!(g24m.put(pd, json!({"value": 90})).await.0, StatusCode::OK);
    let (st, info) = g24.get("/plugins/@self?scene=demo").await;
    let cfg = &info["config"]["timeout"];
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        (&cfg["value"], &cfg["source"]),
        (&json!(90), &json!("scene_override"))
    );

    assert_eq!(g24m.del(pd).await.0, StatusCode::OK);
    let (_, info2) = g24.get("/plugins/@self?scene=demo").await;
    let cfg2 = &info2["config"]["timeout"];
    assert_eq!(
        (&cfg2["value"], &cfg2["source"]),
        (&json!(240), &json!("general_scene"))
    );

    let (st, act) = adm
        .put("/system/active-scene", json!({"scene": "demo"}))
        .await;
    assert_eq!(
        (st, act["active_scene"].as_u64()),
        (StatusCode::OK, Some(sid))
    );
    let (st, del) = adm.del("/scenes/demo").await;
    assert_eq!(
        (st, del["deleted_scene_id"].as_u64()),
        (StatusCode::OK, Some(sid))
    );
    ts.stop().await;
}

#[tokio::test]
async fn test_acl_lifecycle_cross_plugin_kv_and_sse() {
    let ts = TestServer::start_default().await;
    let (ck, admin_ck) = (ts.mint_cookie().await, ts.mint_cookie().await);
    let (anon, adm) = (ts.anon(), ts.admin(&ck));
    let (g24, sb) = (ts.plug("game24"), ts.plug("scoreboard"));

    let key = "/data/persist/game24/ns/scores/keys/u1";
    assert_eq!(g24.put(key, json!({"value": 42})).await.0, StatusCode::OK);
    assert_eq!(sb.get(key).await.0, StatusCode::FORBIDDEN);

    let req = json!({"target": "game24", "resource": "persist:scores", "level": "read"});
    assert_eq!(sb.post("/acl/requests", req).await.0, StatusCode::OK);
    assert_eq!(
        anon.get("/system/status").await.1["pending_acl_count"],
        json!(1)
    );

    let grant = json!({"owner": "game24", "requester": "scoreboard", "resource": "persist:scores", "level": "read"});
    assert_eq!(adm.put("/admin/acl", grant).await.0, StatusCode::OK);
    let (st, got) = sb.get(key).await;
    assert_eq!((st, got["value"].clone()), (StatusCode::OK, json!(42)));

    let mut sse = open_sse(ts.srv.addr, "/events?mode=admin", Some(&admin_ck)).await;
    let _ = next_sse(&mut sse, "connected").await;
    publish_admin_event(&ts.srv.state.plugin_hub, "plugins.changed");
    assert!(next_sse(&mut sse, "plugins.changed").await["ts"].is_number());

    let mut psse = open_sse(ts.srv.addr, "/events?plugin=scoreboard", None).await;
    let conn = next_sse(&mut psse, "connected").await;
    let sub = format!(
        "/events/{}/subscriptions",
        conn["client_id"].as_str().unwrap()
    );
    let sub_b = json!({"watches": [], "topics": [{"owner": "game24", "topic": "round"}]});
    assert_eq!(sb.put(&sub, sub_b).await.0, StatusCode::OK);
    assert_eq!(
        g24.post("/topics/round", json!({"payload": {"step": 1}}))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        next_sse(&mut psse, "topic.message").await["payload"]["step"],
        json!(1)
    );
    ts.stop().await;
}

#[tokio::test]
async fn test_system_simulate_controls_skills_lan_urls_and_qr() {
    let ts = TestServer::start_default().await;
    let ck = ts.mint_cookie().await;
    let (anon, adm) = (ts.anon(), ts.admin(&ck));

    let (st, qr) = anon.get("/qr?text=https%3A%2F%2Fexample.com&ec=H").await;
    let sz = qr["size"].as_u64().unwrap() as usize;
    assert!(st == StatusCode::OK && sz >= 21 && qr["modules"].as_array().unwrap().len() == sz * sz);
    assert_eq!(anon.get("/qr?text=").await.0, StatusCode::BAD_REQUEST);

    let (st, sk) = anon.get("/system/skills/new?lang=zh-CN").await;
    assert_eq!((st, sk["lang"].as_str()), (StatusCode::OK, Some("zh-CN")));
    let (st, lan) = anon.get("/system/lan-urls").await;
    assert_eq!(
        (st, lan["local_only"].as_bool()),
        (StatusCode::OK, Some(true))
    );

    let on = json!({"enabled": true});
    assert_eq!(
        anon.put("/system/record-raw", on.clone()).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(adm.put("/system/record-raw", on).await.0, StatusCode::OK);
    assert!(ts.srv.state.recorder.is_record_raw_enabled());

    let mut ev_rx = ts.srv.state.event_engine.subscribe();
    let sc = json!({"kind": "superchat", "content": "测试SC", "uname": "老板"});
    let (st, sim) = adm.post("/system/simulate", sc).await;
    assert_eq!((st, sim["ok"].as_bool()), (StatusCode::OK, Some(true)));
    let b = tokio::time::timeout(Duration::from_secs(1), ev_rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(
        matches!(b, crate::model::ChannelBMessage::EventBatch(x) if x.events[0].kind == "superchat")
    );
    let (st, sess) = anon.get("/system/session/current").await;
    assert_eq!(
        (st, sess["summary"]["superchat_total_coin"].as_u64()),
        (StatusCode::OK, Some(30_000))
    );
    ts.stop().await;
}

#[tokio::test]
async fn test_plugin_assets_and_ws_presence_tracking() {
    let ts = TestServer::start_default().await;
    let ck = ts.mint_cookie().await;
    let (anon, g24m) = (ts.anon(), ts.manage("game24", &ck));

    let png_1x1: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];
    let up = ts
        .client
        .post(format!("{}/api/v1/assets", ts.base))
        .header("X-Dambo-Plugin", "game24")
        .header("X-Dambo-Asset-Name", "dot.png")
        .header(header::COOKIE, &ck)
        .header(header::ORIGIN, &ts.base)
        .header(header::REFERER, format!("{}/game24/m", ts.base))
        .body(png_1x1.to_vec())
        .send()
        .await
        .unwrap();
    assert_eq!(up.status(), StatusCode::CREATED);
    let up_v: Value = up.json().await.unwrap();
    let (aid, aurl) = (
        up_v["asset"]["id"].as_str().unwrap(),
        up_v["asset"]["url"].as_str().unwrap(),
    );

    let full = format!("{}/game24/{}", ts.base, aurl.trim_start_matches("./"));
    assert_eq!(
        ts.client.get(&full).send().await.unwrap().status(),
        StatusCode::OK
    );
    let hl = ts
        .client
        .get(&full)
        .header(header::REFERER, format!("{}/scoreboard/", ts.base))
        .send()
        .await
        .unwrap();
    assert_eq!(hl.status(), StatusCode::FORBIDDEN);
    assert_eq!(g24m.del(&format!("/assets/{aid}")).await.0, StatusCode::OK);

    let ws_url = format!(
        "ws://{}/ws?plugin=game24&scene=host&instance_id=obs-1&obs=1",
        ts.srv.addr
    );
    let (mut ws, _) = tokio_tungstenite::connect_async(&ws_url).await.unwrap();
    let _ = ws.next().await;
    let (st, ap) = anon.get("/active-plugins?scene=host").await;
    assert_eq!(
        (st, ap["active_plugin_count"].as_u64()),
        (StatusCode::OK, Some(1))
    );
    let _ = ws.close(None).await;
    drop(ws);
    tokio::time::sleep(Duration::from_millis(80)).await;
    let (_, ap2) = anon.get("/active-plugins?scene=host").await;
    assert_eq!(ap2["active_plugin_count"].as_u64(), Some(0));
    ts.stop().await;
}
