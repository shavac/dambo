import {
    FALLBACK_CONFIG, GUEST_CATEGORIES,
    normalizeConfig, resolveLocale, tr,
} from './shared.js';
import { mountSchemaManagePage } from '/sdk/shared/manage-kit.js';

const { el, clamp, normalizeHexColor } = Dambo.utils;
const session = Dambo.sessions.getCurrent({ showEnter: false, showLike: false });
const locale = resolveLocale('auto');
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

function buildCategoryMatrix(catHost, draft, update) {
    const tbody = el('tbody', null, GUEST_CATEGORIES.map((cat, idx) => {
        const dot = el('span', { className: 'cat-dot', style: { background: draft[cat.colorKey] } });
        const pinCb = el('input', {
            type: 'checkbox', checked: Boolean(draft[cat.pinKey]),
            onChange: () => { update(cat.pinKey, pinCb.checked); },
        });
        const durInp = el('input', {
            type: 'number', className: 'cat-num mono', min: 3, max: 180, step: 1, value: draft[cat.durKey],
            onInput: () => { const v = Math.round(clamp(durInp.value, 3, 180, cat.defaultDur)); update(cat.durKey, v); },
        });
        const hexLbl = el('span', 'mono muted-sm', draft[cat.colorKey]);
        const colInp = el('input', {
            type: 'color', className: 'cat-color', value: draft[cat.colorKey],
            onInput: () => {
                const h = normalizeHexColor(colInp.value, cat.defaultColor);
                dot.style.background = h; hexLbl.textContent = h;
                update(cat.colorKey, h);
            },
        });
        let threshCell = el('span', 'muted', '—');
        if (cat.thresholdKey) {
            const threshInp = el('input', {
                type: 'number', className: 'cat-num mono', min: cat.min, max: cat.max, step: cat.step, value: draft[cat.thresholdKey],
                onInput: () => { const v = Math.round(clamp(threshInp.value, cat.min, cat.max, FALLBACK_CONFIG[cat.thresholdKey])); update(cat.thresholdKey, v); },
            });
            threshCell = el('div', 'cat-thresh-wrap', threshInp, el('span', 'hint', t(cat.id === 'high_medal' ? 'hint_medal' : 'hint_contrib')));
        }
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

await mountSchemaManagePage({
    title: 'manage_title', fields: SCHEMA_FIELDS, normalize: normalizeConfig, translate: t,
    renderExtraFields: buildCategoryMatrix,
    extraActions: [{
        id: 'btn-clear-room', cls: 'tb-btn-danger', label: 'btn_clear_room', armedText: 'btn_clear_armed',
        onClick: async ({ showToast }) => {
            if (session.roomId <= 0) return;
            await session.clear();
            showToast(t('toast_cleared'), 'ok');
        },
    }],
    extraMount: async (box) => {
        const badge = el('span', 'badge mono', t('room_none'));
        box.appendChild(el('div', 'card between', el('span', 'muted', t('room_label')), badge));
        const syncRoom = () => { badge.textContent = session.roomId > 0 ? `Room #${session.roomId}` : t('room_none'); };
        session.on('ready', syncRoom);
        session.on('room_state', syncRoom);
        await session.ready;
        syncRoom();
    },
});
