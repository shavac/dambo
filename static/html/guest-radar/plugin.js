import {
    STORAGE_NS, buildTextShadow, classifyGuest, createBlankRoomState, formatTimeShort, mergeGuestInfo,
    normalizeConfig, parseEnabledWindows, resolveGuestCategory, resolveLocale,
    roomStateKey, roomVeteransKey, sortPinnedAlerts, tr,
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

let config = normalizeConfig({}), locale = resolveLocale('auto'), currentRoomId = 0;
let roomState = createBlankRoomState(0), veteransSet = new Set(), pinnedAlerts = [];
const cooldownByUid = new Map(), recentEnterByUid = new Map(), ENTER_DEDUP_MS = 5000;
let activeChartWindow = '5m', cycleTimer = null, saveTimer = null, userScrolledHistory = false, recordSeq = 0;
const t = (k, v) => tr(locale, k, v);

function buildUpArrowIcon() {
    return svgEl('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        svgEl('line', { x1: 12, y1: 19, x2: 12, y2: 5 }),
        svgEl('polyline', { points: '5 12 12 5 19 12' }));
}

function buildBadgesList(rec, { isHistory = false, maxBadges = 3 } = {}) {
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
    let medal = null;
    if (rec.isRoomMedal && rec.medalName && rec.medalLevel > 0) {
        const mc = Dambo.utils.getBiliMedalColors?.(rec.medalLevel, rec.medalColors) || { bg: '#5c968e', border: '#5c968e', text: '#ffffff' };
        medal = el('span', {
            className: 'bili-medal',
            style: { '--medal-bg': mc.bg, '--medal-border': mc.border, '--medal-text': mc.text || '#ffffff' },
        }, el('span', 'bili-medal-name', rec.medalName), el('span', 'bili-medal-lv', String(rec.medalLevel)));
    }
    const left = out.slice(0, medal ? Math.max(0, maxBadges - 1) : maxBadges);
    return medal ? [...left, medal] : left;
}

const buildGuestTooltip = (rec, extra) => [rec.relationTail?.text, rec.isRoomMedal && rec.medalName && rec.medalLevel > 0 && `${rec.medalName} Lv.${rec.medalLevel}`, extra].filter(Boolean).join(' · ') || undefined;

function syncBackToTopVisibility() {
    const sc = $('history-scroll');
    const scrollable = sc.scrollHeight > sc.clientHeight + 8;
    const show = scrollable && sc.scrollTop > 8;
    userScrolledHistory = show;
    $('jump-latest-btn').classList.toggle('hidden', !show);
}

function restartChartCycle() {
    if (cycleTimer !== null) { clearInterval(cycleTimer); cycleTimer = null; }
    const secs = Number(config.chart_cycle_secs || 0), enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!config.show_chart || secs <= 0 || enabled.length <= 1) return;
    cycleTimer = setInterval(() => {
        const list = parseEnabledWindows(config.enabled_chart_windows);
        if (list.length > 1) { activeChartWindow = list[(list.indexOf(activeChartWindow) + 1) % list.length]; renderChart(); }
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
    if (!enabled.includes(activeChartWindow)) activeChartWindow = enabled.includes(config.default_chart_window) ? config.default_chart_window : enabled[0];
    refreshPinnedForConfig();
    restartChartCycle();
    renderAll();
}

const windowDurationMs = (k, now) => ({ '5m': 300000, '10m': 600000, '1h': 3600000, custom: Math.max(1, Number(config.custom_chart_minutes || 30)) * 60000 })[k] || Math.max(60000, now - Number(roomState.started_at || now));

function renderChart() {
    if (!config.show_chart) return;
    const enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!enabled.includes(activeChartWindow)) activeChartWindow = enabled[0];
    $('chart-window-tabs').replaceChildren(...enabled.map((k) => el('button', {
        type: 'button', className: `chart-tab-btn${k === activeChartWindow ? ' active' : ''}`, role: 'tab', 'aria-selected': String(k === activeChartWindow),
        onClick: () => { activeChartWindow = k; restartChartCycle(); renderChart(); },
    }, k === 'custom' ? t('win_custom', { m: config.custom_chart_minutes }) : t(`win_${k}`))));

    const nowMs = Date.now(), spanMs = windowDurationMs(activeChartWindow, nowMs), startMs = nowMs - spanMs;
    const count = 24, bucketMs = Math.max(1000, spanMs / count), buckets = new Array(count).fill(0);
    let total = 0;
    for (const ts of roomState.entry_timestamps) {
        if (ts >= startMs && ts <= nowMs + 1000) { buckets[Math.min(count - 1, Math.max(0, Math.floor((ts - startMs) / bucketMs)))] += 1; total += 1; }
    }
    const peak = Math.max(0, ...buckets), maxVal = Math.max(1, peak), w = 220, h = 22, padY = 2.5;
    $('chart-peak').textContent = t('chart_peak', { n: peak });
    $('chart-rate').textContent = t('chart_rate', { n: Math.round((total / Math.max(1, spanMs / 60000)) * 10) / 10 });
    const pts = buckets.map((v, i) => [((i / (count - 1)) * w).toFixed(1), (h - padY - (v / maxVal) * (h - padY * 2)).toFixed(1)]);
    const last = pts[pts.length - 1];
    $('chart-svg-host').replaceChildren(svgEl('svg', { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none' },
        svgEl('defs', {}, svgEl('linearGradient', { id: 'radar-spark-grad', x1: 0, y1: 0, x2: 0, y2: 1 },
            svgEl('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': '0.42' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': '0.02' }))),
        svgEl('path', { d: `M 0,${h} L ${pts.map((p) => p.join(',')).join(' L ')} L ${w},${h} Z`, fill: 'url(#radar-spark-grad)' }),
        svgEl('polyline', { points: pts.map((p) => p.join(',')).join(' '), fill: 'none', stroke: '#38bdf8', 'stroke-width': 1.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
        last && peak > 0 ? svgEl('circle', { cx: last[0], cy: last[1], r: 2, fill: '#7dd3fc' }) : null));
}

function pushHistoryRecord(rec) {
    roomState.history.unshift({
        id: rec.id, uid: rec.uid, uname: rec.uname, ts: rec.ts,
        tier: rec.tier, categoryId: rec.categoryId || null, priority: Number(rec.priority || 0),
        guardLevel: rec.guardLevel, isAdmin: rec.isAdmin, medalName: rec.medalName, medalLevel: rec.medalLevel, medalColors: rec.medalColors || null,
        isRoomMedal: rec.isRoomMedal, isReturning: rec.isReturning, isHighValueNewcomer: rec.isHighValueNewcomer,
        relationTail: rec.relationTail || null, accent: rec.accent || null, sunk: Boolean(rec.sunk),
    });
    const cap = Math.max(30, Number(config.max_history || 240));
    if (roomState.history.length > cap) roomState.history.length = cap;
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
    $('history-count').textContent = String(roomState.history.length);
    schedulePersistRoomState();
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
            el('span', 'capsule-badges', buildBadgesList(a, { isHistory: false })),
            el('button', { type: 'button', className: 'capsule-dismiss', 'aria-label': t('click_to_sink'), onClick: (e) => { e.stopPropagation(); sinkPinnedAlert(a.id); } }, '×'),
            el('div', 'capsule-progress', el('div', { className: 'capsule-progress-bar', style: { width: `${(pct * 100).toFixed(1)}%` } })),
        );
        if (a.accent) { card.style.setProperty('--accent-color', a.accent.hex); card.style.setProperty('--accent-rgb', a.accent.rgb); }
        return card;
    }));
}

function renderHistory() {
    if (!roomState.history.length) {
        $('history-list').replaceChildren(el('div', 'history-empty', t('history_empty')));
        syncBackToTopVisibility();
        return;
    }
    $('history-list').replaceChildren(...roomState.history.map((rec) => {
        const hasAccent = Boolean(rec.accent && (rec.tier === 'S' || rec.tier === 'A' || rec.sunk));
        const row = el('div', { className: `history-row tier-${rec.tier}${hasAccent ? ' has-accent' : ''}`, title: buildGuestTooltip(rec) },
            el('span', 'history-time', formatTimeShort(rec.ts)),
            el('span', 'history-name', rec.uname),
            el('span', 'capsule-badges', buildBadgesList(rec, { isHistory: true })),
        );
        if (hasAccent && rec.accent) { row.style.setProperty('--accent-color', rec.accent.hex); row.style.setProperty('--accent-rgb', rec.accent.rgb); }
        return row;
    }));
    if (!userScrolledHistory) $('history-scroll').scrollTop = 0;
    syncBackToTopVisibility();
}

const renderAll = () => { $('history-count').textContent = String(roomState.history.length); renderChart(); renderPinned(); renderHistory(); };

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

function tryMergeRecentEnter(uid, uname, info, nowMs) {
    if (!uid || uid <= 0) return false;
    const wallNow = Date.now(), recent = recentEnterByUid.get(uid);
    if (!recent || wallNow - recent.ts > ENTER_DEDUP_MS) return false;
    const pinned = pinnedAlerts.find((a) => a.id === recent.recordId);
    if (pinned) {
        const merged = mergeGuestInfo(pinned, info, config);
        Object.assign(pinned, merged, { uname: uname || pinned.uname });
        sortPinnedAlerts(pinnedAlerts);
        recent.ts = wallNow; renderPinned(); schedulePersistRoomState(); return true;
    }
    const idx = roomState.history.findIndex((r) => r.id === recent.recordId);
    if (idx === -1) return false;
    const prev = roomState.history[idx], merged = mergeGuestInfo(prev, info, config);
    const updated = { ...prev, ...merged, uname: uname || prev.uname };
    recent.ts = wallNow;
    if (!(prev.priority > 0) && merged.priority > 0) {
        roomState.key_enters += 1; if (!veteransSet.has(uid)) { veteransSet.add(uid); veteransDirty = true; }
        if (config.show_pinned_zone && canTriggerTopAlert(uid, nowMs)) {
            roomState.history.splice(idx, 1); cooldownByUid.set(uid, nowMs); pinAlert(updated);
            renderPinned(); renderHistory(); $('history-count').textContent = String(roomState.history.length); schedulePersistRoomState(); return true;
        }
    }
    roomState.history[idx] = updated; renderHistory(); $('history-count').textContent = String(roomState.history.length); schedulePersistRoomState(); return true;
}

function handleEnterEvent(ev) {
    const nowMs = Number(ev.timestamp || Date.now()), uid = Number(ev.uid || 0);
    const uname = String(ev.uname || '').trim() || (uid > 0 ? `UID:${uid}` : 'Guest');
    const info = classifyGuest(ev, { roomId: currentRoomId, veteransSet, config });
    if (tryMergeRecentEnter(uid, uname, info, nowMs)) return;
    roomState.total_enters += 1; roomState.entry_timestamps.push(nowMs);
    if (roomState.entry_timestamps.length > 12000) roomState.entry_timestamps.splice(0, roomState.entry_timestamps.length - 12000);
    const rec = { id: `gr-${++recordSeq}-${nowMs}`, uid, uname, ts: nowMs, ...info };
    if (uid > 0) {
        const w = Date.now(); recentEnterByUid.set(uid, { ts: w, recordId: rec.id });
        if (recentEnterByUid.size > 256) for (const [k, v] of recentEnterByUid) if (w - v.ts > ENTER_DEDUP_MS) recentEnterByUid.delete(k);
    }
    const isPriority = info.priority > 0;
    if (isPriority) { roomState.key_enters += 1; if (uid > 0 && !veteransSet.has(uid)) { veteransSet.add(uid); veteransDirty = true; } }
    if (config.show_pinned_zone && isPriority && canTriggerTopAlert(uid, nowMs)) { if (uid > 0) cooldownByUid.set(uid, nowMs); pinAlert(rec); renderPinned(); renderHistory(); }
    else { pushHistoryRecord({ ...rec, sunk: false }); renderHistory(); }
    $('history-count').textContent = String(roomState.history.length); renderChart(); schedulePersistRoomState();
}

function handleChatEvent(ev) {
    const uid = Number(ev.uid || 0);
    if (uid <= 0) return;
    if (!veteransSet.has(uid)) { veteransSet.add(uid); veteransDirty = true; }
    if (config.dismiss_on_chat && pinnedAlerts.length) pinnedAlerts.filter((a) => a.uid === uid).forEach((a) => sinkPinnedAlert(a.id));
}

let veteransDirty = false;
function schedulePersistRoomState() {
    if (currentRoomId <= 0 || saveTimer !== null) return;
    saveTimer = setTimeout(() => { saveTimer = null; persistRoomStateNow(); }, 5000);
}
async function persistRoomStateNow() {
    if (currentRoomId <= 0) return;
    const writeVets = veteransDirty;
    veteransDirty = false;
    try {
        await Dambo.storage.set(STORAGE_NS, roomStateKey(currentRoomId), roomState);
        if (writeVets) await Dambo.storage.set(STORAGE_NS, roomVeteransKey(currentRoomId), [...veteransSet].slice(-2000));
    } catch (_) {
        if (writeVets) veteransDirty = true;
    }
}
window.addEventListener('pagehide', () => { if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; persistRoomStateNow(); } });

let roomLoadSeq = 0;
async function switchRoom(nextRoomId) {
    const cleanId = Math.floor(Number(nextRoomId || 0));
    if (cleanId === currentRoomId) return;
    const seq = ++roomLoadSeq;
    if (currentRoomId > 0) await persistRoomStateNow();
    if (seq !== roomLoadSeq) return;
    currentRoomId = cleanId; pinnedAlerts = []; cooldownByUid.clear(); recentEnterByUid.clear();
    roomState = createBlankRoomState(cleanId); veteransSet = new Set(); veteransDirty = false;
    if (cleanId > 0) {
        const [saved, vets] = await Promise.all([
            Dambo.storage.get(STORAGE_NS, roomStateKey(cleanId)).catch(() => null),
            Dambo.storage.get(STORAGE_NS, roomVeteransKey(cleanId)).catch(() => null),
        ]);
        if (seq !== roomLoadSeq || currentRoomId !== cleanId) return;
        if (saved && Number(saved.room_id) === cleanId) {
            const liveHist = roomState.history, liveTs = roomState.entry_timestamps, liveEnters = roomState.total_enters, liveKey = roomState.key_enters;
            const savedHist = Array.isArray(saved.history) ? saved.history : [];
            const savedTs = Array.isArray(saved.entry_timestamps) ? saved.entry_timestamps : [];
            const seenIds = new Set(liveHist.map((r) => r.id));
            const mergedHist = [...liveHist, ...savedHist.filter((r) => !seenIds.has(r.id))].slice(0, Math.max(30, Number(config.max_history || 240)));
            const mergedTs = [...savedTs, ...liveTs].slice(-12000);
            roomState = {
                ...createBlankRoomState(cleanId), ...saved,
                total_enters: Number(saved.total_enters || 0) + liveEnters,
                key_enters: Number(saved.key_enters || 0) + liveKey,
                entry_timestamps: mergedTs, history: mergedHist,
            };
        }
        if (Array.isArray(vets)) vets.forEach((v) => { const n = Number(v); if (n > 0) veteransSet.add(n); });
    }
    renderAll();
}

async function init() {
    const backBtn = $('jump-latest-btn');
    backBtn.replaceChildren(buildUpArrowIcon());
    $('history-scroll').addEventListener('scroll', syncBackToTopVisibility, { passive: true });
    if (typeof ResizeObserver === 'function') new ResizeObserver(syncBackToTopVisibility).observe($('history-scroll'));
    backBtn.addEventListener('click', () => {
        userScrolledHistory = false;
        $('history-scroll').scrollTo({ top: 0, behavior: 'smooth' });
        backBtn.classList.add('hidden');
    });

    // Follow active scene dynamically when no ?scene= is provided; lock when ?scene=<slug_or_id> is set
    let initialApplied = false;
    Dambo.config.followActive((nextCfg) => {
        config = nextCfg;
        if (!initialApplied) { initialApplied = true; activeChartWindow = config.default_chart_window; }
        applyConfigStyles();
    }, { normalize: normalizeConfig });

    const srv = await Dambo.system?.currentSession?.().catch(() => null);
    if (srv?.room_id) await switchRoom(Number(srv.room_id));
    Dambo.storage.watch(STORAGE_NS, (ev) => {
        const incoming = ev?.values?.[roomStateKey(currentRoomId)];
        if (!incoming || Number(incoming.room_id) !== currentRoomId) return;
        const incTotal = Number(incoming.total_enters || 0);
        if (incTotal === 0) {
            roomState = { ...createBlankRoomState(currentRoomId), ...incoming, entry_timestamps: [], history: [] };
            pinnedAlerts = []; cooldownByUid.clear(); recentEnterByUid.clear();
            renderAll();
        } else if (incTotal > Number(roomState.total_enters || 0)) {
            roomState = {
                ...createBlankRoomState(currentRoomId), ...incoming,
                entry_timestamps: Array.isArray(incoming.entry_timestamps) ? incoming.entry_timestamps : [],
                history: Array.isArray(incoming.history) ? incoming.history : [],
            };
            renderAll();
        }
    });
    window.addEventListener('dambo-locale-changed', () => { if (config.locale === 'auto') applyConfigStyles(); });
    const client = Dambo.connect({ channel: 'feed', showLike: false, replaySnapshot: false });
    const onRoom = (id) => { const rid = Math.floor(Number(id || 0)); if (rid > 0 && rid !== currentRoomId) switchRoom(rid); };
    client.on('snapshot', (s) => { if (s?.room_id > 0) onRoom(s.room_id); });
    client.on('room_state', (rs) => onRoom(rs?.room_id));
    client.on('event', (ev) => {
        if (!ev?.kind) return;
        const dispatch = () => { if (ev.kind === 'enter' || ev.kind === 'guard_enter') handleEnterEvent(ev); else if (ev.kind === 'chat') handleChatEvent(ev); };
        const rid = Math.floor(Number(ev.room_id || 0));
        if (rid > 0 && rid !== currentRoomId) switchRoom(rid).then(dispatch); else dispatch();
    });
    setInterval(tickPinnedCountdowns, 200);
    setInterval(() => { if (config.show_chart) renderChart(); }, 5000);
    window.addEventListener('beforeunload', () => { client?.close?.(); persistRoomStateNow(); });
}

init();
