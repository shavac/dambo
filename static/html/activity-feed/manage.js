import { FALLBACK_CONFIG, STORAGE_NS, createEmptyRoomActivity, createTranslator, resolveLocale, roomStateKey, roomVeteransKey } from './shared.js';
import { mountSchemaManagePage } from '/sdk/shared/manage-kit.js';

const { el, clamp } = Dambo.utils;
let activeRoomId = 0, activeRoomName = '';
const t = createTranslator(resolveLocale('auto'));

const FIELDS = [
    { key: 'show_enter', type: 'bool', label: '显示进房动态' },
    { key: 'show_like', type: 'bool', label: '显示点赞动态' },
    { key: 'show_follow', type: 'bool', label: '显示关注动态' },
    { key: 'show_share', type: 'bool', label: '显示分享动态' },
    { key: 'show_medal_upgrade', type: 'bool', label: '显示本房灯牌升级提示' },
    { key: 'merge_window_ms', type: 'number', widget: 'number', min: 0, max: 15000, step: 500, label: '高频点赞/进房合并窗口 (ms)' },
    { key: 'vip_medal_min_level', type: 'number', widget: 'number', min: 1, max: 60, step: 1, label: '老粉回归本房灯牌等级阈值' },
    { key: 'max_items', type: 'number', widget: 'number', min: 20, max: 500, step: 10, label: '最大保留条数' },
    { key: 'bg_style', type: 'enum', label: '背景风格', options: [{ value: 'glass', label: '深色毛玻璃' }, { value: 'transparent', label: '透明融合' }] },
    { key: 'bg_opacity', type: 'range', min: 0, max: 1, step: 0.05, label: '背景不透明度' },
    { key: 'locale', type: 'enum', label: '界面语言', options: [{ value: 'auto', label: '跟随系统 / 浏览器' }, { value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }] },
];

const normalize = (c) => ({
    ...FALLBACK_CONFIG, ...(c || {}),
    merge_window_ms: Math.round(clamp(c?.merge_window_ms, 0, 15000, 4000)),
    vip_medal_min_level: Math.round(clamp(c?.vip_medal_min_level, 1, 60, 10)),
    max_items: Math.round(clamp(c?.max_items, 20, 500, 120)),
    bg_style: c?.bg_style === 'transparent' ? 'transparent' : 'glass',
    bg_opacity: clamp(c?.bg_opacity, 0, 1, 0.86),
    locale: c?.locale || 'auto',
});

const roomBadge = el('span', 'badge mono', t('room_none'));
const syncRoom = () => { roomBadge.textContent = activeRoomId > 0 ? (activeRoomName ? `${activeRoomName} (${activeRoomId})` : `#${activeRoomId}`) : t('room_none'); };

await mountSchemaManagePage({
    title: t('manage_title'), fields: FIELDS, defaults: FALLBACK_CONFIG, normalize,
    extraActions: [{
        id: 'btn-clear-room', cls: 'tb-btn-danger', label: t('btn_clear_room'), armedText: '再次点击确认清空',
        onClick: async ({ showToast }) => {
            const key = roomStateKey(activeRoomId);
            const prev = await Dambo.storage.get(STORAGE_NS, key).catch(() => null);
            if (activeRoomId > 0 && Array.isArray(prev?.items)) {
                const vKey = roomVeteransKey(activeRoomId);
                const prevV = await Dambo.storage.get(STORAGE_NS, vKey).catch(() => ({}));
                const nextV = prevV && typeof prevV === 'object' ? { ...prevV } : {};
                for (const it of prev.items) if (it?.uid > 0) nextV[String(it.uid)] = Math.max(Number(nextV[String(it.uid)] || 0), Number(it.ts || Date.now()));
                await Dambo.storage.set(STORAGE_NS, vKey, nextV);
            }
            await Dambo.storage.set(STORAGE_NS, key, createEmptyRoomActivity(activeRoomId));
            showToast(t('toast_cleared'), 'ok');
        },
    }],
    extraMount: async (box) => {
        box.appendChild(el('div', 'card between', el('span', 'muted', '当前监听房间'), roomBadge));
        const srv = await Dambo.system?.currentSession?.().catch(() => null);
        if (srv?.room_id > 0) { activeRoomId = Number(srv.room_id); activeRoomName = srv.room_uname || ''; syncRoom(); }
        Dambo.connect({ channel: 'feed', replaySnapshot: false }).on('room_state', (rs) => {
            activeRoomId = Math.floor(Number(rs?.room_id || 0)); activeRoomName = rs?.room_uname || ''; syncRoom();
        });
    },
});
