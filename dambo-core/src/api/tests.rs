use super::auth::*;
use super::handlers::*;
use crate::config::{Config, EventConfig, FeedConfig, SecurityMode, ServerConfig};
use crate::event_engine::EventEngine;
use crate::hub::StateHub;
use crate::plugin::PluginRegistry;
use crate::plugin_hub::{PluginTenantResolver, publish_plugins_changed, spawn_registry_watcher};
use crate::server::{AppState, build_router};
use crate::test_util::{TempDirGuard, write_plugin_raw};
use axum::Json;
use axum::extract::{Query, State};
use axum::response::IntoResponse;
use http::{HeaderMap, HeaderValue, StatusCode, header};
use pekv_web::{
    AclLevel, AclStatus, EntryWithAcl, NamespaceRef, StoreKind, WebConfig, WebEventHub,
    WriteEntryInput,
    security::{
        AUTH_MAX_FAILURES, check_remote_manage_allowed, require_manage_session,
        validate_host_header,
    },
};
use reqwest::Method;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;

struct TestServer {
    addr: SocketAddr,
    base_url: String,
    _temp_dir: TempDirGuard,
    state: Arc<AppState>,
    cancel: CancellationToken,
    handle: tokio::task::JoinHandle<()>,
    extra_handles: Vec<tokio::task::JoinHandle<()>>,
    client: reqwest::Client,
}

impl TestServer {
    async fn start_with(
        setup: impl FnOnce(&Path, &mut Config),
        hook: impl FnOnce(
            &mut AppState,
            &Arc<redb::Database>,
            &Path,
            &mut Vec<tokio::task::JoinHandle<()>>,
        ),
    ) -> Self {
        let temp_dir = TempDirGuard::new("api_test");
        let html_dir = temp_dir.join("html");
        fs::create_dir_all(&html_dir).unwrap();

        let mut cfg = Config::default();
        cfg.server.html_dir = html_dir.to_string_lossy().to_string();
        setup(&html_dir, &mut cfg);

        let plugins = Arc::new(PluginRegistry::new(html_dir.clone()));
        let db = crate::db::open_database(&temp_dir.join("plugins.redb")).unwrap();
        let plugin_store = crate::db::open_plugin_store_from_db(db.clone()).unwrap();
        crate::plugin::sync_declared_topics_for_plugins(&plugin_store, &plugins.list()).await;
        let plugin_hub = Arc::new(WebEventHub::new());
        let cancel = CancellationToken::new();
        spawn_registry_watcher(
            Arc::clone(&plugin_hub),
            plugins.clone(),
            Arc::clone(&plugin_store),
            cancel.child_token(),
        );

        let quota = crate::assets::AssetQuotaConfig {
            max_file_bytes: cfg.server.asset_max_file_bytes,
            max_plugin_bytes: cfg.server.asset_max_plugin_bytes,
            max_plugin_count: cfg.server.asset_max_plugin_count,
        };
        let mut raw_state = AppState {
            config: Arc::new(cfg),
            plugins,
            plugin_store,
            asset_store: Arc::new(crate::assets::AssetStore::new(
                temp_dir.join("assets"),
                quota,
            )),
            plugin_hub,
            instances: Arc::new(crate::presence::InstanceRegistry::new()),
            admin_sessions: Arc::new(AdminSessionStore::new()),
            hub: Arc::new(StateHub::new(&FeedConfig::default())),
            event_tx: broadcast::channel(32).0,
            recorder: None,
            auth: None,
            collector: None,
            event_engine: None,
            state_store: Some(Arc::new(crate::state::StateStore::from_db(
                db.clone(),
                None,
            ))),
            scene_store: Some(Arc::new(crate::scene::SceneStore::from_db(db.clone()))),
            last_danmaku_sent_at: Arc::new(std::sync::Mutex::new(None)),
            started_at: std::time::Instant::now(),
            started_at_ms: 0,
            html_dir,
            cancel: cancel.clone(),
        };
        let mut extra_handles = Vec::new();
        hook(&mut raw_state, &db, &temp_dir, &mut extra_handles);
        let state = Arc::new(raw_state);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let base_url = format!("http://{addr}");
        let make_svc =
            build_router(state.clone()).into_make_service_with_connect_info::<SocketAddr>();
        let srv_cancel = cancel.clone();
        let handle = tokio::spawn(async move {
            axum::serve(listener, make_svc)
                .with_graceful_shutdown(srv_cancel.cancelled_owned())
                .await
                .unwrap();
        });
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();

        Self {
            addr,
            base_url,
            _temp_dir: temp_dir,
            state,
            cancel,
            handle,
            extra_handles,
            client,
        }
    }

    async fn start_with_config(setup: impl FnOnce(&Path, &mut Config)) -> Self {
        Self::start_with(setup, |_, _, _, _| {}).await
    }

    async fn start_default() -> Self {
        Self::start_with_config(|html_dir, cfg| {
            cfg.server.host = "127.0.0.1".to_string();
            cfg.server.security_mode = SecurityMode::Strict;
            write_plugin_raw(
                html_dir,
                "game24",
                Some(
                    r#"{"plugin_id":"game24","version":"1.2.0","name":"24点游戏",
                        "obs":{"width":560,"height":420},
                        "defaults":{
                            "timeout":{"type":"number","value":300,"meta":{"min":10,"max":3600,"format":"integer"}},
                            "theme":{"type":"enum","value":"dark","meta":{"options":["light","dark"]}}
                        }}"#,
                ),
                false,
            );
            write_plugin_raw(
                html_dir,
                "scoreboard",
                Some(r#"{"plugin_id":"scoreboard","version":"1.0.0","name":"计分板"}"#),
                false,
            );
        })
        .await
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base_url)
    }

    fn req(&self, method: Method, path: &str) -> ReqBuilder<'_> {
        ReqBuilder {
            srv: self,
            rb: self.client.request(method, self.url(path)),
        }
    }

    fn get(&self, path: &str) -> ReqBuilder<'_> {
        self.req(Method::GET, path)
    }

    fn post(&self, path: &str) -> ReqBuilder<'_> {
        self.req(Method::POST, path)
    }

    fn put(&self, path: &str) -> ReqBuilder<'_> {
        self.req(Method::PUT, path)
    }

    fn as_plugin<'a>(&'a self, plugin: &'a str) -> ClientCtx<'a> {
        ClientCtx::new(self, Some(plugin), None, None, false)
    }

    fn as_admin<'a>(&'a self, cookie: &'a str, referer: &'a str) -> ClientCtx<'a> {
        ClientCtx::new(self, None, Some(cookie), Some(referer), true)
    }

    fn as_manage<'a>(
        &'a self,
        plugin: &'a str,
        cookie: &'a str,
        referer: &'a str,
    ) -> ClientCtx<'a> {
        ClientCtx::new(self, Some(plugin), Some(cookie), Some(referer), true)
    }

    async fn get_json(&self, path: &str) -> Value {
        self.get(path).ok_json().await
    }

    async fn mint_cookie(&self, path: &str) -> String {
        let res = self
            .get(path)
            .header("Sec-Fetch-Dest", "document")
            .ok()
            .await;
        extract_cookie_pair(&res)
    }

    async fn auth_admin(&self, token: &str) -> String {
        let res = self
            .post("/api/v1/auth/manage")
            .origin_self()
            .json(&json!({ "token": token }))
            .ok()
            .await;
        extract_cookie_pair(&res)
    }

    async fn sse_events(
        &self,
        plugin: &str,
        mode: &str,
        watches: Option<Value>,
        topics: Option<Value>,
    ) -> (SseReader, Value) {
        let mut params = vec![("plugin", plugin.to_string()), ("mode", mode.to_string())];
        if let Some(w) = watches {
            params.push(("watches", w.to_string()));
        }
        if let Some(t) = topics {
            params.push(("topics", t.to_string()));
        }
        let borrowed: Vec<(&str, &str)> = params.iter().map(|(k, v)| (*k, v.as_str())).collect();
        self.get("/api/v1/events").query(&borrowed).sse().await
    }

    async fn shutdown(self) {
        self.cancel.cancel();
        if let Some(collector) = &self.state.collector {
            collector.shutdown_and_wait().await;
        }
        let _ = self.handle.await;
        for h in self.extra_handles {
            let _ = h.await;
        }
    }
}

struct ClientCtx<'a> {
    srv: &'a TestServer,
    plugin: Option<&'a str>,
    cookie: Option<&'a str>,
    referer: Option<&'a str>,
    origin: bool,
}

impl<'a> ClientCtx<'a> {
    fn new(
        srv: &'a TestServer,
        plugin: Option<&'a str>,
        cookie: Option<&'a str>,
        referer: Option<&'a str>,
        origin: bool,
    ) -> Self {
        Self {
            srv,
            plugin,
            cookie,
            referer,
            origin,
        }
    }

    fn req(&self, method: Method, path: &str) -> ReqBuilder<'a> {
        let is_get = method == Method::GET;
        let mut r = self.srv.req(method, path);
        if let Some(p) = self.plugin {
            r = r.plugin(p);
        }
        if let Some(c) = self.cookie {
            r = r.cookie(c);
        }
        if let Some(rf) = self.referer {
            r = r.referer(rf);
        }
        if self.origin && !is_get {
            r = r.origin_self();
        }
        r
    }

    fn get(&self, path: &str) -> ReqBuilder<'a> {
        self.req(Method::GET, path)
    }

    fn post(&self, path: &str) -> ReqBuilder<'a> {
        self.req(Method::POST, path)
    }

    fn put(&self, path: &str) -> ReqBuilder<'a> {
        self.req(Method::PUT, path)
    }

    fn delete(&self, path: &str) -> ReqBuilder<'a> {
        self.req(Method::DELETE, path)
    }

    async fn get_json(&self, path: &str) -> Value {
        self.get(path).ok_json().await
    }

    async fn put_ok(&self, path: &str, body: &Value) {
        self.put(path).json(body).ok().await;
    }

    async fn put_json(&self, path: &str, body: &Value) -> Value {
        self.put(path).json(body).ok_json().await
    }

    async fn put_err(&self, path: &str, body: &Value, st: StatusCode, code: &str) {
        self.put(path).json(body).expect_err(st, code).await;
    }

    async fn post_ok(&self, path: &str, body: &Value) {
        self.post(path).json(body).ok().await;
    }

    async fn post_json(&self, path: &str, body: &Value) -> Value {
        self.post(path).json(body).ok_json().await
    }

    async fn del_ok(&self, path: &str) {
        self.delete(path).ok().await;
    }

    async fn del_json(&self, path: &str) -> Value {
        self.delete(path).ok_json().await
    }
}

struct ReqBuilder<'a> {
    srv: &'a TestServer,
    rb: reqwest::RequestBuilder,
}

impl<'a> ReqBuilder<'a> {
    fn plugin(mut self, name: &str) -> Self {
        self.rb = self.rb.header("X-Dambo-Plugin", name);
        self
    }

    fn cookie(mut self, cookie: &str) -> Self {
        self.rb = self.rb.header(header::COOKIE, cookie);
        self
    }

    fn referer(mut self, path: &str) -> Self {
        self.rb = self.rb.header(header::REFERER, self.srv.url(path));
        self
    }

    fn origin_self(mut self) -> Self {
        self.rb = self.rb.header(header::ORIGIN, &self.srv.base_url);
        self
    }

    fn header(mut self, k: &str, v: &str) -> Self {
        self.rb = self.rb.header(k, v);
        self
    }

    fn query(mut self, params: &[(&str, &str)]) -> Self {
        self.rb = self.rb.query(params);
        self
    }

    fn json(mut self, body: &Value) -> Self {
        self.rb = self.rb.json(body);
        self
    }

    fn body(mut self, bytes: Vec<u8>) -> Self {
        self.rb = self.rb.body(bytes);
        self
    }

    async fn send(self) -> reqwest::Response {
        self.rb.send().await.unwrap()
    }

    async fn status(self, expected: StatusCode) -> reqwest::Response {
        let res = self.send().await;
        assert_eq!(res.status(), expected);
        res
    }

    async fn ok(self) -> reqwest::Response {
        self.status(StatusCode::OK).await
    }

    async fn expect_json(self, expected: StatusCode) -> Value {
        self.status(expected).await.json().await.unwrap()
    }

    async fn ok_json(self) -> Value {
        self.expect_json(StatusCode::OK).await
    }

    async fn expect_err(self, expected: StatusCode, code: &str) -> Value {
        let body = self.expect_json(expected).await;
        assert_eq!(body["error"]["code"], code);
        body
    }

    async fn sse(self) -> (SseReader, Value) {
        let mut reader = SseReader::new(self.ok().await);
        let data = reader.expect_event("connected").await;
        (reader, data)
    }
}

fn extract_cookie_pair(res: &reqwest::Response) -> String {
    res.headers()
        .get(header::SET_COOKIE)
        .expect("missing Set-Cookie header")
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string()
}

fn header_str<'a>(res: &'a reqwest::Response, name: &str) -> Option<&'a str> {
    res.headers().get(name).and_then(|v| v.to_str().ok())
}

fn assert_hdr(res: &reqwest::Response, name: &str, expected: &str) {
    assert_eq!(header_str(res, name), Some(expected));
}

fn assert_match(val: &Value, expected: Value) {
    match (val, expected) {
        (Value::Object(actual), Value::Object(exp)) => {
            for (k, ev) in exp {
                assert_match(actual.get(&k).unwrap_or(&Value::Null), ev);
            }
        }
        (Value::Array(actual), Value::Array(exp)) => {
            assert_eq!(actual.len(), exp.len());
            for (a, e) in actual.iter().zip(exp) {
                assert_match(a, e);
            }
        }
        (actual, exp) => assert_eq!(actual, &exp),
    }
}

fn find_by<'a>(arr: &'a Value, key: &str, expected: Value) -> &'a Value {
    arr.as_array()
        .unwrap()
        .iter()
        .find(|item| item[key] == expected)
        .unwrap()
}

async fn assert_unauth(srv: &TestServer, cases: &[(Method, &str, Option<Value>)]) {
    for (method, path, body) in cases {
        let mut req = srv.req(method.clone(), path);
        if let Some(b) = body {
            req = req.json(b);
        }
        assert_eq!(
            req.send().await.status(),
            StatusCode::UNAUTHORIZED,
            "Expected 401 for {path}"
        );
    }
}

async fn response_json(resp: impl IntoResponse) -> Value {
    let bytes = axum::body::to_bytes(resp.into_response().into_body(), usize::MAX)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

async fn ws_next_json<S, E>(ws: &mut S) -> Value
where
    S: futures_util::Stream<Item = Result<tokio_tungstenite::tungstenite::Message, E>> + Unpin,
    E: std::fmt::Debug,
{
    let msg = tokio::time::timeout(Duration::from_secs(3), futures_util::StreamExt::next(ws))
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    serde_json::from_str(msg.to_text().unwrap()).unwrap()
}

struct SseReader {
    res: reqwest::Response,
    buf: String,
}

impl SseReader {
    fn new(res: reqwest::Response) -> Self {
        Self {
            res,
            buf: String::new(),
        }
    }

    fn take_buffered_event(&mut self) -> Option<(String, Value)> {
        while let Some(pos) = self.buf.find("\n\n") {
            let block = self.buf[..pos].replace('\r', "");
            self.buf.drain(..pos + 2);
            if let Some(parsed) = parse_sse_block(&block) {
                return Some(parsed);
            }
        }
        None
    }

    async fn poll_event(&mut self) -> Option<(String, Value)> {
        loop {
            if let Some(ev) = self.take_buffered_event() {
                return Some(ev);
            }
            match self.res.chunk().await {
                Ok(Some(chunk)) => {
                    self.buf
                        .push_str(&String::from_utf8_lossy(&chunk).replace("\r\n", "\n"));
                }
                Ok(None) => {
                    let block = std::mem::take(&mut self.buf);
                    return (!block.trim().is_empty())
                        .then(|| parse_sse_block(&block))
                        .flatten();
                }
                Err(_) => return None,
            }
        }
    }

    async fn expect_event(&mut self, expected: &str) -> Value {
        let (ev, val) = tokio::time::timeout(Duration::from_secs(3), self.poll_event())
            .await
            .expect("Timed out waiting for next SSE event")
            .unwrap();
        assert_eq!(ev, expected);
        val
    }

    async fn expect_acl(&mut self, action: &str) {
        assert_eq!(self.expect_event("acl.changed").await["action"], action);
    }

    async fn assert_closed_or_idle(&mut self, wait_ms: u64) {
        if let Ok(Some(unexpected)) =
            tokio::time::timeout(Duration::from_millis(wait_ms), self.poll_event()).await
        {
            panic!("Expected no SSE event, got {unexpected:?}");
        }
    }

    async fn wait_closed(&mut self) {
        tokio::time::timeout(Duration::from_secs(3), async {
            while let Ok(Some(_)) = self.res.chunk().await {}
        })
        .await
        .expect("SSE stream was not closed in time");
    }
}

fn parse_sse_block(block: &str) -> Option<(String, Value)> {
    let mut event_name = String::from("message");
    let mut data_lines = Vec::new();
    for line in block.lines() {
        if line.starts_with(':') || line.is_empty() {
            continue;
        }
        if let Some(ev) = line.strip_prefix("event:") {
            event_name = ev.trim().to_string();
        } else if let Some(d) = line.strip_prefix("data:") {
            data_lines.push(d.trim_start());
        }
    }
    if data_lines.is_empty() {
        return None;
    }
    let joined = data_lines.join("\n");
    let val = serde_json::from_str(&joined)
        .unwrap_or_else(|e| panic!("Invalid SSE JSON '{joined}': {e}"));
    Some((event_name, val))
}

async fn raw_http_request(addr: SocketAddr, req: &str) -> String {
    let mut stream = TcpStream::connect(addr).await.unwrap();
    stream.write_all(req.as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    stream.read_to_end(&mut buf).await.unwrap();
    String::from_utf8_lossy(&buf).to_string()
}

#[tokio::test]
async fn test_plugins_discovery_config_defaults_and_data_crud_http() {
    let srv = TestServer::start_default().await;
    let g = srv.as_plugin("game24");

    assert_eq!(srv.get_json("/api/v1/health").await["status"], "ok");
    let list = srv.get_json("/api/v1/plugins").await;
    assert_eq!(list["plugins"].as_array().unwrap().len(), 2);

    // Self bootstrap metadata includes merged defaults
    let self_meta = g.get_json("/api/v1/plugins/@self").await;
    assert_match(
        &self_meta,
        json!({
            "namedomain": "game24@1",
            "config": {
                "timeout": { "value": 300, "is_overridden": false },
                "theme": { "value": "dark" }
            }
        }),
    );

    // Valid override, out-of-range rejection, and schema lock enforcement
    let cfg_key = "/api/v1/data/persist/@self/ns/config/keys/timeout";
    g.put_ok(cfg_key, &json!({ "value": 120 })).await;
    g.put_err(
        cfg_key,
        &json!({ "value": 99999 }),
        StatusCode::BAD_REQUEST,
        "OUT_OF_RANGE",
    )
    .await;
    g.put_err(
        cfg_key,
        &json!({ "type": "string", "value": "120" }),
        StatusCode::FORBIDDEN,
        "SCHEMA_LOCKED",
    )
    .await;

    // Namespaces + mset + list filter (?prefix=&keys=&limit=) + delete + restore default
    let entries = json!({ "entries": {
        "uid_1": { "value": 10 }, "uid_2": { "value": 25 }, "other_1": { "value": 99 }
    }});
    g.post_ok("/api/v1/data/memory/@self/ns/scores/mset", &entries)
        .await;
    let ns = g.get_json("/api/v1/data/memory/@self/namespaces").await;
    assert_eq!(ns["namespaces"], json!(["scores"]));

    let listed = g
        .get_json("/api/v1/data/memory/@self/ns/scores?prefix=uid_&limit=1")
        .await;
    assert_eq!(listed["entries"].as_object().unwrap().len(), 1);
    assert_eq!(listed["entries"]["uid_1"]["value"], 10);

    let by_keys = g
        .get_json("/api/v1/data/memory/@self/ns/scores?keys=uid_2,other_1")
        .await;
    assert_match(
        &by_keys["entries"],
        json!({ "uid_2": { "value": 25 }, "other_1": { "value": 99 } }),
    );

    assert_eq!(g.del_json(cfg_key).await["deleted"], true);
    assert_eq!(g.get_json(cfg_key).await["value"], 300);

    srv.shutdown().await;
}

#[tokio::test]
async fn test_sse_query_subscribe_inline_values_prefix_trim_and_topics() {
    let srv = TestServer::start_default().await;
    let (g, sb) = (srv.as_plugin("game24"), srv.as_plugin("scoreboard"));

    g.put_ok(
        "/api/v1/topics/round",
        &json!({ "public": true, "description": "回合通知" }),
    )
    .await;

    let watches = json!([
        { "store": "memory", "owner": "@self", "namespace": "ui", "prefix": "u_" },
        { "store": "persist", "owner": "game24", "namespace": "scores" }
    ]);
    let topics = json!([{ "owner": "game24", "topic": "round" }]);
    let (mut reader, conn) = srv
        .sse_events("scoreboard", "view", Some(watches), Some(topics))
        .await;
    let client_id = conn["client_id"].as_str().unwrap().to_string();
    assert_eq!(conn["namedomain"], "scoreboard@1");
    assert_eq!(conn["accepted"]["watches"].as_array().unwrap().len(), 1);
    assert_eq!(conn["accepted"]["topics"].as_array().unwrap().len(), 1);
    assert_eq!(conn["rejected"].as_array().unwrap().len(), 1);
    assert_eq!(conn["rejected"][0]["code"], "ACL_DENIED");

    // Prefix trimming drops `x_1`; large payload (> 16 KB) omits inline `values`; clear always delivers
    let mset =
        json!({ "entries": { "u_1": { "value": "visible" }, "x_1": { "value": "hidden" } } });
    sb.post_ok("/api/v1/data/memory/@self/ns/ui/mset", &mset)
        .await;
    assert_match(
        &reader.expect_event("data.changed").await,
        json!({ "op": "mset", "keys": ["u_1"], "values": { "u_1": "visible" } }),
    );

    let big = json!({ "value": "A".repeat(20 * 1024) });
    sb.put_ok("/api/v1/data/memory/@self/ns/ui/keys/u_big", &big)
        .await;
    let d2 = reader.expect_event("data.changed").await;
    assert_eq!(d2["keys"], json!(["u_big"]));
    assert!(d2.get("values").is_none());

    sb.del_ok("/api/v1/data/memory/@self/ns/ui").await;
    assert_eq!(reader.expect_event("data.changed").await["op"], "clear");

    // Publish to public topic `round`, then dynamically unsubscribe -> delivers 0
    let p1 = g
        .post_json(
            "/api/v1/topics/round",
            &json!({ "payload": { "phase": "playing", "round": 7 } }),
        )
        .await;
    assert_eq!(p1["delivered"], 1);
    assert_match(
        &reader.expect_event("topic.message").await,
        json!({ "owner": "game24@1", "topic": "round", "payload": { "round": 7 } }),
    );

    let sub_path = format!("/api/v1/events/{client_id}/subscriptions");
    sb.put_ok(&sub_path, &json!({ "watches": [], "topics": [] }))
        .await;
    let p2 = g
        .post_json(
            "/api/v1/topics/round",
            &json!({ "payload": { "round": 8 } }),
        )
        .await;
    assert_eq!(p2["delivered"], 0);
    reader.assert_closed_or_idle(100).await;

    srv.shutdown().await;
}

#[tokio::test]
async fn test_acl_lifecycle_manage_cookie_and_immediate_sse_prune() {
    let srv = TestServer::start_default().await;
    let (g, sb) = (srv.as_plugin("game24"), srv.as_plugin("scoreboard"));

    let (mut owner_reader, _) = srv.sse_events("game24", "manage", None, None).await;
    let (mut req_reader, req_conn) = srv.sse_events("scoreboard", "view", None, None).await;
    let req_cid = req_conn["client_id"].as_str().unwrap().to_string();

    // 1. Scoreboard requests `persist:scores` `read` from `game24`
    let acl_req = json!({
        "target": "game24", "resource": "persist:scores", "level": "read", "reason": "Show leaderboard"
    });
    sb.post_ok("/api/v1/acl/requests", &acl_req).await;
    assert_match(
        &owner_reader.expect_event("acl.changed").await,
        json!({ "action": "requested", "requester_display": { "installed": true, "plugin_name": "scoreboard" } }),
    );
    req_reader.expect_acl("requested").await;

    // 2. Grant WITHOUT dambo_admin cookie is rejected with 401
    let grant_body = json!({ "resource": "persist:scores", "level": "read" });
    g.put("/api/v1/acl/grants/scoreboard@1")
        .json(&grant_body)
        .status(StatusCode::UNAUTHORIZED)
        .await;

    // 3-4. Sec-Fetch-Dest: empty must NOT mint cookie; document on loopback mints cookie
    let fetch_m = srv
        .get("/game24/m")
        .header("Sec-Fetch-Dest", "empty")
        .ok()
        .await;
    assert!(fetch_m.headers().get(header::SET_COOKIE).is_none());

    let doc_m = srv
        .get("/game24/m")
        .header("Sec-Fetch-Dest", "document")
        .ok()
        .await;
    let set_cookie_str = header_str(&doc_m, "set-cookie").unwrap();
    for attr in ["Path=/api/v1/", "HttpOnly", "SameSite=Strict"] {
        assert!(set_cookie_str.contains(attr));
    }
    let cookie = extract_cookie_pair(&doc_m);

    // 5-6. Wrong Referer -> 401; valid cookie + matching Referer approves grant -> broadcasts acl.changed
    g.put("/api/v1/acl/grants/scoreboard@1")
        .cookie(&cookie)
        .referer("/game24/")
        .json(&grant_body)
        .status(StatusCode::UNAUTHORIZED)
        .await;

    let g_mgr = srv.as_manage("game24", &cookie, "/game24/m");
    let ok_body = json!({ "resource": "persist:scores", "level": "read", "note": "Approved" });
    g_mgr
        .put_ok("/api/v1/acl/grants/scoreboard@1", &ok_body)
        .await;
    owner_reader.expect_acl("granted").await;
    req_reader.expect_acl("granted").await;

    // 7. Scoreboard adds watch on game24 persist:scores & sees live update
    let watches = json!({
        "watches": [{ "store": "persist", "owner": "game24", "namespace": "scores" }], "topics": []
    });
    sb.put_ok(&format!("/api/v1/events/{req_cid}/subscriptions"), &watches)
        .await;
    let score_key = "/api/v1/data/persist/@self/ns/scores/keys/uid_7";
    g.put_ok(score_key, &json!({ "value": 42 })).await;
    assert_eq!(
        req_reader.expect_event("data.changed").await["values"],
        json!({ "uid_7": 42 })
    );

    // 8. Revoking ACL grant immediately prunes scoreboard's SSE watch
    g_mgr
        .del_ok("/api/v1/acl/grants/scoreboard@1?resource=persist%3Ascores")
        .await;
    req_reader.expect_acl("revoked").await;
    g.put_ok(score_key, &json!({ "value": 99 })).await;
    req_reader.assert_closed_or_idle(120).await;

    srv.shutdown().await;
}

#[tokio::test]
async fn test_security_host_origin_and_remote_admin_token() {
    let srv = TestServer::start_default().await;

    // Loopback Host rejection (DNS Rebinding protection)
    let bad_host = raw_http_request(
        srv.addr,
        "GET /api/v1/plugins HTTP/1.1\r\nHost: evil.attacker.com:3838\r\nConnection: close\r\n\r\n",
    )
    .await;
    assert!(bad_host.contains("403 Forbidden") && bad_host.contains("FORBIDDEN_ORIGIN"));
    assert!(!bad_host.to_lowercase().contains("access-control-allow-"));

    // Cross-origin Origin / Sec-Fetch-Site rejection on write + missing plugin header
    let g = srv.as_plugin("game24");
    let ping = json!({ "payload": {} });
    g.post("/api/v1/topics/ping")
        .header("Origin", "http://evil.com")
        .json(&ping)
        .expect_err(StatusCode::FORBIDDEN, "FORBIDDEN_ORIGIN")
        .await;
    g.post("/api/v1/topics/ping")
        .header("Sec-Fetch-Site", "cross-site")
        .json(&ping)
        .status(StatusCode::FORBIDDEN)
        .await;
    srv.put("/api/v1/topics/ping")
        .json(&json!({ "public": true }))
        .status(StatusCode::BAD_REQUEST)
        .await;
    srv.shutdown().await;

    // Non-loopback remote access gate with admin_token & allowed_hosts unit checks (Strict mode)
    let remote_cfg = ServerConfig {
        host: "0.0.0.0".to_string(),
        security_mode: SecurityMode::Strict,
        admin_token: Some("s3cr3t".to_string()),
        allowed_hosts: vec!["dambo.local".to_string()],
        ..Default::default()
    };
    let remote_sec = dambo_security_config(&remote_cfg);
    for (host, expected_ok) in [
        ("192.168.1.55:3838", true),
        ("dambo.local:3838", true),
        ("evil.com:3838", false),
    ] {
        let mut h = HeaderMap::new();
        h.insert(header::HOST, HeaderValue::from_static(host));
        assert_eq!(validate_host_header(&h, &remote_sec).is_ok(), expected_ok);
    }

    let locked_cfg = ServerConfig {
        host: "0.0.0.0".to_string(),
        security_mode: SecurityMode::Strict,
        ..Default::default()
    };
    let remote_ip: IpAddr = "192.168.1.99".parse().unwrap();
    let locked_sec = dambo_security_config(&locked_cfg);
    assert_eq!(
        check_remote_manage_allowed(&locked_sec, Some(remote_ip))
            .unwrap_err()
            .code,
        "FORBIDDEN_ORIGIN"
    );

    let sessions = AdminSessionStore::new();
    let mut doc_headers = HeaderMap::new();
    doc_headers.insert(header::HOST, HeaderValue::from_static("192.168.1.55:3838"));
    doc_headers.insert("sec-fetch-dest", HeaderValue::from_static("document"));
    let maybe_cookie = authorize_and_maybe_mint_manage_cookie(
        &doc_headers,
        Some(remote_ip),
        &remote_cfg,
        &sessions,
    )
    .unwrap();
    assert!(maybe_cookie.is_none());

    // Remote POST /api/v1/auth/manage verifies admin_token (401 on wrong token, 200 + Set-Cookie on match)
    let remote_srv = TestServer::start_with_config(|html_dir, cfg| {
        cfg.server.host = "0.0.0.0".to_string();
        cfg.server.security_mode = SecurityMode::Strict;
        cfg.server.admin_token = Some("s3cr3t".to_string());
        write_plugin_raw(html_dir, "game24", None, false);
    })
    .await;

    let call_remote_auth = |tok: &str| {
        auth_manage(
            OptionalPeerIp(Some(remote_ip)),
            HeaderMap::new(),
            State(remote_srv.state.clone()),
            Json(AuthManageBody {
                token: Some(tok.to_string()),
            }),
        )
    };
    assert_eq!(
        call_remote_auth("wrong").await.unwrap_err().0.status,
        StatusCode::UNAUTHORIZED.as_u16()
    );
    let ok_auth = call_remote_auth("s3cr3t").await.unwrap();
    assert_eq!(ok_auth.status(), StatusCode::OK);
    let auth_cookie = ok_auth
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap();
    for attr in ["dambo_admin=", "Path=/api/v1/", "HttpOnly"] {
        assert!(auth_cookie.contains(attr));
    }
    remote_srv.shutdown().await;
}

#[tokio::test]
async fn test_sse_disconnects_on_plugin_removal_or_namedomain_change() {
    let srv = TestServer::start_default().await;

    let (mut reader, _) = srv.sse_events("game24", "view", None, None).await;
    assert_eq!(srv.state.plugin_hub.client_count(), 1);

    // Bump game24 major version 1.2.0 -> 2.0.0 => namedomain changes game24@1 -> game24@2
    fs::write(
        srv.state.html_dir.join("game24/plugin.json"),
        r#"{"plugin_id":"game24","version":"2.0.0","name":"24点"}"#,
    )
    .unwrap();
    assert!(srv.state.plugins.rescan());
    reader.wait_closed().await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(srv.state.plugin_hub.client_count(), 0);

    // Reconnect under new namedomain, then delete plugin directory
    let (mut reader2, conn2) = srv.sse_events("game24", "view", None, None).await;
    assert_eq!(conn2["namedomain"], "game24@2");
    fs::remove_dir_all(srv.state.html_dir.join("game24")).unwrap();
    assert!(srv.state.plugins.rescan());
    reader2.wait_closed().await;

    srv.shutdown().await;
}

#[tokio::test]
async fn test_e2e_game24_and_scoreboard_cross_plugin_flow() {
    let srv = TestServer::start_with_config(|html_dir, cfg| {
        cfg.server.security_mode = SecurityMode::Strict;
        write_plugin_raw(
            html_dir,
            "game24",
            Some(include_str!("../../../static/html/game24/plugin.json")),
            false,
        );
        fs::write(
            html_dir.join("game24/plugin.html"),
            include_str!("../../../static/html/game24/plugin.html"),
        )
        .unwrap();
        write_plugin_raw(
            html_dir,
            "scoreboard",
            Some(r#"{"plugin_id":"scoreboard","version":"1.0.0","name":"24点计分板"}"#),
            false,
        );
    })
    .await;
    let (g, sb) = (srv.as_plugin("game24"), srv.as_plugin("scoreboard"));

    // 1. Routing & built-in fallback management page headers + cookie minting
    let redir = srv
        .get("/game24?timeout=60")
        .status(StatusCode::MOVED_PERMANENTLY)
        .await;
    assert_hdr(&redir, "location", "/game24/?timeout=60");
    srv.get("/game24/").ok().await;

    let manage = srv
        .get("/game24/m")
        .header("Sec-Fetch-Dest", "document")
        .ok()
        .await;
    assert_hdr(&manage, "x-frame-options", "SAMEORIGIN");
    assert_hdr(&manage, "content-security-policy", "frame-ancestors 'self'");
    let manage_cookie = extract_cookie_pair(&manage);
    let manage_html = manage.text().await.unwrap();
    assert!(manage_html.contains("dambo-manage-root") && !manage_html.contains("innerHTML"));

    // 2. Real game24 defaults merge, range validation, and reset
    let meta = g.get_json("/api/v1/plugins/@self").await;
    assert_match(
        &meta,
        json!({
            "namedomain": "game24@1",
            "config": {
                "timeout": { "value": 300, "is_overridden": false },
                "settle_time": { "value": 3.5 }
            }
        }),
    );

    let timeout_key = "/api/v1/data/persist/@self/ns/config/keys/timeout";
    g.put_ok(timeout_key, &json!({ "value": 120 })).await;
    g.put_err(
        timeout_key,
        &json!({ "value": 99999 }),
        StatusCode::BAD_REQUEST,
        "OUT_OF_RANGE",
    )
    .await;
    g.del_ok(timeout_key).await;
    assert_match(
        &g.get_json("/api/v1/plugins/@self").await["config"]["timeout"],
        json!({ "value": 300, "is_overridden": false }),
    );

    // 3. game24 publishes public topic `round`; scoreboard subscribes via SSE without ACL
    let pub_init = json!({
        "public": true, "description": "扑克24点回合状态与结算播报",
        "payload": { "event": "start", "round": 1 }
    });
    g.post_ok("/api/v1/topics/round", &pub_init).await;
    let topic_q = json!([{ "owner": "game24", "topic": "round" }]);
    let (mut reader, conn) = srv
        .sse_events("scoreboard", "view", None, Some(topic_q))
        .await;
    let sb_cid = conn["client_id"].as_str().unwrap().to_string();
    assert_eq!(conn["accepted"]["topics"].as_array().unwrap().len(), 1);

    let solved = json!({ "payload": { "event": "solved", "winner": "玩家A", "expr": "4×6" } });
    g.post_ok("/api/v1/topics/round", &solved).await;
    assert_eq!(
        reader.expect_event("topic.message").await["payload"]["winner"],
        "玩家A"
    );

    // 4. Cross-plugin memory:scores ACL request -> /game24/m approval -> live watch -> revoke prune
    let score_self = "/api/v1/data/memory/@self/ns/scores/keys/uid_42";
    let score_cross = "/api/v1/data/memory/game24/ns/scores/keys/uid_42";
    let g_mgr = srv.as_manage("game24", &manage_cookie, "/game24/m");

    g.put_ok(
        score_self,
        &json!({ "value": { "uname": "玩家A", "score": 1 } }),
    )
    .await;
    sb.get(score_cross).status(StatusCode::FORBIDDEN).await;

    let acl_req = json!({
        "target": "game24", "resource": "memory:scores", "level": "read", "reason": "展示玩家得分榜"
    });
    sb.post_ok("/api/v1/acl/requests", &acl_req).await;
    reader.expect_acl("requested").await;

    let grant = json!({ "resource": "memory:scores", "level": "read" });
    g_mgr
        .put_ok("/api/v1/acl/grants/scoreboard@1", &grant)
        .await;
    reader.expect_acl("granted").await;
    assert_eq!(sb.get_json(score_cross).await["value"]["score"], 1);

    let sub = json!({
        "watches": [{ "store": "memory", "owner": "game24", "namespace": "scores" }], "topics": []
    });
    sb.put_ok(&format!("/api/v1/events/{sb_cid}/subscriptions"), &sub)
        .await;
    g.put_ok(
        score_self,
        &json!({ "value": { "uname": "玩家A", "score": 2 } }),
    )
    .await;
    assert_eq!(
        reader.expect_event("data.changed").await["values"]["uid_42"]["score"],
        2
    );

    g_mgr
        .del_ok("/api/v1/acl/grants/scoreboard@1?resource=memory%3Ascores")
        .await;
    reader.expect_acl("revoked").await;
    g.put_ok(
        score_self,
        &json!({ "value": { "uname": "玩家A", "score": 3 } }),
    )
    .await;
    reader.assert_closed_or_idle(120).await;

    srv.shutdown().await;
}

#[test]
fn test_admin_session_store_capacity_and_ttl() {
    let store =
        AdminSessionStore::with_limits(3, Duration::from_millis(60), 5, Duration::from_secs(60));
    let (t1, t2, t3) = (store.mint(), store.mint(), store.mint());
    assert!(store.is_valid(&t1) && store.is_valid(&t2) && store.is_valid(&t3));

    // 4th mint evicts oldest (t1); wait past 60ms TTL -> remaining expire
    let t4 = store.mint();
    assert!(
        !store.is_valid(&t1) && store.is_valid(&t2) && store.is_valid(&t3) && store.is_valid(&t4)
    );
    std::thread::sleep(Duration::from_millis(75));
    assert!(!store.is_valid(&t2) && !store.is_valid(&t3) && !store.is_valid(&t4));
}

#[tokio::test]
async fn test_auth_manage_rate_limit_mset_cap_and_topic_payload_cap() {
    let srv = TestServer::start_with_config(|html_dir, cfg| {
        write_plugin_raw(html_dir, "game24", None, false);
        cfg.server.host = "0.0.0.0".to_string();
        cfg.server.security_mode = SecurityMode::Strict;
        cfg.server.admin_token = Some("s3cr3t".to_string());
        cfg.server.allowed_hosts = vec!["dambo.local".to_string()];
    })
    .await;
    let g = srv.as_plugin("game24");

    // mset exceeding max_mset_entries (256) fails with 400; topic payload exceeding MAX_VALUE_BYTES fails with 413
    let big_map: serde_json::Map<String, Value> = (0..=WebConfig::default().max_mset_entries)
        .map(|i| (format!("k{i}"), json!({ "value": i })))
        .collect();
    g.post("/api/v1/data/memory/@self/ns/bulk/mset")
        .json(&json!({ "entries": big_map }))
        .status(StatusCode::BAD_REQUEST)
        .await;
    let giant = json!({
        "public": true,
        "payload": { "blob": "x".repeat(pekv_web::schema::MAX_VALUE_BYTES + 128) }
    });
    g.post("/api/v1/topics/huge")
        .json(&giant)
        .status(StatusCode::PAYLOAD_TOO_LARGE)
        .await;

    let call_auth = |ip: [u8; 4], token: &str| {
        let state = srv.state.clone();
        let tok = token.to_string();
        async move {
            auth_manage(
                OptionalPeerIp(Some(IpAddr::V4(ip.into()))),
                HeaderMap::new(),
                State(state),
                Json(AuthManageBody { token: Some(tok) }),
            )
            .await
        }
    };

    // 5 failed attempts -> 401; 6th from same IP -> 429 + Retry-After; different IP succeeds
    for _ in 0..AUTH_MAX_FAILURES {
        let err = call_auth([192, 168, 1, 50], "wrong").await.unwrap_err();
        assert_eq!(err.0.status, StatusCode::UNAUTHORIZED.as_u16());
    }
    let blocked = call_auth([192, 168, 1, 50], "s3cr3t").await.unwrap();
    assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(blocked.headers().contains_key(header::RETRY_AFTER));
    assert_eq!(
        call_auth([192, 168, 1, 51], "s3cr3t")
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );

    srv.shutdown().await;
}

#[tokio::test]
async fn test_open_mode_cors_iframe_private_manage_and_acl_auto_grant() {
    let srv = TestServer::start_with_config(|html_dir, cfg| {
        cfg.server.host = "0.0.0.0".to_string();
        cfg.server.security_mode = SecurityMode::Open;
        cfg.server.admin_token = Some("s3cr3t".to_string());
        cfg.server.allow_remote_manage = false;
        write_plugin_raw(html_dir, "owner", None, false);
        write_plugin_raw(html_dir, "caller", None, false);
    })
    .await;
    let (owner, caller) = (srv.as_plugin("owner"), srv.as_plugin("caller"));

    // Seed data + verify CORS headers, OPTIONS preflight, and Host bypass
    let seed = owner
        .put("/api/v1/data/memory/@self/ns/state/keys/score")
        .header("Origin", "http://127.0.0.1:5173")
        .json(&json!({ "value": 42 }))
        .ok()
        .await;
    assert_hdr(
        &seed,
        "access-control-allow-origin",
        "http://127.0.0.1:5173",
    );
    assert_hdr(&seed, "access-control-allow-credentials", "true");
    owner
        .put_ok(
            "/api/v1/data/memory/@self/ns/profile/keys/bio",
            &json!({ "value": "hello" }),
        )
        .await;

    let preflight = srv
        .req(Method::OPTIONS, "/api/v1/plugins")
        .header("Origin", "http://example.dev:5173")
        .status(StatusCode::NO_CONTENT)
        .await;
    assert_hdr(
        &preflight,
        "access-control-allow-origin",
        "http://example.dev:5173",
    );
    let host_bypass = srv
        .get("/api/v1/plugins")
        .header("Host", "custom-dev.invalid:3838")
        .ok()
        .await;
    assert_hdr(&host_bypass, "access-control-allow-origin", "*");

    // Management fallback allows iframe embedding in Open mode
    let manage_res = srv
        .get("/owner/m")
        .header("Sec-Fetch-Dest", "iframe")
        .ok()
        .await;
    assert!(!manage_res.headers().contains_key("x-frame-options"));
    assert!(!manage_res.headers().contains_key("content-security-policy"));
    assert!(
        header_str(&manage_res, "set-cookie")
            .unwrap_or("")
            .contains("SameSite=Lax")
    );
    let cookie = extract_cookie_pair(&manage_res);

    // Private LAN IP skips admin_token; Public IP still enforces remote-manage gate
    let private_ip = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 50));
    let public_ip = IpAddr::V4(Ipv4Addr::new(203, 0, 113, 10));
    let mut iframe_hdrs = HeaderMap::new();
    iframe_hdrs.insert("sec-fetch-dest", HeaderValue::from_static("iframe"));
    let srv_cfg = &srv.state.config.server;
    let sessions = &srv.state.admin_sessions;
    let priv_cookie =
        authorize_and_maybe_mint_manage_cookie(&iframe_hdrs, Some(private_ip), srv_cfg, sessions)
            .unwrap()
            .expect("private IP should auto-mint cookie in Open mode");
    assert!(priv_cookie.to_str().unwrap().contains("SameSite=Lax"));
    assert!(
        authorize_and_maybe_mint_manage_cookie(&iframe_hdrs, Some(public_ip), srv_cfg, sessions)
            .unwrap()
            .is_none()
    );

    let priv_auth = auth_manage(
        OptionalPeerIp(Some(private_ip)),
        HeaderMap::new(),
        State(srv.state.clone()),
        Json(AuthManageBody { token: None }),
    )
    .await
    .unwrap();
    assert_eq!(priv_auth.status(), StatusCode::OK);

    let resolver = PluginTenantResolver::new(Arc::clone(&srv.state.plugins));
    let sec_cfg = dambo_security_config(srv_cfg);
    let mut caller_hdr = HeaderMap::new();
    caller_hdr.insert("x-dambo-plugin", HeaderValue::from_static("owner"));
    for (ip, expect_ok) in [(private_ip, true), (public_ip, false)] {
        let res = require_manage_session(
            &caller_hdr,
            Some(ip),
            &sec_cfg,
            sessions,
            ADMIN_COOKIE_NAME,
            &resolver,
            "owner",
        );
        assert_eq!(res.is_ok(), expect_ok);
    }

    let (_owner_reader, _) = srv.sse_events("owner", "manage", None, None).await;

    // Cross-plugin Read, Write, SSE Watch, and private Topic Subscribe are NEVER auto-granted
    let bio_path = "/api/v1/data/memory/owner/ns/profile/keys/bio";
    caller
        .get(bio_path)
        .expect_err(StatusCode::FORBIDDEN, "ACL_DENIED")
        .await;

    let w = json!([{ "store": "memory", "owner": "owner", "namespace": "state" }]);
    let t = json!([{ "owner": "owner", "topic": "updates" }]);
    let (_caller_reader, c_data) = srv.sse_events("caller", "view", Some(w), Some(t)).await;
    assert!(c_data["accepted"]["watches"].as_array().unwrap().is_empty());
    assert!(c_data["accepted"]["topics"].as_array().unwrap().is_empty());
    assert_eq!(c_data["rejected"].as_array().unwrap().len(), 2);

    caller
        .put_err(
            "/api/v1/data/memory/owner/ns/state/keys/hack",
            &json!({ "value": 999 }),
            StatusCode::FORBIDDEN,
            "ACL_DENIED",
        )
        .await;

    // Explicitly approving `memory:profile` read unlocks access; revoking blocks immediately
    let set_acl = |lvl: &str| {
        owner
            .put("/api/v1/acl/grants/caller")
            .cookie(&cookie)
            .json(&json!({ "resource": "memory:profile", "level": lvl }))
            .ok_json()
    };
    assert_eq!(set_acl("read").await["status"], "granted");
    assert_eq!(caller.get_json(bio_path).await["value"], "hello");
    assert_eq!(set_acl("none").await["status"], "denied");
    caller.get(bio_path).status(StatusCode::FORBIDDEN).await;

    srv.shutdown().await;
}

#[tokio::test]
async fn test_strict_mode_rejects_auto_granted_records() {
    let temp_dir = TempDirGuard::new("strict_auto");
    let db_path = temp_dir.join("plugins.redb");
    let empty_defaults = Arc::new(BTreeMap::new());
    let target = NamespaceRef::new(StoreKind::Persist, "owner@1", "state");

    // Simulate a legacy redb database containing an AutoGranted record created by older Dambo versions
    {
        let eng = Arc::new(pekv::PekvEngine::open_redb(&db_path, SecurityMode::Open).unwrap());
        let store = pekv_web::WebStateStore::new(eng, crate::db::dambo_store_config()).unwrap();
        let input = WriteEntryInput {
            value: json!("v1"),
            data_type: None,
            meta: None,
        };
        store
            .put_entry_cached("owner@1", target, "k1", input, &empty_defaults)
            .await
            .unwrap();
        let EntryWithAcl {
            entry,
            auto_granted,
            ..
        } = store
            .get_entry_cached_with_acl("caller@1", target, "k1", &empty_defaults)
            .await
            .unwrap();
        assert_eq!(entry.value, json!("v1"));
        assert_eq!(auto_granted.unwrap().status, AclStatus::AutoGranted);
    }

    let strict_store = crate::db::open_plugin_store_at(&db_path).unwrap();
    let chk = strict_store
        .check_effective_acl("caller@1", "owner@1", "persist:state")
        .unwrap();
    assert_eq!(chk.effective_level, "none");
    let err = strict_store
        .get_entry_cached("caller@1", target, "k1", &empty_defaults)
        .await
        .unwrap_err();
    assert_eq!(err.code, "ACL_DENIED");

    // Admin explicitly promoting AutoGranted -> Granted restores access under Strict
    let promoted = strict_store
        .set_acl_grant("owner@1", "caller@1", "persist:state", AclLevel::Read, None)
        .await
        .unwrap();
    assert_eq!(promoted.status, AclStatus::Granted);
    let ok = strict_store
        .get_entry_cached("caller@1", target, "k1", &empty_defaults)
        .await
        .unwrap();
    assert_eq!(ok.value, json!("v1"));
}

#[tokio::test]
async fn test_system_lan_urls_endpoint_open_and_strict() {
    let start_lan = |host: &'static str, mode: SecurityMode, token: Option<&'static str>| {
        TestServer::start_with_config(move |html_dir, cfg| {
            cfg.server.host = host.to_string();
            cfg.server.port = 3838;
            cfg.server.security_mode = mode;
            cfg.server.admin_token = token.map(str::to_string);
            write_plugin_raw(html_dir, "game24", None, false);
        })
    };

    let open_srv = start_lan("192.168.50.10", SecurityMode::Open, Some("sec#tok")).await;
    let res = open_srv
        .get_json("/api/v1/system/lan-urls?path=/game24/m")
        .await;
    assert_match(
        &res,
        json!({ "local_only": false, "security_mode": "open", "path": "/game24/m" }),
    );
    assert_eq!(res["urls"][0]["url"], "http://192.168.50.10:3838/game24/m");
    assert!(res["urls"][0]["qr_svg"].as_str().unwrap().contains("<svg"));
    open_srv.shutdown().await;

    let strict_srv = start_lan("192.168.50.10", SecurityMode::Strict, Some("sec#tok")).await;

    let loop_ip = Some(IpAddr::V4(Ipv4Addr::LOCALHOST));
    let remote_ip = Some(IpAddr::V4(Ipv4Addr::new(192, 168, 50, 99)));
    let tok = strict_srv.state.admin_sessions.mint();
    let mut cookie_hdr = HeaderMap::new();
    cookie_hdr.insert(
        header::COOKIE,
        HeaderValue::from_str(&format!("dambo_admin={tok}")).unwrap(),
    );

    for (path, ip, hdrs, expected_url) in [
        (
            None,
            loop_ip,
            HeaderMap::new(),
            "http://192.168.50.10:3838/#t=sec%23tok",
        ),
        (
            None,
            remote_ip,
            HeaderMap::new(),
            "http://192.168.50.10:3838/",
        ),
        (
            Some("/list/".to_string()),
            remote_ip,
            cookie_hdr,
            "http://192.168.50.10:3838/list/#t=sec%23tok",
        ),
    ] {
        let resp = get_system_lan_urls(
            Query(LanUrlsQuery { path }),
            OptionalPeerIp(ip),
            hdrs,
            State(strict_srv.state.clone()),
        )
        .await;
        assert_eq!(response_json(resp).await["urls"][0]["url"], expected_url);
    }
    strict_srv.shutdown().await;

    let local_srv = start_lan("127.0.0.1", SecurityMode::Strict, None).await;
    let local_json = local_srv.get_json("/api/v1/system/lan-urls").await;
    assert_eq!(local_json["local_only"], true);
    assert!(local_json["urls"].as_array().unwrap().is_empty());
    assert!(
        local_json["local_url"]
            .as_str()
            .unwrap()
            .starts_with("http://127.0.0.1:")
    );
    local_srv.shutdown().await;
}

#[tokio::test]
async fn test_system_status_global_acl_admin_guard_and_admin_sse() {
    let srv = TestServer::start_with_config(|html_dir, cfg| {
        cfg.server.host = "192.168.50.10".to_string();
        cfg.server.port = 3838;
        cfg.server.security_mode = SecurityMode::Strict;
        cfg.server.admin_token = Some("adm-secret".to_string());
        for name in ["game24", "scoreboard", "admin"] {
            write_plugin_raw(html_dir, name, None, false);
        }
    })
    .await;

    // 1. Plugin catalog excludes reserved "admin" directory
    let plugins_json = srv.get_json("/api/v1/plugins").await;
    let plugins_arr = plugins_json["plugins"].as_array().unwrap();
    assert_eq!(plugins_arr.len(), 2);
    assert!(plugins_arr.iter().all(|p| p["plugin_id"] != "admin"));

    // 2. Public system status & LAN URLs with /admin path
    assert_match(
        &srv.get_json("/api/v1/system/status").await,
        json!({
            "security_mode": "strict", "plugin_count": 2,
            "room_state": { "connected": false },
            "recording": { "enabled": true, "active": false },
            "auth": { "is_login": false }
        }),
    );
    let lan = srv.get_json("/api/v1/system/lan-urls?path=%2Fadmin").await;
    assert_eq!(
        lan["urls"][0]["url"],
        "http://192.168.50.10:3838/admin#t=adm-secret"
    );

    // 3. Unauthenticated admin endpoints are rejected (401)
    assert_unauth(
        &srv,
        &[
            (Method::GET, "/api/v1/acl", None),
            (Method::GET, "/api/v1/events?mode=admin", None),
            (Method::PUT, "/api/v1/admin/acl", Some(json!({ "owner": "scoreboard", "requester": "game24", "resource": "persist:scores", "level": "write" }))),
            (Method::PUT, "/api/v1/admin/data/persist/scoreboard/ns/scores/keys/top", Some(json!({ "value": 42 }))),
            (Method::POST, "/api/v1/admin/topics/game24/ping", Some(json!({ "payload": { "hello": 1 } }))),
            (Method::POST, "/api/v1/system/danmaku", Some(json!({ "msg": "hi" }))),
        ],
    )
    .await;

    // 4-5. Unlock admin cookie, verify bad Referer rejected, connect global admin SSE
    let cookie = srv.auth_admin("adm-secret").await;
    let adm = srv.as_admin(&cookie, "/admin");
    srv.get("/api/v1/acl")
        .cookie(&cookie)
        .referer("/game24/")
        .status(StatusCode::UNAUTHORIZED)
        .await;
    let (mut admin_sse, _) = adm.get("/api/v1/events?mode=admin").sse().await;

    // 6. Cross-plugin pending ACL request -> global ACL query -> AdminGuard approve, revoke & delete
    let req_body = json!({
        "target": "scoreboard", "resource": "persist:scores", "level": "write", "reason": "update score"
    });
    srv.as_plugin("game24")
        .post("/api/v1/acl/requests")
        .origin_self()
        .json(&req_body)
        .ok()
        .await;
    assert_eq!(
        admin_sse.expect_event("acl.changed").await["status"],
        "pending"
    );

    let acl_list = adm.get_json("/api/v1/acl").await;
    assert_eq!(acl_list["security_mode"], "strict");
    assert!(acl_list["records"].as_array().unwrap().iter().any(|r| {
        r["owner"] == "scoreboard@0"
            && r["requester"] == "game24@0"
            && r["resource"] == "persist:scores"
            && r["status"] == "pending"
    }));

    for (level, note, expected_status) in [
        ("write", "approved by admin", "granted"),
        ("none", "revoked by admin", "denied"),
    ] {
        let body = json!({
            "owner": "scoreboard", "requester": "game24", "resource": "persist:scores",
            "level": level, "note": note
        });
        adm.put_ok("/api/v1/admin/acl", &body).await;
        assert_eq!(
            admin_sse.expect_event("acl.changed").await["status"],
            expected_status
        );
    }
    adm.del_ok("/api/v1/admin/acl?owner=scoreboard&requester=game24&resource=persist%3Ascores")
        .await;
    admin_sse.expect_event("acl.changed").await;

    // 7. Admin data CRUD + SSE data.changed
    let kv_key = "/api/v1/admin/data/persist/scoreboard/ns/scores/keys/top";
    adm.put_ok(
        kv_key,
        &json!({ "value": { "score": 99 }, "type": "struct" }),
    )
    .await;
    assert_match(
        &admin_sse.expect_event("data.changed").await,
        json!({ "owner": "scoreboard@0", "namespace": "scores" }),
    );

    let ns_list = adm
        .get_json("/api/v1/admin/data/persist/scoreboard/namespaces")
        .await;
    assert!(
        ns_list["namespaces"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "scores")
    );
    let entries = adm
        .get_json("/api/v1/admin/data/persist/scoreboard/ns/scores")
        .await;
    assert_eq!(entries["entries"]["top"]["value"]["score"], 99);
    assert_eq!(adm.del_json(kv_key).await["deleted"], true);
    admin_sse.expect_event("data.changed").await;

    // 8-9. Admin topic test publish, danmaku guard check, and plugins.changed SSE
    let pub_body = json!({ "payload": { "test": true }, "public": true });
    let pub_json = adm
        .post_json("/api/v1/admin/topics/game24/ping", &pub_body)
        .await;
    assert_match(
        &pub_json,
        json!({ "delivered": 0, "topic": { "name": "ping" } }),
    );
    let dm = adm
        .post("/api/v1/system/danmaku")
        .json(&json!({ "msg": "hello" }))
        .send()
        .await;
    assert_ne!(dm.status(), StatusCode::UNAUTHORIZED);

    publish_plugins_changed(&srv.state.plugin_hub);
    admin_sse.expect_event("plugins.changed").await;

    srv.shutdown().await;
}

#[tokio::test]
async fn test_system_controls_require_admin_and_update_runtime_state() {
    use crate::auth::{AuthManager, SessionData};
    use crate::collector::CollectorManager;
    use crate::recorder::Recorder;

    let srv = TestServer::start_with(
        |html_dir, cfg| {
            cfg.server.host = "0.0.0.0".to_string();
            cfg.server.security_mode = SecurityMode::Strict;
            cfg.server.admin_token = Some("sys-secret".to_string());
            cfg.record.enabled = true;
            cfg.record.record_raw = false;
            write_plugin_raw(html_dir, "default", None, false);
        },
        |state, db, temp_dir, _| {
            state
                .state_store
                .as_ref()
                .unwrap()
                .record_room_visit(12345, "主播甲", "测试标题")
                .unwrap();
            let auth = Arc::new(AuthManager::from_db(db.clone(), None));
            auth.save_session(
                SessionData {
                    sessdata: "sess".to_string(),
                    bili_jct: "jct".to_string(),
                    dede_user_id: "9999".to_string(),
                    uname: "TestUser".to_string(),
                    face: String::new(),
                },
                "TestUser".to_string(),
                String::new(),
            )
            .unwrap();
            state.auth = Some(auth);
            state.collector = Some(Arc::new(CollectorManager::with_cancel(
                state.cancel.child_token(),
            )));
            state.event_engine = Some(Arc::new(EventEngine::new(&EventConfig::default())));
            state.recorder = Some(Arc::new(Recorder::new(
                state.config.record.enabled,
                state.config.record.record_raw,
                temp_dir.join("records"),
                state.config.record.filename_pattern.clone(),
            )));
            state.scene_store = None;
        },
    )
    .await;

    // 1. Strict unauthenticated requests must all fail with 401
    assert_unauth(
        &srv,
        &[
            (Method::GET, "/api/v1/system/room/options", None),
            (
                Method::POST,
                "/api/v1/system/room/connect",
                Some(json!({ "target": "12345" })),
            ),
            (Method::POST, "/api/v1/system/room/disconnect", None),
            (Method::DELETE, "/api/v1/system/room/history/12345", None),
            (
                Method::PUT,
                "/api/v1/system/record-raw",
                Some(json!({ "enabled": true })),
            ),
            (Method::POST, "/api/v1/system/auth/qr", None),
            (
                Method::POST,
                "/api/v1/system/auth/qr/poll",
                Some(json!({ "qrcode_key": "k" })),
            ),
            (Method::POST, "/api/v1/system/auth/logout", None),
        ],
    )
    .await;

    // 2-5. Unlock admin cookie -> toggle record_raw -> history delete & room connect/disconnect -> logout
    let cookie = srv.auth_admin("sys-secret").await;
    let adm = srv.as_admin(&cookie, "/");
    let state_store = srv.state.state_store.as_ref().unwrap();
    let recorder = srv.state.recorder.as_ref().unwrap();
    let auth = srv.state.auth.as_ref().unwrap();

    let rec = adm
        .put_json("/api/v1/system/record-raw", &json!({ "enabled": true }))
        .await;
    assert_eq!(rec["record_raw"], true);
    assert!(recorder.is_record_raw_enabled());
    assert_eq!(state_store.record_raw(), Some(true));

    let del = adm.del_json("/api/v1/system/room/history/12345").await;
    assert_eq!(del["history_rooms"].as_array().unwrap().len(), 0);
    let conn_body = json!({ "target": "https://live.bilibili.com/21452505?from=test" });
    assert_eq!(
        adm.post_json("/api/v1/system/room/connect", &conn_body)
            .await["room_id"],
        21452505
    );
    assert_eq!(state_store.current_room_id(), Some(21452505));

    adm.post("/api/v1/system/room/disconnect").ok().await;
    assert_eq!(state_store.current_room_id(), None);
    assert_eq!(srv.state.hub.room_state().room_id, 0);

    adm.post("/api/v1/system/auth/logout").ok().await;
    assert!(!auth.current_state().is_login);

    srv.shutdown().await;
}

#[tokio::test]
async fn test_scenes_crud_sparse_inheritance_cascade_delete_and_routes() {
    let srv = TestServer::start_with_config(|html_dir, cfg| {
        cfg.server.host = "127.0.0.1".to_string();
        cfg.server.security_mode = SecurityMode::Strict;
        write_plugin_raw(
            html_dir,
            "hud",
            Some(
                r#"{"plugin_id":"hud","version":"1.0.0","name":"HUD","defaults":{
                    "theme":{"type":"string","value":"dark"},
                    "font_size":{"type":"number","value":16},
                    "badge":{"type":"bool","value":true}
                }}"#,
            ),
            false,
        );
    })
    .await;

    // 1. Root `/` serves admin console & mints loopback cookie; `/admin/scene*` redirects; 404s mint no cookie
    let admin_root = srv.get("/").header("Sec-Fetch-Dest", "document").ok().await;
    let cookie = extract_cookie_pair(&admin_root);
    let admin_html = admin_root.text().await.unwrap();
    assert!(admin_html.contains("id=\"dambo-admin-root\"") && admin_html.contains("/canvas/m"));

    for (path, expected_loc) in [
        ("/admin/scene", "/canvas/m"),
        ("/admin/scene/", "/canvas/m"),
        ("/admin/scene/new", "/canvas/m?action=new"),
        ("/admin/scene/chat", "/canvas/m?scene=chat"),
        ("/admin/scene/1", "/canvas/m?scene=chat"),
        ("/admin/scene/CHAT/", "/canvas/m?scene=chat"),
    ] {
        let res = srv
            .get(path)
            .header("Sec-Fetch-Dest", "document")
            .status(StatusCode::FOUND)
            .await;
        assert_hdr(&res, "location", expected_loc);
    }
    for forbidden in [
        "/admin/scene/0",
        "/admin/scene/0/",
        "/admin/scene/general",
        "/admin/scene/general/",
        "/admin/scene/notascene",
    ] {
        let res = srv.get(forbidden).status(StatusCode::NOT_FOUND).await;
        assert!(res.headers().get(header::SET_COOKIE).is_none());
    }
    srv.get("/admin/plugins")
        .header("Sec-Fetch-Dest", "document")
        .ok()
        .await;

    let adm = srv.as_admin(&cookie, "/admin/scene/");
    let adm_new = srv.as_admin(&cookie, "/admin/scene/new");
    let hud = srv.as_manage("hud", &cookie, "/hud/m");
    let hud_ro = srv.as_plugin("hud");

    // 2. Initial GET /api/v1/scenes lists ONLY real business scenes (#1 chat .. #4 watch)
    assert_match(
        &srv.get_json("/api/v1/scenes").await,
        json!({
            "active_scene": 0, "active_scene_slug": null,
            "scenes": [
                { "id": 1, "preset_key": "chat", "slug": "chat", "url_key": "chat", "plugin_count": 0 },
                { "id": 2, "preset_key": "game", "slug": "game" },
                { "id": 3, "preset_key": "singing", "slug": "singing" },
                { "id": 4, "preset_key": "watch", "slug": "watch" }
            ]
        }),
    );

    // 3. Create custom Scene #5, duplicate slug conflict, virtual default scene 404, edit preset #1
    let c5 = adm_new
        .post("/api/v1/scenes")
        .json(&json!({}))
        .expect_json(StatusCode::CREATED)
        .await;
    assert_match(&c5["scene"], json!({ "id": 5, "name": "场景 5" }));
    adm_new
        .post("/api/v1/scenes")
        .json(&json!({ "name": "Dup", "slug": "CHAT" }))
        .expect_err(StatusCode::CONFLICT, "SLUG_CONFLICT")
        .await;

    for ref_key in ["0", "general"] {
        let p = format!("/api/v1/scenes/{ref_key}");
        adm.put(&p)
            .json(&json!({ "name": "hack" }))
            .status(StatusCode::NOT_FOUND)
            .await;
        adm.delete(&p).status(StatusCode::NOT_FOUND).await;
    }

    let edit_body = json!({ "name": "游戏主场景", "description": "Updated FPS" });
    let edited_1 = adm.put_json("/api/v1/scenes/chat", &edit_body).await;
    assert_match(
        &edited_1["scene"],
        json!({ "name": "游戏主场景", "description": "Updated FPS", "slug": "chat" }),
    );
    assert!(edited_1["scene"].get("preset_key").is_none());

    // 4. Switch active_scene using English slug (`CHAT`) and verify invalid ref returns 404
    adm.put("/api/v1/system/active-scene")
        .json(&json!({ "scene_id": 99 }))
        .status(StatusCode::NOT_FOUND)
        .await;
    let active = adm
        .put_json("/api/v1/system/active-scene", &json!({ "scene": "CHAT" }))
        .await;
    assert_match(
        &active,
        json!({ "active_scene": 1, "active_scene_slug": "chat" }),
    );

    let cfg_topic = json!([{ "owner": "@self", "topic": crate::scene::SCENE_CONFIG_WATCH_TOPIC }]);
    let (mut sse_reader, _) = srv.sse_events("hud", "view", None, Some(cfg_topic)).await;

    // 5. Key-level sparse inheritance: write `theme` to scene 0, `font_size` to scene 1
    hud.put_ok(
        "/api/v1/plugins/@self/config",
        &json!({ "entries": { "theme": { "value": "ocean" } } }),
    )
    .await;
    hud.put_ok(
        "/api/v1/plugins/@self/config?scene=1",
        &json!({ "entries": { "font_size": { "value": 24 } } }),
    )
    .await;

    assert_match(
        &sse_reader.expect_event("topic.message").await,
        json!({
            "topic": crate::scene::SCENE_CONFIG_WATCH_TOPIC,
            "payload": { "scene": 1, "op": "mset", "keys": ["font_size"] }
        }),
    );

    // Inspect Scene #1 merged config (readable via BOTH `?scene=CHAT` and `?scene=1`)
    assert_match(
        &hud_ro.get_json("/api/v1/plugins/@self?scene=CHAT").await,
        json!({
            "scene": 1, "scene_slug": "chat",
            "route": "/hud/?scene=chat", "manage_route": "/hud/m?scene=chat",
            "config": {
                "theme": { "value": "ocean", "is_overridden": false, "source": "general_scene" },
                "font_size": { "value": 24, "is_overridden": true, "source": "scene_override" },
                "badge": { "value": true, "is_overridden": false, "source": "plugin_default" }
            }
        }),
    );
    assert_match(
        &hud_ro.get_json("/api/v1/plugins/@self?scene=1").await,
        json!({ "scene": 1, "route": "/hud/?scene=chat" }),
    );
    assert_match(
        &hud_ro.get_json("/api/v1/plugins/@self").await,
        json!({
            "scene": 0, "route": "/hud/",
            "config": {
                "theme": { "value": "ocean", "is_overridden": true },
                "font_size": { "value": 16, "is_overridden": false }
            }
        }),
    );

    // 6. GET /api/v1/scenes reports configured plugin usage for Scene #1
    let usage = srv.get_json("/api/v1/scenes").await;
    assert_match(
        find_by(&usage["scenes"], "id", json!(1)),
        json!({
            "plugin_count": 0, "active_plugin_count": 0, "override_count": 1,
            "plugins": [{ "plugin_name": "hud", "override_count": 1 }]
        }),
    );

    // 7. Single-key reset in Scene #1 falls back cleanly to default, then re-override before cascade delete
    hud.del_ok("/api/v1/plugins/@self/config/font_size?scene=1")
        .await;
    assert_match(
        &hud_ro.get_json("/api/v1/plugins/@self?scene=1").await["config"]["font_size"],
        json!({ "value": 16, "is_overridden": false }),
    );
    let re_override =
        json!({ "entries": { "font_size": { "value": 30 }, "theme": { "value": "neon" } } });
    hud.put_ok("/api/v1/plugins/@self/config?scene=1", &re_override)
        .await;

    // 8. Delete active Scene #1 -> cascade deletes overrides, auto-switches active_scene to #2 (game)
    let del_s1 = adm.del_json("/api/v1/scenes/1").await;
    assert_match(
        &del_s1,
        json!({ "deleted_scene_id": 1, "deleted_entries": 2, "active_scene": 2, "active_scene_slug": "game" }),
    );
    assert_eq!(del_s1["affected_namedomains"].as_array().unwrap().len(), 1);

    // Reading deleted Scene #1 falls back to default (scene=0); writing returns 404 SCENE_NOT_FOUND
    assert_match(
        &hud_ro.get_json("/api/v1/plugins/@self?scene=1").await,
        json!({ "scene": 0, "config": { "theme": { "value": "ocean" }, "font_size": { "value": 16 } } }),
    );
    hud.put_err(
        "/api/v1/plugins/@self/config?scene=1",
        &json!({ "entries": { "font_size": { "value": 99 } } }),
        StatusCode::NOT_FOUND,
        "SCENE_NOT_FOUND",
    )
    .await;

    // 9. Creating a new Scene reuses smallest available positive ID (1) with zero stale overrides
    let recreated = adm
        .post("/api/v1/scenes")
        .json(&json!({ "name": "复用场景" }))
        .expect_json(StatusCode::CREATED)
        .await;
    assert_eq!(recreated["scene"]["id"], 1);
    assert_match(
        &hud_ro.get_json("/api/v1/plugins/@self?scene=1").await,
        json!({
            "scene": 1,
            "config": {
                "theme": { "value": "ocean", "is_overridden": false },
                "font_size": { "value": 16, "is_overridden": false }
            }
        }),
    );

    srv.shutdown().await;
}

#[tokio::test]
async fn test_plugin_exports_preregister_override_and_ai_contract_api() {
    let srv = TestServer::start_with_config(|html_dir, cfg| {
        cfg.server.host = "0.0.0.0".to_string();
        cfg.server.security_mode = SecurityMode::Open;
        write_plugin_raw(
            html_dir,
            "provider",
            Some(
                r#"{"plugin_id":"provider","version":"1.0.0","name":"联动提供方",
                    "description":"演示变量写入与公开/受控 Topic",
                    "exports":{
                        "variables":[{"store":"memory","namespace":"cmd","key":"trigger","type":"struct","access":"write","description":"触发一次自定义动画","example":{"action":"firework","duration_ms":2000}}],
                        "topics":[
                            {"name":"public_feed","public":true,"description":"公开事件流","payload_example":{"kind":"ping"}},
                            {"name":"private_ctrl","public":false,"description":"受控私密事件流","payload_example":{"secret":true}}
                        ]
                    }}"#,
            ),
            false,
        );
        write_plugin_raw(
            html_dir,
            "consumer",
            Some(r#"{"plugin_id":"consumer","version":"1.0.0","name":"联动消费方"}"#),
            false,
        );
    })
    .await;

    // 1. Before provider ever runs, GET /api/v1/plugins/provider exposes exports AND pre-registered topics
    let meta = srv.get_json("/api/v1/plugins/provider").await;
    assert_eq!(meta["exports"]["variables"].as_array().unwrap().len(), 1);
    assert_eq!(meta["exports"]["topics"].as_array().unwrap().len(), 2);
    assert_eq!(meta["topics"].as_array().unwrap().len(), 2);
    assert_eq!(
        find_by(&meta["topics"], "name", json!("public_feed"))["public"],
        true
    );
    assert_eq!(
        find_by(&meta["topics"], "name", json!("private_ctrl"))["public"],
        false
    );

    // 2. Consumer subscribes to public_feed immediately, while private_ctrl is rejected even in Open mode
    let sub_topics = json!([
        { "owner": "provider", "topic": "public_feed" },
        { "owner": "provider", "topic": "private_ctrl" }
    ]);
    let (_reader, data) = srv
        .sse_events("consumer", "view", None, Some(sub_topics))
        .await;
    assert_eq!(data["accepted"]["topics"].as_array().unwrap().len(), 1);
    assert_eq!(data["accepted"]["topics"][0]["topic"], "public_feed");
    assert_eq!(data["rejected"].as_array().unwrap().len(), 1);

    // 3-4. Consumer cannot write memory:cmd until approved; runtime toggle persists across topic sync
    srv.as_plugin("consumer")
        .put("/api/v1/data/memory/provider/ns/cmd/keys/trigger")
        .json(&json!({ "value": { "action": "firework" } }))
        .status(StatusCode::FORBIDDEN)
        .await;
    let toggle = json!({ "public": false, "description": "已切换为受控" });
    srv.as_plugin("provider")
        .put_ok("/api/v1/topics/public_feed", &toggle)
        .await;
    crate::plugin::sync_declared_topics_for_plugins(
        &srv.state.plugin_store,
        &srv.state.plugins.list(),
    )
    .await;

    // 5. GET /api/v1/plugins/provider/contract returns live AI-friendly Markdown (JSON + ?format=text)
    let contract_json = srv.get_json("/api/v1/plugins/provider/contract").await;
    assert_eq!(contract_json["plugin_name"], "provider");
    let md = contract_json["contract_markdown"].as_str().unwrap();
    for needle in [
        "联动提供方",
        "`memory:cmd`",
        "Dambo.memory.of(TARGET).set('cmd', 'trigger'",
        "topic:public_feed",
        "topic:private_ctrl",
        "受控订阅 (`public: false`",
    ] {
        assert!(md.contains(needle), "contract missing {needle}");
    }

    let text_res = srv
        .get("/api/v1/plugins/provider/contract?format=text")
        .ok()
        .await;
    assert!(
        header_str(&text_res, "content-type")
            .unwrap_or("")
            .contains("text/markdown")
    );
    assert_eq!(text_res.text().await.unwrap(), md);

    srv.shutdown().await;
}

#[tokio::test]
async fn test_active_instances_cross_client_counting_dedup_and_release() {
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    let srv = TestServer::start_with_config(|html_dir, cfg| {
        cfg.server.host = "127.0.0.1".to_string();
        cfg.server.security_mode = SecurityMode::Open;
        write_plugin_raw(html_dir, "default", None, false);
        write_plugin_raw(html_dir, "scoreboard", None, false);
    })
    .await;

    let ws_base = format!("ws://127.0.0.1:{}", srv.addr.port());
    let connect = |path: &str| {
        let url = format!("{ws_base}{path}");
        async move { tokio_tungstenite::connect_async(url).await.unwrap().0 }
    };

    // 1-2. OBS display client + overlapping reconnect with same instance_id (must NOT double-count)
    let obs_path = "/ws?plugin=default&scene=0&page_kind=display&instance_id=obs-inst-1&obs=1";
    let mut ws_obs_1 = connect(obs_path).await;
    let ws_obs_1_dup = connect(obs_path).await;

    // 3. LiveHime display client via User-Agent (beats obs=1 precedence) on scene 2
    let mut lh_req = format!(
        "{ws_base}/ws?plugin=default&scene=2&page_kind=display&instance_id=lh-inst-1&obs=1"
    )
    .into_client_request()
    .unwrap();
    lh_req.headers_mut().insert(
        header::USER_AGENT,
        HeaderValue::from_static("Mozilla/5.0 LiveHime/4.52.0 Chrome/110.0"),
    );
    let (ws_lh, _) = tokio_tungstenite::connect_async(lh_req).await.unwrap();

    // 4-6. Desktop overlay + WebView (no double-count) + heartbeat WS `/ws/hb` for default & scoreboard
    srv.state
        .instances
        .register_desktop("default", "default", 0);
    let ws_desktop_webview =
        connect("/ws?plugin=default&scene=0&page_kind=display&desktop=1").await;
    let mut ws_default_manage =
        connect("/ws/hb?plugin=default&scene=0&page_kind=manage&instance_id=def-manage-1").await;
    assert_eq!(
        ws_next_json(&mut ws_default_manage).await["type"],
        "connected"
    );
    let mut ws_browser =
        connect("/ws/hb?plugin=scoreboard&scene=1&page_kind=manage&instance_id=sb-manage-1").await;
    assert_eq!(ws_next_json(&mut ws_browser).await["type"], "connected");

    // Allow WS upgrade tasks a brief moment to register
    let wait_total = |expected: u64| {
        let srv = &srv;
        async move {
            let mut st = Value::Null;
            for _ in 0..30 {
                st = srv.get_json("/api/v1/system/status").await;
                if st["active_instances"]["total"].as_u64() == Some(expected) {
                    return st;
                }
                tokio::time::sleep(Duration::from_millis(35)).await;
            }
            st
        }
    };
    let status_json = wait_total(5).await;

    assert!(status_json["uptime_secs"].is_number() && status_json["pending_acl_count"].is_number());
    let ai = &status_json["active_instances"];
    assert_match(
        ai,
        json!({
            "total": 5, "desktop_count": 1, "display_web_count": 2, "manage_count": 2,
            "by_type": { "desktop": 1, "livehime": 1, "obs": 1, "lan": 0, "browser": 2 },
            "display_by_type": { "desktop": 1, "livehime": 1, "obs": 1, "lan": 0, "browser": 0 },
            "manage_by_type": { "browser": 2 }
        }),
    );

    assert_eq!(ai["plugins"].as_array().unwrap().len(), 2);
    let def = find_by(&ai["plugins"], "plugin_name", json!("default"));
    assert_match(
        def,
        json!({
            "total": 4, "desktop_running": true, "display_web_count": 2, "manage_count": 1,
            "by_type": { "desktop": 1, "livehime": 1, "obs": 1, "lan": 0, "browser": 1 },
            "display_by_type": { "desktop": 1, "livehime": 1, "obs": 1, "lan": 0, "browser": 0 },
            "manage_by_type": { "browser": 1 }
        }),
    );

    let breakdown = def["breakdown"].as_array().unwrap();
    assert!(
        breakdown.iter().any(|b| b["scene"] == 2
            && b["page_kind"] == "display"
            && b["client_type"] == "livehime")
    );
    assert!(
        breakdown.iter().any(|b| b["scene"] == 0
            && b["page_kind"] == "manage"
            && b["client_type"] == "browser")
    );

    assert_match(
        find_by(&ai["plugins"], "plugin_name", json!("scoreboard")),
        json!({ "total": 1, "desktop_running": false, "display_web_count": 0, "manage_count": 1 }),
    );

    // Close first overlapping OBS socket -> count must STAY 5 because ws_obs_1_dup is still open
    let _ = ws_obs_1.close(None).await;
    drop(ws_obs_1);
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert_match(
        &srv.get_json("/api/v1/system/status").await["active_instances"],
        json!({ "total": 5, "display_web_count": 2, "by_type": { "obs": 1 } }),
    );

    // Close remaining connections and unregister desktop -> total MUST drop cleanly back to 0
    for mut ws in [
        ws_obs_1_dup,
        ws_lh,
        ws_desktop_webview,
        ws_default_manage,
        ws_browser,
    ] {
        let _ = ws.close(None).await;
    }
    srv.state.instances.unregister_desktop("default");

    let final_st = wait_total(0).await;
    assert_eq!(
        final_st["active_instances"]["total"], 0,
        "all active instances must release to 0 on disconnect"
    );

    srv.shutdown().await;
}

#[tokio::test]
async fn test_canvas_scene_layout_hot_update_and_active_scene_sse() {
    let repo_scene_json = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../static/html/canvas/plugin.json"),
    )
    .unwrap();

    let srv = TestServer::start_with_config(move |html_dir, cfg| {
        cfg.server.host = "127.0.0.1".to_string();
        cfg.server.security_mode = SecurityMode::Open;
        write_plugin_raw(html_dir, "canvas", Some(&repo_scene_json), false);
        for name in ["transparent-danmu", "scoreboard", "list"] {
            write_plugin_raw(html_dir, name, None, false);
        }
    })
    .await;

    // 1. Connect `/ws/hb` WebSocket -> receives initial `connected` with `active_scene: 0`
    let ws_base = format!("ws://127.0.0.1:{}", srv.addr.port());
    let c_url =
        format!("{ws_base}/ws/hb?plugin=canvas&scene=0&page_kind=display&instance_id=canvas-ws-1");
    let (mut ws_pres, _) = tokio_tungstenite::connect_async(c_url).await.unwrap();
    assert_match(
        &ws_next_json(&mut ws_pres).await,
        json!({ "type": "connected", "active_scene": 0 }),
    );
    assert_match(
        &srv.get_json("/api/v1/active-plugins").await,
        json!({ "active_scene": 0, "active_scene_plugin_count": 0 }),
    );

    // 2-3. Subscribe SSE to self-topics -> switch active scene to 1 -> pushed over WS & SSE
    let topics = json!([
        { "owner": "@self", "topic": "dambo-scene-cfg" },
        { "owner": "@self", "topic": "dambo-active-scene" }
    ]);
    let (mut scene_sse, _) = srv.sse_events("canvas", "view", None, Some(topics)).await;
    srv.put("/api/v1/system/active-scene")
        .referer("/")
        .json(&json!({ "scene_id": 1 }))
        .ok()
        .await;
    assert_match(
        &ws_next_json(&mut ws_pres).await,
        json!({ "type": "active_scene", "active_scene": 1 }),
    );
    assert_match(
        &scene_sse.expect_event("topic.message").await,
        json!({ "topic": "dambo-active-scene", "payload": { "active_scene": 1 } }),
    );

    // 4-6. Save layout for Scene 1, verify hot-update event, check scene_override vs plugin_default
    let canvas = srv.as_plugin("canvas");
    let layout = json!({
        "value": {
            "resolution": { "width": 1920, "height": 1080 },
            "layers": [
                { "id": "layer-def", "plugin_id": "transparent-danmu", "name": "Danmaku", "x": 40, "y": 60, "width": 420, "height": 720, "z_index": 1, "scale": 1.0, "opacity": 0.95, "visible": true, "use_default_params": false },
                { "id": "layer-sb", "plugin_id": "scoreboard", "name": "Board", "x": 1440, "y": 60, "width": 420, "height": 640, "z_index": 2, "scale": 1.0, "opacity": 1.0, "visible": true, "use_default_params": true }
            ]
        }
    });
    canvas
        .put("/api/v1/plugins/@self/config/layout?scene=1")
        .referer("/canvas/m")
        .json(&layout)
        .ok()
        .await;
    assert_match(
        &scene_sse.expect_event("topic.message").await,
        json!({ "topic": "dambo-scene-cfg", "payload": { "scene": 1 } }),
    );

    let meta_s1 = canvas.get_json("/api/v1/plugins/@self?scene=1").await;
    assert_eq!(meta_s1["config"]["layout"]["source"], "scene_override");
    assert_eq!(
        meta_s1["config"]["layout"]["value"]["layers"][1]["use_default_params"],
        true
    );
    let meta_s2 = canvas.get_json("/api/v1/plugins/@self?scene=2").await;
    assert_eq!(meta_s2["config"]["layout"]["source"], "plugin_default");

    // 7-9. Connect external Display (`list`) to Scene `chat` (#1) and verify unified SSOT + trilingual i18n
    let l_url =
        format!("{ws_base}/ws/hb?plugin=list&scene=chat&page_kind=display&instance_id=list-disp-1");
    let (mut ws_list_disp, _) = tokio_tungstenite::connect_async(l_url).await.unwrap();
    let _ = ws_next_json(&mut ws_list_disp).await;

    assert_match(
        &srv.get_json("/api/v1/active-plugins").await,
        json!({ "active_scene": 1, "active_scene_slug": "chat", "active_scene_plugin_count": 3 }),
    );
    for (q, id, count) in [("chat", 1, 3), ("0", 0, 0)] {
        let ap = srv
            .get_json(&format!("/api/v1/active-plugins?scene={q}"))
            .await;
        assert_match(&ap, json!({ "scene_id": id, "active_plugin_count": count }));
    }
    srv.get("/api/v1/active-plugins?scene=general")
        .status(StatusCode::NOT_FOUND)
        .await;
    assert_eq!(
        srv.get_json("/api/v1/system/status").await["active_plugins"]["active_scene_plugin_count"],
        3
    );

    let scenes_json = srv.get_json("/api/v1/scenes").await;
    let s1 = find_by(&scenes_json["scenes"], "id", json!(1));
    let s1_plugins = s1["plugins"].as_array().unwrap();
    for (name, expected_ref) in [
        ("transparent-danmu", true),
        ("scoreboard", true),
        ("canvas", false),
    ] {
        let found = s1_plugins
            .iter()
            .any(|p| p["plugin_name"] == name && p["referenced_by_canvas"] == true);
        assert_eq!(found, expected_ref);
    }
    assert_match(s1, json!({ "plugin_count": 3, "active_plugin_count": 3 }));

    let plugins_json = srv.get_json("/api/v1/plugins").await;
    assert_match(
        &find_by(&plugins_json["plugins"], "plugin_name", json!("canvas"))["title_i18n"],
        json!({ "zh-CN": "场景画布", "en": "Scene Canvas", "ja": "シーンキャンバス" }),
    );

    let _ = ws_list_disp.close(None).await;
    let _ = ws_pres.close(None).await;
    drop(scene_sse);
    srv.shutdown().await;
}

fn make_test_png_bytes(width: u32, height: u32, extra_idat_len: usize) -> Vec<u8> {
    let idat_len = extra_idat_len.max(4);
    let mut out = Vec::with_capacity(64 + idat_len);
    out.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    out.extend_from_slice(&13u32.to_be_bytes());
    out.extend_from_slice(b"IHDR");
    out.extend_from_slice(&width.to_be_bytes());
    out.extend_from_slice(&height.to_be_bytes());
    out.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    out.extend_from_slice(&(idat_len as u32).to_be_bytes());
    out.extend_from_slice(b"IDAT");
    out.extend(std::iter::repeat_n(0x42u8, idat_len));
    out.extend_from_slice(&[0, 0, 0, 0]);
    out.extend_from_slice(&0u32.to_be_bytes());
    out.extend_from_slice(b"IEND");
    out.extend_from_slice(&[0, 0, 0, 0]);
    out
}

#[tokio::test]
async fn test_plugin_assets_sandbox_upload_isolation_and_manage_only_enforcement() {
    let preset_png = make_test_png_bytes(320, 180, 16);
    let srv = TestServer::start_with_config(move |html_dir, cfg| {
        cfg.server.security_mode = SecurityMode::Strict;
        for name in ["background", "other", "canvas"] {
            let manifest = format!(r#"{{"plugin_id":"{name}","version":"1.0.0","name":"{name}"}}"#);
            write_plugin_raw(html_dir, name, Some(&manifest), false);
        }
        fs::create_dir_all(html_dir.join("background/assets")).unwrap();
        fs::write(
            html_dir.join("background/assets/preset-frame.png"),
            &preset_png,
        )
        .unwrap();
        fs::write(html_dir.join("background/assets/unsafe.svg"), "<svg/>").unwrap();
    })
    .await;

    let cookie = srv.mint_cookie("/background/m").await;
    let bg = srv.as_plugin("background");
    let bg_mgr = srv.as_manage("background", &cookie, "/background/m");

    // 2-4. Display page, wrong referer, cross-plugin spoofing, and forged SVG must be rejected
    let small_png = make_test_png_bytes(640, 360, 32);
    bg.post("/api/v1/assets")
        .body(small_png.clone())
        .status(StatusCode::UNAUTHORIZED)
        .await;
    for bad_ref in ["/background/", "/other/m"] {
        let res = bg
            .post("/api/v1/assets")
            .cookie(&cookie)
            .referer(bad_ref)
            .body(small_png.clone())
            .send()
            .await;
        assert!(matches!(
            res.status(),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
        ));
    }
    bg.get("/api/v1/assets")
        .referer("/other/m")
        .status(StatusCode::FORBIDDEN)
        .await;
    bg_mgr
        .post("/api/v1/assets")
        .header("X-Dambo-Asset-Name", "evil.png")
        .body(b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>".to_vec())
        .status(StatusCode::UNSUPPORTED_MEDIA_TYPE)
        .await;

    // 5. Valid upload from /background/m succeeds (including > 2 MiB payload proving DefaultBodyLimit::disable)
    let large_png = make_test_png_bytes(1920, 1080, 2_300_000);
    let up_json = bg
        .post("/api/v1/assets")
        .cookie(&cookie)
        .referer("/background/m?scene=1")
        .header(
            "X-Dambo-Asset-Name",
            "%E7%9B%B4%E6%92%AD%E8%83%8C%E6%99%AF.png",
        )
        .body(large_png.clone())
        .expect_json(StatusCode::CREATED)
        .await;
    assert_match(
        &up_json,
        json!({
            "asset": { "name": "直播背景.png", "format": "png", "width": 1920, "height": 1080, "readonly": false },
            "quota": { "max_total_bytes": 0 }
        }),
    );
    let uploaded_id = up_json["asset"]["id"].as_str().unwrap().to_string();
    let uploaded_filename = up_json["asset"]["url"]
        .as_str()
        .unwrap()
        .strip_prefix("./_assets/")
        .unwrap()
        .to_string();

    // 6. List assets returns uploaded + bundled preset (ignoring unsafe.svg); other plugin sees 0
    let bg_list = bg_mgr.get_json("/api/v1/assets").await;
    let bg_assets = bg_list["assets"].as_array().unwrap();
    assert_eq!(bg_assets.len(), 2);
    assert!(
        bg_assets
            .iter()
            .any(|a| a["id"] == uploaded_id && a["source"] == "upload")
    );
    assert!(
        bg_assets
            .iter()
            .any(|a| a["id"] == "preset:preset-frame.png" && a["readonly"] == true)
    );
    let other_list = srv.as_plugin("other").get_json("/api/v1/assets").await;
    assert!(other_list["assets"].as_array().unwrap().is_empty());

    // 7. Static serving enforces strict isolation, sandbox CSP, nosniff, and anti-hotlinking
    let asset_url = format!("/background/_assets/{uploaded_filename}");
    let serve_ok = srv.get(&asset_url).ok().await;
    assert_hdr(&serve_ok, "content-type", "image/png");
    assert_hdr(&serve_ok, "x-content-type-options", "nosniff");
    assert_hdr(
        &serve_ok,
        "content-security-policy",
        "default-src 'none'; sandbox",
    );
    assert_eq!(serve_ok.bytes().await.unwrap().len(), large_png.len());

    for (path, ref_opt, expected) in [
        (
            format!("/other/_assets/{uploaded_filename}"),
            None,
            StatusCode::NOT_FOUND,
        ),
        (
            "/background/_assets/_index.json".to_string(),
            None,
            StatusCode::NOT_FOUND,
        ),
        (asset_url.clone(), Some("/other/"), StatusCode::FORBIDDEN),
        (asset_url.clone(), Some("/canvas/"), StatusCode::OK),
    ] {
        let mut req = srv.get(&path);
        if let Some(r) = ref_opt {
            req = req.referer(r);
        }
        req.status(expected).await;
    }

    // 8-10. Preset delete & spoof delete rejected; own delete succeeds and removes file from disk & HTTP
    bg_mgr
        .delete("/api/v1/assets/preset:preset-frame.png")
        .status(StatusCode::FORBIDDEN)
        .await;
    let spoof = bg
        .delete(&format!("/api/v1/assets/{uploaded_id}"))
        .cookie(&cookie)
        .referer("/other/m")
        .send()
        .await;
    assert!(matches!(
        spoof.status(),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
    ));

    let del_json = bg_mgr
        .del_json(&format!("/api/v1/assets/{uploaded_id}"))
        .await;
    assert_match(
        &del_json,
        json!({ "deleted": true, "quota": { "count": 0 } }),
    );
    srv.get(&asset_url).status(StatusCode::NOT_FOUND).await;

    srv.shutdown().await;
}

#[tokio::test]
async fn test_system_simulate_validation_auth_and_dual_channel_dispatch() {
    use crate::model::{ChannelAMessage, ChannelBMessage};

    // 1. Strict mode rejects unauthenticated simulate calls
    let strict_srv = TestServer::start_with_config(|_, cfg| {
        cfg.server.host = "127.0.0.1".to_string();
        cfg.server.security_mode = SecurityMode::Strict;
        cfg.server.admin_token = Some("sim-secret".to_string());
    })
    .await;
    strict_srv
        .post("/api/v1/system/simulate")
        .json(&json!({ "content": "hello" }))
        .status(StatusCode::UNAUTHORIZED)
        .await;
    strict_srv.shutdown().await;

    // 2. Open mode allows loopback simulate with validation and dual-channel dispatch
    let srv = TestServer::start_with(
        |_, cfg| {
            cfg.server.host = "127.0.0.1".to_string();
            cfg.server.security_mode = SecurityMode::Open;
        },
        |state, _, _, extra| {
            let engine = Arc::new(EventEngine::new(&EventConfig {
                window_ms: 80,
                dedup_enabled: false,
                buffer_capacity: 64,
                min_passthrough_chars: 2,
                max_combo_wait_secs: 1,
            }));
            let runner = Arc::clone(&engine);
            let eng_cancel = state.cancel.child_token();
            extra.push(tokio::spawn(async move { runner.run(eng_cancel).await }));
            state.event_tx = engine.sender();
            state.event_engine = Some(engine);
        },
    )
    .await;

    let mut ws_a_rx = srv.state.hub.subscribe_ws();
    let mut ws_b_rx = srv.state.event_engine.as_ref().unwrap().subscribe();

    for bad_payload in [
        json!({ "kind": "unknown_kind", "content": "hi" }),
        json!({ "kind": "chat", "content": "   " }),
        json!({ "kind": "chat", "content": "hi", "emoticon": "javascript:alert(1)" }),
    ] {
        srv.post("/api/v1/system/simulate")
            .json(&bad_payload)
            .status(StatusCode::BAD_REQUEST)
            .await;
    }

    let sim_req = json!({
        "kind": "chat",
        "content": "测试24点 (3+3)*(2+2) [比心]",
        "uname": "本地调试舰长",
        "medal_name": "星光团",
        "medal_level": 24,
        "guard_level": 3,
        "emots": { "[比心]": "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E" }
    });
    let body = srv
        .post("/api/v1/system/simulate")
        .json(&sim_req)
        .ok_json()
        .await;
    assert_match(
        &body,
        json!({ "ok": true, "event": { "uname": "本地调试舰长" } }),
    );
    assert!(body["event"]["uid"].as_u64().unwrap() >= 900_000_001);

    match tokio::time::timeout(Duration::from_secs(2), ws_a_rx.recv())
        .await
        .unwrap()
        .unwrap()
    {
        ChannelAMessage::Event(item) => {
            assert_eq!(item.kind, "chat");
            assert_eq!(item.uname, "本地调试舰长");
            assert_eq!(item.medal_name.as_deref(), Some("星光团"));
            assert_eq!(item.medal_level, Some(24));
            assert_eq!(item.guard_level, Some(3));
            assert!(
                item.emots
                    .as_ref()
                    .is_some_and(|m| m.contains_key("[比心]"))
            );
        }
        other => panic!("expected ChannelAMessage::Event, got {other:?}"),
    }

    match tokio::time::timeout(Duration::from_secs(2), ws_b_rx.recv())
        .await
        .unwrap()
        .unwrap()
    {
        ChannelBMessage::EventBatch(batch) => {
            assert_eq!(batch.events.len(), 1);
            assert_eq!(batch.events[0].uname, "本地调试舰长");
            assert_eq!(batch.events[0].medal_level, 24);
            assert_eq!(batch.events[0].guard_level, Some(3));
        }
        other => panic!("expected ChannelBMessage::EventBatch, got {other:?}"),
    }

    srv.shutdown().await;
}
