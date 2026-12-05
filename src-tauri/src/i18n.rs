use dambo_core::state::normalize_locale;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;

pub const LOCALE_ZH_CN: &str = "zh-CN";
pub const LOCALE_JA: &str = "ja";
pub const LOCALE_EN: &str = "en";

pub const SUPPORTED_LOCALES: &[(&str, &str)] = &[
    (LOCALE_ZH_CN, "简体中文"),
    (LOCALE_JA, "日本語"),
    (LOCALE_EN, "English"),
];

fn dicts() -> &'static [HashMap<String, String>; 3] {
    static DICTS: OnceLock<[HashMap<String, String>; 3]> = OnceLock::new();
    DICTS.get_or_init(|| {
        [
            (include_str!("../locales/zh-CN.json"), "zh-CN.json"),
            (include_str!("../locales/ja.json"), "ja.json"),
            (include_str!("../locales/en.json"), "en.json"),
        ]
        .map(|(raw, name)| {
            serde_json::from_str(raw)
                .unwrap_or_else(|e| panic!("Invalid embedded locale dictionary {name}: {e}"))
        })
    })
}

#[derive(Clone, Debug, Serialize)]
pub struct I18nPayload {
    pub locale: &'static str,
    pub messages: &'static HashMap<String, String>,
}

/// Detect the operating system UI language (`zh*` -> `"zh-CN"`, `ja*` -> `"ja"`, fallback `"en"`).
pub fn detect_system_locale() -> &'static str {
    if let Some(norm) = ["LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG"]
        .into_iter()
        .find_map(|var| std::env::var(var).ok().and_then(|v| normalize_locale(&v)))
    {
        return norm;
    }

    #[cfg(target_os = "macos")]
    if let Ok(output) = std::process::Command::new("defaults")
        .args(["read", "-g", "AppleLanguages"])
        .output()
        && output.status.success()
        && let Some(norm) = String::from_utf8_lossy(&output.stdout)
            .lines()
            .find_map(|line| {
                normalize_locale(
                    line.trim()
                        .trim_matches(|c| matches!(c, '"' | ',' | '(' | ')')),
                )
            })
    {
        return norm;
    }

    LOCALE_EN
}

/// Resolve active locale preferring persisted `stored` override, otherwise OS detection.
pub fn resolve_locale(stored: Option<&str>) -> &'static str {
    stored
        .and_then(normalize_locale)
        .unwrap_or_else(detect_system_locale)
}

pub fn messages(locale: &str) -> &'static HashMap<String, String> {
    let [zh, ja, en] = dicts();
    match normalize_locale(locale).unwrap_or(LOCALE_EN) {
        LOCALE_ZH_CN => zh,
        LOCALE_JA => ja,
        _ => en,
    }
}

pub fn t<'a>(locale: &str, key: &'a str) -> &'a str {
    messages(locale)
        .get(key)
        .or_else(|| dicts()[2].get(key))
        .map_or(key, String::as_str)
}

pub(crate) fn scene_display_name<'a>(
    locale: &str,
    preset_key: Option<&str>,
    fallback: &'a str,
) -> &'a str {
    match preset_key {
        Some("chat") => t(locale, "scene.preset_chat"),
        Some("game") => t(locale, "scene.preset_game"),
        Some("singing") => t(locale, "scene.preset_singing"),
        Some("watch") => t(locale, "scene.preset_watch"),
        _ => fallback,
    }
}

pub fn t_fmt(locale: &str, key: &str, args: &[(&str, &str)]) -> String {
    let template = t(locale, key);
    let mut out = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        let after_open = &rest[open + 1..];
        let Some(delim) = after_open.find(['{', '}']) else {
            out.push_str(&rest[open..]);
            rest = "";
            break;
        };
        if after_open.as_bytes()[delim] == b'{' {
            out.push_str(&rest[open..open + 1 + delim]);
            rest = &after_open[delim..];
            continue;
        }
        let name = &after_open[..delim];
        if let Some(&(_, val)) = args.iter().find(|&&(k, _)| k == name) {
            out.push_str(val);
        } else {
            out.push_str(&rest[open..open + 1 + delim + 1]);
        }
        rest = &after_open[delim + 1..];
    }
    out.push_str(rest);
    out
}

pub fn build_payload(locale: &str) -> I18nPayload {
    let norm = normalize_locale(locale).unwrap_or(LOCALE_EN);
    I18nPayload {
        locale: norm,
        messages: messages(norm),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn test_locale_dictionaries_have_identical_non_empty_keys() {
        let [zh_map, ja_map, en_map] = dicts();
        let zh: BTreeSet<&String> = zh_map.keys().collect();
        let ja: BTreeSet<&String> = ja_map.keys().collect();
        let en: BTreeSet<&String> = en_map.keys().collect();

        assert_eq!(zh, ja, "zh-CN.json and ja.json key sets must match");
        assert_eq!(zh, en, "zh-CN.json and en.json key sets must match");
        assert!(!zh.is_empty());

        for (name, map) in [("zh-CN", zh_map), ("ja", ja_map), ("en", en_map)] {
            for (k, v) in map {
                assert!(
                    !v.trim().is_empty(),
                    "Locale {name} has empty translation for key '{k}'"
                );
            }
        }
    }

    #[test]
    fn test_t_and_t_fmt_substitution() {
        assert_eq!(t(LOCALE_ZH_CN, "tray.plugin_menu"), "插件");
        assert_eq!(t(LOCALE_JA, "tray.plugin_menu"), "プラグイン");
        assert_eq!(t(LOCALE_EN, "tray.plugin_menu"), "Plugins");
        assert_eq!(t(LOCALE_EN, "missing.key"), "missing.key");
        assert_eq!(
            t_fmt(
                LOCALE_ZH_CN,
                "tray.tooltip_live",
                &[("room", "21452505(主播A)")]
            ),
            "Dambo · 21452505(主播A) · 直播中"
        );
        assert_eq!(
            t_fmt(LOCALE_JA, "plugin.trigger_label", &[("count", "3")]),
            "プラグイン (3)"
        );
        assert_eq!(
            t_fmt(
                LOCALE_EN,
                "{a}-{a} {unknown} {nest {a}} {} {unclosed",
                &[("a", "{b}"), ("b", "NOPE")]
            ),
            "{b}-{b} {unknown} {nest {b}} {} {unclosed"
        );
    }
}
