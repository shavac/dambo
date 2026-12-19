pub use pekv_web::error::ApiError;
pub use pekv_web::security::{AdminSessionStore, OptionalPeerIp};

use crate::{
    config::ServerConfig,
    plugin::{PluginApiError, PluginInfo, PluginRegistry, plugin_not_found_error},
    server::AppState,
};
use axum::extract::FromRef;
use http::{HeaderMap, HeaderValue};
use pekv_web::{SecurityConfig, WebConfig, WebRouterState, security};
use std::{net::IpAddr, sync::Arc};

pub(super) const ADMIN_COOKIE_NAME: &str = "dambo_admin";
const COOKIE_PATH: &str = "/api/v1/";

pub fn dambo_security_config(cfg: &ServerConfig) -> SecurityConfig {
    SecurityConfig::new()
        .with_host(cfg.host.clone())
        .with_security_mode(cfg.security_mode)
        .with_allowed_hosts(cfg.allowed_hosts.iter().cloned())
        .with_allow_remote_manage(cfg.allow_remote_manage)
        .with_admin_token(cfg.admin_token.clone())
}

pub fn dambo_web_config(cfg: &ServerConfig) -> WebConfig {
    let exempt = [
        "/auth/manage",
        "/system/",
        "/admin",
        "/admin/",
        "/scenes",
        "/scenes/",
        "/active-plugins",
        "/active-plugins/",
    ];
    WebConfig::new()
        .with_security(dambo_security_config(cfg))
        .with_caller_header("X-Dambo-Plugin")
        .with_sse_caller_param("plugin")
        .with_admin_cookie_name(ADMIN_COOKIE_NAME)
        .with_cookie_path(COOKIE_PATH)
        .with_admin_domain("admin@0")
        .with_api_mount_prefix("/api/v1")
        .with_exempt_caller_header_prefixes(exempt)
}

#[derive(Clone)]
pub struct DamboRouterState {
    app: Arc<AppState>,
    web: Arc<WebRouterState>,
}

impl DamboRouterState {
    pub fn new(app: Arc<AppState>, web_cfg: Arc<WebConfig>) -> Self {
        let res = Arc::new(crate::plugin_hub::PluginTenantResolver::new(
            app.plugins.clone(),
        ));
        let web = Arc::new(WebRouterState::new(
            app.plugin_store.clone(),
            app.plugin_hub.clone(),
            res,
            (*app.admin_sessions).clone(),
            web_cfg,
            app.cancel.clone(),
        ));
        Self { app, web }
    }
}

impl FromRef<DamboRouterState> for Arc<AppState> {
    fn from_ref(w: &DamboRouterState) -> Self {
        w.app.clone()
    }
}
impl FromRef<DamboRouterState> for Arc<WebRouterState> {
    fn from_ref(w: &DamboRouterState) -> Self {
        w.web.clone()
    }
}

impl pekv_web::StreamRouterState for DamboRouterState {
    fn stream_store(&self) -> &Arc<pekv::StreamStore> {
        self.app.session_store.stream_store()
    }

    fn stream_web_config(&self) -> &WebConfig {
        &self.web.config
    }

    fn stream_admin_sessions(&self) -> &AdminSessionStore {
        &self.app.admin_sessions
    }

    fn stream_cancel_token(&self) -> tokio_util::sync::CancellationToken {
        self.app.cancel.child_token()
    }
}

pub fn authorize_and_maybe_mint_manage_cookie(
    h: &HeaderMap,
    ip: Option<IpAddr>,
    cfg: &ServerConfig,
    sessions: &AdminSessionStore,
) -> Result<Option<HeaderValue>, PluginApiError> {
    let sc = dambo_security_config(cfg);
    security::authorize_and_maybe_mint_manage_cookie(
        h,
        ip,
        &sc,
        sessions,
        ADMIN_COOKIE_NAME,
        COOKIE_PATH,
    )
}

pub(super) fn optional_caller_plugin(
    h: &HeaderMap,
    reg: &PluginRegistry,
) -> Result<Option<PluginInfo>, ApiError> {
    let Some(hdr) = h.get("x-dambo-plugin") else {
        return Ok(None);
    };
    let raw = hdr.to_str().map(str::trim).map_err(|_| {
        ApiError(PluginApiError::invalid_argument(
            "Invalid 'X-Dambo-Plugin' header",
        ))
    })?;
    if raw.is_empty() {
        return Ok(None);
    }
    reg.get(raw).map(Some).ok_or_else(|| {
        ApiError(plugin_not_found_error(format!(
            "Caller plugin '{raw}' is not registered"
        )))
    })
}
