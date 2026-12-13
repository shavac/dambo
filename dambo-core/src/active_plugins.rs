use crate::plugin::{PluginInfo, PluginRegistry};
use crate::presence::{ClientTypeCounts, InstanceRegistry};
use crate::scene::{DEFAULT_SCENE_ID, SceneRecord, SceneStore};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneActivePluginDto {
    pub plugin_name: String,
    pub plugin_id: String,
    pub namedomain: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub title_i18n: BTreeMap<String, String>,
    pub referenced_by_canvas: bool,
    pub has_active_display: bool,
    pub display_instance_count: usize,
    pub display_by_type: ClientTypeCounts,
}

impl SceneActivePluginDto {
    fn from_plugin(info: &PluginInfo) -> Self {
        Self {
            plugin_name: info.name.clone(),
            plugin_id: info.plugin_id.clone(),
            namedomain: info.namedomain.clone(),
            name: info.display_title().into(),
            title_i18n: info.title_i18n.clone(),
            referenced_by_canvas: false,
            has_active_display: false,
            display_instance_count: 0,
            display_by_type: ClientTypeCounts::default(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneActiveSummaryDto {
    pub scene_id: u32,
    pub scene_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    pub url_key: String,
    pub is_active: bool,
    pub active_plugin_count: usize,
    pub active_plugins: Vec<SceneActivePluginDto>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct GlobalActivePluginsSnapshot {
    pub active_scene: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_scene_slug: Option<String>,
    pub active_scene_plugin_count: usize,
    pub active_scene_plugins: Vec<SceneActivePluginDto>,
    pub scenes: Vec<SceneActiveSummaryDto>,
}

fn is_external(info: &PluginInfo) -> bool {
    !info.is_builtin
        && !info.name.eq_ignore_ascii_case("canvas")
        && !info.plugin_id.eq_ignore_ascii_case("canvas")
}

fn build_scene_active_summary(
    scene: &SceneRecord,
    active_scene: u32,
    plugins: &PluginRegistry,
    layout_refs: Option<&BTreeSet<String>>,
    display_map: Option<&BTreeMap<String, ClientTypeCounts>>,
) -> SceneActiveSummaryDto {
    let mut by_name: BTreeMap<String, SceneActivePluginDto> = BTreeMap::new();
    for nd in layout_refs.into_iter().flatten() {
        if let Some(info) = plugins.find_by_namedomain(nd).filter(is_external) {
            by_name
                .entry(info.name.clone())
                .or_insert_with(|| SceneActivePluginDto::from_plugin(&info))
                .referenced_by_canvas = true;
        }
    }
    for (pname, counts) in display_map.into_iter().flatten() {
        let non_desktop = ClientTypeCounts {
            desktop: 0,
            ..counts.clone()
        };
        let total = non_desktop.total();
        if total == 0 {
            continue;
        }
        let Some(info) = plugins.get(pname).filter(is_external) else {
            continue;
        };
        let slot = by_name
            .entry(info.name.clone())
            .or_insert_with(|| SceneActivePluginDto::from_plugin(&info));
        slot.has_active_display = true;
        slot.display_instance_count = total;
        slot.display_by_type = non_desktop;
    }
    let mut active_plugins: Vec<_> = by_name.into_values().collect();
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

#[must_use]
pub fn compute_global_active_plugins(
    active_scene: u32,
    scene_store: &SceneStore,
    plugins: &PluginRegistry,
    instances: &InstanceRegistry,
) -> GlobalActivePluginsSnapshot {
    let scenes = scene_store.list();
    let eff = if active_scene > DEFAULT_SCENE_ID && scenes.iter().any(|s| s.id == active_scene) {
        active_scene
    } else {
        DEFAULT_SCENE_ID
    };
    let (refs, disp) = (
        scene_store.scene_layout_referenced_domains(plugins),
        instances.display_instances_by_scene(),
    );
    let summaries: Vec<_> = scenes
        .iter()
        .map(|s| build_scene_active_summary(s, eff, plugins, refs.get(&s.id), disp.get(&s.id)))
        .collect();
    let act = (eff != DEFAULT_SCENE_ID)
        .then(|| summaries.iter().find(|s| s.scene_id == eff))
        .flatten();
    let active_scene_plugins = act.map(|s| s.active_plugins.clone()).unwrap_or_default();
    GlobalActivePluginsSnapshot {
        active_scene: eff,
        active_scene_slug: act.and_then(|s| s.slug.clone()),
        active_scene_plugin_count: active_scene_plugins.len(),
        active_scene_plugins,
        scenes: summaries,
    }
}

#[must_use]
pub fn compute_scene_active_plugins(
    scene_ref: &str,
    active_scene: u32,
    scene_store: &SceneStore,
    plugins: &PluginRegistry,
    instances: &InstanceRegistry,
) -> Option<SceneActiveSummaryDto> {
    let scene = scene_store.resolve_scene_ref(scene_ref)?;
    let (refs, disp) = (
        scene_store.scene_layout_referenced_domains(plugins),
        instances.display_instances_by_scene(),
    );
    Some(build_scene_active_summary(
        &scene,
        active_scene,
        plugins,
        refs.get(&scene.id),
        disp.get(&scene.id),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::presence::{ClientType, PageKind};
    use crate::test_util::{TempDirGuard, write_plugin};
    use pekv_web::WriteEntryInput;
    use serde_json::json;
    use std::sync::Arc;

    #[test]
    fn test_active_plugins_excludes_builtins_desktop_manage_and_scene_zero() {
        let root = TempDirGuard::new("ap_ssot");
        let html = root.join("html");
        for d in ["canvas", "background", "transparent-danmu", "game24"] {
            write_plugin(
                &html,
                d,
                Some(&json!({"plugin_id": d, "version": "1.0.0", "name": d})),
                false,
            );
        }
        let plugins = PluginRegistry::new(html);
        let sc = SceneStore::from_db(db::open_database(&root.join("dambo.redb")).unwrap());
        let inst = Arc::new(InstanceRegistry::new());
        let layout = WriteEntryInput {
            data_type: None,
            value: json!({"layers": [{"plugin_id": "background"}, {"plugin_id": "canvas"}]}),
            meta: None,
        };
        sc.put_scene_entry(1, "canvas@1", "layout", layout, &BTreeMap::new())
            .unwrap();
        let _g1 = inst.connect_web(
            Some("obs-td"),
            "transparent-danmu",
            "transparent-danmu",
            1,
            PageKind::Display,
            ClientType::Obs,
        );
        let _g2 = inst.connect_web(
            Some("m-g24"),
            "game24",
            "game24",
            1,
            PageKind::Manage,
            ClientType::Browser,
        );
        let _g3 = inst.connect_web(
            Some("s0-g24"),
            "game24",
            "game24",
            0,
            PageKind::Display,
            ClientType::Obs,
        );
        inst.register_desktop("game24", "game24", 1);

        let snap = compute_global_active_plugins(1, &sc, &plugins, &inst);
        let names: Vec<&str> = snap
            .active_scene_plugins
            .iter()
            .map(|p| p.plugin_name.as_str())
            .collect();
        assert_eq!(names, vec!["background", "transparent-danmu"]);
        assert_eq!(
            compute_scene_active_plugins("HOST", 1, &sc, &plugins, &inst)
                .unwrap()
                .active_plugin_count,
            2
        );
        assert!(compute_scene_active_plugins("general", 1, &sc, &plugins, &inst).is_none());
    }
}
