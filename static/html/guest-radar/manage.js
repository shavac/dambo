import {
    FALLBACK_CONFIG, GUEST_CATEGORIES,
    normalizeConfig, resolveLocale, tr,
} from './shared.js';
import {
    copyToClipboard, createArmedConfirmButton, createAuthModalController,
    createDirtyTracker, createToast, renderPresetOptions,
    renderSchemaFields, runWithAuthRetry, updateUrlPresetParam,
} from '/sdk/shared/manage-kit.js';

const { el, clamp, normalizeHexColor } = Dambo.utils;
const D = window.Dambo;
const session = D.sessions.getCurrent({ showEnter: false, showLike: false });
let locale = resolveLocale('auto');
const t = (k, v) => tr(locale, k, v);

const SCHEMA_FIELDS = [
    { key: 'bg_opacity', type: 'range', min: 0, max: 1, step: 0.02, group: 'sec_appearance', label: 'lbl_bg_opacity' },
    { key: 'font_family', type: 'string', group: 'sec_appearance', label: 'lbl_font_family', placeholder: 'PingFang SC, Microsoft YaHei' },
    { key: 'chart_font_size', type: 'number', widget: 'number', min: 8, max: 16, group: 'sec_appearance', label: 'lbl_chart_fs' },
    { key: 'pinned_font_size', type: 'number', widget: 'number', min: 9, max: 20, group: 'sec_appearance', label: 'lbl_pinned_fs' },
    { key: 'history_font_size', type: 'number', widget: 'number', min: 8, max: 18, group: 'sec_appearance', label: 'lbl_history_fs' },
    { key: 'text_shadow_strength', type: 'enum', group: 'sec_appearance', label: 'lbl_text_shadow_strength', options: [{ value: 'none', label: t('shadow_none') }, { value: 'soft', label: t('shadow_soft') }, { value: 'medium', label: t('shadow_medium') }, { value: 'strong', label: t('shadow_strong') }] },
    { key: 'text_shadow_color', type: 'color', group: 'sec_appearance', label: 'lbl_text_shadow_color' },
    { key: 'reduce_motion', type: 'bool', group: 'sec_appearance', label: 'lbl_reduce_motion' },
    { key: 'locale', type: 'enum', group: 'sec_appearance', label: 'lbl_locale', options: [{ value: 'auto', label: 'Auto' }, { value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }] },
    { key: 'show_pinned_zone', type: 'bool', group: 'sec_alert', label: 'lbl_show_pinned_zone' },
    { key: 'show_other_room_medal', type: 'bool', group: 'sec_alert', label: 'lbl_show_other_room_medal' },
    { key: 'max_pinned_alerts', type: 'number', widget: 'number', min: 1, max: 12, group: 'sec_alert', label: 'lbl_max_pinned' },
    { key: 'dismiss_on_chat', type: 'bool', group: 'sec_alert', label: 'lbl_dismiss_on_chat' },
    { key: 'cooldown_secs', type: 'number', widget: 'number', min: 0, max: 3600, group: 'sec_alert', label: 'lbl_cooldown' },
    { key: 'max_history', type: 'number', widget: 'number', min: 30, max: 1000, group: 'sec_alert', label: 'lbl_max_history' },
    { key: 'show_chart', type: 'bool', group: 'sec_chart', label: 'lbl_show_chart' },
    { key: 'default_chart_window', type: 'enum', group: 'sec_chart', label: 'lbl_default_win', options: ['5m', '10m', '1h', 'session', 'custom'] },
    { key: 'enabled_chart_windows', type: 'string', group: 'sec_chart', label: 'lbl_enabled_wins' },
    { key: 'custom_chart_minutes', type: 'number', widget: 'number', min: 1, max: 720, group: 'sec_chart', label: 'lbl_custom_mins' },
    { key: 'chart_cycle_secs', type: 'number', widget: 'number', min: 0, max: 120, group: 'sec_chart', label: 'lbl_cycle_secs' },
];

if (new URLSearchParams(location.search).get('embed') === '1') document.body.classList.add('is-embedded');

const root = document.getElementById('dambo-manage-root') || document.body;
const presetSel = el('select', { className: 'tb-select tb-select-sm', id: 'preset-select' });
const addPresetBtn = el('button', { className: 'tb-btn tb-btn-sm embed-hide', id: 'btn-add-preset', title: '新建预设' }, '+');
const delPresetBtn = el('button', { className: 'tb-btn tb-btn-sm tb-btn-danger embed-hide', id: 'btn-del-preset', title: '删除预设' }, '×');
const dirtyDot = el('span', { className: 'dirty-dot', id: 'dirty-dot' });
const clearBtn = el('button', { className: 'tb-btn tb-btn-danger', id: 'btn-clear-room' }, t('btn_clear_room'));
const copyBtn = el('button', { className: 'tb-btn embed-hide', id: 'btn-copy-url', dataset: { action: 'copy-url' } }, '复制 OBS 链接');
const resetBtn = el('button', { className: 'tb-btn', id: 'btn-reset' }, '恢复默认');
const saveBtn = el('button', { className: 'tb-btn tb-btn-primary', id: 'btn-save' }, '保存');
const toastEl = el('div', { className: 'toast', id: 'toast' });
const showToast = createToast(toastEl);

const authInput = el('input', { type: 'password', placeholder: 'admin_token' }), authErr = el('div', 'text-danger hint');
const authSubmit = el('button', { className: 'tb-btn tb-btn-primary' }, '解锁'), authCancel = el('button', { className: 'tb-btn' }, '取消');
const authBackdrop = el('div', { className: 'modal-backdrop', id: 'auth-modal' },
    el('div', 'modal-card', el('h3', 'modal-title', '需要管理权限'), authInput, authErr, el('div', 'modal-actions', authCancel, authSubmit))
);
const authModal = createAuthModalController({
    modalEl: authBackdrop, inputEl: authInput, submitBtn: authSubmit, cancelBtn: authCancel, errorEl: authErr,
    onUnlock: (tok) => D.plugin.unlockManage(tok),
});

const catHost = el('div', 'cfg-section');
const formBox = el('div', 'stack');
const roomBadge = el('span', 'badge mono', t('room_none'));
const roomCard = el('div', 'card between', el('span', 'muted', t('room_label')), roomBadge);

const topbar = el('header', 'topbar',
    el('div', 'tb-left', el('div', 'brand', el('span', 'brand-dot'), el('span', 'brand-title', t('manage_title'))), presetSel, addPresetBtn, delPresetBtn, dirtyDot),
    el('div', 'tb-right', clearBtn, copyBtn, resetBtn, saveBtn)
);
root.replaceChildren(topbar, el('main', 'manage-shell', catHost, formBox, roomCard), authBackdrop, toastEl);

let presets = [], curPreset = D.preset?.name || 'default', draft = normalizeConfig({}), overrides = new Set();
const tracker = createDirtyTracker();
tracker.onChange((d) => dirtyDot.classList.toggle('active', d));

const catCtrls = new Map();
function buildCategoryMatrix() {
    catCtrls.clear();
    const tbody = el('tbody', null, GUEST_CATEGORIES.map((cat, idx) => {
        const dot = el('span', { className: 'cat-dot', style: { background: draft[cat.colorKey] } });
        const pinCb = el('input', {
            type: 'checkbox', checked: Boolean(draft[cat.pinKey]),
            onChange: () => { draft[cat.pinKey] = pinCb.checked; tracker.update(cat.pinKey, pinCb.checked); },
        });
        const durInp = el('input', {
            type: 'number', className: 'cat-num mono', min: 3, max: 180, step: 1, value: draft[cat.durKey],
            onInput: () => { const v = Math.round(clamp(durInp.value, 3, 180, cat.defaultDur)); draft[cat.durKey] = v; tracker.update(cat.durKey, v); },
        });
        const hexLbl = el('span', 'mono muted-sm', draft[cat.colorKey]);
        const colInp = el('input', {
            type: 'color', className: 'cat-color', value: draft[cat.colorKey],
            onInput: () => {
                const h = normalizeHexColor(colInp.value, cat.defaultColor);
                draft[cat.colorKey] = h; dot.style.background = h; hexLbl.textContent = h;
                tracker.update(cat.colorKey, h);
            },
        });
        let threshCell = el('span', 'muted', '—');
        let threshInp = null;
        if (cat.thresholdKey) {
            threshInp = el('input', {
                type: 'number', className: 'cat-num mono', min: cat.min, max: cat.max, step: cat.step, value: draft[cat.thresholdKey],
                onInput: () => { const v = Math.round(clamp(threshInp.value, cat.min, cat.max, FALLBACK_CONFIG[cat.thresholdKey])); draft[cat.thresholdKey] = v; tracker.update(cat.thresholdKey, v); },
            });
            threshCell = el('div', 'cat-thresh-wrap', threshInp, el('span', 'hint', t(cat.id === 'high_medal' ? 'hint_medal' : 'hint_contrib')));
        }
        catCtrls.set(cat.id, { pinCb, durInp, colInp, dot, hexLbl, threshInp });
        return el('tr', null,
            el('td', null, el('div', 'cat-name-cell', el('span', 'cat-rank mono', `#${idx + 1}`), dot, el('span', null, t(cat.labelKey)))),
            el('td', null, pinCb),
            el('td', null, durInp),
            el('td', null, el('div', 'cat-color-wrap', colInp, hexLbl)),
            el('td', null, threshCell),
        );
    }));
    catHost.replaceChildren(
        el('div', 'cfg-section-title', t('sec_categories')),
        el('div', 'cat-table-wrap', el('table', 'cat-table',
            el('thead', null, el('tr', null,
                el('th', null, t('col_priority')), el('th', null, t('col_pin')),
                el('th', null, t('col_dur')), el('th', null, t('col_color')), el('th', null, t('col_threshold')),
            )),
            tbody,
        )),
    );
}

function syncCategoryMatrix() {
    for (const cat of GUEST_CATEGORIES) {
        const c = catCtrls.get(cat.id);
        if (!c) continue;
        c.pinCb.checked = Boolean(draft[cat.pinKey]);
        c.durInp.value = String(draft[cat.durKey]);
        c.colInp.value = draft[cat.colorKey];
        c.dot.style.background = draft[cat.colorKey];
        c.hexLbl.textContent = draft[cat.colorKey];
        if (c.threshInp && cat.thresholdKey) c.threshInp.value = String(draft[cat.thresholdKey]);
    }
}

buildCategoryMatrix();
const formApi = renderSchemaFields(formBox, SCHEMA_FIELDS, draft, {
    overrides, translate: t, onFieldChange: (k, v) => { draft[k] = v; tracker.update(k, v); },
});

async function refreshPresets() {
    try {
        const res = await D.preset.list();
        presets = Array.isArray(res?.presets) ? res.presets : [];
    } catch (_) { presets = []; }
    renderPresetOptions(presetSel, presets, curPreset);
    delPresetBtn.style.display = curPreset === 'default' ? 'none' : '';
}

async function loadPreset(name) {
    curPreset = String(name || 'default').trim().toLowerCase() || 'default';
    updateUrlPresetParam(curPreset);
    delPresetBtn.style.display = curPreset === 'default' ? 'none' : '';
    const [cfg, entryMap] = await Promise.all([
        D.config.getForPreset(curPreset),
        curPreset !== 'default' && D.config.getEntryForPreset ? D.config.getEntryForPreset(curPreset).catch(() => ({})) : Promise.resolve({}),
    ]);
    draft = normalizeConfig(cfg || {});
    overrides = new Set(Object.entries(entryMap || {}).filter(([, v]) => v?.overridden).map(([k]) => k));
    syncCategoryMatrix();
    formApi.sync(draft, overrides);
    tracker.setInitial(draft);
}

createArmedConfirmButton(clearBtn, {
    armedText: () => t('btn_clear_armed'),
    onConfirm: () => runWithAuthRetry(async () => {
        if (session.roomId <= 0) return;
        await session.clear();
        showToast(t('toast_cleared'), 'ok');
    }, authModal),
});

presetSel.addEventListener('change', () => {
    loadPreset(presetSel.value);
});
addPresetBtn.addEventListener('click', () => runWithAuthRetry(async () => {
    const raw = window.prompt('输入新预设名称 (小写字母/数字/-/_)：', '');
    if (!raw) return;
    const name = raw.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name) || name === 'default') return showToast('预设名不合法', 'danger');
    await D.preset.create({ name, label: name });
    curPreset = name;
    await refreshPresets();
    await loadPreset(curPreset);
}, authModal).catch((e) => showToast(e?.message || String(e), 'danger')));
delPresetBtn.addEventListener('click', () => runWithAuthRetry(async () => {
    if (curPreset === 'default' || !window.confirm(`删除预设 "${curPreset}"？`)) return;
    await D.preset.remove(curPreset);
    curPreset = 'default';
    await refreshPresets();
    await loadPreset('default');
}, authModal).catch((e) => showToast(e?.message || String(e), 'danger')));
copyBtn.addEventListener('click', async () => {
    const base = `${location.origin}/${encodeURIComponent(D.plugin.name)}/`;
    await copyToClipboard(D.preset.appendToUrl(base, curPreset));
    showToast('已复制链接', 'ok');
});
saveBtn.addEventListener('click', () => runWithAuthRetry(async () => {
    const next = normalizeConfig({ ...draft, ...formApi.read() });
    await D.config.setForPreset(curPreset, next);
    await loadPreset(curPreset);
    showToast('配置已保存', 'ok');
}, authModal).catch((e) => showToast(e?.message || String(e), 'danger')));
resetBtn.addEventListener('click', () => runWithAuthRetry(async () => {
    await D.config.resetForPreset(curPreset);
    await loadPreset(curPreset);
    showToast('已恢复默认配置', 'ok');
}, authModal).catch((e) => showToast(e?.message || String(e), 'danger')));
window.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveBtn.click(); }
});

await refreshPresets();
await loadPreset(curPreset);

const syncRoom = () => { roomBadge.textContent = session.roomId > 0 ? `Room #${session.roomId}` : t('room_none'); };
session.on('ready', syncRoom);
session.on('room_state', syncRoom);
await session.ready;
syncRoom();
