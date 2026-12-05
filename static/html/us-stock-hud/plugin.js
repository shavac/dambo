(function () {
    'use strict';

    const Engine = window.UsStockEngine;
    const MarketLib = window.UsStockMarket;
    const ChartLib = window.UsStockChart;
    const el = Dambo.utils.el;
    const $ = (id) => document.getElementById(id);

    const dom = {
        hudTitle: $('hud-title'), sessionPill: $('market-session-pill'), sessionText: $('market-session-text'),
        etClock: $('et-clock'), marqueeMajor: $('marquee-major-track'), marqueeHot: $('marquee-hot-track'),
        watchlistGrid: $('watchlist-grid'), focusSymbol: $('focus-symbol'), focusName: $('focus-name'),
        focusLockPill: $('focus-lock-pill'), focusPrice: $('focus-price'), focusChange: $('focus-change'),
        alertBanner: $('alert-banner-slot'), hudOpen: $('hud-open'), hudPrev: $('hud-prev'),
        hudHigh: $('hud-high'), hudLow: $('hud-low'), hudVol: $('hud-vol'),
        hudAvgCostWrap: $('hud-avg-cost-wrap'), hudAvgCost: $('hud-avg-cost'), focusCanvas: $('focus-chart-canvas'),
        sqOverlay: $('super-quote-overlay'), sqSymbol: $('sq-symbol'), sqName: $('sq-name'),
        sqOwnerBadge: $('sq-owner-badge'), sqCountdown: $('sq-countdown'), sqPrice: $('sq-price'),
        sqChange: $('sq-change'), sqExtPill: $('sq-ext-pill'), sqDayText: $('sq-day-range-text'),
        sqDayFill: $('sq-day-fill'), sqDayDot: $('sq-day-dot'), sqW52Text: $('sq-w52-range-text'),
        sqW52Fill: $('sq-w52-fill'), sqW52Dot: $('sq-w52-dot'), sqRoomMeta: $('sq-room-meta'),
        sqSplitLong: $('sq-split-long'), sqSplitShort: $('sq-split-short'), sqProgress: $('sq-progress-bar'),
        battleLongLabel: document.querySelector('.battle-long .battle-label'),
        battleShortLabel: document.querySelector('.battle-short .battle-label'),
        battleLongVal: $('battle-long-val'), battleShortVal: $('battle-short-val'),
        battleLongFill: $('battle-long-fill'), battleShortFill: $('battle-short-fill'), battleDivider: $('battle-divider'),
        lbSortPill: $('lb-sort-pill'), lbStatsText: $('lb-stats-text'), posCard: $('pos-card-overlay'),
        lbList: $('leaderboard-list'), tsCount: $('ts-count-text'), tsList: $('time-sales-list'),
        medalGate: $('medal-gate-notice'),
    };

    const MAX_FEED_ITEMS = 40, MAX_RECENT_QUOTES = 24;
    let cfg = { ...Engine.DEFAULT_CONFIG }, currentRoomId = 0;
    const accountsMap = new Map(), guardCacheMap = new Map(), guardOverrideMap = new Map(), cooldownMap = new Map(), busySet = new Set();
    let recentQuotedTickers = [], timeSales = [], holdingRotateTick = 0, activeBanner = null, bannerTimerId = null;
    const focusScheduler = Engine.createFocusScheduler('NVDA'), posCardQueue = Engine.createPosCardQueue();
    let majorSymbolsSig = '', hotSymbolsSig = '', renderRafPending = false, runtimeSyncTimer = null, quotesSyncTimer = null;
    const marqueeNodePools = { major: new Map(), hot: new Map() };

    const market = MarketLib.createMarketEngine({
        onQuoteUpdate(sym, quote) {
            const liqEvents = Engine.checkLiquidationsForSymbol(sym, quote.c, accountsMap, cfg, Date.now());
            if (liqEvents.length) handleLiquidationBatch(liqEvents);
            scheduleRender();
            scheduleQuotesMemorySync();
            scheduleRuntimeSync();
        },
        onStatusChange: () => scheduleRuntimeSync(),
    });

    // -------------------------------------------------------------------------
    // Config & Universe Helpers
    // -------------------------------------------------------------------------
    function applyQueryOverrides(rawCfg) {
        const merged = { ...Engine.DEFAULT_CONFIG, ...(rawCfg || {}) };
        const qpBg = Dambo.utils.getQueryParam('bg_mode');
        if (qpBg === 'solid' || qpBg === 'glass' || qpBg === 'transparent') merged.bg_mode = qpBg;
        if (Dambo.utils.getQueryBool('transparent', false)) merged.bg_mode = 'transparent';
        const qpOp = Dambo.utils.getQueryParam('bg_opacity');
        if (qpOp !== null && Number.isFinite(Number(qpOp))) merged.bg_opacity = Engine.clampNum(qpOp, 0, 1, merged.bg_opacity);
        return merged;
    }

    function applyVisualConfig() {
        document.body.classList.remove('bg-solid', 'bg-glass', 'bg-transparent');
        const mode = cfg.bg_mode === 'glass' || cfg.bg_mode === 'transparent' ? cfg.bg_mode : 'solid';
        document.body.classList.add(`bg-${mode}`);
        const st = document.documentElement.style;
        st.setProperty('--bg-opacity', String(Engine.clampNum(cfg.bg_opacity, 0, 1, 0.95)));
        st.setProperty('--color-up', cfg.color_up || '#00E676');
        st.setProperty('--color-down', cfg.color_down || '#FF3B30');
        st.setProperty('--color-gold', cfg.color_gold || '#F59E0B');
        st.setProperty('--marquee-sec', `${Engine.clampNum(cfg.marquee_speed_sec, 12, 90, 38)}s`);

        dom.hudTitle.textContent = cfg.hud_title || Engine.DEFAULT_CONFIG.hud_title;
        dom.lbSortPill.textContent = cfg.leaderboard_sort === 'return_pct' ? '收益率' : '总资产';

        if (!cfg.require_fan_medal) {
            dom.medalGate.textContent = '全员开放参与 (免粉丝牌)';
            dom.medalGate.classList.add('is-open');
        } else {
            const roomMedal = String(cfg.room_medal_name || '').trim();
            const lvMin = Engine.clampNum(cfg.min_medal_level, 1, 40, 1);
            dom.medalGate.textContent = (roomMedal ? `需佩戴「${roomMedal}」粉丝牌参与` : '需佩戴粉丝牌参与') + (lvMin > 1 ? ` (Lv.${lvMin}+)` : '');
            dom.medalGate.classList.remove('is-open');
        }
    }

    const getMajorMarqueeList = () => Engine.parseTickerList(cfg.marquee_major_tickers, Engine.DEFAULT_CONFIG.marquee_major_tickers, 12);
    const getFallbackWatchlist = () => {
        const list = Engine.parseTickerList(cfg.watchlist_tickers, Engine.DEFAULT_CONFIG.watchlist_tickers, 8);
        return list.length ? list : ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'SPY', 'QQQ', 'META', 'AMZN'];
    };

    function normalizeRecentQuotesList(rawList) {
        if (!Array.isArray(rawList)) return [];
        const out = [];
        const seen = new Set();
        for (const raw of rawList) {
            if (out.length >= MAX_RECENT_QUOTES) break;
            const sym = Engine.normalizeTicker(raw);
            if (sym && !seen.has(sym)) { seen.add(sym); out.push(sym); }
        }
        return out;
    }

    function recordQuotedTicker(symbol) {
        const sym = Engine.normalizeTicker(symbol);
        if (!sym) return;
        recentQuotedTickers = normalizeRecentQuotesList([sym, ...recentQuotedTickers]);
        Dambo.storage.set('state', 'recent_quotes', recentQuotedTickers).catch(() => {});
    }

    const getDynamicWatchlistEntries = () => Engine.computeDynamicWatchlist(accountsMap, market.quotesMap, recentQuotedTickers, getFallbackWatchlist(), 8);
    const getWatchlist = () => getDynamicWatchlistEntries().map((e) => e.symbol);

    function refreshWatchUniverse() {
        const watch = getWatchlist();
        const hot = Engine.computeTopHotTickers(accountsMap, market.quotesMap, watch, 12).map((h) => h.symbol);
        const focus = focusScheduler.getState(Date.now()).currentFocus;
        market.setWatchUniverse([focus, ...watch, ...hot, ...getMajorMarqueeList()]);
    }

    // -------------------------------------------------------------------------
    // UI Helpers
    // -------------------------------------------------------------------------
    const dirClassOf = (val, hasVal = true) => (!hasVal ? 'flat' : (val > 0.001 ? 'is-up' : (val < -0.001 ? 'is-down' : 'flat')));

    function createGuardBadge(priority) {
        const meta = Engine.priorityToGuardMeta(priority);
        return meta.priority > 0 ? el('span', `guard-badge ${meta.cssClass}`, `${meta.icon} ${meta.label}`) : null;
    }

    function formatShortClock(tsMs) {
        const d = new Date(tsMs || Date.now());
        return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    }

    function applyPriceChange(priceEl, changeEl, priceBaseCls, changeBaseCls, q) {
        if (q && q.c > 0) {
            const dp = Number(q.dp || 0);
            const dVal = Number(q.d || 0);
            const cls = dirClassOf(dp, true);
            priceEl.textContent = Engine.formatPrice(q.c);
            priceEl.className = `${priceBaseCls} ${cls}`;
            changeEl.textContent = `${dVal >= 0 ? '+' : ''}${dVal.toFixed(2)} (${Engine.formatPct(dp)})`;
            changeEl.className = `${changeBaseCls} ${cls}`;
            return true;
        }
        priceEl.textContent = '$--.--';
        priceEl.className = priceBaseCls;
        changeEl.textContent = '--';
        changeEl.className = `${changeBaseCls} flat`;
        return false;
    }

    function applyRangeBar(textEl, fillEl, dotEl, low, high, cur) {
        const ratio = high > low ? Math.max(0, Math.min(1, (cur - low) / (high - low))) : 0.5;
        const pct = `${(ratio * 100).toFixed(1)}%`;
        textEl.textContent = `${Engine.formatPrice(low)} ~ ${Engine.formatPrice(high)}`;
        fillEl.style.width = pct;
        dotEl.style.left = pct;
    }

    function showBanner(type, text) {
        if (bannerTimerId !== null) clearTimeout(bannerTimerId);
        const durMs = Engine.clampNum(cfg.banner_duration_sec, 2, 15, 5) * 1000;
        activeBanner = { type, text, expiresAt: Date.now() + durMs };
        renderBanner();
        bannerTimerId = setTimeout(() => { bannerTimerId = null; activeBanner = null; renderBanner(); }, durMs);
    }

    function renderBanner() {
        if (!activeBanner || Date.now() >= activeBanner.expiresAt) {
            dom.alertBanner.classList.add('hidden');
            dom.alertBanner.replaceChildren();
            return;
        }
        dom.alertBanner.className = `alert-banner-slot ${activeBanner.type === 'liq' ? 'is-liq' : 'is-whale'}`;
        dom.alertBanner.replaceChildren(
            el('span', null, activeBanner.type === 'liq' ? '💥 爆仓警报' : '🐋 WHALE ALERT'),
            el('span', null, activeBanner.text),
        );
    }

    // -------------------------------------------------------------------------
    // Render Functions
    // -------------------------------------------------------------------------
    function renderClockAndSession() {
        const sess = Engine.getUsMarketSession(Date.now(), cfg.market_session_override);
        dom.sessionPill.className = `session-pill is-${sess.code}`;
        dom.sessionText.textContent = sess.fullLabel;
        dom.etClock.textContent = `${sess.etTimeStr} ${sess.tzName}`;
    }

    function buildMarqueeTrack(trackEl, poolMap, symbols) {
        poolMap.clear();
        if (!symbols?.length) return trackEl.replaceChildren();
        const frag = document.createDocumentFragment();
        for (let pass = 0; pass < 2; pass++) {
            for (const sym of symbols) {
                const priceEl = el('span', 'mq-price tabular');
                const pctEl = el('span', 'mq-pct tabular');
                frag.appendChild(el('div', 'mq-item', el('span', 'mq-sym', sym), priceEl, pctEl));
                if (!poolMap.has(sym)) poolMap.set(sym, []);
                poolMap.get(sym).push({ priceEl, pctEl });
            }
        }
        trackEl.replaceChildren(frag);
    }

    function updateMarqueeValues(poolMap, symbols) {
        for (const sym of symbols) {
            const nodes = poolMap.get(sym);
            if (!nodes) continue;
            const q = market.getQuote(sym);
            const hasPrice = Boolean(q && Number(q.c) > 0);
            const dp = hasPrice ? Number(q.dp || 0) : 0;
            const dir = dirClassOf(dp, hasPrice);
            const priceText = hasPrice ? Engine.formatPrice(q.c) : '$--.--';
            const pctText = hasPrice ? `${dp > 0 ? '▲' : (dp < 0 ? '▼' : '')}${Engine.formatPct(dp)}` : '--';
            for (const n of nodes) {
                n.priceEl.textContent = priceText;
                n.pctEl.textContent = pctText;
                n.pctEl.className = `mq-pct tabular ${dir}`;
            }
        }
    }

    function renderMarquees() {
        const majors = getMajorMarqueeList();
        const majSig = majors.join(',');
        if (majSig !== majorSymbolsSig) { majorSymbolsSig = majSig; buildMarqueeTrack(dom.marqueeMajor, marqueeNodePools.major, majors); }
        updateMarqueeValues(marqueeNodePools.major, majors);

        const hots = Engine.computeTopHotTickers(accountsMap, market.quotesMap, getWatchlist(), 12).map((h) => h.symbol);
        const hotSig = hots.join(',');
        if (hotSig !== hotSymbolsSig) { hotSymbolsSig = hotSig; buildMarqueeTrack(dom.marqueeHot, marqueeNodePools.hot, hots); }
        updateMarqueeValues(marqueeNodePools.hot, hots);
    }

    function renderWatchlistGrid() {
        const entries = getDynamicWatchlistEntries().slice(0, 8);
        const now = Date.now();
        const fState = focusScheduler.getState(now);
        const rotMs = Engine.clampNum(cfg.focus_auto_rotate_sec, 3, 120, 10) * 1000;
        const frag = document.createDocumentFragment();

        for (const entry of entries) {
            if (!entry?.symbol) break;
            const sym = entry.symbol;
            const q = market.getQuote(sym);
            const hasPrice = Boolean(q && Number(q.c) > 0);
            const dp = hasPrice ? Number(q.dp || 0) : 0;
            const isFocus = fState.currentFocus === sym;
            const isLocked = isFocus && Boolean(fState.activeLock);

            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('class', 'wl-spark');
            ChartLib.renderSparkline(svg, market.getSparklinePrices(sym), dp >= 0, cfg.color_up || '#00E676', cfg.color_down || '#FF3B30');

            const dotTitle = entry.source === 'both' ? '持仓 + 查股' : (entry.source === 'held' ? '玩家持仓' : '弹幕查股');
            let focusBar = null;
            if (isFocus) {
                let pct = 100;
                if (isLocked && fState.activeLock.durationMs > 0) pct = Math.max(0, Math.min(100, (fState.remainingMs / fState.activeLock.durationMs) * 100));
                else if (rotMs > 0) pct = Math.max(0, Math.min(100, 100 - (Math.max(0, now - fState.lastRotateAt) / rotMs) * 100));
                focusBar = el('div', 'wl-focus-bar', el('div', { className: 'wl-focus-bar-fill', style: { width: `${pct.toFixed(1)}%` } }));
            }

            frag.appendChild(el('div', `watchlist-card${isFocus ? ' is-focus' : ''}${isLocked ? ' is-locked' : ''}`,
                el('div', 'wl-top',
                    el('span', 'wl-sym-wrap',
                        entry.source && entry.source !== 'fallback' ? el('span', { className: `wl-dot is-${entry.source}`, title: dotTitle }) : null,
                        el('span', 'wl-sym', sym),
                    ),
                    el('span', `wl-pct tabular ${dirClassOf(dp, hasPrice)}`, hasPrice ? `${dp > 0 ? '+' : ''}${dp.toFixed(2)}%` : '--'),
                ),
                el('div', 'wl-bottom', el('span', 'wl-price tabular', hasPrice ? Engine.formatPrice(q.c) : '$--.--'), svg),
                focusBar,
            ));
        }
        dom.watchlistGrid.replaceChildren(frag);
    }

    function renderFocusChartAndOverlays() {
        const now = Date.now();
        const fState = focusScheduler.getState(now);
        const sym = fState.currentFocus;
        const q = market.getQuote(sym);
        const displayName = q?.name || Engine.STOCK_DIRECTORY[sym]?.name || sym;
        const roomStats = Engine.computeRoomSymbolStats(sym, accountsMap, market.quotesMap);

        dom.focusSymbol.textContent = sym;
        dom.focusName.textContent = displayName;

        if (fState.activeLock) {
            const lock = fState.activeLock;
            const gLabel = lock.guardMeta?.label ? `${lock.guardMeta.icon} ${lock.guardMeta.label} ` : '';
            const qTail = fState.queueLength > 0 ? ` · 队列 ${fState.queueLength}` : '';
            dom.focusLockPill.className = `focus-lock-pill${lock.priority > 0 ? ' is-guard' : ''}`;
            dom.focusLockPill.textContent = `${gLabel}${lock.ownerName} 锁定 ${Math.ceil(fState.remainingMs / 1000)}s${qTail}`;
        } else {
            const rotSec = Engine.clampNum(cfg.focus_auto_rotate_sec, 3, 120, 10);
            const hasDyn = getDynamicWatchlistEntries().some((e) => e.source !== 'fallback');
            dom.focusLockPill.className = 'focus-lock-pill';
            dom.focusLockPill.textContent = `${hasDyn ? '持仓/查股轮换 ' : '自选自动轮换 '}${rotSec}s`;
        }

        const hasQ = applyPriceChange(dom.focusPrice, dom.focusChange, 'focus-price tabular', 'focus-change tabular', q);
        dom.hudOpen.textContent = hasQ ? Engine.formatPrice(q.o) : '--';
        dom.hudPrev.textContent = hasQ ? Engine.formatPrice(q.pc) : '--';
        dom.hudHigh.textContent = hasQ ? Engine.formatPrice(q.h) : '--';
        dom.hudLow.textContent = hasQ ? Engine.formatPrice(q.l) : '--';
        dom.hudVol.textContent = hasQ ? Engine.formatVolume(q.volume) : '--';

        dom.hudAvgCostWrap.classList.toggle('hidden', !(roomStats.overallAvgCost > 0));
        if (roomStats.overallAvgCost > 0) dom.hudAvgCost.textContent = Engine.formatPrice(roomStats.overallAvgCost);

        ChartLib.drawIntradayChart(dom.focusCanvas, {
            symbol: sym, quote: q, series: market.getSeries(sym), roomStats,
            colorUp: cfg.color_up || '#00E676', colorDown: cfg.color_down || '#FF3B30', colorGold: cfg.color_gold || '#F59E0B',
        });

        const showSuper = Boolean(fState.activeLock?.showSuperCard && fState.remainingMs > 0);
        dom.sqOverlay.classList.toggle('hidden', !showSuper);
        if (!showSuper) return;

        const lock = fState.activeLock;
        dom.sqOverlay.classList.toggle('is-guard-priority', lock.priority > 0);
        dom.sqSymbol.textContent = sym;
        dom.sqName.textContent = displayName;
        dom.sqOwnerBadge.replaceChildren(createGuardBadge(lock.priority), el('span', null, lock.ownerName));
        dom.sqCountdown.textContent = `${Math.max(1, Math.ceil(fState.remainingMs / 1000))}s`;

        if (applyPriceChange(dom.sqPrice, dom.sqChange, 'sq-price tabular', 'sq-change tabular', q)) {
            const hasExt = Boolean(q.extPrice && q.extPrice > 0);
            dom.sqExtPill.classList.toggle('hidden', !hasExt);
            if (hasExt) dom.sqExtPill.textContent = `${q.extLabel || '盘前/盘后'} ${Engine.formatPrice(q.extPrice)}`;
            const dayLow = Number(q.l || q.c), dayHigh = Number(q.h || q.c);
            applyRangeBar(dom.sqDayText, dom.sqDayFill, dom.sqDayDot, dayLow, dayHigh, q.c);
            applyRangeBar(dom.sqW52Text, dom.sqW52Fill, dom.sqW52Dot, Number(q.w52Low || dayLow * 0.78), Number(q.w52High || dayHigh * 1.24), q.c);
        }

        const hasRoom = roomStats.totalNotional > 0;
        dom.sqRoomMeta.textContent = hasRoom
            ? `多 ${roomStats.longPct}% (${roomStats.longHolders}人) / 空 ${roomStats.shortPct}% (${roomStats.shortHolders}人)`
            : '暂无直播间持仓 · 多 50% / 空 50%';
        dom.sqSplitLong.style.width = `${hasRoom ? roomStats.longPct : 50}%`;
        dom.sqSplitShort.style.width = `${hasRoom ? roomStats.shortPct : 50}%`;
        const pctRem = lock.durationMs > 0 ? Math.max(0, Math.min(100, (fState.remainingMs / lock.durationMs) * 100)) : 0;
        dom.sqProgress.style.width = `${pctRem.toFixed(1)}%`;
    }

    function renderBattleBar() {
        const sym = focusScheduler.getState(Date.now()).currentFocus;
        const symStats = Engine.computeRoomSymbolStats(sym, accountsMap, market.quotesMap);
        const useSym = symStats.totalNotional > 0;
        const st = useSym ? symStats : Engine.computeGlobalBattleStats(accountsMap, market.quotesMap);
        const longUsd = useSym ? st.longNotional : st.totalLongUsd;
        const shortUsd = useSym ? st.shortNotional : st.totalShortUsd;

        if (dom.battleLongLabel) dom.battleLongLabel.textContent = useSym ? `${sym} 做多` : '全服做多';
        if (dom.battleShortLabel) dom.battleShortLabel.textContent = useSym ? `${sym} 做空` : '全服做空';
        dom.battleLongVal.textContent = `${Engine.formatUsd(longUsd, true)} (${st.longPct.toFixed(1)}%)`;
        dom.battleShortVal.textContent = `(${st.shortPct.toFixed(1)}%) ${Engine.formatUsd(shortUsd, true)}`;
        dom.battleLongFill.style.width = `${st.longPct.toFixed(1)}%`;
        dom.battleShortFill.style.width = `${st.shortPct.toFixed(1)}%`;
        dom.battleDivider.style.left = `${st.longPct.toFixed(1)}%`;
    }

    function renderPosCardOverlay() {
        const state = posCardQueue.getState(Date.now());
        if (!state.activeCard || state.remainingMs <= 0) {
            dom.posCard.classList.add('hidden');
            dom.posCard.replaceChildren();
            return;
        }
        const card = state.activeCard;
        const m = card.metrics;
        const av = Dambo.utils.createAvatar(card.face || '', 'pos-avatar');
        av.alt = card.name;
        const metricBox = (k, v, cls = '') => el('div', null, el('span', 'pos-metric-k', k), el('span', `pos-metric-v tabular ${cls}`.trim(), v));
        const holdRows = m.holdings.length === 0
            ? [el('div', 'pos-holding-row', '当前空仓观望 · 100% 现金持有中')]
            : m.holdings.slice(0, 4).map((h) => el('div', 'pos-holding-row',
                el('span', h.side === 'short' ? 'is-down' : 'is-up', `${h.side === 'short' ? '[空] ' : '[多] '}${h.ticker} ×${Engine.formatShares(h.shares)}`),
                el('span', 'tabular', `市值 ${Engine.formatUsd(h.notional)}`),
                el('span', `tabular ${h.unrealizedPnl >= 0 ? 'is-up' : 'is-down'}`, `${Engine.formatSignedUsd(h.unrealizedPnl)} (${Engine.formatPct(h.pnlPct)})`),
            ));
        const pctRem = card.durationMs > 0 ? Math.max(0, Math.min(100, (state.remainingMs / card.durationMs) * 100)) : 0;

        dom.posCard.classList.remove('hidden');
        dom.posCard.replaceChildren(
            el('div', 'pos-card-head',
                el('div', 'pos-card-user', av, createGuardBadge(card.priority), el('span', 'pos-uname', card.name)),
                el('span', 'pos-rank-pill tabular', `全服第 #${card.rank} · ${Math.ceil(state.remainingMs / 1000)}s`),
            ),
            el('div', 'pos-summary-grid',
                metricBox('总资产', Engine.formatUsd(m.totalEquity), 'is-gold'),
                metricBox('可用现金', Engine.formatUsd(m.cash)),
                metricBox('总收益率', Engine.formatPct(m.pnlPct), dirClassOf(m.pnlPct)),
            ),
            el('div', 'pos-holdings-list', ...holdRows),
            el('div', 'pos-progress-track', el('div', { className: 'pos-progress-bar', style: { width: `${pctRem.toFixed(1)}%` } })),
        );
    }

    function renderLeaderboard() {
        const limit = Math.round(Engine.clampNum(cfg.leaderboard_top_n, 5, 8, 6));
        const ranked = Engine.computeLeaderboard(accountsMap, market.quotesMap, cfg);
        dom.lbStatsText.textContent = `${ranked.length} 位交易员`;
        if (ranked.length === 0) {
            dom.lbList.replaceChildren(el('li', 'empty-state', `佩戴粉丝牌发送“开户(open)”领取 ${Engine.formatUsd(cfg.initial_balance)} 虚拟美元入榜`));
            return;
        }
        dom.lbList.replaceChildren(...ranked.slice(0, limit).map((row) => {
            const av = Dambo.utils.createAvatar(row.face || '', 'lb-avatar');
            av.alt = row.name;
            let holdCls = 'lb-holding-pill tabular';
            let holdText = `现金持币 ${Engine.formatUsd(row.cash, true)}`;
            if (row.holdings.length > 0) {
                const h = row.holdings[holdingRotateTick % row.holdings.length];
                holdCls += h.unrealizedPnl >= 0 ? ' is-up' : ' is-down';
                holdText = `重仓[${h.side === 'short' ? '空' : '多'}] ${h.ticker} ${Engine.formatUsd(h.notional, true)} (${Engine.formatPct(h.pnlPct)})`;
            }
            return el('li', `lb-row${row.rank === 1 ? ' rank-1' : ''}`,
                el('span', 'lb-rank tabular', row.rank === 1 ? '👑1' : `#${row.rank}`),
                av,
                el('div', 'lb-identity',
                    el('div', 'lb-name-line', createGuardBadge(row.guardPriority), el('span', 'lb-name', row.name)),
                    el('span', holdCls, holdText),
                ),
                el('div', 'lb-numbers',
                    el('span', 'lb-equity tabular', Engine.formatUsd(row.totalEquity)),
                    el('span', `lb-ret tabular ${dirClassOf(row.pnlPct)}`, Engine.formatPct(row.pnlPct)),
                ),
            );
        }));
    }

    const FEED_TAGS = {
        liq: ['爆仓', 'is-liq'], open: ['开户', 'is-open'], bal: ['资产', 'is-bal'],
        sell: ['卖出', 'is-sell'], short: ['做空', 'is-short'], cover: ['平空', 'is-cover'],
        quote: ['查股', 'is-quote'], pos: ['持仓', 'is-pos'],
    };

    function renderTimeSales() {
        dom.tsCount.textContent = `${timeSales.length} 条流水`;
        if (timeSales.length === 0) {
            dom.tsList.replaceChildren(el('li', 'empty-state', '等待佩戴粉丝牌玩家发送交易或查股指令…'));
            return;
        }
        dom.tsList.replaceChildren(...timeSales.slice(0, 10).map((ev) => {
            const [tagText, tagCls] = ev.type === 'buy' ? [ev.isAllIn ? '梭哈' : '买入', 'is-buy'] : (FEED_TAGS[ev.type] || FEED_TAGS.pos);
            return el('li', `ts-row type-${ev.type}${ev.ok === false ? ' is-fail' : ''}`,
                el('span', 'ts-time tabular', formatShortClock(ev.ts)),
                el('span', `ts-tag ${tagCls}`, tagText),
                createGuardBadge(ev.priority),
                el('div', 'ts-body', el('span', 'ts-name', ev.name || '观众'), el('span', 'ts-summary', ev.summary || '')),
                ev.snapshotText ? el('span', 'ts-snapshot tabular', ev.snapshotText) : null,
            );
        }));
    }

    function renderAll() {
        renderClockAndSession();
        renderMarquees();
        renderWatchlistGrid();
        renderFocusChartAndOverlays();
        renderBattleBar();
        renderPosCardOverlay();
        renderLeaderboard();
        renderTimeSales();
        renderBanner();
    }

    function scheduleRender() {
        if (renderRafPending) return;
        renderRafPending = true;
        requestAnimationFrame(() => { renderRafPending = false; renderAll(); });
    }

    // -------------------------------------------------------------------------
    // Telemetry Sync & Topic Broadcast
    // -------------------------------------------------------------------------
    function pushFeedEvent(ev) {
        timeSales.unshift(ev);
        if (timeSales.length > MAX_FEED_ITEMS) timeSales = timeSales.slice(0, MAX_FEED_ITEMS);
        Dambo.topics.publish('trade_feed', ev, { public: true, description: '美股实盘 HUD 弹幕成交流水' }).catch(() => {});
        Dambo.memory.set('runtime', 'recent_feed', timeSales.slice(0, 30)).catch(() => {});
        scheduleRender();
        scheduleRuntimeSync();
    }

    function scheduleQuotesMemorySync() {
        if (quotesSyncTimer !== null) return;
        quotesSyncTimer = setTimeout(() => {
            quotesSyncTimer = null;
            const out = {};
            let count = 0;
            market.quotesMap.forEach((q, sym) => {
                if (count >= 40) return;
                out[sym] = { symbol: q.symbol, name: q.name, c: q.c, pc: q.pc, dp: q.dp, h: q.h, l: q.l, o: q.o, source: q.source, fetchedAt: q.fetchedAt };
                count++;
            });
            if (count > 0) Dambo.memory.mset('quotes', out).catch(() => {});
        }, 1200);
    }

    function scheduleRuntimeSync() {
        if (runtimeSyncTimer !== null) return;
        runtimeSyncTimer = setTimeout(() => {
            runtimeSyncTimer = null;
            const fState = focusScheduler.getState(Date.now());
            const ranked = Engine.computeLeaderboard(accountsMap, market.quotesMap, cfg);
            Dambo.memory.mset('runtime', {
                telemetry: market.getTelemetry(),
                focus: { currentFocus: fState.currentFocus, activeLock: fState.activeLock, queueLength: fState.queueLength, queue: fState.queue.slice(0, 8) },
                leaderboard: ranked.slice(0, 20),
                battle: Engine.computeGlobalBattleStats(accountsMap, market.quotesMap),
                recent_feed: timeSales.slice(0, 30),
                updated_at: Date.now(),
            }).catch(() => {});
        }, 450);
    }

    // -------------------------------------------------------------------------
    // Guard Learning & Command Dispatch Map
    // -------------------------------------------------------------------------
    function learnGuardFromEvent(item) {
        if (!item || typeof item !== 'object') return;
        const pri = Engine.mapBiliGuardToPriority(item.guard_level);
        if (pri <= 0) return;
        const acctKey = Engine.accountKeyForPlayer(item);
        const existing = guardCacheMap.get(acctKey);
        if (!existing || existing.priority !== pri || (item.uname && existing.name !== item.uname)) {
            const record = { uid: Number(item.uid || 0), name: String(item.uname || '观众'), priority: pri, biliLevel: Number(item.guard_level), updated_at: Date.now() };
            guardCacheMap.set(acctKey, record);
            Dambo.storage.set('guards', acctKey, record).catch(() => {});
        }
        const acct = accountsMap.get(acctKey);
        if (acct && acct.guard_priority !== pri) {
            acct.guard_priority = pri;
            accountsMap.set(acctKey, acct);
            Dambo.storage.set('accounts', acctKey, acct).catch(() => {});
        }
    }

    function handleLiquidationBatch(liqEvents) {
        liqEvents.forEach((ev, i) => {
            accountsMap.set(ev.acctKey, ev.account);
            Dambo.storage.set('accounts', ev.acctKey, ev.account).catch(() => {});
            pushFeedEvent({
                id: `liq_${ev.acctKey}_${ev.ts}_${i}`, type: 'liq', ok: true, uid: ev.account.uid,
                name: ev.account.name, priority: ev.priority, ticker: ev.ticker,
                summary: `强平 ${ev.ticker} ×${Engine.formatShares(ev.shares)} @ ${Engine.formatPrice(ev.markPrice)} · 亏损 ${Engine.formatUsd(Math.abs(ev.loss))}`,
                snapshotText: ev.snapshotText, ts: ev.ts,
            });
            showBanner('liq', `${ev.account.name} 做空 ${ev.ticker} 触发强平 @ ${Engine.formatPrice(ev.markPrice)} · 损失 ${Engine.formatUsd(Math.abs(ev.loss))}`);
        });
        refreshWatchUniverse();
        scheduleRender();
    }

    const emitCmdFeed = (ctx, type, ok, summary, extra = {}) => pushFeedEvent({
        id: `${type}_${ctx.acctKey}_${Date.now()}`, type, ok,
        uid: ctx.acct.uid, name: ctx.acct.name, priority: ctx.priority, summary, ts: Date.now(), ...extra,
    });

    async function handleOpenCmd(ctx) {
        if (ctx.needPersist) {
            accountsMap.set(ctx.acctKey, ctx.acct);
            await Dambo.storage.set('accounts', ctx.acctKey, ctx.acct);
            emitCmdFeed(ctx, 'open', true, `开户成功！获赠虚拟美元 ${Engine.formatUsd(ctx.acct.initial_balance)}`, { snapshotText: `现金 ${Engine.formatUsd(ctx.acct.cash)}` });
        } else {
            const m = Engine.computeAccountMetrics(ctx.acct, market.quotesMap, cfg);
            emitCmdFeed(ctx, 'open', true, `已有账户 · 总资产 ${Engine.formatUsd(m.totalEquity)} (${Engine.formatPct(m.pnlPct)})`, { snapshotText: `现金 ${Engine.formatUsd(m.cash)}` });
        }
        scheduleRender();
    }

    async function handlePosOrBalCmd(ctx) {
        if (ctx.needPersist) {
            accountsMap.set(ctx.acctKey, ctx.acct);
            await Dambo.storage.set('accounts', ctx.acctKey, ctx.acct);
        }
        const ranked = Engine.computeLeaderboard(accountsMap, market.quotesMap, cfg);
        const rank = ranked.find((r) => r.key === ctx.acctKey)?.rank || ranked.length;
        const m = Engine.computeAccountMetrics(ctx.acct, market.quotesMap, cfg);
        posCardQueue.push({ acctKey: ctx.acctKey, uid: ctx.acct.uid, name: ctx.acct.name, face: ctx.acct.face, priority: ctx.priority, rank, metrics: m }, Date.now(), cfg);
        const snapshotText = ctx.cmd.kind === 'bal'
            ? `现金 ${Engine.formatUsd(m.cash)} · 持仓净值 ${Engine.formatUsd(m.longMarketVal + m.shortEquityVal)}`
            : `${m.holdings.length ? m.holdings.slice(0, 2).map((h) => `${h.side === 'short' ? '空' : '多'}${h.ticker}×${Engine.formatShares(h.shares)}`).join(' ') : '空仓'} · 现金 ${Engine.formatUsd(m.cash)}`;
        emitCmdFeed(ctx, ctx.cmd.kind, true, `第#${rank} · 总资产 ${Engine.formatUsd(m.totalEquity)} (${Engine.formatPct(m.pnlPct)})`, { snapshotText });
        scheduleRender();
    }

    async function handleQuoteCmd(ctx) {
        const qRes = await market.ensureQuote(ctx.cmd.ticker, { withMetrics: true });
        if (!qRes.ok) return emitCmdFeed(ctx, 'quote', false, `查股 ${ctx.cmd.ticker} 失败：${qRes.reason}`);
        recordQuotedTicker(ctx.cmd.ticker);
        const fRes = focusScheduler.requestFocus({
            symbol: ctx.cmd.ticker, kind: 'quote', showSuperCard: true,
            priority: ctx.priority, ownerUid: ctx.acct.uid, ownerName: ctx.acct.name, ownerFace: ctx.acct.face,
        }, Date.now(), cfg);
        const note = fRes.activated ? (fRes.preempted ? ' [高权抢占切屏]' : ' [已锁定主图]') : ` [排队#${fRes.queuePos}]`;
        emitCmdFeed(ctx, 'quote', true, `查股 ${ctx.cmd.ticker} ${Engine.formatPrice(qRes.quote.c)} (${Engine.formatPct(qRes.quote.dp)})${note}`, { ticker: ctx.cmd.ticker });
        refreshWatchUniverse();
        scheduleRender();
    }

    async function handleTradeCmd(ctx) {
        const { cmd, acct, acctKey, priority } = ctx;
        const session = Engine.getUsMarketSession(Date.now(), cfg.market_session_override);
        if (!cfg.allow_trading_when_closed && session.code === 'closed') {
            return emitCmdFeed(ctx, cmd.kind, false, '当前美股已闭市，暂未开放非盘中模拟交易');
        }
        const qRes = await market.ensureQuote(cmd.ticker, { forceFresh: false });
        if (!qRes.ok) return emitCmdFeed(ctx, cmd.kind, false, `${cmd.ticker} 下单失败：${qRes.reason}`);
        const execRes = Engine.executeTrade(acct, cmd, qRes.quote.c, cfg, Date.now());
        if (!execRes.ok) return emitCmdFeed(ctx, cmd.kind, false, execRes.reason);

        accountsMap.set(acctKey, execRes.account);
        await Dambo.storage.set('accounts', acctKey, execRes.account);
        focusScheduler.requestFocus({ symbol: cmd.ticker, kind: 'trade', showSuperCard: false, priority, ownerUid: acct.uid, ownerName: acct.name, ownerFace: acct.face }, Date.now(), cfg);

        const tr = execRes.trade;
        emitCmdFeed(ctx, tr.kind, true, tr.summary, { isAllIn: tr.isAllIn, ticker: tr.ticker, snapshotText: tr.snapshotText });
        if (tr.isWhale) {
            const verb = tr.kind === 'short' ? '巨额做空' : (tr.isAllIn ? '全仓梭哈' : '巨鲸大单买入');
            showBanner('whale', `${acct.name} ${verb} ${tr.ticker} ${Engine.formatUsd(tr.notional)} @ ${Engine.formatPrice(tr.price)}`);
        }
        refreshWatchUniverse();
        scheduleRender();
    }

    const COMMAND_HANDLERS = {
        open: handleOpenCmd, pos: handlePosOrBalCmd, bal: handlePosOrBalCmd, quote: handleQuoteCmd,
        buy: handleTradeCmd, sell: handleTradeCmd, short: handleTradeCmd, cover: handleTradeCmd,
    };

    async function processPlayerCommand(item, cmd, opts = {}) {
        const acctKey = Engine.accountKeyForPlayer(item);
        const now = Date.now();
        if (!opts.bypassCooldown) {
            const cd = Engine.clampNum(cfg.trade_cooldown_ms, 0, 15000, 1500);
            if (now - (cooldownMap.get(acctKey) || 0) < cd || busySet.has(acctKey)) return;
            cooldownMap.set(acctKey, now);
        }
        busySet.add(acctKey);
        try {
            const priority = Engine.resolvePlayerPriority(item, guardCacheMap, guardOverrideMap);
            let acct = accountsMap.get(acctKey);
            let needPersist = false;
            if (!acct || typeof acct !== 'object') {
                acct = Engine.createInitialAccount(item, priority, cfg, now);
                needPersist = true;
            } else {
                acct = JSON.parse(JSON.stringify(acct));
                if (item.uname) acct.name = item.uname;
                if (item.face) acct.face = item.face;
                if (item.medal_name) acct.medal_name = item.medal_name;
                if (item.medal_level) acct.medal_level = Number(item.medal_level);
                acct.guard_priority = priority;
                if (!acct.positions || typeof acct.positions !== 'object') acct.positions = {};
            }
            const handler = COMMAND_HANDLERS[cmd.kind] || handleTradeCmd;
            await handler({ item, cmd, acct, acctKey, priority, needPersist });
        } catch (err) {
            console.error('[us-stock-hud] command error:', err);
        } finally {
            busySet.delete(acctKey);
        }
    }

    function handleIncomingChatEvent(item, opts) {
        if (!item || typeof item !== 'object') return;
        learnGuardFromEvent(item);
        const cmd = Engine.parseDanmakuCommand(item.content || '');
        if (!cmd) return;
        const pri = Engine.resolvePlayerPriority(item, guardCacheMap, guardOverrideMap);
        if (!Engine.checkFanMedalGate(item, cfg, currentRoomId, pri).allowed) return;
        processPlayerCommand(item, cmd, opts);
    }

    // -------------------------------------------------------------------------
    // Dambo SDK Sync & Subscriptions
    // -------------------------------------------------------------------------
    async function loadConfigAndApply() {
        try { cfg = applyQueryOverrides(await Dambo.config.get()); } catch (_) { cfg = applyQueryOverrides({}); }
        applyVisualConfig();
        market.setConfig(cfg);
        refreshWatchUniverse();
        scheduleRender();
    }

    async function hydrateStorage() {
        const [accts, guards, overrides, quotes, feed, recQuotes] = await Promise.all([
            Dambo.storage.list('accounts').catch(() => ({})),
            Dambo.storage.list('guards').catch(() => ({})),
            Dambo.storage.list('guard_overrides').catch(() => ({})),
            Dambo.memory.list('quotes').catch(() => ({})),
            Dambo.memory.get('runtime', 'recent_feed').catch(() => null),
            Dambo.storage.get('state', 'recent_quotes').catch(() => null),
        ]);
        const fillObj = (map, obj, transform) => {
            map.clear();
            Object.entries(obj || {}).forEach(([k, v]) => { if (v !== undefined && v !== null) map.set(k, transform ? transform(v) : v); });
        };
        fillObj(accountsMap, accts);
        fillObj(guardCacheMap, guards);
        fillObj(guardOverrideMap, overrides, Number);
        market.hydrateQuotes(quotes || {});
        if (Array.isArray(feed)) timeSales = feed.slice(0, MAX_FEED_ITEMS);
        recentQuotedTickers = normalizeRecentQuotesList(recQuotes);

        const watch = getWatchlist();
        const fState = focusScheduler.getState(Date.now());
        if (!fState.activeLock && watch.length && !watch.includes(fState.currentFocus)) focusScheduler.reset(watch[0]);
        refreshWatchUniverse();
        scheduleRender();
    }

    const CONTROL_HANDLERS = {
        sim_danmaku: (c) => c.item && handleIncomingChatEvent(c.item, { bypassCooldown: true }),
        pin_focus: (c) => {
            if (!c.symbol) return;
            focusScheduler.setManualFocus(c.symbol, Date.now(), cfg);
            market.ensureQuote(c.symbol, { withMetrics: true }).catch(() => {});
            refreshWatchUniverse(); scheduleRender(); scheduleRuntimeSync();
        },
        price_shock: (c) => {
            if (!c.symbol) return;
            const q = market.simulatePriceShock(c.symbol, Number(c.pct || 0));
            if (!q) return;
            const liq = Engine.checkLiquidationsForSymbol(c.symbol, q.c, accountsMap, cfg, Date.now());
            if (liq.length) handleLiquidationBatch(liq);
            scheduleRender(); scheduleRuntimeSync();
        },
        clear_feed: () => {
            timeSales = [];
            Dambo.memory.set('runtime', 'recent_feed', []).catch(() => {});
            scheduleRender(); scheduleRuntimeSync();
        },
    };

    const syncAfterAccountsChange = () => { refreshWatchUniverse(); scheduleRender(); scheduleRuntimeSync(); };

    Dambo.config.watch(loadConfigAndApply);
    Dambo.storage.watch('accounts', (ev) => {
        if (!ev) return;
        if (ev.op === 'clear') {
            accountsMap.clear(); posCardQueue.clear(); recentQuotedTickers = [];
            Dambo.storage.set('state', 'recent_quotes', []).catch(() => {});
            return syncAfterAccountsChange();
        }
        if (ev.op === 'delete' && Array.isArray(ev.keys)) { ev.keys.forEach((k) => accountsMap.delete(k)); return syncAfterAccountsChange(); }
        if (ev.values && typeof ev.values === 'object') {
            Object.entries(ev.values).forEach(([k, v]) => { if (v) accountsMap.set(k, v); });
            return syncAfterAccountsChange();
        }
        Dambo.storage.list('accounts').then((all) => {
            accountsMap.clear();
            Object.entries(all || {}).forEach(([k, v]) => accountsMap.set(k, v));
            syncAfterAccountsChange();
        }).catch(() => {});
    });

    Dambo.storage.watch('state', (ev) => {
        if (!ev) return;
        let updated = false;
        if (ev.op === 'clear' || (ev.op === 'delete' && ev.keys?.includes('recent_quotes'))) { recentQuotedTickers = []; updated = true; }
        else if (ev.values && Object.prototype.hasOwnProperty.call(ev.values, 'recent_quotes')) { recentQuotedTickers = normalizeRecentQuotesList(ev.values.recent_quotes); updated = true; }
        if (updated) syncAfterAccountsChange();
    });

    Dambo.storage.watch('guard_overrides', (ev) => {
        if (!ev) return;
        if (ev.op === 'clear') guardOverrideMap.clear();
        else if (ev.op === 'delete' && Array.isArray(ev.keys)) ev.keys.forEach((k) => guardOverrideMap.delete(k));
        else if (ev.values && typeof ev.values === 'object') Object.entries(ev.values).forEach(([k, v]) => guardOverrideMap.set(k, Number(v)));
    });

    Dambo.memory.watch('control', (ev) => {
        const ctrl = ev?.values?.command;
        if (ctrl && typeof ctrl === 'object') CONTROL_HANDLERS[ctrl.action]?.(ctrl);
    });

    const client = Dambo.connect({ channel: 'feed', url: Dambo.utils.getQueryParam('ws') || undefined, replaySnapshot: false, showLike: false });
    client.on('room_state', (rs) => { if (Number(rs?.room_id) > 0) currentRoomId = Number(rs.room_id); });
    client.on('snapshot', (snap) => {
        if (Number(snap?.room_id) > 0) currentRoomId = Number(snap.room_id);
        if (Array.isArray(snap?.items)) snap.items.forEach(learnGuardFromEvent);
        scheduleRender();
    });
    client.on('event', (item, meta) => {
        if (!item || meta?.isSnapshot) return;
        learnGuardFromEvent(item);
        if (item.kind === 'chat') handleIncomingChatEvent(item, { bypassCooldown: false });
    });

    // -------------------------------------------------------------------------
    // Tick Timers & Bootstrap
    // -------------------------------------------------------------------------
    let lastRotateTickAt = Date.now();
    setInterval(() => {
        const now = Date.now();
        const fTick = focusScheduler.tick(now, getWatchlist(), cfg);
        posCardQueue.tick(now, cfg);
        if (fTick.changed) { refreshWatchUniverse(); scheduleRuntimeSync(); }
        renderClockAndSession();
        renderWatchlistGrid();
        renderFocusChartAndOverlays();
        renderPosCardOverlay();

        const rotMs = Engine.clampNum(cfg.holding_rotate_sec, 1.5, 15, 3.5) * 1000;
        if (now - lastRotateTickAt >= rotMs) {
            lastRotateTickAt = now;
            holdingRotateTick += 1;
            renderLeaderboard();
        }
    }, 500);

    if (typeof ResizeObserver === 'function' && dom.focusCanvas?.parentElement) {
        new ResizeObserver(scheduleRender).observe(dom.focusCanvas.parentElement);
    }
    window.addEventListener('resize', scheduleRender);

    Promise.all([loadConfigAndApply(), hydrateStorage()]).then(() => { scheduleRender(); scheduleRuntimeSync(); });
})();
