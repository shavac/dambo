import {
    applyActivePluginsState,
    getActiveBusinessScene,
    getSceneActivePluginCount,
    getScenePluginDto,
    state,
} from '../state.js';
import {
    $id,
    applySceneThemeVars,
    clearSceneThemeVars,
    copyWithFeedback,
    el,
    formatSceneDisplayName,
    icon,
    showToast,
    syncFields,
    t,
} from '../ui.js';
import { invoke, safeInvoke, toggleDesktopOverlay } from '../api.js';
import { scheduleSyncPanelMinWidth, setPluginMenuOpen } from '../panel-window.js';
import { fetchPendingAclCount, renderPlugins } from './plugins.js';
import { fetchPluginQrUrls } from './qr-drawer.js';

export function updateTopbarTrigger() {
    const activeScene = getActiveBusinessScene();
    const activeName = activeScene ? formatSceneDisplayName(activeScene) : t('scene.unselected');
    const activeCount = activeScene
        ? Number(state.activePlugins.active_scene) === Number(activeScene.id) &&
          typeof state.activePlugins.active_scene_plugin_count === 'number'
            ? state.activePlugins.active_scene_plugin_count
            : getSceneActivePluginCount(activeScene.id)
        : 0;

    const sceneSuffix = activeScene ? (activeScene.slug ? ` (${activeScene.slug})` : ` (#${activeScene.id})`) : '';
    const pendingPart =
        state.pendingAclCount > 0 ? ` · ${t('hub.acl_pending_banner', { count: state.pendingAclCount })}` : '';

    const hasScene = Boolean(activeScene);
    const scenePlugin = getScenePluginDto();
    const isSceneDesktopOpen = hasScene && Boolean(scenePlugin?.is_desktop_open);
    const desktopTip = !hasScene
        ? t('hub.scene_controls_disabled')
        : t(isSceneDesktopOpen ? 'hub.scene_desktop_close_title' : 'hub.scene_desktop_open_title');
    const copyTip = hasScene ? t('hub.scene_copy_url_title') : t('hub.scene_controls_disabled');
    const settingsTip = hasScene ? t('hub.scene_settings_title') : t('hub.scene_controls_disabled');

    syncFields({
        'plugin-trigger-scene': { text: activeName },
        'plugin-trigger-count': { text: `(${activeCount})`, classes: { 'is-zero': activeCount === 0 } },
        'plugin-dropdown-btn': { title: `${t('plugin.trigger_title')} · ${activeName}${sceneSuffix}${pendingPart}` },
        'scene-desktop-btn': {
            disabled: !(hasScene && Boolean(scenePlugin)),
            classes: { active: isSceneDesktopOpen },
            text: t(isSceneDesktopOpen ? 'hub.plugin_desktop_on' : 'hub.plugin_desktop_off'),
            title: desktopTip,
            attrs: { 'aria-pressed': String(isSceneDesktopOpen), 'aria-label': desktopTip },
        },
        'scene-copy-url-btn': { disabled: !hasScene, title: copyTip, attrs: { 'aria-label': copyTip } },
        'scene-settings-btn': { disabled: !hasScene, title: settingsTip, attrs: { 'aria-label': settingsTip } },
    });

    const triggerBtn = $id('plugin-dropdown-btn');
    if (triggerBtn) {
        if (activeScene?.color) applySceneThemeVars(triggerBtn, activeScene.color);
        else clearSceneThemeVars(triggerBtn);
    }
}

export function setSceneListExpanded(expanded) {
    state.sceneListExpanded = Boolean(expanded);
    syncFields({
        'scene-expand-list': { hidden: !state.sceneListExpanded },
        'scene-accordion-toggle': { attrs: { 'aria-expanded': String(state.sceneListExpanded) } },
    });
}

export function renderScenes(payload) {
    if (payload && typeof payload === 'object') {
        if (typeof payload.active_scene === 'number') state.activeSceneId = payload.active_scene;
        if (Array.isArray(payload.scenes)) state.scenes = payload.scenes.filter((s) => s && Number(s.id) > 0);
        if (payload.active_plugins && typeof payload.active_plugins === 'object') {
            applyActivePluginsState(payload.active_plugins);
        }
    }
    const ordered = state.scenes.filter((s) => s && Number(s.id) > 0).sort((a, b) => Number(a.id) - Number(b.id));
    const activeScene = ordered.find((s) => Number(s.id) === Number(state.activeSceneId)) || null;
    const activeName = activeScene ? formatSceneDisplayName(activeScene) : t('scene.unselected');

    updateTopbarTrigger();
    syncFields({ 'scene-current-label': { text: activeName } });

    const sceneToggleBtn = $id('scene-accordion-toggle');
    if (sceneToggleBtn) {
        if (activeScene?.color) applySceneThemeVars(sceneToggleBtn, activeScene.color);
        else clearSceneThemeVars(sceneToggleBtn);
    }
    setSceneListExpanded(state.sceneListExpanded);

    const listEl = $id('scene-expand-list');
    if (!listEl) return;
    listEl.replaceChildren();

    ordered.forEach((s) => {
        const isActive = Number(s.id) === Number(state.activeSceneId);
        const rowName = formatSceneDisplayName(s);
        const cnt = getSceneActivePluginCount(s.id);
        const gearTitle = t('hub.scene_detail_title');

        const row = el('div', { className: `hub-scene-row${isActive ? ' active' : ''}` }, [
            el(
                'button',
                {
                    type: 'button',
                    className: 'hub-scene-row-main',
                    title: s.description || undefined,
                    attrs: { 'aria-pressed': String(isActive) },
                    onclick: async (e) => {
                        e.stopPropagation();
                        if (isActive) {
                            setSceneListExpanded(false);
                            return;
                        }
                        const updated = await safeInvoke(
                            'set_active_scene',
                            { sceneId: Number(s.id) },
                            { lockKey: 'scene-switch' }
                        );
                        if (updated === undefined) return;
                        setSceneListExpanded(false);
                        state.expandedPluginName = null;
                        if (updated) renderScenes(updated);
                        const freshPlugins = await safeInvoke('get_plugins');
                        if (Array.isArray(freshPlugins)) renderPlugins(freshPlugins);
                        if (state.qrDrawerOpen) fetchPluginQrUrls();
                        showToast(t('toast.switched_scene', { name: rowName }));
                    },
                },
                [
                    el('span', { className: 'hub-scene-row-left' }, [
                        el('span', { className: 'hub-scene-row-dot' }),
                        el('span', { className: 'hub-scene-row-name', text: rowName }),
                    ]),
                    cnt > 0 && el('span', { className: 'hub-scene-row-count', text: t('scene.plugins_count', { count: cnt }) }),
                ]
            ),
            el(
                'button',
                {
                    type: 'button',
                    className: 'hub-scene-row-gear',
                    title: gearTitle,
                    attrs: { 'aria-label': `${gearTitle} · ${rowName}` },
                    onclick: async (e) => {
                        e.stopPropagation();
                        setPluginMenuOpen(false);
                        await safeInvoke('open_scene_detail', { sceneId: Number(s.id) }, {
                            toastOk: t('toast.opened_scene_detail', { name: rowName }),
                        });
                    },
                },
                [icon('gear', 11)]
            ),
        ]);
        if (s.color) applySceneThemeVars(row, s.color);
        listEl.appendChild(row);
    });

    listEl.appendChild(
        el('div', { className: 'hub-scene-popover-footer' }, [
            el('button', {
                type: 'button',
                className: 'hub-scene-footer-btn',
                text: t('hub.manage_all_scenes'),
                onclick: async (e) => {
                    e.stopPropagation();
                    setPluginMenuOpen(false);
                    await safeInvoke('open_scenes_manage', undefined, { toastOk: t('toast.opened_scenes') });
                },
            }),
        ])
    );

    scheduleSyncPanelMinWidth();
}

export function bindSceneHubEvents() {
    $id('scene-accordion-toggle')?.addEventListener('click', (e) => {
        e.stopPropagation();
        setSceneListExpanded(!state.sceneListExpanded);
    });

    $id('scene-desktop-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const activeScene = getActiveBusinessScene();
        const scenePlugin = getScenePluginDto();
        if (!activeScene || !scenePlugin) return;
        const ok = await toggleDesktopOverlay(
            scenePlugin.name,
            Boolean(scenePlugin.is_desktop_open),
            formatSceneDisplayName(activeScene)
        );
        if (!ok || !invoke) return;
        const [freshScenes, freshPlugins] = await Promise.all([
            invoke('get_scenes').catch(() => null),
            invoke('get_plugins').catch(() => null),
        ]);
        if (freshScenes) renderScenes(freshScenes);
        if (Array.isArray(freshPlugins)) renderPlugins(freshPlugins);
    });

    $id('scene-copy-url-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!getActiveBusinessScene()) return;
        const url = getScenePluginDto()?.url || '';
        copyWithFeedback(url, $id('scene-copy-url-btn'), {
            mode: 'icon',
            toastOk: t('toast.copied_url', { url }),
            errLabel: 'copy scene url',
        });
    });

    $id('scene-settings-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const activeScene = getActiveBusinessScene();
        if (!activeScene) return;
        const pluginName = getScenePluginDto()?.name || 'canvas';
        setPluginMenuOpen(false);
        await safeInvoke('open_plugin_manage', { pluginName }, {
            toastOk: t('toast.opened_scene_manage', { name: formatSceneDisplayName(activeScene) }),
            errLabel: 'open_plugin_manage(canvas)',
        });
    });

    $id('plugin-dropdown-btn')?.addEventListener('click', async () => {
        const menu = $id('plugin-dropdown-menu');
        const willOpen = menu ? menu.classList.contains('hidden') : false;
        setPluginMenuOpen(willOpen);
        if (willOpen && invoke) {
            try {
                const [scenesPayload, plugins] = await Promise.all([
                    invoke('get_scenes'),
                    invoke('get_plugins'),
                    fetchPendingAclCount(),
                ]);
                if (scenesPayload) renderScenes(scenesPayload);
                if (Array.isArray(plugins)) renderPlugins(plugins);
            } catch (err) {
                console.error('Failed to refresh scenes/plugins:', err);
            }
        }
    });
}
