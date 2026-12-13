export const STORAGE_NS = 'radar_rooms';
export const roomStateKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}_state`;
export const roomVeteransKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}_veterans`;
export const ALL_CHART_WINDOWS = ['5m', '10m', '1h', 'session', 'custom'];

export const FALLBACK_CONFIG = {
    alert_duration_secs: 15, dismiss_on_chat: true, max_pinned_alerts: 4,
    pin_guard: true, pin_admin: true, pin_high_medal: true, pin_returning: true, pin_relation_tail: true, pin_high_value: true,
    medal_level_min: 10, contribution_threshold: 100, cooldown_secs: 0, max_history: 240, reduce_motion: false,
    show_chart: true, default_chart_window: '5m', enabled_chart_windows: '5m,10m,1h,session',
    custom_chart_minutes: 30, chart_cycle_secs: 6, bg_opacity: 0.36, locale: 'auto',
};

const I18N_ROWS = {
    plugin_title: ['进房提示', 'Guest Radar', '入室レーダー'],
    manage_title: ['进房提示 · 参数配置', 'Guest Radar · Settings', '入室レーダー · 設定'],
    room_none: ['未连房间', 'No Room', '未接続'],
    pinned_empty: ['暂无待关注贵宾进房', 'No priority guests yet', '注目の入室待機中'],
    history_empty: ['下拉或滚动查看进房记录…', 'Expand or scroll for visitor history…', '枠を広げるかスクロールで履歴表示…'],
    history_label: ['进房历史', 'History', '入室履歴'],
    jump_latest: ['回到最新 ↑', 'Latest ↑', '最新へ ↑'],
    click_to_sink: ['点击收起并下沉至下方历史流', 'Click to dismiss into history below', 'クリックで下部履歴へ送る'],
    badge_guard_1: ['总督', 'Gov', '総督'], badge_guard_2: ['提督', 'Adm', '提督'], badge_guard_3: ['舰长', 'Cap', '艦長'],
    badge_admin: ['房管', 'Mod', '管理'], badge_vip: ['老粉', 'VIP', '常連'], badge_high_value: ['贵宾', 'Guest+', 'VIP'],
    win_5m: ['5m', '5m', '5分'], win_10m: ['10m', '10m', '10分'], win_1h: ['1h', '1h', '1時間'],
    win_session: ['整场', 'All', '配信全体'], win_custom: ['{m}m', '{m}m', '{m}分'],
    chart_peak: ['峰值 {n}', 'Peak {n}', '最大 {n}'], chart_rate: ['{n}/分', '{n}/m', '{n}/分'],
    btn_clear_room: ['清空当前房间记录', 'Clear Room History', '現ルームの履歴をクリア'],
    toast_cleared: ['已清空本场记录并保留老粉名册', 'Cleared session history (VIP roster kept)', '履歴をクリアしました（常連リスト保持）'],
    sec_rules: ['上方重点栏触发类别', 'Top Priority Zone Categories', '上部注目欄の表示カテゴリ'],
    sec_alert: ['提醒行为与历史流', 'Alert Behavior & History', '通知動作と入室履歴'],
    sec_chart: ['进房热度折线图', 'Entry Heat Sparkline', '入室ヒート折れ線グラフ'],
    sec_appearance: ['外观与语言', 'Appearance & Language', '外観と言語'],
    rule_guard: ['大航海（总督 / 提督 / 舰长）', 'Room Guards (Gov / Adm / Cap)', '大航海（総督 / 提督 / 艦長）'],
    rule_admin: ['本间房管', 'Room Moderators', 'ルーム管理者'],
    rule_high_medal: ['本间高灯牌', 'High Room Medal', '高レベル自枠バッジ'],
    rule_returning: ['老粉回归', 'Returning Veterans', '常連リスナー復帰'],
    rule_relation_tail: ['关系标签', 'Relation Badges', '関係タグ（常連/復帰/新規）'],
    rule_high_value: ['高价值新客', 'High-Value Newcomers', '高価値新規リスナー'],
    lbl_alert_duration: ['顶端停留倒计时 (秒)', 'Pinned Countdown (sec)', 'ピン留めカウントダウン (秒)'],
    lbl_dismiss_on_chat: ['发首条弹幕时提前下沉', 'Sink early on first chat message', '初コメント時に自動で下部へ送る'],
    lbl_max_pinned: ['上方最大同时条数', 'Max Pinned Rows', '上部最大表示件数'],
    lbl_medal_min: ['本房灯牌关注门槛 (级)', 'Room Medal Level Threshold', '自枠バッジレベル閾値'],
    lbl_contrib_min: ['协议价值分阈值（高价值新客）', 'Contribution Value Threshold', 'プロトコル貢献値スコア閾値'],
    lbl_cooldown: ['同观众强提醒冷却 (秒，0=单场一次)', 'Per-User Cooldown (sec, 0=once/session)', '同一ユーザー再通知クールダウン (秒)'],
    lbl_max_history: ['下方历史最大保留条数', 'Max History Rows', '下部履歴の最大保持件数'],
    lbl_reduce_motion: ['减弱动态提示（仅静态颜色区分）', 'Reduce Motion (static color only)', 'モーション軽減（静的カラーのみ）'],
    lbl_show_chart: ['显示进房热度折线图', 'Show Entry Heat Chart', '入室ヒートグラフを表示'],
    lbl_default_win: ['默认时间跨度', 'Default Time Window', 'デフォルト時間幅'],
    lbl_enabled_wins: ['显示的时间跨度 (逗号分隔: 5m,10m,1h,session,custom)', 'Visible Windows (comma-separated)', '表示する時間幅 (カンマ区切り)'],
    lbl_custom_mins: ['自定义时长 (分钟)', 'Custom Duration (min)', 'カスタム時間 (分)'],
    lbl_cycle_secs: ['自动轮播切换间隔 (秒，0=手动)', 'Auto-Cycle Interval (sec, 0=manual)', '自動切替間隔 (秒, 0=手動)'],
    lbl_bg_opacity: ['背景不透明度', 'Background Opacity', '背景不透明度'],
    lbl_locale: ['界面语言', 'Language', '言語'],
};
export const I18N = { 'zh-CN': {}, en: {}, ja: {} };
for (const [k, [zh, en, ja]] of Object.entries(I18N_ROWS)) { I18N['zh-CN'][k] = zh; I18N.en[k] = en; I18N.ja[k] = ja; }

export const resolveLocale = (raw) => Dambo.utils.resolveLocale(raw);
export const tr = (locale, key, vars) => {
    const tpl = (I18N[locale] || I18N['zh-CN'])[key] || I18N['zh-CN'][key] || key;
    return vars ? tpl.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`)) : tpl;
};

export function parseEnabledWindows(raw) {
    const dedup = [...new Set(String(raw || '').split(',').map((s) => s.trim()).filter((s) => ALL_CHART_WINDOWS.includes(s)))];
    return dedup.length ? dedup : ['5m', '10m', '1h', 'session'];
}

export function normalizeConfig(raw) {
    const { clamp } = Dambo.utils;
    const ci = (v, min, max, fb) => Math.round(clamp(v, min, max, fb));
    const c = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    const enabled = parseEnabledWindows(c.enabled_chart_windows);
    return {
        alert_duration_secs: ci(c.alert_duration_secs, 3, 120, 15), dismiss_on_chat: Boolean(c.dismiss_on_chat),
        max_pinned_alerts: ci(c.max_pinned_alerts, 1, 12, 4),
        pin_guard: c.pin_guard !== false, pin_admin: c.pin_admin !== false, pin_high_medal: c.pin_high_medal !== false,
        pin_returning: c.pin_returning !== false, pin_relation_tail: c.pin_relation_tail !== false, pin_high_value: c.pin_high_value !== false,
        medal_level_min: ci(c.medal_level_min, 1, 60, 10), contribution_threshold: ci(c.contribution_threshold, 10, 100000, 100),
        cooldown_secs: ci(c.cooldown_secs, 0, 3600, 0), max_history: ci(c.max_history, 30, 1000, 240),
        reduce_motion: Boolean(c.reduce_motion), show_chart: Boolean(c.show_chart),
        custom_chart_minutes: ci(c.custom_chart_minutes, 1, 720, 30), chart_cycle_secs: ci(c.chart_cycle_secs, 0, 120, 6),
        bg_opacity: clamp(c.bg_opacity, 0, 1, 0.36), enabled_chart_windows: enabled.join(','),
        default_chart_window: enabled.includes(c.default_chart_window) ? c.default_chart_window : enabled[0],
        locale: ['auto', 'zh-CN', 'en', 'ja'].includes(c.locale) ? c.locale : 'auto',
    };
}

export const createBlankRoomState = (roomId) => ({
    room_id: Math.floor(Number(roomId || 0)), started_at: Date.now(), total_enters: 0, key_enters: 0, entry_timestamps: [], history: [],
});

const TAIL_RULES = [[/常来|经常/, '常来'], [/久别|好久|重逢|回归|回访/, '回归'], [/铁粉|挚爱|真爱/, '铁粉'], [/老粉|熟客/, '老粉'], [/新粉|新关注|首次|初来/, '新粉'], [/互动|活跃/, '活跃']];
export const shortenRelationTail = (raw) => { const s = String(raw || '').trim(); if (!s) return ''; for (const [re, lbl] of TAIL_RULES) if (re.test(s)) return lbl; return [...s].slice(0, 3).join(''); };
export const relationTailTone = (tailType, raw) => {
    const s = String(raw || '').trim();
    if (/新粉|新关注|首次|初来/.test(s) || Number(tailType) === 1) return 'fresh';
    if (/久别|好久|重逢|回归|回访/.test(s) || Number(tailType) === 3) return 'special';
    return 'warm';
};
export function normalizeRelationTail(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const icon = typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : null;
    const text = String(raw.text || raw.tail_guide_text || '').trim();
    const tailType = Math.max(0, Math.floor(Number(raw.tail_type || 0)));
    return icon || text ? { icon, text, shortText: shortenRelationTail(text), tailType, tone: relationTailTone(tailType, text) } : null;
}

function resolveTier(info, cfg = FALLBACK_CONFIG) {
    const isHighMedal = info.isRoomMedal && info.medalLevel >= Number(cfg.medal_level_min || 10);
    if ((cfg.pin_guard !== false && info.guardLevel >= 1 && info.guardLevel <= 3) || (cfg.pin_admin !== false && info.isAdmin)) return 'S';
    if ((cfg.pin_high_medal !== false && isHighMedal) || (cfg.pin_returning !== false && info.isReturning)
        || (cfg.pin_relation_tail !== false && Boolean(info.relationTail)) || (cfg.pin_high_value !== false && info.isHighValueNewcomer)) return 'A';
    return 'N';
}

export function classifyGuest(ev, { roomId, veteransSet, config }) {
    const gl = Number(ev.guard_level || 0), mName = String(ev.medal_name || '').trim(), mLv = Number(ev.medal_level || 0);
    const isRoomMedal = Boolean(mName && mLv > 0 && roomId > 0 && Number(ev.medal_room_id || 0) === roomId);
    const uid = Number(ev.uid || 0);
    const base = {
        guardLevel: gl >= 1 && gl <= 3 ? gl : 0, isAdmin: Boolean(ev.is_admin),
        medalName: isRoomMedal ? mName : '', medalLevel: isRoomMedal ? mLv : 0, isRoomMedal,
        isReturning: uid > 0 && veteransSet.has(uid),
        isHighValueNewcomer: Number(ev.contribution || 0) >= Number(config.contribution_threshold || 100),
        relationTail: normalizeRelationTail(ev.relation_tail),
    };
    return { tier: resolveTier(base, config), ...base };
}

export function mergeGuestInfo(prev, next, config) {
    const g = (v) => (v >= 1 && v <= 3 ? v : 0);
    const ga = g(Number(prev.guardLevel || 0)), gb = g(Number(next.guardLevel || 0));
    const pm = Boolean(prev.isRoomMedal && prev.medalName && prev.medalLevel > 0);
    const nm = Boolean(next.isRoomMedal && next.medalName && next.medalLevel > 0);
    const pick = nm && (!pm || next.medalLevel >= prev.medalLevel) ? next : pm ? prev : null;
    const base = {
        guardLevel: ga && gb ? Math.min(ga, gb) : (ga || gb), isAdmin: Boolean(prev.isAdmin || next.isAdmin),
        isRoomMedal: Boolean(pick), medalName: pick ? pick.medalName : '', medalLevel: pick ? pick.medalLevel : 0,
        isReturning: Boolean(prev.isReturning || next.isReturning),
        isHighValueNewcomer: Boolean(prev.isHighValueNewcomer || next.isHighValueNewcomer),
        relationTail: next.relationTail || prev.relationTail || null,
    };
    return { tier: resolveTier(base, config), ...base };
}

export const formatTimeShort = (ts) => Dambo.utils.formatClockTime(ts).slice(0, 5);
