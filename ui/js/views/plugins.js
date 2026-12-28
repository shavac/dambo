import { buildRolePath, state } from '../state.js';
import { $id, el, formatPluginDisplayName, formatPresetDisplayName, showToast, syncFields, t } from '../ui.js';
import { invoke, safeInvoke, toggleDesktopOverlay } from '../api.js';
import { closeAllMenus, scheduleSyncPanelMinWidth, setPluginMenuOpen } from '../panel-window.js';
import { setQrDrawerOpen } from './qr-drawer.js';

const ROLES = [
    { key: 'display', labelKey: 'role.display' },
    { key: 'input', labelKey: 'role.input' },
    { key: 'control', labelKey: 'role.control' },
    { key: 'settings', labelKey: 'role.settings' },
];

export function updateTopbarTrigger() {
    const pendingPart = state.pendingAclCount > 0 ? ` · ${t('hub.acl_pending_banner', { count: state.pendingAclCount })}` : '';
    syncFields({
        'plugin-trigger-label': { text: t('hub.trigger_label') },
        'plugin-dropdown-btn': { title: `${t('plugin.trigger_title')}${pendingPart}` },
    });
}

function isRoleOverlayOpen(pluginName, role, preset) {
    const p = state.plugins.find((x) => x?.name === pluginName);
    if (!p) return false;
    if (preset && preset !== 'default') {
        const pr = (p.presets || []).find((x) => x.name === preset);
        return Boolean(pr?.open_overlay_roles?.includes(role));
    }
    return Boolean(p.open_overlay_roles?.includes(role));
}

function buildUnifiedRow({ pluginName, preset = 'default', displayName, displayCount = 0, openOverlayRoles = [], tooltip = '', isScene = false, layerCount = null, hasInput = false, hasControl = false }) {
    const openSet = new Set(openOverlayRoles || []);
    const activeRole = state.popoverOpen && state.popoverCtx?.pluginName === pluginName && state.popoverCtx?.preset === preset
        ? state.popoverCtx.role : '';
    const layerTag = isScene && typeof layerCount === 'number' && layerCount > 0
        ? el('span', {
            className: 'scene-layer-tag',
            text: t('hub.scene_layers_count', { count: layerCount }),
            title: t('hub.section_canvas_hint'),
        })
        : null;
    const countNode = displayCount > 0
        ? el('span', { className: 'plugin-display-badge', text: String(displayCount), title: t('hub.display_count_title', { count: displayCount }) })
        : null;
    const visibleRoles = ROLES.filter(({ key }) => (
        key === 'display' || key === 'settings' || (key === 'input' && hasInput) || (key === 'control' && hasControl)
    ));
    const roleBtns = visibleRoles.map(({ key, labelKey }) => {
        const isOpen = key !== 'settings' && openSet.has(key);
        const isPop = activeRole === key;
        const text = isScene && key === 'settings' ? t('role.arrange') : t(labelKey);
        const title = key === 'settings'
            ? t(isScene ? 'role.arrange_name' : 'role.settings_name')
            : `${t(`role.${key}_name`)} · ${t('popover.shortcut_hint')}`;
        return el('button', {
            type: 'button',
            className: `role-btn${isOpen ? ' is-open' : ''}${isPop ? ' active' : ''}`,
            text,
            title,
            attrs: {
                'data-role-btn': key,
                'data-plugin-name': pluginName,
                'data-preset': preset,
                'data-display-name': displayName,
                'aria-pressed': String(isOpen || isPop),
            },
        });
    });

    return el('div', { className: `plugin-row-card${openSet.size > 0 ? ' desktop-open' : ''}` }, [
        el('div', { className: 'plugin-row-top' }, [
            el('div', { className: 'plugin-row-main' }, [
                el('span', { className: 'plugin-row-title', text: displayName, title: tooltip || displayName }),
                layerTag,
                countNode,
            ]),
            el('div', { className: 'plugin-role-group' }, roleBtns),
        ]),
    ]);
}

export function renderPlugins(plugins) {
    state.plugins = Array.isArray(plugins) ? plugins : [];
    const canvasPlugin = state.plugins.find((p) => p && p.name === 'canvas');
    const externalPlugins = state.plugins.filter((p) => p && !p.is_builtin && !p.disabled);
    const listEl = $id('plugin-cards-list');
    if (!listEl) return;
    listEl.replaceChildren();

    const canvasPresets = Array.isArray(canvasPlugin?.presets) ? canvasPlugin.presets : [];
    if (canvasPlugin && canvasPresets.length > 0) {
        listEl.appendChild(el('div', { className: 'hub-section-header' }, [
            el('span', { className: 'hub-section-title', text: t('hub.section_canvas_presets', { count: canvasPresets.length }) }),
            el('span', { className: 'hub-section-hint', text: t('hub.section_canvas_hint') }),
        ]));
        for (const pr of canvasPresets) {
            const label = formatPresetDisplayName(pr);
            listEl.appendChild(buildUnifiedRow({
                pluginName: 'canvas',
                preset: pr.name,
                displayName: label,
                displayCount: Number(pr.display_count || 0),
                openOverlayRoles: pr.open_overlay_roles || [],
                tooltip: `${t('hub.section_canvas_hint')}\n/canvas/?preset=${pr.name}`,
                isScene: true,
                layerCount: typeof pr.layer_count === 'number' ? pr.layer_count : 0,
                hasInput: Boolean(canvasPlugin.has_input),
                hasControl: Boolean(canvasPlugin.has_control),
            }));
        }
    }

    listEl.appendChild(el('div', { className: `hub-section-header${canvasPresets.length ? ' hub-section-divider' : ''}` }, [
        el('span', { className: 'hub-section-title', text: t('hub.section_external_plugins', { count: externalPlugins.length }) }),
    ]));

    if (!externalPlugins.length) {
        listEl.appendChild(el('div', { className: 'plugin-empty', text: t('plugin.empty') }));
    } else {
        for (const p of externalPlugins) {
            const displayName = formatPluginDisplayName(p);
            listEl.appendChild(buildUnifiedRow({
                pluginName: p.name,
                preset: 'default',
                displayName,
                displayCount: Number(p.display_count || 0),
                openOverlayRoles: p.open_overlay_roles || [],
                tooltip: [p.description || '', p.route || ''].filter(Boolean).join('\n'),
                hasInput: Boolean(p.has_input),
                hasControl: Boolean(p.has_control),
            }));
        }
    }

    if (state.popoverOpen && state.popoverCtx) syncPopoverOverlayButton();
    updateTopbarTrigger();
    scheduleSyncPanelMinWidth();
}

function getSelectedExternalUrl(payload, selectedIp) {
    const urls = Array.isArray(payload?.urls) ? payload.urls : [];
    if (!urls.length) return { url: payload?.local_url || '', qr_svg: '', ip: '' };
    const hit = urls.find((u) => u.ip === selectedIp) || urls[0];
    return { url: hit.url || payload?.local_url || '', qr_svg: hit.qr_svg || '', ip: hit.ip || '' };
}

function syncPopoverOverlayButton() {
    const ctx = state.popoverCtx;
    const btn = $id('role-act-overlay');
    if (!ctx || !btn) return;
    const open = isRoleOverlayOpen(ctx.pluginName, ctx.role, ctx.preset);
    btn.textContent = t(open ? 'popover.overlay_close' : 'popover.overlay_open');
    btn.classList.toggle('is-open', open);
}

function renderRolePopoverPayload(payload) {
    if (!payload) return;
    state.popoverPayload = payload;
    const urls = Array.isArray(payload.urls) ? payload.urls : [];
    if (urls.length && !urls.some((u) => u.ip === state.popoverSelectedIp)) {
        state.popoverSelectedIp = urls[0].ip;
    }
    const active = getSelectedExternalUrl(payload, state.popoverSelectedIp);
    const img = $id('role-popover-qr-img');
    const urlBtn = $id('role-popover-url');
    const ipTabs = $id('role-popover-ip-tabs');
    if (img) {
        img.classList.toggle('hidden', !active.qr_svg);
        if (active.qr_svg) {
            img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(active.qr_svg);
            img.alt = t('lan.qr_alt');
        }
    }
    if (urlBtn) {
        urlBtn.textContent = active.url;
        urlBtn.dataset.copyUrl = active.url;
    }
    if (ipTabs) {
        ipTabs.replaceChildren();
        const showSwitch = payload.qr_host_mode === 'lan_ip' && urls.length > 1;
        ipTabs.classList.toggle('hidden', !showSwitch);
        if (showSwitch) {
            urls.forEach((u) => ipTabs.appendChild(el('button', {
                type: 'button',
                className: `lan-ip-btn${u.ip === state.popoverSelectedIp ? ' active' : ''}`,
                text: u.ip,
                onclick: (e) => {
                    e.stopPropagation();
                    state.popoverSelectedIp = u.ip;
                    renderRolePopoverPayload(state.popoverPayload);
                },
            })));
        }
    }
}

export function closeRolePopover() {
    if (!state.popoverOpen) return;
    state.popoverOpen = false;
    state.popoverCtx = null;
    state.popoverPayload = null;
    const pop = $id('role-popover');
    if (pop) {
        pop.classList.add('hidden');
        pop.setAttribute('aria-hidden', 'true');
    }
    document.querySelectorAll('#plugin-cards-list .role-btn.active').forEach((b) => b.classList.remove('active'));
}

async function openRolePopover(btn, { pluginName, preset, role, displayName }) {
    setQrDrawerOpen(false);
    const same = state.popoverOpen
        && state.popoverCtx?.pluginName === pluginName
        && state.popoverCtx?.preset === preset
        && state.popoverCtx?.role === role;
    if (same) {
        closeRolePopover();
        return;
    }
    const path = buildRolePath(pluginName, role, preset);
    const includeToken = role === 'control';
    state.popoverOpen = true;
    state.popoverCtx = { pluginName, preset, role, displayName, path, includeToken };
    state.popoverPayload = null;

    const pop = $id('role-popover');
    if (!pop) return;
    syncFields({
        'role-popover-title': { text: `${displayName} · ${t(`role.${role}_name`)}` },
        'role-popover-url': { text: path },
        'role-popover-ip-tabs': { hidden: true },
        'role-popover-qr-img': { hidden: true },
    });
    syncPopoverOverlayButton();

    // Highlight active role button
    document.querySelectorAll('#plugin-cards-list .role-btn.active').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');

    pop.classList.remove('hidden');
    pop.setAttribute('aria-hidden', 'false');

    // Position inside hub-menu-body without clipping
    const bodyEl = pop.parentElement;
    if (bodyEl) {
        const bRect = bodyEl.getBoundingClientRect();
        const btnRect = btn.getBoundingClientRect();
        const popH = pop.offsetHeight || 168;
        let top = btnRect.bottom - bRect.top + 4;
        if (top + popH > bRect.height - 6) {
            top = Math.max(6, btnRect.top - bRect.top - popH - 4);
        }
        pop.style.top = `${Math.round(top)}px`;
    }

    if (!invoke) return;
    const seq = ++state.popoverFetchSeq;
    try {
        const payload = await invoke('get_lan_urls', { path, includeToken });
        if (seq === state.popoverFetchSeq && state.popoverOpen) renderRolePopoverPayload(payload);
    } catch (err) {
        console.error('Failed to load role QR payload:', err);
    }
}

function recordRoleAction(role, action) {
    state.roleLastActions[role] = action;
    invoke?.('set_role_last_action', { role, action }).catch(() => {});
}

async function executeRoleAction({ pluginName, preset, role, displayName }, action) {
    recordRoleAction(role, action);
    const path = buildRolePath(pluginName, role, preset);
    const includeToken = role === 'control';

    if (action === 'overlay') {
        state.suppressBlurCloseUntil = Date.now() + 650;
        const isOpen = isRoleOverlayOpen(pluginName, role, preset);
        const ok = await toggleDesktopOverlay(pluginName, role, preset, isOpen, displayName);
        if (ok && invoke) {
            const fresh = await safeInvoke('get_plugins');
            if (Array.isArray(fresh)) renderPlugins(fresh);
        }
        closeRolePopover();
        return;
    }

    if (action === 'web') {
        const args = { pluginName, role, ...(preset && preset !== 'default' ? { preset } : {}) };
        await safeInvoke('open_plugin_web', args, { toastOk: t('toast.opened_web', { name: displayName }), errLabel: 'open_plugin_web' });
        closeRolePopover();
        return;
    }

    if (action === 'copy') {
        let url = '';
        if (state.popoverOpen && state.popoverCtx?.path === path && state.popoverPayload) {
            url = getSelectedExternalUrl(state.popoverPayload, state.popoverSelectedIp).url;
        } else if (invoke) {
            const payload = await invoke('get_lan_urls', { path, includeToken }).catch(() => null);
            url = getSelectedExternalUrl(payload, state.popoverSelectedIp).url;
        }
        if (url) {
            try {
                await navigator.clipboard.writeText(url);
                showToast(t('popover.copied'));
            } catch (err) {
                showToast(t('toast.error_prefix', { error: String(err) }));
            }
        }
    }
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
    $id('plugin-dropdown-btn')?.addEventListener('click', async () => {
        const willOpen = Boolean($id('plugin-dropdown-menu')?.classList.contains('hidden'));
        setPluginMenuOpen(willOpen);
        if (!willOpen || !invoke) return;
        try {
            const [plugins] = await Promise.all([invoke('get_plugins'), fetchPendingAclCount()]);
            if (Array.isArray(plugins)) renderPlugins(plugins);
        } catch (err) { console.error('Failed to refresh plugins:', err); }
    });

    const listEl = $id('plugin-cards-list');
    listEl?.addEventListener('click', async (e) => {
        const btn = e.target instanceof Element ? e.target.closest('button[data-role-btn]') : null;
        if (!btn) {
            closeRolePopover();
            return;
        }
        e.stopPropagation();
        const role = btn.dataset.roleBtn;
        const ctx = {
            pluginName: btn.dataset.pluginName,
            preset: btn.dataset.preset || 'default',
            role,
            displayName: btn.dataset.displayName || btn.dataset.pluginName,
        };
        if (role === 'settings') {
            closeRolePopover();
            const args = { pluginName: ctx.pluginName, ...(ctx.preset !== 'default' ? { preset: ctx.preset } : {}) };
            await safeInvoke('open_plugin_settings', args, { toastOk: t('toast.opened_settings', { name: ctx.displayName }), errLabel: 'open_plugin_settings' });
            return;
        }
        if (e.altKey || e.metaKey) {
            const last = state.roleLastActions[role] || 'overlay';
            await executeRoleAction(ctx, last);
            return;
        }
        openRolePopover(btn, ctx);
    });

    listEl?.addEventListener('contextmenu', async (e) => {
        const btn = e.target instanceof Element ? e.target.closest('button[data-role-btn]') : null;
        if (!btn) return;
        const role = btn.dataset.roleBtn;
        if (role === 'settings') return;
        e.preventDefault();
        e.stopPropagation();
        const ctx = {
            pluginName: btn.dataset.pluginName,
            preset: btn.dataset.preset || 'default',
            role,
            displayName: btn.dataset.displayName || btn.dataset.pluginName,
        };
        const last = state.roleLastActions[role] || 'overlay';
        await executeRoleAction(ctx, last);
    });

    const pop = $id('role-popover');
    pop?.addEventListener('click', (e) => e.stopPropagation());
    $id('role-popover-close')?.addEventListener('click', (e) => { e.stopPropagation(); closeRolePopover(); });
    pop?.querySelectorAll('[data-role-act]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!state.popoverCtx) return;
            await executeRoleAction(state.popoverCtx, btn.dataset.roleAct);
        });
    });
    $id('role-popover-url')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const url = e.currentTarget.dataset.copyUrl || e.currentTarget.textContent || '';
        if (!url) return;
        try {
            await navigator.clipboard.writeText(url);
            showToast(t('popover.copied'));
        } catch (err) {
            showToast(t('toast.error_prefix', { error: String(err) }));
        }
    });

    document.addEventListener('click', (e) => {
        if (!state.popoverOpen) return;
        if (e.target instanceof Element && (e.target.closest('#role-popover') || e.target.closest('button[data-role-btn]'))) return;
        closeRolePopover();
    });
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.popoverOpen) {
            e.stopPropagation();
            closeRolePopover();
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
    $id('plugin-open-dir-btn')?.addEventListener('click', () => invoke?.('open_folder', { kind: 'plugins' }).catch(console.error));
}
