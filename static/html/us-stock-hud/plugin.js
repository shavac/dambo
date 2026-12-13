(function () {
    'use strict';

    const Engine = window.UsStockEngine, MarketLib = window.UsStockMarket, ChartLib = window.UsStockChart;
    const { el, formatClockTime } = Dambo.utils, $ = (id) => document.getElementById(id), MAX_FEED = 40, MAX_QUOTES = 24;
    let cfg = { ...Engine.DEFAULT_CONFIG }, currentRoomId = 0, recentQuotedTickers = [], timeSales = [], holdingRotateTick = 0, activeBanner = null, bannerTimerId = null;
    const accountsMap = new Map(), guardCacheMap = new Map(), guardOverrideMap = new Map(), cooldownMap = new Map(), busySet = new Set();
    const focusScheduler = Engine.createFocusScheduler('NVDA'), posCardQueue = Engine.createPosCardQueue(), marqueeNodePools = { major: new Map(), hot: new Map() };
    let majorSig = '', hotSig = '', renderRaf = false, runtimeTimer = null, quotesTimer = null;

    const market = MarketLib.createMarketEngine({
        onQuoteUpdate(sym, quote) {
            const liq = Engine.checkLiquidationsForSymbol(sym, quote.c, accountsMap, cfg, Date.now());
            if (liq.length) handleLiquidationBatch(liq);
            scheduleRender(); scheduleQuotesMemorySync(); scheduleRuntimeSync();
        },
        onStatusChange: () => scheduleRuntimeSync(),
    });

    function applyQueryOverrides(raw) {
        const m = { ...Engine.DEFAULT_CONFIG, ...(raw || {}) }, bg = Dambo.utils.getQueryParam('bg_mode'), op = Dambo.utils.getQueryParam('bg_opacity');
        if (bg === 'solid' || bg === 'glass' || bg === 'transparent') m.bg_mode = bg;
        if (Dambo.utils.getQueryBool('transparent', false)) m.bg_mode = 'transparent';
        if (op !== null && Number.isFinite(Number(op))) m.bg_opacity = Engine.clampNum(op, 0, 1, m.bg_opacity);
        return m;
    }
    function applyVisualConfig() {
        document.body.className = `bg-${cfg.bg_mode === 'glass' || cfg.bg_mode === 'transparent' ? cfg.bg_mode : 'solid'}`;
        const st = document.documentElement.style;
        st.setProperty('--bg-opacity', String(Engine.clampNum(cfg.bg_opacity, 0, 1, 0.95)));
        st.setProperty('--color-up', cfg.color_up || '#00E676'); st.setProperty('--color-down', cfg.color_down || '#FF3B30');
        st.setProperty('--color-gold', cfg.color_gold || '#F59E0B'); st.setProperty('--marquee-sec', `${Engine.clampNum(cfg.marquee_speed_sec, 12, 90, 38)}s`);
        $('hud-title').textContent = cfg.hud_title || Engine.DEFAULT_CONFIG.hud_title;
        $('lb-sort-pill').textContent = cfg.leaderboard_sort === 'return_pct' ? '收益率' : '总资产';
        const gate = $('medal-gate-notice'), rm = String(cfg.room_medal_name || '').trim(), lv = Engine.clampNum(cfg.min_medal_level, 1, 40, 1);
        gate.classList.toggle('is-open', !cfg.require_fan_medal);
        gate.textContent = !cfg.require_fan_medal ? '全员开放参与 (免粉丝牌)' : ((rm ? `需佩戴「${rm}」粉丝牌参与` : '需佩戴粉丝牌参与') + (lv > 1 ? ` (Lv.${lv}+)` : ''));
    }

    const getMajorList = () => Engine.parseTickerList(cfg.marquee_major_tickers, Engine.DEFAULT_CONFIG.marquee_major_tickers, 12);
    const getFallbackWatch = () => { const l = Engine.parseTickerList(cfg.watchlist_tickers, Engine.DEFAULT_CONFIG.watchlist_tickers, 8); return l.length ? l : ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'SPY', 'QQQ', 'META', 'AMZN']; };
    const normRecentQuotes = (raw) => { if (!Array.isArray(raw)) return []; const out = [], s = new Set(); for (const r of raw) { if (out.length >= MAX_QUOTES) break; const sym = Engine.normalizeTicker(r); if (sym && !s.has(sym)) { s.add(sym); out.push(sym); } } return out; };
    const recordQuotedTicker = (s) => { const sym = Engine.normalizeTicker(s); if (!sym) return; recentQuotedTickers = normRecentQuotes([sym, ...recentQuotedTickers]); Dambo.storage.set('state', 'recent_quotes', recentQuotedTickers).catch(() => {}); };
    const getDynWatchEntries = () => Engine.computeDynamicWatchlist(accountsMap, market.quotesMap, recentQuotedTickers, getFallbackWatch(), 8);
    const getWatchlist = () => getDynWatchEntries().map((e) => e.symbol);
    const refreshWatchUniverse = () => { const w = getWatchlist(), hot = Engine.computeTopHotTickers(accountsMap, market.quotesMap, w, 12).map((h) => h.symbol); market.setWatchUniverse([focusScheduler.getState(Date.now()).currentFocus, ...w, ...hot, ...getMajorList()]); };

    const dirCls = (v, has = true) => (!has ? 'flat' : (v > 0.001 ? 'is-up' : (v < -0.001 ? 'is-down' : 'flat')));
    const guardBadge = (pri) => { const m = Engine.priorityToGuardMeta(pri); return m.priority > 0 ? el('span', `guard-badge ${m.cssClass}`, `${m.icon} ${m.label}`) : null; };
    function applyPriceChange(pEl, cEl, pBase, cBase, q) {
        if (q?.c > 0) { const dp = Number(q.dp || 0), d = Number(q.d || 0), cls = dirCls(dp, true); pEl.textContent = Engine.formatPrice(q.c); pEl.className = `${pBase} ${cls}`; cEl.textContent = `${d >= 0 ? '+' : ''}${d.toFixed(2)} (${Engine.formatPct(dp)})`; cEl.className = `${cBase} ${cls}`; return true; }
        pEl.textContent = '$--.--'; pEl.className = pBase; cEl.textContent = '--'; cEl.className = `${cBase} flat`; return false;
    }
    const applyRangeBar = (tEl, fEl, dEl, lo, hi, cur) => { const pct = `${((hi > lo ? Math.max(0, Math.min(1, (cur - lo) / (hi - lo))) : 0.5) * 100).toFixed(1)}%`; tEl.textContent = `${Engine.formatPrice(lo)} ~ ${Engine.formatPrice(hi)}`; fEl.style.width = pct; dEl.style.left = pct; };

    function showBanner(type, text) {
        clearTimeout(bannerTimerId); const dur = Engine.clampNum(cfg.banner_duration_sec, 2, 15, 5) * 1000;
        activeBanner = { type, text, expiresAt: Date.now() + dur }; renderBanner();
        bannerTimerId = setTimeout(() => { bannerTimerId = null; activeBanner = null; renderBanner(); }, dur);
    }
    function renderBanner() {
        const slot = $('alert-banner-slot');
        if (!activeBanner || Date.now() >= activeBanner.expiresAt) { slot.classList.add('hidden'); return slot.replaceChildren(); }
        slot.className = `alert-banner-slot ${activeBanner.type === 'liq' ? 'is-liq' : 'is-whale'}`;
        slot.replaceChildren(el('span', null, activeBanner.type === 'liq' ? '💥 爆仓警报' : '🐋 WHALE ALERT'), el('span', null, activeBanner.text));
    }
    function renderClockAndSession() {
        const sess = Engine.getUsMarketSession(Date.now(), cfg.market_session_override);
        $('market-session-pill').className = `session-pill is-${sess.code}`; $('market-session-text').textContent = sess.fullLabel; $('et-clock').textContent = `${sess.etTimeStr} ${sess.tzName}`;
    }
    function syncMarquee(trackEl, pool, syms, prevSig) {
        const sig = syms.join(',');
        if (sig !== prevSig) {
            pool.clear();
            if (!syms.length) trackEl.replaceChildren();
            else {
                const frag = document.createDocumentFragment();
                for (let pass = 0; pass < 2; pass++) for (const sym of syms) {
                    const pEl = el('span', 'mq-price tabular'), pctEl = el('span', 'mq-pct tabular');
                    frag.appendChild(el('div', 'mq-item', el('span', 'mq-sym', sym), pEl, pctEl));
                    (pool.get(sym) || (pool.set(sym, []), pool.get(sym))).push({ pEl, pctEl });
                }
                trackEl.replaceChildren(frag);
            }
        }
        for (const sym of syms) {
            const nodes = pool.get(sym); if (!nodes) continue;
            const q = market.getQuote(sym), has = Boolean(q?.c > 0), dp = has ? Number(q.dp || 0) : 0, dir = dirCls(dp, has);
            const pt = has ? Engine.formatPrice(q.c) : '$--.--', pct = has ? `${dp > 0 ? '▲' : (dp < 0 ? '▼' : '')}${Engine.formatPct(dp)}` : '--';
            nodes.forEach((n) => { n.pEl.textContent = pt; n.pctEl.textContent = pct; n.pctEl.className = `mq-pct tabular ${dir}`; });
        }
        return sig;
    }
    function renderMarquees() {
        majorSig = syncMarquee($('marquee-major-track'), marqueeNodePools.major, getMajorList(), majorSig);
        hotSig = syncMarquee($('marquee-hot-track'), marqueeNodePools.hot, Engine.computeTopHotTickers(accountsMap, market.quotesMap, getWatchlist(), 12).map((h) => h.symbol), hotSig);
    }
    function renderWatchlistGrid() {
        const entries = getDynWatchEntries().slice(0, 8), now = Date.now(), fState = focusScheduler.getState(now), rotMs = Engine.clampNum(cfg.focus_auto_rotate_sec, 3, 120, 10) * 1000;
        $('watchlist-grid').replaceChildren(...entries.filter((e) => e?.symbol).map((entry) => {
            const sym = entry.symbol, q = market.getQuote(sym), has = Boolean(q?.c > 0), dp = has ? Number(q.dp || 0) : 0;
            const isFocus = fState.currentFocus === sym, isLocked = isFocus && Boolean(fState.activeLock);
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'wl-spark');
            ChartLib.renderSparkline(svg, market.getSparklinePrices(sym), dp >= 0, cfg.color_up || '#00E676', cfg.color_down || '#FF3B30');
            const pct = isLocked && fState.activeLock.durationMs > 0 ? Math.max(0, Math.min(100, (fState.remainingMs / fState.activeLock.durationMs) * 100)) : (rotMs > 0 ? Math.max(0, Math.min(100, 100 - (Math.max(0, now - fState.lastRotateAt) / rotMs) * 100)) : 100);
            return el('div', `watchlist-card${isFocus ? ' is-focus' : ''}${isLocked ? ' is-locked' : ''}`,
                el('div', 'wl-top', el('span', 'wl-sym-wrap', entry.source && entry.source !== 'fallback' && el('span', { className: `wl-dot is-${entry.source}`, title: entry.source === 'both' ? '持仓 + 查股' : (entry.source === 'held' ? '玩家持仓' : '弹幕查股') }), el('span', 'wl-sym', sym)), el('span', `wl-pct tabular ${dirCls(dp, has)}`, has ? `${dp > 0 ? '+' : ''}${dp.toFixed(2)}%` : '--')),
                el('div', 'wl-bottom', el('span', 'wl-price tabular', has ? Engine.formatPrice(q.c) : '$--.--'), svg),
                isFocus && el('div', 'wl-focus-bar', el('div', { className: 'wl-focus-bar-fill', style: { width: `${pct.toFixed(1)}%` } })));
        }));
    }
    function renderFocusChartAndOverlays() {
        const now = Date.now(), fState = focusScheduler.getState(now), sym = fState.currentFocus, q = market.getQuote(sym);
        const displayName = q?.name || Engine.STOCK_DIRECTORY[sym]?.name || sym, roomStats = Engine.computeRoomSymbolStats(sym, accountsMap, market.quotesMap);
        $('focus-symbol').textContent = sym; $('focus-name').textContent = displayName;
        const lockPill = $('focus-lock-pill');
        if (fState.activeLock) {
            const lk = fState.activeLock;
            lockPill.className = `focus-lock-pill${lk.priority > 0 ? ' is-guard' : ''}`;
            lockPill.textContent = `${lk.guardMeta?.label ? `${lk.guardMeta.icon} ${lk.guardMeta.label} ` : ''}${lk.ownerName} 锁定 ${Math.ceil(fState.remainingMs / 1000)}s${fState.queueLength > 0 ? ` · 队列 ${fState.queueLength}` : ''}`;
        } else {
            lockPill.className = 'focus-lock-pill';
            lockPill.textContent = `${getDynWatchEntries().some((e) => e.source !== 'fallback') ? '持仓/查股轮换 ' : '自选自动轮换 '}${Engine.clampNum(cfg.focus_auto_rotate_sec, 3, 120, 10)}s`;
        }
        const hasQ = applyPriceChange($('focus-price'), $('focus-change'), 'focus-price tabular', 'focus-change tabular', q);
        $('hud-open').textContent = hasQ ? Engine.formatPrice(q.o) : '--'; $('hud-prev').textContent = hasQ ? Engine.formatPrice(q.pc) : '--';
        $('hud-high').textContent = hasQ ? Engine.formatPrice(q.h) : '--'; $('hud-low').textContent = hasQ ? Engine.formatPrice(q.l) : '--';
        $('hud-vol').textContent = hasQ ? Engine.formatVolume(q.volume) : '--';
        $('hud-avg-cost-wrap').classList.toggle('hidden', !(roomStats.overallAvgCost > 0));
        if (roomStats.overallAvgCost > 0) $('hud-avg-cost').textContent = Engine.formatPrice(roomStats.overallAvgCost);
        ChartLib.drawIntradayChart($('focus-chart-canvas'), { symbol: sym, quote: q, series: market.getSeries(sym), roomStats, colorUp: cfg.color_up || '#00E676', colorDown: cfg.color_down || '#FF3B30', colorGold: cfg.color_gold || '#F59E0B' });

        const showSuper = Boolean(fState.activeLock?.showSuperCard && fState.remainingMs > 0), sq = $('super-quote-overlay');
        sq.classList.toggle('hidden', !showSuper); if (!showSuper) return;
        const lk = fState.activeLock; sq.classList.toggle('is-guard-priority', lk.priority > 0);
        $('sq-symbol').textContent = sym; $('sq-name').textContent = displayName;
        $('sq-owner-badge').replaceChildren(guardBadge(lk.priority), el('span', null, lk.ownerName));
        $('sq-countdown').textContent = `${Math.max(1, Math.ceil(fState.remainingMs / 1000))}s`;
        if (applyPriceChange($('sq-price'), $('sq-change'), 'sq-price tabular', 'sq-change tabular', q)) {
            const hasExt = Boolean(q.extPrice > 0); $('sq-ext-pill').classList.toggle('hidden', !hasExt);
            if (hasExt) $('sq-ext-pill').textContent = `${q.extLabel || '盘前/盘后'} ${Engine.formatPrice(q.extPrice)}`;
            const dl = Number(q.l || q.c), dh = Number(q.h || q.c);
            applyRangeBar($('sq-day-range-text'), $('sq-day-fill'), $('sq-day-dot'), dl, dh, q.c);
            applyRangeBar($('sq-w52-range-text'), $('sq-w52-fill'), $('sq-w52-dot'), Number(q.w52Low || dl * 0.78), Number(q.w52High || dh * 1.24), q.c);
        }
        const hasRoom = roomStats.totalNotional > 0;
        $('sq-room-meta').textContent = hasRoom ? `多 ${roomStats.longPct}% (${roomStats.longHolders}人) / 空 ${roomStats.shortPct}% (${roomStats.shortHolders}人)` : '暂无直播间持仓 · 多 50% / 空 50%';
        $('sq-split-long').style.width = `${hasRoom ? roomStats.longPct : 50}%`; $('sq-split-short').style.width = `${hasRoom ? roomStats.shortPct : 50}%`;
        $('sq-progress-bar').style.width = `${(lk.durationMs > 0 ? Math.max(0, Math.min(100, (fState.remainingMs / lk.durationMs) * 100)) : 0).toFixed(1)}%`;
    }
    function renderBattleBar() {
        const sym = focusScheduler.getState(Date.now()).currentFocus, symSt = Engine.computeRoomSymbolStats(sym, accountsMap, market.quotesMap), useSym = symSt.totalNotional > 0;
        const st = useSym ? symSt : Engine.computeGlobalBattleStats(accountsMap, market.quotesMap);
        const lLbl = document.querySelector('.battle-long .battle-label'), sLbl = document.querySelector('.battle-short .battle-label');
        if (lLbl) lLbl.textContent = useSym ? `${sym} 做多` : '全服做多'; if (sLbl) sLbl.textContent = useSym ? `${sym} 做空` : '全服做空';
        $('battle-long-val').textContent = `${Engine.formatUsd(useSym ? st.longNotional : st.totalLongUsd, true)} (${st.longPct.toFixed(1)}%)`;
        $('battle-short-val').textContent = `(${st.shortPct.toFixed(1)}%) ${Engine.formatUsd(useSym ? st.shortNotional : st.totalShortUsd, true)}`;
        $('battle-long-fill').style.width = `${st.longPct.toFixed(1)}%`; $('battle-short-fill').style.width = `${st.shortPct.toFixed(1)}%`; $('battle-divider').style.left = `${st.longPct.toFixed(1)}%`;
    }
    function renderPosCardOverlay() {
        const state = posCardQueue.getState(Date.now()), slot = $('pos-card-overlay');
        if (!state.activeCard || state.remainingMs <= 0) { slot.classList.add('hidden'); return slot.replaceChildren(); }
        const card = state.activeCard, m = card.metrics, av = Object.assign(Dambo.utils.createAvatar(card.face || '', 'pos-avatar'), { alt: card.name });
        const box = (k, v, cls = '') => el('div', null, el('span', 'pos-metric-k', k), el('span', `pos-metric-v tabular ${cls}`.trim(), v));
        const rows = m.holdings.length ? m.holdings.slice(0, 4).map((h) => el('div', 'pos-holding-row', el('span', h.side === 'short' ? 'is-down' : 'is-up', `${h.side === 'short' ? '[空] ' : '[多] '}${h.ticker} ×${Engine.formatShares(h.shares)}`), el('span', 'tabular', `市值 ${Engine.formatUsd(h.notional)}`), el('span', `tabular ${h.unrealizedPnl >= 0 ? 'is-up' : 'is-down'}`, `${Engine.formatSignedUsd(h.unrealizedPnl)} (${Engine.formatPct(h.pnlPct)})`))) : [el('div', 'pos-holding-row', '当前空仓观望 · 100% 现金持有中')];
        slot.classList.remove('hidden');
        slot.replaceChildren(
            el('div', 'pos-card-head', el('div', 'pos-card-user', av, guardBadge(card.priority), el('span', 'pos-uname', card.name)), el('span', 'pos-rank-pill tabular', `全服第 #${card.rank} · ${Math.ceil(state.remainingMs / 1000)}s`)),
            el('div', 'pos-summary-grid', box('总资产', Engine.formatUsd(m.totalEquity), 'is-gold'), box('可用现金', Engine.formatUsd(m.cash)), box('总收益率', Engine.formatPct(m.pnlPct), dirCls(m.pnlPct))),
            el('div', 'pos-holdings-list', ...rows), el('div', 'pos-progress-track', el('div', { className: 'pos-progress-bar', style: { width: `${(card.durationMs > 0 ? Math.max(0, Math.min(100, (state.remainingMs / card.durationMs) * 100)) : 0).toFixed(1)}%` } })),
        );
    }
    function renderLeaderboard() {
        const limit = Math.round(Engine.clampNum(cfg.leaderboard_top_n, 5, 8, 6)), ranked = Engine.computeLeaderboard(accountsMap, market.quotesMap, cfg);
        $('lb-stats-text').textContent = `${ranked.length} 位交易员`;
        if (!ranked.length) return $('leaderboard-list').replaceChildren(el('li', 'empty-state', `佩戴粉丝牌发送“开户(open)”领取 ${Engine.formatUsd(cfg.initial_balance)} 虚拟美元入榜`));
        $('leaderboard-list').replaceChildren(...ranked.slice(0, limit).map((r) => {
            const av = Object.assign(Dambo.utils.createAvatar(r.face || '', 'lb-avatar'), { alt: r.name }), h = r.holdings.length ? r.holdings[holdingRotateTick % r.holdings.length] : null;
            return el('li', `lb-row${r.rank === 1 ? ' rank-1' : ''}`, el('span', 'lb-rank tabular', r.rank === 1 ? '👑1' : `#${r.rank}`), av,
                el('div', 'lb-identity', el('div', 'lb-name-line', guardBadge(r.guardPriority), el('span', 'lb-name', r.name)), el('span', `lb-holding-pill tabular${h ? (h.unrealizedPnl >= 0 ? ' is-up' : ' is-down') : ''}`, h ? `重仓[${h.side === 'short' ? '空' : '多'}] ${h.ticker} ${Engine.formatUsd(h.notional, true)} (${Engine.formatPct(h.pnlPct)})` : `现金持币 ${Engine.formatUsd(r.cash, true)}`)),
                el('div', 'lb-numbers', el('span', 'lb-equity tabular', Engine.formatUsd(r.totalEquity)), el('span', `lb-ret tabular ${dirCls(r.pnlPct)}`, Engine.formatPct(r.pnlPct))));
        }));
    }
    const FEED_TAGS = { liq: ['爆仓', 'is-liq'], open: ['开户', 'is-open'], bal: ['资产', 'is-bal'], sell: ['卖出', 'is-sell'], short: ['做空', 'is-short'], cover: ['平空', 'is-cover'], quote: ['查股', 'is-quote'], pos: ['持仓', 'is-pos'] };
    function renderTimeSales() {
        $('ts-count-text').textContent = `${timeSales.length} 条流水`;
        if (!timeSales.length) return $('time-sales-list').replaceChildren(el('li', 'empty-state', '等待佩戴粉丝牌玩家发送交易或查股指令…'));
        $('time-sales-list').replaceChildren(...timeSales.slice(0, 10).map((ev) => {
            const [tt, tc] = ev.type === 'buy' ? [ev.isAllIn ? '梭哈' : '买入', 'is-buy'] : (FEED_TAGS[ev.type] || FEED_TAGS.pos);
            return el('li', `ts-row type-${ev.type}${ev.ok === false ? ' is-fail' : ''}`, el('span', 'ts-time tabular', formatClockTime(ev.ts)), el('span', `ts-tag ${tc}`, tt), guardBadge(ev.priority),
                el('div', 'ts-body', el('span', 'ts-name', ev.name || '观众'), el('span', 'ts-summary', ev.summary || '')), ev.snapshotText && el('span', 'ts-snapshot tabular', ev.snapshotText));
        }));
    }
    const renderAll = () => { renderClockAndSession(); renderMarquees(); renderWatchlistGrid(); renderFocusChartAndOverlays(); renderBattleBar(); renderPosCardOverlay(); renderLeaderboard(); renderTimeSales(); renderBanner(); };
    const scheduleRender = () => { if (!renderRaf) { renderRaf = true; requestAnimationFrame(() => { renderRaf = false; renderAll(); }); } };

    function pushFeedEvent(ev) {
        timeSales.unshift(ev); if (timeSales.length > MAX_FEED) timeSales.length = MAX_FEED;
        Dambo.topics.publish('trade_feed', ev, { public: true, description: '美股实盘 HUD 弹幕成交流水' }).catch(() => {});
        Dambo.memory.set('runtime', 'recent_feed', timeSales.slice(0, 30)).catch(() => {});
        scheduleRender(); scheduleRuntimeSync();
    }
    function scheduleQuotesMemorySync() {
        if (quotesTimer !== null) return;
        quotesTimer = setTimeout(() => {
            quotesTimer = null; const out = {}; let n = 0;
            market.quotesMap.forEach((q, s) => { if (n < 40) { out[s] = { symbol: q.symbol, name: q.name, c: q.c, pc: q.pc, dp: q.dp, h: q.h, l: q.l, o: q.o, source: q.source, fetchedAt: q.fetchedAt }; n++; } });
            if (n > 0) Dambo.memory.mset('quotes', out).catch(() => {});
        }, 1200);
    }
    function scheduleRuntimeSync() {
        if (runtimeTimer !== null) return;
        runtimeTimer = setTimeout(() => {
            runtimeTimer = null; const fs = focusScheduler.getState(Date.now());
            Dambo.memory.mset('runtime', { telemetry: market.getTelemetry(), focus: { currentFocus: fs.currentFocus, activeLock: fs.activeLock, queueLength: fs.queueLength, queue: fs.queue.slice(0, 8) }, leaderboard: Engine.computeLeaderboard(accountsMap, market.quotesMap, cfg).slice(0, 20), battle: Engine.computeGlobalBattleStats(accountsMap, market.quotesMap), recent_feed: timeSales.slice(0, 30), updated_at: Date.now() }).catch(() => {});
        }, 450);
    }

    function learnGuardFromEvent(item) {
        const pri = item && typeof item === 'object' ? Engine.mapBiliGuardToPriority(item.guard_level) : 0; if (pri <= 0) return;
        const k = Engine.accountKeyForPlayer(item), ex = guardCacheMap.get(k);
        if (!ex || ex.priority !== pri || (item.uname && ex.name !== item.uname)) { const rec = { uid: Number(item.uid || 0), name: String(item.uname || '观众'), priority: pri, biliLevel: Number(item.guard_level), updated_at: Date.now() }; guardCacheMap.set(k, rec); Dambo.storage.set('guards', k, rec).catch(() => {}); }
        const acct = accountsMap.get(k); if (acct && acct.guard_priority !== pri) { acct.guard_priority = pri; accountsMap.set(k, acct); Dambo.storage.set('accounts', k, acct).catch(() => {}); }
    }
    function handleLiquidationBatch(events) {
        events.forEach((ev, i) => {
            accountsMap.set(ev.acctKey, ev.account); Dambo.storage.set('accounts', ev.acctKey, ev.account).catch(() => {});
            pushFeedEvent({ id: `liq_${ev.acctKey}_${ev.ts}_${i}`, type: 'liq', ok: true, uid: ev.account.uid, name: ev.account.name, priority: ev.priority, ticker: ev.ticker, summary: `强平 ${ev.ticker} ×${Engine.formatShares(ev.shares)} @ ${Engine.formatPrice(ev.markPrice)} · 亏损 ${Engine.formatUsd(Math.abs(ev.loss))}`, snapshotText: ev.snapshotText, ts: ev.ts });
            showBanner('liq', `${ev.account.name} 做空 ${ev.ticker} 触发强平 @ ${Engine.formatPrice(ev.markPrice)} · 损失 ${Engine.formatUsd(Math.abs(ev.loss))}`);
        });
        refreshWatchUniverse(); scheduleRender();
    }
    const emitFeed = (ctx, type, ok, summary, extra = {}) => pushFeedEvent({ id: `${type}_${ctx.acctKey}_${Date.now()}`, type, ok, uid: ctx.acct.uid, name: ctx.acct.name, priority: ctx.priority, summary, ts: Date.now(), ...extra });

    const CMD_HANDLERS = {
        async open(ctx) {
            if (ctx.needPersist) { accountsMap.set(ctx.acctKey, ctx.acct); await Dambo.storage.set('accounts', ctx.acctKey, ctx.acct); emitFeed(ctx, 'open', true, `开户成功！获赠虚拟美元 ${Engine.formatUsd(ctx.acct.initial_balance)}`, { snapshotText: `现金 ${Engine.formatUsd(ctx.acct.cash)}` }); }
            else { const m = Engine.computeAccountMetrics(ctx.acct, market.quotesMap, cfg); emitFeed(ctx, 'open', true, `已有账户 · 总资产 ${Engine.formatUsd(m.totalEquity)} (${Engine.formatPct(m.pnlPct)})`, { snapshotText: `现金 ${Engine.formatUsd(m.cash)}` }); }
            scheduleRender();
        },
        async pos(ctx) {
            if (ctx.needPersist) { accountsMap.set(ctx.acctKey, ctx.acct); await Dambo.storage.set('accounts', ctx.acctKey, ctx.acct); }
            const ranked = Engine.computeLeaderboard(accountsMap, market.quotesMap, cfg), rank = ranked.find((r) => r.key === ctx.acctKey)?.rank || ranked.length, m = Engine.computeAccountMetrics(ctx.acct, market.quotesMap, cfg);
            posCardQueue.push({ acctKey: ctx.acctKey, uid: ctx.acct.uid, name: ctx.acct.name, face: ctx.acct.face, priority: ctx.priority, rank, metrics: m }, Date.now(), cfg);
            const snap = ctx.cmd.kind === 'bal' ? `现金 ${Engine.formatUsd(m.cash)} · 持仓净值 ${Engine.formatUsd(m.longMarketVal + m.shortEquityVal)}` : `${m.holdings.length ? m.holdings.slice(0, 2).map((h) => `${h.side === 'short' ? '空' : '多'}${h.ticker}×${Engine.formatShares(h.shares)}`).join(' ') : '空仓'} · 现金 ${Engine.formatUsd(m.cash)}`;
            emitFeed(ctx, ctx.cmd.kind, true, `第#${rank} · 总资产 ${Engine.formatUsd(m.totalEquity)} (${Engine.formatPct(m.pnlPct)})`, { snapshotText: snap }); scheduleRender();
        },
        async quote(ctx) {
            const qr = await market.ensureQuote(ctx.cmd.ticker, { withMetrics: true }); if (!qr.ok) return emitFeed(ctx, 'quote', false, `查股 ${ctx.cmd.ticker} 失败：${qr.reason}`);
            recordQuotedTicker(ctx.cmd.ticker);
            const fr = focusScheduler.requestFocus({ symbol: ctx.cmd.ticker, kind: 'quote', showSuperCard: true, priority: ctx.priority, ownerUid: ctx.acct.uid, ownerName: ctx.acct.name, ownerFace: ctx.acct.face }, Date.now(), cfg);
            emitFeed(ctx, 'quote', true, `查股 ${ctx.cmd.ticker} ${Engine.formatPrice(qr.quote.c)} (${Engine.formatPct(qr.quote.dp)})${fr.activated ? (fr.preempted ? ' [高权抢占切屏]' : ' [已锁定主图]') : ` [排队#${fr.queuePos}]`}`, { ticker: ctx.cmd.ticker });
            refreshWatchUniverse(); scheduleRender();
        },
        async trade(ctx) {
            const { cmd, acct, acctKey, priority } = ctx;
            if (!cfg.allow_trading_when_closed && Engine.getUsMarketSession(Date.now(), cfg.market_session_override).code === 'closed') return emitFeed(ctx, cmd.kind, false, '当前美股已闭市，暂未开放非盘中模拟交易');
            const qr = await market.ensureQuote(cmd.ticker, { forceFresh: false }); if (!qr.ok) return emitFeed(ctx, cmd.kind, false, `${cmd.ticker} 下单失败：${qr.reason}`);
            const er = Engine.executeTrade(acct, cmd, qr.quote.c, cfg, Date.now()); if (!er.ok) return emitFeed(ctx, cmd.kind, false, er.reason);
            accountsMap.set(acctKey, er.account); await Dambo.storage.set('accounts', acctKey, er.account);
            focusScheduler.requestFocus({ symbol: cmd.ticker, kind: 'trade', showSuperCard: false, priority, ownerUid: acct.uid, ownerName: acct.name, ownerFace: acct.face }, Date.now(), cfg);
            const tr = er.trade; emitFeed(ctx, tr.kind, true, tr.summary, { isAllIn: tr.isAllIn, ticker: tr.ticker, snapshotText: tr.snapshotText });
            if (tr.isWhale) showBanner('whale', `${acct.name} ${tr.kind === 'short' ? '巨额做空' : (tr.isAllIn ? '全仓梭哈' : '巨鲸大单买入')} ${tr.ticker} ${Engine.formatUsd(tr.notional)} @ ${Engine.formatPrice(tr.price)}`);
            refreshWatchUniverse(); scheduleRender();
        },
    };
    CMD_HANDLERS.bal = CMD_HANDLERS.pos;

    async function processPlayerCommand(item, cmd, opts = {}) {
        const acctKey = Engine.accountKeyForPlayer(item), now = Date.now();
        if (!opts.bypassCooldown) { if (now - (cooldownMap.get(acctKey) || 0) < Engine.clampNum(cfg.trade_cooldown_ms, 0, 15000, 1500) || busySet.has(acctKey)) return; cooldownMap.set(acctKey, now); }
        busySet.add(acctKey);
        try {
            const priority = Engine.resolvePlayerPriority(item, guardCacheMap, guardOverrideMap);
            let acct = accountsMap.get(acctKey), needPersist = false;
            if (!acct || typeof acct !== 'object') { acct = Engine.createInitialAccount(item, priority, cfg, now); needPersist = true; }
            else {
                acct = JSON.parse(JSON.stringify(acct));
                if (item.uname) acct.name = item.uname; if (item.face) acct.face = item.face; if (item.medal_name) acct.medal_name = item.medal_name; if (item.medal_level) acct.medal_level = Number(item.medal_level);
                acct.guard_priority = priority; if (!acct.positions || typeof acct.positions !== 'object') acct.positions = {};
            }
            await (CMD_HANDLERS[cmd.kind] || CMD_HANDLERS.trade)({ item, cmd, acct, acctKey, priority, needPersist });
        } catch (err) { console.error('[us-stock-hud] command error:', err); } finally { busySet.delete(acctKey); }
    }
    function handleIncomingChatEvent(item, opts) {
        if (!item || typeof item !== 'object') return;
        learnGuardFromEvent(item);
        const cmd = Engine.parseDanmakuCommand(item.content || '');
        if (cmd && Engine.checkFanMedalGate(item, cfg, currentRoomId, Engine.resolvePlayerPriority(item, guardCacheMap, guardOverrideMap)).allowed) processPlayerCommand(item, cmd, opts);
    }

    const fillMap = (m, obj, fn) => { m.clear(); Object.entries(obj || {}).forEach(([k, v]) => { if (v != null) m.set(k, fn ? fn(v) : v); }); };
    const applyMapEv = (m, ev, fn) => {
        if (!ev) return false;
        if (ev.op === 'clear') { m.clear(); return true; }
        if (ev.op === 'delete' && Array.isArray(ev.keys)) { ev.keys.forEach((k) => m.delete(k)); return true; }
        if (ev.values && typeof ev.values === 'object') { Object.entries(ev.values).forEach(([k, v]) => { if (v != null) m.set(k, fn ? fn(v) : v); }); return true; }
        return false;
    };
    const syncAll = () => { refreshWatchUniverse(); scheduleRender(); scheduleRuntimeSync(); };
    const loadConfigAndApply = async () => { cfg = applyQueryOverrides(await Dambo.config.get().catch(() => ({}))); applyVisualConfig(); market.setConfig(cfg); refreshWatchUniverse(); scheduleRender(); };
    async function hydrateStorage() {
        const [accts, guards, overrides, quotes, feed, recQuotes] = await Promise.all([Dambo.storage.list('accounts').catch(() => ({})), Dambo.storage.list('guards').catch(() => ({})), Dambo.storage.list('guard_overrides').catch(() => ({})), Dambo.memory.list('quotes').catch(() => ({})), Dambo.memory.get('runtime', 'recent_feed').catch(() => null), Dambo.storage.get('state', 'recent_quotes').catch(() => null)]);
        fillMap(accountsMap, accts); fillMap(guardCacheMap, guards); fillMap(guardOverrideMap, overrides, Number); market.hydrateQuotes(quotes || {});
        if (Array.isArray(feed)) timeSales = feed.slice(0, MAX_FEED);
        recentQuotedTickers = normRecentQuotes(recQuotes);
        const w = getWatchlist(), fs = focusScheduler.getState(Date.now());
        if (!fs.activeLock && w.length && !w.includes(fs.currentFocus)) focusScheduler.reset(w[0]);
        refreshWatchUniverse(); scheduleRender();
    }

    const CTRL = {
        sim_danmaku: (c) => c.item && handleIncomingChatEvent(c.item, { bypassCooldown: true }),
        pin_focus: (c) => { if (!c.symbol) return; focusScheduler.setManualFocus(c.symbol, Date.now(), cfg); market.ensureQuote(c.symbol, { withMetrics: true }).catch(() => {}); syncAll(); },
        price_shock: (c) => { if (!c.symbol) return; const q = market.simulatePriceShock(c.symbol, Number(c.pct || 0)); if (!q) return; const liq = Engine.checkLiquidationsForSymbol(c.symbol, q.c, accountsMap, cfg, Date.now()); if (liq.length) handleLiquidationBatch(liq); scheduleRender(); scheduleRuntimeSync(); },
        clear_feed: () => { timeSales = []; Dambo.memory.set('runtime', 'recent_feed', []).catch(() => {}); scheduleRender(); scheduleRuntimeSync(); },
    };
    Dambo.config.watch(loadConfigAndApply);
    Dambo.storage.watch('accounts', (ev) => {
        if (ev?.op === 'clear') { accountsMap.clear(); posCardQueue.clear(); recentQuotedTickers = []; Dambo.storage.set('state', 'recent_quotes', []).catch(() => {}); return syncAll(); }
        if (applyMapEv(accountsMap, ev)) return syncAll();
        Dambo.storage.list('accounts').then((all) => { fillMap(accountsMap, all); syncAll(); }).catch(() => {});
    });
    Dambo.storage.watch('state', (ev) => {
        if (ev?.op === 'clear' || (ev?.op === 'delete' && ev.keys?.includes('recent_quotes'))) { recentQuotedTickers = []; syncAll(); }
        else if (ev?.values && Object.prototype.hasOwnProperty.call(ev.values, 'recent_quotes')) { recentQuotedTickers = normRecentQuotes(ev.values.recent_quotes); syncAll(); }
    });
    Dambo.storage.watch('guard_overrides', (ev) => applyMapEv(guardOverrideMap, ev, Number));
    Dambo.memory.watch('control', (ev) => { const c = ev?.values?.command; if (c && typeof c === 'object') CTRL[c.action]?.(c); });

    const client = Dambo.connect({ channel: 'feed', url: Dambo.utils.getQueryParam('ws') || undefined, replaySnapshot: false, showLike: false });
    client.on('room_state', (rs) => { if (Number(rs?.room_id) > 0) currentRoomId = Number(rs.room_id); });
    client.on('snapshot', (snap) => { if (Number(snap?.room_id) > 0) currentRoomId = Number(snap.room_id); snap?.items?.forEach?.(learnGuardFromEvent); scheduleRender(); });
    client.on('event', (item, meta) => { if (!item || meta?.isSnapshot) return; learnGuardFromEvent(item); if (item.kind === 'chat') handleIncomingChatEvent(item, { bypassCooldown: false }); });

    let lastRotAt = Date.now();
    setInterval(() => {
        const now = Date.now(), fTick = focusScheduler.tick(now, getWatchlist(), cfg); posCardQueue.tick(now, cfg);
        if (fTick.changed) { refreshWatchUniverse(); scheduleRuntimeSync(); }
        renderClockAndSession(); renderWatchlistGrid(); renderFocusChartAndOverlays(); renderPosCardOverlay();
        if (now - lastRotAt >= Engine.clampNum(cfg.holding_rotate_sec, 1.5, 15, 3.5) * 1000) { lastRotAt = now; holdingRotateTick += 1; renderLeaderboard(); }
    }, 500);
    if (typeof ResizeObserver === 'function' && $('focus-chart-canvas')?.parentElement) new ResizeObserver(scheduleRender).observe($('focus-chart-canvas').parentElement);
    window.addEventListener('resize', scheduleRender);
    Promise.all([loadConfigAndApply(), hydrateStorage()]).then(() => { scheduleRender(); scheduleRuntimeSync(); });
})();
