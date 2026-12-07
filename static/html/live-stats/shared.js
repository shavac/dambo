/**
 * Session Stats (本场数据看板) — 共享数据模型、三语词典、SC 档位引擎与跨场景持久化存储
 */
export const STORAGE_NS = 'sessions';
export const KEY_CURRENT = 'current';
export const KEY_ARCHIVE_INDEX = 'archive_index';
export const MAX_ARCHIVES = 30;
const MAX_VETERANS = 5000;

export function roomCurrentKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_current` : KEY_CURRENT;
}

export function roomArchiveIndexKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_archive_index` : KEY_ARCHIVE_INDEX;
}

export function roomArchiveKey(roomId, archiveId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_archive_${archiveId}` : `archive_${archiveId}`;
}

export function roomVeteransKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_veterans` : 'veterans';
}

export const FALLBACK_CONFIG = {
    hide_amounts: false,
    show_danmu_in_feed: false,
    currency_mode: 'cny',
    default_tab: 'all',
    max_items: 500,
    bg_style: 'glass',
    bg_opacity: 0.88,
    auto_new_session_on_live: false,
    vip_medal_min_level: 10,
    locale: 'auto',
};

export const I18N = {
    'zh-CN': {
        plugin_title: '直播数据',
        manage_title: '直播数据 · 场次与样式管理',
        live_on: '直播中',
        live_off: '未开播',
        live_duration_prefix: '开播',
        ws_connected: '实时连接',
        ws_reconnecting: '重连中…',
        kpi_revenue: '本场收益',
        kpi_sc: 'SC 留言',
        kpi_guard: '大航海',
        kpi_like: '总点赞',
        kpi_danmu: '弹幕数',
        kpi_social: '关注 / 进房',
        amount_hidden: '已隐藏',
        battery_unit: '电池',
        tab_all: '全部流水',
        tab_sc: '醒目留言',
        tab_guard: '大航海',
        tab_gifts: '礼物榜',
        tab_interaction: '弹幕与点赞',
        filter_all: '全部',
        filter_danmu: '弹幕',
        filter_sc: 'SC',
        filter_guard: '大航海',
        filter_gift: '礼物',
        filter_like: '点赞',
        filter_social: '关注/进房',
        filter_vip: '老粉回归',
        badge_guard_1: '总督',
        badge_guard_2: '提督',
        badge_guard_3: '舰长',
        badge_admin: '房管',
        badge_first_danmu: '首言',
        badge_returning_vip: '老粉回归',
        inter_vip_only: '仅看老粉回归',
        room_none: '未连接直播间',
        search_placeholder: '搜索昵称或关键词…',
        sc_active_section: '活跃置顶',
        sc_expired_section: '已过活动期',
        sc_remaining: '剩余',
        sc_expired_tag: '已过期',
        sc_sort_time: '时间倒序',
        sc_sort_amount: '金额排序',
        sc_thanked: '已感谢',
        sc_mark_thank: '点击标记已感谢',
        sc_empty: '本场暂无醒目留言',
        guard_empty: '本场暂无大航海开通或续费记录',
        gifts_mode_detail: '送礼明细',
        gifts_mode_rank: '贡献排行',
        gifts_empty: '本场暂无礼物记录',
        gifts_free: '免费',
        inter_likes: '总点赞次数',
        inter_likers: '点赞人数',
        inter_follows: '新增关注',
        inter_shares: '分享次数',
        inter_enters: '进房人次',
        inter_top_users: '本场最活跃观众',
        inter_sort_danmu: '按弹幕数',
        inter_sort_like: '按点赞数',
        inter_hot_words: '弹幕热词 / 高频词',
        inter_recent: '最新互动动态',
        inter_empty: '本场暂无互动数据',
        all_empty: '等待本场直播事件进入…',
        btn_new_session: '开始新场次 (归档当前)',
        btn_confirm_new_session: '再次点击确认归档并清零',
        btn_save: '保存配置',
        btn_reset: '恢复默认',
        btn_copy_url: '复制看板链接',
        btn_copy_nosafe: '复制纯净链接 (?safe_top=0)',
        archive_title: '历史场次归档',
        archive_empty: '暂无历史场次归档',
        archive_view: '查看详情',
        archive_delete: '删除',
        archive_close: '关闭详情',
        scene_label: '外观配置场景',
        session_started: '场次开始于',
        toast_saved: '配置已保存并同步',
        toast_reset: '已恢复默认配置',
        toast_new_session: '已归档上一场并开启新场次',
        toast_copied: '已复制链接',
    },
    en: {
        plugin_title: 'Live Stats',
        manage_title: 'Live Stats · Manage & Archives',
        live_on: 'LIVE',
        live_off: 'OFFLINE',
        live_duration_prefix: 'Live',
        ws_connected: 'Connected',
        ws_reconnecting: 'Reconnecting…',
        kpi_revenue: 'Revenue',
        kpi_sc: 'Super Chats',
        kpi_guard: 'Guards',
        kpi_like: 'Likes',
        kpi_danmu: 'Danmu',
        kpi_social: 'Follow / Enter',
        amount_hidden: 'Hidden',
        battery_unit: 'bat',
        tab_all: 'All Feed',
        tab_sc: 'Super Chat',
        tab_guard: 'Guards',
        tab_gifts: 'Gifts',
        tab_interaction: 'Interaction',
        filter_all: 'All',
        filter_danmu: 'Danmu',
        filter_sc: 'SC',
        filter_guard: 'Guard',
        filter_gift: 'Gift',
        filter_like: 'Like',
        filter_social: 'Social',
        filter_vip: 'Returning VIP',
        badge_guard_1: 'Governor',
        badge_guard_2: 'Admiral',
        badge_guard_3: 'Captain',
        badge_admin: 'Mod',
        badge_first_danmu: 'First',
        badge_returning_vip: 'VIP Back',
        inter_vip_only: 'Returning VIP Only',
        room_none: 'No Room Connected',
        search_placeholder: 'Search user or keyword…',
        sc_active_section: 'Active Pinned',
        sc_expired_section: 'Expired',
        sc_remaining: 'Left',
        sc_expired_tag: 'Expired',
        sc_sort_time: 'Latest',
        sc_sort_amount: 'Amount',
        sc_thanked: 'Thanked',
        sc_mark_thank: 'Click to mark thanked',
        sc_empty: 'No Super Chats in this session',
        guard_empty: 'No Guard records in this session',
        gifts_mode_detail: 'Gift Log',
        gifts_mode_rank: 'Top Gifters',
        gifts_empty: 'No gift records in this session',
        gifts_free: 'Free',
        inter_likes: 'Total Likes',
        inter_likers: 'Likers',
        inter_follows: 'Follows',
        inter_shares: 'Shares',
        inter_enters: 'Enters',
        inter_top_users: 'Most Active Viewers',
        inter_sort_danmu: 'By Danmu',
        inter_sort_like: 'By Likes',
        inter_hot_words: 'Top Danmu Keywords',
        inter_recent: 'Recent Interactions',
        inter_empty: 'No interaction data yet',
        all_empty: 'Waiting for live session events…',
        btn_new_session: 'Start New Session (Archive)',
        btn_confirm_new_session: 'Click again to archive & reset',
        btn_save: 'Save Config',
        btn_reset: 'Reset Default',
        btn_copy_url: 'Copy Board URL',
        btn_copy_nosafe: 'Copy Clean URL (?safe_top=0)',
        archive_title: 'Archived Sessions',
        archive_empty: 'No archived sessions yet',
        archive_view: 'Inspect',
        archive_delete: 'Delete',
        archive_close: 'Close',
        scene_label: 'Style Scene',
        session_started: 'Started',
        toast_saved: 'Settings saved',
        toast_reset: 'Reset to defaults',
        toast_new_session: 'Archived previous session & started new',
        toast_copied: 'Copied URL',
    },
    ja: {
        plugin_title: 'ライブデータ',
        manage_title: 'ライブデータ · 管理＆アーカイブ',
        live_on: '配信中',
        live_off: 'オフライン',
        live_duration_prefix: '配信',
        ws_connected: '接続中',
        ws_reconnecting: '再接続中…',
        kpi_revenue: '合計収益',
        kpi_sc: 'スパチャ',
        kpi_guard: '艦長等',
        kpi_like: 'いいね数',
        kpi_danmu: '弾幕数',
        kpi_social: 'フォロー/入室',
        amount_hidden: '非表示',
        battery_unit: '電池',
        tab_all: 'すべて',
        tab_sc: 'スパチャ',
        tab_guard: '大航海',
        tab_gifts: 'ギフト',
        tab_interaction: '弾幕・いいね',
        filter_all: 'すべて',
        filter_danmu: '弾幕',
        filter_sc: 'SC',
        filter_guard: '大航海',
        filter_gift: 'ギフト',
        filter_like: 'いいね',
        filter_social: '交流',
        filter_vip: '常連復帰',
        badge_guard_1: '総督',
        badge_guard_2: '提督',
        badge_guard_3: '艦長',
        badge_admin: '管理',
        badge_first_danmu: '初コメ',
        badge_returning_vip: '常連復帰',
        inter_vip_only: '常連復帰のみ',
        room_none: 'ルーム未接続',
        search_placeholder: 'ユーザー名・キーワード検索…',
        sc_active_section: 'アクティブ固定',
        sc_expired_section: '期間終了',
        sc_remaining: '残り',
        sc_expired_tag: '終了',
        sc_sort_time: '新着順',
        sc_sort_amount: '金額順',
        sc_thanked: '感謝済',
        sc_mark_thank: 'クリックで感謝済に',
        sc_empty: 'この配信のスパチャはまだありません',
        guard_empty: 'この配信の大航海記録はまだありません',
        gifts_mode_detail: 'ギフト履歴',
        gifts_mode_rank: 'ギフトランキング',
        gifts_empty: 'この配信のギフトはまだありません',
        gifts_free: '無料',
        inter_likes: '総いいね数',
        inter_likers: 'いいね人数',
        inter_follows: 'フォロー',
        inter_shares: 'シェア',
        inter_enters: '入室数',
        inter_top_users: 'アクティブ視聴者',
        inter_sort_danmu: '弾幕数順',
        inter_sort_like: 'いいね順',
        inter_hot_words: '人気キーワード',
        inter_recent: '最近のアクション',
        inter_empty: '交流データはまだありません',
        all_empty: '配信イベントを待機中…',
        btn_new_session: '新規配信を開始 (アーカイブ)',
        btn_confirm_new_session: 'もう一度クリックで確定',
        btn_save: '設定を保存',
        btn_reset: '初期化',
        btn_copy_url: 'URLをコピー',
        btn_copy_nosafe: '余白なしURL (?safe_top=0)',
        archive_title: '過去配信アーカイブ',
        archive_empty: 'アーカイブはまだありません',
        archive_view: '詳細',
        archive_delete: '削除',
        archive_close: '閉じる',
        scene_label: 'スタイル対象シーン',
        session_started: '開始時刻',
        toast_saved: '設定を保存しました',
        toast_reset: 'デフォルトに戻しました',
        toast_new_session: '前回をアーカイブし新規開始しました',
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
        const qLoc = typeof window !== 'undefined' ? new URLSearchParams(window.location.search || '').get('locale') : '';
        const fromQuery = norm(qLoc);
        if (fromQuery) return fromQuery;
    } catch (_) {}
    const fromCfg = norm(cfgLocale);
    if (fromCfg) return fromCfg;
    try {
        const hostLoc = typeof document !== 'undefined' ? document.documentElement?.dataset?.damboLocale : '';
        const fromHost = norm(hostLoc);
        if (fromHost) return fromHost;
    } catch (_) {}
    try {
        const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('dambo_admin_locale') : '';
        const fromStorage = norm(stored);
        if (fromStorage) return fromStorage;
    } catch (_) {}
    const nav = norm(typeof navigator !== 'undefined' ? navigator.language : '');
    return nav || 'zh-CN';
}

export function createTranslator(locale) {
    const dict = I18N[locale] || I18N['zh-CN'];
    return (key) => (dict[key] !== undefined ? dict[key] : (I18N['zh-CN'][key] || key));
}

/**
 * B 站 SC 档位定义（含高饱和活跃色与同色相低饱和灰化未激活色）
 */
export function getScTier(priceSeeds) {
    const cny = Number(priceSeeds || 0) / 1000;
    if (cny >= 2000) return { tier: 6, hue: 350, durationMs: 7200_000, label: '¥2000+' };
    if (cny >= 1000) return { tier: 5, hue: 305, durationMs: 3600_000, label: '¥1000+' };
    if (cny >= 500) return { tier: 4, hue: 24, durationMs: 1800_000, label: '¥500+' };
    if (cny >= 100) return { tier: 3, hue: 42, durationMs: 300_000, label: '¥100+' };
    if (cny >= 50) return { tier: 2, hue: 188, durationMs: 120_000, label: '¥50+' };
    return { tier: 1, hue: 215, durationMs: 60_000, label: '¥30+' };
}

export function getScDurationMs(scRec) {
    const explicit = Number(scRec?.duration_ms || 0);
    if (Number.isFinite(explicit) && explicit >= 10_000) return explicit;
    return getScTier(scRec?.price || 0).durationMs;
}

export function getScRemainingMs(scRec, nowMs = Date.now()) {
    const ts = Number(scRec?.ts || 0);
    if (!Number.isFinite(ts) || ts <= 0) return 0;
    const total = getScDurationMs(scRec);
    return Math.max(0, total - (nowMs - ts));
}

export function formatCountdown(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatMoney(priceSeeds, cfg, t) {
    if (cfg?.hide_amounts) return t ? t('amount_hidden') : '已隐藏';
    const seeds = Number(priceSeeds || 0);
    if (!Number.isFinite(seeds) || seeds <= 0) return cfg?.currency_mode === 'battery' ? `0 ${t ? t('battery_unit') : '电池'}` : '¥0';
    if (cfg?.currency_mode === 'battery') {
        const bat = Math.round(seeds / 100);
        return `${bat.toLocaleString()} ${t ? t('battery_unit') : '电池'}`;
    }
    const cny = seeds / 1000;
    const str = Number.isInteger(cny) ? cny.toLocaleString() : Number(cny.toFixed(2)).toLocaleString();
    return `¥${str}`;
}

export function formatClockTime(ts) {
    const d = new Date(Number(ts || Date.now()));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function formatDateTime(ts) {
    if (!ts) return '-';
    const d = new Date(Number(ts));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${formatClockTime(ts)}`;
}

export function createEmptySession(roomState = null) {
    const now = Date.now();
    return {
        id: `sess_${now}_${Math.random().toString(36).slice(2, 6)}`,
        started_at: now,
        ended_at: 0,
        room_id: Number(roomState?.room_id || 0),
        room_uname: String(roomState?.room_uname || ''),
        room_title: String(roomState?.room_title || ''),
        live_start_time: Number(roomState?.live_start_time || 0),
        kpi: {
            revenue_seeds: 0,
            sc_count: 0,
            sc_seeds: 0,
            guard_count: 0,
            guard_seeds: 0,
            gift_count: 0,
            gift_seeds: 0,
            like_count: 0,
            danmu_count: 0,
            follow_count: 0,
            share_count: 0,
            enter_count: 0,
        },
        events: [],
        sc_list: [],
        thanked_sc_ids: [],
        guard_list: [],
        gift_list: [],
        gift_by_user: {},
        interaction_by_user: {},
        word_counts: {},
        recent_interactions: [],
        first_danmu_uids: {},
        greeted_vip_uids: {},
    };
}

export function normalizeSession(raw) {
    const base = createEmptySession();
    if (!raw || typeof raw !== 'object') return base;
    return {
        ...base,
        ...raw,
        kpi: { ...base.kpi, ...(raw.kpi && typeof raw.kpi === 'object' ? raw.kpi : {}) },
        events: Array.isArray(raw.events) ? raw.events : [],
        sc_list: Array.isArray(raw.sc_list) ? raw.sc_list : [],
        thanked_sc_ids: Array.isArray(raw.thanked_sc_ids) ? raw.thanked_sc_ids : [],
        guard_list: Array.isArray(raw.guard_list) ? raw.guard_list : [],
        gift_list: Array.isArray(raw.gift_list) ? raw.gift_list : [],
        gift_by_user: raw.gift_by_user && typeof raw.gift_by_user === 'object' ? raw.gift_by_user : {},
        interaction_by_user: raw.interaction_by_user && typeof raw.interaction_by_user === 'object' ? raw.interaction_by_user : {},
        word_counts: raw.word_counts && typeof raw.word_counts === 'object' ? raw.word_counts : {},
        recent_interactions: Array.isArray(raw.recent_interactions) ? raw.recent_interactions : [],
        first_danmu_uids: raw.first_danmu_uids && typeof raw.first_danmu_uids === 'object' ? raw.first_danmu_uids : {},
        greeted_vip_uids: raw.greeted_vip_uids && typeof raw.greeted_vip_uids === 'object' ? raw.greeted_vip_uids : {},
    };
}

function userKeyOf(item) {
    const uid = Number(item?.uid || 0);
    if (Number.isFinite(uid) && uid > 0) return `u:${Math.floor(uid)}`;
    const uname = String(item?.uname || '').trim();
    return uname ? `n:${uname}` : 'anon';
}

function extractTokens(text) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return [];
    const tokens = [];
    // Bilibili bracket emotes like [赞] [doge]
    const bracketRe = /\[[^\]]{1,12}\]/g;
    let m;
    while ((m = bracketRe.exec(cleaned)) !== null) {
        tokens.push(m[0]);
    }
    const stripped = cleaned.replace(bracketRe, ' ').trim();
    if (stripped.length >= 2 && stripped.length <= 16 && !/^\d+$/.test(stripped)) {
        tokens.push(stripped);
    } else if (stripped.length > 16) {
        const parts = stripped.split(/[\s,，。！？!?、;；]+/).filter((s) => s.length >= 2 && s.length <= 12);
        for (const p of parts.slice(0, 4)) tokens.push(p);
    }
    return tokens;
}

export function applyServerSessionSummary(session, summary) {
    if (!session?.kpi || !summary || typeof summary !== 'object') return;
    const k = session.kpi;
    k.danmu_count = Math.max(Number(k.danmu_count || 0), Number(summary.chat_count || 0));
    k.like_count = Math.max(Number(k.like_count || 0), Number(summary.like_count || 0));
    k.guard_count = Math.max(Number(k.guard_count || 0), Number(summary.guard_count || 0));
    k.enter_count = Math.max(Number(k.enter_count || 0), Number(summary.enter_count || 0));
    k.follow_count = Math.max(Number(k.follow_count || 0), Number(summary.follow_count || 0));
    k.share_count = Math.max(Number(k.share_count || 0), Number(summary.share_count || 0));
    k.gift_seeds = Math.max(Number(k.gift_seeds || 0), Number(summary.gift_total_coin || 0));
    k.sc_seeds = Math.max(Number(k.sc_seeds || 0), Number(summary.superchat_total_coin || 0));
    k.revenue_seeds = Math.max(
        Number(k.revenue_seeds || 0),
        Number(k.sc_seeds || 0) + Number(k.gift_seeds || 0) + Number(k.guard_seeds || 0)
    );
}

export function makeEventFingerprint(item) {
    const kind = String(item?.kind || '');
    const uid = Number(item?.uid || 0);
    const ts = Number(item?.timestamp || 0);
    const content = String(item?.content || item?.gift_name || '').slice(0, 32);
    const price = Number(item?.price || 0);
    const count = Number(item?.num || item?.count || 1);
    return `${kind}|${uid}|${ts}|${price}|${count}|${content}`;
}

export function extractIdentityMeta(item, roomId = 0) {
    const gl = Math.floor(Number(item?.guard_level || 0));
    const guard_level = gl >= 1 && gl <= 3 ? gl : 0;
    const medal_name = String(item?.medal_name || '').trim();
    const medal_level = medal_name ? Math.max(0, Math.floor(Number(item?.medal_level || 0))) : 0;
    const medal_room_id = Math.max(0, Math.floor(Number(item?.medal_room_id || 0)));
    const curRoom = Math.max(0, Math.floor(Number(roomId || item?.room_id || 0)));
    const is_room_medal = Boolean(medal_name && medal_room_id > 0 && curRoom > 0 && medal_room_id === curRoom);
    const is_admin = Boolean(item?.is_admin);
    return { guard_level, medal_name, medal_level, medal_room_id, is_room_medal, is_admin };
}

export function evaluateReturningVip(identity, uid, vipMedalMinLevel = 10, veteranUids = null) {
    const reasons = [];
    if (identity.guard_level >= 1 && identity.guard_level <= 3) reasons.push('guard');
    const minLvl = Math.max(1, Math.min(60, Math.floor(Number(vipMedalMinLevel || 10))));
    if (identity.is_room_medal && identity.medal_level >= minLvl) reasons.push('medal');
    if (uid > 0 && veteranUids && veteranUids.has(uid)) reasons.push('history');
    return reasons;
}

export function ingestEventIntoSession(session, item, maxItems = 500, ctx = {}) {
    if (!session || !item || !item.kind) return false;
    const kind = String(item.kind).trim().toLowerCase();
    const ts = Number(item.timestamp || Date.now());
    const uid = Number(item.uid || 0);
    const uname = String(item.uname || (uid > 0 ? `UID ${uid}` : '匿名')).trim();
    const face = String(item.face || '');
    const uKey = userKeyOf(item);
    const cap = Math.max(50, Math.min(3000, Math.round(Number(maxItems || 500))));
    const evId = `e_${ts}_${Math.random().toString(36).slice(2, 7)}`;
    const roomId = Number(ctx.roomId || session.room_id || item.room_id || 0);
    const vipMedalMinLevel = Number(ctx.vipMedalMinLevel ?? 10);
    const veteranUids = ctx.veteranUids || null;
    const identity = extractIdentityMeta(item, roomId);
    const identityFields = {
        ...(identity.guard_level ? { guard_level: identity.guard_level } : {}),
        ...(identity.medal_name ? {
            medal_name: identity.medal_name,
            medal_level: identity.medal_level,
            medal_room_id: identity.medal_room_id,
            is_room_medal: identity.is_room_medal,
        } : {}),
        ...(identity.is_admin ? { is_admin: true } : {}),
    };

    const pushFeed = (rec) => {
        session.events.unshift(rec);
        if (session.events.length > cap) session.events.length = cap;
    };

    const ensureInterUser = () => {
        if (!session.interaction_by_user[uKey]) {
            session.interaction_by_user[uKey] = { uid, uname, face, danmu: 0, likes: 0, last_ts: ts };
        }
        const slot = session.interaction_by_user[uKey];
        if (uname) slot.uname = uname;
        if (face) slot.face = face;
        if (identity.guard_level) slot.guard_level = identity.guard_level;
        if (identity.medal_name) {
            slot.medal_name = identity.medal_name;
            slot.medal_level = identity.medal_level;
            slot.is_room_medal = identity.is_room_medal;
        }
        if (identity.is_admin) slot.is_admin = true;
        slot.last_ts = Math.max(slot.last_ts || 0, ts);
        return slot;
    };

    const tryMarkReturningVip = () => {
        if (uid <= 0 || session.greeted_vip_uids[uid]) return null;
        const reasons = evaluateReturningVip(identity, uid, vipMedalMinLevel, veteranUids);
        if (reasons.length === 0) return null;
        session.greeted_vip_uids[uid] = 1;
        return reasons;
    };

    if (kind === 'chat' || kind === 'danmu' || kind === 'danmaku') {
        const content = String(item.content || '').trim();
        session.kpi.danmu_count += 1;
        const u = ensureInterUser();
        u.danmu += 1;
        let is_first_danmu = false;
        if (uid > 0 && !session.first_danmu_uids[uid]) {
            session.first_danmu_uids[uid] = 1;
            is_first_danmu = true;
        }
        const vipReasons = is_first_danmu ? tryMarkReturningVip() : null;
        const is_returning_vip = Boolean(vipReasons);
        if (is_returning_vip) {
            u.is_returning_vip = true;
            u.vip_reasons = vipReasons;
            session.recent_interactions.unshift({
                id: `${evId}_vip`,
                sub: 'danmu',
                uid,
                uname,
                face,
                ...identityFields,
                is_first_danmu: true,
                is_returning_vip: true,
                vip_reasons: vipReasons,
                text: content,
                ts,
            });
            if (session.recent_interactions.length > 150) session.recent_interactions.length = 150;
        }
        for (const tok of extractTokens(content)) {
            session.word_counts[tok] = (session.word_counts[tok] || 0) + 1;
        }
        // Keep word_counts bounded
        const wk = Object.keys(session.word_counts);
        if (wk.length > 260) {
            wk.sort((a, b) => session.word_counts[b] - session.word_counts[a]);
            const next = {};
            for (const k of wk.slice(0, 150)) next[k] = session.word_counts[k];
            session.word_counts = next;
        }
        pushFeed({
            id: evId,
            type: 'danmu',
            uid,
            uname,
            face,
            content,
            ts,
            ...identityFields,
            ...(is_first_danmu ? { is_first_danmu: true } : {}),
            ...(is_returning_vip ? { is_returning_vip: true, vip_reasons: vipReasons } : {}),
        });
        return true;
    }

    if (kind === 'super_chat' || kind === 'superchat') {
        const price = Math.max(0, Number(item.price || 0));
        const content = String(item.content || '').trim();
        const rawDur = Number(item.duration || item.keep_time || 0);
        const durationMs = rawDur >= 10 ? rawDur * 1000 : getScTier(price).durationMs;
        session.kpi.sc_count += 1;
        session.kpi.sc_seeds += price;
        session.kpi.revenue_seeds += price;
        const scRec = { id: evId, uid, uname, face, content, price, duration_ms: durationMs, ts, ...identityFields };
        session.sc_list.unshift(scRec);
        if (session.sc_list.length > 500) session.sc_list.length = 500;
        pushFeed({ id: evId, type: 'sc', uid, uname, face, content, price, ts, ...identityFields });
        return true;
    }

    if (kind === 'guard') {
        const price = Math.max(0, Number(item.price || 0));
        const gInfo = Dambo.utils.formatGuard(item);
        session.kpi.guard_count += 1;
        session.kpi.guard_seeds += price;
        session.kpi.revenue_seeds += price;
        const rec = {
            id: evId,
            uid,
            uname,
            face,
            guard_level: gInfo.guardLevel || Number(item.guard_level || 3),
            guard_name: gInfo.guardName || '大航海',
            num: gInfo.num || 1,
            action: gInfo.actionText || '开通了',
            content: String(item.content || gInfo.highlightText || '').trim(),
            price,
            ts,
        };
        session.guard_list.unshift(rec);
        if (session.guard_list.length > 500) session.guard_list.length = 500;
        pushFeed({ id: evId, type: 'guard', uid, uname, face, content: `${rec.action} ${rec.guard_name}${rec.num > 1 ? ` ×${rec.num}` : ''}`, price, guard_level: rec.guard_level, ts });
        return true;
    }

    if (kind === 'gift') {
        const price = Math.max(0, Number(item.price || 0));
        const count = Math.max(1, Math.floor(Number(item.num || item.count || 1)));
        const giftName = String(item.gift_name || item.content || '礼物').trim();
        session.kpi.gift_count += count;
        session.kpi.gift_seeds += price;
        session.kpi.revenue_seeds += price;
        const rec = { id: evId, uid, uname, face, gift_name: giftName, count, price, ts, ...identityFields };
        session.gift_list.unshift(rec);
        if (session.gift_list.length > cap) session.gift_list.length = cap;

        if (!session.gift_by_user[uKey]) {
            session.gift_by_user[uKey] = { uid, uname, face, total_seeds: 0, total_count: 0, gifts: {}, last_ts: ts };
        }
        const gu = session.gift_by_user[uKey];
        if (uname) gu.uname = uname;
        if (face) gu.face = face;
        gu.total_seeds += price;
        gu.total_count += count;
        gu.gifts[giftName] = (gu.gifts[giftName] || 0) + count;
        gu.last_ts = Math.max(gu.last_ts || 0, ts);

        pushFeed({ id: evId, type: 'gift', uid, uname, face, content: `${giftName} ×${count}`, price, ts, ...identityFields });
        return true;
    }

    if (kind === 'like') {
        const count = Math.max(1, Math.floor(Number(item.count || item.num || 1)));
        session.kpi.like_count += count;
        const u = ensureInterUser();
        u.likes += count;
        const text = String(item.content || `点赞 ×${count}`).trim();
        session.recent_interactions.unshift({ id: evId, sub: 'like', uid, uname, face, ...identityFields, text, count, ts });
        if (session.recent_interactions.length > 150) session.recent_interactions.length = 150;
        pushFeed({ id: evId, type: 'like', uid, uname, face, content: text, count, ts, ...identityFields });
        return true;
    }

    if (kind === 'interact' || kind === 'enter' || kind === 'follow' || kind === 'share' || kind === 'guard_enter' || kind === 'special_follow' || kind === 'mutual_follow') {
        const info = Dambo.utils.formatInteract(item);
        const sub = info.kind;
        if (sub === 'follow' || sub === 'special_follow' || sub === 'mutual_follow') session.kpi.follow_count += 1;
        else if (sub === 'share') session.kpi.share_count += 1;
        else session.kpi.enter_count += 1;
        const isEnter = sub === 'enter' || sub === 'guard_enter';
        const vipReasons = isEnter ? tryMarkReturningVip() : null;
        const is_returning_vip = Boolean(vipReasons);
        if (is_returning_vip) {
            const u = ensureInterUser();
            u.is_returning_vip = true;
            u.vip_reasons = vipReasons;
        }
        const vipFields = is_returning_vip ? { is_returning_vip: true, vip_reasons: vipReasons } : {};
        session.recent_interactions.unshift({ id: evId, sub, uid, uname, face, ...identityFields, ...vipFields, text: info.summaryText, ts });
        if (session.recent_interactions.length > 150) session.recent_interactions.length = 150;
        pushFeed({ id: evId, type: 'social', sub, uid, uname, face, ...identityFields, ...vipFields, content: info.summaryText, ts });
        return true;
    }

    return false;
}

export async function loadRoomSession(roomId, roomState = null) {
    const id = Math.floor(Number(roomId || 0));
    const key = roomCurrentKey(id);
    const saved = await Dambo.storage.get(STORAGE_NS, key).catch(() => null);
    if (saved && typeof saved === 'object') {
        const norm = normalizeSession(saved);
        if (id <= 0 || Number(norm.room_id || 0) === 0 || Number(norm.room_id) === id) {
            if (id > 0) norm.room_id = id;
            return norm;
        }
    }
    // One-time safe migration from legacy global key ONLY when room_id matches strictly
    if (id > 0) {
        const legacy = await Dambo.storage.get(STORAGE_NS, KEY_CURRENT).catch(() => null);
        if (legacy && Number(legacy.room_id) === id) {
            const norm = normalizeSession(legacy);
            await Dambo.storage.set(STORAGE_NS, key, norm).catch(() => {});
            return norm;
        }
    }
    return createEmptySession(roomState || (id > 0 ? { room_id: id } : null));
}

export async function loadRoomVeterans(roomId) {
    const id = Math.floor(Number(roomId || 0));
    if (id <= 0) return new Set();
    const raw = await Dambo.storage.get(STORAGE_NS, roomVeteransKey(id)).catch(() => null);
    const out = new Set();
    if (Array.isArray(raw)) {
        for (const u of raw) {
            const n = Number(u || 0);
            if (n > 0) out.add(n);
        }
    } else if (raw && typeof raw === 'object') {
        for (const k of Object.keys(raw)) {
            const n = Number(k);
            if (n > 0) out.add(n);
        }
    }
    return out;
}

export async function loadRoomArchiveIndex(roomId) {
    const id = Math.floor(Number(roomId || 0));
    const idx = await Dambo.storage.get(STORAGE_NS, roomArchiveIndexKey(id)).catch(() => null);
    if (Array.isArray(idx)) return idx;
    if (id > 0) {
        const legacy = await Dambo.storage.get(STORAGE_NS, KEY_ARCHIVE_INDEX).catch(() => null);
        if (Array.isArray(legacy)) {
            return legacy.filter((x) => x && Number(x.room_id) === id);
        }
    }
    return [];
}

async function mergeSessionUidsIntoVeterans(roomId, sess) {
    const id = Math.floor(Number(roomId || 0));
    if (id <= 0 || !sess) return;
    const key = roomVeteransKey(id);
    const existingRaw = await Dambo.storage.get(STORAGE_NS, key).catch(() => null);
    const map = existingRaw && typeof existingRaw === 'object' && !Array.isArray(existingRaw) ? { ...existingRaw } : {};
    const now = Date.now();
    const addUid = (uid, ts) => {
        const n = Math.floor(Number(uid || 0));
        if (n > 0) map[String(n)] = Math.max(Number(map[String(n)] || 0), Number(ts || now));
    };
    for (const u of Object.values(sess.interaction_by_user || {})) addUid(u?.uid, u?.last_ts);
    for (const u of Object.values(sess.gift_by_user || {})) addUid(u?.uid, u?.last_ts);
    for (const sc of sess.sc_list || []) addUid(sc?.uid, sc?.ts);
    for (const g of sess.guard_list || []) addUid(g?.uid, g?.ts);

    const entries = Object.entries(map);
    if (entries.length > MAX_VETERANS) {
        entries.sort((a, b) => Number(b[1]) - Number(a[1]));
        const trimmed = {};
        for (const [k, v] of entries.slice(0, MAX_VETERANS)) trimmed[k] = v;
        await Dambo.storage.set(STORAGE_NS, key, trimmed).catch(() => {});
    } else {
        await Dambo.storage.set(STORAGE_NS, key, map).catch(() => {});
    }
}

export async function archiveAndStartNewSession(currentSession, roomState = null) {
    const now = Date.now();
    const toArchive = normalizeSession(currentSession);
    toArchive.ended_at = now;
    const roomId = Math.floor(Number(toArchive.room_id || roomState?.room_id || 0));
    if (roomId > 0) toArchive.room_id = roomId;

    const hasData =
        toArchive.kpi.danmu_count > 0 ||
        toArchive.kpi.sc_count > 0 ||
        toArchive.kpi.guard_count > 0 ||
        toArchive.kpi.gift_count > 0 ||
        toArchive.kpi.like_count > 0 ||
        toArchive.kpi.follow_count > 0 ||
        toArchive.kpi.enter_count > 0;

    if (hasData) {
        const archiveKey = roomArchiveKey(roomId, toArchive.id);
        const indexKey = roomArchiveIndexKey(roomId);
        await Dambo.storage.set(STORAGE_NS, archiveKey, toArchive);
        const rawIdx = await loadRoomArchiveIndex(roomId);
        const idx = rawIdx.filter((x) => x && x.id !== toArchive.id);
        idx.unshift({
            id: toArchive.id,
            started_at: toArchive.started_at,
            ended_at: toArchive.ended_at,
            room_id: toArchive.room_id,
            room_uname: toArchive.room_uname,
            room_title: toArchive.room_title,
            kpi: { ...toArchive.kpi },
        });
        while (idx.length > MAX_ARCHIVES) {
            const removed = idx.pop();
            if (removed?.id) await Dambo.storage.delete(STORAGE_NS, roomArchiveKey(roomId, removed.id)).catch(() => {});
        }
        await Dambo.storage.set(STORAGE_NS, indexKey, idx);
        await mergeSessionUidsIntoVeterans(roomId, toArchive);
    }

    const targetRoomState = roomState || {
        room_id: roomId,
        room_uname: toArchive.room_uname,
        room_title: toArchive.room_title,
    };
    const targetRoomId = Math.floor(Number(targetRoomState.room_id || roomId || 0));
    const fresh = createEmptySession(targetRoomState);
    await Dambo.storage.set(STORAGE_NS, roomCurrentKey(targetRoomId), fresh);
    return fresh;
}
