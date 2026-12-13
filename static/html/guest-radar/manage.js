import { FALLBACK_CONFIG, STORAGE_NS, createBlankRoomState, normalizeConfig, resolveLocale, roomStateKey, tr } from './shared.js';
import { mountSchemaManagePage } from '/sdk/shared/manage-kit.js';

const { el } = Dambo.utils;
let currentRoomId = 0;
const locale = resolveLocale('auto');
const t = (k) => tr(locale, k);

const FIELDS = [
    { key: 'pin_guard', type: 'bool', group: 'sec_rules', label: 'rule_guard' },
    { key: 'pin_admin', type: 'bool', group: 'sec_rules', label: 'rule_admin' },
    { key: 'pin_high_medal', type: 'bool', group: 'sec_rules', label: 'rule_high_medal' },
    { key: 'medal_level_min', type: 'number', widget: 'number', min: 1, max: 60, group: 'sec_rules', label: 'lbl_medal_min' },
    { key: 'pin_returning', type: 'bool', group: 'sec_rules', label: 'rule_returning' },
    { key: 'pin_relation_tail', type: 'bool', group: 'sec_rules', label: 'rule_relation_tail' },
    { key: 'pin_high_value', type: 'bool', group: 'sec_rules', label: 'rule_high_value' },
    { key: 'contribution_threshold', type: 'number', widget: 'number', min: 10, max: 100000, group: 'sec_rules', label: 'lbl_contrib_min' },
    { key: 'alert_duration_secs', type: 'number', widget: 'number', min: 3, max: 120, group: 'sec_alert', label: 'lbl_alert_duration' },
    { key: 'max_pinned_alerts', type: 'number', widget: 'number', min: 1, max: 12, group: 'sec_alert', label: 'lbl_max_pinned' },
    { key: 'dismiss_on_chat', type: 'bool', group: 'sec_alert', label: 'lbl_dismiss_on_chat' },
    { key: 'reduce_motion', type: 'bool', group: 'sec_alert', label: 'lbl_reduce_motion' },
    { key: 'cooldown_secs', type: 'number', widget: 'number', min: 0, max: 3600, group: 'sec_alert', label: 'lbl_cooldown' },
    { key: 'max_history', type: 'number', widget: 'number', min: 30, max: 1000, group: 'sec_alert', label: 'lbl_max_history' },
    { key: 'show_chart', type: 'bool', group: 'sec_chart', label: 'lbl_show_chart' },
    { key: 'default_chart_window', type: 'enum', group: 'sec_chart', label: 'lbl_default_win', options: ['5m', '10m', '1h', 'session', 'custom'] },
    { key: 'enabled_chart_windows', type: 'string', group: 'sec_chart', label: 'lbl_enabled_wins' },
    { key: 'custom_chart_minutes', type: 'number', widget: 'number', min: 1, max: 720, group: 'sec_chart', label: 'lbl_custom_mins' },
    { key: 'chart_cycle_secs', type: 'number', widget: 'number', min: 0, max: 120, group: 'sec_chart', label: 'lbl_cycle_secs' },
    { key: 'bg_opacity', type: 'range', min: 0, max: 1, step: 0.02, group: 'sec_appearance', label: 'lbl_bg_opacity' },
    { key: 'locale', type: 'enum', group: 'sec_appearance', label: 'lbl_locale', options: [{ value: 'auto', label: 'Auto' }, { value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }] },
];

const roomBadge = el('span', 'badge mono', t('room_none'));
const syncRoom = (id) => { currentRoomId = Math.floor(Number(id || 0)); roomBadge.textContent = currentRoomId > 0 ? `Room #${currentRoomId}` : t('room_none'); };

await mountSchemaManagePage({
    title: t('manage_title'), fields: FIELDS, defaults: FALLBACK_CONFIG, normalize: normalizeConfig, translate: t,
    extraActions: [{
        id: 'btn-clear-room', cls: 'tb-btn-danger', label: 'btn_clear_room', armedText: '再次点击确认清空',
        onClick: async ({ showToast }) => {
            if (currentRoomId <= 0) return;
            await Dambo.storage.set(STORAGE_NS, roomStateKey(currentRoomId), createBlankRoomState(currentRoomId));
            showToast(t('toast_cleared'), 'ok');
        },
    }],
    extraMount: async (box) => {
        box.appendChild(el('div', 'card between', el('span', 'muted', '当前监听房间'), roomBadge));
        const srv = await Dambo.system?.currentSession?.().catch(() => null);
        if (srv?.room_id) syncRoom(srv.room_id);
        const client = Dambo.connect({ channel: 'feed', showLike: false, replaySnapshot: false });
        client.on('snapshot', (s) => syncRoom(s?.room_id));
        client.on('room_state', (rs) => syncRoom(rs?.room_id));
    },
});
