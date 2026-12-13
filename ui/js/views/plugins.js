import { buildSceneCanvasUrl, getScenePluginDto, state } from '../state.js';
import { $id, copyWithFeedback, el, formatPluginDisplayName, formatSceneDisplayName, icon, syncFields, t } from '../ui.js';
import { invoke, safeInvoke, toggleDesktopOverlay } from '../api.js';
import { closeAllMenus, scheduleSyncPanelMinWidth, setPluginMenuOpen, syncWindowHeight } from '../panel-window.js';
import { renderScenes, updateTopbarTrigger } from './scene-hub.js';
import { openPluginQrView, setQrDrawerOpen, syncQrViewControls } from './qr-drawer.js';

function buildPluginSceneRefMap(orderedScenes, externalPlugins) {
    const sceneById = new Map(orderedScenes.map((s) => [Number(s.id), s]));
    const ssotById = new Map((state.activePlugins?.scenes || []).map((e) => [Number(e.scene_id), e]));
    const byPlugin = new Map();
    const add = (name, scene, count) => {
        if (!name || !scene || count <= 0) return;
        const list = byPlugin.get(name) || (byPlugin.set(name, []), byPlugin.get(name));
        const hit = list.find((item) => Number(item.scene.id) === Number(scene.id));
        hit ? (hit.count += count) : list.push({ scene, count });
    };
    for (const scene of orderedScenes) {
        for (const ap of ssotById.get(Number(scene.id))?.active_plugins || []) {
            if (ap?.plugin_name && ap.has_active_display) {
                add(ap.plugin_name, sceneById.get(Number(scene.id)) || scene, Math.max(1, Math.floor(Number(ap.display_instance_count || 1))));
            }
        }
    }
    const activeScene = sceneById.get(Number(state.activeSceneId)) || orderedScenes[0];
    if (activeScene) externalPlugins.forEach((p) => p?.name && p.is_desktop_open && add(p.name, activeScene, 1));
    return byPlugin;
}

function buildSceneTabsBar(orderedScenes, activeSceneId) {
    const bar = el('div', { className: 'scene-tabs-bar', attrs: { role: 'tablist' } });
    bar.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && bar.scrollWidth > bar.clientWidth) { e.preventDefault(); bar.scrollLeft += e.deltaY; }
    }, { passive: false });
    const openSet = new Set(state.desktopOpenSceneIds || []);
    for (const scene of orderedScenes) {
        const sid = Number(scene.id), isActive = sid === activeSceneId, name = formatSceneDisplayName(scene);
        const btn = el('button', {
            type: 'button', text: name, title: [name, scene.description || ''].filter(Boolean).join(' · '),
            className: `scene-tab-btn${isActive ? ' active' : ''}${openSet.has(sid) ? ' desktop-open' : ''}`,
            attrs: { role: 'tab', 'aria-selected': String(isActive), 'data-action': 'scene-tab', 'data-scene-id': sid },
        });
        btn.style.setProperty('--tab-color', scene.color || '#38bdf8');
        bar.appendChild(btn);
    }
    return bar;
}

function buildPluginSceneDots(refs) {
    if (!refs?.length) return null;
    const dots = [];
    for (const { scene, count } of refs) {
        const base = t('hub.plugin_ref_scene_display', { scene: formatSceneDisplayName(scene) });
        const title = count > 1 ? `${base} ×${count}` : base;
        for (let i = 0; i < Math.min(Math.max(1, Number(count || 1)), 6); i++) {
            const dot = el('span', { className: 'plugin-scene-dot', title, attrs: { 'aria-label': title } });
            dot.style.setProperty('--dot-color', scene.color || '#38bdf8');
            dots.push(dot);
        }
    }
    return dots.length ? el('span', { className: 'plugin-scene-dots' }, dots) : null;
}

function buildRowCard(cfg) {
    const { isScene, accentColor, isDesktopOpen, title, titleTooltip, dots, desktopTitle, desktopDisabled, copyTitle, qrTarget, settingsTitle, url, pluginName, sceneId, displayName } = cfg;
    const isQrActive = state.qrDrawerOpen && state.qrTarget === qrTarget;
    const base = { 'data-plugin-name': pluginName, 'data-display-name': displayName, ...(sceneId ? { 'data-scene-id': sceneId } : {}) };
    const iconBtn = (ico, cls, ttl, attrs) => el('button', { type: 'button', className: cls, title: ttl, attrs: { ...attrs, 'aria-label': `${ttl} · ${displayName}` } }, [icon(ico, 12)]);
    const card = el('div', { className: `plugin-row-card${isScene ? ' scene-canvas-row' : ''}${isDesktopOpen ? ' desktop-open' : ''}` }, [
        el('div', { className: 'plugin-row-top' }, [
            el('div', { className: 'plugin-row-main' }, [
                el('span', { className: `plugin-row-title${isScene ? ' scene-canvas-summary' : ''}`, text: title, title: titleTooltip || undefined }),
                dots,
            ]),
            el('button', {
                type: 'button', className: `plugin-desktop-chip${isDesktopOpen ? ' active' : ''}`,
                text: t(isDesktopOpen ? 'hub.plugin_desktop_on' : 'hub.plugin_desktop_off'),
                title: desktopTitle, disabled: Boolean(desktopDisabled),
                attrs: { ...base, 'data-action': 'toggle-desktop', 'data-is-open': String(isDesktopOpen), 'aria-label': `${desktopTitle} · ${displayName}`, 'aria-pressed': String(isDesktopOpen) },
            }),
            iconBtn('link', 'plugin-copy-btn', copyTitle, { 'data-action': 'copy-url', 'data-url': url || '', 'data-err-label': isScene ? 'copy scene canvas url' : 'copy plugin url' }),
            iconBtn('qr', `plugin-copy-btn${isQrActive ? ' active' : ''}`, t('hub.plugin_action_qr'), { 'data-action': 'toggle-qr', 'data-qr-target': qrTarget, 'aria-pressed': String(isQrActive) }),
            iconBtn('gear', 'plugin-copy-btn', settingsTitle, { ...base, 'data-action': 'open-manage' }),
        ]),
    ]);
    if (accentColor) card.style.setProperty('--scene-accent', accentColor);
    return card;
}

export function renderPlugins(plugins) {
    state.plugins = Array.isArray(plugins) ? plugins : [];
    const externalPlugins = state.plugins.filter((p) => p && !p.is_builtin && !p.disabled);
    const canvasPlugin = getScenePluginDto();
    const orderedScenes = state.scenes.filter((s) => s && Number(s.id) > 0).sort((a, b) => Number(a.id) - Number(b.id));
    const listEl = $id('plugin-cards-list');
    if (!listEl) return;
    listEl.replaceChildren();

    listEl.appendChild(el('div', { className: 'hub-section-header' }, [
        el('span', { className: 'hub-section-title', text: t('hub.section_scene_canvases', { count: orderedScenes.length }) }),
        el('button', { type: 'button', className: 'hub-section-action-btn is-icon', title: t('hub.manage_all_scenes'), attrs: { 'data-action': 'manage-scenes', 'aria-label': t('hub.manage_all_scenes') } }, [icon('plus', 12)]),
    ]));

    if (!orderedScenes.length) {
        listEl.appendChild(el('div', { className: 'plugin-empty', text: t('scene.unselected') }));
    } else {
        const scene = orderedScenes.find((s) => Number(s.id) === Number(state.activeSceneId)) || orderedScenes[0];
        const sid = Number(scene.id), displayName = formatSceneDisplayName(scene), url = buildSceneCanvasUrl(scene);
        const pluginByName = new Map(state.plugins.map((p) => [p.name, p]));
        const refs = ((state.activePlugins?.scenes || []).find((s) => Number(s?.scene_id) === sid)?.active_plugins || []).filter((ap) => ap?.referenced_by_canvas && ap.plugin_name);
        const refNames = refs.map((ap) => (pluginByName.has(ap.plugin_name) ? formatPluginDisplayName(pluginByName.get(ap.plugin_name)) : ap.plugin_name));
        const isDesktopOpen = state.desktopOpenSceneIds.includes(sid);

        listEl.appendChild(buildSceneTabsBar(orderedScenes, sid));
        listEl.appendChild(buildRowCard({
            isScene: true, accentColor: scene.color || '#38bdf8', isDesktopOpen,
            title: t('hub.scene_canvas_summary', { name: displayName, count: refs.length }),
            titleTooltip: [refNames.join(' / '), scene.description || '', url].filter(Boolean).join('\n'),
            desktopTitle: t(isDesktopOpen ? 'hub.scene_desktop_close_title' : 'hub.scene_desktop_open_title'),
            desktopDisabled: !canvasPlugin, copyTitle: t('hub.scene_copy_url_title'), qrTarget: `scene:${sid}`,
            settingsTitle: t('hub.scene_settings_title'), url, pluginName: canvasPlugin?.name || 'canvas', sceneId: sid, displayName,
        }));
    }

    listEl.appendChild(el('div', { className: 'hub-section-header hub-section-divider' }, [
        el('span', { className: 'hub-section-title', text: t('hub.section_external_plugins', { count: externalPlugins.length }) }),
    ]));

    if (!externalPlugins.length) {
        listEl.appendChild(el('div', { className: 'plugin-empty', text: t('plugin.empty') }));
    } else {
        const sceneRefMap = buildPluginSceneRefMap(orderedScenes, externalPlugins);
        for (const p of externalPlugins) {
            const sceneRefs = sceneRefMap.get(p.name) || [];
            const isDesktopOpen = Boolean(p.is_desktop_open), displayName = formatPluginDisplayName(p);
            listEl.appendChild(buildRowCard({
                isScene: false, isDesktopOpen, title: displayName,
                titleTooltip: [p.description || '', sceneRefs.map((r) => formatSceneDisplayName(r.scene)).join(' / '), p.url || ''].filter(Boolean).join('\n'),
                dots: buildPluginSceneDots(sceneRefs),
                desktopTitle: t(isDesktopOpen ? 'plugin.close_desktop' : 'plugin.open_desktop'),
                copyTitle: t('plugin.copy_url'), qrTarget: p.name, settingsTitle: t('plugin.open_manage'),
                url: p.url, pluginName: p.name, displayName,
            }));
        }
    }

    const validQr = state.qrTarget === '__admin__' || orderedScenes.some((s) => `scene:${Number(s.id)}` === state.qrTarget) || externalPlugins.some((p) => p.name === state.qrTarget);
    state.qrDrawerOpen && !validQr ? setQrDrawerOpen(false) : syncQrViewControls();
    updateTopbarTrigger();
    scheduleSyncPanelMinWidth();
}

export function renderPendingAclBadge(count) {
    state.pendingAclCount = Number.isFinite(Number(count)) ? Math.max(0, Number(count)) : 0;
    const isEmpty = state.pendingAclCount === 0;
    syncFields({
        'console-pending-badge': { hidden: isEmpty }, 'hub-acl-banner': { hidden: isEmpty },
        ...(isEmpty ? {} : { 'hub-acl-banner-text': { text: t('hub.acl_pending_banner', { count: state.pendingAclCount }) } }),
    });
    updateTopbarTrigger();
}

export async function fetchPendingAclCount() {
    if (!invoke) return;
    try { renderPendingAclBadge(await invoke('get_pending_acl_count')); } catch (err) { console.error('Failed to fetch pending ACL count:', err); }
}

export function bindPluginHubEvents() {
    $id('plugin-cards-list')?.addEventListener('click', async (e) => {
        const btn = e.target instanceof Element ? e.target.closest('button[data-action]') : null;
        if (!btn) return;
        e.stopPropagation();
        const { action, pluginName, displayName, sceneId: rawSid, isOpen, url, errLabel, qrTarget } = btn.dataset;
        const sceneId = rawSid ? Number(rawSid) : null;

        if (action === 'scene-tab' && sceneId && sceneId !== state.activeSceneId) {
            const prev = state.activeSceneId;
            state.activeSceneId = sceneId;
            renderPlugins(state.plugins);
            if (!invoke) return;
            const freshScenes = await safeInvoke('set_active_scene', { sceneId }, { errLabel: 'set_active_scene' });
            if (freshScenes) {
                renderScenes(freshScenes);
                if (state.qrDrawerOpen && typeof state.qrTarget === 'string' && state.qrTarget.startsWith('scene:')) openPluginQrView(`scene:${sceneId}`, state.qrPluginPage || 'view');
                const freshPlugins = await invoke('get_plugins').catch(() => null);
                renderPlugins(Array.isArray(freshPlugins) ? freshPlugins : state.plugins);
                syncWindowHeight();
            } else { state.activeSceneId = prev; renderPlugins(state.plugins); }
        } else if (action === 'manage-scenes') {
            setPluginMenuOpen(false);
            await safeInvoke('open_scenes_manage', undefined, { toastOk: t('toast.opened_scenes') });
        } else if (action === 'toggle-desktop') {
            state.suppressBlurCloseUntil = Date.now() + 650;
            const ok = await toggleDesktopOverlay(pluginName, isOpen === 'true', displayName, sceneId);
            if (!ok || !invoke) return;
            if (sceneId) {
                const [s, p] = await Promise.all([invoke('get_scenes').catch(() => null), invoke('get_plugins').catch(() => null)]);
                if (s) renderScenes(s);
                if (Array.isArray(p)) renderPlugins(p);
            } else { const fresh = await safeInvoke('get_plugins'); if (Array.isArray(fresh)) renderPlugins(fresh); }
        } else if (action === 'copy-url') {
            copyWithFeedback(url, btn, { mode: 'icon', errLabel });
        } else if (action === 'toggle-qr') {
            state.qrDrawerOpen && state.qrTarget === qrTarget ? setQrDrawerOpen(false) : openPluginQrView(qrTarget, 'view');
        } else if (action === 'open-manage') {
            if (sceneId) {
                setPluginMenuOpen(false);
                await safeInvoke('open_plugin_manage', { pluginName, sceneId }, { toastOk: t('toast.opened_scene_manage', { name: displayName }), errLabel: 'open_plugin_manage(canvas)' });
            } else {
                await safeInvoke('open_plugin_manage', { pluginName }, { toastOk: t('toast.opened_manage', { name: displayName }) });
            }
        }
    });

    const openConsole = (view, errLabel) => async (e) => {
        e?.stopPropagation();
        if (!invoke) return;
        closeAllMenus();
        await safeInvoke('open_admin_console', { view }, { toastOk: t('toast.opened_admin'), ...(errLabel ? { errLabel } : {}) });
    };
    $id('hub-acl-review-btn')?.addEventListener('click', openConsole('acl', 'open_admin_console(acl)'));
    $id('console-open-btn')?.addEventListener('click', openConsole('plugins'));
    $id('plugin-open-dir-btn')?.addEventListener('click', () => invoke?.('open_plugins_dir').catch(console.error));
}
