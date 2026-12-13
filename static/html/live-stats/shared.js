export const STORAGE_NS = 'sessions';
export const KEY_CURRENT = 'current';
export const KEY_ARCHIVE_INDEX = 'archive_index';
export const MAX_ARCHIVES = 30;
const MAX_VETERANS = 5000;
const rid = (r) => Math.floor(Number(r || 0));
export const roomCurrentKey = (r) => (rid(r) > 0 ? `room_${rid(r)}_current` : KEY_CURRENT);
export const roomArchiveIndexKey = (r) => (rid(r) > 0 ? `room_${rid(r)}_archive_index` : KEY_ARCHIVE_INDEX);
export const roomArchiveKey = (r, a) => (rid(r) > 0 ? `room_${rid(r)}_archive_${a}` : `archive_${a}`);
export const roomVeteransKey = (r) => (rid(r) > 0 ? `room_${rid(r)}_veterans` : 'veterans');

export const FALLBACK_CONFIG = {
    hide_amounts: false, show_danmu_in_feed: false, currency_mode: 'cny', default_tab: 'all',
    max_items: 500, bg_style: 'glass', bg_opacity: 0.1, auto_new_session_on_live: false, vip_medal_min_level: 10, locale: 'auto',
};

export const I18N = [
    ['plugin_title', '直播数据', 'Live Stats', 'ライブデータ'], ['manage_title', '直播数据 · 场次与样式管理', 'Live Stats · Manage & Archives', 'ライブデータ · 管理＆アーカイブ'],
    ['live_on', '直播中', 'LIVE', '配信中'], ['live_off', '未开播', 'OFFLINE', 'オフライン'], ['live_duration_prefix', '开播', 'Live', '配信'],
    ['ws_connected', '实时连接', 'Connected', '接続中'], ['ws_reconnecting', '重连中…', 'Reconnecting…', '再接続中…'],
    ['kpi_revenue', '本场收益', 'Revenue', '合計収益'], ['kpi_sc', 'SC 留言', 'Super Chats', 'スパチャ'], ['kpi_guard', '大航海', 'Guards', '艦長等'],
    ['kpi_like', '总点赞', 'Likes', 'いいね数'], ['kpi_danmu', '弹幕数', 'Danmu', '弾幕数'], ['kpi_social', '关注 / 进房', 'Follow / Enter', 'フォロー/入室'],
    ['amount_hidden', '已隐藏', 'Hidden', '非表示'], ['battery_unit', '电池', 'bat', '電池'],
    ['tab_all', '全部流水', 'All Feed', 'すべて'], ['tab_sc', '醒目留言', 'Super Chat', 'スパチャ'], ['tab_guard', '大航海', 'Guards', '大航海'],
    ['tab_gifts', '礼物榜', 'Gifts', 'ギフト'], ['tab_interaction', '弹幕与点赞', 'Interaction', '弾幕・いいね'],
    ['filter_all', '全部', 'All', 'すべて'], ['filter_danmu', '弹幕', 'Danmu', '弾幕'], ['filter_sc', 'SC', 'SC', 'SC'], ['filter_guard', '大航海', 'Guard', '大航海'],
    ['filter_gift', '礼物', 'Gift', 'ギフト'], ['filter_like', '点赞', 'Like', 'いいね'], ['filter_social', '关注/进房', 'Social', '交流'], ['filter_vip', '老粉回归', 'Returning VIP', '常連復帰'],
    ['badge_guard_1', '总督', 'Governor', '総督'], ['badge_guard_2', '提督', 'Admiral', '提督'], ['badge_guard_3', '舰长', 'Captain', '艦長'],
    ['badge_admin', '房管', 'Mod', '管理'], ['badge_first_danmu', '首言', 'First', '初コメ'], ['badge_returning_vip', '老粉回归', 'VIP Back', '常連復帰'],
    ['inter_vip_only', '仅看老粉回归', 'Returning VIP Only', '常連復帰のみ'], ['room_none', '未连接直播间', 'No Room Connected', 'ルーム未接続'],
    ['search_placeholder', '搜索昵称或关键词…', 'Search user or keyword…', 'ユーザー名・キーワード検索…'],
    ['sc_active_section', '活跃置顶', 'Active Pinned', 'アクティブ固定'], ['sc_expired_section', '已过活动期', 'Expired', '期間終了'],
    ['sc_remaining', '剩余', 'Left', '残り'], ['sc_expired_tag', '已过期', 'Expired', '終了'],
    ['sc_sort_time', '时间倒序', 'Latest', '新着順'], ['sc_sort_amount', '金额排序', 'Amount', '金額順'],
    ['sc_thanked', '已感谢', 'Thanked', '感謝済'], ['sc_mark_thank', '点击标记已感谢', 'Click to mark thanked', 'クリックで感謝済に'],
    ['sc_empty', '本场暂无醒目留言', 'No Super Chats in this session', 'この配信のスパチャはまだありません'],
    ['guard_empty', '本场暂无大航海开通或续费记录', 'No Guard records in this session', 'この配信の大航海記録はまだありません'],
    ['gifts_mode_detail', '送礼明细', 'Gift Log', 'ギフト履歴'], ['gifts_mode_rank', '贡献排行', 'Top Gifters', 'ギフトランキング'],
    ['gifts_empty', '本场暂无礼物记录', 'No gift records in this session', 'この配信のギフトはまだありません'], ['gifts_free', '免费', 'Free', '無料'],
    ['inter_likes', '总点赞次数', 'Total Likes', '総いいね数'], ['inter_likers', '点赞人数', 'Likers', 'いいね人数'],
    ['inter_follows', '新增关注', 'Follows', 'フォロー'], ['inter_shares', '分享次数', 'Shares', 'シェア'], ['inter_enters', '进房人次', 'Enters', '入室数'],
    ['inter_top_users', '本场最活跃观众', 'Most Active Viewers', 'アクティブ視聴者'], ['inter_sort_danmu', '按弹幕数', 'By Danmu', '弾幕数順'],
    ['inter_sort_like', '按点赞数', 'By Likes', 'いいね順'], ['inter_hot_words', '弹幕热词 / 高频词', 'Top Danmu Keywords', '人気キーワード'],
    ['inter_recent', '最新互动动态', 'Recent Interactions', '最近のアクション'], ['inter_empty', '本场暂无互动数据', 'No interaction data yet', '交流データはまだありません'],
    ['all_empty', '等待本场直播事件进入…', 'Waiting for live session events…', '配信イベントを待機中…'],
    ['btn_new_session', '开始新场次 (归档当前)', 'Start New Session (Archive)', '新規配信を開始 (アーカイブ)'],
    ['btn_confirm_new_session', '再次点击确认归档并清零', 'Click again to archive & reset', 'もう一度クリックで確定'],
    ['btn_save', '保存配置', 'Save Config', '設定を保存'], ['btn_reset', '恢复默认', 'Reset Default', '初期化'],
    ['btn_copy_url', '复制浏览器源', 'Copy Board URL', 'URLをコピー'], ['btn_copy_nosafe', '复制纯净链接 (?safe_top=0)', 'Copy Clean URL (?safe_top=0)', '余白なしURL (?safe_top=0)'],
    ['archive_title', '历史场次归档', 'Archived Sessions', '過去配信アーカイブ'], ['archive_empty', '暂无历史场次归档', 'No archived sessions yet', 'アーカイブはまだありません'],
    ['archive_view', '查看详情', 'Inspect', '詳細'], ['archive_delete', '删除', 'Delete', '削除'], ['archive_close', '关闭详情', 'Close', '閉じる'],
    ['scene_label', '外观配置场景', 'Style Scene', 'スタイル対象シーン'], ['session_started', '场次开始于', 'Started', '開始時刻'],
    ['toast_saved', '配置已保存并同步', 'Settings saved', '設定を保存しました'], ['toast_reset', '已恢复默认配置', 'Reset to defaults', 'デフォルトに戻しました'],
    ['toast_new_session', '已归档上一场并开启新场次', 'Archived previous & started new', '前回をアーカイブし新規開始しました'], ['toast_copied', '已复制链接', 'Copied URL', 'URLをコピーしました'],
].reduce((d, [k, z, e, j]) => (d['zh-CN'][k] = z, d.en[k] = e, d.ja[k] = j, d), { 'zh-CN': {}, en: {}, ja: {} });

export function resolveLocale(cfgLocale) {
    const q = Dambo.utils.getQueryParam('locale', '');
    if (q && q !== 'auto') return Dambo.utils.resolveLocale(q);
    if (cfgLocale && cfgLocale !== 'auto') return Dambo.utils.resolveLocale(cfgLocale);
    const stored = (() => { try { return localStorage.getItem('dambo_admin_locale'); } catch (_) { return ''; } })();
    return Dambo.utils.resolveLocale(stored || 'auto');
}

export const createTranslator = (locale) => {
    const dict = I18N[locale] || I18N['zh-CN'];
    return (k) => (dict[k] !== undefined ? dict[k] : (I18N['zh-CN'][k] || k));
};

export function getScTier(priceSeeds) {
    const c = Number(priceSeeds || 0) / 1000;
    if (c >= 2000) return { tier: 6, hue: 350, durationMs: 7200_000, label: '¥2000+' };
    if (c >= 1000) return { tier: 5, hue: 305, durationMs: 3600_000, label: '¥1000+' };
    if (c >= 500) return { tier: 4, hue: 24, durationMs: 1800_000, label: '¥500+' };
    if (c >= 100) return { tier: 3, hue: 42, durationMs: 300_000, label: '¥100+' };
    if (c >= 50) return { tier: 2, hue: 188, durationMs: 120_000, label: '¥50+' };
    return { tier: 1, hue: 215, durationMs: 60_000, label: '¥30+' };
}
export const getScDurationMs = (sc) => { const e = Number(sc?.duration_ms || 0); return Number.isFinite(e) && e >= 10_000 ? e : getScTier(sc?.price || 0).durationMs; };
export const getScRemainingMs = (sc, now = Date.now()) => { const ts = Number(sc?.ts || 0); return Number.isFinite(ts) && ts > 0 ? Math.max(0, getScDurationMs(sc) - (now - ts)) : 0; };
export function formatCountdown(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`;
}
export function formatMoney(seedsRaw, cfg, t) {
    if (cfg?.hide_amounts) return t ? t('amount_hidden') : '已隐藏';
    const seeds = Number(seedsRaw || 0), unit = t ? t('battery_unit') : '电池';
    if (!Number.isFinite(seeds) || seeds <= 0) return cfg?.currency_mode === 'battery' ? `0 ${unit}` : '¥0';
    if (cfg?.currency_mode === 'battery') return `${Math.round(seeds / 100).toLocaleString()} ${unit}`;
    const cny = seeds / 1000;
    return `¥${(Number.isInteger(cny) ? cny : Number(cny.toFixed(2))).toLocaleString()}`;
}
export const formatClockTime = (ts) => Dambo.utils.formatClockTime(ts);
export function formatDateTime(ts) {
    if (!ts) return '-';
    const d = new Date(Number(ts));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${formatClockTime(ts)}`;
}

export function createEmptySession(rs = null) {
    const now = Date.now();
    return {
        id: `sess_${now}_${Math.random().toString(36).slice(2, 6)}`, started_at: now, ended_at: 0,
        room_id: Number(rs?.room_id || 0), room_uname: String(rs?.room_uname || ''), room_title: String(rs?.room_title || ''), live_start_time: Number(rs?.live_start_time || 0),
        kpi: { revenue_seeds: 0, sc_count: 0, sc_seeds: 0, guard_count: 0, guard_seeds: 0, gift_count: 0, gift_seeds: 0, like_count: 0, danmu_count: 0, follow_count: 0, share_count: 0, enter_count: 0 },
        events: [], sc_list: [], thanked_sc_ids: [], guard_list: [], gift_list: [],
        gift_by_user: {}, interaction_by_user: {}, word_counts: {}, recent_interactions: [], first_danmu_uids: {}, greeted_vip_uids: {},
    };
}

export function normalizeSession(raw) {
    const b = createEmptySession();
    if (!raw || typeof raw !== 'object') return b;
    const arr = (v) => (Array.isArray(v) ? v : []), obj = (v) => (v && typeof v === 'object' ? v : {});
    return {
        ...b, ...raw, kpi: { ...b.kpi, ...obj(raw.kpi) },
        events: arr(raw.events), sc_list: arr(raw.sc_list), thanked_sc_ids: arr(raw.thanked_sc_ids),
        guard_list: arr(raw.guard_list), gift_list: arr(raw.gift_list), recent_interactions: arr(raw.recent_interactions),
        gift_by_user: obj(raw.gift_by_user), interaction_by_user: obj(raw.interaction_by_user),
        word_counts: obj(raw.word_counts), first_danmu_uids: obj(raw.first_danmu_uids), greeted_vip_uids: obj(raw.greeted_vip_uids),
    };
}

function extractTokens(text) {
    const cleaned = String(text || '').trim(); if (!cleaned) return [];
    const tokens = [], re = /\[[^\]]{1,12}\]/g;
    for (let m; (m = re.exec(cleaned)) !== null;) tokens.push(m[0]);
    const stripped = cleaned.replace(re, ' ').trim();
    if (stripped.length >= 2 && stripped.length <= 16 && !/^\d+$/.test(stripped)) tokens.push(stripped);
    else if (stripped.length > 16) tokens.push(...stripped.split(/[\s,，。！？!?、;；]+/).filter((s) => s.length >= 2 && s.length <= 12).slice(0, 4));
    return tokens;
}

export function applyServerSessionSummary(sess, sum) {
    if (!sess?.kpi || !sum || typeof sum !== 'object') return;
    const k = sess.kpi;
    [['danmu_count', 'chat_count'], ['like_count', 'like_count'], ['guard_count', 'guard_count'], ['enter_count', 'enter_count'],
        ['follow_count', 'follow_count'], ['share_count', 'share_count'], ['gift_seeds', 'gift_total_coin'], ['sc_seeds', 'superchat_total_coin']]
        .forEach(([dst, src]) => { k[dst] = Math.max(Number(k[dst] || 0), Number(sum[src] || 0)); });
    k.revenue_seeds = Math.max(Number(k.revenue_seeds || 0), Number(k.sc_seeds || 0) + Number(k.gift_seeds || 0) + Number(k.guard_seeds || 0));
}

export const makeEventFingerprint = (it) => `${it?.kind || ''}|${Number(it?.uid || 0)}|${Number(it?.timestamp || 0)}|${Number(it?.price || 0)}|${Number(it?.num || it?.count || 1)}|${String(it?.content || it?.gift_name || '').slice(0, 32)}`;

export function extractIdentityMeta(item, roomId = 0) {
    const gl = Math.floor(Number(item?.guard_level || 0)), guard_level = gl >= 1 && gl <= 3 ? gl : 0;
    const medal_name = String(item?.medal_name || '').trim(), medal_level = medal_name ? Math.max(0, Math.floor(Number(item?.medal_level || 0))) : 0;
    const medal_room_id = Math.max(0, Math.floor(Number(item?.medal_room_id || 0))), cur = Math.max(0, Math.floor(Number(roomId || item?.room_id || 0)));
    return { guard_level, medal_name, medal_level, medal_room_id, is_room_medal: Boolean(medal_name && medal_room_id > 0 && cur > 0 && medal_room_id === cur), is_admin: Boolean(item?.is_admin) };
}

export function evaluateReturningVip(id, uid, minLvl = 10, vets = null) {
    const r = [];
    if (id.guard_level >= 1 && id.guard_level <= 3) r.push('guard');
    if (id.is_room_medal && id.medal_level >= Math.floor(Dambo.utils.clamp(minLvl, 1, 60, 10))) r.push('medal');
    if (uid > 0 && vets?.has(uid)) r.push('history');
    return r;
}

export function ingestEventIntoSession(sess, item, maxItems = 500, ctx = {}) {
    if (!sess || !item?.kind) return false;
    const kind = String(item.kind).trim().toLowerCase(), ts = Number(item.timestamp || Date.now()), uid = Number(item.uid || 0);
    const uname = String(item.uname || (uid > 0 ? `UID ${uid}` : '匿名')).trim(), face = String(item.face || '');
    const uKey = Number.isFinite(uid) && uid > 0 ? `u:${Math.floor(uid)}` : (uname ? `n:${uname}` : 'anon');
    const cap = Math.round(Dambo.utils.clamp(maxItems, 50, 3000, 500)), evId = `e_${ts}_${Math.random().toString(36).slice(2, 7)}`;
    const id = extractIdentityMeta(item, Number(ctx.roomId || sess.room_id || item.room_id || 0));
    const idF = { ...(id.guard_level ? { guard_level: id.guard_level } : {}), ...(id.medal_name ? { medal_name: id.medal_name, medal_level: id.medal_level, medal_room_id: id.medal_room_id, is_room_medal: id.is_room_medal } : {}), ...(id.is_admin ? { is_admin: true } : {}) };
    const push = (arr, rec, lim) => { arr.unshift(rec); if (arr.length > lim) arr.length = lim; };
    const capMap = (obj, lim) => { const ks = Object.keys(obj); if (ks.length > lim) for (let i = 0; i < ks.length - lim; i++) delete obj[ks[i]]; };
    const ensureInter = () => {
        const isNew = !sess.interaction_by_user[uKey];
        const s = (sess.interaction_by_user[uKey] ||= { uid, uname, face, danmu: 0, likes: 0, last_ts: ts });
        if (isNew) capMap(sess.interaction_by_user, 1000);
        if (uname) s.uname = uname; if (face) s.face = face; if (id.guard_level) s.guard_level = id.guard_level;
        if (id.medal_name) Object.assign(s, { medal_name: id.medal_name, medal_level: id.medal_level, is_room_medal: id.is_room_medal });
        if (id.is_admin) s.is_admin = true; s.last_ts = Math.max(s.last_ts || 0, ts); return s;
    };
    const markVip = () => {
        if (uid <= 0 || sess.greeted_vip_uids[uid]) return null;
        const r = evaluateReturningVip(id, uid, Number(ctx.vipMedalMinLevel ?? 10), ctx.veteranUids || null);
        if (!r.length) return null; sess.greeted_vip_uids[uid] = 1; capMap(sess.greeted_vip_uids, 2000); return r;
    };

    if (kind === 'chat' || kind === 'danmu' || kind === 'danmaku') {
        const content = String(item.content || '').trim();
        sess.kpi.danmu_count += 1; const u = ensureInter(); u.danmu += 1;
        const isFirst = uid > 0 && !sess.first_danmu_uids[uid] ? ((sess.first_danmu_uids[uid] = 1), capMap(sess.first_danmu_uids, 2000), true) : false;
        const vipR = isFirst ? markVip() : null, vipF = vipR ? { is_returning_vip: true, vip_reasons: vipR } : {};
        if (vipR) { Object.assign(u, vipF); push(sess.recent_interactions, { id: `${evId}_vip`, sub: 'danmu', uid, uname, face, ...idF, is_first_danmu: true, ...vipF, text: content, ts }, 150); }
        for (const tok of extractTokens(content)) sess.word_counts[tok] = (sess.word_counts[tok] || 0) + 1;
        const wk = Object.keys(sess.word_counts);
        if (wk.length > 260) sess.word_counts = Object.fromEntries(wk.sort((a, b) => sess.word_counts[b] - sess.word_counts[a]).slice(0, 150).map((k) => [k, sess.word_counts[k]]));
        push(sess.events, { id: evId, type: 'danmu', uid, uname, face, content, ts, ...idF, ...(isFirst ? { is_first_danmu: true } : {}), ...vipF }, cap);
        return true;
    }
    if (kind === 'super_chat' || kind === 'superchat') {
        const price = Math.max(0, Number(item.price || 0)), content = String(item.content || '').trim();
        const rawDur = Number(item.duration || item.keep_time || 0), duration_ms = rawDur >= 10 ? rawDur * 1000 : getScTier(price).durationMs;
        sess.kpi.sc_count += 1; sess.kpi.sc_seeds += price; sess.kpi.revenue_seeds += price;
        push(sess.sc_list, { id: evId, uid, uname, face, content, price, duration_ms, ts, ...idF }, 500);
        push(sess.events, { id: evId, type: 'sc', uid, uname, face, content, price, ts, ...idF }, cap);
        return true;
    }
    if (kind === 'guard') {
        const price = Math.max(0, Number(item.price || 0)), g = Dambo.utils.formatGuard(item);
        sess.kpi.guard_count += 1; sess.kpi.guard_seeds += price; sess.kpi.revenue_seeds += price;
        const rec = { id: evId, uid, uname, face, guard_level: g.guardLevel || Number(item.guard_level || 3), guard_name: g.guardName || '大航海', num: g.num || 1, action: g.actionText || '开通了', content: String(item.content || g.highlightText || '').trim(), price, ts };
        push(sess.guard_list, rec, 500);
        push(sess.events, { id: evId, type: 'guard', uid, uname, face, content: `${rec.action} ${rec.guard_name}${rec.num > 1 ? ` ×${rec.num}` : ''}`, price, guard_level: rec.guard_level, ts }, cap);
        return true;
    }
    if (kind === 'gift') {
        const price = Math.max(0, Number(item.price || 0)), count = Math.max(1, Math.floor(Number(item.num || item.count || 1))), gift_name = String(item.gift_name || item.content || '礼物').trim();
        sess.kpi.gift_count += count; sess.kpi.gift_seeds += price; sess.kpi.revenue_seeds += price;
        push(sess.gift_list, { id: evId, uid, uname, face, gift_name, count, price, ts, ...idF }, cap);
        const isNewG = !sess.gift_by_user[uKey];
        const gu = (sess.gift_by_user[uKey] ||= { uid, uname, face, total_seeds: 0, total_count: 0, gifts: {}, last_ts: ts });
        if (isNewG) capMap(sess.gift_by_user, 1000);
        if (uname) gu.uname = uname; if (face) gu.face = face; gu.total_seeds += price; gu.total_count += count;
        gu.gifts[gift_name] = (gu.gifts[gift_name] || 0) + count; gu.last_ts = Math.max(gu.last_ts || 0, ts);
        push(sess.events, { id: evId, type: 'gift', uid, uname, face, content: `${gift_name} ×${count}`, price, ts, ...idF }, cap);
        return true;
    }
    if (kind === 'like') {
        const count = Math.max(1, Math.floor(Number(item.count || item.num || 1))), text = String(item.content || `点赞 ×${count}`).trim();
        sess.kpi.like_count += count; ensureInter().likes += count;
        push(sess.recent_interactions, { id: evId, sub: 'like', uid, uname, face, ...idF, text, count, ts }, 150);
        push(sess.events, { id: evId, type: 'like', uid, uname, face, content: text, count, ts, ...idF }, cap);
        return true;
    }
    if (['interact', 'enter', 'follow', 'share', 'guard_enter', 'special_follow', 'mutual_follow'].includes(kind)) {
        const info = Dambo.utils.formatInteract(item), sub = info.kind;
        if (['follow', 'special_follow', 'mutual_follow'].includes(sub)) sess.kpi.follow_count += 1;
        else if (sub === 'share') sess.kpi.share_count += 1; else sess.kpi.enter_count += 1;
        const vipR = (sub === 'enter' || sub === 'guard_enter') ? markVip() : null, vipF = vipR ? { is_returning_vip: true, vip_reasons: vipR } : {};
        if (vipR) Object.assign(ensureInter(), vipF);
        push(sess.recent_interactions, { id: evId, sub, uid, uname, face, ...idF, ...vipF, text: info.summaryText, ts }, 150);
        push(sess.events, { id: evId, type: 'social', sub, uid, uname, face, ...idF, ...vipF, content: info.summaryText, ts }, cap);
        return true;
    }
    return false;
}

export async function loadRoomSession(roomId, rs = null) {
    const id = rid(roomId), key = roomCurrentKey(id);
    const saved = await Dambo.storage.get(STORAGE_NS, key).catch(() => null);
    if (saved && typeof saved === 'object') {
        const norm = normalizeSession(saved);
        if (id <= 0 || !norm.room_id || Number(norm.room_id) === id) { if (id > 0) norm.room_id = id; return norm; }
    }
    if (id > 0) {
        const leg = await Dambo.storage.get(STORAGE_NS, KEY_CURRENT).catch(() => null);
        if (leg && Number(leg.room_id) === id) { const norm = normalizeSession(leg); await Dambo.storage.set(STORAGE_NS, key, norm).catch(() => {}); return norm; }
    }
    return createEmptySession(rs || (id > 0 ? { room_id: id } : null));
}

export async function loadRoomVeterans(roomId) {
    const id = rid(roomId), out = new Set();
    if (id <= 0) return out;
    const raw = await Dambo.storage.get(STORAGE_NS, roomVeteransKey(id)).catch(() => null);
    for (const u of (Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.keys(raw) : [])) { const n = Number(u || 0); if (n > 0) out.add(n); }
    return out;
}

export async function loadRoomArchiveIndex(roomId) {
    const id = rid(roomId), idx = await Dambo.storage.get(STORAGE_NS, roomArchiveIndexKey(id)).catch(() => null);
    if (Array.isArray(idx)) return idx;
    if (id > 0) { const leg = await Dambo.storage.get(STORAGE_NS, KEY_ARCHIVE_INDEX).catch(() => null); if (Array.isArray(leg)) return leg.filter((x) => x && Number(x.room_id) === id); }
    return [];
}

export async function archiveAndStartNewSession(currentSession, roomState = null) {
    const toArch = normalizeSession(currentSession), id = rid(toArch.room_id || roomState?.room_id);
    toArch.ended_at = Date.now(); if (id > 0) toArch.room_id = id;
    const k = toArch.kpi, hasData = k.danmu_count || k.sc_count || k.guard_count || k.gift_count || k.like_count || k.follow_count || k.enter_count;
    if (hasData) {
        await Dambo.storage.set(STORAGE_NS, roomArchiveKey(id, toArch.id), toArch);
        const idx = (await loadRoomArchiveIndex(id)).filter((x) => x && x.id !== toArch.id);
        idx.unshift({ id: toArch.id, started_at: toArch.started_at, ended_at: toArch.ended_at, room_id: toArch.room_id, room_uname: toArch.room_uname, room_title: toArch.room_title, kpi: { ...k } });
        while (idx.length > MAX_ARCHIVES) { const rm = idx.pop(); if (rm?.id) await Dambo.storage.delete(STORAGE_NS, roomArchiveKey(id, rm.id)).catch(() => {}); }
        await Dambo.storage.set(STORAGE_NS, roomArchiveIndexKey(id), idx);
        if (id > 0) {
            const vKey = roomVeteransKey(id), ex = await Dambo.storage.get(STORAGE_NS, vKey).catch(() => null);
            const map = ex && typeof ex === 'object' && !Array.isArray(ex) ? { ...ex } : {};
            const add = (u, ts) => { const n = rid(u); if (n > 0) map[String(n)] = Math.max(Number(map[String(n)] || 0), Number(ts || toArch.ended_at)); };
            [...Object.values(toArch.interaction_by_user), ...Object.values(toArch.gift_by_user)].forEach((u) => add(u?.uid, u?.last_ts));
            [...toArch.sc_list, ...toArch.guard_list].forEach((x) => add(x?.uid, x?.ts));
            const entries = Object.entries(map);
            await Dambo.storage.set(STORAGE_NS, vKey, entries.length > MAX_VETERANS ? Object.fromEntries(entries.sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, MAX_VETERANS)) : map).catch(() => {});
        }
    }
    const targetRs = roomState || { room_id: id, room_uname: toArch.room_uname, room_title: toArch.room_title };
    const fresh = createEmptySession(targetRs);
    await Dambo.storage.set(STORAGE_NS, roomCurrentKey(rid(targetRs.room_id || id)), fresh);
    return fresh;
}
