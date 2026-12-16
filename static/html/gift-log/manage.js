import {
    FALLBACK_CONFIG, SESSION_SIGNAL_NS, clearCurrentSession, createTranslator,
    fetchCurrentSession, resolveLocale, roomSignalKey, startNewSession,
} from './shared.js';
import { mountSchemaManagePage } from '/sdk/shared/manage-kit.js';

const { el, clamp } = Dambo.utils;
const t = createTranslator(resolveLocale('auto'));

let activeRoomId = 0;
let activeRoomName = '';
let activeSessionId = 0;

const FIELDS = [
    { key: 'min_price_cny', type: 'number', widget: 'number', min: 0, max: 100000, step: 0.1, label: t('field_min_price') },
    { key: 'show_free_gift', type: 'bool', label: t('field_show_free') },
    { key: 'bg_opacity', type: 'range', min: 0, max: 1, step: 0.05, label: t('field_bg_opacity') },
    {
        key: 'locale',
        type: 'enum',
        label: t('field_locale'),
        options: [
            { value: 'auto', label: '跟随系统 / 浏览器' },
            { value: 'zh-CN', label: '简体中文' },
            { value: 'en', label: 'English' },
            { value: 'ja', label: '日本語' },
        ],
    },
];

const normalize = (c) => ({
    ...FALLBACK_CONFIG,
    ...(c || {}),
    min_price_cny: Math.round(clamp(c?.min_price_cny, 0, 100000, 0) * 100) / 100,
    show_free_gift: Boolean(c?.show_free_gift),
    bg_opacity: clamp(c?.bg_opacity, 0, 1, 0.3),
    locale: c?.locale || 'auto',
});

const roomBadge = el('span', 'badge mono', t('room_none'));
const sessionBadge = el('span', 'badge mono', '-');

function renderSessionMeta() {
    roomBadge.textContent = activeRoomId > 0
        ? (activeRoomName ? `${activeRoomName} (${activeRoomId})` : `#${activeRoomId}`)
        : t('room_none');
    sessionBadge.textContent = activeSessionId > 0 ? `#${activeSessionId}` : '-';
}

async function refreshSessionMeta() {
    if (activeRoomId <= 0) {
        activeSessionId = 0;
        renderSessionMeta();
        return;
    }
    const info = await fetchCurrentSession(activeRoomId).catch(() => null);
    activeSessionId = Number(info?.session_id || 0);
    renderSessionMeta();
}

async function notifySessionChange(action, sessionId) {
    if (activeRoomId <= 0) return;
    await Dambo.storage.set(SESSION_SIGNAL_NS, roomSignalKey(activeRoomId), {
        action,
        session_id: Number(sessionId || 0),
        ts: Date.now(),
    }).catch(() => {});
}

await mountSchemaManagePage({
    title: t('manage_title'),
    fields: FIELDS,
    defaults: FALLBACK_CONFIG,
    normalize,
    extraActions: [
        {
            id: 'btn-new-session',
            label: t('btn_new_session'),
            onClick: async ({ showToast }) => {
                if (activeRoomId <= 0) {
                    showToast(t('toast_no_room'), 'err');
                    return;
                }
                try {
                    const info = await startNewSession(activeRoomId);
                    activeSessionId = Number(info?.session_id || 0);
                    renderSessionMeta();
                    await notifySessionChange('new', activeSessionId);
                    showToast(t('toast_new_session'), 'ok');
                } catch (e) {
                    showToast(t('toast_err', { msg: e.message }), 'err');
                }
            },
        },
        {
            id: 'btn-clear-session',
            cls: 'tb-btn-danger',
            label: t('btn_clear_session'),
            armedText: t('btn_clear_armed'),
            onClick: async ({ showToast }) => {
                if (activeRoomId <= 0) {
                    showToast(t('toast_no_room'), 'err');
                    return;
                }
                try {
                    const info = await clearCurrentSession(activeRoomId);
                    activeSessionId = Number(info?.session_id || activeSessionId);
                    renderSessionMeta();
                    await notifySessionChange('clear', activeSessionId);
                    showToast(t('toast_cleared'), 'ok');
                } catch (e) {
                    showToast(t('toast_err', { msg: e.message }), 'err');
                }
            },
        },
    ],
    extraMount: async (box) => {
        box.appendChild(el('div', 'card session-card',
            el('div', 'session-row', el('span', 'muted', '当前监听房间'), roomBadge),
            el('div', 'session-row', el('span', 'muted', t('session_label')), sessionBadge),
        ));
        const srv = await Dambo.system?.currentSession?.().catch(() => null);
        if (srv?.room_id > 0) {
            activeRoomId = Math.floor(Number(srv.room_id));
            activeRoomName = srv.room_uname || '';
            await refreshSessionMeta();
        }
        Dambo.connect({ channel: 'feed', replaySnapshot: false }).on('room_state', async (rs) => {
            const nextId = Math.floor(Number(rs?.room_id || 0));
            activeRoomName = rs?.room_uname || '';
            if (nextId !== activeRoomId) {
                activeRoomId = nextId;
                await refreshSessionMeta();
            } else {
                renderSessionMeta();
            }
        });
    },
});
