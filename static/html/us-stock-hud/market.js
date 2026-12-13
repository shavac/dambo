(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(root.UsStockEngine);
    else root.UsStockMarket = factory(root.UsStockEngine);
})(typeof globalThis !== 'undefined' ? globalThis : window, function (defaultEngine) {
    'use strict';

    const MAX_REQ_PER_MIN = 54, MIN_SPACING_MS = 1100, NEGATIVE_CACHE_MS = 60000, RATE_LIMIT_COOLDOWN_MS = 30000;
    const METRIC_TTL = 12 * 3600 * 1000, PROFILE_TTL = 24 * 3600 * 1000, MAX_INTRADAY = 360, MAX_SPARK = 48, MAX_WS_SUBS = 45;
    const makeErr = (msg, code) => Object.assign(new Error(msg), code ? { code } : {});

    function createMarketEngine(options) {
        const opts = options || {}, Engine = opts.engine || defaultEngine || (typeof globalThis !== 'undefined' ? globalThis.UsStockEngine : null);
        if (!Engine) throw new Error('UsStockEngine is required');
        const onQuoteUpdate = typeof opts.onQuoteUpdate === 'function' ? opts.onQuoteUpdate : () => {};
        const onStatusChange = typeof opts.onStatusChange === 'function' ? opts.onStatusChange : () => {};

        let cfg = { ...Engine.DEFAULT_CONFIG }, queueTimer = null, pollTimer = null, pollCursor = 0, demoTimer = null;
        let rateLimitUntilMs = 0, apiState = 'demo', apiError = '', ws = null, wsState = 'closed', wsReconnectAttempt = 0, wsReconnectTimer = null, desiredSymbols = [];
        const quotesMap = new Map(), intradayMap = new Map(), metricsMap = new Map(), profileMap = new Map(), invalidUntilMap = new Map(), lastAppendAt = new Map();
        const reqTimestamps = [], fetchQueue = [], queuedTickers = new Map(), inFlightFetches = new Map(), subscribedSet = new Set();

        const getApiKey = () => String(cfg.finnhub_api_key || '').trim();
        const calcDp = (c, pc) => (pc > 0 ? Math.round(((c - pc) / pc) * 10000) / 100 : 0);
        const resolveEffectiveMode = () => { const m = String(cfg.market_data_mode || 'auto').toLowerCase(); return m === 'demo' || m === 'finnhub' ? m : (getApiKey() ? 'finnhub' : 'demo'); };
        const pruneReqWindow = (now) => { while (reqTimestamps.length && now - reqTimestamps[0] >= 60000) reqTimestamps.shift(); };
        const getTelemetry = () => { const eff = resolveEffectiveMode(); pruneReqWindow(Date.now()); return { mode: eff, apiState: eff === 'demo' ? 'demo' : apiState, apiError, wsState, wsSubscribedCount: subscribedSet.size, rateLimitUntilMs, requestsLastMin: reqTimestamps.length, maxReqPerMin: MAX_REQ_PER_MIN, cachedQuotesCount: quotesMap.size }; };
        const notifyStatus = () => onStatusChange(getTelemetry());

        function seedIntradayIfSparse(sym, q) {
            const cur = intradayMap.get(sym), c = Number(q.c || 0); if ((cur && cur.length >= 8) || c <= 0) return;
            const pc = Number(q.pc) > 0 ? Number(q.pc) : c, o = Number(q.o) > 0 ? Number(q.o) : pc;
            const l = Number(q.l) > 0 ? Math.min(Number(q.l), o, c) : Math.min(o, c) * 0.996, h = Number(q.h) > 0 ? Math.max(Number(q.h), o, c) : Math.max(o, c) * 1.004;
            let seed = 0; for (let k = 0; k < sym.length; k++) seed += sym.charCodeAt(k) * (k + 1);
            const pts = [], now = Date.now(), n = 32;
            for (let i = 0; i < n; i++) {
                const u = i / (n - 1), w = Math.sin(u * Math.PI * 3.2 + seed) * (h - l) * 0.28 + Math.cos(u * Math.PI * 6.5 + seed * 0.7) * (h - l) * 0.12;
                pts.push({ t: now - (n - 1 - i) * 180000, p: Engine.roundPrice(Math.max(l, Math.min(h, i === 0 ? o : (i === n - 1 ? c : o + (c - o) * u + w)))) });
            }
            intradayMap.set(sym, pts);
        }
        function appendTick(sym, price, tsMs, force) {
            const pts = intradayMap.get(sym) || [];
            if (!force && tsMs - (lastAppendAt.get(sym) || 0) < 1000 && pts.length) { pts[pts.length - 1] = { t: tsMs, p: price }; return; }
            lastAppendAt.set(sym, tsMs); pts.push({ t: tsMs, p: price });
            if (pts.length > MAX_INTRADAY) pts.splice(0, pts.length - MAX_INTRADAY);
            intradayMap.set(sym, pts);
        }
        function applyPriceUpdate(sym, q, nextPrice, ex) {
            const p = Engine.roundPrice(nextPrice), now = ex?.now || Date.now();
            q.c = p; if (q.h < p) q.h = p; if (q.l <= 0 || q.l > p) q.l = p;
            if (q.pc > 0) { q.d = Engine.roundPrice(p - q.pc); q.dp = calcDp(p, q.pc); }
            if (ex?.volAdd > 0) q.volume = Math.round((q.volume || 0) + ex.volAdd);
            if (ex?.extPrice !== undefined) q.extPrice = ex.extPrice;
            if (ex?.extLabel !== undefined) q.extLabel = ex.extLabel;
            if (ex?.source) q.source = ex.source;
            q.fetchedAt = now; quotesMap.set(sym, q); appendTick(sym, p, ex?.tickTs || now, Boolean(ex?.forceTick)); onQuoteUpdate(sym, q); return q;
        }
        function seedDemoTicker(symbol) {
            const sym = Engine.normalizeTicker(symbol); if (!sym) return null;
            const ex = quotesMap.get(sym); if (ex && ex.c > 0) return ex;
            const dir = Engine.STOCK_DIRECTORY[sym], base = dir ? dir.price : (40 + (sym.charCodeAt(0) % 180)), drift = ((sym.charCodeAt(0) % 9) - 4) * 0.0045;
            const pc = Engine.roundPrice(base / (1 + drift)), o = Engine.roundPrice(pc * (1 + drift * 0.45)), c = Engine.roundPrice(base), sp = Math.max(c * 0.014, 0.25);
            const q = { symbol: sym, name: dir ? dir.name : `${sym} Inc.`, c, pc, o, h: Engine.roundPrice(Math.max(o, c) + sp * 0.65), l: Engine.roundPrice(Math.max(0.01, Math.min(o, c) - sp * 0.65)), d: Engine.roundPrice(c - pc), dp: calcDp(c, pc), volume: dir ? Math.round(dir.avgVol * 0.58) : 4500000, w52Low: dir ? dir.w52Low : Engine.roundPrice(c * 0.68), w52High: dir ? dir.w52High : Engine.roundPrice(c * 1.32), extPrice: null, extLabel: '', source: 'demo', fetchedAt: Date.now() };
            quotesMap.set(sym, q); seedIntradayIfSparse(sym, q); return q;
        }
        const getQuote = (s) => { const sym = Engine.normalizeTicker(s); return sym ? (quotesMap.get(sym) || (resolveEffectiveMode() === 'demo' ? seedDemoTicker(sym) : null)) : null; };
        const getSeries = (s, maxPts) => { const sym = Engine.normalizeTicker(s), pts = sym ? (intradayMap.get(sym) || []) : []; return maxPts && pts.length > maxPts ? pts.slice(pts.length - maxPts) : pts; };

        function computeWaitMs() {
            const now = Date.now(); if (rateLimitUntilMs > now) return rateLimitUntilMs - now;
            pruneReqWindow(now);
            let wait = reqTimestamps.length >= MAX_REQ_PER_MIN ? Math.max(0, reqTimestamps[0] + 60100 - now) : 0;
            if (reqTimestamps.length) { const since = now - reqTimestamps[reqTimestamps.length - 1]; if (since < MIN_SPACING_MS) wait = Math.max(wait, MIN_SPACING_MS - since); }
            return wait;
        }
        async function fetchFinnhubJson(pq) {
            const key = getApiKey(); if (!key) throw makeErr('NO_KEY', 'NO_KEY');
            reqTimestamps.push(Date.now()); notifyStatus();
            let res;
            try { res = await fetch(`https://finnhub.io/api/v1${pq}${pq.includes('?') ? '&' : '?'}token=${encodeURIComponent(key)}`); }
            catch (e) { apiState = 'error'; apiError = '网络请求失败：' + (e?.message || '请检查网络'); notifyStatus(); throw e; }
            if (res.status === 429) { rateLimitUntilMs = Date.now() + RATE_LIMIT_COOLDOWN_MS; apiState = 'rate_limited'; apiError = '触及 Finnhub 60次/分钟 限流，冷却 30s'; notifyStatus(); throw makeErr('HTTP_429', 'RATE_LIMITED'); }
            if (res.status === 401 || res.status === 403) { apiState = 'invalid_key'; apiError = `Finnhub API Key 无效 (HTTP ${res.status})`; notifyStatus(); throw makeErr('HTTP_AUTH', 'INVALID_KEY'); }
            if (!res.ok) { apiState = 'error'; apiError = `Finnhub 返回 HTTP ${res.status}`; notifyStatus(); throw new Error(`HTTP_${res.status}`); }
            return res.json();
        }
        async function executeQuoteFetch(sym) {
            const data = await fetchFinnhubJson('/quote?symbol=' + encodeURIComponent(sym)), c = Number(data?.c), pc = Number(data?.pc);
            if (!Number.isFinite(c) || c <= 0) { invalidUntilMap.set(sym, Date.now() + NEGATIVE_CACHE_MS); apiState = 'live'; notifyStatus(); throw makeErr('INVALID_TICKER', 'INVALID_TICKER'); }
            const prev = quotesMap.get(sym), dir = Engine.STOCK_DIRECTORY[sym], met = metricsMap.get(sym), prof = profileMap.get(sym);
            const vpc = Number.isFinite(pc) && pc > 0 ? Engine.roundPrice(pc) : Engine.roundPrice(c);
            const o = Number(data.o) > 0 ? Engine.roundPrice(data.o) : vpc, h = Number(data.h) > 0 ? Engine.roundPrice(data.h) : Math.max(c, o), l = Number(data.l) > 0 ? Engine.roundPrice(data.l) : Math.min(c, o);
            const q = { symbol: sym, name: prof?.name || dir?.name || prev?.name || sym, c: Engine.roundPrice(c), pc: vpc, o, h, l, d: Number.isFinite(Number(data.d)) ? Engine.roundPrice(data.d) : Engine.roundPrice(c - vpc), dp: Number.isFinite(Number(data.dp)) ? Math.round(Number(data.dp) * 100) / 100 : calcDp(c, vpc), volume: prev?.volume || met?.avgVol || dir?.avgVol || 0, w52Low: met?.w52Low || dir?.w52Low || Engine.roundPrice(l * 0.78), w52High: met?.w52High || dir?.w52High || Engine.roundPrice(h * 1.24), extPrice: prev?.extPrice || null, extLabel: prev?.extLabel || '', source: 'finnhub_rest', fetchedAt: Date.now() };
            apiState = 'live'; apiError = ''; quotesMap.set(sym, q); seedIntradayIfSparse(sym, q); appendTick(sym, q.c, q.fetchedAt, true); notifyStatus(); onQuoteUpdate(sym, q); return q;
        }
        const scheduleDrain = () => { if (queueTimer === null && fetchQueue.length) queueTimer = setTimeout(drainNext, Math.max(15, computeWaitMs())); };
        function enqueueQuoteFetch(sym, high) {
            if (inFlightFetches.has(sym)) return inFlightFetches.get(sym);
            if (queuedTickers.has(sym)) { const t = queuedTickers.get(sym); if (high && !t.high) { t.high = true; const i = fetchQueue.indexOf(t); if (i > 0) { fetchQueue.splice(i, 1); fetchQueue.unshift(t); } } return t.promise; }
            let res, rej; const promise = new Promise((a, b) => { res = a; rej = b; }), task = { sym, high: Boolean(high), res, rej, promise };
            queuedTickers.set(sym, task); if (high) fetchQueue.unshift(task); else fetchQueue.push(task);
            scheduleDrain(); return promise;
        }
        function drainNext() {
            queueTimer = null; if (!fetchQueue.length) return;
            if (resolveEffectiveMode() !== 'finnhub' || !getApiKey()) { while (fetchQueue.length) { const t = fetchQueue.shift(); queuedTickers.delete(t.sym); t.res(seedDemoTicker(t.sym)); } return; }
            if (computeWaitMs() > 0) return scheduleDrain();
            const task = fetchQueue.shift(); queuedTickers.delete(task.sym);
            inFlightFetches.set(task.sym, executeQuoteFetch(task.sym).then((q) => { inFlightFetches.delete(task.sym); task.res(q); return q; }).catch((e) => { inFlightFetches.delete(task.sym); task.rej(e); throw e; }).finally(() => { if (fetchQueue.length) scheduleDrain(); }));
        }
        async function enrichSymbolMetadata(symbol) {
            const sym = Engine.normalizeTicker(symbol), now = Date.now();
            if (!sym || resolveEffectiveMode() !== 'finnhub' || !getApiKey() || rateLimitUntilMs > now) return;
            pruneReqWindow(now); if (reqTimestamps.length >= MAX_REQ_PER_MIN - 8) return;
            const cm = metricsMap.get(sym);
            if (!cm || now - cm.fetchedAt > METRIC_TTL) {
                try {
                    const met = (await fetchFinnhubJson(`/stock/metric?symbol=${encodeURIComponent(sym)}&metric=all`))?.metric || {};
                    const e = { w52High: Number(met['52WeekHigh'] || 0) > 0 ? Engine.roundPrice(met['52WeekHigh']) : 0, w52Low: Number(met['52WeekLow'] || 0) > 0 ? Engine.roundPrice(met['52WeekLow']) : 0, avgVol: Number(met['10DayAverageTradingVolume'] || 0) > 0 ? Math.round(Number(met['10DayAverageTradingVolume']) * 1e6) : 0, fetchedAt: Date.now() };
                    metricsMap.set(sym, e); const q = quotesMap.get(sym);
                    if (q) { if (e.w52High > 0) q.w52High = e.w52High; if (e.w52Low > 0) q.w52Low = e.w52Low; if (e.avgVol > 0 && !q.volume) q.volume = e.avgVol; onQuoteUpdate(sym, q); }
                } catch (_) {}
            }
            if (!Engine.STOCK_DIRECTORY[sym] && (!profileMap.get(sym) || now - profileMap.get(sym).fetchedAt > PROFILE_TTL)) {
                try { const p = await fetchFinnhubJson(`/stock/profile2?symbol=${encodeURIComponent(sym)}`); if (p?.name) { profileMap.set(sym, { name: String(p.name), fetchedAt: Date.now() }); const q = quotesMap.get(sym); if (q) { q.name = String(p.name); onQuoteUpdate(sym, q); } } } catch (_) {}
            }
        }
        async function ensureQuote(ticker, optsEnsure) {
            const sym = Engine.normalizeTicker(ticker); if (!sym) return { ok: false, reason: `股票代码格式无效：${String(ticker || '')}` };
            const o = optsEnsure || {};
            if (resolveEffectiveMode() === 'demo') return { ok: true, quote: seedDemoTicker(sym), staleNote: '' };
            if ((invalidUntilMap.get(sym) || 0) > Date.now()) return { ok: false, reason: `${sym} 无有效美股报价（请确认美股代码）` };
            if (!getApiKey()) return { ok: false, reason: '尚未配置 Finnhub API Key' };
            const maxAge = o.forceFresh ? 2500 : Math.max(Engine.clampNum(cfg.poll_interval_sec, 3, 120, 10) * 1000, 4000), cached = quotesMap.get(sym);
            if (cached?.c > 0 && Date.now() - cached.fetchedAt <= maxAge) return { ok: true, quote: cached, staleNote: '' };
            if (rateLimitUntilMs > Date.now()) return cached?.c > 0 && Date.now() - cached.fetchedAt <= 300000 ? { ok: true, quote: cached, staleNote: '（限流缓存）' } : { ok: false, reason: `触发 Finnhub 429 限流，请 ${Math.ceil((rateLimitUntilMs - Date.now()) / 1000)}s 后重试` };
            try {
                const fresh = await enqueueQuoteFetch(sym, true);
                if (o.withMetrics) enrichSymbolMetadata(sym).catch(() => {});
                return { ok: true, quote: fresh, staleNote: '' };
            } catch (err) {
                const code = err?.code;
                if (cached?.c > 0 && code === 'RATE_LIMITED') return { ok: true, quote: cached, staleNote: '（限流缓存）' };
                if (code === 'INVALID_TICKER') return { ok: false, reason: `未找到美股代码 ${sym} 的有效报价` };
                if (code === 'INVALID_KEY') return { ok: false, reason: 'Finnhub API Key 无效，请在管理端核对' };
                return cached?.c > 0 ? { ok: true, quote: cached, staleNote: '（缓存价）' } : { ok: false, reason: `${sym} 行情获取失败，请稍后重试` };
            }
        }

        const sendWsSub = (type, symbol) => { if (ws?.readyState === 1) try { ws.send(JSON.stringify({ type, symbol })); } catch (_) {} };
        function syncWsSubscriptions() {
            if (ws?.readyState !== 1) return;
            const list = desiredSymbols.slice(0, MAX_WS_SUBS), set = new Set(list);
            subscribedSet.forEach((s) => { if (!set.has(s)) { sendWsSub('unsubscribe', s); subscribedSet.delete(s); } });
            list.forEach((s) => { if (!subscribedSet.has(s)) { sendWsSub('subscribe', s); subscribedSet.add(s); } });
            notifyStatus();
        }
        function closeWs() { clearTimeout(wsReconnectTimer); wsReconnectTimer = null; subscribedSet.clear(); wsState = 'closed'; if (ws) { try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } catch (_) {} ws = null; } }
        const scheduleWsReconnect = () => { if (wsReconnectTimer === null && resolveEffectiveMode() === 'finnhub' && cfg.enable_finnhub_ws && getApiKey()) wsReconnectTimer = setTimeout(() => { wsReconnectTimer = null; connectWsIfNeeded(); }, Math.min(30000, 1500 * Math.pow(1.6, Math.min(wsReconnectAttempt++, 6)))); };
        function handleWsMessage(raw) {
            let msg; try { msg = JSON.parse(raw); } catch (_) { return; }
            if (msg?.type !== 'trade' || !Array.isArray(msg.data)) return;
            const sess = Engine.getUsMarketSession(Date.now(), cfg.market_session_override), touched = new Map();
            for (const tr of msg.data) {
                const sym = tr?.s ? Engine.normalizeTicker(tr.s) : '', price = Number(tr?.p);
                if (!sym || !Number.isFinite(price) || price <= 0) continue;
                const prev = touched.get(sym) || { p: price, volAdd: 0, t: Number(tr.t) || Date.now() };
                prev.p = price; prev.volAdd += Number.isFinite(Number(tr.v)) ? Number(tr.v) : 0; prev.t = Number(tr.t) || Date.now(); touched.set(sym, prev);
            }
            touched.forEach((info, sym) => {
                const q = quotesMap.get(sym) || seedDemoTicker(sym) || { symbol: sym, name: Engine.STOCK_DIRECTORY[sym]?.name || sym, c: info.p, pc: info.p, o: info.p, h: info.p, l: info.p, d: 0, dp: 0, volume: 0, w52Low: Engine.roundPrice(info.p * 0.78), w52High: Engine.roundPrice(info.p * 1.24), extPrice: null, extLabel: '', source: 'finnhub_ws', fetchedAt: Date.now() };
                const ext = sess.code === 'pre' ? { extPrice: Engine.roundPrice(info.p), extLabel: '盘前' } : (sess.code === 'after' ? { extPrice: Engine.roundPrice(info.p), extLabel: '盘后' } : {});
                applyPriceUpdate(sym, q, info.p, { volAdd: info.volAdd, source: 'finnhub_ws', tickTs: info.t, forceTick: false, ...ext });
            });
        }
        function connectWsIfNeeded() {
            if (resolveEffectiveMode() !== 'finnhub' || !cfg.enable_finnhub_ws || !getApiKey() || typeof WebSocket !== 'function') { closeWs(); return notifyStatus(); }
            if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
            closeWs(); wsState = 'connecting'; notifyStatus();
            try {
                const sock = new WebSocket('wss://ws.finnhub.io?token=' + encodeURIComponent(getApiKey())); ws = sock;
                sock.onopen = () => { if (ws !== sock) return; wsState = 'open'; wsReconnectAttempt = 0; apiState = 'live'; apiError = ''; syncWsSubscriptions(); notifyStatus(); };
                sock.onmessage = (ev) => { if (ws === sock) handleWsMessage(ev.data); };
                sock.onerror = () => { if (ws === sock) { wsState = 'closed'; notifyStatus(); } };
                sock.onclose = () => { if (ws !== sock) return; wsState = 'closed'; subscribedSet.clear(); ws = null; notifyStatus(); scheduleWsReconnect(); };
            } catch (_) { wsState = 'closed'; ws = null; scheduleWsReconnect(); }
        }
        function stepDemoTicks() {
            if (resolveEffectiveMode() !== 'demo') return;
            const list = desiredSymbols.length ? desiredSymbols : Engine.POPULAR_FALLBACK_POOL, now = Date.now(), sess = Engine.getUsMarketSession(now, cfg.market_session_override), sc = sess.code === 'regular' ? 0.0018 : 0.0009;
            for (const sym of list) {
                const q = seedDemoTicker(sym); if (!q) continue;
                const np = Math.max(0.5, q.c * (1 + (Math.random() - 0.495) * sc));
                const ext = sess.code === 'pre' ? { extPrice: Engine.roundPrice(np), extLabel: '盘前' } : (sess.code === 'after' ? { extPrice: Engine.roundPrice(np), extLabel: '盘后' } : { extPrice: Engine.roundPrice(np * (1 + (Math.random() - 0.5) * 0.002)), extLabel: sess.code === 'closed' ? '盘后参考' : '盘后' });
                applyPriceUpdate(sym, q, np, { volAdd: Math.random() * 18000, source: 'demo', now, tickTs: now, forceTick: true, ...ext });
            }
        }
        function restartLoops() {
            clearInterval(pollTimer); clearInterval(demoTimer); pollTimer = demoTimer = null;
            if (resolveEffectiveMode() === 'demo') { closeWs(); desiredSymbols.forEach(seedDemoTicker); demoTimer = setInterval(stepDemoTicks, 1200); return notifyStatus(); }
            connectWsIfNeeded();
            const tickPoll = () => {
                if (resolveEffectiveMode() !== 'finnhub' || !getApiKey() || rateLimitUntilMs > Date.now() || fetchQueue.length >= 4 || !desiredSymbols.length) return;
                let target = null;
                for (let i = 0; i < desiredSymbols.length; i++) { const c = desiredSymbols[(pollCursor + i) % desiredSymbols.length]; if (!quotesMap.has(c)) { target = c; pollCursor = (pollCursor + i + 1) % desiredSymbols.length; break; } }
                if (!target) { target = desiredSymbols[pollCursor % desiredSymbols.length]; pollCursor = (pollCursor + 1) % desiredSymbols.length; }
                enqueueQuoteFetch(target, false).catch(() => {});
            };
            pollTimer = setInterval(tickPoll, Engine.clampNum(cfg.poll_interval_sec, 3, 120, 10) * 1000); tickPoll();
        }
        function setConfig(nextCfg) {
            const pk = getApiKey(), pm = resolveEffectiveMode(), pw = Boolean(cfg.enable_finnhub_ws), pp = Engine.clampNum(cfg.poll_interval_sec, 3, 120, 10);
            cfg = { ...Engine.DEFAULT_CONFIG, ...(nextCfg || {}) };
            const nk = getApiKey(), nm = resolveEffectiveMode(), nw = Boolean(cfg.enable_finnhub_ws), np = Engine.clampNum(cfg.poll_interval_sec, 3, 120, 10);
            if (nk !== pk) { apiError = ''; apiState = nm === 'demo' ? 'demo' : 'live'; rateLimitUntilMs = 0; invalidUntilMap.clear(); closeWs(); }
            if ((pollTimer === null && demoTimer === null) || nk !== pk || nm !== pm || nw !== pw || np !== pp) restartLoops(); else notifyStatus();
        }
        function setWatchUniverse(symbols) {
            const seen = new Set(); desiredSymbols = [];
            for (const raw of symbols) { const s = Engine.normalizeTicker(raw); if (s && !seen.has(s)) { seen.add(s); desiredSymbols.push(s); } }
            if (resolveEffectiveMode() === 'demo') desiredSymbols.forEach(seedDemoTicker); else syncWsSubscriptions();
        }
        return {
            quotesMap, setConfig, setWatchUniverse, getQuote, getSeries, ensureQuote, enrichSymbolMetadata, getTelemetry, resolveEffectiveMode,
            getSparklinePrices: (s) => getSeries(s, MAX_SPARK).map((p) => p.p),
            simulatePriceShock: (sym, pct) => { const s = Engine.normalizeTicker(sym), q = s ? (quotesMap.get(s) || seedDemoTicker(s)) : null; return q ? applyPriceUpdate(s, q, Math.max(0.5, q.c * (1 + Number(pct || 0) / 100)), { forceTick: true }) : null; },
            hydrateQuotes: (obj) => { if (obj && typeof obj === 'object') Object.entries(obj).forEach(([s, q]) => { if (q && Number(q.c) > 0) { quotesMap.set(s, q); seedIntradayIfSparse(s, q); } }); },
            destroy: () => { clearTimeout(queueTimer); clearInterval(pollTimer); clearInterval(demoTimer); queueTimer = pollTimer = demoTimer = null; closeWs(); },
        };
    }
    return { createMarketEngine };
});
