/** Scoreboard 展示页与管理页共享核心引擎（原生 ES Module） */
const MAX_KV_KEY_BYTES = 128, U = () => window.Dambo.utils;

export const DEFAULT_CATEGORIES = [
    { id: 'default', name: '综合积分', color: '#38bdf8', enabled: true }, { id: 'game-24', name: '24点挑战', color: '#a855f7', enabled: true },
    { id: 'quiz', name: '问答互动', color: '#22c55e', enabled: true }, { id: 'gift', name: '礼物答谢', color: '#f43f5e', enabled: true },
    { id: 'check-in', name: '签到打卡', color: '#14b8a6', enabled: true }, { id: 'manual', name: '手动调整', color: '#f59e0b', enabled: true },
];
export const PERIOD_DEFINITIONS = [
    { id: 'all', label: '总榜' }, { id: 'session', label: '本场' },
    { id: 'day', label: '今日' }, { id: 'week', label: '本周' }, { id: 'month', label: '本月' },
];
export const VALID_PERIOD_IDS = new Set(PERIOD_DEFINITIONS.map((p) => p.id));

const utf8Bytes = (s) => (typeof TextEncoder === 'function' ? new TextEncoder().encode(s).length : unescape(encodeURIComponent(s)).length);
export function sanitizeKvKey(raw, prefixFallback = 'k') {
    const hash = U().fnv1aHex;
    let s = String(raw || '').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim();
    if (!s || s === '.' || s === '..') s = `${prefixFallback}_${hash(String(raw || 'empty'))}`;
    if (utf8Bytes(s) <= MAX_KV_KEY_BYTES) return s;
    const suffix = '_' + hash(s); let cut = s.slice(0, 64);
    while (cut.length > 1 && utf8Bytes(cut + suffix) > MAX_KV_KEY_BYTES) cut = cut.slice(0, -1);
    return cut + suffix;
}
export const roundClean = (num) => U().roundTo(num, 6);
export const safeAvatarFace = (raw) => { const n = typeof raw === 'string' ? U().normalizeUrl(raw.trim()) : ''; return n && /^https?:\/\//i.test(n) ? n : ''; };
export const pickFirstNumber = (list) => { for (const v of list) if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) return Number(v); return null; };
export const pickFirstText = (list) => { for (const v of list) if (typeof v === 'string' && v.trim()) return v.trim(); return ''; };
export const normalizeCategoryId = (raw, fb = 'default') => String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || fb;
export const normalizeSceneKey = (raw) => String(raw || '').trim().toLowerCase().slice(0, 48);
export const normalizeHexColorSafe = (hex, fb = '#38bdf8') => (typeof hex === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex.trim()) ? U().normalizeHexColor(hex, fb) : fb);
export const periodLabelOf = (id) => (PERIOD_DEFINITIONS.find((p) => p.id === id) || PERIOD_DEFINITIONS[0]).label;

export function computeSceneContrastVars(hex) {
    const norm = normalizeHexColorSafe(hex, ''); if (!norm) return null;
    const c = U().computeContrastVars(norm), lt = c.isLight;
    return {
        bg: c.hex, rgb: c.rgb, isLight: lt, fg: lt ? '#0f172a' : '#ffffff',
        fgMuted: lt ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.82)',
        border: lt ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.3)',
        controlBg: lt ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.18)',
    };
}
export function formatScoreValue(score, cfg) {
    const dec = Math.round(U().clamp(cfg?.score_decimals, 0, 4, 0)), fixed = Number(score || 0).toFixed(dec);
    return `${cfg?.score_prefix || ''}${dec === 0 ? fixed : fixed.replace(/\.?0+$/, '')}${cfg?.score_unit || ''}`;
}
export function resolveCategoriesCatalog(cfg, extraIds = []) {
    const rawList = Array.isArray(cfg?.categories) && cfg.categories.length ? cfg.categories : DEFAULT_CATEGORIES;
    const byId = new Map(), list = [], add = (e) => { byId.set(e.id, e); list.push(e); };
    for (const it of rawList) {
        if (!it || typeof it !== 'object') continue;
        const id = normalizeCategoryId(it.id, '');
        if (id && !byId.has(id)) add({ id, name: String(it.name || '').trim() || id, color: normalizeHexColorSafe(it.color, '#38bdf8'), enabled: it.enabled !== false });
    }
    if (!byId.has('default')) { const d = { id: 'default', name: '综合积分', color: '#38bdf8', enabled: true }; byId.set('default', d); list.unshift(d); }
    for (const raw of extraIds) {
        const id = normalizeCategoryId(raw, ''); if (!id || byId.has(id)) continue;
        const p = DEFAULT_CATEGORIES.find((d) => d.id === id);
        add({ id, name: p?.name || id, color: p?.color || '#64748b', enabled: true, discovered: true });
    }
    return { list, byId };
}
export function resolveVisiblePeriods(cfg) {
    const raw = Array.isArray(cfg?.visible_periods) ? cfg.visible_periods : ['all', 'session', 'day', 'week'];
    const out = Array.from(new Set(raw.map((p) => String(p || '').trim().toLowerCase()).filter((id) => VALID_PERIOD_IDS.has(id))));
    return out.length ? out : ['all'];
}
export function buildEnabledDimensions(cfg, extraIds = []) {
    const { list: cats, byId } = resolveCategoriesCatalog(cfg, extraIds), visP = resolveVisiblePeriods(cfg);
    const showTotal = cfg?.show_total_board !== false, enabledCats = cats.filter((c) => c.enabled);
    const dcRaw = String(cfg?.default_category || 'all').trim().toLowerCase(), defCat = dcRaw === 'all' ? 'all' : normalizeCategoryId(dcRaw, 'all');
    const dpRaw = String(cfg?.default_period || 'all').trim().toLowerCase(), defP = visP.includes(dpRaw) ? dpRaw : visP[0];
    const dims = [], seen = new Set();
    const pushDim = (cat, period) => {
        const co = cat === 'all' ? null : byId.get(cat);
        if ((cat === 'all' && !showTotal) || !visP.includes(period) || (cat !== 'all' && !co?.enabled)) return;
        const key = `${cat}::${period}`; if (seen.has(key)) return; seen.add(key);
        dims.push({ key, category: cat, period, categoryLabel: cat === 'all' ? '总分榜' : (co?.name || cat), categoryColor: co?.color || '', periodLabel: periodLabelOf(period) });
    };
    pushDim(defCat, defP); pushDim('all', defP); enabledCats.forEach((c) => pushDim(c.id, defP));
    const anchor = (defCat === 'all' && showTotal) || (defCat !== 'all' && byId.get(defCat)?.enabled) ? defCat : (showTotal ? 'all' : (enabledCats[0]?.id || 'default'));
    visP.forEach((p) => pushDim(anchor, p));
    return dims.length ? dims : [{ key: 'all::all', category: 'all', period: 'all', categoryLabel: '总分榜', categoryColor: '', periodLabel: '总榜' }];
}
export function getPeriodStartMs(period, nowMs = Date.now(), sessionInfo = null) {
    if (period === 'session') return Number(sessionInfo?.started_at || 0);
    const d = new Date(nowMs);
    if (period === 'day') return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (period === 'week') return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
    return period === 'month' ? new Date(d.getFullYear(), d.getMonth(), 1).getTime() : 0;
}
const defaultSessionInfo = () => {
    const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return { id: `session_${ymd}`, started_at: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() };
};
export function parseCanonicalIdentity(rawObj, fallbackKey, nameField) {
    const obj = rawObj && typeof rawObj === 'object' ? rawObj : {}, uidNum = Number(obj.uid);
    const uid = Number.isFinite(uidNum) && uidNum > 0 ? Math.floor(uidNum) : 0;
    let uname = pickFirstText([nameField ? obj[nameField] : '', obj.uname, obj.name, obj.username, obj.nickname, obj.player]);
    if (!uname && typeof fallbackKey === 'string') uname = fallbackKey.startsWith('name:') ? fallbackKey.slice(5) : (fallbackKey.startsWith('uid:') ? `UID ${fallbackKey.slice(4)}` : fallbackKey);
    if (!uname) uname = uid > 0 ? `UID ${uid}` : '匿名玩家';
    const playerKey = typeof obj.player_key === 'string' && obj.player_key.trim() ? sanitizeKvKey(obj.player_key.trim(), 'pk') : (uid > 0 ? `uid:${uid}` : sanitizeKvKey(`name:${uname}`, 'name'));
    return { playerKey, uid, uname, face: safeAvatarFace(obj.face || obj.avatar || '') };
}
export function buildSourceCatalog(cfg, installedPlugins) {
    const explicit = [], disabledIds = new Set(), declaredTopics = new Set();
    for (const it of (Array.isArray(cfg.sources) ? cfg.sources : [])) {
        if (!it || typeof it !== 'object') continue;
        const plugin = String(it.plugin || '').trim(), mode = String(it.mode || 'topic').trim(), target = String(it.target || '').trim();
        if (!plugin || !target) continue;
        const id = String(it.id || `${mode}:${plugin}:${target}`).trim();
        const rule = {
            id, enabled: it.enabled !== false, plugin, mode, target, weight: Number.isFinite(Number(it.weight)) ? Number(it.weight) : 1,
            label: String(it.label || '').trim(), category: normalizeCategoryId(it.category, plugin === 'game24' ? 'game-24' : 'default'),
            score_field: String(it.score_field || 'score').trim() || 'score', name_field: String(it.name_field || 'uname').trim() || 'uname',
        };
        if (rule.enabled) { explicit.push(rule); if (rule.mode === 'topic') declaredTopics.add(`${plugin}\0${target}`); } else disabledIds.add(id);
    }
    const autoTopics = [];
    if (cfg.auto_discover_topics) {
        const want = new Set((Array.isArray(cfg.auto_topic_names) ? cfg.auto_topic_names : []).map((s) => String(s || '').trim()).filter(Boolean));
        for (const p of (installedPlugins || [])) {
            if (!p || p.plugin_name === Dambo.plugin.name || p.plugin_id === Dambo.plugin.name) continue;
            for (const t of (Array.isArray(p.topics) ? p.topics : [])) {
                if (!t?.public || !want.has(t.name)) continue;
                const kName = `${p.plugin_name}\0${t.name}`, kId = `${p.plugin_id}\0${t.name}`;
                if (declaredTopics.has(kName) || declaredTopics.has(kId)) continue;
                declaredTopics.add(kName);
                autoTopics.push({ id: `auto:${p.plugin_name}:${t.name}`, enabled: true, plugin: p.plugin_name, mode: 'topic', target: t.name, weight: 1, label: p.name || p.plugin_name, category: normalizeCategoryId(p.plugin_id || p.plugin_name, 'default'), score_field: 'score', name_field: 'uname', isAuto: true });
            }
        }
    }
    const active = explicit.concat(autoTopics);
    return { explicit, autoTopics, active, ruleById: new Map(active.map((r) => [r.id, r])), disabledIds };
}
export function applyMapMutation(map, ev) {
    if (!ev) return false;
    if (ev.op === 'clear') { map.clear(); return true; }
    if (ev.op === 'delete') { (Array.isArray(ev.keys) ? ev.keys : []).forEach((k) => map.delete(k)); return true; }
    if (ev.values && typeof ev.values === 'object') { Object.entries(ev.values).forEach(([k, v]) => map.set(k, v)); return true; }
    return false;
}
export function normalizeSingleTopicRecord(raw, root, rule, msg) {
    if (!raw || typeof raw !== 'object') return null;
    const action = String(raw.action || root.action || '').trim().toLowerCase();
    const pObj = raw.player && typeof raw.player === 'object' ? raw.player : raw, identity = parseCanonicalIdentity(pObj, '', rule.name_field);
    if (action === 'delete' || action === 'remove') return { op: 'delete_player', identity };
    const custom = rule.score_field ? raw[rule.score_field] : undefined;
    let op = 'add_delta', val = null;
    if (action === 'set') { op = 'set_player'; val = pickFirstNumber([custom, raw.score, raw.value, raw.points, raw.delta]); }
    else if (action === 'sub') { const a = pickFirstNumber([raw.delta, raw.sub, custom, raw.points, raw.value, raw.score]); val = a === null ? null : -Math.abs(a); }
    else if (raw.delta !== undefined || raw.add !== undefined) val = pickFirstNumber([raw.delta, raw.add]);
    else if (action === 'add' || String(raw.mode || '').toLowerCase() === 'add') val = pickFirstNumber([custom, raw.points, raw.value, raw.score, 1]);
    else if (rule.score_field && rule.score_field !== 'score' && custom !== undefined) val = pickFirstNumber([custom]);
    else if (raw.points !== undefined) val = pickFirstNumber([raw.points]);
    else if (raw.score !== undefined || raw.value !== undefined) { op = 'set_player'; val = pickFirstNumber([raw.score, raw.value]); }
    if (val === null || !Number.isFinite(val)) return null;
    return {
        op, identity, value: val, tag: pickFirstText([raw.tag, pObj.tag, root.tag, rule.label, rule.plugin]),
        category: normalizeCategoryId(pickFirstText([raw.category, pObj.category, root.category, rule.category]), 'default'),
        scene: normalizeSceneKey(pickFirstText([raw.scene, pObj.scene, root.scene])), sessionId: pickFirstText([raw.session_id, pObj.session_id, root.session_id]),
        eventId: pickFirstText([raw.event_id, raw.id, root.event_id, msg.ts || Date.now()].map((x) => (x !== undefined ? String(x) : ''))),
        ts: Number(raw.timestamp || raw.ts || raw.updated_at || msg.ts || Date.now()),
    };
}
export function normalizeTopicOps(msg, rule) {
    const p = msg?.payload; if (p == null) return [];
    if (rule.target === 'round' && typeof p === 'object' && typeof p.event === 'string') {
        if (p.event !== 'solved' || !p.winner) return [];
        const w = typeof p.winner === 'string' ? { uname: p.winner } : p.winner;
        return [{ op: 'add_delta', identity: parseCanonicalIdentity(w, '', rule.name_field), value: pickFirstNumber([rule.score_field ? p[rule.score_field] : undefined, rule.score_field && w ? w[rule.score_field] : undefined, 1]), tag: rule.label || '24点', category: normalizeCategoryId(pickFirstText([p.category, rule.category, 'game-24']), 'game-24'), scene: normalizeSceneKey(pickFirstText([p.scene])), sessionId: pickFirstText([p.session_id]), eventId: `round_${p.round ?? 0}_${msg.ts || Date.now()}`, ts: Number(p.timestamp || msg.ts || Date.now()) }];
    }
    const mapBatch = (arr, root) => arr.map((it, i) => { const n = normalizeSingleTopicRecord(it, root, rule, msg); if (n) n.eventId += `#${i}`; return n; }).filter(Boolean);
    if (Array.isArray(p)) return mapBatch(p, {}); if (typeof p !== 'object') return [];
    const action = String(p.action || '').trim().toLowerCase();
    if (action === 'reset' || action === 'clear') return [{ op: 'reset_source' }];
    if (action === 'snapshot' || action === 'replace') return [{ op: 'snapshot', items: p.items || {}, label: pickFirstText([p.label, rule.label, rule.plugin]), category: normalizeCategoryId(pickFirstText([p.category, rule.category]), 'default'), scene: normalizeSceneKey(pickFirstText([p.scene])), sessionId: pickFirstText([p.session_id]), ts: Number(p.timestamp || p.ts || msg.ts || Date.now()) }];
    if (action === 'batch' || (Array.isArray(p.items) && !action)) return mapBatch(Array.isArray(p.items) ? p.items : [], p);
    const single = normalizeSingleTopicRecord(p, p, rule, msg); return single ? [single] : [];
}

export function createScoreboardEngine({ getConfig, getInstalledPlugins, getActiveSceneRef, onUpdate, eventWriteDelayMin = 25, eventWriteDelaySpan = 65, trackBreakdown = false, cleanStaleBaselines = false }) {
    let currentStoreMode = '', activeStore = Dambo.storage, kvBaselines = Object.create(null), currentSession = defaultSessionInfo();
    const selfScoresMap = new Map(), topicEventsMap = new Map(), externalKvMap = new Map(), activeTopicSubs = new Map(), pendingEventWrites = new Map(), pendingKvBaselineCleanups = new Set();
    let offScores = null, offEvents = null, offMeta = null;

    const notify = () => { if (typeof onUpdate === 'function') onUpdate(); };
    const resolveSceneForWrite = (s) => normalizeSceneKey(s) || (typeof getActiveSceneRef === 'function' ? normalizeSceneKey(getActiveSceneRef()) : '');
    const fillMap = (m, obj) => { m.clear(); Object.entries(obj || {}).forEach(([k, v]) => m.set(k, v)); };
    const kvHandle = (r) => (r.mode === 'persist_kv' ? Dambo.storage.of(r.plugin) : Dambo.memory.of(r.plugin));
    const recMetaOf = (v, defCat = 'default') => ({ category: normalizeCategoryId(v?.category, defCat), scene: normalizeSceneKey(v?.scene), sessionId: String(v?.session_id || '').trim(), timestamp: Number(v?.timestamp || v?.updated_at || 0) });
    const cancelPendingWrites = (pred = () => true) => { for (const [k, tid] of Array.from(pendingEventWrites.entries())) if (pred(k)) { clearTimeout(tid); pendingEventWrites.delete(k); } };
    const deleteFromMapAndStore = (m, ns, pred, syncAwait = false) => {
        const keys = Array.from(m.entries()).filter(([k, v]) => pred(k, v)).map(([k]) => k);
        const del = (k) => { m.delete(k); return activeStore.delete(ns, k).catch(() => {}); };
        return syncAwait ? Promise.all(keys.map(del)).then(() => keys.length) : (keys.forEach(del), keys.length);
    };

    function handleIncomingTopicMessage(msg, rule) {
        const ops = rule ? normalizeTopicOps(msg, rule) : []; if (!ops.length) return;
        let changed = false;
        for (const op of ops) {
            if (op.op === 'reset_source') {
                const pfx = sanitizeKvKey(`evt_${rule.id}_`, 'evt'), sk = sanitizeKvKey(`snap:${rule.id}`, 'snap');
                cancelPendingWrites((k) => k.startsWith(pfx) || (rule.id && k.includes(rule.id)));
                deleteFromMapAndStore(selfScoresMap, 'scores', (k, v) => k === sk || v?.source_id === rule.id);
                deleteFromMapAndStore(topicEventsMap, 'topic_events', (_, v) => v?.source_id === rule.id);
                return notify();
            }
            if (op.op === 'delete_player') {
                const sk = sanitizeKvKey(`src:${rule.id}:${op.identity.playerKey}`, 'src');
                deleteFromMapAndStore(selfScoresMap, 'scores', (k) => k === sk);
                deleteFromMapAndStore(topicEventsMap, 'topic_events', (_, v) => v?.source_id === rule.id && v.player_key === op.identity.playerKey);
                changed = true; continue;
            }
            const ts = Number(op.ts || Date.now()), base = { source_id: rule.id, category: op.category || rule.category || 'default', scene: resolveSceneForWrite(op.scene), session_id: op.sessionId || currentSession.id, timestamp: ts, updated_at: ts };
            if (op.op === 'snapshot') { const k = sanitizeKvKey(`snap:${rule.id}`, 'snap'), val = { ...base, label: op.label || rule.label || rule.plugin, items: op.items }; selfScoresMap.set(k, val); activeStore.set('scores', k, val).catch(() => {}); }
            else {
                const pf = { ...base, player_key: op.identity.playerKey, uid: op.identity.uid, uname: op.identity.uname, face: op.identity.face, tag: op.tag };
                if (op.op === 'set_player') { const k = sanitizeKvKey(`src:${rule.id}:${op.identity.playerKey}`, 'src'), v = { ...pf, score: op.value }; selfScoresMap.set(k, v); activeStore.set('scores', k, v).catch(() => {}); }
                else if (op.op === 'add_delta') {
                    const ek = sanitizeKvKey(`evt_${rule.id}_${op.eventId}_${op.identity.playerKey}`, 'evt'), rec = { ...pf, delta: op.value }, st = activeStore;
                    topicEventsMap.set(ek, rec); cancelPendingWrites((k) => k === ek);
                    while (topicEventsMap.size > 500) {
                        const oldK = topicEventsMap.keys().next().value;
                        topicEventsMap.delete(oldK); cancelPendingWrites((k) => k === oldK);
                        st.del('topic_events', oldK).catch(() => {});
                    }
                    pendingEventWrites.set(ek, setTimeout(() => { pendingEventWrites.delete(ek); if (activeStore === st) st.set('topic_events', ek, rec).catch(() => {}); }, eventWriteDelayMin + Math.floor(Math.random() * eventWriteDelaySpan)));
                }
            }
            changed = true;
        }
        if (changed) notify();
    }

    function syncSources() {
        const catalog = buildSourceCatalog(getConfig(), getInstalledPlugins());
        const tDes = new Map(catalog.active.filter((r) => r.mode === 'topic').map((r) => [`${r.plugin}\0${r.target}`, r]));
        for (const [k, e] of Array.from(activeTopicSubs.entries())) if (!tDes.has(k)) { e?.off?.(); activeTopicSubs.delete(k); }
        tDes.forEach((rule, k) => {
            if (activeTopicSubs.has(k)) { activeTopicSubs.get(k).rule = rule; return; }
            activeTopicSubs.set(k, { off: Dambo.topics.subscribe(rule.plugin, rule.target, (m) => handleIncomingTopicMessage(m, activeTopicSubs.get(k)?.rule || rule)), rule, sourceId: rule.id });
        });
        const kvDes = new Map(catalog.active.filter((r) => r.mode === 'memory_kv' || r.mode === 'persist_kv').map((r) => [r.id, r]));
        for (const [k, old] of Array.from(externalKvMap.entries())) if (!kvDes.has(k)) { old?.off?.(); externalKvMap.delete(k); }
        kvDes.forEach((rule, k) => {
            const cur = externalKvMap.get(k);
            if (cur && cur.spec.mode === rule.mode && cur.spec.plugin === rule.plugin && cur.spec.target === rule.target) { cur.spec = rule; return; }
            cur?.off?.();
            const handle = kvHandle(rule), rec = { spec: rule, entries: new Map(), off: null, errorCode: null }; externalKvMap.set(k, rec);
            const reload = () => handle.list(rule.target).then((o) => { if (externalKvMap.get(k) === rec) { rec.errorCode = null; fillMap(rec.entries, o); notify(); } })
                .catch((e) => { if (externalKvMap.get(k) === rec) { rec.errorCode = e?.code || 'ERROR'; rec.entries.clear(); notify(); } });
            reload();
            rec.off = handle.watch(rule.target, (ev) => { if (externalKvMap.get(k) !== rec) return; rec.errorCode = null; if (!applyMapMutation(rec.entries, ev)) return reload(); notify(); });
        });
        return catalog;
    }

    async function ensureStoreModeSynced(onAfterLoad) {
        const mode = getConfig().storage_mode === 'memory' ? 'memory' : 'persist'; if (mode === currentStoreMode) return false;
        cancelPendingWrites(); offScores?.(); offEvents?.(); offMeta?.(); offScores = offEvents = offMeta = null;
        currentStoreMode = mode; activeStore = mode === 'memory' ? Dambo.memory : Dambo.storage; const bound = activeStore;
        const watchNs = (ns, map, pre) => bound.watch(ns, (ev) => { if (activeStore !== bound) return; pre?.(ev); if (!applyMapMutation(map, ev)) bound.list(ns).then((all) => { if (activeStore === bound) { fillMap(map, all); notify(); } }).catch(() => {}); else notify(); });
        offScores = watchNs('scores', selfScoresMap);
        offEvents = watchNs('topic_events', topicEventsMap, (ev) => { if (ev?.op === 'clear') cancelPendingWrites(); else if (Array.isArray(ev?.keys)) { const ks = new Set(ev.keys); cancelPendingWrites((k) => ks.has(k)); } });
        const applyMeta = (b, s, hb = true, hs = true) => { if (hb) kvBaselines = b && typeof b === 'object' ? b : Object.create(null); if (hs) currentSession = s?.id ? { id: String(s.id), started_at: Number(s.started_at || Date.now()) } : defaultSessionInfo(); };
        offMeta = bound.watch('meta', (ev) => {
            if (activeStore !== bound) return;
            if (ev?.op === 'clear') { applyMeta(null, null); return notify(); }
            if (ev?.op === 'delete' && Array.isArray(ev.keys)) { applyMeta(null, null, ev.keys.includes('kv_baselines'), ev.keys.includes('current_session')); return notify(); }
            if (ev?.values && typeof ev.values === 'object') { applyMeta(ev.values.kv_baselines, ev.values.current_session, 'kv_baselines' in ev.values, 'current_session' in ev.values); return notify(); }
            Promise.all([bound.get('meta', 'kv_baselines').catch(() => null), bound.get('meta', 'current_session').catch(() => null)]).then(([b, s]) => { if (activeStore === bound) { applyMeta(b, s); notify(); } });
        });
        const [scObj, evObj, baseObj, sessObj] = await Promise.all([bound.list('scores').catch(() => ({})), bound.list('topic_events').catch(() => ({})), bound.get('meta', 'kv_baselines').catch(() => null), bound.get('meta', 'current_session').catch(() => null)]);
        if (activeStore !== bound) return false;
        fillMap(selfScoresMap, scObj); fillMap(topicEventsMap, evObj); applyMeta(baseObj, sessObj); onAfterLoad?.(); return true;
    }

    async function startNewSession() { const now = Date.now(), next = { id: `session_${now}`, started_at: now }; await activeStore.set('meta', 'current_session', next); currentSession = next; notify(); return next; }
    async function writeManualRecord(ns, key, map, extra, { identity, category = 'manual', scene = '', tag = '' }) {
        const now = Date.now(), rec = { player_key: identity.playerKey, uid: identity.uid || 0, uname: identity.uname, face: identity.face || '', tag: tag || '', category: normalizeCategoryId(category, 'manual'), scene: resolveSceneForWrite(scene), session_id: currentSession.id, timestamp: now, updated_at: now, ...extra };
        await activeStore.set(ns, key, rec); map.set(key, rec); notify(); return rec;
    }
    const recordManualDelta = (o) => writeManualRecord('topic_events', sanitizeKvKey(`evt_manual_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${o.identity.playerKey}`, 'evt'), topicEventsMap, { source_id: 'manual', delta: roundClean(Number(o.delta)) }, o);
    const setManualCategoryScore = (o) => writeManualRecord('scores', sanitizeKvKey(`cat:${normalizeCategoryId(o.category, 'manual')}:${o.identity.playerKey}`, 'cat'), selfScoresMap, { score: roundClean(Number(o.targetScore) - Number(o.currentOtherScore || 0)) }, o);

    function makeFilter(category, scene, period, sceneAliases, nowMs = Date.now()) {
        const normScene = scene && scene !== 'all' ? normalizeSceneKey(scene) : 'all', aliases = new Set((sceneAliases || []).map(normalizeSceneKey).filter(Boolean));
        if (normScene !== 'all') aliases.add(normScene);
        const p = VALID_PERIOD_IDS.has(period) ? period : 'all';
        return { category: category && category !== 'all' ? normalizeCategoryId(category, 'default') : 'all', scene: normScene, sceneAliases: aliases, period: p, periodStartMs: getPeriodStartMs(p, nowMs, currentSession) };
    }
    const matchesDim = (m, f) => (f.category === 'all' || m.category === f.category) && (f.scene === 'all' || (m.scene && f.sceneAliases.has(m.scene))) && (f.period === 'all' || (f.period === 'session' ? Boolean((m.sessionId && m.sessionId === currentSession.id) || (!m.sessionId && m.timestamp > 0 && m.timestamp >= currentSession.started_at)) : (m.timestamp > 0 && m.timestamp >= f.periodStartMs)));

    async function clearByFilter({ category = 'all', scene = 'all', period = 'all', sceneAliases = [] } = {}) {
        const f = makeFilter(category, scene, period, sceneAliases);
        const deletedScores = await deleteFromMapAndStore(selfScoresMap, 'scores', (_, v) => (v && typeof v === 'object' ? matchesDim(recMetaOf(v), f) : (category === 'all' && scene === 'all' && period === 'all')), true);
        const deletedEvents = await deleteFromMapAndStore(topicEventsMap, 'topic_events', (_, v) => Boolean(v && typeof v === 'object' && matchesDim(recMetaOf(v), f)), true);
        if (period === 'session' && category === 'all' && scene === 'all') await startNewSession(); else notify();
        return { deletedScores, deletedEvents };
    }

    function queryLeaderboard({ category = 'all', scene = 'all', sceneAliases = [], period = 'all', applyFilters = true } = {}) {
        const cfg = getConfig(), catalog = buildSourceCatalog(cfg, getInstalledPlugins()), f = makeFilter(category, scene, period, sceneAliases);
        const discCats = new Set(), discScenes = new Set(), playersMap = new Map();

        function ingestEntry(val, fallbackKey, { rule, weight = 1, label = '', baseMeta = {}, isDirect = false, directKey = '', scoreOverride = null }) {
            const isObj = val && typeof val === 'object'; if (typeof val !== 'number' && !isObj) return;
            const raw = scoreOverride !== null ? scoreOverride : (typeof val === 'number' ? val : pickFirstNumber([rule ? val[rule.score_field] : undefined, val.score, val.value]));
            if (raw === null || !Number.isFinite(raw)) return;
            const idInfo = parseCanonicalIdentity(isObj ? val : {}, fallbackKey, rule?.name_field); if (!idInfo.playerKey) return;
            const catId = normalizeCategoryId((isObj && val.category) || baseMeta.category || rule?.category, 'default'), scKey = normalizeSceneKey((isObj && val.scene) || baseMeta.scene || '');
            discCats.add(catId); if (scKey) discScenes.add(scKey);
            const meta = { category: catId, scene: scKey, sessionId: String((isObj && val.session_id) || baseMeta.sessionId || '').trim(), timestamp: Number((isObj && (val.timestamp || val.updated_at)) || baseMeta.timestamp || 0) };
            if (!matchesDim(meta, f)) return;

            let row = playersMap.get(idInfo.playerKey);
            if (!row) { row = { ...idInfo, score: 0, tags: new Set(), categories: new Set(), categoryTotals: Object.create(null), updatedAt: 0, ...(trackBreakdown ? { directScore: 0, externalScore: 0, directKeys: [], sourceTotals: Object.create(null) } : {}) }; playersMap.set(idInfo.playerKey, row); }
            if (idInfo.uid > 0 && row.uid <= 0) row.uid = idInfo.uid;
            if (idInfo.uname && (!row.uname || row.uname.startsWith('UID ') || (!idInfo.uname.startsWith('UID ') && meta.timestamp >= row.updatedAt))) row.uname = idInfo.uname;
            if (idInfo.face && (!row.face || meta.timestamp >= row.updatedAt)) row.face = idInfo.face;
            const ws = raw * weight, tag = (isObj && val.tag) || label;
            row.score = roundClean(row.score + ws); row.categories.add(catId); row.categoryTotals[catId] = roundClean((row.categoryTotals[catId] || 0) + ws);
            if (tag) row.tags.add(tag); if (meta.timestamp > row.updatedAt) row.updatedAt = meta.timestamp;
            if (trackBreakdown) {
                if (isDirect) { row.directScore = roundClean(row.directScore + ws); if (directKey && !row.directKeys.includes(directKey)) row.directKeys.push(directKey); } else row.externalScore = roundClean(row.externalScore + ws);
                const bt = tag || catId || '其他'; row.sourceTotals[bt] = roundClean((row.sourceTotals[bt] || 0) + ws);
            }
        }

        selfScoresMap.forEach((val, key) => {
            if (val == null) return;
            if (key.startsWith('snap:') && typeof val === 'object') {
                const sid = String(val.source_id || key.slice(5)).trim(); if (catalog.disabledIds.has(sid)) return;
                const rule = catalog.ruleById.get(sid), ctx = { rule, weight: rule ? rule.weight : 1, label: val.label || rule?.label || sid, baseMeta: recMetaOf(val, rule?.category || 'default') };
                if (Array.isArray(val.items)) val.items.forEach((it) => ingestEntry(it, '', ctx));
                else if (val.items && typeof val.items === 'object') Object.entries(val.items).forEach(([k, v]) => ingestEntry(v, k, ctx));
            } else if (key.startsWith('src:')) {
                const rest = key.slice(4), sep = rest.indexOf(':'), sid = (typeof val === 'object' && val.source_id) ? String(val.source_id) : (sep > 0 ? rest.slice(0, sep) : '');
                if (sid && catalog.disabledIds.has(sid)) return;
                const rule = sid ? catalog.ruleById.get(sid) : null, fpk = (typeof val === 'object' && val.player_key) ? String(val.player_key) : (sep > 0 ? rest.slice(sep + 1) : '');
                ingestEntry(val, fpk, { rule, weight: rule ? rule.weight : 1, label: (rule && (rule.label || rule.plugin)) || sid || '外接' });
            } else ingestEntry(val, key, { label: typeof val === 'number' ? '手动' : '', isDirect: true, directKey: key });
        });
        topicEventsMap.forEach((ev) => {
            if (!ev || typeof ev !== 'object') return;
            const sid = String(ev.source_id || '').trim(), isManual = sid === 'manual', delta = Number(ev.delta);
            if ((sid && !isManual && catalog.disabledIds.has(sid)) || !Number.isFinite(delta) || delta === 0) return;
            const rule = sid ? catalog.ruleById.get(sid) : null;
            ingestEntry(ev, ev.player_key || '', { rule, weight: rule ? rule.weight : 1, scoreOverride: delta, label: (rule && (rule.label || rule.plugin)) || (isManual ? '手动' : ''), baseMeta: { category: isManual ? 'manual' : 'default' }, isDirect: isManual });
        });
        let staleCleaned = false;
        externalKvMap.forEach((rec) => {
            const rule = rec.spec; if (!rule || rule.enabled === false) return;
            const weight = Number.isFinite(rule.weight) ? rule.weight : 1, bucket = kvBaselines[rule.id];
            rec.entries.forEach((v, k) => {
                const raw = typeof v === 'number' ? v : (v && typeof v === 'object' ? pickFirstNumber([v[rule.score_field], v.score, v.value]) : null);
                if (raw === null) return;
                let eff = raw;
                if (bucket?.[k] && Number.isFinite(Number(bucket[k].rawScore))) {
                    const base = Number(bucket[k].rawScore);
                    if (raw >= base) { eff = raw - base; if (eff === 0) return; } else if (cleanStaleBaselines) { delete bucket[k]; staleCleaned = true; }
                }
                ingestEntry(v, k, { rule, weight, scoreOverride: eff, label: rule.label || rule.plugin, baseMeta: { category: rule.category || 'default' } });
            });
        });
        if (cleanStaleBaselines && staleCleaned && !pendingKvBaselineCleanups.has(currentStoreMode)) {
            pendingKvBaselineCleanups.add(currentStoreMode); const st = activeStore, m = currentStoreMode;
            setTimeout(() => { pendingKvBaselineCleanups.delete(m); st.set('meta', 'kv_baselines', kvBaselines).catch(() => {}); }, 300);
        }

        const minScore = Number.isFinite(Number(cfg.min_score)) ? Number(cfg.min_score) : -Infinity;
        const list = Array.from(playersMap.values()).filter((r) => !applyFilters || (r.score >= minScore && (!cfg.hide_zero_scores || r.score > 0)));
        const dir = cfg.sort_order === 'asc' ? 1 : -1, tie = cfg.tie_breaker || 'recent';
        list.sort((a, b) => (a.score !== b.score ? (a.score - b.score) * dir : (tie === 'earliest' && a.updatedAt !== b.updatedAt ? a.updatedAt - b.updatedAt : (tie === 'recent' && a.updatedAt !== b.updatedAt ? b.updatedAt - a.updatedAt : a.uname.localeCompare(b.uname, 'zh-Hans-CN')))));
        const rm = applyFilters ? (cfg.rank_mode || 'sequential') : 'sequential';
        let lastScore = null, lastRank = 0, distinct = 0;
        list.forEach((it, i) => { if (rm === 'competition' || rm === 'dense') { if (i === 0 || it.score !== lastScore) { lastRank = rm === 'dense' ? ++distinct : i + 1; lastScore = it.score; } it.rank = lastRank; } else it.rank = i + 1; });
        return { ranked: list, activeSourceCount: catalog.active.length, catalog, discoveredCategories: Array.from(discCats), discoveredScenes: Array.from(discScenes), query: { category: f.category, scene: f.scene, period: f.period } };
    }

    return {
        selfScoresMap, topicEventsMap, externalKvMap, getActiveStore: () => activeStore, getKvBaselines: () => kvBaselines, setKvBaselines: (n) => { kvBaselines = n; },
        getCurrentSession: () => ({ ...currentSession }), startNewSession, recordManualDelta, setManualCategoryScore, clearByFilter,
        cancelAllPendingWrites: () => cancelPendingWrites(), ensureStoreModeSynced, syncSources,
        refreshExternalKvAfterAclChange: () => externalKvMap.forEach((r) => { if (r.errorCode === 'ACL_DENIED') kvHandle(r.spec).list(r.spec.target).then((o) => { r.errorCode = null; fillMap(r.entries, o); notify(); }).catch(() => {}); }),
        queryLeaderboard, aggregatePlayers: (o = {}) => queryLeaderboard(o), buildCatalog: () => buildSourceCatalog(getConfig(), getInstalledPlugins()),
    };
}
