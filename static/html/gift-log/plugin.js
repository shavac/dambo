import {
    FALLBACK_CONFIG, HOT_WINDOW_LIMIT, PAGE_LIMIT, SESSION_SIGNAL_NS,
    applySummaryDelta, createEmptySummary, createTranslator, fetchBefore,
    formatMilliCny, formatMilliCnyAlways, hydrateSummaryFromApi,
    normalizeIncomingEvent, recordMatchesFilter, resolveLocale, roomSignalKey,
    sortedSummaryUsers, upsertGift,
} from './shared.js';

const U = Dambo.utils;
const { el, clamp, formatClockTime } = U;
const $ = (id) => document.getElementById(id);

if (U.getQueryBool('safe_top', true) === false) {
    $('app-shell').classList.add('no-safe-top');
}

let cfg = { ...FALLBACK_CONFIG };
let t = createTranslator(resolveLocale(cfg.locale));
let activeTab = 'flow';
let activeRoomId = 0;
let activeSessionId = 0;
let hydrateSeq = 0;

// In-memory state per tab
let flowItems = [];          // oldest -> newest
const flowNodes = new Map(); // key -> { rec, node, detailEl, priceEl, timeEl }
const flowComboMap = new Map(); // batch_combo_id -> key
let flowHasMore = false;
let flowCursor = null;       // { ts, id }
let flowLoading = false;

let scItems = [];            // oldest -> newest
const scNodes = new Map();   // key -> { rec, node, readEl }
let scHasMore = false;
let scCursor = null;
let scLoading = false;
let scHydrated = false;

let summary = createEmptySummary();

const itemKey = (rec) => rec.id > 0 ? `id:${rec.id}` : `live:${rec.ts}:${rec.uid}:${rec.kind}:${rec.batch_combo_id || Math.random().toString(36).slice(2, 7)}`;

function isNearBottom(box) {
    return (box.scrollHeight - box.scrollTop - box.clientHeight) <= 36;
}

function scrollToBottom(box) {
    box.scrollTop = box.scrollHeight;
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = t('plugin_title');
    $('board').style.setProperty('--gl-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.3)));
    $('lbl-kpi-total').textContent = t('kpi_total');
    $('lbl-kpi-users').textContent = t('kpi_users');
    $('lbl-kpi-gift').textContent = t('kpi_gift');
    $('lbl-kpi-guard').textContent = t('kpi_guard');
    $('lbl-kpi-sc').textContent = t('kpi_sc');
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

function describeRecord(rec) {
    if (rec.kind === 'superchat') return rec.content || 'SC';
    if (rec.kind === 'guard') {
        const suffix = rec.num > 1 ? ` ×${rec.num}` : '';
        return `${rec.gift_name}${suffix}`;
    }
    return `${rec.gift_name} ×${rec.num}`;
}

function buildFlowRow(rec) {
    const tagText = rec.kind === 'guard' ? rec.gift_name : rec.kind === 'superchat' ? t('sc_tag') : t('gift_tag');
    const detailEl = el('div', 'gl-detail', describeRecord(rec));
    const priceEl = el('span', 'gl-price', formatMilliCny(rec.total_price, t));
    const timeEl = el('span', 'gl-time', formatClockTime(rec.ts));
    const node = el('div', `gl-row k-${rec.kind}`,
        U.createAvatar(rec.face, 'gl-avatar'),
        el('div', 'gl-body',
            el('div', 'gl-head',
                el('span', `gl-tag k-${rec.kind}`, tagText),
                el('span', 'gl-user', rec.uname),
            ),
            detailEl,
        ),
        el('div', 'gl-right', priceEl, timeEl),
    );
    return { rec, node, detailEl, priceEl, timeEl };
}

function buildScRow(rec, key) {
    const readEl = el('span', `gl-tag read-pill${rec.is_read ? '' : ' hidden'}`, `✓ ${t('read_tag')}`);
    const node = el('div', {
        className: `gl-row k-superchat is-sc-clickable${rec.is_read ? ' is-read' : ''}`,
        title: t('mark_read_tip'),
        onClick: () => toggleScRead(key),
    },
        U.createAvatar(rec.face, 'gl-avatar'),
        el('div', 'gl-body',
            el('div', 'gl-head',
                el('span', 'gl-tag k-superchat', t('sc_tag')),
                el('span', 'gl-user', rec.uname),
                readEl,
            ),
            el('div', 'gl-detail', rec.content || 'SC'),
        ),
        el('div', 'gl-right',
            el('span', 'gl-price', formatMilliCnyAlways(rec.total_price)),
            el('span', 'gl-time', formatClockTime(rec.ts)),
        ),
    );
    return { rec, node, readEl };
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
        setHint('flow-top-hint', '');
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
    setHint('flow-top-hint', flowHasMore ? '' : '');
    scrollToBottom(list);
}

function renderScFull() {
    const list = $('sc-list');
    scNodes.clear();
    if (!scItems.length) {
        list.replaceChildren(el('div', 'empty-box', t('empty_sc')));
        setHint('sc-top-hint', '');
        return;
    }
    const frag = document.createDocumentFragment();
    for (const rec of scItems) {
        const key = itemKey(rec);
        const built = buildScRow(rec, key);
        scNodes.set(key, built);
        frag.appendChild(built.node);
    }
    list.replaceChildren(frag);
    setHint('sc-top-hint', '');
    scrollToBottom(list);
}

function renderSummary() {
    $('val-kpi-total').textContent = formatMilliCnyAlways(summary.total_price);
    $('val-kpi-users').textContent = String(summary.users.size);
    $('val-kpi-gift').textContent = formatMilliCnyAlways(summary.gift_total);
    $('val-kpi-guard').textContent = formatMilliCnyAlways(summary.guard_total);
    $('val-kpi-sc').textContent = formatMilliCnyAlways(summary.sc_total);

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
            U.createAvatar(u.face, 'gl-avatar'),
            el('span', 'rank-name', u.uname),
            el('span', 'rank-count', t('count_unit', { n: u.count })),
            el('span', 'rank-total', formatMilliCnyAlways(u.total_price)),
        ));
    });
    list.replaceChildren(frag);
}

function trimFlowHotWindow() {
    const list = $('flow-list');
    if (!isNearBottom(list)) return;
    while (flowItems.length > HOT_WINDOW_LIMIT) {
        const removed = flowItems.shift();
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
        const oldest = flowItems[0];
        flowCursor = { ts: oldest.ts, id: oldest.id };
    }
}

function appendLiveRecord(rawItem) {
    const rec = normalizeIncomingEvent(rawItem, activeRoomId, activeSessionId);
    if (!rec) return;

    // 1. Check in-place combo update in hot window first
    if (rec.kind === 'gift' && rec.batch_combo_id && flowComboMap.has(rec.batch_combo_id)) {
        const key = flowComboMap.get(rec.batch_combo_id);
        const entry = flowNodes.get(key);
        if (entry) {
            const addedPrice = rec.total_price;
            entry.rec.num += rec.num;
            entry.rec.total_price += addedPrice;
            entry.rec.ts = Math.max(entry.rec.ts, rec.ts);
            entry.detailEl.textContent = describeRecord(entry.rec);
            entry.priceEl.textContent = formatMilliCny(entry.rec.total_price, t);
            entry.timeEl.textContent = formatClockTime(entry.rec.ts);
            applySummaryDelta(summary, entry.rec, addedPrice, 0);
            if (activeTab === 'summary') renderSummary();
            return;
        }
    }

    if (!recordMatchesFilter(rec, cfg)) return;

    // 2. Append to flow list
    const list = $('flow-list');
    const stick = isNearBottom(list);
    if (!flowItems.length) list.replaceChildren();
    const key = itemKey(rec);
    const built = buildFlowRow(rec);
    flowItems.push(rec);
    flowNodes.set(key, built);
    if (rec.kind === 'gift' && rec.batch_combo_id) {
        flowComboMap.set(rec.batch_combo_id, key);
    }
    list.appendChild(built.node);
    if (stick) {
        trimFlowHotWindow();
        scrollToBottom(list);
    }

    // 3. If SC, also append to SC tab
    if (rec.kind === 'superchat' && scHydrated) {
        const scList = $('sc-list');
        const stickSc = isNearBottom(scList);
        if (!scItems.length) scList.replaceChildren();
        const scBuilt = buildScRow(rec, key);
        scItems.push(rec);
        scNodes.set(key, scBuilt);
        scList.appendChild(scBuilt.node);
        if (stickSc) scrollToBottom(scList);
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
        const list = Array.isArray(resp.items) ? resp.items.slice().reverse() : [];
        flowItems = list;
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
        scItems = Array.isArray(resp.items) ? resp.items.slice().reverse() : [];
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
    setHint('flow-top-hint', t('loading_more'));
    const seq = hydrateSeq;
    const list = $('flow-list');
    const prevHeight = list.scrollHeight;
    const prevTop = list.scrollTop;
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
        const older = Array.isArray(resp.items) ? resp.items.slice().reverse() : [];
        flowHasMore = Boolean(resp.has_more);
        flowCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        if (older.length) {
            const frag = document.createDocumentFragment();
            const added = [];
            for (const rec of older) {
                const key = itemKey(rec);
                if (flowNodes.has(key)) continue;
                const built = buildFlowRow(rec);
                flowNodes.set(key, built);
                if (rec.kind === 'gift' && rec.batch_combo_id && !flowComboMap.has(rec.batch_combo_id)) {
                    flowComboMap.set(rec.batch_combo_id, key);
                }
                added.push(rec);
                frag.appendChild(built.node);
            }
            if (added.length) {
                flowItems = added.concat(flowItems);
                list.prepend(frag);
                list.scrollTop = list.scrollHeight - prevHeight + prevTop;
            }
        }
        setHint('flow-top-hint', flowHasMore ? '' : t('no_more'));
    } catch {
        setHint('flow-top-hint', '');
    } finally {
        flowLoading = false;
    }
}

async function loadMoreSc() {
    if (scLoading || !scHasMore || !scCursor || activeRoomId <= 0) return;
    scLoading = true;
    setHint('sc-top-hint', t('loading_more'));
    const seq = hydrateSeq;
    const list = $('sc-list');
    const prevHeight = list.scrollHeight;
    const prevTop = list.scrollTop;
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
        const older = Array.isArray(resp.items) ? resp.items.slice().reverse() : [];
        scHasMore = Boolean(resp.has_more);
        scCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        if (older.length) {
            const frag = document.createDocumentFragment();
            const added = [];
            for (const rec of older) {
                const key = itemKey(rec);
                if (scNodes.has(key)) continue;
                const built = buildScRow(rec, key);
                scNodes.set(key, built);
                added.push(rec);
                frag.appendChild(built.node);
            }
            if (added.length) {
                scItems = added.concat(scItems);
                list.prepend(frag);
                list.scrollTop = list.scrollHeight - prevHeight + prevTop;
            }
        }
        setHint('sc-top-hint', scHasMore ? '' : t('no_more'));
    } catch {
        setHint('sc-top-hint', '');
    } finally {
        scLoading = false;
    }
}

$('flow-list').addEventListener('scroll', () => {
    if ($('flow-list').scrollTop <= 24) loadMoreFlow();
});
$('sc-list').addEventListener('scroll', () => {
    if ($('sc-list').scrollTop <= 24) loadMoreSc();
});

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
        $('room-pill').classList.remove('hidden');
        $('room-pill').textContent = srv.room_uname ? `${srv.room_uname}` : `#${activeRoomId}`;
        $('live-dot').classList.toggle('live', Boolean(srv.is_live));
    }
    await hydrateSession();

    Dambo.config.watch(() => loadConfig(true));
    Dambo.storage.watch(SESSION_SIGNAL_NS, (ev) => {
        const key = roomSignalKey(activeRoomId);
        if (ev?.values && key in ev.values) {
            hydrateSession();
        }
    });

    const client = Dambo.connect({ channel: 'feed', showLike: false, replaySnapshot: false });
    client.on('room_state', async (rs) => {
        $('live-dot').classList.toggle('live', Boolean(rs?.is_live));
        const nextId = Math.floor(Number(rs?.room_id || 0));
        $('room-pill').classList.toggle('hidden', nextId <= 0);
        if (nextId > 0) {
            $('room-pill').textContent = rs.room_uname ? `${rs.room_uname}` : `#${nextId}`;
        }
        if (nextId > 0 && nextId !== activeRoomId) {
            activeRoomId = nextId;
            await hydrateSession();
        }
    });
    client.on('event', (item) => {
        if (!item?.kind) return;
        const evRoom = Math.floor(Number(item.room_id || 0));
        if (evRoom > 0 && activeRoomId > 0 && evRoom !== activeRoomId) return;
        appendLiveRecord(item);
    });
}

boot();
