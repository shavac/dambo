import { FALLBACK_CONFIG, STORAGE_NS, createEmptyHubState, createTranslator, resolveLocale, roomHubKey } from './shared.js';
import { copyToClipboard, mountSchemaManagePage } from '/sdk/shared/manage-kit.js';

const { el, clamp } = Dambo.utils;
let activeRoomId = 0, activeRoomName = '';
const t = createTranslator(resolveLocale('auto'));

const FIELDS = [
    { key: 'view_mode', type: 'enum', label: '默认展示模式', options: [{ value: 'host', label: '主播端（明细核销）' }, { value: 'viewer', label: '观众端（OBS 透明目标与高价值播报）' }] },
    { key: 'currency_mode', type: 'enum', label: '收益显示单位', options: [{ value: 'cny', label: '人民币 (¥)' }, { value: 'battery', label: '电池' }] },
    { key: 'viewer_min_battery', type: 'number', widget: 'number', min: 0, max: 10000, step: 10, label: '观众端最低播报门槛 (电池)' },
    { key: 'hide_amounts', type: 'bool', label: '隐藏具体金额数字' },
    { key: 'goal_enabled', type: 'bool', label: '启用直播目标进度条' },
    { key: 'goal_type', type: 'enum', label: '目标统计类型', options: [{ value: 'guard', label: '大航海人数/月数' }, { value: 'gift_count', label: '指定礼物数量' }, { value: 'battery', label: '礼物电池价值' }] },
    { key: 'goal_title', type: 'string', label: '目标标题' },
    { key: 'goal_gift_name', type: 'string', label: '指定礼物名称（留空计全部）', placeholder: '如：小花花' },
    { key: 'goal_target', type: 'number', widget: 'number', min: 1, max: 1000000, step: 1, label: '单阶段目标值' },
    { key: 'goal_auto_next', type: 'bool', label: '达成后自动开启下一阶段' },
    { key: 'goal_next_step', type: 'number', widget: 'number', min: 0, max: 100000, step: 1, label: '下一阶段目标增量' },
    { key: 'link_scoreboard', type: 'bool', label: '目标达成联动 scoreboard 自动加分' },
    { key: 'scoreboard_bonus', type: 'number', widget: 'number', min: 1, max: 100000, step: 10, label: '联动积分榜加分值' },
    { key: 'bg_style', type: 'enum', label: '背景风格', options: [{ value: 'glass', label: '深色毛玻璃' }, { value: 'transparent', label: '透明融合' }] },
    { key: 'bg_opacity', type: 'range', min: 0, max: 1, step: 0.05, label: '背景不透明度' },
    { key: 'locale', type: 'enum', label: '界面语言', options: [{ value: 'auto', label: '跟随系统 / 浏览器' }, { value: 'zh-CN', label: '简体中文' }, { value: 'en', label: 'English' }, { value: 'ja', label: '日本語' }] },
];

const normalize = (c) => ({
    ...FALLBACK_CONFIG, ...(c || {}),
    view_mode: c?.view_mode === 'viewer' ? 'viewer' : 'host',
    currency_mode: c?.currency_mode === 'battery' ? 'battery' : 'cny',
    viewer_min_battery: Math.round(clamp(c?.viewer_min_battery, 0, 10000, 10)),
    goal_type: ['guard', 'gift_count', 'battery'].includes(c?.goal_type) ? c.goal_type : 'guard',
    goal_title: String(c?.goal_title || '本场舰长目标').slice(0, 40),
    goal_gift_name: String(c?.goal_gift_name || '').slice(0, 32),
    goal_target: Math.round(clamp(c?.goal_target, 1, 1000000, 5)),
    goal_next_step: Math.round(clamp(c?.goal_next_step, 0, 100000, 5)),
    scoreboard_bonus: Math.round(clamp(c?.scoreboard_bonus, 1, 100000, 100)),
    bg_style: c?.bg_style === 'transparent' ? 'transparent' : 'glass',
    bg_opacity: clamp(c?.bg_opacity, 0, 1, 0.86),
    locale: c?.locale || 'auto',
});

const roomBadge = el('span', 'badge mono', t('room_none'));
const syncRoom = () => { roomBadge.textContent = activeRoomId > 0 ? (activeRoomName ? `${activeRoomName} (${activeRoomId})` : `#${activeRoomId}`) : t('room_none'); };

await mountSchemaManagePage({
    title: t('manage_title'), fields: FIELDS, defaults: FALLBACK_CONFIG, normalize,
    extraActions: [
        { id: 'btn-copy-viewer', cls: 'embed-hide', label: t('btn_copy_viewer'), onClick: async ({ showToast }) => { await copyToClipboard(`${location.origin}/gift-guard-hub/?mode=viewer&safe_top=0`); showToast(t('toast_copied'), 'ok'); } },
        { id: 'btn-clear-room', cls: 'tb-btn-danger', label: t('btn_clear_room'), armedText: '再次点击确认重置', onClick: async ({ showToast }) => { await Dambo.storage.set(STORAGE_NS, roomHubKey(activeRoomId), createEmptyHubState(activeRoomId)); showToast(t('toast_cleared'), 'ok'); } },
    ],
    extraMount: async (box) => {
        box.appendChild(el('div', 'card between', el('span', 'muted', '当前监听房间'), roomBadge));
        const srv = await Dambo.system?.currentSession?.().catch(() => null);
        if (srv?.room_id > 0) { activeRoomId = Number(srv.room_id); activeRoomName = srv.room_uname || ''; syncRoom(); }
        Dambo.connect({ channel: 'feed', replaySnapshot: false }).on('room_state', (rs) => {
            activeRoomId = Math.floor(Number(rs?.room_id || 0)); activeRoomName = rs?.room_uname || ''; syncRoom();
        });
    },
});
