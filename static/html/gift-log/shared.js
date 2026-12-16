export const SESSION_SIGNAL_NS = 'gift_log_session';
export const HOT_WINDOW_LIMIT = 50;
export const PAGE_LIMIT = 50;

export const FALLBACK_CONFIG = {
    min_price_cny: 0,
    show_free_gift: false,
    bg_opacity: 0.3,
    locale: 'auto',
};

const I18N_ROWS = {
    plugin_title: ['礼物流水', 'Gift Log', 'ギフト履歴'],
    manage_title: ['礼物流水 · 过滤与场次管理', 'Gift Log · Filter & Session', 'ギフト履歴 · フィルタ＆配信回管理'],
    tab_flow: ['流水记录', 'Feed', '履歴'],
    tab_sc: ['SC', 'SC', 'SC'],
    tab_summary: ['消费汇总', 'Summary', '集計'],
    empty_flow: ['暂无符合条件的消费记录', 'No matching gift records yet', '該当するギフト記録はありません'],
    empty_sc: ['本场暂无醒目留言', 'No Super Chats in this session', 'この配信回のスパチャはありません'],
    empty_summary: ['本场暂无消费统计', 'No spend summary yet', 'この配信回の集計はまだありません'],
    loading_more: ['加载更早记录…', 'Loading earlier…', '過去の記録を読み込み中…'],
    no_more: ['已到本场最早记录', 'Beginning of session', 'この配信回の先頭です'],
    free_tag: ['免费', 'Free', '無料'],
    guard_tag: ['大航海', 'Guard', '大航海'],
    gift_tag: ['礼物', 'Gift', 'ギフト'],
    sc_tag: ['SC', 'SC', 'SC'],
    read_tag: ['已读', 'Read', '既読'],
    mark_read_tip: ['点击标记已读/未读', 'Click to toggle read', 'クリックで既読切替'],
    kpi_total: ['本场总额', 'Session Total', '合計金額'],
    kpi_users: ['消费人数', 'Payers', '人数'],
    kpi_gift: ['礼物', 'Gifts', 'ギフト'],
    kpi_guard: ['大航海', 'Guards', '大航海'],
    kpi_sc: ['SC', 'SC', 'SC'],
    count_unit: ['{n} 笔', '{n}', '{n}件'],
    room_none: ['未连接直播间', 'No Room', '未接続'],
    session_label: ['当前场次', 'Current Session', '現在の配信回'],
    btn_new_session: ['开启新场次（归档本场）', 'Start New Session (Archive)', '新しい配信回を開始（アーカイブ）'],
    btn_clear_session: ['清空本场记录', 'Clear Current Session', '現在の配信回をクリア'],
    btn_clear_armed: ['再次点击确认清空', 'Click Again to Confirm Clear', 'もう一度クリックで確定'],
    toast_new_session: ['已归档本场并开启新场次', 'Archived and started new session', 'アーカイブして新しい配信回を開始しました'],
    toast_cleared: ['已清空本场所有记录', 'Cleared current session records', '現在の配信回をクリアしました'],
    toast_no_room: ['请先连接直播间', 'Connect a room first', '先にルームへ接続してください'],
    toast_err: ['操作失败：{msg}', 'Action failed: {msg}', '操作に失敗しました: {msg}'],
    field_min_price: ['最低显示金额 (¥)', 'Min Amount (¥)', '最低表示金額 (¥)'],
    field_show_free: ['显示免费礼物', 'Show Free Gifts', '無料ギフトを表示'],
    field_bg_opacity: ['背景不透明度', 'Background Opacity', '背景の不透明度'],
    field_locale: ['界面语言', 'Language', '表示言語'],
};

export const I18N = { 'zh-CN': {}, en: {}, ja: {} };
for (const [k, [zh, en, ja]] of Object.entries(I18N_ROWS)) {
    I18N['zh-CN'][k] = zh;
    I18N.en[k] = en;
    I18N.ja[k] = ja;
}

export const roomSignalKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}`;

export function resolveLocale(cfgLocale) {
    if (typeof Dambo !== 'undefined' && Dambo.utils?.resolveLocale) {
        return Dambo.utils.resolveLocale(Dambo.utils.getQueryParam('locale') || cfgLocale);
    }
    return cfgLocale && cfgLocale !== 'auto' ? cfgLocale : 'zh-CN';
}

export function createTranslator(locale) {
    const dict = I18N[locale] || I18N['zh-CN'];
    return (key, vars) => {
        let text = dict[key] ?? I18N['zh-CN'][key] ?? key;
        if (vars && typeof vars === 'object') {
            for (const [k, v] of Object.entries(vars)) {
                text = text.replaceAll(`{${k}}`, String(v));
            }
        }
        return text;
    };
}

export function normalizeGiftKind(raw) {
    const k = String(raw || '').trim().toLowerCase();
    if (k === 'gift') return 'gift';
    if (k === 'guard') return 'guard';
    if (k === 'superchat' || k === 'super_chat' || k === 'sc') return 'superchat';
    return '';
}

export function stripGiftCountSuffix(content) {
    const s = String(content || '').trim();
    const idx = s.lastIndexOf(' x');
    if (idx > 0 && /^\d+$/.test(s.slice(idx + 2))) {
        return s.slice(0, idx).trim();
    }
    return s;
}

export function guardNameForLevel(level) {
    const n = Number(level || 3);
    if (n === 1) return '总督';
    if (n === 2) return '提督';
    return '舰长';
}

export function formatMilliCny(milli, t) {
    const v = Math.max(0, Math.floor(Number(milli || 0)));
    if (v <= 0) return t ? t('free_tag') : '免费';
    const cny = v / 1000;
    const text = Number.isInteger(cny) ? cny.toLocaleString() : Number(cny.toFixed(2)).toLocaleString();
    return `¥${text}`;
}

export function formatMilliCnyAlways(milli) {
    const v = Math.max(0, Math.floor(Number(milli || 0)));
    const cny = v / 1000;
    const text = Number.isInteger(cny) ? cny.toLocaleString() : Number(cny.toFixed(2)).toLocaleString();
    return `¥${text}`;
}

export function minPriceToMilli(cfg) {
    const cny = Number(cfg?.min_price_cny || 0);
    if (!Number.isFinite(cny) || cny <= 0) return 0;
    return Math.round(cny * 1000);
}

export function recordMatchesFilter(rec, cfg, kindFilter = '') {
    if (!rec) return false;
    const kind = normalizeGiftKind(rec.kind);
    if (!kind) return false;
    if (kindFilter && kind !== kindFilter) return false;
    const minMilli = minPriceToMilli(cfg);
    const price = Math.max(0, Math.floor(Number(rec.total_price ?? rec.price ?? 0)));
    if (kind === 'gift' && price === 0) {
        return Boolean(cfg?.show_free_gift) && minMilli === 0;
    }
    return price >= minMilli;
}

export function normalizeIncomingEvent(item, roomId, sessionId) {
    const kind = normalizeGiftKind(item?.kind);
    if (!kind) return null;
    const ts = Math.max(1, Math.floor(Number(item.ts || item.timestamp || Date.now())));
    const uid = Math.max(0, Math.floor(Number(item.uid || 0)));
    const uname = String(item.uname || (uid > 0 ? `UID ${uid}` : '匿名')).trim();
    const num = Math.max(1, Math.floor(Number(item.num || item.count || 1)));
    const total_price = Math.max(0, Math.floor(Number(item.total_price ?? item.price ?? 0)));
    const guard_level = item.guard_level ? Number(item.guard_level) : null;
    const gift_name = String(item.gift_name || '').trim() || (
        kind === 'guard' ? guardNameForLevel(guard_level)
            : kind === 'superchat' ? 'SC'
                : (stripGiftCountSuffix(item.content) || '礼物')
    );
    const batch_combo_id = String(item.batch_combo_id || '').trim() || null;
    return {
        id: Math.max(0, Math.floor(Number(item.id || 0))),
        room_id: Math.max(0, Math.floor(Number(item.room_id || roomId || 0))),
        session_id: Math.max(0, Math.floor(Number(item.session_id || sessionId || 0))),
        kind,
        uid,
        uname,
        face: item.face ? String(item.face) : null,
        gift_name,
        content: String(item.content || ''),
        num,
        total_price,
        guard_level,
        batch_combo_id,
        is_read: Boolean(item.is_read),
        ts,
    };
}

export function createEmptySummary() {
    return {
        total_price: 0,
        total_count: 0,
        gift_total: 0,
        guard_total: 0,
        sc_total: 0,
        users: new Map(),
    };
}

export function hydrateSummaryFromApi(apiSummary) {
    const s = createEmptySummary();
    if (!apiSummary || typeof apiSummary !== 'object') return s;
    s.total_price = Math.max(0, Math.floor(Number(apiSummary.total_price || 0)));
    s.total_count = Math.max(0, Math.floor(Number(apiSummary.total_count || 0)));
    s.gift_total = Math.max(0, Math.floor(Number(apiSummary.gift_total || 0)));
    s.guard_total = Math.max(0, Math.floor(Number(apiSummary.guard_total || 0)));
    s.sc_total = Math.max(0, Math.floor(Number(apiSummary.sc_total || 0)));
    if (Array.isArray(apiSummary.users)) {
        for (const u of apiSummary.users) {
            const uid = Math.max(0, Math.floor(Number(u.uid || 0)));
            s.users.set(uid, {
                uid,
                uname: String(u.uname || `UID ${uid}`),
                face: u.face || null,
                total_price: Math.max(0, Math.floor(Number(u.total_price || 0))),
                count: Math.max(0, Math.floor(Number(u.count || 0))),
            });
        }
    }
    return s;
}

/**
 * Incrementally update the in-memory summary by exact delta.
 * For combo in-place updates, pass deltaPrice = added/diff milli-CNY and deltaCount = 0.
 */
export function applySummaryDelta(summary, rec, deltaPrice, deltaCount = 1) {
    if (!summary || !rec) return;
    const dp = Math.floor(Number(deltaPrice || 0));
    const dc = Math.floor(Number(deltaCount || 0));
    summary.total_price = Math.max(0, summary.total_price + dp);
    summary.total_count = Math.max(0, summary.total_count + dc);
    if (rec.kind === 'guard') summary.guard_total = Math.max(0, summary.guard_total + dp);
    else if (rec.kind === 'superchat') summary.sc_total = Math.max(0, summary.sc_total + dp);
    else summary.gift_total = Math.max(0, summary.gift_total + dp);

    const uid = Math.max(0, Math.floor(Number(rec.uid || 0)));
    let user = summary.users.get(uid);
    if (!user) {
        user = { uid, uname: rec.uname || `UID ${uid}`, face: rec.face || null, total_price: 0, count: 0 };
        summary.users.set(uid, user);
    }
    if (rec.uname) user.uname = rec.uname;
    if (!user.face && rec.face) user.face = rec.face;
    user.total_price = Math.max(0, user.total_price + dp);
    user.count = Math.max(0, user.count + dc);
    if (user.count <= 0 && user.total_price <= 0) {
        summary.users.delete(uid);
    }
}

export function sortedSummaryUsers(summary) {
    if (!summary?.users) return [];
    return Array.from(summary.users.values()).sort((a, b) =>
        (b.total_price - a.total_price) || (b.count - a.count) || (a.uid - b.uid)
    );
}

async function apiJson(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body !== undefined && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, { credentials: 'same-origin', ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const msg = data?.error?.message || data?.message || `HTTP ${res.status}`;
        throw new Error(msg);
    }
    return data;
}

export async function fetchBefore({
    room_id,
    session_id = 0,
    kind = '',
    before_ts = null,
    before_id = null,
    limit = PAGE_LIMIT,
    min_price_cny = 0,
    show_free_gift = false,
    include_summary = false,
}) {
    const qs = new URLSearchParams();
    if (room_id > 0) qs.set('room_id', String(room_id));
    if (session_id > 0) qs.set('session_id', String(session_id));
    if (kind) qs.set('kind', kind);
    if (before_ts !== null && before_ts !== undefined) qs.set('before_ts', String(before_ts));
    if (before_id !== null && before_id !== undefined) qs.set('before_id', String(before_id));
    qs.set('limit', String(limit));
    qs.set('min_price_cny', String(Math.max(0, Number(min_price_cny || 0))));
    qs.set('show_free_gift', show_free_gift ? 'true' : 'false');
    if (include_summary) qs.set('include_summary', 'true');
    return apiJson(`/api/v1/gift-log/before?${qs.toString()}`);
}

export async function upsertGift(payload) {
    return apiJson('/api/v1/gift-log/upsert', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export async function fetchCurrentSession(roomId = 0) {
    const qs = roomId > 0 ? `?room_id=${encodeURIComponent(String(roomId))}` : '';
    return apiJson(`/api/v1/sessions/current${qs}`);
}

export async function startNewSession(roomId = 0) {
    return apiJson('/api/v1/sessions/new', {
        method: 'POST',
        body: JSON.stringify(roomId > 0 ? { room_id: roomId } : {}),
    });
}

export async function clearCurrentSession(roomId = 0) {
    const qs = roomId > 0 ? `?room_id=${encodeURIComponent(String(roomId))}` : '';
    return apiJson(`/api/v1/sessions/current${qs}`, { method: 'DELETE' });
}
