import { appendSceneQueryParam, state } from '../state.js';
import { $id, copyWithFeedback, el, formatPluginDisplayName, formatSceneDisplayName, showToast, syncFields, t } from '../ui.js';
import { invoke } from '../api.js';

export function resolveQrRequest() {
    const isManage = state.qrPluginPage === 'manage';
    if (typeof state.qrTarget === 'string' && state.qrTarget.startsWith('scene:')) {
        const sid = Number(state.qrTarget.slice(6));
        const scene = state.scenes.find((s) => Number(s.id) === sid);
        if (scene) {
            return { path: appendSceneQueryParam(isManage ? '/canvas/m' : '/canvas/', scene.id), includeToken: isManage, title: formatSceneDisplayName(scene) };
        }
    }
    if (state.qrTarget !== '__admin__') {
        const p = state.plugins.find((item) => item.name === state.qrTarget);
        if (p) return { path: isManage ? `/${p.name}/m` : `/${p.name}/`, includeToken: isManage, title: formatPluginDisplayName(p) };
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
    document.querySelectorAll('#plugin-cards-list [data-qr-target]').forEach((btn) => {
        const active = state.qrDrawerOpen && state.qrTarget === btn.dataset.qrTarget;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
    });
}

export function setQrDrawerOpen(open) {
    state.qrDrawerOpen = Boolean(open);
    syncFields({ 'plugin-qr-panel': { classes: { open: state.qrDrawerOpen }, attrs: { 'aria-hidden': String(!state.qrDrawerOpen) } } });
    syncQrViewControls();
}

export function openPluginQrView(target, page = 'view') {
    state.qrTarget = target || '__admin__';
    state.qrPluginPage = page === 'manage' ? 'manage' : 'view';
    setQrDrawerOpen(true);
    fetchPluginQrUrls();
}

export function renderQrPayload(payload) {
    if (!payload) return;
    state.lastQrPayload = payload;
    syncQrViewControls();
    const isOpen = payload.security_mode === 'open';
    const ipTabsEl = $id('plugin-qr-ip-tabs'), qrImgEl = $id('plugin-qr-img'), copyBtn = $id('plugin-qr-copy-btn');
    const urls = Array.isArray(payload.urls) ? payload.urls : [];
    syncFields({ 'plugin-qr-mode-badge': { text: t(isOpen ? 'lan.mode_open' : 'lan.mode_strict'), classes: { open: isOpen } } });

    if (payload.local_only || urls.length === 0) {
        const url = payload.local_url || '';
        ipTabsEl?.replaceChildren();
        syncFields({
            'plugin-qr-ip-tabs': { hidden: true }, 'plugin-qr-url-text': { text: url, title: url },
            'plugin-qr-local-note': { text: t('lan.local_only'), hidden: false }, 'plugin-qr-img': { hidden: true },
        });
        if (copyBtn) copyBtn.dataset.copyUrl = url;
        return;
    }

    if (!urls.some((u) => u.ip === state.qrSelectedIp)) state.qrSelectedIp = urls[0].ip;
    const active = urls.find((u) => u.ip === state.qrSelectedIp) || urls[0];
    const url = active.url || '';
    syncFields({ 'plugin-qr-local-note': { hidden: true }, 'plugin-qr-url-text': { text: url, title: url } });
    if (copyBtn) copyBtn.dataset.copyUrl = url;

    if (qrImgEl) {
        qrImgEl.classList.toggle('hidden', !active.qr_svg);
        if (active.qr_svg) {
            qrImgEl.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(active.qr_svg);
            qrImgEl.alt = t('lan.qr_alt');
        }
    }
    if (ipTabsEl) {
        ipTabsEl.replaceChildren();
        ipTabsEl.classList.toggle('hidden', urls.length <= 1);
        if (urls.length > 1) {
            urls.forEach((u) => ipTabsEl.appendChild(el('button', {
                type: 'button', className: `lan-ip-btn${u.ip === state.qrSelectedIp ? ' active' : ''}`, text: u.ip,
                onclick: (e) => { e.stopPropagation(); state.qrSelectedIp = u.ip; renderQrPayload(state.lastQrPayload); },
            })));
        }
    }
}

export async function fetchPluginQrUrls() {
    if (!invoke) return;
    const seq = ++state.qrFetchSeq;
    const { path, includeToken } = resolveQrRequest();
    try {
        const payload = await invoke('get_lan_urls', { path, includeToken });
        if (seq === state.qrFetchSeq) renderQrPayload(payload);
    } catch (err) {
        if (seq !== state.qrFetchSeq) return;
        console.error('Failed to fetch LAN QR URLs:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
}

export function bindQrDrawerEvents() {
    $id('console-qr-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        state.qrDrawerOpen && state.qrTarget === '__admin__' ? setQrDrawerOpen(false) : openPluginQrView('__admin__', 'view');
    });
    $id('plugin-qr-close-btn')?.addEventListener('click', (e) => { e.stopPropagation(); setQrDrawerOpen(false); });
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
        const btn = $id('plugin-qr-copy-btn');
        copyWithFeedback(btn?.dataset.copyUrl || $id('plugin-qr-url-text')?.textContent || '', btn, { mode: 'text', errLabel: 'copy QR url' });
    });
}
