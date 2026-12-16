export const SESSION_SIGNAL_NS = 'gift_log_session';
export const HOT_WINDOW_LIMIT = 50;
export const PAGE_LIMIT = 50;

export const FALLBACK_CONFIG = {
    bg_opacity: 0.3,
    min_price_cny: 0,
    show_free_gift: false,
    highlight_min_cny: 30,
    highlight_stay_sec: 15,
    text_shadow_strength: 'medium',
    text_shadow_color: '#000000',
    locale: 'auto',
};

const I18N_ROWS = {
    plugin_title: ['礼物流水', 'Gift Log', 'ギフト履歴'],
    manage_title: ['礼物流水 · 过滤与场次管理', 'Gift Log · Filter & Session', 'ギフト履歴 · フィルタ＆配信回管理'],
    tab_flow: ['流水', 'Feed', '履歴'],
    tab_sc: ['SC', 'SC', 'SC'],
    tab_summary: ['汇总', 'Stats', '集計'],
    status_live: ['LIVE', 'LIVE', 'LIVE'],
    status_idle: ['IDLE', 'IDLE', '待機'],
    status_off: ['OFF', 'OFF', '切断'],
    empty_flow: ['暂无消费记录', 'No records yet', '記録なし'],
    empty_sc: ['暂无醒目留言', 'No Super Chats', 'スパチャなし'],
    empty_summary: ['暂无消费排行', 'No spenders yet', '集計なし'],
    loading_more: ['加载更早记录…', 'Loading earlier…', '読み込み中…'],
    no_more: ['已到本场最早', 'End of session', '先頭まで表示済'],
    back_to_top: ['回到顶部', 'Back to top', '先頭へ戻る'],
    free_tag: ['免费', 'Free', '無料'],
    admin_badge: ['房', 'M', '管'],
    read_tag: ['已读', 'Read', '既読'],
    mark_read_tip: ['点击标记已读/已感谢', 'Click to toggle read', 'クリックで既読切替'],
    dismiss_pin_tip: ['点击沉降', 'Click to dismiss', 'クリックで解除'],
    kpi_total: ['本场总流水', 'Total Revenue', '合計金額'],
    kpi_payers: ['消费 / 总人数', 'Payers / Viewers', '課金 / 来場'],
    kpi_sc: ['SC 汇总', 'Super Chats', 'スパチャ'],
    kpi_guard: ['大航海', 'Guards', '大航海'],
    kpi_gift: ['付费礼物', 'Paid Gifts', '有料ギフト'],
    guard_breakdown: ['总{g1} · 提{g2} · 舰{g3}', 'G{g1} · A{g2} · C{g3}', '総{g1} · 提{g2} · 艦{g3}'],
    sc_summary_val: ['{amount} · {n}条', '{amount} · {n}', '{amount} · {n}件'],
    gift_summary_val: ['{amount} · {n}笔', '{amount} · {n}', '{amount} · {n}件'],
    count_unit: ['{n}笔', '{n}', '{n}件'],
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
    field_highlight_min: ['高价值置顶门槛 (¥)', 'Highlight Min (¥)', 'ハイライト閾値 (¥)'],
    field_highlight_sec: ['高价值置顶时长 (秒)', 'Highlight Stay (s)', 'ハイライト表示秒数'],
    field_bg_opacity: ['背景不透明度', 'Background Opacity', '背景の不透明度'],
    field_shadow_strength: ['字体阴影强度', 'Text Shadow Strength', '文字影の強さ'],
    field_shadow_color: ['字体阴影颜色', 'Text Shadow Color', '文字影の色'],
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

/** Format timestamp as HH:MM (no seconds, zero-padded). */
export function formatHHMM(ts) {
    const d = new Date(Number(ts || Date.now()));
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
}

export function formatCountdown(ms) {
    const secs = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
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

/** Standard Bilibili SC tier color & active duration (ms). */
export function getScTier(totalPriceMilli) {
    const cny = Math.max(0, Number(totalPriceMilli || 0)) / 1000;
    if (cny >= 2000) return { tier: 6, color: '#e11d48', rgb: '225, 29, 72', durationMs: 7200_000 };
    if (cny >= 1000) return { tier: 5, color: '#ef4444', rgb: '239, 68, 68', durationMs: 3600_000 };
    if (cny >= 500) return { tier: 4, color: '#f97316', rgb: '249, 115, 22', durationMs: 1800_000 };
    if (cny >= 100) return { tier: 3, color: '#eab308', rgb: '234, 179, 8', durationMs: 300_000 };
    if (cny >= 50) return { tier: 2, color: '#06b6d4', rgb: '6, 182, 212', durationMs: 120_000 };
    return { tier: 1, color: '#3b82f6', rgb: '59, 130, 246', durationMs: 60_000 };
}

export function isScActive(rec, nowMs = Date.now()) {
    if (!rec || rec.kind !== 'superchat') return false;
    const { durationMs } = getScTier(rec.total_price);
    return (Number(rec.ts || 0) + durationMs) > nowMs;
}

export function getHighlightAccent(rec) {
    if (rec.kind === 'guard') {
        const lv = Number(rec.guard_level || 3);
        if (lv === 1) return { color: '#fb7185', rgb: '251, 113, 133' };
        if (lv === 2) return { color: '#c084fc', rgb: '192, 132, 252' };
        return { color: '#38bdf8', rgb: '56, 189, 248' };
    }
    if (rec.kind === 'superchat') {
        const tier = getScTier(rec.total_price);
        return { color: tier.color, rgb: tier.rgb };
    }
    return { color: '#fbbf24', rgb: '251, 191, 36' };
}

export function shouldHighlightRecord(rec, cfg) {
    if (!rec) return false;
    if (rec.kind === 'guard' || rec.kind === 'superchat') return true;
    const minCny = Math.max(0, Number(cfg?.highlight_min_cny ?? 30));
    const minMilli = Math.round(minCny * 1000);
    return rec.total_price >= minMilli && rec.total_price > 0;
}

export function buildTextShadow(strength, hexColor = '#000000') {
    const s = String(strength || 'medium');
    if (s === 'none') return 'none';
    const clean = /^#[0-9a-fA-F]{6}$/.test(String(hexColor || '')) ? hexColor : '#000000';
    const r = parseInt(clean.slice(1, 3), 16);
    const g = parseInt(clean.slice(3, 5), 16);
    const b = parseInt(clean.slice(5, 7), 16);
    if (s === 'soft') return `0 1px 2px rgba(${r}, ${g}, ${b}, 0.65)`;
    if (s === 'strong') return `0 1px 2px rgba(${r}, ${g}, ${b}, 0.96), 0 0 6px rgba(${r}, ${g}, ${b}, 0.85)`;
    return `0 1px 2px rgba(${r}, ${g}, ${b}, 0.88), 0 0 4px rgba(${r}, ${g}, ${b}, 0.55)`;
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
        is_admin: Boolean(item.is_admin),
        medal_name: item.medal_name ? String(item.medal_name) : null,
        medal_level: item.medal_level ? Number(item.medal_level) : null,
        medal_room_id: item.medal_room_id ? Number(item.medal_room_id) : null,
        medal_colors: item.medal_colors || null,
        batch_combo_id,
        is_read: Boolean(item.is_read),
        ts,
    };
}

export function createEmptySummary() {
    return {
        total_price: 0,
        total_count: 0,
        total_enter_users: 0,
        gift_total: 0,
        gift_count: 0,
        guard_total: 0,
        guard_count: 0,
        guard_governor_count: 0,
        guard_admiral_count: 0,
        guard_captain_count: 0,
        sc_total: 0,
        sc_count: 0,
        users: new Map(),
        liveEnterUids: new Set(),
    };
}

export function hydrateSummaryFromApi(apiSummary) {
    const s = createEmptySummary();
    if (!apiSummary || typeof apiSummary !== 'object') return s;
    s.total_price = Math.max(0, Math.floor(Number(apiSummary.total_price || 0)));
    s.total_count = Math.max(0, Math.floor(Number(apiSummary.total_count || 0)));
    s.total_enter_users = Math.max(0, Math.floor(Number(apiSummary.total_enter_users || 0)));
    s.gift_total = Math.max(0, Math.floor(Number(apiSummary.gift_total || 0)));
    s.gift_count = Math.max(0, Math.floor(Number(apiSummary.gift_count || 0)));
    s.guard_total = Math.max(0, Math.floor(Number(apiSummary.guard_total || 0)));
    s.guard_count = Math.max(0, Math.floor(Number(apiSummary.guard_count || 0)));
    s.guard_governor_count = Math.max(0, Math.floor(Number(apiSummary.guard_governor_count || 0)));
    s.guard_admiral_count = Math.max(0, Math.floor(Number(apiSummary.guard_admiral_count || 0)));
    s.guard_captain_count = Math.max(0, Math.floor(Number(apiSummary.guard_captain_count || 0)));
    s.sc_total = Math.max(0, Math.floor(Number(apiSummary.sc_total || 0)));
    s.sc_count = Math.max(0, Math.floor(Number(apiSummary.sc_count || 0)));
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

export function countPaidUsers(summary) {
    if (!summary?.users) return 0;
    let n = 0;
    for (const u of summary.users.values()) {
        if (u.total_price > 0) n += 1;
    }
    return n;
}

export function recordLiveEnter(summary, uid) {
    const id = Math.floor(Number(uid || 0));
    if (!summary || id <= 0) return false;
    if (summary.liveEnterUids.has(id)) return false;
    summary.liveEnterUids.add(id);
    summary.total_enter_users = Math.max(summary.total_enter_users, summary.liveEnterUids.size);
    return true;
}

/**
 * Incrementally update the in-memory summary by exact delta.
 * For combo in-place updates, pass deltaPrice = added milli-CNY and deltaCount = 0.
 */
export function applySummaryDelta(summary, rec, deltaPrice, deltaCount = 1) {
    if (!summary || !rec) return;
    const dp = Math.floor(Number(deltaPrice || 0));
    const dc = Math.floor(Number(deltaCount || 0));
    summary.total_price = Math.max(0, summary.total_price + dp);
    summary.total_count = Math.max(0, summary.total_count + dc);
    if (rec.kind === 'guard') {
        summary.guard_total = Math.max(0, summary.guard_total + dp);
        const addNum = dc > 0 ? Math.max(1, Math.floor(Number(rec.num || 1))) : 0;
        summary.guard_count = Math.max(0, summary.guard_count + addNum);
        if (addNum > 0) {
            const lv = Number(rec.guard_level || 3);
            if (lv === 1) summary.guard_governor_count += addNum;
            else if (lv === 2) summary.guard_admiral_count += addNum;
            else summary.guard_captain_count += addNum;
        }
    } else if (rec.kind === 'superchat') {
        summary.sc_total = Math.max(0, summary.sc_total + dp);
        summary.sc_count = Math.max(0, summary.sc_count + dc);
    } else {
        summary.gift_total = Math.max(0, summary.gift_total + dp);
        summary.gift_count = Math.max(0, summary.gift_count + dc);
    }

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
