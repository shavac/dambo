import { buildSceneCanvasUrl, getScenePluginDto, state } from '../state.js';
import {
    $id,
    copyWithFeedback,
    el,
    formatPluginDisplayName,
    formatSceneDisplayName,
    icon,
    syncFields,
    t,
} from '../ui.js';
import { invoke, safeInvoke, toggleDesktopOverlay } from '../api.js';
import { closeAllMenus, scheduleSyncPanelMinWidth, setPluginMenuOpen, syncWindowHeight } from '../panel-window.js';
import { renderScenes, updateTopbarTrigger } from './scene-hub.js';
import { openPluginQrView, setQrDrawerOpen, syncQrViewControls } from './qr-drawer.js';

function buildPluginSceneRefMap(orderedScenes, externalPlugins) {
    const sceneById = new Map(orderedScenes.map((s) => [Number(s.id), s]));
    const byPlugin = new Map();
    const ssotScenes = Array.isArray(state.activePlugins?.scenes) ? state.activePlugins.scenes : [];
    const ssotById = new Map(ssotScenes.map((entry) => [Number(entry.scene_id), entry]));

    const addUsage = (pluginName, scene, count) => {
        if (!pluginName || !scene || count <= 0) return;
        let list = byPlugin.get(pluginName);
        if (!list) {
            list = [];
            byPlugin.set(pluginName, list);
        }
        const existing = list.find((item) => Number(item.scene.id) === Number(scene.id));
        if (existing) {
            existing.count += count;
        } else {
            list.push({ scene, count });
        }
    };

    for (const scene of orderedScenes) {
        const entry = ssotById.get(Number(scene.id));
        if (!entry || !Array.isArray(entry.active_plugins)) continue;
        for (const ap of entry.active_plugins) {
            if (!ap?.plugin_name || !ap.has_active_display) continue;
            const cnt = Math.max(1, Math.floor(Number(ap.display_instance_count || 1)));
            addUsage(ap.plugin_name, sceneById.get(Number(scene.id)) || scene, cnt);
        }
    }

    const activeScene = sceneById.get(Number(state.activeSceneId)) || orderedScenes[0] || null;
    if (activeScene && Array.isArray(externalPlugins)) {
        for (const p of externalPlugins) {
            if (p?.name && p.is_desktop_open) {
                addUsage(p.name, activeScene, 1);
            }
        }
    }
    return byPlugin;
}

function buildSceneTabsBar(orderedScenes, activeSceneId) {
    const bar = el('div', { className: 'scene-tabs-bar', attrs: { role: 'tablist' } });
    bar.addEventListener(
        'wheel',
        (e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && bar.scrollWidth > bar.clientWidth) {
                e.preventDefault();
                bar.scrollLeft += e.deltaY;
            }
        },
        { passive: false }
    );

    const openSet = new Set(Array.isArray(state.desktopOpenSceneIds) ? state.desktopOpenSceneIds : []);
    for (const scene of orderedScenes) {
        const sceneId = Number(scene.id);
        const isActive = sceneId === activeSceneId;
        const isDesktopOpen = openSet.has(sceneId);
        const displayName = formatSceneDisplayName(scene);
        const tabBtn = el('button', {
            type: 'button',
            className: `scene-tab-btn${isActive ? ' active' : ''}${isDesktopOpen ? ' desktop-open' : ''}`,
            text: displayName,
            title: [displayName, scene.description || ''].filter(Boolean).join(' · '),
            attrs: {
                role: 'tab',
                'aria-selected': String(isActive),
            },
            onclick: async (e) => {
                e.stopPropagation();
                if (sceneId === state.activeSceneId) return;
                const prevSceneId = state.activeSceneId;
                state.activeSceneId = sceneId;
                if (state.expandedRowKey?.startsWith('scene:')) {
                    state.expandedRowKey = `scene:${sceneId}`;
                }
                renderPlugins(state.plugins);
                if (!invoke) return;
                const freshScenes = await safeInvoke(
                    'set_active_scene',
                    { sceneId },
                    { errLabel: 'set_active_scene' }
                );
                if (freshScenes) {
                    renderScenes(freshScenes);
                    if (state.qrDrawerOpen && typeof state.qrTarget === 'string' && state.qrTarget.startsWith('scene:')) {
                        openPluginQrView(`scene:${sceneId}`, state.qrPage || 'view');
                    }
                    const freshPlugins = await invoke('get_plugins').catch(() => null);
                    renderPlugins(Array.isArray(freshPlugins) ? freshPlugins : state.plugins);
                    syncWindowHeight();
                } else {
                    state.activeSceneId = prevSceneId;
                    renderPlugins(state.plugins);
                }
            },
        });
        tabBtn.style.setProperty('--tab-color', scene.color || '#38bdf8');
        bar.appendChild(tabBtn);
    }
    return bar;
}

function buildSceneCanvasSummaryInfo(sceneId) {
    const ssotScenes = Array.isArray(state.activePlugins?.scenes) ? state.activePlugins.scenes : [];
    const entry = ssotScenes.find((s) => Number(s?.scene_id) === Number(sceneId));
    const list = Array.isArray(entry?.active_plugins)
        ? entry.active_plugins.filter((ap) => ap && ap.referenced_by_canvas && ap.plugin_name)
        : [];
    const pluginByName = new Map((Array.isArray(state.plugins) ? state.plugins : []).map((p) => [p.name, p]));
    const names = list.map((ap) => {
        const dto = pluginByName.get(ap.plugin_name);
        return dto ? formatPluginDisplayName(dto) : ap.plugin_name;
    });
    return { count: list.length, names };
}

function buildSceneCanvasRow(scene, canvasPlugin) {
    const sceneId = Number(scene.id);
    const rowKey = `scene:${sceneId}`;
    const displayName = formatSceneDisplayName(scene);
    const sceneColor = scene.color || '#38bdf8';
    const isDesktopOpen = state.desktopOpenSceneIds.includes(sceneId);
    const isQrActive = state.qrDrawerOpen && state.qrTarget === rowKey;
    const canvasUrl = buildSceneCanvasUrl(scene);
    const canvasInfo = buildSceneCanvasSummaryInfo(sceneId);
    const summaryText = t('hub.scene_canvas_summary', { name: displayName, count: canvasInfo.count });
    const summaryTooltip = [
        canvasInfo.names.length > 0 ? canvasInfo.names.join(' / ') : '',
        scene.description || '',
        canvasUrl,
    ]
        .filter(Boolean)
        .join('\n');
    const desktopTitle = t(isDesktopOpen ? 'hub.scene_desktop_close_title' : 'hub.scene_desktop_open_title');
    const canvasPluginName = canvasPlugin?.name || 'canvas';

    const copyBtn = el(
        'button',
        {
            type: 'button',
            className: 'plugin-copy-btn',
            title: t('hub.scene_copy_url_title'),
            attrs: { 'aria-label': `${t('hub.scene_copy_url_title')} · ${displayName}` },
            onclick: (e) => {
                e.stopPropagation();
                copyWithFeedback(canvasUrl, copyBtn, { mode: 'icon', errLabel: 'copy scene canvas url' });
            },
        },
        [icon('link', 12)]
    );

    const card = el(
        'div',
        {
            className: `plugin-row-card scene-canvas-row${isDesktopOpen ? ' desktop-open' : ''}`,
        },
        [
            el('div', { className: 'plugin-row-top' }, [
                el('div', { className: 'plugin-row-main' }, [
                    el('span', {
                        className: 'plugin-row-title scene-canvas-summary',
                        text: summaryText,
                        title: summaryTooltip || undefined,
                    }),
                ]),
                el('button', {
                    type: 'button',
                    className: `plugin-desktop-chip${isDesktopOpen ? ' active' : ''}`,
                    text: t(isDesktopOpen ? 'hub.plugin_desktop_on' : 'hub.plugin_desktop_off'),
                    title: desktopTitle,
                    disabled: !canvasPlugin,
                    attrs: {
                        'aria-label': `${desktopTitle} · ${displayName}`,
                        'aria-pressed': String(isDesktopOpen),
                    },
                    onclick: async (e) => {
                        e.stopPropagation();
                        state.suppressBlurCloseUntil = Date.now() + 650;
                        const ok = await toggleDesktopOverlay(canvasPluginName, isDesktopOpen, displayName, sceneId);
                        if (!ok || !invoke) return;
                        const [freshScenes, freshPlugins] = await Promise.all([
                            invoke('get_scenes').catch(() => null),
                            invoke('get_plugins').catch(() => null),
                        ]);
                        if (freshScenes) renderScenes(freshScenes);
                        if (Array.isArray(freshPlugins)) renderPlugins(freshPlugins);
                    },
                }),
                copyBtn,
                el(
                    'button',
                    {
                        type: 'button',
                        className: `plugin-copy-btn${isQrActive ? ' active' : ''}`,
                        title: t('hub.plugin_action_qr'),
                        attrs: {
                            'aria-label': `${t('hub.plugin_action_qr')} · ${displayName}`,
                            'aria-pressed': String(isQrActive),
                        },
                        onclick: (e) => {
                            e.stopPropagation();
                            if (state.qrDrawerOpen && state.qrTarget === rowKey) setQrDrawerOpen(false);
                            else openPluginQrView(rowKey, 'view');
                        },
                    },
                    [icon('qr', 12)]
                ),
                el(
                    'button',
                    {
                        type: 'button',
                        className: 'plugin-copy-btn',
                        title: t('hub.scene_settings_title'),
                        attrs: { 'aria-label': `${t('hub.scene_settings_title')} · ${displayName}` },
                        onclick: async (e) => {
                            e.stopPropagation();
                            setPluginMenuOpen(false);
                            await safeInvoke('open_plugin_manage', { pluginName: canvasPluginName, sceneId }, {
                                toastOk: t('toast.opened_scene_manage', { name: displayName }),
                                errLabel: 'open_plugin_manage(canvas)',
                            });
                        },
                    },
                    [icon('gear', 12)]
                ),
            ]),
        ]
    );
    card.style.setProperty('--scene-accent', sceneColor);
    return card;
}

function buildPluginSceneDots(refs) {
    if (!Array.isArray(refs) || refs.length === 0) return null;
    const dots = [];
    for (const { scene, count } of refs) {
        const sceneName = formatSceneDisplayName(scene);
        const dotTitle =
            count > 1
                ? `${t('hub.plugin_ref_scene_display', { scene: sceneName })} ×${count}`
                : t('hub.plugin_ref_scene_display', { scene: sceneName });
        const renderCount = Math.min(Math.max(1, Number(count || 1)), 6);
        for (let i = 0; i < renderCount; i++) {
            const dot = el('span', {
                className: 'plugin-scene-dot',
                title: dotTitle,
                attrs: { 'aria-label': dotTitle },
            });
            dot.style.setProperty('--dot-color', scene.color || '#38bdf8');
            dots.push(dot);
        }
    }
    return dots.length > 0 ? el('span', { className: 'plugin-scene-dots' }, dots) : null;
}

function buildPluginCard(p, sceneRefs) {
    const isDesktopOpen = Boolean(p.is_desktop_open);
    const displayName = formatPluginDisplayName(p);
    const desktopTitle = t(isDesktopOpen ? 'plugin.close_desktop' : 'plugin.open_desktop');
    const isQrActive = state.qrDrawerOpen && state.qrTarget === p.name;
    const refNames =
        Array.isArray(sceneRefs) && sceneRefs.length > 0
            ? sceneRefs.map((r) => formatSceneDisplayName(r.scene)).join(' / ')
            : '';

    const copyBtn = el(
        'button',
        {
            type: 'button',
            className: 'plugin-copy-btn',
            title: t('plugin.copy_url'),
            attrs: { 'aria-label': `${t('plugin.copy_url')} · ${displayName}` },
            onclick: (e) => {
                e.stopPropagation();
                copyWithFeedback(p.url, copyBtn, { mode: 'icon', errLabel: 'copy plugin url' });
            },
        },
        [icon('link', 12)]
    );

    return el(
        'div',
        {
            className: `plugin-row-card${isDesktopOpen ? ' desktop-open' : ''}`,
        },
        [
            el('div', { className: 'plugin-row-top' }, [
                el('div', { className: 'plugin-row-main' }, [
                    el('span', {
                        className: 'plugin-row-title',
                        text: displayName,
                        title: [p.description || '', refNames, p.url || ''].filter(Boolean).join('\n') || undefined,
                    }),
                    buildPluginSceneDots(sceneRefs),
                ]),
                el('button', {
                    type: 'button',
                    className: `plugin-desktop-chip${isDesktopOpen ? ' active' : ''}`,
                    text: t(isDesktopOpen ? 'hub.plugin_desktop_on' : 'hub.plugin_desktop_off'),
                    title: desktopTitle,
                    attrs: {
                        'aria-label': `${desktopTitle} · ${displayName}`,
                        'aria-pressed': String(isDesktopOpen),
                    },
                    onclick: async (e) => {
                        e.stopPropagation();
                        state.suppressBlurCloseUntil = Date.now() + 650;
                        const ok = await toggleDesktopOverlay(p.name, isDesktopOpen, displayName);
                        if (!ok) return;
                        const fresh = await safeInvoke('get_plugins');
                        if (Array.isArray(fresh)) renderPlugins(fresh);
                    },
                }),
                copyBtn,
                el(
                    'button',
                    {
                        type: 'button',
                        className: `plugin-copy-btn${isQrActive ? ' active' : ''}`,
                        title: t('hub.plugin_action_qr'),
                        attrs: {
                            'aria-label': `${t('hub.plugin_action_qr')} · ${displayName}`,
                            'aria-pressed': String(isQrActive),
                        },
                        onclick: (e) => {
                            e.stopPropagation();
                            if (state.qrDrawerOpen && state.qrTarget === p.name) setQrDrawerOpen(false);
                            else openPluginQrView(p.name, 'view');
                        },
                    },
                    [icon('qr', 12)]
                ),
                el(
                    'button',
                    {
                        type: 'button',
                        className: 'plugin-copy-btn',
                        title: t('plugin.open_manage'),
                        attrs: { 'aria-label': `${t('plugin.open_manage')} · ${displayName}` },
                        onclick: async (e) => {
                            e.stopPropagation();
                            await safeInvoke('open_plugin_manage', { pluginName: p.name }, {
                                toastOk: t('toast.opened_manage', { name: displayName }),
                            });
                        },
                    },
                    [icon('gear', 12)]
                ),
            ]),
        ]
    );
}

export function renderPlugins(plugins) {
    state.plugins = Array.isArray(plugins) ? plugins : [];
    const externalPlugins = state.plugins.filter((p) => p && !p.is_builtin);
    const canvasPlugin = getScenePluginDto();
    const orderedScenes = state.scenes
        .filter((s) => s && Number(s.id) > 0)
        .sort((a, b) => Number(a.id) - Number(b.id));

    const validRowKeys = new Set([
        ...orderedScenes.map((s) => `scene:${Number(s.id)}`),
        ...externalPlugins.map((p) => `plugin:${p.name}`),
    ]);
    if (state.expandedRowKey && !validRowKeys.has(state.expandedRowKey)) {
        state.expandedRowKey = null;
    }

    const listEl = $id('plugin-cards-list');
    if (!listEl) return;
    listEl.replaceChildren();

    // Section 1: Scene Canvases
    const scenesHeader = el('div', { className: 'hub-section-header' }, [
        el('span', {
            className: 'hub-section-title',
            text: t('hub.section_scene_canvases', { count: orderedScenes.length }),
        }),
        el(
            'button',
            {
                type: 'button',
                className: 'hub-section-action-btn is-icon',
                title: t('hub.manage_all_scenes'),
                attrs: { 'aria-label': t('hub.manage_all_scenes') },
                onclick: async (e) => {
                    e.stopPropagation();
                    setPluginMenuOpen(false);
                    await safeInvoke('open_scenes_manage', undefined, { toastOk: t('toast.opened_scenes') });
                },
            },
            [icon('plus', 12)]
        ),
    ]);
    listEl.appendChild(scenesHeader);

    if (orderedScenes.length === 0) {
        listEl.appendChild(el('div', { className: 'plugin-empty', text: t('scene.unselected') }));
    } else {
        const activeScene =
            orderedScenes.find((s) => Number(s.id) === Number(state.activeSceneId)) || orderedScenes[0];
        listEl.appendChild(buildSceneTabsBar(orderedScenes, Number(activeScene.id)));
        listEl.appendChild(buildSceneCanvasRow(activeScene, canvasPlugin));
    }

    // Section 2: External Plugins
    listEl.appendChild(
        el('div', { className: 'hub-section-header hub-section-divider' }, [
            el('span', {
                className: 'hub-section-title',
                text: t('hub.section_external_plugins', { count: externalPlugins.length }),
            }),
        ])
    );

    if (externalPlugins.length === 0) {
        listEl.appendChild(el('div', { className: 'plugin-empty', text: t('plugin.empty') }));
    } else {
        const pluginSceneRefs = buildPluginSceneRefMap(orderedScenes, externalPlugins);
        externalPlugins.forEach((p) => listEl.appendChild(buildPluginCard(p, pluginSceneRefs.get(p.name) || [])));
    }

    const isQrTargetValid =
        state.qrTarget === '__admin__' ||
        (typeof state.qrTarget === 'string' &&
            state.qrTarget.startsWith('scene:') &&
            orderedScenes.some((s) => `scene:${Number(s.id)}` === state.qrTarget)) ||
        externalPlugins.some((p) => p.name === state.qrTarget);
    if (state.qrDrawerOpen && !isQrTargetValid) {
        setQrDrawerOpen(false);
    } else {
        syncQrViewControls();
    }
    updateTopbarTrigger();
    scheduleSyncPanelMinWidth();
}

export function renderPendingAclBadge(count) {
    state.pendingAclCount = Number.isFinite(Number(count)) ? Math.max(0, Number(count)) : 0;
    const isEmpty = state.pendingAclCount === 0;
    syncFields({
        'console-pending-badge': { hidden: isEmpty },
        'hub-acl-banner': { hidden: isEmpty },
        ...(isEmpty ? {} : { 'hub-acl-banner-text': { text: t('hub.acl_pending_banner', { count: state.pendingAclCount }) } }),
    });
    updateTopbarTrigger();
}

export async function fetchPendingAclCount() {
    if (!invoke) return;
    try {
        renderPendingAclBadge(await invoke('get_pending_acl_count'));
    } catch (err) {
        console.error('Failed to fetch pending ACL count:', err);
    }
}

export function bindPluginHubEvents() {
    $id('hub-acl-review-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!invoke) return;
        closeAllMenus();
        await safeInvoke('open_admin_console', { view: 'acl' }, {
            toastOk: t('toast.opened_admin'),
            errLabel: 'open_admin_console(acl)',
        });
    });

    $id('console-open-btn')?.addEventListener('click', async () => {
        if (!invoke) return;
        closeAllMenus();
        await safeInvoke('open_admin_console', { view: 'plugins' }, {
            toastOk: t('toast.opened_admin'),
        });
    });

    $id('plugin-open-dir-btn')?.addEventListener('click', () => {
        if (invoke) invoke('open_plugins_dir').catch(console.error);
    });
}
