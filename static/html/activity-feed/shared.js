export const STORAGE_NS = 'activity_rooms';
export const roomStateKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}_state`;
export const roomVeteransKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}_veterans`;

export const FALLBACK_CONFIG = {
    show_enter: true, show_like: true, show_follow: true, show_share: true, show_medal_upgrade: true,
    merge_window_ms: 4000, vip_medal_min_level: 10, max_items: 120, bg_style: 'glass', bg_opacity: 0.3, locale: 'auto',
};

const I18N_ROWS = {
    plugin_title: ['直播间动态流', 'Activity Feed', 'アクティビティ'],
    manage_title: ['直播间动态流 · 配置与房间管理', 'Activity Feed · Settings', 'アクティビティ · 設定'],
    ws_connected: ['实时连接', 'Connected', '接続中'],
    ws_reconnecting: ['重连中…', 'Reconnecting…', '再接続中…'],
    kpi_enter: ['进房', 'Enters', '入室'], kpi_like: ['点赞', 'Likes', 'いいね'],
    kpi_follow: ['关注', 'Follows', 'フォロー'], kpi_share: ['分享', 'Shares', 'シェア'], kpi_vip: ['老粉', 'VIPs', '常連'],
    filter_all: ['全部', 'All', 'すべて'], filter_vip: ['老粉回归', 'VIP Back', '常連復帰'],
    filter_follow: ['关注', 'Follow', 'フォロー'], filter_like: ['点赞', 'Like', 'いいね'],
    filter_enter: ['进房', 'Enter', '入室'], filter_share: ['分享', 'Share', 'シェア'],
    type_enter: ['进房', 'Enter', '入室'], type_guard_enter: ['在舰进房', 'Guard', '艦長入室'],
    type_like: ['点赞', 'Like', 'いいね'], type_follow: ['关注', 'Follow', 'フォロー'],
    type_share: ['分享', 'Share', 'シェア'], type_medal_up: ['灯牌升级', 'Medal Up', 'バッジ昇格'],
    badge_guard_1: ['总督', 'Governor', '総督'], badge_guard_2: ['提督', 'Admiral', '提督'], badge_guard_3: ['舰长', 'Captain', '艦長'],
    badge_vip: ['老粉回归', 'VIP Back', '常連復帰'],
    empty_feed: ['等待直播间互动动态…', 'Waiting for room activity…', '配信アクティビティを待機中…'],
    merged_enter_text: ['等 {count} 人进入了直播间', 'and {count} viewers entered the room', 'ほか {count} 名が入室しました'],
    like_text: ['为主播点赞了', 'liked the stream', 'いいねしました'],
    medal_up_text: ['粉丝灯牌「{name}」升至 Lv.{level}', 'leveled up medal "{name}" to Lv.{level}', 'バッジ「{name}」が Lv.{level} に上がりました'],
    room_none: ['未连接直播间', 'No Room Connected', 'ルーム未接続'],
    btn_clear_room: ['清空当前房间动态', 'Clear Current Room Feed', '現在ルームの履歴をクリア'],
    toast_cleared: ['已清空当前房间动态并记录老粉名单', 'Cleared current room feed', '履歴をクリアしました'],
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

export const createEmptyRoomActivity = (roomId = 0) => ({
    room_id: Math.floor(Number(roomId || 0)), updated_at: Date.now(),
    kpi: { enter: 0, like: 0, follow: 0, share: 0, vip: 0 }, items: [], greeted_vip_uids: {}, medal_levels: {},
});

export function normalizeRoomActivity(raw, roomId = 0) {
    const base = createEmptyRoomActivity(roomId);
    if (!raw || typeof raw !== 'object') return base;
    return {
        ...base, ...raw, room_id: Math.floor(Number(roomId || raw.room_id || 0)),
        kpi: { ...base.kpi, ...(raw.kpi && typeof raw.kpi === 'object' ? raw.kpi : {}) },
        items: Array.isArray(raw.items) ? raw.items : [],
        greeted_vip_uids: raw.greeted_vip_uids && typeof raw.greeted_vip_uids === 'object' ? raw.greeted_vip_uids : {},
        medal_levels: raw.medal_levels && typeof raw.medal_levels === 'object' ? raw.medal_levels : {},
    };
}

export function ingestActivityEvent(bucket, item, cfg, ctx = {}) {
    if (!bucket || !item || !item.kind) return false;
    const kind = String(item.kind).trim().toLowerCase();
    const roomId = Math.floor(Number(ctx.roomId || bucket.room_id || item.room_id || 0));
    const ts = Number(item.timestamp || Date.now());
    const uid = Math.floor(Number(item.uid || 0));
    const uname = String(item.uname || (uid > 0 ? `UID ${uid}` : '匿名')).trim();
    const face = String(item.face || '');
    const gl = Math.floor(Number(item.guard_level || 0)), guard_level = gl >= 1 && gl <= 3 ? gl : 0;
    const medal_name = String(item.medal_name || '').trim();
    const medal_level = medal_name ? Math.max(0, Math.floor(Number(item.medal_level || 0))) : 0;
    const is_room_medal = Dambo.utils.isRoomMedal(item, roomId);
    const medal_colors = item.medal_colors || null;
    const minMedal = Dambo.utils.clamp(Math.floor(Number(cfg?.vip_medal_min_level ?? 10)), 1, 60, 10);
    const mergeWindowMs = Math.max(0, Number(cfg?.merge_window_ms ?? 4000));
    const cap = Dambo.utils.clamp(Math.floor(Number(cfg?.max_items ?? 120)), 20, 500, 120);
    const t = ctx.t || createTranslator('zh-CN');
    let changed = false;

    const capMap = (obj, lim) => { const ks = Object.keys(obj); if (ks.length > lim) for (let i = 0; i < ks.length - lim; i++) delete obj[ks[i]]; };
    if (cfg?.show_medal_upgrade !== false && uid > 0 && is_room_medal && medal_level > 0) {
        const prevLv = Number(bucket.medal_levels[uid] || 0);
        if (prevLv > 0 && medal_level > prevLv) {
            bucket.items.unshift({ id: `m_${ts}_${uid}`, type: 'medal_up', uid, uname, face, guard_level, medal_name, medal_level, medal_colors, is_room_medal: true, count: 1, text: t('medal_up_text', { name: medal_name, level: medal_level }), ts });
            changed = true;
        }
        if (medal_level > prevLv) { bucket.medal_levels[uid] = medal_level; capMap(bucket.medal_levels, 1500); }
    }

    const identity = { ...(guard_level ? { guard_level } : {}), ...(medal_name ? { medal_name, medal_level, is_room_medal } : {}) };
    const uidTag = () => Math.random().toString(36).slice(2, 6);
    const checkVip = () => {
        if (uid <= 0 || bucket.greeted_vip_uids[uid]) return false;
        if (!(guard_level > 0 || (is_room_medal && medal_level >= minMedal) || ctx.veteranUids?.has(uid))) return false;
        bucket.greeted_vip_uids[uid] = 1; capMap(bucket.greeted_vip_uids, 1500); bucket.kpi.vip += 1; return true;
    };

    if (kind === 'like') {
        const delta = Math.max(1, Math.floor(Number(item.count || item.num || 1)));
        bucket.kpi.like += delta;
        if (cfg?.show_like === false) return true;
        const top = bucket.items[0];
        if (mergeWindowMs > 0 && top?.type === 'like' && top.uid === uid && Math.abs(ts - top.ts) <= mergeWindowMs) {
            top.count = Number(top.count || 1) + delta; top.ts = ts; if (guard_level) top.guard_level = guard_level;
        } else {
            bucket.items.unshift({ id: `l_${ts}_${uidTag()}`, type: 'like', uid, uname, face, ...identity, count: delta, text: String(item.content || t('like_text')).trim(), ts });
        }
        changed = true;
    } else if (['interact', 'enter', 'follow', 'share', 'guard_enter', 'special_follow', 'mutual_follow'].includes(kind)) {
        const info = Dambo.utils?.formatInteract ? Dambo.utils.formatInteract(item) : { kind, summaryText: item.content || kind };
        const sub = info.kind;
        if (sub === 'follow' || sub === 'special_follow' || sub === 'mutual_follow' || sub === 'share') {
            const type = sub === 'share' ? 'share' : 'follow';
            bucket.kpi[type] += 1;
            if (cfg?.[`show_${type}`] === false) return true;
            bucket.items.unshift({ id: `${type[0]}_${ts}_${uidTag()}`, type, uid, uname, face, ...identity, ...(checkVip() ? { is_returning_vip: true } : {}), count: 1, text: info.summaryText, ts });
            changed = true;
        } else {
            bucket.kpi.enter += 1;
            if (cfg?.show_enter === false) return true;
            const isVip = checkVip(), isGuard = sub === 'guard_enter' || guard_level > 0, top = bucket.items[0];
            if (mergeWindowMs > 0 && !isVip && !isGuard && top?.type === 'enter' && !top.is_returning_vip && !top.guard_level && Math.abs(ts - top.ts) <= mergeWindowMs) {
                top.count = Number(top.count || 1) + 1; top.uname = uname; top.face = face || top.face; top.ts = ts; top.merged = true;
                top.text = t('merged_enter_text', { count: top.count });
            } else {
                bucket.items.unshift({ id: `e_${ts}_${uidTag()}`, type: isGuard ? 'guard_enter' : 'enter', uid, uname, face, ...identity, ...(isVip ? { is_returning_vip: true } : {}), count: 1, text: info.summaryText, ts });
            }
            changed = true;
        }
    }
    if (changed && bucket.items.length > cap) bucket.items.length = cap;
    if (changed) bucket.updated_at = ts;
    return changed;
}
