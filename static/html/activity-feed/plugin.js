import {
    FALLBACK_CONFIG, STORAGE_NS, createEmptyRoomActivity, createTranslator,
    ingestActivityEvent, normalizeRoomActivity, resolveLocale, roomStateKey, roomVeteransKey,
} from './shared.js';

const U = Dambo.utils;
const { el, clamp, formatClockTime } = U;
const $ = (id) => document.getElementById(id);

if (U.getQueryBool('safe_top', true) === false) $('app-shell').classList.add('no-safe-top');

let cfg = { ...FALLBACK_CONFIG }, t = createTranslator(resolveLocale(cfg.locale));
let activeRoomId = 0, bucket = createEmptyRoomActivity(0), veteranUids = new Set();
let activeFilter = 'all', persistTimer = null, switchSeq = 0;

function schedulePersist(immediate = false, targetRoomId = activeRoomId, targetBucket = bucket) {
    if (persistTimer !== null) { clearTimeout(persistTimer); persistTimer = null; }
    if (immediate) { Dambo.storage.set(STORAGE_NS, roomStateKey(targetRoomId), targetBucket).catch(() => {}); return; }
    persistTimer = setTimeout(() => { persistTimer = null; Dambo.storage.set(STORAGE_NS, roomStateKey(activeRoomId), bucket).catch(() => {}); }, 4000);
}

function applyLocaleAndStyle() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = $('ui-title').textContent = t('plugin_title');
    ['enter', 'like', 'follow', 'share', 'vip'].forEach((k) => { $(`lbl-kpi-${k}`).textContent = t(`kpi_${k}`); });
    $('board').className = `board style-${cfg.bg_style === 'transparent' ? 'transparent' : 'glass'}`;
    $('board').style.setProperty('--af-opacity', String(clamp(cfg.bg_opacity, 0, 1, 0.1)));
}

function renderFilterBar() {
    $('filter-bar').replaceChildren(...['all', 'vip', 'follow', 'like', 'enter', 'share'].map((val) => el('button', {
        type: 'button', className: `chip-btn${val === 'vip' ? ' chip-vip' : ''}${activeFilter === val ? ' active' : ''}`,
        onClick: () => { activeFilter = val; renderFilterBar(); renderFeed(); },
    }, t(`filter_${val}`))));
}

const renderKpis = () => ['enter', 'like', 'follow', 'share', 'vip'].forEach((k) => { $(`val-kpi-${k}`).textContent = String(bucket.kpi[k] || 0); });

function renderFeed() {
    const items = bucket.items.filter((it) => activeFilter === 'all' ? true : activeFilter === 'vip' ? Boolean(it.is_returning_vip) : activeFilter === 'enter' ? (it.type === 'enter' || it.type === 'guard_enter') : it.type === activeFilter);
    if (!items.length) { $('feed-list').replaceChildren(el('div', 'empty-box', t('empty_feed'))); return; }
    $('feed-list').replaceChildren(...items.slice(0, 120).map((it) => el('div', `act-row t-${it.type}${it.is_returning_vip ? ' is-vip' : ''}`,
        U.createAvatar(it.face, 'act-avatar'),
        el('div', 'act-body',
            el('div', 'act-top',
                el('div', 'act-head',
                    el('span', `tag t-${it.type}`, t(`type_${it.type}`)),
                    it.guard_level >= 1 && it.guard_level <= 3 && el('span', `tag g-${it.guard_level}`, t(`badge_guard_${it.guard_level}`)),
                    it.is_room_medal && it.medal_name && (() => {
                        const mc = U.getBiliMedalColors(it.medal_level, it.medal_colors);
                        return el('span', { className: 'tag medal-room', style: { '--medal-bg': mc.bg, '--medal-border': mc.border } },
                            el('span', 'medal-name', it.medal_name), it.medal_level > 0 ? el('span', 'medal-lv', String(it.medal_level)) : null);
                    })(),
                    it.is_returning_vip && el('span', 'tag vip', t('badge_vip')),
                    el('span', 'act-user', it.uname)),
                el('span', 'act-time', formatClockTime(it.ts))),
            el('div', 'act-text', el('span', null, it.text), it.count > 1 && !it.merged ? el('span', 'count-pill', `×${it.count}`) : null))
    )));
}

const renderAll = () => { renderKpis(); renderFeed(); };

async function loadConfig() {
    const raw = await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    applyLocaleAndStyle(); renderFilterBar(); renderAll();
}

async function switchRoom(nextRoomId, rs = null) {
    const seq = ++switchSeq, prevId = activeRoomId;
    if (prevId > 0 && prevId !== nextRoomId) schedulePersist(true, prevId, bucket);
    activeRoomId = Math.floor(Number(nextRoomId || 0));
    const [rawState, rawVets] = await Promise.all([
        Dambo.storage.get(STORAGE_NS, roomStateKey(activeRoomId)).catch(() => null),
        activeRoomId > 0 ? Dambo.storage.get(STORAGE_NS, roomVeteransKey(activeRoomId)).catch(() => null) : Promise.resolve(null),
    ]);
    if (seq !== switchSeq) return;
    veteranUids = new Set(rawVets && typeof rawVets === 'object' ? Object.keys(rawVets).map(Number).filter((n) => n > 0) : []);
    bucket = rawState ? normalizeRoomActivity(rawState, activeRoomId) : createEmptyRoomActivity(activeRoomId);
    if (rs?.room_like_count > bucket.kpi.like) bucket.kpi.like = Number(rs.room_like_count);
    renderAll();
}

async function boot() {
    await loadConfig();
    const srv = await Dambo.system?.currentSession?.().catch(() => null);
    await switchRoom(Number(srv?.room_id || 0), srv);
    Dambo.config.watch(loadConfig);
    Dambo.storage.watch(STORAGE_NS, (ev) => {
        const key = roomStateKey(activeRoomId);
        if (ev?.values && key in ev.values) { bucket = normalizeRoomActivity(ev.values[key], activeRoomId); renderAll(); }
    });
    const syncConn = (st) => {
        const ok = st === 'open' || st === 'connected';
        $('ws-pill').textContent = t(ok ? 'ws_connected' : 'ws_reconnecting');
        $('ws-pill').className = `status-pill ${ok ? 'ok' : 'warn'}`;
    };
    const client = Dambo.connect({ channel: 'feed', showLike: true, replaySnapshot: false });
    syncConn(client.getState?.() || 'connecting');
    client.on('open', () => syncConn('open'));
    client.on('state', syncConn);
    client.on('room_state', async (rs) => {
        $('live-dot').classList.toggle('live', Boolean(rs?.is_live));
        const nextId = Math.floor(Number(rs?.room_id || 0));
        $('room-pill').classList.toggle('hidden', nextId <= 0);
        if (nextId > 0) $('room-pill').textContent = rs.room_uname ? `${rs.room_uname} (${nextId})` : `#${nextId}`;
        if (nextId > 0 && nextId !== activeRoomId) await switchRoom(nextId, rs);
        else if (Number(rs?.room_like_count || 0) > bucket.kpi.like) { bucket.kpi.like = Number(rs.room_like_count); renderKpis(); }
    });
    client.on('event', (item) => {
        if (!item?.kind) return;
        const evRoom = Math.floor(Number(item.room_id || 0));
        if (evRoom > 0 && activeRoomId > 0 && evRoom !== activeRoomId) return;
        if (ingestActivityEvent(bucket, item, cfg, { roomId: activeRoomId, veteranUids, t })) { renderAll(); schedulePersist(false); }
    });
}

boot();
