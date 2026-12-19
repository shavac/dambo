export const STORAGE_NS = 'radar_rooms';
export const roomStateKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}_state`;
export const roomVeteransKey = (roomId) => `room_${Math.max(0, Math.floor(Number(roomId || 0)))}_veterans`;
export const ALL_CHART_WINDOWS = ['5m', '10m', '1h', 'session', 'custom'];
export const HOT_HISTORY_LIMIT = 60;
export const PAGE_LIMIT = 50;
export const MAX_COOLDOWN_ENTRIES = 512;

/** Priority-ordered customer categories (higher priority renders closer to top). */
export const GUEST_CATEGORIES = [
    { id: 'guard_1', priority: 90, tier: 'S', pinKey: 'pin_guard_1', durKey: 'dur_guard_1', colorKey: 'color_guard_1', defaultDur: 30, defaultColor: '#fb7185', labelKey: 'cat_guard_1' },
    { id: 'guard_2', priority: 80, tier: 'S', pinKey: 'pin_guard_2', durKey: 'dur_guard_2', colorKey: 'color_guard_2', defaultDur: 25, defaultColor: '#c084fc', labelKey: 'cat_guard_2' },
    { id: 'guard_3', priority: 70, tier: 'S', pinKey: 'pin_guard_3', durKey: 'dur_guard_3', colorKey: 'color_guard_3', defaultDur: 20, defaultColor: '#38bdf8', labelKey: 'cat_guard_3' },
    { id: 'admin', priority: 60, tier: 'S', pinKey: 'pin_admin', durKey: 'dur_admin', colorKey: 'color_admin', defaultDur: 18, defaultColor: '#f59e0b', labelKey: 'cat_admin' },
    { id: 'high_medal', priority: 50, tier: 'A', pinKey: 'pin_high_medal', durKey: 'dur_high_medal', colorKey: 'color_high_medal', defaultDur: 15, defaultColor: '#fbbf24', labelKey: 'cat_high_medal', thresholdKey: 'medal_level_min', min: 1, max: 60, step: 1 },
    { id: 'returning', priority: 40, tier: 'A', pinKey: 'pin_returning', durKey: 'dur_returning', colorKey: 'color_returning', defaultDur: 15, defaultColor: '#f472b6', labelKey: 'cat_returning' },
    { id: 'relation_tail', priority: 35, tier: 'A', pinKey: 'pin_relation_tail', durKey: 'dur_relation_tail', colorKey: 'color_relation_tail', defaultDur: 12, defaultColor: '#818cf8', labelKey: 'cat_relation_tail' },
    { id: 'high_value', priority: 30, tier: 'A', pinKey: 'pin_high_value', durKey: 'dur_high_value', colorKey: 'color_high_value', defaultDur: 15, defaultColor: '#10b981', labelKey: 'cat_high_value', thresholdKey: 'contribution_threshold', min: 10, max: 100000, step: 10 },
];

export const CATEGORY_BY_ID = Object.fromEntries(GUEST_CATEGORIES.map((c) => [c.id, c]));

export const FALLBACK_CONFIG = {
    bg_opacity: 0.3, font_family: '', chart_font_size: 9, pinned_font_size: 11, history_font_size: 10,
    text_shadow_strength: 'medium', text_shadow_color: '#000000',
    show_pinned_zone: false, show_other_room_medal: false, max_pinned_alerts: 4, dismiss_on_chat: true,
    medal_level_min: 10, contribution_threshold: 100,
    cooldown_secs: 0, max_history: 240, reduce_motion: false,
    show_chart: true, default_chart_window: '5m', enabled_chart_windows: '5m,10m,1h,session',
    custom_chart_minutes: 30, chart_cycle_secs: 6, locale: 'auto',
    ...Object.fromEntries(GUEST_CATEGORIES.flatMap((c) => [
        [c.pinKey, true], [c.durKey, c.defaultDur], [c.colorKey, c.defaultColor],
    ])),
};

const I18N_ROWS = {
    plugin_title: ['访客雷达', 'Guest Radar', 'ゲストレーダー'],
    manage_title: ['访客雷达 · 参数配置', 'Guest Radar · Settings', 'ゲストレーダー · 設定'],
    room_none: ['未连房间', 'No Room', '未接続'],
    room_label: ['当前监听房间', 'Monitoring Room', '監視中のルーム'],
    history_empty: ['拉长窗口或滚动查看访客记录', 'Expand or scroll for visitor history', '枠を広げるかスクロールで履歴表示'],
    history_label: ['进房历史', 'History', '入室履歴'],
    back_to_top: ['回到顶部最新', 'Back to top', '先頭（最新）へ戻る'],
    click_to_sink: ['点击下沉至下方历史流', 'Click to dismiss into history', 'クリックで下部履歴へ送る'],
    badge_guard_1: ['总督', 'Gov', '総督'], badge_guard_2: ['提督', 'Adm', '提督'], badge_guard_3: ['舰长', 'Cap', '艦長'],
    badge_admin: ['房管', 'Mod', '管理'], badge_vip: ['老粉', 'VIP', '常連'], badge_high_value: ['贵宾', 'Guest+', 'VIP'],
    win_5m: ['5m', '5m', '5分'], win_10m: ['10m', '10m', '10分'], win_1h: ['1h', '1h', '1時間'],
    win_session: ['整场', 'All', '配信全体'], win_custom: ['{m}m', '{m}m', '{m}分'],
    chart_peak: ['峰值 {n}', 'Peak {n}', '最大 {n}'], chart_rate: ['{n}/分', '{n}/m', '{n}/分'],
    btn_clear_room: ['清空当前房间记录', 'Clear Room History', '現ルームの履歴をクリア'],
    btn_clear_armed: ['再次点击确认清空', 'Click again to clear', 'もう一度押して確定'],
    toast_cleared: ['已清空本场记录并保留老粉名册', 'Cleared session history (VIP roster kept)', '履歴をクリアしました（常連保持）'],
    sec_categories: ['高价值展示区 · 客户分类优先级配置（自上而下按价值排序）', 'Priority Zone · Customer Categories (Sorted by Value)', '上部注目エリア · 顧客カテゴリ設定（価値優先順）'],
    col_priority: ['优先级 / 客户分类', 'Priority / Category', '優先度 / カテゴリ'],
    col_pin: ['高价值区显示', 'Show at Top', '上部表示'],
    col_dur: ['停留时间 (秒)', 'Stay (sec)', '表示時間 (秒)'],
    col_color: ['专属颜色', 'Color', '専用カラー'],
    col_threshold: ['触发门槛', 'Threshold', 'しきい値'],
    cat_guard_1: ['大航海 · 总督', 'Guard · Governor', '大航海 · 総督'],
    cat_guard_2: ['大航海 · 提督', 'Guard · Admiral', '大航海 · 提督'],
    cat_guard_3: ['大航海 · 舰长', 'Guard · Captain', '大航海 · 艦長'],
    cat_admin: ['本间房管', 'Room Moderator', 'ルーム管理者'],
    cat_high_medal: ['本间高灯牌', 'High Room Medal', '高レベル自枠バッジ'],
    cat_returning: ['老粉回归', 'Returning Veteran', '常連リスナー復帰'],
    cat_relation_tail: ['官方互动徽标', 'Interaction Badge', '交流バッジ'],
    cat_high_value: ['高价值新客', 'High-Value Newcomer', '高価値新規ゲスト'],
    hint_medal: ['级以上', 'Lv+', 'Lv以上'],
    hint_contrib: ['价值分以上', 'Score+', 'スコア以上'],
    sec_alert: ['高价值区与历史流行为', 'Priority Zone & History Behavior', '注目エリアと履歴の動作'],
    sec_appearance: ['通透度与外观', 'Transparency & Appearance', '透明度と外観'],
    sec_chart: ['进房热度折线图（可选）', 'Entry Heat Sparkline (Optional)', '入室ヒートグラフ（任意）'],
    lbl_show_pinned_zone: ['显示上方高价值用户提示区', 'Show Top High-Value Alert Zone', '上部高価値通知エリアを表示'],
    lbl_show_other_room_medal: ['显示非本房间粉丝牌', 'Show Other-Room Fan Medals', '他ルームのファンバッジを表示'],
    lbl_max_pinned: ['高价值区最大展示条数', 'Max Priority Rows', '上部最大表示件数'],
    lbl_dismiss_on_chat: ['观众发首条弹幕时提前下沉', 'Sink early on first chat message', '初コメント時に自動で下部へ送る'],
    lbl_cooldown: ['同观众强提醒冷却 (秒，0=单场一次)', 'Per-User Cooldown (sec, 0=once/session)', '同一ユーザー再通知クールダウン (秒)'],
    lbl_max_history: ['下方历史流最大保留条数', 'Max History Rows', '下部履歴の最大保持件数'],
    lbl_reduce_motion: ['减弱动态提示（仅静态颜色区分）', 'Reduce Motion (static color only)', 'モーション軽減（静的カラーのみ）'],
    lbl_bg_opacity: ['背景不透明度（越低越通透）', 'Background Opacity', '背景不透明度'],
    lbl_font_family: ['自定义字体（留空跟随系统）', 'Custom Font Family (blank = system)', 'カスタムフォント（空欄でシステム既定）'],
    lbl_chart_fs: ['折线图区域字号 (px)', 'Chart Area Font Size (px)', 'グラフ領域フォントサイズ (px)'],
    lbl_pinned_fs: ['重点关注区字号 (px)', 'Priority Zone Font Size (px)', '注目エリアフォントサイズ (px)'],
    lbl_history_fs: ['历史流区域字号 (px)', 'History Stream Font Size (px)', '履歴エリアフォントサイズ (px)'],
    lbl_text_shadow_strength: ['字体阴影强度', 'Text Shadow Strength', '文字影の強さ'],
    lbl_text_shadow_color: ['字体阴影颜色', 'Text Shadow Color', '文字影の色'],
    shadow_none: ['无阴影', 'None', 'なし'],
    shadow_soft: ['柔和', 'Soft', '弱め'],
    shadow_medium: ['标准', 'Medium', '標準'],
    shadow_strong: ['强烈', 'Strong', '強め'],
    lbl_locale: ['界面语言', 'Language', '言語'],
    lbl_show_chart: ['显示进房热度折线图', 'Show Entry Heat Chart', '入室ヒートグラフを表示'],
    lbl_default_win: ['默认时间跨度', 'Default Time Window', 'デフォルト時間幅'],
    lbl_enabled_wins: ['启用的时间跨度 (逗号分隔)', 'Enabled Windows (comma-separated)', '表示する時間幅 (カンマ区切り)'],
    lbl_custom_mins: ['自定义时长 (分钟)', 'Custom Duration (min)', 'カスタム時間 (分)'],
    lbl_cycle_secs: ['自动轮播切换间隔 (秒，0=手动)', 'Auto-Cycle Interval (sec, 0=manual)', '自動切替間隔 (秒, 0=手動)'],
};

export const I18N = { 'zh-CN': {}, en: {}, ja: {} };
for (const [k, [zh, en, ja]] of Object.entries(I18N_ROWS)) { I18N['zh-CN'][k] = zh; I18N.en[k] = en; I18N.ja[k] = ja; }

export const resolveLocale = (raw) => Dambo.utils.resolveLocale(raw);
export const tr = (locale, key, vars) => {
    const tpl = (I18N[locale] || I18N['zh-CN'])[key] || I18N['zh-CN'][key] || key;
    return vars ? tpl.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`)) : tpl;
};

export function hexToAccent(hex, fallback = '#38bdf8') {
    const h = Dambo.utils.normalizeHexColor(hex, fallback);
    return {
        hex: h,
        rgb: `${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)}`,
    };
}

export function buildTextShadow(strength, color) {
    if (strength === 'none') return 'none';
    const { rgb } = hexToAccent(color, '#000000');
    if (strength === 'soft') return `0 1px 2px rgba(${rgb}, 0.55)`;
    if (strength === 'strong') return `0 1px 2px rgba(${rgb}, 0.96), 0 0 5px rgba(${rgb}, 0.85), 0 0 10px rgba(${rgb}, 0.55)`;
    return `0 1px 2px rgba(${rgb}, 0.88), 0 0 4px rgba(${rgb}, 0.55)`;
}

export function parseEnabledWindows(raw) {
    const dedup = [...new Set(String(raw || '').split(',').map((s) => s.trim()).filter((s) => ALL_CHART_WINDOWS.includes(s)))];
    return dedup.length ? dedup : ['5m', '10m', '1h', 'session'];
}

export function normalizeConfig(raw) {
    const { clamp, normalizeHexColor } = Dambo.utils;
    const ci = (v, min, max, fb) => Math.round(clamp(v, min, max, fb));
    const src = raw && typeof raw === 'object' ? raw : {};
    const c = { ...FALLBACK_CONFIG, ...src };
    const enabled = parseEnabledWindows(c.enabled_chart_windows);
    const legacyGuard = src.pin_guard;
    const legacyDur = src.alert_duration_secs !== undefined ? ci(src.alert_duration_secs, 3, 180, 15) : null;

    const out = {
        bg_opacity: clamp(c.bg_opacity, 0, 1, 0.3),
        font_family: String(c.font_family || '').trim().slice(0, 120),
        chart_font_size: ci(c.chart_font_size, 8, 16, 9),
        pinned_font_size: ci(c.pinned_font_size, 9, 20, 11),
        history_font_size: ci(c.history_font_size, 8, 18, 10),
        text_shadow_strength: ['none', 'soft', 'medium', 'strong'].includes(c.text_shadow_strength) ? c.text_shadow_strength : 'medium',
        text_shadow_color: normalizeHexColor(c.text_shadow_color, '#000000'),
        show_pinned_zone: Boolean(c.show_pinned_zone),
        show_other_room_medal: Boolean(c.show_other_room_medal),
        max_pinned_alerts: ci(c.max_pinned_alerts, 1, 12, 4),
        dismiss_on_chat: Boolean(c.dismiss_on_chat),
        medal_level_min: ci(c.medal_level_min, 1, 60, 10),
        contribution_threshold: ci(c.contribution_threshold, 10, 100000, 100),
        cooldown_secs: ci(c.cooldown_secs, 0, 3600, 0),
        max_history: ci(c.max_history, 30, 1000, 240),
        reduce_motion: Boolean(c.reduce_motion),
        show_chart: Boolean(c.show_chart),
        custom_chart_minutes: ci(c.custom_chart_minutes, 1, 720, 30),
        chart_cycle_secs: ci(c.chart_cycle_secs, 0, 120, 6),
        enabled_chart_windows: enabled.join(','),
        default_chart_window: enabled.includes(c.default_chart_window) ? c.default_chart_window : enabled[0],
        locale: ['auto', 'zh-CN', 'en', 'ja'].includes(c.locale) ? c.locale : 'auto',
    };
    for (const cat of GUEST_CATEGORIES) {
        const rawPin = src[cat.pinKey] !== undefined ? src[cat.pinKey]
            : (cat.id.startsWith('guard_') && legacyGuard !== undefined ? legacyGuard : true);
        const rawDur = src[cat.durKey] !== undefined ? src[cat.durKey] : (legacyDur ?? cat.defaultDur);
        out[cat.pinKey] = rawPin !== false;
        out[cat.durKey] = ci(rawDur, 3, 180, cat.defaultDur);
        out[cat.colorKey] = normalizeHexColor(src[cat.colorKey], cat.defaultColor);
    }
    return out;
}

export const createBlankRoomState = (roomId) => ({
    room_id: Math.floor(Number(roomId || 0)), started_at: Date.now(), total_enters: 0, key_enters: 0, entry_timestamps: [], history: [],
});

export function relationTailTone(tailType, raw) {
    const s = String(raw || '').trim();
    if (/新粉|新关注|首次|初来/.test(s) || Number(tailType) === 1) return 'fresh';
    if (/久别|好久|重逢|回归|回访/.test(s) || Number(tailType) === 3) return 'special';
    return 'warm';
}
export function normalizeRelationTail(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const icon = typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : null;
    const text = String(raw.text || raw.tail_guide_text || '').trim();
    const tailType = Math.max(0, Math.floor(Number(raw.tail_type || 0)));
    return icon || text ? { icon, text, tailType, tone: relationTailTone(tailType, text) } : null;
}

/** Match the highest-value category for a guest (respecting per-category enable toggles). */
export function resolveGuestCategory(info, cfg = FALLBACK_CONFIG) {
    const checks = {
        guard_1: info.guardLevel === 1,
        guard_2: info.guardLevel === 2,
        guard_3: info.guardLevel === 3,
        admin: Boolean(info.isAdmin),
        high_medal: Boolean(info.isRoomMedal && info.medalLevel >= Number(cfg.medal_level_min || 10)),
        returning: Boolean(info.isReturning),
        relation_tail: Boolean(info.relationTail),
        high_value: Boolean(info.isHighValueNewcomer),
    };
    for (const cat of GUEST_CATEGORIES) {
        if (checks[cat.id] && cfg[cat.pinKey] !== false) {
            return {
                categoryId: cat.id,
                priority: cat.priority,
                tier: cat.tier,
                durationSecs: Number(cfg[cat.durKey] || cat.defaultDur),
                accent: hexToAccent(cfg[cat.colorKey], cat.defaultColor),
            };
        }
    }
    // Even if not pinned in top zone, keep subtle identity color in history if guest has a recognized status
    const subtle = GUEST_CATEGORIES.find((cat) => checks[cat.id]);
    return {
        categoryId: null,
        priority: 0,
        tier: 'N',
        durationSecs: 0,
        accent: subtle ? hexToAccent(cfg[subtle.colorKey], subtle.defaultColor) : null,
    };
}

export function classifyGuest(ev, { roomId, veteransSet, config }) {
    const gl = Number(ev.guard_level || 0), mName = String(ev.medal_name || '').trim(), mLv = Number(ev.medal_level || 0);
    const mRoomId = Number(ev.medal_room_id || 0);
    const hasMedal = Boolean(mName && mLv > 0);
    const isRoomMedal = Boolean(hasMedal && roomId > 0 && mRoomId === roomId);
    const isOtherRoomMedal = Boolean(mRoomId > 0 && roomId > 0 && mRoomId !== roomId);
    const uid = Number(ev.uid || 0);
    const base = {
        guardLevel: (!isOtherRoomMedal && gl >= 1 && gl <= 3) ? gl : 0, isAdmin: Boolean(ev.is_admin),
        medalName: hasMedal ? mName : '', medalLevel: hasMedal ? mLv : 0, medalColors: hasMedal ? (ev.medal_colors || null) : null, isRoomMedal,
        isReturning: uid > 0 && veteransSet.has(uid),
        isHighValueNewcomer: Number(ev.contribution || 0) >= Number(config.contribution_threshold || 100),
        relationTail: normalizeRelationTail(ev.relation_tail),
    };
    return { ...base, ...resolveGuestCategory(base, config) };
}

export function mergeGuestInfo(prev, next, config) {
    const g = (v) => (v >= 1 && v <= 3 ? v : 0);
    const ga = g(Number(prev.guardLevel || 0)), gb = g(Number(next.guardLevel || 0));
    const hasPrev = Boolean(prev.medalName && prev.medalLevel > 0);
    const hasNext = Boolean(next.medalName && next.medalLevel > 0);
    const pm = Boolean(hasPrev && prev.isRoomMedal);
    const nm = Boolean(hasNext && next.isRoomMedal);
    const pick = nm && (!pm || next.medalLevel >= prev.medalLevel) ? next
        : pm ? prev
        : hasNext && (!hasPrev || next.medalLevel >= prev.medalLevel) ? next
        : hasPrev ? prev : null;
    const base = {
        guardLevel: ga && gb ? Math.min(ga, gb) : (ga || gb), isAdmin: Boolean(prev.isAdmin || next.isAdmin),
        isRoomMedal: Boolean(pick?.isRoomMedal), medalName: pick ? pick.medalName : '', medalLevel: pick ? pick.medalLevel : 0, medalColors: pick ? (pick.medalColors || null) : null,
        isReturning: Boolean(prev.isReturning || next.isReturning),
        isHighValueNewcomer: Boolean(prev.isHighValueNewcomer || next.isHighValueNewcomer),
        relationTail: next.relationTail || prev.relationTail || null,
    };
    return { ...base, ...resolveGuestCategory(base, config) };
}

export function sortPinnedAlerts(list) {
    return list.sort((a, b) => {
        const dp = Number(b.priority || 0) - Number(a.priority || 0);
        if (dp !== 0) return dp;
        if (a.categoryId === 'high_medal' && b.categoryId === 'high_medal') {
            const dm = Number(b.medalLevel || 0) - Number(a.medalLevel || 0);
            if (dm !== 0) return dm;
        }
        return Number(b.enteredAt || b.ts || 0) - Number(a.enteredAt || a.ts || 0);
    });
}

export const formatTimeShort = (ts) => Dambo.utils.formatClockTime(ts).slice(0, 5);
