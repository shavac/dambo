(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.UsStockEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const TICKER_REGEX = /^[A-Za-z]{1,5}(\.[A-Za-z])?$/, MAX_KV_KEY_BYTES = 128, sdkU = () => (typeof Dambo !== 'undefined' && Dambo?.utils) || null;
    const DEFAULT_CONFIG = {
        finnhub_api_key: '', market_data_mode: 'auto', enable_finnhub_ws: true, poll_interval_sec: 10, market_session_override: 'auto', allow_trading_when_closed: true,
        marquee_major_tickers: 'SPY,QQQ,NVDA,TSLA,AAPL,MSFT,META,AMZN', watchlist_tickers: 'NVDA,TSLA,AAPL,MSFT,SPY,QQQ,META,AMZN',
        require_fan_medal: true, room_medal_name: '', min_medal_level: 1, guard_bypass_medal: false,
        focus_auto_rotate_sec: 10, focus_lock_lv0_sec: 8, focus_lock_lv1_sec: 12, focus_lock_lv2_sec: 20, focus_lock_lv3_sec: 25, pos_card_duration_sec: 6,
        initial_balance: 100000, min_trade_usd: 100, allow_fractional_shares: true, short_leverage: 2, liquidation_maint_ratio: 0.2,
        commission_bps: 0, trade_cooldown_ms: 1500, whale_threshold_usd: 25000, banner_duration_sec: 5,
        hud_title: 'US.TERM // 美股弹幕实盘', bg_mode: 'solid', bg_opacity: 0.95, color_up: '#00E676', color_down: '#FF3B30', color_gold: '#F59E0B',
        leaderboard_top_n: 6, leaderboard_sort: 'equity', holding_rotate_sec: 3.5, marquee_speed_sec: 38,
    };
    const STOCK_DIRECTORY = {};
    [
        ['SPY', 'SPDR S&P 500 ETF', 598.42, 468.20, 609.15, 58400000], ['QQQ', 'Invesco QQQ Trust', 514.80, 405.10, 531.60, 36200000], ['DIA', 'SPDR Dow Jones ETF', 441.25, 365.40, 451.20, 4100000],
        ['IWM', 'iShares Russell 2000', 234.60, 189.20, 244.90, 27900000], ['NVDA', 'NVIDIA Corp.', 141.85, 66.25, 152.89, 245000000], ['TSLA', 'Tesla Inc.', 346.20, 138.80, 384.29, 92400000],
        ['AAPL', 'Apple Inc.', 234.90, 164.08, 244.63, 48600000], ['MSFT', 'Microsoft Corp.', 424.60, 366.50, 468.35, 21300000], ['META', 'Meta Platforms', 589.10, 390.40, 638.40, 14800000],
        ['AMZN', 'Amazon.com Inc.', 211.35, 151.61, 233.00, 39700000], ['GOOGL', 'Alphabet Inc.', 176.40, 130.67, 201.42, 26500000], ['AMD', 'Advanced Micro Devices', 144.30, 118.45, 227.30, 44800000],
        ['AVGO', 'Broadcom Inc.', 179.55, 109.10, 251.88, 28400000], ['NFLX', 'Netflix Inc.', 892.40, 472.20, 941.75, 3400000], ['COIN', 'Coinbase Global', 298.75, 114.51, 349.75, 11200000],
        ['PLTR', 'Palantir Technologies', 67.80, 15.66, 84.80, 68500000], ['MSTR', 'MicroStrategy Inc.', 386.50, 46.80, 543.00, 23900000], ['ARM', 'Arm Holdings plc', 142.10, 66.00, 188.75, 7400000],
        ['SMCI', 'Super Micro Computer', 36.40, 17.25, 122.90, 55600000], ['INTC', 'Intel Corp.', 24.35, 18.51, 51.28, 64100000], ['MU', 'Micron Technology', 104.20, 79.15, 157.54, 19800000],
        ['TSM', 'TSMC ADR', 191.60, 98.50, 212.60, 15300000], ['BABA', 'Alibaba Group ADR', 91.45, 66.63, 117.82, 18900000], ['PDD', 'PDD Holdings ADR', 109.80, 88.01, 164.69, 9700000],
        ['NIO', 'NIO Inc. ADR', 4.86, 3.61, 9.57, 45200000], ['JPM', 'JPMorgan Chase', 244.70, 161.20, 254.31, 8900000], ['GS', 'Goldman Sachs', 591.20, 365.40, 612.73, 2300000],
        ['V', 'Visa Inc.', 312.80, 252.70, 321.65, 6100000], ['MA', 'Mastercard Inc.', 528.40, 416.80, 540.10, 2700000], ['BRK.B', 'Berkshire Hathaway B', 472.10, 355.00, 484.82, 3900000],
        ['UNH', 'UnitedHealth Group', 592.30, 436.38, 630.73, 3500000], ['LLY', 'Eli Lilly & Co.', 794.50, 576.10, 972.53, 3200000], ['XOM', 'Exxon Mobil Corp.', 118.40, 95.77, 126.34, 14600000],
        ['GME', 'GameStop Corp.', 28.95, 9.95, 64.83, 18500000], ['AMC', 'AMC Entertainment', 4.52, 2.38, 11.88, 22100000], ['RIVN', 'Rivian Automotive', 12.65, 8.26, 24.62, 34500000],
        ['HOOD', 'Robinhood Markets', 38.40, 10.22, 43.95, 26300000], ['SOFI', 'SoFi Technologies', 15.85, 6.01, 17.19, 48100000], ['UBER', 'Uber Technologies', 71.90, 54.84, 87.00, 21400000],
        ['COST', 'Costco Wholesale', 964.20, 645.30, 995.00, 1900000], ['WMT', 'Walmart Inc.', 91.60, 52.10, 96.18, 14900000], ['DIS', 'Walt Disney Co.', 114.20, 83.91, 123.74, 9800000],
        ['BA', 'Boeing Co.', 156.80, 137.03, 267.54, 10300000], ['PYPL', 'PayPal Holdings', 86.75, 55.77, 93.66, 11400000], ['CRM', 'Salesforce Inc.', 341.20, 212.00, 369.00, 5400000],
        ['ORCL', 'Oracle Corp.', 184.50, 101.20, 198.31, 9600000], ['TLT', 'iShares 20+ Yr Treasury', 92.30, 85.60, 101.64, 33200000], ['GLD', 'SPDR Gold Shares', 245.10, 184.30, 257.71, 7200000],
    ].forEach(([sym, name, price, w52Low, w52High, avgVol]) => { STOCK_DIRECTORY[sym] = { name, price, w52Low, w52High, avgVol }; });
    const POPULAR_FALLBACK_POOL = ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'SPY', 'QQQ', 'META', 'AMZN', 'GOOGL', 'AMD', 'COIN', 'PLTR', 'MSTR', 'AVGO', 'NFLX', 'BABA'];
    const GUARD_META = [
        { priority: 0, biliLevel: 0, label: '', shortLabel: '灯牌', icon: '', cssClass: 'guard-lv0' },
        { priority: 1, biliLevel: 3, label: '舰长', shortLabel: '舰长 Lv1', icon: '⚓', cssClass: 'guard-lv1' },
        { priority: 2, biliLevel: 2, label: '提督', shortLabel: '提督 Lv2', icon: '⚔️', cssClass: 'guard-lv2' },
        { priority: 3, biliLevel: 1, label: '总督', shortLabel: '总督 Lv3', icon: '👑', cssClass: 'guard-lv3' },
    ];

    const clampNum = (v, lo, hi, fb) => { const u = sdkU(); if (u?.clamp) return u.clamp(v, lo, hi, fb); const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb; };
    const roundDec = (v, d) => { const u = sdkU(); if (u?.roundTo) return u.roundTo(v, d); if (!Number.isFinite(v)) return 0; const f = 10 ** d; return Math.round(v * f) / f; };
    const roundMoney = (v) => roundDec(v, 2), roundPrice = (v) => roundDec(v, 4), roundShares = (v) => roundDec(v, 4);
    const fnv1aHex = (str) => { const u = sdkU(); if (u?.fnv1aHex) return u.fnv1aHex(str); let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); };
    const utf8Len = (s) => (typeof TextEncoder === 'function' ? new TextEncoder().encode(s).length : unescape(encodeURIComponent(s)).length);
    function sanitizeKvKey(raw, fb) {
        let s = String(raw || '').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim();
        if (!s || s === '.' || s === '..') s = `${fb || 'acct'}_${fnv1aHex(String(raw || 'anon'))}`;
        if (utf8Len(s) <= MAX_KV_KEY_BYTES) return s;
        const suf = '_' + fnv1aHex(s); let cut = s.slice(0, 64);
        while (cut.length > 1 && utf8Len(cut + suf) > MAX_KV_KEY_BYTES) cut = cut.slice(0, -1);
        return cut + suf;
    }
    const normalizeTicker = (raw) => { if (raw == null) return null; const t = String(raw).trim().replace(/^\$/, '').toUpperCase(); return TICKER_REGEX.test(t) ? t : null; };
    function parseTickerList(str, fbCsv, limit) {
        const seen = new Set(), out = [];
        for (const p of String(str || fbCsv || '').split(/[\s,，;|]+/)) { const s = normalizeTicker(p); if (s && !seen.has(s)) { seen.add(s); out.push(s); if (limit && out.length >= limit) break; } }
        return out;
    }
    function formatUsd(val, compact) {
        const n = Number(val || 0), abs = Math.abs(n), sign = n < 0 ? '-' : '';
        if (compact) { if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`; if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`; if (abs >= 1e4) return `${sign}$${(abs / 1e3).toFixed(1)}K`; }
        return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: abs >= 1000 ? 0 : 2, maximumFractionDigits: 2 })}`;
    }
    const formatSignedUsd = (v, c) => `${Number(v || 0) > 0 ? '+' : ''}${formatUsd(v, c)}`;
    const formatPrice = (v) => { const n = Number(v || 0); return !Number.isFinite(n) || n <= 0 ? '$--.--' : `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`; };
    const formatPct = (p) => `${Number(p || 0) > 0 ? '+' : ''}${Number(p || 0).toFixed(2)}%`;
    const formatShares = (s) => { const n = Number(s || 0); return !Number.isFinite(n) ? '0' : (Math.abs(n - Math.round(n)) < 1e-4 ? String(Math.round(n)) : parseFloat(n.toFixed(4)).toString()); };
    const formatVolume = (v) => { const n = Number(v || 0); return !Number.isFinite(n) || n <= 0 ? '--' : (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : (n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n))))); };

    const accountKeyForPlayer = (p) => (Number.isFinite(Number(p?.uid)) && Number(p.uid) > 0 ? `uid:${Math.floor(Number(p.uid))}` : sanitizeKvKey(`name:${String(p?.uname || p?.name || '观众').trim() || '观众'}`, 'name'));
    const mapBiliGuardToPriority = (lv) => ({ 1: 3, 2: 2, 3: 1 }[Number(lv)] || 0);
    const priorityToGuardMeta = (p) => ({ ...GUARD_META[clampNum(Math.floor(Number(p || 0)), 0, 3, 0)] });
    function resolvePlayerPriority(item, guardCacheMap, manualOverrideMap) {
        const k = accountKeyForPlayer(item);
        if (manualOverrideMap?.has(k)) { const ov = Number(manualOverrideMap.get(k)); if (Number.isFinite(ov) && ov >= 0 && ov <= 3) return Math.floor(ov); }
        if (item && Number.isFinite(Number(item.guard_priority)) && Number(item.guard_priority) >= 0) return clampNum(item.guard_priority, 0, 3, 0);
        const direct = mapBiliGuardToPriority(item?.guard_level); if (direct > 0) return direct;
        const cached = guardCacheMap?.get(k); return cached && Number.isFinite(Number(cached.priority)) ? clampNum(cached.priority, 0, 3, 0) : 0;
    }
    function checkFanMedalGate(item, cfg, currentRoomId, pri) {
        const c = cfg || DEFAULT_CONFIG;
        if (!c.require_fan_medal || (c.guard_bypass_medal && Number(pri || 0) > 0)) return { allowed: true, reason: '' };
        const medal = typeof item?.medal_name === 'string' ? item.medal_name.trim() : ''; if (!medal) return { allowed: false, reason: 'NO_MEDAL' };
        const rawLv = item?.medal_level != null ? Number(item.medal_level) : 1;
        if ((Number.isFinite(rawLv) ? rawLv : 0) < clampNum(c.min_medal_level, 1, 40, 1)) return { allowed: false, reason: 'MEDAL_LEVEL_LOW' };
        const exp = typeof c.room_medal_name === 'string' ? c.room_medal_name.trim() : '';
        if (exp && medal.toLowerCase() !== exp.toLowerCase()) return { allowed: false, reason: 'MEDAL_ROOM_MISMATCH' };
        if (item?.medal_room_id != null && Number(item.medal_room_id) > 0 && Number(currentRoomId) > 0 && Number(item.medal_room_id) !== Number(currentRoomId)) return { allowed: false, reason: 'MEDAL_ROOM_ID_MISMATCH' };
        return { allowed: true, reason: '' };
    }

    // US Market Session & ET Clock (NYSE Holidays)
    const nthWd = (y, m, wd, n) => 1 + ((wd - new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 7) % 7) + (n - 1) * 7;
    const lastWd = (y, m, wd) => { const d = new Date(Date.UTC(y, m, 0)).getUTCDate(); return d - ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() - wd + 7) % 7); };
    const obsFixed = (y, m, d) => { const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(), dt = dow === 6 ? new Date(Date.UTC(y, m - 1, d - 1)) : (dow === 0 ? new Date(Date.UTC(y, m - 1, d + 1)) : null); return dt ? `${dt.getUTCMonth() + 1}-${dt.getUTCDate()}` : `${m}-${d}`; };
    function goodFridayKey(y) {
        const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
        const gf = new Date(Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) - 1));
        return `${gf.getUTCMonth() + 1}-${gf.getUTCDate()}`;
    }
    const isNyseHoliday = (y, m, d) => new Set([obsFixed(y, 1, 1), `1-${nthWd(y, 1, 1, 3)}`, `2-${nthWd(y, 2, 1, 3)}`, goodFridayKey(y), `5-${lastWd(y, 5, 1)}`, obsFixed(y, 6, 19), obsFixed(y, 7, 4), `9-${nthWd(y, 9, 1, 1)}`, `11-${nthWd(y, 11, 4, 4)}`, obsFixed(y, 12, 25)]).has(`${m}-${d}`);
    const ET_FMT = typeof Intl !== 'undefined' && Intl.DateTimeFormat ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'short' }) : null;
    const SESSIONS = {
        regular: { code: 'regular', cnLabel: '已开市·盘中交易', enLabel: 'Regular Hours', fullLabel: '已开市·盘中交易 Regular Hours' },
        pre: { code: 'pre', cnLabel: '盘前交易', enLabel: 'Pre-Market', fullLabel: '盘前交易 Pre-Market' },
        after: { code: 'after', cnLabel: '盘后交易', enLabel: 'After-Hours', fullLabel: '盘后交易 After-Hours' },
        closed: { code: 'closed', cnLabel: '已闭市', enLabel: 'Market Closed', fullLabel: '已闭市 Market Closed' },
    };
    const pad2 = (n) => (n < 10 ? `0${n}` : String(n));
    function getUsMarketSession(nowMs, overrideMode) {
        const dt = new Date(typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now());
        let et;
        if (!ET_FMT) et = { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate(), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()], hour: dt.getUTCHours(), minute: dt.getUTCMinutes(), second: dt.getUTCSeconds(), tzName: 'ET' };
        else { const m = {}; ET_FMT.formatToParts(dt).forEach((p) => { m[p.type] = p.value; }); const hr = parseInt(m.hour || '0', 10); et = { year: parseInt(m.year || '2026', 10), month: parseInt(m.month || '1', 10), day: parseInt(m.day || '1', 10), weekday: m.weekday || 'Mon', hour: hr === 24 ? 0 : hr, minute: parseInt(m.minute || '0', 10), second: parseInt(m.second || '0', 10), tzName: m.timeZoneName || 'ET' }; }
        const ov = typeof overrideMode === 'string' ? overrideMode.trim().toLowerCase() : 'auto';
        let code = SESSIONS[ov] ? ov : 'closed';
        if (!SESSIONS[ov] && et.weekday !== 'Sat' && et.weekday !== 'Sun' && !isNyseHoliday(et.year, et.month, et.day)) {
            const mins = et.hour * 60 + et.minute; code = mins >= 240 && mins < 570 ? 'pre' : (mins >= 570 && mins < 960 ? 'regular' : (mins >= 960 && mins < 1200 ? 'after' : 'closed'));
        }
        return { ...(SESSIONS[code] || SESSIONS.closed), etTimeStr: `${pad2(et.hour)}:${pad2(et.minute)}:${pad2(et.second)}`, etDateStr: `${et.year}-${pad2(et.month)}-${pad2(et.day)}`, tzName: et.tzName || 'ET' };
    }

    // Danmaku Command Parser
    function parseAmountToken(raw) {
        const t = String(raw || '').trim().toLowerCase().replace(/,/g, '').replace(/^\$/, ''); if (!t) return null;
        if (/^(all|allin|all-in|max|梭哈|全仓|全部)$/.test(t)) return { isAll: true, value: 0 };
        const m = t.match(/^(\d+(?:\.\d+)?)\s*(k|千|w|万)?$/i); if (!m) return null;
        const num = parseFloat(m[1]), u = (m[2] || '').toLowerCase();
        return Number.isFinite(num) && num > 0 ? { isAll: false, value: num * (u === 'k' || u === '千' ? 1000 : (u === 'w' || u === '万' ? 10000 : 1)) } : null;
    }
    function parseDanmakuCommand(rawText) {
        if (typeof rawText !== 'string') return null;
        const cleaned = rawText.replace(/[\s\u3000]+/g, ' ').replace(/^[/!！]+/, '').trim();
        if (!cleaned || cleaned.length > 80) return null;
        if (/^(?:开户|注册|领钱|open)$/i.test(cleaned)) return { kind: 'open' };
        if (/^(?:资产|余额|现金|净值|bal|balance)$/i.test(cleaned)) return { kind: 'bal' };
        if (/^(?:持仓|我的持仓|查询持仓|账户|查账|pos|position|positions|account)$/i.test(cleaned)) return { kind: 'pos' };
        const parts = cleaned.split(' '); if (parts.length < 2 || parts.length > 3) return null;
        const verb = parts[0].toLowerCase(), ticker = normalizeTicker(parts[1]); if (!ticker) return null;
        if (parts.length === 2) {
            if (/^(?:查股|查|行情|报价|quote|q)$/i.test(verb)) return { kind: 'quote', ticker };
            if (/^(?:全仓|梭哈|allin|all-in)$/i.test(verb)) return { kind: 'buy', ticker, amount: 0, isAll: true };
            if (/^(?:清仓|close|sellall)$/i.test(verb)) return { kind: 'sell', ticker, shares: 0, isAll: true };
            return /^(?:平空|cover)$/i.test(verb) ? { kind: 'cover', ticker, shares: 0, isAll: true } : null;
        }
        const parsed = parseAmountToken(parts[2]); if (!parsed) return null;
        if (/^(?:买入|买|做多|buy|b|long)$/i.test(verb)) return { kind: 'buy', ticker, amount: parsed.value, isAll: parsed.isAll };
        if (/^(?:卖出|卖|sell|s)$/i.test(verb)) return { kind: 'sell', ticker, shares: parsed.value, isAll: parsed.isAll };
        if (/^(?:做空|空|short)$/i.test(verb)) return { kind: 'short', ticker, amount: parsed.value, isAll: parsed.isAll };
        return /^(?:平空|cover)$/i.test(verb) ? { kind: 'cover', ticker, shares: parsed.value, isAll: parsed.isAll } : null;
    }

    // Focus Scheduler & Pos Card Queue
    const sortByPriority = (q) => q.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : a.seq - b.seq));
    function getLockDurationMsForPriority(pri, cfg) {
        const c = cfg || DEFAULT_CONFIG, p = Number(pri || 0);
        return (p >= 3 ? clampNum(c.focus_lock_lv3_sec, 5, 120, 25) : (p === 2 ? clampNum(c.focus_lock_lv2_sec, 5, 120, 20) : (p === 1 ? clampNum(c.focus_lock_lv1_sec, 4, 60, 12) : clampNum(c.focus_lock_lv0_sec, 3, 60, 8)))) * 1000;
    }
    function createFocusScheduler(initialSymbol) {
        let currentFocus = normalizeTicker(initialSymbol) || 'NVDA', activeLock = null, queue = [], lastRotateAt = 0, rotateCursor = 0, seq = 1;
        const act = (req, nowMs, cfg) => {
            const dur = req.durationMs > 0 ? req.durationMs : getLockDurationMsForPriority(req.priority, cfg);
            currentFocus = req.symbol; lastRotateAt = nowMs;
            return (activeLock = { symbol: req.symbol, kind: req.kind || 'quote', showSuperCard: Boolean(req.showSuperCard), priority: Number(req.priority || 0), ownerUid: Number(req.ownerUid || 0), ownerName: req.ownerName || '观众', ownerFace: req.ownerFace || '', guardMeta: priorityToGuardMeta(req.priority), startedAt: nowMs, expiresAt: nowMs + dur, durationMs: dur, preempted: Boolean(req.preempted) });
        };
        return {
            getState: (t) => { const ts = typeof t === 'number' ? t : Date.now(); return { currentFocus, activeLock, remainingMs: activeLock ? Math.max(0, activeLock.expiresAt - ts) : 0, queue: queue.slice(), queueLength: queue.length, lastRotateAt }; },
            setManualFocus: (sym, t, cfg) => { const s = normalizeTicker(sym); if (!s) return null; queue = queue.filter((q) => q.symbol !== s); return act({ symbol: s, kind: 'manual', showSuperCard: false, priority: 3, ownerUid: 0, ownerName: '主播控制台', ownerFace: '', durationMs: getLockDurationMsForPriority(2, cfg), preempted: Boolean(activeLock) }, typeof t === 'number' ? t : Date.now(), cfg); },
            requestFocus(req, nowMs, cfg) {
                const sym = normalizeTicker(req?.symbol); if (!sym) return { activated: false, queued: false };
                const ts = typeof nowMs === 'number' ? nowMs : Date.now(), priority = clampNum(req.priority, 0, 3, 0);
                if (activeLock && ts >= activeLock.expiresAt) activeLock = null;
                if (!activeLock || priority > activeLock.priority) {
                    const prev = activeLock, item = act({ symbol: sym, kind: req.kind || 'quote', showSuperCard: Boolean(req.showSuperCard), priority, ownerUid: req.ownerUid || 0, ownerName: req.ownerName || '观众', ownerFace: req.ownerFace || '', preempted: Boolean(prev) }, ts, cfg);
                    return { activated: true, preempted: Boolean(prev), preemptedOwner: prev ? prev.ownerName : '', item };
                }
                if (activeLock.symbol === sym && activeLock.ownerName === (req.ownerName || '观众') && priority === activeLock.priority) {
                    const ext = getLockDurationMsForPriority(priority, cfg); activeLock.expiresAt = ts + ext; activeLock.durationMs = ext; if (req.showSuperCard) activeLock.showSuperCard = true;
                    return { activated: true, extended: true, preempted: false, item: activeLock };
                }
                const entry = { seq: seq++, symbol: sym, kind: req.kind || 'quote', showSuperCard: Boolean(req.showSuperCard), priority, ownerUid: req.ownerUid || 0, ownerName: req.ownerName || '观众', ownerFace: req.ownerFace || '', guardMeta: priorityToGuardMeta(priority), enqueuedAt: ts };
                const idx = queue.findIndex((q) => q.symbol === sym && q.showSuperCard === Boolean(req.showSuperCard));
                if (idx !== -1) { if (priority >= queue[idx].priority) queue[idx] = entry; } else queue.push(entry);
                sortByPriority(queue); if (queue.length > 24) queue.length = 24;
                const pos = queue.findIndex((q) => q.seq === entry.seq) + 1;
                return { activated: false, queued: true, queuePos: pos > 0 ? pos : queue.length, item: entry };
            },
            tick(nowMs, watchlist, cfg) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now(), list = Array.isArray(watchlist) && watchlist.length ? watchlist : ['NVDA'];
                if (activeLock && ts >= activeLock.expiresAt) { activeLock = null; if (queue.length) return { changed: true, reason: 'dequeue', activeLock: act(queue.shift(), ts, cfg) }; lastRotateAt = ts; return { changed: true, reason: 'unlock', activeLock: null }; }
                if (!activeLock && queue.length) return { changed: true, reason: 'dequeue', activeLock: act(queue.shift(), ts, cfg) };
                if (!activeLock) {
                    if (lastRotateAt === 0) { lastRotateAt = ts; if (!list.includes(currentFocus)) { currentFocus = list[0]; return { changed: true, reason: 'init', activeLock: null }; } return { changed: false, reason: 'idle', activeLock: null }; }
                    if (ts - lastRotateAt >= clampNum(cfg?.focus_auto_rotate_sec, 3, 120, 10) * 1000) { lastRotateAt = ts; const i = list.indexOf(currentFocus); rotateCursor = i >= 0 ? (i + 1) % list.length : (rotateCursor + 1) % list.length; currentFocus = list[rotateCursor]; return { changed: true, reason: 'rotate', activeLock: null }; }
                }
                return { changed: false, reason: 'steady', activeLock };
            },
            reset: (sym) => { currentFocus = normalizeTicker(sym) || 'NVDA'; activeLock = null; queue = []; lastRotateAt = Date.now(); },
        };
    }
    function createPosCardQueue() {
        let activeCard = null, queue = [], seq = 1;
        const act = (req, nowMs, cfg) => { const dur = clampNum(cfg?.pos_card_duration_sec, 3, 20, 6) * 1000; return (activeCard = { ...req, face: req.face || '', priority: Number(req.priority || 0), guardMeta: priorityToGuardMeta(req.priority), startedAt: nowMs, expiresAt: nowMs + dur, durationMs: dur, preempted: Boolean(req.preempted) }); };
        return {
            getState: (t) => { const ts = typeof t === 'number' ? t : Date.now(); return { activeCard, remainingMs: activeCard ? Math.max(0, activeCard.expiresAt - ts) : 0, queueLength: queue.length }; },
            push(req, nowMs, cfg) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now(), priority = clampNum(req.priority, 0, 3, 0);
                if (activeCard && ts >= activeCard.expiresAt) activeCard = null;
                if (!activeCard || priority > activeCard.priority || activeCard.acctKey === req.acctKey) { const prev = activeCard && activeCard.acctKey !== req.acctKey ? activeCard : null; return { shown: true, preempted: Boolean(prev), card: act({ ...req, priority, preempted: Boolean(prev) }, ts, cfg) }; }
                const entry = { seq: seq++, ...req, face: req.face || '', priority }, idx = queue.findIndex((q) => q.acctKey === req.acctKey);
                if (idx !== -1) queue[idx] = entry; else queue.push(entry);
                sortByPriority(queue); if (queue.length > 16) queue.length = 16;
                return { shown: false, queued: true, queueLength: queue.length };
            },
            tick(nowMs, cfg) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now();
                if (activeCard && ts >= activeCard.expiresAt) { activeCard = null; return { changed: true, activeCard: queue.length ? act(queue.shift(), ts, cfg) : null }; }
                return !activeCard && queue.length ? { changed: true, activeCard: act(queue.shift(), ts, cfg) } : { changed: false, activeCard };
            },
            clear: () => { activeCard = null; queue = []; },
        };
    }

    // Account Valuation & Unified Position Summarizer
    function createInitialAccount(player, priority, cfg, nowMs) {
        const initBal = clampNum(cfg?.initial_balance, 1000, 100000000, 100000), ts = typeof nowMs === 'number' ? nowMs : Date.now();
        return { uid: Number(player?.uid || 0), name: String(player?.uname || player?.name || '观众').trim() || '观众', face: player?.face || '', medal_name: player?.medal_name || '', medal_level: Number(player?.medal_level || 0), guard_priority: clampNum(priority, 0, 3, 0), cash: initBal, initial_balance: initBal, positions: {}, realized_pnl: 0, trade_count: 0, liquidation_count: 0, created_at: ts, updated_at: ts };
    }
    const getMarkPrice = (sym, qMap, fb) => { const q = qMap?.get?.(sym); return (q && Number(q.c) > 0) ? Number(q.c) : ((fb && Number(fb) > 0) ? Number(fb) : (STOCK_DIRECTORY[sym]?.price || 0)); };

    function computeAccountMetrics(acct, quotesMap, cfg) {
        const cash = Number(acct?.cash || 0), positions = (acct?.positions && typeof acct.positions === 'object') ? acct.positions : {};
        let longMarketVal = 0, shortEquityVal = 0, longNotional = 0, shortNotional = 0; const holdings = [];
        Object.entries(positions).forEach(([sym, p]) => {
            if (!p || Number(p.shares) <= 1e-6) return;
            const sh = Number(p.shares), isShort = p.side === 'short', entry = Number((isShort ? p.entryPrice : p.avgCost) ?? (p.cost || 0));
            const mark = getMarkPrice(sym, quotesMap, entry), notional = sh * mark, margin = isShort ? Number(p.margin || 0) : sh * entry;
            const uPnl = isShort ? (entry - mark) * sh : notional - margin, mVal = isShort ? margin + uPnl : notional;
            if (isShort) { shortEquityVal += mVal; shortNotional += notional; } else { longMarketVal += mVal; longNotional += notional; }
            holdings.push({ side: isShort ? 'short' : 'long', ticker: sym, shares: sh, entryPrice: entry, markPrice: mark, marketVal: roundMoney(mVal), notional: roundMoney(notional), margin: roundMoney(margin), leverage: isShort ? Number(p.leverage || cfg?.short_leverage || 2) : 1, unrealizedPnl: roundMoney(uPnl), pnlPct: margin > 0 ? Math.round((uPnl / margin) * 10000) / 100 : 0 });
        });
        holdings.sort((a, b) => b.notional - a.notional);
        const totalEquity = roundMoney(cash + longMarketVal + shortEquityVal), initBal = Number(acct?.initial_balance || cfg?.initial_balance || 100000), pnl = roundMoney(totalEquity - initBal);
        return { cash: roundMoney(cash), longMarketVal: roundMoney(longMarketVal), shortEquityVal: roundMoney(shortEquityVal), longNotional: roundMoney(longNotional), shortNotional: roundMoney(shortNotional), totalEquity, initialBalance: initBal, pnl, pnlPct: initBal > 0 ? Math.round((pnl / initBal) * 10000) / 100 : 0, holdings };
    }
    function computeLeaderboard(accountsMap, quotesMap, cfg) {
        const list = [];
        accountsMap.forEach((acct, key) => {
            if (!acct || typeof acct !== 'object') return;
            const m = computeAccountMetrics(acct, quotesMap, cfg), pri = clampNum(acct.guard_priority, 0, 3, 0);
            list.push({ key, uid: Number(acct.uid || 0), name: acct.name || '观众', face: acct.face || '', medalName: acct.medal_name || '', medalLevel: Number(acct.medal_level || 0), guardPriority: pri, guardMeta: priorityToGuardMeta(pri), cash: m.cash, totalEquity: m.totalEquity, initialBalance: m.initialBalance, pnl: m.pnl, pnlPct: m.pnlPct, holdings: m.holdings, tradeCount: Number(acct.trade_count || 0), liquidationCount: Number(acct.liquidation_count || 0), updatedAt: Number(acct.updated_at || 0) });
        });
        const byRet = cfg?.leaderboard_sort === 'return_pct';
        list.sort((a, b) => ((byRet ? b.pnlPct - a.pnlPct : b.totalEquity - a.totalEquity) || (byRet ? b.totalEquity - a.totalEquity : b.pnlPct - a.pnlPct) || (b.guardPriority - a.guardPriority) || (b.updatedAt - a.updatedAt)));
        list.forEach((r, i) => { r.rank = i + 1; }); return list;
    }

    function summarizePositions(accountsMap, quotesMap, filterSym = null) {
        const s = { longNotional: 0, shortNotional: 0, longShares: 0, shortShares: 0, longCostSum: 0, shortEntrySum: 0, longHolders: 0, shortHolders: 0, bySymbol: new Map() };
        if (!accountsMap?.forEach) return s;
        const add = (sym, p) => {
            const norm = p && Number(p.shares) > 1e-6 ? normalizeTicker(sym) : null; if (!norm) return;
            const sh = Number(p.shares), mark = getMarkPrice(norm, quotesMap, p.avgCost || p.entryPrice || 0), notional = sh * mark;
            if (p.side === 'short') { s.shortHolders++; s.shortShares += sh; s.shortEntrySum += sh * Number(p.entryPrice || p.cost || mark); s.shortNotional += notional; }
            else { s.longHolders++; s.longShares += sh; s.longCostSum += sh * Number(p.avgCost || p.cost || mark); s.longNotional += notional; }
            if (!filterSym) { const cur = s.bySymbol.get(norm) || { symbol: norm, capital: 0, holders: 0, isHeld: true }; cur.capital += notional; cur.holders += 1; s.bySymbol.set(norm, cur); }
        };
        accountsMap.forEach((acct) => { if (!acct?.positions || typeof acct.positions !== 'object') return; if (filterSym) add(filterSym, acct.positions[filterSym]); else Object.entries(acct.positions).forEach(([sym, p]) => add(sym, p)); });
        return s;
    }
    function computeRoomSymbolStats(symbol, accountsMap, quotesMap) {
        const sym = normalizeTicker(symbol), s = sym ? summarizePositions(accountsMap, quotesMap, sym) : summarizePositions(null);
        const tot = s.longNotional + s.shortNotional, totSh = s.longShares + s.shortShares, lPct = tot > 0 ? Math.round((s.longNotional / tot) * 1000) / 10 : 50;
        return { symbol: sym || '', longNotional: roundMoney(s.longNotional), shortNotional: roundMoney(s.shortNotional), totalNotional: roundMoney(tot), longPct: lPct, shortPct: tot > 0 ? Math.round((100 - lPct) * 10) / 10 : 50, longHolders: s.longHolders, shortHolders: s.shortHolders, longAvgCost: s.longShares > 0 ? roundPrice(s.longCostSum / s.longShares) : 0, shortAvgCost: s.shortShares > 0 ? roundPrice(s.shortEntrySum / s.shortShares) : 0, overallAvgCost: totSh > 0 ? roundPrice((s.longCostSum + s.shortEntrySum) / totSh) : 0 };
    }
    function computeGlobalBattleStats(accountsMap, quotesMap) {
        const s = summarizePositions(accountsMap, quotesMap), tot = s.longNotional + s.shortNotional, lPct = tot > 0 ? Math.round((s.longNotional / tot) * 1000) / 10 : 50;
        return { totalLongUsd: roundMoney(s.longNotional), totalShortUsd: roundMoney(s.shortNotional), totalUsd: roundMoney(tot), longPct: lPct, shortPct: tot > 0 ? Math.round((100 - lPct) * 10) / 10 : 50, longCount: s.longHolders, shortCount: s.shortHolders };
    }
    const aggregateHeldTickers = (accountsMap, quotesMap) => Array.from(summarizePositions(accountsMap, quotesMap).bySymbol.values()).sort((a, b) => (b.capital - a.capital) || (b.holders - a.holders) || a.symbol.localeCompare(b.symbol));
    function computeTopHotTickers(accountsMap, quotesMap, watchlist, limit) {
        const cap = clampNum(limit, 1, 20, 12), ranked = aggregateHeldTickers(accountsMap, quotesMap), seen = new Set(ranked.map((r) => r.symbol));
        for (const raw of (Array.isArray(watchlist) ? watchlist : []).concat(POPULAR_FALLBACK_POOL)) { if (ranked.length >= cap) break; const sym = normalizeTicker(raw); if (sym && !seen.has(sym)) { seen.add(sym); ranked.push({ symbol: sym, capital: 0, holders: 0, isHeld: false }); } }
        return ranked.slice(0, cap);
    }
    function computeDynamicWatchlist(accountsMap, quotesMap, recentQuotes, fallbackWatchlist, limit) {
        const cap = clampNum(limit, 1, 20, 8), held = aggregateHeldTickers(accountsMap, quotesMap), heldMap = new Map(held.map((h) => [h.symbol, h])), uniqueQ = [], rSet = new Set();
        (Array.isArray(recentQuotes) ? recentQuotes : []).forEach((r) => { const s = normalizeTicker(r); if (s && !rSet.has(s)) { rSet.add(s); uniqueQ.push(s); } });
        let heldTop = held.slice(0, cap), selQ = uniqueQ.filter((s) => !heldTop.some((h) => h.symbol === s));
        if (heldTop.length + selQ.length > cap) { const keepQ = Math.min(selQ.length, Math.max(cap - heldTop.length, Math.min(3, cap))); heldTop = heldTop.slice(0, Math.max(0, cap - keepQ)); const ts = new Set(heldTop.map((h) => h.symbol)); selQ = uniqueQ.filter((s) => !ts.has(s)).slice(0, Math.max(0, cap - heldTop.length)); }
        const out = [], used = new Set(), push = (symbol, source, capital, holders) => { if (!used.has(symbol) && out.length < cap) { used.add(symbol); out.push({ symbol, source, capital, holders }); } };
        heldTop.forEach((h) => push(h.symbol, rSet.has(h.symbol) ? 'both' : 'held', h.capital, h.holders));
        selQ.forEach((s) => { const h = heldMap.get(s); push(s, h ? 'both' : 'quote', h ? h.capital : 0, h ? h.holders : 0); });
        if (out.length < cap) (Array.isArray(fallbackWatchlist) ? fallbackWatchlist : []).concat(POPULAR_FALLBACK_POOL).forEach((s) => { const sym = normalizeTicker(s); if (sym) push(sym, 'fallback', 0, 0); });
        return out.slice(0, cap);
    }

    // Unified Open (Buy / Short) & Close (Sell / Cover)
    const calcShares = (b, p, f) => (f ? roundShares(b / p) : Math.floor((b + 1e-9) / p));
    const finalizeTrade = (a, ts, trade) => { a.trade_count = Number(a.trade_count || 0) + 1; a.updated_at = ts; return { ok: true, account: a, trade }; };

    function execOpenPosition(ctx, isShort) {
        const { nextAcct, existing, cmd, price, feeRate, minTradeUsd, allowFrac, whaleThreshold, c, ts } = ctx;
        if (existing && existing.side === (isShort ? 'long' : 'short') && Number(existing.shares) > 1e-6) return { ok: false, reason: isShort ? `持有 ${cmd.ticker} 多仓，请先 卖出(sell) ${cmd.ticker}` : `持有 ${cmd.ticker} 空仓，请先 平空(cover) ${cmd.ticker}` };
        const availCash = Number(nextAcct.cash || 0), rawAmt = cmd.isAll ? availCash : Number(cmd.amount || 0);
        if (!Number.isFinite(rawAmt) || rawAmt <= 0) return { ok: false, reason: isShort ? '做空保证金金额必须大于 0' : '买入金额必须大于 0' };
        if (rawAmt > availCash + 1e-6) return { ok: false, reason: `可用现金不足${isShort ? '做空保证金' : ''}（需 ${formatUsd(rawAmt)}，可用 ${formatUsd(availCash)}）` };
        const leverage = isShort ? clampNum(c.short_leverage, 1, 10, 2) : 1;
        let shares, notional, fee, deduction, actualMargin = 0;
        if (isShort) {
            const posted = roundMoney(Math.min(availCash, rawAmt)); if (!cmd.isAll && posted < minTradeUsd) return { ok: false, reason: `做空最低保证金 ${formatUsd(minTradeUsd)}` };
            fee = roundMoney(posted * leverage * feeRate); actualMargin = roundMoney(Math.max(0, posted - fee)); if (actualMargin <= 0) return { ok: false, reason: '扣除手续费后保证金不足' };
            notional = roundMoney(actualMargin * leverage); shares = calcShares(notional, price, allowFrac); if (shares <= 0) return { ok: false, reason: `保证金不足做空 1 股 ${cmd.ticker}` };
            deduction = posted;
        } else {
            const spend = Math.min(availCash, rawAmt); shares = calcShares(spend / (1 + feeRate), price, allowFrac);
            if (!allowFrac && shares < 1) return { ok: false, reason: `金额 ${formatUsd(spend)} 不足买入 1 股 ${cmd.ticker} (${formatPrice(price)})` };
            if (shares <= 0) return { ok: false, reason: '成交股数过小' };
            notional = roundMoney(shares * price); if (!cmd.isAll && notional < minTradeUsd) return { ok: false, reason: `单笔买入最低 ${formatUsd(minTradeUsd)}` };
            fee = roundMoney(notional * feeRate); deduction = Math.min(availCash, roundMoney(notional + fee));
        }
        const prevSh = existing ? Number(existing.shares || 0) : 0, nextShares = roundShares(prevSh + shares);
        nextAcct.cash = roundMoney(Math.max(0, availCash - deduction));
        nextAcct.positions[cmd.ticker] = isShort
            ? { side: 'short', ticker: cmd.ticker, shares: nextShares, entryPrice: nextShares > 0 ? roundPrice((prevSh * Number(existing?.entryPrice || price) + shares * price) / nextShares) : price, margin: roundMoney(Number(existing?.margin || 0) + actualMargin), leverage, openedAt: existing?.openedAt || ts }
            : { side: 'long', ticker: cmd.ticker, shares: nextShares, avgCost: nextShares > 0 ? roundPrice((prevSh * Number(existing?.avgCost || existing?.cost || 0) + notional) / nextShares) : price, openedAt: existing?.openedAt || ts };
        const isAllIn = cmd.isAll || (availCash > 0 && deduction >= availCash * 0.96), isWhale = notional >= whaleThreshold || (isAllIn && (isShort ? actualMargin : notional) >= minTradeUsd);
        return finalizeTrade(nextAcct, ts, {
            kind: isShort ? 'short' : 'buy', ticker: cmd.ticker, shares, price, notional, ...(isShort ? { margin: actualMargin, leverage } : {}), fee, isAllIn, isWhale, remainingShares: nextShares, remainingCash: nextAcct.cash,
            snapshotText: isShort ? `持仓 空${formatShares(nextShares)}股(${leverage}x) · 现金 ${formatUsd(nextAcct.cash)}` : `持仓 多${formatShares(nextShares)}股 · 现金 ${formatUsd(nextAcct.cash)}`,
            summary: isShort ? `做空(${leverage}x) ${cmd.ticker} 保证金 ${formatUsd(actualMargin)} (空${formatShares(shares)}股 @ ${formatPrice(price)})` : `${isAllIn ? '全仓买入' : '买入'} ${cmd.ticker} ${formatUsd(notional)} (${formatShares(shares)}股 @ ${formatPrice(price)})`,
        });
    }
    function execClosePosition(ctx, isShort) {
        const { nextAcct, existing, cmd, price, feeRate, allowFrac, ts } = ctx, side = isShort ? 'short' : 'long';
        if (!existing || existing.side !== side || Number(existing.shares) <= 1e-6) return { ok: false, reason: `未持有 ${cmd.ticker} ${isShort ? '空头仓位' : '多头仓位'}` };
        const held = Number(existing.shares); let qty = cmd.isAll ? held : Number(cmd.shares || 0);
        if (!allowFrac) qty = Math.floor(qty); qty = roundShares(qty);
        if (!Number.isFinite(qty) || qty <= 0) return { ok: false, reason: `${isShort ? '平空' : '卖出'}数量必须大于 0` };
        if (qty > held + 1e-4) return { ok: false, reason: `仅${isShort ? '做空' : '持有'} ${formatShares(held)} 股 ${cmd.ticker}，不足 ${formatShares(qty)} 股` };
        if (qty >= held - 1e-4) qty = held;
        const notional = roundMoney(qty * price), fee = roundMoney(notional * feeRate), totalMargin = Number(existing.margin || 0);
        const basis = isShort ? roundMoney(totalMargin * (qty / held)) : roundMoney(qty * Number(existing.avgCost || existing.cost || price));
        const pnl = isShort ? roundMoney(roundMoney((Number(existing.entryPrice || price) - price) * qty) - fee) : roundMoney(notional - basis - fee);
        const pnlPct = basis > 0 ? Math.round((pnl / basis) * 10000) / 100 : 0;
        nextAcct.cash = roundMoney(Number(nextAcct.cash || 0) + Math.max(0, isShort ? basis + pnl : notional - fee));
        nextAcct.realized_pnl = roundMoney(Number(nextAcct.realized_pnl || 0) + pnl);
        const rem = roundShares(held - qty), finalRem = rem <= 1e-5 ? 0 : rem;
        if (finalRem === 0) delete nextAcct.positions[cmd.ticker]; else { nextAcct.positions[cmd.ticker].shares = finalRem; if (isShort) nextAcct.positions[cmd.ticker].margin = roundMoney(Math.max(0, totalMargin - basis)); }
        return finalizeTrade(nextAcct, ts, {
            kind: isShort ? 'cover' : 'sell', ticker: cmd.ticker, shares: qty, price, notional, fee, pnl, pnlPct, isWhale: false, isAllIn: false, remainingShares: finalRem, remainingCash: nextAcct.cash,
            snapshotText: `${finalRem > 0 ? `持仓 ${isShort ? '空' : '多'}${formatShares(finalRem)}股` : (isShort ? '已平空' : '已清仓')} · 现金 ${formatUsd(nextAcct.cash)}`,
            summary: `${isShort ? '平空' : (finalRem === 0 ? '清仓卖出' : '卖出')} ${cmd.ticker} ×${formatShares(qty)} @ ${formatPrice(price)} · ${pnl >= 0 ? '盈 ' : '亏 '}${formatSignedUsd(pnl)} (${formatPct(pnlPct)})`,
        });
    }
    function executeTrade(acct, cmd, markPrice, cfg, nowMs) {
        const c = cfg || DEFAULT_CONFIG, price = Number(markPrice);
        if (!Number.isFinite(price) || price <= 0) return { ok: false, reason: `${cmd.ticker} 暂无有效行情报价` };
        if (!['buy', 'sell', 'short', 'cover'].includes(cmd.kind)) return { ok: false, reason: '不支持的交易指令' };
        const nextAcct = JSON.parse(JSON.stringify(acct)); if (!nextAcct.positions || typeof nextAcct.positions !== 'object') nextAcct.positions = {};
        const ctx = { nextAcct, existing: nextAcct.positions[cmd.ticker], cmd, price, c, ts: typeof nowMs === 'number' ? nowMs : Date.now(), feeRate: clampNum(c.commission_bps, 0, 100, 0) / 10000, minTradeUsd: clampNum(c.min_trade_usd, 1, 100000, 100), allowFrac: c.allow_fractional_shares !== false, whaleThreshold: clampNum(c.whale_threshold_usd, 1000, 10000000, 25000) };
        return cmd.kind === 'buy' || cmd.kind === 'short' ? execOpenPosition(ctx, cmd.kind === 'short') : execClosePosition(ctx, cmd.kind === 'cover');
    }
    function checkLiquidationsForSymbol(symbol, markPrice, accountsMap, cfg, nowMs) {
        const sym = normalizeTicker(symbol), price = Number(markPrice); if (!sym || !Number.isFinite(price) || price <= 0) return [];
        const maintRatio = clampNum(cfg?.liquidation_maint_ratio, 0.05, 0.8, 0.2), ts = typeof nowMs === 'number' ? nowMs : Date.now(), events = [];
        accountsMap.forEach((acct, acctKey) => {
            const pos = acct?.positions?.[sym]; if (!pos || pos.side !== 'short' || Number(pos.shares) <= 1e-6) return;
            const shares = Number(pos.shares), entryPrice = Number(pos.entryPrice || price), margin = Number(pos.margin || 0); if (margin <= 0) return;
            const posEquity = margin + (entryPrice - price) * shares; if (posEquity > margin * maintRatio) return;
            const updated = JSON.parse(JSON.stringify(acct)), residual = roundMoney(Math.max(0, posEquity)), loss = roundMoney(residual - margin);
            updated.cash = roundMoney(Number(updated.cash || 0) + residual); updated.realized_pnl = roundMoney(Number(updated.realized_pnl || 0) + loss);
            updated.liquidation_count = Number(updated.liquidation_count || 0) + 1; updated.updated_at = ts; delete updated.positions[sym];
            events.push({ acctKey, account: updated, ticker: sym, shares, entryPrice, markPrice: price, marginLost: roundMoney(margin - residual), loss, remainingCash: updated.cash, snapshotText: `空仓强平 · 现金 ${formatUsd(updated.cash)}`, priority: clampNum(updated.guard_priority, 0, 3, 0), ts });
        });
        return events;
    }

    return {
        DEFAULT_CONFIG, STOCK_DIRECTORY, POPULAR_FALLBACK_POOL, clampNum, roundMoney, roundPrice, roundShares, sanitizeKvKey, normalizeTicker, parseTickerList,
        formatUsd, formatSignedUsd, formatPrice, formatPct, formatShares, formatVolume, accountKeyForPlayer, mapBiliGuardToPriority, priorityToGuardMeta,
        resolvePlayerPriority, checkFanMedalGate, getUsMarketSession, parseDanmakuCommand, getLockDurationMsForPriority, createFocusScheduler, createPosCardQueue,
        createInitialAccount, computeAccountMetrics, computeLeaderboard, summarizePositions, computeRoomSymbolStats, computeGlobalBattleStats,
        computeTopHotTickers, computeDynamicWatchlist, executeTrade, checkLiquidationsForSymbol,
    };
});
