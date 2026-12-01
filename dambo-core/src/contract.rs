use crate::plugin::{ExportStoreKind, ExportVariableAccess, ExportedTopicSpec, PluginInfo};
use pekv_web::TopicMeta;
use std::collections::BTreeMap;
use std::fmt::Write;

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
    pub payload_example: Option<serde_json::Value>,
}

/// Merge static `exports.topics` declarations with live `TopicMeta` from `redb`.
///
/// Runtime `TopicMeta.public` takes precedence (so user toggles in the management UI are reflected
/// immediately), while static `payload_example` and fallback `description` are preserved.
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
            payload_example: None,
        });
    }

    out
}

/// Render an AI-friendly Markdown integration contract for `info` and its live `runtime_topics`.
///
/// Designed to be copied directly from Dambo's management UI and pasted into an AI assistant
/// alongside `docs/PLUGIN_SPEC.md` so the AI can accurately generate collaborating plugins.
#[must_use]
pub fn render_plugin_ai_contract(info: &PluginInfo, runtime_topics: &[TopicMeta]) -> String {
    let mut md = String::new();
    let display_title = info.display_title();
    let topics = merge_exported_topics(&info.exports.topics, runtime_topics);

    let _ = writeln!(md, "# Dambo 插件跨插件联动契约：{}", display_title);
    let _ = writeln!(md);
    let _ = writeln!(
        md,
        "> 本文档由 Dambo 自动导出，可直接粘贴给 AI 助手（配合 `docs/PLUGIN_SPEC.md`）用于编写与本插件联动的新插件。"
    );
    let _ = writeln!(md);

    // 1. Plugin Identity
    let _ = writeln!(md, "## 1. 目标插件标识");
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
        "- **权限策略说明**: Dambo 的 `open` / `strict` 仅控制基于 IP 的管理端网络访问边界；跨插件变量读写与受控 Topic（`public: false`）订阅在**任何模式下**均须经用户在插件管理页明确 `approve` 授权，不会自动放行。"
    );
    let _ = writeln!(md);

    // 2. Exported Variables
    let _ = writeln!(md, "## 2. 可接受外部访问/修改的状态变量");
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
            let type_label = var
                .data_type
                .map(|t| format!("{:?}", t).to_lowercase())
                .unwrap_or_else(|| "any".to_string());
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
            let _ = writeln!(
                md,
                "- **存储位置**: `{}` -> 命名空间 `{}` -> 键 {}",
                var.store.as_str(),
                var.namespace,
                key_note
            );
            let _ = writeln!(md, "- **数据类型**: `{}`", type_label);
            let _ = writeln!(
                md,
                "- **权限边界**: {} -> ACL 资源 `{}`，申请等级 `{}`",
                access_label, acl_res, acl_level
            );
            if let Some(desc) = var.description.as_deref() {
                let _ = writeln!(md, "- **用途说明**: {}", desc);
            }
            if let Some(example) = &var.example {
                let pretty =
                    serde_json::to_string_pretty(example).unwrap_or_else(|_| example.to_string());
                let _ = writeln!(md, "- **数据示例**:");
                let _ = writeln!(md, "```json\n{}\n```", pretty);
            }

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
                    "    // 提示主播前往 /{}/m 或控制台权限中心 approve 后自动重试",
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
                    "    // 提示主播前往 /{}/m 或控制台权限中心 approve 后自动重试",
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

    // 3. Exported / Runtime Subscribable Topics
    let _ = writeln!(md, "## 3. 可被订阅的 Topic");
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
            let _ = writeln!(md, "- **权限边界**: {}", perm_label);
            if !topic.public {
                let _ = writeln!(md, "- **ACL 资源**: `{}`，申请等级 `subscribe`", acl_res);
            }
            if let Some(desc) = topic.description.as_deref() {
                let _ = writeln!(md, "- **事件说明**: {}", desc);
            }
            if let Some(example) = &topic.payload_example {
                let pretty =
                    serde_json::to_string_pretty(example).unwrap_or_else(|_| example.to_string());
                let _ = writeln!(md, "- **Payload 示例**:");
                let _ = writeln!(md, "```json\n{}\n```", pretty);
            }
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
                    "    return false; // 等待主播在 /{}/m 或权限中心 approve",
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
        "4. 如需本新插件也向外暴露接口，请在 `plugin.json` 中按 `docs/PLUGIN_SPEC.md` 声明 `exports.variables` 与 `exports.topics`。"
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
            description: Some("接收跨插件积分推送".to_string()),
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
                    example: Some(json!({ "uid": 42, "score": 10 })),
                }],
                topics: vec![
                    ExportedTopicSpec {
                        name: "leaderboard".to_string(),
                        public: true,
                        description: Some("排行榜快照".to_string()),
                        payload_example: Some(json!({ "entries": [] })),
                    },
                    ExportedTopicSpec {
                        name: "alerts".to_string(),
                        public: false,
                        description: Some("内部告警".to_string()),
                        payload_example: None,
                    },
                ],
            },
            parsed_defaults: Arc::new(BTreeMap::new()),
        }
    }

    #[test]
    fn test_render_ai_contract_merges_runtime_visibility_and_includes_snippets() {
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
        assert!(md.contains("Dambo.storage.of(TARGET).set('scores'"));
        // Runtime toggled leaderboard to private -> contract reflects private + approve requirement
        assert!(md.contains("### 3.1 `leaderboard`"));
        assert!(md.contains("topic:leaderboard"));
        assert!(md.contains("受控订阅 (`public: false`"));
        // Runtime-only topic also included
        assert!(md.contains("### 3.3 `extra_live`"));
        assert!(md.contains("公开订阅 (`public: true`"));
        // Open/strict IP boundary note present
        assert!(md.contains("基于 IP 的管理端网络访问边界"));
    }
}
