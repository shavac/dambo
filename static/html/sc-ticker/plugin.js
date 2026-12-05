(function () {
    const U = Dambo.utils;
    const { el, clamp } = U;
    const stack = document.getElementById('ticker-stack');
    const seenIds = new Set();
    const qs = new URLSearchParams(window.location.search);
    const hasQ = (k) => qs.has(k);

    const cfg = {
        maxCards: clamp(Number(U.getQueryParam('max_cards', '8')) || 8, 1, 20, 8),
        minDurationMs: clamp((Number(U.getQueryParam('min_duration_sec', '5')) || 5) * 1000, 1000, 60000, 5000),
        highTierCny: clamp(Number(U.getQueryParam('high_tier_cny', '100')) || 100, 10, 5000, 100),
        showGuard: U.getQueryBool('show_guard', true),
        showMedal: U.getQueryBool('show_medal', true),
    };
    const timerBag = U.createTimerBag();

    function applyPlatformConfig(c) {
        if (!c || typeof c !== 'object') return;
        if (!hasQ('max_cards') && Number.isFinite(c.max_cards)) {
            cfg.maxCards = clamp(Math.floor(c.max_cards), 1, 20, 8);
            while (stack.children.length > cfg.maxCards) stack.removeChild(stack.lastChild);
        }
        if (!hasQ('min_duration_sec') && Number.isFinite(c.min_duration_sec)) {
            cfg.minDurationMs = clamp(Math.floor(c.min_duration_sec * 1000), 1000, 60000, 5000);
        }
        if (!hasQ('high_tier_cny') && Number.isFinite(c.high_tier_cny)) {
            cfg.highTierCny = clamp(Math.floor(c.high_tier_cny), 10, 5000, 100);
        }
        if (!hasQ('show_guard') && typeof c.show_guard === 'boolean') cfg.showGuard = c.show_guard;
        if (!hasQ('show_medal') && typeof c.show_medal === 'boolean') cfg.showMedal = c.show_medal;
    }

    function formatPrice(item, guardInfo) {
        const priceText = U.formatPrice(item.price);
        if (item.kind === 'guard') {
            const label = guardInfo ? `⚓ ${guardInfo.badgeLabel}` : 'Guard';
            return priceText ? `${label} ${priceText}` : label;
        }
        return `SC ${priceText || '¥0'}`;
    }

    function addTickerCard(item, options) {
        if (!item || (!U.isSuperChat(item.kind) && item.kind !== 'guard')) return;
        if (item.kind === 'guard' && !cfg.showGuard) return;
        if (item.id && seenIds.has(item.id)) return;

        const remainingMs = U.remainingDurationMs(item, U.superChatDurationMs(item), {
            isSnapshot: Boolean(options?.isSnapshot),
            minMs: cfg.minDurationMs,
        });
        if (remainingMs <= 0) return;
        if (item.id) seenIds.add(item.id);

        const isGuard = item.kind === 'guard';
        const guardInfo = isGuard ? U.formatGuard(item) : null;
        const isHigh = (item.price || 0) / 1000 >= cfg.highTierCny;

        const body = el('div', 'card-body');
        if (isGuard && !item.emoticon) body.textContent = guardInfo.summaryText;
        else U.renderContent(body, item, { stickerClass: 'card-sticker', emotClass: 'card-emot' });

        const bar = el('div', { className: 'card-progress-bar', style: { transition: `transform ${remainingMs}ms linear` } });
        const card = el(
            'div',
            `ticker-card ${isGuard ? 'kind-guard' : 'kind-sc'}${isHigh ? ' tier-high' : ''}`,
            el(
                'div',
                'card-header',
                U.createAvatar(item, 'card-avatar'),
                el(
                    'div',
                    'card-user-meta',
                    el('span', { className: 'card-uname', text: item.uname || 'Viewer' }),
                    cfg.showMedal && item.medal_name && el('span', { className: 'card-medal', text: `${item.medal_name} ${item.medal_level || ''}`.trim() })
                ),
                el('span', { className: 'card-price', text: formatPrice(item, guardInfo) })
            ),
            body,
            el('div', 'card-progress-track', bar)
        );

        stack.prepend(card);
        while (stack.children.length > cfg.maxCards) stack.removeChild(stack.lastChild);

        requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = 'scaleX(0)'; }));
        timerBag.set(() => {
            card.classList.add('exiting');
            timerBag.set(() => card.remove(), 360);
        }, remainingMs);
    }

    const loadCfg = () => Dambo.config?.get?.().then(applyPlatformConfig).catch(() => {});
    loadCfg();
    Dambo.config?.watch?.(loadCfg);

    const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
    client.on('snapshot', (snapshotData) => {
        timerBag.clearAll();
        seenIds.clear();
        stack.replaceChildren();
        (snapshotData.items || []).forEach((it) => addTickerCard(it, { isSnapshot: true }));
    });
    client.on('superchat', addTickerCard);
    client.on('guard', addTickerCard);
})();
