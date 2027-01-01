/** Dambo 跨插件设置页共享工具集（原生 ES Module，无构建工具） */

export const CANVAS_PRESET_LABELS = {
    'zh-CN': { chat: '杂谈', game: '游戏', sing: '歌回', watch: '鉴赏' },
    en: { chat: 'Chat', game: 'Game', sing: 'Singing', watch: 'Watch' },
    ja: { chat: '雑談', game: 'ゲーム', sing: '歌枠', watch: '同時視聴' },
};

export function formatPresetLabel(p, locale = 'zh-CN', defaultLabel = 'default') {
    if (!p || p === 'default') return defaultLabel;
    if (typeof p === 'string') return CANVAS_PRESET_LABELS[locale]?.[p] || p;
    const key = String(p.name || '').trim();
    const mapped = CANVAS_PRESET_LABELS[locale]?.[key];
    return mapped || (p.label && p.label.trim()) || key || defaultLabel;
}

export function updateUrlPresetParam(presetName) {
    try {
        const url = new URL(window.location.href);
        const clean = String(presetName || '').trim().toLowerCase();
        (!clean || clean === 'default') ? url.searchParams.delete('preset') : url.searchParams.set('preset', clean);
        window.history.replaceState({}, '', url.toString());
    } catch (_) {}
}

export function renderPresetOptions(selectEl, presets, currentPreset, opts = {}) {
    if (!selectEl) return;
    const list = Array.isArray(presets) ? presets : [];
    const defaultLabel = opts.defaultLabel || '默认 (default)';
    const includeDefault = opts.includeDefault !== false;
    const locale = opts.locale || resolveLocale();
    const options = [];
    if (includeDefault) {
        const opt = document.createElement('option');
        opt.value = 'default';
        opt.textContent = defaultLabel;
        options.push(opt);
    }
    for (const p of list) {
        const name = typeof p === 'string' ? p : String(p?.name || '').trim();
        if (!name || name === 'default') continue;
        const opt = document.createElement('option');
        opt.value = name;
        const lbl = formatPresetLabel(p, locale, name);
        opt.textContent = lbl === name ? name : `${lbl} (${name})`;
        options.push(opt);
    }
    selectEl.replaceChildren(...options);
    const cur = String(currentPreset || 'default').trim().toLowerCase() || 'default';
    if (Array.from(selectEl.options).some((o) => o.value === cur)) {
        selectEl.value = cur;
    } else if (selectEl.options.length > 0) {
        selectEl.value = selectEl.options[0].value;
    }
}

// Feed snapshots emit room_state even when individual event replay is disabled.
export function bindRoomBadge(box, emptyLabel, onRoom) {
    const { utils, connect } = window.Dambo;
    const badge = utils.el('span', 'badge mono', emptyLabel);
    box.appendChild(utils.el('div', 'card between', utils.el('span', 'muted', '当前监听房间'), badge));
    const client = connect({ channel: 'feed', replaySnapshot: false });
    client.on('room_state', state => {
        const id = Math.floor(Number(state?.room_id || 0));
        badge.textContent = id > 0 ? (state.room_uname ? `${state.room_uname} (${id})` : `#${id}`) : emptyLabel;
        onRoom(id);
    });
    return client;
}

export function createToast(el) {
    let timer = null;
    return (message, tone = 'ok', durationMs = 2400) => {
        if (!el) return;
        el.textContent = String(message || '');
        el.className = `toast show ${tone || ''}`.trim();
        clearTimeout(timer);
        timer = setTimeout(() => el.classList.remove('show'), durationMs);
    };
}

export async function copyToClipboard(text) {
    const str = String(text || '');
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(str); return true; }
    const ta = Object.assign(document.createElement('textarea'), { value: str });
    Object.assign(ta.style, { position: 'fixed', opacity: '0' });
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
}

export function resolveLocale(raw, fallback = 'zh-CN') {
    if (typeof window !== 'undefined' && window.Dambo?.utils?.resolveLocale) {
        return window.Dambo.utils.resolveLocale(raw, fallback);
    }
    const src = raw && raw !== 'auto' ? raw : (document.documentElement.dataset.damboLocale || localStorage.getItem('dambo.locale') || navigator.language || fallback);
    const s = String(src || '').trim().toLowerCase();
    return s.startsWith('en') ? 'en' : s.startsWith('ja') ? 'ja' : s.startsWith('zh') ? 'zh-CN' : fallback;
}

export function createI18n({ dict, storageKey = 'dambo.locale', selectEl = null, defaultLocale = 'zh-CN', onChange = null }) {
    let current = resolveLocale(localStorage.getItem(storageKey) || navigator.language || defaultLocale, defaultLocale);
    const t = (key, vars) => {
        const table = dict?.[current] || dict?.[defaultLocale] || {};
        let text = table[key] !== undefined ? String(table[key]) : String(key);
        if (vars && typeof vars === 'object') Object.keys(vars).forEach((k) => { text = text.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(vars[k])); });
        return text;
    };
    const applyLocale = (root = document) => {
        root.querySelectorAll('[data-i18n]').forEach((n) => { if (n.dataset.i18n) n.textContent = t(n.dataset.i18n); });
        root.querySelectorAll('[data-i18n-placeholder]').forEach((n) => { const k = n.getAttribute('data-i18n-placeholder'); if (k) n.setAttribute('placeholder', t(k)); });
        root.querySelectorAll('[data-i18n-title]').forEach((n) => { const k = n.getAttribute('data-i18n-title'); if (k) n.setAttribute('title', t(k)); });
        if (selectEl) selectEl.value = current;
    };
    const setLocale = (next) => {
        current = resolveLocale(next, defaultLocale);
        try { localStorage.setItem(storageKey, current); } catch (_) {}
        applyLocale();
        onChange?.(current);
        return current;
    };
    if (selectEl) { selectEl.value = current; selectEl.addEventListener('change', () => setLocale(selectEl.value)); }
    return { getLocale: () => current, setLocale, t, applyLocale };
}

export function createDirtyTracker() {
    let initSnap = {}, curVals = {};
    const listeners = new Set();
    const changedKeys = () => [...new Set([...Object.keys(initSnap), ...Object.keys(curVals)])]
        .filter(k => JSON.stringify(initSnap[k]) !== JSON.stringify(curVals[k]));
    const isDirty = () => changedKeys().length > 0;
    const notify = () => { const d = isDirty(); listeners.forEach((fn) => fn(d)); };
    return {
        setInitial(snap) { initSnap = { ...(snap || {}) }; curVals = { ...(snap || {}) }; notify(); },
        update(k, v) { curVals[k] = v; notify(); },
        commit(snap) { initSnap = { ...snap }; notify(); },
        changedKeys, isDirty,
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    };
}

export function createAuthModalController({ modalEl, inputEl, submitBtn, cancelBtn, errorEl, onUnlock }) {
    let pendingResolve = null;
    const close = (ok = false) => {
        modalEl?.classList.remove('open', 'show');
        if (errorEl) errorEl.textContent = '';
        if (pendingResolve) { const r = pendingResolve; pendingResolve = null; r(ok); }
    };
    const open = (msg = '') => {
        if (!modalEl) return Promise.resolve(false);
        if (errorEl) errorEl.textContent = msg;
        if (inputEl) inputEl.value = '';
        modalEl.classList.add('open', 'show');
        setTimeout(() => inputEl?.focus(), 30);
        return new Promise((r) => { pendingResolve = r; });
    };
    const submit = async () => {
        const token = inputEl?.value.trim() || '';
        if (!token) return;
        try { await onUnlock?.(token); close(true); }
        catch (err) { if (errorEl) errorEl.textContent = err?.message || String(err); }
    };
    submitBtn?.addEventListener('click', submit);
    cancelBtn?.addEventListener('click', () => close(false));
    inputEl?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    return { open, close };
}

export function delegateActions(root, handlers, eventName = 'click') {
    if (!root) return () => {};
    const fn = (ev) => {
        const target = ev.target?.closest?.('[data-action]');
        if (target && root.contains(target)) handlers?.[target.dataset.action]?.(target, ev);
    };
    root.addEventListener(eventName, fn);
    return () => root.removeEventListener(eventName, fn);
}

export function createActionLock() {
    const active = new Set();
    return async (key, fn) => {
        if (active.has(key)) return undefined;
        active.add(key);
        try { return await fn(); } finally { active.delete(key); }
    };
}

export async function runWithAuthRetry(fn, authModal) {
    try { return await fn(); }
    catch (err) {
        if (authModal && (err?.status === 401 || err?.code === 'UNAUTHORIZED')) {
            return (await authModal.open('')) ? await fn() : null;
        }
        throw err;
    }
}

export function bindDropzone(dropzoneEl, fileInputEl, onFiles) {
    if (!dropzoneEl || !fileInputEl || typeof onFiles !== 'function') return;
    dropzoneEl.addEventListener('click', () => fileInputEl.click());
    dropzoneEl.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fileInputEl.click(); } });
    fileInputEl.addEventListener('change', () => { if (fileInputEl.files?.length) { onFiles(fileInputEl.files); fileInputEl.value = ''; } });
    dropzoneEl.addEventListener('dragover', (ev) => { ev.preventDefault(); dropzoneEl.classList.add('drag-over'); });
    dropzoneEl.addEventListener('dragleave', () => dropzoneEl.classList.remove('drag-over'));
    dropzoneEl.addEventListener('drop', (ev) => { ev.preventDefault(); dropzoneEl.classList.remove('drag-over'); if (ev.dataTransfer?.files?.length) onFiles(ev.dataTransfer.files); });
}

export function bindColorPair(pickerEl, hexEl, normalize, onChange) {
    if (!pickerEl || !hexEl) return;
    pickerEl.addEventListener('input', (ev) => { const v = normalize(ev.target.value); hexEl.value = v; onChange(v); });
    hexEl.addEventListener('change', (ev) => { const v = normalize(ev.target.value); hexEl.value = pickerEl.value = v; onChange(v); });
}

export function bindRange(rangeEl, valueEl, { parse = Number, format = String, onChange } = {}) {
    rangeEl?.addEventListener('input', (ev) => {
        const val = parse(ev.target.value);
        if (valueEl) valueEl.textContent = format(val);
        onChange?.(val);
    });
}

export function createArmedConfirmButton(btn, { armedText, onConfirm, timeoutMs = 3500 }) {
    if (!btn) return () => {};
    let armed = false, timer = null, origText = '';
    const reset = () => { armed = false; clearTimeout(timer); timer = null; btn.classList.remove('armed'); if (origText) btn.textContent = origText; };
    btn.addEventListener('click', async (ev) => {
        if (!armed) {
            armed = true; origText = btn.textContent;
            btn.textContent = typeof armedText === 'function' ? armedText() : (armedText || 'Confirm?');
            btn.classList.add('armed');
            timer = setTimeout(reset, timeoutMs);
            return;
        }
        reset();
        await onConfirm?.(ev);
    });
    return reset;
}

export function createTypedInput(key, value, meta = {}, onChange) {
    const el = window.Dambo.utils.el;
    const type = meta.type || (typeof value === 'boolean' ? 'bool' : typeof value === 'number' ? 'number' : (Array.isArray(value) || (value && typeof value === 'object')) ? 'json' : 'string');
    const fire = (v) => onChange?.(v);

    if (type === 'bool' || type === 'boolean') {
        const cb = el('input', { type: 'checkbox', checked: Boolean(value), onChange: () => fire(cb.checked) });
        return { node: cb, get: () => cb.checked, set: (v) => { cb.checked = Boolean(v); } };
    }
    if (Array.isArray(meta.options) && meta.options.length) {
        const sel = el('select', { onChange: () => fire(type === 'number' ? Number(sel.value) : sel.value) },
            meta.options.map((opt) => el('option', { value: String(typeof opt === 'object' ? opt.value : opt) }, String(typeof opt === 'object' ? (opt.label ?? opt.value) : opt)))
        );
        sel.value = String(value ?? '');
        return { node: sel, get: () => (type === 'number' ? Number(sel.value) : sel.value), set: (v) => { sel.value = String(v ?? ''); } };
    }
    if (type === 'color' || meta.widget === 'color' || (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) && /color/i.test(key))) {
        const norm = (v) => window.Dambo.utils.normalizeHexColor(v, '#38bdf8');
        const picker = el('input', { type: 'color', value: norm(value) }), hex = el('input', { type: 'text', value: norm(value) });
        bindColorPair(picker, hex, norm, fire);
        return { node: el('div', 'color-pair', picker, hex), get: () => norm(hex.value), set: (v) => { picker.value = hex.value = norm(v); } };
    }
    if (type === 'range' || (type === 'number' && meta.min !== undefined && meta.max !== undefined && meta.widget !== 'number')) {
        const min = meta.min, max = meta.max, unit = meta.unit || '';
        const step = meta.step ?? ((max - min) <= 2 ? 0.02 : (Number.isInteger(min) && Number.isInteger(max) ? 1 : 0.1));
        const pill = el('span', 'val-pill', `${value ?? min}${unit}`), inp = el('input', { type: 'range', min, max, step, value: value ?? min });
        bindRange(inp, pill, { parse: Number, format: (v) => `${v}${unit}`, onChange: fire });
        return { node: el('div', 'row', inp, pill), get: () => Number(inp.value), set: (v) => { inp.value = String(v ?? min); pill.textContent = `${v ?? min}${unit}`; } };
    }
    if (type === 'number' || type === 'int' || type === 'float') {
        const inp = el('input', { type: 'number', value: value ?? 0, min: meta.min, max: meta.max, step: meta.step ?? 'any', onInput: () => { const n = Number(inp.value); if (Number.isFinite(n)) fire(n); } });
        return { node: inp, get: () => Number(inp.value), set: (v) => { inp.value = String(v ?? 0); } };
    }
    if (type === 'json' || type === 'object' || type === 'array' || meta.multiline) {
        const isJson = type !== 'string', fmt = (v) => isJson ? JSON.stringify(v ?? (type === 'array' ? [] : {}), null, 2) : String(v ?? '');
        const ta = el('textarea', { rows: meta.rows || 3, value: fmt(value), onInput: () => { if (!isJson) return fire(ta.value); try { fire(JSON.parse(ta.value)); } catch (_) {} } });
        return { node: ta, get: () => (isJson ? JSON.parse(ta.value) : ta.value), set: (v) => { ta.value = fmt(v); } };
    }
    const inp = el('input', { type: meta.secret ? 'password' : 'text', value: String(value ?? ''), placeholder: meta.placeholder || '', onInput: () => fire(inp.value) });
    return { node: inp, get: () => inp.value, set: (v) => { inp.value = String(v ?? ''); } };
}

export function renderSchemaFields(container, fields, draft, { overrides = new Set(), onFieldChange, translate = (s) => s } = {}) {
    const el = window.Dambo.utils.el, controls = new Map(), badges = new Map(), groups = new Map();
    fields.forEach((f) => { const g = f.group || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(f); });
    container.replaceChildren();
    groups.forEach((list, groupName) => {
        const grid = el('div', list.length > 3 && !groupName ? 'schema-grid' : 'stack');
        list.forEach((f) => {
            const ctrl = createTypedInput(f.key, draft[f.key], f, (val) => { draft[f.key] = val; onFieldChange?.(f.key, val); });
            controls.set(f.key, ctrl);
            const ov = el('span', `override-badge${overrides.has(f.key) ? '' : ' hidden'}`, translate('override_badge') === 'override_badge' ? 'Preset' : translate('override_badge'));
            badges.set(f.key, ov);
            const isBool = f.type === 'bool' || f.type === 'boolean' || typeof draft[f.key] === 'boolean';
            grid.appendChild(isBool
                ? el('label', 'toggle-row', el('span', 'row', translate(f.label || f.key), ov), ctrl.node)
                : el('div', 'field', el('div', 'field-head', el('span', 'field-label', translate(f.label || f.key)), ov), ctrl.node, f.hint ? el('div', 'hint', translate(f.hint)) : null)
            );
        });
        container.appendChild(el('div', 'cfg-section', groupName ? el('div', 'cfg-section-title', translate(groupName)) : null, grid));
    });
    return {
        controls,
        sync(nextDraft, nextOverrides) {
            controls.forEach((c, k) => { if (k in nextDraft) c.set(nextDraft[k]); });
            if (nextOverrides) badges.forEach((b, k) => b.classList.toggle('hidden', !nextOverrides.has(k)));
        },
        read() { const out = {}; controls.forEach((c, k) => { out[k] = c.get(); }); return out; },
    };
}

// Keep one draft object for the lifetime of the form. Inputs and plugin-specific
// controls retain references to it when the selected preset changes.
function bindPresetEditor({
    draft, normalize, read, sync, authModal, showToast, onSaved,
    presetSel, addPresetBtn, delPresetBtn, saveBtn, resetBtn, dirtyDot,
    translate = (key) => key, locale, pill, saveText, confirmChanges = false,
}) {
    const D = window.Dambo;
    const text = (key, fallback, vars) => {
        const value = translate(key, vars);
        return value === key ? fallback : value;
    };
    const report = (err) => showToast(err?.message || String(err), 'danger');
    const tracker = createDirtyTracker();
    let revision = 0;
    tracker.onChange(dirty => dirtyDot?.classList.toggle('active', dirty));
    let current = D.preset.name || 'default', presets = [], overrides = new Set();
    let sequence = 0, loading = false, writing = false, ready = false;
    const activeOverrides = () => new Set([...overrides, ...tracker.changedKeys()]);
    const label = () => current === 'default' ? text('preset_default', '默认 (default)')
        : formatPresetLabel(presets.find(p => p.name === current) || current, locale?.(), current);

    function render() {
        // An unavailable or stale list must not label a loaded custom preset as default.
        const listed = current === 'default' || presets.some(p => (p?.name ?? p) === current);
        renderPresetOptions(presetSel, listed ? presets : [...presets, current], current, { locale: locale?.(), defaultLabel: text('preset_default', '默认 (default)') });
        delPresetBtn.style.display = current === 'default' ? 'none' : '';
        if (pill) pill.textContent = label();
    }
    function buttons() {
        saveBtn.disabled = resetBtn.disabled = delPresetBtn.disabled = !ready || loading || writing;
        addPresetBtn.disabled = loading || writing;
    }
    async function refresh() {
        try {
            const res = await D.preset.list();
            const list = res?.presets ?? res;
            presets = Array.isArray(list) ? list : [];
        } catch (err) { report(err); }
    }
    async function load(name) {
        const target = String(name || 'default').trim().toLowerCase() || 'default';
        const id = ++sequence;
        loading = true;
        buttons();
        try {
            if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(target)) throw Error('Invalid preset name');
            const entries = await D.config.getEntryForPreset(target) || {};
            if (id !== sequence) return;
            const values = Object.entries(entries);
            const next = normalize(Object.fromEntries(values.map(([k, v]) => [k, v?.value])));
            overrides = new Set(values.filter(([, v]) => v?.is_overridden || v?.overridden || v?.source === 'preset_override').map(([k]) => k));
            current = target;
            updateUrlPresetParam(current);
            for (const key of Object.keys(draft)) delete draft[key];
            Object.assign(draft, next);
            tracker.setInitial(draft);
            sync(overrides, { saved: false, keepEdits: false });
            ready = true;
            return true;
        } catch (err) {
            if (id === sequence) report(err);
        } finally {
            if (id === sequence) {
                loading = false;
                render();
                buttons();
            }
        }
    }

    // Capture payload and target before an authorization dialog can suspend the write.
    async function write(operation) {
        if (writing || loading) return;
        writing = true;
        const disabled = presetSel.disabled;
        presetSel.disabled = true;
        buttons();
        try { await operation(); }
        catch (err) { report(err); }
        finally { writing = false; presetSel.disabled = disabled; buttons(); }
    }
    const authorized = (operation) => runWithAuthRetry(async () => { await operation(); return true; }, authModal);
    const discard = () => !confirmChanges || !tracker.isDirty() || window.confirm(translate('confirm_unsaved'));
    const loadPreset = name => writing ? Promise.resolve() : load(name);
    presetSel.addEventListener('change', () => {
        if (writing || !discard()) return render();
        return load(presetSel.value);
    });
    addPresetBtn.addEventListener('click', () => write(async () => {
        if (!discard()) return;
        const name = window.prompt(text('prompt_new_preset', '输入新预设名称 (小写字母/数字/-/_)：'), '')?.trim().toLowerCase();
        if (!name) return;
        if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name) || name === 'default') {
            return showToast(text('invalid_preset_name', '预设名不合法'), 'danger');
        }
        if (!await authorized(() => D.preset.create({ name, label: name }))) return;
        await refresh();
        if (await load(name)) showToast(text('preset_created', '已创建预设'), 'ok');
    }));
    delPresetBtn.addEventListener('click', () => write(async () => {
        const name = current;
        if (!ready || name === 'default' || !window.confirm(`删除预设 "${name}"？`)) return;
        if (!await authorized(() => D.preset.remove(name))) return;
        ready = false;
        await refresh();
        if (await load('default')) showToast(text('preset_deleted', '已删除预设'), 'ok');
    }));
    saveBtn.addEventListener('click', () => write(async () => {
        if (!ready) return;
        const name = current;
        const savedRevision = revision;
        const next = normalize(read());
        const keys = tracker.changedKeys();
        if (!keys.length) return;
        const payload = name === 'default' ? next : Object.fromEntries(keys.map(k => [k, next[k]]));
        if (saveText) saveText.textContent = translate('btn_saving');
        try {
            if (!await authorized(() => D.config.setForPreset(name, payload))) return;
            Object.keys(payload).forEach(k => overrides.add(k));
            // Keep edits made while the request or authorization dialog was pending.
            const edited = revision !== savedRevision;
            if (edited) tracker.commit(next);
            else {
                Object.assign(draft, next);
                tracker.setInitial(draft);
            }
            sync(activeOverrides(), { saved: true, keepEdits: edited });
            showToast(text('toast_saved', '配置已保存', { preset: label() }), 'ok');
            onSaved?.(next, name);
        } finally { if (saveText) saveText.textContent = translate('btn_save'); }
    }));
    resetBtn.addEventListener('click', () => write(async () => {
        const name = current;
        if (!ready || (confirmChanges && !window.confirm(translate('confirm_reset')))) return;
        if (!await authorized(() => D.config.resetForPreset(name))) return;
        ready = false;
        if (await load(name)) showToast(text('toast_reset_ok', '已恢复默认配置', { preset: label() }), 'ok');
    }));
    window.addEventListener('keydown', ev => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveBtn.click(); }
        else if (ev.key === 'Escape') authModal.close(false);
    });
    buttons();
    return {
        activeOverrides, render, loadPreset, getPreset: () => current, getDraft: () => draft,
        update(k, value) { revision++; draft[k] = value; tracker.update(k, value); },
        async start() { await refresh(); await load(current); },
    };
}

// The three preview editors use the same toolbar but own their field widgets.
export function bindPreviewPresets({ draft, defaults, normalizeField, sync, i18n, authModal, showToast }) {
    const byId = id => document.getElementById(id);
    return bindPresetEditor({
        draft, read: () => draft, sync, authModal, showToast,
        normalize: values => Object.fromEntries(Object.entries(defaults).map(([k, fallback]) =>
            [k, normalizeField(k, values[k] ?? fallback)])),
        translate: i18n.t, locale: i18n.getLocale, confirmChanges: true,
        presetSel: byId('preset-select'), addPresetBtn: byId('btn-add-preset'), delPresetBtn: byId('btn-del-preset'),
        saveBtn: byId('btn-save-sync'), resetBtn: byId('btn-reset-scene'), dirtyDot: byId('save-dirty-dot'),
        pill: byId('preview-scene-pill'), saveText: byId('ui-save-btn-text'),
    });
}

export async function mountSchemaManagePage({
    root = document.getElementById('dambo-manage-root') || document.body,
    title = '', fields = [], defaults = {}, normalize = (c) => ({ ...defaults, ...c }),
    extraActions = [], extraMount = null, renderExtraFields = null, translate = (s) => s, onSaved = null,
}) {
    const D = window.Dambo, el = D.utils.el;
    const isEmbedded = new URLSearchParams(location.search).get('embed') === '1';
    if (isEmbedded) document.body.classList.add('is-embedded');
    const lbl = (k, fb) => (translate(k) === k ? fb : translate(k));
    const presetSel = el('select', { className: 'tb-select tb-select-sm', id: 'preset-select', disabled: isEmbedded });
    const addPresetBtn = el('button', { className: 'tb-btn tb-btn-sm embed-hide', id: 'btn-add-preset', title: lbl('add_preset', '新建预设') }, '+');
    const delPresetBtn = el('button', { className: 'tb-btn tb-btn-sm tb-btn-danger embed-hide', id: 'btn-del-preset', title: lbl('del_preset', '删除预设') }, '×');
    const dirtyDot = el('span', { className: 'dirty-dot', id: 'dirty-dot' });
    const saveBtn = el('button', { className: 'tb-btn tb-btn-primary', id: 'btn-save' }, lbl('save', '保存'));
    const resetBtn = el('button', { className: 'tb-btn', id: 'btn-reset' }, lbl('reset', '恢复默认'));
    const copyBtn = el('button', { className: 'tb-btn embed-hide', id: 'btn-copy-url', dataset: { action: 'copy-url' } }, lbl('copy_url', '复制 OBS 链接'));
    const toastEl = el('div', { className: 'toast', id: 'toast' }), showToast = createToast(toastEl);

    const authInput = el('input', { type: 'password', placeholder: 'admin_token' }), authErr = el('div', 'text-danger hint');
    const authSubmit = el('button', { className: 'tb-btn tb-btn-primary' }, '解锁'), authCancel = el('button', { className: 'tb-btn' }, '取消');
    const authBackdrop = el('div', { className: 'modal-backdrop', id: 'auth-modal' },
        el('div', 'modal-card', el('h3', 'modal-title', '需要管理权限'), authInput, authErr, el('div', 'modal-actions', authCancel, authSubmit))
    );
    const authModal = createAuthModalController({ modalEl: authBackdrop, inputEl: authInput, submitBtn: authSubmit, cancelBtn: authCancel, errorEl: authErr, onUnlock: (tok) => D.plugin.unlockManage(tok) });

    const draft = normalize({});
    const extraBtns = extraActions.map((a) => {
        const b = el('button', { className: `tb-btn ${a.cls || ''}`.trim(), id: a.id }, translate(a.label));
        const run = () => runWithAuthRetry(() => a.onClick({ showToast, authModal, getPreset: editor.getPreset }), authModal);
        if (a.armedText) createArmedConfirmButton(b, { armedText: () => translate(a.armedText), onConfirm: run });
        else b.addEventListener('click', run);
        return b;
    });

    const formBox = el('div', 'stack'), extraBox = el('div', 'stack');
    const topbar = el('header', 'topbar',
        el('div', 'tb-left', el('div', 'brand', el('span', 'brand-dot'), el('span', 'brand-title', translate(title || D.plugin.name || 'Plugin'))), presetSel, addPresetBtn, delPresetBtn, dirtyDot),
        el('div', 'tb-right', ...extraBtns, copyBtn, resetBtn, saveBtn)
    );
    const customBox = renderExtraFields ? el('div', 'cfg-section') : null;
    root.replaceChildren(topbar, el('main', 'manage-shell', customBox, formBox, extraBox), authBackdrop, toastEl);

    const formApi = renderSchemaFields(formBox, fields, draft, {
        translate, onFieldChange: (k, v) => editor.update(k, v),
    });
    const editor = bindPresetEditor({
        presetSel, addPresetBtn, delPresetBtn, saveBtn, resetBtn, dirtyDot, authModal, showToast,
        draft, normalize, translate, onSaved, read: () => ({ ...draft, ...formApi.read() }),
        sync(overrides, { keepEdits }) {
            formApi.sync(keepEdits ? {} : draft, overrides);
            if (!keepEdits && customBox) renderExtraFields(customBox, draft, editor.update);
        },
    });
    copyBtn.addEventListener('click', async () => {
        const base = `${location.origin}/${encodeURIComponent(D.plugin.name)}/`;
        await copyToClipboard(D.preset.appendToUrl(base, editor.getPreset()));
        showToast('已复制链接', 'ok');
    });
    await editor.start();
    const { loadPreset, getPreset, getDraft } = editor;
    const api = { showToast, authModal, loadPreset, getPreset, getDraft };
    if (typeof extraMount === 'function') await extraMount(extraBox, { ...api, reload: () => loadPreset(getPreset()) });
    return api;
}

export async function mountAclPanel(container, { authModal, showToast } = {}) {
    const D = window.Dambo, el = D.utils.el;
    const render = async () => {
        const res = await D.acl.list().catch(() => ({ incoming: [], outgoing: [] }));
        const inc = res.incoming || [], out = res.outgoing || [];
        const upd = (r, level) => runWithAuthRetry(() => D.acl.set(r.requester, { resource: r.resource, level }), authModal)
            .then(() => { showToast?.('权限已更新', 'ok'); return render(); })
            .catch((e) => showToast?.(e?.message || String(e), 'danger'));
        const makeRow = (r, isIn) => el('div', 'between card',
            el('div', 'row', el('strong', null, isIn ? (r.requester_display?.name || r.requester) : (r.owner_display?.name || r.owner)), el('code', null, r.resource), el('span', 'badge', `${r.status} · ${r.level}`)),
            el('div', 'row', isIn ? [
                r.status !== 'granted' && el('button', { className: 'tb-btn tb-btn-accent tb-btn-sm', onClick: () => upd(r, r.requested_level || 'read') }, '允许'),
                r.status !== 'denied' && el('button', { className: 'tb-btn tb-btn-danger tb-btn-sm', onClick: () => upd(r, 'none') }, '拒绝'),
            ] : [])
        );
        container.replaceChildren(el('div', 'stack',
            el('div', 'muted', `入站请求 (${inc.length})`), ...(inc.length ? inc.map((r) => makeRow(r, true)) : [el('div', 'hint', '暂无入站权限记录')]),
            el('div', 'muted', `出站申请 (${out.length})`), ...(out.length ? out.map((r) => makeRow(r, false)) : [el('div', 'hint', '暂无出站权限记录')])
        ));
    };
    await render();
    return render;
}

export async function mountTopicsPanel(container, { authModal, showToast } = {}) {
    const D = window.Dambo, el = D.utils.el;
    const render = async () => {
        const list = (await D.topics.list().catch(() => [])) || [];
        container.replaceChildren(...(list.length ? list.map((t) => el('div', 'between card',
            el('div', 'row', el('code', null, t.name || t.topic), el('span', `badge ${t.public ? 'ok' : ''}`, t.public ? '公开' : '私有'), t.description && el('span', 'muted', t.description)),
            el('button', { className: 'tb-btn tb-btn-sm', onClick: () => runWithAuthRetry(() => D.topics.configure(t.name || t.topic, { public: !t.public }), authModal).then(() => { showToast?.('Topic 可见性已更新', 'ok'); return render(); }) }, t.public ? '设为私有' : '设为公开')
        )) : [el('div', 'hint', '暂无已注册 Topic')]));
    };
    await render();
    return render;
}

export async function mountDataBrowser(container, { authModal, showToast } = {}) {
    const D = window.Dambo, el = D.utils.el;
    let storeKind = 'persist', curNs = '';
    const storeSel = el('select', { className: 'tb-select-sm' }, el('option', { value: 'persist' }, 'persist'), el('option', { value: 'memory' }, 'memory'));
    const nsSel = el('select', { className: 'tb-select-sm' }), refreshBtn = el('button', { className: 'tb-btn tb-btn-sm' }, '刷新'), tbody = el('tbody');
    const storeApi = () => (storeKind === 'memory' ? D.memory : D.storage);

    const loadEntries = async () => {
        if (!curNs) return tbody.replaceChildren(el('tr', null, el('td', { colSpan: 3, className: 'hint' }, '无命名空间')));
        const res = await storeApi().list(curNs).catch(() => null);
        const rows = Array.isArray(res?.entries) ? res.entries.map((e) => [e.key, e.value])
            : Array.isArray(res) ? res.map((e) => [e.key, e.value])
            : (res && typeof res === 'object' ? Object.entries(res) : []);
        rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
        tbody.replaceChildren(...(rows.length ? rows.map(([k, v]) => el('tr', null,
            el('td', 'mono', k),
            el('td', 'mono', typeof v === 'string' ? v : JSON.stringify(v)),
            el('td', null, el('button', { className: 'tb-btn tb-btn-danger tb-btn-sm', onClick: () => runWithAuthRetry(() => storeApi().delete(curNs, k), authModal).then(() => { showToast?.(`已删除 ${k}`, 'ok'); return loadEntries(); }) }, '删除'))
        )) : [el('tr', null, el('td', { colSpan: 3, className: 'hint' }, '空命名空间'))]));
    };
    const loadNs = async () => {
        const list = (await storeApi().namespaces().catch(() => [])) || [];
        nsSel.replaceChildren(...list.map((n) => el('option', { value: n }, n)));
        curNs = list.includes(curNs) ? curNs : (list[0] || '');
        if (curNs) nsSel.value = curNs;
        await loadEntries();
    };
    storeSel.addEventListener('change', () => { storeKind = storeSel.value; curNs = ''; loadNs(); });
    nsSel.addEventListener('change', () => { curNs = nsSel.value; loadEntries(); });
    refreshBtn.addEventListener('click', loadNs);
    container.replaceChildren(el('div', 'stack', el('div', 'row', storeSel, nsSel, refreshBtn), el('table', 'kv-table', el('thead', null, el('tr', null, el('th', null, 'Key'), el('th', null, 'Value'), el('th', null, '操作'))), tbody)));
    await loadNs();
    return loadNs;
}

/**
 * Consume `#t=<admin_token>` from `window.location.hash` (e.g. LAN QR links),
 * clean the hash from the URL bar, and invoke `unlockFn(token)` to mint the manage cookie.
 * Returns `'none'` | `'unlocked'` | `'failed'`.
 */
export async function consumeHashUnlockToken(unlockFn, { onSuccess, onError } = {}) {
    if (typeof window === 'undefined' || !window.location?.hash || window.location.hash.length <= 1) return 'none';
    try {
        const hp = new URLSearchParams(window.location.hash.slice(1));
        const tok = hp.get('t');
        if (!tok) return 'none';
        hp.delete('t');
        const nextHash = hp.toString() ? `#${hp}` : '';
        try { window.history.replaceState(null, '', window.location.pathname + window.location.search + nextHash); } catch (_) {}
        await unlockFn(tok);
        onSuccess?.();
        return 'unlocked';
    } catch (err) {
        onError?.(err);
        return 'failed';
    }
}
