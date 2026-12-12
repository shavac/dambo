use dambo_core::state::normalize_locale;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;

pub(crate) const LOCALE_ZH_CN: &str = "zh-CN";
pub(crate) const LOCALE_JA: &str = "ja";
pub(crate) const LOCALE_EN: &str = "en";

pub(crate) const SUPPORTED_LOCALES: &[(&str, &str)] = &[
    (LOCALE_ZH_CN, "简体中文"),
    (LOCALE_JA, "日本語"),
    (LOCALE_EN, "English"),
];

const SCENE_PRESET_I18N_KEYS: &[(&str, &str)] = &[
    ("chat", "scene.preset_chat"),
    ("game", "scene.preset_game"),
    ("sing", "scene.preset_sing"),
    ("watch", "scene.preset_watch"),
    ("dashboard", "scene.preset_dashboard"),
];

pub(crate) fn dicts() -> &'static [HashMap<String, String>; 3] {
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
pub(crate) struct I18nPayload {
    pub(crate) locale: &'static str,
    pub(crate) messages: &'static HashMap<String, String>,
}

/// Detect the operating system UI language (`zh*` -> `"zh-CN"`, `ja*` -> `"ja"`, fallback `"en"`).
pub(crate) fn detect_system_locale() -> &'static str {
    ["LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG"]
        .into_iter()
        .find_map(|var| std::env::var(var).ok().and_then(|v| normalize_locale(&v)))
        .or_else(|| sys_locale::get_locale().and_then(|v| normalize_locale(&v)))
        .unwrap_or(LOCALE_EN)
}

/// Resolve active locale preferring persisted `stored` override, otherwise OS detection.
pub(crate) fn resolve_locale(stored: Option<&str>) -> &'static str {
    stored
        .and_then(normalize_locale)
        .unwrap_or_else(detect_system_locale)
}

pub(crate) fn messages(locale: &str) -> &'static HashMap<String, String> {
    let [zh, ja, en] = dicts();
    match normalize_locale(locale).unwrap_or(LOCALE_EN) {
        LOCALE_ZH_CN => zh,
        LOCALE_JA => ja,
        _ => en,
    }
}

pub(crate) fn t<'a>(locale: &str, key: &'a str) -> &'a str {
    messages(locale)
        .get(key)
        .or_else(|| dicts()[2].get(key))
        .map_or(key, String::as_str)
}

fn title_case_slug(raw: &str) -> String {
    raw.trim()
        .split(['-', '_'])
        .filter(|s| !s.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_ascii_uppercase(), chars.as_str()),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub(crate) fn scene_display_name(
    locale: &str,
    preset_key: Option<&str>,
    slug: Option<&str>,
    fallback: &str,
) -> String {
    if let Some(translated) = preset_key.and_then(|key| {
        SCENE_PRESET_I18N_KEYS
            .iter()
            .find_map(|&(k, i18n_key)| (k == key).then(|| t(locale, i18n_key)))
    }) {
        return translated.to_string();
    }
    if normalize_locale(locale) == Some(LOCALE_EN)
        && let Some(s) = slug.map(str::trim).filter(|s| !s.is_empty())
    {
        return title_case_slug(s);
    }
    fallback.to_string()
}

pub(crate) fn t_fmt(locale: &str, key: &str, args: &[(&str, &str)]) -> String {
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

pub(crate) fn build_payload(locale: &str) -> I18nPayload {
    let norm = normalize_locale(locale).unwrap_or(LOCALE_EN);
    I18nPayload {
        locale: norm,
        messages: messages(norm),
    }
}
