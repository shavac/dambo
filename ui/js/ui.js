import { state } from './state.js';

export const $id = (id) => document.getElementById(id);

const _locks = new Set();
export async function withLock(key, fn) {
    if (key && _locks.has(key)) return undefined;
    if (key) _locks.add(key);
    try {
        return await fn();
    } finally {
        if (key) _locks.delete(key);
    }
}

export function el(tag, props = null, children = []) {
    const node = document.createElement(tag);
    if (props) {
        for (const [k, v] of Object.entries(props)) {
            if (v === undefined || v === null || v === false) continue;
            if (k === 'className') node.className = v;
            else if (k === 'text') node.textContent = String(v);
            else if (k === 'attrs') {
                for (const [ak, av] of Object.entries(v)) {
                    if (av !== undefined && av !== null) node.setAttribute(ak, String(av));
                }
            } else if (k.startsWith('on') && typeof v === 'function') {
                node[k] = v;
            } else {
                node[k] = v;
            }
        }
    }
    for (const child of Array.isArray(children) ? children : [children]) {
        if (child !== undefined && child !== null && child !== false) {
            node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
    }
    return node;
}

export function syncFields(specMap) {
    for (const [id, spec] of Object.entries(specMap)) {
        const node = $id(id);
        if (!node || !spec) continue;
        if ('text' in spec) node.textContent = String(spec.text ?? '');
        if ('value' in spec) node.value = String(spec.value ?? '');
        if ('title' in spec) node.title = String(spec.title ?? '');
        if ('disabled' in spec) node.disabled = Boolean(spec.disabled);
        if ('hidden' in spec) node.classList.toggle('hidden', Boolean(spec.hidden));
        if (spec.classes) {
            for (const [cls, on] of Object.entries(spec.classes)) {
                node.classList.toggle(cls, Boolean(on));
            }
        }
        if (spec.attrs) {
            for (const [ak, av] of Object.entries(spec.attrs)) {
                if (av === null || av === undefined) node.removeAttribute(ak);
                else node.setAttribute(ak, String(av));
            }
        }
    }
}

export function t(key, vars) {
    let text = state.i18nMessages[key] || key;
    if (vars && typeof vars === 'object') {
        for (const [k, v] of Object.entries(vars)) {
            text = text.replaceAll(`{${k}}`, String(v));
        }
    }
    return text;
}

let toastTimer = null;
export function showToast(text) {
    const node = $id('toast-banner');
    if (!node || !text) return;
    node.textContent = text;
    node.classList.remove('hidden');
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        node.classList.add('hidden');
        toastTimer = null;
    }, 1800);
}

export function applyI18nAttributes(payload) {
    if (payload?.locale) state.locale = payload.locale;
    if (payload?.messages) state.i18nMessages = payload.messages;
    document.documentElement.lang = state.locale;
    document.querySelectorAll('[data-i18n]').forEach((node) => {
        const key = node.getAttribute('data-i18n');
        if (key) node.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
        const key = node.getAttribute('data-i18n-placeholder');
        if (key) node.placeholder = t(key);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((node) => {
        const key = node.getAttribute('data-i18n-title');
        if (key) node.title = t(key);
    });
}

const ICONS = {
    gear: [
        ['circle', { cx: '12', cy: '12', r: '3' }],
        [
            'path',
            {
                d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
            },
        ],
    ],
    link: [
        ['path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }],
        ['path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }],
    ],
    qr: [
        ['rect', { x: '3', y: '3', width: '7', height: '7', rx: '1' }],
        ['rect', { x: '14', y: '3', width: '7', height: '7', rx: '1' }],
        ['rect', { x: '3', y: '14', width: '7', height: '7', rx: '1' }],
        ['path', { d: 'M14 14h3v3h-3zM20 14v3h-3M14 20h6' }],
    ],
    moreDots: [5, 12, 19].map((cx) => ['circle', { cx: String(cx), cy: '12', r: '1.8', fill: 'currentColor' }]),
    check: [['polyline', { points: '20 6 9 17 4 12', 'stroke-width': '2.4' }]],
    globe: [
        ['circle', { cx: '12', cy: '12', r: '10' }],
        ['line', { x1: '2', y1: '12', x2: '22', y2: '12' }],
        ['path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }],
    ],
};

export function icon(name, size = 12) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    for (const [k, v] of Object.entries({
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '2',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
    })) {
        svg.setAttribute(k, String(v));
    }
    for (const [tag, attrs] of ICONS[name] || []) {
        const node = document.createElementNS(ns, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
        svg.appendChild(node);
    }
    return svg;
}

const copyTimers = new WeakMap();
export async function copyWithFeedback(url, btn, { mode = 'icon', toastOk = '', errLabel = 'copy url' } = {}) {
    if (!url) return false;
    try {
        await navigator.clipboard.writeText(url);
        if (btn) {
            const prev = copyTimers.get(btn);
            if (prev) clearTimeout(prev);
            btn.classList.add('copied');
            if (mode === 'text') btn.textContent = t('lan.copied');
            else btn.replaceChildren(icon('check', 12));
            copyTimers.set(
                btn,
                setTimeout(() => {
                    copyTimers.delete(btn);
                    btn.classList.remove('copied');
                    if (mode === 'text') btn.textContent = t('lan.copy_url');
                    else btn.replaceChildren(icon('link', 12));
                }, 1500)
            );
        }
        if (toastOk) showToast(toastOk);
        return true;
    } catch (err) {
        console.error(`Failed to ${errLabel}:`, err);
        showToast(t('toast.error_prefix', { error: String(err) }));
        return false;
    }
}

export function parseHexColor(hex) {
    if (typeof hex !== 'string') return null;
    const raw = hex.trim();
    if (!raw.startsWith('#')) return null;
    const digits = raw.slice(1);
    if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(digits)) return null;
    const full = digits.length === 3 ? digits.replace(/./g, (c) => c + c) : digits;
    return {
        hex: `#${full.toLowerCase()}`,
        r: parseInt(full.slice(0, 2), 16),
        g: parseInt(full.slice(2, 4), 16),
        b: parseInt(full.slice(4, 6), 16),
    };
}

function computeRelativeLuminance(rgb) {
    const lin = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

export function getSceneColorVars(hex) {
    const rgb = parseHexColor(hex);
    if (!rgb) return null;
    const lum = computeRelativeLuminance(rgb);
    const isLight = (lum + 0.05) / (0.00802 + 0.05) >= 1.05 / (lum + 0.05);
    const rgbStr = `${rgb.r}, ${rgb.g}, ${rgb.b}`;
    return isLight
        ? {
              bg: rgb.hex,
              rgb: rgbStr,
              fg: '#0f172a',
              fgMuted: 'rgba(15, 23, 42, 0.72)',
              border: 'rgba(15, 23, 42, 0.24)',
              controlBg: 'rgba(15, 23, 42, 0.12)',
              controlBgHover: 'rgba(15, 23, 42, 0.22)',
              isLight: true,
          }
        : {
              bg: rgb.hex,
              rgb: rgbStr,
              fg: '#ffffff',
              fgMuted: 'rgba(255, 255, 255, 0.8)',
              border: 'rgba(255, 255, 255, 0.3)',
              controlBg: 'rgba(255, 255, 255, 0.16)',
              controlBgHover: 'rgba(255, 255, 255, 0.28)',
              isLight: false,
          };
}

const SCENE_CSS_PROPS = [
    ['--scene-bg', 'bg'],
    ['--scene-rgb', 'rgb'],
    ['--scene-fg', 'fg'],
    ['--scene-fg-muted', 'fgMuted'],
    ['--scene-border', 'border'],
    ['--scene-control-bg', 'controlBg'],
    ['--scene-control-bg-hover', 'controlBgHover'],
];

export function clearSceneThemeVars(node) {
    if (!node) return;
    node.classList.remove('scene-themed', 'scene-light');
    for (const [prop] of SCENE_CSS_PROPS) node.style.removeProperty(prop);
}

export function applySceneThemeVars(node, hex) {
    if (!node) return false;
    const vars = getSceneColorVars(hex);
    if (!vars) {
        clearSceneThemeVars(node);
        return false;
    }
    for (const [prop, key] of SCENE_CSS_PROPS) node.style.setProperty(prop, vars[key]);
    node.classList.add('scene-themed');
    node.classList.toggle('scene-light', vars.isLight);
    return true;
}

export function formatSceneDisplayName(scene) {
    if (!scene || Number(scene.id) <= 0) return t('scene.unselected');
    if (['chat', 'game', 'singing', 'watch', 'dashboard'].includes(scene.preset_key)) {
        return t(`scene.preset_${scene.preset_key}`);
    }
    return scene.name || `#${scene.id}`;
}

export function formatPluginDisplayName(p) {
    if (!p) return '';
    const map = p.title_i18n;
    if (map && typeof map === 'object') {
        if (map[state.locale]) return map[state.locale];
        const primary = String(state.locale || '').split('-')[0];
        if (primary && map[primary]) return map[primary];
    }
    return p.title || p.name || '';
}
