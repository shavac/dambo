/** Dambo Pure-Web Plugin SDK (v2.0.0) - GET /sdk/dambo.js */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.Dambo = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const hasWin = typeof window !== 'undefined';
    const hasDoc = typeof document !== 'undefined';
    const DEFAULT_AVATAR_SVG = 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="%2364748b"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 4-6 8-6s8 2 8 6"/></svg>';

    const escapeRegExp = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const normalizeUrl = (url) => {
        if (!url || typeof url !== 'string') return '';
        const t = url.trim();
        if (!t) return '';
        if (t.startsWith('//')) return 'https:' + t;
        return /^http:\/\//i.test(t) ? 'https://' + t.slice(7) : t;
    };
    const clamp = (val, min, max, fallback) => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : (fallback !== undefined ? fallback : min);
    };
    const roundTo = (val, decimals) => {
        const n = Number(val);
        if (!Number.isFinite(n)) return 0;
        const f = Math.pow(10, decimals || 0);
        return Math.round(n * f) / f;
    };
    const normalizeHexColor = (raw, fallback) => {
        const fb = fallback === undefined ? '#000000' : fallback;
        if (typeof raw !== 'string') return fb;
        const s = raw.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
        if (/^#[0-9a-fA-F]{3}$/.test(s)) return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
        return fb;
    };
    const parseHexRgb = (hex, fb) => {
        const h = normalizeHexColor(hex, fb);
        if (!h) return null;
        return { hex: h, r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) };
    };
    const hexToRgba = (hex, alpha) => {
        const c = parseHexRgb(hex, '#000000');
        return `rgba(${c.r}, ${c.g}, ${c.b}, ${clamp(alpha === undefined ? 1 : alpha, 0, 1, 1)})`;
    };
    const fnv1aHex = (str) => {
        let h = 0x811c9dc5;
        const s = String(str || '');
        for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
        return (h >>> 0).toString(16).padStart(8, '0');
    };
    const sanitizeKvKey = (raw, prefix) => {
        const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 96);
        return (prefix ? String(prefix) : '') + (cleaned || 'item');
    };

    function appendElChild(node, child) {
        if (child === undefined || child === null || child === false) return;
        if (Array.isArray(child)) { child.forEach((c) => appendElChild(node, c)); return; }
        node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
    }

    function el(tag, attrsOrClass) {
        const node = document.createElement(tag);
        if (typeof attrsOrClass === 'string') { if (attrsOrClass) node.className = attrsOrClass; }
        else if (attrsOrClass && typeof attrsOrClass === 'object') {
            Object.keys(attrsOrClass).forEach((k) => {
                const v = attrsOrClass[k];
                if (v === undefined || v === null || v === false) return;
                if (k === 'className' || k === 'class') node.className = String(v);
                else if (k === 'text' || k === 'textContent') node.textContent = String(v);
                else if (k === 'dataset' && typeof v === 'object') Object.keys(v).forEach((dk) => { if (v[dk] != null) node.dataset[dk] = String(v[dk]); });
                else if (k === 'attrs' && typeof v === 'object') Object.keys(v).forEach((ak) => { const av = v[ak]; if (av !== undefined && av !== null && av !== false) node.setAttribute(ak, av === true ? '' : String(av)); });
                else if (k === 'style' && typeof v === 'object') Object.entries(v).forEach(([sk, sv]) => {
                    if (sv === undefined || sv === null) return;
                    if (sk.startsWith('--')) node.style.setProperty(sk, String(sv));
                    else node.style[sk] = sv;
                });
                else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
                else node.setAttribute(k, v === true ? '' : String(v));
            });
        }
        for (let i = 2; i < arguments.length; i += 1) appendElChild(node, arguments[i]);
        return node;
    }

    function getQueryParam(name, fallback) {
        const def = fallback === undefined ? null : fallback;
        try {
            const val = new URLSearchParams(hasWin && window.location ? window.location.search : '').get(name);
            return val === null ? def : val;
        } catch (_) { return def; }
    }

    function getQueryBool(name, fallback) {
        const raw = getQueryParam(name, null);
        if (raw === null) return Boolean(fallback);
        const s = raw.trim().toLowerCase();
        if (s === '1' || s === 'true' || s === 'yes') return true;
        if (s === '0' || s === 'false' || s === 'no') return false;
        return Boolean(fallback);
    }

    const isSuperChat = (x) => { const k = typeof x === 'string' ? x : x?.kind; return k === 'superchat' || k === 'super_chat'; };

    function resolveLocale(raw, fallback) {
        const fb = fallback || 'zh-CN';
        const src = raw && raw !== 'auto' ? raw
            : ((hasDoc && document.documentElement?.dataset?.damboLocale) ||
               (typeof localStorage !== 'undefined' && localStorage.getItem('dambo.locale')) ||
               (typeof navigator !== 'undefined' && navigator.language) || fb);
        const s = String(src || '').trim().toLowerCase();
        return s.startsWith('en') ? 'en' : s.startsWith('ja') ? 'ja' : s.startsWith('zh') ? 'zh-CN' : fb;
    }

    function createTranslator(dict, getLocaleFn) {
        return (key, vars) => {
            const loc = resolveLocale(typeof getLocaleFn === 'function' ? getLocaleFn() : getLocaleFn);
            const table = (dict && (dict[loc] || dict['zh-CN'] || dict.en)) || {};
            let text = table[key] !== undefined ? String(table[key]) : String(key);
            if (vars && typeof vars === 'object') Object.keys(vars).forEach((k) => { text = text.replace(new RegExp('\\{\\{' + k + '\\}\\}', 'g'), String(vars[k])); });
            return text;
        };
    }

    function formatClockTime(tsMs) {
        const d = new Date(Number(tsMs) || Date.now()), p = (n) => String(n).padStart(2, '0');
        return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }

    function formatMoney(milliYuan) {
        const y = Number(milliYuan || 0) / 1000;
        if (!Number.isFinite(y) || y <= 0) return '¥0';
        return '¥' + (y >= 100 ? Math.round(y) : (Number.isInteger(y) ? y : y.toFixed(1)));
    }

    function computeContrastVars(hex) {
        const c = parseHexRgb(hex, '#38bdf8');
        const isLight = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255 > 0.62;
        return { hex: c.hex, rgb: `${c.r}, ${c.g}, ${c.b}`, isLight, text: isLight ? '#0f172a' : '#f8fafc' };
    }

    const qrMatrixCache = new Map();
    function encodeQr(text, ec) {
        const raw = String(text || '').trim(), level = String(ec || 'M').toUpperCase();
        if (!raw) return Promise.resolve(null);
        const key = `${level}:${raw}`;
        if (qrMatrixCache.has(key)) return Promise.resolve(qrMatrixCache.get(key));
        return apiFetch('GET', `/api/v1/qr?text=${encodeURIComponent(raw)}&ec=${encodeURIComponent(level)}`, undefined, { skipPluginHeader: true })
            .then((res) => { if (qrMatrixCache.size > 64) qrMatrixCache.delete(qrMatrixCache.keys().next().value); qrMatrixCache.set(key, res); return res; });
    }

    function bindRoomFeed(opts) {
        const o = opts || {};
        const client = connect({ channel: o.channel || 'feed', replaySnapshot: o.replaySnapshot !== false });
        [['state', o.onState], ['snapshot', o.onSnapshot], ['event', o.onEvent], ['room_info', o.onRoomInfo], ['batch', o.onBatch]]
            .forEach(([ev, fn]) => { if (typeof fn === 'function') client.on(ev, fn); });
        return client;
    }

    function formatPrice(priceSeeds, currencySymbol) {
        const n = Number(priceSeeds || 0);
        if (!Number.isFinite(n) || n <= 0) return '';
        const cny = n / 1000;
        return (currencySymbol === undefined ? '¥' : String(currencySymbol)) + (Number.isInteger(cny) ? String(cny) : String(parseFloat(cny.toFixed(2))));
    }

    const GUARD_NAMES = { 1: '总督', 2: '提督', 3: '舰长' };
    const guardLevelName = (level) => GUARD_NAMES[Number(level)] || '';
    const INTERACT_KIND_BY_TYPE = { 1: 'enter', 2: 'follow', 3: 'share', 4: 'special_follow', 5: 'mutual_follow' };
    const INTERACT_ACTION_BY_KIND = { follow: '关注了直播间', share: '分享了直播间', special_follow: '特别关注了直播间', mutual_follow: '互粉了直播间' };
    const positiveInt = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
    const positiveNum = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

    function formatInteract(item) {
        const obj = item && typeof item === 'object' ? item : {};
        const msgType = positiveInt(obj.msg_type);
        const kind = (typeof obj.kind === 'string' && obj.kind.trim()) || INTERACT_KIND_BY_TYPE[msgType] || 'enter';
        const rawGuard = Number(obj.guard_level || 0);
        const guardName = guardLevelName(rawGuard);
        const guardLevel = guardName ? Math.floor(rawGuard) : 0;
        const actionText = kind === 'guard_enter' ? (guardName ? `欢迎${guardName}进入直播间` : '进入了直播间') : (INTERACT_ACTION_BY_KIND[kind] || '进入了直播间');
        const rawContent = typeof obj.content === 'string' ? obj.content.replace(/<%|%>/g, '').trim() : '';
        return { kind, msgType, guardLevel, guardName, actionText, summaryText: rawContent || actionText };
    }

    const BILI_MEDAL_TIERS = [
        [4, '#5c968e', '#5c968e'],
        [8, '#5d7b9e', '#5d7b9e'],
        [12, '#8d7ca6', '#8d7ca6'],
        [16, '#be6686', '#be6686'],
        [20, '#c79d24', '#c79d24'],
        [24, '#1a544b', '#529d92'],
        [28, '#06154c', '#6888f1'],
        [32, '#2d0855', '#9d9bff'],
        [36, '#7a0423', '#e986a3'],
        [40, '#ff6212', '#ffbb00'],
        [Infinity, '#c2185b', '#ff9800'],
    ];
    function normalizeMedalHex(raw) {
        if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= 0xffffff) {
            return '#' + Math.floor(raw).toString(16).padStart(6, '0');
        }
        if (typeof raw !== 'string') return '';
        const s = raw.trim();
        return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s) ? s.toLowerCase() : '';
    }
    function stripHexAlpha(hex) {
        return typeof hex === 'string' && hex.length === 9 ? hex.slice(0, 7) : hex;
    }
    function getBiliMedalColors(levelOrItem, rawColors) {
        const isObj = levelOrItem && typeof levelOrItem === 'object';
        const level = isObj ? levelOrItem.medal_level : levelOrItem;
        const src = rawColors && typeof rawColors === 'object' ? rawColors : (isObj ? levelOrItem.medal_colors : null);
        if (src) {
            const start = normalizeMedalHex(src.start);
            const end = normalizeMedalHex(src.end) || start;
            const borderRaw = normalizeMedalHex(src.border) || start;
            if (start) {
                const border = stripHexAlpha(borderRaw);
                const text = normalizeMedalHex(src.text) || '#ffffff';
                return {
                    start, end, border, solid: stripHexAlpha(start), text,
                    bg: start === end ? start : `linear-gradient(45deg, ${start}, ${end})`,
                };
            }
        }
        const lv = Math.max(1, Math.floor(Number(level) || 1));
        const [, start, end] = BILI_MEDAL_TIERS.find(([max]) => lv <= max) || BILI_MEDAL_TIERS[0];
        return {
            start, end, border: start, solid: start, text: '#ffffff',
            bg: start === end ? start : `linear-gradient(45deg, ${start}, ${end})`,
        };
    }

    function isRoomMedal(item, roomId) {
        const name = String(item?.medal_name ?? item?.medalName ?? '').trim();
        const mRid = Math.max(0, Math.floor(Number(item?.medal_room_id || 0)));
        const cur = Math.max(0, Math.floor(Number(roomId || item?.room_id || 0)));
        return Boolean(name && mRid > 0 && cur > 0 && mRid === cur);
    }
    function createMedalBadge(item, opts) {
        if (!item || typeof item !== 'object') return null;
        const o = opts || {};
        const name = String(o.name ?? item.medal_name ?? item.medalName ?? '').trim();
        if (!name) return null;
        const lv = Math.max(0, Math.floor(Number(o.level ?? item.medal_level ?? item.medalLevel ?? 0)));
        const mc = getBiliMedalColors(lv, o.colors ?? item.medal_colors ?? item.medalColors);
        return el('span', {
            className: o.className || 'medal-badge',
            style: { '--medal-bg': mc.bg, '--medal-border': mc.border, '--medal-text': mc.text || '#ffffff' },
        },
        el('span', o.nameClass || 'medal-name', name),
        lv > 0 ? el('span', o.levelClass || 'medal-lv', String(lv)) : null);
    }

    function formatGuard(item) {
        const levelNum = Number(item?.guard_level) || 0;
        const resolvedName = guardLevelName(levelNum);
        const guardName = resolvedName || '大航海', badgeLabel = resolvedName || '上舰';
        const rawNum = Number(item?.num || item?.count || 1);
        const num = Number.isFinite(rawNum) && rawNum > 1 ? Math.floor(rawNum) : 1;
        const monthsSuffix = num > 1 ? ` ×${num}个月` : '';
        let raw = String(item?.content || '').replace(/<%|%>/g, '').trim();
        const uname = typeof item?.uname === 'string' ? item.uname.trim() : '';
        if (uname && raw.startsWith(uname)) raw = raw.slice(uname.length).replace(/^[\s：:]+/, '').trim();
        raw = raw.replace(/^在?主播(?:的)?(?:房间|直播间)\s*/, '').trim();

        let actionText = '', highlightText = '';
        if (!raw) { actionText = '开通了'; highlightText = guardName + monthsSuffix; }
        else {
            const m = raw.match(/^(自动续费了|续费了|开通了|升级了|升级为|赠送了|购买了)\s*(.*)$/);
            if (m) { actionText = m[1]; highlightText = m[2].trim() || guardName + monthsSuffix; }
            else if (/^(?:舰长|提督|总督|大航海)(?:\s*[x×]\s*\d+)?$/i.test(raw)) { actionText = '开通了'; highlightText = guardName + monthsSuffix; }
            else if (/开通|续费|赠送|升级|购买/.test(raw)) { highlightText = raw; }
            else { actionText = '开通了'; highlightText = raw; }
        }
        return { guardLevel: resolvedName ? levelNum : 0, guardName, badgeLabel, num, monthsSuffix, actionText, highlightText, summaryText: actionText + highlightText };
    }

    function formatGift(item) {
        const obj = item && typeof item === 'object' ? item : {};
        const rawBatch = (typeof obj.batch_combo_id === 'string' && obj.batch_combo_id.trim()) || (typeof obj.combo_id === 'string' && obj.combo_id.trim()) || '';
        const batchComboId = rawBatch && rawBatch !== '0' ? rawBatch : '';
        const uidNum = positiveInt(obj.uid);
        const userKey = uidNum > 0 ? `uid:${uidNum}` : `uname:${String(obj.uname || obj.username || '').trim() || 'viewer'}`;
        const explicitName = obj.gift_name || obj.giftName;
        const rawContent = String(obj.content || '').trim();
        const giftName = (typeof explicitName === 'string' && explicitName.trim()) || (rawContent ? rawContent.replace(/\s*[x×]\s*\d+\s*$/i, '').trim() || rawContent : '礼物');
        const rawGid = obj.gift_id != null ? String(obj.gift_id).trim() : (obj.giftId != null ? String(obj.giftId).trim() : '');
        const giftId = rawGid && rawGid !== '0' ? rawGid : '';
        const rawCoin = typeof obj.coin_type === 'string' ? obj.coin_type.trim().toLowerCase() : '';
        const num = positiveInt(obj.num ?? obj.gift_num ?? obj.count);
        const comboNum = positiveInt(obj.combo_num), totalCoin = positiveNum(obj.total_coin), comboTotalCoin = positiveNum(obj.combo_total_coin);
        const unitPrice = positiveNum(obj.unit_price), priceSeeds = positiveNum(obj.price);
        const comboStayTimeMs = positiveNum(obj.combo_stay_time) > 0 ? Math.round(positiveNum(obj.combo_stay_time) * 1000) : 0;
        const coinType = rawCoin === 'silver' || rawCoin === 'free' ? 'silver'
            : (rawCoin === 'gold' || rawCoin === 'paid' || comboTotalCoin > 0 || totalCoin > 0 || priceSeeds > 0 || unitPrice > 0 ? 'gold' : 'silver');
        const mergeKey = batchComboId ? `batch:${batchComboId}` : `combo:${userKey}|${giftId ? `gid:${giftId}` : `gname:${giftName}`}|${coinType}`;
        return { giftName, giftId, batchComboId, coinType, isPaid: coinType === 'gold', num, comboNum, totalCoin, comboTotalCoin, unitPrice, priceSeeds, comboStayTimeMs, mergeKey };
    }

    function createGiftComboTracker(options) {
        const opts = options || {};
        const windowMs = positiveNum(opts.windowMs === undefined ? 4000 : opts.windowMs) || 4000;
        const useServerStay = Boolean(opts.useServerComboStayTime);
        const canMerge = typeof opts.canMerge === 'function' ? opts.canMerge : null;
        const onCreate = typeof opts.onCreate === 'function' ? opts.onCreate : null;
        const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : null;
        const onExpire = typeof opts.onExpire === 'function' ? opts.onExpire : null;
        const active = new Map();

        const computeDelta = (entry, meta) => {
            const deltaCount = meta.comboNum > 0
                ? (!entry ? Math.max(meta.comboNum, meta.num || 0) : meta.comboNum > entry.lastComboNum ? meta.comboNum - entry.lastComboNum : meta.num || meta.comboNum)
                : (meta.num || 1);
            let deltaPriceSeeds = 0;
            if (meta.coinType === 'gold') {
                const fb = meta.totalCoin > 0 ? meta.totalCoin : meta.unitPrice > 0 ? meta.unitPrice * deltaCount : meta.priceSeeds;
                deltaPriceSeeds = meta.comboTotalCoin > 0
                    ? (!entry ? meta.comboTotalCoin : meta.comboTotalCoin > entry.lastComboTotalCoin ? meta.comboTotalCoin - entry.lastComboTotalCoin : fb)
                    : fb;
            }
            return { deltaCount, deltaPriceSeeds, meta };
        };

        const expireEntry = (entry, notify) => {
            if (!entry) return;
            if (entry._timerId !== null) { clearTimeout(entry._timerId); entry._timerId = null; }
            if (active.get(entry.key) === entry) { active.delete(entry.key); if (notify !== false && onExpire) onExpire(entry); }
        };

        const scheduleExpiry = (entry, eventTimeMs, isSnapshot) => {
            if (entry._timerId !== null) { clearTimeout(entry._timerId); entry._timerId = null; }
            const win = entry._windowMs > 0 ? entry._windowMs : windowMs;
            const delayMs = isSnapshot ? Math.min(win, win - (Date.now() - eventTimeMs)) : win;
            if (!Number.isFinite(delayMs) || delayMs <= 0) return;
            entry._timerId = setTimeout(() => { entry._timerId = null; expireEntry(entry, true); }, delayMs);
        };

        return {
            push(item, pushOptions) {
                if (!item || typeof item !== 'object') return null;
                const callOpts = pushOptions || {}, isSnapshot = Boolean(callOpts.isSnapshot);
                const meta = formatGift(item);
                const entryWin = useServerStay && meta.comboStayTimeMs > 0 ? meta.comboStayTimeMs : windowMs;
                const eventTimeMs = positiveNum(item.timestamp) || Date.now();

                let existing = active.get(meta.mergeKey);
                if (existing) {
                    const activeWin = existing._windowMs > 0 ? existing._windowMs : entryWin;
                    if ((isSnapshot && eventTimeMs - existing.lastEventTimeMs > activeWin) || (canMerge && !canMerge(existing, item, callOpts))) {
                        expireEntry(existing, true);
                        existing = null;
                    }
                }
                if (existing) {
                    if (item.id != null) {
                        if (existing._seenIds.has(item.id)) return existing;
                        if (existing._seenIds.size > 2000) existing._seenIds.clear();
                        existing._seenIds.add(item.id);
                    }
                    const delta = computeDelta(existing, meta);
                    existing.totalCount += delta.deltaCount;
                    existing.totalPriceSeeds += delta.deltaPriceSeeds;
                    existing.lastEventTimeMs = eventTimeMs;
                    existing._windowMs = entryWin;
                    if (meta.comboNum > 0) existing.lastComboNum = meta.comboNum;
                    if (meta.comboTotalCoin > 0) existing.lastComboTotalCoin = meta.comboTotalCoin;
                    if (onUpdate) onUpdate(existing, delta, item, callOpts);
                    if (active.get(existing.key) === existing) scheduleExpiry(existing, eventTimeMs, isSnapshot);
                    return existing;
                }
                const initial = computeDelta(null, meta);
                const entry = {
                    key: meta.mergeKey, giftName: meta.giftName, giftId: meta.giftId, coinType: meta.coinType,
                    totalCount: initial.deltaCount, totalPriceSeeds: initial.deltaPriceSeeds,
                    lastComboNum: meta.comboNum, lastComboTotalCoin: meta.comboTotalCoin,
                    lastEventTimeMs: eventTimeMs, data: null,
                    _seenIds: new Set(item.id != null ? [item.id] : []), _windowMs: entryWin, _timerId: null,
                };
                active.set(meta.mergeKey, entry);
                if (onCreate) onCreate(entry, item, callOpts);
                if (active.get(entry.key) === entry) scheduleExpiry(entry, eventTimeMs, isSnapshot);
                return entry;
            },
            expire(key, expectedEntry) {
                const target = active.get(key);
                if (!target || (expectedEntry && target !== expectedEntry)) return false;
                expireEntry(target, true);
                return true;
            },
            pruneExpiredSnapshots() { Array.from(active.values()).forEach((e) => { if (e._timerId === null) expireEntry(e, true); }); },
            clear() { Array.from(active.values()).forEach((e) => { if (e._timerId !== null) clearTimeout(e._timerId); }); active.clear(); },
            size: () => active.size,
        };
    }

    function createAutoScroll(containerEl, options) {
        const opts = options || {};
        const thresholdPx = clamp(opts.thresholdPx === undefined ? 24 : opts.thresholdPx, 0, 1e9, 24);
        const bindResize = opts.bindWindowResize !== false;
        const onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : null;
        let following = true, pendingRaf = null, unlockRaf = null, programmaticLock = false, smoothScrolling = false;

        const setFollowing = (next) => { const n = Boolean(next); if (following !== n) { following = n; onStateChange?.(following); } };
        const isNearBottom = () => !containerEl || (containerEl.scrollHeight - containerEl.clientHeight <= 0) || (containerEl.scrollHeight - containerEl.clientHeight - containerEl.scrollTop <= thresholdPx);
        const cancelPending = () => {
            if (pendingRaf !== null) { cancelAnimationFrame(pendingRaf); pendingRaf = null; }
            if (unlockRaf !== null) { cancelAnimationFrame(unlockRaf); unlockRaf = null; }
            programmaticLock = false;
        };
        const schedule = (forceOptions) => {
            if (!containerEl) return;
            const f = typeof forceOptions === 'boolean' ? { force: forceOptions } : forceOptions || {};
            if (f.force) setFollowing(true);
            if (!following) return;
            if (f.smooth && typeof containerEl.scrollTo === 'function') {
                cancelPending(); smoothScrolling = true;
                return containerEl.scrollTo({ top: containerEl.scrollHeight, behavior: 'smooth' });
            }
            if (pendingRaf !== null) return;
            pendingRaf = requestAnimationFrame(() => {
                pendingRaf = null;
                if (!containerEl || !following) return;
                smoothScrolling = false; programmaticLock = true;
                containerEl.scrollTop = containerEl.scrollHeight;
                if (unlockRaf !== null) cancelAnimationFrame(unlockRaf);
                unlockRaf = requestAnimationFrame(() => { unlockRaf = null; programmaticLock = false; });
            });
        };
        const onWheel = (e) => {
            if (e?.deltaY < 0) { smoothScrolling = false; cancelPending(); setFollowing(false); }
            else if (e?.deltaY > 0 && isNearBottom()) { smoothScrolling = false; setFollowing(true); }
        };
        const onTouchStart = () => { smoothScrolling = false; if (pendingRaf !== null) cancelPending(); };
        const onScroll = () => {
            if (programmaticLock || pendingRaf !== null) return;
            if (smoothScrolling) { if (isNearBottom()) { smoothScrolling = false; setFollowing(true); } return; }
            setFollowing(isNearBottom());
        };
        const onWindowResize = () => { if (following) schedule(); };

        if (containerEl?.addEventListener) {
            containerEl.addEventListener('wheel', onWheel, { passive: true });
            containerEl.addEventListener('touchstart', onTouchStart, { passive: true });
            containerEl.addEventListener('scroll', onScroll, { passive: true });
        }
        if (bindResize && hasWin) window.addEventListener('resize', onWindowResize);

        return {
            schedule, isFollowing: () => following, isNearBottom,
            reset() { smoothScrolling = false; cancelPending(); setFollowing(true); },
            destroy() {
                smoothScrolling = false; cancelPending();
                containerEl?.removeEventListener?.('wheel', onWheel);
                containerEl?.removeEventListener?.('touchstart', onTouchStart);
                containerEl?.removeEventListener?.('scroll', onScroll);
                if (bindResize && hasWin) window.removeEventListener('resize', onWindowResize);
            },
        };
    }

    function createTimerBag() {
        const ids = new Set();
        return {
            set(fn, delayMs) { if (typeof fn !== 'function') return null; const id = setTimeout(() => { ids.delete(id); fn(); }, delayMs); ids.add(id); return id; },
            clear(id) { if (id != null) { clearTimeout(id); ids.delete(id); } },
            clearAll() { ids.forEach((id) => clearTimeout(id)); ids.clear(); },
            size: () => ids.size,
        };
    }

    const superChatDurationMs = (item) => {
        if (item?.kind === 'guard') return 90000;
        const cny = Number(item?.price || 0) / 1000;
        return cny >= 1000 ? 300000 : cny >= 500 ? 180000 : cny >= 100 ? 120000 : 60000;
    };

    function remainingDurationMs(item, totalMs, options) {
        const total = positiveNum(totalMs);
        if (!total) return 0;
        const opts = typeof options === 'number' ? { isSnapshot: true, minMs: options } : options || {};
        if (opts.isSnapshot === false) return total;
        const ts = positiveNum(item?.timestamp);
        if (!ts) return 0;
        const rem = total - ((Number.isFinite(opts.now) ? Number(opts.now) : Date.now()) - ts);
        if (!Number.isFinite(rem) || rem <= 0) return 0;
        const minMs = Number(opts.minMs || 0), clamped = Math.min(total, rem);
        return minMs > 0 ? Math.max(minMs, clamped) : clamped;
    }

    function createAvatar(faceOrItem, className) {
        const rawUrl = typeof faceOrItem === 'string' ? faceOrItem : (typeof faceOrItem?.face === 'string' ? faceOrItem.face : '');
        const img = document.createElement('img');
        img.className = className || 'dambo-avatar';
        img.src = normalizeUrl(rawUrl) || DEFAULT_AVATAR_SVG;
        img.loading = 'lazy';
        img.onerror = () => { if (img.src !== DEFAULT_AVATAR_SVG) img.src = DEFAULT_AVATAR_SVG; };
        return img;
    }

    const EMOTS_CACHE = new Map();
    function getEmotsRegex(keys) {
        const sorted = keys.slice().sort((a, b) => b.length - a.length);
        const key = sorted.join('\u0000');
        let src = EMOTS_CACHE.get(key);
        if (!src) {
            src = sorted.map(escapeRegExp).join('|');
            if (EMOTS_CACHE.size >= 64) EMOTS_CACHE.delete(EMOTS_CACHE.keys().next().value);
            EMOTS_CACHE.set(key, src);
        }
        return new RegExp(src, 'g');
    }

    function renderContent(parentEl, item, options) {
        if (!parentEl || !item) return;
        const stickerClass = options?.stickerClass || 'dambo-sticker';
        const emotClass = options?.emotClass || 'dambo-emot';
        if (item.emoticon) {
            const img = document.createElement('img');
            img.className = stickerClass; img.src = normalizeUrl(item.emoticon); img.alt = item.content || 'Sticker'; img.loading = 'lazy';
            img.onerror = () => img.replaceWith(document.createTextNode(item.content || ''));
            return parentEl.appendChild(img);
        }
        const text = item.content || '', emots = item.emots;
        const keys = emots && typeof emots === 'object' ? Object.keys(emots).filter((k) => Boolean(k && emots[k])) : [];
        if (!keys.length) return parentEl.appendChild(document.createTextNode(text));
        const pattern = getEmotsRegex(keys), frag = document.createDocumentFragment();
        let lastIdx = 0, m;
        while ((m = pattern.exec(text)) !== null) {
            if (m.index > lastIdx) frag.appendChild(document.createTextNode(text.slice(lastIdx, m.index)));
            const tok = m[0], img = document.createElement('img');
            img.className = emotClass; img.src = normalizeUrl(emots[tok]); img.alt = img.title = tok; img.loading = 'lazy';
            img.onerror = () => img.replaceWith(document.createTextNode(tok));
            frag.appendChild(img);
            lastIdx = pattern.lastIndex;
        }
        if (lastIdx < text.length) frag.appendChild(document.createTextNode(text.slice(lastIdx)));
        parentEl.appendChild(frag);
    }

    // Presence & WebSocket Client
    const INSTANCE_ID_KEY = 'dambo_instance_id_v1';
    let cachedInstanceId = '', presenceWsActive = false, presenceSocket = null, presenceReconnectTimer = null, presenceTimer = null, presenceManuallyStopped = false;
    const activeSceneListeners = new Set();
    const isCanvasPreviewMode = () => getQueryBool('canvas_preview', false);

    function notifyActiveSceneListeners(rawSceneId) {
        const n = Number(rawSceneId);
        if (!Number.isFinite(n) || n < 0) return;
        const id = Math.floor(n);
        activeSceneListeners.forEach((fn) => { try { fn(id); } catch (e) { console.error('[dambo-sdk] active_scene listener error:', e); } });
    }

    function getOrCreateInstanceId() {
        if (cachedInstanceId) return cachedInstanceId;
        try { const s = hasWin && window.sessionStorage?.getItem(INSTANCE_ID_KEY); if (s?.trim()) return (cachedInstanceId = s.trim()); } catch (_) {}
        let gen = '';
        try { if (typeof crypto?.randomUUID === 'function') gen = crypto.randomUUID(); } catch (_) {}
        cachedInstanceId = gen || `inst-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
        try { if (hasWin) window.sessionStorage?.setItem(INSTANCE_ID_KEY, cachedInstanceId); } catch (_) {}
        return cachedInstanceId;
    }

    function detectPresenceContext() {
        const ctx = parsePluginContext();
        let isObs = Boolean(hasWin && window.obsstudio);
        if (!isObs && hasWin) { try { if (window.parent && window.parent !== window && window.parent.obsstudio) isObs = true; } catch (_) {} }
        return {
            pluginName: ctx.pluginName, mode: ctx.mode, pageKind: ctx.mode === 'manage' ? 'manage' : 'display',
            sceneId: ctx.sceneId, sceneParam: ctx.sceneParam, instanceId: getOrCreateInstanceId(),
            isCanvasPreview: isCanvasPreviewMode(), isDesktopOverlay: Boolean(hasWin && window.__DAMBO_OVERLAY_CTRL__), isObs,
        };
    }

    function applyPresenceParams(params, p) {
        params.set('plugin', p.pluginName);
        params.set('scene', p.sceneParam || String(p.sceneId));
        params.set('page_kind', p.pageKind);
        params.set('instance_id', p.instanceId);
        if (p.isObs) params.set('obs', '1');
    }

    function stopFallbackPresenceStream() {
        presenceManuallyStopped = true;
        if (presenceTimer !== null) { clearTimeout(presenceTimer); presenceTimer = null; }
        if (presenceReconnectTimer !== null) { clearTimeout(presenceReconnectTimer); presenceReconnectTimer = null; }
        if (presenceSocket) {
            const s = presenceSocket; presenceSocket = null;
            try { s.onclose = s.onerror = s.onmessage = null; s.close(1000, 'stop'); } catch (_) {}
        }
    }

    function openPresenceWebSocket(forceForSceneEvents) {
        if (!hasWin || typeof WebSocket === 'undefined' || !window.location?.host || presenceSocket) return;
        const p = detectPresenceContext();
        if (p.isCanvasPreview) return;
        const needPresence = Boolean(p.pluginName && !p.isDesktopOverlay && !presenceWsActive);
        if (!needPresence && !forceForSceneEvents && activeSceneListeners.size === 0) return;
        const qs = new URLSearchParams();
        if (needPresence) applyPresenceParams(qs, p); else qs.set('desktop', '1');
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        presenceManuallyStopped = false;
        try {
            const ws = new WebSocket(`${proto}//${window.location.host}/ws/hb?${qs.toString()}`);
            presenceSocket = ws;
            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data || '{}');
                    if (msg && (msg.type === 'active_scene' || msg.type === 'connected') && msg.active_scene !== undefined) notifyActiveSceneListeners(msg.active_scene);
                } catch (_) {}
            };
            ws.onerror = () => { try { ws.close(); } catch (_) {} };
            ws.onclose = () => {
                if (presenceSocket === ws) presenceSocket = null;
                if (presenceManuallyStopped || presenceReconnectTimer !== null) return;
                presenceReconnectTimer = setTimeout(() => { presenceReconnectTimer = null; openPresenceWebSocket(activeSceneListeners.size > 0); }, 1500);
            };
        } catch (_) { presenceSocket = null; }
    }

    function appendPresenceQueryToWsUrl(rawUrl) {
        const str = String(rawUrl || '');
        if (!hasWin || !window.location?.host) return str;
        try {
            const parsed = new URL(str, window.location.href);
            if (parsed.host !== window.location.host || (parsed.pathname !== '/ws' && parsed.pathname !== '/ws/ev')) return str;
            const p = detectPresenceContext();
            if (!p.pluginName || p.isCanvasPreview) return str;
            if (p.isDesktopOverlay) parsed.searchParams.set('desktop', '1');
            else applyPresenceParams(parsed.searchParams, p);
            return parsed.toString();
        } catch (_) { return str; }
    }

    if (hasWin && typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', stopFallbackPresenceStream);
        window.addEventListener('beforeunload', stopFallbackPresenceStream);
        if (typeof WebSocket !== 'undefined') {
            presenceTimer = setTimeout(() => { presenceTimer = null; if (!presenceWsActive && !presenceSocket) openPresenceWebSocket(false); }, 250);
        }
    }

    function resolveWsUrl(channel, customUrl) {
        if (customUrl) return String(customUrl);
        const path = channel === 'event' ? '/ws/ev' : '/ws';
        if (hasWin && window.location?.host) return `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}${path}`;
        return `ws://localhost:3838${path}`;
    }

    class DamboClient {
        constructor(options) {
            const o = options || {};
            this._channel = o.channel === 'event' ? 'event' : 'feed';
            this._url = resolveWsUrl(this._channel, o.url);
            this._autoReconnect = o.autoReconnect !== false;
            this._reconnectDelayMs = Math.max(200, Number(o.reconnectDelayMs || 2000));
            this._maxReconnectDelayMs = Math.max(this._reconnectDelayMs, Number(o.maxReconnectDelayMs || 10000));
            const rawTo = o.connectTimeoutMs === undefined ? 8000 : Number(o.connectTimeoutMs);
            this._connectTimeoutMs = Number.isFinite(rawTo) && rawTo > 0 ? Math.max(500, rawTo) : 0;
            this._replaySnapshot = Boolean(o.replaySnapshot);
            this._showLike = o.showLike === undefined ? null : o.showLike;
            this._listeners = new Map();
            this._ws = this._reconnectTimer = this._connectTimer = this._roomState = this._snapshot = this._roomInfo = null;
            this._reconnectAttempt = 0; this._manualClosed = false; this._state = 'connecting'; this._hooksBound = false;
            if (typeof o.onReset === 'function') this.on('reset', o.onReset);
            this._bindLifecycleHooks();
        }
        _bindLifecycleHooks() {
            if (this._hooksBound || !hasWin || typeof window.addEventListener !== 'function') return;
            this._onWindowOnline = () => { if (!this._manualClosed && this._state === 'reconnecting') this.reconnect(); };
            this._onWindowPageHide = () => { this._clearTimers(); const s = this._ws; this._ws = null; try { s?.close(1000, 'pagehide'); } catch (_) {} };
            window.addEventListener('online', this._onWindowOnline);
            window.addEventListener('pagehide', this._onWindowPageHide);
            this._hooksBound = true;
        }
        _unbindLifecycleHooks() {
            if (!this._hooksBound || !hasWin) return;
            window.removeEventListener('online', this._onWindowOnline);
            window.removeEventListener('pagehide', this._onWindowPageHide);
            this._hooksBound = false;
        }
        on(ev, fn) {
            if (!ev || typeof fn !== 'function') return () => {};
            let list = this._listeners.get(ev);
            if (!list) this._listeners.set(ev, (list = []));
            list.push(fn);
            return () => this.off(ev, fn);
        }
        once(ev, fn) {
            if (!ev || typeof fn !== 'function') return () => {};
            const wrap = (...a) => { this.off(ev, wrap); fn(...a); };
            return this.on(ev, wrap);
        }
        off(ev, fn) {
            if (!ev) return;
            if (!fn) return this._listeners.delete(ev);
            const list = this._listeners.get(ev);
            if (!list) return;
            const next = list.filter((f) => f !== fn);
            next.length ? this._listeners.set(ev, next) : this._listeners.delete(ev);
        }
        disconnect() {
            this._manualClosed = true; this._clearTimers(); this._unbindLifecycleHooks();
            const s = this._ws; this._ws = null; this._setState('closed');
            try { s?.close(1000, 'client disconnect'); } catch (_) {}
        }
        close() { this.disconnect(); }
        reconnect() {
            this._manualClosed = false; this._bindLifecycleHooks(); this._clearTimers(); this._reconnectAttempt = 0;
            const old = this._ws; this._ws = null;
            try { old?.close(1000, 'client reconnect'); } catch (_) {}
            this._openSocket();
        }
        getState() { return this._state; }
        getRoomState() { return this._roomState; }
        getSnapshot() { return this._snapshot; }
        getRoomInfo() { return this._roomInfo; }
        getUrl() { return this._url; }
        _clearTimers() {
            if (this._reconnectTimer !== null) { clearTimeout(this._reconnectTimer); this._reconnectTimer = null; }
            if (this._connectTimer !== null) { clearTimeout(this._connectTimer); this._connectTimer = null; }
        }
        _setState(next) { if (this._state !== next) { this._state = next; this._emit('state', next); } }
        _emit(ev, ...args) {
            const list = this._listeners.get(ev);
            if (!list?.length) return;
            list.slice().forEach((fn) => { try { fn(...args); } catch (e) { console.error(`[dambo-sdk] listener error on "${ev}":`, e); } });
        }
        _dispatchEventItem(item, meta) {
            if (!item?.kind || (this._showLike === false && item.kind === 'like')) return;
            this._emit('event', item, meta);
            this._emit(item.kind, item, meta);
            if (item.kind === 'super_chat') this._emit('superchat', item, meta);
        }
        _handleMessage(msg) {
            if (!msg || typeof msg !== 'object') return;
            this._emit('*', msg);
            if (this._channel === 'feed') {
                if (msg.type === 'Snapshot' && msg.data) {
                    const d = msg.data;
                    this._snapshot = d;
                    this._roomState = { room_id: d.room_id, room_uname: d.room_uname, room_title: d.room_title || '', is_live: Boolean(d.is_live), connected: Boolean(d.connected), live_start_time: d.live_start_time || null };
                    this._emit('reset', d); this._emit('snapshot', d); this._emit('room_state', this._roomState);
                    if (this._replaySnapshot && Array.isArray(d.items)) d.items.forEach((it) => this._dispatchEventItem(it, { isSnapshot: true }));
                } else if (msg.type === 'Event' && msg.data) this._dispatchEventItem(msg.data, { isSnapshot: false });
                else if (msg.type === 'RoomState' && msg.data) { this._roomState = msg.data; this._emit('room_state', this._roomState); }
                return;
            }
            if (msg.type === 'RoomInfo' && msg.data) { this._roomInfo = msg.data; this._emit('room_info', this._roomInfo); }
            else if (msg.type === 'EventBatch' && msg.data) {
                const batch = msg.data;
                this._emit('batch', batch);
                if (Array.isArray(batch.events)) {
                    batch.events.forEach((it) => {
                        if (!it || (this._showLike === false && it.kind === 'like')) return;
                        this._emit('batch_item', it, batch);
                        this._dispatchEventItem(it, { isSnapshot: false, batch });
                    });
                }
            }
        }
        _openSocket() {
            this._clearTimers();
            if (this._manualClosed) return;
            this._setState(this._reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
            const socketUrl = appendPresenceQueryToWsUrl(this._url);
            if (socketUrl !== this._url) { presenceWsActive = true; stopFallbackPresenceStream(); }
            const socket = new WebSocket(socketUrl);
            this._ws = socket;
            if (this._connectTimeoutMs > 0) {
                this._connectTimer = setTimeout(() => {
                    this._connectTimer = null;
                    if (socket === this._ws && !this._manualClosed && (this._state === 'connecting' || this._state === 'reconnecting')) {
                        try { socket.close(); } catch (_) {}
                    }
                }, this._connectTimeoutMs);
            }
            socket.onopen = () => {
                if (socket !== this._ws || this._manualClosed) return;
                this._clearTimers(); this._reconnectAttempt = 0; this._setState('open'); this._emit('open');
            };
            socket.onmessage = (ev) => {
                if (socket !== this._ws || this._manualClosed) return;
                try { this._handleMessage(JSON.parse(ev.data)); } catch (err) { console.error('[dambo-sdk] failed to parse WS payload:', err); this._emit('error', err); }
            };
            socket.onerror = (ev) => { if (socket === this._ws && !this._manualClosed) { this._emit('error', ev); try { socket.close(); } catch (_) {} } };
            socket.onclose = (ev) => {
                if (socket !== this._ws) return;
                this._clearTimers(); this._ws = null; this._emit('close', ev);
                if (this._manualClosed || !this._autoReconnect) return this._setState('closed');
                this._reconnectAttempt += 1;
                const base = Math.min(this._maxReconnectDelayMs, this._reconnectDelayMs * Math.pow(2, this._reconnectAttempt - 1));
                const delayMs = Math.max(200, Math.min(this._maxReconnectDelayMs, Math.round(base + base * 0.15 * (Math.random() * 2 - 1))));
                this._setState('reconnecting');
                this._emit('reconnect', { attempt: this._reconnectAttempt, delayMs });
                this._reconnectTimer = setTimeout(() => { this._reconnectTimer = null; this._openSocket(); }, delayMs);
            };
        }
    }

    const connect = (opts) => { const c = new DamboClient(opts); c._openSocket(); return c; };

    // Layer 2 Platform SDK (/api/v1/* + lazy SSE via PekvWeb)
    class DamboError extends Error {
        constructor(message, opts) {
            super(message || 'Dambo API error');
            this.name = 'DamboError';
            this.code = opts?.code || 'INTERNAL_ERROR';
            this.status = typeof opts?.status === 'number' ? opts.status : 0;
            this.details = opts?.details;
        }
    }
    const rejectError = (msg, code, status) => Promise.reject(new DamboError(msg, { code, status }));

    const SCENE_CONFIG_TOPIC = 'dambo-scene-cfg', ACTIVE_SCENE_TOPIC = 'dambo-active-scene', LOCALE_TOPIC = 'dambo-locale';
    const resolvedSceneMap = Object.create(null);
    const cacheSceneSlug = (sc) => { if (sc?.id > 0 && typeof sc.slug === 'string' && sc.slug.trim()) resolvedSceneMap[sc.slug.trim().toLowerCase()] = Number(sc.id); };

    function decodePluginSegment(raw) {
        if (!raw) return '';
        let d = raw; try { d = decodeURIComponent(raw); } catch (_) {}
        return ['sdk', 'api', 'ws', 'admin'].includes(d.toLowerCase()) ? '' : d;
    }

    function normalizeSceneRefParam(raw) {
        if (raw == null) return '';
        if (typeof raw === 'object') return normalizeSceneRefParam(raw.url_key?.trim?.() || raw.slug?.trim?.() || raw.id);
        const t = String(raw).trim();
        if (!t || t === '0' || t.toLowerCase() === 'general') return '';
        if (/^\d+$/.test(t)) { const n = Number(t); return Number.isSafeInteger(n) && n > 0 && n <= 4294967295 ? String(n) : ''; }
        return t;
    }

    function resolveNumericSceneIdFromParam(p) {
        if (!p) return 0;
        if (/^\d+$/.test(p)) { const n = Number(p); return Number.isSafeInteger(n) && n > 0 && n <= 4294967295 ? n : 0; }
        const c = resolvedSceneMap[p.toLowerCase()];
        return typeof c === 'number' && c > 0 ? c : 0;
    }

    function parsePluginContext() {
        if (!hasWin || !window.location?.pathname) return { pluginName: '', mode: 'view', sceneId: 0, sceneParam: '' };
        let sceneParam = '';
        try { sceneParam = normalizeSceneRefParam(new URLSearchParams(window.location.search || '').get('scene')); } catch (_) {}
        const sceneId = resolveNumericSceneIdFromParam(sceneParam);
        const segs = window.location.pathname.split('/').filter(Boolean);
        const pluginName = segs.length ? decodePluginSegment(segs[0]) : '';
        return { pluginName, mode: pluginName && segs[1] === 'm' ? 'manage' : 'view', sceneId, sceneParam };
    }

    let metaCache = null, metaCacheScene = null, metaInflight = null;
    const globalScope = typeof globalThis !== 'undefined' ? globalThis : (hasWin ? window : null);
    const pekvWebLib = globalScope?.PekvWeb || (typeof module === 'object' && typeof require === 'function' ? require('pekv-web') : null);
    const platform = pekvWebLib ? pekvWebLib.createPlatformClient({
        baseUrl: '/api/v1', caller: () => parsePluginContext().pluginName, callerHeader: 'X-Dambo-Plugin',
        sseCallerParam: 'plugin', sseMode: () => parsePluginContext().mode,
        baseReconnectDelayMs: 1000, maxReconnectDelayMs: 15000, withCredentials: false,
        errorFactory: (status, code, message, details) => new DamboError(message || `HTTP ${status}`, { code: code || 'HTTP_ERROR', status, details }),
    }) : null;

    platform?.onEvent('data.changed', (d) => {
        if (d && d.owner === platform.resolveOwnerDomain('@self') && d.store === 'persist' && d.namespace === 'config') metaCache = null;
    });

    const requirePlatform = () => (platform ? null : rejectError('PekvWeb SDK unavailable in this environment', 'UNSUPPORTED_ENVIRONMENT', 0));
    const requirePlatformSync = () => { if (!platform) throw new DamboError('PekvWeb SDK unavailable in this environment', { code: 'UNSUPPORTED_ENVIRONMENT', status: 0 }); return platform; };
    const apiFetch = (method, path, body, opts) => requirePlatform() || platform.request(method, String(path).replace(/^\/api\/v1/, ''), body, opts?.skipPluginHeader ? { __skipCaller: true } : undefined);

    function createStoreHandle(storeName, ownerTarget) {
        const target = String(ownerTarget || '@self'), storeKey = storeName === 'memory' ? 'memory' : 'persist';
        const getProxy = () => (!platform ? null : target === '@self' ? platform[storeKey] : platform.store(target)[storeKey]);
        const call = (fn, invNs) => {
            const p = getProxy();
            if (!p) return requirePlatform();
            const res = fn(p);
            return invNs === 'config' && storeKey === 'persist' && target === '@self' ? res.then((r) => ((metaCache = null), r)) : res;
        };
        return {
            namespaces: () => call((p) => p.namespaces()),
            get: (ns, key) => call((p) => p.getEntry(ns, key).then((e) => (e ? e.value : undefined))),
            getEntry: (ns, key) => call((p) => p.getEntry(ns, key)),
            set: (ns, key, value, schema) => call((p) => p.set(ns, key, value, schema), ns),
            delete: (ns, key) => call((p) => p.delete(ns, key), ns),
            list: (ns, opts) => call((p) => p.list(ns, opts)),
            mset: (ns, map) => call((p) => p.mset(ns, map), ns),
            clearNamespace: (ns) => call((p) => p.clear(ns), ns),
            watch(ns, cb, opts) {
                if (typeof cb !== 'function') throw new TypeError('Dambo watch callback must be a function');
                if (isCanvasPreviewMode()) return () => {};
                requirePlatformSync();
                const prefix = typeof opts?.prefix === 'string' && opts.prefix.length > 0 ? opts.prefix : undefined;
                return getProxy().watch(ns, cb, prefix ? { prefix } : undefined);
            },
        };
    }

    const pluginApi = {
        get name() { return parsePluginContext().pluginName; },
        get mode() { return parsePluginContext().mode; },
        get scene() { return parsePluginContext().sceneId; },
        meta(opts) {
            const sKey = parsePluginContext().sceneParam || '';
            if (!opts?.force && metaCacheScene === sKey) {
                if (metaCache !== null) return Promise.resolve(metaCache);
                if (metaInflight !== null) return metaInflight;
            }
            metaCacheScene = sKey;
            const p = apiFetch('GET', `/api/v1/plugins/${encodeURIComponent('@self')}${sKey ? `?scene=${encodeURIComponent(sKey)}` : ''}`).then((meta) => {
                if (typeof meta?.scene === 'number' && meta.scene > 0) {
                    if (sKey && !/^\d+$/.test(sKey)) resolvedSceneMap[sKey.toLowerCase()] = meta.scene;
                    if (typeof meta.scene_slug === 'string' && meta.scene_slug.trim()) resolvedSceneMap[meta.scene_slug.trim().toLowerCase()] = meta.scene;
                }
                metaCache = meta; metaCacheScene = sKey; metaInflight = null;
                return meta;
            }, (err) => { metaInflight = null; throw err; });
            return (metaInflight = p);
        },
        unlockManage: (token) => apiFetch('POST', '/api/v1/auth/manage', { token: token == null ? '' : String(token) }, { skipPluginHeader: true }),
        contract: () => apiFetch('GET', `/api/v1/plugins/${encodeURIComponent('@self')}/contract`),
    };

    const sceneApi = {
        get id() { return parsePluginContext().sceneId; },
        get key() { return parsePluginContext().sceneParam; },
        get isGeneral() { return !parsePluginContext().sceneParam; },
        list: () => apiFetch('GET', '/api/v1/scenes', undefined, { skipPluginHeader: true }).then((d) => { d?.scenes?.forEach?.(cacheSceneSlug); return d; }),
        active: () => apiFetch('GET', '/api/v1/scenes', undefined, { skipPluginHeader: true }).then((d) => Number(d?.active_scene || 0)),
        activePlugins(sceneRef) {
            let path = '/api/v1/active-plugins';
            if (sceneRef != null) {
                const raw = typeof sceneRef === 'object' ? normalizeSceneRefParam(sceneRef) : String(sceneRef).trim();
                if (raw !== '') path += `?scene=${encodeURIComponent(raw)}`;
            }
            return apiFetch('GET', path, undefined, { skipPluginHeader: true });
        },
        create: (payload) => apiFetch('POST', '/api/v1/scenes', payload && typeof payload === 'object' ? payload : {}, { skipPluginHeader: true }).then((d) => { cacheSceneSlug(d?.scene); return d; }),
        update(sceneRef, payload) {
            const ref = normalizeSceneRefParam(sceneRef);
            if (!ref) return rejectError('Invalid scene reference', 'INVALID_ARGUMENT', 400);
            return apiFetch('PUT', `/api/v1/scenes/${encodeURIComponent(ref)}`, payload && typeof payload === 'object' ? payload : {}, { skipPluginHeader: true }).then((d) => { cacheSceneSlug(d?.scene); return d; });
        },
        remove(sceneRef) {
            const ref = normalizeSceneRefParam(sceneRef);
            return ref ? apiFetch('DELETE', `/api/v1/scenes/${encodeURIComponent(ref)}`, undefined, { skipPluginHeader: true }) : rejectError('Invalid scene reference', 'INVALID_ARGUMENT', 400);
        },
        onActiveChange(cb) {
            if (typeof cb !== 'function') throw new TypeError('Dambo.scene.onActiveChange callback must be a function');
            if (isCanvasPreviewMode()) return () => {};
            let closed = false, lastDelivered = null;
            const deliver = (rawId) => {
                if (closed) return;
                const n = Number(rawId);
                if (!Number.isFinite(n) || n < 0) return;
                const id = Math.floor(n);
                if (lastDelivered === id) return;
                lastDelivered = id;
                cb(id);
            };
            activeSceneListeners.add(deliver);
            openPresenceWebSocket(true);
            let offTopic = null;
            if (platform && parsePluginContext().pluginName) {
                try { offTopic = platform.subscribeTopic('@self', ACTIVE_SCENE_TOPIC, (p) => { if (p?.active_scene !== undefined) deliver(p.active_scene); }); } catch (_) {}
            }
            const onDomEvent = (ev) => { if (ev?.detail?.active_scene !== undefined) deliver(ev.detail.active_scene); };
            if (hasWin) window.addEventListener('dambo-active-scene', onDomEvent);
            return () => {
                if (closed) return;
                closed = true;
                activeSceneListeners.delete(deliver);
                try { offTopic?.(); } catch (_) {}
                if (hasWin) window.removeEventListener('dambo-active-scene', onDomEvent);
            };
        },
        appendToUrl(urlStr, overrideSceneRef) {
            const ref = overrideSceneRef != null ? normalizeSceneRefParam(overrideSceneRef) : parsePluginContext().sceneParam;
            const str = String(urlStr || '');
            if (!ref) return str;
            const hi = str.indexOf('#'), base = hi === -1 ? str : str.slice(0, hi), hash = hi === -1 ? '' : str.slice(hi);
            return `${base}${base.includes('?') ? '&' : '?'}scene=${encodeURIComponent(ref)}${hash}`;
        },
    };

    const pluginsApi = {
        list: () => apiFetch('GET', '/api/v1/plugins').then((d) => (Array.isArray(d?.plugins) ? d.plugins : [])),
        get: (target) => apiFetch('GET', `/api/v1/plugins/${encodeURIComponent(String(target))}`),
        contract: (target) => apiFetch('GET', `/api/v1/plugins/${encodeURIComponent(String(target || '@self'))}/contract`),
    };

    const storageSelf = createStoreHandle('persist', '@self');
    const memorySelf = createStoreHandle('memory', '@self');
    const storageApi = Object.assign({}, storageSelf, { of: (t) => createStoreHandle('persist', t) });
    const memoryApi = Object.assign({}, memorySelf, { of: (t) => createStoreHandle('memory', t) });

    function unwrapConfigValues(cfg, key) {
        const map = cfg || {};
        if (key != null) { const k = String(key); return Object.prototype.hasOwnProperty.call(map, k) ? map[k].value : undefined; }
        const out = {};
        Object.keys(map).forEach((k) => { out[k] = map[k].value; });
        return out;
    }

    function notifyParentConfigSaved() {
        try { if (hasWin && window.parent && window.parent !== window) window.parent.postMessage({ type: 'dambo:config-saved', plugin: parsePluginContext().pluginName || '' }, window.location.origin); } catch (_) {}
    }

    const SELF_CFG_PATH = `/api/v1/plugins/${encodeURIComponent('@self')}/config`;
    function writeSceneConfig(ref, keyOrMap, val) {
        const isMap = keyOrMap && typeof keyOrMap === 'object' && !Array.isArray(keyOrMap);
        if (!ref) {
            const p = isMap ? storageSelf.mset('config', keyOrMap) : storageSelf.set('config', String(keyOrMap), val);
            return p.then((r) => { notifyParentConfigSaved(); return r; });
        }
        const qs = `?scene=${encodeURIComponent(ref)}`;
        if (isMap) {
            const entries = {};
            Object.keys(keyOrMap).forEach((k) => { entries[k] = { value: keyOrMap[k] }; });
            return apiFetch('PUT', SELF_CFG_PATH + qs, { entries }).then((r) => { metaCache = null; notifyParentConfigSaved(); return r?.entries ?? r; });
        }
        return apiFetch('PUT', `${SELF_CFG_PATH}/${encodeURIComponent(String(keyOrMap))}${qs}`, { value: val }).then((r) => { metaCache = null; notifyParentConfigSaved(); return r?.entry ?? r; });
    }

    const configApi = {
        get: (key) => pluginApi.meta().then((m) => unwrapConfigValues(m?.config, key)),
        set: (keyOrMap, val) => writeSceneConfig(parsePluginContext().sceneParam, keyOrMap, val),
        reset(key) {
            const ref = parsePluginContext().sceneParam, hasKey = key != null;
            if (!ref) {
                const p = hasKey ? storageSelf.delete('config', String(key)) : storageSelf.clearNamespace('config');
                return p.then((r) => { notifyParentConfigSaved(); return r; });
            }
            const path = `${SELF_CFG_PATH}${hasKey ? `/${encodeURIComponent(String(key))}` : ''}?scene=${encodeURIComponent(ref)}`;
            return apiFetch('DELETE', path).then((r) => { metaCache = null; notifyParentConfigSaved(); return hasKey ? Boolean(r?.deleted) : Number(r?.deleted || 0); });
        },
        schema: () => pluginApi.meta().then((m) => m?.config || {}),
        getEntryForScene(sceneRef, key) {
            const ref = normalizeSceneRefParam(sceneRef);
            return apiFetch('GET', `/api/v1/plugins/${encodeURIComponent('@self')}${ref ? `?scene=${encodeURIComponent(ref)}` : ''}`).then((m) => {
                const cfg = m?.config || {};
                if (key == null) return cfg;
                const k = String(key);
                return Object.prototype.hasOwnProperty.call(cfg, k) ? cfg[k] : null;
            });
        },
        getForScene: (sceneRef, key) => configApi.getEntryForScene(sceneRef, key).then((r) => (key != null ? (r ? r.value : undefined) : unwrapConfigValues(r))),
        setForScene: (sceneRef, keyOrMap, val) => writeSceneConfig(normalizeSceneRefParam(sceneRef), keyOrMap, val),
        watchAllScenes(cb, opts) {
            if (isCanvasPreviewMode()) return () => {};
            const offBase = storageSelf.watch('config', (ev) => { metaCache = null; cb(Object.assign({ scene: 0, store: 'persist', namespace: 'config' }, ev || {})); }, opts);
            const offScene = platform?.subscribeTopic('@self', SCENE_CONFIG_TOPIC, (p) => { metaCache = null; cb(p || { store: 'persist', namespace: 'config', scene: 0 }); });
            return () => { offBase?.(); offScene?.(); };
        },
        watch(cb, opts) {
            if (isCanvasPreviewMode()) return () => {};
            const offBase = storageSelf.watch('config', (ev) => { metaCache = null; cb(ev); }, opts);
            const offScene = parsePluginContext().sceneParam && platform
                ? platform.subscribeTopic('@self', SCENE_CONFIG_TOPIC, (p) => {
                    const { sceneParam: curParam, sceneId: curId } = parsePluginContext();
                    const evScene = p?.scene !== undefined ? Number(p.scene) : curId;
                    const evSlug = typeof p?.scene_slug === 'string' ? p.scene_slug.trim().toLowerCase() : '';
                    if (evScene === 0 || (curId > 0 && evScene === curId) || (curParam && evSlug && curParam.toLowerCase() === evSlug) || curId === 0) {
                        metaCache = null; cb(p || { store: 'persist', namespace: 'config', scene: curId });
                    }
                }) : null;
            return () => { offBase?.(); offScene?.(); };
        },
        followActive(onConfig, opts) {
            const cb = typeof onConfig === 'function' ? onConfig : () => {};
            const normalize = typeof opts?.normalize === 'function' ? opts.normalize : (x) => x || {};
            const onError = typeof opts?.onError === 'function' ? opts.onError : () => {};
            const ctx = parsePluginContext(), rawScene = String(ctx.sceneParam || '').trim().toLowerCase();
            const isStaticLocked = Boolean(rawScene && rawScene !== '0' && rawScene !== 'active');
            let seq = 0, activeSceneId = ctx.sceneId || 0, disposed = false;
            const load = (sid) => {
                const cur = ++seq;
                return Promise.resolve(sid > 0 ? configApi.getForScene(sid) : configApi.get())
                    .then((cfg) => { if (!disposed && cur === seq) cb(normalize(cfg), { sceneId: sid || 0, isStaticLocked }); })
                    .catch((err) => { if (!disposed) onError(err); });
            };
            const unsubs = [];
            if (isStaticLocked) {
                load(ctx.sceneId || 0);
                unsubs.push(configApi.watch(() => load(ctx.sceneId || 0)));
            } else {
                const parseId = (info) => positiveInt(typeof info === 'number' ? info : info?.scene_id || info?.id);
                Promise.resolve(sceneApi.active()).then((info) => { if (!disposed) { activeSceneId = parseId(info); return load(activeSceneId); } }).catch(() => { if (!disposed) load(0); });
                unsubs.push(sceneApi.onActiveChange((info) => { if (!disposed) { activeSceneId = parseId(info); load(activeSceneId); } }));
                unsubs.push(configApi.watchAllScenes((ev) => { if (!disposed) { const s = Number(ev?.scene || 0); if (!s || s === activeSceneId) load(activeSceneId); } }));
            }
            return () => { disposed = true; unsubs.forEach((fn) => fn?.()); };
        },
    };

    const topicsApi = {
        publish: (name, payload, opts) => requirePlatform() || platform.publishTopic(String(name), payload, opts).then((r) => ((metaCache = null), r)),
        configure: (name, opts) => requirePlatform() || platform.configureTopic(String(name), opts).then((r) => ((metaCache = null), r)),
        remove: (name) => requirePlatform() || platform.deleteTopic(String(name)).then((r) => ((metaCache = null), r)),
        list: (target) => (!target || target === '@self' ? pluginApi.meta() : pluginsApi.get(target)).then((m) => (Array.isArray(m?.topics) ? m.topics : [])),
        subscribe(target, name, cb) {
            if (typeof cb !== 'function') throw new TypeError('Dambo topic subscribe callback must be a function');
            return isCanvasPreviewMode() ? () => {} : requirePlatformSync().subscribeTopic(String(target), String(name), cb);
        },
    };

    const aclApi = {
        check: (target, resource) => requirePlatform() || platform.checkAcl(String(target), String(resource)),
        request: (target, o = {}) => requirePlatform() || platform.requestAcl(String(target), o.resource, o.level, o.reason),
        list: () => requirePlatform() || platform.listAcl(),
        set: (requester, o = {}) => requirePlatform() || platform.grantAcl(String(requester), o.resource, o.level, o.note),
        remove: (requester, resource) => requirePlatform() || platform.revokeAcl(String(requester), String(resource)),
        onChange(cb) {
            if (typeof cb !== 'function') throw new TypeError('Dambo acl.onChange callback must be a function');
            return isCanvasPreviewMode() ? () => {} : requirePlatformSync().onAclChanged(cb);
        },
    };

    function sanitizePluginAssetUrl(assetOrUrl) {
        const raw = assetOrUrl && typeof assetOrUrl === 'object' ? assetOrUrl.url : assetOrUrl;
        if (typeof raw !== 'string') return '';
        const t = raw.trim();
        if (!t || t.includes('..') || t.includes('\\')) return '';
        if (/^\.\/_assets\/u_[0-9]{1,20}_[0-9a-f]{4,16}\.(png|jpg|webp|gif|mp4|webm|mov)$/.test(t) || /^\.\/assets\/[^/\\?#\s]+$/.test(t)) return t;
        return '';
    }

    function checkAssetContext(manageAction) {
        const ctx = parsePluginContext();
        if (!ctx.pluginName) return { err: rejectError('Unable to determine current plugin context', 'INVALID_ARGUMENT', 400) };
        if (manageAction && ctx.mode !== 'manage') return { err: rejectError(`${manageAction} on plugin manage pages`, 'FORBIDDEN', 403) };
        return { ctx };
    }

    const assetsApi = {
        list: () => { const c = checkAssetContext(null); return c.err || apiFetch('GET', '/api/v1/assets'); },
        upload(fileOrBlob, opts) {
            const check = checkAssetContext('Asset uploads are only allowed');
            if (check.err) return check.err;
            const isBlob = typeof Blob !== 'undefined' && fileOrBlob instanceof Blob;
            const isBuf = fileOrBlob instanceof ArrayBuffer || (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(fileOrBlob));
            if (!isBlob && !isBuf) return rejectError('Dambo.assets.upload expects a File, Blob, or binary buffer', 'INVALID_ARGUMENT', 400);
            if (!(isBlob ? fileOrBlob.size : fileOrBlob.byteLength)) return rejectError('Uploaded asset payload cannot be empty', 'INVALID_ARGUMENT', 400);
            if (typeof fetch !== 'function') return rejectError('Fetch API unavailable in this environment', 'UNSUPPORTED_ENVIRONMENT', 0);
            const rawName = (typeof opts?.name === 'string' && opts.name.trim()) || (isBlob && typeof fileOrBlob.name === 'string' && fileOrBlob.name.trim()) || '';
            const contentType = isBlob && /^(image|video)\//i.test(fileOrBlob.type || '') ? fileOrBlob.type : 'application/octet-stream';
            const headers = { 'X-Dambo-Plugin': check.ctx.pluginName, 'Content-Type': contentType, ...(rawName ? { 'X-Dambo-Asset-Name': encodeURIComponent(rawName) } : {}) };
            return fetch('/api/v1/assets', { method: 'POST', credentials: 'same-origin', headers, body: fileOrBlob }).then((res) =>
                res.text().then((text) => {
                    let parsed = null; try { if (text) parsed = JSON.parse(text); } catch (_) {}
                    if (!res.ok) { const e = parsed?.error || {}; throw new DamboError(e.message || text || `HTTP ${res.status}`, { code: e.code || 'HTTP_ERROR', status: res.status, details: e.details }); }
                    return parsed;
                })
            );
        },
        remove(assetId) {
            const check = checkAssetContext('Asset deletion is only allowed');
            if (check.err) return check.err;
            const id = String(assetId || '').trim();
            return id ? apiFetch('DELETE', `/api/v1/assets/${encodeURIComponent(id)}`) : rejectError('Asset id is required', 'INVALID_ARGUMENT', 400);
        },
        url: sanitizePluginAssetUrl,
    };

    const buildSessionQs = (opts = {}) => {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(opts || {})) {
            if (v === undefined || v === null || v === '') continue;
            if (Array.isArray(v)) {
                const joined = v.map((x) => String(x || '').trim()).filter(Boolean).join(',');
                if (joined) qs.set(k, joined);
            } else if (typeof v === 'boolean') {
                qs.set(k, v ? 'true' : 'false');
            } else {
                qs.set(k, String(v));
            }
        }
        const s = qs.toString();
        return s ? `?${s}` : '';
    };

    const roomPart = (roomId) => {
        const rid = Math.max(0, Math.floor(Number(roomId || 0)));
        if (rid <= 0) throw rejectError('room_id must be > 0', 'INVALID_ARGUMENT', 400);
        return `room_${rid}`;
    };

    const sessionsRest = {
        current: (roomId) => apiFetch('GET', `/api/v1/streams/${roomPart(roomId)}/sessions`, undefined, { skipPluginHeader: true }),
        startNew: (roomId, reason = 'new') => apiFetch('POST', `/api/v1/streams/${roomPart(roomId)}/sessions`, { reason }, { skipPluginHeader: true }),
        clear: (roomId) => apiFetch('DELETE', `/api/v1/streams/${roomPart(roomId)}/sessions/current`, undefined, { skipPluginHeader: true }),
        events: (opts = {}) => {
            const { room_id, ...rest } = opts || {};
            return apiFetch('GET', `/api/v1/streams/${roomPart(room_id)}/events${buildSessionQs(rest)}`, undefined, { skipPluginHeader: true });
        },
        gifts: (opts = {}) => {
            const { room_id, ...rest } = opts || {};
            const rid = Math.max(0, Math.floor(Number(room_id || 0)));
            return apiFetch('GET', `/api/v1/rooms/${rid}/gifts${buildSessionQs(rest)}`, undefined, { skipPluginHeader: true });
        },
        upsertGift: (payload = {}) => {
            const rid = Math.max(0, Math.floor(Number(payload?.room_id || 0)));
            return apiFetch('POST', `/api/v1/rooms/${rid}/gifts`, payload && typeof payload === 'object' ? payload : {}, { skipPluginHeader: true });
        },
        enters: async (opts = {}) => {
            const { room_id, ...rest } = opts || {};
            const rid = Math.max(0, Math.floor(Number(room_id || 0)));
            const raw = await apiFetch('GET', `/api/v1/streams/${roomPart(rid)}/indexes/enters/events${buildSessionQs(rest)}`, undefined, { skipPluginHeader: true });
            const items = Array.isArray(raw?.items)
                ? raw.items.map((ev) => ({ ...(ev?.payload && typeof ev.payload === 'object' ? ev.payload : {}), id: ev.id, ts: ev.ts, session_id: ev.session_id, room_id: rid }))
                : [];
            const hist = raw?.histogram || null;
            return {
                room_id: rid,
                session_id: Number(raw?.session_id || 0),
                started_at: Number(raw?.started_at || 0),
                total_enters: Number(hist?.total_entries ?? items.length),
                items,
                has_more: Boolean(raw?.has_more),
                next_before_ts: raw?.next_before_ts ?? null,
                next_before_id: raw?.next_before_id ?? null,
                buckets: hist?.buckets ?? null,
                bucket_total: hist?.window_total ?? null,
                bucket_span_ms: hist?.span_ms ?? null,
            };
        },
    };

    class LiveSession {
        constructor(opts = {}) {
            this._listeners = new Map();
            this._roomId = Math.max(0, Math.floor(Number(opts.roomId || 0)));
            this._roomName = '';
            this._sessionId = 0;
            this._startedAt = 0;
            this._liveStartTime = 0;
            this._isLive = false;
            this._connected = false;
            this._archived = [];
            this._booted = false;
            this._closed = false;
            this._metaSeq = 0;
            this._readyResolve = null;
            this.ready = new Promise((resolve) => { this._readyResolve = resolve; });

            const client = connect({
                channel: 'feed',
                showLike: opts.showLike === true,
                replaySnapshot: false,
            });
            this._client = client;

            const syncConn = (st) => {
                const ok = st === 'open' || st === 'connected';
                if (ok !== this._connected) {
                    this._connected = ok;
                    this._emitRoomState();
                }
            };
            syncConn(client.getState?.() || 'connecting');
            client.on('open', () => syncConn('open'));
            client.on('state', syncConn);

            client.on('room_state', (rs) => {
                if (this._closed || !rs) return;
                const nextRoom = Math.floor(Number(rs.room_id || 0));
                if (typeof rs.room_uname === 'string') this._roomName = rs.room_uname;
                this._isLive = Boolean(rs.is_live);
                if (typeof rs.connected === 'boolean') this._connected = rs.connected;
                if (Number(rs.live_start_time || 0) > 0) this._liveStartTime = Number(rs.live_start_time);

                if (nextRoom > 0 && nextRoom !== this._roomId) {
                    const hadRoom = this._booted && this._roomId > 0;
                    this._roomId = nextRoom;
                    this._sessionId = 0;
                    this._emitRoomState();
                    this.refreshMeta(nextRoom).then(() => {
                        if (!this._closed && hadRoom) {
                            this._emit('reset', { reason: 'room_switch', room_id: this._roomId, session_id: this._sessionId });
                        }
                    }).catch(() => {});
                    return;
                }
                this._emitRoomState();
            });

            client.on('session_reset', (ev) => {
                if (this._closed || !ev) return;
                const evRoom = Math.floor(Number(ev.room_id || 0));
                if (evRoom > 0 && this._roomId > 0 && evRoom !== this._roomId) return;
                const nextSid = Number(ev.ids?.[0] || 0);
                if (nextSid > 0) this._sessionId = nextSid;
                this._startedAt = Number(ev.timestamp || Date.now());
                const reason = String(ev.content || 'reset');
                if (reason === 'live') {
                    this._isLive = true;
                    this._liveStartTime = Math.floor(this._startedAt / 1000);
                    this._emitRoomState();
                }
                this._emit('reset', { reason, room_id: this._roomId, session_id: this._sessionId, event: ev });
            });

            client.on('event', (ev, meta) => {
                if (this._closed || !ev?.kind || ev.kind === 'session_reset') return;
                const evRoom = Math.floor(Number(ev.room_id || 0));
                if (evRoom > 0 && this._roomId > 0 && evRoom !== this._roomId) return;
                this._emit('event', ev, meta);
                this._emit(ev.kind, ev, meta);
                if (ev.kind === 'super_chat') this._emit('superchat', ev, meta);
            });

            this._init();
        }

        get roomId() { return this._roomId; }
        get roomName() { return this._roomName; }
        get sessionId() { return this._sessionId; }
        get startedAt() { return this._startedAt; }
        get liveStartTime() { return this._liveStartTime; }
        get isLive() { return this._isLive; }
        get connected() { return this._connected; }
        get archived() { return this._archived; }

        _snapshotMeta() {
            return {
                room_id: this._roomId,
                room_uname: this._roomName,
                session_id: this._sessionId,
                started_at: this._startedAt,
                live_start_time: this._liveStartTime || null,
                is_live: this._isLive,
                connected: this._connected,
                archived: this._archived,
            };
        }

        _emit(name, ...args) {
            const set = this._listeners.get(name);
            if (!set || !set.size) return;
            for (const fn of [...set]) {
                try { fn(...args); } catch (e) { console.error(`[dambo-sdk] session listener error on "${name}":`, e); }
            }
        }

        _emitRoomState() {
            this._emit('room_state', this._snapshotMeta());
        }

        on(name, fn) {
            if (typeof fn !== 'function') return () => {};
            if (!this._listeners.has(name)) this._listeners.set(name, new Set());
            this._listeners.get(name).add(fn);
            return () => this.off(name, fn);
        }

        off(name, fn) {
            this._listeners.get(name)?.delete(fn);
        }

        async _init() {
            try {
                const srv = await systemApi.currentSession().catch(() => null);
                if (!this._closed && srv) {
                    if (this._roomId <= 0 && Number(srv.room_id || 0) > 0) {
                        this._roomId = Math.floor(Number(srv.room_id));
                    }
                    if (!this._roomName && typeof srv.room_uname === 'string') this._roomName = srv.room_uname;
                    if (typeof srv.is_live === 'boolean') this._isLive = srv.is_live;
                    if (typeof srv.connected === 'boolean') this._connected = srv.connected;
                    if (Number(srv.live_start_time || 0) > 0) this._liveStartTime = Number(srv.live_start_time);
                }
                if (!this._closed && this._roomId > 0) {
                    await this.refreshMeta(this._roomId).catch(() => {});
                }
            } finally {
                this._booted = true;
                const snap = this._snapshotMeta();
                this._readyResolve?.(snap);
                if (!this._closed) {
                    this._emitRoomState();
                    this._emit('ready', snap);
                }
            }
        }

        async refreshMeta(roomId = this._roomId) {
            const rid = Math.max(0, Math.floor(Number(roomId || 0)));
            if (rid <= 0) return this._snapshotMeta();
            const seq = ++this._metaSeq;
            const info = await sessionsRest.current(rid);
            if (this._closed || seq !== this._metaSeq) return this._snapshotMeta();
            this._sessionId = Number(info?.session_id || 0);
            this._startedAt = Number(info?.started_at || 0);
            if (Number(info?.live_start_time || 0) > 0) this._liveStartTime = Number(info.live_start_time);
            this._archived = Array.isArray(info?.archived) ? info.archived : [];
            return this._snapshotMeta();
        }

        _bindScope(opts = {}) {
            const room_id = opts.room_id !== undefined ? opts.room_id : (this._roomId > 0 ? this._roomId : undefined);
            const session_id = opts.session_id !== undefined ? opts.session_id : (this._sessionId > 0 ? this._sessionId : undefined);
            return { ...opts, room_id, session_id };
        }

        async events(opts = {}) {
            const resp = await sessionsRest.events(this._bindScope(opts));
            if (!opts.session_id && Number(resp?.session_id || 0) > 0) this._sessionId = Number(resp.session_id);
            return resp;
        }

        async gifts(opts = {}) {
            const resp = await sessionsRest.gifts(this._bindScope(opts));
            if (!opts.session_id && Number(resp?.session_id || 0) > 0) this._sessionId = Number(resp.session_id);
            return resp;
        }

        async enters(opts = {}) {
            const resp = await sessionsRest.enters(this._bindScope(opts));
            if (!opts.session_id && Number(resp?.session_id || 0) > 0) this._sessionId = Number(resp.session_id);
            if (!opts.session_id && Number(resp?.started_at || 0) > 0) this._startedAt = Number(resp.started_at);
            return resp;
        }

        async upsertGift(payload = {}) {
            return sessionsRest.upsertGift(this._bindScope(payload));
        }

        async startNew() {
            const info = await sessionsRest.startNew(this._roomId);
            if (Number(info?.session_id || 0) > 0) this._sessionId = Number(info.session_id);
            if (Number(info?.started_at || 0) > 0) this._startedAt = Number(info.started_at);
            this._archived = Array.isArray(info?.archived) ? info.archived : this._archived;
            return info;
        }

        async clear() {
            const info = await sessionsRest.clear(this._roomId);
            if (Number(info?.session_id || 0) > 0) this._sessionId = Number(info.session_id);
            return info;
        }

        close() {
            if (this._closed) return;
            this._closed = true;
            this._listeners.clear();
            this._client?.close?.();
        }
    }

    const sessionsApi = {
        getCurrent: (opts = {}) => new LiveSession(opts),
        ...sessionsRest,
    };

    const systemApi = {
        status: () => apiFetch('GET', '/api/v1/system/status', undefined, { skipPluginHeader: true }),
        currentSession: () => apiFetch('GET', '/api/v1/system/session/current', undefined, { skipPluginHeader: true }),
        sendDanmaku: (msg) => apiFetch('POST', '/api/v1/system/danmaku', { msg: String(msg || '') }, { skipPluginHeader: true }),
        simulateEvent: (p) => apiFetch('POST', '/api/v1/system/simulate', p && typeof p === 'object' ? p : { content: String(p || '') }, { skipPluginHeader: true }),
    };

    // Auto-sync system locale + manage page Scene Edge Ring
    if (hasWin && hasDoc) {
        const applySysLocale = (raw) => {
            const loc = typeof raw === 'string' ? raw.trim() : '';
            if (!loc || !document.documentElement || document.documentElement.dataset.damboLocale === loc) return;
            document.documentElement.dataset.damboLocale = loc;
            try { window.dispatchEvent(new CustomEvent('dambo-locale-changed', { detail: { locale: loc } })); } catch (_) {}
        };
        systemApi.status().then((st) => { if (typeof st?.locale === 'string') applySysLocale(st.locale); }).catch(() => {});
        if (platform?.subscribeTopic && !isCanvasPreviewMode()) {
            try { platform.subscribeTopic('@self', LOCALE_TOPIC, (p) => { if (typeof p?.locale === 'string') applySysLocale(p.locale); }); } catch (_) {}
        }

        if (parsePluginContext().mode === 'manage') {
            let lastHex = '', lastKey = '';
            const ensureEdge = () => {
                if (!document.getElementById('dambo-manage-scene-edge-style')) {
                    const st = document.createElement('style');
                    st.id = 'dambo-manage-scene-edge-style';
                    st.textContent = '#dambo-manage-scene-edge-bar{position:fixed;top:0;left:0;right:0;height:5px;z-index:99999;pointer-events:none;background:var(--dambo-scene-color,transparent);box-shadow:0 1px 10px rgba(var(--dambo-scene-rgb),0.45);transition:background-color 0.25s ease,box-shadow 0.25s ease;}#dambo-manage-scene-edge-bar.pulse{animation:dambo-manage-edge-pulse 0.8s ease-out;}@keyframes dambo-manage-edge-pulse{0%{box-shadow:0 2px 18px 3px rgba(var(--dambo-scene-rgb),0.92);height:6px;}60%{box-shadow:0 2px 16px 2px rgba(var(--dambo-scene-rgb),0.62);height:5px;}100%{box-shadow:0 1px 10px rgba(var(--dambo-scene-rgb),0.45);height:5px;}}html.dambo-has-scene-edge #scene-select{border:1.5px solid var(--dambo-scene-color) !important;box-shadow:0 0 8px rgba(var(--dambo-scene-rgb),0.26) !important;transition:border-color 0.2s ease,box-shadow 0.2s ease;}';
                    (document.head || document.documentElement).appendChild(st);
                }
                let bar = document.getElementById('dambo-manage-scene-edge-bar');
                if (!bar && document.body) {
                    bar = Object.assign(document.createElement('div'), { id: 'dambo-manage-scene-edge-bar' });
                    bar.setAttribute('aria-hidden', 'true');
                    document.body.appendChild(bar);
                }
                return bar;
            };
            const applyColor = (hex, sceneKey, allowPulse) => {
                const bar = ensureEdge(), c = parseHexRgb(hex, ''), rootEl = document.documentElement;
                if (c) {
                    rootEl.style.setProperty('--dambo-scene-color', c.hex);
                    rootEl.style.setProperty('--dambo-scene-rgb', `${c.r}, ${c.g}, ${c.b}`);
                    rootEl.classList.add('dambo-has-scene-edge');
                    if (allowPulse && bar && ((lastHex && lastHex !== c.hex) || (lastKey && lastKey !== sceneKey))) {
                        bar.classList.remove('pulse'); void bar.offsetWidth; bar.classList.add('pulse');
                    }
                    lastHex = c.hex; lastKey = sceneKey;
                } else {
                    rootEl.classList.remove('dambo-has-scene-edge');
                    rootEl.style.removeProperty('--dambo-scene-color');
                    rootEl.style.removeProperty('--dambo-scene-rgb');
                    lastHex = lastKey = '';
                }
            };
            const matchScene = (list, ref) => {
                const raw = String(ref || '').trim().toLowerCase();
                if (!raw || raw === '0') return null;
                return list.find((s) => s && Number(s.id) > 0 && (String(s.id) === raw || String(s.slug || '').trim().toLowerCase() === raw || String(s.url_key || '').trim().toLowerCase() === raw)) || null;
            };
            const syncEdge = (allowPulse) => sceneApi.list().then((p) => {
                const list = Array.isArray(p?.scenes) ? p.scenes : [];
                const selVal = document.getElementById('scene-select')?.value?.trim() || '';
                const matched = matchScene(list, selVal) || matchScene(list, getQueryParam('scene', '') || '') || (Number(p?.active_scene || 0) > 0 ? list.find((s) => Number(s?.id) === Number(p.active_scene)) : null);
                applyColor(matched?.color || '', matched ? String(matched.slug || matched.id) : '', Boolean(matched?.color && allowPulse));
            }).catch(() => {});
            const start = () => {
                ensureEdge(); syncEdge(false);
                document.addEventListener('change', (ev) => { if (ev?.target?.id === 'scene-select') setTimeout(() => syncEdge(true), 30); });
                try { configApi.watch(() => syncEdge(true)); } catch (_) {}
            };
            document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start, { once: true }) : start();
        }
    }

    return {
        VERSION: '2.0.0', DamboClient, DamboError, connect,
        plugin: pluginApi, plugins: pluginsApi, scene: sceneApi, config: configApi,
        storage: storageApi, memory: memoryApi, topics: topicsApi, acl: aclApi, assets: assetsApi, sessions: sessionsApi, system: systemApi,
        i18n: { getLocale: resolveLocale, createTranslator },
        utils: {
            DEFAULT_AVATAR_SVG, normalizeUrl, clamp, roundTo, normalizeHexColor, hexToRgba, fnv1aHex, sanitizeKvKey,
            el, resolveLocale, createTranslator, formatClockTime, formatMoney, computeContrastVars, encodeQr, bindRoomFeed,
            isSuperChat, formatPrice, formatGift, guardLevelName, formatGuard, formatInteract, superChatDurationMs,
            getBiliMedalColors, isRoomMedal, createMedalBadge, remainingDurationMs, createAvatar, createGiftComboTracker, createAutoScroll, createTimerBag, renderContent,
            getQueryParam, getQueryBool,
        },
    };
});

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    try {
        const flag = (new URLSearchParams(window.location.search || '').get('embed') || '').trim().toLowerCase();
        if (flag === '1' || flag === 'true') {
            const mount = () => {
                document.body?.classList.add('is-embedded');
                if (!document.getElementById('dambo-embed-lock-style')) {
                    const st = Object.assign(document.createElement('style'), { id: 'dambo-embed-lock-style', textContent: 'body.is-embedded #scene-select{opacity:0.62;cursor:not-allowed;pointer-events:none;}' });
                    (document.head || document.documentElement).appendChild(st);
                }
                const sel = document.getElementById('scene-select');
                if (sel && !sel.disabled) { sel.disabled = true; sel.setAttribute('aria-disabled', 'true'); if (!sel.title) sel.title = '已在画布中锁定当前场景'; }
            };
            document.body ? mount() : document.addEventListener('DOMContentLoaded', mount, { once: true });
        }
    } catch (_) {}
}
