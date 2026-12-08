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
use http::{HeaderMap, HeaderName, HeaderValue, StatusCode as S, header};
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
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_util::sync::CancellationToken;

type WsConn = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;
type Hook = fn(&mut AppState, &Arc<redb::Database>, &Path, &mut Vec<tokio::task::JoinHandle<()>>);

fn j(s: &str) -> Value {
    serde_json::from_str(s).unwrap()
}
fn alen(v: &Value) -> usize {
    v.as_array().unwrap().len()
}
fn ip4(a: u8, b: u8, c: u8, d: u8) -> IpAddr {
    IpAddr::V4(Ipv4Addr::new(a, b, c, d))
}
fn hdr_map(pairs: &[(&str, &str)]) -> HeaderMap {
    let f = |&(k, v): &(&str, &str)| (k.parse::<HeaderName>().unwrap(), v.parse().unwrap());
    pairs.iter().map(f).collect()
}

struct TestServer {
    addr: SocketAddr,
    base_url: String,
    _dir: TempDirGuard,
    state: Arc<AppState>,
    cancel: CancellationToken,
    handle: tokio::task::JoinHandle<()>,
    extra: Vec<tokio::task::JoinHandle<()>>,
    client: reqwest::Client,
}

impl TestServer {
    async fn start_with(setup: impl FnOnce(&Path, &mut Config), hook: Hook) -> Self {
        let dir = TempDirGuard::new("api_test");
        let html = dir.join("html");
        fs::create_dir_all(&html).unwrap();
        let mut cfg = Config::default();
        cfg.server.html_dir = html.to_string_lossy().into();
        setup(&html, &mut cfg);
        let plugins = Arc::new(PluginRegistry::new(html.clone()));
        let db = crate::db::open_database(&dir.join("plugins.redb")).unwrap();
        let store = crate::db::open_plugin_store_from_db(db.clone()).unwrap();
        crate::plugin::sync_declared_topics_for_plugins(&store, &plugins.list()).await;
        let (hub, cancel) = (Arc::new(WebEventHub::new()), CancellationToken::new());
        let tok = cancel.child_token();
        spawn_registry_watcher(hub.clone(), plugins.clone(), store.clone(), tok);
        let q = crate::assets::AssetQuotaConfig {
            max_file_bytes: cfg.server.asset_max_file_bytes,
            max_plugin_bytes: cfg.server.asset_max_plugin_bytes,
            max_plugin_count: cfg.server.asset_max_plugin_count,
        };
        let ss = Arc::new(crate::state::StateStore::from_db(db.clone(), None));
        let mut raw = AppState {
            config: Arc::new(cfg),
            plugins,
            plugin_store: store,
            asset_store: Arc::new(crate::assets::AssetStore::new(dir.join("assets"), q)),
            plugin_hub: hub,
            instances: Arc::new(crate::presence::InstanceRegistry::new()),
            admin_sessions: Arc::new(AdminSessionStore::new()),
            hub: Arc::new(StateHub::new(&FeedConfig::default())),
            event_tx: broadcast::channel(32).0,
            recorder: None,
            auth: None,
            collector: None,
            event_engine: None,
            state_store: Some(ss),
            scene_store: Some(Arc::new(crate::scene::SceneStore::from_db(db.clone()))),
            last_danmaku_sent_at: Arc::new(std::sync::Mutex::new(None)),
            started_at: std::time::Instant::now(),
            started_at_ms: 0,
            html_dir: html,
            cancel: cancel.clone(),
        };
        let mut extra = Vec::new();
        hook(&mut raw, &db, &dir, &mut extra);
        let state = Arc::new(raw);
        let ln = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = ln.local_addr().unwrap();
        let svc = build_router(state.clone()).into_make_service_with_connect_info::<SocketAddr>();
        let c = cancel.clone();
        let handle = tokio::spawn(async move {
            axum::serve(ln, svc)
                .with_graceful_shutdown(c.cancelled_owned())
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
            base_url: format!("http://{addr}"),
            _dir: dir,
            state,
            cancel,
            handle,
            extra,
            client,
        }
    }
    async fn preset(
        host: &str,
        mode: SecurityMode,
        tok: Option<&str>,
        plugins: &[(&str, Option<&str>)],
    ) -> Self {
        Self::start_with(
            |dir, cfg| {
                (cfg.server.host, cfg.server.port, cfg.server.security_mode) =
                    (host.into(), 3838, mode);
                cfg.server.admin_token = tok.map(str::to_string);
                for &(name, m) in plugins {
                    write_plugin_raw(dir, name, m, false);
                }
            },
            |_, _, _, _| {},
        )
        .await
    }
    async fn strict(host: &str, tok: Option<&str>, plugins: &[&str]) -> Self {
        let list: Vec<_> = plugins.iter().map(|&n| (n, None)).collect();
        Self::preset(host, SecurityMode::Strict, tok, &list).await
    }
    async fn start_default() -> Self {
        let g24 = r#"{"plugin_id":"game24","version":"1.0.0","name":"扑克24点","defaults":{"timeout":{"type":"number","value":300,"meta":{"min":10,"max":3600}},"settle_time":{"type":"number","value":3.5,"meta":{"min":1,"max":30}}}}"#;
        let sb = r#"{"plugin_id":"scoreboard","version":"1.0.0","name":"计分板"}"#;
        let list = [("game24", Some(g24)), ("scoreboard", Some(sb))];
        let srv = Self::preset("127.0.0.1", SecurityMode::Strict, None, &list).await;
        fs::write(
            srv.state.html_dir.join("game24/plugin.html"),
            "<!doctype html><html><body>game24</body></html>",
        )
        .unwrap();
        srv
    }
    fn url(&self, p: &str) -> String {
        match p.strip_prefix("~/") {
            Some(rest) => format!("{}/api/v1/{rest}", self.base_url),
            None => format!("{}{p}", self.base_url),
        }
    }
    fn req(&self, m: Method, p: &str) -> Req<'_> {
        Req {
            srv: self,
            rb: self.client.request(m, self.url(p)),
        }
    }
    fn doc(&self, p: &str) -> Req<'_> {
        self.get(p).hdr("Sec-Fetch-Dest", "document")
    }
    fn get(&self, p: &str) -> Req<'_> {
        self.req(Method::GET, p)
    }
    fn post(&self, p: &str) -> Req<'_> {
        self.req(Method::POST, p)
    }
    fn put(&self, p: &str) -> Req<'_> {
        self.req(Method::PUT, p)
    }
    async fn get_json(&self, p: &str) -> Value {
        self.get(p).ok_json().await
    }
    async fn get_check(&self, p: &str, exp: &str) {
        check(&self.get_json(p).await, exp);
    }
    fn plugin<'a>(&'a self, p: &'a str) -> Ctx<'a> {
        Ctx(self, Some(p), None, None)
    }
    fn admin<'a>(&'a self, c: &'a str, r: &'a str) -> Ctx<'a> {
        Ctx(self, None, Some(c), Some(r))
    }
    fn manage<'a>(&'a self, p: &'a str, c: &'a str, r: &'a str) -> Ctx<'a> {
        Ctx(self, Some(p), Some(c), Some(r))
    }
    async fn auth_admin(&self, tok: &str) -> String {
        let b = json!({"token": tok});
        cookie_pair(&self.post("~/auth/manage").origin_self().json(&b).ok().await)
    }
    async fn auth_as(
        &self,
        ip: IpAddr,
        tok: Option<&str>,
    ) -> Result<axum::response::Response, ApiError> {
        let b = AuthManageBody {
            token: tok.map(str::to_string),
        };
        let st = State(self.state.clone());
        auth_manage(OptionalPeerIp(Some(ip)), HeaderMap::new(), st, Json(b)).await
    }
    async fn ws(&self, path: &str, ua: Option<&'static str>) -> WsConn {
        let url = format!("ws://127.0.0.1:{}{path}", self.addr.port());
        let mut r = url.into_client_request().unwrap();
        if let Some(u) = ua {
            r.headers_mut()
                .insert(header::USER_AGENT, HeaderValue::from_static(u));
        }
        tokio_tungstenite::connect_async(r).await.unwrap().0
    }
    async fn sse(&self, pl: &str, mode: &str, w: Option<&str>, t: Option<&str>) -> (Sse, Value) {
        let mut q = vec![("plugin", pl), ("mode", mode)];
        if let Some(w) = w {
            q.push(("watches", w));
        }
        if let Some(t) = t {
            q.push(("topics", t));
        }
        self.get("~/events").query(&q).sse().await
    }
    async fn shutdown(self) {
        self.cancel.cancel();
        if let Some(c) = &self.state.collector {
            c.shutdown_and_wait().await;
        }
        let _ = self.handle.await;
        for h in self.extra {
            let _ = h.await;
        }
    }
}

struct Ctx<'a>(
    &'a TestServer,
    Option<&'a str>,
    Option<&'a str>,
    Option<&'a str>,
);
impl<'a> Ctx<'a> {
    fn req(&self, m: Method, p: &str) -> Req<'a> {
        let mut r = self.0.req(m.clone(), p);
        if let Some(pl) = self.1 {
            r = r.hdr("X-Dambo-Plugin", pl);
        }
        if let Some(c) = self.2 {
            r = r.cookie(c);
        }
        if let Some(rf) = self.3 {
            r = r.referer(rf);
        }
        if self.2.is_some() && m != Method::GET {
            r = r.origin_self();
        }
        r
    }
    fn get(&self, p: &str) -> Req<'a> {
        self.req(Method::GET, p)
    }
    fn post(&self, p: &str) -> Req<'a> {
        self.req(Method::POST, p)
    }
    fn put(&self, p: &str) -> Req<'a> {
        self.req(Method::PUT, p)
    }
    fn del(&self, p: &str) -> Req<'a> {
        self.req(Method::DELETE, p)
    }
    async fn get_json(&self, p: &str) -> Value {
        self.get(p).ok_json().await
    }
    async fn get_check(&self, p: &str, exp: &str) {
        check(&self.get_json(p).await, exp);
    }
    async fn put_ok(&self, p: &str, b: &str) {
        self.put(p).json(&j(b)).ok().await;
    }
    async fn put_json(&self, p: &str, b: &str) -> Value {
        self.put(p).json(&j(b)).ok_json().await
    }
    async fn put_st(&self, p: &str, b: &str, st: S) {
        self.put(p).json(&j(b)).st(st).await;
    }
    async fn put_err(&self, p: &str, b: &str, st: S, c: &str) {
        self.put(p).json(&j(b)).err(st, c).await;
    }
    async fn post_ok(&self, p: &str, b: &str) {
        self.post(p).json(&j(b)).ok().await;
    }
    async fn post_json(&self, p: &str, b: &str) -> Value {
        self.post(p).json(&j(b)).ok_json().await
    }
    async fn del_ok(&self, p: &str) {
        self.del(p).ok().await;
    }
    async fn del_json(&self, p: &str) -> Value {
        self.del(p).ok_json().await
    }
}

struct Req<'a> {
    srv: &'a TestServer,
    rb: reqwest::RequestBuilder,
}
impl<'a> Req<'a> {
    fn cookie(mut self, c: &str) -> Self {
        self.rb = self.rb.header(header::COOKIE, c);
        self
    }
    fn referer(mut self, p: &str) -> Self {
        self.rb = self.rb.header(header::REFERER, self.srv.url(p));
        self
    }
    fn origin_self(mut self) -> Self {
        self.rb = self.rb.header(header::ORIGIN, &self.srv.base_url);
        self
    }
    fn hdr(mut self, k: &str, v: &str) -> Self {
        self.rb = self.rb.header(k, v);
        self
    }
    fn query(mut self, q: &[(&str, &str)]) -> Self {
        self.rb = self.rb.query(q);
        self
    }
    fn j(self, s: &str) -> Self {
        self.json(&j(s))
    }
    fn json(mut self, b: &Value) -> Self {
        self.rb = self.rb.json(b);
        self
    }
    fn body(mut self, b: Vec<u8>) -> Self {
        self.rb = self.rb.body(b);
        self
    }
    async fn send(self) -> reqwest::Response {
        self.rb.send().await.unwrap()
    }
    async fn st(self, st: S) -> reqwest::Response {
        let r = self.send().await;
        assert_eq!(r.status(), st);
        r
    }
    async fn st_hdrs(self, st: S, spec: &str) -> reqwest::Response {
        let r = self.st(st).await;
        assert_hdrs(&r, spec);
        r
    }
    async fn ok(self) -> reqwest::Response {
        self.st(S::OK).await
    }
    async fn json_st(self, st: S) -> Value {
        self.st(st).await.json().await.unwrap()
    }
    async fn ok_json(self) -> Value {
        self.json_st(S::OK).await
    }
    async fn err(self, st: S, code: &str) {
        assert_eq!(self.json_st(st).await["error"]["code"], code);
    }
    async fn sse(self) -> (Sse, Value) {
        let mut r = Sse {
            res: self.ok().await,
            buf: String::new(),
        };
        let d = r.ev("connected").await;
        (r, d)
    }
}

fn hstr<'a>(res: &'a reqwest::Response, k: &str) -> Option<&'a str> {
    res.headers().get(k).and_then(|v| v.to_str().ok())
}
fn cookie_pair(res: &reqwest::Response) -> String {
    let raw = hstr(res, "set-cookie").expect("Set-Cookie");
    raw.split(';').next().unwrap().into()
}
fn assert_hdrs(res: &reqwest::Response, spec: &str) {
    for kv in spec.split('|') {
        let (k, v) = kv.split_once('=').unwrap();
        assert_eq!(hstr(res, k), Some(v), "header {k}");
    }
}
fn assert_has(haystack: &str, needles: &str) {
    for n in needles.split('|') {
        assert!(haystack.contains(n), "missing {n:?} in:\n{haystack}");
    }
}
fn check(val: &Value, exp: &str) {
    assert_match(val, j(exp));
}
fn assert_match(val: &Value, expected: Value) {
    match (val, expected) {
        (Value::Object(a), Value::Object(e)) => {
            e.into_iter()
                .for_each(|(k, v)| assert_match(a.get(&k).unwrap_or(&Value::Null), v));
        }
        (Value::Array(a), Value::Array(e)) => {
            assert_eq!(a.len(), e.len());
            a.iter().zip(e).for_each(|(x, y)| assert_match(x, y));
        }
        (a, e) => assert_eq!(a, &e),
    }
}
fn find_by<'a>(arr: &'a Value, key: &str, exp: Value) -> &'a Value {
    let a = arr.as_array().unwrap();
    a.iter().find(|i| i[key] == exp).unwrap()
}
async fn assert_unauth(srv: &TestServer, spec: &str) {
    for line in spec.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let mut it = line.splitn(3, ' ');
        let (m, p) = (it.next().unwrap(), it.next().unwrap());
        let mut r = srv.req(m.parse().unwrap(), p);
        if let Some(b) = it.next() {
            r = r.json(&j(b));
        }
        assert_eq!(
            r.send().await.status(),
            S::UNAUTHORIZED,
            "401 expected for {m} {p}"
        );
    }
}
async fn resp_json(resp: impl IntoResponse) -> Value {
    let body = resp.into_response().into_body();
    serde_json::from_slice(&axum::body::to_bytes(body, usize::MAX).await.unwrap()).unwrap()
}
async fn t3<F: Future>(f: F) -> F::Output {
    tokio::time::timeout(Duration::from_secs(3), f)
        .await
        .expect("timeout")
}
async fn ws_json(ws: &mut WsConn) -> Value {
    let m = t3(futures_util::StreamExt::next(ws))
        .await
        .unwrap()
        .unwrap();
    j(m.to_text().unwrap())
}

struct Sse {
    res: reqwest::Response,
    buf: String,
}
impl Sse {
    async fn poll(&mut self) -> Option<(String, Value)> {
        loop {
            while let Some(pos) = self.buf.find("\n\n") {
                let blk = self.buf[..pos].replace('\r', "");
                self.buf.drain(..pos + 2);
                let (mut ev, mut data) = (String::from("message"), Vec::new());
                for l in blk.lines().filter(|l| !l.is_empty() && !l.starts_with(':')) {
                    if let Some(e) = l.strip_prefix("event:") {
                        ev = e.trim().into();
                    } else if let Some(d) = l.strip_prefix("data:") {
                        data.push(d.trim_start());
                    }
                }
                if !data.is_empty() {
                    return Some((ev, j(&data.join("\n"))));
                }
            }
            let chunk = self.res.chunk().await.ok()??;
            self.buf
                .push_str(&String::from_utf8_lossy(&chunk).replace("\r\n", "\n"));
        }
    }
    async fn ev(&mut self, want: &str) -> Value {
        let (e, v) = t3(self.poll()).await.unwrap();
        assert_eq!(e, want);
        v
    }
    async fn ev_check(&mut self, want: &str, exp: &str) {
        check(&self.ev(want).await, exp);
    }
    async fn acl(&mut self, act: &str) {
        assert_eq!(self.ev("acl.changed").await["action"], act);
    }
    async fn idle(&mut self, ms: u64) {
        if let Ok(Some(ev)) = tokio::time::timeout(Duration::from_millis(ms), self.poll()).await {
            panic!("unexpected SSE {ev:?}");
        }
    }
    async fn closed(&mut self) {
        t3(async { while let Ok(Some(_)) = self.res.chunk().await {} }).await;
    }
}

async fn raw_http(addr: SocketAddr, req: &str) -> String {
    let mut s = TcpStream::connect(addr).await.unwrap();
    s.write_all(req.as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    s.read_to_end(&mut buf).await.unwrap();
    String::from_utf8_lossy(&buf).into()
}

fn png_bytes(w: u32, h: u32, idat_len: usize) -> Vec<u8> {
    let n = idat_len.max(4);
    let mut out = Vec::with_capacity(64 + n);
    out.extend_from_slice(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR");
    out.extend_from_slice(&w.to_be_bytes());
    out.extend_from_slice(&h.to_be_bytes());
    out.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    out.extend_from_slice(&(n as u32).to_be_bytes());
    out.extend_from_slice(b"IDAT");
    out.extend(std::iter::repeat_n(0x42u8, n));
    out.extend_from_slice(b"\x00\x00\x00\x00\x00\x00\x00\x00IEND\x00\x00\x00\x00");
    out
}

#[tokio::test]
async fn test_plugins_discovery_routing_config_defaults_and_data_crud_http() {
    let srv = TestServer::start_default().await;
    let g = srv.plugin("game24");
    assert_eq!(srv.get_json("~/health").await["status"], "ok");
    assert_eq!(alen(&srv.get_json("~/plugins").await["plugins"]), 2);
    srv.get("/game24?timeout=60")
        .st_hdrs(S::MOVED_PERMANENTLY, "location=/game24/?timeout=60")
        .await;
    srv.get("/game24/").ok().await;
    let m_hdrs = "x-frame-options=SAMEORIGIN|content-security-policy=frame-ancestors 'self'";
    let m = srv.doc("/game24/m").st_hdrs(S::OK, m_hdrs).await;
    let _ = cookie_pair(&m);
    let html = m.text().await.unwrap();
    assert!(html.contains("dambo-manage-root") && !html.contains("innerHTML"));
    let exp = r#"{"namedomain":"game24@1","config":{"timeout":{"value":300,"is_overridden":false},"settle_time":{"value":3.5}}}"#;
    g.get_check("~/plugins/@self", exp).await;
    let key = "~/data/persist/@self/ns/config/keys/timeout";
    g.put_ok(key, r#"{"value":120}"#).await;
    let bads = [
        (r#"{"value":99999}"#, S::BAD_REQUEST, "OUT_OF_RANGE"),
        (
            r#"{"type":"string","value":"120"}"#,
            S::FORBIDDEN,
            "SCHEMA_LOCKED",
        ),
    ];
    for (b, st, code) in bads {
        g.put_err(key, b, st, code).await;
    }
    let sc = "~/data/memory/@self/ns/scores";
    let ents = r#"{"entries":{"uid_1":{"value":10},"uid_2":{"value":25},"other_1":{"value":99}}}"#;
    g.post_ok(&format!("{sc}/mset"), ents).await;
    let ns_p = "~/data/memory/@self/namespaces";
    g.get_check(ns_p, r#"{"namespaces":["scores"]}"#).await;
    let listed = g.get_json(&format!("{sc}?prefix=uid_&limit=1")).await;
    assert_eq!(listed["entries"].as_object().unwrap().len(), 1);
    assert_eq!(listed["entries"]["uid_1"]["value"], 10);
    let exp2 = r#"{"entries":{"uid_2":{"value":25},"other_1":{"value":99}}}"#;
    g.get_check(&format!("{sc}?keys=uid_2,other_1"), exp2).await;
    assert_eq!(g.del_json(key).await["deleted"], true);
    assert_eq!(g.get_json(key).await["value"], 300);
    srv.shutdown().await;
}

#[tokio::test]
async fn test_sse_query_subscribe_inline_values_prefix_trim_and_topics() {
    let srv = TestServer::start_default().await;
    let (g, sb) = (srv.plugin("game24"), srv.plugin("scoreboard"));
    g.put_ok(
        "~/topics/round",
        r#"{"public":true,"description":"回合通知"}"#,
    )
    .await;
    let w = r#"[{"store":"memory","owner":"@self","namespace":"ui","prefix":"u_"},{"store":"persist","owner":"game24","namespace":"scores"}]"#;
    let t = r#"[{"owner":"game24","topic":"round"}]"#;
    let (mut r, c) = srv.sse("scoreboard", "view", Some(w), Some(t)).await;
    let cid = c["client_id"].as_str().unwrap().to_string();
    assert_eq!(c["namedomain"], "scoreboard@1");
    assert_eq!(
        (
            alen(&c["accepted"]["watches"]),
            alen(&c["accepted"]["topics"])
        ),
        (1, 1)
    );
    assert_eq!(c["rejected"][0]["code"], "ACL_DENIED");
    let ui = "~/data/memory/@self/ns/ui";
    let mset = r#"{"entries":{"u_1":{"value":"visible"},"x_1":{"value":"hidden"}}}"#;
    sb.post_ok(&format!("{ui}/mset"), mset).await;
    let d1 = r#"{"op":"mset","keys":["u_1"],"values":{"u_1":"visible"}}"#;
    r.ev_check("data.changed", d1).await;
    let big = json!({"value": "A".repeat(20 * 1024)});
    sb.put(&format!("{ui}/keys/u_big")).json(&big).ok().await;
    let d2 = r.ev("data.changed").await;
    assert!(d2["keys"] == j(r#"["u_big"]"#) && d2.get("values").is_none());
    sb.del_ok(ui).await;
    assert_eq!(r.ev("data.changed").await["op"], "clear");
    let p1 = g
        .post_json(
            "~/topics/round",
            r#"{"payload":{"phase":"playing","round":7}}"#,
        )
        .await;
    assert_eq!(p1["delivered"], 1);
    let tm = r#"{"owner":"game24@1","topic":"round","payload":{"round":7}}"#;
    r.ev_check("topic.message", tm).await;
    sb.put_ok(
        &format!("~/events/{cid}/subscriptions"),
        r#"{"watches":[],"topics":[]}"#,
    )
    .await;
    let p2 = g
        .post_json("~/topics/round", r#"{"payload":{"round":8}}"#)
        .await;
    assert_eq!(p2["delivered"], 0);
    r.idle(100).await;
    srv.shutdown().await;
}

#[tokio::test]
async fn test_acl_lifecycle_manage_cookie_and_immediate_sse_prune() {
    let srv = TestServer::start_default().await;
    let (g, sb) = (srv.plugin("game24"), srv.plugin("scoreboard"));
    let (mut owner_r, _) = srv.sse("game24", "manage", None, None).await;
    let (mut req_r, req_c) = srv.sse("scoreboard", "view", None, None).await;
    let cid = req_c["client_id"].as_str().unwrap().to_string();
    let k_self = "~/data/persist/@self/ns/scores/keys/uid_7";
    let k_cross = "~/data/persist/game24/ns/scores/keys/uid_7";
    g.put_ok(k_self, r#"{"value":1}"#).await;
    sb.get(k_cross).st(S::FORBIDDEN).await;
    let req_b = r#"{"target":"game24","resource":"persist:scores","level":"read","reason":"Show"}"#;
    sb.post_ok("~/acl/requests", req_b).await;
    let req_ev = r#"{"action":"requested","requester_display":{"installed":true,"plugin_name":"scoreboard"}}"#;
    owner_r.ev_check("acl.changed", req_ev).await;
    req_r.acl("requested").await;
    let gu = "~/acl/grants/scoreboard@1";
    let grant = r#"{"resource":"persist:scores","level":"read"}"#;
    g.put_st(gu, grant, S::UNAUTHORIZED).await;
    let empty_m = srv
        .get("/game24/m")
        .hdr("Sec-Fetch-Dest", "empty")
        .ok()
        .await;
    assert!(empty_m.headers().get(header::SET_COOKIE).is_none());
    let doc_m = srv.doc("/game24/m").ok().await;
    assert_has(
        hstr(&doc_m, "set-cookie").unwrap(),
        "Path=/api/v1/|HttpOnly|SameSite=Strict",
    );
    let ck = cookie_pair(&doc_m);
    g.put(gu)
        .cookie(&ck)
        .referer("/game24/")
        .j(grant)
        .st(S::UNAUTHORIZED)
        .await;
    let gm = srv.manage("game24", &ck, "/game24/m");
    let ok_g = r#"{"resource":"persist:scores","level":"read","note":"Approved"}"#;
    gm.put_ok(gu, ok_g).await;
    owner_r.acl("granted").await;
    req_r.acl("granted").await;
    assert_eq!(sb.get_json(k_cross).await["value"], 1);
    let sub =
        r#"{"watches":[{"store":"persist","owner":"game24","namespace":"scores"}],"topics":[]}"#;
    let sub_p = format!("~/events/{cid}/subscriptions");
    sb.put_ok(&sub_p, sub).await;
    g.put_ok(k_self, r#"{"value":42}"#).await;
    req_r
        .ev_check("data.changed", r#"{"values":{"uid_7":42}}"#)
        .await;
    gm.del_ok(&format!("{gu}?resource=persist%3Ascores")).await;
    req_r.acl("revoked").await;
    g.put_ok(k_self, r#"{"value":99}"#).await;
    req_r.idle(120).await;
    srv.shutdown().await;
}

#[tokio::test]
async fn test_security_host_origin_remote_auth_rate_limit_and_payload_caps() {
    let srv = TestServer::start_default().await;
    let raw =
        "GET /api/v1/plugins HTTP/1.1\r\nHost: evil.attacker.com:3838\r\nConnection: close\r\n\r\n";
    let bad = raw_http(srv.addr, raw).await;
    assert!(bad.contains("403 Forbidden") && bad.contains("FORBIDDEN_ORIGIN"));
    assert!(!bad.to_lowercase().contains("access-control-allow-"));
    let (g, ping) = (srv.plugin("game24"), "~/topics/ping");
    for (h, v) in [
        ("Origin", "http://evil.com"),
        ("Sec-Fetch-Site", "cross-site"),
    ] {
        g.post(ping)
            .hdr(h, v)
            .j(r#"{"payload":{}}"#)
            .err(S::FORBIDDEN, "FORBIDDEN_ORIGIN")
            .await;
    }
    srv.put(ping)
        .j(r#"{"public":true}"#)
        .st(S::BAD_REQUEST)
        .await;
    srv.shutdown().await;
    let mut rcfg = ServerConfig::default();
    (rcfg.host, rcfg.security_mode) = ("0.0.0.0".into(), SecurityMode::Strict);
    (rcfg.admin_token, rcfg.allowed_hosts) = (Some("s3cr3t".into()), vec!["dambo.local".into()]);
    let rsec = dambo_security_config(&rcfg);
    for (host, ok) in [
        ("192.168.1.55:3838", true),
        ("dambo.local:3838", true),
        ("evil.com:3838", false),
    ] {
        let got = validate_host_header(&hdr_map(&[("host", host)]), &rsec).is_ok();
        assert_eq!(got, ok, "{host}");
    }
    let rip = ip4(192, 168, 1, 99);
    let mut locked = ServerConfig::default();
    (locked.host, locked.security_mode) = ("0.0.0.0".into(), SecurityMode::Strict);
    let lsec = dambo_security_config(&locked);
    assert_eq!(
        check_remote_manage_allowed(&lsec, Some(rip))
            .unwrap_err()
            .code,
        "FORBIDDEN_ORIGIN"
    );
    let dh = hdr_map(&[
        ("host", "192.168.1.55:3838"),
        ("sec-fetch-dest", "document"),
    ]);
    let m =
        authorize_and_maybe_mint_manage_cookie(&dh, Some(rip), &rcfg, &AdminSessionStore::new());
    assert!(m.unwrap().is_none());
    let rsrv = TestServer::strict("0.0.0.0", Some("s3cr3t"), &["game24"]).await;
    let rg = rsrv.plugin("game24");
    let big: serde_json::Map<String, Value> = (0..=WebConfig::default().max_mset_entries)
        .map(|i| (format!("k{i}"), json!({"value": i})))
        .collect();
    let bulk = json!({"entries": big});
    rg.post("~/data/memory/@self/ns/bulk/mset")
        .json(&bulk)
        .st(S::BAD_REQUEST)
        .await;
    let blob = "x".repeat(pekv_web::schema::MAX_VALUE_BYTES + 128);
    let huge = json!({"public": true, "payload": {"blob": blob}});
    rg.post("~/topics/huge")
        .json(&huge)
        .st(S::PAYLOAD_TOO_LARGE)
        .await;
    let (ip50, ip51) = (ip4(192, 168, 1, 50), ip4(192, 168, 1, 51));
    for _ in 0..AUTH_MAX_FAILURES {
        assert_eq!(
            rsrv.auth_as(ip50, Some("wrong"))
                .await
                .unwrap_err()
                .0
                .status,
            401
        );
    }
    let blk = rsrv.auth_as(ip50, Some("s3cr3t")).await.unwrap();
    assert!(
        blk.status() == S::TOO_MANY_REQUESTS && blk.headers().contains_key(header::RETRY_AFTER)
    );
    let ok = rsrv.auth_as(ip51, Some("s3cr3t")).await.unwrap();
    assert_eq!(ok.status(), S::OK);
    let sc = ok
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap();
    assert_has(sc, "dambo_admin=|Path=/api/v1/|HttpOnly");
    rsrv.shutdown().await;
}

#[tokio::test]
async fn test_sse_disconnects_on_plugin_removal_or_namedomain_change() {
    let srv = TestServer::start_default().await;
    let (mut r1, _) = srv.sse("game24", "view", None, None).await;
    assert_eq!(srv.state.plugin_hub.client_count(), 1);
    let v2 = r#"{"plugin_id":"game24","version":"2.0.0","name":"24点"}"#;
    fs::write(srv.state.html_dir.join("game24/plugin.json"), v2).unwrap();
    assert!(srv.state.plugins.rescan());
    r1.closed().await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(srv.state.plugin_hub.client_count(), 0);
    let (mut r2, c2) = srv.sse("game24", "view", None, None).await;
    assert_eq!(c2["namedomain"], "game24@2");
    fs::remove_dir_all(srv.state.html_dir.join("game24")).unwrap();
    assert!(srv.state.plugins.rescan());
    r2.closed().await;
    srv.shutdown().await;
}

#[tokio::test]
async fn test_open_mode_cors_iframe_private_manage_and_acl_auto_grant() {
    let plugins = [("owner", None), ("caller", None)];
    let srv = TestServer::preset("0.0.0.0", SecurityMode::Open, Some("s3cr3t"), &plugins).await;
    let (owner, caller) = (srv.plugin("owner"), srv.plugin("caller"));
    let seed_p = "~/data/memory/@self/ns/state/keys/score";
    let cors_h =
        "access-control-allow-origin=http://127.0.0.1:5173|access-control-allow-credentials=true";
    owner
        .put(seed_p)
        .hdr("Origin", "http://127.0.0.1:5173")
        .j(r#"{"value":42}"#)
        .st_hdrs(S::OK, cors_h)
        .await;
    let bio_self = "~/data/memory/@self/ns/profile/keys/bio";
    owner.put_ok(bio_self, r#"{"value":"hello"}"#).await;
    let opt = srv
        .req(Method::OPTIONS, "~/plugins")
        .hdr("Origin", "http://example.dev:5173");
    opt.st_hdrs(
        S::NO_CONTENT,
        "access-control-allow-origin=http://example.dev:5173",
    )
    .await;
    srv.get("~/plugins")
        .hdr("Host", "custom-dev.invalid:3838")
        .st_hdrs(S::OK, "access-control-allow-origin=*")
        .await;
    let m = srv
        .get("/owner/m")
        .hdr("Sec-Fetch-Dest", "iframe")
        .ok()
        .await;
    let mh = m.headers();
    assert!(!mh.contains_key("x-frame-options") && !mh.contains_key("content-security-policy"));
    assert!(
        hstr(&m, "set-cookie")
            .unwrap_or("")
            .contains("SameSite=Lax")
    );
    let ck = cookie_pair(&m);
    let (srv_cfg, sessions) = (&srv.state.config.server, &srv.state.admin_sessions);
    let res = PluginTenantResolver::new(srv.state.plugins.clone());
    let sec = dambo_security_config(srv_cfg);
    let ih = hdr_map(&[("sec-fetch-dest", "iframe")]);
    let ch = hdr_map(&[("x-dambo-plugin", "owner")]);
    for (ip, ok) in [(ip4(192, 168, 1, 50), true), (ip4(203, 0, 113, 10), false)] {
        let minted =
            authorize_and_maybe_mint_manage_cookie(&ih, Some(ip), srv_cfg, sessions).unwrap();
        assert_eq!(
            minted
                .as_ref()
                .is_some_and(|v| v.to_str().unwrap().contains("SameSite=Lax")),
            ok,
            "mint {ip}"
        );
        let req = require_manage_session(
            &ch,
            Some(ip),
            &sec,
            sessions,
            ADMIN_COOKIE_NAME,
            &res,
            "owner",
        );
        assert_eq!(req.is_ok(), ok, "req {ip}");
    }
    assert_eq!(
        srv.auth_as(ip4(192, 168, 1, 50), None)
            .await
            .unwrap()
            .status(),
        S::OK
    );
    let (_or, _) = srv.sse("owner", "manage", None, None).await;
    let bio = "~/data/memory/owner/ns/profile/keys/bio";
    caller.get(bio).err(S::FORBIDDEN, "ACL_DENIED").await;
    let w = r#"[{"store":"memory","owner":"owner","namespace":"state"}]"#;
    let t = r#"[{"owner":"owner","topic":"updates"}]"#;
    let (_cr, cd) = srv.sse("caller", "view", Some(w), Some(t)).await;
    assert_eq!(
        alen(&cd["accepted"]["watches"]) + alen(&cd["accepted"]["topics"]),
        0
    );
    assert_eq!(alen(&cd["rejected"]), 2);
    let hack = "~/data/memory/owner/ns/state/keys/hack";
    caller
        .put_err(hack, r#"{"value":999}"#, S::FORBIDDEN, "ACL_DENIED")
        .await;
    let set_acl = |lvl: &str| {
        let b = json!({"resource": "memory:profile", "level": lvl});
        owner
            .put("~/acl/grants/caller")
            .cookie(&ck)
            .json(&b)
            .ok_json()
    };
    assert_eq!(set_acl("read").await["status"], "granted");
    assert_eq!(caller.get_json(bio).await["value"], "hello");
    assert_eq!(set_acl("none").await["status"], "denied");
    caller.get(bio).st(S::FORBIDDEN).await;
    srv.shutdown().await;
}

#[tokio::test]
async fn test_strict_mode_rejects_auto_granted_records() {
    let tmp = TempDirGuard::new("strict_auto");
    let db = tmp.join("plugins.redb");
    let defs = Arc::new(BTreeMap::new());
    let tgt = NamespaceRef::new(StoreKind::Persist, "owner@1", "state");
    {
        let eng = Arc::new(pekv::PekvEngine::open_redb(&db, SecurityMode::Open).unwrap());
        let st = pekv_web::WebStateStore::new(eng, crate::db::dambo_store_config()).unwrap();
        let inp = WriteEntryInput {
            value: json!("v1"),
            data_type: None,
            meta: None,
        };
        st.put_entry_cached("owner@1", tgt, "k1", inp, &defs)
            .await
            .unwrap();
        let r = st
            .get_entry_cached_with_acl("caller@1", tgt, "k1", &defs)
            .await
            .unwrap();
        let EntryWithAcl {
            entry,
            auto_granted,
            ..
        } = r;
        assert_eq!(entry.value, json!("v1"));
        assert_eq!(auto_granted.unwrap().status, AclStatus::AutoGranted);
    }
    let st = crate::db::open_plugin_store_at(&db).unwrap();
    let eff = st
        .check_effective_acl("caller@1", "owner@1", "persist:state")
        .unwrap();
    assert_eq!(eff.effective_level, "none");
    let err = st
        .get_entry_cached("caller@1", tgt, "k1", &defs)
        .await
        .unwrap_err();
    assert_eq!(err.code, "ACL_DENIED");
    let g = st
        .set_acl_grant("owner@1", "caller@1", "persist:state", AclLevel::Read, None)
        .await;
    assert_eq!(g.unwrap().status, AclStatus::Granted);
    let ok = st
        .get_entry_cached("caller@1", tgt, "k1", &defs)
        .await
        .unwrap();
    assert_eq!(ok.value, json!("v1"));
}

#[tokio::test]
async fn test_system_lan_urls_endpoint_open_and_strict() {
    let open = TestServer::preset(
        "192.168.50.10",
        SecurityMode::Open,
        Some("sec#tok"),
        &[("game24", None)],
    )
    .await;
    let res = open.get_json("~/system/lan-urls?path=/game24/m").await;
    check(
        &res,
        r#"{"local_only":false,"security_mode":"open","path":"/game24/m"}"#,
    );
    assert_eq!(res["urls"][0]["url"], "http://192.168.50.10:3838/game24/m");
    assert!(res["urls"][0]["qr_svg"].as_str().unwrap().contains("<svg"));
    open.shutdown().await;
    let strict = TestServer::strict("192.168.50.10", Some("sec#tok"), &["game24"]).await;
    let (lp, rm) = (Some(ip4(127, 0, 0, 1)), Some(ip4(192, 168, 50, 99)));
    let ck = format!("dambo_admin={}", strict.state.admin_sessions.mint());
    let base = "http://192.168.50.10:3838";
    for (path, ip, hdrs, suffix) in [
        (None, lp, HeaderMap::new(), "/#t=sec%23tok"),
        (None, rm, HeaderMap::new(), "/"),
        (
            Some("/list/".into()),
            rm,
            hdr_map(&[("cookie", &ck)]),
            "/list/#t=sec%23tok",
        ),
    ] {
        let q = Query(LanUrlsQuery { path });
        let r = get_system_lan_urls(q, OptionalPeerIp(ip), hdrs, State(strict.state.clone())).await;
        assert_eq!(
            resp_json(r).await["urls"][0]["url"],
            format!("{base}{suffix}")
        );
    }
    strict.shutdown().await;
    let local = TestServer::strict("127.0.0.1", None, &["game24"]).await;
    let lj = local.get_json("~/system/lan-urls").await;
    assert_eq!(
        (lj["local_only"].as_bool(), alen(&lj["urls"])),
        (Some(true), 0)
    );
    assert!(
        lj["local_url"]
            .as_str()
            .unwrap()
            .starts_with("http://127.0.0.1:")
    );
    local.shutdown().await;
}

#[tokio::test]
async fn test_system_status_global_acl_admin_guard_and_admin_sse() {
    let ps_in = ["game24", "scoreboard", "admin"];
    let srv = TestServer::strict("192.168.50.10", Some("adm-secret"), &ps_in).await;
    let ps = srv.get_json("~/plugins").await;
    let parr = ps["plugins"].as_array().unwrap();
    assert!(parr.len() == 2 && parr.iter().all(|p| p["plugin_id"] != "admin"));
    let st_exp = r#"{"security_mode":"strict","plugin_count":2,"room_state":{"connected":false},"recording":{"enabled":true,"active":false},"auth":{"is_login":false}}"#;
    srv.get_check("~/system/status", st_exp).await;
    assert_unauth(&srv, r#"
        GET ~/acl
        GET ~/events?mode=admin
        PUT ~/admin/acl {"owner":"scoreboard","requester":"game24","resource":"persist:scores","level":"write"}
        PUT ~/admin/data/persist/scoreboard/ns/scores/keys/top {"value":42}
        POST ~/admin/topics/game24/ping {"payload":{"hello":1}}
        POST ~/system/danmaku {"msg":"hi"}
        POST ~/system/simulate {"content":"hello"}
    "#).await;
    let ck = srv.auth_admin("adm-secret").await;
    let adm = srv.admin(&ck, "/admin");
    srv.get("~/acl")
        .cookie(&ck)
        .referer("/game24/")
        .st(S::UNAUTHORIZED)
        .await;
    let (mut sse, _) = adm.get("~/events?mode=admin").sse().await;
    let rq =
        r#"{"target":"scoreboard","resource":"persist:scores","level":"write","reason":"update"}"#;
    srv.plugin("game24")
        .post("~/acl/requests")
        .origin_self()
        .j(rq)
        .ok()
        .await;
    assert_eq!(sse.ev("acl.changed").await["status"], "pending");
    let acl = adm.get_json("~/acl").await;
    assert_eq!(acl["security_mode"], "strict");
    let recs = acl["records"].as_array().unwrap();
    assert!(recs.iter().any(|r| r["owner"] == "scoreboard@0"
        && r["requester"] == "game24@0"
        && r["resource"] == "persist:scores"
        && r["status"] == "pending"));
    for (lvl, want) in [("write", "granted"), ("none", "denied")] {
        let b = json!({"owner": "scoreboard", "requester": "game24", "resource": "persist:scores", "level": lvl});
        adm.put("~/admin/acl").json(&b).ok().await;
        assert_eq!(sse.ev("acl.changed").await["status"], want, "lvl={lvl}");
    }
    adm.del_ok("~/admin/acl?owner=scoreboard&requester=game24&resource=persist%3Ascores")
        .await;
    sse.ev("acl.changed").await;
    let base = "~/admin/data/persist/scoreboard";
    let kv = format!("{base}/ns/scores/keys/top");
    adm.put_ok(&kv, r#"{"value":{"score":99},"type":"struct"}"#)
        .await;
    sse.ev_check(
        "data.changed",
        r#"{"owner":"scoreboard@0","namespace":"scores"}"#,
    )
    .await;
    let nss = adm.get_json(&format!("{base}/namespaces")).await;
    assert!(
        nss["namespaces"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "scores")
    );
    let ents = adm.get_json(&format!("{base}/ns/scores")).await;
    assert_eq!(ents["entries"]["top"]["value"]["score"], 99);
    assert_eq!(adm.del_json(&kv).await["deleted"], true);
    sse.ev("data.changed").await;
    let tp = "~/admin/topics/game24/ping";
    let pub_r = adm
        .post_json(tp, r#"{"payload":{"test":true},"public":true}"#)
        .await;
    check(&pub_r, r#"{"delivered":0,"topic":{"name":"ping"}}"#);
    let dm = adm
        .post("~/system/danmaku")
        .j(r#"{"msg":"hello"}"#)
        .send()
        .await;
    assert_ne!(dm.status(), S::UNAUTHORIZED);
    publish_plugins_changed(&srv.state.plugin_hub);
    sse.ev("plugins.changed").await;
    srv.shutdown().await;
}

#[tokio::test]
async fn test_system_controls_require_admin_and_update_runtime_state() {
    use crate::auth::{AuthManager, SessionData};
    use crate::collector::CollectorManager;
    use crate::recorder::Recorder;
    let srv = TestServer::start_with(
        |dir, cfg| {
            cfg.server.host = "0.0.0.0".into();
            cfg.server.security_mode = SecurityMode::Strict;
            cfg.server.admin_token = Some("sys-secret".into());
            (cfg.record.enabled, cfg.record.record_raw) = (true, false);
            write_plugin_raw(dir, "default", None, false);
        },
        |st, db, dir, _| {
            let ss = st.state_store.as_ref().unwrap();
            ss.record_room_visit(12345, "主播甲", "测试标题").unwrap();
            let auth = Arc::new(AuthManager::from_db(db.clone(), None));
            let s = SessionData {
                sessdata: "s".into(),
                bili_jct: "j".into(),
                dede_user_id: "9999".into(),
                uname: "TestUser".into(),
                face: String::new(),
            };
            auth.save_session(s, "TestUser".into(), String::new())
                .unwrap();
            st.auth = Some(auth);
            st.collector = Some(Arc::new(CollectorManager::with_cancel(
                st.cancel.child_token(),
            )));
            st.event_engine = Some(Arc::new(EventEngine::new(&EventConfig::default())));
            let pat = st.config.record.filename_pattern.clone();
            st.recorder = Some(Arc::new(Recorder::new(
                true,
                false,
                dir.join("records"),
                pat,
            )));
            st.scene_store = None;
        },
    )
    .await;
    assert_unauth(
        &srv,
        r#"
        GET ~/system/room/options
        POST ~/system/room/connect {"target":"12345"}
        POST ~/system/room/disconnect
        DELETE ~/system/room/history/12345
        PUT ~/system/record-raw {"enabled":true}
        POST ~/system/auth/qr
        POST ~/system/auth/qr/poll {"qrcode_key":"k"}
        POST ~/system/auth/logout
    "#,
    )
    .await;
    let ck = srv.auth_admin("sys-secret").await;
    let adm = srv.admin(&ck, "/");
    let ss = srv.state.state_store.as_ref().unwrap();
    let rec = adm
        .put_json("~/system/record-raw", r#"{"enabled":true}"#)
        .await;
    assert_eq!(rec["record_raw"], true);
    assert!(srv.state.recorder.as_ref().unwrap().is_record_raw_enabled());
    assert_eq!(ss.record_raw(), Some(true));
    let del = adm.del_json("~/system/room/history/12345").await;
    assert_eq!(alen(&del["history_rooms"]), 0);
    let url = r#"{"target":"https://live.bilibili.com/21452505?from=test"}"#;
    let conn = adm.post_json("~/system/room/connect", url).await;
    assert_eq!(
        (conn["room_id"].as_u64(), ss.current_room_id()),
        (Some(21452505), Some(21452505))
    );
    adm.post("~/system/room/disconnect").ok().await;
    assert_eq!(
        (ss.current_room_id(), srv.state.hub.room_state().room_id),
        (None, 0)
    );
    adm.post("~/system/auth/logout").ok().await;
    assert!(!srv.state.auth.as_ref().unwrap().current_state().is_login);
    srv.shutdown().await;
}

#[tokio::test]
async fn test_scenes_crud_sparse_inheritance_cascade_delete_and_routes() {
    let hud_m = r#"{"plugin_id":"hud","version":"1.0.0","name":"HUD","defaults":{"theme":{"type":"string","value":"dark"},"font_size":{"type":"number","value":16},"badge":{"type":"bool","value":true}}}"#;
    let list = [("hud", Some(hud_m))];
    let srv = TestServer::preset("127.0.0.1", SecurityMode::Strict, None, &list).await;
    let root = srv.doc("/").ok().await;
    let ck = cookie_pair(&root);
    let root_html = root.text().await.unwrap();
    assert_has(&root_html, "id=\"dambo-admin-root\"|/canvas/m");
    let redirs = "/admin/scene=/canvas/m|/admin/scene/=/canvas/m|/admin/scene/new=/canvas/m?action=new|/admin/scene/chat=/canvas/m?scene=chat|/admin/scene/1=/canvas/m?scene=chat|/admin/scene/CHAT/=/canvas/m?scene=chat";
    for pair in redirs.split('|') {
        let (p, loc) = pair.split_once('=').unwrap();
        srv.doc(p)
            .st_hdrs(S::FOUND, &format!("location={loc}"))
            .await;
    }
    for bad in "/admin/scene/0|/admin/scene/0/|/admin/scene/general|/admin/scene/general/|/admin/scene/notascene".split('|') {
        assert!(srv.get(bad).st(S::NOT_FOUND).await.headers().get(header::SET_COOKIE).is_none(), "{bad}");
    }
    srv.doc("/admin/plugins").ok().await;
    let (adm, adm_new) = (
        srv.admin(&ck, "/admin/scene/"),
        srv.admin(&ck, "/admin/scene/new"),
    );
    let (hud, hud_ro) = (srv.manage("hud", &ck, "/hud/m"), srv.plugin("hud"));
    let (me, me1) = ("~/plugins/@self", "~/plugins/@self?scene=1");
    let (cfg, cfg1) = ("~/plugins/@self/config", "~/plugins/@self/config?scene=1");
    let init_exp = r#"{"active_scene":0,"active_scene_slug":null,"scenes":[{"id":1,"preset_key":"chat","slug":"chat","url_key":"chat","plugin_count":0},{"id":2,"preset_key":"game","slug":"game"},{"id":3,"preset_key":"singing","slug":"singing"},{"id":4,"preset_key":"watch","slug":"watch"},{"id":5,"preset_key":"dashboard","slug":"dashboard"}]}"#;
    srv.get_check("~/scenes", init_exp).await;
    let c6 = adm_new.post("~/scenes").j("{}").json_st(S::CREATED).await;
    check(&c6["scene"], r#"{"id":6,"name":"场景 6"}"#);
    adm_new
        .post("~/scenes")
        .j(r#"{"name":"Dup","slug":"CHAT"}"#)
        .err(S::CONFLICT, "SLUG_CONFLICT")
        .await;
    for k in ["0", "general"] {
        let p = format!("~/scenes/{k}");
        adm.put_st(&p, r#"{"name":"hack"}"#, S::NOT_FOUND).await;
        adm.del(&p).st(S::NOT_FOUND).await;
    }
    let ed_b = r#"{"name":"游戏主场景","description":"Updated FPS"}"#;
    let ed = adm.put_json("~/scenes/chat", ed_b).await;
    check(
        &ed["scene"],
        r#"{"name":"游戏主场景","description":"Updated FPS","slug":"chat"}"#,
    );
    assert!(ed["scene"].get("preset_key").is_none());
    let act_p = "~/system/active-scene";
    adm.put_st(act_p, r#"{"scene_id":99}"#, S::NOT_FOUND).await;
    check(
        &adm.put_json(act_p, r#"{"scene":"CHAT"}"#).await,
        r#"{"active_scene":1,"active_scene_slug":"chat"}"#,
    );
    let wt = crate::scene::SCENE_CONFIG_WATCH_TOPIC;
    let (mut sse_r, _) = srv
        .sse(
            "hud",
            "view",
            None,
            Some(&format!(r#"[{{"owner":"@self","topic":"{wt}"}}]"#)),
        )
        .await;
    hud.put_ok(cfg, r#"{"entries":{"theme":{"value":"ocean"}}}"#)
        .await;
    hud.put_ok(cfg1, r#"{"entries":{"font_size":{"value":24}}}"#)
        .await;
    assert_match(
        &sse_r.ev("topic.message").await,
        json!({"topic": wt, "payload": {"scene": 1, "op": "mset", "keys": ["font_size"]}}),
    );
    let c_chat = r#"{"scene":1,"scene_slug":"chat","route":"/hud/?scene=chat","manage_route":"/hud/m?scene=chat","config":{"theme":{"value":"ocean","is_overridden":false,"source":"general_scene"},"font_size":{"value":24,"is_overridden":true,"source":"scene_override"},"badge":{"value":true,"is_overridden":false,"source":"plugin_default"}}}"#;
    let c_def = r#"{"scene":0,"route":"/hud/","config":{"theme":{"value":"ocean","is_overridden":true},"font_size":{"value":16,"is_overridden":false}}}"#;
    for (p, exp) in [
        ("~/plugins/@self?scene=CHAT", c_chat),
        (me1, r#"{"scene":1,"route":"/hud/?scene=chat"}"#),
        (me, c_def),
    ] {
        hud_ro.get_check(p, exp).await;
    }
    let sc = srv.get_json("~/scenes").await;
    let u_exp = r#"{"plugin_count":0,"active_plugin_count":0,"override_count":1,"plugins":[{"plugin_name":"hud","override_count":1}]}"#;
    check(find_by(&sc["scenes"], "id", json!(1)), u_exp);
    hud.del_ok("~/plugins/@self/config/font_size?scene=1").await;
    let f16 = r#"{"config":{"font_size":{"value":16,"is_overridden":false}}}"#;
    hud_ro.get_check(me1, f16).await;
    let re = r#"{"entries":{"font_size":{"value":30},"theme":{"value":"neon"}}}"#;
    hud.put_ok(cfg1, re).await;
    let del_s1 = adm.del_json("~/scenes/1").await;
    let d_exp =
        r#"{"deleted_scene_id":1,"deleted_entries":2,"active_scene":2,"active_scene_slug":"game"}"#;
    check(&del_s1, d_exp);
    assert_eq!(alen(&del_s1["affected_namedomains"]), 1);
    let fb = r#"{"scene":0,"config":{"theme":{"value":"ocean"},"font_size":{"value":16}}}"#;
    hud_ro.get_check(me1, fb).await;
    let nf = r#"{"entries":{"font_size":{"value":99}}}"#;
    hud.put_err(cfg1, nf, S::NOT_FOUND, "SCENE_NOT_FOUND").await;
    let r1 = adm
        .post("~/scenes")
        .j(r#"{"name":"复用场景"}"#)
        .json_st(S::CREATED)
        .await;
    assert_eq!(r1["scene"]["id"], 1);
    let r1_exp = r#"{"scene":1,"config":{"theme":{"value":"ocean","is_overridden":false},"font_size":{"value":16,"is_overridden":false}}}"#;
    hud_ro.get_check(me1, r1_exp).await;
    srv.shutdown().await;
}

#[tokio::test]
async fn test_plugin_exports_preregister_override_and_ai_contract_api() {
    let prov = r#"{"plugin_id":"provider","version":"1.0.0","name":"联动提供方","description":"演示","exports":{"variables":[{"store":"memory","namespace":"cmd","key":"trigger","type":"struct","access":"write","description":"触发动画","example":{"action":"firework"}}],"topics":[{"name":"public_feed","public":true,"description":"公开流","payload_example":{"kind":"ping"}},{"name":"private_ctrl","public":false,"description":"私密流","payload_example":{"secret":true}}]}}"#;
    let cons = r#"{"plugin_id":"consumer","version":"1.0.0","name":"联动消费方"}"#;
    let list = [("provider", Some(prov)), ("consumer", Some(cons))];
    let srv = TestServer::preset("0.0.0.0", SecurityMode::Open, None, &list).await;
    let meta = srv.get_json("~/plugins/provider").await;
    assert_eq!(alen(&meta["exports"]["variables"]), 1);
    assert_eq!(
        (alen(&meta["exports"]["topics"]), alen(&meta["topics"])),
        (2, 2)
    );
    assert_eq!(
        find_by(&meta["topics"], "name", json!("public_feed"))["public"],
        true
    );
    assert_eq!(
        find_by(&meta["topics"], "name", json!("private_ctrl"))["public"],
        false
    );
    let sub = r#"[{"owner":"provider","topic":"public_feed"},{"owner":"provider","topic":"private_ctrl"}]"#;
    let (_r, d) = srv.sse("consumer", "view", None, Some(sub)).await;
    assert_eq!(
        (alen(&d["accepted"]["topics"]), alen(&d["rejected"])),
        (1, 1)
    );
    assert_eq!(d["accepted"]["topics"][0]["topic"], "public_feed");
    let trig = "~/data/memory/provider/ns/cmd/keys/trigger";
    srv.plugin("consumer")
        .put_st(trig, r#"{"value":{"action":"firework"}}"#, S::FORBIDDEN)
        .await;
    let p_off = r#"{"public":false,"description":"已切换为受控"}"#;
    srv.plugin("provider")
        .put_ok("~/topics/public_feed", p_off)
        .await;
    let (ps, pl) = (&srv.state.plugin_store, srv.state.plugins.list());
    crate::plugin::sync_declared_topics_for_plugins(ps, &pl).await;
    let cj = srv.get_json("~/plugins/provider/contract").await;
    assert_eq!(cj["plugin_name"], "provider");
    let md = cj["contract_markdown"].as_str().unwrap();
    let needles = "联动提供方|`memory:cmd`|Dambo.memory.of(TARGET).set('cmd', 'trigger'|topic:public_feed|topic:private_ctrl|受控订阅 (`public: false`";
    assert_has(md, needles);
    let tr = srv
        .get("~/plugins/provider/contract?format=text")
        .ok()
        .await;
    assert!(
        hstr(&tr, "content-type")
            .unwrap_or("")
            .contains("text/markdown")
    );
    assert_eq!(tr.text().await.unwrap(), md);
    srv.shutdown().await;
}

#[tokio::test]
async fn test_active_instances_cross_client_counting_dedup_and_release() {
    let list = [("default", None), ("scoreboard", None)];
    let srv = TestServer::preset("127.0.0.1", SecurityMode::Open, None, &list).await;
    let obs_p = "/ws?plugin=default&scene=0&page_kind=display&instance_id=obs-inst-1&obs=1";
    let (mut ws_o1, ws_o2) = (srv.ws(obs_p, None).await, srv.ws(obs_p, None).await);
    let lh_p = "/ws?plugin=default&scene=2&page_kind=display&instance_id=lh-inst-1&obs=1";
    let ws_lh = srv
        .ws(lh_p, Some("Mozilla/5.0 LiveHime/4.52.0 Chrome/110.0"))
        .await;
    srv.state
        .instances
        .register_desktop("default", "default", 0);
    let dk_p = "/ws?plugin=default&scene=0&page_kind=display&desktop=1";
    let ws_dk = srv.ws(dk_p, None).await;
    let dm_p = "/ws/hb?plugin=default&scene=0&page_kind=manage&instance_id=def-manage-1";
    let sm_p = "/ws/hb?plugin=scoreboard&scene=1&page_kind=manage&instance_id=sb-manage-1";
    let (mut ws_dm, mut ws_sm) = (srv.ws(dm_p, None).await, srv.ws(sm_p, None).await);
    assert_eq!(ws_json(&mut ws_dm).await["type"], "connected");
    assert_eq!(ws_json(&mut ws_sm).await["type"], "connected");
    let wait_total = |want: u64| {
        let srv = &srv;
        async move {
            let mut st = Value::Null;
            for _ in 0..30 {
                st = srv.get_json("~/system/status").await;
                if st["active_instances"]["total"].as_u64() == Some(want) {
                    return st;
                }
                tokio::time::sleep(Duration::from_millis(35)).await;
            }
            st
        }
    };
    let st = wait_total(5).await;
    assert!(st["uptime_secs"].is_number() && st["pending_acl_count"].is_number());
    let ai = &st["active_instances"];
    let ai_exp = r#"{"total":5,"desktop_count":1,"display_web_count":2,"manage_count":2,"by_type":{"desktop":1,"livehime":1,"obs":1,"lan":0,"browser":2},"display_by_type":{"desktop":1,"livehime":1,"obs":1,"lan":0,"browser":0},"manage_by_type":{"browser":2}}"#;
    check(ai, ai_exp);
    let def = find_by(&ai["plugins"], "plugin_name", json!("default"));
    let def_exp = r#"{"total":4,"desktop_running":true,"display_web_count":2,"manage_count":1,"by_type":{"desktop":1,"livehime":1,"obs":1,"lan":0,"browser":1},"display_by_type":{"desktop":1,"livehime":1,"obs":1,"lan":0,"browser":0},"manage_by_type":{"browser":1}}"#;
    check(def, def_exp);
    let bd = def["breakdown"].as_array().unwrap();
    for (sc, pk, ct) in [(2, "display", "livehime"), (0, "manage", "browser")] {
        assert!(
            bd.iter()
                .any(|b| b["scene"] == sc && b["page_kind"] == pk && b["client_type"] == ct),
            "bd {sc}/{pk}/{ct}"
        );
    }
    let sb = find_by(&ai["plugins"], "plugin_name", json!("scoreboard"));
    check(
        sb,
        r#"{"total":1,"desktop_running":false,"display_web_count":0,"manage_count":1}"#,
    );
    let _ = ws_o1.close(None).await;
    drop(ws_o1);
    tokio::time::sleep(Duration::from_millis(80)).await;
    let mid = srv.get_json("~/system/status").await;
    check(
        &mid["active_instances"],
        r#"{"total":5,"display_web_count":2,"by_type":{"obs":1}}"#,
    );
    for mut ws in [ws_o2, ws_lh, ws_dk, ws_dm, ws_sm] {
        let _ = ws.close(None).await;
    }
    srv.state.instances.unregister_desktop("default");
    assert_eq!(wait_total(0).await["active_instances"]["total"], 0);
    srv.shutdown().await;
}

#[tokio::test]
async fn test_canvas_scene_layout_hot_update_and_active_scene_sse() {
    let cm = include_str!("../../../static/html/canvas/plugin.json");
    let list = [
        ("canvas", Some(cm)),
        ("transparent-danmu", None),
        ("scoreboard", None),
        ("list", None),
    ];
    let srv = TestServer::preset("127.0.0.1", SecurityMode::Open, None, &list).await;
    let cp = "/ws/hb?plugin=canvas&scene=0&page_kind=display&instance_id=canvas-ws-1";
    let mut ws_p = srv.ws(cp, None).await;
    let ap = "~/active-plugins";
    check(
        &ws_json(&mut ws_p).await,
        r#"{"type":"connected","active_scene":0}"#,
    );
    srv.get_check(ap, r#"{"active_scene":0,"active_scene_plugin_count":0}"#)
        .await;
    let topics = r#"[{"owner":"@self","topic":"dambo-scene-cfg"},{"owner":"@self","topic":"dambo-active-scene"}]"#;
    let (mut sse, _) = srv.sse("canvas", "view", None, Some(topics)).await;
    srv.put("~/system/active-scene")
        .referer("/")
        .j(r#"{"scene_id":1}"#)
        .ok()
        .await;
    check(
        &ws_json(&mut ws_p).await,
        r#"{"type":"active_scene","active_scene":1}"#,
    );
    let a_ev = r#"{"topic":"dambo-active-scene","payload":{"active_scene":1}}"#;
    sse.ev_check("topic.message", a_ev).await;
    let canvas = srv.plugin("canvas");
    let layout = r#"{"value":{"resolution":{"width":1920,"height":1080},"layers":[{"id":"l1","plugin_id":"transparent-danmu","name":"Danmaku","x":40,"y":60,"width":420,"height":720,"z_index":1,"scale":1.0,"opacity":0.95,"visible":true,"use_default_params":false},{"id":"l2","plugin_id":"scoreboard","name":"Board","x":1440,"y":60,"width":420,"height":640,"z_index":2,"scale":1.0,"opacity":1.0,"visible":true,"use_default_params":true}]}}"#;
    let lp_cfg = "~/plugins/@self/config/layout?scene=1";
    canvas.put(lp_cfg).referer("/canvas/m").j(layout).ok().await;
    let c_ev = r#"{"topic":"dambo-scene-cfg","payload":{"scene":1}}"#;
    sse.ev_check("topic.message", c_ev).await;
    let m1 = canvas.get_json("~/plugins/@self?scene=1").await;
    let lay = &m1["config"]["layout"];
    assert_eq!(
        (
            &lay["source"],
            &lay["value"]["layers"][1]["use_default_params"]
        ),
        (&json!("scene_override"), &json!(true))
    );
    let m2 = canvas.get_json("~/plugins/@self?scene=2").await;
    assert_eq!(m2["config"]["layout"]["source"], "plugin_default");
    let lp = "/ws/hb?plugin=list&scene=chat&page_kind=display&instance_id=list-disp-1";
    let mut ws_l = srv.ws(lp, None).await;
    let _ = ws_json(&mut ws_l).await;
    let ap_exp = r#"{"active_scene":1,"active_scene_slug":"chat","active_scene_plugin_count":3}"#;
    srv.get_check(ap, ap_exp).await;
    for (q, exp) in [
        ("chat", r#"{"scene_id":1,"active_plugin_count":3}"#),
        ("0", r#"{"scene_id":0,"active_plugin_count":0}"#),
    ] {
        srv.get_check(&format!("{ap}?scene={q}"), exp).await;
    }
    srv.get("~/active-plugins?scene=general")
        .st(S::NOT_FOUND)
        .await;
    let st = srv.get_json("~/system/status").await;
    assert_eq!(st["active_plugins"]["active_scene_plugin_count"], 3);
    let sc = srv.get_json("~/scenes").await;
    let s1 = find_by(&sc["scenes"], "id", json!(1));
    let s1p = s1["plugins"].as_array().unwrap();
    for (name, exp) in [
        ("transparent-danmu", true),
        ("scoreboard", true),
        ("canvas", false),
    ] {
        let hit = s1p
            .iter()
            .any(|p| p["plugin_name"] == name && p["referenced_by_canvas"] == true);
        assert_eq!(hit, exp, "plugin={name}");
    }
    check(s1, r#"{"plugin_count":3,"active_plugin_count":3}"#);
    let ps = srv.get_json("~/plugins").await;
    let c_meta = find_by(&ps["plugins"], "plugin_name", json!("canvas"));
    let i18n = r#"{"zh-CN":"场景画布","en":"Scene Canvas","ja":"シーンキャンバス"}"#;
    check(&c_meta["title_i18n"], i18n);
    let _ = (ws_l.close(None).await, ws_p.close(None).await);
    drop(sse);
    srv.shutdown().await;
}

#[tokio::test]
async fn test_plugin_assets_sandbox_upload_isolation_and_manage_only_enforcement() {
    let preset = png_bytes(320, 180, 16);
    let srv = TestServer::start_with(
        move |dir, cfg| {
            cfg.server.security_mode = SecurityMode::Strict;
            for n in ["background", "other", "canvas"] {
                let m = format!(r#"{{"plugin_id":"{n}","version":"1.0.0","name":"{n}"}}"#);
                write_plugin_raw(dir, n, Some(&m), false);
            }
            fs::create_dir_all(dir.join("background/assets")).unwrap();
            fs::write(dir.join("background/assets/preset-frame.png"), &preset).unwrap();
            fs::write(dir.join("background/assets/unsafe.svg"), "<svg/>").unwrap();
        },
        |_, _, _, _| {},
    )
    .await;
    let ck = cookie_pair(&srv.doc("/background/m").ok().await);
    let (bg, bg_mgr) = (
        srv.plugin("background"),
        srv.manage("background", &ck, "/background/m"),
    );
    let (a, small) = ("~/assets", png_bytes(640, 360, 32));
    for rf in [None, Some("/background/"), Some("/other/m")] {
        let mut req = bg.post(a).body(small.clone());
        if let Some(r) = rf {
            req = req.cookie(&ck).referer(r);
        }
        let st = req.send().await.status();
        assert!(
            matches!(st, S::UNAUTHORIZED | S::FORBIDDEN),
            "ref={rf:?} {st}"
        );
    }
    bg.get(a).referer("/other/m").st(S::FORBIDDEN).await;
    let svg = b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>".to_vec();
    let bad_up = bg_mgr
        .post(a)
        .hdr("X-Dambo-Asset-Name", "evil.png")
        .body(svg);
    bad_up.st(S::UNSUPPORTED_MEDIA_TYPE).await;
    let large = png_bytes(1920, 1080, 2_300_000);
    let enc = "%E7%9B%B4%E6%92%AD%E8%83%8C%E6%99%AF.png";
    let up_req = bg
        .post(a)
        .cookie(&ck)
        .referer("/background/m?scene=1")
        .hdr("X-Dambo-Asset-Name", enc);
    let up = up_req.body(large.clone()).json_st(S::CREATED).await;
    let up_exp = r#"{"asset":{"name":"直播背景.png","format":"png","width":1920,"height":1080,"readonly":false},"quota":{"max_total_bytes":0}}"#;
    check(&up, up_exp);
    let up_id = up["asset"]["id"].as_str().unwrap().to_string();
    let up_file = up["asset"]["url"]
        .as_str()
        .unwrap()
        .trim_start_matches("./_assets/");
    let bg_list = bg_mgr.get_json(a).await;
    let bg_a = bg_list["assets"].as_array().unwrap();
    assert_eq!(bg_a.len(), 2);
    assert!(
        bg_a.iter()
            .any(|x| x["id"] == up_id && x["source"] == "upload")
    );
    assert!(
        bg_a.iter()
            .any(|x| x["id"] == "preset:preset-frame.png" && x["readonly"] == true)
    );
    assert_eq!(alen(&srv.plugin("other").get_json(a).await["assets"]), 0);
    let url = format!("/background/_assets/{up_file}");
    let csp = "content-type=image/png|x-content-type-options=nosniff|content-security-policy=default-src 'none'; sandbox";
    let ok = srv.get(&url).st_hdrs(S::OK, csp).await;
    assert_eq!(ok.bytes().await.unwrap().len(), large.len());
    for (p, rf, want) in [
        (format!("/other/_assets/{up_file}"), None, S::NOT_FOUND),
        ("/background/_assets/_index.json".into(), None, S::NOT_FOUND),
        (url.clone(), Some("/other/"), S::FORBIDDEN),
        (url.clone(), Some("/canvas/"), S::OK),
    ] {
        let mut req = srv.get(&p);
        if let Some(r) = rf {
            req = req.referer(r);
        }
        req.st(want).await;
    }
    bg_mgr
        .del("~/assets/preset:preset-frame.png")
        .st(S::FORBIDDEN)
        .await;
    let del_p = format!("~/assets/{up_id}");
    let spoof = bg.del(&del_p).cookie(&ck).referer("/other/m").send().await;
    assert!(matches!(spoof.status(), S::UNAUTHORIZED | S::FORBIDDEN));
    let del_res = bg_mgr.del_json(&del_p).await;
    check(&del_res, r#"{"deleted":true,"quota":{"count":0}}"#);
    srv.get(&url).st(S::NOT_FOUND).await;
    srv.shutdown().await;
}

#[tokio::test]
async fn test_system_simulate_validation_and_dual_channel_dispatch() {
    use crate::model::{ChannelAMessage, ChannelBMessage};
    let srv = TestServer::start_with(
        |_, cfg| {
            (cfg.server.host, cfg.server.security_mode) = ("127.0.0.1".into(), SecurityMode::Open)
        },
        |st, _, _, extra| {
            let mut ecfg = EventConfig::default();
            (ecfg.window_ms, ecfg.dedup_enabled, ecfg.buffer_capacity) = (80, false, 64);
            let eng = Arc::new(EventEngine::new(&ecfg));
            let (runner, c) = (eng.clone(), st.cancel.child_token());
            extra.push(tokio::spawn(async move { runner.run(c).await }));
            st.event_tx = eng.sender();
            st.event_engine = Some(eng);
        },
    )
    .await;
    let mut ws_a = srv.state.hub.subscribe_ws();
    let mut ws_b = srv.state.event_engine.as_ref().unwrap().subscribe();
    let u = "~/system/simulate";
    let bads = [
        r#"{"kind":"unknown_kind","content":"hi"}"#,
        r#"{"kind":"chat","content":"   "}"#,
        r#"{"kind":"chat","content":"hi","emoticon":"javascript:alert(1)"}"#,
    ];
    for bad in bads {
        srv.post(u).j(bad).st(S::BAD_REQUEST).await;
    }
    let sim = r#"{"kind":"chat","content":"测试24点 (3+3)*(2+2) [比心]","uname":"本地调试舰长","medal_name":"星光团","medal_level":24,"guard_level":3,"emots":{"[比心]":"data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E"}}"#;
    let body = srv.post(u).j(sim).ok_json().await;
    check(&body, r#"{"ok":true,"event":{"uname":"本地调试舰长"}}"#);
    assert!(body["event"]["uid"].as_u64().unwrap() >= 900_000_001);
    let ChannelAMessage::Event(it) = t3(ws_a.recv()).await.unwrap() else {
        panic!("Event")
    };
    assert_eq!(
        (it.kind.as_str(), it.uname.as_str()),
        ("chat", "本地调试舰长")
    );
    assert_eq!(
        (it.medal_name.as_deref(), it.medal_level, it.guard_level),
        (Some("星光团"), Some(24), Some(3))
    );
    assert!(it.emots.as_ref().is_some_and(|m| m.contains_key("[比心]")));
    let ChannelBMessage::EventBatch(b) = t3(ws_b.recv()).await.unwrap() else {
        panic!("Batch")
    };
    assert_eq!(
        (b.events.len(), b.events[0].uname.as_str()),
        (1, "本地调试舰长")
    );
    assert_eq!(
        (b.events[0].medal_level, b.events[0].guard_level),
        (24, Some(3))
    );
    srv.shutdown().await;
}
