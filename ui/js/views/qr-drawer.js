import { appendSceneQueryParam, state } from '../state.js';
import {
    $id,
    copyWithFeedback,
    el,
    formatPluginDisplayName,
    formatSceneDisplayName,
    showToast,
    syncFields,
    t,
} from '../ui.js';
import { invoke } from '../api.js';
import { renderPlugins } from './plugins.js';

export function resolveQrRequest() {
    if (typeof state.qrTarget === 'string' && state.qrTarget.startsWith('scene:')) {
        const sid = Number(state.qrTarget.slice('scene:'.length));
        const matchedScene = state.scenes.find((s) => Number(s.id) === sid);
        if (matchedScene) {
            const isManage = state.qrPluginPage === 'manage';
            return {
                path: appendSceneQueryParam(isManage ? '/canvas/m' : '/canvas/', matchedScene.id),
                includeToken: isManage,
                title: formatSceneDisplayName(matchedScene),
            };
        }
    }
    if (state.qrTarget !== '__admin__') {
        const matched = state.plugins.find((p) => p.name === state.qrTarget);
        if (matched) {
            const title = formatPluginDisplayName(matched);
            const isManage = state.qrPluginPage === 'manage';
            return {
                path: isManage ? `/${matched.name}/m` : `/${matched.name}/`,
                includeToken: isManage,
                title,
            };
        }
    }
    return { path: '/', includeToken: true, title: t('hub.footer_console') };
}

export function syncQrViewControls() {
    const req = resolveQrRequest();
    const isConsoleQr = state.qrDrawerOpen && state.qrTarget === '__admin__';
    syncFields({
        'plugin-qr-title': { text: req.title, title: `${req.title} (${req.path})` },
        'plugin-qr-page-row': { hidden: state.qrTarget === '__admin__' },
        'qr-mode-view-btn': { classes: { active: state.qrPluginPage !== 'manage' } },
        'qr-mode-manage-btn': { classes: { active: state.qrPluginPage === 'manage' } },
        'console-qr-btn': { classes: { active: isConsoleQr }, attrs: { 'aria-pressed': String(isConsoleQr) } },
    });
}

export function setQrDrawerOpen(open) {
    state.qrDrawerOpen = Boolean(open);
    syncFields({
        'plugin-qr-panel': {
            classes: { open: state.qrDrawerOpen },
            attrs: { 'aria-hidden': String(!state.qrDrawerOpen) },
        },
    });
    syncQrViewControls();
    if (state.expandedRowKey) renderPlugins(state.plugins);
}

export function openPluginQrView(target, page = 'view') {
    state.qrTarget = target || '__admin__';
    state.qrPluginPage = page === 'manage' ? 'manage' : 'view';
    syncQrViewControls();
    setQrDrawerOpen(true);
    fetchPluginQrUrls();
}

export function renderQrPayload(payload) {
    if (!payload) return;
    state.lastQrPayload = payload;
    syncQrViewControls();

    const isOpen = payload.security_mode === 'open';
    const ipTabsEl = $id('plugin-qr-ip-tabs');
    const qrImgEl = $id('plugin-qr-img');
    const copyBtn = $id('plugin-qr-copy-btn');
    const urls = Array.isArray(payload.urls) ? payload.urls : [];

    syncFields({
        'plugin-qr-mode-badge': { text: t(isOpen ? 'lan.mode_open' : 'lan.mode_strict'), classes: { open: isOpen } },
    });

    if (payload.local_only || urls.length === 0) {
        const displayUrl = payload.local_url || '';
        ipTabsEl?.replaceChildren();
        syncFields({
            'plugin-qr-ip-tabs': { hidden: true },
            'plugin-qr-url-text': { text: displayUrl, title: displayUrl },
            'plugin-qr-local-note': { text: t('lan.local_only'), hidden: false },
            'plugin-qr-img': { hidden: true },
        });
        if (copyBtn) copyBtn.dataset.copyUrl = displayUrl;
        return;
    }

    if (!urls.some((u) => u.ip === state.qrSelectedIp)) state.qrSelectedIp = urls[0].ip;
    const activeEntry = urls.find((u) => u.ip === state.qrSelectedIp) || urls[0];
    const activeUrl = activeEntry.url || '';

    syncFields({
        'plugin-qr-local-note': { hidden: true },
        'plugin-qr-url-text': { text: activeUrl, title: activeUrl },
    });
    if (copyBtn) copyBtn.dataset.copyUrl = activeUrl;

    if (qrImgEl) {
        if (activeEntry.qr_svg) {
            qrImgEl.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(activeEntry.qr_svg);
            qrImgEl.alt = t('lan.qr_alt');
            qrImgEl.classList.remove('hidden');
        } else {
            qrImgEl.classList.add('hidden');
        }
    }

    if (ipTabsEl) {
        ipTabsEl.replaceChildren();
        if (urls.length > 1) {
            ipTabsEl.classList.remove('hidden');
            urls.forEach((u) => {
                ipTabsEl.appendChild(
                    el('button', {
                        type: 'button',
                        className: `lan-ip-btn${u.ip === state.qrSelectedIp ? ' active' : ''}`,
                        text: u.ip,
                        onclick: (e) => {
                            e.stopPropagation();
                            state.qrSelectedIp = u.ip;
                            renderQrPayload(state.lastQrPayload);
                        },
                    })
                );
            });
        } else {
            ipTabsEl.classList.add('hidden');
        }
    }
}

export async function fetchPluginQrUrls() {
    if (!invoke) return;
    const seq = ++state.qrFetchSeq;
    const { path, includeToken } = resolveQrRequest();
    try {
        const payload = await invoke('get_lan_urls', { path, includeToken });
        if (seq !== state.qrFetchSeq) return;
        renderQrPayload(payload);
    } catch (err) {
        if (seq !== state.qrFetchSeq) return;
        console.error('Failed to fetch LAN QR URLs:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
}

export function bindQrDrawerEvents() {
    $id('console-qr-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.qrDrawerOpen && state.qrTarget === '__admin__') setQrDrawerOpen(false);
        else openPluginQrView('__admin__', 'view');
    });

    $id('plugin-qr-close-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        setQrDrawerOpen(false);
    });

    $id('plugin-qr-page-row')?.addEventListener('click', (e) => {
        const btn = e.target instanceof Element ? e.target.closest('.hub-qr-seg-btn') : null;
        if (!btn) return;
        e.stopPropagation();
        const page = btn.getAttribute('data-qr-page') === 'manage' ? 'manage' : 'view';
        if (state.qrPluginPage === page) return;
        state.qrPluginPage = page;
        syncQrViewControls();
        fetchPluginQrUrls();
    });

    $id('plugin-qr-copy-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const copyBtn = $id('plugin-qr-copy-btn');
        const url = copyBtn?.dataset.copyUrl || $id('plugin-qr-url-text')?.textContent || '';
        copyWithFeedback(url, copyBtn, { mode: 'text', errLabel: 'copy QR url' });
    });
}
