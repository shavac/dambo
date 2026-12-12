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

function formatCompactCount(raw) {
    const n = Math.max(0, Math.floor(Number(raw || 0)));
    return n > 99 ? '99+' : String(n);
}

const SOURCE_ORDER_NO_DESKTOP = [
    ['livehime', 'hub.source_livehime'],
    ['obs', 'hub.source_obs'],
    ['lan', 'hub.source_lan'],
    ['browser', 'hub.source_browser'],
];

function formatSourceCountsLine(byType, includeDesktop) {
    if (!byType) return '';
    const order = includeDesktop
        ? [['desktop', 'hub.source_desktop'], ...SOURCE_ORDER_NO_DESKTOP]
        : SOURCE_ORDER_NO_DESKTOP;
    return order
        .map(([key, labelKey]) => {
            const n = Number(byType[key] || 0);
            return n > 0 ? `${t(labelKey)} ×${n}` : '';
        })
        .filter(Boolean)
        .join(' · ');
}

function formatCountsBreakdownTooltip(summary) {
    if (!summary) return t('hub.tooltip_no_web_clients');
    const segments = [];
    const displayLine = formatSourceCountsLine(summary.display_by_type, false);
    if (displayLine) segments.push(`${t('hub.tooltip_display_prefix')}${displayLine}`);
    const manageLine = formatSourceCountsLine(summary.manage_by_type, false);
    if (manageLine) segments.push(`${t('hub.tooltip_manage_prefix')}${manageLine}`);
    return segments.length > 0 ? segments.join(t('hub.tooltip_separator')) : t('hub.tooltip_no_web_clients');
}

function buildSceneCanvasOpenSummary(canvasPlugin, sceneId) {
    const breakdown = canvasPlugin?.open_instances?.breakdown;
    if (!Array.isArray(breakdown) || breakdown.length === 0) return null;
    const displayByType = { desktop: 0, livehime: 0, obs: 0, lan: 0, browser: 0 };
    const manageByType = { desktop: 0, livehime: 0, obs: 0, lan: 0, browser: 0 };
    let displayWebCount = 0;
    let manageCount = 0;
    for (const item of breakdown) {
        if (!item || Number(item.scene) !== Number(sceneId)) continue;
        const cnt = Math.max(0, Math.floor(Number(item.count || 0)));
        if (cnt === 0) continue;
        const ctype = String(item.client_type || '');
        if (item.page_kind === 'manage') {
            if (ctype in manageByType) manageByType[ctype] += cnt;
            manageCount += cnt;
        } else {
            if (ctype in displayByType) displayByType[ctype] += cnt;
            if (ctype !== 'desktop') displayWebCount += cnt;
        }
    }
    return {
        display_web_count: displayWebCount,
        manage_count: manageCount,
        display_by_type: displayByType,
        manage_by_type: manageByType,
    };
}

function buildPluginSceneRefMap(orderedScenes) {
    const sceneById = new Map(orderedScenes.map((s) => [Number(s.id), s]));
    const byPlugin = new Map();
    const ssotScenes = Array.isArray(state.activePlugins?.scenes) ? state.activePlugins.scenes : [];
    const ssotById = new Map(ssotScenes.map((entry) => [Number(entry.scene_id), entry]));

    for (const scene of orderedScenes) {
        const entry = ssotById.get(Number(scene.id));
        if (!entry || !Array.isArray(entry.active_plugins)) continue;
        for (const ap of entry.active_plugins) {
            if (!ap?.plugin_name) continue;
            if (!ap.referenced_by_canvas && !ap.has_active_display) continue;
            let list = byPlugin.get(ap.plugin_name);
            if (!list) {
                list = [];
                byPlugin.set(ap.plugin_name, list);
            }
            list.push({
                scene: sceneById.get(Number(scene.id)) || scene,
                referencedByCanvas: Boolean(ap.referenced_by_canvas),
                hasActiveDisplay: Boolean(ap.has_active_display),
            });
        }
    }
    return byPlugin;
}

function buildCountGroup(summary) {
    const displayWebCount = summary ? Number(summary.display_web_count || 0) : 0;
    const manageCount = summary ? Number(summary.manage_count || 0) : 0;
    const countSlot = (count, iconName) =>
        el('span', { className: `plugin-count-slot${count === 0 ? ' is-zero' : ''}` }, [
            el('span', { className: 'plugin-count-num', text: formatCompactCount(count) }),
            icon(iconName, 12),
        ]);
    return el('div', { className: 'plugin-count-group', title: formatCountsBreakdownTooltip(summary) }, [
        countSlot(displayWebCount, 'globe'),
        countSlot(manageCount, 'gear'),
    ]);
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
    const isExpanded = state.expandedRowKey === rowKey;
    const isQrActive = state.qrDrawerOpen && state.qrTarget === rowKey;
    const canvasUrl = buildSceneCanvasUrl(scene);
    const summary = buildSceneCanvasOpenSummary(canvasPlugin, sceneId);
    const canvasInfo = buildSceneCanvasSummaryInfo(sceneId);
    const summaryText =
        canvasInfo.count > 0
            ? t('hub.scene_canvas_summary', { count: canvasInfo.count })
            : t('hub.scene_canvas_empty');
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
            className: `plugin-row-card scene-canvas-row${isDesktopOpen ? ' desktop-open' : ''}${isExpanded ? ' expanded' : ''}`,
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
                buildCountGroup(summary),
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
                        className: 'plugin-more-btn',
                        title: t('hub.plugin_more_title'),
                        attrs: {
                            'aria-label': `${t('hub.plugin_more_title')} · ${displayName}`,
                            'aria-expanded': String(isExpanded),
                        },
                        onclick: (e) => {
                            e.stopPropagation();
                            state.expandedRowKey = isExpanded ? null : rowKey;
                            renderPlugins(state.plugins);
                        },
                    },
                    [icon('moreDots', 12)]
                ),
            ]),
            el('div', { className: `plugin-subactions${isExpanded ? '' : ' hidden'}` }, [
                el(
                    'button',
                    {
                        type: 'button',
                        className: `plugin-sub-btn${isQrActive ? ' active' : ''}`,
                        onclick: (e) => {
                            e.stopPropagation();
                            if (state.qrDrawerOpen && state.qrTarget === rowKey) setQrDrawerOpen(false);
                            else openPluginQrView(rowKey, 'view');
                        },
                    },
                    [icon('qr', 11), el('span', { text: t('hub.plugin_action_qr') })]
                ),
                el(
                    'button',
                    {
                        type: 'button',
                        className: 'plugin-sub-btn',
                        title: t('hub.scene_settings_title'),
                        onclick: async (e) => {
                            e.stopPropagation();
                            setPluginMenuOpen(false);
                            await safeInvoke('open_plugin_manage', { pluginName: canvasPluginName, sceneId }, {
                                toastOk: t('toast.opened_scene_manage', { name: displayName }),
                                errLabel: 'open_plugin_manage(canvas)',
                            });
                        },
                    },
                    [icon('gear', 11), el('span', { text: t('hub.scene_action_canvas') })]
                ),
                el(
                    'button',
                    {
                        type: 'button',
                        className: 'plugin-sub-btn',
                        title: t('hub.scene_detail_title'),
                        onclick: async (e) => {
                            e.stopPropagation();
                            setPluginMenuOpen(false);
                            await safeInvoke('open_scene_detail', { sceneId }, {
                                toastOk: t('toast.opened_scene_detail', { name: displayName }),
                                errLabel: 'open_scene_detail',
                            });
                        },
                    },
                    [icon('gear', 11), el('span', { text: t('hub.scene_action_settings') })]
                ),
            ]),
        ]
    );
    card.style.setProperty('--scene-accent', sceneColor);
    return card;
}

function buildPluginSceneDots(refs) {
    if (!Array.isArray(refs) || refs.length === 0) return null;
    const dots = refs.map(({ scene, referencedByCanvas, hasActiveDisplay }) => {
        const sceneName = formatSceneDisplayName(scene);
        const dotTitle =
            referencedByCanvas && hasActiveDisplay
                ? t('hub.plugin_ref_scene_both', { scene: sceneName })
                : referencedByCanvas
                  ? t('hub.plugin_ref_scene_canvas', { scene: sceneName })
                  : t('hub.plugin_ref_scene_display', { scene: sceneName });
        const dot = el('span', {
            className: `plugin-scene-dot${referencedByCanvas ? '' : ' is-display-only'}`,
            title: dotTitle,
            attrs: { 'aria-label': dotTitle },
        });
        dot.style.setProperty('--dot-color', scene.color || '#38bdf8');
        return dot;
    });
    return el('span', { className: 'plugin-scene-dots' }, dots);
}

function buildPluginCard(p, sceneRefs) {
    const rowKey = `plugin:${p.name}`;
    const isDesktopOpen = Boolean(p.is_desktop_open);
    const isExpanded = state.expandedRowKey === rowKey;
    const displayName = formatPluginDisplayName(p);
    const summary = p.open_instances || null;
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
            className: `plugin-row-card${isDesktopOpen ? ' desktop-open' : ''}${isExpanded ? ' expanded' : ''}`,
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
                buildCountGroup(summary),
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
                        className: 'plugin-more-btn',
                        title: t('hub.plugin_more_title'),
                        attrs: {
                            'aria-label': `${t('hub.plugin_more_title')} · ${displayName}`,
                            'aria-expanded': String(isExpanded),
                        },
                        onclick: (e) => {
                            e.stopPropagation();
                            state.expandedRowKey = isExpanded ? null : rowKey;
                            renderPlugins(state.plugins);
                        },
                    },
                    [icon('moreDots', 12)]
                ),
            ]),
            el('div', { className: `plugin-subactions${isExpanded ? '' : ' hidden'}` }, [
                el(
                    'button',
                    {
                        type: 'button',
                        className: `plugin-sub-btn${isQrActive ? ' active' : ''}`,
                        onclick: (e) => {
                            e.stopPropagation();
                            if (state.qrDrawerOpen && state.qrTarget === p.name) setQrDrawerOpen(false);
                            else openPluginQrView(p.name, 'view');
                        },
                    },
                    [icon('qr', 11), el('span', { text: t('hub.plugin_action_qr') })]
                ),
                el(
                    'button',
                    {
                        type: 'button',
                        className: 'plugin-sub-btn',
                        title: t('plugin.open_manage'),
                        onclick: async (e) => {
                            e.stopPropagation();
                            await safeInvoke('open_plugin_manage', { pluginName: p.name }, {
                                toastOk: t('toast.opened_manage', { name: displayName }),
                            });
                        },
                    },
                    [icon('gear', 11), el('span', { text: t('hub.plugin_action_settings') })]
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
        el('button', {
            type: 'button',
            className: 'hub-section-action-btn',
            text: t('hub.scene_manage_short'),
            title: t('hub.manage_all_scenes'),
            onclick: async (e) => {
                e.stopPropagation();
                setPluginMenuOpen(false);
                await safeInvoke('open_scenes_manage', undefined, { toastOk: t('toast.opened_scenes') });
            },
        }),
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
        const pluginSceneRefs = buildPluginSceneRefMap(orderedScenes);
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
