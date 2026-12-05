/**
 * Dambo 跨插件管理页共享工具集（原生 ES Module，无构建工具）
 */

export function sceneUrlKey(scene) {
    if (!scene || typeof scene !== 'object') return '0';
    const id = Number(scene.id || 0);
    const slug = typeof scene.slug === 'string' ? scene.slug.trim() : '';
    return slug || String(id || 0);
}

export function formatSceneName(scene, defaultLabel = '默认场景') {
    if (!scene || typeof scene !== 'object') return `${defaultLabel} (0)`;
    const id = Number(scene.id || 0);
    const name = String(scene.name || '').trim();
    if (id === 0) return name || defaultLabel;
    return name || `场景 #${id}`;
}

export function formatSceneLabelWithKey(scene, defaultLabel = '默认场景') {
    const id = Number((scene && scene.id) || 0);
    const name = formatSceneName(scene, defaultLabel);
    const key = sceneUrlKey(scene);
    return id === 0 ? `${name} (0)` : `${name} [${key}]`;
}

export function findSceneByRef(scenes, ref) {
    const list = Array.isArray(scenes) ? scenes : [];
    const target = String(ref == null ? '' : ref).trim().toLowerCase();
    if (!target || target === '0' || target === 'default') {
        return list.find((s) => Number(s && s.id) === 0) || null;
    }
    return list.find((s) => {
        if (!s) return false;
        const idMatch = String(s.id) === target;
        const slugMatch = typeof s.slug === 'string' && s.slug.trim().toLowerCase() === target;
        return idMatch || slugMatch;
    }) || null;
}

export function updateUrlSceneParam(sceneKey) {
    try {
        const url = new URL(window.location.href);
        if (!sceneKey || sceneKey === '0') url.searchParams.delete('scene');
        else url.searchParams.set('scene', String(sceneKey));
        window.history.replaceState({}, '', url.toString());
    } catch (_) {}
}

export function renderSceneOptions(selectEl, scenes, currentRef, opts = {}) {
    if (!selectEl) return;
    const list = Array.isArray(scenes) ? scenes : [];
    const formatLabel = opts.formatLabel || formatSceneLabelWithKey;
    selectEl.replaceChildren();
    list.forEach((sc) => {
        const opt = document.createElement('option');
        opt.value = sceneUrlKey(sc);
        opt.textContent = formatLabel(sc);
        selectEl.appendChild(opt);
    });
    const matched = findSceneByRef(list, currentRef);
    if (matched) selectEl.value = sceneUrlKey(matched);
}

export function createToast(el) {
    let timer = null;
    return function showToast(message, tone = 'ok', durationMs = 2400) {
        if (!el) return;
        el.textContent = String(message || '');
        el.className = `toast show ${tone || ''}`.trim();
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => el.classList.remove('show'), durationMs);
    };
}

export async function copyToClipboard(text) {
    const str = String(text || '');
    if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str);
        return true;
    }
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
}

export function createI18n({ dict, storageKey = 'dambo.locale', selectEl = null, defaultLocale = 'zh-CN', onChange = null }) {
    function normalizeLocale(raw) {
        const s = String(raw || '').trim().toLowerCase();
        if (s.startsWith('en')) return 'en';
        if (s.startsWith('ja')) return 'ja';
        if (s.startsWith('zh')) return 'zh-CN';
        return defaultLocale;
    }
    let current = normalizeLocale(localStorage.getItem(storageKey) || navigator.language || defaultLocale);

    function t(key, vars) {
        const table = (dict && (dict[current] || dict[defaultLocale])) || {};
        let text = table[key] !== undefined ? String(table[key]) : String(key);
        if (vars && typeof vars === 'object') {
            Object.keys(vars).forEach((k) => {
                text = text.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(vars[k]));
            });
        }
        return text;
    }

    function applyLocale(root = document) {
        root.querySelectorAll('[data-i18n]').forEach((node) => {
            const key = node.getAttribute('data-i18n');
            if (key) node.textContent = t(key);
        });
        root.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
            const key = node.getAttribute('data-i18n-placeholder');
            if (key) node.setAttribute('placeholder', t(key));
        });
        root.querySelectorAll('[data-i18n-title]').forEach((node) => {
            const key = node.getAttribute('data-i18n-title');
            if (key) node.setAttribute('title', t(key));
        });
        if (selectEl) selectEl.value = current;
    }

    function setLocale(next) {
        current = normalizeLocale(next);
        try { localStorage.setItem(storageKey, current); } catch (_) {}
        applyLocale();
        if (typeof onChange === 'function') onChange(current);
        return current;
    }

    if (selectEl) {
        selectEl.value = current;
        selectEl.addEventListener('change', () => setLocale(selectEl.value));
    }
    return { getLocale: () => current, setLocale, t, applyLocale };
}

export function createDirtyTracker() {
    let initialSnapshot = {};
    let currentValues = {};
    const listeners = new Set();

    function setInitial(snapshot) {
        initialSnapshot = Object.assign({}, snapshot || {});
        currentValues = Object.assign({}, snapshot || {});
        notify();
    }
    function update(key, value) {
        currentValues[key] = value;
        notify();
    }
    function isDirty() {
        const keys = new Set([...Object.keys(initialSnapshot), ...Object.keys(currentValues)]);
        for (const k of keys) {
            if (JSON.stringify(initialSnapshot[k]) !== JSON.stringify(currentValues[k])) return true;
        }
        return false;
    }
    function notify() {
        const dirty = isDirty();
        listeners.forEach((fn) => fn(dirty));
    }
    return {
        setInitial,
        update,
        isDirty,
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    };
}

export function createAuthModalController({ modalEl, inputEl, submitBtn, cancelBtn, errorEl, onUnlock }) {
    let pendingResolve = null;
    function close(ok = false) {
        if (modalEl) modalEl.classList.remove('open', 'show');
        if (errorEl) errorEl.textContent = '';
        if (pendingResolve) {
            const r = pendingResolve;
            pendingResolve = null;
            r(ok);
        }
    }
    function open(msg = '') {
        if (!modalEl) return Promise.resolve(false);
        if (errorEl) errorEl.textContent = msg;
        if (inputEl) inputEl.value = '';
        modalEl.classList.add('open', 'show');
        setTimeout(() => inputEl && inputEl.focus(), 30);
        return new Promise((resolve) => { pendingResolve = resolve; });
    }
    async function submit() {
        const token = inputEl ? inputEl.value.trim() : '';
        if (!token) return;
        try {
            if (typeof onUnlock === 'function') await onUnlock(token);
            close(true);
        } catch (err) {
            if (errorEl) errorEl.textContent = (err && err.message) || String(err);
        }
    }
    if (submitBtn) submitBtn.addEventListener('click', submit);
    if (cancelBtn) cancelBtn.addEventListener('click', () => close(false));
    if (inputEl) inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    return { open, close };
}

export function delegateActions(root, handlers, eventName = 'click') {
    if (!root) return () => {};
    const listener = (ev) => {
        const target = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
        if (!target || !root.contains(target)) return;
        const action = target.dataset.action;
        const fn = handlers && handlers[action];
        if (typeof fn === 'function') fn(target, ev);
    };
    root.addEventListener(eventName, listener);
    return () => root.removeEventListener(eventName, listener);
}
