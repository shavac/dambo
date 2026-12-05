(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.UsStockEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const TICKER_REGEX = /^[A-Za-z]{1,5}(\.[A-Za-z])?$/;
    const MAX_KV_KEY_BYTES = 128;
    const sdkUtils = () => (typeof Dambo !== 'undefined' && Dambo && Dambo.utils) || null;

    const DEFAULT_CONFIG = {
        finnhub_api_key: '', market_data_mode: 'auto', enable_finnhub_ws: true, poll_interval_sec: 10,
        market_session_override: 'auto', allow_trading_when_closed: true,
        marquee_major_tickers: 'SPY,QQQ,NVDA,TSLA,AAPL,MSFT,META,AMZN',
        watchlist_tickers: 'NVDA,TSLA,AAPL,MSFT,SPY,QQQ,META,AMZN',
        require_fan_medal: true, room_medal_name: '', min_medal_level: 1, guard_bypass_medal: false,
        focus_auto_rotate_sec: 10, focus_lock_lv0_sec: 8, focus_lock_lv1_sec: 12,
        focus_lock_lv2_sec: 20, focus_lock_lv3_sec: 25, pos_card_duration_sec: 6,
        initial_balance: 100000, min_trade_usd: 100, allow_fractional_shares: true,
        short_leverage: 2, liquidation_maint_ratio: 0.2, commission_bps: 0,
        trade_cooldown_ms: 1500, whale_threshold_usd: 25000, banner_duration_sec: 5,
        hud_title: 'US.TERM // 美股弹幕实盘', bg_mode: 'solid', bg_opacity: 0.95,
        color_up: '#00E676', color_down: '#FF3B30', color_gold: '#F59E0B',
        leaderboard_top_n: 6, leaderboard_sort: 'equity', holding_rotate_sec: 3.5, marquee_speed_sec: 38,
    };

    const STOCK_DIRECTORY = {};
    [
        ['SPY', 'SPDR S&P 500 ETF', 598.42, 468.20, 609.15, 58400000],
        ['QQQ', 'Invesco QQQ Trust', 514.80, 405.10, 531.60, 36200000],
        ['DIA', 'SPDR Dow Jones ETF', 441.25, 365.40, 451.20, 4100000],
        ['IWM', 'iShares Russell 2000', 234.60, 189.20, 244.90, 27900000],
        ['NVDA', 'NVIDIA Corp.', 141.85, 66.25, 152.89, 245000000],
        ['TSLA', 'Tesla Inc.', 346.20, 138.80, 384.29, 92400000],
        ['AAPL', 'Apple Inc.', 234.90, 164.08, 244.63, 48600000],
        ['MSFT', 'Microsoft Corp.', 424.60, 366.50, 468.35, 21300000],
        ['META', 'Meta Platforms', 589.10, 390.40, 638.40, 14800000],
        ['AMZN', 'Amazon.com Inc.', 211.35, 151.61, 233.00, 39700000],
        ['GOOGL', 'Alphabet Inc.', 176.40, 130.67, 201.42, 26500000],
        ['AMD', 'Advanced Micro Devices', 144.30, 118.45, 227.30, 44800000],
        ['AVGO', 'Broadcom Inc.', 179.55, 109.10, 251.88, 28400000],
        ['NFLX', 'Netflix Inc.', 892.40, 472.20, 941.75, 3400000],
        ['COIN', 'Coinbase Global', 298.75, 114.51, 349.75, 11200000],
        ['PLTR', 'Palantir Technologies', 67.80, 15.66, 84.80, 68500000],
        ['MSTR', 'MicroStrategy Inc.', 386.50, 46.80, 543.00, 23900000],
        ['ARM', 'Arm Holdings plc', 142.10, 66.00, 188.75, 7400000],
        ['SMCI', 'Super Micro Computer', 36.40, 17.25, 122.90, 55600000],
        ['INTC', 'Intel Corp.', 24.35, 18.51, 51.28, 64100000],
        ['MU', 'Micron Technology', 104.20, 79.15, 157.54, 19800000],
        ['TSM', 'TSMC ADR', 191.60, 98.50, 212.60, 15300000],
        ['BABA', 'Alibaba Group ADR', 91.45, 66.63, 117.82, 18900000],
        ['PDD', 'PDD Holdings ADR', 109.80, 88.01, 164.69, 9700000],
        ['NIO', 'NIO Inc. ADR', 4.86, 3.61, 9.57, 45200000],
        ['JPM', 'JPMorgan Chase', 244.70, 161.20, 254.31, 8900000],
        ['GS', 'Goldman Sachs', 591.20, 365.40, 612.73, 2300000],
        ['V', 'Visa Inc.', 312.80, 252.70, 321.65, 6100000],
        ['MA', 'Mastercard Inc.', 528.40, 416.80, 540.10, 2700000],
        ['BRK.B', 'Berkshire Hathaway B', 472.10, 355.00, 484.82, 3900000],
        ['UNH', 'UnitedHealth Group', 592.30, 436.38, 630.73, 3500000],
        ['LLY', 'Eli Lilly & Co.', 794.50, 576.10, 972.53, 3200000],
        ['XOM', 'Exxon Mobil Corp.', 118.40, 95.77, 126.34, 14600000],
        ['GME', 'GameStop Corp.', 28.95, 9.95, 64.83, 18500000],
        ['AMC', 'AMC Entertainment', 4.52, 2.38, 11.88, 22100000],
        ['RIVN', 'Rivian Automotive', 12.65, 8.26, 24.62, 34500000],
        ['HOOD', 'Robinhood Markets', 38.40, 10.22, 43.95, 26300000],
        ['SOFI', 'SoFi Technologies', 15.85, 6.01, 17.19, 48100000],
        ['UBER', 'Uber Technologies', 71.90, 54.84, 87.00, 21400000],
        ['COST', 'Costco Wholesale', 964.20, 645.30, 995.00, 1900000],
        ['WMT', 'Walmart Inc.', 91.60, 52.10, 96.18, 14900000],
        ['DIS', 'Walt Disney Co.', 114.20, 83.91, 123.74, 9800000],
        ['BA', 'Boeing Co.', 156.80, 137.03, 267.54, 10300000],
        ['PYPL', 'PayPal Holdings', 86.75, 55.77, 93.66, 11400000],
        ['CRM', 'Salesforce Inc.', 341.20, 212.00, 369.00, 5400000],
        ['ORCL', 'Oracle Corp.', 184.50, 101.20, 198.31, 9600000],
        ['TLT', 'iShares 20+ Yr Treasury', 92.30, 85.60, 101.64, 33200000],
        ['GLD', 'SPDR Gold Shares', 245.10, 184.30, 257.71, 7200000],
    ].forEach(([sym, name, price, w52Low, w52High, avgVol]) => {
        STOCK_DIRECTORY[sym] = { name, price, w52Low, w52High, avgVol };
    });

    const POPULAR_FALLBACK_POOL = [
        'NVDA', 'TSLA', 'AAPL', 'MSFT', 'SPY', 'QQQ', 'META', 'AMZN',
        'GOOGL', 'AMD', 'COIN', 'PLTR', 'MSTR', 'AVGO', 'NFLX', 'BABA',
    ];

    const GUARD_META = [
        { priority: 0, biliLevel: 0, label: '', shortLabel: '灯牌', icon: '', cssClass: 'guard-lv0' },
        { priority: 1, biliLevel: 3, label: '舰长', shortLabel: '舰长 Lv1', icon: '⚓', cssClass: 'guard-lv1' },
        { priority: 2, biliLevel: 2, label: '提督', shortLabel: '提督 Lv2', icon: '⚔️', cssClass: 'guard-lv2' },
        { priority: 3, biliLevel: 1, label: '总督', shortLabel: '总督 Lv3', icon: '👑', cssClass: 'guard-lv3' },
    ];

    function clampNum(val, min, max, fallback) {
        const u = sdkUtils();
        if (u && typeof u.clamp === 'function') return u.clamp(val, min, max, fallback);
        const n = Number(val);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    }

    function roundDec(v, d) {
        const u = sdkUtils();
        if (u && typeof u.roundTo === 'function') return u.roundTo(v, d);
        if (!Number.isFinite(v)) return 0;
        const f = Math.pow(10, d);
        return Math.round(v * f) / f;
    }

    const roundMoney = (v) => roundDec(v, 2);
    const roundPrice = (v) => roundDec(v, 4);
    const roundShares = (v) => roundDec(v, 4);

    function fnv1aHex(str) {
        const u = sdkUtils();
        if (u && typeof u.fnv1aHex === 'function') return u.fnv1aHex(str);
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(16).padStart(8, '0');
    }

    const utf8ByteLength = (str) => (typeof TextEncoder === 'function' ? new TextEncoder().encode(str).length : unescape(encodeURIComponent(str)).length);

    function sanitizeKvKey(raw, prefixFallback) {
        let s = String(raw || '').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim();
        if (!s || s === '.' || s === '..') s = `${prefixFallback || 'acct'}_${fnv1aHex(String(raw || 'anon'))}`;
        if (utf8ByteLength(s) <= MAX_KV_KEY_BYTES) return s;
        const suffix = '_' + fnv1aHex(s);
        let cut = s.slice(0, 64);
        while (cut.length > 1 && utf8ByteLength(cut + suffix) > MAX_KV_KEY_BYTES) cut = cut.slice(0, -1);
        return cut + suffix;
    }

    function normalizeTicker(raw) {
        if (raw === null || raw === undefined) return null;
        const t = String(raw).trim().replace(/^\$/, '').toUpperCase();
        return TICKER_REGEX.test(t) ? t : null;
    }

    function parseTickerList(str, fallbackCsv, limit) {
        const seen = new Set(), out = [];
        const parts = String(str || fallbackCsv || '').split(/[\s,，;|]+/);
        for (let i = 0; i < parts.length; i++) {
            const sym = normalizeTicker(parts[i]);
            if (sym && !seen.has(sym)) {
                seen.add(sym);
                out.push(sym);
                if (limit && out.length >= limit) break;
            }
        }
        return out;
    }

    function formatUsd(val, compact) {
        const n = Number(val || 0), abs = Math.abs(n), sign = n < 0 ? '-' : '';
        if (compact) {
            if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
            if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
            if (abs >= 1e4) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
        }
        return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: abs >= 1000 ? 0 : 2, maximumFractionDigits: 2 })}`;
    }

    const formatSignedUsd = (val, compact) => `${Number(val || 0) > 0 ? '+' : ''}${formatUsd(val, compact)}`;

    function formatPrice(val) {
        const n = Number(val || 0);
        if (!Number.isFinite(n) || n <= 0) return '$--.--';
        return `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
    }

    const formatPct = (pct) => `${Number(pct || 0) > 0 ? '+' : ''}${Number(pct || 0).toFixed(2)}%`;

    function formatShares(shares) {
        const n = Number(shares || 0);
        if (!Number.isFinite(n)) return '0';
        return Math.abs(n - Math.round(n)) < 1e-4 ? String(Math.round(n)) : parseFloat(n.toFixed(4)).toString();
    }

    function formatVolume(vol) {
        const n = Number(vol || 0);
        if (!Number.isFinite(n) || n <= 0) return '--';
        if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
        if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
        if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
        return String(Math.round(n));
    }

    function accountKeyForPlayer(player) {
        const uidNum = Number(player && player.uid);
        if (Number.isFinite(uidNum) && uidNum > 0) return `uid:${Math.floor(uidNum)}`;
        const uname = String((player && (player.uname || player.name)) || '观众').trim() || '观众';
        return sanitizeKvKey(`name:${uname}`, 'name');
    }

    const mapBiliGuardToPriority = (lv) => ({ 1: 3, 2: 2, 3: 1 }[Number(lv)] || 0);
    const priorityToGuardMeta = (p) => Object.assign({}, GUARD_META[clampNum(Math.floor(Number(p || 0)), 0, 3, 0)]);

    function resolvePlayerPriority(item, guardCacheMap, manualOverrideMap) {
        const acctKey = accountKeyForPlayer(item);
        if (manualOverrideMap && manualOverrideMap.has(acctKey)) {
            const ov = Number(manualOverrideMap.get(acctKey));
            if (Number.isFinite(ov) && ov >= 0 && ov <= 3) return Math.floor(ov);
        }
        if (item && Number.isFinite(Number(item.guard_priority)) && Number(item.guard_priority) >= 0) {
            return clampNum(item.guard_priority, 0, 3, 0);
        }
        const directBili = mapBiliGuardToPriority(item && item.guard_level);
        if (directBili > 0) return directBili;
        const cached = guardCacheMap && guardCacheMap.get(acctKey);
        return cached && Number.isFinite(Number(cached.priority)) ? clampNum(cached.priority, 0, 3, 0) : 0;
    }

    function checkFanMedalGate(item, cfg, currentRoomId, resolvedPriority) {
        const c = cfg || DEFAULT_CONFIG;
        if (!c.require_fan_medal || (c.guard_bypass_medal && Number(resolvedPriority || 0) > 0)) return { allowed: true, reason: '' };
        const medalName = item && typeof item.medal_name === 'string' ? item.medal_name.trim() : '';
        if (!medalName) return { allowed: false, reason: 'NO_MEDAL' };
        const minLv = clampNum(c.min_medal_level, 1, 40, 1);
        const rawLv = item && item.medal_level != null ? Number(item.medal_level) : 1;
        if ((Number.isFinite(rawLv) ? rawLv : 0) < minLv) return { allowed: false, reason: 'MEDAL_LEVEL_LOW' };
        const expectedMedal = typeof c.room_medal_name === 'string' ? c.room_medal_name.trim() : '';
        if (expectedMedal && medalName.toLowerCase() !== expectedMedal.toLowerCase()) return { allowed: false, reason: 'MEDAL_ROOM_MISMATCH' };
        if (item && item.medal_room_id != null && Number(item.medal_room_id) > 0 && Number(currentRoomId) > 0 && Number(item.medal_room_id) !== Number(currentRoomId)) {
            return { allowed: false, reason: 'MEDAL_ROOM_ID_MISMATCH' };
        }
        return { allowed: true, reason: '' };
    }

    // US Market Session & ET Clock (NYSE Holidays)
    const nthWeekdayOfMonth = (y, m, wd, n) => 1 + ((wd - new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 7) % 7) + (n - 1) * 7;
    function lastWeekdayOfMonth(y, m, wd) {
        const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return dim - ((new Date(Date.UTC(y, m - 1, dim)).getUTCDay() - wd + 7) % 7);
    }
    function observedFixedHoliday(y, m, d) {
        const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        const dt = dow === 6 ? new Date(Date.UTC(y, m - 1, d - 1)) : (dow === 0 ? new Date(Date.UTC(y, m - 1, d + 1)) : null);
        return dt ? `${dt.getUTCMonth() + 1}-${dt.getUTCDate()}` : `${m}-${d}`;
    }
    function easterGoodFridayKey(y) {
        const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
        const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
        const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const gf = new Date(Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) - 1));
        return `${gf.getUTCMonth() + 1}-${gf.getUTCDate()}`;
    }
    function isNyseHolidayEt(y, m, d) {
        return new Set([
            observedFixedHoliday(y, 1, 1), `1-${nthWeekdayOfMonth(y, 1, 1, 3)}`, `2-${nthWeekdayOfMonth(y, 2, 1, 3)}`,
            easterGoodFridayKey(y), `5-${lastWeekdayOfMonth(y, 5, 1)}`, observedFixedHoliday(y, 6, 19),
            observedFixedHoliday(y, 7, 4), `9-${nthWeekdayOfMonth(y, 9, 1, 1)}`, `11-${nthWeekdayOfMonth(y, 11, 4, 4)}`,
            observedFixedHoliday(y, 12, 25),
        ]).has(`${m}-${d}`);
    }

    const ET_PARTS_FMT = typeof Intl !== 'undefined' && Intl.DateTimeFormat
        ? new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
            weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZoneName: 'short',
        })
        : null;

    function getEtParts(nowMs) {
        const dt = new Date(nowMs);
        if (!ET_PARTS_FMT) {
            return {
                year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate(),
                weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()],
                hour: dt.getUTCHours(), minute: dt.getUTCMinutes(), second: dt.getUTCSeconds(), tzName: 'ET',
            };
        }
        const map = {};
        ET_PARTS_FMT.formatToParts(dt).forEach((p) => { map[p.type] = p.value; });
        const hr = parseInt(map.hour || '0', 10);
        return {
            year: parseInt(map.year || '2026', 10), month: parseInt(map.month || '1', 10), day: parseInt(map.day || '1', 10),
            weekday: map.weekday || 'Mon', hour: hr === 24 ? 0 : hr,
            minute: parseInt(map.minute || '0', 10), second: parseInt(map.second || '0', 10), tzName: map.timeZoneName || 'ET',
        };
    }

    const pad2 = (n) => (n < 10 ? `0${n}` : String(n));
    const SESSION_LABELS = {
        regular: { code: 'regular', cnLabel: '已开市·盘中交易', enLabel: 'Regular Hours', fullLabel: '已开市·盘中交易 Regular Hours' },
        pre: { code: 'pre', cnLabel: '盘前交易', enLabel: 'Pre-Market', fullLabel: '盘前交易 Pre-Market' },
        after: { code: 'after', cnLabel: '盘后交易', enLabel: 'After-Hours', fullLabel: '盘后交易 After-Hours' },
        closed: { code: 'closed', cnLabel: '已闭市', enLabel: 'Market Closed', fullLabel: '已闭市 Market Closed' },
    };

    function getUsMarketSession(nowMs, overrideMode) {
        const et = getEtParts(typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now());
        const ov = typeof overrideMode === 'string' ? overrideMode.trim().toLowerCase() : 'auto';
        let code = 'closed';
        if (SESSION_LABELS[ov]) code = ov;
        else if (et.weekday !== 'Sat' && et.weekday !== 'Sun' && !isNyseHolidayEt(et.year, et.month, et.day)) {
            const mins = et.hour * 60 + et.minute;
            code = mins >= 240 && mins < 570 ? 'pre' : (mins >= 570 && mins < 960 ? 'regular' : (mins >= 960 && mins < 1200 ? 'after' : 'closed'));
        }
        return Object.assign({}, SESSION_LABELS[code] || SESSION_LABELS.closed, {
            etTimeStr: `${pad2(et.hour)}:${pad2(et.minute)}:${pad2(et.second)}`,
            etDateStr: `${et.year}-${pad2(et.month)}-${pad2(et.day)}`,
            tzName: et.tzName || 'ET',
        });
    }

    // Danmaku Command Parser
    function parseAmountToken(rawToken) {
        if (!rawToken) return null;
        const t = String(rawToken).trim().toLowerCase().replace(/,/g, '').replace(/^\$/, '');
        if (!t) return null;
        if (/^(all|allin|all-in|max|梭哈|全仓|全部)$/.test(t)) return { isAll: true, value: 0 };
        const m = t.match(/^(\d+(?:\.\d+)?)\s*(k|千|w|万)?$/i);
        if (!m) return null;
        let num = parseFloat(m[1]);
        if (!Number.isFinite(num) || num <= 0) return null;
        const unit = (m[2] || '').toLowerCase();
        if (unit === 'k' || unit === '千') num *= 1000;
        if (unit === 'w' || unit === '万') num *= 10000;
        return { isAll: false, value: num };
    }

    function parseDanmakuCommand(rawText) {
        if (typeof rawText !== 'string') return null;
        const cleaned = rawText.replace(/[\s\u3000]+/g, ' ').replace(/^[/!！]+/, '').trim();
        if (!cleaned || cleaned.length > 80) return null;

        if (/^(?:开户|注册|领钱|open)$/i.test(cleaned)) return { kind: 'open' };
        if (/^(?:资产|余额|现金|净值|bal|balance)$/i.test(cleaned)) return { kind: 'bal' };
        if (/^(?:持仓|我的持仓|查询持仓|账户|查账|pos|position|positions|account)$/i.test(cleaned)) return { kind: 'pos' };

        const parts = cleaned.split(' ');
        if (parts.length < 2 || parts.length > 3) return null;
        const verb = parts[0].toLowerCase();
        const ticker = normalizeTicker(parts[1]);
        if (!ticker) return null;

        if (parts.length === 2) {
            if (/^(?:查股|查|行情|报价|quote|q)$/i.test(verb)) return { kind: 'quote', ticker };
            if (/^(?:全仓|梭哈|allin|all-in)$/i.test(verb)) return { kind: 'buy', ticker, amount: 0, isAll: true };
            if (/^(?:清仓|close|sellall)$/i.test(verb)) return { kind: 'sell', ticker, shares: 0, isAll: true };
            if (/^(?:平空|cover)$/i.test(verb)) return { kind: 'cover', ticker, shares: 0, isAll: true };
            return null;
        }
        const parsed = parseAmountToken(parts[2]);
        if (!parsed) return null;
        if (/^(?:买入|买|做多|buy|b|long)$/i.test(verb)) return { kind: 'buy', ticker, amount: parsed.value, isAll: parsed.isAll };
        if (/^(?:卖出|卖|sell|s)$/i.test(verb)) return { kind: 'sell', ticker, shares: parsed.value, isAll: parsed.isAll };
        if (/^(?:做空|空|short)$/i.test(verb)) return { kind: 'short', ticker, amount: parsed.value, isAll: parsed.isAll };
        if (/^(?:平空|cover)$/i.test(verb)) return { kind: 'cover', ticker, shares: parsed.value, isAll: parsed.isAll };
        return null;
    }

    // Priority Queues: Focus Scheduler & Pos Card Queue
    const sortByPriority = (q) => q.sort((a, b) => (b.priority !== a.priority ? b.priority - a.priority : a.seq - b.seq));

    function getLockDurationMsForPriority(priority, cfg) {
        const c = cfg || DEFAULT_CONFIG;
        const p = Number(priority || 0);
        if (p >= 3) return clampNum(c.focus_lock_lv3_sec, 5, 120, 25) * 1000;
        if (p === 2) return clampNum(c.focus_lock_lv2_sec, 5, 120, 20) * 1000;
        if (p === 1) return clampNum(c.focus_lock_lv1_sec, 4, 60, 12) * 1000;
        return clampNum(c.focus_lock_lv0_sec, 3, 60, 8) * 1000;
    }

    function createFocusScheduler(initialSymbol) {
        let currentFocus = normalizeTicker(initialSymbol) || 'NVDA';
        let activeLock = null, queue = [], lastRotateAt = 0, rotateCursor = 0, seqCounter = 1;

        function activateEntry(req, nowMs, cfg) {
            const durationMs = req.durationMs > 0 ? req.durationMs : getLockDurationMsForPriority(req.priority, cfg);
            currentFocus = req.symbol;
            activeLock = {
                symbol: req.symbol, kind: req.kind || 'quote', showSuperCard: Boolean(req.showSuperCard),
                priority: Number(req.priority || 0), ownerUid: Number(req.ownerUid || 0),
                ownerName: req.ownerName || '观众', ownerFace: req.ownerFace || '',
                guardMeta: priorityToGuardMeta(req.priority), startedAt: nowMs,
                expiresAt: nowMs + durationMs, durationMs, preempted: Boolean(req.preempted),
            };
            lastRotateAt = nowMs;
            return activeLock;
        }

        return {
            getState(nowMs) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now();
                return { currentFocus, activeLock, remainingMs: activeLock ? Math.max(0, activeLock.expiresAt - ts) : 0, queue: queue.slice(), queueLength: queue.length, lastRotateAt };
            },
            setManualFocus(symbol, nowMs, cfg) {
                const sym = normalizeTicker(symbol);
                if (!sym) return null;
                queue = queue.filter((q) => q.symbol !== sym);
                return activateEntry({
                    symbol: sym, kind: 'manual', showSuperCard: false, priority: 3, ownerUid: 0,
                    ownerName: '主播控制台', ownerFace: '', durationMs: getLockDurationMsForPriority(2, cfg), preempted: Boolean(activeLock),
                }, typeof nowMs === 'number' ? nowMs : Date.now(), cfg);
            },
            requestFocus(req, nowMs, cfg) {
                const sym = normalizeTicker(req && req.symbol);
                if (!sym) return { activated: false, queued: false };
                const ts = typeof nowMs === 'number' ? nowMs : Date.now();
                const priority = clampNum(req.priority, 0, 3, 0);
                if (activeLock && ts >= activeLock.expiresAt) activeLock = null;

                if (!activeLock || priority > activeLock.priority) {
                    const prev = activeLock;
                    const item = activateEntry({
                        symbol: sym, kind: req.kind || 'quote', showSuperCard: Boolean(req.showSuperCard), priority,
                        ownerUid: req.ownerUid || 0, ownerName: req.ownerName || '观众', ownerFace: req.ownerFace || '', preempted: Boolean(prev),
                    }, ts, cfg);
                    return { activated: true, preempted: Boolean(prev), preemptedOwner: prev ? prev.ownerName : '', item };
                }
                if (activeLock.symbol === sym && activeLock.ownerName === (req.ownerName || '观众') && priority === activeLock.priority) {
                    const extDur = getLockDurationMsForPriority(priority, cfg);
                    activeLock.expiresAt = ts + extDur;
                    activeLock.durationMs = extDur;
                    if (req.showSuperCard) activeLock.showSuperCard = true;
                    return { activated: true, extended: true, preempted: false, item: activeLock };
                }

                const idx = queue.findIndex((q) => q.symbol === sym && q.showSuperCard === Boolean(req.showSuperCard));
                const entry = {
                    seq: seqCounter++, symbol: sym, kind: req.kind || 'quote', showSuperCard: Boolean(req.showSuperCard),
                    priority, ownerUid: req.ownerUid || 0, ownerName: req.ownerName || '观众',
                    ownerFace: req.ownerFace || '', guardMeta: priorityToGuardMeta(priority), enqueuedAt: ts,
                };
                if (idx !== -1) { if (priority >= queue[idx].priority) queue[idx] = entry; }
                else queue.push(entry);
                sortByPriority(queue);
                if (queue.length > 24) queue.length = 24;
                const pos = queue.findIndex((q) => q.seq === entry.seq) + 1;
                return { activated: false, queued: true, queuePos: pos > 0 ? pos : queue.length, item: entry };
            },
            tick(nowMs, watchlist, cfg) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now();
                const list = Array.isArray(watchlist) && watchlist.length ? watchlist : ['NVDA'];
                if (activeLock && ts >= activeLock.expiresAt) {
                    activeLock = null;
                    if (queue.length) return { changed: true, reason: 'dequeue', activeLock: activateEntry(queue.shift(), ts, cfg) };
                    lastRotateAt = ts;
                    return { changed: true, reason: 'unlock', activeLock: null };
                }
                if (!activeLock && queue.length) return { changed: true, reason: 'dequeue', activeLock: activateEntry(queue.shift(), ts, cfg) };
                if (!activeLock) {
                    if (lastRotateAt === 0) {
                        lastRotateAt = ts;
                        if (!list.includes(currentFocus)) { currentFocus = list[0]; return { changed: true, reason: 'init', activeLock: null }; }
                        return { changed: false, reason: 'idle', activeLock: null };
                    }
                    if (ts - lastRotateAt >= clampNum(cfg && cfg.focus_auto_rotate_sec, 3, 120, 10) * 1000) {
                        lastRotateAt = ts;
                        const curIdx = list.indexOf(currentFocus);
                        rotateCursor = curIdx >= 0 ? (curIdx + 1) % list.length : (rotateCursor + 1) % list.length;
                        currentFocus = list[rotateCursor];
                        return { changed: true, reason: 'rotate', activeLock: null };
                    }
                }
                return { changed: false, reason: 'steady', activeLock };
            },
            reset(symbol) { currentFocus = normalizeTicker(symbol) || 'NVDA'; activeLock = null; queue = []; lastRotateAt = Date.now(); },
        };
    }

    function createPosCardQueue() {
        let activeCard = null, queue = [], seqCounter = 1;
        function activate(req, nowMs, cfg) {
            const dwellMs = clampNum(cfg && cfg.pos_card_duration_sec, 3, 20, 6) * 1000;
            activeCard = Object.assign({}, req, {
                face: req.face || '', priority: Number(req.priority || 0), guardMeta: priorityToGuardMeta(req.priority),
                startedAt: nowMs, expiresAt: nowMs + dwellMs, durationMs: dwellMs, preempted: Boolean(req.preempted),
            });
            return activeCard;
        }
        return {
            getState(nowMs) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now();
                return { activeCard, remainingMs: activeCard ? Math.max(0, activeCard.expiresAt - ts) : 0, queueLength: queue.length };
            },
            push(req, nowMs, cfg) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now();
                const priority = clampNum(req.priority, 0, 3, 0);
                if (activeCard && ts >= activeCard.expiresAt) activeCard = null;
                if (!activeCard || priority > activeCard.priority || activeCard.acctKey === req.acctKey) {
                    const prev = activeCard && activeCard.acctKey !== req.acctKey ? activeCard : null;
                    return { shown: true, preempted: Boolean(prev), card: activate(Object.assign({}, req, { priority, preempted: Boolean(prev) }), ts, cfg) };
                }
                const entry = Object.assign({ seq: seqCounter++ }, req, { face: req.face || '', priority });
                const idx = queue.findIndex((q) => q.acctKey === req.acctKey);
                if (idx !== -1) queue[idx] = entry; else queue.push(entry);
                sortByPriority(queue);
                if (queue.length > 16) queue.length = 16;
                return { shown: false, queued: true, queueLength: queue.length };
            },
            tick(nowMs, cfg) {
                const ts = typeof nowMs === 'number' ? nowMs : Date.now();
                if (activeCard && ts >= activeCard.expiresAt) {
                    activeCard = null;
                    return { changed: true, activeCard: queue.length ? activate(queue.shift(), ts, cfg) : null };
                }
                if (!activeCard && queue.length) return { changed: true, activeCard: activate(queue.shift(), ts, cfg) };
                return { changed: false, activeCard };
            },
            clear() { activeCard = null; queue = []; },
        };
    }

    // Account Valuation, Leaderboard & Room Stats
    function createInitialAccount(player, priority, cfg, nowMs) {
        const initBal = clampNum(cfg && cfg.initial_balance, 1000, 100000000, 100000);
        const ts = typeof nowMs === 'number' ? nowMs : Date.now();
        return {
            uid: Number((player && player.uid) || 0),
            name: String((player && (player.uname || player.name)) || '观众').trim() || '观众',
            face: (player && player.face) || '', medal_name: (player && player.medal_name) || '',
            medal_level: Number((player && player.medal_level) || 0), guard_priority: clampNum(priority, 0, 3, 0),
            cash: initBal, initial_balance: initBal, positions: {},
            realized_pnl: 0, trade_count: 0, liquidation_count: 0, created_at: ts, updated_at: ts,
        };
    }

    function getMarkPrice(symbol, quotesMap, fallbackPrice) {
        const q = quotesMap && quotesMap.get ? quotesMap.get(symbol) : null;
        if (q && Number(q.c) > 0) return Number(q.c);
        if (fallbackPrice && Number(fallbackPrice) > 0) return Number(fallbackPrice);
        const dir = STOCK_DIRECTORY[symbol];
        return dir && dir.price > 0 ? dir.price : 0;
    }

    function computeAccountMetrics(acct, quotesMap, cfg) {
        const cash = Number((acct && acct.cash) || 0);
        const positions = (acct && acct.positions && typeof acct.positions === 'object') ? acct.positions : {};
        let longMarketVal = 0, shortEquityVal = 0, longNotional = 0, shortNotional = 0;
        const holdings = [];

        Object.entries(positions).forEach(([sym, p]) => {
            if (!p || Number(p.shares) <= 1e-6) return;
            const shares = Number(p.shares), isShort = p.side === 'short';
            const entry = Number((isShort ? p.entryPrice : p.avgCost) !== undefined ? (isShort ? p.entryPrice : p.avgCost) : (p.cost || 0));
            const markPrice = getMarkPrice(sym, quotesMap, entry);
            const notional = shares * markPrice;
            const margin = isShort ? Number(p.margin || 0) : shares * entry;
            const unrealizedPnl = isShort ? (entry - markPrice) * shares : notional - margin;
            const marketVal = isShort ? margin + unrealizedPnl : notional;
            if (isShort) { shortEquityVal += marketVal; shortNotional += notional; }
            else { longMarketVal += marketVal; longNotional += notional; }
            holdings.push({
                side: isShort ? 'short' : 'long', ticker: sym, shares, entryPrice: entry, markPrice,
                marketVal: roundMoney(marketVal), notional: roundMoney(notional), margin: roundMoney(margin),
                leverage: isShort ? Number(p.leverage || (cfg && cfg.short_leverage) || 2) : 1,
                unrealizedPnl: roundMoney(unrealizedPnl), pnlPct: margin > 0 ? Math.round((unrealizedPnl / margin) * 10000) / 100 : 0,
            });
        });

        holdings.sort((a, b) => b.notional - a.notional);
        const totalEquity = roundMoney(cash + longMarketVal + shortEquityVal);
        const initBal = Number((acct && acct.initial_balance) || (cfg && cfg.initial_balance) || 100000);
        const pnl = roundMoney(totalEquity - initBal);
        return {
            cash: roundMoney(cash), longMarketVal: roundMoney(longMarketVal), shortEquityVal: roundMoney(shortEquityVal),
            longNotional: roundMoney(longNotional), shortNotional: roundMoney(shortNotional),
            totalEquity, initialBalance: initBal, pnl, pnlPct: initBal > 0 ? Math.round((pnl / initBal) * 10000) / 100 : 0, holdings,
        };
    }

    function computeLeaderboard(accountsMap, quotesMap, cfg) {
        const list = [];
        accountsMap.forEach((acct, key) => {
            if (!acct || typeof acct !== 'object') return;
            const m = computeAccountMetrics(acct, quotesMap, cfg);
            const priority = clampNum(acct.guard_priority, 0, 3, 0);
            list.push({
                key, uid: Number(acct.uid || 0), name: acct.name || '观众', face: acct.face || '',
                medalName: acct.medal_name || '', medalLevel: Number(acct.medal_level || 0),
                guardPriority: priority, guardMeta: priorityToGuardMeta(priority),
                cash: m.cash, totalEquity: m.totalEquity, initialBalance: m.initialBalance,
                pnl: m.pnl, pnlPct: m.pnlPct, holdings: m.holdings,
                tradeCount: Number(acct.trade_count || 0), liquidationCount: Number(acct.liquidation_count || 0),
                updatedAt: Number(acct.updated_at || 0),
            });
        });
        const byRet = cfg && cfg.leaderboard_sort === 'return_pct';
        list.sort((a, b) => {
            const p1 = byRet ? b.pnlPct - a.pnlPct : b.totalEquity - a.totalEquity;
            const p2 = byRet ? b.totalEquity - a.totalEquity : b.pnlPct - a.pnlPct;
            return p1 || p2 || (b.guardPriority - a.guardPriority) || (b.updatedAt - a.updatedAt);
        });
        list.forEach((row, i) => { row.rank = i + 1; });
        return list;
    }

    function computeRoomSymbolStats(symbol, accountsMap, quotesMap) {
        const sym = normalizeTicker(symbol);
        let longNotional = 0, shortNotional = 0, longShares = 0, shortShares = 0, longCostSum = 0, shortEntrySum = 0, longHolders = 0, shortHolders = 0;
        if (sym && accountsMap) {
            accountsMap.forEach((acct) => {
                const pos = acct && acct.positions && acct.positions[sym];
                if (!pos || Number(pos.shares) <= 1e-6) return;
                const sh = Number(pos.shares), mark = getMarkPrice(sym, quotesMap, pos.avgCost || pos.entryPrice || 0);
                if (pos.side === 'short') {
                    shortHolders++; shortShares += sh; shortEntrySum += sh * Number(pos.entryPrice || pos.cost || mark); shortNotional += sh * mark;
                } else {
                    longHolders++; longShares += sh; longCostSum += sh * Number(pos.avgCost || pos.cost || mark); longNotional += sh * mark;
                }
            });
        }
        const totalNotional = longNotional + shortNotional, totalShares = longShares + shortShares;
        const longPct = totalNotional > 0 ? Math.round((longNotional / totalNotional) * 1000) / 10 : 50;
        return {
            symbol: sym || '', longNotional: roundMoney(longNotional), shortNotional: roundMoney(shortNotional),
            totalNotional: roundMoney(totalNotional), longPct, shortPct: totalNotional > 0 ? Math.round((100 - longPct) * 10) / 10 : 50,
            longHolders, shortHolders, longAvgCost: longShares > 0 ? roundPrice(longCostSum / longShares) : 0,
            shortAvgCost: shortShares > 0 ? roundPrice(shortEntrySum / shortShares) : 0,
            overallAvgCost: totalShares > 0 ? roundPrice((longCostSum + shortEntrySum) / totalShares) : 0,
        };
    }

    function computeGlobalBattleStats(accountsMap, quotesMap) {
        let totalLongUsd = 0, totalShortUsd = 0, longCount = 0, shortCount = 0;
        accountsMap.forEach((acct) => {
            if (!acct || !acct.positions || typeof acct.positions !== 'object') return;
            Object.entries(acct.positions).forEach(([sym, p]) => {
                if (!p || Number(p.shares) <= 1e-6) return;
                const notional = Number(p.shares) * getMarkPrice(sym, quotesMap, p.avgCost || p.entryPrice || 0);
                if (p.side === 'short') { totalShortUsd += notional; shortCount++; }
                else { totalLongUsd += notional; longCount++; }
            });
        });
        const total = totalLongUsd + totalShortUsd;
        const longPct = total > 0 ? Math.round((totalLongUsd / total) * 1000) / 10 : 50;
        return {
            totalLongUsd: roundMoney(totalLongUsd), totalShortUsd: roundMoney(totalShortUsd), totalUsd: roundMoney(total),
            longPct, shortPct: total > 0 ? Math.round((100 - longPct) * 10) / 10 : 50, longCount, shortCount,
        };
    }

    function aggregateHeldTickers(accountsMap, quotesMap) {
        const map = new Map();
        if (!accountsMap || typeof accountsMap.forEach !== 'function') return [];
        accountsMap.forEach((acct) => {
            if (!acct || !acct.positions || typeof acct.positions !== 'object') return;
            Object.entries(acct.positions).forEach(([sym, p]) => {
                const norm = p && Number(p.shares) > 1e-6 ? normalizeTicker(sym) : null;
                if (!norm) return;
                const cur = map.get(norm) || { symbol: norm, capital: 0, holders: 0, isHeld: true };
                cur.capital += Number(p.shares) * getMarkPrice(norm, quotesMap, p.avgCost || p.entryPrice || 0);
                cur.holders += 1;
                map.set(norm, cur);
            });
        });
        return Array.from(map.values()).sort((a, b) => (b.capital - a.capital) || (b.holders - a.holders) || a.symbol.localeCompare(b.symbol));
    }

    function computeTopHotTickers(accountsMap, quotesMap, watchlist, limit) {
        const cap = clampNum(limit, 1, 20, 12);
        const ranked = aggregateHeldTickers(accountsMap, quotesMap);
        const seen = new Set(ranked.map((r) => r.symbol));
        const pool = (Array.isArray(watchlist) ? watchlist : []).concat(POPULAR_FALLBACK_POOL);
        for (let i = 0; i < pool.length && ranked.length < cap; i++) {
            const sym = normalizeTicker(pool[i]);
            if (sym && !seen.has(sym)) { seen.add(sym); ranked.push({ symbol: sym, capital: 0, holders: 0, isHeld: false }); }
        }
        return ranked.slice(0, cap);
    }

    function computeDynamicWatchlist(accountsMap, quotesMap, recentQuotes, fallbackWatchlist, limit) {
        const cap = clampNum(limit, 1, 20, 8);
        const held = aggregateHeldTickers(accountsMap, quotesMap);
        const heldBySymbol = new Map(held.map((h) => [h.symbol, h]));
        const uniqueQuotes = [], recentSet = new Set();
        (Array.isArray(recentQuotes) ? recentQuotes : []).forEach((r) => {
            const sym = normalizeTicker(r);
            if (sym && !recentSet.has(sym)) { recentSet.add(sym); uniqueQuotes.push(sym); }
        });

        let heldTop = held.slice(0, cap);
        const extraQuotes = uniqueQuotes.filter((s) => !heldTop.some((h) => h.symbol === s));
        let selectedQuotes = extraQuotes;
        if (heldTop.length + extraQuotes.length > cap) {
            const keepQ = Math.min(extraQuotes.length, Math.max(cap - heldTop.length, Math.min(3, cap)));
            heldTop = heldTop.slice(0, Math.max(0, cap - keepQ));
            const trimmedSet = new Set(heldTop.map((h) => h.symbol));
            selectedQuotes = uniqueQuotes.filter((s) => !trimmedSet.has(s)).slice(0, Math.max(0, cap - heldTop.length));
        }

        const result = [], usedSet = new Set();
        const pushRow = (symbol, source, capital, holders) => {
            if (!usedSet.has(symbol) && result.length < cap) { usedSet.add(symbol); result.push({ symbol, source, capital, holders }); }
        };
        heldTop.forEach((h) => pushRow(h.symbol, recentSet.has(h.symbol) ? 'both' : 'held', h.capital, h.holders));
        selectedQuotes.forEach((sym) => {
            const h = heldBySymbol.get(sym);
            pushRow(sym, h ? 'both' : 'quote', h ? h.capital : 0, h ? h.holders : 0);
        });
        if (result.length < cap) {
            (Array.isArray(fallbackWatchlist) ? fallbackWatchlist : []).concat(POPULAR_FALLBACK_POOL).forEach((s) => {
                const sym = normalizeTicker(s);
                if (sym) pushRow(sym, 'fallback', 0, 0);
            });
        }
        return result.slice(0, cap);
    }

    // Trade Execution Helpers & Handlers
    const calcShares = (budget, price, allowFrac) => (allowFrac ? roundShares(budget / price) : Math.floor((budget + 1e-9) / price));

    function finalizeTrade(nextAcct, ts, trade) {
        nextAcct.trade_count = Number(nextAcct.trade_count || 0) + 1;
        nextAcct.updated_at = ts;
        return { ok: true, account: nextAcct, trade };
    }

    function resolveCloseShares(cmd, existing, allowFrac, side, labels) {
        if (!existing || existing.side !== side || Number(existing.shares) <= 1e-6) return { ok: false, reason: `未持有 ${cmd.ticker} ${labels.posName}` };
        const held = Number(existing.shares);
        let qty = cmd.isAll ? held : Number(cmd.shares || 0);
        if (!allowFrac) qty = Math.floor(qty);
        qty = roundShares(qty);
        if (!Number.isFinite(qty) || qty <= 0) return { ok: false, reason: `${labels.verb}数量必须大于 0` };
        if (qty > held + 1e-4) return { ok: false, reason: `仅${labels.holdVerb} ${formatShares(held)} 股 ${cmd.ticker}，不足 ${formatShares(qty)} 股` };
        return { ok: true, held, qty: qty >= held - 1e-4 ? held : qty };
    }

    function execBuy(ctx) {
        const { nextAcct, existing, cmd, price, feeRate, minTradeUsd, allowFrac, whaleThreshold, ts } = ctx;
        if (existing && existing.side === 'short' && Number(existing.shares) > 1e-6) {
            return { ok: false, reason: `持有 ${cmd.ticker} 空仓，请先 平空(cover) ${cmd.ticker}` };
        }
        const availCash = Number(nextAcct.cash || 0);
        const rawBudget = cmd.isAll ? availCash : Number(cmd.amount || 0);
        if (!Number.isFinite(rawBudget) || rawBudget <= 0) return { ok: false, reason: '买入金额必须大于 0' };
        if (rawBudget > availCash + 1e-6) return { ok: false, reason: `可用现金不足（需 ${formatUsd(rawBudget)}，可用 ${formatUsd(availCash)}）` };

        const spendBudget = Math.min(availCash, rawBudget);
        const shares = calcShares(spendBudget / (1 + feeRate), price, allowFrac);
        if (!allowFrac && shares < 1) return { ok: false, reason: `金额 ${formatUsd(spendBudget)} 不足买入 1 股 ${cmd.ticker} (${formatPrice(price)})` };
        if (shares <= 0) return { ok: false, reason: '成交股数过小' };

        const notional = roundMoney(shares * price);
        if (!cmd.isAll && notional < minTradeUsd) return { ok: false, reason: `单笔买入最低 ${formatUsd(minTradeUsd)}` };
        const fee = roundMoney(notional * feeRate);
        const totalDeduction = Math.min(availCash, roundMoney(notional + fee));

        const prevSh = existing ? Number(existing.shares || 0) : 0;
        const prevCost = existing ? Number(existing.avgCost || existing.cost || 0) : 0;
        const nextShares = roundShares(prevSh + shares);
        nextAcct.cash = roundMoney(Math.max(0, availCash - totalDeduction));
        nextAcct.positions[cmd.ticker] = {
            side: 'long', ticker: cmd.ticker, shares: nextShares,
            avgCost: nextShares > 0 ? roundPrice((prevSh * prevCost + notional) / nextShares) : price,
            openedAt: (existing && existing.openedAt) || ts,
        };
        const isAllIn = cmd.isAll || (availCash > 0 && totalDeduction >= availCash * 0.96);
        return finalizeTrade(nextAcct, ts, {
            kind: 'buy', ticker: cmd.ticker, shares, price, notional, fee, isAllIn,
            isWhale: notional >= whaleThreshold || (isAllIn && notional >= minTradeUsd),
            remainingShares: nextShares, remainingCash: nextAcct.cash,
            snapshotText: `持仓 多${formatShares(nextShares)}股 · 现金 ${formatUsd(nextAcct.cash)}`,
            summary: `${isAllIn ? '全仓买入' : '买入'} ${cmd.ticker} ${formatUsd(notional)} (${formatShares(shares)}股 @ ${formatPrice(price)})`,
        });
    }

    function execSell(ctx) {
        const { nextAcct, existing, cmd, price, feeRate, allowFrac, ts } = ctx;
        const q = resolveCloseShares(cmd, existing, allowFrac, 'long', { posName: '多头仓位', verb: '卖出', holdVerb: '持有' });
        if (!q.ok) return q;

        const avgCost = Number(existing.avgCost || existing.cost || price);
        const proceeds = roundMoney(q.qty * price), fee = roundMoney(proceeds * feeRate);
        const costBasis = roundMoney(q.qty * avgCost), pnl = roundMoney(proceeds - costBasis - fee);
        const pnlPct = costBasis > 0 ? Math.round((pnl / costBasis) * 10000) / 100 : 0;

        nextAcct.cash = roundMoney(Number(nextAcct.cash || 0) + Math.max(0, proceeds - fee));
        nextAcct.realized_pnl = roundMoney(Number(nextAcct.realized_pnl || 0) + pnl);
        const rem = roundShares(q.held - q.qty);
        const finalRem = rem <= 1e-5 ? 0 : rem;
        if (finalRem === 0) delete nextAcct.positions[cmd.ticker]; else nextAcct.positions[cmd.ticker].shares = finalRem;

        return finalizeTrade(nextAcct, ts, {
            kind: 'sell', ticker: cmd.ticker, shares: q.qty, price, notional: proceeds, fee, pnl, pnlPct,
            isWhale: false, isAllIn: false, remainingShares: finalRem, remainingCash: nextAcct.cash,
            snapshotText: `${finalRem > 0 ? `持仓 多${formatShares(finalRem)}股` : '已清仓'} · 现金 ${formatUsd(nextAcct.cash)}`,
            summary: `${finalRem === 0 ? '清仓卖出' : '卖出'} ${cmd.ticker} ×${formatShares(q.qty)} @ ${formatPrice(price)} · ${pnl >= 0 ? '盈 ' : '亏 '}${formatSignedUsd(pnl)} (${formatPct(pnlPct)})`,
        });
    }

    function execShort(ctx) {
        const { nextAcct, existing, cmd, price, feeRate, minTradeUsd, allowFrac, whaleThreshold, c, ts } = ctx;
        if (existing && existing.side === 'long' && Number(existing.shares) > 1e-6) {
            return { ok: false, reason: `持有 ${cmd.ticker} 多仓，请先 卖出(sell) ${cmd.ticker}` };
        }
        const availCash = Number(nextAcct.cash || 0);
        const rawMargin = cmd.isAll ? availCash : Number(cmd.amount || 0);
        if (!Number.isFinite(rawMargin) || rawMargin <= 0) return { ok: false, reason: '做空保证金金额必须大于 0' };
        if (rawMargin > availCash + 1e-6) return { ok: false, reason: `可用现金不足做空保证金（需 ${formatUsd(rawMargin)}，可用 ${formatUsd(availCash)}）` };

        const marginPosted = roundMoney(Math.min(availCash, rawMargin));
        if (!cmd.isAll && marginPosted < minTradeUsd) return { ok: false, reason: `做空最低保证金 ${formatUsd(minTradeUsd)}` };
        const leverage = clampNum(c.short_leverage, 1, 10, 2);
        const fee = roundMoney(marginPosted * leverage * feeRate);
        const actualMargin = roundMoney(Math.max(0, marginPosted - fee));
        if (actualMargin <= 0) return { ok: false, reason: '扣除手续费后保证金不足' };
        const notional = roundMoney(actualMargin * leverage);
        const shares = calcShares(notional, price, allowFrac);
        if (shares <= 0) return { ok: false, reason: `保证金不足做空 1 股 ${cmd.ticker}` };

        const prevSh = existing ? Number(existing.shares || 0) : 0;
        const prevEntry = existing ? Number(existing.entryPrice || price) : 0;
        const nextShares = roundShares(prevSh + shares);
        nextAcct.cash = roundMoney(Math.max(0, availCash - marginPosted));
        nextAcct.positions[cmd.ticker] = {
            side: 'short', ticker: cmd.ticker, shares: nextShares,
            entryPrice: nextShares > 0 ? roundPrice((prevSh * prevEntry + shares * price) / nextShares) : price,
            margin: roundMoney((existing ? Number(existing.margin || 0) : 0) + actualMargin),
            leverage, openedAt: (existing && existing.openedAt) || ts,
        };
        const isAllIn = cmd.isAll || (availCash > 0 && marginPosted >= availCash * 0.96);
        return finalizeTrade(nextAcct, ts, {
            kind: 'short', ticker: cmd.ticker, shares, price, notional, margin: actualMargin, leverage, fee, isAllIn,
            isWhale: notional >= whaleThreshold || (isAllIn && actualMargin >= minTradeUsd),
            remainingShares: nextShares, remainingCash: nextAcct.cash,
            snapshotText: `持仓 空${formatShares(nextShares)}股(${leverage}x) · 现金 ${formatUsd(nextAcct.cash)}`,
            summary: `做空(${leverage}x) ${cmd.ticker} 保证金 ${formatUsd(actualMargin)} (空${formatShares(shares)}股 @ ${formatPrice(price)})`,
        });
    }

    function execCover(ctx) {
        const { nextAcct, existing, cmd, price, feeRate, allowFrac, ts } = ctx;
        const q = resolveCloseShares(cmd, existing, allowFrac, 'short', { posName: '空头仓位', verb: '平空', holdVerb: '做空' });
        if (!q.ok) return q;

        const entryPrice = Number(existing.entryPrice || price), totalMargin = Number(existing.margin || 0);
        const releasedMargin = roundMoney(totalMargin * (q.qty / q.held));
        const fee = roundMoney(q.qty * price * feeRate);
        const netPnl = roundMoney(roundMoney((entryPrice - price) * q.qty) - fee);
        const pnlPct = releasedMargin > 0 ? Math.round((netPnl / releasedMargin) * 10000) / 100 : 0;

        nextAcct.cash = roundMoney(Number(nextAcct.cash || 0) + Math.max(0, releasedMargin + netPnl));
        nextAcct.realized_pnl = roundMoney(Number(nextAcct.realized_pnl || 0) + netPnl);
        const rem = roundShares(q.held - q.qty);
        const finalRem = rem <= 1e-5 ? 0 : rem;
        if (finalRem === 0) delete nextAcct.positions[cmd.ticker];
        else { nextAcct.positions[cmd.ticker].shares = finalRem; nextAcct.positions[cmd.ticker].margin = roundMoney(Math.max(0, totalMargin - releasedMargin)); }

        return finalizeTrade(nextAcct, ts, {
            kind: 'cover', ticker: cmd.ticker, shares: q.qty, price, notional: roundMoney(q.qty * price),
            pnl: netPnl, pnlPct, fee, isAllIn: false, isWhale: false, remainingShares: finalRem, remainingCash: nextAcct.cash,
            snapshotText: `${finalRem > 0 ? `持仓 空${formatShares(finalRem)}股` : '已平空'} · 现金 ${formatUsd(nextAcct.cash)}`,
            summary: `平空 ${cmd.ticker} ×${formatShares(q.qty)} @ ${formatPrice(price)} · ${netPnl >= 0 ? '盈 ' : '亏 '}${formatSignedUsd(netPnl)} (${formatPct(pnlPct)})`,
        });
    }

    const TRADE_HANDLERS = { buy: execBuy, sell: execSell, short: execShort, cover: execCover };

    function executeTrade(acct, cmd, markPrice, cfg, nowMs) {
        const c = cfg || DEFAULT_CONFIG;
        const price = Number(markPrice);
        if (!Number.isFinite(price) || price <= 0) return { ok: false, reason: `${cmd.ticker} 暂无有效行情报价` };
        const handler = TRADE_HANDLERS[cmd.kind];
        if (!handler) return { ok: false, reason: '不支持的交易指令' };
        const nextAcct = JSON.parse(JSON.stringify(acct));
        if (!nextAcct.positions || typeof nextAcct.positions !== 'object') nextAcct.positions = {};
        return handler({
            nextAcct, existing: nextAcct.positions[cmd.ticker], cmd, price, c,
            ts: typeof nowMs === 'number' ? nowMs : Date.now(),
            feeRate: clampNum(c.commission_bps, 0, 100, 0) / 10000,
            minTradeUsd: clampNum(c.min_trade_usd, 1, 100000, 100),
            allowFrac: c.allow_fractional_shares !== false,
            whaleThreshold: clampNum(c.whale_threshold_usd, 1000, 10000000, 25000),
        });
    }

    function checkLiquidationsForSymbol(symbol, markPrice, accountsMap, cfg, nowMs) {
        const sym = normalizeTicker(symbol), price = Number(markPrice);
        if (!sym || !Number.isFinite(price) || price <= 0) return [];
        const maintRatio = clampNum(cfg && cfg.liquidation_maint_ratio, 0.05, 0.8, 0.2);
        const ts = typeof nowMs === 'number' ? nowMs : Date.now();
        const events = [];

        accountsMap.forEach((acct, acctKey) => {
            const pos = acct && acct.positions && acct.positions[sym];
            if (!pos || pos.side !== 'short' || Number(pos.shares) <= 1e-6) return;
            const shares = Number(pos.shares), entryPrice = Number(pos.entryPrice || price), margin = Number(pos.margin || 0);
            if (margin <= 0) return;
            const posEquity = margin + (entryPrice - price) * shares;
            if (posEquity > margin * maintRatio) return;

            const updated = JSON.parse(JSON.stringify(acct));
            const residual = roundMoney(Math.max(0, posEquity)), loss = roundMoney(residual - margin);
            updated.cash = roundMoney(Number(updated.cash || 0) + residual);
            updated.realized_pnl = roundMoney(Number(updated.realized_pnl || 0) + loss);
            updated.liquidation_count = Number(updated.liquidation_count || 0) + 1;
            updated.updated_at = ts;
            delete updated.positions[sym];

            events.push({
                acctKey, account: updated, ticker: sym, shares, entryPrice, markPrice: price,
                marginLost: roundMoney(margin - residual), loss, remainingCash: updated.cash,
                snapshotText: `空仓强平 · 现金 ${formatUsd(updated.cash)}`,
                priority: clampNum(updated.guard_priority, 0, 3, 0), ts,
            });
        });
        return events;
    }

    return {
        DEFAULT_CONFIG, STOCK_DIRECTORY, POPULAR_FALLBACK_POOL,
        clampNum, roundMoney, roundPrice, roundShares, sanitizeKvKey, normalizeTicker, parseTickerList,
        formatUsd, formatSignedUsd, formatPrice, formatPct, formatShares, formatVolume,
        accountKeyForPlayer, mapBiliGuardToPriority, priorityToGuardMeta, resolvePlayerPriority, checkFanMedalGate,
        getUsMarketSession, parseDanmakuCommand, getLockDurationMsForPriority, createFocusScheduler, createPosCardQueue,
        createInitialAccount, computeAccountMetrics, computeLeaderboard, computeRoomSymbolStats, computeGlobalBattleStats,
        computeTopHotTickers, computeDynamicWatchlist, executeTrade, checkLiquidationsForSymbol,
    };
});
