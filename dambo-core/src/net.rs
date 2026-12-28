use crate::auth::render_qr;
use crate::config::{QrHostMode, SecurityMode, ServerConfig};
use crate::server::{format_url_host, is_wildcard_host};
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
    pub qr_host_mode: QrHostMode,
    pub host: String,
    pub port: u16,
    pub path: String,
    pub local_url: String,
    pub urls: Vec<LanUrlEntry>,
}

/// Returns true for RFC 1918 private LAN IPv4 addresses, excluding virtual/tunnel ranges
/// such as Tailscale CGNAT (`100.64.0.0/10`), Clash/Mihomo TUN (`198.18.0.0/15`),
/// and default Docker bridge (`172.17.0.0/16`).
pub fn is_lan_private_ipv4(ip: Ipv4Addr) -> bool {
    matches!(
        ip.octets(),
        [192, 168, ..] | [10, ..] | [172, 16 | 18..=31, ..]
    )
}

/// Returns true if an interface name clearly belongs to a virtual/tunnel/container NIC.
pub fn is_virtual_interface_name(name: &str) -> bool {
    let low = name.trim().to_ascii_lowercase();
    if low.is_empty() {
        return false;
    }
    const PREFIXES: &[&str] = &[
        "lo",
        "docker",
        "br-",
        "veth",
        "virbr",
        "vmnet",
        "vboxnet",
        "utun",
        "tun",
        "tap",
        "tailscale",
        "wg",
        "mihomo",
        "clash",
        "meta",
        "zt",
        "cni",
        "flannel",
        "podman",
        "awdl",
        "llw",
        "anpi",
        "bridge",
    ];
    if PREFIXES.iter().any(|p| low.starts_with(p)) {
        return true;
    }
    low.contains("vmware")
        || low.contains("virtualbox")
        || low.contains("vethernet")
        || low.contains("hyper-v")
        || low.contains("wsl")
        || low.contains("zerotier")
        || low.contains("tailscale")
        || low.contains("wintun")
        || low.contains("clash")
        || low.contains("mihomo")
        || low.contains("loopback")
}

fn lan_sort_key(ip: Ipv4Addr) -> (u8, [u8; 4]) {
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
}

pub fn filter_and_sort_nic_ipv4s(
    entries: impl IntoIterator<Item = (String, Ipv4Addr)>,
) -> Vec<Ipv4Addr> {
    let mut physical = Vec::new();
    let mut virtual_fallback = Vec::new();
    for (name, ip) in entries {
        if !is_lan_private_ipv4(ip) {
            continue;
        }
        if is_virtual_interface_name(&name) {
            virtual_fallback.push(ip);
        } else {
            physical.push(ip);
        }
    }
    let mut out = if !physical.is_empty() {
        physical
    } else {
        virtual_fallback
    };
    out.sort_by_key(|&ip| lan_sort_key(ip));
    out.dedup();
    out
}

pub fn enumerate_physical_lan_ipv4s() -> Vec<Ipv4Addr> {
    let entries = if_addrs::get_if_addrs()
        .into_iter()
        .flatten()
        .filter(|i| !i.is_loopback())
        .filter_map(|i| match i.addr.ip() {
            IpAddr::V4(v4) => Some((i.name, v4)),
            IpAddr::V6(_) => None,
        });
    filter_and_sort_nic_ipv4s(entries)
}

pub fn is_loopback_only_host(config_host: &str) -> bool {
    let host = config_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']');
    host.is_empty()
        || host.eq_ignore_ascii_case("localhost")
        || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

pub fn format_mdns_hostname(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('.');
    let label = trimmed
        .strip_suffix(".local")
        .or_else(|| trimmed.strip_suffix(".LOCAL"))
        .unwrap_or(trimmed);
    if label.is_empty()
        || label.len() > 63
        || label.eq_ignore_ascii_case("localhost")
        || label.contains('.')
        || label.starts_with('-')
        || label.ends_with('-')
        || !label
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    {
        return None;
    }
    Some(format!("{label}.local"))
}

pub fn discover_mdns_host() -> Option<String> {
    static CACHED: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    CACHED
        .get_or_init(|| {
            if let Ok(raw) = std::fs::read_to_string("/etc/hostname")
                && let Some(h) = format_mdns_hostname(&raw)
            {
                return Some(h);
            }
            for env_key in ["HOSTNAME", "COMPUTERNAME"] {
                if let Ok(raw) = std::env::var(env_key)
                    && let Some(h) = format_mdns_hostname(&raw)
                {
                    return Some(h);
                }
            }
            let out = std::process::Command::new("hostname").output().ok()?;
            if !out.status.success() {
                return None;
            }
            let raw = String::from_utf8_lossy(&out.stdout);
            format_mdns_hostname(&raw)
        })
        .clone()
}

pub fn discover_lan_hosts(config_host: &str) -> (Vec<String>, bool) {
    let trimmed = config_host.trim();
    if is_loopback_only_host(trimmed) {
        return (Vec::new(), true);
    }
    if is_wildcard_host(trimmed) {
        let ips: Vec<String> = enumerate_physical_lan_ipv4s()
            .into_iter()
            .map(|ip| ip.to_string())
            .collect();
        let empty = ips.is_empty();
        return (ips, empty);
    }
    let host = trimmed.trim_start_matches('[').trim_end_matches(']');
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

fn encode_admin_token(cfg: &ServerConfig, include_admin_token: bool) -> Option<String> {
    const UNRESERVED: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'.')
        .remove(b'_')
        .remove(b'~');
    (include_admin_token && cfg.security_mode.is_strict())
        .then(|| cfg.trimmed_admin_token())
        .flatten()
        .map(|s| percent_encoding::utf8_percent_encode(s, UNRESERVED).to_string())
}

fn build_target_url(host: &str, port: u16, path: &str, token: Option<&str>) -> String {
    let h = format_url_host(host);
    match token {
        Some(tok) => format!("http://{h}:{port}{path}#t={tok}"),
        None => format!("http://{h}:{port}{path}"),
    }
}

pub fn local_127_url(port: u16, path: Option<&str>, token: Option<&str>) -> String {
    let norm = normalize_lan_path(path);
    build_target_url("127.0.0.1", port, &norm, token)
}

/// Resolve the primary external URL following `cfg.qr_host_mode`:
/// - `mdns` (default): `http://<hostname>.local:<port><path>` -> physical LAN IPv4 -> `127.0.0.1`
/// - `lan_ip`: physical LAN IPv4 -> `127.0.0.1`
/// - `localhost`: `http://127.0.0.1:<port><path>`
pub fn resolve_external_url(
    cfg: &ServerConfig,
    path: Option<&str>,
    include_admin_token: bool,
) -> String {
    let payload = build_lan_urls(cfg, path, include_admin_token);
    payload
        .urls
        .first()
        .map(|u| u.url.clone())
        .unwrap_or(payload.local_url)
}

pub fn build_lan_urls(
    cfg: &ServerConfig,
    path: Option<&str>,
    include_admin_token: bool,
) -> LanUrlsPayload {
    let (lan_hosts, lan_empty) = discover_lan_hosts(&cfg.host);
    let mdns = if cfg.qr_host_mode == QrHostMode::Mdns && !is_loopback_only_host(&cfg.host) {
        discover_mdns_host()
    } else {
        None
    };
    build_lan_urls_with_resolved(cfg, path, include_admin_token, mdns, lan_hosts, lan_empty)
}

pub fn build_lan_urls_with_resolved(
    cfg: &ServerConfig,
    path: Option<&str>,
    include_admin_token: bool,
    mdns_host: Option<String>,
    lan_hosts: Vec<String>,
    lan_empty: bool,
) -> LanUrlsPayload {
    let norm = normalize_lan_path(path);
    let tok = encode_admin_token(cfg, include_admin_token);
    let local_url = build_target_url("127.0.0.1", cfg.port, &norm, tok.as_deref());

    let (hosts, local_only): (Vec<String>, bool) = match cfg.qr_host_mode {
        QrHostMode::Localhost => (vec!["127.0.0.1".into()], true),
        QrHostMode::LanIp => {
            if lan_empty || lan_hosts.is_empty() {
                (vec!["127.0.0.1".into()], true)
            } else {
                (lan_hosts, false)
            }
        }
        QrHostMode::Mdns => {
            if let Some(m) = mdns_host.filter(|_| !lan_empty) {
                (vec![m], false)
            } else if !lan_empty && !lan_hosts.is_empty() {
                (lan_hosts, false)
            } else {
                (vec!["127.0.0.1".into()], true)
            }
        }
    };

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
        qr_host_mode: cfg.qr_host_mode,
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
    fn test_lan_ipv4_filter_virtual_nic_and_mdns_modes() {
        let entries = vec![
            ("tailscale0".into(), Ipv4Addr::new(100, 64, 0, 5)),
            ("Mihomo".into(), Ipv4Addr::new(198, 18, 0, 1)),
            ("docker0".into(), Ipv4Addr::new(172, 17, 0, 1)),
            ("vmnet8".into(), Ipv4Addr::new(192, 168, 200, 1)),
            ("en0".into(), Ipv4Addr::new(192, 168, 1, 8)),
            ("eth0".into(), Ipv4Addr::new(10, 0, 2, 15)),
        ];
        assert_eq!(
            filter_and_sort_nic_ipv4s(entries),
            vec![Ipv4Addr::new(192, 168, 1, 8), Ipv4Addr::new(10, 0, 2, 15)]
        );
        assert_eq!(
            format_mdns_hostname("My-MacBook.local"),
            Some("My-MacBook.local".into())
        );
        assert_eq!(format_mdns_hostname("localhost"), None);

        let cfg = ServerConfig {
            security_mode: SecurityMode::Strict,
            admin_token: Some("tok#1".into()),
            qr_host_mode: QrHostMode::Mdns,
            ..Default::default()
        };
        let p = build_lan_urls_with_resolved(
            &cfg,
            Some("/canvas/s?preset=chat"),
            true,
            Some("studio.local".into()),
            vec!["192.168.1.20".into()],
            false,
        );
        assert_eq!(
            p.urls[0].url,
            "http://studio.local:3838/canvas/s?preset=chat#t=tok%231"
        );
        assert!(p.urls[0].qr_svg.contains("<svg"));

        // mDNS fallback to LAN IP when hostname unavailable
        let p2 = build_lan_urls_with_resolved(
            &cfg,
            Some("/canvas/"),
            false,
            None,
            vec!["192.168.1.20".into()],
            false,
        );
        assert_eq!(p2.urls[0].url, "http://192.168.1.20:3838/canvas/");

        // Localhost mode
        let cfg_lo = ServerConfig {
            qr_host_mode: QrHostMode::Localhost,
            ..Default::default()
        };
        let p3 = build_lan_urls_with_resolved(
            &cfg_lo,
            Some("/canvas/"),
            false,
            Some("studio.local".into()),
            vec!["192.168.1.20".into()],
            false,
        );
        assert_eq!(p3.urls[0].url, "http://127.0.0.1:3838/canvas/");
        assert!(p3.local_only);
    }
}
