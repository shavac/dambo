pub use pekv_web::error::ApiError;
pub use pekv_web::security::{AdminSessionStore, OptionalPeerIp};

use crate::config::ServerConfig;
use crate::plugin::{PluginApiError, PluginInfo, PluginRegistry, plugin_not_found_error};
use crate::server::AppState;
use axum::extract::FromRef;
use http::{HeaderMap, HeaderValue};
use pekv_web::{SecurityConfig, WebConfig, WebRouterState, security};
use std::net::IpAddr;
use std::sync::Arc;

pub(super) const ADMIN_COOKIE_NAME: &str = "dambo_admin";
const COOKIE_PATH: &str = "/api/v1/";
const CALLER_HEADER: &str = "X-Dambo-Plugin";

/// Translate [`ServerConfig`] host/security/token policy into `pekv-web` [`SecurityConfig`].
#[must_use]
pub fn dambo_security_config(cfg: &ServerConfig) -> SecurityConfig {
    SecurityConfig::new()
        .with_host(cfg.host.clone())
        .with_security_mode(cfg.security_mode)
        .with_allowed_hosts(cfg.allowed_hosts.iter().cloned())
        .with_allow_remote_manage(cfg.allow_remote_manage)
        .with_admin_token(cfg.admin_token.clone())
}

/// Build the `pekv-web` [`WebConfig`] configured for Dambo's headers, cookie names,
/// mount prefix, and exempt `/system/*` routes.
#[must_use]
pub fn dambo_web_config(cfg: &ServerConfig) -> WebConfig {
    WebConfig::new()
        .with_security(dambo_security_config(cfg))
        .with_caller_header(CALLER_HEADER)
        .with_sse_caller_param("plugin")
        .with_admin_cookie_name(ADMIN_COOKIE_NAME)
        .with_cookie_path(COOKIE_PATH)
        .with_admin_domain("admin@0")
        .with_api_mount_prefix("/api/v1")
        .with_exempt_caller_header_prefixes([
            "/auth/manage",
            "/system/",
            "/admin",
            "/admin/",
            "/scenes",
            "/scenes/",
            "/active-plugins",
            "/active-plugins/",
        ])
}

/// Adapter state enabling Axum [`FromRef`] extraction of both [`AppState`] and cached [`WebRouterState`].
#[derive(Clone)]
pub struct DamboRouterState {
    app: Arc<AppState>,
    web: Arc<WebRouterState>,
}

impl DamboRouterState {
    #[must_use]
    pub fn new(app: Arc<AppState>, web_cfg: Arc<WebConfig>) -> Self {
        let web = Arc::new(WebRouterState::new(
            Arc::clone(&app.plugin_store),
            Arc::clone(&app.plugin_hub),
            Arc::new(crate::plugin_hub::PluginTenantResolver::new(Arc::clone(
                &app.plugins,
            ))),
            app.admin_sessions.as_ref().clone(),
            web_cfg,
            app.cancel.clone(),
        ));
        Self { app, web }
    }
}

impl FromRef<DamboRouterState> for Arc<AppState> {
    fn from_ref(wrapper: &DamboRouterState) -> Self {
        Arc::clone(&wrapper.app)
    }
}

impl FromRef<DamboRouterState> for Arc<WebRouterState> {
    fn from_ref(wrapper: &DamboRouterState) -> Self {
        Arc::clone(&wrapper.web)
    }
}

pub(super) fn extract_admin_cookie(headers: &HeaderMap) -> Option<String> {
    security::extract_cookie(headers, ADMIN_COOKIE_NAME)
}

/// Evaluate access for `GET /{plugin}/m` and mint `dambo_admin` session cookies.
pub fn authorize_and_maybe_mint_manage_cookie(
    headers: &HeaderMap,
    peer_ip: Option<IpAddr>,
    cfg: &ServerConfig,
    sessions: &AdminSessionStore,
) -> Result<Option<HeaderValue>, PluginApiError> {
    security::authorize_and_maybe_mint_manage_cookie(
        headers,
        peer_ip,
        &dambo_security_config(cfg),
        sessions,
        ADMIN_COOKIE_NAME,
        COOKIE_PATH,
    )
}

pub(super) fn optional_caller_plugin(
    headers: &HeaderMap,
    plugins: &PluginRegistry,
) -> Result<Option<PluginInfo>, ApiError> {
    let Some(hdr) = headers.get("x-dambo-plugin") else {
        return Ok(None);
    };
    let raw = hdr
        .to_str()
        .map_err(|_| {
            ApiError(PluginApiError::invalid_argument(
                "Invalid 'X-Dambo-Plugin' header",
            ))
        })?
        .trim();
    if raw.is_empty() {
        return Ok(None);
    }
    let info = plugins.get(raw).ok_or_else(|| {
        ApiError(plugin_not_found_error(format!(
            "Caller plugin '{}' is not installed or registered",
            raw
        )))
    })?;
    Ok(Some(info))
}
