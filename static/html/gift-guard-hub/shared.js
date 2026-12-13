export const STORAGE_NS = 'gift_guard_rooms';
export const roomHubKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}_hub`;

export const FALLBACK_CONFIG = {
    view_mode: 'host', hide_amounts: false, currency_mode: 'cny', viewer_min_battery: 10,
    goal_enabled: true, goal_type: 'guard', goal_title: '本场舰长目标', goal_gift_name: '',
    goal_target: 5, goal_auto_next: true, goal_next_step: 5, link_scoreboard: false, scoreboard_bonus: 100,
    bg_style: 'glass', bg_opacity: 0.1, locale: 'auto',
};

const I18N_ROWS = {
    plugin_title: ['礼物与大航海中心', 'Gift & Guard Hub', 'ギフト＆大航海ハブ'],
    manage_title: ['礼物与大航海中心 · 目标与模式管理', 'Gift & Guard Hub · Goals & Modes', 'ギフト＆大航海ハブ · 目標＆モード管理'],
    mode_host: ['主播端', 'Host', '配信者'], mode_viewer: ['观众端', 'Viewer', '視聴者'],
    ws_connected: ['实时连接', 'Connected', '接続中'], ws_reconnecting: ['重连中…', 'Reconnecting…', '再接続中…'],
    kpi_total: ['总收益', 'Total', '合計'], kpi_guard: ['大航海', 'Guards', '大航海'],
    kpi_paid_gift: ['付费礼物', 'Paid Gifts', '有料ギフト'], kpi_free_gift: ['免费礼物', 'Free Gifts', '無料ギフト'],
    tab_all: ['全部', 'All', 'すべて'], tab_guard: ['大航海', 'Guards', '大航海'],
    tab_paid: ['付费礼物', 'Paid', '有料'], tab_free: ['免费礼物', 'Free', '無料'], tab_unthanked: ['待感谢', 'Pending', '未感謝'],
    thanked: ['已感谢', 'Thanked', '感謝済'], mark_thank: ['点击核销感谢', 'Click to mark thanked', 'クリックで感謝済に'],
    free_tag: ['免费', 'Free', '無料'], amount_hidden: ['已隐藏', 'Hidden', '非表示'], battery_unit: ['电池', 'bat', '電池'],
    goal_stage: ['阶段 {stage}', 'Stage {stage}', 'ステージ {stage}'],
    goal_reached_banner: ['🎉 目标达成！{title} ({stage})', '🎉 Goal Reached! {title} ({stage})', '🎉 目標達成！{title} ({stage})'],
    empty_list: ['等待礼物或大航海事件进入…', 'Waiting for gifts or guards…', 'ギフト・大航海イベントを待機中…'],
    room_none: ['未连接直播间', 'No Room Connected', 'ルーム未接続'],
    btn_clear_room: ['重置当前房间进度与明细', 'Reset Current Room Data', '現在ルームのデータをリセット'],
    btn_copy_viewer: ['复制观众端浏览器源', 'Copy Viewer OBS URL', '視聴者OBS用URLをコピー'],
    toast_cleared: ['已重置当前房间礼物与目标进度', 'Reset current room data & goal', '現在ルームのデータをリセットしました'],
    toast_copied: ['已复制链接', 'Copied URL', 'URLをコピーしました'],
};
export const I18N = { 'zh-CN': {}, en: {}, ja: {} };
for (const [k, [zh, en, ja]] of Object.entries(I18N_ROWS)) { I18N['zh-CN'][k] = zh; I18N.en[k] = en; I18N.ja[k] = ja; }

export const resolveLocale = (cfgLocale) => Dambo.utils.resolveLocale(Dambo.utils.getQueryParam('locale') || cfgLocale);
export const createTranslator = (locale) => {
    const dict = I18N[locale] || I18N['zh-CN'];
    return (key, vars) => {
        let text = dict[key] ?? I18N['zh-CN'][key] ?? key;
        if (vars && typeof vars === 'object') for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v));
        return text;
    };
};

export function formatMoney(priceSeeds, cfg, t) {
    if (cfg?.hide_amounts) return t('amount_hidden');
    const seeds = Number(priceSeeds || 0);
    if (!Number.isFinite(seeds) || seeds <= 0) return t('free_tag');
    if (cfg?.currency_mode === 'battery') return `${Math.round(seeds / 100).toLocaleString()} ${t('battery_unit')}`;
    const cny = seeds / 1000;
    return `¥${Number.isInteger(cny) ? cny.toLocaleString() : Number(cny.toFixed(2)).toLocaleString()}`;
}

export const createEmptyHubState = (roomId = 0) => ({
    room_id: Math.floor(Number(roomId || 0)), updated_at: Date.now(),
    kpi: { total_seeds: 0, guard_count: 0, paid_gift_count: 0, free_gift_count: 0 },
    items: [], thanked_ids: [], goal: { stage: 1, current: 0, reached_count: 0, last_reached_at: 0 },
});

export function normalizeHubState(raw, roomId = 0) {
    const base = createEmptyHubState(roomId);
    if (!raw || typeof raw !== 'object') return base;
    return {
        ...base, ...raw, room_id: Math.floor(Number(roomId || raw.room_id || 0)),
        kpi: { ...base.kpi, ...(raw.kpi && typeof raw.kpi === 'object' ? raw.kpi : {}) },
        items: Array.isArray(raw.items) ? raw.items : [],
        thanked_ids: Array.isArray(raw.thanked_ids) ? raw.thanked_ids.slice(-1000) : [],
        goal: { ...base.goal, ...(raw.goal && typeof raw.goal === 'object' ? raw.goal : {}) },
    };
}

export const computeEffectiveGoalTarget = (cfg, stage = 1) =>
    Math.max(1, Math.floor(Number(cfg?.goal_target || 5))) + (Math.max(1, Math.floor(Number(stage || 1))) - 1) * Math.max(0, Math.floor(Number(cfg?.goal_next_step ?? 0)));

export function ingestGiftGuardEvent(hub, item, cfg) {
    if (!hub || !item?.kind) return { changed: false, reached: [] };
    const kind = String(item.kind).trim().toLowerCase();
    if (kind !== 'gift' && kind !== 'guard') return { changed: false, reached: [] };
    const ts = Number(item.timestamp || Date.now()), uid = Math.floor(Number(item.uid || 0));
    const uname = String(item.uname || (uid > 0 ? `UID ${uid}` : '匿名')).trim(), face = String(item.face || '');
    const price = Math.max(0, Number(item.price || 0)), evId = `gg_${ts}_${Math.random().toString(36).slice(2, 7)}`;
    let goalDelta = 0;

    if (kind === 'guard') {
        const g = Dambo.utils?.formatGuard ? Dambo.utils.formatGuard(item) : { guardLevel: Number(item.guard_level || 3), guardName: '舰长', num: Number(item.num || 1), actionText: '开通了' };
        const count = Math.max(1, Math.floor(Number(g.num || item.num || 1)));
        hub.kpi.guard_count += count; hub.kpi.total_seeds += price;
        hub.items.unshift({ id: evId, type: 'guard', uid, uname, face, guard_level: Number(g.guardLevel || item.guard_level || 3), guard_name: g.guardName || '大航海', action: g.actionText || '开通了', count, price, ts });
        if (cfg?.goal_enabled !== false) goalDelta = cfg?.goal_type === 'guard' ? count : cfg?.goal_type === 'battery' ? Math.round(price / 100) : 0;
    } else {
        const count = Math.max(1, Math.floor(Number(item.num || item.count || 1)));
        const gift_name = String(item.gift_name || item.content || '礼物').trim();
        hub.kpi[price > 0 ? 'paid_gift_count' : 'free_gift_count'] += count; hub.kpi.total_seeds += price;
        hub.items.unshift({ id: evId, type: price > 0 ? 'paid_gift' : 'free_gift', uid, uname, face, gift_name, count, price, ts });
        if (cfg?.goal_enabled !== false) {
            if (cfg?.goal_type === 'battery') goalDelta = Math.round(price / 100);
            else if (cfg?.goal_type === 'gift_count') { const w = String(cfg?.goal_gift_name || '').trim(); if (!w || gift_name.includes(w)) goalDelta = count; }
        }
    }

    if (hub.items.length > 400) hub.items.length = 400;
    hub.updated_at = ts;
    const reached = [];
    if (cfg?.goal_enabled !== false && goalDelta > 0) {
        const wasBelow = hub.goal.current < computeEffectiveGoalTarget(cfg, hub.goal.stage);
        hub.goal.current += goalDelta;
        while (true) {
            const target = computeEffectiveGoalTarget(cfg, hub.goal.stage);
            if (hub.goal.current < target || (!cfg?.goal_auto_next && !wasBelow)) break;
            hub.goal.reached_count += 1; hub.goal.last_reached_at = ts;
            reached.push({ room_id: hub.room_id, goal_type: String(cfg?.goal_type || 'guard'), goal_title: String(cfg?.goal_title || ''), stage: hub.goal.stage, current: hub.goal.current, target, trigger_uid: uid, trigger_uname: uname, trigger_face: face, reached_at: ts });
            if (cfg?.goal_auto_next) { hub.goal.current -= target; hub.goal.stage += 1; } else break;
        }
    }
    return { changed: true, reached };
}
