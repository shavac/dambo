use crate::auth::render_qr;
use crate::config::{SecurityMode, ServerConfig};
use crate::server::{connect_host, format_url_host, is_wildcard_host};
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LanUrlEntry {
    pub ip: String,
    pub url: String,
    pub qr_svg: String,
    #[serde(skip_serializing, default)]
    pub terminal_qr: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LanUrlsPayload {
    pub local_only: bool,
    pub security_mode: SecurityMode,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub local_url: String,
    pub urls: Vec<LanUrlEntry>,
}

pub fn is_lan_private_ipv4(ip: Ipv4Addr) -> bool {
    matches!(
        ip.octets(),
        [192, 168, ..] | [10, ..] | [172, 16 | 18..=31, ..]
    )
}

pub fn filter_and_sort_lan_ipv4s(ips: impl IntoIterator<Item = Ipv4Addr>) -> Vec<Ipv4Addr> {
    let mut out: Vec<_> = ips
        .into_iter()
        .filter(|&ip| is_lan_private_ipv4(ip))
        .collect();
    out.sort_by_key(|&ip| {
        let o = ip.octets();
        (
            match o[0] {
                192 => 0,
                10 => 1,
                172 => 2,
                _ => 3,
            },
            o,
        )
    });
    out.dedup();
    out
}

pub fn enumerate_up_ipv4_addrs() -> Vec<Ipv4Addr> {
    if_addrs::get_if_addrs()
        .into_iter()
        .flatten()
        .filter(|i| !i.is_loopback())
        .filter_map(|i| match i.addr.ip() {
            IpAddr::V4(v4) => Some(v4),
            IpAddr::V6(_) => None,
        })
        .collect()
}

pub fn discover_lan_hosts(config_host: &str) -> (Vec<String>, bool) {
    let trimmed = config_host.trim();
    let host = trimmed.trim_start_matches('[').trim_end_matches(']');
    if host.is_empty()
        || host.eq_ignore_ascii_case("localhost")
        || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
    {
        return (Vec::new(), true);
    }
    if is_wildcard_host(trimmed) {
        let ips: Vec<String> = filter_and_sort_lan_ipv4s(enumerate_up_ipv4_addrs())
            .into_iter()
            .map(|ip| ip.to_string())
            .collect();
        let empty = ips.is_empty();
        return (ips, empty);
    }
    (vec![host.into()], false)
}

pub fn normalize_lan_path(raw: Option<&str>) -> String {
    let clean = raw.unwrap_or("/").split('#').next().unwrap_or("/").trim();
    let tail = clean
        .chars()
        .filter(|c| !c.is_control())
        .skip_while(|&c| c == '/');
    std::iter::once('/').chain(tail).collect()
}

fn build_target_url(host: &str, port: u16, path: &str, token: Option<&str>) -> String {
    let h = format_url_host(host);
    match token {
        Some(tok) => format!("http://{h}:{port}{path}#t={tok}"),
        None => format!("http://{h}:{port}{path}"),
    }
}

pub fn build_lan_urls(
    cfg: &ServerConfig,
    path: Option<&str>,
    include_admin_token: bool,
) -> LanUrlsPayload {
    let (hosts, local_only) = discover_lan_hosts(&cfg.host);
    build_lan_urls_with_hosts(cfg, path, include_admin_token, hosts, local_only)
}

pub fn build_lan_urls_with_hosts(
    cfg: &ServerConfig,
    path: Option<&str>,
    include_admin_token: bool,
    hosts: Vec<String>,
    local_only: bool,
) -> LanUrlsPayload {
    const UNRESERVED: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'.')
        .remove(b'_')
        .remove(b'~');
    let norm = normalize_lan_path(path);
    let tok = (include_admin_token && cfg.security_mode.is_strict())
        .then(|| cfg.trimmed_admin_token())
        .flatten()
        .map(|s| percent_encoding::utf8_percent_encode(s, UNRESERVED).to_string());
    let local_url = build_target_url(connect_host(&cfg.host), cfg.port, &norm, tok.as_deref());
    let urls = hosts
        .into_iter()
        .map(|ip| {
            let url = build_target_url(&ip, cfg.port, &norm, tok.as_deref());
            let (qr_svg, terminal_qr) = render_qr(&url).unwrap_or_default();
            LanUrlEntry {
                ip,
                url,
                qr_svg,
                terminal_qr,
            }
        })
        .collect();
    LanUrlsPayload {
        local_only,
        security_mode: cfg.security_mode,
        host: cfg.host.clone(),
        port: cfg.port,
        path: norm,
        local_url,
        urls,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_lan_ipv4_filter_sort_and_url_builder() {
        let ips = [
            Ipv4Addr::new(8, 8, 8, 8),
            Ipv4Addr::new(172, 17, 0, 1),
            Ipv4Addr::new(172, 20, 1, 2),
            Ipv4Addr::new(10, 0, 2, 15),
            Ipv4Addr::new(192, 168, 1, 8),
            Ipv4Addr::new(192, 168, 1, 8),
        ];
        assert_eq!(
            filter_and_sort_lan_ipv4s(ips),
            vec![
                Ipv4Addr::new(192, 168, 1, 8),
                Ipv4Addr::new(10, 0, 2, 15),
                Ipv4Addr::new(172, 20, 1, 2)
            ]
        );
        assert_eq!(discover_lan_hosts("127.0.0.1"), (vec![], true));
        assert_eq!(
            normalize_lan_path(Some("///game/m?a=1#frag")),
            "/game/m?a=1"
        );

        let cfg = ServerConfig {
            security_mode: SecurityMode::Strict,
            admin_token: Some("tok#1".into()),
            ..Default::default()
        };
        let p = build_lan_urls_with_hosts(&cfg, None, true, vec!["192.168.1.20".into()], false);
        assert_eq!(p.local_url, "http://localhost:3838/#t=tok%231");
        assert_eq!(p.urls[0].url, "http://192.168.1.20:3838/#t=tok%231");
        assert!(p.urls[0].qr_svg.contains("<svg"));
    }
}
