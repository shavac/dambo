use crate::plugin::{PluginInfo, PluginRegistry};
use crate::presence::{ClientTypeCounts, InstanceRegistry};
use crate::scene::{DEFAULT_SCENE_ID, SceneRecord, SceneStore};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Single **external** plugin's authoritative active status within a real business Scene (`scene_id >= 1`).
///
/// Built-in plugins (`canvas` / legacy `scene`) are strictly excluded.
/// All other plugins (including `background`) are external plugins.
/// A plugin is considered Active in a business Scene iff:
/// - it is referenced as a layer in that Scene's saved `canvas` layout (`referenced_by_canvas == true`), OR
/// - it has at least one live `PageKind::Display` instance mounted under that Scene (`has_active_display == true`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneActivePluginDto {
    pub plugin_name: String,
    pub plugin_id: String,
    pub namedomain: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub title_i18n: BTreeMap<String, String>,
    /// Referenced in this Scene's saved layout (`/canvas/m`).
    pub referenced_by_canvas: bool,
    /// Has >= 1 active `PageKind::Display` instance mounted under this Scene.
    pub has_active_display: bool,
    /// Total active `PageKind::Display` instances for this plugin under this Scene.
    pub display_instance_count: usize,
    /// Breakdown of active `PageKind::Display` instances under this Scene by client type.
    pub display_by_type: ClientTypeCounts,
}

/// Authoritative active external plugin summary for a single real business Scene (`scene_id >= 1`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneActiveSummaryDto {
    pub scene_id: u32,
    pub scene_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    pub url_key: String,
    pub is_active: bool,
    /// Deduplicated count of Active **external** plugins in this Scene.
    pub active_plugin_count: usize,
    /// Deduplicated Active **external** plugins belonging to this Scene.
    pub active_plugins: Vec<SceneActivePluginDto>,
}

/// Global Single Source of Truth snapshot returned by `GET /api/v1/active-plugins`,
/// embedded in `GET /api/v1/system/status`, pushed via Admin SSE `active_plugins.changed`,
/// and delivered to Desktop Panel via Tauri IPC.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct GlobalActivePluginsSnapshot {
    /// Currently selected global business Scene (`0` = unselected fallback).
    pub active_scene: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_scene_slug: Option<String>,
    /// Active external plugin count for `active_scene` (strictly `0` when `active_scene == 0`).
    pub active_scene_plugin_count: usize,
    /// Active external plugins for `active_scene` (strictly empty when `active_scene == 0`).
    pub active_scene_plugins: Vec<SceneActivePluginDto>,
    /// Per-business-scene active external plugin summaries (`id >= 1` only).
    pub scenes: Vec<SceneActiveSummaryDto>,
}

fn is_external_plugin(info: &PluginInfo) -> bool {
    !info.is_builtin
        && !info.name.eq_ignore_ascii_case("scene")
        && !info.name.eq_ignore_ascii_case("canvas")
        && !info.plugin_id.eq_ignore_ascii_case("scene")
        && !info.plugin_id.eq_ignore_ascii_case("canvas")
}

fn build_scene_active_summary(
    scene: &SceneRecord,
    active_scene: u32,
    plugins: &PluginRegistry,
    layout_ref_domains: Option<&BTreeSet<String>>,
    display_by_plugin: Option<&BTreeMap<String, ClientTypeCounts>>,
) -> SceneActiveSummaryDto {
    // Key by installed plugin `name` to deduplicate layout references + live display instances cleanly.
    let mut by_plugin_name: BTreeMap<String, SceneActivePluginDto> = BTreeMap::new();

    if let Some(domains) = layout_ref_domains {
        for namedomain in domains {
            let Some(info) = plugins.find_by_namedomain(namedomain) else {
                continue;
            };
            if !is_external_plugin(&info) {
                continue;
            }
            by_plugin_name
                .entry(info.name.clone())
                .and_modify(|slot| {
                    slot.referenced_by_canvas = true;
                })
                .or_insert_with(|| SceneActivePluginDto {
                    plugin_name: info.name.clone(),
                    plugin_id: info.plugin_id.clone(),
                    namedomain: info.namedomain.clone(),
                    name: info.display_title().to_string(),
                    title_i18n: info.title_i18n.clone(),
                    referenced_by_canvas: true,
                    has_active_display: false,
                    display_instance_count: 0,
                    display_by_type: ClientTypeCounts::default(),
                });
        }
    }

    if let Some(display_map) = display_by_plugin {
        for (plugin_name, counts) in display_map {
            let total = counts.total();
            if total == 0 {
                continue;
            }
            let Some(info) = plugins.get(plugin_name) else {
                continue;
            };
            if !is_external_plugin(&info) {
                continue;
            }
            by_plugin_name
                .entry(info.name.clone())
                .and_modify(|slot| {
                    slot.has_active_display = true;
                    slot.display_instance_count = total;
                    slot.display_by_type = counts.clone();
                })
                .or_insert_with(|| SceneActivePluginDto {
                    plugin_name: info.name.clone(),
                    plugin_id: info.plugin_id.clone(),
                    namedomain: info.namedomain.clone(),
                    name: info.display_title().to_string(),
                    title_i18n: info.title_i18n.clone(),
                    referenced_by_canvas: false,
                    has_active_display: true,
                    display_instance_count: total,
                    display_by_type: counts.clone(),
                });
        }
    }

    let mut active_plugins: Vec<SceneActivePluginDto> = by_plugin_name.into_values().collect();
    active_plugins.sort_by(|a, b| {
        a.name
            .cmp(&b.name)
            .then_with(|| a.plugin_name.cmp(&b.plugin_name))
    });

    SceneActiveSummaryDto {
        scene_id: scene.id,
        scene_name: scene.name.clone(),
        slug: scene.slug.clone(),
        url_key: scene.url_key(),
        is_active: scene.id == active_scene,
        active_plugin_count: active_plugins.len(),
        active_plugins,
    }
}

/// Compute the authoritative global Active **external** plugins snapshot across all real business Scenes.
#[must_use]
pub fn compute_global_active_plugins(
    active_scene: u32,
    scene_store: &SceneStore,
    plugins: &PluginRegistry,
    instances: &InstanceRegistry,
) -> GlobalActivePluginsSnapshot {
    let scenes = scene_store.list();
    let effective_active =
        if active_scene > DEFAULT_SCENE_ID && scenes.iter().any(|s| s.id == active_scene) {
            active_scene
        } else {
            DEFAULT_SCENE_ID
        };

    let layout_refs_by_scene = scene_store.scene_layout_referenced_domains(plugins);
    let display_by_scene = instances.display_instances_by_scene();

    let mut scene_summaries = Vec::with_capacity(scenes.len());
    let mut active_scene_slug = None;
    let mut active_scene_plugins = Vec::new();

    for scene in &scenes {
        let summary = build_scene_active_summary(
            scene,
            effective_active,
            plugins,
            layout_refs_by_scene.get(&scene.id),
            display_by_scene.get(&scene.id),
        );
        if scene.id == effective_active {
            active_scene_slug = scene.slug.clone();
            active_scene_plugins = summary.active_plugins.clone();
        }
        scene_summaries.push(summary);
    }

    let active_scene_plugin_count = if effective_active == DEFAULT_SCENE_ID {
        0
    } else {
        active_scene_plugins.len()
    };

    GlobalActivePluginsSnapshot {
        active_scene: effective_active,
        active_scene_slug,
        active_scene_plugin_count,
        active_scene_plugins,
        scenes: scene_summaries,
    }
}

/// Compute the authoritative Active **external** plugins summary for a single business Scene
/// referenced by English `slug` (case-insensitive) or numeric ID.
#[must_use]
pub fn compute_scene_active_plugins(
    scene_ref: &str,
    active_scene: u32,
    scene_store: &SceneStore,
    plugins: &PluginRegistry,
    instances: &InstanceRegistry,
) -> Option<SceneActiveSummaryDto> {
    let scene = scene_store.resolve_scene_ref(scene_ref)?;
    let layout_refs_by_scene = scene_store.scene_layout_referenced_domains(plugins);
    let display_by_scene = instances.display_instances_by_scene();
    Some(build_scene_active_summary(
        &scene,
        active_scene,
        plugins,
        layout_refs_by_scene.get(&scene.id),
        display_by_scene.get(&scene.id),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::presence::{ClientType, PageKind};
    use pekv_web::WriteEntryInput;
    use serde_json::json;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    fn temp_dir(tag: &str) -> PathBuf {
        let id = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("dambo_ap_{}_{}_{}", tag, std::process::id(), id));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_plugin(html_dir: &std::path::Path, dir_name: &str, title: &str) {
        let p = html_dir.join(dir_name);
        fs::create_dir_all(&p).unwrap();
        fs::write(p.join("plugin.html"), "<html>ok</html>").unwrap();
        fs::write(
            p.join("plugin.json"),
            json!({
                "plugin_id": dir_name,
                "version": "1.0.0",
                "name": title,
            })
            .to_string(),
        )
        .unwrap();
    }

    #[test]
    fn test_active_plugins_ssot_excludes_builtins_overrides_manage_and_scene_zero() {
        let root = temp_dir("ssot");
        let html_dir = root.join("html");
        write_plugin(&html_dir, "canvas", "场景画布");
        write_plugin(&html_dir, "background", "背景与边框");
        write_plugin(&html_dir, "transparent-danmu", "透明弹幕");
        write_plugin(&html_dir, "scoreboard", "积分榜");
        write_plugin(&html_dir, "game24", "24点");

        let plugins = PluginRegistry::new(html_dir);
        let database = db::open_database(&root.join("dambo.redb")).unwrap();
        let scene_store = SceneStore::from_db(database);
        let instances = Arc::new(InstanceRegistry::new());

        // 1. Save layout on Scene #1 (`chat`) referencing:
        //    - `background` (external -> MUST be included)
        //    - `canvas` (self nesting -> MUST be excluded)
        //    - `transparent-danmu` (external -> MUST be included)
        scene_store
            .put_scene_entry(
                1,
                "canvas@1",
                "layout",
                WriteEntryInput {
                    data_type: None,
                    value: json!({
                        "resolution": { "width": 1920, "height": 1080 },
                        "layers": [
                            { "id": "l1", "plugin_id": "background" },
                            { "id": "l2", "plugin_id": "canvas" },
                            { "id": "l3", "plugin_id": "transparent-danmu" }
                        ]
                    }),
                    meta: None,
                },
                &BTreeMap::new(),
            )
            .unwrap();

        // 2. Save historical config override ONLY for `game24` on Scene #1 (`chat`):
        //    `game24` is NOT in layout and has NO active display -> MUST NOT count as Active!
        scene_store
            .put_scene_entry(
                1,
                "game24@1",
                "timeout",
                WriteEntryInput {
                    data_type: None,
                    value: json!(60),
                    meta: None,
                },
                &BTreeMap::new(),
            )
            .unwrap();

        // 3. Connect active instances:
        //    - `transparent-danmu` Display on Scene #1 (duplicate with layout -> MUST deduplicate to 1)
        //    - `scoreboard` Display (OBS) on Scene #1 (-> adds 2nd active external plugin to Scene #1)
        //    - `background` Display (OBS) on Scene #1 (built-in -> MUST be excluded)
        //    - `scene` Desktop on Scene #1 (built-in -> MUST be excluded)
        //    - `game24` Manage (/m) on Scene #1 (manage page -> MUST be excluded)
        //    - `game24` Display on Scene #0 (no-scene fallback -> MUST NOT bleed into any business scene)
        let _g1 = instances.connect_web(
            Some("obs-td"),
            "transparent-danmu",
            "transparent-danmu",
            1,
            PageKind::Display,
            ClientType::Obs,
        );
        let _g2 = instances.connect_web(
            Some("obs-sb"),
            "scoreboard",
            "scoreboard",
            1,
            PageKind::Display,
            ClientType::Obs,
        );
        let _g3 = instances.connect_web(
            Some("obs-bg"),
            "background",
            "background",
            1,
            PageKind::Display,
            ClientType::Obs,
        );
        instances.register_desktop("canvas", "canvas", 1);
        let _g4 = instances.connect_web(
            Some("m-g24"),
            "game24",
            "game24",
            1,
            PageKind::Manage,
            ClientType::Browser,
        );
        let _g5 = instances.connect_web(
            Some("obs-g24-s0"),
            "game24",
            "game24",
            0,
            PageKind::Display,
            ClientType::Obs,
        );

        // When active_scene == 0 (unselected), top-level active_scene_plugin_count MUST be 0
        let snap_unselected = compute_global_active_plugins(0, &scene_store, &plugins, &instances);
        assert_eq!(snap_unselected.active_scene, 0);
        assert_eq!(snap_unselected.active_scene_plugin_count, 0);
        assert!(snap_unselected.active_scene_plugins.is_empty());

        // Scene #1 (`chat`) inside scenes list MUST accurately report 3 external active plugins
        // (`transparent-danmu`, `scoreboard`, and `background`), strictly excluding `scene` and non-active `game24`
        let s1 = snap_unselected
            .scenes
            .iter()
            .find(|s| s.scene_id == 1)
            .unwrap();
        assert_eq!(s1.active_plugin_count, 3);
        let s1_names: Vec<&str> = s1
            .active_plugins
            .iter()
            .map(|p| p.plugin_name.as_str())
            .collect();
        assert_eq!(s1_names.len(), 3);
        assert!(s1_names.contains(&"transparent-danmu"));
        assert!(s1_names.contains(&"scoreboard"));
        assert!(s1_names.contains(&"background"));
        assert!(!s1_names.contains(&"game24"));
        assert!(!s1_names.contains(&"canvas"));

        let td = s1
            .active_plugins
            .iter()
            .find(|p| p.plugin_name == "transparent-danmu")
            .unwrap();
        assert!(td.referenced_by_canvas);
        assert!(td.has_active_display);
        assert_eq!(td.display_instance_count, 1);

        let sb = s1
            .active_plugins
            .iter()
            .find(|p| p.plugin_name == "scoreboard")
            .unwrap();
        assert!(!sb.referenced_by_canvas);
        assert!(sb.has_active_display);
        assert_eq!(sb.display_by_type.obs, 1);

        // When active_scene == 1 (`chat`), top-level matches Scene #1 exactly
        let snap_chat = compute_global_active_plugins(1, &scene_store, &plugins, &instances);
        assert_eq!(snap_chat.active_scene, 1);
        assert_eq!(snap_chat.active_scene_slug.as_deref(), Some("chat"));
        assert_eq!(snap_chat.active_scene_plugin_count, 3);
        assert_eq!(snap_chat.active_scene_plugins, s1.active_plugins);

        // Single-scene query by case-insensitive slug works identically
        let by_slug =
            compute_scene_active_plugins("CHAT", 1, &scene_store, &plugins, &instances).unwrap();
        assert_eq!(by_slug.scene_id, 1);
        assert_eq!(by_slug.active_plugin_count, 3);
        assert!(
            compute_scene_active_plugins("general", 1, &scene_store, &plugins, &instances)
                .is_none()
        );

        let _ = fs::remove_dir_all(&root);
    }
}
