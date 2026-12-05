(function () {
    const U = Dambo.utils;
    const { el, clamp } = U;
    const $ = (id) => document.getElementById(id);
    const feedContainer = $('feed-container');
    const feedList = $('feed-list');
    const scrollBottomBtn = $('scroll-bottom-btn');
    const newMsgCountEl = $('new-msg-count');
    const stickyHeader = $('sticky-header');
    const stickyCards = $('sticky-cards');
    const roomStatusBadge = $('room-status-badge');

    const VALID_FILTERS = new Set(['all', 'chat', 'gift_sc', 'medal']);
    const INTERACT_KINDS = new Set(['enter', 'follow', 'share', 'special_follow', 'mutual_follow', 'guard_enter']);
    const qs = new URLSearchParams(window.location.search);
    const hasQ = (k) => qs.has(k);
    const rawQueryFilter = U.getQueryParam('default_filter', 'all');
    const cfg = {
        showLike: U.getQueryBool('show_like', false),
        maxHistory: clamp(Number(U.getQueryParam('max_history', '500')) || 500, 50, 2000, 500),
        defaultFilter: VALID_FILTERS.has(rawQueryFilter) ? rawQueryFilter : 'all',
        showStickySc: U.getQueryBool('show_sticky_sc', true),
    };

    let currentFilter = cfg.defaultFilter;
    let lastAppliedDefaultFilter = cfg.defaultFilter;
    let unreadCount = 0;
    let allItems = [];
    const timerBag = U.createTimerBag();
    const autoScroll = U.createAutoScroll(feedContainer, {
        thresholdPx: 60,
        onStateChange: (following) => {
            if (following) {
                unreadCount = 0;
                scrollBottomBtn.classList.add('hidden');
            }
        },
    });

    function setActiveFilter(filterName) {
        if (!VALID_FILTERS.has(filterName)) return;
        currentFilter = filterName;
        document.querySelectorAll('.filter-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.filter === filterName);
        });
        reapplyFilter();
    }

    function applyPlatformConfig(c) {
        if (!c || typeof c !== 'object') return;
        if (!hasQ('show_like') && typeof c.show_like === 'boolean') cfg.showLike = c.show_like;
        if (!hasQ('max_history') && Number.isFinite(c.max_history)) {
            cfg.maxHistory = clamp(Math.floor(c.max_history), 50, 2000, 500);
            if (allItems.length > cfg.maxHistory) {
                allItems = allItems.slice(-cfg.maxHistory);
                reapplyFilter();
            }
        }
        if (!hasQ('default_filter') && typeof c.default_filter === 'string' && VALID_FILTERS.has(c.default_filter) && c.default_filter !== lastAppliedDefaultFilter) {
            cfg.defaultFilter = c.default_filter;
            lastAppliedDefaultFilter = c.default_filter;
            setActiveFilter(c.default_filter);
        }
        if (!hasQ('show_sticky_sc') && typeof c.show_sticky_sc === 'boolean') {
            cfg.showStickySc = c.show_sticky_sc;
            if (!cfg.showStickySc) {
                stickyCards.replaceChildren();
                stickyHeader.classList.add('hidden');
            }
        }
    }

    setActiveFilter(currentFilter);
    document.querySelector('.filter-tags')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-btn');
        if (btn) setActiveFilter(btn.dataset.filter);
    });
    scrollBottomBtn.addEventListener('click', () => {
        unreadCount = 0;
        scrollBottomBtn.classList.add('hidden');
        autoScroll.schedule({ force: true, smooth: true });
    });

    function matchFilter(item) {
        if (currentFilter === 'chat') return item.kind === 'chat';
        if (currentFilter === 'gift_sc') return item.kind === 'gift' || U.isSuperChat(item.kind) || item.kind === 'guard';
        if (currentFilter === 'medal') return Boolean(item.medal_name);
        return true;
    }

    const renderEmotes = (parent, item) => U.renderContent(parent, item, { stickerClass: 'feed-sticker', emotClass: 'feed-emot' });

    function formatGiftRowText(item) {
        const meta = U.formatGift(item);
        const count = item._comboCount || meta.comboNum || meta.num || 1;
        const name = item._giftName || meta.giftName;
        const priceSeeds = item._comboPrice !== undefined ? item._comboPrice : meta.priceSeeds;
        const priceText = meta.coinType === 'gold' ? U.formatPrice(priceSeeds) : '';
        return priceText ? `[Gift] ${name} × ${count} (${priceText})` : `[Gift] ${name} × ${count}`;
    }

    function createFeedRow(item) {
        const guardName = U.guardLevelName(item.guard_level);
        const text = el('div', 'feed-text');
        if (U.isSuperChat(item.kind)) {
            text.appendChild(el('span', { text: `[SC ${U.formatPrice(item.price) || '¥0'}] ` }));
            renderEmotes(text, item);
        } else if (item.kind === 'gift') {
            text.textContent = formatGiftRowText(item);
        } else if (item.kind === 'guard') {
            text.textContent = `[Guard] ${U.formatGuard(item).summaryText}`;
        } else if (INTERACT_KINDS.has(item.kind)) {
            text.textContent = U.formatInteract(item).summaryText;
        } else if (item.kind === 'like') {
            text.textContent = item.content || '为主播点赞了';
        } else {
            renderEmotes(text, item);
        }

        return el(
            'div',
            { className: `feed-row item-${item.kind}`, dataset: { kind: item.kind, hasMedal: item.medal_name ? 'true' : 'false' } },
            U.createAvatar(item, 'feed-avatar'),
            el(
                'div',
                'feed-body',
                el(
                    'div',
                    'feed-meta',
                    item.medal_name && el('span', { className: 'feed-medal', text: `${item.medal_name} ${item.medal_level || ''}`.trim() }),
                    guardName && el('span', { className: 'feed-guard', text: `⚓ ${guardName}` }),
                    el('span', { className: 'feed-name', text: item.uname || 'Viewer' })
                ),
                text
            )
        );
    }

    function addStickySC(item, isSnapshot) {
        if (!cfg.showStickySc) return;
        const remainingMs = U.remainingDurationMs(item, U.superChatDurationMs(item), { isSnapshot: Boolean(isSnapshot), minMs: 3000 });
        if (remainingMs <= 0) return;

        stickyHeader.classList.remove('hidden');
        const isGuard = item.kind === 'guard';
        const priceText = U.formatPrice(item.price);
        const guardInfo = isGuard ? U.formatGuard(item) : null;
        const badge = isGuard ? (priceText ? `${guardInfo.badgeLabel} ${priceText}` : guardInfo.badgeLabel) : (priceText || '¥0');

        const card = el(
            'div',
            'sc-card',
            el('div', { className: 'uname', text: `${item.uname || 'Viewer'} (${badge})` }),
            el('div', { className: 'content', text: isGuard ? guardInfo.summaryText : (item.content || '') }),
            el('div', 'sc-progress')
        );
        stickyCards.appendChild(card);

        timerBag.set(() => {
            if (card.isConnected) card.remove();
            if (stickyCards.children.length === 0) stickyHeader.classList.add('hidden');
        }, remainingMs);
    }

    function pushItemToHistory(rec) {
        allItems.push(rec);
        while (allItems.length > cfg.maxHistory) allItems.shift();
    }

    function notifyNewFeedRow() {
        if (!autoScroll.isFollowing()) {
            newMsgCountEl.textContent = ++unreadCount;
            scrollBottomBtn.classList.remove('hidden');
        } else {
            autoScroll.schedule();
        }
    }

    const giftCombos = U.createGiftComboTracker({
        windowMs: 4000,
        useServerComboStayTime: true,
        onCreate: (entry, item, opts) => {
            const rec = { ...item, _giftName: entry.giftName, _comboCount: entry.totalCount, _comboPrice: entry.totalPriceSeeds };
            pushItemToHistory(rec);
            let row = null;
            let textEl = null;
            if (!opts?.isSnapshot && matchFilter(rec)) {
                row = createFeedRow(rec);
                textEl = row.querySelector('.feed-text');
                feedList.appendChild(row);
                notifyNewFeedRow();
            }
            entry.data = { record: rec, row, textEl };
        },
        onUpdate: (entry, _delta, _item, opts) => {
            if (!entry.data) return;
            entry.data.record._comboCount = entry.totalCount;
            entry.data.record._comboPrice = entry.totalPriceSeeds;
            if (!opts?.isSnapshot && entry.data.textEl && entry.data.row?.isConnected) {
                entry.data.textEl.textContent = formatGiftRowText(entry.data.record);
                autoScroll.schedule();
            }
        },
    });

    function reapplyFilter() {
        feedList.replaceChildren(...allItems.filter(matchFilter).map(createFeedRow));
        if (autoScroll.isFollowing()) autoScroll.schedule();
    }

    function appendItem(item, options) {
        if (!item) return;
        if (item.kind === 'like' && !cfg.showLike) return;
        if (item.kind === 'room_info' || item.kind === 'session_end' || item.kind === 'combo_end') return;
        const isSnapshot = Boolean(options?.isSnapshot);
        if (U.isSuperChat(item.kind) || item.kind === 'guard') addStickySC(item, isSnapshot);
        if (item.kind === 'gift') {
            giftCombos.push(item, { isSnapshot });
            return;
        }
        pushItemToHistory(item);
        if (!isSnapshot && matchFilter(item)) {
            feedList.appendChild(createFeedRow(item));
            notifyNewFeedRow();
        }
    }

    const loadCfg = () => Dambo.config?.get?.().then(applyPlatformConfig).catch(() => {});
    loadCfg();
    Dambo.config?.watch?.(loadCfg);

    const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
    client.on('snapshot', (snapshotData) => {
        roomStatusBadge.textContent = U.formatRoomBadge(snapshotData);
        timerBag.clearAll();
        giftCombos.clear();
        stickyCards.replaceChildren();
        stickyHeader.classList.add('hidden');
        allItems = [];
        unreadCount = 0;
        scrollBottomBtn.classList.add('hidden');
        autoScroll.reset();
        (snapshotData.items || []).forEach((it) => appendItem(it, { isSnapshot: true }));
        giftCombos.pruneExpiredSnapshots();
        reapplyFilter();
    });
    client.on('event', (item) => appendItem(item));
    client.on('room_state', (state) => { roomStatusBadge.textContent = U.formatRoomBadge(state); });
    client.on('reconnect', () => { roomStatusBadge.textContent = 'Disconnected, reconnecting...'; });
})();
