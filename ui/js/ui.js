import { state } from './state.js';

export const $id = (id) => document.getElementById(id);

const _locks = new Set();
export async function withLock(key, fn) {
    if (key && _locks.has(key)) return undefined;
    if (key) _locks.add(key);
    try { return await fn(); } finally { if (key) _locks.delete(key); }
}

export function el(tag, props = null, children = []) {
    const node = document.createElement(tag);
    if (props) {
        for (const [k, v] of Object.entries(props)) {
            if (v == null || v === false) continue;
            if (k === 'text') node.textContent = String(v);
            else if (k === 'attrs') Object.entries(v).forEach(([ak, av]) => av != null && node.setAttribute(ak, String(av)));
            else node[k] = v;
        }
    }
    for (const c of Array.isArray(children) ? children : [children]) {
        if (c != null && c !== false) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
}

export function syncFields(specMap) {
    for (const [id, s] of Object.entries(specMap)) {
        const n = $id(id);
        if (!n || !s) continue;
        for (const [k, p] of [['text', 'textContent'], ['value', 'value'], ['title', 'title']]) if (k in s) n[p] = String(s[k] ?? '');
        if ('disabled' in s) n.disabled = Boolean(s.disabled);
        if ('hidden' in s) n.classList.toggle('hidden', Boolean(s.hidden));
        if (s.classes) Object.entries(s.classes).forEach(([c, on]) => n.classList.toggle(c, Boolean(on)));
        if (s.attrs) Object.entries(s.attrs).forEach(([ak, av]) => (av == null ? n.removeAttribute(ak) : n.setAttribute(ak, String(av))));
    }
}

export function t(key, vars) {
    let text = state.i18nMessages[key] || key;
    if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v));
    return text;
}

let toastTimer = null;
export function showToast(text, durationMs = 1800) {
    const msg = String(text || '').trim();
    if (!msg) return;
    const dur = Math.max(800, Math.min(6000, Number(durationMs) || 1800));
    const tauriInvoke = window.__TAURI__?.core?.invoke;
    if (typeof tauriInvoke === 'function') return void tauriInvoke('show_toast', { text: msg, durationMs: dur }).catch(() => {});
    const node = $id('toast-banner');
    if (!node) return;
    node.textContent = msg; node.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.classList.add('hidden'); toastTimer = null; }, dur);
}

export function applyI18nAttributes(payload) {
    if (payload?.locale) state.locale = payload.locale;
    if (payload?.messages) state.i18nMessages = payload.messages;
    document.documentElement.lang = state.locale;
    for (const [attr, prop] of [['data-i18n', 'textContent'], ['data-i18n-placeholder', 'placeholder'], ['data-i18n-title', 'title']]) {
        document.querySelectorAll(`[${attr}]`).forEach((n) => { const k = n.getAttribute(attr); if (k) n[prop] = t(k); });
    }
}

export function icon(name, size = 12) {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), use = document.createElementNS(ns, 'use');
    Object.entries({ class: 'icon', width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true' }).forEach(([k, v]) => svg.setAttribute(k, String(v)));
    use.setAttribute('href', `./icons.svg#icon-${name}`);
    svg.appendChild(use); return svg;
}

const copyTimers = new WeakMap();
export async function copyWithFeedback(url, btn, { mode = 'icon', toastOk = '', errLabel = 'copy url' } = {}) {
    if (!url) return false;
    try {
        await navigator.clipboard.writeText(url);
        if (btn) {
    const set = (c) => {
        btn.classList.toggle('copied', c);
        mode === 'text' ? (btn.textContent = t(c ? 'lan.copied' : 'lan.copy_url')) : btn.replaceChildren(icon(c ? 'check' : 'link', 12));
    };
            clearTimeout(copyTimers.get(btn));
            set(true);
            copyTimers.set(btn, setTimeout(() => { copyTimers.delete(btn); set(false); }, 1500));
        }
        if (toastOk) showToast(toastOk);
        return true;
    } catch (err) {
        console.error(`Failed to ${errLabel}:`, err);
        showToast(t('toast.error_prefix', { error: String(err) }));
        return false;
    }
}

export function applySceneColor(node, hex) {
    if (!node) return;
    const color = typeof hex === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex.trim()) ? hex.trim() : '';
    node.classList.toggle('scene-themed', Boolean(color));
    color ? node.style.setProperty('--scene-color', color) : node.style.removeProperty('--scene-color');
}

export function formatSceneDisplayName(scene) {
    if (!scene || Number(scene.id) <= 0) return t('scene.unselected');
    if (['host', 'chat', 'game', 'sing', 'watch'].includes(scene.preset_key)) return t(`scene.preset_${scene.preset_key}`);
    if (String(state.locale || '').toLowerCase().startsWith('en') && scene.slug?.trim()) {
        return scene.slug.trim().split(/[-_]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');
    }
    return scene.name || `#${scene.id}`;
}

export function formatPluginDisplayName(p) {
    if (!p) return '';
    const map = p.title_i18n, primary = String(state.locale || '').split('-')[0];
    return (map && typeof map === 'object' && (map[state.locale] || (primary && map[primary]))) || p.title || p.name || '';
}
