use crate::plugin::{
    ExportStoreKind, ExportVariableAccess, ExportedTopicSpec, ExportedVariableSpec, PluginInfo,
};
use pekv_web::{DataType, TopicMeta};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::fmt::Write;

const SKILL_NEW_EN: &str = include_str!("../../skills/DAMBO_NEW_PLUGIN/SKILL.md");
const SKILL_NEW_ZH: &str = include_str!("../../skills/DAMBO_NEW_PLUGIN/SKILL.zh-CN.md");
const SKILL_NEW_JA: &str = include_str!("../../skills/DAMBO_NEW_PLUGIN/SKILL.ja.md");

const SKILL_EDIT_EN: &str = include_str!("../../skills/DAMBO_EDIT_PLUGIN/SKILL.md");
const SKILL_EDIT_ZH: &str = include_str!("../../skills/DAMBO_EDIT_PLUGIN/SKILL.zh-CN.md");
const SKILL_EDIT_JA: &str = include_str!("../../skills/DAMBO_EDIT_PLUGIN/SKILL.ja.md");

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
    let resolved_lang = match lang
        .map(str::trim)
        .unwrap_or("en")
        .to_ascii_lowercase()
        .as_str()
    {
        "zh" | "zh-cn" | "zh_cn" | "zh-hans" => "zh-CN",
        "ja" | "ja-jp" | "ja_jp" => "ja",
        _ => "en",
    };

    match kind.trim().to_ascii_lowercase().as_str() {
        "new" | "create" | "dambo_new_plugin" => {
            let md = match resolved_lang {
                "zh-CN" => SKILL_NEW_ZH,
                "ja" => SKILL_NEW_JA,
                _ => SKILL_NEW_EN,
            };
            Some(("DAMBO_NEW_PLUGIN", resolved_lang, md))
        }
        "edit" | "upgrade" | "dambo_edit_plugin" => {
            let md = match resolved_lang {
                "zh-CN" => SKILL_EDIT_ZH,
                "ja" => SKILL_EDIT_JA,
                _ => SKILL_EDIT_EN,
            };
            Some(("DAMBO_EDIT_PLUGIN", resolved_lang, md))
        }
        _ => None,
    }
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

    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for spec in declared {
        seen.insert(spec.name.as_str());
        let rt = runtime_map.get(spec.name.as_str()).copied();
        let public = rt.map_or(spec.public, |t| t.public);
        let description = rt
            .and_then(|t| t.description.as_deref())
            .filter(|s| !s.trim().is_empty())
            .map(ToString::to_string)
            .or_else(|| spec.description.clone());
        out.push(ResolvedExportedTopic {
            name: spec.name.clone(),
            public,
            declared: true,
            description,
            payload_schema: spec.payload_schema.clone(),
            payload_example: spec.payload_example.clone(),
        });
    }

    for rt in runtime_topics {
        if rt.name == crate::scene::SCENE_CONFIG_WATCH_TOPIC || seen.contains(rt.name.as_str()) {
            continue;
        }
        out.push(ResolvedExportedTopic {
            name: rt.name.clone(),
            public: rt.public,
            declared: false,
            description: rt.description.clone().filter(|s| !s.trim().is_empty()),
            payload_schema: None,
            payload_example: None,
        });
    }

    out
}

fn infer_json_schema_from_value(val: &Value) -> Value {
    match val {
        Value::Null => json!({ "type": "null" }),
        Value::Bool(_) => json!({ "type": "boolean" }),
        Value::Number(n) => {
            if n.is_i64() || n.is_u64() {
                json!({ "type": "integer" })
            } else {
                json!({ "type": "number" })
            }
        }
        Value::String(_) => json!({ "type": "string" }),
        Value::Array(items) => {
            let mut obj = Map::new();
            obj.insert("type".to_string(), Value::String("array".to_string()));
            if let Some(first) = items.first() {
                obj.insert("items".to_string(), infer_json_schema_from_value(first));
            }
            Value::Object(obj)
        }
        Value::Object(map) => {
            let mut props = Map::new();
            let mut required = Vec::new();
            for (k, v) in map {
                props.insert(k.clone(), infer_json_schema_from_value(v));
                if !v.is_null() {
                    required.push(Value::String(k.clone()));
                }
            }
            let mut obj = Map::new();
            obj.insert("type".to_string(), Value::String("object".to_string()));
            obj.insert("properties".to_string(), Value::Object(props));
            if !required.is_empty() {
                obj.insert("required".to_string(), Value::Array(required));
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
    if let Some(explicit) = &var.schema {
        return explicit.clone();
    }
    if let Some(example) = &var.example {
        return infer_json_schema_from_value(example);
    }
    fallback_schema_for_data_type(var.data_type)
}

fn resolve_topic_schema(topic: &ResolvedExportedTopic) -> Value {
    if let Some(explicit) = &topic.payload_schema {
        return explicit.clone();
    }
    if let Some(example) = &topic.payload_example {
        return infer_json_schema_from_value(example);
    }
    json!({ "type": "object" })
}

/// Render an AI-friendly Markdown integration contract for `info` and its live `runtime_topics`
/// in the standard 3-part format: **Markdown brief + JSON Schema + SDK call examples**.
#[must_use]
pub fn render_plugin_ai_contract(info: &PluginInfo, runtime_topics: &[TopicMeta]) -> String {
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

    let _ = writeln!(md, "# Dambo 插件 AI 联动契约：{}", display_title);
    let _ = writeln!(md);
    let _ = writeln!(
        md,
        "> 由 Dambo 基于 `plugin.json` 与运行时状态自动导出（标准三段式：简短说明 + JSON Schema + SDK 调用示例），可直接粘贴给 AI 助手用于跨插件联动开发。"
    );
    let _ = writeln!(md);

    // 1. Plugin Identity
    let _ = writeln!(md, "## 1. 目标插件标识与边界");
    let _ = writeln!(md);
    let _ = writeln!(md, "- **插件名称**: {}", display_title);
    let _ = writeln!(
        md,
        "- **调用目标标识 (`target`)**: `{}`（`plugin_id`: `{}`，`namedomain`: `{}`，版本 `v{}`）",
        info.name, info.plugin_id, info.namedomain, info.version
    );
    if let Some(desc) = info.description.as_deref().filter(|s| !s.trim().is_empty()) {
        let _ = writeln!(md, "- **插件简介**: {}", desc);
    }
    let _ = writeln!(
        md,
        "- **权限策略说明**: Dambo 的 `open` / `strict` 仅控制基于 IP 的管理端网络访问边界；跨插件变量读写与受控 Topic（`public: false`）订阅在**任何模式下**均须经用户在 `/admin/acl` 或 `/{}/m` 明确 `approve` 授权，不会自动放行。",
        info.name
    );
    let _ = writeln!(md);

    // 2. Exported Variables (Brief + JSON Schema + Call Example)
    let _ = writeln!(md, "## 2. 对外暴露的状态变量（`exports.variables`）");
    let _ = writeln!(md);
    if info.exports.variables.is_empty() {
        let _ = writeln!(md, "_该插件未在 `plugin.json` 中声明对外开放的状态变量。_");
        let _ = writeln!(md);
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
            let key_note = if var.key_pattern {
                format!("`{}`（键名模板）", var.key)
            } else {
                format!("`{}`", var.key)
            };

            let _ = writeln!(
                md,
                "### 2.{} `{}:{}` / {}",
                idx + 1,
                var.store.as_str(),
                var.namespace,
                var.key
            );
            // Part 1: Brief Markdown description
            let _ = writeln!(
                md,
                "- **存储与键名**: `{}` -> 命名空间 `{}` -> 键 {}",
                var.store.as_str(),
                var.namespace,
                key_note
            );
            let _ = writeln!(
                md,
                "- **权限边界**: {} -> ACL 资源 `{}`，申请等级 `{}`",
                access_label, acl_res, acl_level
            );
            if let Some(desc) = var.description.as_deref() {
                let _ = writeln!(md, "- **用途说明**: {}", desc);
            }

            // Part 2: JSON Schema (+ optional example)
            let schema = resolve_variable_schema(var);
            let pretty_schema =
                serde_json::to_string_pretty(&schema).unwrap_or_else(|_| schema.to_string());
            let _ = writeln!(md, "- **JSON Schema**:");
            let _ = writeln!(md, "```json\n{}\n```", pretty_schema);
            if let Some(example) = &var.example {
                let pretty =
                    serde_json::to_string_pretty(example).unwrap_or_else(|_| example.to_string());
                let _ = writeln!(md, "- **数据示例**:");
                let _ = writeln!(md, "```json\n{}\n```", pretty);
            }

            // Part 3: SDK Call Example
            let sample_key = if var.key_pattern {
                var.key.replace(['<', '>'], "")
            } else {
                var.key.clone()
            };
            let _ = writeln!(md, "- **SDK 调用示例（`/sdk/dambo.js` v2.0.0）**:");
            let _ = writeln!(md, "```javascript");
            let _ = writeln!(md, "const TARGET = '{}';", info.name);
            let _ = writeln!(md, "const RESOURCE = '{}';", acl_res);
            let _ = writeln!(md, "const perm = await Dambo.acl.check(TARGET, RESOURCE);");
            if var.access == ExportVariableAccess::Write {
                let _ = writeln!(md, "if (!perm || perm.effective_level !== 'write') {{");
                let _ = writeln!(
                    md,
                    "    await Dambo.acl.request(TARGET, {{ resource: RESOURCE, level: 'write', reason: '联动写入 {}' }});",
                    var.namespace
                );
                let _ = writeln!(
                    md,
                    "    // 提示主播前往 /admin/acl 或 /{}/m approve 后自动重试",
                    info.name
                );
                let _ = writeln!(md, "}} else {{");
                let _ = writeln!(
                    md,
                    "    await {}.of(TARGET).set('{}', '{}', /* value */);",
                    store_api, var.namespace, sample_key
                );
                let _ = writeln!(md, "}}");
            } else {
                let _ = writeln!(
                    md,
                    "if (!perm || (perm.effective_level !== 'read' && perm.effective_level !== 'write')) {{"
                );
                let _ = writeln!(
                    md,
                    "    await Dambo.acl.request(TARGET, {{ resource: RESOURCE, level: 'read', reason: '联动读取 {}' }});",
                    var.namespace
                );
                let _ = writeln!(
                    md,
                    "    // 提示主播前往 /admin/acl 或 /{}/m approve 后自动重试",
                    info.name
                );
                let _ = writeln!(md, "}} else {{");
                let _ = writeln!(
                    md,
                    "    const data = await {}.of(TARGET).list('{}');",
                    store_api, var.namespace
                );
                let _ = writeln!(
                    md,
                    "    const off = {}.of(TARGET).watch('{}', (ev) => {{ /* 实时更新 */ }});",
                    store_api, var.namespace
                );
                let _ = writeln!(md, "}}");
            }
            let _ = writeln!(md, "```");
            let _ = writeln!(md);
        }
    }

    // 3. Exported / Runtime Subscribable Topics (Brief + JSON Schema + Call Example)
    let _ = writeln!(md, "## 3. 对外暴露的可订阅 Topic（`exports.topics`）");
    let _ = writeln!(md);
    if topics.is_empty() {
        let _ = writeln!(md, "_该插件当前未声明或发布任何对外 Topic。_");
        let _ = writeln!(md);
    } else {
        for (idx, topic) in topics.iter().enumerate() {
            let acl_res = format!("topic:{}", topic.name);
            let perm_label = if topic.public {
                "公开订阅 (`public: true`，无需审批，可直接订阅)"
            } else {
                "受控订阅 (`public: false`，必须经用户 approve 授权 `subscribe`)"
            };
            let _ = writeln!(md, "### 3.{} `{}`", idx + 1, topic.name);
            // Part 1: Brief Markdown description
            let _ = writeln!(md, "- **权限边界**: {}", perm_label);
            if !topic.public {
                let _ = writeln!(md, "- **ACL 资源**: `{}`，申请等级 `subscribe`", acl_res);
            }
            if let Some(desc) = topic.description.as_deref() {
                let _ = writeln!(md, "- **事件说明**: {}", desc);
            }

            // Part 2: JSON Schema (+ optional example)
            let schema = resolve_topic_schema(topic);
            let pretty_schema =
                serde_json::to_string_pretty(&schema).unwrap_or_else(|_| schema.to_string());
            let _ = writeln!(md, "- **Payload JSON Schema**:");
            let _ = writeln!(md, "```json\n{}\n```", pretty_schema);
            if let Some(example) = &topic.payload_example {
                let pretty =
                    serde_json::to_string_pretty(example).unwrap_or_else(|_| example.to_string());
                let _ = writeln!(md, "- **Payload 示例**:");
                let _ = writeln!(md, "```json\n{}\n```", pretty);
            }

            // Part 3: SDK Call Example
            let _ = writeln!(md, "- **SDK 订阅示例（`/sdk/dambo.js` v2.0.0）**:");
            let _ = writeln!(md, "```javascript");
            if topic.public {
                let _ = writeln!(
                    md,
                    "const off = Dambo.topics.subscribe('{}', '{}', (msg) => {{",
                    info.name, topic.name
                );
                let _ = writeln!(md, "    // msg: {{ owner, topic, payload, ts }}");
                let _ = writeln!(md, "    console.log(msg.payload);");
                let _ = writeln!(md, "}});");
            } else {
                let _ = writeln!(md, "const TARGET = '{}';", info.name);
                let _ = writeln!(md, "const RESOURCE = '{}';", acl_res);
                let _ = writeln!(md, "let offTopic = null;");
                let _ = writeln!(md, "async function ensureSubscribe() {{");
                let _ = writeln!(
                    md,
                    "    const perm = await Dambo.acl.check(TARGET, RESOURCE);"
                );
                let _ = writeln!(
                    md,
                    "    if (perm && perm.effective_level === 'subscribe') {{"
                );
                let _ = writeln!(
                    md,
                    "        if (!offTopic) offTopic = Dambo.topics.subscribe(TARGET, '{}', (msg) => {{ console.log(msg.payload); }});",
                    topic.name
                );
                let _ = writeln!(md, "        return true;");
                let _ = writeln!(md, "    }}");
                let _ = writeln!(
                    md,
                    "    await Dambo.acl.request(TARGET, {{ resource: RESOURCE, level: 'subscribe', reason: '订阅受控 Topic {}' }});",
                    topic.name
                );
                let _ = writeln!(
                    md,
                    "    return false; // 等待主播在 /admin/acl 或 /{}/m approve",
                    info.name
                );
                let _ = writeln!(md, "}}");
                let _ = writeln!(
                    md,
                    "Dambo.acl.onChange((ev) => {{ if (ev.resource === RESOURCE) ensureSubscribe(); }});"
                );
                let _ = writeln!(md, "ensureSubscribe();");
            }
            let _ = writeln!(md, "```");
            let _ = writeln!(md);
        }
    }

    // 4. AI Generation Guardrails
    let _ = writeln!(md, "## 4. 给 AI 的联动开发约束");
    let _ = writeln!(md);
    let _ = writeln!(
        md,
        "1. 所有调用统一通过同步加载的 `<script src=\"/sdk/dambo.js\"></script>` 完成，禁止手拼 `fetch('/api/v1/...')` 或硬编码主机端口。"
    );
    let _ = writeln!(
        md,
        "2. 严禁使用 `.innerHTML` 渲染跨插件数据，请使用 `.textContent` / `document.createElement`。"
    );
    let _ = writeln!(
        md,
        "3. 对需要 `approve` 的资源务必监听 `Dambo.acl.onChange()` 并在获批后自动恢复写入/订阅，遇 `ACL_DENIED` 时给出友好的“待主播授权”状态提示。"
    );
    let _ = writeln!(
        md,
        "4. 配置读写遵循多 Scene 规范（`Dambo.config.get()/watch()` 自动解析 `?scene=` 回退 `general`）；若本新插件也向外暴露接口，请在 `plugin.json` 中按 `PLUGIN_SPEC.md` 声明 `exports.variables` 与 `exports.topics`。"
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
