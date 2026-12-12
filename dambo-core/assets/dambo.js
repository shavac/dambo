/**
 * Dambo Pure-Web Plugin SDK (v2.0.0)
 * Single source of truth: `dambo-core/assets/dambo.js` (`GET /sdk/dambo.js`).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Dambo = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
    'use strict';

    const DEFAULT_AVATAR_SVG =
        'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="%2364748b"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 4-6 8-6s8 2 8 6"/></svg>';

    function escapeRegExp(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function normalizeUrl(url) {
        if (!url || typeof url !== 'string') return '';
        const trimmed = url.trim();
        if (!trimmed) return '';
        if (trimmed.startsWith('//')) return 'https:' + trimmed;
        return /^http:\/\//i.test(trimmed) ? 'https://' + trimmed.slice(7) : trimmed;
    }

    function clamp(val, min, max, fallback) {
        const n = Number(val);
        if (!Number.isFinite(n)) return fallback !== undefined ? fallback : min;
        return Math.min(max, Math.max(min, n));
    }

    function roundTo(val, decimals) {
        const n = Number(val);
        if (!Number.isFinite(n)) return 0;
        const factor = Math.pow(10, decimals || 0);
        return Math.round(n * factor) / factor;
    }

    function normalizeHexColor(raw, fallback) {
        const fb = fallback || '#000000';
        if (typeof raw !== 'string') return fb;
        const s = raw.trim();
        if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
        if (/^#[0-9a-fA-F]{3}$/.test(s)) {
            return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
        }
        return fb;
    }

    function hexToRgba(hex, alpha) {
        const h = normalizeHexColor(hex, '#000000');
        const r = parseInt(h.slice(1, 3), 16);
        const g = parseInt(h.slice(3, 5), 16);
        const b = parseInt(h.slice(5, 7), 16);
        const a = clamp(alpha === undefined ? 1 : alpha, 0, 1, 1);
        return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
    }

    function fnv1aHex(str) {
        let h = 0x811c9dc5;
        const s = String(str || '');
        for (let i = 0; i < s.length; i += 1) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 0x01000193);
        }
        return (h >>> 0).toString(16).padStart(8, '0');
    }

    function sanitizeKvKey(raw, prefix) {
        const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 96);
        const p = prefix ? String(prefix) : '';
        return cleaned ? p + cleaned : p + 'item';
    }

    function appendElChild(node, child) {
        if (child === undefined || child === null || child === false) return;
        if (Array.isArray(child)) {
            for (let i = 0; i < child.length; i += 1) appendElChild(node, child[i]);
            return;
        }
        node.appendChild(
            typeof child === 'string' || typeof child === 'number'
                ? document.createTextNode(String(child))
                : child
        );
    }

    function el(tag, attrsOrClass) {
        const node = document.createElement(tag);
        if (typeof attrsOrClass === 'string') {
            if (attrsOrClass) node.className = attrsOrClass;
        } else if (attrsOrClass && typeof attrsOrClass === 'object') {
            Object.keys(attrsOrClass).forEach((k) => {
                const v = attrsOrClass[k];
                if (v === undefined || v === null || v === false) return;
                if (k === 'className' || k === 'class') {
                    node.className = String(v);
                } else if (k === 'text' || k === 'textContent') {
                    node.textContent = String(v);
                } else if (k === 'dataset' && typeof v === 'object') {
                    Object.keys(v).forEach((dk) => {
                        if (v[dk] !== undefined && v[dk] !== null) node.dataset[dk] = String(v[dk]);
                    });
                } else if (k === 'attrs' && typeof v === 'object') {
                    Object.keys(v).forEach((ak) => {
                        const av = v[ak];
                        if (av === undefined || av === null || av === false) return;
                        node.setAttribute(ak, av === true ? '' : String(av));
                    });
                } else if (k === 'style' && typeof v === 'object') {
                    Object.assign(node.style, v);
                } else if (k.startsWith('on') && typeof v === 'function') {
                    node.addEventListener(k.slice(2).toLowerCase(), v);
                } else if (v === true) {
                    node.setAttribute(k, '');
                } else {
                    node.setAttribute(k, String(v));
                }
            });
        }
        for (let i = 2; i < arguments.length; i += 1) appendElChild(node, arguments[i]);
        return node;
    }

    function getQueryParam(name, fallback) {
        const defaultValue = fallback === undefined ? null : fallback;
        try {
            const search = typeof window !== 'undefined' && window.location ? window.location.search : '';
            const val = new URLSearchParams(search).get(name);
            return val === null ? defaultValue : val;
        } catch (_) {
            return defaultValue;
        }
    }

    function getQueryBool(name, fallback) {
        const defaultValue = Boolean(fallback);
        const raw = getQueryParam(name, null);
        if (raw === null) return defaultValue;
        const normalized = raw.trim().toLowerCase();
        if (normalized === '1' || normalized === 'true' || normalized === 'yes') return true;
        if (normalized === '0' || normalized === 'false' || normalized === 'no') return false;
        return defaultValue;
    }

    function isSuperChat(itemOrKind) {
        const kind = typeof itemOrKind === 'string' ? itemOrKind : itemOrKind && itemOrKind.kind;
        return kind === 'superchat' || kind === 'super_chat';
    }

    function isPaidEvent(item) {
        if (!item) return false;
        if (isSuperChat(item.kind) || item.kind === 'guard') return true;
        return item.kind === 'gift' && Number(item.price || 0) > 0;
    }

    function formatPrice(priceSeeds, currencySymbol) {
        const prefix = currencySymbol === undefined ? '¥' : String(currencySymbol);
        const numeric = Number(priceSeeds || 0);
        if (!Number.isFinite(numeric) || numeric <= 0) return '';
        const cny = numeric / 1000;
        const formatted = Number.isInteger(cny) ? String(cny) : String(parseFloat(cny.toFixed(2)));
        return prefix + formatted;
    }

    const GUARD_NAMES = { 1: '总督', 2: '提督', 3: '舰长' };
    function guardLevelName(level) {
        return GUARD_NAMES[Number(level)] || '';
    }

    const INTERACT_KIND_BY_TYPE = {
        1: 'enter',
        2: 'follow',
        3: 'share',
        4: 'special_follow',
        5: 'mutual_follow',
    };
    const INTERACT_ACTION_BY_KIND = {
        follow: '关注了直播间',
        share: '分享了直播间',
        special_follow: '特别关注了直播间',
        mutual_follow: '互粉了直播间',
    };

    function formatInteract(item) {
        const obj = item && typeof item === 'object' ? item : {};
        const rawMsgType = Number(obj.msg_type || 0);
        const msgType = Number.isFinite(rawMsgType) && rawMsgType > 0 ? Math.floor(rawMsgType) : 0;
        const kind =
            (typeof obj.kind === 'string' && obj.kind.trim()) ||
            INTERACT_KIND_BY_TYPE[msgType] ||
            'enter';

        const rawGuard = Number(obj.guard_level || 0);
        const guardName = guardLevelName(rawGuard);
        const guardLevel = guardName ? Math.floor(rawGuard) : 0;
        const actionText =
            kind === 'guard_enter'
                ? guardName
                    ? '欢迎' + guardName + '进入直播间'
                    : '进入了直播间'
                : INTERACT_ACTION_BY_KIND[kind] || '进入了直播间';

        const rawContent =
            typeof obj.content === 'string'
                ? obj.content.replace(/<%/g, '').replace(/%>/g, '').trim()
                : '';

        return {
            kind,
            msgType,
            guardLevel,
            guardName,
            actionText,
            summaryText: rawContent || actionText,
        };
    }

    function formatGuard(item) {
        const levelNum = Number(item && item.guard_level) || 0;
        const resolvedName = guardLevelName(levelNum);
        const guardName = resolvedName || '大航海';
        const badgeLabel = resolvedName || '上舰';
        const rawNum = Number((item && (item.num || item.count)) || 1);
        const num = Number.isFinite(rawNum) && rawNum > 1 ? Math.floor(rawNum) : 1;
        const monthsSuffix = num > 1 ? ' ×' + num + '个月' : '';

        let raw = String((item && item.content) || '').replace(/<%/g, '').replace(/%>/g, '').trim();
        const uname = item && typeof item.uname === 'string' ? item.uname.trim() : '';
        if (uname && raw.startsWith(uname)) {
            raw = raw.slice(uname.length).replace(/^[\s：:]+/, '').trim();
        }
        raw = raw.replace(/^在?主播(?:的)?(?:房间|直播间)\s*/, '').trim();

        let actionText = '';
        let highlightText = '';
        if (!raw) {
            actionText = '开通了';
            highlightText = guardName + monthsSuffix;
        } else {
            const actionMatch = raw.match(
                /^(自动续费了|续费了|开通了|升级了|升级为|赠送了|购买了)\s*(.*)$/
            );
            if (actionMatch) {
                actionText = actionMatch[1];
                highlightText = actionMatch[2].trim() || guardName + monthsSuffix;
            } else if (/^(?:舰长|提督|总督|大航海)(?:\s*[x×]\s*\d+)?$/i.test(raw)) {
                actionText = '开通了';
                highlightText = guardName + monthsSuffix;
            } else if (/开通|续费|赠送|升级|购买/.test(raw)) {
                highlightText = raw;
            } else {
                actionText = '开通了';
                highlightText = raw;
            }
        }

        return {
            guardLevel: resolvedName ? levelNum : 0,
            guardName,
            badgeLabel,
            num,
            monthsSuffix,
            actionText,
            highlightText,
            summaryText: actionText ? actionText + highlightText : highlightText,
        };
    }

    function positiveInt(v) {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }

    function positiveNum(v) {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? n : 0;
    }

    function formatGift(item) {
        const obj = item && typeof item === 'object' ? item : {};
        const rawBatch =
            (typeof obj.batch_combo_id === 'string' && obj.batch_combo_id.trim()) ||
            (typeof obj.combo_id === 'string' && obj.combo_id.trim()) ||
            '';
        const batchComboId = rawBatch && rawBatch !== '0' ? rawBatch : '';

        const uidNum = positiveInt(obj.uid);
        const rawUname = String(obj.uname || obj.username || '').trim();
        const userKey = uidNum > 0 ? 'uid:' + uidNum : 'uname:' + (rawUname || 'viewer');

        const explicitName = obj.gift_name || obj.giftName;
        let giftName;
        if (typeof explicitName === 'string' && explicitName.trim()) {
            giftName = explicitName.trim();
        } else {
            const rawContent = String(obj.content || '').trim();
            giftName = rawContent
                ? rawContent.replace(/\s*[x×]\s*\d+\s*$/i, '').trim() || rawContent
                : '礼物';
        }

        const rawGiftId =
            obj.gift_id !== undefined && obj.gift_id !== null
                ? String(obj.gift_id).trim()
                : obj.giftId !== undefined && obj.giftId !== null
                  ? String(obj.giftId).trim()
                  : '';
        const giftId = rawGiftId && rawGiftId !== '0' ? rawGiftId : '';
        const giftKey = giftId ? 'gid:' + giftId : 'gname:' + giftName;

        const rawCoin = typeof obj.coin_type === 'string' ? obj.coin_type.trim().toLowerCase() : '';
        const num = positiveInt(
            obj.num !== undefined ? obj.num : obj.gift_num !== undefined ? obj.gift_num : obj.count
        );
        const comboNum = positiveInt(obj.combo_num);
        const totalCoin = positiveNum(obj.total_coin);
        const comboTotalCoin = positiveNum(obj.combo_total_coin);
        const unitPrice = positiveNum(obj.unit_price);
        const priceSeeds = positiveNum(obj.price);
        const rawStaySec = positiveNum(obj.combo_stay_time);
        const comboStayTimeMs = rawStaySec > 0 ? Math.round(rawStaySec * 1000) : 0;

        let coinType;
        if (rawCoin === 'silver' || rawCoin === 'free') {
            coinType = 'silver';
        } else if (rawCoin === 'gold' || rawCoin === 'paid') {
            coinType = 'gold';
        } else {
            coinType =
                comboTotalCoin > 0 || totalCoin > 0 || priceSeeds > 0 || unitPrice > 0
                    ? 'gold'
                    : 'silver';
        }

        const mergeKey = batchComboId
            ? 'batch:' + batchComboId
            : 'combo:' + userKey + '|' + giftKey + '|' + coinType;

        return {
            giftName,
            giftId,
            batchComboId,
            coinType,
            isPaid: coinType === 'gold',
            num,
            comboNum,
            totalCoin,
            comboTotalCoin,
            unitPrice,
            priceSeeds,
            comboStayTimeMs,
            mergeKey,
        };
    }

    function createGiftComboTracker(options) {
        const opts = options || {};
        const rawWin = opts.windowMs === undefined ? 4000 : Number(opts.windowMs);
        const windowMs = Number.isFinite(rawWin) && rawWin > 0 ? rawWin : 4000;
        const useServerComboStayTime = Boolean(opts.useServerComboStayTime);
        const canMerge = typeof opts.canMerge === 'function' ? opts.canMerge : null;
        const onCreate = typeof opts.onCreate === 'function' ? opts.onCreate : null;
        const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : null;
        const onExpire = typeof opts.onExpire === 'function' ? opts.onExpire : null;
        const active = new Map();

        function resolveEntryWindowMs(meta) {
            return useServerComboStayTime && meta && meta.comboStayTimeMs > 0
                ? meta.comboStayTimeMs
                : windowMs;
        }

        function computeDelta(entry, meta) {
            let deltaCount;
            if (meta.comboNum > 0) {
                deltaCount = !entry
                    ? Math.max(meta.comboNum, meta.num || 0)
                    : meta.comboNum > entry.lastComboNum
                      ? meta.comboNum - entry.lastComboNum
                      : meta.num || meta.comboNum;
            } else {
                deltaCount = meta.num || 1;
            }

            let deltaPriceSeeds = 0;
            if (meta.coinType === 'gold') {
                const fallbackPrice =
                    meta.totalCoin > 0
                        ? meta.totalCoin
                        : meta.unitPrice > 0
                          ? meta.unitPrice * deltaCount
                          : meta.priceSeeds;
                if (meta.comboTotalCoin > 0) {
                    deltaPriceSeeds = !entry
                        ? meta.comboTotalCoin
                        : meta.comboTotalCoin > entry.lastComboTotalCoin
                          ? meta.comboTotalCoin - entry.lastComboTotalCoin
                          : fallbackPrice;
                } else {
                    deltaPriceSeeds = fallbackPrice;
                }
            }

            return { deltaCount, deltaPriceSeeds, meta };
        }

        function expireEntry(entry, notify) {
            if (!entry) return;
            if (entry._timerId !== null) {
                clearTimeout(entry._timerId);
                entry._timerId = null;
            }
            if (active.get(entry.key) === entry) {
                active.delete(entry.key);
                if (notify !== false && onExpire) onExpire(entry);
            }
        }

        function scheduleExpiry(entry, eventTimeMs, isSnapshot) {
            if (entry._timerId !== null) {
                clearTimeout(entry._timerId);
                entry._timerId = null;
            }
            const entryWindowMs = entry._windowMs > 0 ? entry._windowMs : windowMs;
            let delayMs = entryWindowMs;
            if (isSnapshot) {
                delayMs = Math.min(entryWindowMs, entryWindowMs - (Date.now() - eventTimeMs));
                if (!Number.isFinite(delayMs) || delayMs <= 0) return;
            }
            entry._timerId = setTimeout(() => {
                entry._timerId = null;
                expireEntry(entry, true);
            }, delayMs);
        }

        return {
            push(item, pushOptions) {
                if (!item || typeof item !== 'object') return null;
                const callOpts = pushOptions || {};
                const isSnapshot = Boolean(callOpts.isSnapshot);
                const meta = formatGift(item);
                const entryWindowMs = resolveEntryWindowMs(meta);
                const rawTs = Number(item.timestamp);
                const eventTimeMs = Number.isFinite(rawTs) && rawTs > 0 ? rawTs : Date.now();

                let existing = active.get(meta.mergeKey);
                if (existing) {
                    const activeWindowMs = existing._windowMs > 0 ? existing._windowMs : entryWindowMs;
                    const staleSnapshot = isSnapshot && eventTimeMs - existing.lastEventTimeMs > activeWindowMs;
                    const blockedByCaller = canMerge ? !canMerge(existing, item, callOpts) : false;
                    if (staleSnapshot || blockedByCaller) {
                        expireEntry(existing, true);
                        existing = null;
                    }
                }

                if (existing) {
                    if (item.id !== undefined && item.id !== null) {
                        if (existing._seenIds.has(item.id)) return existing;
                        if (existing._seenIds.size > 2000) existing._seenIds.clear();
                        existing._seenIds.add(item.id);
                    }
                    const delta = computeDelta(existing, meta);
                    existing.totalCount += delta.deltaCount;
                    existing.totalPriceSeeds += delta.deltaPriceSeeds;
                    existing.lastEventTimeMs = eventTimeMs;
                    existing._windowMs = entryWindowMs;
                    if (meta.comboNum > 0) existing.lastComboNum = meta.comboNum;
                    if (meta.comboTotalCoin > 0) existing.lastComboTotalCoin = meta.comboTotalCoin;
                    if (onUpdate) onUpdate(existing, delta, item, callOpts);
                    if (active.get(existing.key) === existing) {
                        scheduleExpiry(existing, eventTimeMs, isSnapshot);
                    }
                    return existing;
                }

                const initial = computeDelta(null, meta);
                const seenIds = new Set();
                if (item.id !== undefined && item.id !== null) seenIds.add(item.id);

                const entry = {
                    key: meta.mergeKey,
                    giftName: meta.giftName,
                    giftId: meta.giftId,
                    coinType: meta.coinType,
                    totalCount: initial.deltaCount,
                    totalPriceSeeds: initial.deltaPriceSeeds,
                    lastComboNum: meta.comboNum,
                    lastComboTotalCoin: meta.comboTotalCoin,
                    lastEventTimeMs: eventTimeMs,
                    data: null,
                    _seenIds: seenIds,
                    _windowMs: entryWindowMs,
                    _timerId: null,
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
            pruneExpiredSnapshots() {
                Array.from(active.values()).forEach((entry) => {
                    if (entry._timerId === null) expireEntry(entry, true);
                });
            },
            clear() {
                Array.from(active.values()).forEach((entry) => {
                    if (entry._timerId !== null) {
                        clearTimeout(entry._timerId);
                        entry._timerId = null;
                    }
                });
                active.clear();
            },
            size() {
                return active.size;
            },
        };
    }

    function createAutoScroll(containerEl, options) {
        const opts = options || {};
        const rawThreshold = opts.thresholdPx === undefined ? 24 : Number(opts.thresholdPx);
        const thresholdPx = Number.isFinite(rawThreshold) && rawThreshold >= 0 ? rawThreshold : 24;
        const bindWindowResize = opts.bindWindowResize !== false;
        const onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : null;

        let following = true;
        let pendingRaf = null;
        let unlockRaf = null;
        let programmaticLock = false;
        let smoothScrolling = false;

        function setFollowing(next) {
            const normalized = Boolean(next);
            if (following === normalized) return;
            following = normalized;
            if (onStateChange) onStateChange(following);
        }

        function isNearBottom() {
            if (!containerEl) return true;
            const maxScrollTop = containerEl.scrollHeight - containerEl.clientHeight;
            return maxScrollTop <= 0 || maxScrollTop - containerEl.scrollTop <= thresholdPx;
        }

        function cancelPending() {
            if (pendingRaf !== null) {
                cancelAnimationFrame(pendingRaf);
                pendingRaf = null;
            }
            if (unlockRaf !== null) {
                cancelAnimationFrame(unlockRaf);
                unlockRaf = null;
            }
            programmaticLock = false;
        }

        function schedule(forceOptions) {
            if (!containerEl) return;
            const forceOpts = typeof forceOptions === 'boolean' ? { force: forceOptions } : forceOptions || {};
            if (forceOpts.force) setFollowing(true);
            if (!following) return;

            if (forceOpts.smooth && typeof containerEl.scrollTo === 'function') {
                cancelPending();
                smoothScrolling = true;
                containerEl.scrollTo({ top: containerEl.scrollHeight, behavior: 'smooth' });
                return;
            }

            if (pendingRaf !== null) return;
            pendingRaf = requestAnimationFrame(() => {
                pendingRaf = null;
                if (!containerEl || !following) return;
                smoothScrolling = false;
                programmaticLock = true;
                containerEl.scrollTop = containerEl.scrollHeight;
                if (unlockRaf !== null) cancelAnimationFrame(unlockRaf);
                unlockRaf = requestAnimationFrame(() => {
                    unlockRaf = null;
                    programmaticLock = false;
                });
            });
        }

        function onWheel(e) {
            if (e && e.deltaY < 0) {
                smoothScrolling = false;
                cancelPending();
                setFollowing(false);
            } else if (e && e.deltaY > 0 && isNearBottom()) {
                smoothScrolling = false;
                setFollowing(true);
            }
        }

        function onTouchStart() {
            smoothScrolling = false;
            if (pendingRaf !== null) cancelPending();
        }

        function onScroll() {
            if (programmaticLock || pendingRaf !== null) return;
            if (smoothScrolling) {
                if (isNearBottom()) {
                    smoothScrolling = false;
                    setFollowing(true);
                }
                return;
            }
            setFollowing(isNearBottom());
        }

        function onWindowResize() {
            if (following) schedule();
        }

        if (containerEl && typeof containerEl.addEventListener === 'function') {
            containerEl.addEventListener('wheel', onWheel, { passive: true });
            containerEl.addEventListener('touchstart', onTouchStart, { passive: true });
            containerEl.addEventListener('scroll', onScroll, { passive: true });
        }
        if (bindWindowResize && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('resize', onWindowResize);
        }

        return {
            schedule,
            isFollowing: () => following,
            isNearBottom,
            reset() {
                smoothScrolling = false;
                cancelPending();
                setFollowing(true);
            },
            destroy() {
                smoothScrolling = false;
                cancelPending();
                if (containerEl && typeof containerEl.removeEventListener === 'function') {
                    containerEl.removeEventListener('wheel', onWheel);
                    containerEl.removeEventListener('touchstart', onTouchStart);
                    containerEl.removeEventListener('scroll', onScroll);
                }
                if (bindWindowResize && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                    window.removeEventListener('resize', onWindowResize);
                }
            },
        };
    }

    function createTimerBag() {
        const ids = new Set();
        return {
            set(fn, delayMs) {
                if (typeof fn !== 'function') return null;
                const id = setTimeout(() => {
                    ids.delete(id);
                    fn();
                }, delayMs);
                ids.add(id);
                return id;
            },
            clear(id) {
                if (id === null || id === undefined) return;
                clearTimeout(id);
                ids.delete(id);
            },
            clearAll() {
                ids.forEach((id) => clearTimeout(id));
                ids.clear();
            },
            size: () => ids.size,
        };
    }

    function superChatDurationMs(item) {
        if (item && item.kind === 'guard') return 90000;
        const cny = Number((item && item.price) || 0) / 1000;
        if (cny >= 1000) return 300000;
        if (cny >= 500) return 180000;
        if (cny >= 100) return 120000;
        return 60000;
    }

    function remainingDurationMs(item, totalMs, options) {
        const total = Number(totalMs || 0);
        if (!Number.isFinite(total) || total <= 0) return 0;
        const opts = typeof options === 'number' ? { isSnapshot: true, minMs: options } : options || {};
        if (opts.isSnapshot === false) return total;
        const ts = Number(item && item.timestamp);
        if (!Number.isFinite(ts) || ts <= 0) return 0;
        const now = Number.isFinite(opts.now) ? Number(opts.now) : Date.now();
        const remaining = total - (now - ts);
        if (!Number.isFinite(remaining) || remaining <= 0) return 0;
        const minMs = Number(opts.minMs || 0);
        const clamped = Math.min(total, remaining);
        return minMs > 0 ? Math.max(minMs, clamped) : clamped;
    }

    function createAvatar(faceOrItem, className) {
        const rawUrl =
            typeof faceOrItem === 'string'
                ? faceOrItem
                : faceOrItem && typeof faceOrItem.face === 'string'
                  ? faceOrItem.face
                  : '';
        const avatar = document.createElement('img');
        avatar.className = className || 'dambo-avatar';
        avatar.src = normalizeUrl(rawUrl) || DEFAULT_AVATAR_SVG;
        avatar.loading = 'lazy';
        avatar.onerror = function () {
            if (avatar.src !== DEFAULT_AVATAR_SVG) avatar.src = DEFAULT_AVATAR_SVG;
        };
        return avatar;
    }

    function formatRoomBadge(roomState) {
        if (!roomState || !roomState.room_id) return 'Disconnected';
        const head = roomState.room_uname
            ? roomState.room_id + '(' + roomState.room_uname + ')'
            : String(roomState.room_id);
        const label = roomState.room_title ? head + ': ' + roomState.room_title : head;
        if (!roomState.connected) return label + ' · Disconnected';
        return roomState.is_live ? label : label + ' · Offline';
    }

    const EMOTS_SOURCE_CACHE = new Map();

    function getEmotsRegex(keys) {
        const sorted = keys.slice().sort((a, b) => b.length - a.length);
        const cacheKey = sorted.join('\u0000');
        let source = EMOTS_SOURCE_CACHE.get(cacheKey);
        if (!source) {
            source = sorted.map(escapeRegExp).join('|');
            if (EMOTS_SOURCE_CACHE.size >= 64) {
                const oldestKey = EMOTS_SOURCE_CACHE.keys().next().value;
                if (oldestKey !== undefined) EMOTS_SOURCE_CACHE.delete(oldestKey);
            }
            EMOTS_SOURCE_CACHE.set(cacheKey, source);
        }
        return new RegExp(source, 'g');
    }

    function renderContent(parentEl, item, options) {
        if (!parentEl || !item) return;
        const stickerClass = (options && options.stickerClass) || 'dambo-sticker';
        const emotClass = (options && options.emotClass) || 'dambo-emot';

        if (item.emoticon) {
            const sticker = document.createElement('img');
            sticker.className = stickerClass;
            sticker.src = normalizeUrl(item.emoticon);
            sticker.alt = item.content || 'Sticker';
            sticker.loading = 'lazy';
            sticker.onerror = () => sticker.replaceWith(document.createTextNode(item.content || ''));
            parentEl.appendChild(sticker);
            return;
        }

        const text = item.content || '';
        const emots = item.emots;
        const keys = emots && typeof emots === 'object' ? Object.keys(emots).filter((k) => Boolean(k && emots[k])) : [];
        if (keys.length === 0) {
            parentEl.appendChild(document.createTextNode(text));
            return;
        }

        const pattern = getEmotsRegex(keys);
        const frag = document.createDocumentFragment();
        let lastIdx = 0;
        let match;
        while ((match = pattern.exec(text)) !== null) {
            if (match.index > lastIdx) frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
            const token = match[0];
            const img = document.createElement('img');
            img.className = emotClass;
            img.src = normalizeUrl(emots[token]);
            img.alt = token;
            img.title = token;
            img.loading = 'lazy';
            img.onerror = () => img.replaceWith(document.createTextNode(token));
            frag.appendChild(img);
            lastIdx = pattern.lastIndex;
        }
        if (lastIdx < text.length) frag.appendChild(document.createTextNode(text.slice(lastIdx)));
        parentEl.appendChild(frag);
    }

    const INSTANCE_ID_STORAGE_KEY = 'dambo_instance_id_v1';
    let cachedInstanceId = '';
    let presenceWsActive = false;
    let presenceSocket = null;
    let presenceReconnectTimer = null;
    let presenceTimer = null;
    let presenceManuallyStopped = false;
    const activeSceneListeners = new Set();

    function isCanvasPreviewMode() {
        return getQueryBool('canvas_preview', false);
    }

    function notifyActiveSceneListeners(rawSceneId) {
        const nextId = Number(rawSceneId);
        if (!Number.isFinite(nextId) || nextId < 0) return;
        const normalized = Math.floor(nextId);
        activeSceneListeners.forEach((fn) => {
            try {
                fn(normalized);
            } catch (err) {
                console.error('[dambo-sdk] active_scene listener error:', err);
            }
        });
    }

    function getOrCreateInstanceId() {
        if (cachedInstanceId) return cachedInstanceId;
        try {
            if (typeof window !== 'undefined' && window.sessionStorage) {
                const existing = window.sessionStorage.getItem(INSTANCE_ID_STORAGE_KEY);
                if (existing && existing.trim()) return (cachedInstanceId = existing.trim());
            }
        } catch (_) {}
        let generated = '';
        try {
            if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
                generated = crypto.randomUUID();
            }
        } catch (_) {}
        if (!generated) {
            generated =
                'inst-' +
                Date.now().toString(36) +
                '-' +
                Math.random().toString(36).slice(2, 10) +
                Math.random().toString(36).slice(2, 10);
        }
        cachedInstanceId = generated;
        try {
            if (typeof window !== 'undefined' && window.sessionStorage) {
                window.sessionStorage.setItem(INSTANCE_ID_STORAGE_KEY, generated);
            }
        } catch (_) {}
        return cachedInstanceId;
    }

    function detectPresenceContext() {
        const ctx = parsePluginContext();
        const isCanvasPreview = getQueryBool('canvas_preview', false);
        const isDesktopOverlay = Boolean(typeof window !== 'undefined' && window.__DAMBO_OVERLAY_CTRL__);
        let isObs = Boolean(typeof window !== 'undefined' && window.obsstudio);
        if (!isObs && typeof window !== 'undefined') {
            try {
                if (window.parent && window.parent !== window && window.parent.obsstudio) isObs = true;
            } catch (_) {}
        }
        return {
            pluginName: ctx.pluginName,
            mode: ctx.mode,
            pageKind: ctx.mode === 'manage' ? 'manage' : 'display',
            sceneId: ctx.sceneId,
            sceneParam: ctx.sceneParam,
            instanceId: getOrCreateInstanceId(),
            isCanvasPreview,
            isDesktopOverlay,
            isObs,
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
        if (presenceTimer !== null) {
            clearTimeout(presenceTimer);
            presenceTimer = null;
        }
        if (presenceReconnectTimer !== null) {
            clearTimeout(presenceReconnectTimer);
            presenceReconnectTimer = null;
        }
        if (presenceSocket) {
            const s = presenceSocket;
            presenceSocket = null;
            try {
                s.onclose = s.onerror = s.onmessage = null;
                s.close(1000, 'stop');
            } catch (_) {}
        }
    }

    function openPresenceWebSocket(forceForSceneEvents) {
        if (
            typeof window === 'undefined' ||
            typeof WebSocket === 'undefined' ||
            !window.location ||
            !window.location.host ||
            presenceSocket
        ) {
            return;
        }
        const p = detectPresenceContext();
        if (p.isCanvasPreview) return;
        const needPresence = Boolean(p.pluginName && !p.isDesktopOverlay && !presenceWsActive);
        if (!needPresence && !forceForSceneEvents && activeSceneListeners.size === 0) return;

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const qs = new URLSearchParams();
        if (needPresence) applyPresenceParams(qs, p);
        else qs.set('desktop', '1');

        const wsUrl = protocol + '//' + window.location.host + '/ws/hb?' + qs.toString();
        presenceManuallyStopped = false;
        try {
            const ws = new WebSocket(wsUrl);
            presenceSocket = ws;
            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data || '{}');
                    if (
                        msg &&
                        (msg.type === 'active_scene' || msg.type === 'connected') &&
                        msg.active_scene !== undefined
                    ) {
                        notifyActiveSceneListeners(msg.active_scene);
                    }
                } catch (_) {}
            };
            ws.onerror = () => {
                try {
                    ws.close();
                } catch (_) {}
            };
            ws.onclose = () => {
                if (presenceSocket === ws) presenceSocket = null;
                if (presenceManuallyStopped || presenceReconnectTimer !== null) return;
                presenceReconnectTimer = setTimeout(() => {
                    presenceReconnectTimer = null;
                    openPresenceWebSocket(activeSceneListeners.size > 0);
                }, 1500);
            };
        } catch (_) {
            presenceSocket = null;
        }
    }

    function appendPresenceQueryToWsUrl(rawUrl) {
        const str = String(rawUrl || '');
        if (typeof window === 'undefined' || !window.location || !window.location.host) return str;
        try {
            const parsed = new URL(str, window.location.href);
            if (parsed.host !== window.location.host || (parsed.pathname !== '/ws' && parsed.pathname !== '/ws/ev')) {
                return str;
            }
            const p = detectPresenceContext();
            if (!p.pluginName || p.isCanvasPreview) return str;
            if (p.isDesktopOverlay) {
                parsed.searchParams.set('desktop', '1');
                return parsed.toString();
            }
            applyPresenceParams(parsed.searchParams, p);
            return parsed.toString();
        } catch (_) {
            return str;
        }
    }

    function scheduleFallbackPresenceStream() {
        if (
            typeof window === 'undefined' ||
            typeof WebSocket === 'undefined' ||
            presenceWsActive ||
            presenceSocket ||
            presenceTimer !== null
        ) {
            return;
        }
        presenceTimer = setTimeout(() => {
            presenceTimer = null;
            if (!presenceWsActive && !presenceSocket) openPresenceWebSocket(false);
        }, 250);
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', stopFallbackPresenceStream);
        window.addEventListener('beforeunload', stopFallbackPresenceStream);
        scheduleFallbackPresenceStream();
    }

    function resolveWsUrl(channel, customUrl) {
        if (customUrl) return String(customUrl);
        const path = channel === 'event' ? '/ws/ev' : '/ws';
        if (typeof window !== 'undefined' && window.location && window.location.host) {
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            return protocol + '//' + window.location.host + path;
        }
        return 'ws://localhost:3838' + path;
    }

    class DamboClient {
        constructor(options) {
            const opts = options || {};
            this._channel = opts.channel === 'event' ? 'event' : 'feed';
            this._url = resolveWsUrl(this._channel, opts.url);
            this._autoReconnect = opts.autoReconnect !== false;
            this._reconnectDelayMs = Math.max(200, Number(opts.reconnectDelayMs || 2000));
            this._maxReconnectDelayMs = Math.max(
                this._reconnectDelayMs,
                Number(opts.maxReconnectDelayMs || 10000)
            );
            const rawTimeout = opts.connectTimeoutMs === undefined ? 8000 : Number(opts.connectTimeoutMs);
            this._connectTimeoutMs =
                Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.max(500, rawTimeout) : 0;
            this._replaySnapshot = Boolean(opts.replaySnapshot);
            this._showLike = opts.showLike === undefined ? null : opts.showLike;

            this._listeners = new Map();
            this._ws = null;
            this._reconnectTimer = null;
            this._connectTimer = null;
            this._reconnectAttempt = 0;
            this._manualClosed = false;
            this._state = 'connecting';
            this._roomState = null;
            this._snapshot = null;
            this._roomInfo = null;

            if (typeof opts.onReset === 'function') this.on('reset', opts.onReset);
            this._hooksBound = false;
            this._bindLifecycleHooks();
        }

        _bindLifecycleHooks() {
            if (this._hooksBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
                return;
            }
            this._onWindowOnline = () => {
                if (!this._manualClosed && this._state === 'reconnecting') this.reconnect();
            };
            this._onWindowPageHide = () => {
                this._clearReconnectTimer();
                this._clearConnectTimer();
                const socket = this._ws;
                this._ws = null;
                if (socket) {
                    try {
                        socket.close(1000, 'pagehide');
                    } catch (_) {}
                }
            };
            window.addEventListener('online', this._onWindowOnline);
            window.addEventListener('pagehide', this._onWindowPageHide);
            this._hooksBound = true;
        }

        _unbindLifecycleHooks() {
            if (!this._hooksBound || typeof window === 'undefined' || typeof window.removeEventListener !== 'function') {
                return;
            }
            if (this._onWindowOnline) window.removeEventListener('online', this._onWindowOnline);
            if (this._onWindowPageHide) window.removeEventListener('pagehide', this._onWindowPageHide);
            this._hooksBound = false;
        }

        on(eventName, handler) {
            if (!eventName || typeof handler !== 'function') return () => {};
            let list = this._listeners.get(eventName);
            if (!list) {
                list = [];
                this._listeners.set(eventName, list);
            }
            list.push(handler);
            return () => this.off(eventName, handler);
        }

        once(eventName, handler) {
            if (!eventName || typeof handler !== 'function') return () => {};
            const wrapper = (...args) => {
                this.off(eventName, wrapper);
                handler(...args);
            };
            return this.on(eventName, wrapper);
        }

        off(eventName, handler) {
            if (!eventName) return;
            if (!handler) {
                this._listeners.delete(eventName);
                return;
            }
            const list = this._listeners.get(eventName);
            if (!list) return;
            const next = list.filter((fn) => fn !== handler);
            if (next.length === 0) this._listeners.delete(eventName);
            else this._listeners.set(eventName, next);
        }

        disconnect() {
            this._manualClosed = true;
            this._clearReconnectTimer();
            this._clearConnectTimer();
            this._unbindLifecycleHooks();
            const socket = this._ws;
            this._ws = null;
            this._setState('closed');
            if (socket) {
                try {
                    socket.close(1000, 'client disconnect');
                } catch (_) {}
            }
        }

        close() {
            this.disconnect();
        }

        reconnect() {
            this._manualClosed = false;
            this._bindLifecycleHooks();
            this._clearReconnectTimer();
            this._clearConnectTimer();
            this._reconnectAttempt = 0;
            const old = this._ws;
            this._ws = null;
            if (old) {
                try {
                    old.close(1000, 'client reconnect');
                } catch (_) {}
            }
            this._openSocket();
        }

        getState() { return this._state; }
        getRoomState() { return this._roomState; }
        getSnapshot() { return this._snapshot; }
        getRoomInfo() { return this._roomInfo; }
        getUrl() { return this._url; }

        _clearReconnectTimer() {
            if (this._reconnectTimer !== null) {
                clearTimeout(this._reconnectTimer);
                this._reconnectTimer = null;
            }
        }

        _clearConnectTimer() {
            if (this._connectTimer !== null) {
                clearTimeout(this._connectTimer);
                this._connectTimer = null;
            }
        }

        _setState(nextState) {
            if (this._state === nextState) return;
            this._state = nextState;
            this._emit('state', nextState);
        }

        _emit(eventName, ...args) {
            const list = this._listeners.get(eventName);
            if (!list || list.length === 0) return;
            const snapshot = list.slice();
            for (let i = 0; i < snapshot.length; i++) {
                try {
                    snapshot[i].apply(null, args);
                } catch (err) {
                    console.error('[dambo-sdk] listener error on "' + eventName + '":', err);
                }
            }
        }

        _dispatchEventItem(item, meta) {
            if (!item || !item.kind) return;
            if (this._showLike === false && item.kind === 'like') return;
            this._emit('event', item, meta);
            this._emit(item.kind, item, meta);
            if (item.kind === 'super_chat') this._emit('superchat', item, meta);
        }

        _handleMessage(msg) {
            if (!msg || typeof msg !== 'object') return;
            this._emit('*', msg);

            if (this._channel === 'feed') {
                if (msg.type === 'Snapshot' && msg.data) {
                    const data = msg.data;
                    this._snapshot = data;
                    this._roomState = {
                        room_id: data.room_id,
                        room_uname: data.room_uname,
                        room_title: data.room_title || '',
                        is_live: Boolean(data.is_live),
                        connected: Boolean(data.connected),
                        live_start_time: data.live_start_time || null,
                    };
                    this._emit('reset', data);
                    this._emit('snapshot', data);
                    this._emit('room_state', this._roomState);
                    if (this._replaySnapshot && Array.isArray(data.items)) {
                        const meta = { isSnapshot: true };
                        for (let i = 0; i < data.items.length; i++) {
                            this._dispatchEventItem(data.items[i], meta);
                        }
                    }
                } else if (msg.type === 'Event' && msg.data) {
                    this._dispatchEventItem(msg.data, { isSnapshot: false });
                } else if (msg.type === 'RoomState' && msg.data) {
                    this._roomState = msg.data;
                    this._emit('room_state', this._roomState);
                }
                return;
            }

            if (msg.type === 'RoomInfo' && msg.data) {
                this._roomInfo = msg.data;
                this._emit('room_info', this._roomInfo);
            } else if (msg.type === 'EventBatch' && msg.data) {
                const batch = msg.data;
                this._emit('batch', batch);
                if (Array.isArray(batch.events)) {
                    const meta = { isSnapshot: false, batch };
                    for (let i = 0; i < batch.events.length; i++) {
                        const item = batch.events[i];
                        if (!item || (this._showLike === false && item.kind === 'like')) continue;
                        this._emit('batch_item', item, batch);
                        this._dispatchEventItem(item, meta);
                    }
                }
            }
        }

        _openSocket() {
            this._clearReconnectTimer();
            this._clearConnectTimer();
            if (this._manualClosed) return;

            this._setState(this._reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

            const socketUrl = appendPresenceQueryToWsUrl(this._url);
            if (socketUrl !== this._url) {
                presenceWsActive = true;
                stopFallbackPresenceStream();
            }
            const socket = new WebSocket(socketUrl);
            this._ws = socket;

            if (this._connectTimeoutMs > 0) {
                this._connectTimer = setTimeout(() => {
                    this._connectTimer = null;
                    if (socket !== this._ws || this._manualClosed) return;
                    if (this._state === 'connecting' || this._state === 'reconnecting') {
                        try {
                            socket.close();
                        } catch (_) {}
                    }
                }, this._connectTimeoutMs);
            }

            socket.onopen = () => {
                if (socket !== this._ws || this._manualClosed) return;
                this._clearConnectTimer();
                this._reconnectAttempt = 0;
                this._setState('open');
                this._emit('open');
            };

            socket.onmessage = (ev) => {
                if (socket !== this._ws || this._manualClosed) return;
                try {
                    this._handleMessage(JSON.parse(ev.data));
                } catch (err) {
                    console.error('[dambo-sdk] failed to parse WebSocket payload:', err);
                    this._emit('error', err);
                }
            };

            socket.onerror = (ev) => {
                if (socket !== this._ws || this._manualClosed) return;
                this._emit('error', ev);
                try {
                    socket.close();
                } catch (_) {}
            };

            socket.onclose = (ev) => {
                if (socket !== this._ws) return;
                this._clearConnectTimer();
                this._ws = null;
                this._emit('close', ev);
                if (this._manualClosed || !this._autoReconnect) {
                    this._setState('closed');
                    return;
                }
                this._reconnectAttempt += 1;
                const baseDelay = Math.min(
                    this._maxReconnectDelayMs,
                    this._reconnectDelayMs * Math.pow(2, this._reconnectAttempt - 1)
                );
                const jitter = baseDelay * 0.15 * (Math.random() * 2 - 1);
                const delayMs = Math.max(
                    200,
                    Math.min(this._maxReconnectDelayMs, Math.round(baseDelay + jitter))
                );
                this._setState('reconnecting');
                this._emit('reconnect', { attempt: this._reconnectAttempt, delayMs });
                this._reconnectTimer = setTimeout(() => {
                    this._reconnectTimer = null;
                    this._openSocket();
                }, delayMs);
            };
        }
    }

    function connect(options) {
        const client = new DamboClient(options);
        client._openSocket();
        return client;
    }

    // =========================================================================
    // Layer 2 平台 SDK（基于 Layer 1 /api/v1/* REST + 懒连接单一 SSE）
    // =========================================================================

    class DamboError extends Error {
        constructor(message, opts) {
            super(message || 'Dambo API error');
            this.name = 'DamboError';
            this.code = (opts && opts.code) || 'INTERNAL_ERROR';
            this.status = opts && typeof opts.status === 'number' ? opts.status : 0;
            this.details = opts ? opts.details : undefined;
        }
    }

    function rejectError(message, code, status) {
        return Promise.reject(new DamboError(message, { code, status }));
    }

    function decodePluginSegment(raw) {
        if (!raw) return '';
        let decoded = raw;
        try {
            decoded = decodeURIComponent(raw);
        } catch (_) {}
        const lower = decoded.toLowerCase();
        return lower === 'sdk' || lower === 'api' || lower === 'ws' || lower === 'admin' ? '' : decoded;
    }

    const SCENE_CONFIG_WATCH_TOPIC = 'dambo-scene-cfg';
    const ACTIVE_SCENE_WATCH_TOPIC = 'dambo-active-scene';
    const LOCALE_WATCH_TOPIC = 'dambo-locale';
    const resolvedSceneMap = Object.create(null);

    function cacheSceneSlug(sc) {
        if (sc && sc.id > 0 && typeof sc.slug === 'string' && sc.slug.trim()) {
            resolvedSceneMap[sc.slug.trim().toLowerCase()] = Number(sc.id);
        }
    }

    function normalizeSceneRefParam(raw) {
        if (raw === undefined || raw === null) return '';
        if (typeof raw === 'object') {
            if (typeof raw.url_key === 'string' && raw.url_key.trim()) return normalizeSceneRefParam(raw.url_key);
            if (typeof raw.slug === 'string' && raw.slug.trim()) return normalizeSceneRefParam(raw.slug);
            if (raw.id !== undefined && raw.id !== null) return normalizeSceneRefParam(raw.id);
            return '';
        }
        const trimmed = String(raw).trim();
        if (!trimmed || trimmed === '0' || trimmed.toLowerCase() === 'general') return '';
        if (/^\d+$/.test(trimmed)) {
            const n = Number(trimmed);
            return Number.isSafeInteger(n) && n > 0 && n <= 4294967295 ? String(n) : '';
        }
        return trimmed;
    }

    function parseSceneParamFromSearch(search) {
        try {
            return normalizeSceneRefParam(new URLSearchParams(search || '').get('scene'));
        } catch (_) {
            return '';
        }
    }

    function resolveNumericSceneIdFromParam(sceneParam) {
        if (!sceneParam) return 0;
        if (/^\d+$/.test(sceneParam)) {
            const n = Number(sceneParam);
            return Number.isSafeInteger(n) && n > 0 && n <= 4294967295 ? n : 0;
        }
        const cached = resolvedSceneMap[sceneParam.toLowerCase()];
        return typeof cached === 'number' && cached > 0 ? cached : 0;
    }

    function parsePluginContext() {
        if (typeof window === 'undefined' || !window.location || !window.location.pathname) {
            return { pluginName: '', mode: 'view', sceneId: 0, sceneParam: '' };
        }
        const sceneParam = parseSceneParamFromSearch(window.location.search || '');
        const sceneId = resolveNumericSceneIdFromParam(sceneParam);
        const segments = window.location.pathname.split('/').filter(Boolean);
        const first = segments.length ? decodePluginSegment(segments[0]) : '';
        if (!first) return { pluginName: '', mode: 'view', sceneId, sceneParam };
        const mode = segments.length >= 2 && segments[1] === 'm' ? 'manage' : 'view';
        return { pluginName: first, mode, sceneId, sceneParam };
    }

    let metaCache = null;
    let metaCacheScene = null;
    let metaInflight = null;

    const globalScope =
        typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null;
    const pekvWebLib =
        (globalScope && globalScope.PekvWeb) ||
        (typeof module === 'object' && typeof require === 'function' ? require('pekv-web') : null);

    const platform = pekvWebLib
        ? pekvWebLib.createPlatformClient({
              baseUrl: '/api/v1',
              caller: () => parsePluginContext().pluginName,
              callerHeader: 'X-Dambo-Plugin',
              sseCallerParam: 'plugin',
              sseMode: () => parsePluginContext().mode,
              baseReconnectDelayMs: 1000,
              maxReconnectDelayMs: 15000,
              withCredentials: false,
              errorFactory: (status, code, message, details) =>
                  new DamboError(message || 'HTTP ' + status, {
                      code: code || 'HTTP_ERROR',
                      status,
                      details,
                  }),
          })
        : null;

    if (platform) {
        platform.onEvent('data.changed', (data) => {
            const selfDom = platform.resolveOwnerDomain('@self');
            if (
                data &&
                selfDom &&
                data.owner === selfDom &&
                data.store === 'persist' &&
                data.namespace === 'config'
            ) {
                metaCache = null;
            }
        });
    }

    function requirePlatform() {
        return platform
            ? null
            : rejectError('PekvWeb SDK unavailable in this environment', 'UNSUPPORTED_ENVIRONMENT', 0);
    }

    function requirePlatformSync() {
        if (!platform) {
            throw new DamboError('PekvWeb SDK unavailable in this environment', {
                code: 'UNSUPPORTED_ENVIRONMENT',
                status: 0,
            });
        }
        return platform;
    }

    function apiFetch(method, path, body, opts) {
        const missing = requirePlatform();
        if (missing) return missing;
        const rel = String(path).replace(/^\/api\/v1/, '');
        const extra = opts && opts.skipPluginHeader ? { __skipCaller: true } : undefined;
        return platform.request(method, rel, body, extra);
    }

    function createStoreHandle(storeName, ownerTarget) {
        const target = String(ownerTarget || '@self');
        const storeKey = storeName === 'memory' ? 'memory' : 'persist';
        const getProxy = () =>
            !platform ? null : target === '@self' ? platform[storeKey] : platform.store(target)[storeKey];
        const maybeClearMeta = (ns, res) => {
            if (storeKey === 'persist' && ns === 'config' && target === '@self') metaCache = null;
            return res;
        };

        return {
            namespaces() {
                const p = getProxy();
                return p ? p.namespaces() : requirePlatform();
            },
            get(ns, key) {
                const p = getProxy();
                return p ? p.getEntry(ns, key).then((e) => (e ? e.value : undefined)) : requirePlatform();
            },
            getEntry(ns, key) {
                const p = getProxy();
                return p ? p.getEntry(ns, key) : requirePlatform();
            },
            set(ns, key, value, schema) {
                const p = getProxy();
                return p ? p.set(ns, key, value, schema).then((r) => maybeClearMeta(ns, r)) : requirePlatform();
            },
            delete(ns, key) {
                const p = getProxy();
                return p ? p.delete(ns, key).then((r) => maybeClearMeta(ns, r)) : requirePlatform();
            },
            list(ns, opts) {
                const p = getProxy();
                return p ? p.list(ns, opts) : requirePlatform();
            },
            mset(ns, map) {
                const p = getProxy();
                return p ? p.mset(ns, map).then((r) => maybeClearMeta(ns, r)) : requirePlatform();
            },
            clearNamespace(ns) {
                const p = getProxy();
                return p ? p.clear(ns).then((r) => maybeClearMeta(ns, r)) : requirePlatform();
            },
            watch(ns, cb, opts) {
                if (typeof cb !== 'function') throw new TypeError('Dambo watch callback must be a function');
                if (isCanvasPreviewMode()) return () => {};
                requirePlatformSync();
                const p = getProxy();
                const prefix = opts && typeof opts.prefix === 'string' && opts.prefix.length > 0 ? opts.prefix : undefined;
                return p.watch(ns, cb, prefix ? { prefix } : undefined);
            },
        };
    }

    const pluginApi = {
        get name() { return parsePluginContext().pluginName; },
        get mode() { return parsePluginContext().mode; },
        get scene() { return parsePluginContext().sceneId; },
        meta(opts) {
            const sKey = parsePluginContext().sceneParam || '';
            if (!(opts && opts.force)) {
                if (metaCache !== null && metaCacheScene === sKey) return Promise.resolve(metaCache);
                if (metaInflight !== null && metaCacheScene === sKey) return metaInflight;
            }
            metaCacheScene = sKey;
            const query = sKey ? '?scene=' + encodeURIComponent(sKey) : '';
            const p = apiFetch('GET', '/api/v1/plugins/' + encodeURIComponent('@self') + query).then(
                (meta) => {
                    if (meta && typeof meta.scene === 'number' && meta.scene > 0) {
                        if (sKey && !/^\d+$/.test(sKey)) resolvedSceneMap[sKey.toLowerCase()] = meta.scene;
                        if (typeof meta.scene_slug === 'string' && meta.scene_slug.trim()) {
                            resolvedSceneMap[meta.scene_slug.trim().toLowerCase()] = meta.scene;
                        }
                    }
                    metaCache = meta;
                    metaCacheScene = sKey;
                    metaInflight = null;
                    return meta;
                },
                (err) => {
                    metaInflight = null;
                    throw err;
                }
            );
            metaInflight = p;
            return p;
        },
        unlockManage(token) {
            return apiFetch(
                'POST',
                '/api/v1/auth/manage',
                { token: token == null ? '' : String(token) },
                { skipPluginHeader: true }
            );
        },
        contract: function () {
            return apiFetch('GET', '/api/v1/plugins/' + encodeURIComponent('@self') + '/contract');
        },
    };

    const sceneApi = {
        get id() { return parsePluginContext().sceneId; },
        get key() { return parsePluginContext().sceneParam; },
        get isGeneral() { return !parsePluginContext().sceneParam; },
        list() {
            return apiFetch('GET', '/api/v1/scenes', undefined, { skipPluginHeader: true }).then((data) => {
                if (data && Array.isArray(data.scenes)) data.scenes.forEach(cacheSceneSlug);
                return data;
            });
        },
        active() {
            return apiFetch('GET', '/api/v1/scenes', undefined, { skipPluginHeader: true }).then((d) =>
                Number((d && d.active_scene) || 0)
            );
        },
        activePlugins(sceneRef) {
            let path = '/api/v1/active-plugins';
            if (sceneRef !== undefined && sceneRef !== null) {
                const raw = typeof sceneRef === 'object' ? normalizeSceneRefParam(sceneRef) : String(sceneRef).trim();
                if (raw !== '') path += '?scene=' + encodeURIComponent(raw);
            }
            return apiFetch('GET', path, undefined, { skipPluginHeader: true });
        },
        create(payload) {
            const body = payload && typeof payload === 'object' ? payload : {};
            return apiFetch('POST', '/api/v1/scenes', body, { skipPluginHeader: true }).then((data) => {
                cacheSceneSlug(data && data.scene);
                return data;
            });
        },
        update(sceneRef, payload) {
            const ref = normalizeSceneRefParam(sceneRef);
            if (!ref) return rejectError('Invalid scene reference', 'INVALID_ARGUMENT', 400);
            const body = payload && typeof payload === 'object' ? payload : {};
            return apiFetch('PUT', '/api/v1/scenes/' + encodeURIComponent(ref), body, {
                skipPluginHeader: true,
            }).then((data) => {
                cacheSceneSlug(data && data.scene);
                return data;
            });
        },
        remove(sceneRef) {
            const ref = normalizeSceneRefParam(sceneRef);
            if (!ref) return rejectError('Invalid scene reference', 'INVALID_ARGUMENT', 400);
            return apiFetch('DELETE', '/api/v1/scenes/' + encodeURIComponent(ref), undefined, {
                skipPluginHeader: true,
            });
        },
        onActiveChange(cb) {
            if (typeof cb !== 'function') throw new TypeError('Dambo.scene.onActiveChange callback must be a function');
            if (isCanvasPreviewMode()) return () => {};
            let closed = false;
            let lastDelivered = null;
            const deliver = (rawId) => {
                if (closed) return;
                const nextId = Number(rawId);
                if (!Number.isFinite(nextId) || nextId < 0) return;
                const normalized = Math.floor(nextId);
                if (lastDelivered === normalized) return;
                lastDelivered = normalized;
                cb(normalized);
            };

            activeSceneListeners.add(deliver);
            openPresenceWebSocket(true);

            let offTopic = null;
            if (platform && parsePluginContext().pluginName) {
                try {
                    offTopic = platform.subscribeTopic('@self', ACTIVE_SCENE_WATCH_TOPIC, (payload) => {
                        if (payload && payload.active_scene !== undefined) deliver(payload.active_scene);
                    });
                } catch (_) {
                    offTopic = null;
                }
            }

            const onDomEvent = (ev) => {
                if (ev && ev.detail && ev.detail.active_scene !== undefined) deliver(ev.detail.active_scene);
            };
            if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('dambo-active-scene', onDomEvent);
            }

            return () => {
                if (closed) return;
                closed = true;
                activeSceneListeners.delete(deliver);
                if (typeof offTopic === 'function') {
                    try {
                        offTopic();
                    } catch (_) {}
                }
                if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                    window.removeEventListener('dambo-active-scene', onDomEvent);
                }
            };
        },
        appendToUrl(urlStr, overrideSceneRef) {
            const ref =
                overrideSceneRef !== undefined && overrideSceneRef !== null
                    ? normalizeSceneRefParam(overrideSceneRef)
                    : parsePluginContext().sceneParam;
            const str = String(urlStr || '');
            if (!ref) return str;
            const hashIdx = str.indexOf('#');
            const base = hashIdx === -1 ? str : str.slice(0, hashIdx);
            const hash = hashIdx === -1 ? '' : str.slice(hashIdx);
            return base + (base.indexOf('?') === -1 ? '?' : '&') + 'scene=' + encodeURIComponent(ref) + hash;
        },
    };

    const pluginsApi = {
        list() {
            return apiFetch('GET', '/api/v1/plugins').then((d) => (d && Array.isArray(d.plugins) ? d.plugins : []));
        },
        get(target) {
            return apiFetch('GET', '/api/v1/plugins/' + encodeURIComponent(String(target)));
        },
        contract: function (target) {
            return apiFetch('GET', '/api/v1/plugins/' + encodeURIComponent(String(target || '@self')) + '/contract');
        },
    };

    const storageSelf = createStoreHandle('persist', '@self');
    const memorySelf = createStoreHandle('memory', '@self');
    const storageApi = Object.assign({}, storageSelf, { of: (target) => createStoreHandle('persist', target) });
    const memoryApi = Object.assign({}, memorySelf, { of: (target) => createStoreHandle('memory', target) });

    function unwrapConfigValues(cfg, key) {
        const map = cfg || {};
        if (key !== undefined && key !== null) {
            const k = String(key);
            return Object.prototype.hasOwnProperty.call(map, k) ? map[k].value : undefined;
        }
        const out = {};
        Object.keys(map).forEach((k) => {
            out[k] = map[k].value;
        });
        return out;
    }

    function notifyParentConfigSaved() {
        try {
            if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
                window.parent.postMessage(
                    { type: 'dambo:config-saved', plugin: parsePluginContext().pluginName || '' },
                    window.location.origin
                );
            }
        } catch (_) {}
    }

    function writeSceneConfig(ref, keyOrMap, val) {
        if (!ref) {
            const p = keyOrMap && typeof keyOrMap === 'object' && !Array.isArray(keyOrMap)
                ? storageSelf.mset('config', keyOrMap)
                : storageSelf.set('config', String(keyOrMap), val);
            return p.then((res) => { notifyParentConfigSaved(); return res; });
        }
        const qs = '?scene=' + encodeURIComponent(ref);
        const selfPath = '/api/v1/plugins/' + encodeURIComponent('@self') + '/config';
        if (keyOrMap && typeof keyOrMap === 'object' && !Array.isArray(keyOrMap)) {
            const entries = {};
            Object.keys(keyOrMap).forEach((k) => {
                entries[k] = { value: keyOrMap[k] };
            });
            return apiFetch('PUT', selfPath + qs, { entries }).then((res) => {
                metaCache = null;
                notifyParentConfigSaved();
                return res && res.entries ? res.entries : res;
            });
        }
        return apiFetch('PUT', selfPath + '/' + encodeURIComponent(String(keyOrMap)) + qs, { value: val }).then(
            (res) => {
                metaCache = null;
                notifyParentConfigSaved();
                return res && res.entry ? res.entry : res;
            }
        );
    }

    const configApi = {
        get(key) {
            return pluginApi.meta().then((meta) => unwrapConfigValues(meta && meta.config, key));
        },
        set(keyOrMap, val) {
            return writeSceneConfig(parsePluginContext().sceneParam, keyOrMap, val);
        },
        reset(key) {
            const ref = parsePluginContext().sceneParam;
            const hasKey = key !== undefined && key !== null;
            if (!ref) {
                const p = hasKey ? storageSelf.delete('config', String(key)) : storageSelf.clearNamespace('config');
                return p.then((res) => { notifyParentConfigSaved(); return res; });
            }
            const qs = '?scene=' + encodeURIComponent(ref);
            const selfPath = '/api/v1/plugins/' + encodeURIComponent('@self') + '/config';
            if (hasKey) {
                return apiFetch('DELETE', selfPath + '/' + encodeURIComponent(String(key)) + qs).then((res) => {
                    metaCache = null;
                    notifyParentConfigSaved();
                    return Boolean(res && res.deleted);
                });
            }
            return apiFetch('DELETE', selfPath + qs).then((res) => {
                metaCache = null;
                notifyParentConfigSaved();
                return Number((res && res.deleted) || 0);
            });
        },
        schema() {
            return pluginApi.meta().then((meta) => (meta && meta.config) || {});
        },
        getEntryForScene(sceneRef, key) {
            const ref = normalizeSceneRefParam(sceneRef);
            const qs = ref ? '?scene=' + encodeURIComponent(ref) : '';
            return apiFetch('GET', '/api/v1/plugins/' + encodeURIComponent('@self') + qs).then((meta) => {
                const cfg = (meta && meta.config) || {};
                if (key !== undefined && key !== null) {
                    const k = String(key);
                    return Object.prototype.hasOwnProperty.call(cfg, k) ? cfg[k] : null;
                }
                return cfg;
            });
        },
        getForScene(sceneRef, key) {
            return configApi.getEntryForScene(sceneRef, key).then((res) =>
                key !== undefined && key !== null ? (res ? res.value : undefined) : unwrapConfigValues(res)
            );
        },
        setForScene(sceneRef, keyOrMap, val) {
            return writeSceneConfig(normalizeSceneRefParam(sceneRef), keyOrMap, val);
        },
        watchAllScenes(cb, opts) {
            if (isCanvasPreviewMode()) return () => {};
            const offBase = storageSelf.watch(
                'config',
                (ev) => {
                    metaCache = null;
                    cb(Object.assign({ scene: 0, store: 'persist', namespace: 'config' }, ev || {}));
                },
                opts
            );
            const offScene = platform
                ? platform.subscribeTopic('@self', SCENE_CONFIG_WATCH_TOPIC, (payload) => {
                      metaCache = null;
                      cb(payload || { store: 'persist', namespace: 'config', scene: 0 });
                  })
                : null;
            return () => {
                if (typeof offBase === 'function') offBase();
                if (typeof offScene === 'function') offScene();
            };
        },
        watch(cb, opts) {
            if (isCanvasPreviewMode()) return () => {};
            const offBase = storageSelf.watch(
                'config',
                (ev) => {
                    metaCache = null;
                    cb(ev);
                },
                opts
            );
            const initialCtx = parsePluginContext();
            const offScene =
                initialCtx.sceneParam && platform
                    ? platform.subscribeTopic('@self', SCENE_CONFIG_WATCH_TOPIC, (payload) => {
                          const liveCtx = parsePluginContext();
                          const curParam = liveCtx.sceneParam;
                          const curId = liveCtx.sceneId;
                          const evScene = payload && payload.scene !== undefined ? Number(payload.scene) : curId;
                          const evSlug =
                              payload && typeof payload.scene_slug === 'string'
                                  ? payload.scene_slug.trim().toLowerCase()
                                  : '';
                          const slugMatches = Boolean(curParam && evSlug && curParam.toLowerCase() === evSlug);
                          if (evScene === 0 || (curId > 0 && evScene === curId) || slugMatches || curId === 0) {
                              metaCache = null;
                              cb(payload || { store: 'persist', namespace: 'config', scene: curId });
                          }
                      })
                    : null;
            return () => {
                if (typeof offBase === 'function') offBase();
                if (typeof offScene === 'function') offScene();
            };
        },
        followActive(onConfig, opts) {
            const cb = typeof onConfig === 'function' ? onConfig : () => {};
            const options = opts && typeof opts === 'object' ? opts : {};
            const normalize = typeof options.normalize === 'function' ? options.normalize : (x) => x || {};
            const onError = typeof options.onError === 'function' ? options.onError : () => {};
            const ctx = parsePluginContext();
            const rawScene = String(ctx.sceneParam || '').trim().toLowerCase();
            const isStaticLocked = Boolean(rawScene && rawScene !== '0' && rawScene !== 'active');
            let seq = 0;
            let activeSceneId = ctx.sceneId || 0;
            let disposed = false;

            function loadForTarget(targetSceneId) {
                const currentSeq = ++seq;
                const p = targetSceneId && targetSceneId > 0 ? configApi.getForScene(targetSceneId) : configApi.get();
                return Promise.resolve(p)
                    .then((cfg) => {
                        if (disposed || currentSeq !== seq) return;
                        cb(normalize(cfg), { sceneId: targetSceneId || 0, isStaticLocked });
                    })
                    .catch((err) => {
                        if (!disposed) onError(err);
                    });
            }

            const unsubs = [];
            if (isStaticLocked) {
                loadForTarget(ctx.sceneId || 0);
                unsubs.push(configApi.watch(() => loadForTarget(ctx.sceneId || 0)));
            } else {
                const parseSceneId = (info) => {
                    const id = typeof info === 'number' ? info : info && Number(info.scene_id || info.id || 0);
                    return Number.isFinite(id) && id > 0 ? id : 0;
                };
                Promise.resolve(sceneApi.active())
                    .then((info) => {
                        if (disposed) return;
                        activeSceneId = parseSceneId(info);
                        return loadForTarget(activeSceneId);
                    })
                    .catch(() => {
                        if (!disposed) loadForTarget(0);
                    });
                unsubs.push(
                    sceneApi.onActiveChange((info) => {
                        if (disposed) return;
                        activeSceneId = parseSceneId(info);
                        loadForTarget(activeSceneId);
                    })
                );
                unsubs.push(
                    configApi.watchAllScenes((ev) => {
                        if (disposed) return;
                        const evScene = ev && Number(ev.scene || 0);
                        if (!evScene || evScene === activeSceneId) loadForTarget(activeSceneId);
                    })
                );
            }

            return () => {
                disposed = true;
                unsubs.forEach((fn) => {
                    if (typeof fn === 'function') fn();
                });
            };
        },
    };

    const topicsApi = {
        publish(name, payload, opts) {
            return requirePlatform() || platform.publishTopic(String(name), payload, opts).then((r) => ((metaCache = null), r));
        },
        configure(name, opts) {
            return requirePlatform() || platform.configureTopic(String(name), opts).then((r) => ((metaCache = null), r));
        },
        remove(name) {
            return requirePlatform() || platform.deleteTopic(String(name)).then((r) => ((metaCache = null), r));
        },
        list(target) {
            const p = !target || target === '@self' ? pluginApi.meta() : pluginsApi.get(target);
            return p.then((meta) => (meta && Array.isArray(meta.topics) ? meta.topics : []));
        },
        subscribe(target, name, cb) {
            if (typeof cb !== 'function') throw new TypeError('Dambo topic subscribe callback must be a function');
            if (isCanvasPreviewMode()) return () => {};
            return requirePlatformSync().subscribeTopic(String(target), String(name), cb);
        },
    };

    const aclApi = {
        check(target, resource) {
            return requirePlatform() || platform.checkAcl(String(target), String(resource));
        },
        request(target, opts) {
            const o = opts || {};
            return requirePlatform() || platform.requestAcl(String(target), o.resource, o.level, o.reason);
        },
        list() {
            return requirePlatform() || platform.listAcl();
        },
        set(requester, opts) {
            const o = opts || {};
            return requirePlatform() || platform.grantAcl(String(requester), o.resource, o.level, o.note);
        },
        remove(requester, resource) {
            return requirePlatform() || platform.revokeAcl(String(requester), String(resource));
        },
        onChange(cb) {
            if (typeof cb !== 'function') throw new TypeError('Dambo acl.onChange callback must be a function');
            if (isCanvasPreviewMode()) return () => {};
            return requirePlatformSync().onAclChanged(cb);
        },
    };

    function sanitizePluginAssetUrl(assetOrUrl) {
        const raw = assetOrUrl && typeof assetOrUrl === 'object' ? assetOrUrl.url : assetOrUrl;
        if (typeof raw !== 'string') return '';
        const trimmed = raw.trim();
        if (!trimmed || trimmed.indexOf('..') !== -1 || trimmed.indexOf('\\') !== -1) return '';
        if (/^\.\/_assets\/u_[0-9]{1,20}_[0-9a-f]{4,16}\.(png|jpg|webp|gif|mp4|webm|mov)$/.test(trimmed)) return trimmed;
        if (/^\.\/assets\/[^/\\?#\s]+$/.test(trimmed)) return trimmed;
        return '';
    }

    function checkAssetContext(manageAction) {
        const ctx = parsePluginContext();
        if (!ctx.pluginName) {
            return { err: rejectError('Unable to determine current plugin context', 'INVALID_ARGUMENT', 400) };
        }
        if (manageAction && ctx.mode !== 'manage') {
            return { err: rejectError(manageAction + ' on plugin manage pages', 'FORBIDDEN', 403) };
        }
        return { ctx };
    }

    const assetsApi = {
        list() {
            const check = checkAssetContext(null);
            return check.err || apiFetch('GET', '/api/v1/assets');
        },
        upload(fileOrBlob, opts) {
            const check = checkAssetContext('Asset uploads are only allowed');
            if (check.err) return check.err;
            const isBlob = typeof Blob !== 'undefined' && fileOrBlob instanceof Blob;
            const isBuffer =
                fileOrBlob instanceof ArrayBuffer ||
                (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(fileOrBlob));
            if (!isBlob && !isBuffer) {
                return rejectError('Dambo.assets.upload expects a File, Blob, or binary buffer', 'INVALID_ARGUMENT', 400);
            }
            const byteSize = isBlob ? fileOrBlob.size : fileOrBlob.byteLength;
            if (!byteSize || byteSize <= 0) {
                return rejectError('Uploaded asset payload cannot be empty', 'INVALID_ARGUMENT', 400);
            }
            if (typeof fetch !== 'function') {
                return rejectError('Fetch API unavailable in this environment', 'UNSUPPORTED_ENVIRONMENT', 0);
            }
            const rawName =
                (opts && typeof opts.name === 'string' && opts.name.trim()) ||
                (isBlob && typeof fileOrBlob.name === 'string' && fileOrBlob.name.trim()) ||
                '';
            const contentType =
                isBlob && typeof fileOrBlob.type === 'string' && /^(image|video)\//i.test(fileOrBlob.type)
                    ? fileOrBlob.type
                    : 'application/octet-stream';
            const reqHeaders = { 'X-Dambo-Plugin': check.ctx.pluginName, 'Content-Type': contentType };
            if (rawName) reqHeaders['X-Dambo-Asset-Name'] = encodeURIComponent(rawName);
            return fetch('/api/v1/assets', {
                method: 'POST',
                credentials: 'same-origin',
                headers: reqHeaders,
                body: fileOrBlob,
            }).then((res) =>
                res.text().then((text) => {
                    let parsed = null;
                    if (text) {
                        try {
                            parsed = JSON.parse(text);
                        } catch (_) {}
                    }
                    if (!res.ok) {
                        const errObj = (parsed && parsed.error) || {};
                        throw new DamboError(errObj.message || text || 'HTTP ' + res.status, {
                            code: errObj.code || 'HTTP_ERROR',
                            status: res.status,
                            details: errObj.details,
                        });
                    }
                    return parsed;
                })
            );
        },
        remove(assetId) {
            const check = checkAssetContext('Asset deletion is only allowed');
            if (check.err) return check.err;
            const id = String(assetId || '').trim();
            if (!id) return rejectError('Asset id is required', 'INVALID_ARGUMENT', 400);
            return apiFetch('DELETE', '/api/v1/assets/' + encodeURIComponent(id));
        },
        url: sanitizePluginAssetUrl,
    };

    const systemApi = {
        status() {
            return apiFetch('GET', '/api/v1/system/status', undefined, { skipPluginHeader: true });
        },
        currentSession() {
            return apiFetch('GET', '/api/v1/system/session/current', undefined, { skipPluginHeader: true });
        },
        sendDanmaku(msg) {
            return apiFetch('POST', '/api/v1/system/danmaku', { msg: String(msg || '') }, { skipPluginHeader: true });
        },
        simulateEvent(payload) {
            const body = payload && typeof payload === 'object' ? payload : { content: String(payload || '') };
            return apiFetch('POST', '/api/v1/system/simulate', body, { skipPluginHeader: true });
        },
        lanUrls(path) {
            const qs =
                path !== undefined && path !== null && String(path).trim() !== ''
                    ? '?path=' + encodeURIComponent(String(path))
                    : '';
            return apiFetch('GET', '/api/v1/system/lan-urls' + qs, undefined, { skipPluginHeader: true });
        },
    };

    // Auto-sync Panel/App locale to every plugin page (standalone overlay, /canvas/ iframe, browser, OBS, /m)
    (function initSystemLocaleSync() {
        if (typeof window === 'undefined' || typeof document === 'undefined') return;
        function applySystemLocale(raw) {
            const loc = typeof raw === 'string' ? raw.trim() : '';
            if (!loc) return;
            const root = document.documentElement;
            if (!root || root.dataset.damboLocale === loc) return;
            root.dataset.damboLocale = loc;
            try {
                window.dispatchEvent(new CustomEvent('dambo-locale-changed', { detail: { locale: loc } }));
            } catch (_) {}
        }
        systemApi
            .status()
            .then((st) => {
                if (st && typeof st.locale === 'string') applySystemLocale(st.locale);
            })
            .catch(() => {});
        if (platform && typeof platform.subscribeTopic === 'function' && !isCanvasPreviewMode()) {
            try {
                platform.subscribeTopic('@self', LOCALE_WATCH_TOPIC, (payload) => {
                    if (payload && typeof payload.locale === 'string') {
                        applySystemLocale(payload.locale);
                    }
                });
            } catch (_) {}
        }
    })();

    // Auto-mount 2px Scene Edge Ring top signal bar + #scene-select Edge Ring on all manage pages (`/<plugin>/m` & `/canvas/m`)
    (function initManageSceneEdgeRing() {
        if (typeof window === 'undefined' || typeof document === 'undefined') return;
        const ctx = parsePluginContext();
        if (ctx.mode !== 'manage') return;

        let lastColorHex = '';
        let lastSceneKey = '';

        function parseColorRgb(hex) {
            if (typeof hex !== 'string') return null;
            const norm = normalizeHexColor(hex, '');
            if (!norm || norm === '#000000' && hex.trim().toLowerCase() !== '#000000' && hex.trim().toLowerCase() !== '#000') return null;
            const r = parseInt(norm.slice(1, 3), 16);
            const g = parseInt(norm.slice(3, 5), 16);
            const b = parseInt(norm.slice(5, 7), 16);
            return { hex: norm, rgb: r + ', ' + g + ', ' + b };
        }

        function ensureElements() {
            if (!document.getElementById('dambo-manage-scene-edge-style')) {
                const st = document.createElement('style');
                st.id = 'dambo-manage-scene-edge-style';
                st.textContent =
                    '#dambo-manage-scene-edge-bar{position:fixed;top:0;left:0;right:0;height:5px;z-index:99999;pointer-events:none;background:var(--dambo-scene-color,transparent);box-shadow:0 1px 10px rgba(var(--dambo-scene-rgb),0.45);transition:background-color 0.25s ease,box-shadow 0.25s ease;}' +
                    '#dambo-manage-scene-edge-bar.pulse{animation:dambo-manage-edge-pulse 0.8s ease-out;}' +
                    '@keyframes dambo-manage-edge-pulse{0%{box-shadow:0 2px 18px 3px rgba(var(--dambo-scene-rgb),0.92);height:6px;}60%{box-shadow:0 2px 16px 2px rgba(var(--dambo-scene-rgb),0.62);height:5px;}100%{box-shadow:0 1px 10px rgba(var(--dambo-scene-rgb),0.45);height:5px;}}' +
                    'html.dambo-has-scene-edge #scene-select{border:1.5px solid var(--dambo-scene-color) !important;box-shadow:0 0 8px rgba(var(--dambo-scene-rgb),0.26) !important;transition:border-color 0.2s ease,box-shadow 0.2s ease;}';
                (document.head || document.documentElement).appendChild(st);
            }
            let bar = document.getElementById('dambo-manage-scene-edge-bar');
            if (!bar && document.body) {
                bar = document.createElement('div');
                bar.id = 'dambo-manage-scene-edge-bar';
                bar.setAttribute('aria-hidden', 'true');
                document.body.appendChild(bar);
            }
            return bar;
        }

        function applyColor(hex, sceneKey, allowPulse) {
            const bar = ensureElements();
            const parsed = parseColorRgb(hex);
            const rootEl = document.documentElement;
            if (parsed) {
                rootEl.style.setProperty('--dambo-scene-color', parsed.hex);
                rootEl.style.setProperty('--dambo-scene-rgb', parsed.rgb);
                rootEl.classList.add('dambo-has-scene-edge');
                const changed = (lastColorHex && lastColorHex !== parsed.hex) || (lastSceneKey && lastSceneKey !== sceneKey);
                if (allowPulse && changed && bar) {
                    bar.classList.remove('pulse');
                    void bar.offsetWidth;
                    bar.classList.add('pulse');
                }
                lastColorHex = parsed.hex;
                lastSceneKey = sceneKey;
            } else {
                rootEl.classList.remove('dambo-has-scene-edge');
                rootEl.style.removeProperty('--dambo-scene-color');
                rootEl.style.removeProperty('--dambo-scene-rgb');
                lastColorHex = '';
                lastSceneKey = '';
            }
        }

        function matchScene(list, ref) {
            const raw = String(ref || '').trim().toLowerCase();
            if (!raw || raw === '0') return null;
            return list.find((s) => {
                if (!s || Number(s.id) <= 0) return false;
                return String(s.id) === raw ||
                    (typeof s.slug === 'string' && s.slug.trim().toLowerCase() === raw) ||
                    (typeof s.url_key === 'string' && s.url_key.trim().toLowerCase() === raw);
            }) || null;
        }

        function syncSceneEdge(allowPulse) {
            sceneApi.list().then((payload) => {
                const list = Array.isArray(payload && payload.scenes) ? payload.scenes : [];
                const sel = document.getElementById('scene-select');
                const selVal = sel && sel.value ? String(sel.value).trim() : '';
                const urlRef = getQueryParam('scene', '') || '';
                const activeId = Number((payload && payload.active_scene) || 0);
                const matched =
                    matchScene(list, selVal) ||
                    matchScene(list, urlRef) ||
                    (activeId > 0 ? list.find((s) => s && Number(s.id) === activeId) : null);
                if (matched && matched.color) {
                    applyColor(matched.color, String(matched.slug || matched.id), allowPulse);
                } else {
                    applyColor('', '', false);
                }
            }).catch(() => {});
        }

        const start = () => {
            ensureElements();
            syncSceneEdge(false);
            document.addEventListener('change', (ev) => {
                if (ev && ev.target && ev.target.id === 'scene-select') {
                    setTimeout(() => syncSceneEdge(true), 30);
                }
            });
            try {
                configApi.watch(() => syncSceneEdge(true));
            } catch (_) {}
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', start, { once: true });
        } else {
            start();
        }
    })();

    return {
        VERSION: '2.0.0',
        DamboClient: DamboClient,
        DamboError: DamboError,
        connect: connect,
        plugin: pluginApi,
        plugins: pluginsApi,
        scene: sceneApi,
        config: configApi,
        storage: storageApi,
        memory: memoryApi,
        topics: topicsApi,
        acl: aclApi,
        assets: assetsApi,
        system: systemApi,
        utils: {
            DEFAULT_AVATAR_SVG: DEFAULT_AVATAR_SVG,
            normalizeUrl: normalizeUrl,
            clamp: clamp,
            roundTo: roundTo,
            normalizeHexColor: normalizeHexColor,
            hexToRgba: hexToRgba,
            fnv1aHex: fnv1aHex,
            sanitizeKvKey: sanitizeKvKey,
            el: el,
            isSuperChat: isSuperChat,
            isPaidEvent: isPaidEvent,
            formatPrice: formatPrice,
            formatGift: formatGift,
            guardLevelName: guardLevelName,
            formatGuard: formatGuard,
            formatInteract: formatInteract,
            superChatDurationMs: superChatDurationMs,
            remainingDurationMs: remainingDurationMs,
            createAvatar: createAvatar,
            createGiftComboTracker: createGiftComboTracker,
            createAutoScroll: createAutoScroll,
            createTimerBag: createTimerBag,
            formatRoomBadge: formatRoomBadge,
            renderContent: renderContent,
            getQueryParam: getQueryParam,
            getQueryBool: getQueryBool,
        },
    };
});

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    (function applyEmbedClass() {
        try {
            const p = new URLSearchParams(window.location.search || '');
            const flag = (p.get('embed') || '').trim().toLowerCase();
            if (flag === '1' || flag === 'true') {
                const lockSceneSelect = () => {
                    const sel = document.getElementById('scene-select');
                    if (sel && !sel.disabled) {
                        sel.disabled = true;
                        sel.setAttribute('aria-disabled', 'true');
                        if (!sel.title) sel.title = '已在画布中锁定当前场景';
                    }
                };
                const mount = () => {
                    if (document.body) document.body.classList.add('is-embedded');
                    if (!document.getElementById('dambo-embed-lock-style')) {
                        const st = document.createElement('style');
                        st.id = 'dambo-embed-lock-style';
                        st.textContent = 'body.is-embedded #scene-select{opacity:0.62;cursor:not-allowed;pointer-events:none;}';
                        (document.head || document.documentElement).appendChild(st);
                    }
                    lockSceneSelect();
                };
                if (document.body) mount();
                else document.addEventListener('DOMContentLoaded', mount, { once: true });
            }
        } catch (_) {}
    })();
}
