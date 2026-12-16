import {
    FALLBACK_CONFIG, HOT_WINDOW_LIMIT, PAGE_LIMIT, SESSION_SIGNAL_NS,
    applySummaryDelta, buildTextShadow, countPaidUsers, createEmptySummary,
    createTranslator, fetchBefore, formatCountdown, formatHHMM, formatMilliCny,
    formatMilliCnyAlways, getHighlightAccent, getScTier, hydrateSummaryFromApi,
    isScActive, normalizeIncomingEvent, recordLiveEnter, recordMatchesFilter,
    resolveLocale, roomSignalKey, shouldHighlightRecord, sortedSummaryUsers,
    upsertGift,
} from './shared.js';

const U = Dambo.utils;
const { el, clamp } = U;
const $ = (id) => document.getElementById(id);

if (U.getQueryBool('safe_top', true) === false) {
    $('app-shell').classList.add('no-safe-top');
}

let cfg = { ...FALLBACK_CONFIG };
let t = createTranslator(resolveLocale(cfg.locale));
let activeTab = 'flow';
let activeRoomId = 0;
let activeRoomName = '';
let activeIsLive = false;
let wsConnected = false;
let activeSessionId = 0;
let hydrateSeq = 0;

// Tab 1 (Flow): newest -> oldest (index 0 is newest, rendered at TOP)
let flowItems = [];
const flowNodes = new Map();     // key -> { rec, node, timeEl, contentEl, priceEl }
const flowComboMap = new Map();  // batch_combo_id -> key
let flowHasMore = false;
let flowCursor = null;
let flowLoading = false;

// High-value instant pins at top of Flow tab
const MAX_PINS = 3;
let pinnedItems = []; // [{ key, rec, expiresAt, durationMs, node, barEl, contentEl, priceEl }]

// Tab 2 (SC): active pinned first (newest -> oldest), then expired (newest -> oldest)
let scItems = [];
const scNodes = new Map();       // key -> { rec, node, countdownEl, barEl, readEl, progressWrap }
let scHasMore = false;
let scCursor = null;
let scLoading = false;
let scHydrated = false;

// Tab 3 (Summary)
let summary = createEmptySummary();

const itemKey = (rec) => rec.id > 0
    ? `id:${rec.id}`
    : `live:${rec.ts}:${rec.uid}:${rec.kind}:${rec.batch_combo_id || Math.random().toString(36).slice(2, 7)}`;

function isCurrentRoomGuard(rec) {
    const lv = Number(rec.guard_level || 0);
    if (lv < 1 || lv > 3) return false;
    if (rec.kind === 'guard') return true;
    if (rec.medal_room_id && activeRoomId > 0) {
        return Number(rec.medal_room_id) === activeRoomId;
    }
    return true;
}

function userIdentityClass(rec) {
    if (isCurrentRoomGuard(rec)) return `id-guard-${Number(rec.guard_level)}`;
    if (rec.is_admin) return 'id-admin';
    return '';
}

function buildIdentityBadges(rec) {
    const nodes = [];
    if (isCurrentRoomGuard(rec)) {
        const lv = Number(rec.guard_level);
        nodes.push(el('span', `gl-guard-icon guard-${lv}`, '⚓'));
    }
    if (rec.is_admin) {
        nodes.push(el('span', 'gl-admin-badge', t('admin_badge')));
    }
    if (rec.medal_name && rec.medal_level > 0 && U.isRoomMedal?.(rec, activeRoomId) && U.createMedalBadge) {
        const medal = U.createMedalBadge(rec);
        if (medal) nodes.push(medal);
    }
    return nodes.length ? el('span', 'gl-badges', ...nodes) : null;
}

function describeFlowContent(rec) {
    if (rec.kind === 'superchat') return rec.content || 'SC';
    if (rec.kind === 'guard') return rec.num > 1 ? `${rec.gift_name} ×${rec.num}` : rec.gift_name;
    return `${rec.gift_name} ×${rec.num}`;
}

function updateLivePill() {
    const pill = $('live-pill');
    const lbl = $('live-label');
    if (!wsConnected) {
        pill.className = 'live-pill state-off';
        lbl.textContent = t('status_off');
    } else if (activeIsLive) {
        pill.className = 'live-pill state-live';
        lbl.textContent = t('status_live');
    } else {
        pill.className = 'live-pill state-idle';
        lbl.textContent = t('status_idle');
    }
    pill.title = activeRoomId > 0
        ? (activeRoomName ? `${activeRoomName} (#${activeRoomId})` : `#${activeRoomId}`)
        : t('room_none');
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = t('plugin_title');

    const root = document.documentElement.style;
    root.setProperty('--bg-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.3)));
    root.setProperty('--text-shadow', buildTextShadow(cfg.text_shadow_strength, cfg.text_shadow_color));

    $('lbl-kpi-total').textContent = t('kpi_total');
    $('lbl-kpi-payers').textContent = t('kpi_payers');
    $('lbl-kpi-sc').textContent = t('kpi_sc');
    $('lbl-kpi-guard').textContent = t('kpi_guard');
    $('lbl-kpi-gift').textContent = t('kpi_gift');
    $('flow-top-btn').title = t('back_to_top');
    $('sc-top-btn').title = t('back_to_top');

    updateLivePill();
    renderTabs();
    renderSummary();
}

function renderTabs() {
    const tabs = [
        { id: 'flow', label: t('tab_flow') },
        { id: 'sc', label: t('tab_sc') },
        { id: 'summary', label: t('tab_summary') },
    ];
    $('tab-bar').replaceChildren(...tabs.map((tb) =>
        el('button', {
            type: 'button',
            role: 'tab',
            className: `tab-btn${activeTab === tb.id ? ' active' : ''}`,
            onClick: () => switchTab(tb.id),
        }, tb.label)
    ));
}

function switchTab(next) {
    if (activeTab === next) return;
    activeTab = next;
    renderTabs();
    ['flow', 'sc', 'summary'].forEach((name) => {
        $(`panel-${name}`).classList.toggle('active', activeTab === name);
    });
    if (activeTab === 'sc' && !scHydrated && activeRoomId > 0) {
        hydrateScTab();
    } else if (activeTab === 'summary') {
        renderSummary();
    }
}

/* ==================== High-Value Instant Pin Zone ==================== */

function renderPinZone() {
    const zone = $('pin-zone');
    zone.classList.toggle('hidden', pinnedItems.length === 0);
    if (!pinnedItems.length) {
        zone.replaceChildren();
        return;
    }
    zone.replaceChildren(...pinnedItems.map((p) => p.node));
}

function dismissPin(key) {
    const idx = pinnedItems.findIndex((p) => p.key === key);
    if (idx === -1) return;
    pinnedItems.splice(idx, 1);
    renderPinZone();
}

function upsertPin(key, rec) {
    if (!shouldHighlightRecord(rec, cfg)) return;
    const stayMs = Math.round(clamp(cfg.highlight_stay_sec, 3, 120, 15)) * 1000;
    const now = Date.now();
    const existing = pinnedItems.find((p) => p.key === key);
    if (existing) {
        existing.rec = rec;
        existing.expiresAt = now + stayMs;
        existing.durationMs = stayMs;
        existing.contentEl.textContent = describeFlowContent(rec);
        existing.priceEl.textContent = formatMilliCny(rec.total_price, t);
        existing.barEl.style.width = '100%';
        return;
    }

    const accent = getHighlightAccent(rec);
    const contentEl = el('span', 'gl-content-inline', describeFlowContent(rec));
    const priceEl = el('span', 'gl-price', formatMilliCny(rec.total_price, t));
    const barEl = el('div', 'pin-progress-bar');
    const idCls = userIdentityClass(rec);
    const badges = buildIdentityBadges(rec);

    const node = el('div', {
        className: 'pin-capsule is-pulsing',
        title: t('dismiss_pin_tip'),
        onClick: () => dismissPin(key),
    },
        el('span', 'gl-time', formatHHMM(rec.ts)),
        el('span', 'gl-inline-main',
            badges,
            el('span', 'gl-text-flow',
                el('span', `gl-uname${idCls ? ` ${idCls}` : ''}`, rec.uname),
                el('span', 'gl-sep', '·'),
                contentEl,
            ),
        ),
        priceEl,
        el('div', 'pin-progress', barEl),
    );
    node.style.setProperty('--pin-color', accent.color);
    node.style.setProperty('--pin-rgb', accent.rgb);

    pinnedItems.unshift({ key, rec, expiresAt: now + stayMs, durationMs: stayMs, node, barEl, contentEl, priceEl });
    if (pinnedItems.length > MAX_PINS) pinnedItems.length = MAX_PINS;
    renderPinZone();
}

function tickPins() {
    if (!pinnedItems.length) return;
    const now = Date.now();
    let changed = false;
    for (let i = pinnedItems.length - 1; i >= 0; i -= 1) {
        const p = pinnedItems[i];
        const rem = p.expiresAt - now;
        if (rem <= 0) {
            pinnedItems.splice(i, 1);
            changed = true;
        } else {
            const pct = Math.max(0, Math.min(100, (rem / p.durationMs) * 100));
            p.barEl.style.width = `${pct.toFixed(1)}%`;
        }
    }
    if (changed) renderPinZone();
}

/* ==================== Tab 1: Single-Line Flow ==================== */

function buildFlowRow(rec) {
    const timeEl = el('span', 'gl-time', formatHHMM(rec.ts));
    const contentEl = el('span', 'gl-content-inline', describeFlowContent(rec));
    const priceEl = el('span', 'gl-price', formatMilliCny(rec.total_price, t));
    const idCls = userIdentityClass(rec);
    const badges = buildIdentityBadges(rec);

    const node = el('div', {
        className: `flow-row k-${rec.kind}`,
        title: `${formatHHMM(rec.ts)} ${rec.uname}: ${describeFlowContent(rec)} (${formatMilliCny(rec.total_price, t)})`,
    },
        timeEl,
        el('span', 'gl-inline-main',
            badges,
            el('span', 'gl-text-flow',
                el('span', `gl-uname${idCls ? ` ${idCls}` : ''}`, rec.uname),
                el('span', 'gl-sep', '·'),
                contentEl,
            ),
        ),
        priceEl,
    );
    return { rec, node, timeEl, contentEl, priceEl };
}

function setHint(id, text) {
    const node = $(id);
    node.textContent = text || '';
    node.classList.toggle('hidden', !text);
}

function renderFlowFull() {
    const list = $('flow-list');
    flowNodes.clear();
    flowComboMap.clear();
    if (!flowItems.length) {
        list.replaceChildren(el('div', 'empty-box', t('empty_flow')));
        setHint('flow-bottom-hint', '');
        $('flow-top-btn').classList.add('hidden');
        return;
    }
    const frag = document.createDocumentFragment();
    for (const rec of flowItems) {
        const key = itemKey(rec);
        const built = buildFlowRow(rec);
        flowNodes.set(key, built);
        if (rec.kind === 'gift' && rec.batch_combo_id) {
            flowComboMap.set(rec.batch_combo_id, key);
        }
        frag.appendChild(built.node);
    }
    list.replaceChildren(frag);
    list.scrollTop = 0;
    $('flow-top-btn').classList.add('hidden');
    setHint('flow-bottom-hint', '');
}

function trimFlowHotWindow() {
    const list = $('flow-list');
    if (list.scrollTop > 24) return;
    while (flowItems.length > HOT_WINDOW_LIMIT) {
        const removed = flowItems.pop();
        if (!removed) break;
        const key = itemKey(removed);
        const entry = flowNodes.get(key);
        if (entry) {
            entry.node.remove();
            flowNodes.delete(key);
        }
        if (removed.batch_combo_id && flowComboMap.get(removed.batch_combo_id) === key) {
            flowComboMap.delete(removed.batch_combo_id);
        }
        flowHasMore = true;
    }
    if (flowItems.length > 0) {
        const oldest = flowItems[flowItems.length - 1];
        flowCursor = { ts: oldest.ts, id: oldest.id };
    }
}

/* ==================== Tab 2: SC Active Pinned + Dimmed Expired ==================== */

function sortScItems(nowMs = Date.now()) {
    scItems.sort((a, b) => {
        const aAct = isScActive(a, nowMs) ? 1 : 0;
        const bAct = isScActive(b, nowMs) ? 1 : 0;
        if (aAct !== bAct) return bAct - aAct;
        return (b.ts - a.ts) || (b.id - a.id);
    });
}

function buildScCard(rec, key, nowMs = Date.now()) {
    const tier = getScTier(rec.total_price);
    const remMs = (rec.ts + tier.durationMs) - nowMs;
    const active = remMs > 0;
    const idCls = userIdentityClass(rec);
    const badges = buildIdentityBadges(rec);

    const countdownEl = el('span', `sc-countdown${active ? '' : ' hidden'}`, active ? formatCountdown(remMs) : '');
    const readEl = el('span', `sc-read-check${rec.is_read ? '' : ' hidden'}`, '✓');
    const barEl = el('div', 'sc-progress-bar');
    if (active) barEl.style.width = `${Math.max(0, Math.min(100, (remMs / tier.durationMs) * 100)).toFixed(1)}%`;
    const progressWrap = el('div', `sc-progress${active ? '' : ' hidden'}`, barEl);

    const node = el('div', {
        className: `sc-card${active ? '' : ' is-expired'}${rec.is_read ? ' is-read' : ''}`,
        title: t('mark_read_tip'),
        onClick: () => toggleScRead(key),
    },
        el('div', 'sc-head',
            el('span', 'gl-time', formatHHMM(rec.ts)),
            el('span', 'gl-inline-main',
                badges,
                el('span', `gl-text-flow gl-uname${idCls ? ` ${idCls}` : ''}`, rec.uname),
            ),
            countdownEl,
            readEl,
            el('span', 'gl-price', formatMilliCnyAlways(rec.total_price)),
        ),
        el('div', 'sc-body', rec.content || 'SC'),
        progressWrap,
    );
    node.style.setProperty('--sc-color', tier.color);
    node.style.setProperty('--sc-rgb', tier.rgb);
    return { rec, node, countdownEl, barEl, readEl, progressWrap, wasActive: active };
}

async function toggleScRead(key) {
    const entry = scNodes.get(key);
    if (!entry || activeRoomId <= 0) return;
    const prev = Boolean(entry.rec.is_read);
    const next = !prev;
    entry.rec.is_read = next;
    entry.node.classList.toggle('is-read', next);
    entry.readEl.classList.toggle('hidden', !next);
    try {
        const res = await upsertGift({
            room_id: activeRoomId,
            session_id: activeSessionId || undefined,
            id: entry.rec.id || undefined,
            ts: entry.rec.ts,
            uid: entry.rec.uid,
            is_read: next,
        });
        if (res?.record?.id) {
            entry.rec.id = res.record.id;
            entry.rec.is_read = Boolean(res.record.is_read);
        }
    } catch {
        entry.rec.is_read = prev;
        entry.node.classList.toggle('is-read', prev);
        entry.readEl.classList.toggle('hidden', !prev);
    }
}

function renderScFull() {
    const list = $('sc-list');
    scNodes.clear();
    if (!scItems.length) {
        list.replaceChildren(el('div', 'empty-box', t('empty_sc')));
        setHint('sc-bottom-hint', '');
        $('sc-top-btn').classList.add('hidden');
        return;
    }
    const nowMs = Date.now();
    sortScItems(nowMs);
    const frag = document.createDocumentFragment();
    for (const rec of scItems) {
        const key = itemKey(rec);
        const built = buildScCard(rec, key, nowMs);
        scNodes.set(key, built);
        frag.appendChild(built.node);
    }
    list.replaceChildren(frag);
    setHint('sc-bottom-hint', '');
}

function tickScActiveStates() {
    if (!scNodes.size) return;
    const nowMs = Date.now();
    let needsResort = false;
    for (const entry of scNodes.values()) {
        const tier = getScTier(entry.rec.total_price);
        const remMs = (entry.rec.ts + tier.durationMs) - nowMs;
        const active = remMs > 0;
        if (active) {
            entry.countdownEl.textContent = formatCountdown(remMs);
            entry.barEl.style.width = `${Math.max(0, Math.min(100, (remMs / tier.durationMs) * 100)).toFixed(1)}%`;
        } else if (entry.wasActive) {
            entry.wasActive = false;
            entry.node.classList.add('is-expired');
            entry.countdownEl.classList.add('hidden');
            entry.progressWrap.classList.add('hidden');
            needsResort = true;
        }
    }
    if (needsResort) {
        const list = $('sc-list');
        const prevTop = list.scrollTop;
        renderScFull();
        list.scrollTop = prevTop;
    }
}

/* ==================== Tab 3: Single-Line Summary ==================== */

function renderSummary() {
    const paidUsers = countPaidUsers(summary);
    const totalViewers = Math.max(summary.total_enter_users, paidUsers);

    $('val-kpi-total').textContent = formatMilliCnyAlways(summary.total_price);
    $('val-kpi-payers').textContent = `${paidUsers} / ${totalViewers}`;
    $('val-kpi-sc').textContent = t('sc_summary_val', {
        amount: formatMilliCnyAlways(summary.sc_total),
        n: summary.sc_count,
    });
    $('val-kpi-guard').textContent = t('guard_breakdown', {
        g1: summary.guard_governor_count,
        g2: summary.guard_admiral_count,
        g3: summary.guard_captain_count,
    });
    $('row-kpi-guard').title = `${t('kpi_guard')}: ${formatMilliCnyAlways(summary.guard_total)}`;
    $('val-kpi-gift').textContent = t('gift_summary_val', {
        amount: formatMilliCnyAlways(summary.gift_total),
        n: summary.gift_count,
    });

    const list = $('summary-list');
    const ranked = sortedSummaryUsers(summary);
    if (!ranked.length) {
        list.replaceChildren(el('div', 'empty-box', t('empty_summary')));
        return;
    }
    const frag = document.createDocumentFragment();
    ranked.forEach((u, idx) => {
        frag.appendChild(el('div', 'rank-row',
            el('span', `rank-no${idx < 3 ? ' top' : ''}`, String(idx + 1)),
            el('span', 'rank-name', u.uname),
            el('span', 'rank-count', t('count_unit', { n: u.count })),
            el('span', 'rank-total', formatMilliCnyAlways(u.total_price)),
        ));
    });
    list.replaceChildren(frag);
}

/* ==================== Live Ingestion & Hydration ==================== */

function appendLiveRecord(rawItem) {
    const rec = normalizeIncomingEvent(rawItem, activeRoomId, activeSessionId);
    if (!rec) return;

    // 1. In-place combo update
    if (rec.kind === 'gift' && rec.batch_combo_id && flowComboMap.has(rec.batch_combo_id)) {
        const key = flowComboMap.get(rec.batch_combo_id);
        const entry = flowNodes.get(key);
        if (entry) {
            const addedPrice = rec.total_price;
            entry.rec.num += rec.num;
            entry.rec.total_price += addedPrice;
            entry.rec.ts = Math.max(entry.rec.ts, rec.ts);
            entry.timeEl.textContent = formatHHMM(entry.rec.ts);
            entry.contentEl.textContent = describeFlowContent(entry.rec);
            entry.priceEl.textContent = formatMilliCny(entry.rec.total_price, t);
            entry.node.title = `${formatHHMM(entry.rec.ts)} ${entry.rec.uname}: ${describeFlowContent(entry.rec)} (${formatMilliCny(entry.rec.total_price, t)})`;
            upsertPin(key, entry.rec);
            applySummaryDelta(summary, entry.rec, addedPrice, 0);
            if (activeTab === 'summary') renderSummary();
            return;
        }
    }

    if (!recordMatchesFilter(rec, cfg)) return;

    // 2. Prepend to TOP of flow list (newest first)
    const list = $('flow-list');
    if (!flowItems.length) list.replaceChildren();
    const key = itemKey(rec);
    const built = buildFlowRow(rec);
    flowItems.unshift(rec);
    flowNodes.set(key, built);
    if (rec.kind === 'gift' && rec.batch_combo_id) {
        flowComboMap.set(rec.batch_combo_id, key);
    }
    list.prepend(built.node);
    trimFlowHotWindow();
    upsertPin(key, rec);

    // 3. If SC, insert into SC tab (active pinned at top)
    if (rec.kind === 'superchat' && scHydrated) {
        scItems.unshift(rec);
        renderScFull();
    }

    // 4. Incremental summary update
    applySummaryDelta(summary, rec, rec.total_price, 1);
    if (activeTab === 'summary') renderSummary();
}

async function hydrateSession() {
    const seq = ++hydrateSeq;
    flowItems = [];
    flowHasMore = false;
    flowCursor = null;
    pinnedItems = [];
    renderPinZone();
    scItems = [];
    scHasMore = false;
    scCursor = null;
    scHydrated = false;
    summary = createEmptySummary();

    if (activeRoomId <= 0) {
        renderFlowFull();
        renderScFull();
        renderSummary();
        return;
    }

    try {
        const resp = await fetchBefore({
            room_id: activeRoomId,
            limit: PAGE_LIMIT,
            min_price_cny: cfg.min_price_cny,
            show_free_gift: cfg.show_free_gift,
            include_summary: true,
        });
        if (seq !== hydrateSeq) return;
        activeSessionId = Number(resp.session_id || 0);
        flowItems = Array.isArray(resp.items) ? resp.items.slice() : [];
        flowHasMore = Boolean(resp.has_more);
        flowCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        summary = hydrateSummaryFromApi(resp.summary);
        renderFlowFull();
        renderSummary();
        if (activeTab === 'sc') {
            await hydrateScTab();
        }
    } catch {
        if (seq !== hydrateSeq) return;
        renderFlowFull();
        renderSummary();
    }
}

async function hydrateScTab() {
    const seq = hydrateSeq;
    if (activeRoomId <= 0) {
        scHydrated = true;
        renderScFull();
        return;
    }
    try {
        const resp = await fetchBefore({
            room_id: activeRoomId,
            session_id: activeSessionId,
            kind: 'superchat',
            limit: PAGE_LIMIT,
            min_price_cny: cfg.min_price_cny,
            show_free_gift: cfg.show_free_gift,
        });
        if (seq !== hydrateSeq) return;
        scItems = Array.isArray(resp.items) ? resp.items.slice() : [];
        scHasMore = Boolean(resp.has_more);
        scCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        scHydrated = true;
        renderScFull();
    } catch {
        if (seq !== hydrateSeq) return;
        scHydrated = true;
        renderScFull();
    }
}

async function loadMoreFlow() {
    if (flowLoading || !flowHasMore || !flowCursor || activeRoomId <= 0) return;
    flowLoading = true;
    setHint('flow-bottom-hint', t('loading_more'));
    const seq = hydrateSeq;
    const list = $('flow-list');
    try {
        const resp = await fetchBefore({
            room_id: activeRoomId,
            session_id: activeSessionId,
            before_ts: flowCursor.ts,
            before_id: flowCursor.id,
            limit: PAGE_LIMIT,
            min_price_cny: cfg.min_price_cny,
            show_free_gift: cfg.show_free_gift,
        });
        if (seq !== hydrateSeq) return;
        const older = Array.isArray(resp.items) ? resp.items : [];
        flowHasMore = Boolean(resp.has_more);
        flowCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        if (older.length) {
            const frag = document.createDocumentFragment();
            for (const rec of older) {
                const key = itemKey(rec);
                if (flowNodes.has(key)) continue;
                const built = buildFlowRow(rec);
                flowNodes.set(key, built);
                if (rec.kind === 'gift' && rec.batch_combo_id && !flowComboMap.has(rec.batch_combo_id)) {
                    flowComboMap.set(rec.batch_combo_id, key);
                }
                flowItems.push(rec);
                frag.appendChild(built.node);
            }
            list.appendChild(frag);
        }
        setHint('flow-bottom-hint', flowHasMore ? '' : t('no_more'));
    } catch {
        setHint('flow-bottom-hint', '');
    } finally {
        flowLoading = false;
    }
}

async function loadMoreSc() {
    if (scLoading || !scHasMore || !scCursor || activeRoomId <= 0) return;
    scLoading = true;
    setHint('sc-bottom-hint', t('loading_more'));
    const seq = hydrateSeq;
    try {
        const resp = await fetchBefore({
            room_id: activeRoomId,
            session_id: activeSessionId,
            kind: 'superchat',
            before_ts: scCursor.ts,
            before_id: scCursor.id,
            limit: PAGE_LIMIT,
            min_price_cny: cfg.min_price_cny,
            show_free_gift: cfg.show_free_gift,
        });
        if (seq !== hydrateSeq) return;
        const older = Array.isArray(resp.items) ? resp.items : [];
        scHasMore = Boolean(resp.has_more);
        scCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        if (older.length) {
            const existingKeys = new Set(scItems.map(itemKey));
            for (const rec of older) {
                const k = itemKey(rec);
                if (!existingKeys.has(k)) {
                    existingKeys.add(k);
                    scItems.push(rec);
                }
            }
            const list = $('sc-list');
            const prevTop = list.scrollTop;
            renderScFull();
            list.scrollTop = prevTop;
        }
        setHint('sc-bottom-hint', scHasMore ? '' : t('no_more'));
    } catch {
        setHint('sc-bottom-hint', '');
    } finally {
        scLoading = false;
    }
}

/* ==================== Scroll & Back-to-Top ==================== */

$('flow-list').addEventListener('scroll', () => {
    const box = $('flow-list');
    $('flow-top-btn').classList.toggle('hidden', box.scrollTop <= 24);
    if ((box.scrollHeight - box.scrollTop - box.clientHeight) <= 36) {
        loadMoreFlow();
    }
});

$('sc-list').addEventListener('scroll', () => {
    const box = $('sc-list');
    $('sc-top-btn').classList.toggle('hidden', box.scrollTop <= 24);
    if ((box.scrollHeight - box.scrollTop - box.clientHeight) <= 36) {
        loadMoreSc();
    }
});

$('flow-top-btn').addEventListener('click', () => {
    $('flow-list').scrollTo({ top: 0, behavior: 'smooth' });
});

$('sc-top-btn').addEventListener('click', () => {
    $('sc-list').scrollTo({ top: 0, behavior: 'smooth' });
});

/* ==================== Config & Boot ==================== */

async function loadConfig(rehydrateIfFilterChanged = false) {
    const prevMin = Number(cfg.min_price_cny || 0);
    const prevFree = Boolean(cfg.show_free_gift);
    const raw = await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    applyLocaleAndStyle();
    if (rehydrateIfFilterChanged && (Number(cfg.min_price_cny || 0) !== prevMin || Boolean(cfg.show_free_gift) !== prevFree)) {
        await hydrateSession();
    }
}

async function boot() {
    await loadConfig(false);
    const srv = await Dambo.system?.currentSession?.().catch(() => null);
    if (srv?.room_id > 0) {
        activeRoomId = Math.floor(Number(srv.room_id));
        activeRoomName = String(srv.room_uname || '');
        activeIsLive = Boolean(srv.is_live);
        wsConnected = Boolean(srv.connected);
        updateLivePill();
    }
    await hydrateSession();

    Dambo.config.watch(() => loadConfig(true));
    Dambo.storage.watch(SESSION_SIGNAL_NS, (ev) => {
        const key = roomSignalKey(activeRoomId);
        if (ev?.values && key in ev.values) {
            hydrateSession();
        }
    });

    const client = Dambo.connect({ channel: 'feed', showEnter: true, showLike: false, replaySnapshot: false });
    const syncConn = (st) => {
        wsConnected = st === 'open' || st === 'connected';
        updateLivePill();
    };
    syncConn(client.getState?.() || 'connecting');
    client.on('open', () => syncConn('open'));
    client.on('state', syncConn);

    client.on('room_state', async (rs) => {
        activeIsLive = Boolean(rs?.is_live);
        if (typeof rs?.connected === 'boolean') wsConnected = rs.connected;
        const nextId = Math.floor(Number(rs?.room_id || 0));
        activeRoomName = String(rs?.room_uname || '');
        updateLivePill();
        if (nextId > 0 && nextId !== activeRoomId) {
            activeRoomId = nextId;
            await hydrateSession();
        }
    });

    client.on('event', (item) => {
        if (!item?.kind) return;
        const evRoom = Math.floor(Number(item.room_id || 0));
        if (evRoom > 0 && activeRoomId > 0 && evRoom !== activeRoomId) return;
        if (item.kind === 'enter' || item.kind === 'guard_enter') {
            if (recordLiveEnter(summary, item.uid) && activeTab === 'summary') {
                renderSummary();
            }
            return;
        }
        appendLiveRecord(item);
    });

    setInterval(tickPins, 250);
    setInterval(tickScActiveStates, 1000);
}

boot();
