import { state } from '../state.js';
import { $id, copyWithFeedback, el, showToast, syncFields, t } from '../ui.js';
import { invoke } from '../api.js';
import { closeRolePopover } from './plugins.js';

export function syncQrViewControls() {
    const isConsoleQr = state.qrDrawerOpen;
    syncFields({
        'plugin-qr-title': { text: t('hub.footer_console'), title: `${t('hub.footer_console')} (/)` },
        'console-qr-btn': { classes: { active: isConsoleQr }, attrs: { 'aria-pressed': String(isConsoleQr) } },
    });
}

export function setQrDrawerOpen(open) {
    state.qrDrawerOpen = Boolean(open);
    if (state.qrDrawerOpen) closeRolePopover();
    syncFields({ 'plugin-qr-panel': { classes: { open: state.qrDrawerOpen }, attrs: { 'aria-hidden': String(!state.qrDrawerOpen) } } });
    syncQrViewControls();
}

export function renderQrPayload(payload) {
    if (!payload) return;
    state.lastQrPayload = payload;
    syncQrViewControls();
    const isOpen = payload.security_mode === 'open';
    const ipTabsEl = $id('plugin-qr-ip-tabs'), qrImgEl = $id('plugin-qr-img'), copyBtn = $id('plugin-qr-copy-btn');
    const urls = Array.isArray(payload.urls) ? payload.urls : [];
    syncFields({ 'plugin-qr-mode-badge': { text: t(isOpen ? 'lan.mode_open' : 'lan.mode_strict'), classes: { open: isOpen } } });

    if (!urls.length) {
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
    syncFields({ 'plugin-qr-local-note': { hidden: !payload.local_only, text: payload.local_only ? t('lan.local_only') : '' }, 'plugin-qr-url-text': { text: url, title: url } });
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
        const showSwitch = payload.qr_host_mode === 'lan_ip' && urls.length > 1;
        ipTabsEl.classList.toggle('hidden', !showSwitch);
        if (showSwitch) {
            urls.forEach((u) => ipTabsEl.appendChild(el('button', {
                type: 'button', className: `lan-ip-btn${u.ip === state.qrSelectedIp ? ' active' : ''}`, text: u.ip,
                onclick: (e) => { e.stopPropagation(); state.qrSelectedIp = u.ip; renderQrPayload(state.lastQrPayload); },
            })));
        }
    }
}

export async function fetchConsoleQrUrls() {
    if (!invoke) return;
    const seq = ++state.qrFetchSeq;
    try {
        const payload = await invoke('get_lan_urls', { path: '/', includeToken: true });
        if (seq === state.qrFetchSeq) renderQrPayload(payload);
    } catch (err) {
        if (seq !== state.qrFetchSeq) return;
        console.error('Failed to fetch Console QR URLs:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
}

export function bindQrDrawerEvents() {
    $id('console-qr-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.qrDrawerOpen) {
            setQrDrawerOpen(false);
        } else {
            setQrDrawerOpen(true);
            fetchConsoleQrUrls();
        }
    });
    $id('plugin-qr-close-btn')?.addEventListener('click', (e) => { e.stopPropagation(); setQrDrawerOpen(false); });
    $id('plugin-qr-copy-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const btn = $id('plugin-qr-copy-btn');
        copyWithFeedback(btn?.dataset.copyUrl || $id('plugin-qr-url-text')?.textContent || '', btn, { mode: 'text', errLabel: 'copy QR url' });
    });
}
