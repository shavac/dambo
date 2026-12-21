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

#[must_use]
pub fn get_embedded_skill_wizard(
    kind: &str,
    lang: Option<&str>,
) -> Option<(&'static str, &'static str, &'static str)> {
    let loc = lang
        .and_then(crate::state::normalize_locale)
        .unwrap_or("en");
    let (name, md) = match (kind.trim().to_ascii_lowercase().as_str(), loc) {
        ("new" | "create" | "dambo_new_plugin", "zh-CN") => ("DAMBO_NEW_PLUGIN", SKILL_NEW_ZH),
        ("new" | "create" | "dambo_new_plugin", "ja") => ("DAMBO_NEW_PLUGIN", SKILL_NEW_JA),
        ("new" | "create" | "dambo_new_plugin", _) => ("DAMBO_NEW_PLUGIN", SKILL_NEW_EN),
        ("edit" | "upgrade" | "dambo_edit_plugin", "zh-CN") => ("DAMBO_EDIT_PLUGIN", SKILL_EDIT_ZH),
        ("edit" | "upgrade" | "dambo_edit_plugin", "ja") => ("DAMBO_EDIT_PLUGIN", SKILL_EDIT_JA),
        ("edit" | "upgrade" | "dambo_edit_plugin", _) => ("DAMBO_EDIT_PLUGIN", SKILL_EDIT_EN),
        _ => return None,
    };
    Some((name, loc, md))
}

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

#[must_use]
pub fn merge_exported_topics(
    declared: &[ExportedTopicSpec],
    runtime: &[TopicMeta],
) -> Vec<ResolvedExportedTopic> {
    let rt_map: BTreeMap<_, _> = runtime.iter().map(|t| (t.name.as_str(), t)).collect();
    let decl_names: HashSet<_> = declared.iter().map(|s| s.name.as_str()).collect();
    let non_empty = |o: Option<&str>| o.filter(|s| !s.trim().is_empty()).map(str::to_string);

    declared
        .iter()
        .map(|s| {
            let rt = rt_map.get(s.name.as_str()).copied();
            ResolvedExportedTopic {
                name: s.name.clone(),
                public: rt.map_or(s.public, |t| t.public),
                declared: true,
                description: non_empty(rt.and_then(|t| t.description.as_deref()))
                    .or_else(|| s.description.clone()),
                payload_schema: s.payload_schema.clone(),
                payload_example: s.payload_example.clone(),
            }
        })
        .chain(
            runtime
                .iter()
                .filter(|t| {
                    t.name != crate::preset::PRESET_CONFIG_WATCH_TOPIC
                        && !decl_names.contains(t.name.as_str())
                })
                .map(|t| ResolvedExportedTopic {
                    name: t.name.clone(),
                    public: t.public,
                    declared: false,
                    description: non_empty(t.description.as_deref()),
                    payload_schema: None,
                    payload_example: None,
                }),
        )
        .collect()
}

fn infer_schema(val: &Value) -> Value {
    match val {
        Value::Null => json!({"type": "null"}),
        Value::Bool(_) => json!({"type": "boolean"}),
        Value::Number(n) if n.is_i64() || n.is_u64() => json!({"type": "integer"}),
        Value::Number(_) => json!({"type": "number"}),
        Value::String(_) => json!({"type": "string"}),
        Value::Array(items) => {
            let mut obj = Map::from_iter([("type".into(), json!("array"))]);
            if let Some(first) = items.first() {
                obj.insert("items".into(), infer_schema(first));
            }
            Value::Object(obj)
        }
        Value::Object(map) => {
            let props: Map<_, _> = map
                .iter()
                .map(|(k, v)| (k.clone(), infer_schema(v)))
                .collect();
            let req: Vec<_> = map
                .iter()
                .filter(|(_, v)| !v.is_null())
                .map(|(k, _)| Value::String(k.clone()))
                .collect();
            let mut obj = Map::from_iter([
                ("type".into(), json!("object")),
                ("properties".into(), Value::Object(props)),
            ]);
            if !req.is_empty() {
                obj.insert("required".into(), Value::Array(req));
            }
            Value::Object(obj)
        }
    }
}

fn resolve_var_schema(var: &ExportedVariableSpec) -> Value {
    var.schema
        .clone()
        .or_else(|| var.example.as_ref().map(infer_schema))
        .unwrap_or_else(|| match var.data_type {
            Some(DataType::Number) => json!({"type": "number"}),
            Some(DataType::String | DataType::Enum) => json!({"type": "string"}),
            Some(DataType::Bool) => json!({"type": "boolean"}),
            Some(DataType::List) => json!({"type": "array"}),
            Some(DataType::Struct) => json!({"type": "object"}),
            _ => json!({}),
        })
}

fn push_json(md: &mut String, label: &str, val: &Value) {
    let pretty = serde_json::to_string_pretty(val).unwrap_or_else(|_| val.to_string());
    let _ = writeln!(md, "- **{label}**:\n```json\n{pretty}\n```");
}

#[must_use]
pub(crate) fn render_plugin_ai_contract_with_topics(
    info: &PluginInfo,
    topics: &[ResolvedExportedTopic],
) -> String {
    let mut md = String::new();
    let title = info.display_title();
    let desc = info
        .description
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map_or(String::new(), |d| format!("- **插件简介**: {d}\n"));
    let _ = write!(
        md,
        "# Dambo 插件 AI 联动契约：{title}\n\n\
         > 基于 `plugin.json` 与运行时状态自动导出（Markdown 说明 + JSON Schema + SDK 调用示例）。\n\n\
         ## 1. 目标插件标识与边界\n\n\
         - **插件名称**: {title}\n\
         - **调用目标标识 (`target`)**: `{}`（`plugin_id`: `{}`，`namedomain`: `{}`，版本 `v{}`）\n\
         {desc}- **权限策略说明**: `open`/`strict` 仅控制基于 IP 的管理端网络访问边界；跨插件读写与受控 Topic（`public: false`）须经用户在 `/admin/acl` 或 `/{}/s` 明确 `approve`。\n\n\
         ## 2. 对外暴露的状态变量（`exports.variables`）\n\n",
        info.name, info.plugin_id, info.namedomain, info.version, info.name
    );

    if info.exports.variables.is_empty() {
        md.push_str("_未声明对外状态变量。_\n\n");
    } else {
        for (i, var) in info.exports.variables.iter().enumerate() {
            let (acl_res, level) = (var.acl_resource(), var.access.as_str());
            let api = match var.store {
                ExportStoreKind::Persist => "Dambo.storage",
                ExportStoreKind::Memory => "Dambo.memory",
            };
            let vdesc = var
                .description
                .as_deref()
                .map_or(String::new(), |d| format!("- **用途说明**: {d}\n"));
            let _ = write!(
                md,
                "### 2.{} `{}:{}` / {}\n- **权限边界**: `{level}`（须用户 approve） -> ACL 资源 `{acl_res}`\n{vdesc}",
                i + 1,
                var.store.as_str(),
                var.namespace,
                var.key
            );
            push_json(&mut md, "JSON Schema", &resolve_var_schema(var));
            if let Some(ex) = &var.example {
                push_json(&mut md, "数据示例", ex);
            }
            let skey = if var.key_pattern {
                var.key.replace(['<', '>'], "")
            } else {
                var.key.clone()
            };
            let ns = &var.namespace;
            let op = if var.access == ExportVariableAccess::Write {
                format!("await {api}.of(TARGET).set('{ns}', '{skey}', /* value */);")
            } else {
                format!(
                    "const data = await {api}.of(TARGET).list('{ns}');\nconst off = {api}.of(TARGET).watch('{ns}', (ev) => {{}});"
                )
            };
            let _ = write!(
                md,
                "- **SDK 示例（`/sdk/dambo.js` v2.0.0）**:\n```javascript\n\
                 const TARGET = '{}', RESOURCE = '{acl_res}';\n\
                 const perm = await Dambo.acl.check(TARGET, RESOURCE);\n\
                 if (!perm || perm.effective_level === 'none') {{\n\
                   await Dambo.acl.request(TARGET, {{ resource: RESOURCE, level: '{level}', reason: '联动访问 {ns}' }});\n\
                 }} else {{\n  {op}\n}}\n```\n\n",
                info.name
            );
        }
    }

    md.push_str("## 3. 对外暴露的可订阅 Topic（`exports.topics`）\n\n");
    if topics.is_empty() {
        md.push_str("_未声明或发布任何对外 Topic。_\n\n");
    } else {
        for (i, t) in topics.iter().enumerate() {
            let acl_res = format!("topic:{}", t.name);
            let perm = if t.public {
                "公开订阅 (`public: true`)"
            } else {
                "受控订阅 (`public: false`，须用户 approve `subscribe`)"
            };
            let tdesc = t
                .description
                .as_deref()
                .map_or(String::new(), |d| format!("- **事件说明**: {d}\n"));
            let _ = write!(
                md,
                "### 3.{} `{}`\n- **权限边界**: {perm}\n{tdesc}",
                i + 1,
                t.name
            );
            let schema = t
                .payload_schema
                .clone()
                .or_else(|| t.payload_example.as_ref().map(infer_schema))
                .unwrap_or_else(|| json!({"type": "object"}));
            push_json(&mut md, "Payload JSON Schema", &schema);
            if let Some(ex) = &t.payload_example {
                push_json(&mut md, "Payload 示例", ex);
            }
            let (n, tn) = (&info.name, &t.name);
            let snippet = if t.public {
                format!(
                    "const off = Dambo.topics.subscribe('{n}', '{tn}', (msg) => console.log(msg.payload));"
                )
            } else {
                format!(
                    "const perm = await Dambo.acl.check('{n}', '{acl_res}');\n\
                     if (perm?.effective_level === 'subscribe') Dambo.topics.subscribe('{n}', '{tn}', (msg) => console.log(msg.payload));\n\
                     else await Dambo.acl.request('{n}', {{ resource: '{acl_res}', level: 'subscribe' }});"
                )
            };
            let _ = write!(md, "- **SDK 订阅示例**:\n```javascript\n{snippet}\n```\n\n");
        }
    }

    md.push_str(
        "## 4. 联动约束\n\n\
         1. 统一使用 `<script src=\"/sdk/dambo.js\"></script>`，禁止手拼 `/api/v1/...`。\n\
         2. 禁止 `.innerHTML` 渲染跨插件数据，使用 `.textContent` / `document.createElement`。\n\
         3. 受控资源监听 `Dambo.acl.onChange()` 并在获批后恢复。\n",
    );
    md
}
