import { DEFAULTS, CONFIG_KEYS, FIELD_SPECS, normalizeField, applyVisualStyles, buildUserIdentity, buildPinCard, buildChatItem, buildSuperChatItem, buildGuardItem, buildGiftCard } from './shared.js';

const U = Dambo.utils, $ = (id) => document.getElementById(id);
const overlayLayout = document.querySelector('.overlay-layout'), scPinBar = $('sc-pin-bar'), container = $('danmaku-container'), enterDock = $('enter-dock');
const params = new URLSearchParams(location.search);
const hasQ = Object.fromEntries(CONFIG_KEYS.map((k) => [k, k === 'bg_opacity' ? (params.has('bg_opacity') || params.has('opacity')) : params.has(k)]));
const cfg = { ...DEFAULTS };
for (const k of CONFIG_KEYS) if (hasQ[k]) cfg[k] = FIELD_SPECS[k]?.type === 'bool' ? U.getQueryBool(k, DEFAULTS[k]) : normalizeField(k, k === 'bg_opacity' ? (params.get('bg_opacity') ?? params.get('opacity')) : U.getQueryParam(k, String(DEFAULTS[k])));

const FADE_MS = 280, IGNORED = new Set(['room_info', 'session_end', 'reconnected', 'superchat_delete', 'combo_end']);
const INTERACT_ICONS = { guard_enter: '', follow: '❤️', special_follow: '⭐', mutual_follow: '🤝', share: '🔗', like: '👍' };
const SYS_SPECS = {
    live: { icon: '🟢', fb: '直播开始' }, preparing: { icon: '🌙', fb: '主播下播' }, room_change: { icon: '📢', pre: '房间变更：', fb: '房间信息变更' },
    room_silent: { icon: '🔇', fb: '房间禁言状态变更' }, room_block: { icon: '🚫', uname: true, fb: '被禁言', alert: true }, warning: { icon: '⚠️', fb: '系统警告', alert: true }, cut_off: { icon: '⚠️', fb: '直播已切断', alert: true },
};
const timerBag = U.createTimerBag(), enterTimers = U.createTimerBag(), autoScroll = U.createAutoScroll(container, { thresholdPx: 24 });
const comboByEl = new WeakMap(), seenPinKeys = new Set();
const replayAnim = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

function pruneOverflow() {
    while (container.children.length > cfg.max_items) {
        const oldest = container.firstElementChild; if (!oldest) break;
        const key = oldest.dataset?.giftComboKey, entry = comboByEl.get(oldest);
        oldest.remove(); if (key && entry) giftCombos.expire(key, entry);
    }
}

function showEnterInDock(item, opts) {
    if (!enterDock || !item || !cfg.show_enter) return;
    const delayMs = U.remainingDurationMs(item, cfg.enter_ttl_ms, { isSnapshot: Boolean(opts?.isSnapshot) });
    if (delayMs <= 0) return;
    enterTimers.clearAll();
    const row = U.el('div', 'item-enter', buildUserIdentity(item, cfg, { showAvatar: true, avatarFallbackIcon: '👋' }), U.el('span', 'event-action', U.formatInteract(item).summaryText));
    enterDock.replaceChildren(row);
    enterTimers.set(() => { if (!row.isConnected) return; row.classList.add('fade-out'); enterTimers.set(() => { if (row.parentElement === enterDock) row.remove(); }, FADE_MS); }, delayMs);
}

function addPinnedHighlight(item, opts) {
    if (!scPinBar || !cfg.max_pin_cards || (!U.isSuperChat(item.kind) && item.kind !== 'guard')) return;
    const key = item.id != null ? `id:${item.id}` : `${item.kind}:${item.uid || 0}:${item.timestamp || 0}:${item.content || ''}`;
    if (seenPinKeys.has(key)) return;
    const remMs = U.remainingDurationMs(item, U.superChatDurationMs(item), { isSnapshot: Boolean(opts?.isSnapshot), minMs: 3000 });
    if (remMs <= 0) return;
    seenPinKeys.add(key);
    const { card, bar } = buildPinCard(item, cfg, { transition: `transform ${remMs}ms linear` });
    scPinBar.classList.remove('hidden'); scPinBar.prepend(card);
    while (scPinBar.children.length > cfg.max_pin_cards) scPinBar.removeChild(scPinBar.lastChild);
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = 'scaleX(0)'; }));
    timerBag.set(() => {
        if (!card.isConnected) return; card.classList.add('fade-out');
        timerBag.set(() => { if (card.isConnected) card.remove(); if (!scPinBar.children.length) scPinBar.classList.add('hidden'); }, FADE_MS);
    }, remMs);
}

function shouldRelocate(el) {
    if (!el || el.parentElement !== container || !el.nextElementSibling) return false;
    let after = 0; for (let c = el.nextElementSibling; c; c = c.nextElementSibling) if (++after >= 8) return true;
    const cR = container.getBoundingClientRect(), eR = el.getBoundingClientRect();
    return cR.height > 0 && eR.height > 0 && eR.top < cR.top - 2;
}

const giftCombos = U.createGiftComboTracker({
    windowMs: 4000, useServerComboStayTime: true, canMerge: (e) => Boolean(e.data?.el?.isConnected),
    onCreate: (entry, item, opts) => {
        const ui = buildGiftCard(item, cfg, entry.giftName, entry.coinType, entry.totalCount, entry.totalPriceSeeds);
        ui.el.dataset.giftComboKey = entry.key; comboByEl.set(ui.el, entry); entry.data = ui;
        container.appendChild(ui.el); pruneOverflow();
        if (ui.el.isConnected && !opts?.isSnapshot) replayAnim(ui.countEl, 'is-pulsing');
        autoScroll.schedule();
    },
    onUpdate: (entry, _d, _it, opts) => {
        const ui = entry.data, isSnap = Boolean(opts?.isSnapshot); if (!ui?.el?.isConnected) return;
        if (shouldRelocate(ui.el)) { container.appendChild(ui.el); if (!isSnap) replayAnim(ui.el, 'is-relocated'); }
        ui.countEl.textContent = `× ${Math.max(1, Math.floor(entry.totalCount))}`;
        if (entry.coinType === 'gold') { const cny = U.formatPrice(entry.totalPriceSeeds); if (cny) ui.priceEl ? (ui.priceEl.textContent = cny) : ui.el.appendChild(ui.priceEl = U.el('span', 'price-badge', cny)); }
        if (!isSnap) replayAnim(ui.countEl, 'is-pulsing');
        autoScroll.schedule();
    },
    onExpire: (e) => { if (e.data?.el?.dataset?.giftComboKey === e.key) delete e.data.el.dataset.giftComboKey; },
});

function renderItem(item, opts = {}) {
    if (!item) return;
    const kind = item.kind || 'chat';
    if ((kind === 'like' && !cfg.show_like) || IGNORED.has(kind)) return;
    if (kind === 'enter') return showEnterInDock(item, opts);
    if (U.isSuperChat(kind) || kind === 'guard') addPinnedHighlight(item, opts);
    if (kind === 'gift') return giftCombos.push(item, opts);
    let div = null;
    if (kind === 'guard') div = buildGuardItem(item, cfg);
    else if (U.isSuperChat(kind)) div = buildSuperChatItem(item, cfg);
    else if (kind in INTERACT_ICONS) {
        const icon = INTERACT_ICONS[kind], txt = kind === 'like' ? (item.content || '为主播点赞了') : U.formatInteract(item).summaryText;
        div = U.el('div', `danmaku-item item-interaction item-${kind}`, buildUserIdentity(item, cfg, { extraBadge: icon ? { className: 'event-icon', text: icon } : null }), U.el('span', 'event-action', txt));
    } else if (kind in SYS_SPECS) {
        const s = SYS_SPECS[kind], c = item.content || '';
        const txt = s.pre ? (c ? `${s.pre}${c}` : s.fb) : s.uname ? `${item.uname ? `${item.uname} ` : ''}${c || s.fb}` : (c || s.fb);
        div = U.el('div', `danmaku-item item-system${s.alert ? ' item-alert' : ''}`, U.el('span', 'event-icon', s.icon), U.el('span', 'system-text', txt));
    } else div = buildChatItem(item, cfg);
    if (div) { container.appendChild(div); pruneOverflow(); autoScroll.schedule(); }
}

applyVisualStyles(document.documentElement?.style, overlayLayout, enterDock, cfg);
Dambo.config?.followActive?.((next) => {
    if (!next || typeof next !== 'object') return;
    for (const k of CONFIG_KEYS) if (!hasQ[k] && next[k] != null) cfg[k] = normalizeField(k, next[k]);
    pruneOverflow();
    if (scPinBar) { while (scPinBar.children.length > cfg.max_pin_cards) scPinBar.removeChild(scPinBar.lastChild); if (!cfg.max_pin_cards || !scPinBar.children.length) scPinBar.classList.add('hidden'); }
    if (!cfg.show_enter && enterDock) { enterTimers.clearAll(); enterDock.replaceChildren(); }
    applyVisualStyles(document.documentElement?.style, overlayLayout, enterDock, cfg);
});

const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
client.on('snapshot', (snap) => {
    timerBag.clearAll(); giftCombos.clear(); enterTimers.clearAll(); autoScroll.reset(); seenPinKeys.clear();
    container.replaceChildren(); enterDock?.replaceChildren(); if (scPinBar) { scPinBar.replaceChildren(); scPinBar.classList.add('hidden'); }
    const items = Array.isArray(snap?.items) ? snap.items : [], now = Date.now();
    items.filter((it) => it && it.kind !== 'enter').slice(-cfg.max_items).forEach((it) => renderItem(it, { isSnapshot: true }));
    giftCombos.pruneExpiredSnapshots();
    for (let i = items.length - 1; i >= 0; i--) { if (items[i]?.kind === 'enter') { if (items[i].timestamp && now - items[i].timestamp < cfg.enter_ttl_ms) showEnterInDock(items[i], { isSnapshot: true }); break; } }
});
client.on('event', (item, meta) => renderItem(item, meta || { isSnapshot: false }));
