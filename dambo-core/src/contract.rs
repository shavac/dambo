use crate::plugin::{
    ExportStoreKind, ExportVariableAccess, ExportedTopicSpec, ExportedVariableSpec, PluginInfo,
};
use pekv_web::{DataType, TopicMeta};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashSet};
use std::fmt::Write;

const SKILL_NEW_EN: &str = include_str!("../../skills/DAMBO_NEW_PLUGIN/SKILL.md");
const SKILL_NEW_ZH: &str = include_str!("../../skills/DAMBO_NEW_PLUGIN/SKILL.zh-CN.md");
const SKILL_NEW_JA: &str = include_str!("../../skills/DAMBO_NEW_PLUGIN/SKILL.ja.md");

const SKILL_EDIT_EN: &str = include_str!("../../skills/DAMBO_EDIT_PLUGIN/SKILL.md");
const SKILL_EDIT_ZH: &str = include_str!("../../skills/DAMBO_EDIT_PLUGIN/SKILL.zh-CN.md");
const SKILL_EDIT_JA: &str = include_str!("../../skills/DAMBO_EDIT_PLUGIN/SKILL.ja.md");

const SKILL_LANG_ALIASES: &[(&[&str], &str)] = &[
    (&["zh", "zh-cn", "zh_cn", "zh-hans"], "zh-CN"),
    (&["ja", "ja-jp", "ja_jp"], "ja"),
];

const SKILL_WIZARDS: &[(&[&str], &str, &str, &str)] = &[
    (
        &["new", "create", "dambo_new_plugin"],
        "DAMBO_NEW_PLUGIN",
        "zh-CN",
        SKILL_NEW_ZH,
    ),
    (
        &["new", "create", "dambo_new_plugin"],
        "DAMBO_NEW_PLUGIN",
        "ja",
        SKILL_NEW_JA,
    ),
    (
        &["new", "create", "dambo_new_plugin"],
        "DAMBO_NEW_PLUGIN",
        "en",
        SKILL_NEW_EN,
    ),
    (
        &["edit", "upgrade", "dambo_edit_plugin"],
        "DAMBO_EDIT_PLUGIN",
        "zh-CN",
        SKILL_EDIT_ZH,
    ),
    (
        &["edit", "upgrade", "dambo_edit_plugin"],
        "DAMBO_EDIT_PLUGIN",
        "ja",
        SKILL_EDIT_JA,
    ),
    (
        &["edit", "upgrade", "dambo_edit_plugin"],
        "DAMBO_EDIT_PLUGIN",
        "en",
        SKILL_EDIT_EN,
    ),
];

/// Return `(skill_name, resolved_lang, lightweight_markdown)` for the embedded trilingual
/// plugin creation/editing wizard (`kind` = `"new"` | `"edit"`).
///
/// Intentionally returns ONLY the lightweight `SKILL*.md` instructions (never embeds
/// `PLUGIN_SPEC.md`) so clipboard copy from `/admin/plugins` remains compact.
#[must_use]
pub fn get_embedded_skill_wizard(
    kind: &str,
    lang: Option<&str>,
) -> Option<(&'static str, &'static str, &'static str)> {
    let raw_lang = lang.map(str::trim).unwrap_or("en");
    let resolved_lang = SKILL_LANG_ALIASES
        .iter()
        .find_map(|&(aliases, canonical)| {
            aliases
                .iter()
                .any(|a| raw_lang.eq_ignore_ascii_case(a))
                .then_some(canonical)
        })
        .unwrap_or("en");

    let trimmed_kind = kind.trim();
    SKILL_WIZARDS
        .iter()
        .find(|&&(kinds, _, loc, _)| {
            loc == resolved_lang && kinds.iter().any(|k| trimmed_kind.eq_ignore_ascii_case(k))
        })
        .map(|&(_, name, loc, md)| (name, loc, md))
}

/// Unified view of a plugin's subscribable Topic combining static `plugin.json` `exports.topics`
/// metadata with live `redb` runtime visibility state.
#[derive(Clone, Debug, serde::Serialize, PartialEq)]
pub struct ResolvedExportedTopic {
    pub name: String,
    pub public: bool,
    pub declared: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_schema: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload_example: Option<Value>,
}

/// Merge static `exports.topics` declarations with live `TopicMeta` from `redb`.
///
/// Runtime `TopicMeta.public` takes precedence (so user toggles in the management UI are reflected
/// immediately), while static `payload_schema`, `payload_example`, and fallback `description` are preserved.
#[must_use]
pub fn merge_exported_topics(
    declared: &[ExportedTopicSpec],
    runtime_topics: &[TopicMeta],
) -> Vec<ResolvedExportedTopic> {
    let runtime_map: BTreeMap<&str, &TopicMeta> = runtime_topics
        .iter()
        .map(|t| (t.name.as_str(), t))
        .collect();
    let declared_names: HashSet<&str> = declared.iter().map(|s| s.name.as_str()).collect();

    declared
        .iter()
        .map(|spec| {
            let rt = runtime_map.get(spec.name.as_str()).copied();
            ResolvedExportedTopic {
                name: spec.name.clone(),
                public: rt.map_or(spec.public, |t| t.public),
                declared: true,
                description: rt
                    .and_then(|t| t.description.as_deref())
                    .filter(|s| !s.trim().is_empty())
                    .map(ToString::to_string)
                    .or_else(|| spec.description.clone()),
                payload_schema: spec.payload_schema.clone(),
                payload_example: spec.payload_example.clone(),
            }
        })
        .chain(
            runtime_topics
                .iter()
                .filter(|rt| {
                    rt.name != crate::scene::SCENE_CONFIG_WATCH_TOPIC
                        && !declared_names.contains(rt.name.as_str())
                })
                .map(|rt| ResolvedExportedTopic {
                    name: rt.name.clone(),
                    public: rt.public,
                    declared: false,
                    description: rt.description.clone().filter(|s| !s.trim().is_empty()),
                    payload_schema: None,
                    payload_example: None,
                }),
        )
        .collect()
}

fn infer_json_schema_from_value(val: &Value) -> Value {
    match val {
        Value::Null => json!({ "type": "null" }),
        Value::Bool(_) => json!({ "type": "boolean" }),
        Value::Number(n) if n.is_i64() || n.is_u64() => json!({ "type": "integer" }),
        Value::Number(_) => json!({ "type": "number" }),
        Value::String(_) => json!({ "type": "string" }),
        Value::Array(items) => {
            let mut obj = Map::from_iter([("type".into(), json!("array"))]);
            if let Some(first) = items.first() {
                obj.insert("items".into(), infer_json_schema_from_value(first));
            }
            Value::Object(obj)
        }
        Value::Object(map) => {
            let props: Map<String, Value> = map
                .iter()
                .map(|(k, v)| (k.clone(), infer_json_schema_from_value(v)))
                .collect();
            let required: Vec<Value> = map
                .iter()
                .filter(|(_, v)| !v.is_null())
                .map(|(k, _)| Value::String(k.clone()))
                .collect();
            let mut obj = Map::from_iter([
                ("type".into(), json!("object")),
                ("properties".into(), Value::Object(props)),
            ]);
            if !required.is_empty() {
                obj.insert("required".into(), Value::Array(required));
            }
            Value::Object(obj)
        }
    }
}

fn fallback_schema_for_data_type(data_type: Option<DataType>) -> Value {
    match data_type {
        Some(DataType::Number) => json!({ "type": "number" }),
        Some(DataType::String | DataType::Enum) => json!({ "type": "string" }),
        Some(DataType::Bool) => json!({ "type": "boolean" }),
        Some(DataType::List) => json!({ "type": "array" }),
        Some(DataType::Struct) => json!({ "type": "object" }),
        _ => json!({}),
    }
}

fn resolve_variable_schema(var: &ExportedVariableSpec) -> Value {
    var.schema
        .clone()
        .or_else(|| var.example.as_ref().map(infer_json_schema_from_value))
        .unwrap_or_else(|| fallback_schema_for_data_type(var.data_type))
}

fn resolve_topic_schema(topic: &ResolvedExportedTopic) -> Value {
    topic
        .payload_schema
        .clone()
        .or_else(|| {
            topic
                .payload_example
                .as_ref()
                .map(infer_json_schema_from_value)
        })
        .unwrap_or_else(|| json!({ "type": "object" }))
}

fn push_json_block(md: &mut String, label: &str, val: &Value) {
    let pretty = serde_json::to_string_pretty(val).unwrap_or_else(|_| val.to_string());
    let _ = writeln!(md, "- **{label}**:\n```json\n{pretty}\n```");
}

/// Render an AI-friendly Markdown integration contract for `info` and its live `runtime_topics`
/// in the standard 3-part format: **Markdown brief + JSON Schema + SDK call examples**.
#[must_use]
#[cfg(test)]
pub(crate) fn render_plugin_ai_contract(info: &PluginInfo, runtime_topics: &[TopicMeta]) -> String {
    let topics = merge_exported_topics(&info.exports.topics, runtime_topics);
    render_plugin_ai_contract_with_topics(info, &topics)
}

#[must_use]
pub(crate) fn render_plugin_ai_contract_with_topics(
    info: &PluginInfo,
    topics: &[ResolvedExportedTopic],
) -> String {
    let mut md = String::new();
    let display_title = info.display_title();
    let desc_line = info
        .description
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map_or(String::new(), |d| format!("- **插件简介**: {d}\n"));

    let _ = write!(
        md,
        r"# Dambo 插件 AI 联动契约：{display_title}

> 由 Dambo 基于 `plugin.json` 与运行时状态自动导出（标准三段式：简短说明 + JSON Schema + SDK 调用示例），可直接粘贴给 AI 助手用于跨插件联动开发。

## 1. 目标插件标识与边界

- **插件名称**: {display_title}
- **调用目标标识 (`target`)**: `{name}`（`plugin_id`: `{plugin_id}`，`namedomain`: `{namedomain}`，版本 `v{version}`）
{desc_line}- **权限策略说明**: Dambo 的 `open` / `strict` 仅控制基于 IP 的管理端网络访问边界；跨插件变量读写与受控 Topic（`public: false`）订阅在**任何模式下**均须经用户在 `/admin/acl` 或 `/{name}/m` 明确 `approve` 授权，不会自动放行。

## 2. 对外暴露的状态变量（`exports.variables`）

",
        name = info.name,
        plugin_id = info.plugin_id,
        namedomain = info.namedomain,
        version = info.version,
    );

    if info.exports.variables.is_empty() {
        md.push_str("_该插件未在 `plugin.json` 中声明对外开放的状态变量。_\n\n");
    } else {
        for (idx, var) in info.exports.variables.iter().enumerate() {
            let acl_res = var.acl_resource();
            let acl_level = var.access.as_str();
            let access_label = match var.access {
                ExportVariableAccess::Write => "可写入 (write，必须用户 approve 授权)",
                ExportVariableAccess::Read => "只读 (read，必须用户 approve 授权)",
            };
            let store_api = match var.store {
                ExportStoreKind::Persist => "Dambo.storage",
                ExportStoreKind::Memory => "Dambo.memory",
            };
            let key_suffix = if var.key_pattern {
                "（键名模板）"
            } else {
                ""
            };
            let var_desc = var
                .description
                .as_deref()
                .map_or(String::new(), |d| format!("- **用途说明**: {d}\n"));

            let _ = write!(
                md,
                "### 2.{idx} `{store}:{ns}` / {key}\n\
                 - **存储与键名**: `{store}` -> 命名空间 `{ns}` -> 键 `{key}`{key_suffix}\n\
                 - **权限边界**: {access_label} -> ACL 资源 `{acl_res}`，申请等级 `{acl_level}`\n\
                 {var_desc}",
                idx = idx + 1,
                store = var.store.as_str(),
                ns = var.namespace,
                key = var.key,
            );

            push_json_block(&mut md, "JSON Schema", &resolve_variable_schema(var));
            if let Some(example) = &var.example {
                push_json_block(&mut md, "数据示例", example);
            }

            let sample_key = if var.key_pattern {
                var.key.replace(['<', '>'], "")
            } else {
                var.key.clone()
            };
            let body = if var.access == ExportVariableAccess::Write {
                format!(
                    r"if (!perm || perm.effective_level !== 'write') {{
    await Dambo.acl.request(TARGET, {{ resource: RESOURCE, level: 'write', reason: '联动写入 {ns}' }});
    // 提示主播前往 /admin/acl 或 /{name}/m approve 后自动重试
}} else {{
    await {store_api}.of(TARGET).set('{ns}', '{sample_key}', /* value */);
}}",
                    ns = var.namespace,
                    name = info.name,
                )
            } else {
                format!(
                    r"if (!perm || (perm.effective_level !== 'read' && perm.effective_level !== 'write')) {{
    await Dambo.acl.request(TARGET, {{ resource: RESOURCE, level: 'read', reason: '联动读取 {ns}' }});
    // 提示主播前往 /admin/acl 或 /{name}/m approve 后自动重试
}} else {{
    const data = await {store_api}.of(TARGET).list('{ns}');
    const off = {store_api}.of(TARGET).watch('{ns}', (ev) => {{ /* 实时更新 */ }});
}}",
                    ns = var.namespace,
                    name = info.name,
                )
            };

            let _ = write!(
                md,
                "- **SDK 调用示例（`/sdk/dambo.js` v2.0.0）**:\n\
                 ```javascript\n\
                 const TARGET = '{name}';\n\
                 const RESOURCE = '{acl_res}';\n\
                 const perm = await Dambo.acl.check(TARGET, RESOURCE);\n\
                 {body}\n\
                 ```\n\n",
                name = info.name,
            );
        }
    }

    md.push_str("## 3. 对外暴露的可订阅 Topic（`exports.topics`）\n\n");
    if topics.is_empty() {
        md.push_str("_该插件当前未声明或发布任何对外 Topic。_\n\n");
    } else {
        for (idx, topic) in topics.iter().enumerate() {
            let acl_res = format!("topic:{}", topic.name);
            let perm_label = if topic.public {
                "公开订阅 (`public: true`，无需审批，可直接订阅)"
            } else {
                "受控订阅 (`public: false`，必须经用户 approve 授权 `subscribe`)"
            };
            let acl_line = if topic.public {
                String::new()
            } else {
                format!("- **ACL 资源**: `{acl_res}`，申请等级 `subscribe`\n")
            };
            let topic_desc = topic
                .description
                .as_deref()
                .map_or(String::new(), |d| format!("- **事件说明**: {d}\n"));

            let _ = write!(
                md,
                "### 3.{idx} `{topic_name}`\n\
                 - **权限边界**: {perm_label}\n\
                 {acl_line}{topic_desc}",
                idx = idx + 1,
                topic_name = topic.name,
            );

            push_json_block(&mut md, "Payload JSON Schema", &resolve_topic_schema(topic));
            if let Some(example) = &topic.payload_example {
                push_json_block(&mut md, "Payload 示例", example);
            }

            let snippet = if topic.public {
                format!(
                    r"const off = Dambo.topics.subscribe('{name}', '{topic_name}', (msg) => {{
    // msg: {{ owner, topic, payload, ts }}
    console.log(msg.payload);
}});",
                    name = info.name,
                    topic_name = topic.name,
                )
            } else {
                format!(
                    r"const TARGET = '{name}';
const RESOURCE = '{acl_res}';
let offTopic = null;
async function ensureSubscribe() {{
    const perm = await Dambo.acl.check(TARGET, RESOURCE);
    if (perm && perm.effective_level === 'subscribe') {{
        if (!offTopic) offTopic = Dambo.topics.subscribe(TARGET, '{topic_name}', (msg) => {{ console.log(msg.payload); }});
        return true;
    }}
    await Dambo.acl.request(TARGET, {{ resource: RESOURCE, level: 'subscribe', reason: '订阅受控 Topic {topic_name}' }});
    return false; // 等待主播在 /admin/acl 或 /{name}/m approve
}}
Dambo.acl.onChange((ev) => {{ if (ev.resource === RESOURCE) ensureSubscribe(); }});
ensureSubscribe();",
                    name = info.name,
                    topic_name = topic.name,
                )
            };

            let _ = write!(
                md,
                "- **SDK 订阅示例（`/sdk/dambo.js` v2.0.0）**:\n```javascript\n{snippet}\n```\n\n",
            );
        }
    }

    md.push_str(
        r#"## 4. 给 AI 的联动开发约束

1. 所有调用统一通过同步加载的 `<script src="/sdk/dambo.js"></script>` 完成，禁止手拼 `fetch('/api/v1/...')` 或硬编码主机端口。
2. 严禁使用 `.innerHTML` 渲染跨插件数据，请使用 `.textContent` / `document.createElement`。
3. 对需要 `approve` 的资源务必监听 `Dambo.acl.onChange()` 并在获批后自动恢复写入/订阅，遇 `ACL_DENIED` 时给出友好的“待主播授权”状态提示。
4. 配置读写遵循多 Scene 规范（`Dambo.config.get()/watch()` 自动解析 `?scene=` 回退 `general`）；若本新插件也向外暴露接口，请在 `plugin.json` 中按 `PLUGIN_SPEC.md` 声明 `exports.variables` 与 `exports.topics`。
"#,
    );

    md
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugin::{ExportedVariableSpec, PluginExports};
    use serde_json::json;
    use std::collections::BTreeMap;
    use std::sync::Arc;

    fn sample_plugin() -> PluginInfo {
        PluginInfo {
            name: "scoreboard".to_string(),
            plugin_id: "scoreboard".to_string(),
            version: "1.0.0".to_string(),
            major_version: 1,
            namedomain: "scoreboard@1".to_string(),
            route: "/scoreboard/".to_string(),
            manage_route: "/scoreboard/m".to_string(),
            has_custom_manage: true,
            is_builtin: false,
            title: Some("通用积分榜".to_string()),
            title_i18n: BTreeMap::new(),
            description: Some("接收跨插件积分推送".to_string()),
            description_i18n: BTreeMap::new(),
            obs_width: Some(420),
            obs_height: Some(640),
            defaults: BTreeMap::new(),
            exports: PluginExports {
                variables: vec![ExportedVariableSpec {
                    store: ExportStoreKind::Persist,
                    namespace: "scores".to_string(),
                    key: "src:<plugin>:uid:<uid>".to_string(),
                    key_pattern: true,
                    data_type: Some(pekv_web::DataType::Struct),
                    access: ExportVariableAccess::Write,
                    description: Some("写入玩家分数".to_string()),
                    schema: None,
                    example: Some(json!({ "uid": 42, "score": 10 })),
                }],
                topics: vec![
                    ExportedTopicSpec {
                        name: "leaderboard".to_string(),
                        public: true,
                        description: Some("排行榜快照".to_string()),
                        payload_schema: Some(json!({
                            "type": "object",
                            "required": ["entries"],
                            "properties": {
                                "entries": { "type": "array" }
                            }
                        })),
                        payload_example: Some(json!({ "entries": [] })),
                    },
                    ExportedTopicSpec {
                        name: "alerts".to_string(),
                        public: false,
                        description: Some("内部告警".to_string()),
                        payload_schema: None,
                        payload_example: None,
                    },
                ],
            },
            parsed_defaults: Arc::new(BTreeMap::new()),
        }
    }

    #[test]
    fn test_render_ai_contract_merges_runtime_visibility_and_includes_json_schema_and_snippets() {
        let info = sample_plugin();
        let runtime_topics: Vec<TopicMeta> = serde_json::from_value(json!([
            {
                "name": "leaderboard",
                "public": false,
                "description": "排行榜快照",
                "updated_at": 1
            },
            {
                "name": "extra_live",
                "public": true,
                "description": "运行时广播",
                "updated_at": 2
            }
        ]))
        .unwrap();

        let md = render_plugin_ai_contract(&info, &runtime_topics);
        assert!(md.contains("通用积分榜"));
        assert!(md.contains("`persist:scores`"));
        assert!(md.contains("必须用户 approve 授权"));
        assert!(md.contains("**JSON Schema**:"));
        assert!(md.contains("\"uid\": {"));
        assert!(md.contains("\"type\": \"integer\""));
        assert!(md.contains("Dambo.storage.of(TARGET).set('scores'"));
        // Runtime toggled leaderboard to private -> contract reflects private + approve requirement + explicit payload_schema
        assert!(md.contains("### 3.1 `leaderboard`"));
        assert!(md.contains("topic:leaderboard"));
        assert!(md.contains("受控订阅 (`public: false`"));
        assert!(md.contains("**Payload JSON Schema**:"));
        assert!(md.contains("\"entries\": {"));
        // Runtime-only topic also included
        assert!(md.contains("### 3.3 `extra_live`"));
        assert!(md.contains("公开订阅 (`public: true`"));
        // Open/strict IP boundary note present
        assert!(md.contains("基于 IP 的管理端网络访问边界"));
    }

    #[test]
    fn test_embedded_trilingual_skills_and_solidified_plugin_spec_sync() {
        let master_spec = include_str!("../../docs/PLUGIN_SPEC.md");
        let new_ref_spec = include_str!("../../skills/DAMBO_NEW_PLUGIN/references/PLUGIN_SPEC.md");
        let edit_ref_spec =
            include_str!("../../skills/DAMBO_EDIT_PLUGIN/references/PLUGIN_SPEC.md");
        assert!(!master_spec.trim().is_empty());
        assert_eq!(
            master_spec, new_ref_spec,
            "skills/DAMBO_NEW_PLUGIN/references/PLUGIN_SPEC.md must stay byte-for-byte synced with docs/PLUGIN_SPEC.md"
        );
        assert_eq!(
            master_spec, edit_ref_spec,
            "skills/DAMBO_EDIT_PLUGIN/references/PLUGIN_SPEC.md must stay byte-for-byte synced with docs/PLUGIN_SPEC.md"
        );

        for kind in ["new", "edit"] {
            for lang in ["en", "zh-CN", "ja"] {
                let (skill_name, resolved_lang, md) =
                    get_embedded_skill_wizard(kind, Some(lang)).expect("embedded skill exists");
                assert_eq!(resolved_lang, lang);
                assert!(skill_name.starts_with("DAMBO_"));
                assert!(md.contains("references/PLUGIN_SPEC.md"));
                // Lightweight wizard must NOT bundle the full PLUGIN_SPEC document
                assert!(!md.contains("\"title\": \"DamboPluginManifest\""));
            }
        }
        assert!(get_embedded_skill_wizard("unknown", Some("en")).is_none());
    }
}
