import {
    FALLBACK_CONFIG, STORAGE_NS, computeEffectiveGoalTarget, createEmptyHubState,
    createTranslator, formatMoney, ingestGiftGuardEvent, normalizeHubState, resolveLocale, roomHubKey,
} from './shared.js';

const U = Dambo.utils;
const { el, clamp, formatClockTime } = U;
const $ = (id) => document.getElementById(id);

if (U.getQueryBool('safe_top', true) === false) $('app-shell').classList.add('no-safe-top');
const urlModeRaw = String(U.getQueryParam('mode', '') || '').trim().toLowerCase();
const urlMode = urlModeRaw === 'host' || urlModeRaw === 'viewer' ? urlModeRaw : '';

let cfg = { ...FALLBACK_CONFIG }, t = createTranslator(resolveLocale(cfg.locale));
let currentMode = urlMode || cfg.view_mode || 'host', userToggled = Boolean(urlMode);
let activeTab = 'all', activeRoomId = 0, hub = createEmptyHubState(0);
let persistTimer = null, celebrateTimer = null, switchSeq = 0;

function schedulePersist(immediate = false, targetRoomId = activeRoomId, targetHub = hub) {
    if (persistTimer !== null) { clearTimeout(persistTimer); persistTimer = null; }
    if (immediate) { Dambo.storage.set(STORAGE_NS, roomHubKey(targetRoomId), targetHub).catch(() => {}); return; }
    persistTimer = setTimeout(() => { persistTimer = null; Dambo.storage.set(STORAGE_NS, roomHubKey(activeRoomId), hub).catch(() => {}); }, 3000);
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc; t = createTranslator(loc);
    document.title = $('ui-title').textContent = t('plugin_title');
    [['lbl-kpi-total', 'kpi_total'], ['lbl-kpi-guard', 'kpi_guard'], ['lbl-kpi-paid', 'kpi_paid_gift'], ['lbl-kpi-free', 'kpi_free_gift']].forEach(([id, k]) => { $(id).textContent = t(k); });
    $('btn-mode-toggle').textContent = t(currentMode === 'viewer' ? 'mode_viewer' : 'mode_host');
    $('board').className = `board style-${cfg.bg_style === 'transparent' ? 'transparent' : 'glass'} mode-${currentMode}`;
    $('board').style.setProperty('--gg-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.3)));
}

function renderGoal() {
    const hide = cfg.goal_enabled === false;
    $('goal-card').classList.toggle('hidden', hide);
    if (hide) return;
    const stage = Math.max(1, Number(hub.goal.stage || 1)), target = computeEffectiveGoalTarget(cfg, stage);
    const cur = Math.max(0, Number(hub.goal.current || 0)), pct = Math.min(100, Math.round((cur / target) * 100));
    $('goal-title-text').textContent = String(cfg.goal_title || t('plugin_title'));
    $('goal-stage-pill').textContent = t('goal_stage', { stage });
    $('goal-bar-fill').style.width = `${pct}%`;
    $('goal-progress-text').textContent = `${cur.toLocaleString()} / ${target.toLocaleString()}${cfg.goal_type === 'battery' ? ` ${t('battery_unit')}` : ''}`;
    $('goal-pct-text').textContent = `${pct}%`;
}

function triggerGoalCelebration(p) {
    $('goal-card').classList.add('is-celebrating');
    $('goal-celebrate-banner').textContent = t('goal_reached_banner', { title: p.goal_title || t('plugin_title'), stage: t('goal_stage', { stage: p.stage }) });
    $('goal-celebrate-banner').classList.remove('hidden');
    if (celebrateTimer !== null) clearTimeout(celebrateTimer);
    celebrateTimer = setTimeout(() => { celebrateTimer = null; $('goal-card').classList.remove('is-celebrating'); $('goal-celebrate-banner').classList.add('hidden'); }, 5500);
    if (Dambo?.topics?.publish) {
        Dambo.topics.publish('goal_reached', p).catch(() => {});
        if (cfg.link_scoreboard && p.trigger_uid > 0) {
            const bonus = Math.max(1, Math.floor(Number(cfg.scoreboard_bonus || 100)));
            Dambo.topics.publish('score', { uid: p.trigger_uid, uname: p.trigger_uname || `UID ${p.trigger_uid}`, face: p.trigger_face || '', delta: bonus, score: bonus, reason: `${p.goal_title || 'Goal'} #${p.stage}` }).catch(() => {});
        }
    }
}

const renderTabs = () => $('tab-bar').replaceChildren(...['all', 'guard', 'paid', 'free', 'unthanked'].map((val) =>
    el('button', { type: 'button', className: `tab-btn${activeTab === val ? ' active' : ''}`, onClick: () => { activeTab = val; renderTabs(); renderFeed(); } }, t(`tab_${val}`))));

function renderKpis() {
    $('val-kpi-total').textContent = formatMoney(hub.kpi.total_seeds, cfg, t);
    $('val-kpi-guard').textContent = String(hub.kpi.guard_count || 0);
    $('val-kpi-paid').textContent = String(hub.kpi.paid_gift_count || 0);
    $('val-kpi-free').textContent = String(hub.kpi.free_gift_count || 0);
}

function toggleThanked(id) {
    if (currentMode !== 'host') return;
    const idx = hub.thanked_ids.indexOf(id);
    if (idx === -1) { hub.thanked_ids.push(id); if (hub.thanked_ids.length > 1000) hub.thanked_ids.splice(0, hub.thanked_ids.length - 1000); } else hub.thanked_ids.splice(idx, 1);
    schedulePersist(true); renderFeed();
}

function renderFeed() {
    const minSeeds = Math.max(0, Number(cfg.viewer_min_battery ?? 10)) * 100;
    const list = hub.items.filter((it) => currentMode === 'viewer'
        ? (it.type === 'guard' || Number(it.price || 0) >= minSeeds)
        : activeTab === 'guard' ? it.type === 'guard' : activeTab === 'paid' ? it.type === 'paid_gift'
        : activeTab === 'free' ? it.type === 'free_gift' : activeTab === 'unthanked' ? !hub.thanked_ids.includes(it.id) : true);
    if (!list.length) { $('feed-list').replaceChildren(el('div', 'empty-box', t('empty_list'))); return; }
    $('feed-list').replaceChildren(...list.slice(0, currentMode === 'viewer' ? 20 : 200).map((it) => {
        const isThanked = currentMode === 'host' && hub.thanked_ids.includes(it.id);
        return el('div', { className: `gg-row t-${it.type}${isThanked ? ' is-thanked' : ''}`, title: currentMode === 'host' ? t(isThanked ? 'thanked' : 'mark_thank') : undefined, onClick: currentMode === 'host' ? () => toggleThanked(it.id) : undefined },
            U.createAvatar(it.face, 'gg-avatar'),
            el('div', 'gg-body',
                el('div', 'gg-top', it.type === 'guard' && el('span', `gg-badge g-${it.guard_level || 3}`, it.guard_name), el('span', 'gg-user', it.uname), isThanked && el('span', 'gg-badge thanked-pill', `✓ ${t('thanked')}`)),
                el('div', 'gg-detail', it.type === 'guard' ? `${it.action} ${it.guard_name}${it.count > 1 ? ` ×${it.count}` : ''}` : `${it.gift_name} ×${it.count}`)),
            el('div', 'gg-right', el('span', 'gg-price', formatMoney(it.price, cfg, t)), el('span', 'gg-time', formatClockTime(it.ts))));
    }));
}

const renderAll = () => { applyLocaleAndStyle(); renderGoal(); renderKpis(); renderTabs(); renderFeed(); };
$('btn-mode-toggle').addEventListener('click', () => { userToggled = true; currentMode = currentMode === 'host' ? 'viewer' : 'host'; renderAll(); });

async function loadConfig() {
    const raw = await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!userToggled) currentMode = cfg.view_mode === 'viewer' ? 'viewer' : 'host';
    renderAll();
}

async function switchRoom(nextRoomId) {
    const seq = ++switchSeq, prevId = activeRoomId;
    if (prevId > 0 && prevId !== nextRoomId) schedulePersist(true, prevId, hub);
    activeRoomId = Math.floor(Number(nextRoomId || 0));
    const saved = await Dambo.storage.get(STORAGE_NS, roomHubKey(activeRoomId)).catch(() => null);
    if (seq !== switchSeq) return;
    hub = saved ? normalizeHubState(saved, activeRoomId) : createEmptyHubState(activeRoomId);
    renderAll();
}

async function boot() {
    await loadConfig();
    const srv = await Dambo.system.status().then(s => s.room_state).catch(() => null);
    await switchRoom(Number(srv?.room_id || 0));
    Dambo.config.watch(loadConfig);
    Dambo.storage.watch(STORAGE_NS, (ev) => {
        const key = roomHubKey(activeRoomId);
        if (ev?.values && key in ev.values) { hub = normalizeHubState(ev.values[key], activeRoomId); renderAll(); }
    });
    const syncConn = (st) => { const ok = st === 'open' || st === 'connected'; $('ws-pill').textContent = t(ok ? 'ws_connected' : 'ws_reconnecting'); $('ws-pill').className = `status-pill ${ok ? 'ok' : 'warn'}`; };
    const client = Dambo.connect({ channel: 'feed', showLike: false, replaySnapshot: false });
    syncConn(client.getState?.() || 'connecting');
    client.on('open', () => syncConn('open')); client.on('state', syncConn);
    client.on('room_state', async (rs) => {
        $('live-dot').classList.toggle('live', Boolean(rs?.is_live));
        const nextId = Math.floor(Number(rs?.room_id || 0));
        $('room-pill').classList.toggle('hidden', nextId <= 0);
        if (nextId > 0) $('room-pill').textContent = rs.room_uname ? `${rs.room_uname} (${nextId})` : `#${nextId}`;
        if (nextId > 0 && nextId !== activeRoomId) await switchRoom(nextId);
    });
    client.on('event', (item) => {
        if (!item?.kind) return;
        const evRoom = Math.floor(Number(item.room_id || 0));
        if (evRoom > 0 && activeRoomId > 0 && evRoom !== activeRoomId) return;
        const { changed, reached } = ingestGiftGuardEvent(hub, item, cfg);
        if (!changed) return;
        renderGoal(); renderKpis(); renderFeed();
        for (const r of reached) triggerGoalCelebration(r);
        schedulePersist(reached.length > 0 || item.kind === 'guard');
    });
}

boot();
