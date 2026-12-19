import {
    HOT_HISTORY_LIMIT, MAX_COOLDOWN_ENTRIES, PAGE_LIMIT, STORAGE_NS,
    buildTextShadow, classifyGuest, formatTimeShort, mergeGuestInfo,
    normalizeConfig, parseEnabledWindows, resolveGuestCategory, resolveLocale,
    roomVeteransKey, sortPinnedAlerts, tr,
} from './shared.js';

const { el } = Dambo.utils;
const $ = (id) => document.getElementById(id);
if (Dambo.utils.getQueryBool('safe_top', true) === false) $('app-shell').classList.add('no-safe-top');
const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs, ...ch) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    ch.flat().forEach((c) => c && n.appendChild(c));
    return n;
};

let config = normalizeConfig({}), locale = resolveLocale('auto'), session = null;
let sessionStartedAt = Date.now(), totalEnters = 0;
let history = [], historyHasMore = false, historyCursor = null, historyLoading = false;
let chartBuckets = new Array(24).fill(0), chartBucketTotal = 0, chartSpanMs = 300000, chartLastShiftMs = Date.now();
let veteransSet = new Set(), veteransDirty = false, veteransTimer = null;
let pinnedAlerts = [];
const cooldownByUid = new Map(), recentEnterByUid = new Map(), ENTER_DEDUP_MS = 5000;
let activeChartWindow = '5m', cycleTimer = null, userScrolledHistory = false, recordSeq = 0;
const t = (k, v) => tr(locale, k, v);

function buildUpArrowIcon() {
    return svgEl('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        svgEl('line', { x1: 12, y1: 19, x2: 12, y2: 5 }),
        svgEl('polyline', { points: '5 12 12 5 19 12' }));
}

function buildBadgesList(rec, { maxBadges = 3 } = {}) {
    const out = [];
    if (rec.guardLevel >= 1 && rec.guardLevel <= 3) {
        const gLabel = t(`badge_guard_${rec.guardLevel}`);
        const gColor = config[`color_guard_${rec.guardLevel}`];
        out.push(el('span', {
            className: `guest-badge guard-icon guard-${rec.guardLevel}`,
            title: gLabel, 'aria-label': gLabel,
            style: gColor ? { color: gColor } : undefined,
        }, '⚓'));
    }
    if (rec.isAdmin) out.push(el('span', 'guest-badge admin', t('badge_admin')));
    if (rec.relationTail?.icon) {
        const rt = rec.relationTail;
        out.push(el('span', { className: `guest-badge tail-icon-only tail-${rt.tone || 'warm'}`, title: rt.text || undefined },
            el('img', { className: 'tail-icon', src: rt.icon, alt: '', referrerPolicy: 'no-referrer', loading: 'lazy' })));
    } else if (rec.isReturning && rec.guardLevel === 0) out.push(el('span', 'guest-badge vip', t('badge_vip')));
    if (rec.isHighValueNewcomer && rec.guardLevel === 0 && !rec.isAdmin) out.push(el('span', 'guest-badge newcomer', t('badge_high_value')));
    const medal = (rec.medalName && rec.medalLevel > 0 && (rec.isRoomMedal || config.show_other_room_medal))
        ? Dambo.utils.createMedalBadge(rec, { className: 'bili-medal', nameClass: 'bili-medal-name', levelClass: 'bili-medal-lv' })
        : null;
    const left = out.slice(0, medal ? Math.max(0, maxBadges - 1) : maxBadges);
    return medal ? [...left, medal] : left;
}

const buildGuestTooltip = (rec, extra) => [
    rec.relationTail?.text,
    (rec.isRoomMedal || config.show_other_room_medal) && rec.medalName && rec.medalLevel > 0 && `${rec.medalName} Lv.${rec.medalLevel}`,
    extra,
].filter(Boolean).join(' · ') || undefined;

function syncBackToTopVisibility() {
    const sc = $('history-scroll');
    const scrollable = sc.scrollHeight > sc.clientHeight + 8;
    const show = scrollable && sc.scrollTop > 8;
    userScrolledHistory = show;
    $('jump-latest-btn').classList.toggle('hidden', !show);
}

const windowDurationMs = (k, now) => ({
    '5m': 300000,
    '10m': 600000,
    '1h': 3600000,
    custom: Math.max(1, Number(config.custom_chart_minutes || 30)) * 60000,
})[k] || Math.max(60000, now - Number(sessionStartedAt || now));

function restartChartCycle() {
    if (cycleTimer !== null) { clearInterval(cycleTimer); cycleTimer = null; }
    const secs = Number(config.chart_cycle_secs || 0), enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!config.show_chart || secs <= 0 || enabled.length <= 1) return;
    cycleTimer = setInterval(() => {
        const list = parseEnabledWindows(config.enabled_chart_windows);
        if (list.length > 1) {
            activeChartWindow = list[(list.indexOf(activeChartWindow) + 1) % list.length];
            refreshChartBuckets();
        }
    }, secs * 1000);
}

function refreshPinnedForConfig() {
    if (!config.show_pinned_zone) {
        while (pinnedAlerts.length) pushHistoryRecord({ ...pinnedAlerts.pop(), sunk: true });
        return;
    }
    for (let i = pinnedAlerts.length - 1; i >= 0; i -= 1) {
        const a = pinnedAlerts[i];
        const cat = resolveGuestCategory(a, config);
        if (cat.priority <= 0) {
            pushHistoryRecord({ ...pinnedAlerts.splice(i, 1)[0], ...cat, sunk: true });
        } else {
            Object.assign(a, cat);
        }
    }
    sortPinnedAlerts(pinnedAlerts);
    const maxPinned = Math.max(1, Number(config.max_pinned_alerts || 4));
    while (pinnedAlerts.length > maxPinned) {
        const ov = pinnedAlerts.pop();
        if (ov) pushHistoryRecord({ ...ov, sunk: true });
    }
}

function applyConfigStyles() {
    locale = resolveLocale(config.locale === 'auto' ? '' : config.locale);
    document.documentElement.lang = locale;
    document.title = t('plugin_title');
    const app = $('radar-app');
    app.style.setProperty('--bg-opacity', String(config.bg_opacity));
    app.style.setProperty('--chart-fs', `${config.chart_font_size}px`);
    app.style.setProperty('--pinned-fs', `${config.pinned_font_size}px`);
    app.style.setProperty('--history-fs', `${config.history_font_size}px`);
    app.style.setProperty('--text-shadow', buildTextShadow(config.text_shadow_strength, config.text_shadow_color));
    app.style.fontFamily = config.font_family ? `${config.font_family}, sans-serif` : '';
    app.classList.toggle('reduce-motion', Boolean(config.reduce_motion));
    $('radar-chart-box').classList.toggle('hidden', !config.show_chart);
    $('history-label').textContent = t('history_label');
    const backBtn = $('jump-latest-btn');
    backBtn.title = t('back_to_top');
    backBtn.setAttribute('aria-label', t('back_to_top'));
    const enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!enabled.includes(activeChartWindow)) {
        activeChartWindow = enabled.includes(config.default_chart_window) ? config.default_chart_window : enabled[0];
    }
    refreshPinnedForConfig();
    restartChartCycle();
    renderAll();
}

function shiftChartBucketsTo(nowMs = Date.now()) {
    if (activeChartWindow === 'session') {
        chartSpanMs = Math.max(60000, nowMs - Number(sessionStartedAt || nowMs));
        chartLastShiftMs = nowMs;
        return;
    }
    const spanMs = Math.max(60000, chartSpanMs || windowDurationMs(activeChartWindow, nowMs));
    const bucketMs = Math.max(1000, spanMs / 24);
    const steps = Math.floor((nowMs - chartLastShiftMs) / bucketMs);
    if (steps <= 0) return;
    if (steps >= 24) {
        chartBuckets = new Array(24).fill(0);
        chartBucketTotal = 0;
    } else {
        let dropped = 0;
        for (let i = 0; i < steps; i += 1) dropped += chartBuckets[i] || 0;
        chartBuckets = chartBuckets.slice(steps).concat(new Array(steps).fill(0));
        chartBucketTotal = Math.max(0, chartBucketTotal - dropped);
    }
    chartLastShiftMs += steps * bucketMs;
}

function renderChart() {
    if (!config.show_chart) return;
    shiftChartBucketsTo(Date.now());
    const enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!enabled.includes(activeChartWindow)) activeChartWindow = enabled[0];
    $('chart-window-tabs').replaceChildren(...enabled.map((k) => el('button', {
        type: 'button', className: `chart-tab-btn${k === activeChartWindow ? ' active' : ''}`, role: 'tab', 'aria-selected': String(k === activeChartWindow),
        onClick: () => { activeChartWindow = k; restartChartCycle(); refreshChartBuckets(); },
    }, k === 'custom' ? t('win_custom', { m: config.custom_chart_minutes }) : t(`win_${k}`))));

    const buckets = chartBuckets.length === 24 ? chartBuckets : new Array(24).fill(0);
    const spanMs = Math.max(60000, chartSpanMs || windowDurationMs(activeChartWindow, Date.now()));
    const peak = Math.max(0, ...buckets), maxVal = Math.max(1, peak), w = 220, h = 22, padY = 2.5;
    $('chart-peak').textContent = t('chart_peak', { n: peak });
    $('chart-rate').textContent = t('chart_rate', { n: Math.round((chartBucketTotal / Math.max(1, spanMs / 60000)) * 10) / 10 });
    const pts = buckets.map((v, i) => [((i / (buckets.length - 1)) * w).toFixed(1), (h - padY - (v / maxVal) * (h - padY * 2)).toFixed(1)]);
    const last = pts[pts.length - 1];
    $('chart-svg-host').replaceChildren(svgEl('svg', { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none' },
        svgEl('defs', {}, svgEl('linearGradient', { id: 'radar-spark-grad', x1: 0, y1: 0, x2: 0, y2: 1 },
            svgEl('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': '0.42' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': '0.02' }))),
        svgEl('path', { d: `M 0,${h} L ${pts.map((p) => p.join(',')).join(' L ')} L ${w},${h} Z`, fill: 'url(#radar-spark-grad)' }),
        svgEl('polyline', { points: pts.map((p) => p.join(',')).join(' '), fill: 'none', stroke: '#38bdf8', 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
        last && peak > 0 ? svgEl('circle', { cx: last[0], cy: last[1], r: 2, fill: '#7dd3fc' }) : null));
}

function toHistoryRecord(rec) {
    return {
        id: rec.id, dbId: Number(rec.dbId || 0), uid: rec.uid, uname: rec.uname, ts: rec.ts,
        tier: rec.tier, categoryId: rec.categoryId || null, priority: Number(rec.priority || 0),
        guardLevel: rec.guardLevel, isAdmin: rec.isAdmin, medalName: rec.medalName, medalLevel: rec.medalLevel,
        medalColors: rec.medalColors || null, isRoomMedal: rec.isRoomMedal, isReturning: rec.isReturning,
        isHighValueNewcomer: rec.isHighValueNewcomer, relationTail: rec.relationTail || null,
        accent: rec.accent || null, sunk: Boolean(rec.sunk),
    };
}

function pushHistoryRecord(rec) {
    history.unshift(toHistoryRecord(rec));
    const hotCap = Math.min(Math.max(30, Number(config.max_history || 240)), HOT_HISTORY_LIMIT);
    if (!userScrolledHistory && history.length > hotCap) {
        history.length = hotCap;
        historyHasMore = true;
        const oldest = history[history.length - 1];
        if (oldest) historyCursor = { ts: oldest.ts, id: oldest.dbId || undefined };
    }
}

function pinAlert(rec) {
    const durationMs = Math.max(3, Number(rec.durationSecs || 15)) * 1000;
    const now = Date.now();
    const existingIdx = rec.uid > 0 ? pinnedAlerts.findIndex((a) => a.uid === rec.uid) : -1;
    if (existingIdx !== -1) pinnedAlerts.splice(existingIdx, 1);
    pinnedAlerts.push({ ...rec, enteredAt: now, durationMs, expiresAt: now + durationMs });
    sortPinnedAlerts(pinnedAlerts);
    const maxPinned = Math.max(1, Number(config.max_pinned_alerts || 4));
    while (pinnedAlerts.length > maxPinned) {
        const evicted = pinnedAlerts.pop();
        if (evicted) pushHistoryRecord({ ...evicted, sunk: true });
    }
}

function sinkPinnedAlert(alertId) {
    const idx = pinnedAlerts.findIndex((a) => a.id === alertId);
    if (idx === -1) return;
    pushHistoryRecord({ ...pinnedAlerts.splice(idx, 1)[0], sunk: true });
    renderPinned();
    renderHistory();
    $('history-count').textContent = String(Math.max(totalEnters, history.length));
}

function renderPinned() {
    const zone = $('pinned-zone');
    if (!config.show_pinned_zone || !pinnedAlerts.length) {
        zone.classList.add('hidden');
        $('pinned-list').replaceChildren();
        return;
    }
    zone.classList.remove('hidden');
    const now = Date.now();
    $('pinned-list').replaceChildren(...pinnedAlerts.map((a) => {
        const pct = Math.max(0, Math.min(1, (a.expiresAt - now) / a.durationMs));
        const card = el('div', {
            className: `pinned-capsule tier-${a.tier}${!config.reduce_motion && now - a.enteredAt < 1900 ? ' is-pulsing' : ''}`,
            title: buildGuestTooltip(a, t('click_to_sink')), 'data-alert-id': a.id,
            onClick: () => sinkPinnedAlert(a.id),
        },
            el('span', 'capsule-name', a.uname),
            el('span', 'capsule-badges', buildBadgesList(a)),
            el('button', { type: 'button', className: 'capsule-dismiss', 'aria-label': t('click_to_sink'), onClick: (e) => { e.stopPropagation(); sinkPinnedAlert(a.id); } }, '×'),
            el('div', 'capsule-progress', el('div', { className: 'capsule-progress-bar', style: { width: `${(pct * 100).toFixed(1)}%` } })),
        );
        if (a.accent) { card.style.setProperty('--accent-color', a.accent.hex); card.style.setProperty('--accent-rgb', a.accent.rgb); }
        return card;
    }));
}

function buildHistoryRow(rec) {
    const hasAccent = Boolean(rec.accent && (rec.tier === 'S' || rec.tier === 'A' || rec.sunk));
    const row = el('div', { className: `history-row tier-${rec.tier}${hasAccent ? ' has-accent' : ''}`, title: buildGuestTooltip(rec) },
        el('span', 'history-time', formatTimeShort(rec.ts)),
        el('span', 'history-name', rec.uname),
        el('span', 'capsule-badges', buildBadgesList(rec)),
    );
    if (hasAccent && rec.accent) {
        row.style.setProperty('--accent-color', rec.accent.hex);
        row.style.setProperty('--accent-rgb', rec.accent.rgb);
    }
    return row;
}

function renderHistory() {
    if (!history.length) {
        $('history-list').replaceChildren(el('div', 'history-empty', t('history_empty')));
        syncBackToTopVisibility();
        return;
    }
    $('history-list').replaceChildren(...history.map(buildHistoryRow));
    if (!userScrolledHistory) $('history-scroll').scrollTop = 0;
    syncBackToTopVisibility();
}

const renderAll = () => {
    $('history-count').textContent = String(Math.max(totalEnters, history.length));
    renderChart();
    renderPinned();
    renderHistory();
};

function tickPinnedCountdowns() {
    if (!pinnedAlerts.length) return;
    const now = Date.now(), expired = pinnedAlerts.filter((a) => now >= a.expiresAt).map((a) => a.id);
    if (expired.length) { expired.forEach(sinkPinnedAlert); return; }
    for (const a of pinnedAlerts) {
        const bar = $('pinned-list').querySelector(`[data-alert-id="${a.id}"] .capsule-progress-bar`);
        if (bar) bar.style.width = `${(Math.max(0, Math.min(1, (a.expiresAt - now) / a.durationMs)) * 100).toFixed(1)}%`;
    }
}

const canTriggerTopAlert = (uid, nowMs) => {
    if (!uid || uid <= 0) return true;
    const prev = cooldownByUid.get(uid);
    if (prev === undefined) return true;
    const cd = Number(config.cooldown_secs || 0);
    return cd > 0 && nowMs - prev >= cd * 1000;
};

function recordCooldown(uid, nowMs) {
    if (!uid || uid <= 0) return;
    cooldownByUid.set(uid, nowMs);
    if (cooldownByUid.size > MAX_COOLDOWN_ENTRIES) {
        const firstKey = cooldownByUid.keys().next().value;
        if (firstKey !== undefined) cooldownByUid.delete(firstKey);
    }
}

function schedulePersistVeterans() {
    if (!session || session.roomId <= 0 || !veteransDirty || veteransTimer !== null) return;
    veteransTimer = setTimeout(() => { veteransTimer = null; persistVeteransNow(); }, 10000);
}

async function persistVeteransNow(roomId = session?.roomId || 0) {
    if (roomId <= 0 || !veteransDirty) return;
    veteransDirty = false;
    try {
        await Dambo.storage.set(STORAGE_NS, roomVeteransKey(roomId), [...veteransSet].slice(-2000));
    } catch (_) {
        veteransDirty = true;
    }
}

function tryMergeRecentEnter(uid, uname, info, nowMs) {
    if (!uid || uid <= 0) return false;
    const wallNow = Date.now(), recent = recentEnterByUid.get(uid);
    if (!recent || wallNow - recent.ts > ENTER_DEDUP_MS) return false;
    const pinned = pinnedAlerts.find((a) => a.id === recent.recordId);
    if (pinned) {
        const merged = mergeGuestInfo(pinned, info, config);
        Object.assign(pinned, merged, { uname: uname || pinned.uname });
        sortPinnedAlerts(pinnedAlerts);
        recent.ts = wallNow;
        renderPinned();
        return true;
    }
    const idx = history.findIndex((r) => r.id === recent.recordId);
    if (idx === -1) return false;
    const prev = history[idx], merged = mergeGuestInfo(prev, info, config);
    const updated = { ...prev, ...merged, uname: uname || prev.uname };
    recent.ts = wallNow;
    if (!(prev.priority > 0) && merged.priority > 0) {
        if (!veteransSet.has(uid)) { veteransSet.add(uid); veteransDirty = true; schedulePersistVeterans(); }
        if (config.show_pinned_zone && canTriggerTopAlert(uid, nowMs)) {
            history.splice(idx, 1);
            recordCooldown(uid, nowMs);
            pinAlert(updated);
            renderPinned();
            renderHistory();
            return true;
        }
    }
    history[idx] = updated;
    renderHistory();
    return true;
}

function handleEnterEvent(ev) {
    const nowMs = Number(ev.timestamp || Date.now()), uid = Number(ev.uid || 0);
    const uname = String(ev.uname || '').trim() || (uid > 0 ? `UID:${uid}` : 'Guest');
    const info = classifyGuest(ev, { roomId: session?.roomId || 0, veteransSet, config });
    if (tryMergeRecentEnter(uid, uname, info, nowMs)) return;

    totalEnters += 1;
    shiftChartBucketsTo(nowMs);
    if (chartBuckets.length === 24) {
        chartBuckets[23] += 1;
        chartBucketTotal += 1;
    }
    const rec = { id: `gr-${++recordSeq}-${nowMs}`, dbId: 0, uid, uname, ts: nowMs, ...info };
    if (uid > 0) {
        const w = Date.now();
        recentEnterByUid.set(uid, { ts: w, recordId: rec.id });
        if (recentEnterByUid.size > 128) {
            for (const [k, v] of recentEnterByUid) if (w - v.ts > ENTER_DEDUP_MS) recentEnterByUid.delete(k);
        }
    }
    const isPriority = info.priority > 0;
    if (isPriority && uid > 0 && !veteransSet.has(uid)) {
        veteransSet.add(uid);
        veteransDirty = true;
        schedulePersistVeterans();
    }
    if (config.show_pinned_zone && isPriority && canTriggerTopAlert(uid, nowMs)) {
        recordCooldown(uid, nowMs);
        pinAlert(rec);
        renderPinned();
        renderHistory();
    } else {
        pushHistoryRecord({ ...rec, sunk: false });
        renderHistory();
    }
    $('history-count').textContent = String(Math.max(totalEnters, history.length));
    renderChart();
}

function handleChatEvent(ev) {
    const uid = Number(ev.uid || 0);
    if (uid <= 0) return;
    if (!veteransSet.has(uid)) {
        veteransSet.add(uid);
        veteransDirty = true;
        schedulePersistVeterans();
    }
    if (config.dismiss_on_chat && pinnedAlerts.length) {
        pinnedAlerts.filter((a) => a.uid === uid).forEach((a) => sinkPinnedAlert(a.id));
    }
}

function resetDisplayForNewSession() {
    history = [];
    historyHasMore = false;
    historyCursor = null;
    historyLoading = false;
    pinnedAlerts = [];
    cooldownByUid.clear();
    recentEnterByUid.clear();
    totalEnters = 0;
    sessionStartedAt = Date.now();
    chartBuckets = new Array(24).fill(0);
    chartBucketTotal = 0;
    chartLastShiftMs = Date.now();
    userScrolledHistory = false;
    renderAll();
}

function mapStoredEnterToRecord(raw) {
    const info = classifyGuest(raw, { roomId: session?.roomId || 0, veteransSet, config });
    return toHistoryRecord({
        id: `db-${raw.id}`,
        dbId: raw.id,
        uid: Number(raw.uid || 0),
        uname: String(raw.uname || (raw.uid > 0 ? `UID:${raw.uid}` : 'Guest')),
        ts: Number(raw.ts || Date.now()),
        ...info,
        sunk: false,
    });
}

let roomLoadSeq = 0;
let loadedVeteransRoomId = 0;

async function loadVeteransForRoom(roomId) {
    if (loadedVeteransRoomId > 0 && loadedVeteransRoomId !== roomId) {
        await persistVeteransNow(loadedVeteransRoomId);
    }
    loadedVeteransRoomId = roomId;
    veteransSet = new Set();
    veteransDirty = false;
    if (roomId <= 0) return;
    const vets = await Dambo.storage.get(STORAGE_NS, roomVeteransKey(roomId)).catch(() => null);
    if (loadedVeteransRoomId !== roomId) return;
    if (Array.isArray(vets)) vets.forEach((v) => { const n = Number(v); if (n > 0) veteransSet.add(n); });
}

async function hydrateSession() {
    const seq = ++roomLoadSeq;
    const targetRoomId = session?.roomId || 0;
    resetDisplayForNewSession();
    if (targetRoomId <= 0) return;
    if (loadedVeteransRoomId !== targetRoomId) {
        await loadVeteransForRoom(targetRoomId);
        if (seq !== roomLoadSeq) return;
    }
    try {
        const winMs = activeChartWindow === 'session' ? 0 : windowDurationMs(activeChartWindow, Date.now());
        const resp = await session.enters({
            limit: HOT_HISTORY_LIMIT,
            include_buckets: true,
            window_ms: winMs,
        });
        if (seq !== roomLoadSeq || session.roomId !== targetRoomId) return;
        sessionStartedAt = Number(resp.started_at || Date.now());
        totalEnters = Number(resp.total_enters || 0);
        history = Array.isArray(resp.items) ? resp.items.map(mapStoredEnterToRecord) : [];
        historyHasMore = Boolean(resp.has_more);
        historyCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        chartBuckets = Array.isArray(resp.buckets) && resp.buckets.length === 24 ? resp.buckets.slice() : new Array(24).fill(0);
        chartBucketTotal = Number(resp.bucket_total || 0);
        chartSpanMs = Number(resp.bucket_span_ms || winMs || 300000);
        chartLastShiftMs = Date.now();
        renderAll();
    } catch (_) {
        if (seq !== roomLoadSeq) return;
        renderAll();
    }
}

async function refreshChartBuckets() {
    if (!config.show_chart || !session || session.roomId <= 0) { renderChart(); return; }
    const room = session.roomId;
    const winMs = activeChartWindow === 'session' ? 0 : windowDurationMs(activeChartWindow, Date.now());
    try {
        const resp = await session.enters({
            limit: 1,
            include_buckets: true,
            window_ms: winMs,
        });
        if (room !== session.roomId) return;
        if (Array.isArray(resp.buckets) && resp.buckets.length === 24) {
            chartBuckets = resp.buckets.slice();
            chartBucketTotal = Number(resp.bucket_total || 0);
            chartSpanMs = Number(resp.bucket_span_ms || winMs || 300000);
            chartLastShiftMs = Date.now();
        }
    } catch (_) { /* keep existing buckets */ }
    renderChart();
}

async function loadMoreHistory() {
    if (historyLoading || !historyHasMore || !historyCursor || !session || session.roomId <= 0) return;
    const maxCap = Math.max(30, Number(config.max_history || 240));
    if (history.length >= maxCap) { historyHasMore = false; return; }
    historyLoading = true;
    const seq = roomLoadSeq;
    try {
        const resp = await session.enters({
            before_ts: historyCursor.ts,
            before_id: historyCursor.id,
            limit: Math.min(PAGE_LIMIT, maxCap - history.length),
        });
        if (seq !== roomLoadSeq) return;
        const older = Array.isArray(resp.items) ? resp.items.map(mapStoredEnterToRecord) : [];
        historyHasMore = Boolean(resp.has_more) && (history.length + older.length < maxCap);
        historyCursor = resp.next_before_ts ? { ts: resp.next_before_ts, id: resp.next_before_id } : null;
        if (older.length) {
            const seen = new Set(history.map((r) => r.id));
            const list = $('history-list');
            const frag = document.createDocumentFragment();
            for (const rec of older) {
                if (seen.has(rec.id)) continue;
                seen.add(rec.id);
                history.push(rec);
                frag.appendChild(buildHistoryRow(rec));
            }
            list.appendChild(frag);
            syncBackToTopVisibility();
        }
    } catch (_) { /* ignore transient error */ }
    finally { historyLoading = false; }
}

window.addEventListener('pagehide', () => {
    if (veteransTimer !== null) { clearTimeout(veteransTimer); veteransTimer = null; }
    persistVeteransNow();
});

async function init() {
    const backBtn = $('jump-latest-btn');
    backBtn.replaceChildren(buildUpArrowIcon());
    const sc = $('history-scroll');
    sc.addEventListener('scroll', () => {
        syncBackToTopVisibility();
        if ((sc.scrollHeight - sc.scrollTop - sc.clientHeight) <= 36) {
            loadMoreHistory();
        }
    }, { passive: true });
    if (typeof ResizeObserver === 'function') new ResizeObserver(syncBackToTopVisibility).observe(sc);
    backBtn.addEventListener('click', () => {
        userScrolledHistory = false;
        sc.scrollTo({ top: 0, behavior: 'smooth' });
        backBtn.classList.add('hidden');
    });

    let initialApplied = false;
    Dambo.config.followActive((nextCfg) => {
        config = nextCfg;
        if (!initialApplied) { initialApplied = true; activeChartWindow = config.default_chart_window; }
        applyConfigStyles();
    }, { normalize: normalizeConfig });

    window.addEventListener('dambo-locale-changed', () => { if (config.locale === 'auto') applyConfigStyles(); });

    session = Dambo.sessions.getCurrent({ showEnter: true, showLike: false });
    session.on('reset', ({ reason }) => {
        if (reason === 'room_switch') hydrateSession();
        else resetDisplayForNewSession();
    });
    session.on('enter', handleEnterEvent);
    session.on('guard_enter', handleEnterEvent);
    session.on('chat', handleChatEvent);

    await session.ready;
    await hydrateSession();

    setInterval(tickPinnedCountdowns, 200);
    setInterval(() => { if (config.show_chart) renderChart(); }, 5000);
    window.addEventListener('beforeunload', () => { session?.close?.(); persistVeteransNow(); });
}

init();
