export const STORAGE_NS = 'activity_rooms';

export function roomStateKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_state` : 'room_0_state';
}

export function roomVeteransKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_veterans` : 'room_0_veterans';
}

export const FALLBACK_CONFIG = {
    show_enter: true,
    show_like: true,
    show_follow: true,
    show_share: true,
    show_medal_upgrade: true,
    merge_window_ms: 4000,
    vip_medal_min_level: 10,
    max_items: 120,
    bg_style: 'glass',
    bg_opacity: 0.86,
    locale: 'auto',
};

export const I18N = {
    'zh-CN': {
        plugin_title: '直播间动态流',
        manage_title: '直播间动态流 · 配置与房间管理',
        ws_connected: '实时连接',
        ws_reconnecting: '重连中…',
        kpi_enter: '进房',
        kpi_like: '点赞',
        kpi_follow: '关注',
        kpi_share: '分享',
        kpi_vip: '老粉',
        filter_all: '全部',
        filter_vip: '老粉回归',
        filter_follow: '关注',
        filter_like: '点赞',
        filter_enter: '进房',
        filter_share: '分享',
        type_enter: '进房',
        type_guard_enter: '在舰进房',
        type_like: '点赞',
        type_follow: '关注',
        type_share: '分享',
        type_medal_up: '灯牌升级',
        badge_guard_1: '总督',
        badge_guard_2: '提督',
        badge_guard_3: '舰长',
        badge_vip: '老粉回归',
        empty_feed: '等待直播间互动动态…',
        merged_enter_text: '等 {count} 人进入了直播间',
        like_text: '为主播点赞了',
        medal_up_text: '粉丝灯牌「{name}」升至 Lv.{level}',
        medal_light_text: '点亮了本房灯牌「{name}」Lv.{level}',
        room_none: '未连接直播间',
        btn_save: '保存配置',
        btn_reset: '恢复默认',
        btn_clear_room: '清空当前房间动态',
        btn_copy_url: '复制动态流链接',
        btn_copy_nosafe: '复制纯净链接 (?safe_top=0)',
        toast_saved: '配置已保存并同步',
        toast_reset: '已恢复默认配置',
        toast_cleared: '已清空当前房间动态并记录老粉名单',
        toast_copied: '已复制链接',
    },
    en: {
        plugin_title: 'Activity Feed',
        manage_title: 'Activity Feed · Settings',
        ws_connected: 'Connected',
        ws_reconnecting: 'Reconnecting…',
        kpi_enter: 'Enters',
        kpi_like: 'Likes',
        kpi_follow: 'Follows',
        kpi_share: 'Shares',
        kpi_vip: 'VIPs',
        filter_all: 'All',
        filter_vip: 'VIP Back',
        filter_follow: 'Follow',
        filter_like: 'Like',
        filter_enter: 'Enter',
        filter_share: 'Share',
        type_enter: 'Enter',
        type_guard_enter: 'Guard',
        type_like: 'Like',
        type_follow: 'Follow',
        type_share: 'Share',
        type_medal_up: 'Medal Up',
        badge_guard_1: 'Governor',
        badge_guard_2: 'Admiral',
        badge_guard_3: 'Captain',
        badge_vip: 'VIP Back',
        empty_feed: 'Waiting for room activity…',
        merged_enter_text: 'and {count} viewers entered the room',
        like_text: 'liked the stream',
        medal_up_text: 'leveled up medal "{name}" to Lv.{level}',
        medal_light_text: 'lit up room medal "{name}" Lv.{level}',
        room_none: 'No Room Connected',
        btn_save: 'Save Config',
        btn_reset: 'Reset Default',
        btn_clear_room: 'Clear Current Room Feed',
        btn_copy_url: 'Copy Feed URL',
        btn_copy_nosafe: 'Copy Clean URL (?safe_top=0)',
        toast_saved: 'Settings saved',
        toast_reset: 'Reset to defaults',
        toast_cleared: 'Cleared current room feed',
        toast_copied: 'Copied URL',
    },
    ja: {
        plugin_title: 'アクティビティ',
        manage_title: 'アクティビティ · 設定',
        ws_connected: '接続中',
        ws_reconnecting: '再接続中…',
        kpi_enter: '入室',
        kpi_like: 'いいね',
        kpi_follow: 'フォロー',
        kpi_share: 'シェア',
        kpi_vip: '常連',
        filter_all: 'すべて',
        filter_vip: '常連復帰',
        filter_follow: 'フォロー',
        filter_like: 'いいね',
        filter_enter: '入室',
        filter_share: 'シェア',
        type_enter: '入室',
        type_guard_enter: '艦長入室',
        type_like: 'いいね',
        type_follow: 'フォロー',
        type_share: 'シェア',
        type_medal_up: 'バッジ昇格',
        badge_guard_1: '総督',
        badge_guard_2: '提督',
        badge_guard_3: '艦長',
        badge_vip: '常連復帰',
        empty_feed: '配信アクティビティを待機中…',
        merged_enter_text: 'ほか {count} 名が入室しました',
        like_text: 'いいねしました',
        medal_up_text: 'バッジ「{name}」が Lv.{level} に上がりました',
        medal_light_text: 'ルームバッジ「{name}」Lv.{level} を点灯しました',
        room_none: 'ルーム未接続',
        btn_save: '設定を保存',
        btn_reset: '初期化',
        btn_clear_room: '現在ルームの履歴をクリア',
        btn_copy_url: 'URLをコピー',
        btn_copy_nosafe: '余白なしURL (?safe_top=0)',
        toast_saved: '設定を保存しました',
        toast_reset: 'デフォルトに戻しました',
        toast_cleared: '履歴をクリアしました',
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

export function createEmptyRoomActivity(roomId = 0) {
    return {
        room_id: Math.floor(Number(roomId || 0)),
        updated_at: Date.now(),
        kpi: { enter: 0, like: 0, follow: 0, share: 0, vip: 0 },
        items: [],
        greeted_vip_uids: {},
        medal_levels: {},
    };
}

export function normalizeRoomActivity(raw, roomId = 0) {
    const base = createEmptyRoomActivity(roomId);
    if (!raw || typeof raw !== 'object') return base;
    return {
        ...base,
        ...raw,
        room_id: Math.floor(Number(roomId || raw.room_id || 0)),
        kpi: { ...base.kpi, ...(raw.kpi && typeof raw.kpi === 'object' ? raw.kpi : {}) },
        items: Array.isArray(raw.items) ? raw.items : [],
        greeted_vip_uids: raw.greeted_vip_uids && typeof raw.greeted_vip_uids === 'object' ? raw.greeted_vip_uids : {},
        medal_levels: raw.medal_levels && typeof raw.medal_levels === 'object' ? raw.medal_levels : {},
    };
}

export function formatClockTime(ts) {
    const d = new Date(Number(ts || Date.now()));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function ingestActivityEvent(bucket, item, cfg, ctx = {}) {
    if (!bucket || !item || !item.kind) return false;
    const kind = String(item.kind).trim().toLowerCase();
    const roomId = Math.floor(Number(ctx.roomId || bucket.room_id || item.room_id || 0));
    const ts = Number(item.timestamp || Date.now());
    const uid = Math.floor(Number(item.uid || 0));
    const uname = String(item.uname || (uid > 0 ? `UID ${uid}` : '匿名')).trim();
    const face = String(item.face || '');
    const gl = Math.floor(Number(item.guard_level || 0));
    const guard_level = gl >= 1 && gl <= 3 ? gl : 0;
    const medal_name = String(item.medal_name || '').trim();
    const medal_level = medal_name ? Math.max(0, Math.floor(Number(item.medal_level || 0))) : 0;
    const medal_room_id = Math.max(0, Math.floor(Number(item.medal_room_id || 0)));
    const is_room_medal = Boolean(medal_name && medal_room_id > 0 && roomId > 0 && medal_room_id === roomId);
    const minMedal = Math.max(1, Math.min(60, Math.floor(Number(cfg?.vip_medal_min_level ?? 10))));
    const veteranUids = ctx.veteranUids || null;
    const mergeWindowMs = Math.max(0, Number(cfg?.merge_window_ms ?? 4000));
    const cap = Math.max(20, Math.min(500, Math.floor(Number(cfg?.max_items ?? 120))));
    const t = ctx.t || createTranslator('zh-CN');

    let changed = false;

    // Detect own-room fan medal light-up or level upgrade on any event carrying medal info
    if (cfg?.show_medal_upgrade !== false && uid > 0 && is_room_medal && medal_level > 0) {
        const prevLv = Number(bucket.medal_levels[uid] || 0);
        if (prevLv > 0 && medal_level > prevLv) {
            bucket.items.unshift({
                id: `m_${ts}_${uid}`,
                type: 'medal_up',
                uid,
                uname,
                face,
                guard_level,
                medal_name,
                medal_level,
                is_room_medal: true,
                count: 1,
                text: t('medal_up_text', { name: medal_name, level: medal_level }),
                ts,
            });
            changed = true;
        }
        if (medal_level > prevLv) bucket.medal_levels[uid] = medal_level;
    }

    const identity = {
        ...(guard_level ? { guard_level } : {}),
        ...(medal_name ? { medal_name, medal_level, is_room_medal } : {}),
    };

    const checkReturningVip = () => {
        if (uid <= 0 || bucket.greeted_vip_uids[uid]) return false;
        const isVip = guard_level > 0 || (is_room_medal && medal_level >= minMedal) || Boolean(veteranUids && veteranUids.has(uid));
        if (!isVip) return false;
        bucket.greeted_vip_uids[uid] = 1;
        bucket.kpi.vip += 1;
        return true;
    };

    if (kind === 'like') {
        const delta = Math.max(1, Math.floor(Number(item.count || item.num || 1)));
        bucket.kpi.like += delta;
        if (cfg?.show_like === false) return true;
        const top = bucket.items[0];
        if (
            mergeWindowMs > 0 &&
            top &&
            top.type === 'like' &&
            top.uid === uid &&
            Math.abs(ts - top.ts) <= mergeWindowMs
        ) {
            top.count = Number(top.count || 1) + delta;
            top.ts = ts;
            if (guard_level) top.guard_level = guard_level;
        } else {
            bucket.items.unshift({
                id: `l_${ts}_${Math.random().toString(36).slice(2, 6)}`,
                type: 'like',
                uid,
                uname,
                face,
                ...identity,
                count: delta,
                text: String(item.content || t('like_text')).trim(),
                ts,
            });
        }
        changed = true;
    } else if (kind === 'interact' || kind === 'enter' || kind === 'follow' || kind === 'share' || kind === 'guard_enter' || kind === 'special_follow' || kind === 'mutual_follow') {
        const info = typeof Dambo !== 'undefined' && Dambo.utils?.formatInteract
            ? Dambo.utils.formatInteract(item)
            : { kind, summaryText: item.content || kind };
        const sub = info.kind;
        if (sub === 'follow' || sub === 'special_follow' || sub === 'mutual_follow') {
            bucket.kpi.follow += 1;
            if (cfg?.show_follow === false) return true;
            const isVip = checkReturningVip();
            bucket.items.unshift({
                id: `f_${ts}_${Math.random().toString(36).slice(2, 6)}`,
                type: 'follow',
                uid,
                uname,
                face,
                ...identity,
                ...(isVip ? { is_returning_vip: true } : {}),
                count: 1,
                text: info.summaryText,
                ts,
            });
            changed = true;
        } else if (sub === 'share') {
            bucket.kpi.share += 1;
            if (cfg?.show_share === false) return true;
            const isVip = checkReturningVip();
            bucket.items.unshift({
                id: `s_${ts}_${Math.random().toString(36).slice(2, 6)}`,
                type: 'share',
                uid,
                uname,
                face,
                ...identity,
                ...(isVip ? { is_returning_vip: true } : {}),
                count: 1,
                text: info.summaryText,
                ts,
            });
            changed = true;
        } else {
            bucket.kpi.enter += 1;
            if (cfg?.show_enter === false) return true;
            const isVip = checkReturningVip();
            const isGuardEnter = sub === 'guard_enter' || guard_level > 0;
            const top = bucket.items[0];
            // Burst-merge ordinary (non-VIP, non-guard) enters within mergeWindowMs to prevent flood
            if (
                mergeWindowMs > 0 &&
                !isVip &&
                !isGuardEnter &&
                top &&
                top.type === 'enter' &&
                !top.is_returning_vip &&
                !top.guard_level &&
                Math.abs(ts - top.ts) <= mergeWindowMs
            ) {
                top.count = Number(top.count || 1) + 1;
                top.uname = uname;
                top.face = face || top.face;
                top.ts = ts;
                top.merged = true;
                top.text = t('merged_enter_text', { count: top.count });
            } else {
                bucket.items.unshift({
                    id: `e_${ts}_${Math.random().toString(36).slice(2, 6)}`,
                    type: isGuardEnter ? 'guard_enter' : 'enter',
                    uid,
                    uname,
                    face,
                    ...identity,
                    ...(isVip ? { is_returning_vip: true } : {}),
                    count: 1,
                    text: info.summaryText,
                    ts,
                });
            }
            changed = true;
        }
    }

    if (changed && bucket.items.length > cap) {
        bucket.items.length = cap;
    }
    if (changed) bucket.updated_at = ts;
    return changed;
}
