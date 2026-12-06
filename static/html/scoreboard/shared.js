/**
 * Scoreboard 展示页与管理页共享核心引擎（原生 ES Module）
 * 支持多维度分类（category）、直播场景（scene）、场次/时间周期（session/day/week/month/all）切片与聚合，
 * 并完全向后兼容旧版无分类数据。
 */
const MAX_KV_KEY_BYTES = 128;

export const DEFAULT_CATEGORIES = [
    { id: 'default', name: '综合积分', color: '#38bdf8', enabled: true },
    { id: 'game-24', name: '24点挑战', color: '#a855f7', enabled: true },
    { id: 'quiz', name: '问答互动', color: '#22c55e', enabled: true },
    { id: 'gift', name: '礼物答谢', color: '#f43f5e', enabled: true },
    { id: 'check-in', name: '签到打卡', color: '#14b8a6', enabled: true },
    { id: 'manual', name: '手动调整', color: '#f59e0b', enabled: true },
];

export const PERIOD_DEFINITIONS = [
    { id: 'all', label: '总榜' },
    { id: 'session', label: '本场' },
    { id: 'day', label: '今日' },
    { id: 'week', label: '本周' },
    { id: 'month', label: '本月' },
];

export const VALID_PERIOD_IDS = new Set(PERIOD_DEFINITIONS.map((p) => p.id));

function utf8ByteLength(str) {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(str).length;
    return unescape(encodeURIComponent(str)).length;
}

export function sanitizeKvKey(raw, prefixFallback = 'k') {
    const hash = Dambo.utils.fnv1aHex;
    let s = String(raw || '').replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim();
    if (!s || s === '.' || s === '..') s = `${prefixFallback}_${hash(String(raw || 'empty'))}`;
    if (utf8ByteLength(s) <= MAX_KV_KEY_BYTES) return s;
    const suffix = '_' + hash(s);
    let cut = s.slice(0, 64);
    while (cut.length > 1 && utf8ByteLength(cut + suffix) > MAX_KV_KEY_BYTES) cut = cut.slice(0, -1);
    return cut + suffix;
}

export function roundClean(num) {
    return Number.isFinite(num) ? Math.round(num * 1000000) / 1000000 : 0;
}

export function safeAvatarFace(rawFace) {
    if (typeof rawFace !== 'string') return '';
    const normalized = Dambo.utils.normalizeUrl(rawFace.trim());
    return normalized && /^https?:\/\//i.test(normalized) ? normalized : '';
}

export function pickFirstNumber(candidates) {
    for (const v of candidates) {
        if (v !== undefined && v !== null && v !== '') {
            const n = Number(v);
            if (Number.isFinite(n)) return n;
        }
    }
    return null;
}

export function pickFirstText(candidates) {
    for (const v of candidates) {
        if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
}

export function normalizeCategoryId(raw, fallback = 'default') {
    const s = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
    return s || fallback;
}

export function normalizeSceneKey(raw) {
    return String(raw || '').trim().toLowerCase().slice(0, 48);
}

export function normalizeHexColorSafe(hex, fallback = '#38bdf8') {
    if (typeof hex !== 'string') return fallback;
    const s = hex.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
        const d = s.slice(1).toLowerCase();
        return `#${d[0]}${d[0]}${d[1]}${d[1]}${d[2]}${d[2]}`;
    }
    return fallback;
}

/**
 * 与主控 Panel 一致的 WCAG 2.1 场景主题色自适应对比度计算
 */
export function computeSceneContrastVars(hex) {
    if (typeof hex !== 'string') return null;
    const norm = normalizeHexColorSafe(hex, '');
    if (!norm) return null;
    const r = parseInt(norm.slice(1, 3), 16);
    const g = parseInt(norm.slice(3, 5), 16);
    const b = parseInt(norm.slice(5, 7), 16);
    const toLin = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
    const contrastDark = (lum + 0.05) / (0.00802 + 0.05);
    const contrastLight = (1.0 + 0.05) / (lum + 0.05);
    const isLight = contrastDark >= contrastLight;
    return {
        bg: norm,
        rgb: `${r}, ${g}, ${b}`,
        fg: isLight ? '#0f172a' : '#ffffff',
        fgMuted: isLight ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.82)',
        border: isLight ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.3)',
        controlBg: isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.18)',
        isLight,
    };
}

export function formatScoreValue(score, cfg) {
    const decimals = Math.round(Dambo.utils.clamp(cfg && cfg.score_decimals, 0, 4, 0));
    const fixed = Number(score || 0).toFixed(decimals);
    const body = decimals === 0 ? fixed : fixed.replace(/\.?0+$/, '');
    return `${cfg?.score_prefix || ''}${body}${cfg?.score_unit || ''}`;
}

export function periodLabelOf(periodId) {
    const found = PERIOD_DEFINITIONS.find((p) => p.id === periodId);
    return found ? found.label : '总榜';
}

export function resolveCategoriesCatalog(cfg, extraIds = []) {
    const rawList = Array.isArray(cfg?.categories) && cfg.categories.length > 0 ? cfg.categories : DEFAULT_CATEGORIES;
    const seen = new Map();
    const list = [];
    for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const id = normalizeCategoryId(item.id, '');
        if (!id || seen.has(id)) continue;
        const entry = {
            id,
            name: String(item.name || '').trim() || id,
            color: normalizeHexColorSafe(item.color, '#38bdf8'),
            enabled: item.enabled !== false,
        };
        seen.set(id, entry);
        list.push(entry);
    }
    if (!seen.has('default')) {
        const def = { id: 'default', name: '综合积分', color: '#38bdf8', enabled: true };
        seen.set('default', def);
        list.unshift(def);
    }
    for (const rawExtra of extraIds) {
        const id = normalizeCategoryId(rawExtra, '');
        if (!id || seen.has(id)) continue;
        const preset = DEFAULT_CATEGORIES.find((d) => d.id === id);
        const entry = {
            id,
            name: preset ? preset.name : id,
            color: preset ? preset.color : '#64748b',
            enabled: true,
            discovered: true,
        };
        seen.set(id, entry);
        list.push(entry);
    }
    return { list, byId: seen };
}

export function resolveVisiblePeriods(cfg) {
    const raw = Array.isArray(cfg?.visible_periods) ? cfg.visible_periods : ['all', 'session', 'day', 'week'];
    const out = [];
    const seen = new Set();
    for (const p of raw) {
        const id = String(p || '').trim().toLowerCase();
        if (VALID_PERIOD_IDS.has(id) && !seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    }
    return out.length > 0 ? out : ['all'];
}

/**
 * 构建展示页当前允许显示并参与自动轮播的维度队列（被隐藏的维度绝不出现）。
 */
export function buildEnabledDimensions(cfg, extraCategoryIds = []) {
    const { list: categories, byId } = resolveCategoriesCatalog(cfg, extraCategoryIds);
    const visiblePeriods = resolveVisiblePeriods(cfg);
    const showTotal = cfg?.show_total_board !== false;
    const enabledCats = categories.filter((c) => c.enabled);

    const defCatRaw = String(cfg?.default_category || 'all').trim().toLowerCase();
    const defCat = defCatRaw === 'all' ? 'all' : normalizeCategoryId(defCatRaw, 'all');
    const defPeriodRaw = String(cfg?.default_period || 'all').trim().toLowerCase();
    const defPeriod = visiblePeriods.includes(defPeriodRaw) ? defPeriodRaw : visiblePeriods[0];

    const dims = [];
    const seenKeys = new Set();
    const pushDim = (category, period) => {
        if (category === 'all' && !showTotal) return;
        if (category !== 'all') {
            const c = byId.get(category);
            if (!c || !c.enabled) return;
        }
        if (!visiblePeriods.includes(period)) return;
        const key = `${category}::${period}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        const catObj = category === 'all' ? null : byId.get(category);
        dims.push({
            key,
            category,
            period,
            categoryLabel: category === 'all' ? '总分榜' : (catObj?.name || category),
            categoryColor: catObj?.color || '',
            periodLabel: periodLabelOf(period),
        });
    };

    // 1. 优先放入本场景绑定的默认维度
    pushDim(defCat, defPeriod);
    // 2. 总分榜 + 默认周期
    pushDim('all', defPeriod);
    // 3. 所有已启用的分类榜（使用默认周期）
    for (const c of enabledCats) pushDim(c.id, defPeriod);
    // 4. 其他已启用的时间周期（挂在默认分类或总分榜上）
    const anchorCat = (defCat === 'all' && showTotal) || (defCat !== 'all' && byId.get(defCat)?.enabled)
        ? defCat
        : (showTotal ? 'all' : (enabledCats[0]?.id || 'default'));
    for (const p of visiblePeriods) pushDim(anchorCat, p);

    if (dims.length === 0) {
        dims.push({
            key: 'all::all',
            category: 'all',
            period: 'all',
            categoryLabel: '总分榜',
            categoryColor: '',
            periodLabel: '总榜',
        });
    }
    return dims;
}

export function getPeriodStartMs(period, nowMs = Date.now(), sessionInfo = null) {
    if (period === 'all') return 0;
    if (period === 'session') return Number(sessionInfo?.started_at || 0);
    const d = new Date(nowMs);
    if (period === 'day') {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    }
    if (period === 'week') {
        const day = d.getDay(); // 0=Sun..6=Sat
        const diffToMon = (day + 6) % 7;
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diffToMon).getTime();
    }
    if (period === 'month') {
        return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    }
    return 0;
}

function defaultSessionInfo() {
    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return { id: `session_${ymd}`, started_at: startOfDay };
}

export function parseCanonicalIdentity(rawObj, fallbackKey, nameField) {
    const obj = rawObj && typeof rawObj === 'object' ? rawObj : {};
    const uidNum = Number(obj.uid);
    const uid = Number.isFinite(uidNum) && uidNum > 0 ? Math.floor(uidNum) : 0;
    const unameCandidates = [];
    if (nameField && typeof obj[nameField] === 'string') unameCandidates.push(obj[nameField]);
    unameCandidates.push(obj.uname, obj.name, obj.username, obj.nickname, obj.player);
    let uname = pickFirstText(unameCandidates);
    if (!uname && typeof fallbackKey === 'string') {
        if (fallbackKey.startsWith('name:')) uname = fallbackKey.slice(5);
        else if (fallbackKey.startsWith('uid:')) uname = 'UID ' + fallbackKey.slice(4);
        else uname = fallbackKey;
    }
    if (!uname) uname = uid > 0 ? `UID ${uid}` : '匿名玩家';

    let playerKey;
    if (typeof obj.player_key === 'string' && obj.player_key.trim()) playerKey = sanitizeKvKey(obj.player_key.trim(), 'pk');
    else if (uid > 0) playerKey = `uid:${uid}`;
    else playerKey = sanitizeKvKey(`name:${uname}`, 'name');

    return { playerKey, uid, uname, face: safeAvatarFace(obj.face || obj.avatar || '') };
}

export function buildSourceCatalog(cfg, installedPlugins) {
    const explicit = [];
    const disabledIds = new Set();
    const declaredTopicKeys = new Set();

    for (const item of (Array.isArray(cfg.sources) ? cfg.sources : [])) {
        if (!item || typeof item !== 'object') continue;
        const plugin = String(item.plugin || '').trim();
        const mode = String(item.mode || 'topic').trim();
        const target = String(item.target || '').trim();
        if (!plugin || !target) continue;
        const sid = String(item.id || `${mode}:${plugin}:${target}`).trim();
        const defaultCat = plugin === 'game24' ? 'game-24' : 'default';
        const rule = {
            id: sid,
            enabled: item.enabled !== false,
            plugin,
            mode,
            target,
            weight: Number.isFinite(Number(item.weight)) ? Number(item.weight) : 1,
            label: String(item.label || '').trim(),
            category: normalizeCategoryId(item.category, defaultCat),
            score_field: String(item.score_field || 'score').trim() || 'score',
            name_field: String(item.name_field || 'uname').trim() || 'uname',
        };
        if (rule.enabled) {
            explicit.push(rule);
            if (rule.mode === 'topic') declaredTopicKeys.add(`${rule.plugin}\0${rule.target}`);
        } else {
            disabledIds.add(sid);
        }
    }

    const autoTopics = [];
    if (cfg.auto_discover_topics) {
        const wantNames = new Set((Array.isArray(cfg.auto_topic_names) ? cfg.auto_topic_names : []).map((s) => String(s || '').trim()).filter(Boolean));
        for (const p of (installedPlugins || [])) {
            if (!p || p.plugin_name === Dambo.plugin.name || p.plugin_id === Dambo.plugin.name) continue;
            for (const t of (Array.isArray(p.topics) ? p.topics : [])) {
                if (!t || !t.public || !wantNames.has(t.name)) continue;
                const byName = `${p.plugin_name}\0${t.name}`;
                const byId = `${p.plugin_id}\0${t.name}`;
                if (declaredTopicKeys.has(byName) || declaredTopicKeys.has(byId)) continue;
                declaredTopicKeys.add(byName);
                autoTopics.push({
                    id: `auto:${p.plugin_name}:${t.name}`,
                    enabled: true,
                    plugin: p.plugin_name,
                    mode: 'topic',
                    target: t.name,
                    weight: 1,
                    label: p.name || p.plugin_name,
                    category: normalizeCategoryId(p.plugin_id || p.plugin_name, 'default'),
                    score_field: 'score',
                    name_field: 'uname',
                    isAuto: true,
                });
            }
        }
    }

    const active = explicit.concat(autoTopics);
    const ruleById = new Map(active.map((r) => [r.id, r]));
    return { explicit, autoTopics, active, ruleById, disabledIds };
}

export function applyMapMutation(map, ev) {
    if (!ev) return false;
    if (ev.op === 'clear') { map.clear(); return true; }
    if (ev.op === 'delete') {
        for (const k of (Array.isArray(ev.keys) ? ev.keys : [])) map.delete(k);
        return true;
    }
    if (ev.values && typeof ev.values === 'object') {
        for (const [k, v] of Object.entries(ev.values)) map.set(k, v);
        return true;
    }
    return false;
}

export function normalizeSingleTopicRecord(rawItem, payloadRoot, rule, msg) {
    if (!rawItem || typeof rawItem !== 'object') return null;
    const actionRaw = String(rawItem.action || payloadRoot.action || '').trim().toLowerCase();
    const playerObj = rawItem.player && typeof rawItem.player === 'object' ? rawItem.player : rawItem;
    const identity = parseCanonicalIdentity(playerObj, '', rule.name_field);
    const tag = pickFirstText([rawItem.tag, playerObj.tag, payloadRoot.tag, rule.label, rule.plugin]);
    const category = normalizeCategoryId(
        pickFirstText([rawItem.category, playerObj.category, payloadRoot.category, rule.category]),
        'default',
    );
    const scene = normalizeSceneKey(pickFirstText([rawItem.scene, playerObj.scene, payloadRoot.scene]));
    const sessionId = pickFirstText([rawItem.session_id, playerObj.session_id, payloadRoot.session_id]);

    if (actionRaw === 'delete' || actionRaw === 'remove') return { op: 'delete_player', identity };

    const customFieldVal = rule.score_field ? rawItem[rule.score_field] : undefined;
    let numericVal = null;
    let op = 'add_delta';

    if (actionRaw === 'set') {
        op = 'set_player';
        numericVal = pickFirstNumber([customFieldVal, rawItem.score, rawItem.value, rawItem.points, rawItem.delta]);
    } else if (actionRaw === 'sub') {
        const absVal = pickFirstNumber([rawItem.delta, rawItem.sub, customFieldVal, rawItem.points, rawItem.value, rawItem.score]);
        numericVal = absVal === null ? null : -Math.abs(absVal);
    } else if (rawItem.delta !== undefined || rawItem.add !== undefined) {
        numericVal = pickFirstNumber([rawItem.delta, rawItem.add]);
    } else if (actionRaw === 'add' || String(rawItem.mode || '').toLowerCase() === 'add') {
        numericVal = pickFirstNumber([customFieldVal, rawItem.points, rawItem.value, rawItem.score, 1]);
    } else if (rule.score_field && rule.score_field !== 'score' && customFieldVal !== undefined) {
        numericVal = pickFirstNumber([customFieldVal]);
    } else if (rawItem.points !== undefined) {
        numericVal = pickFirstNumber([rawItem.points]);
    } else if (rawItem.score !== undefined || rawItem.value !== undefined) {
        op = 'set_player';
        numericVal = pickFirstNumber([rawItem.score, rawItem.value]);
    }

    if (numericVal === null || !Number.isFinite(numericVal)) return null;
    return {
        op,
        identity,
        value: numericVal,
        tag,
        category,
        scene,
        sessionId,
        eventId: pickFirstText([
            rawItem.event_id !== undefined ? String(rawItem.event_id) : '',
            rawItem.id !== undefined ? String(rawItem.id) : '',
            payloadRoot.event_id !== undefined ? String(payloadRoot.event_id) : '',
            String(msg.ts || Date.now()),
        ]),
        ts: Number(rawItem.timestamp || rawItem.ts || rawItem.updated_at || msg.ts || Date.now()),
    };
}

export function normalizeTopicOps(msg, rule) {
    const payload = msg && msg.payload;
    if (payload === undefined || payload === null) return [];

    if (rule.target === 'round' && typeof payload === 'object' && typeof payload.event === 'string') {
        if (payload.event !== 'solved' || !payload.winner) return [];
        const winnerObj = typeof payload.winner === 'string' ? { uname: payload.winner } : payload.winner;
        const identity = parseCanonicalIdentity(winnerObj, '', rule.name_field);
        const value = pickFirstNumber([
            rule.score_field ? payload[rule.score_field] : undefined,
            rule.score_field && winnerObj ? winnerObj[rule.score_field] : undefined,
            1,
        ]);
        return [{
            op: 'add_delta',
            identity,
            value,
            tag: rule.label || '24点',
            category: normalizeCategoryId(pickFirstText([payload.category, rule.category, 'game-24']), 'game-24'),
            scene: normalizeSceneKey(pickFirstText([payload.scene])),
            sessionId: pickFirstText([payload.session_id]),
            eventId: `round_${payload.round !== undefined ? payload.round : 0}_${msg.ts || Date.now()}`,
            ts: Number(payload.timestamp || msg.ts || Date.now()),
        }];
    }

    if (Array.isArray(payload)) {
        return payload.map((it, i) => {
            const norm = normalizeSingleTopicRecord(it, {}, rule, msg);
            if (norm) norm.eventId += `#${i}`;
            return norm;
        }).filter(Boolean);
    }

    if (typeof payload !== 'object') return [];
    const action = String(payload.action || '').trim().toLowerCase();
    if (action === 'reset' || action === 'clear') return [{ op: 'reset_source' }];
    if (action === 'snapshot' || action === 'replace') {
        return [{
            op: 'snapshot',
            items: payload.items || {},
            label: pickFirstText([payload.label, rule.label, rule.plugin]),
            category: normalizeCategoryId(pickFirstText([payload.category, rule.category]), 'default'),
            scene: normalizeSceneKey(pickFirstText([payload.scene])),
            sessionId: pickFirstText([payload.session_id]),
            ts: Number(payload.timestamp || payload.ts || msg.ts || Date.now()),
        }];
    }
    if (action === 'batch' || (Array.isArray(payload.items) && !action)) {
        return (Array.isArray(payload.items) ? payload.items : []).map((it, j) => {
            const norm = normalizeSingleTopicRecord(it, payload, rule, msg);
            if (norm) norm.eventId += `#${j}`;
            return norm;
        }).filter(Boolean);
    }
    const single = normalizeSingleTopicRecord(payload, payload, rule, msg);
    return single ? [single] : [];
}

export function createScoreboardEngine({
    getConfig,
    getInstalledPlugins,
    getActiveSceneRef,
    onUpdate,
    eventWriteDelayMin = 25,
    eventWriteDelaySpan = 65,
    trackBreakdown = false,
    cleanStaleBaselines = false,
}) {
    let currentStoreMode = '';
    let activeStore = Dambo.storage;
    const selfScoresMap = new Map();
    const topicEventsMap = new Map();
    let kvBaselines = Object.create(null);
    let currentSession = defaultSessionInfo();
    const externalKvMap = new Map();
    const activeTopicSubs = new Map();
    const pendingEventWrites = new Map();
    const pendingKvBaselineCleanups = new Set();
    let offScores = null, offEvents = null, offMeta = null;

    const notify = () => { if (typeof onUpdate === 'function') onUpdate(); };
    const resolveSceneForWrite = (explicitScene) => {
        const s = normalizeSceneKey(explicitScene);
        if (s) return s;
        return typeof getActiveSceneRef === 'function' ? normalizeSceneKey(getActiveSceneRef()) : '';
    };
    const fillMap = (map, obj) => {
        map.clear();
        for (const [k, v] of Object.entries(obj || {})) map.set(k, v);
    };

    function cancelPendingWritesForSource(sourceId) {
        const prefix = sanitizeKvKey(`evt_${sourceId}_`, 'evt');
        for (const [k, tid] of Array.from(pendingEventWrites.entries())) {
            if (k.startsWith(prefix) || (sourceId && k.includes(sourceId))) {
                clearTimeout(tid);
                pendingEventWrites.delete(k);
            }
        }
    }

    function cancelAllPendingWrites() {
        for (const tid of pendingEventWrites.values()) clearTimeout(tid);
        pendingEventWrites.clear();
    }

    function scheduleIdempotentEventWrite(evtKey, record) {
        topicEventsMap.set(evtKey, record);
        if (pendingEventWrites.has(evtKey)) {
            clearTimeout(pendingEventWrites.get(evtKey));
            pendingEventWrites.delete(evtKey);
        }
        const targetStore = activeStore;
        const delayMs = eventWriteDelayMin + Math.floor(Math.random() * eventWriteDelaySpan);
        const tid = setTimeout(() => {
            pendingEventWrites.delete(evtKey);
            if (activeStore !== targetStore) return;
            targetStore.set('topic_events', evtKey, record).catch(() => {});
        }, delayMs);
        pendingEventWrites.set(evtKey, tid);
    }

    function clearSourceData(sourceId) {
        cancelPendingWritesForSource(sourceId);
        const store = activeStore;
        const snapKey = sanitizeKvKey(`snap:${sourceId}`, 'snap');
        for (const [k, val] of Array.from(selfScoresMap.entries())) {
            if (k === snapKey || (val && typeof val === 'object' && val.source_id === sourceId)) {
                selfScoresMap.delete(k);
                store.delete('scores', k).catch(() => {});
            }
        }
        for (const [k, val] of Array.from(topicEventsMap.entries())) {
            if (val && typeof val === 'object' && val.source_id === sourceId) {
                topicEventsMap.delete(k);
                store.delete('topic_events', k).catch(() => {});
            }
        }
        notify();
    }

    function deletePlayerInSource(sourceId, playerKey) {
        const store = activeStore;
        const srcKey = sanitizeKvKey(`src:${sourceId}:${playerKey}`, 'src');
        if (selfScoresMap.has(srcKey)) {
            selfScoresMap.delete(srcKey);
            store.delete('scores', srcKey).catch(() => {});
        }
        for (const [k, val] of Array.from(topicEventsMap.entries())) {
            if (val && val.source_id === sourceId && val.player_key === playerKey) {
                topicEventsMap.delete(k);
                store.delete('topic_events', k).catch(() => {});
            }
        }
    }

    function handleIncomingTopicMessage(msg, rule) {
        if (!rule) return;
        const ops = normalizeTopicOps(msg, rule);
        if (ops.length === 0) return;

        let changed = false;
        for (const op of ops) {
            if (op.op === 'reset_source') { clearSourceData(rule.id); return; }
            if (op.op === 'delete_player') { deletePlayerInSource(rule.id, op.identity.playerKey); changed = true; continue; }
            const recScene = resolveSceneForWrite(op.scene);
            const recSession = op.sessionId || currentSession.id;
            const recTs = Number(op.ts || Date.now());
            if (op.op === 'snapshot') {
                const snapKey = sanitizeKvKey(`snap:${rule.id}`, 'snap');
                const snapVal = {
                    source_id: rule.id,
                    label: op.label || rule.label || rule.plugin,
                    category: op.category || rule.category || 'default',
                    scene: recScene,
                    session_id: recSession,
                    timestamp: recTs,
                    items: op.items,
                    updated_at: recTs,
                };
                selfScoresMap.set(snapKey, snapVal);
                activeStore.set('scores', snapKey, snapVal).catch(() => {});
                changed = true;
                continue;
            }
            if (op.op === 'set_player') {
                const srcKey = sanitizeKvKey(`src:${rule.id}:${op.identity.playerKey}`, 'src');
                const srcVal = {
                    source_id: rule.id,
                    player_key: op.identity.playerKey,
                    uid: op.identity.uid,
                    uname: op.identity.uname,
                    face: op.identity.face,
                    score: op.value,
                    tag: op.tag,
                    category: op.category || rule.category || 'default',
                    scene: recScene,
                    session_id: recSession,
                    timestamp: recTs,
                    updated_at: recTs,
                };
                selfScoresMap.set(srcKey, srcVal);
                activeStore.set('scores', srcKey, srcVal).catch(() => {});
                changed = true;
                continue;
            }
            if (op.op === 'add_delta') {
                const evtKey = sanitizeKvKey(`evt_${rule.id}_${op.eventId}_${op.identity.playerKey}`, 'evt');
                scheduleIdempotentEventWrite(evtKey, {
                    source_id: rule.id,
                    player_key: op.identity.playerKey,
                    uid: op.identity.uid,
                    uname: op.identity.uname,
                    face: op.identity.face,
                    delta: op.value,
                    tag: op.tag,
                    category: op.category || rule.category || 'default',
                    scene: recScene,
                    session_id: recSession,
                    timestamp: recTs,
                    updated_at: recTs,
                });
                changed = true;
            }
        }
        if (changed) notify();
    }

    function syncTopicSubscriptions(topicRules) {
        const desired = new Map(topicRules.map((r) => [`${r.plugin}\0${r.target}`, r]));
        for (const [k, entry] of Array.from(activeTopicSubs.entries())) {
            if (!desired.has(k)) { entry?.off?.(); activeTopicSubs.delete(k); }
        }
        desired.forEach((rule, subKey) => {
            if (activeTopicSubs.has(subKey)) { activeTopicSubs.get(subKey).rule = rule; return; }
            const off = Dambo.topics.subscribe(rule.plugin, rule.target, (msg) => {
                const cur = activeTopicSubs.get(subKey);
                handleIncomingTopicMessage(msg, cur ? cur.rule : rule);
            });
            activeTopicSubs.set(subKey, { off, rule, sourceId: rule.id });
        });
    }

    function syncKvSources(kvRules) {
        const desired = new Map(kvRules.map((r) => [r.id, r]));
        for (const [k, old] of Array.from(externalKvMap.entries())) {
            if (!desired.has(k)) { old?.off?.(); externalKvMap.delete(k); }
        }
        desired.forEach((rule, kvKey) => {
            const existing = externalKvMap.get(kvKey);
            const needsRebind = !existing || existing.spec.mode !== rule.mode || existing.spec.plugin !== rule.plugin || existing.spec.target !== rule.target;
            if (!needsRebind) { existing.spec = rule; return; }
            existing?.off?.();

            const handle = rule.mode === 'persist_kv' ? Dambo.storage.of(rule.plugin) : Dambo.memory.of(rule.plugin);
            const rec = { spec: rule, entries: new Map(), off: null, errorCode: null };
            externalKvMap.set(kvKey, rec);

            const reload = () => handle.list(rule.target).then((obj) => {
                if (externalKvMap.get(kvKey) !== rec) return;
                rec.errorCode = null;
                fillMap(rec.entries, obj);
                notify();
            }).catch((err) => {
                if (externalKvMap.get(kvKey) !== rec) return;
                rec.errorCode = (err && err.code) || 'ERROR';
                rec.entries.clear();
                notify();
            });

            reload();
            rec.off = handle.watch(rule.target, (ev) => {
                if (externalKvMap.get(kvKey) !== rec) return;
                rec.errorCode = null;
                if (!applyMapMutation(rec.entries, ev)) { reload(); return; }
                notify();
            });
        });
    }

    function refreshExternalKvAfterAclChange() {
        externalKvMap.forEach((rec) => {
            if (rec.errorCode !== 'ACL_DENIED') return;
            const r = rec.spec;
            const handle = r.mode === 'persist_kv' ? Dambo.storage.of(r.plugin) : Dambo.memory.of(r.plugin);
            handle.list(r.target).then((obj) => {
                rec.errorCode = null;
                fillMap(rec.entries, obj);
                notify();
            }).catch(() => {});
        });
    }

    async function ensureStoreModeSynced(onAfterLoad) {
        const mode = getConfig().storage_mode === 'memory' ? 'memory' : 'persist';
        if (mode === currentStoreMode) return false;
        cancelAllPendingWrites();
        offScores?.(); offEvents?.(); offMeta?.();
        offScores = offEvents = offMeta = null;

        currentStoreMode = mode;
        activeStore = mode === 'memory' ? Dambo.memory : Dambo.storage;
        const bound = activeStore;

        offScores = bound.watch('scores', (ev) => {
            if (activeStore !== bound) return;
            if (!applyMapMutation(selfScoresMap, ev)) {
                bound.list('scores').then((all) => { if (activeStore === bound) { fillMap(selfScoresMap, all); notify(); } }).catch(() => {});
                return;
            }
            notify();
        });

        offEvents = bound.watch('topic_events', (ev) => {
            if (activeStore !== bound) return;
            if (ev?.op === 'clear') cancelAllPendingWrites();
            else if (Array.isArray(ev?.keys)) {
                for (const k of ev.keys) {
                    if (pendingEventWrites.has(k)) { clearTimeout(pendingEventWrites.get(k)); pendingEventWrites.delete(k); }
                }
            }
            if (!applyMapMutation(topicEventsMap, ev)) {
                bound.list('topic_events').then((all) => { if (activeStore === bound) { fillMap(topicEventsMap, all); notify(); } }).catch(() => {});
                return;
            }
            notify();
        });

        offMeta = bound.watch('meta', (ev) => {
            if (activeStore !== bound) return;
            if (ev?.op === 'clear') {
                kvBaselines = Object.create(null);
                currentSession = defaultSessionInfo();
                notify();
                return;
            }
            if (ev?.op === 'delete' && Array.isArray(ev.keys)) {
                if (ev.keys.includes('kv_baselines')) kvBaselines = Object.create(null);
                if (ev.keys.includes('current_session')) currentSession = defaultSessionInfo();
                notify();
                return;
            }
            if (ev?.values && typeof ev.values === 'object') {
                if (Object.prototype.hasOwnProperty.call(ev.values, 'kv_baselines')) {
                    const nextBase = ev.values.kv_baselines;
                    kvBaselines = nextBase && typeof nextBase === 'object' ? nextBase : Object.create(null);
                }
                if (Object.prototype.hasOwnProperty.call(ev.values, 'current_session')) {
                    const nextSess = ev.values.current_session;
                    if (nextSess && typeof nextSess === 'object' && nextSess.id) {
                        currentSession = { id: String(nextSess.id), started_at: Number(nextSess.started_at || Date.now()) };
                    }
                }
                notify();
                return;
            }
            Promise.all([
                bound.get('meta', 'kv_baselines').catch(() => null),
                bound.get('meta', 'current_session').catch(() => null),
            ]).then(([baseVal, sessVal]) => {
                if (activeStore !== bound) return;
                kvBaselines = baseVal && typeof baseVal === 'object' ? baseVal : Object.create(null);
                if (sessVal && typeof sessVal === 'object' && sessVal.id) {
                    currentSession = { id: String(sessVal.id), started_at: Number(sessVal.started_at || Date.now()) };
                }
                notify();
            }).catch(() => {});
        });

        const [scObj, evObj, baseObj, sessObj] = await Promise.all([
            bound.list('scores').catch(() => ({})),
            bound.list('topic_events').catch(() => ({})),
            bound.get('meta', 'kv_baselines').catch(() => null),
            bound.get('meta', 'current_session').catch(() => null),
        ]);
        if (activeStore !== bound) return false;
        fillMap(selfScoresMap, scObj);
        fillMap(topicEventsMap, evObj);
        kvBaselines = baseObj && typeof baseObj === 'object' ? baseObj : Object.create(null);
        currentSession = sessObj && typeof sessObj === 'object' && sessObj.id
            ? { id: String(sessObj.id), started_at: Number(sessObj.started_at || Date.now()) }
            : defaultSessionInfo();
        if (typeof onAfterLoad === 'function') onAfterLoad();
        return true;
    }

    function syncSources() {
        const catalog = buildSourceCatalog(getConfig(), getInstalledPlugins());
        syncTopicSubscriptions(catalog.active.filter((r) => r.mode === 'topic'));
        syncKvSources(catalog.active.filter((r) => r.mode === 'memory_kv' || r.mode === 'persist_kv'));
        return catalog;
    }

    async function startNewSession() {
        const now = Date.now();
        const next = { id: `session_${now}`, started_at: now };
        await activeStore.set('meta', 'current_session', next);
        currentSession = next;
        notify();
        return next;
    }

    async function recordManualDelta({ identity, delta, category = 'manual', scene = '', tag = '' }) {
        const now = Date.now();
        const cat = normalizeCategoryId(category, 'manual');
        const sc = resolveSceneForWrite(scene);
        const evtKey = sanitizeKvKey(`evt_manual_${now}_${Math.random().toString(36).slice(2, 8)}_${identity.playerKey}`, 'evt');
        const record = {
            source_id: 'manual',
            player_key: identity.playerKey,
            uid: identity.uid || 0,
            uname: identity.uname,
            face: identity.face || '',
            delta: roundClean(Number(delta)),
            tag: tag || '',
            category: cat,
            scene: sc,
            session_id: currentSession.id,
            timestamp: now,
            updated_at: now,
        };
        await activeStore.set('topic_events', evtKey, record);
        topicEventsMap.set(evtKey, record);
        notify();
        return record;
    }

    async function setManualCategoryScore({ identity, targetScore, currentOtherScore = 0, category = 'manual', scene = '', tag = '' }) {
        const now = Date.now();
        const cat = normalizeCategoryId(category, 'manual');
        const sc = resolveSceneForWrite(scene);
        const key = sanitizeKvKey(`cat:${cat}:${identity.playerKey}`, 'cat');
        const nextDirect = roundClean(Number(targetScore) - Number(currentOtherScore || 0));
        const payload = {
            player_key: identity.playerKey,
            uid: identity.uid || 0,
            uname: identity.uname,
            face: identity.face || '',
            score: nextDirect,
            tag: tag || '',
            category: cat,
            scene: sc,
            session_id: currentSession.id,
            timestamp: now,
            updated_at: now,
        };
        await activeStore.set('scores', key, payload);
        selfScoresMap.set(key, payload);
        notify();
        return payload;
    }

    function matchesDimensionFilter(recMeta, filter) {
        const wantCat = filter.category && filter.category !== 'all' ? normalizeCategoryId(filter.category, 'default') : 'all';
        if (wantCat !== 'all' && recMeta.category !== wantCat) return false;

        if (filter.scene && filter.scene !== 'all') {
            const aliases = filter.sceneAliases && filter.sceneAliases.size > 0
                ? filter.sceneAliases
                : new Set([normalizeSceneKey(filter.scene)]);
            if (!recMeta.scene || !aliases.has(recMeta.scene)) return false;
        }

        const period = filter.period || 'all';
        if (period !== 'all') {
            if (period === 'session') {
                const sameSession = recMeta.sessionId && recMeta.sessionId === currentSession.id;
                const afterStart = !recMeta.sessionId && recMeta.timestamp > 0 && recMeta.timestamp >= currentSession.started_at;
                if (!sameSession && !afterStart) return false;
            } else {
                const startMs = filter.periodStartMs || 0;
                if (!recMeta.timestamp || recMeta.timestamp < startMs) return false;
            }
        }
        return true;
    }

    /**
     * 按指定 category / scene / period 精准清空或归档积分，不误伤其他分类或场景。
     */
    async function clearByFilter({ category = 'all', scene = 'all', period = 'all', sceneAliases = [] } = {}) {
        const filter = {
            category,
            scene,
            period,
            sceneAliases: new Set(sceneAliases.map(normalizeSceneKey).filter(Boolean)),
            periodStartMs: getPeriodStartMs(period, Date.now(), currentSession),
        };
        if (scene !== 'all') filter.sceneAliases.add(normalizeSceneKey(scene));

        const delScores = [];
        for (const [k, val] of Array.from(selfScoresMap.entries())) {
            if (!val || typeof val !== 'object') {
                if (category === 'all' && scene === 'all' && period === 'all') delScores.push(k);
                continue;
            }
            const meta = {
                category: normalizeCategoryId(val.category, 'default'),
                scene: normalizeSceneKey(val.scene),
                sessionId: String(val.session_id || '').trim(),
                timestamp: Number(val.timestamp || val.updated_at || 0),
            };
            if (matchesDimensionFilter(meta, filter)) delScores.push(k);
        }

        const delEvents = [];
        for (const [k, ev] of Array.from(topicEventsMap.entries())) {
            if (!ev || typeof ev !== 'object') continue;
            const meta = {
                category: normalizeCategoryId(ev.category, 'default'),
                scene: normalizeSceneKey(ev.scene),
                sessionId: String(ev.session_id || '').trim(),
                timestamp: Number(ev.timestamp || ev.updated_at || 0),
            };
            if (matchesDimensionFilter(meta, filter)) delEvents.push(k);
        }

        for (const k of delScores) {
            selfScoresMap.delete(k);
            await activeStore.delete('scores', k).catch(() => {});
        }
        for (const k of delEvents) {
            topicEventsMap.delete(k);
            await activeStore.delete('topic_events', k).catch(() => {});
        }

        if (period === 'session' && category === 'all' && scene === 'all') {
            await startNewSession();
        } else {
            notify();
        }
        return { deletedScores: delScores.length, deletedEvents: delEvents.length };
    }

    /**
     * 多维度聚合查询接口：支持按 category / scene / period 组合过滤与聚合，
     * 返回合并总分榜及每位玩家的各分类明细得分拆分（categoryTotals）。
     */
    function queryLeaderboard({
        category = 'all',
        scene = 'all',
        sceneAliases = [],
        period = 'all',
        applyFilters = true,
    } = {}) {
        const cfg = getConfig();
        const catalog = buildSourceCatalog(cfg, getInstalledPlugins());
        const nowMs = Date.now();
        const filter = {
            category: category && category !== 'all' ? normalizeCategoryId(category, 'default') : 'all',
            scene: scene && scene !== 'all' ? normalizeSceneKey(scene) : 'all',
            sceneAliases: new Set(sceneAliases.map(normalizeSceneKey).filter(Boolean)),
            period: VALID_PERIOD_IDS.has(period) ? period : 'all',
            periodStartMs: getPeriodStartMs(period, nowMs, currentSession),
        };
        if (filter.scene !== 'all') filter.sceneAliases.add(filter.scene);

        const discoveredCategories = new Set();
        const discoveredScenes = new Set();
        const playersMap = new Map();

        function addContribution(idInfo, weightedScore, tagLabel, recMeta, isDirect = false, directKeyName = '') {
            if (!idInfo || !idInfo.playerKey) return;
            const catId = normalizeCategoryId(recMeta?.category, 'default');
            const scKey = normalizeSceneKey(recMeta?.scene);
            discoveredCategories.add(catId);
            if (scKey) discoveredScenes.add(scKey);

            const normalizedMeta = {
                category: catId,
                scene: scKey,
                sessionId: String(recMeta?.sessionId || '').trim(),
                timestamp: Number(recMeta?.timestamp || 0),
            };
            if (!matchesDimensionFilter(normalizedMeta, filter)) return;

            let row = playersMap.get(idInfo.playerKey);
            if (!row) {
                row = {
                    playerKey: idInfo.playerKey,
                    uid: idInfo.uid,
                    uname: idInfo.uname,
                    face: idInfo.face,
                    score: 0,
                    tags: new Set(),
                    categories: new Set(),
                    categoryTotals: Object.create(null),
                    updatedAt: 0,
                    ...(trackBreakdown ? { directScore: 0, externalScore: 0, directKeys: [], sourceTotals: Object.create(null) } : {}),
                };
                playersMap.set(idInfo.playerKey, row);
            }
            if (idInfo.uid > 0 && row.uid <= 0) row.uid = idInfo.uid;
            if (idInfo.uname && (!row.uname || row.uname.startsWith('UID ') || (!idInfo.uname.startsWith('UID ') && normalizedMeta.timestamp >= row.updatedAt))) {
                row.uname = idInfo.uname;
            }
            if (idInfo.face && (!row.face || normalizedMeta.timestamp >= row.updatedAt)) row.face = idInfo.face;

            row.score = roundClean(row.score + weightedScore);
            row.categories.add(catId);
            row.categoryTotals[catId] = roundClean((row.categoryTotals[catId] || 0) + weightedScore);
            if (tagLabel) row.tags.add(tagLabel);
            if (normalizedMeta.timestamp > row.updatedAt) row.updatedAt = normalizedMeta.timestamp;

            if (trackBreakdown) {
                if (isDirect) {
                    row.directScore = roundClean(row.directScore + weightedScore);
                    if (directKeyName && !row.directKeys.includes(directKeyName)) row.directKeys.push(directKeyName);
                } else {
                    row.externalScore = roundClean(row.externalScore + weightedScore);
                }
                const bucketTag = tagLabel || catId || '其他';
                row.sourceTotals[bucketTag] = roundClean((row.sourceTotals[bucketTag] || 0) + weightedScore);
            }
        }

        // Layer 1: self scores (direct writes, manual set scores, snapshots, external src:* pushes)
        selfScoresMap.forEach((val, key) => {
            if (val === undefined || val === null) return;
            if (key.startsWith('snap:') && typeof val === 'object') {
                const sid = String(val.source_id || key.slice(5)).trim();
                if (catalog.disabledIds.has(sid)) return;
                const rule = catalog.ruleById.get(sid);
                const weight = rule ? rule.weight : 1;
                const label = val.label || rule?.label || sid;
                const baseCat = normalizeCategoryId(val.category || rule?.category, 'default');
                const baseScene = normalizeSceneKey(val.scene);
                const baseSession = String(val.session_id || '').trim();
                const snapUpdated = Number(val.timestamp || val.updated_at || 0);
                const items = val.items;
                if (Array.isArray(items)) {
                    for (const it of items) {
                        if (!it || typeof it !== 'object') continue;
                        const sc = pickFirstNumber([rule ? it[rule.score_field] : undefined, it.score, it.value]);
                        if (sc !== null) {
                            addContribution(
                                parseCanonicalIdentity(it, '', rule?.name_field),
                                sc * weight,
                                it.tag || label,
                                {
                                    category: it.category || baseCat,
                                    scene: it.scene || baseScene,
                                    sessionId: it.session_id || baseSession,
                                    timestamp: Number(it.timestamp || it.updated_at || snapUpdated),
                                },
                            );
                        }
                    }
                } else if (items && typeof items === 'object') {
                    for (const [subK, subV] of Object.entries(items)) {
                        if (typeof subV === 'number') {
                            addContribution(parseCanonicalIdentity({}, subK), subV * weight, label, {
                                category: baseCat, scene: baseScene, sessionId: baseSession, timestamp: snapUpdated,
                            });
                        } else if (subV && typeof subV === 'object') {
                            const sc = pickFirstNumber([rule ? subV[rule.score_field] : undefined, subV.score, subV.value]);
                            if (sc !== null) {
                                addContribution(
                                    parseCanonicalIdentity(subV, subK, rule?.name_field),
                                    sc * weight,
                                    subV.tag || label,
                                    {
                                        category: subV.category || baseCat,
                                        scene: subV.scene || baseScene,
                                        sessionId: subV.session_id || baseSession,
                                        timestamp: Number(subV.timestamp || subV.updated_at || snapUpdated),
                                    },
                                );
                            }
                        }
                    }
                }
                return;
            }
            if (key.startsWith('src:')) {
                let sourceId = '', fallbackPk = '';
                if (typeof val === 'object' && val.source_id) {
                    sourceId = String(val.source_id);
                    fallbackPk = String(val.player_key || '');
                } else {
                    const rest = key.slice(4);
                    const sep = rest.indexOf(':');
                    if (sep > 0) { sourceId = rest.slice(0, sep); fallbackPk = rest.slice(sep + 1); }
                }
                if (sourceId && catalog.disabledIds.has(sourceId)) return;
                const rule = sourceId ? catalog.ruleById.get(sourceId) : null;
                const weight = rule ? rule.weight : 1;
                const rawScore = typeof val === 'number' ? val : pickFirstNumber([rule ? val[rule.score_field] : undefined, val.score, val.value]);
                if (rawScore === null) return;
                const label = (val && val.tag) || (rule && (rule.label || rule.plugin)) || sourceId || '外接';
                addContribution(
                    parseCanonicalIdentity(typeof val === 'object' ? val : {}, fallbackPk, rule?.name_field),
                    rawScore * weight,
                    label,
                    {
                        category: (typeof val === 'object' && val.category) || rule?.category || 'default',
                        scene: typeof val === 'object' ? val.scene : '',
                        sessionId: typeof val === 'object' ? val.session_id : '',
                        timestamp: Number(val?.timestamp || val?.updated_at || 0),
                    },
                );
                return;
            }
            if (typeof val === 'number') {
                addContribution(parseCanonicalIdentity({}, key), val, '手动', { category: 'default', timestamp: 0 }, true, key);
            } else if (typeof val === 'object') {
                const rawScore = pickFirstNumber([val.score, val.value]);
                if (rawScore !== null) {
                    addContribution(
                        parseCanonicalIdentity(val, key),
                        rawScore,
                        val.tag || '',
                        {
                            category: val.category || 'default',
                            scene: val.scene || '',
                            sessionId: val.session_id || '',
                            timestamp: Number(val.timestamp || val.updated_at || 0),
                        },
                        true,
                        key,
                    );
                }
            }
        });

        // Layer 2: topic_events (including manual delta ledger)
        topicEventsMap.forEach((ev) => {
            if (!ev || typeof ev !== 'object') return;
            const sid = String(ev.source_id || '').trim();
            if (sid && sid !== 'manual' && catalog.disabledIds.has(sid)) return;
            const rule = sid ? catalog.ruleById.get(sid) : null;
            const weight = rule ? rule.weight : 1;
            const delta = Number(ev.delta);
            if (!Number.isFinite(delta) || delta === 0) return;
            const isManual = sid === 'manual';
            addContribution(
                parseCanonicalIdentity(ev, ev.player_key || ''),
                delta * weight,
                ev.tag || (rule && (rule.label || rule.plugin)) || (isManual ? '手动' : ''),
                {
                    category: ev.category || rule?.category || (isManual ? 'manual' : 'default'),
                    scene: ev.scene || '',
                    sessionId: ev.session_id || '',
                    timestamp: Number(ev.timestamp || ev.updated_at || 0),
                },
                isManual,
            );
        });

        // Layer 3: external KV with baseline deduction
        let baselineStaleCleaned = false;
        externalKvMap.forEach((rec) => {
            const rule = rec.spec;
            if (!rule || rule.enabled === false) return;
            const weight = Number.isFinite(rule.weight) ? rule.weight : 1;
            const baseBucket = kvBaselines[rule.id];
            rec.entries.forEach((entryVal, k) => {
                let rawScore = null, id = null, updatedAt = 0, recCat = rule.category || 'default', recScene = '', recSess = '';
                if (typeof entryVal === 'number') {
                    rawScore = entryVal;
                    id = parseCanonicalIdentity({}, k);
                } else if (entryVal && typeof entryVal === 'object') {
                    rawScore = pickFirstNumber([entryVal[rule.score_field], entryVal.score, entryVal.value]);
                    if (rawScore === null) return;
                    id = parseCanonicalIdentity(entryVal, k, rule.name_field);
                    updatedAt = Number(entryVal.timestamp || entryVal.updated_at || 0);
                    if (entryVal.category) recCat = entryVal.category;
                    if (entryVal.scene) recScene = entryVal.scene;
                    if (entryVal.session_id) recSess = entryVal.session_id;
                } else return;

                let effectiveRaw = rawScore;
                if (baseBucket?.[k] && Number.isFinite(Number(baseBucket[k].rawScore))) {
                    const base = Number(baseBucket[k].rawScore);
                    if (rawScore >= base) {
                        effectiveRaw = rawScore - base;
                        if (effectiveRaw === 0) return;
                    } else if (cleanStaleBaselines) {
                        delete baseBucket[k];
                        baselineStaleCleaned = true;
                    }
                }
                addContribution(id, effectiveRaw * weight, rule.label || rule.plugin, {
                    category: recCat, scene: recScene, sessionId: recSess, timestamp: updatedAt,
                });
            });
        });

        if (cleanStaleBaselines && baselineStaleCleaned && !pendingKvBaselineCleanups.has(currentStoreMode)) {
            pendingKvBaselineCleanups.add(currentStoreMode);
            const saveStore = activeStore;
            const saveMode = currentStoreMode;
            setTimeout(() => {
                pendingKvBaselineCleanups.delete(saveMode);
                saveStore.set('meta', 'kv_baselines', kvBaselines).catch(() => {});
            }, 300);
        }

        const minScore = Number.isFinite(Number(cfg.min_score)) ? Number(cfg.min_score) : -Infinity;
        const hideZero = Boolean(cfg.hide_zero_scores);
        const list = [];
        playersMap.forEach((row) => {
            if (applyFilters && (row.score < minScore || (hideZero && row.score <= 0))) return;
            list.push(row);
        });

        const sortDir = cfg.sort_order === 'asc' ? 1 : -1;
        const tieBreaker = cfg.tie_breaker || 'recent';
        list.sort((a, b) => {
            if (a.score !== b.score) return (a.score - b.score) * sortDir;
            if (tieBreaker === 'earliest' && a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
            if (tieBreaker === 'recent' && a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
            return a.uname.localeCompare(b.uname, 'zh-Hans-CN');
        });

        const rankMode = applyFilters ? (cfg.rank_mode || 'sequential') : 'sequential';
        let lastScore = null, lastRank = 0, distinctRank = 0;
        list.forEach((item, i) => {
            if (rankMode === 'competition') {
                if (i === 0 || item.score !== lastScore) { lastRank = i + 1; lastScore = item.score; }
                item.rank = lastRank;
            } else if (rankMode === 'dense') {
                if (i === 0 || item.score !== lastScore) { lastRank = ++distinctRank; lastScore = item.score; }
                item.rank = lastRank;
            } else {
                item.rank = i + 1;
            }
        });

        return {
            ranked: list,
            activeSourceCount: catalog.active.length,
            catalog,
            discoveredCategories: Array.from(discoveredCategories),
            discoveredScenes: Array.from(discoveredScenes),
            query: { category: filter.category, scene: filter.scene, period: filter.period },
        };
    }

    function aggregatePlayers(opts = {}) {
        return queryLeaderboard(opts);
    }

    return {
        selfScoresMap,
        topicEventsMap,
        externalKvMap,
        getActiveStore: () => activeStore,
        getKvBaselines: () => kvBaselines,
        setKvBaselines: (next) => { kvBaselines = next; },
        getCurrentSession: () => ({ ...currentSession }),
        startNewSession,
        recordManualDelta,
        setManualCategoryScore,
        clearByFilter,
        cancelAllPendingWrites,
        ensureStoreModeSynced,
        syncSources,
        refreshExternalKvAfterAclChange,
        queryLeaderboard,
        aggregatePlayers,
        buildCatalog: () => buildSourceCatalog(getConfig(), getInstalledPlugins()),
    };
}
