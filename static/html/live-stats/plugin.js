import {
    FALLBACK_CONFIG,
    KEY_CURRENT,
    STORAGE_NS,
    applyServerSessionSummary,
    archiveAndStartNewSession,
    createEmptySession,
    createTranslator,
    formatClockTime,
    formatCountdown,
    formatMoney,
    getScRemainingMs,
    getScTier,
    ingestEventIntoSession,
    makeEventFingerprint,
    normalizeSession,
    resolveLocale,
} from './shared.js';

const U = Dambo.utils;
const { el, clamp } = U;
const $ = (id) => document.getElementById(id);

const TAB_ORDER = ['all', 'sc', 'guard', 'gifts', 'interaction'];

const dom = {
    shell: $('app-shell'),
    board: $('board'),
    liveDot: $('live-dot'),
    title: $('ui-title'),
    roomPill: $('room-pill'),
    durationPill: $('live-duration-pill'),
    wsPill: $('ws-pill'),
    kpiRevenue: $('kpi-revenue'),
    kpiSc: $('kpi-sc'),
    kpiGuard: $('kpi-guard'),
    kpiLike: $('kpi-like'),
    kpiDanmu: $('kpi-danmu'),
    kpiSocial: $('kpi-social'),
    tabBar: $('tab-bar'),
    subToolbar: $('sub-toolbar'),
    viewport: $('tab-viewport'),
};

if (U.getQueryBool('safe_top', true) === false) dom.shell.classList.add('no-safe-top');

let cfg = { ...FALLBACK_CONFIG };
let t = createTranslator(resolveLocale(cfg.locale));
let session = createEmptySession();
let activeTab = 'all';
let userPickedTab = false;
let allFilterType = 'all';
let allSearchQuery = '';
let scSortMode = 'time'; // 'time' | 'amount'
let giftViewMode = 'detail'; // 'detail' | 'rank'
let interSortMode = 'danmu'; // 'danmu' | 'like'
let lastRoomState = null;
let prevIsLive = null;
let liveStartMs = 0;
let persistTimerId = null;
const seenFingerprints = new Set();

function rememberFingerprint(fp) {
    if (seenFingerprints.has(fp)) return false;
    seenFingerprints.add(fp);
    if (seenFingerprints.size > 4000) {
        const it = seenFingerprints.values();
        for (let i = 0; i < 1000; i++) {
            const nxt = it.next();
            if (nxt.done) break;
            seenFingerprints.delete(nxt.value);
        }
    }
    return true;
}

function schedulePersist(immediate = false) {
    if (persistTimerId !== null) {
        clearTimeout(persistTimerId);
        persistTimerId = null;
    }
    if (immediate) {
        Dambo.storage.set(STORAGE_NS, KEY_CURRENT, session).catch(() => {});
        return;
    }
    persistTimerId = setTimeout(() => {
        persistTimerId = null;
        Dambo.storage.set(STORAGE_NS, KEY_CURRENT, session).catch(() => {});
    }, 1000);
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = t('plugin_title');
    dom.title.textContent = t('plugin_title');
    $('lbl-kpi-revenue').textContent = t('kpi_revenue');
    $('lbl-kpi-sc').textContent = t('kpi_sc');
    $('lbl-kpi-guard').textContent = t('kpi_guard');
    $('lbl-kpi-like').textContent = t('kpi_like');
    $('lbl-kpi-danmu').textContent = t('kpi_danmu');
    $('lbl-kpi-social').textContent = t('kpi_social');
    $('lbl-tab-all').textContent = t('tab_all');
    $('lbl-tab-sc').textContent = t('tab_sc');
    $('lbl-tab-guard').textContent = t('tab_guard');
    $('lbl-tab-gifts').textContent = t('tab_gifts');
    $('lbl-tab-interaction').textContent = t('tab_interaction');

    dom.board.className = `board style-${cfg.bg_style === 'transparent' ? 'transparent' : 'glass'}`;
    dom.board.style.setProperty('--ss-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.88)));
}

function formatLiveElapsed(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateLiveDurationPill() {
    if (!dom.durationPill) return;
    const isLive = Boolean(lastRoomState?.is_live);
    if (!isLive || !liveStartMs) {
        dom.durationPill.classList.add('hidden');
        dom.durationPill.textContent = '';
        return;
    }
    dom.durationPill.textContent = `${t('live_duration_prefix')} ${formatLiveElapsed(Date.now() - liveStartMs)}`;
    dom.durationPill.classList.remove('hidden');
}

function renderKpisAndCounts() {
    const k = session.kpi;
    dom.kpiRevenue.textContent = formatMoney(k.revenue_seeds, cfg, t);
    dom.kpiSc.textContent = cfg.hide_amounts
        ? String(k.sc_count)
        : `${k.sc_count} (${formatMoney(k.sc_seeds, cfg, t)})`;
    dom.kpiGuard.textContent = String(k.guard_count);
    dom.kpiLike.textContent = Number(k.like_count || 0).toLocaleString();
    dom.kpiDanmu.textContent = Number(k.danmu_count || 0).toLocaleString();
    dom.kpiSocial.textContent = `${k.follow_count} / ${k.enter_count}`;

    const visibleFeedCount = cfg.show_danmu_in_feed
        ? session.events.length
        : session.events.filter((ev) => ev && ev.type !== 'danmu').length;
    $('cnt-tab-all').textContent = String(visibleFeedCount);
    $('cnt-tab-sc').textContent = String(session.sc_list.length);
    $('cnt-tab-guard').textContent = String(session.guard_list.length);
    $('cnt-tab-gifts').textContent = String(session.gift_list.length);
    $('cnt-tab-interaction').textContent = String(Object.keys(session.interaction_by_user).length);
}

function setActiveTab(tab) {
    if (!TAB_ORDER.includes(tab)) return;
    activeTab = tab;
    dom.tabBar.querySelectorAll('.tab-btn').forEach((btn) => {
        const isOn = btn.dataset.tab === activeTab;
        btn.classList.toggle('active', isOn);
        btn.setAttribute('aria-selected', String(isOn));
    });
    renderToolbar();
    renderActiveTabBody();
}

function renderToolbar() {
    dom.subToolbar.replaceChildren();
    if (activeTab === 'all') {
        const types = [
            ['all', t('filter_all')],
            ['danmu', t('filter_danmu')],
            ['sc', t('filter_sc')],
            ['guard', t('filter_guard')],
            ['gift', t('filter_gift')],
            ['like', t('filter_like')],
            ['social', t('filter_social')],
        ];
        const chips = el('div', 'chip-group', ...types.map(([val, label]) => el('button', {
            type: 'button',
            className: `chip-btn${allFilterType === val ? ' active' : ''}`,
            onClick: () => { allFilterType = val; renderToolbar(); renderActiveTabBody(); },
        }, label)));
        const searchInp = el('input', {
            type: 'search',
            className: 'search-input',
            placeholder: t('search_placeholder'),
            value: allSearchQuery,
            onInput: (ev) => { allSearchQuery = ev.target.value; renderActiveTabBody(); },
        });
        dom.subToolbar.append(chips, searchInp);
        return;
    }

    if (activeTab === 'sc') {
        dom.subToolbar.append(
            el('div', 'chip-group',
                el('button', {
                    type: 'button',
                    className: `chip-btn${scSortMode === 'time' ? ' active' : ''}`,
                    onClick: () => { scSortMode = 'time'; renderToolbar(); renderActiveTabBody(); },
                }, t('sc_sort_time')),
                el('button', {
                    type: 'button',
                    className: `chip-btn${scSortMode === 'amount' ? ' active' : ''}`,
                    onClick: () => { scSortMode = 'amount'; renderToolbar(); renderActiveTabBody(); },
                }, t('sc_sort_amount'))
            )
        );
        return;
    }

    if (activeTab === 'gifts') {
        dom.subToolbar.append(
            el('div', 'chip-group',
                el('button', {
                    type: 'button',
                    className: `chip-btn${giftViewMode === 'detail' ? ' active' : ''}`,
                    onClick: () => { giftViewMode = 'detail'; renderToolbar(); renderActiveTabBody(); },
                }, t('gifts_mode_detail')),
                el('button', {
                    type: 'button',
                    className: `chip-btn${giftViewMode === 'rank' ? ' active' : ''}`,
                    onClick: () => { giftViewMode = 'rank'; renderToolbar(); renderActiveTabBody(); },
                }, t('gifts_mode_rank'))
            )
        );
        return;
    }

    if (activeTab === 'interaction') {
        dom.subToolbar.append(
            el('div', 'chip-group',
                el('button', {
                    type: 'button',
                    className: `chip-btn${interSortMode === 'danmu' ? ' active' : ''}`,
                    onClick: () => { interSortMode = 'danmu'; renderToolbar(); renderActiveTabBody(); },
                }, t('inter_sort_danmu')),
                el('button', {
                    type: 'button',
                    className: `chip-btn${interSortMode === 'like' ? ' active' : ''}`,
                    onClick: () => { interSortMode = 'like'; renderToolbar(); renderActiveTabBody(); },
                }, t('inter_sort_like'))
            )
        );
    }
}

function toggleScThanked(scId) {
    const idx = session.thanked_sc_ids.indexOf(scId);
    if (idx === -1) session.thanked_sc_ids.push(scId);
    else session.thanked_sc_ids.splice(idx, 1);
    schedulePersist(true);
    renderActiveTabBody();
}

function buildScCard(sc, nowMs, isActive) {
    const tier = getScTier(sc.price);
    const remMs = getScRemainingMs(sc, nowMs);
    const thanked = session.thanked_sc_ids.includes(sc.id);
    const card = el('div', {
        className: `sc-card ${isActive ? 'is-active' : 'is-expired'}`,
        style: { '--sc-hue': String(tier.hue) },
        title: t('sc_mark_thank'),
        onClick: () => toggleScThanked(sc.id),
    },
        el('div', 'sc-head',
            el('div', 'sc-user-wrap',
                U.createAvatar(sc.face, 'feed-avatar'),
                el('span', 'sc-name', sc.uname),
            ),
            el('div', 'sc-badges',
                thanked ? el('span', 'sc-thanked-pill', `✓ ${t('sc_thanked')}`) : null,
                el('span', 'sc-price', formatMoney(sc.price, cfg, t)),
                el('span', 'sc-timer', isActive ? `${t('sc_remaining')} ${formatCountdown(remMs)}` : t('sc_expired_tag')),
            )
        ),
        el('div', 'sc-message', sc.content || '(无留言)'),
        el('div', 'sc-foot',
            el('span', null, formatClockTime(sc.ts)),
            el('span', null, thanked ? `✓ ${t('sc_thanked')}` : t('sc_mark_thank'))
        )
    );
    return card;
}

function renderAllTab() {
    const q = allSearchQuery.trim().toLowerCase();
    const list = session.events.filter((ev) => {
        if (allFilterType === 'all' && !cfg.show_danmu_in_feed && ev.type === 'danmu') return false;
        if (allFilterType !== 'all' && ev.type !== allFilterType) return false;
        if (!q) return true;
        return String(ev.uname || '').toLowerCase().includes(q) || String(ev.content || '').toLowerCase().includes(q);
    });
    if (list.length === 0) {
        dom.viewport.replaceChildren(el('div', 'empty-box', t('all_empty')));
        return;
    }
    const typeLabels = {
        danmu: t('filter_danmu'), sc: t('filter_sc'), guard: t('filter_guard'),
        gift: t('filter_gift'), like: t('filter_like'), social: t('filter_social'),
    };
    const frag = document.createDocumentFragment();
    for (const ev of list.slice(0, 200)) {
        const pricePart = ev.price > 0 ? ` · ${formatMoney(ev.price, cfg, t)}` : '';
        frag.appendChild(el('div', 'feed-row',
            U.createAvatar(ev.face, 'feed-avatar'),
            el('div', 'feed-body',
                el('div', 'feed-top',
                    el('div', 'header-left',
                        el('span', `type-tag t-${ev.type}`, typeLabels[ev.type] || ev.type),
                        el('span', 'feed-user', ev.uname)
                    ),
                    el('span', 'feed-time', formatClockTime(ev.ts))
                ),
                el('div', 'feed-text', `${ev.content || ''}${pricePart}`)
            )
        ));
    }
    dom.viewport.replaceChildren(frag);
}

function renderScTab() {
    if (session.sc_list.length === 0) {
        dom.viewport.replaceChildren(el('div', 'empty-box', t('sc_empty')));
        return;
    }
    const nowMs = Date.now();
    const active = [];
    const expired = [];
    for (const sc of session.sc_list) {
        if (getScRemainingMs(sc, nowMs) > 0) active.push(sc);
        else expired.push(sc);
    }
    active.sort((a, b) => (b.price - a.price) || (b.ts - a.ts));
    if (scSortMode === 'amount') {
        expired.sort((a, b) => (b.price - a.price) || (b.ts - a.ts));
    } else {
        expired.sort((a, b) => b.ts - a.ts);
    }

    const frag = document.createDocumentFragment();
    if (active.length > 0) {
        frag.appendChild(el('div', 'section-label',
            el('span', null, `${t('sc_active_section')} (${active.length})`)
        ));
        for (const sc of active) frag.appendChild(buildScCard(sc, nowMs, true));
    }
    if (expired.length > 0) {
        frag.appendChild(el('div', 'section-label',
            el('span', null, `${t('sc_expired_section')} (${expired.length})`)
        ));
        for (const sc of expired) frag.appendChild(buildScCard(sc, nowMs, false));
    }
    dom.viewport.replaceChildren(frag);
}

function renderGuardTab() {
    if (session.guard_list.length === 0) {
        dom.viewport.replaceChildren(el('div', 'empty-box', t('guard_empty')));
        return;
    }
    const frag = document.createDocumentFragment();
    for (const g of session.guard_list) {
        const lvl = Number(g.guard_level || 3);
        frag.appendChild(el('div', `guard-card lvl-${lvl}`,
            U.createAvatar(g.face, 'feed-avatar'),
            el('div', 'feed-body',
                el('div', 'feed-top',
                    el('div', 'header-left',
                        el('span', 'guard-badge', `${g.guard_name}${g.num > 1 ? ` ×${g.num}` : ''}`),
                        el('span', 'feed-user', g.uname)
                    ),
                    el('span', 'feed-time', formatClockTime(g.ts))
                ),
                el('div', 'feed-text', g.content || `${g.action} ${g.guard_name}`)
            )
        ));
    }
    dom.viewport.replaceChildren(frag);
}

function renderGiftsTab() {
    if (session.gift_list.length === 0) {
        dom.viewport.replaceChildren(el('div', 'empty-box', t('gifts_empty')));
        return;
    }
    const frag = document.createDocumentFragment();
    if (giftViewMode === 'rank') {
        const ranked = Object.values(session.gift_by_user)
            .sort((a, b) => (b.total_seeds - a.total_seeds) || (b.total_count - a.total_count));
        ranked.slice(0, 100).forEach((u, idx) => {
            const giftSummary = Object.entries(u.gifts || {})
                .sort((a, b) => b[1] - a[1])
                .slice(0, 4)
                .map(([name, cnt]) => `${name}×${cnt}`)
                .join(' · ');
            frag.appendChild(el('div', 'rank-row',
                el('span', `rank-num${idx < 3 ? ` top-${idx + 1}` : ''}`, `#${idx + 1}`),
                U.createAvatar(u.face, 'feed-avatar'),
                el('div', 'feed-body',
                    el('span', 'feed-user', u.uname),
                    el('span', 'feed-text', giftSummary)
                ),
                el('span', 'rank-score', u.total_seeds > 0 ? formatMoney(u.total_seeds, cfg, t) : `${u.total_count} ${t('gifts_free')}`)
            ));
        });
    } else {
        for (const g of session.gift_list.slice(0, 200)) {
            frag.appendChild(el('div', 'feed-row',
                U.createAvatar(g.face, 'feed-avatar'),
                el('div', 'feed-body',
                    el('div', 'feed-top',
                        el('span', 'feed-user', g.uname),
                        el('span', 'feed-time', formatClockTime(g.ts))
                    ),
                    el('div', 'feed-text', `${g.gift_name} ×${g.count}`)
                ),
                el('span', 'rank-score', g.price > 0 ? formatMoney(g.price, cfg, t) : t('gifts_free'))
            ));
        }
    }
    dom.viewport.replaceChildren(frag);
}

function renderInteractionTab() {
    const k = session.kpi;
    const users = Object.values(session.interaction_by_user);
    const likerCount = users.filter((u) => u.likes > 0).length;
    const frag = document.createDocumentFragment();

    frag.appendChild(el('div', 'inter-summary',
        el('div', 'inter-stat', el('span', null, t('inter_likes')), el('strong', null, String(k.like_count))),
        el('div', 'inter-stat', el('span', null, t('inter_likers')), el('strong', null, String(likerCount))),
        el('div', 'inter-stat', el('span', null, t('inter_follows')), el('strong', null, String(k.follow_count))),
        el('div', 'inter-stat', el('span', null, t('inter_shares')), el('strong', null, String(k.share_count))),
        el('div', 'inter-stat', el('span', null, t('inter_enters')), el('strong', null, String(k.enter_count)))
    ));

    // Hot words
    const hotWords = Object.entries(session.word_counts)
        .filter(([, cnt]) => cnt >= 2)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14);
    if (hotWords.length > 0) {
        frag.appendChild(el('div', 'section-label', el('span', null, t('inter_hot_words'))));
        frag.appendChild(el('div', 'word-cloud', ...hotWords.map(([w, c]) => el('span', 'word-pill', `${w} ×${c}`))));
    }

    // Top active viewers
    const sortedUsers = users
        .slice()
        .sort((a, b) => interSortMode === 'like'
            ? ((b.likes - a.likes) || (b.danmu - a.danmu))
            : ((b.danmu - a.danmu) || (b.likes - a.likes))
        )
        .slice(0, 15);
    frag.appendChild(el('div', 'section-label', el('span', null, t('inter_top_users'))));
    if (sortedUsers.length === 0) {
        frag.appendChild(el('div', 'empty-box', t('inter_empty')));
    } else {
        sortedUsers.forEach((u, idx) => {
            frag.appendChild(el('div', 'rank-row',
                el('span', `rank-num${idx < 3 ? ` top-${idx + 1}` : ''}`, `#${idx + 1}`),
                U.createAvatar(u.face, 'feed-avatar'),
                el('div', 'feed-body', el('span', 'feed-user', u.uname)),
                el('span', 'rank-score', `💬 ${u.danmu} · 👍 ${u.likes}`)
            ));
        });
    }

    // Recent interactions
    if (session.recent_interactions.length > 0) {
        frag.appendChild(el('div', 'section-label', el('span', null, t('inter_recent'))));
        for (const r of session.recent_interactions.slice(0, 30)) {
            frag.appendChild(el('div', 'feed-row',
                U.createAvatar(r.face, 'feed-avatar'),
                el('div', 'feed-body',
                    el('div', 'feed-top',
                        el('span', 'feed-user', r.uname),
                        el('span', 'feed-time', formatClockTime(r.ts))
                    ),
                    el('div', 'feed-text', r.text)
                )
            ));
        }
    }

    dom.viewport.replaceChildren(frag);
}

function renderActiveTabBody() {
    if (activeTab === 'all') renderAllTab();
    else if (activeTab === 'sc') renderScTab();
    else if (activeTab === 'guard') renderGuardTab();
    else if (activeTab === 'gifts') renderGiftsTab();
    else if (activeTab === 'interaction') renderInteractionTab();
}

function renderAll() {
    renderKpisAndCounts();
    renderActiveTabBody();
}

// Mouse click & Keyboard ArrowLeft/ArrowRight tab navigation
dom.tabBar.addEventListener('click', (ev) => {
    const btn = ev.target.closest?.('.tab-btn');
    if (!btn) return;
    userPickedTab = true;
    setActiveTab(btn.dataset.tab);
});

window.addEventListener('keydown', (ev) => {
    if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA')) return;
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const idx = TAB_ORDER.indexOf(activeTab);
    const nextIdx = ev.key === 'ArrowRight'
        ? (idx + 1) % TAB_ORDER.length
        : (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    userPickedTab = true;
    setActiveTab(TAB_ORDER[nextIdx]);
});

async function loadConfig() {
    const raw = await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    applyLocaleAndStyle();
    if (!userPickedTab && TAB_ORDER.includes(cfg.default_tab)) {
        activeTab = cfg.default_tab;
    }
    setActiveTab(activeTab);
}

function isSameLiveSession(saved, serverMeta) {
    const srvRoom = Number(serverMeta?.room_id || 0);
    if (!saved || srvRoom <= 0) return true;
    const savedRoom = Number(saved.room_id || 0);
    if (savedRoom > 0 && savedRoom !== srvRoom) return false;
    const srvStart = Number(serverMeta?.live_start_time || 0);
    const savedStart = Number(saved.live_start_time || 0);
    if (srvStart > 0 && savedStart > 0 && srvStart !== savedStart) return false;
    return true;
}

async function hydrateFromServerSession(existingSession) {
    if (!Dambo?.system || typeof Dambo.system.currentSession !== 'function') return existingSession;
    const srv = await Dambo.system.currentSession().catch(() => null);
    if (!srv || typeof srv !== 'object' || Number(srv.room_id || 0) <= 0) return existingSession;

    const same = isSameLiveSession(existingSession, srv);
    let next = same
        ? createEmptySession(srv)
        : await archiveAndStartNewSession(existingSession, srv).catch(() => createEmptySession(srv));

    if (same && existingSession) {
        next.id = existingSession.id;
        next.started_at = existingSession.started_at || next.started_at;
        next.thanked_sc_ids = [...(existingSession.thanked_sc_ids || [])];
    }

    seenFingerprints.clear();
    const srvEvents = Array.isArray(srv.events) ? srv.events : [];
    for (const ev of srvEvents) {
        if (!ev || !ev.kind) continue;
        const fp = makeEventFingerprint(ev);
        if (!rememberFingerprint(fp)) continue;
        ingestEventIntoSession(next, ev, cfg.max_items);
    }
    applyServerSessionSummary(next, srv.summary);

    // If server had no recorded events yet (e.g. recorder disabled & empty hub), keep saved session when same live
    if (same && existingSession && srvEvents.length === 0 && (existingSession.events?.length || 0) > 0) {
        for (const ev of existingSession.events) {
            if (ev) rememberFingerprint(makeEventFingerprint(ev));
        }
        applyServerSessionSummary(existingSession, srv.summary);
        if (srv.live_start_time) existingSession.live_start_time = Number(srv.live_start_time);
        return existingSession;
    }

    return next;
}

async function boot() {
    await loadConfig();
    const saved = await Dambo.storage.get(STORAGE_NS, KEY_CURRENT).catch(() => null);
    const baseSession = saved ? normalizeSession(saved) : createEmptySession();
    session = await hydrateFromServerSession(baseSession);
    renderAll();
    schedulePersist(false);

    // Sync session changes triggered from /session-stats/m (e.g. "Start New Session")
    Dambo.storage.watch(STORAGE_NS, (ev) => {
        if (ev?.values && Object.prototype.hasOwnProperty.call(ev.values, KEY_CURRENT)) {
            const incoming = normalizeSession(ev.values[KEY_CURRENT]);
            if (incoming.id !== session.id) {
                seenFingerprints.clear();
                session = incoming;
                renderAll();
            } else if (incoming.thanked_sc_ids.length !== session.thanked_sc_ids.length) {
                session.thanked_sc_ids = incoming.thanked_sc_ids;
                renderActiveTabBody();
            }
        }
    });

    Dambo.config.watch(() => loadConfig());

    // Connect to Dambo danmaku feed (/ws), never /ws/events
    const client = Dambo.connect({ channel: 'feed', showLike: true, replaySnapshot: true });
    let lastConnState = typeof client.getState === 'function' ? client.getState() : 'connecting';
    const syncConnBadge = (st) => {
        if (typeof st === 'string' && st) lastConnState = st;
        const cur = lastConnState || (typeof client.getState === 'function' ? client.getState() : '');
        const ok = cur === 'open' || cur === 'connected';
        dom.wsPill.textContent = ok ? t('ws_connected') : t('ws_reconnecting');
        dom.wsPill.className = `status-pill ${ok ? 'ok' : 'warn'}`;
    };
    syncConnBadge(lastConnState);
    client.on('open', () => syncConnBadge('open'));
    client.on('state', (st) => syncConnBadge(st));

    window.addEventListener('storage', (ev) => {
        if (ev && ev.key === 'dambo_admin_locale') {
            applyLocaleAndStyle();
            syncConnBadge();
            updateLiveDurationPill();
            renderToolbar();
            renderAll();
        }
    });
    window.addEventListener('dambo-locale-changed', () => {
        applyLocaleAndStyle();
        syncConnBadge();
        updateLiveDurationPill();
        renderToolbar();
        renderAll();
    });

    client.on('room_state', async (rs) => {
        lastRoomState = rs;
        const isLive = Boolean(rs?.is_live);
        dom.liveDot.classList.toggle('live', isLive);
        if (isLive) {
            const rawStart = Number(rs?.live_start_time || 0);
            if (Number.isFinite(rawStart) && rawStart > 0) {
                liveStartMs = rawStart > 1e12 ? rawStart : rawStart * 1000;
            } else if (!liveStartMs) {
                liveStartMs = Date.now();
            }
        } else {
            liveStartMs = 0;
        }
        updateLiveDurationPill();
        const srvRoomChanged = rs?.room_id > 0 && session.room_id > 0 && Number(rs.room_id) !== Number(session.room_id);
        const srvLiveChanged = Boolean(rs?.live_start_time) && session.live_start_time > 0
            && Number(rs.live_start_time) !== Number(session.live_start_time);
        if (rs?.room_id > 0) {
            dom.roomPill.textContent = rs.room_uname ? `${rs.room_uname} (${rs.room_id})` : `#${rs.room_id}`;
            dom.roomPill.classList.remove('hidden');
            if (!srvRoomChanged) {
                session.room_id = Number(rs.room_id);
                if (rs.room_uname) session.room_uname = rs.room_uname;
                if (rs.room_title) session.room_title = rs.room_title;
                if (rs.live_start_time && !srvLiveChanged) session.live_start_time = Number(rs.live_start_time);
            }
        }
        if (cfg.auto_new_session_on_live && ((prevIsLive === false && isLive) || srvRoomChanged || srvLiveChanged)) {
            seenFingerprints.clear();
            session = await archiveAndStartNewSession(session, rs).catch(() => createEmptySession(rs));
            session = await hydrateFromServerSession(session);
            renderAll();
            schedulePersist(true);
        }
        prevIsLive = isLive;
    });

    client.on('event', (item) => {
        if (!item || !item.kind) return;
        const fp = makeEventFingerprint(item);
        if (!rememberFingerprint(fp)) return;
        const changed = ingestEventIntoSession(session, item, cfg.max_items);
        if (!changed) return;
        const kindLower = String(item.kind).trim().toLowerCase();
        const isDanmu = kindLower === 'chat' || kindLower === 'danmu' || kindLower === 'danmaku';
        if (isDanmu && !cfg.show_danmu_in_feed && activeTab === 'all' && allFilterType === 'all') {
            renderKpisAndCounts();
        } else {
            renderAll();
        }
        const isHighPriority = kindLower === 'super_chat' || kindLower === 'superchat' || kindLower === 'guard';
        schedulePersist(isHighPriority);
    });

    // Live 1s ticker for live duration & SC countdown
    setInterval(() => {
        updateLiveDurationPill();
        if (activeTab === 'sc' && session.sc_list.length > 0) {
            renderScTab();
        }
    }, 1000);
}

boot();
