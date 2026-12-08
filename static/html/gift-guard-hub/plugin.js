import {
    FALLBACK_CONFIG,
    STORAGE_NS,
    computeEffectiveGoalTarget,
    createEmptyHubState,
    createTranslator,
    formatClockTime,
    formatMoney,
    ingestGiftGuardEvent,
    normalizeHubState,
    resolveLocale,
    roomHubKey,
} from './shared.js';

const U = Dambo.utils;
const { el, clamp } = U;
const $ = (id) => document.getElementById(id);

const dom = {
    shell: $('app-shell'),
    board: $('board'),
    liveDot: $('live-dot'),
    title: $('ui-title'),
    roomPill: $('room-pill'),
    modeBtn: $('btn-mode-toggle'),
    wsPill: $('ws-pill'),
    goalCard: $('goal-card'),
    goalTitle: $('goal-title-text'),
    goalStage: $('goal-stage-pill'),
    goalFill: $('goal-bar-fill'),
    goalProgress: $('goal-progress-text'),
    goalPct: $('goal-pct-text'),
    goalCelebrate: $('goal-celebrate-banner'),
    tabBar: $('tab-bar'),
    feedList: $('feed-list'),
};

if (U.getQueryBool('safe_top', true) === false) dom.shell.classList.add('no-safe-top');

const urlModeRaw = String(U.getQueryParam('mode', '') || '').trim().toLowerCase();
const urlModeOverride = urlModeRaw === 'host' || urlModeRaw === 'viewer' ? urlModeRaw : '';

let cfg = { ...FALLBACK_CONFIG };
let t = createTranslator(resolveLocale(cfg.locale));
let currentMode = urlModeOverride || cfg.view_mode || 'host';
let userToggledMode = Boolean(urlModeOverride);
let activeTab = 'all';
let activeRoomId = 0;
let hub = createEmptyHubState(0);
let persistTimer = null;
let celebrateTimer = null;
let switchSeq = 0;

function schedulePersist(immediate = false, targetRoomId = activeRoomId, targetHub = hub) {
    if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    const key = roomHubKey(targetRoomId);
    if (immediate) {
        Dambo.storage.set(STORAGE_NS, key, targetHub).catch(() => {});
        return;
    }
    persistTimer = setTimeout(() => {
        persistTimer = null;
        Dambo.storage.set(STORAGE_NS, roomHubKey(activeRoomId), hub).catch(() => {});
    }, 800);
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = t('plugin_title');
    dom.title.textContent = t('plugin_title');
    $('lbl-kpi-total').textContent = t('kpi_total');
    $('lbl-kpi-guard').textContent = t('kpi_guard');
    $('lbl-kpi-paid').textContent = t('kpi_paid_gift');
    $('lbl-kpi-free').textContent = t('kpi_free_gift');

    dom.modeBtn.textContent = currentMode === 'viewer' ? t('mode_viewer') : t('mode_host');
    dom.board.className = `board style-${cfg.bg_style === 'transparent' ? 'transparent' : 'glass'} mode-${currentMode}`;
    dom.board.style.setProperty('--gg-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.86)));
}

function renderGoal() {
    if (cfg.goal_enabled === false) {
        dom.goalCard.classList.add('hidden');
        return;
    }
    dom.goalCard.classList.remove('hidden');
    const stage = Math.max(1, Number(hub.goal.stage || 1));
    const target = computeEffectiveGoalTarget(cfg, stage);
    const cur = Math.max(0, Number(hub.goal.current || 0));
    const pct = Math.min(100, Math.round((cur / target) * 100));
    dom.goalTitle.textContent = String(cfg.goal_title || t('plugin_title'));
    dom.goalStage.textContent = t('goal_stage', { stage });
    dom.goalFill.style.width = `${pct}%`;
    const unit = cfg.goal_type === 'battery' ? ` ${t('battery_unit')}` : '';
    dom.goalProgress.textContent = `${cur.toLocaleString()} / ${target.toLocaleString()}${unit}`;
    dom.goalPct.textContent = `${pct}%`;
}

function triggerGoalCelebration(reachedPayload) {
    dom.goalCard.classList.add('is-celebrating');
    dom.goalCelebrate.textContent = t('goal_reached_banner', {
        title: reachedPayload.goal_title || t('plugin_title'),
        stage: t('goal_stage', { stage: reachedPayload.stage }),
    });
    dom.goalCelebrate.classList.remove('hidden');
    if (celebrateTimer !== null) clearTimeout(celebrateTimer);
    celebrateTimer = setTimeout(() => {
        celebrateTimer = null;
        dom.goalCard.classList.remove('is-celebrating');
        dom.goalCelebrate.classList.add('hidden');
    }, 5500);

    // Publish public topic `goal_reached` for cross-plugin automation
    if (Dambo?.topics && typeof Dambo.topics.publish === 'function') {
        Dambo.topics.publish('goal_reached', reachedPayload).catch(() => {});
        // Optional linkage with `scoreboard` via auto-discovered `score` topic
        if (cfg.link_scoreboard && reachedPayload.trigger_uid > 0) {
            const bonus = Math.max(1, Math.floor(Number(cfg.scoreboard_bonus || 100)));
            Dambo.topics.publish('score', {
                uid: reachedPayload.trigger_uid,
                uname: reachedPayload.trigger_uname || `UID ${reachedPayload.trigger_uid}`,
                face: reachedPayload.trigger_face || '',
                delta: bonus,
                score: bonus,
                reason: `${reachedPayload.goal_title || 'Goal'} #${reachedPayload.stage}`,
            }).catch(() => {});
        }
    }
}

function renderTabs() {
    const tabs = [
        ['all', t('tab_all')],
        ['guard', t('tab_guard')],
        ['paid', t('tab_paid')],
        ['free', t('tab_free')],
        ['unthanked', t('tab_unthanked')],
    ];
    dom.tabBar.replaceChildren(...tabs.map(([val, label]) => el('button', {
        type: 'button',
        className: `tab-btn${activeTab === val ? ' active' : ''}`,
        onClick: () => { activeTab = val; renderTabs(); renderFeed(); },
    }, label)));
}

function renderKpis() {
    $('val-kpi-total').textContent = formatMoney(hub.kpi.total_seeds, cfg, t);
    $('val-kpi-guard').textContent = String(hub.kpi.guard_count || 0);
    $('val-kpi-paid').textContent = String(hub.kpi.paid_gift_count || 0);
    $('val-kpi-free').textContent = String(hub.kpi.free_gift_count || 0);
}

function toggleThanked(id) {
    if (currentMode !== 'host') return;
    const idx = hub.thanked_ids.indexOf(id);
    if (idx === -1) hub.thanked_ids.push(id);
    else hub.thanked_ids.splice(idx, 1);
    schedulePersist(true);
    renderFeed();
}

function renderFeed() {
    const minSeeds = Math.max(0, Number(cfg.viewer_min_battery ?? 10)) * 100;
    const list = hub.items.filter((it) => {
        if (currentMode === 'viewer') {
            return it.type === 'guard' || Number(it.price || 0) >= minSeeds;
        }
        if (activeTab === 'guard') return it.type === 'guard';
        if (activeTab === 'paid') return it.type === 'paid_gift';
        if (activeTab === 'free') return it.type === 'free_gift';
        if (activeTab === 'unthanked') return !hub.thanked_ids.includes(it.id);
        return true;
    });

    if (list.length === 0) {
        dom.feedList.replaceChildren(el('div', 'empty-box', t('empty_list')));
        return;
    }

    const frag = document.createDocumentFragment();
    for (const it of list.slice(0, currentMode === 'viewer' ? 20 : 200)) {
        const isThanked = currentMode === 'host' && hub.thanked_ids.includes(it.id);
        const detail = it.type === 'guard'
            ? `${it.action} ${it.guard_name}${it.count > 1 ? ` ×${it.count}` : ''}`
            : `${it.gift_name} ×${it.count}`;
        frag.appendChild(el('div', {
            className: `gg-row t-${it.type}${isThanked ? ' is-thanked' : ''}`,
            title: currentMode === 'host' ? (isThanked ? t('thanked') : t('mark_thank')) : undefined,
            onClick: currentMode === 'host' ? () => toggleThanked(it.id) : undefined,
        },
            U.createAvatar(it.face, 'gg-avatar'),
            el('div', 'gg-body',
                el('div', 'gg-top',
                    it.type === 'guard' ? el('span', `gg-badge g-${it.guard_level || 3}`, it.guard_name) : null,
                    el('span', 'gg-user', it.uname),
                    isThanked ? el('span', 'gg-badge thanked-pill', `✓ ${t('thanked')}`) : null
                ),
                el('div', 'gg-detail', detail)
            ),
            el('div', 'gg-right',
                el('span', 'gg-price', formatMoney(it.price, cfg, t)),
                el('span', 'gg-time', formatClockTime(it.ts))
            )
        ));
    }
    dom.feedList.replaceChildren(frag);
}

function renderAll() {
    applyLocaleAndStyle();
    renderGoal();
    renderKpis();
    renderTabs();
    renderFeed();
}

dom.modeBtn.addEventListener('click', () => {
    userToggledMode = true;
    currentMode = currentMode === 'host' ? 'viewer' : 'host';
    renderAll();
});

async function loadConfig() {
    const raw = await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!userToggledMode) {
        currentMode = cfg.view_mode === 'viewer' ? 'viewer' : 'host';
    }
    renderAll();
}

async function switchRoom(nextRoomId) {
    const seq = ++switchSeq;
    const prevId = activeRoomId;
    if (prevId > 0 && prevId !== nextRoomId) {
        schedulePersist(true, prevId, hub);
    }
    activeRoomId = Math.floor(Number(nextRoomId || 0));
    const saved = await Dambo.storage.get(STORAGE_NS, roomHubKey(activeRoomId)).catch(() => null);
    if (seq !== switchSeq) return;
    hub = saved ? normalizeHubState(saved, activeRoomId) : createEmptyHubState(activeRoomId);
    renderAll();
}

async function boot() {
    await loadConfig();
    const srv = Dambo?.system?.currentSession ? await Dambo.system.currentSession().catch(() => null) : null;
    await switchRoom(Number(srv?.room_id || 0));

    Dambo.config.watch(() => loadConfig());
    Dambo.storage.watch(STORAGE_NS, (ev) => {
        const key = roomHubKey(activeRoomId);
        if (ev?.values && Object.prototype.hasOwnProperty.call(ev.values, key)) {
            hub = normalizeHubState(ev.values[key], activeRoomId);
            renderAll();
        }
    });

    const client = Dambo.connect({ channel: 'feed', showLike: false, replaySnapshot: false });
    const syncConn = (st) => {
        const ok = st === 'open' || st === 'connected';
        dom.wsPill.textContent = ok ? t('ws_connected') : t('ws_reconnecting');
        dom.wsPill.className = `status-pill ${ok ? 'ok' : 'warn'}`;
    };
    syncConn(client.getState?.() || 'connecting');
    client.on('open', () => syncConn('open'));
    client.on('state', syncConn);

    client.on('room_state', async (rs) => {
        dom.liveDot.classList.toggle('live', Boolean(rs?.is_live));
        const nextId = Math.floor(Number(rs?.room_id || 0));
        if (nextId > 0) {
            dom.roomPill.textContent = rs.room_uname ? `${rs.room_uname} (${nextId})` : `#${nextId}`;
            dom.roomPill.classList.remove('hidden');
        } else {
            dom.roomPill.classList.add('hidden');
        }
        if (nextId > 0 && nextId !== activeRoomId) {
            await switchRoom(nextId);
        }
    });

    client.on('event', (item) => {
        if (!item || !item.kind) return;
        const evRoom = Math.floor(Number(item.room_id || 0));
        if (evRoom > 0 && activeRoomId > 0 && evRoom !== activeRoomId) return;
        const { changed, reached } = ingestGiftGuardEvent(hub, item, cfg);
        if (!changed) return;
        renderGoal();
        renderKpis();
        renderFeed();
        for (const r of reached) triggerGoalCelebration(r);
        schedulePersist(reached.length > 0 || item.kind === 'guard');
    });
}

boot();
