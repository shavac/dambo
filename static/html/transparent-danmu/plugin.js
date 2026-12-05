import {
    DEFAULTS, CONFIG_KEYS, FIELD_SPECS, normalizeField, applyVisualStyles,
    buildUserIdentity, buildPinCard, buildChatItem, buildSuperChatItem, buildGuardItem, buildGiftCard,
} from './shared.js';

const overlayLayout = document.querySelector('.overlay-layout');
const scPinBar = document.getElementById('sc-pin-bar');
const container = document.getElementById('danmaku-container');
const enterDock = document.getElementById('enter-dock');

const searchParams = new URLSearchParams(window.location.search);
const hasQueryOverride = Object.fromEntries(CONFIG_KEYS.map((k) => [
    k, k === 'bg_opacity' ? (searchParams.has('bg_opacity') || searchParams.has('opacity')) : searchParams.has(k),
]));

const runtimeConfig = { ...DEFAULTS };
for (const k of CONFIG_KEYS) {
    if (!hasQueryOverride[k]) continue;
    const spec = FIELD_SPECS[k];
    if (spec?.type === 'bool') runtimeConfig[k] = Dambo.utils.getQueryBool(k, DEFAULTS[k]);
    else {
        const raw = k === 'bg_opacity'
            ? (searchParams.has('bg_opacity') ? searchParams.get('bg_opacity') : searchParams.get('opacity'))
            : Dambo.utils.getQueryParam(k, String(DEFAULTS[k]));
        runtimeConfig[k] = normalizeField(k, raw);
    }
}

const FADE_MS = 280;
const INTERACT_ICONS = { guard_enter: '', follow: '❤️', special_follow: '⭐', mutual_follow: '🤝', share: '🔗', like: '👍' };
const SYSTEM_EVENT_SPECS = {
    live: { icon: '🟢', fallback: '直播开始' },
    preparing: { icon: '🌙', fallback: '主播下播' },
    room_change: { icon: '📢', prefix: '房间变更：', fallback: '房间信息变更' },
    room_silent: { icon: '🔇', fallback: '房间禁言状态变更' },
    room_block: { icon: '🚫', includeUname: true, fallback: '被禁言', alert: true },
    warning: { icon: '⚠️', fallback: '系统警告', alert: true },
    cut_off: { icon: '⚠️', fallback: '直播已切断', alert: true },
};
const IGNORED_KINDS = new Set(['room_info', 'session_end', 'reconnected', 'superchat_delete', 'combo_end']);

const timerBag = Dambo.utils.createTimerBag();
const enterTimers = Dambo.utils.createTimerBag();
const autoScroll = Dambo.utils.createAutoScroll(container, { thresholdPx: 24 });
const comboEntriesByEl = new WeakMap();
const seenPinKeys = new Set();

function replayAnim(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
}

function pruneOverflowItems() {
    while (container.children.length > runtimeConfig.max_items) {
        const oldest = container.firstElementChild;
        if (!oldest) break;
        const comboKey = oldest.dataset?.giftComboKey;
        const entry = comboEntriesByEl.get(oldest);
        oldest.remove();
        if (comboKey && entry) giftCombos.expire(comboKey, entry);
    }
}

function applyPlatformConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    for (const k of CONFIG_KEYS) {
        if (!hasQueryOverride[k] && cfg[k] !== undefined && cfg[k] !== null) {
            runtimeConfig[k] = normalizeField(k, cfg[k]);
        }
    }
    pruneOverflowItems();
    if (scPinBar) {
        while (scPinBar.children.length > runtimeConfig.max_pin_cards) scPinBar.removeChild(scPinBar.lastChild);
        if (runtimeConfig.max_pin_cards === 0 || scPinBar.children.length === 0) scPinBar.classList.add('hidden');
    }
    if (!runtimeConfig.show_enter && enterDock) {
        enterTimers.clearAll();
        enterDock.replaceChildren();
    }
    applyVisualStyles(document.documentElement?.style, overlayLayout, enterDock, runtimeConfig);
}

function clearAllState() {
    timerBag.clearAll();
    giftCombos.clear();
    enterTimers.clearAll();
    autoScroll.reset();
    seenPinKeys.clear();
    container.replaceChildren();
    enterDock?.replaceChildren();
    if (scPinBar) {
        scPinBar.replaceChildren();
        scPinBar.classList.add('hidden');
    }
}

function showEnterInDock(item, options) {
    if (!enterDock || !item || !runtimeConfig.show_enter) return;
    const delayMs = Dambo.utils.remainingDurationMs(item, runtimeConfig.enter_ttl_ms, { isSnapshot: Boolean(options?.isSnapshot) });
    if (delayMs <= 0) return;

    enterTimers.clearAll();
    const row = Dambo.utils.el('div', 'item-enter',
        buildUserIdentity(item, runtimeConfig, { showAvatar: true, avatarFallbackIcon: '👋' }),
        Dambo.utils.el('span', 'event-action', Dambo.utils.formatInteract(item).summaryText),
    );
    enterDock.replaceChildren(row);
    enterTimers.set(() => {
        if (!row.isConnected) return;
        row.classList.add('fade-out');
        enterTimers.set(() => { if (row.parentElement === enterDock) row.remove(); }, FADE_MS);
    }, delayMs);
}

function addPinnedHighlight(item, options) {
    if (!scPinBar || runtimeConfig.max_pin_cards === 0) return;
    if (!Dambo.utils.isSuperChat(item.kind) && item.kind !== 'guard') return;
    const key = item.id != null ? `id:${item.id}` : `${item.kind}:${item.uid || 0}:${item.timestamp || 0}:${item.content || ''}`;
    if (seenPinKeys.has(key)) return;

    const remainingMs = Dambo.utils.remainingDurationMs(item, Dambo.utils.superChatDurationMs(item), {
        isSnapshot: Boolean(options?.isSnapshot),
        minMs: 3000,
    });
    if (remainingMs <= 0) return;
    seenPinKeys.add(key);

    const { card, bar } = buildPinCard(item, runtimeConfig, { transition: `transform ${remainingMs}ms linear` });
    scPinBar.classList.remove('hidden');
    scPinBar.prepend(card);
    while (scPinBar.children.length > runtimeConfig.max_pin_cards) scPinBar.removeChild(scPinBar.lastChild);

    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = 'scaleX(0)'; }));
    timerBag.set(() => {
        if (!card.isConnected) return;
        card.classList.add('fade-out');
        timerBag.set(() => {
            if (card.isConnected) card.remove();
            if (scPinBar.children.length === 0) scPinBar.classList.add('hidden');
        }, FADE_MS);
    }, remainingMs);
}

function shouldRelocateGiftToBottom(el) {
    if (!el || !container || el.parentElement !== container || !el.nextElementSibling) return false;
    let after = 0;
    for (let cur = el.nextElementSibling; cur; cur = cur.nextElementSibling) {
        if (++after >= 8) return true;
    }
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    return cRect.height > 0 && eRect.height > 0 && eRect.top < cRect.top - 2;
}

const giftCombos = Dambo.utils.createGiftComboTracker({
    windowMs: 4000,
    useServerComboStayTime: true,
    canMerge: (entry) => Boolean(entry.data?.el?.isConnected),
    onCreate: (entry, item, opts) => {
        const ui = buildGiftCard(item, runtimeConfig, entry.giftName, entry.coinType, entry.totalCount, entry.totalPriceSeeds);
        ui.el.dataset.giftComboKey = entry.key;
        comboEntriesByEl.set(ui.el, entry);
        entry.data = ui;
        container.appendChild(ui.el);
        pruneOverflowItems();
        if (ui.el.isConnected && !opts?.isSnapshot) replayAnim(ui.countEl, 'is-pulsing');
        autoScroll.schedule();
    },
    onUpdate: (entry, _delta, _item, opts) => {
        const ui = entry.data;
        if (!ui?.el?.isConnected) return;
        const isSnap = Boolean(opts?.isSnapshot);
        if (shouldRelocateGiftToBottom(ui.el)) {
            container.appendChild(ui.el);
            if (!isSnap) replayAnim(ui.el, 'is-relocated');
        }
        ui.countEl.textContent = `× ${Math.max(1, Math.floor(entry.totalCount))}`;
        if (entry.coinType === 'gold') {
            const cny = Dambo.utils.formatPrice(entry.totalPriceSeeds);
            if (cny) {
                if (!ui.priceEl) {
                    ui.priceEl = Dambo.utils.el('span', 'price-badge', cny);
                    ui.el.appendChild(ui.priceEl);
                } else ui.priceEl.textContent = cny;
            }
        }
        if (!isSnap) replayAnim(ui.countEl, 'is-pulsing');
        autoScroll.schedule();
    },
    onExpire: (entry) => {
        if (entry.data?.el?.dataset?.giftComboKey === entry.key) delete entry.data.el.dataset.giftComboKey;
    },
});

function buildInteractionItem(kind, item) {
    const icon = INTERACT_ICONS[kind] || '';
    const actionText = kind === 'like' ? (item.content || '为主播点赞了') : Dambo.utils.formatInteract(item).summaryText;
    return Dambo.utils.el('div', `danmaku-item item-interaction item-${kind}`,
        buildUserIdentity(item, runtimeConfig, { extraBadge: icon ? { className: 'event-icon', text: icon } : null }),
        Dambo.utils.el('span', 'event-action', actionText),
    );
}

function buildSystemItem(kind, item) {
    const spec = SYSTEM_EVENT_SPECS[kind] || { icon: '📢', fallback: '' };
    let text = item.content || '';
    if (spec.prefix) text = text ? `${spec.prefix}${text}` : spec.fallback;
    else if (spec.includeUname) text = `${item.uname ? `${item.uname} ` : ''}${text || spec.fallback}`;
    else text = text || spec.fallback;
    return Dambo.utils.el('div', `danmaku-item item-system${spec.alert ? ' item-alert' : ''}`,
        Dambo.utils.el('span', 'event-icon', spec.icon),
        Dambo.utils.el('span', 'system-text', text),
    );
}

function renderItem(item, options = {}) {
    if (!item) return;
    const kind = item.kind || 'chat';
    if ((kind === 'like' && !runtimeConfig.show_like) || IGNORED_KINDS.has(kind)) return;
    if (kind === 'enter') return showEnterInDock(item, options);
    if (Dambo.utils.isSuperChat(kind) || kind === 'guard') addPinnedHighlight(item, options);
    if (kind === 'gift') return giftCombos.push(item, options);

    const div = kind === 'guard' ? buildGuardItem(item, runtimeConfig)
        : Dambo.utils.isSuperChat(kind) ? buildSuperChatItem(item, runtimeConfig)
        : kind in INTERACT_ICONS ? buildInteractionItem(kind, item)
        : kind in SYSTEM_EVENT_SPECS ? buildSystemItem(kind, item)
        : buildChatItem(item, runtimeConfig);
    if (!div) return;
    container.appendChild(div);
    pruneOverflowItems();
    autoScroll.schedule();
}

applyVisualStyles(document.documentElement?.style, overlayLayout, enterDock, runtimeConfig);
if (Dambo.config && typeof Dambo.config.followActive === 'function') {
    Dambo.config.followActive(applyPlatformConfig);
}

const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
client.on('snapshot', (snapshotData) => {
    clearAllState();
    const items = snapshotData?.items;
    if (!Array.isArray(items)) return;
    const now = Date.now();
    items.filter((it) => it && it.kind !== 'enter').slice(-runtimeConfig.max_items)
        .forEach((it) => renderItem(it, { isSnapshot: true }));
    giftCombos.pruneExpiredSnapshots();
    for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it?.kind === 'enter') {
            if (it.timestamp && now - it.timestamp < runtimeConfig.enter_ttl_ms) showEnterInDock(it, { isSnapshot: true });
            break;
        }
    }
});
client.on('event', (item, meta) => renderItem(item, meta || { isSnapshot: false }));
