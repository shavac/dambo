import {
    STORAGE_NS,
    classifyGuest,
    createBlankRoomState,
    formatTimeShort,
    mergeGuestInfo,
    normalizeConfig,
    parseEnabledWindows,
    resolveLocale,
    roomStateKey,
    roomVeteransKey,
    tr,
} from './shared.js';

const { el, getQueryBool } = Dambo.utils;
const $ = (id) => document.getElementById(id);

const dom = {
    shell: $('app-shell'),
    app: $('radar-app'),
    chartBox: $('radar-chart-box'),
    chartTabs: $('chart-window-tabs'),
    chartRate: $('chart-rate'),
    chartPeak: $('chart-peak'),
    chartHost: $('chart-svg-host'),
    pinnedList: $('pinned-list'),
    historyLabel: $('history-label'),
    historyCount: $('history-count'),
    historyScroll: $('history-scroll'),
    historyList: $('history-list'),
    jumpLatestBtn: $('jump-latest-btn'),
};

let config = normalizeConfig({});
let locale = resolveLocale('auto');
let currentRoomId = 0;
let roomState = createBlankRoomState(0);
let veteransSet = new Set();
let pinnedAlerts = [];
let cooldownByUid = new Map();
let recentEnterByUid = new Map();
const ENTER_DEDUP_WINDOW_MS = 5000;
let activeChartWindow = '5m';
let cycleTimer = null;
let saveTimer = null;
let userScrolledHistory = false;
let recordSeq = 0;

function t(key, vars) {
    return tr(locale, key, vars);
}

function syncSafeTop() {
    const inIframe = window.self !== window.top;
    const safeTop = getQueryBool('safe_top', !inIframe);
    dom.shell?.classList.toggle('no-safe-top', !safeTop);
}

function accentForInfo(info) {
    if (info.guardLevel === 1) return { hex: '#fb7185', rgb: '251, 113, 133' };
    if (info.guardLevel === 2) return { hex: '#c084fc', rgb: '192, 132, 252' };
    if (info.guardLevel === 3) return { hex: '#38bdf8', rgb: '56, 189, 248' };
    if (info.isAdmin) return { hex: '#f59e0b', rgb: '245, 158, 11' };
    if (info.relationTail) {
        if (info.relationTail.tone === 'fresh') return { hex: '#10b981', rgb: '16, 185, 129' };
        if (info.relationTail.tone === 'special') return { hex: '#f472b6', rgb: '244, 114, 182' };
        return { hex: '#fbbf24', rgb: '251, 191, 36' };
    }
    if (info.isHighValueNewcomer && !info.isReturning && !info.isRoomMedal) {
        return { hex: '#10b981', rgb: '16, 185, 129' };
    }
    return { hex: '#fbbf24', rgb: '251, 191, 36' };
}

function buildRelationTailBadge(rt, isHistory) {
    const hasIcon = Boolean(rt.icon);
    const hasText = Boolean(rt.shortText);
    const children = [];
    if (hasIcon && !isHistory) {
        children.push(
            el('img', {
                className: 'tail-icon',
                src: rt.icon,
                alt: '',
                referrerPolicy: 'no-referrer',
                loading: 'lazy',
            })
        );
    }
    if (hasText) {
        children.push(el('span', { className: `tail-text${hasIcon && !isHistory ? ' has-icon' : ''}` }, rt.shortText));
    }
    return el(
        'span',
        {
            className: `guest-badge tail-${rt.tone || 'warm'}${isHistory ? ' is-history-tail' : ''}`,
            title: rt.text || undefined,
        },
        children
    );
}

function buildBadgesList(rec, { isHistory = false, maxBadges = 2 } = {}) {
    const out = [];
    if (rec.guardLevel >= 1 && rec.guardLevel <= 3) {
        out.push(el('span', { className: `guest-badge guard-${rec.guardLevel}` }, t(`badge_guard_${rec.guardLevel}`)));
    }
    if (rec.isAdmin) {
        out.push(el('span', { className: 'guest-badge admin' }, t('badge_admin')));
    }
    if (rec.isRoomMedal && rec.medalName && rec.medalLevel > 0) {
        out.push(el('span', { className: 'guest-badge medal-room' }, `${rec.medalName} ${rec.medalLevel}`));
    }
    if (rec.relationTail) {
        out.push(buildRelationTailBadge(rec.relationTail, isHistory));
    } else if (rec.isReturning && rec.guardLevel === 0) {
        out.push(el('span', { className: 'guest-badge vip' }, t('badge_vip')));
    }
    if (rec.isHighValueNewcomer && rec.guardLevel === 0 && !rec.isAdmin) {
        out.push(el('span', { className: 'guest-badge newcomer' }, t('badge_high_value')));
    }
    return out.slice(0, maxBadges);
}

function buildGuestTooltip(rec, extraHint) {
    const parts = [];
    if (rec.relationTail?.text) parts.push(rec.relationTail.text);
    if (rec.isRoomMedal && rec.medalName && rec.medalLevel > 0) parts.push(`${rec.medalName} Lv.${rec.medalLevel}`);
    if (extraHint) parts.push(extraHint);
    return parts.join(' · ') || undefined;
}

function applyConfigStyles() {
    locale = resolveLocale(config.locale === 'auto' ? '' : config.locale);
    document.documentElement.lang = locale;
    dom.app.style.setProperty('--bg-opacity', String(config.bg_opacity));
    dom.app.classList.toggle('reduce-motion', Boolean(config.reduce_motion));
    dom.chartBox.classList.toggle('hidden', !config.show_chart);
    dom.historyLabel.textContent = t('history_label');
    dom.jumpLatestBtn.textContent = t('jump_latest').replace('↓', '↑');

    const enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!enabled.includes(activeChartWindow)) {
        activeChartWindow = enabled.includes(config.default_chart_window) ? config.default_chart_window : enabled[0];
    }
    restartChartCycle();
    renderAll();
}

function restartChartCycle() {
    if (cycleTimer !== null) {
        clearInterval(cycleTimer);
        cycleTimer = null;
    }
    const secs = Number(config.chart_cycle_secs || 0);
    const enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!config.show_chart || secs <= 0 || enabled.length <= 1) return;
    cycleTimer = setInterval(() => {
        const list = parseEnabledWindows(config.enabled_chart_windows);
        if (list.length <= 1) return;
        const idx = list.indexOf(activeChartWindow);
        activeChartWindow = list[(idx + 1) % list.length];
        renderChart();
    }, secs * 1000);
}

function renderStats() {
    dom.historyCount.textContent = String(roomState.history.length);
}

function windowDurationMs(winKey, nowMs) {
    if (winKey === '5m') return 5 * 60 * 1000;
    if (winKey === '10m') return 10 * 60 * 1000;
    if (winKey === '1h') return 60 * 60 * 1000;
    if (winKey === 'custom') return Math.max(1, Number(config.custom_chart_minutes || 30)) * 60 * 1000;
    return Math.max(60 * 1000, nowMs - Number(roomState.started_at || nowMs));
}

function windowLabel(winKey) {
    if (winKey === 'custom') return t('win_custom', { m: config.custom_chart_minutes });
    return t(`win_${winKey}`);
}

function renderChart() {
    if (!config.show_chart) return;
    const enabled = parseEnabledWindows(config.enabled_chart_windows);
    if (!enabled.includes(activeChartWindow)) activeChartWindow = enabled[0];

    dom.chartTabs.replaceChildren(
        ...enabled.map((winKey) =>
            el(
                'button',
                {
                    type: 'button',
                    className: `chart-tab-btn${winKey === activeChartWindow ? ' active' : ''}`,
                    role: 'tab',
                    'aria-selected': String(winKey === activeChartWindow),
                    onclick: () => {
                        activeChartWindow = winKey;
                        restartChartCycle();
                        renderChart();
                    },
                },
                windowLabel(winKey)
            )
        )
    );

    const nowMs = Date.now();
    const spanMs = windowDurationMs(activeChartWindow, nowMs);
    const startMs = nowMs - spanMs;
    const bucketCount = 24;
    const bucketMs = Math.max(1000, spanMs / bucketCount);
    const buckets = new Array(bucketCount).fill(0);
    let inWindowTotal = 0;

    for (const ts of roomState.entry_timestamps) {
        if (ts < startMs || ts > nowMs + 1000) continue;
        const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ts - startMs) / bucketMs)));
        buckets[idx] += 1;
        inWindowTotal += 1;
    }

    const peak = Math.max(0, ...buckets);
    const spanMins = Math.max(1, spanMs / 60000);
    const rate = Math.round((inWindowTotal / spanMins) * 10) / 10;
    dom.chartPeak.textContent = t('chart_peak', { n: peak });
    dom.chartRate.textContent = t('chart_rate', { n: rate });

    const svgNS = 'http://www.w3.org/2000/svg';
    const w = 220;
    const h = 24;
    const padY = 2.5;
    const maxVal = Math.max(1, peak);

    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('preserveAspectRatio', 'none');

    const defs = document.createElementNS(svgNS, 'defs');
    const grad = document.createElementNS(svgNS, 'linearGradient');
    grad.setAttribute('id', 'radar-spark-grad');
    grad.setAttribute('x1', '0');
    grad.setAttribute('y1', '0');
    grad.setAttribute('x2', '0');
    grad.setAttribute('y2', '1');
    const s1 = document.createElementNS(svgNS, 'stop');
    s1.setAttribute('offset', '0%');
    s1.setAttribute('stop-color', '#38bdf8');
    s1.setAttribute('stop-opacity', '0.42');
    const s2 = document.createElementNS(svgNS, 'stop');
    s2.setAttribute('offset', '100%');
    s2.setAttribute('stop-color', '#38bdf8');
    s2.setAttribute('stop-opacity', '0.02');
    grad.appendChild(s1);
    grad.appendChild(s2);
    defs.appendChild(grad);
    svg.appendChild(defs);

    const pts = buckets.map((val, i) => {
        const x = (i / (bucketCount - 1)) * w;
        const y = h - padY - (val / maxVal) * (h - padY * 2);
        return [x.toFixed(1), y.toFixed(1)];
    });
    const linePoints = pts.map((p) => `${p[0]},${p[1]}`).join(' ');
    const areaPath = `M 0,${h} L ${pts.map((p) => `${p[0]},${p[1]}`).join(' L ')} L ${w},${h} Z`;

    const area = document.createElementNS(svgNS, 'path');
    area.setAttribute('d', areaPath);
    area.setAttribute('fill', 'url(#radar-spark-grad)');
    svg.appendChild(area);

    const poly = document.createElementNS(svgNS, 'polyline');
    poly.setAttribute('points', linePoints);
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', '#38bdf8');
    poly.setAttribute('stroke-width', '1.5');
    poly.setAttribute('stroke-linejoin', 'round');
    poly.setAttribute('stroke-linecap', 'round');
    svg.appendChild(poly);

    const lastPt = pts[pts.length - 1];
    if (lastPt && peak > 0) {
        const dot = document.createElementNS(svgNS, 'circle');
        dot.setAttribute('cx', lastPt[0]);
        dot.setAttribute('cy', lastPt[1]);
        dot.setAttribute('r', '2');
        dot.setAttribute('fill', '#7dd3fc');
        svg.appendChild(dot);
    }

    dom.chartHost.replaceChildren(svg);
}

function sinkPinnedAlert(alertId) {
    const idx = pinnedAlerts.findIndex((a) => a.id === alertId);
    if (idx === -1) return;
    const [removed] = pinnedAlerts.splice(idx, 1);
    pushHistoryRecord({
        ...removed,
        sunk: true,
    });
    renderPinned();
    renderHistory();
    renderStats();
    schedulePersistRoomState();
}

function pushHistoryRecord(rec) {
    roomState.history.unshift({
        id: rec.id,
        uid: rec.uid,
        uname: rec.uname,
        ts: rec.ts,
        tier: rec.tier,
        guardLevel: rec.guardLevel,
        isAdmin: rec.isAdmin,
        medalName: rec.medalName,
        medalLevel: rec.medalLevel,
        isRoomMedal: rec.isRoomMedal,
        isReturning: rec.isReturning,
        isHighValueNewcomer: rec.isHighValueNewcomer,
        relationTail: rec.relationTail || null,
        accent: rec.accent,
        sunk: Boolean(rec.sunk),
    });
    const maxLen = Math.max(30, Number(config.max_history || 240));
    if (roomState.history.length > maxLen) {
        roomState.history.length = maxLen;
    }
}

function renderPinned() {
    if (pinnedAlerts.length === 0) {
        dom.pinnedList.replaceChildren(el('div', { className: 'pinned-empty' }, t('pinned_empty')));
        return;
    }
    const now = Date.now();
    const nodes = pinnedAlerts.map((alert) => {
        const isPulsing = !config.reduce_motion && now - alert.enteredAt < 2600;
        const pct = Math.max(0, Math.min(1, (alert.expiresAt - now) / alert.durationMs));
        const bar = el('div', { className: 'capsule-progress-bar' });
        bar.style.width = `${(pct * 100).toFixed(1)}%`;

        const card = el(
            'div',
            {
                className: `pinned-capsule tier-${alert.tier}${isPulsing ? ' is-pulsing' : ''}`,
                title: buildGuestTooltip(alert, t('click_to_sink')),
                'data-alert-id': alert.id,
                onclick: () => sinkPinnedAlert(alert.id),
            },
            [
                el('span', { className: 'capsule-name' }, alert.uname),
                el('span', { className: 'capsule-badges' }, buildBadgesList(alert, { isHistory: false, maxBadges: 2 })),
                el(
                    'button',
                    {
                        type: 'button',
                        className: 'capsule-dismiss',
                        'aria-label': t('click_to_sink'),
                        onclick: (e) => {
                            e.stopPropagation();
                            sinkPinnedAlert(alert.id);
                        },
                    },
                    '×'
                ),
                el('div', { className: 'capsule-progress' }, [bar]),
            ]
        );
        card.style.setProperty('--accent-color', alert.accent.hex);
        card.style.setProperty('--accent-rgb', alert.accent.rgb);
        return card;
    });
    dom.pinnedList.replaceChildren(...nodes);
}

function renderHistory() {
    if (roomState.history.length === 0) {
        dom.historyList.replaceChildren(el('div', { className: 'history-empty' }, t('history_empty')));
        return;
    }
    const nodes = roomState.history.map((rec) => {
        const row = el('div', { className: `history-row tier-${rec.tier}`, title: buildGuestTooltip(rec) }, [
            el('span', { className: 'history-time' }, formatTimeShort(rec.ts)),
            el('span', { className: 'history-name' }, rec.uname),
            el('span', { className: 'capsule-badges' }, buildBadgesList(rec, { isHistory: true, maxBadges: 2 })),
        ]);
        if (rec.accent && (rec.tier === 'S' || rec.tier === 'A')) {
            row.style.setProperty('--accent-color', rec.accent.hex);
            row.style.setProperty('--accent-rgb', rec.accent.rgb);
        }
        return row;
    });
    dom.historyList.replaceChildren(...nodes);
    if (!userScrolledHistory) {
        dom.historyScroll.scrollTop = 0;
    }
}

function renderAll() {
    renderStats();
    renderChart();
    renderPinned();
    renderHistory();
}

function tickPinnedCountdowns() {
    if (pinnedAlerts.length === 0) return;
    const now = Date.now();
    const expired = [];
    for (const a of pinnedAlerts) {
        if (now >= a.expiresAt) expired.push(a.id);
    }
    if (expired.length > 0) {
        for (const id of expired) sinkPinnedAlert(id);
        return;
    }
    for (const a of pinnedAlerts) {
        const node = dom.pinnedList.querySelector(`[data-alert-id="${a.id}"] .capsule-progress-bar`);
        if (node) {
            const pct = Math.max(0, Math.min(1, (a.expiresAt - now) / a.durationMs));
            node.style.width = `${(pct * 100).toFixed(1)}%`;
        }
    }
}

function canTriggerTopAlert(uid, nowMs) {
    if (!uid || uid <= 0) return true;
    const prev = cooldownByUid.get(uid);
    if (prev === undefined) return true;
    const cdSecs = Number(config.cooldown_secs || 0);
    if (cdSecs <= 0) return false;
    return nowMs - prev >= cdSecs * 1000;
}

function pruneRecentEnters(nowMs) {
    if (recentEnterByUid.size <= 256) return;
    for (const [k, v] of recentEnterByUid.entries()) {
        if (nowMs - v.ts > ENTER_DEDUP_WINDOW_MS) {
            recentEnterByUid.delete(k);
        }
    }
}

function tryMergeRecentEnter(uid, uname, info, nowMs) {
    if (!uid || uid <= 0) return false;
    const wallNow = Date.now();
    const recent = recentEnterByUid.get(uid);
    if (!recent || wallNow - recent.ts > ENTER_DEDUP_WINDOW_MS) return false;

    const pinned = pinnedAlerts.find((a) => a.id === recent.recordId);
    if (pinned) {
        const merged = mergeGuestInfo(pinned, info, config);
        Object.assign(pinned, merged, {
            uname: uname || pinned.uname,
            accent: accentForInfo(merged),
        });
        recent.ts = wallNow;
        renderPinned();
        schedulePersistRoomState();
        return true;
    }

    const histIdx = roomState.history.findIndex((r) => r.id === recent.recordId);
    if (histIdx !== -1) {
        const prev = roomState.history[histIdx];
        const wasKey = prev.tier === 'S' || prev.tier === 'A';
        const merged = mergeGuestInfo(prev, info, config);
        const nowKey = merged.tier === 'S' || merged.tier === 'A';
        const updated = {
            ...prev,
            ...merged,
            uname: uname || prev.uname,
            accent: accentForInfo(merged),
        };
        recent.ts = wallNow;

        if (!wasKey && nowKey) {
            roomState.key_enters += 1;
            veteransSet.add(uid);
            if (canTriggerTopAlert(uid, nowMs)) {
                roomState.history.splice(histIdx, 1);
                cooldownByUid.set(uid, nowMs);
                const durationMs = Math.max(3, Number(config.alert_duration_secs || 15)) * 1000;
                pinnedAlerts.unshift({
                    ...updated,
                    enteredAt: Date.now(),
                    durationMs,
                    expiresAt: Date.now() + durationMs,
                });
                const maxPinned = Math.max(1, Number(config.max_pinned_alerts || 4));
                while (pinnedAlerts.length > maxPinned) {
                    const overflow = pinnedAlerts.pop();
                    if (overflow) pushHistoryRecord({ ...overflow, sunk: true });
                }
                renderPinned();
                renderHistory();
                renderStats();
                schedulePersistRoomState();
                return true;
            }
        }

        roomState.history[histIdx] = updated;
        renderHistory();
        renderStats();
        schedulePersistRoomState();
        return true;
    }

    return false;
}

function handleEnterEvent(ev) {
    const nowMs = Number(ev.timestamp || Date.now());
    const uid = Number(ev.uid || 0);
    const uname = String(ev.uname || '').trim() || (uid > 0 ? `UID:${uid}` : 'Guest');
    const info = classifyGuest(ev, { roomId: currentRoomId, veteransSet, config });

    if (tryMergeRecentEnter(uid, uname, info, nowMs)) {
        return;
    }

    roomState.total_enters += 1;
    roomState.entry_timestamps.push(nowMs);
    if (roomState.entry_timestamps.length > 12000) {
        roomState.entry_timestamps.splice(0, roomState.entry_timestamps.length - 12000);
    }

    const accent = accentForInfo(info);
    const rec = {
        id: `gr-${++recordSeq}-${nowMs}`,
        uid,
        uname,
        ts: nowMs,
        ...info,
        accent,
    };

    if (uid > 0) {
        const wallNow = Date.now();
        recentEnterByUid.set(uid, { ts: wallNow, recordId: rec.id });
        pruneRecentEnters(wallNow);
    }

    const isKey = info.tier === 'S' || info.tier === 'A';
    if (isKey) {
        roomState.key_enters += 1;
        if (uid > 0) veteransSet.add(uid);
    }

    if (isKey && canTriggerTopAlert(uid, nowMs)) {
        if (uid > 0) cooldownByUid.set(uid, nowMs);
        const durationMs = Math.max(3, Number(config.alert_duration_secs || 15)) * 1000;
        pinnedAlerts.unshift({
            ...rec,
            enteredAt: Date.now(),
            durationMs,
            expiresAt: Date.now() + durationMs,
        });
        const maxPinned = Math.max(1, Number(config.max_pinned_alerts || 4));
        while (pinnedAlerts.length > maxPinned) {
            const overflow = pinnedAlerts.pop();
            if (overflow) pushHistoryRecord({ ...overflow, sunk: true });
        }
        renderPinned();
        renderHistory();
    } else {
        pushHistoryRecord({ ...rec, sunk: false });
        renderHistory();
    }

    renderStats();
    renderChart();
    schedulePersistRoomState();
}

function handleChatEvent(ev) {
    const uid = Number(ev.uid || 0);
    if (uid <= 0) return;
    veteransSet.add(uid);
    if (!config.dismiss_on_chat || pinnedAlerts.length === 0) return;
    const matched = pinnedAlerts.filter((a) => a.uid === uid);
    for (const a of matched) sinkPinnedAlert(a.id);
}

function schedulePersistRoomState() {
    if (currentRoomId <= 0) return;
    if (saveTimer !== null) return;
    saveTimer = setTimeout(() => {
        saveTimer = null;
        persistRoomStateNow();
    }, 1500);
}

async function persistRoomStateNow() {
    if (currentRoomId <= 0) return;
    try {
        await Dambo.storage.set(STORAGE_NS, roomStateKey(currentRoomId), roomState);
        const vetArr = [...veteransSet].slice(-2000);
        await Dambo.storage.set(STORAGE_NS, roomVeteransKey(currentRoomId), vetArr);
    } catch (err) {
        console.warn('[guest-radar] persist failed:', err);
    }
}

async function switchRoom(nextRoomId) {
    const cleanId = Math.floor(Number(nextRoomId || 0));
    if (cleanId === currentRoomId) return;
    if (currentRoomId > 0) await persistRoomStateNow();

    currentRoomId = cleanId;
    pinnedAlerts = [];
    cooldownByUid.clear();
    recentEnterByUid.clear();
    roomState = createBlankRoomState(cleanId);
    veteransSet = new Set();

    if (cleanId > 0) {
        try {
            const [savedState, savedVets] = await Promise.all([
                Dambo.storage.get(STORAGE_NS, roomStateKey(cleanId)).catch(() => null),
                Dambo.storage.get(STORAGE_NS, roomVeteransKey(cleanId)).catch(() => null),
            ]);
            if (savedState && Number(savedState.room_id) === cleanId) {
                roomState = {
                    ...createBlankRoomState(cleanId),
                    ...savedState,
                    entry_timestamps: Array.isArray(savedState.entry_timestamps) ? savedState.entry_timestamps : [],
                    history: Array.isArray(savedState.history) ? savedState.history : [],
                };
            }
            if (Array.isArray(savedVets)) {
                veteransSet = new Set(savedVets.map((v) => Number(v)).filter((v) => v > 0));
            }
        } catch (err) {
            console.warn('[guest-radar] load room state failed:', err);
        }
    }
    renderAll();
}

function bindScrollHandling() {
    dom.historyScroll.addEventListener('scroll', () => {
        const atTop = dom.historyScroll.scrollTop <= 6;
        userScrolledHistory = !atTop;
        dom.jumpLatestBtn.classList.toggle('hidden', atTop);
    });
    dom.jumpLatestBtn.addEventListener('click', () => {
        userScrolledHistory = false;
        dom.historyScroll.scrollTop = 0;
        dom.jumpLatestBtn.classList.add('hidden');
    });
}

async function loadConfig() {
    try {
        const initialCfg = await Dambo.config.get();
        config = normalizeConfig(initialCfg);
    } catch (err) {
        console.warn('[guest-radar] load config failed:', err);
    }
    applyConfigStyles();
}

async function init() {
    syncSafeTop();
    bindScrollHandling();

    await loadConfig();
    activeChartWindow = config.default_chart_window;
    applyConfigStyles();

    const srv = Dambo?.system?.currentSession ? await Dambo.system.currentSession().catch(() => null) : null;
    if (srv?.room_id) await switchRoom(Number(srv.room_id));

    Dambo.config.watch(() => loadConfig());
    Dambo.storage.watch(STORAGE_NS, (ev) => {
        const key = roomStateKey(currentRoomId);
        if (ev?.values && Object.prototype.hasOwnProperty.call(ev.values, key)) {
            const incoming = ev.values[key];
            if (incoming && Number(incoming.room_id) === currentRoomId) {
                roomState = {
                    ...createBlankRoomState(currentRoomId),
                    ...incoming,
                    entry_timestamps: Array.isArray(incoming.entry_timestamps) ? incoming.entry_timestamps : [],
                    history: Array.isArray(incoming.history) ? incoming.history : [],
                };
                if (roomState.total_enters === 0) {
                    pinnedAlerts = [];
                    cooldownByUid.clear();
                    recentEnterByUid.clear();
                }
                renderAll();
            }
        }
    });

    window.addEventListener('dambo-locale-changed', () => {
        if (config.locale === 'auto') applyConfigStyles();
    });

    const client = Dambo.connect({ channel: 'feed', showLike: false, replaySnapshot: false });

    client.on('snapshot', (snap) => {
        const rid = Math.floor(Number(snap?.room_id || 0));
        if (rid > 0 && rid !== currentRoomId) switchRoom(rid);
    });

    client.on('room_state', (rs) => {
        const rid = Math.floor(Number(rs?.room_id || 0));
        if (rid !== currentRoomId) switchRoom(rid);
    });

    client.on('event', (ev) => {
        if (!ev || !ev.kind) return;
        const rid = Math.floor(Number(ev.room_id || 0));
        if (rid > 0 && rid !== currentRoomId) {
            switchRoom(rid).then(() => {
                if (ev.kind === 'enter' || ev.kind === 'guard_enter') handleEnterEvent(ev);
                else if (ev.kind === 'chat') handleChatEvent(ev);
            });
            return;
        }
        if (ev.kind === 'enter' || ev.kind === 'guard_enter') {
            handleEnterEvent(ev);
        } else if (ev.kind === 'chat') {
            handleChatEvent(ev);
        }
    });

    setInterval(tickPinnedCountdowns, 200);
    setInterval(() => {
        if (config.show_chart) renderChart();
    }, 5000);

    window.addEventListener('beforeunload', () => {
        client?.close?.();
        persistRoomStateNow();
    });
}

init();
