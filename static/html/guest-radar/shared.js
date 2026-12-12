export const STORAGE_NS = 'radar_rooms';

export function roomStateKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_state` : 'room_0_state';
}

export function roomVeteransKey(roomId) {
    const id = Math.floor(Number(roomId || 0));
    return id > 0 ? `room_${id}_veterans` : 'room_0_veterans';
}

export const ALL_CHART_WINDOWS = ['5m', '10m', '1h', 'session', 'custom'];

export const FALLBACK_CONFIG = {
    alert_duration_secs: 15,
    dismiss_on_chat: true,
    max_pinned_alerts: 4,
    pin_guard: true,
    pin_admin: true,
    pin_high_medal: true,
    pin_returning: true,
    pin_relation_tail: true,
    pin_high_value: true,
    medal_level_min: 10,
    contribution_threshold: 100,
    cooldown_secs: 0,
    max_history: 240,
    reduce_motion: false,
    show_chart: true,
    default_chart_window: '5m',
    enabled_chart_windows: '5m,10m,1h,session',
    custom_chart_minutes: 30,
    chart_cycle_secs: 6,
    bg_opacity: 0.36,
    locale: 'auto',
};

export const I18N = {
    'zh-CN': {
        plugin_title: '进房提示',
        manage_title: '进房提示 · 参数配置',
        ws_online: '在线',
        ws_offline: '重连',
        room_none: '未连房间',
        pinned_empty: '暂无待关注贵宾进房',
        history_empty: '下拉或滚动查看进房记录…',
        history_label: '进房历史',
        jump_latest: '回到最新 ↓',
        total_enters: '{count} 进房',
        key_enters: '{count} 重点',
        click_to_sink: '点击收起并下沉至下方历史流',
        badge_guard_1: '总督',
        badge_guard_2: '提督',
        badge_guard_3: '舰长',
        badge_admin: '房管',
        badge_vip: '老粉',
        badge_high_value: '贵宾',
        badge_sunk: '已阅',
        win_5m: '5m',
        win_10m: '10m',
        win_1h: '1h',
        win_session: '整场',
        win_custom: '{m}m',
        chart_peak: '峰值 {n}',
        chart_rate: '{n}/分',
        btn_save: '保存配置',
        btn_reset: '恢复默认',
        btn_clear_room: '清空当前房间记录',
        btn_copy_url: '复制浏览器源',
        toast_saved: '配置已保存并同步',
        toast_reset: '已恢复默认配置',
        toast_cleared: '已清空本场记录并保留老粉名册',
        toast_copied: '已复制链接',
        sec_rules: '上方重点栏触发类别',
        sec_rules_desc: '勾选需要在上方重点栏高亮提醒的观众类别；未勾选的类别仅记录在下方历史流中。',
        rule_guard: '大航海（总督 / 提督 / 舰长）',
        rule_guard_desc: '本房间在舰贵宾进房时立即置顶提醒',
        rule_admin: '本间房管',
        rule_admin_desc: '本房间管理员进房提醒',
        rule_high_medal: '本间高灯牌',
        rule_high_medal_desc: '佩戴本房灯牌且等级达到设定门槛',
        rule_returning: '老粉回归',
        rule_returning_desc: '本场或历史记录中有互动的熟客观众',
        rule_relation_tail: '关系标签',
        rule_relation_tail_desc: '带有「常来 / 回归 / 新粉」等互动关系标签',
        rule_high_value: '高价值新客',
        rule_high_value_desc: '协议进房价值估算分达到设定阈值',
        lbl_threshold_lv: '门槛等级 ≥',
        lbl_threshold_score: '价值分 ≥',
        sec_alert: '提醒行为与历史流',
        sec_tier: '观众分级与防刷屏冷却',
        sec_chart: '进房热度折线图',
        sec_appearance: '外观与语言',
        lbl_alert_duration: '顶端停留倒计时 (秒)',
        lbl_dismiss_on_chat: '发首条弹幕时提前下沉',
        lbl_max_pinned: '上方最大同时条数',
        lbl_medal_min: '本房灯牌关注门槛 (级)',
        lbl_contrib_min: '协议价值分阈值（高价值新客）',
        lbl_cooldown: '同观众强提醒冷却 (秒，0=单场一次)',
        lbl_max_history: '下方历史最大保留条数',
        lbl_reduce_motion: '减弱动态提示（仅静态颜色区分）',
        lbl_show_chart: '显示进房热度折线图',
        lbl_default_win: '默认时间跨度',
        lbl_enabled_wins: '显示的时间跨度',
        lbl_custom_mins: '自定义时长 (分钟)',
        lbl_cycle_secs: '自动轮播切换间隔 (秒，0=手动)',
        lbl_bg_opacity: '背景不透明度',
        lbl_locale: '界面语言',
        opt_win_5m: '5 分钟',
        opt_win_10m: '10 分钟',
        opt_win_1h: '1 小时',
        opt_win_session: '整场',
        opt_win_custom: '自定义时长',
        opt_loc_auto: '自动跟随',
        scene_preset_chat: '杂谈',
        scene_preset_game: '游戏',
        scene_preset_sing: '歌回',
        scene_preset_watch: '鉴赏',
        scene_preset_dashboard: '仪表台',
    },
    en: {
        plugin_title: 'Guest Radar',
        manage_title: 'Guest Radar · Settings',
        ws_online: 'Live',
        ws_offline: 'Sync…',
        room_none: 'No Room',
        pinned_empty: 'No priority guests yet',
        history_empty: 'Expand or scroll for visitor history…',
        history_label: 'History',
        jump_latest: 'Latest ↓',
        total_enters: '{count} visits',
        key_enters: '{count} VIP',
        click_to_sink: 'Click to dismiss into history below',
        badge_guard_1: 'Gov',
        badge_guard_2: 'Adm',
        badge_guard_3: 'Cap',
        badge_admin: 'Mod',
        badge_vip: 'VIP',
        badge_high_value: 'Guest+',
        badge_sunk: 'Done',
        win_5m: '5m',
        win_10m: '10m',
        win_1h: '1h',
        win_session: 'All',
        win_custom: '{m}m',
        chart_peak: 'Peak {n}',
        chart_rate: '{n}/m',
        btn_save: 'Save Settings',
        btn_reset: 'Reset Defaults',
        btn_clear_room: 'Clear Room History',
        btn_copy_url: 'Copy Browser Source',
        toast_saved: 'Settings saved & synced',
        toast_reset: 'Defaults restored',
        toast_cleared: 'Cleared session history (VIP roster kept)',
        toast_copied: 'Copied URL',
        sec_rules: 'Top Priority Zone Categories',
        sec_rules_desc: 'Choose which viewer types trigger the top priority bar. Unchecked types still appear in the history stream below.',
        rule_guard: 'Room Guards (Gov / Adm / Cap)',
        rule_guard_desc: 'Highlight current-room guards upon entry',
        rule_admin: 'Room Moderators',
        rule_admin_desc: 'Highlight current-room moderators',
        rule_high_medal: 'High Room Medal',
        rule_high_medal_desc: 'Current-room medal at or above level threshold',
        rule_returning: 'Returning Veterans',
        rule_returning_desc: 'Known viewers from current or past sessions',
        rule_relation_tail: 'Relation Badges',
        rule_relation_tail_desc: 'Viewers carrying frequent / returning / newcomer tags',
        rule_high_value: 'High-Value Newcomers',
        rule_high_value_desc: 'Protocol contribution grade at or above threshold',
        lbl_threshold_lv: 'Min Lv ≥',
        lbl_threshold_score: 'Score ≥',
        sec_alert: 'Alert Behavior & History',
        sec_tier: 'Guest Tiering & Cooldown',
        sec_chart: 'Entry Heat Sparkline',
        sec_appearance: 'Appearance & Language',
        lbl_alert_duration: 'Pinned Countdown (sec)',
        lbl_dismiss_on_chat: 'Sink early on first chat message',
        lbl_max_pinned: 'Max Pinned Rows',
        lbl_medal_min: 'Room Medal Level Threshold',
        lbl_contrib_min: 'Contribution Value Threshold',
        lbl_cooldown: 'Per-User Cooldown (sec, 0=once/session)',
        lbl_max_history: 'Max History Rows',
        lbl_reduce_motion: 'Reduce Motion (static color only)',
        lbl_show_chart: 'Show Entry Heat Chart',
        lbl_default_win: 'Default Time Window',
        lbl_enabled_wins: 'Visible Time Windows',
        lbl_custom_mins: 'Custom Duration (min)',
        lbl_cycle_secs: 'Auto-Cycle Interval (sec, 0=manual)',
        lbl_bg_opacity: 'Background Opacity',
        lbl_locale: 'Language',
        opt_win_5m: '5 Minutes',
        opt_win_10m: '10 Minutes',
        opt_win_1h: '1 Hour',
        opt_win_session: 'Full Session',
        opt_win_custom: 'Custom',
        opt_loc_auto: 'Auto',
        scene_preset_chat: 'Chat',
        scene_preset_game: 'Game',
        scene_preset_sing: 'Sing',
        scene_preset_watch: 'Watch',
        scene_preset_dashboard: 'Dashboard',
    },
    ja: {
        plugin_title: '入室レーダー',
        manage_title: '入室レーダー · 設定',
        ws_online: '接続中',
        ws_offline: '再接続',
        room_none: '未接続',
        pinned_empty: '注目の入室待機中',
        history_empty: '枠を広げるかスクロールで履歴表示…',
        history_label: '入室履歴',
        jump_latest: '最新へ ↓',
        total_enters: '{count} 入室',
        key_enters: '{count} 注目',
        click_to_sink: 'クリックで下部履歴へ送る',
        badge_guard_1: '総督',
        badge_guard_2: '提督',
        badge_guard_3: '艦長',
        badge_admin: '管理',
        badge_vip: '常連',
        badge_high_value: 'VIP',
        badge_sunk: '確認済',
        win_5m: '5分',
        win_10m: '10分',
        win_1h: '1時間',
        win_session: '配信全体',
        win_custom: '{m}分',
        chart_peak: '最大 {n}',
        chart_rate: '{n}/分',
        btn_save: '設定を保存',
        btn_reset: '初期値に戻す',
        btn_clear_room: '現ルームの履歴をクリア',
        btn_copy_url: 'ブラウザソースをコピー',
        toast_saved: '設定を保存・同期しました',
        toast_reset: 'デフォルト設定に戻しました',
        toast_cleared: '履歴をクリアしました（常連リスト保持）',
        toast_copied: 'URL をコピーしました',
        sec_rules: '上部注目欄の表示カテゴリ',
        sec_rules_desc: '上部ピン留め通知に表示する視聴者カテゴリを選択します。オフのカテゴリは下部履歴のみに記録されます。',
        rule_guard: '大航海（総督 / 提督 / 艦長）',
        rule_guard_desc: '自枠の大航海メンバー入室時に上部通知',
        rule_admin: 'ルーム管理者',
        rule_admin_desc: '自枠のモデレーター入室時に通知',
        rule_high_medal: '高レベル自枠バッジ',
        rule_high_medal_desc: '設定レベル以上の自枠バッジを着用',
        rule_returning: '常連リスナー復帰',
        rule_returning_desc: '過去・本配信で交流履歴のある常連視聴者',
        rule_relation_tail: '関係タグ（常連/復帰/新規）',
        rule_relation_tail_desc: '配信者との関係ラベル付き視聴者',
        rule_high_value: '高価値新規リスナー',
        rule_high_value_desc: 'プロトコル貢献値スコアが閾値以上',
        lbl_threshold_lv: 'レベル ≥',
        lbl_threshold_score: 'スコア ≥',
        sec_alert: '通知動作と入室履歴',
        sec_tier: '視聴者ランク判定とクールダウン',
        sec_chart: '入室ヒート折れ線グラフ',
        sec_appearance: '外観と言語',
        lbl_alert_duration: 'ピン留めカウントダウン (秒)',
        lbl_dismiss_on_chat: '初コメント時に自動で下部へ送る',
        lbl_max_pinned: '上部最大表示件数',
        lbl_medal_min: '自枠バッジレベル閾値',
        lbl_contrib_min: 'プロトコル貢献値スコア閾値',
        lbl_cooldown: '同一ユーザー再通知クールダウン (秒, 0=配信中1回)',
        lbl_max_history: '下部履歴の最大保持件数',
        lbl_reduce_motion: 'モーション軽減（静的カラーのみ）',
        lbl_show_chart: '入室ヒートグラフを表示',
        lbl_default_win: 'デフォルト時間幅',
        lbl_enabled_wins: '表示する時間幅',
        lbl_custom_mins: 'カスタム時間 (分)',
        lbl_cycle_secs: '自動切替間隔 (秒, 0=手動)',
        lbl_bg_opacity: '背景不透明度',
        lbl_locale: '言語',
        opt_win_5m: '5 分',
        opt_win_10m: '10 分',
        opt_win_1h: '1 時間',
        opt_win_session: '配信全体',
        opt_win_custom: 'カスタム',
        opt_loc_auto: '自動',
        scene_preset_chat: '雑談',
        scene_preset_game: 'ゲーム',
        scene_preset_sing: '歌枠',
        scene_preset_watch: '同時視聴',
        scene_preset_dashboard: '配信ダッシュボード',
    },
};

export function resolveLocale(raw) {
    const pick = (v) => {
        const s = String(v || '').trim().toLowerCase();
        if (s.startsWith('en')) return 'en';
        if (s.startsWith('ja')) return 'ja';
        if (s.startsWith('zh')) return 'zh-CN';
        return null;
    };
    const explicit = pick(raw);
    if (explicit) return explicit;
    return pick(document?.documentElement?.dataset?.damboLocale) || pick(navigator?.language) || 'zh-CN';
}

export function tr(locale, key, vars) {
    const dict = I18N[locale] || I18N['zh-CN'];
    const tpl = dict[key] || I18N['zh-CN'][key] || key;
    if (!vars) return tpl;
    return tpl.replace(/\{(\w+)\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`));
}

export function parseEnabledWindows(raw) {
    const list = String(raw || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => ALL_CHART_WINDOWS.includes(s));
    const dedup = [...new Set(list)];
    return dedup.length > 0 ? dedup : ['5m', '10m', '1h', 'session'];
}

export function normalizeConfig(raw) {
    const cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    const clampInt = (v, min, max, fb) => {
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
    };
    const clampFloat = (v, min, max, fb) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
    };
    cfg.alert_duration_secs = clampInt(cfg.alert_duration_secs, 3, 120, FALLBACK_CONFIG.alert_duration_secs);
    cfg.dismiss_on_chat = Boolean(cfg.dismiss_on_chat);
    cfg.max_pinned_alerts = clampInt(cfg.max_pinned_alerts, 1, 12, FALLBACK_CONFIG.max_pinned_alerts);
    cfg.pin_guard = cfg.pin_guard !== false;
    cfg.pin_admin = cfg.pin_admin !== false;
    cfg.pin_high_medal = cfg.pin_high_medal !== false;
    cfg.pin_returning = cfg.pin_returning !== false;
    cfg.pin_relation_tail = cfg.pin_relation_tail !== false;
    cfg.pin_high_value = cfg.pin_high_value !== false;
    cfg.medal_level_min = clampInt(cfg.medal_level_min, 1, 60, FALLBACK_CONFIG.medal_level_min);
    cfg.contribution_threshold = clampInt(cfg.contribution_threshold, 10, 100000, FALLBACK_CONFIG.contribution_threshold);
    cfg.cooldown_secs = clampInt(cfg.cooldown_secs, 0, 3600, FALLBACK_CONFIG.cooldown_secs);
    cfg.max_history = clampInt(cfg.max_history, 30, 1000, FALLBACK_CONFIG.max_history);
    cfg.reduce_motion = Boolean(cfg.reduce_motion);
    cfg.show_chart = Boolean(cfg.show_chart);
    cfg.custom_chart_minutes = clampInt(cfg.custom_chart_minutes, 1, 720, FALLBACK_CONFIG.custom_chart_minutes);
    cfg.chart_cycle_secs = clampInt(cfg.chart_cycle_secs, 0, 120, FALLBACK_CONFIG.chart_cycle_secs);
    cfg.bg_opacity = clampFloat(cfg.bg_opacity, 0, 1, FALLBACK_CONFIG.bg_opacity);
    const enabled = parseEnabledWindows(cfg.enabled_chart_windows);
    cfg.enabled_chart_windows = enabled.join(',');
    cfg.default_chart_window = enabled.includes(cfg.default_chart_window) ? cfg.default_chart_window : enabled[0];
    cfg.locale = ['auto', 'zh-CN', 'en', 'ja'].includes(cfg.locale) ? cfg.locale : 'auto';
    return cfg;
}

export function createBlankRoomState(roomId) {
    return {
        room_id: Math.floor(Number(roomId || 0)),
        started_at: Date.now(),
        total_enters: 0,
        key_enters: 0,
        // Compact timestamp array (ms) of all entry events for multi-window sparkline bucketing
        entry_timestamps: [],
        // History records (newest first): regular visitors + sunken VIP/key alerts
        history: [],
    };
}

export function shortenRelationTail(rawText) {
    const s = String(rawText || '').trim();
    if (!s) return '';
    const rules = [
        [/常来|经常/, '常来'],
        [/久别|好久|重逢|回归|回访/, '回归'],
        [/铁粉|挚爱|真爱/, '铁粉'],
        [/老粉|熟客/, '老粉'],
        [/新粉|新关注|首次|初来/, '新粉'],
        [/互动|活跃/, '活跃'],
    ];
    for (const [re, shortLabel] of rules) {
        if (re.test(s)) return shortLabel;
    }
    return [...s].slice(0, 3).join('');
}

export function relationTailTone(tailType, rawText) {
    const s = String(rawText || '').trim();
    if (/新粉|新关注|首次|初来/.test(s)) return 'fresh';
    if (/久别|好久|重逢|回归|回访/.test(s)) return 'special';
    if (Number(tailType || 0) === 1) return 'fresh';
    if (Number(tailType || 0) === 3) return 'special';
    return 'warm';
}

export function normalizeRelationTail(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const icon = typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim() : null;
    const text = String(raw.text || raw.tail_guide_text || '').trim();
    const tailType = Math.max(0, Math.floor(Number(raw.tail_type || 0)));
    if (!icon && !text) return null;
    return {
        icon,
        text,
        shortText: shortenRelationTail(text),
        tailType,
        tone: relationTailTone(tailType, text),
    };
}

function resolveTier(info, config) {
    const cfg = config || FALLBACK_CONFIG;
    const isHighMedal = info.isRoomMedal && info.medalLevel >= Number(cfg.medal_level_min || 10);
    if (cfg.pin_guard !== false && info.guardLevel >= 1 && info.guardLevel <= 3) return 'S';
    if (cfg.pin_admin !== false && info.isAdmin) return 'S';
    if (
        (cfg.pin_high_medal !== false && isHighMedal) ||
        (cfg.pin_returning !== false && info.isReturning) ||
        (cfg.pin_relation_tail !== false && Boolean(info.relationTail)) ||
        (cfg.pin_high_value !== false && info.isHighValueNewcomer)
    ) {
        return 'A';
    }
    return 'N';
}

/**
 * Classify an entering viewer using strictly current-room permissions and metadata:
 * S-tier (current-room guard/admin), A-tier (current-room high medal / returning veteran /
 * relation_tail / high protocol contribution newcomer), or N-tier (regular visitor),
 * gated by per-category priority-zone toggles in config.
 */
export function classifyGuest(ev, { roomId, veteransSet, config }) {
    const guardLevel = Number(ev.guard_level || 0);
    const isAdmin = Boolean(ev.is_admin);
    const rawMedalName = String(ev.medal_name || '').trim();
    const rawMedalLevel = Number(ev.medal_level || 0);
    const medalRoomId = Number(ev.medal_room_id || 0);
    const isRoomMedal = Boolean(rawMedalName && rawMedalLevel > 0 && roomId > 0 && medalRoomId > 0 && medalRoomId === roomId);
    const medalName = isRoomMedal ? rawMedalName : '';
    const medalLevel = isRoomMedal ? rawMedalLevel : 0;
    const uid = Number(ev.uid || 0);
    const isReturning = uid > 0 && veteransSet.has(uid);
    const contrib = Number(ev.contribution || 0);
    const isHighValueNewcomer = contrib >= Number(config.contribution_threshold || 100);
    const relationTail = normalizeRelationTail(ev.relation_tail);

    const base = {
        guardLevel: guardLevel >= 1 && guardLevel <= 3 ? guardLevel : 0,
        isAdmin,
        medalName,
        medalLevel,
        isRoomMedal,
        isReturning,
        isHighValueNewcomer,
        relationTail,
    };

    return {
        tier: resolveTier(base, config),
        ...base,
    };
}

/**
 * Merge a duplicate entry event (e.g. `enter` + `guard_enter` for the same uid within a few seconds)
 * so room-local privileges and metadata are combined into a single record without double-counting.
 */
export function mergeGuestInfo(prev, next, config) {
    const pickGuard = (a, b) => {
        const ga = a >= 1 && a <= 3 ? a : 0;
        const gb = b >= 1 && b <= 3 ? b : 0;
        if (ga > 0 && gb > 0) return Math.min(ga, gb);
        return ga || gb;
    };
    const guardLevel = pickGuard(Number(prev.guardLevel || 0), Number(next.guardLevel || 0));
    const isAdmin = Boolean(prev.isAdmin || next.isAdmin);
    const prevMedal = Boolean(prev.isRoomMedal && prev.medalName && prev.medalLevel > 0);
    const nextMedal = Boolean(next.isRoomMedal && next.medalName && next.medalLevel > 0);
    let isRoomMedal = false;
    let medalName = '';
    let medalLevel = 0;
    if (prevMedal && nextMedal) {
        isRoomMedal = true;
        if (next.medalLevel >= prev.medalLevel) {
            medalName = next.medalName;
            medalLevel = next.medalLevel;
        } else {
            medalName = prev.medalName;
            medalLevel = prev.medalLevel;
        }
    } else if (nextMedal) {
        isRoomMedal = true;
        medalName = next.medalName;
        medalLevel = next.medalLevel;
    } else if (prevMedal) {
        isRoomMedal = true;
        medalName = prev.medalName;
        medalLevel = prev.medalLevel;
    }
    const isReturning = Boolean(prev.isReturning || next.isReturning);
    const isHighValueNewcomer = Boolean(prev.isHighValueNewcomer || next.isHighValueNewcomer);
    const relationTail = next.relationTail || prev.relationTail || null;

    const base = {
        guardLevel,
        isAdmin,
        medalName,
        medalLevel,
        isRoomMedal,
        isReturning,
        isHighValueNewcomer,
        relationTail,
    };

    return {
        tier: resolveTier(base, config),
        ...base,
    };
}

export function formatTimeShort(ts) {
    const d = new Date(Number(ts || Date.now()));
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
