export const STORAGE_NS = 'gift_guard_rooms';

export function roomHubKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_hub` : 'room_0_hub';
}

export const FALLBACK_CONFIG = {
    view_mode: 'host',
    hide_amounts: false,
    currency_mode: 'cny',
    viewer_min_battery: 10,
    goal_enabled: true,
    goal_type: 'guard',
    goal_title: '本场舰长目标',
    goal_gift_name: '',
    goal_target: 5,
    goal_auto_next: true,
    goal_next_step: 5,
    link_scoreboard: false,
    scoreboard_bonus: 100,
    bg_style: 'glass',
    bg_opacity: 0.86,
    locale: 'auto',
};

export const I18N = {
    'zh-CN': {
        plugin_title: '礼物与大航海中心',
        manage_title: '礼物与大航海中心 · 目标与模式管理',
        mode_host: '主播端',
        mode_viewer: '观众端',
        ws_connected: '实时连接',
        ws_reconnecting: '重连中…',
        kpi_total: '总收益',
        kpi_guard: '大航海',
        kpi_paid_gift: '付费礼物',
        kpi_free_gift: '免费礼物',
        tab_all: '全部',
        tab_guard: '大航海',
        tab_paid: '付费礼物',
        tab_free: '免费礼物',
        tab_unthanked: '待感谢',
        thanked: '已感谢',
        mark_thank: '点击核销感谢',
        free_tag: '免费',
        amount_hidden: '已隐藏',
        battery_unit: '电池',
        goal_stage: '阶段 {stage}',
        goal_reached_banner: '🎉 目标达成！{title} ({stage})',
        empty_list: '等待礼物或大航海事件进入…',
        room_none: '未连接直播间',
        btn_save: '保存配置',
        btn_reset: '恢复默认',
        btn_clear_room: '重置当前房间进度与明细',
        btn_copy_host: '复制主播端链接',
        btn_copy_viewer: '复制观众端 OBS 链接',
        toast_saved: '配置已保存并同步',
        toast_reset: '已恢复默认配置',
        toast_cleared: '已重置当前房间礼物与目标进度',
        toast_copied: '已复制链接',
    },
    en: {
        plugin_title: 'Gift & Guard Hub',
        manage_title: 'Gift & Guard Hub · Goals & Modes',
        mode_host: 'Host',
        mode_viewer: 'Viewer',
        ws_connected: 'Connected',
        ws_reconnecting: 'Reconnecting…',
        kpi_total: 'Total',
        kpi_guard: 'Guards',
        kpi_paid_gift: 'Paid Gifts',
        kpi_free_gift: 'Free Gifts',
        tab_all: 'All',
        tab_guard: 'Guards',
        tab_paid: 'Paid',
        tab_free: 'Free',
        tab_unthanked: 'Pending',
        thanked: 'Thanked',
        mark_thank: 'Click to mark thanked',
        free_tag: 'Free',
        amount_hidden: 'Hidden',
        battery_unit: 'bat',
        goal_stage: 'Stage {stage}',
        goal_reached_banner: '🎉 Goal Reached! {title} ({stage})',
        empty_list: 'Waiting for gifts or guards…',
        room_none: 'No Room Connected',
        btn_save: 'Save Config',
        btn_reset: 'Reset Default',
        btn_clear_room: 'Reset Current Room Data',
        btn_copy_host: 'Copy Host URL',
        btn_copy_viewer: 'Copy Viewer OBS URL',
        toast_saved: 'Settings saved',
        toast_reset: 'Reset to defaults',
        toast_cleared: 'Reset current room data & goal',
        toast_copied: 'Copied URL',
    },
    ja: {
        plugin_title: 'ギフト＆大航海ハブ',
        manage_title: 'ギフト＆大航海ハブ · 目標＆モード管理',
        mode_host: '配信者',
        mode_viewer: '視聴者',
        ws_connected: '接続中',
        ws_reconnecting: '再接続中…',
        kpi_total: '合計',
        kpi_guard: '大航海',
        kpi_paid_gift: '有料ギフト',
        kpi_free_gift: '無料ギフト',
        tab_all: 'すべて',
        tab_guard: '大航海',
        tab_paid: '有料',
        tab_free: '無料',
        tab_unthanked: '未感謝',
        thanked: '感謝済',
        mark_thank: 'クリックで感謝済に',
        free_tag: '無料',
        amount_hidden: '非表示',
        battery_unit: '電池',
        goal_stage: 'ステージ {stage}',
        goal_reached_banner: '🎉 目標達成！{title} ({stage})',
        empty_list: 'ギフト・大航海イベントを待機中…',
        room_none: 'ルーム未接続',
        btn_save: '設定を保存',
        btn_reset: '初期化',
        btn_clear_room: '現在ルームのデータをリセット',
        btn_copy_host: '配信者用URLをコピー',
        btn_copy_viewer: '視聴者OBS用URLをコピー',
        toast_saved: '設定を保存しました',
        toast_reset: 'デフォルトに戻しました',
        toast_cleared: '現在ルームのデータをリセットしました',
        toast_copied: 'URLをコピーしました',
    },
};

export function resolveLocale(cfgLocale) {
    const norm = (val) => {
        const s = String(val || '').trim().toLowerCase();
        if (!s || s === 'auto') return '';
        if (s.startsWith('ja')) return 'ja';
        if (s.startsWith('en')) return 'en';
        if (s.startsWith('zh')) return 'zh-CN';
        return '';
    };
    try {
        const q = new URLSearchParams(window.location.search || '').get('locale');
        if (norm(q)) return norm(q);
    } catch (_) {}
    if (norm(cfgLocale)) return norm(cfgLocale);
    try {
        const host = document.documentElement?.dataset?.damboLocale;
        if (norm(host)) return norm(host);
    } catch (_) {}
    return norm(typeof navigator !== 'undefined' ? navigator.language : '') || 'zh-CN';
}

export function createTranslator(locale) {
    const dict = I18N[locale] || I18N['zh-CN'];
    return (key, vars) => {
        let text = dict[key] !== undefined ? dict[key] : (I18N['zh-CN'][key] || key);
        if (vars && typeof vars === 'object') {
            for (const [k, v] of Object.entries(vars)) {
                text = text.replaceAll(`{${k}}`, String(v));
            }
        }
        return text;
    };
}

export function formatMoney(priceSeeds, cfg, t) {
    if (cfg?.hide_amounts) return t('amount_hidden');
    const seeds = Number(priceSeeds || 0);
    if (!Number.isFinite(seeds) || seeds <= 0) return t('free_tag');
    if (cfg?.currency_mode === 'battery') {
        return `${Math.round(seeds / 100).toLocaleString()} ${t('battery_unit')}`;
    }
    const cny = seeds / 1000;
    return `¥${Number.isInteger(cny) ? cny.toLocaleString() : Number(cny.toFixed(2)).toLocaleString()}`;
}

export function formatClockTime(ts) {
    const d = new Date(Number(ts || Date.now()));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function createEmptyHubState(roomId = 0) {
    return {
        room_id: Math.floor(Number(roomId || 0)),
        updated_at: Date.now(),
        kpi: { total_seeds: 0, guard_count: 0, paid_gift_count: 0, free_gift_count: 0 },
        items: [],
        thanked_ids: [],
        goal: { stage: 1, current: 0, reached_count: 0, last_reached_at: 0 },
    };
}

export function normalizeHubState(raw, roomId = 0) {
    const base = createEmptyHubState(roomId);
    if (!raw || typeof raw !== 'object') return base;
    return {
        ...base,
        ...raw,
        room_id: Math.floor(Number(roomId || raw.room_id || 0)),
        kpi: { ...base.kpi, ...(raw.kpi && typeof raw.kpi === 'object' ? raw.kpi : {}) },
        items: Array.isArray(raw.items) ? raw.items : [],
        thanked_ids: Array.isArray(raw.thanked_ids) ? raw.thanked_ids : [],
        goal: { ...base.goal, ...(raw.goal && typeof raw.goal === 'object' ? raw.goal : {}) },
    };
}

export function computeEffectiveGoalTarget(cfg, stage = 1) {
    const base = Math.max(1, Math.floor(Number(cfg?.goal_target || 5)));
    const step = Math.max(0, Math.floor(Number(cfg?.goal_next_step ?? 0)));
    const st = Math.max(1, Math.floor(Number(stage || 1)));
    return base + (st - 1) * step;
}

export function ingestGiftGuardEvent(hub, item, cfg) {
    if (!hub || !item || !item.kind) return { changed: false, reached: [] };
    const kind = String(item.kind).trim().toLowerCase();
    if (kind !== 'gift' && kind !== 'guard') return { changed: false, reached: [] };

    const ts = Number(item.timestamp || Date.now());
    const uid = Math.floor(Number(item.uid || 0));
    const uname = String(item.uname || (uid > 0 ? `UID ${uid}` : '匿名')).trim();
    const face = String(item.face || '');
    const price = Math.max(0, Number(item.price || 0));
    const evId = `gg_${ts}_${Math.random().toString(36).slice(2, 7)}`;

    let goalDelta = 0;
    if (kind === 'guard') {
        const gInfo = typeof Dambo !== 'undefined' && Dambo.utils?.formatGuard
            ? Dambo.utils.formatGuard(item)
            : { guardLevel: Number(item.guard_level || 3), guardName: '舰长', num: Number(item.num || 1), actionText: '开通了' };
        const num = Math.max(1, Math.floor(Number(gInfo.num || item.num || 1)));
        const guardLevel = Number(gInfo.guardLevel || item.guard_level || 3);
        hub.kpi.guard_count += num;
        hub.kpi.total_seeds += price;
        hub.items.unshift({
            id: evId,
            type: 'guard',
            uid,
            uname,
            face,
            guard_level: guardLevel,
            guard_name: gInfo.guardName || '大航海',
            action: gInfo.actionText || '开通了',
            count: num,
            price,
            ts,
        });
        if (cfg?.goal_enabled !== false) {
            if (cfg?.goal_type === 'guard') goalDelta = num;
            else if (cfg?.goal_type === 'battery') goalDelta = Math.round(price / 100);
        }
    } else {
        const count = Math.max(1, Math.floor(Number(item.num || item.count || 1)));
        const giftName = String(item.gift_name || item.content || '礼物').trim();
        if (price > 0) hub.kpi.paid_gift_count += count;
        else hub.kpi.free_gift_count += count;
        hub.kpi.total_seeds += price;
        hub.items.unshift({
            id: evId,
            type: price > 0 ? 'paid_gift' : 'free_gift',
            uid,
            uname,
            face,
            gift_name: giftName,
            count,
            price,
            ts,
        });
        if (cfg?.goal_enabled !== false) {
            if (cfg?.goal_type === 'battery') {
                goalDelta = Math.round(price / 100);
            } else if (cfg?.goal_type === 'gift_count') {
                const want = String(cfg?.goal_gift_name || '').trim();
                if (!want || giftName.includes(want)) goalDelta = count;
            }
        }
    }

    if (hub.items.length > 400) hub.items.length = 400;
    hub.updated_at = ts;

    const reached = [];
    if (cfg?.goal_enabled !== false && goalDelta > 0) {
        const prevStageTarget = computeEffectiveGoalTarget(cfg, hub.goal.stage);
        const wasBelow = hub.goal.current < prevStageTarget;
        hub.goal.current += goalDelta;

        while (true) {
            const target = computeEffectiveGoalTarget(cfg, hub.goal.stage);
            if (hub.goal.current < target) break;
            if (!cfg?.goal_auto_next && !wasBelow) break;
            hub.goal.reached_count += 1;
            hub.goal.last_reached_at = ts;
            reached.push({
                room_id: hub.room_id,
                goal_type: String(cfg?.goal_type || 'guard'),
                goal_title: String(cfg?.goal_title || ''),
                stage: hub.goal.stage,
                current: hub.goal.current,
                target,
                trigger_uid: uid,
                trigger_uname: uname,
                trigger_face: face,
                reached_at: ts,
            });
            if (cfg?.goal_auto_next) {
                hub.goal.current -= target;
                hub.goal.stage += 1;
            } else {
                break;
            }
        }
    }

    return { changed: true, reached };
}
