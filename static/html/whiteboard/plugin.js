import {
    DEFAULTS,
    DEFAULT_VIEW,
    STORE_BOARDS_NS,
    TOPIC_OPS,
    applyBoardOp,
    boardKeyForScene,
    computeFitRect,
    computeItemFadeAlpha,
    computeViewRect,
    normalizeConfig,
    normalizeView,
    renderBoard,
    renderBoardBackground,
    sanitizeItems,
} from './shared.js';

const rootEl = document.getElementById('wb-root');
const canvas = document.getElementById('wb-canvas');
const ctx = canvas.getContext('2d');

let cfg = { ...DEFAULTS };
let currentSceneId = -1;
let items = [];
let view = { ...DEFAULT_VIEW };
const liveStrokes = new Map(); // id -> { item, touchedAt }
let fitRect = { x: 0, y: 0, width: 1280, height: 720 };
let viewW = 1280;
let viewH = 720;
let dpr = 1;
let rafId = null;
let loadSeq = 0;
let bgImage = null;
let bgImageSrc = '';

function syncBackgroundImage() {
    const url = cfg.bg_mode === 'image' ? cfg.bg_image_url : '';
    if (url === bgImageSrc) return;
    bgImageSrc = url;
    if (!url) {
        bgImage = null;
        scheduleDraw();
        return;
    }
    const img = new Image();
    img.onload = () => {
        if (bgImageSrc === url) {
            bgImage = img;
            scheduleDraw();
        }
    };
    img.onerror = () => {
        if (bgImageSrc === url) {
            bgImage = null;
            scheduleDraw();
        }
    };
    img.src = url;
}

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

    const viewRect = computeViewRect(fitRect, view);
    renderBoardBackground(ctx, viewRect, cfg, bgImage);

    const activeLive = [];
    for (const entry of liveStrokes.values()) activeLive.push(entry.item);

    const { hasFading } = renderBoard(ctx, items, activeLive, viewRect, {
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
        view = normalizeView(snap?.view);
    } catch (_) {
        if (seq !== loadSeq) return;
        items = [];
        view = { ...DEFAULT_VIEW };
    }
    scheduleDraw();
}

function handleBoardOp(msg) {
    const res = applyBoardOp(items, liveStrokes, msg, { sceneId: currentSceneId });
    if (!res.changed) return;
    items = res.items;
    if (res.view) view = res.view;
    scheduleDraw();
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
        syncBackgroundImage();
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
            if (snap && typeof snap === 'object') {
                liveStrokes.clear();
                if (Array.isArray(snap.items)) items = sanitizeItems(snap.items);
                if (snap.view) view = normalizeView(snap.view);
                scheduleDraw();
            }
        } else if (Array.isArray(ev.keys) && ev.keys.includes(key)) {
            loadSceneBoard(currentSceneId);
        }
    });
} catch (_) {
    // Preview mode or unavailable SSE
}
