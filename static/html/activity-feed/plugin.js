import {
    FALLBACK_CONFIG,
    STORAGE_NS,
    createEmptyRoomActivity,
    createTranslator,
    formatClockTime,
    ingestActivityEvent,
    normalizeRoomActivity,
    resolveLocale,
    roomStateKey,
    roomVeteransKey,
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
    wsPill: $('ws-pill'),
    filterBar: $('filter-bar'),
    feedList: $('feed-list'),
};

if (U.getQueryBool('safe_top', true) === false) dom.shell.classList.add('no-safe-top');

let cfg = { ...FALLBACK_CONFIG };
let t = createTranslator(resolveLocale(cfg.locale));
let activeRoomId = 0;
let bucket = createEmptyRoomActivity(0);
let veteranUids = new Set();
let activeFilter = 'all';
let persistTimer = null;
let switchSeq = 0;

function schedulePersist(immediate = false, targetRoomId = activeRoomId, targetBucket = bucket) {
    if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    const key = roomStateKey(targetRoomId);
    if (immediate) {
        Dambo.storage.set(STORAGE_NS, key, targetBucket).catch(() => {});
        return;
    }
    persistTimer = setTimeout(() => {
        persistTimer = null;
        Dambo.storage.set(STORAGE_NS, roomStateKey(activeRoomId), bucket).catch(() => {});
    }, 900);
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = t('plugin_title');
    dom.title.textContent = t('plugin_title');
    $('lbl-kpi-enter').textContent = t('kpi_enter');
    $('lbl-kpi-like').textContent = t('kpi_like');
    $('lbl-kpi-follow').textContent = t('kpi_follow');
    $('lbl-kpi-share').textContent = t('kpi_share');
    $('lbl-kpi-vip').textContent = t('kpi_vip');
    dom.board.className = `board style-${cfg.bg_style === 'transparent' ? 'transparent' : 'glass'}`;
    dom.board.style.setProperty('--af-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.86)));
}

function renderFilterBar() {
    const chips = [
        ['all', t('filter_all')],
        ['vip', t('filter_vip')],
        ['follow', t('filter_follow')],
        ['like', t('filter_like')],
        ['enter', t('filter_enter')],
        ['share', t('filter_share')],
    ];
    dom.filterBar.replaceChildren(...chips.map(([val, label]) => el('button', {
        type: 'button',
        className: `chip-btn${val === 'vip' ? ' chip-vip' : ''}${activeFilter === val ? ' active' : ''}`,
        onClick: () => { activeFilter = val; renderFilterBar(); renderFeed(); },
    }, label)));
}

function renderKpis() {
    $('val-kpi-enter').textContent = String(bucket.kpi.enter || 0);
    $('val-kpi-like').textContent = String(bucket.kpi.like || 0);
    $('val-kpi-follow').textContent = String(bucket.kpi.follow || 0);
    $('val-kpi-share').textContent = String(bucket.kpi.share || 0);
    $('val-kpi-vip').textContent = String(bucket.kpi.vip || 0);
}

function renderFeed() {
    const items = bucket.items.filter((it) => {
        if (activeFilter === 'all') return true;
        if (activeFilter === 'vip') return Boolean(it.is_returning_vip);
        if (activeFilter === 'enter') return it.type === 'enter' || it.type === 'guard_enter';
        return it.type === activeFilter;
    });
    if (items.length === 0) {
        dom.feedList.replaceChildren(el('div', 'empty-box', t('empty_feed')));
        return;
    }
    const frag = document.createDocumentFragment();
    for (const it of items.slice(0, 120)) {
        const badges = [el('span', `tag t-${it.type}`, t(`type_${it.type}`))];
        if (it.guard_level >= 1 && it.guard_level <= 3) {
            badges.push(el('span', `tag g-${it.guard_level}`, t(`badge_guard_${it.guard_level}`)));
        }
        if (it.medal_name) {
            badges.push(el('span', `tag ${it.is_room_medal ? 'medal-room' : 'medal-ext'}`, `${it.medal_name}${it.medal_level > 0 ? ` ${it.medal_level}` : ''}`));
        }
        if (it.is_returning_vip) {
            badges.push(el('span', 'tag vip', t('badge_vip')));
        }
        const rowCls = `act-row t-${it.type}${it.is_returning_vip ? ' is-vip' : ''}`;
        frag.appendChild(el('div', rowCls,
            U.createAvatar(it.face, 'act-avatar'),
            el('div', 'act-body',
                el('div', 'act-top',
                    el('div', 'act-head', ...badges, el('span', 'act-user', it.uname)),
                    el('span', 'act-time', formatClockTime(it.ts))
                ),
                el('div', 'act-text',
                    el('span', null, it.text),
                    it.count > 1 && !it.merged ? el('span', 'count-pill', `×${it.count}`) : null
                )
            )
        ));
    }
    dom.feedList.replaceChildren(frag);
}

function renderAll() {
    renderKpis();
    renderFeed();
}

async function loadConfig() {
    const raw = await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    applyLocaleAndStyle();
    renderFilterBar();
    renderAll();
}

async function loadVeterans(roomId) {
    if (roomId <= 0) return new Set();
    const raw = await Dambo.storage.get(STORAGE_NS, roomVeteransKey(roomId)).catch(() => null);
    const s = new Set();
    if (raw && typeof raw === 'object') {
        for (const k of Object.keys(raw)) {
            const n = Number(k);
            if (n > 0) s.add(n);
        }
    }
    return s;
}

async function switchRoom(nextRoomId, rs = null) {
    const seq = ++switchSeq;
    const prevId = activeRoomId;
    if (prevId > 0 && prevId !== nextRoomId) {
        schedulePersist(true, prevId, bucket);
    }
    activeRoomId = Math.floor(Number(nextRoomId || 0));
    const [rawState, vets] = await Promise.all([
        Dambo.storage.get(STORAGE_NS, roomStateKey(activeRoomId)).catch(() => null),
        loadVeterans(activeRoomId),
    ]);
    if (seq !== switchSeq) return;
    veteranUids = vets;
    bucket = rawState ? normalizeRoomActivity(rawState, activeRoomId) : createEmptyRoomActivity(activeRoomId);
    if (rs?.room_like_count > bucket.kpi.like) bucket.kpi.like = Number(rs.room_like_count);
    renderAll();
}

async function boot() {
    await loadConfig();
    const srv = Dambo?.system?.currentSession ? await Dambo.system.currentSession().catch(() => null) : null;
    await switchRoom(Number(srv?.room_id || 0), srv);

    Dambo.config.watch(() => loadConfig());
    Dambo.storage.watch(STORAGE_NS, (ev) => {
        const key = roomStateKey(activeRoomId);
        if (ev?.values && Object.prototype.hasOwnProperty.call(ev.values, key)) {
            bucket = normalizeRoomActivity(ev.values[key], activeRoomId);
            renderAll();
        }
    });

    const client = Dambo.connect({ channel: 'feed', showLike: true, replaySnapshot: false });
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
            await switchRoom(nextId, rs);
        } else if (Number(rs?.room_like_count || 0) > bucket.kpi.like) {
            bucket.kpi.like = Number(rs.room_like_count);
            renderKpis();
        }
    });

    client.on('event', (item) => {
        if (!item || !item.kind) return;
        const evRoom = Math.floor(Number(item.room_id || 0));
        if (evRoom > 0 && activeRoomId > 0 && evRoom !== activeRoomId) return;
        const changed = ingestActivityEvent(bucket, item, cfg, { roomId: activeRoomId, veteranUids, t });
        if (!changed) return;
        renderAll();
        schedulePersist(false);
    });
}

boot();
