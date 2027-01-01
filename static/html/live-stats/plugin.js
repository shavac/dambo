import {
    FALLBACK_CONFIG, STORAGE_NS, applyServerSessionSummary, archiveAndStartNewSession, createEmptySession,
    createTranslator, formatClockTime, formatCountdown, formatMoney, getScRemainingMs, getScTier,
    ingestEventIntoSession, loadRoomSession, loadRoomVeterans, makeEventFingerprint, normalizeSession,
    resolveLocale, roomCurrentKey,
} from './shared.js';

const U = Dambo.utils, { el, clamp } = U, $ = (id) => document.getElementById(id);
const TAB_ORDER = ['all', 'sc', 'guard', 'gifts', 'interaction'];
const dom = {
    shell: $('app-shell'), board: $('board'), liveDot: $('live-dot'), title: $('ui-title'), roomPill: $('room-pill'),
    durationPill: $('live-duration-pill'), wsPill: $('ws-pill'), kpiRevenue: $('kpi-revenue'), kpiSc: $('kpi-sc'),
    kpiGuard: $('kpi-guard'), kpiLike: $('kpi-like'), kpiDanmu: $('kpi-danmu'), kpiSocial: $('kpi-social'),
    tabBar: $('tab-bar'), subToolbar: $('sub-toolbar'), viewport: $('tab-viewport'),
};
if (U.getQueryBool('safe_top', true) === false) dom.shell.classList.add('no-safe-top');

let cfg = { ...FALLBACK_CONFIG }, t = createTranslator(resolveLocale(cfg.locale)), session = createEmptySession();
let activeTab = 'all', userPickedTab = false, allFilter = 'all', allSearch = '', scSort = 'time', giftMode = 'detail', interSort = 'danmu', interVipOnly = false;
let activeRoomId = 0, veteranUids = new Set(), roomSwitchSeq = 0, lastRoomState = null, prevIsLive = null, liveStartMs = 0, persistTimer = null;
const seenFp = new Set();

function rememberFp(fp) {
    if (seenFp.has(fp)) return false;
    seenFp.add(fp);
    if (seenFp.size > 4000) { const it = seenFp.values(); for (let i = 0; i < 1000; i++) { const n = it.next(); if (n.done) break; seenFp.delete(n.value); } }
    return true;
}

function schedulePersist(immediate = false, rId = activeRoomId, sess = session) {
    clearTimeout(persistTimer); persistTimer = null;
    if (immediate) return void Dambo.storage.set(STORAGE_NS, roomCurrentKey(rId || sess?.room_id || 0), sess).catch(() => {});
    persistTimer = setTimeout(() => { persistTimer = null; Dambo.storage.set(STORAGE_NS, roomCurrentKey(activeRoomId || session?.room_id || 0), session).catch(() => {}); }, 5000);
}

const getIngestCtx = () => ({ roomId: activeRoomId || Number(session?.room_id || 0), vipMedalMinLevel: Number(cfg.vip_medal_min_level ?? 10), veteranUids });
const userClsOf = (ev) => { const g = Number(ev?.guard_level || 0); return g >= 1 && g <= 3 ? `feed-user guard-u-${g}` : 'feed-user'; };
const rowClsOf = (ev) => { const g = Number(ev?.guard_level || 0); return `feed-row${g >= 1 && g <= 3 ? ` guard-row-${g}` : ''}${ev?.is_returning_vip ? ' is-vip-row' : ''}`; };

function buildBadges(ev, { showFirst = false, showVip = true } = {}) {
    const out = [], gl = Number(ev?.guard_level || 0);
    if (gl >= 1 && gl <= 3) out.push(el('span', `id-badge guard-b-${gl}`, t(`badge_guard_${gl}`)));
    if (ev?.is_admin) out.push(el('span', 'id-badge admin-b', t('badge_admin')));
    if (ev?.is_room_medal && ev?.medal_name) {
        out.push(Dambo.utils.createMedalBadge(ev, { className: 'id-badge medal-b is-room' }));
    }
    if (showFirst && ev?.is_first_danmu) out.push(el('span', 'id-badge first-b', t('badge_first_danmu')));
    if (showVip && ev?.is_returning_vip) out.push(el('span', 'id-badge vip-b', t('badge_returning_vip')));
    return out;
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale); document.documentElement.lang = loc; t = createTranslator(loc);
    document.title = dom.title.textContent = t('plugin_title');
    ['revenue', 'sc', 'guard', 'like', 'danmu', 'social'].forEach((k) => { $(`lbl-kpi-${k}`).textContent = t(`kpi_${k}`); });
    TAB_ORDER.forEach((k) => { $(`lbl-tab-${k}`).textContent = t(`tab_${k}`); });
    dom.board.className = `board style-${cfg.bg_style === 'transparent' ? 'transparent' : 'glass'}`;
    dom.board.style.setProperty('--ss-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.3)));
}

function updateLiveDuration() {
    if (!lastRoomState?.is_live || !liveStartMs) { dom.durationPill.classList.add('hidden'); dom.durationPill.textContent = ''; return; }
    const s = Math.max(0, Math.floor((Date.now() - liveStartMs) / 1000)), p = (n) => String(n).padStart(2, '0');
    dom.durationPill.textContent = `${t('live_duration_prefix')} ${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
    dom.durationPill.classList.remove('hidden');
}

function renderKpisAndCounts() {
    const k = session.kpi;
    dom.kpiRevenue.textContent = formatMoney(k.revenue_seeds, cfg, t);
    dom.kpiSc.textContent = cfg.hide_amounts ? String(k.sc_count) : `${k.sc_count} (${formatMoney(k.sc_seeds, cfg, t)})`;
    dom.kpiGuard.textContent = String(k.guard_count);
    dom.kpiLike.textContent = Number(k.like_count || 0).toLocaleString();
    dom.kpiDanmu.textContent = Number(k.danmu_count || 0).toLocaleString();
    dom.kpiSocial.textContent = `${k.follow_count} / ${k.enter_count}`;
    $('cnt-tab-all').textContent = String(cfg.show_danmu_in_feed ? session.events.length : session.events.filter((e) => e && e.type !== 'danmu').length);
    $('cnt-tab-sc').textContent = String(session.sc_list.length);
    $('cnt-tab-guard').textContent = String(session.guard_list.length);
    $('cnt-tab-gifts').textContent = String(session.gift_list.length);
    $('cnt-tab-interaction').textContent = String(Object.keys(session.interaction_by_user).length);
}

const mkChip = (label, active, onClick, extra = '') => el('button', { type: 'button', className: `chip-btn${extra ? ' ' + extra : ''}${active ? ' active' : ''}`, onClick }, label);

function renderToolbar() {
    dom.subToolbar.replaceChildren();
    if (activeTab === 'all') {
        const chips = el('div', 'chip-group', ...['all', 'vip', 'danmu', 'sc', 'guard', 'gift', 'like', 'social'].map((v) => mkChip(t(`filter_${v}`), allFilter === v, () => { allFilter = v; renderToolbar(); renderBody(); })));
        dom.subToolbar.append(chips, el('input', { type: 'search', className: 'search-input', placeholder: t('search_placeholder'), value: allSearch, onInput: (e) => { allSearch = e.target.value; renderBody(); } }));
    } else if (activeTab === 'sc') {
        dom.subToolbar.append(el('div', 'chip-group', ...['time', 'amount'].map((m) => mkChip(t(`sc_sort_${m}`), scSort === m, () => { scSort = m; renderToolbar(); renderBody(); }))));
    } else if (activeTab === 'gifts') {
        dom.subToolbar.append(el('div', 'chip-group', ...['detail', 'rank'].map((m) => mkChip(t(`gifts_mode_${m}`), giftMode === m, () => { giftMode = m; renderToolbar(); renderBody(); }))));
    } else if (activeTab === 'interaction') {
        dom.subToolbar.append(el('div', 'chip-group',
            ...['danmu', 'like'].map((m) => mkChip(t(`inter_sort_${m}`), interSort === m, () => { interSort = m; renderToolbar(); renderBody(); })),
            mkChip(t('inter_vip_only'), interVipOnly, () => { interVipOnly = !interVipOnly; renderToolbar(); renderBody(); }, 'chip-vip')));
    }
}

function buildScCard(sc, nowMs, isActive) {
    const tier = getScTier(sc.price), remMs = getScRemainingMs(sc, nowMs), thanked = session.thanked_sc_ids.includes(sc.id);
    return el('div', {
        className: `sc-card ${isActive ? 'is-active' : 'is-expired'}`, style: { '--sc-hue': String(tier.hue) }, title: t('sc_mark_thank'),
        onClick: () => { const i = session.thanked_sc_ids.indexOf(sc.id); i === -1 ? session.thanked_sc_ids.push(sc.id) : session.thanked_sc_ids.splice(i, 1); schedulePersist(true); renderBody(); },
    },
        el('div', 'sc-head', el('div', 'sc-user-wrap', U.createAvatar(sc.face, 'feed-avatar'), el('span', 'sc-name', sc.uname)),
            el('div', 'sc-badges', thanked && el('span', 'sc-thanked-pill', `✓ ${t('sc_thanked')}`), el('span', 'sc-price', formatMoney(sc.price, cfg, t)), el('span', 'sc-timer', isActive ? `${t('sc_remaining')} ${formatCountdown(remMs)}` : t('sc_expired_tag')))),
        el('div', 'sc-message', sc.content || '(无留言)'),
        el('div', 'sc-foot', el('span', null, formatClockTime(sc.ts)), el('span', null, thanked ? `✓ ${t('sc_thanked')}` : t('sc_mark_thank'))));
}

function renderAllTab() {
    const q = allSearch.trim().toLowerCase();
    const list = session.events.filter((ev) => {
        if (allFilter === 'vip') { if (!ev.is_returning_vip) return false; }
        else if (allFilter === 'all') { if (!cfg.show_danmu_in_feed && ev.type === 'danmu' && !ev.is_returning_vip) return false; }
        else if (ev.type !== allFilter) return false;
        return !q || String(ev.uname || '').toLowerCase().includes(q) || String(ev.content || '').toLowerCase().includes(q);
    });
    if (!list.length) return dom.viewport.replaceChildren(el('div', 'empty-box', t('all_empty')));
    const frag = document.createDocumentFragment();
    for (const ev of list.slice(0, 200)) {
        frag.appendChild(el('div', rowClsOf(ev), U.createAvatar(ev.face, 'feed-avatar'), el('div', 'feed-body',
            el('div', 'feed-top', el('div', 'header-left identity-line', el('span', `type-tag t-${ev.type}`, t(`filter_${ev.type}`)), ...buildBadges(ev, { showFirst: ev.type === 'danmu' }), el('span', userClsOf(ev), ev.uname)), el('span', 'feed-time', formatClockTime(ev.ts))),
            el('div', 'feed-text', `${ev.content || ''}${ev.price > 0 ? ` · ${formatMoney(ev.price, cfg, t)}` : ''}`))));
    }
    dom.viewport.replaceChildren(frag);
}

function renderScTab() {
    if (!session.sc_list.length) return dom.viewport.replaceChildren(el('div', 'empty-box', t('sc_empty')));
    const now = Date.now(), active = [], expired = [];
    for (const sc of session.sc_list) (getScRemainingMs(sc, now) > 0 ? active : expired).push(sc);
    active.sort((a, b) => (b.price - a.price) || (b.ts - a.ts));
    expired.sort(scSort === 'amount' ? (a, b) => (b.price - a.price) || (b.ts - a.ts) : (a, b) => b.ts - a.ts);
    const frag = document.createDocumentFragment();
    if (active.length) { frag.appendChild(el('div', 'section-label', el('span', null, `${t('sc_active_section')} (${active.length})`))); active.forEach((sc) => frag.appendChild(buildScCard(sc, now, true))); }
    if (expired.length) { frag.appendChild(el('div', 'section-label', el('span', null, `${t('sc_expired_section')} (${expired.length})`))); expired.forEach((sc) => frag.appendChild(buildScCard(sc, now, false))); }
    dom.viewport.replaceChildren(frag);
}

function renderGuardTab() {
    if (!session.guard_list.length) return dom.viewport.replaceChildren(el('div', 'empty-box', t('guard_empty')));
    dom.viewport.replaceChildren(...session.guard_list.map((g) => el('div', `guard-card lvl-${Number(g.guard_level || 3)}`, U.createAvatar(g.face, 'feed-avatar'), el('div', 'feed-body',
        el('div', 'feed-top', el('div', 'header-left', el('span', 'guard-badge', `${g.guard_name}${g.num > 1 ? ` ×${g.num}` : ''}`), el('span', 'feed-user', g.uname)), el('span', 'feed-time', formatClockTime(g.ts))),
        el('div', 'feed-text', g.content || `${g.action} ${g.guard_name}`)))));
}

function renderGiftsTab() {
    if (!session.gift_list.length) return dom.viewport.replaceChildren(el('div', 'empty-box', t('gifts_empty')));
    if (giftMode === 'rank') {
        const ranked = Object.values(session.gift_by_user).sort((a, b) => (b.total_seeds - a.total_seeds) || (b.total_count - a.total_count)).slice(0, 100);
        return dom.viewport.replaceChildren(...ranked.map((u, i) => el('div', 'rank-row',
            el('span', `rank-num${i < 3 ? ` top-${i + 1}` : ''}`, `#${i + 1}`), U.createAvatar(u.face, 'feed-avatar'),
            el('div', 'feed-body', el('span', 'feed-user', u.uname), el('span', 'feed-text', Object.entries(u.gifts || {}).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, c]) => `${n}×${c}`).join(' · '))),
            el('span', 'rank-score', u.total_seeds > 0 ? formatMoney(u.total_seeds, cfg, t) : `${u.total_count} ${t('gifts_free')}`))));
    }
    dom.viewport.replaceChildren(...session.gift_list.slice(0, 200).map((g) => el('div', 'feed-row', U.createAvatar(g.face, 'feed-avatar'),
        el('div', 'feed-body', el('div', 'feed-top', el('span', 'feed-user', g.uname), el('span', 'feed-time', formatClockTime(g.ts))), el('div', 'feed-text', `${g.gift_name} ×${g.count}`)),
        el('span', 'rank-score', g.price > 0 ? formatMoney(g.price, cfg, t) : t('gifts_free')))));
}

function renderInteractionTab() {
    const k = session.kpi, users = Object.values(session.interaction_by_user), frag = document.createDocumentFragment();
    const stats = [['inter_likes', k.like_count], ['inter_likers', users.filter((u) => u.likes > 0).length], ['inter_follows', k.follow_count], ['inter_shares', k.share_count], ['inter_enters', k.enter_count]];
    frag.appendChild(el('div', 'inter-summary', ...stats.map(([l, v]) => el('div', 'inter-stat', el('span', null, t(l)), el('strong', null, String(v))))));
    const hot = Object.entries(session.word_counts).filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 14);
    if (hot.length) { frag.appendChild(el('div', 'section-label', el('span', null, t('inter_hot_words')))); frag.appendChild(el('div', 'word-cloud', ...hot.map(([w, c]) => el('span', 'word-pill', `${w} ×${c}`)))); }
    const topU = (interVipOnly ? users.filter((u) => u.is_returning_vip) : users).slice()
        .sort(interSort === 'like' ? (a, b) => (b.likes - a.likes) || (b.danmu - a.danmu) : (a, b) => (b.danmu - a.danmu) || (b.likes - a.likes)).slice(0, 15);
    frag.appendChild(el('div', 'section-label', el('span', null, t('inter_top_users'))));
    if (!topU.length) frag.appendChild(el('div', 'empty-box', t('inter_empty')));
    else topU.forEach((u, i) => frag.appendChild(el('div', 'rank-row', el('span', `rank-num${i < 3 ? ` top-${i + 1}` : ''}`, `#${i + 1}`), U.createAvatar(u.face, 'feed-avatar'),
        el('div', 'feed-body', el('div', 'header-left identity-line', ...buildBadges(u), el('span', userClsOf(u), u.uname))), el('span', 'rank-score', `💬 ${u.danmu} · 👍 ${u.likes}`))));
    const recent = interVipOnly ? session.recent_interactions.filter((r) => r.is_returning_vip) : session.recent_interactions;
    if (recent.length) {
        frag.appendChild(el('div', 'section-label', el('span', null, t('inter_recent'))));
        for (const r of recent.slice(0, 30)) frag.appendChild(el('div', rowClsOf(r), U.createAvatar(r.face, 'feed-avatar'), el('div', 'feed-body',
            el('div', 'feed-top', el('div', 'header-left identity-line', ...buildBadges(r, { showFirst: r.sub === 'danmu' }), el('span', userClsOf(r), r.uname)), el('span', 'feed-time', formatClockTime(r.ts))),
            el('div', 'feed-text', r.text))));
    }
    dom.viewport.replaceChildren(frag);
}

const renderBody = () => ({ all: renderAllTab, sc: renderScTab, guard: renderGuardTab, gifts: renderGiftsTab, interaction: renderInteractionTab }[activeTab]?.());
const renderAll = () => { renderKpisAndCounts(); renderBody(); };

function setActiveTab(tab) {
    if (!TAB_ORDER.includes(tab)) return;
    activeTab = tab;
    dom.tabBar.querySelectorAll('.tab-btn').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
    renderToolbar(); renderBody();
}

dom.tabBar.addEventListener('click', (e) => { const b = e.target.closest?.('.tab-btn'); if (b) { userPickedTab = true; setActiveTab(b.dataset.tab); } });
window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); userPickedTab = true;
    setActiveTab(TAB_ORDER[(TAB_ORDER.indexOf(activeTab) + (e.key === 'ArrowRight' ? 1 : TAB_ORDER.length - 1)) % TAB_ORDER.length]);
});

async function loadConfig() {
    const raw = await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    applyLocaleAndStyle();
    if (!userPickedTab && TAB_ORDER.includes(cfg.default_tab)) activeTab = cfg.default_tab;
    setActiveTab(activeTab);
}

const isSameLive = (saved, srv) => {
    const sR = Number(srv?.room_id || 0); if (!saved || sR <= 0) return true;
    if (Number(saved.room_id || 0) > 0 && Number(saved.room_id) !== sR) return false;
    return !(Number(srv?.live_start_time || 0) > 0 && Number(saved.live_start_time || 0) > 0 && Number(srv.live_start_time) !== Number(saved.live_start_time));
};

async function hydrateFromServer(existing, seq, initial = null) {
    const srv = initial ?? await Dambo.system.currentSession().catch(() => null);
    const srvRoom = Number(srv?.room_id || 0);
    if (seq !== roomSwitchSeq || !srvRoom || srvRoom !== activeRoomId) return existing;
    const same = isSameLive(existing, srv);
    const next = same ? createEmptySession(srv) : await archiveAndStartNewSession(existing, srv).catch(() => createEmptySession(srv));
    if (seq !== roomSwitchSeq) return existing;
    if (same && existing) { next.id = existing.id; next.started_at = existing.started_at || next.started_at; next.thanked_sc_ids = [...(existing.thanked_sc_ids || [])]; }
    seenFp.clear();
    const ctx = getIngestCtx(), evs = Array.isArray(srv.events) ? srv.events : [], likes = Number(srv.room_like_count || 0);
    for (const ev of evs) { if (!ev?.kind || (Number(ev.room_id || 0) > 0 && Number(ev.room_id) !== srvRoom)) continue; if (rememberFp(makeEventFingerprint(ev))) ingestEventIntoSession(next, ev, cfg.max_items, ctx); }
    applyServerSessionSummary(next, srv.summary);
    if (likes > 0) next.kpi.like_count = Math.max(Number(next.kpi.like_count || 0), likes);
    if (same && existing && !evs.length && existing.events?.length) {
        existing.events.forEach((ev) => ev && rememberFp(makeEventFingerprint(ev)));
        applyServerSessionSummary(existing, srv.summary);
        if (likes > 0) existing.kpi.like_count = Math.max(Number(existing.kpi.like_count || 0), likes);
        if (srv.live_start_time) existing.live_start_time = Number(srv.live_start_time);
        return existing;
    }
    return next;
}

async function switchRoom(nextRoomId, rs = null) {
    const seq = ++roomSwitchSeq;
    if (activeRoomId > 0 && activeRoomId !== nextRoomId) schedulePersist(true, activeRoomId, session);
    activeRoomId = Number(nextRoomId || 0); seenFp.clear();
    const [sess, vets] = await Promise.all([loadRoomSession(activeRoomId, rs), loadRoomVeterans(activeRoomId)]);
    if (seq !== roomSwitchSeq) return;
    veteranUids = vets;
    // Only the startup response contains events. Feed room_state messages need a fresh read.
    const hydrated = await hydrateFromServer(sess, seq, Array.isArray(rs?.events) ? rs : null);
    if (seq !== roomSwitchSeq) return;
    session = hydrated;
    if (rs?.room_like_count > 0) session.kpi.like_count = Math.max(Number(session.kpi.like_count || 0), Number(rs.room_like_count));
    renderAll(); schedulePersist(false);
}

(async function boot() {
    await loadConfig();
    const initSrv = await Dambo?.system?.currentSession?.().catch(() => null);
    await switchRoom(Number(initSrv?.room_id || 0), initSrv);

    Dambo.storage.watch(STORAGE_NS, (ev) => {
        const curKey = roomCurrentKey(activeRoomId);
        if (!ev?.values || !Object.prototype.hasOwnProperty.call(ev.values, curKey)) return;
        const inc = normalizeSession(ev.values[curKey]);
        if (activeRoomId > 0 && inc.room_id > 0 && Number(inc.room_id) !== activeRoomId) return;
        if (inc.id !== session.id) { seenFp.clear(); session = inc; loadRoomVeterans(activeRoomId).then((v) => { veteranUids = v; }).catch(() => {}); renderAll(); }
        else if (inc.thanked_sc_ids.length !== session.thanked_sc_ids.length) { session.thanked_sc_ids = inc.thanked_sc_ids; renderBody(); }
    });
    Dambo.config.watch(() => loadConfig());

    const client = Dambo.connect({ channel: 'feed', showLike: true, replaySnapshot: true });
    let connState = client.getState?.() || 'connecting';
    const syncConn = (st) => {
        if (typeof st === 'string' && st) connState = st;
        const ok = connState === 'open' || connState === 'connected';
        dom.wsPill.textContent = t(ok ? 'ws_connected' : 'ws_reconnecting'); dom.wsPill.className = `status-pill ${ok ? 'ok' : 'warn'}`;
    };
    syncConn(connState); client.on('open', () => syncConn('open')); client.on('state', syncConn);

    const onLocale = () => { applyLocaleAndStyle(); syncConn(); updateLiveDuration(); renderToolbar(); renderAll(); };
    window.addEventListener('storage', (e) => { if (e?.key === 'dambo_admin_locale') onLocale(); });
    window.addEventListener('dambo-locale-changed', onLocale);

    client.on('room_state', async (rs) => {
        lastRoomState = rs; const isLive = Boolean(rs?.is_live); dom.liveDot.classList.toggle('live', isLive);
        if (isLive) { const raw = Number(rs?.live_start_time || 0); liveStartMs = raw > 0 ? (raw > 1e12 ? raw : raw * 1000) : (liveStartMs || Date.now()); }
        else liveStartMs = 0;
        updateLiveDuration();
        const nRid = Number(rs?.room_id || 0), roomChg = nRid > 0 && nRid !== activeRoomId;
        const liveChg = !roomChg && Boolean(rs?.live_start_time) && session.live_start_time > 0 && Number(rs.live_start_time) !== Number(session.live_start_time);
        if (nRid > 0) { dom.roomPill.textContent = rs.room_uname ? `${rs.room_uname} (${nRid})` : `#${nRid}`; dom.roomPill.classList.remove('hidden'); }
        else dom.roomPill.classList.add('hidden');
        if (roomChg) { prevIsLive = isLive; return void (await switchRoom(nRid, rs)); }
        if (nRid > 0) { session.room_id = nRid; if (rs.room_uname) session.room_uname = rs.room_uname; if (rs.room_title) session.room_title = rs.room_title; if (rs.live_start_time && !liveChg) session.live_start_time = Number(rs.live_start_time); }
        if (Number(rs?.room_like_count || 0) > Number(session.kpi.like_count || 0)) { session.kpi.like_count = Number(rs.room_like_count); renderKpisAndCounts(); schedulePersist(false); }
        if (cfg.auto_new_session_on_live && ((prevIsLive === false && isLive) || liveChg)) {
            const seq = ++roomSwitchSeq;
            prevIsLive = isLive;
            const next = await archiveAndStartNewSession(session, rs).catch(() => createEmptySession(rs));
            if (seq !== roomSwitchSeq) return;
            const vets = await loadRoomVeterans(activeRoomId);
            if (seq !== roomSwitchSeq) return;
            veteranUids = vets;
            seenFp.clear();
            const hydrated = await hydrateFromServer(next, seq);
            if (seq !== roomSwitchSeq) return;
            session = hydrated;
            renderAll(); schedulePersist(true);
        }
        prevIsLive = isLive;
    });

    client.on('event', (item) => {
        if (!item?.kind || (Number(item.room_id || 0) > 0 && activeRoomId > 0 && Number(item.room_id) !== activeRoomId)) return;
        if (!rememberFp(makeEventFingerprint(item)) || !ingestEventIntoSession(session, item, cfg.max_items, getIngestCtx())) return;
        const k = String(item.kind).trim().toLowerCase(), isDanmu = k === 'chat' || k === 'danmu' || k === 'danmaku';
        if (isDanmu && !cfg.show_danmu_in_feed && !session.events[0]?.is_returning_vip && activeTab === 'all' && allFilter === 'all') renderKpisAndCounts();
        else renderAll();
        schedulePersist(k === 'super_chat' || k === 'superchat' || k === 'guard');
    });

    setInterval(() => { updateLiveDuration(); if (activeTab === 'sc' && session.sc_list.length) renderScTab(); }, 1000);
})();
