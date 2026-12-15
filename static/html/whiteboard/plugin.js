import {
    DEFAULTS,
    MAX_BOARD_ITEMS,
    STORE_BOARDS_NS,
    TOPIC_OPS,
    boardKeyForScene,
    computeFitRect,
    computeItemFadeAlpha,
    normalizeConfig,
    renderBoard,
    sanitizeItem,
    sanitizeItems,
} from './shared.js';

const rootEl = document.getElementById('wb-root');
const canvas = document.getElementById('wb-canvas');
const ctx = canvas.getContext('2d');

let cfg = { ...DEFAULTS };
let currentSceneId = -1;
let items = [];
const liveStrokes = new Map(); // id -> { item, touchedAt }
let fitRect = { x: 0, y: 0, width: 1280, height: 720 };
let viewW = 1280;
let viewH = 720;
let dpr = 1;
let rafId = null;
let loadSeq = 0;

function resizeCanvas() {
    const rect = rootEl.getBoundingClientRect();
    viewW = Math.max(1, Math.round(rect.width || window.innerWidth || 1280));
    viewH = Math.max(1, Math.round(rect.height || window.innerHeight || 720));
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(1, Math.round(viewW * dpr));
    canvas.height = Math.max(1, Math.round(viewH * dpr));
    fitRect = computeFitRect(viewW, viewH, cfg.aspect_ratio);
    scheduleDraw();
}

function pruneStaleLive(nowMs) {
    for (const [id, entry] of liveStrokes.entries()) {
        if (nowMs - entry.touchedAt > 12000) liveStrokes.delete(id);
    }
}

function drawFrame() {
    rafId = null;
    if (!ctx) return;
    const nowMs = Date.now();
    pruneStaleLive(nowMs);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);

    if (cfg.output_bg_opacity > 0.001) {
        ctx.fillStyle = `rgba(10, 14, 24, ${cfg.output_bg_opacity})`;
        ctx.fillRect(fitRect.x, fitRect.y, fitRect.width, fitRect.height);
    }

    const activeLive = [];
    for (const entry of liveStrokes.values()) activeLive.push(entry.item);

    const { hasFading } = renderBoard(ctx, items, activeLive, fitRect, {
        cfg,
        nowMs,
        applyFade: true,
    });
    ctx.restore();

    if (cfg.display_mode === 'fade') {
        const before = items.length;
        items = items.filter((it) => computeItemFadeAlpha(it, cfg, nowMs) > 0);
        if (hasFading || activeLive.length > 0 || items.length !== before) {
            rafId = requestAnimationFrame(drawFrame);
        }
    }
}

function scheduleDraw() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(drawFrame);
}

async function loadSceneBoard(sceneId) {
    const seq = ++loadSeq;
    const key = boardKeyForScene(sceneId);
    liveStrokes.clear();
    try {
        const snap = await Dambo.storage.get(STORE_BOARDS_NS, key);
        if (seq !== loadSeq) return;
        const rawItems = Array.isArray(snap?.items) ? snap.items : [];
        items = sanitizeItems(rawItems);
    } catch (_) {
        if (seq !== loadSeq) return;
        items = [];
    }
    scheduleDraw();
}

function handleBoardOp(msg) {
    const payload = msg && typeof msg === 'object' && msg.payload && typeof msg.payload === 'object' ? msg.payload : msg;
    if (!payload || typeof payload !== 'object') return;
    const evScene = Math.max(0, Math.floor(Number(payload.sceneId) || 0));
    if (currentSceneId >= 0 && evScene !== currentSceneId) return;

    const op = payload.op;
    const nowMs = Date.now();

    if (op === 'stroke-live') {
        const clean = sanitizeItem(payload.item, nowMs);
        if (clean) {
            liveStrokes.set(clean.id, { item: clean, touchedAt: nowMs });
            scheduleDraw();
        }
        return;
    }

    if (op === 'stroke-cancel' && payload.id) {
        liveStrokes.delete(String(payload.id));
        scheduleDraw();
        return;
    }

    if (op === 'item-add') {
        const clean = sanitizeItem(payload.item, nowMs);
        if (!clean) return;
        liveStrokes.delete(clean.id);
        const idx = items.findIndex((it) => it.id === clean.id);
        if (idx >= 0) items[idx] = clean;
        else items.push(clean);
        if (items.length > MAX_BOARD_ITEMS) items = items.slice(items.length - MAX_BOARD_ITEMS);
        scheduleDraw();
        return;
    }

    if (op === 'item-update' && payload.id) {
        const idx = items.findIndex((it) => it.id === payload.id);
        if (idx >= 0) {
            const merged = sanitizeItem({ ...items[idx], ...(payload.patch || {}), updatedAt: nowMs }, nowMs);
            if (merged) items[idx] = merged;
            scheduleDraw();
        }
        return;
    }

    if (op === 'item-remove' && Array.isArray(payload.ids)) {
        const del = new Set(payload.ids.map(String));
        items = items.filter((it) => !del.has(it.id));
        del.forEach((id) => liveStrokes.delete(id));
        scheduleDraw();
        return;
    }

    if (op === 'board-replace') {
        liveStrokes.clear();
        items = sanitizeItems(payload.items || []);
        scheduleDraw();
    }
}

const ro = new ResizeObserver(() => resizeCanvas());
ro.observe(rootEl);
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

Dambo.config.followActive(
    async (nextCfg, meta) => {
        const prevRatio = cfg.aspect_ratio;
        cfg = normalizeConfig(nextCfg);
        let sid = Math.max(0, Math.floor(Number(meta?.sceneId) || 0));
        if (meta?.isStaticLocked && sid === 0 && Dambo.scene?.key) {
            try {
                const pm = await Dambo.plugin.meta();
                sid = Math.max(0, Math.floor(Number(pm?.scene) || 0));
            } catch (_) {}
        }
        if (prevRatio !== cfg.aspect_ratio) {
            fitRect = computeFitRect(viewW, viewH, cfg.aspect_ratio);
        }
        if (sid !== currentSceneId) {
            currentSceneId = sid;
            loadSceneBoard(sid);
        } else {
            scheduleDraw();
        }
    },
    { normalize: normalizeConfig },
);

try {
    Dambo.topics.subscribe('@self', TOPIC_OPS, handleBoardOp);
} catch (_) {
    // Preview mode or unavailable SSE
}

try {
    Dambo.storage.watch(STORE_BOARDS_NS, (ev) => {
        if (currentSceneId < 0 || !ev) return;
        const key = boardKeyForScene(currentSceneId);
        if (ev.op === 'clear' || (ev.op === 'delete' && Array.isArray(ev.keys) && ev.keys.includes(key))) {
            liveStrokes.clear();
            items = [];
            scheduleDraw();
            return;
        }
        if (ev.values && Object.prototype.hasOwnProperty.call(ev.values, key)) {
            const snap = ev.values[key];
            if (snap && Array.isArray(snap.items)) {
                liveStrokes.clear();
                items = sanitizeItems(snap.items);
                scheduleDraw();
            }
        } else if (Array.isArray(ev.keys) && ev.keys.includes(key)) {
            loadSceneBoard(currentSceneId);
        }
    });
} catch (_) {
    // Preview mode or unavailable SSE
}
