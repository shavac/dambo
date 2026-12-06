import { getActiveBusinessScene, state } from '../state.js';
import {
    $id,
    applySceneThemeVars,
    copyWithFeedback,
    el,
    formatPluginDisplayName,
    icon,
    syncFields,
    t,
} from '../ui.js';
import { invoke, safeInvoke, toggleDesktopOverlay } from '../api.js';
import { closeAllMenus, scheduleSyncPanelMinWidth } from '../panel-window.js';
import { updateTopbarTrigger } from './scene-hub.js';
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

function buildPluginCard(p, ctx) {
    const { hasBusinessScene, activeSceneColor, useSsot, ssotActiveMap, isPluginReferenced } = ctx;
    const isDesktopOpen = Boolean(p.is_desktop_open);
    const isExpanded = state.expandedPluginName === p.name;
    const ssotEntry = useSsot ? ssotActiveMap.get(p.name) : null;
    const isCanvasReferenced =
        hasBusinessScene && (useSsot ? Boolean(ssotEntry?.referenced_by_canvas) : Boolean(p.canvas_referenced));
    const isDisplayActive =
        hasBusinessScene && (useSsot ? Boolean(ssotEntry?.has_active_display) : Boolean(p.display_active_in_scene));
    const isReferencedInScene = isPluginReferenced(p);
    const sceneOverrideCount = hasBusinessScene ? Math.max(0, Number(p.scene_override_count || 0)) : 0;

    const refTooltip =
        isCanvasReferenced && isDisplayActive
            ? t('hub.plugin_canvas_and_display_title')
            : isCanvasReferenced
              ? t('hub.plugin_canvas_ref_title')
              : isDisplayActive
                ? t('hub.plugin_display_active_title')
                : '';
    const overrideTooltip =
        sceneOverrideCount > 0 ? t('hub.plugin_scene_override_title', { count: sceneOverrideCount }) : '';
    const displayName = formatPluginDisplayName(p);
    const summary = p.open_instances || null;
    const displayWebCount = summary ? Number(summary.display_web_count || 0) : 0;
    const manageCount = summary ? Number(summary.manage_count || 0) : 0;
    const desktopTitle = t(isDesktopOpen ? 'plugin.close_desktop' : 'plugin.open_desktop');
    const isQrActive = state.qrDrawerOpen && state.qrTarget === p.name;

    const countSlot = (count, iconName) =>
        el('span', { className: `plugin-count-slot${count === 0 ? ' is-zero' : ''}` }, [
            el('span', { className: 'plugin-count-num', text: formatCompactCount(count) }),
            icon(iconName, 12),
        ]);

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

    const card = el(
        'div',
        {
            className: `plugin-row-card${isDesktopOpen ? ' desktop-open' : ''}${isExpanded ? ' expanded' : ''}${isReferencedInScene ? ' is-scene-referenced' : ''}`,
        },
        [
            el('div', { className: 'plugin-row-top' }, [
                el(
                    'span',
                    {
                        className: 'plugin-scene-check-slot',
                        title: isReferencedInScene ? refTooltip : undefined,
                        attrs: isReferencedInScene ? undefined : { 'aria-hidden': 'true' },
                    },
                    isReferencedInScene ? [icon('check', 12)] : []
                ),
                el('span', {
                    className: 'plugin-row-title',
                    text: displayName,
                    title: [p.description || '', refTooltip, overrideTooltip, p.url || ''].filter(Boolean).join('\n') || undefined,
                }),
                el('div', { className: 'plugin-count-group', title: formatCountsBreakdownTooltip(summary) }, [
                    countSlot(displayWebCount, 'globe'),
                    countSlot(manageCount, 'gear'),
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
                            state.expandedPluginName = isExpanded ? null : p.name;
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

    if (isReferencedInScene && activeSceneColor) applySceneThemeVars(card, activeSceneColor);
    return card;
}

export function renderPlugins(plugins) {
    state.plugins = Array.isArray(plugins) ? plugins : [];
    const externalPlugins = state.plugins.filter((p) => p && !p.is_builtin);
    if (state.expandedPluginName && !externalPlugins.some((p) => p.name === state.expandedPluginName)) {
        state.expandedPluginName = null;
    }

    const listEl = $id('plugin-cards-list');
    if (!listEl) return;
    listEl.replaceChildren();

    if (externalPlugins.length === 0) {
        listEl.appendChild(el('div', { className: 'plugin-empty', text: t('plugin.empty') }));
    } else {
        const hasBusinessScene = Number(state.activeSceneId) > 0;
        const activeSceneColor = hasBusinessScene ? getActiveBusinessScene()?.color || null : null;
        const useSsot =
            hasBusinessScene &&
            state.activePlugins &&
            Number(state.activePlugins.active_scene) === Number(state.activeSceneId);
        const ssotActiveMap = new Map();
        if (useSsot && Array.isArray(state.activePlugins.active_scene_plugins)) {
            state.activePlugins.active_scene_plugins.forEach((ap) => {
                if (ap?.plugin_name) ssotActiveMap.set(ap.plugin_name, ap);
            });
        }
        const isPluginReferenced = (p) =>
            Boolean(hasBusinessScene && p && (useSsot ? ssotActiveMap.has(p.name) : p.is_active_in_scene));

        const cardCtx = { hasBusinessScene, activeSceneColor, useSsot, ssotActiveMap, isPluginReferenced };
        const appendGroup = (labelText, isReferencedGroup, items) => {
            if (items.length === 0) return;
            const header = el(
                'div',
                { className: `plugin-group-header${isReferencedGroup ? ' is-referenced-group' : ''}` },
                [
                    isReferencedGroup && activeSceneColor && el('span', { className: 'plugin-group-dot' }),
                    el('span', { text: labelText }),
                ]
            );
            if (isReferencedGroup && activeSceneColor) applySceneThemeVars(header, activeSceneColor);
            listEl.appendChild(header);
            items.forEach((p) => listEl.appendChild(buildPluginCard(p, cardCtx)));
        };

        if (hasBusinessScene) {
            const referenced = externalPlugins.filter(isPluginReferenced);
            const others = externalPlugins.filter((p) => !isPluginReferenced(p));
            appendGroup(t('hub.group_scene_referenced', { count: referenced.length }), true, referenced);
            appendGroup(t('hub.group_other_plugins', { count: others.length }), false, others);
        } else {
            externalPlugins.forEach((p) => listEl.appendChild(buildPluginCard(p, cardCtx)));
        }
    }

    if (state.qrDrawerOpen && state.qrTarget !== '__admin__' && !externalPlugins.some((p) => p.name === state.qrTarget)) {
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
