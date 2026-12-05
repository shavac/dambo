use crate::auth::render_qr;
use crate::config::{SecurityMode, ServerConfig};
use crate::server::{connect_host, format_url_host, is_wildcard_host};
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr};

/// Single discovered LAN (or explicit host) access entry with rendered SVG and terminal QR.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LanUrlEntry {
    pub ip: String,
    pub url: String,
    pub qr_svg: String,
    #[serde(skip_serializing, default)]
    pub terminal_qr: String,
}

/// Aggregated LAN discovery and QR code payload for `/api/v1/system/lan-urls`, Tauri IPC, and CLI.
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

/// Returns `true` for RFC 1918 LAN private IPv4 ranges (`192.168/16`, `10/8`, `172.16/12`),
/// explicitly excluding Docker's default bridge subnet `172.17.0.0/16`.
pub fn is_lan_private_ipv4(ip: Ipv4Addr) -> bool {
    matches!(
        ip.octets(),
        [192, 168, ..] | [10, ..] | [172, 16 | 18..=31, ..]
    )
}

fn lan_ipv4_priority(ip: Ipv4Addr) -> (u8, [u8; 4]) {
    let octets = ip.octets();
    let tier = match octets[0] {
        192 => 0,
        10 => 1,
        172 => 2,
        _ => 3,
    };
    (tier, octets)
}

/// Filter to RFC 1918 LAN private IPv4 addresses (excluding `172.17.0.0/16`),
/// sort by `192.168` -> `10` -> `172`, and deduplicate.
pub fn filter_and_sort_lan_ipv4s(ips: impl IntoIterator<Item = Ipv4Addr>) -> Vec<Ipv4Addr> {
    let mut filtered: Vec<Ipv4Addr> = ips
        .into_iter()
        .filter(|&ip| is_lan_private_ipv4(ip))
        .collect();
    filtered.sort_by_key(|&ip| lan_ipv4_priority(ip));
    filtered.dedup();
    filtered
}

/// Enumerate IPv4 addresses bound to non-loopback network interfaces on the local host.
pub fn enumerate_up_ipv4_addrs() -> Vec<Ipv4Addr> {
    let Ok(ifaces) = if_addrs::get_if_addrs() else {
        return Vec::new();
    };
    ifaces
        .into_iter()
        .filter(|iface| !iface.is_loopback())
        .filter_map(|iface| match iface.addr.ip() {
            IpAddr::V4(v4) => Some(v4),
            IpAddr::V6(_) => None,
        })
        .collect()
}

/// Determine LAN-reachable hosts and `local_only` status for a configured `[server].host`.
pub fn discover_lan_hosts(config_host: &str) -> (Vec<String>, bool) {
    let trimmed = config_host.trim();
    let unbracketed = trimmed.trim_start_matches('[').trim_end_matches(']');

    if unbracketed.is_empty()
        || unbracketed.eq_ignore_ascii_case("localhost")
        || unbracketed
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
    {
        return (Vec::new(), true);
    }

    if is_wildcard_host(trimmed) {
        let ips = filter_and_sort_lan_ipv4s(enumerate_up_ipv4_addrs());
        if ips.is_empty() {
            return (Vec::new(), true);
        }
        return (ips.into_iter().map(|ip| ip.to_string()).collect(), false);
    }

    (vec![unbracketed.to_string()], false)
}

/// Normalize a requested relative HTTP path for LAN URL construction (defaults to `"/"`).
pub fn normalize_lan_path(raw: Option<&str>) -> String {
    let clean = raw.unwrap_or("/").split('#').next().unwrap_or("/").trim();
    std::iter::once('/')
        .chain(
            clean
                .chars()
                .filter(|c| !c.is_control())
                .skip_while(|&c| c == '/'),
        )
        .collect()
}

fn percent_encode_fragment(raw: &str) -> String {
    const UNRESERVED: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'.')
        .remove(b'_')
        .remove(b'~');
    percent_encoding::utf8_percent_encode(raw, UNRESERVED).to_string()
}

fn build_target_url(
    host: &str,
    port: u16,
    normalized_path: &str,
    encoded_fragment_token: Option<&str>,
) -> String {
    let url_host = format_url_host(host);
    match encoded_fragment_token {
        Some(tok) => format!("http://{}:{}{}#t={}", url_host, port, normalized_path, tok),
        None => format!("http://{}:{}{}", url_host, port, normalized_path),
    }
}

/// Build the full LAN URL & QR payload using discovered local network interfaces.
pub fn build_lan_urls(
    cfg: &ServerConfig,
    path: Option<&str>,
    include_admin_token: bool,
) -> LanUrlsPayload {
    let (hosts, local_only) = discover_lan_hosts(&cfg.host);
    build_lan_urls_with_hosts(cfg, path, include_admin_token, hosts, local_only)
}

/// Deterministic builder accepting pre-resolved hosts for unit testing and custom discovery.
pub fn build_lan_urls_with_hosts(
    cfg: &ServerConfig,
    path: Option<&str>,
    include_admin_token: bool,
    hosts: Vec<String>,
    local_only: bool,
) -> LanUrlsPayload {
    let normalized_path = normalize_lan_path(path);
    let encoded_token = if include_admin_token && cfg.security_mode.is_strict() {
        cfg.trimmed_admin_token().map(percent_encode_fragment)
    } else {
        None
    };

    let local_host = connect_host(&cfg.host);
    let local_url = build_target_url(
        local_host,
        cfg.port,
        &normalized_path,
        encoded_token.as_deref(),
    );

    let urls = hosts
        .into_iter()
        .map(|ip| {
            let url = build_target_url(&ip, cfg.port, &normalized_path, encoded_token.as_deref());
            let (qr_svg, terminal_qr) = render_qr(&url).unwrap_or_else(|e| {
                log::warn!("Failed to render LAN QR code for '{}': {}", url, e);
                (String::new(), String::new())
            });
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
        path: normalized_path,
        local_url,
        urls,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_private_ipv4_filtering_and_priority_sorting() {
        let inputs = vec![
            Ipv4Addr::new(8, 8, 8, 8),       // public -> excluded
            Ipv4Addr::new(127, 0, 0, 1),     // loopback -> excluded
            Ipv4Addr::new(169, 254, 10, 5),  // link-local -> excluded
            Ipv4Addr::new(100, 64, 1, 2),    // CGNAT -> excluded
            Ipv4Addr::new(172, 17, 0, 1),    // Docker default bridge -> excluded
            Ipv4Addr::new(172, 17, 255, 2),  // Docker default bridge -> excluded
            Ipv4Addr::new(172, 15, 0, 1),    // outside 172.16/12 -> excluded
            Ipv4Addr::new(172, 32, 0, 1),    // outside 172.16/12 -> excluded
            Ipv4Addr::new(172, 20, 10, 4),   // 172.16/12 (non-17) -> priority 2
            Ipv4Addr::new(172, 18, 0, 2),    // 172.16/12 just above Docker -> priority 2
            Ipv4Addr::new(10, 0, 2, 15),     // 10/8 -> priority 1
            Ipv4Addr::new(192, 168, 50, 10), // 192.168/16 -> priority 0
            Ipv4Addr::new(192, 168, 1, 88),  // 192.168/16 -> priority 0 (sorts before .50)
            Ipv4Addr::new(192, 168, 1, 88),  // duplicate -> deduped
            Ipv4Addr::new(172, 16, 0, 9),    // 172.16/12 -> priority 2 (before .20)
            Ipv4Addr::new(172, 31, 255, 10), // 172.16/12 upper bound -> priority 2
        ];

        for (octets, expected) in [
            ([192, 168, 0, 1], true),
            ([10, 255, 255, 254], true),
            ([172, 16, 0, 1], true),
            ([172, 17, 0, 1], false),
            ([172, 18, 0, 1], true),
            ([172, 15, 255, 255], false),
            ([172, 32, 0, 1], false),
        ] {
            assert_eq!(is_lan_private_ipv4(Ipv4Addr::from(octets)), expected);
        }

        let sorted = filter_and_sort_lan_ipv4s(inputs);
        assert_eq!(
            sorted,
            vec![
                Ipv4Addr::new(192, 168, 1, 88),
                Ipv4Addr::new(192, 168, 50, 10),
                Ipv4Addr::new(10, 0, 2, 15),
                Ipv4Addr::new(172, 16, 0, 9),
                Ipv4Addr::new(172, 18, 0, 2),
                Ipv4Addr::new(172, 20, 10, 4),
                Ipv4Addr::new(172, 31, 255, 10),
            ]
        );
    }

    #[test]
    fn test_discover_lan_hosts_dispatch_modes() {
        for (host, expected_hosts, expected_local) in [
            ("127.0.0.1", vec![], true),
            ("localhost", vec![], true),
            ("::1", vec![], true),
            ("[::1]", vec![], true),
            ("192.168.31.100", vec!["192.168.31.100"], false),
            ("[fe80::1]", vec!["fe80::1"], false),
        ] {
            let expected = (
                expected_hosts.into_iter().map(str::to_string).collect(),
                expected_local,
            );
            assert_eq!(discover_lan_hosts(host), expected, "host={host}");
        }
    }

    #[test]
    fn test_normalize_lan_path_and_build_urls_with_modes() {
        for (raw, expected) in [
            (None, "/"),
            (Some(""), "/"),
            (Some("///list/"), "/list/"),
            (Some("///"), "/"),
            (Some("/\x00/foo\n#bar"), "/foo"),
            (Some("plugin/m#frag"), "/plugin/m"),
            (Some("game24/m?foo=1#old"), "/game24/m?foo=1"),
        ] {
            assert_eq!(normalize_lan_path(raw), expected, "raw={raw:?}");
        }

        let mut open_cfg = ServerConfig {
            host: "0.0.0.0".to_string(),
            port: 3838,
            security_mode: SecurityMode::Open,
            admin_token: Some("tok#123".to_string()),
            ..Default::default()
        };

        let open_payload = build_lan_urls_with_hosts(
            &open_cfg,
            Some("/game24/m"),
            true,
            vec!["192.168.1.20".to_string(), "10.0.0.5".to_string()],
            false,
        );
        assert!(!open_payload.local_only);
        assert_eq!(open_payload.security_mode, SecurityMode::Open);
        assert_eq!(open_payload.path, "/game24/m");
        assert_eq!(open_payload.local_url, "http://localhost:3838/game24/m");
        assert_eq!(open_payload.urls.len(), 2);
        assert_eq!(
            open_payload.urls[0].url,
            "http://192.168.1.20:3838/game24/m"
        );
        assert!(open_payload.urls[0].qr_svg.contains("<svg"));
        assert!(!open_payload.urls[0].terminal_qr.is_empty());

        // Strict mode appends `#t=<admin_token>` when `include_admin_token` is true
        open_cfg.security_mode = SecurityMode::Strict;
        let strict_with_tok = build_lan_urls_with_hosts(
            &open_cfg,
            None,
            true,
            vec!["192.168.1.20".to_string()],
            false,
        );
        assert_eq!(
            strict_with_tok.local_url,
            "http://localhost:3838/#t=tok%23123"
        );
        assert_eq!(
            strict_with_tok.urls[0].url,
            "http://192.168.1.20:3838/#t=tok%23123"
        );
        assert!(strict_with_tok.urls[0].qr_svg.contains("<svg"));

        // Strict mode without token permission omits `#t=`
        let strict_no_tok = build_lan_urls_with_hosts(
            &open_cfg,
            None,
            false,
            vec!["192.168.1.20".to_string()],
            false,
        );
        assert_eq!(strict_no_tok.urls[0].url, "http://192.168.1.20:3838/");

        // Loopback host returns local_only = true and empty urls
        let loopback_cfg = ServerConfig {
            host: "127.0.0.1".to_string(),
            port: 3939,
            ..Default::default()
        };
        let loopback_payload = build_lan_urls(&loopback_cfg, None, true);
        assert!(loopback_payload.local_only);
        assert!(loopback_payload.urls.is_empty());
        assert_eq!(loopback_payload.local_url, "http://127.0.0.1:3939/");
    }
}
