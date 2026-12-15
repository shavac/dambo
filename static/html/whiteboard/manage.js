import {
    sceneUrlKey,
    formatSceneName,
    formatSceneLabelWithKey,
    findSceneByRef,
    updateUrlSceneParam,
    renderSceneOptions,
    createToast,
    copyToClipboard,
    createI18n,
    createDirtyTracker,
    createAuthModalController,
    delegateActions,
    runWithAuthRetry,
    renderSchemaFields,
    consumeHashUnlockToken,
} from '/sdk/shared/manage-kit.js';
import {
    BASE_REF_HEIGHT,
    COLOR_PALETTE,
    CONFIG_KEYS,
    DEFAULTS,
    DEFAULT_VIEW,
    I18N,
    MAX_BOARD_ITEMS,
    MAX_SAVE_SLOTS,
    STORE_BOARDS_NS,
    STORE_SAVES_NS,
    TOPIC_OPS,
    applyBoardOp,
    boardKeyForScene,
    computeFitRect,
    computeViewRect,
    exportTransparentPng,
    fromNormPoint,
    hitTestItem,
    normalizeConfig,
    normalizeView,
    renderBoard,
    renderBoardBackground,
    renderThumbnailDataUrl,
    round4,
    sanitizeItem,
    sanitizeItems,
    simplifyPoints,
    toNormPoint,
} from './shared.js';

const U = Dambo.utils;
const { el } = U;
const $ = (id) => document.getElementById(id);

if (U.getQueryParam('embed') === '1') document.body.classList.add('is-embedded');

const clientId = `wb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const showToast = createToast($('toast'));
const dirtyTracker = createDirtyTracker();
dirtyTracker.onChange((d) => $('save-dirty-dot')?.classList.toggle('active', d));

const authModal = createAuthModalController({
    modalEl: $('auth-modal'),
    inputEl: $('auth-token-input'),
    submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'),
    errorEl: $('auth-error-text'),
    onUnlock: (tok) => Dambo.plugin.unlockManage(tok),
});

// State
let liveScenes = [];
let editingSceneId = 0;
let draft = { ...DEFAULTS };
let overridden = new Set();
let dirtyKeys = new Set();
let savingCfg = false;
let formApi = null;

let items = [];
let view = { ...DEFAULT_VIEW };
const undoStack = [];
const redoStack = [];
const MAX_HISTORY = 60;
const remoteLiveStrokes = new Map();
let localLive = null;

let activeTool = 'pen';
let activeColor = DEFAULTS.default_color;
let activeSize = DEFAULTS.default_size;
let penOnly = false;
let gridStyle = 'dots';
let refImage = null;
let refImageUrl = '';
let refOpacity = 0.45;
let bgImage = null;
let bgImageSrc = '';
let clearConfirmTimer = null;
let importMode = 'replace';
let currentQrUrl = '';

// Drawing, Resize & Text interaction state
let activePointerId = null;
let lastLiveSendAt = 0;
let erasedIdsInDrag = new Set();
let draggingText = null; // { id, offsetNx, offsetNy, moved, origX, origY }
let editingTextTarget = null; // { id|null, nx, ny }
let resizingHandle = null; // { corner, startDist, startScale, cx, cy }
const touchPointers = new Map(); // pointerId -> { x, y }
let pinchSession = null; // { startDist, startScale, startMidX, startMidY, startOffX, startOffY }
let persistTimer = null;

// Canvas metrics
const stageEl = $('wb-stage');
const canvas = $('wb-canvas');
const ctx = canvas.getContext('2d');
let viewW = 960;
let viewH = 540;
let dpr = 1;
let fitRect = { x: 0, y: 0, width: 960, height: 540 };
let rafId = null;

const i18n = createI18n({
    dict: I18N,
    storageKey: 'dambo_admin_locale',
    selectEl: $('locale-select'),
    onChange: () => {
        document.documentElement.lang = i18n.getLocale();
        document.title = t('page_title');
        renderSceneSelect();
        mountSettingsFields();
        updateStageHint();
        updateClearButtonLabel(false);
    },
});
const t = i18n.t;

function getEditingSceneObj() {
    return liveScenes.find((s) => Number(s.id) === Number(editingSceneId)) || null;
}

function getEditingSceneLabel() {
    const sc = getEditingSceneObj();
    return sc ? formatSceneName(sc) : 'Default (0)';
}

function activeOverrides() {
    return new Set([...overridden, ...dirtyKeys]);
}

function cloneItems(list) {
    return JSON.parse(JSON.stringify(list || []));
}

function pushUndoSnapshot() {
    undoStack.push(cloneItems(items));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
    updateHistoryButtons();
}

function updateHistoryButtons() {
    $('btn-undo').disabled = undoStack.length === 0;
    $('btn-redo').disabled = redoStack.length === 0;
    $('item-count-pill').textContent = t('items_count', { n: items.length });
}

let authPrompted = false;
function handleWriteError(err) {
    if (err && (err.status === 401 || err.status === 403) && !authPrompted) {
        authPrompted = true;
        authModal.open(err.message || '').finally(() => { authPrompted = false; });
    }
}

function publishOp(payload) {
    Dambo.topics.publish(TOPIC_OPS, {
        ...payload,
        sceneId: editingSceneId,
        clientId,
    }).catch(handleWriteError);
}

function getViewRect() {
    return computeViewRect(fitRect, view);
}

function updateZoomReadout() {
    const wEl = $('view-w-input');
    const hEl = $('view-h-input');
    if (wEl && document.activeElement !== wEl) wEl.value = String(Math.round(view.scaleX * 100));
    if (hEl && document.activeElement !== hEl) hEl.value = String(Math.round(view.scaleY * 100));
}

function applyViewChange(next, { immediatePersist = false } = {}) {
    view = normalizeView(next);
    updateZoomReadout();
    const now = Date.now();
    if (immediatePersist || now - lastLiveSendAt >= 33) {
        lastLiveSendAt = now;
        publishOp({ op: 'view-update', view });
    }
    schedulePersistBoard(immediatePersist);
    scheduleDraw();
}

function schedulePersistBoard(immediate = false) {
    clearTimeout(persistTimer);
    const sid = editingSceneId;
    const snap = { version: 1, updatedAt: Date.now(), view: { ...view }, items: cloneItems(items) };
    const run = () => {
        persistTimer = null;
        Dambo.storage.set(STORE_BOARDS_NS, boardKeyForScene(sid), snap).catch(handleWriteError);
    };
    if (immediate) run();
    else persistTimer = setTimeout(run, 400);
}

// Rendering
function resizeCanvas() {
    const rect = stageEl.getBoundingClientRect();
    viewW = Math.max(1, Math.round(rect.width || 640));
    viewH = Math.max(1, Math.round(rect.height || 360));
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(1, Math.round(viewW * dpr));
    canvas.height = Math.max(1, Math.round(viewH * dpr));
    fitRect = computeFitRect(viewW, viewH, draft.aspect_ratio);
    scheduleDraw();
}

function drawControlBackdrop() {
    const { x, y, width, height } = fitRect;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();

    if (gridStyle === 'dots') {
        ctx.fillStyle = '#0d1526';
        ctx.fillRect(x, y, width, height);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
        const step = Math.max(18, Math.round(height / 24));
        for (let gx = x + step / 2; gx < x + width; gx += step) {
            for (let gy = y + step / 2; gy < y + height; gy += step) {
                ctx.fillRect(gx - 0.8, gy - 0.8, 1.6, 1.6);
            }
        }
    } else if (gridStyle === 'lines') {
        ctx.fillStyle = '#182235';
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1;
        const step = Math.max(24, Math.round(height / 18));
        ctx.beginPath();
        for (let gx = x + step; gx < x + width; gx += step) {
            ctx.moveTo(gx, y);
            ctx.lineTo(gx, y + height);
        }
        for (let gy = y + step; gy < y + height; gy += step) {
            ctx.moveTo(x, gy);
            ctx.lineTo(x + width, gy);
        }
        ctx.stroke();
    } else if (gridStyle === 'checker') {
        const cell = 16;
        for (let cy = y; cy < y + height; cy += cell) {
            for (let cx = x; cx < x + width; cx += cell) {
                const odd = ((Math.floor((cx - x) / cell) + Math.floor((cy - y) / cell)) & 1) === 1;
                ctx.fillStyle = odd ? '#162033' : '#0f172a';
                ctx.fillRect(cx, cy, cell, cell);
            }
        }
    } else {
        ctx.fillStyle = 'rgba(10, 14, 24, 0.35)';
        ctx.fillRect(x, y, width, height);
    }

    // Local-only reference image underlay
    if (refImage && refImage.complete && refImage.naturalWidth > 0) {
        const ir = refImage.naturalWidth / refImage.naturalHeight;
        let dw = width, dh = width / ir;
        if (dh > height) { dh = height; dw = height * ir; }
        const dx = x + (width - dw) / 2;
        const dy = y + (height - dh) / 2;
        ctx.globalAlpha = refOpacity;
        ctx.drawImage(refImage, dx, dy, dw, dh);
        ctx.globalAlpha = 1;
    }
    ctx.restore();

    // Synced output background (transparent / color / uploaded image)
    const vr = getViewRect();
    renderBoardBackground(ctx, vr, draft, bgImage);

    // Outer 16:9 safe frame reference (control-side only)
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    ctx.restore();
}

function drawResizeOverlay(vr) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.68)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(vr.x + 0.75, vr.y + 0.75, vr.width - 1.5, vr.height - 1.5);
    ctx.setLineDash([]);
    const mx = vr.x + vr.width / 2;
    const my = vr.y + vr.height / 2;
    const corners = [
        [vr.x, vr.y],
        [vr.x + vr.width, vr.y],
        [vr.x, vr.y + vr.height],
        [vr.x + vr.width, vr.y + vr.height],
    ];
    for (const [cx, cy] of corners) {
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    }
    const edges = [
        [mx, vr.y, 16, 5],
        [mx, vr.y + vr.height, 16, 5],
        [vr.x, my, 5, 16],
        [vr.x + vr.width, my, 5, 16],
    ];
    for (const [ex, ey, ew, eh] of edges) {
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.8;
        ctx.fillRect(ex - ew / 2, ey - eh / 2, ew, eh);
        ctx.strokeRect(ex - ew / 2, ey - eh / 2, ew, eh);
    }
    ctx.restore();
}

function hitTestResizeHandle(clientX, clientY, rect) {
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const vr = getViewRect();
    const mx = vr.x + vr.width / 2;
    const my = vr.y + vr.height / 2;
    const handles = [
        { id: 'nw', x: vr.x, y: vr.y, cursor: 'nwse-resize' },
        { id: 'ne', x: vr.x + vr.width, y: vr.y, cursor: 'nesw-resize' },
        { id: 'sw', x: vr.x, y: vr.y + vr.height, cursor: 'nesw-resize' },
        { id: 'se', x: vr.x + vr.width, y: vr.y + vr.height, cursor: 'nwse-resize' },
        { id: 'n', x: mx, y: vr.y, cursor: 'ns-resize' },
        { id: 's', x: mx, y: vr.y + vr.height, cursor: 'ns-resize' },
        { id: 'w', x: vr.x, y: my, cursor: 'ew-resize' },
        { id: 'e', x: vr.x + vr.width, y: my, cursor: 'ew-resize' },
    ];
    for (const h of handles) {
        if (Math.hypot(lx - h.x, ly - h.y) <= 20) return h;
    }
    return null;
}

function drawFrame() {
    rafId = null;
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);

    drawControlBackdrop();

    const vr = getViewRect();
    const liveList = [];
    for (const entry of remoteLiveStrokes.values()) liveList.push(entry.item);
    if (localLive) liveList.push(localLive);

    const { hasFading } = renderBoard(ctx, items, liveList, vr, {
        cfg: draft,
        nowMs: Date.now(),
        applyFade: draft.display_mode === 'fade',
        selectedId: draggingText?.id || editingTextTarget?.id || null,
    });
    drawResizeOverlay(vr);
    ctx.restore();

    if (draft.display_mode === 'fade' && hasFading) {
        rafId = requestAnimationFrame(drawFrame);
    }
}

function scheduleDraw() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(drawFrame);
}

// Color swatches & tool dock
function renderColorSwatches() {
    const host = $('color-swatches');
    host.replaceChildren(
        ...COLOR_PALETTE.map((hex) =>
            el('button', {
                type: 'button',
                className: `wb-swatch${activeColor === hex ? ' active' : ''}`,
                style: { backgroundColor: hex },
                dataset: { action: 'set-color', color: hex },
                attrs: { 'aria-label': hex },
            }),
        ),
    );
    $('custom-color-input').value = activeColor;
    const dotSize = Math.max(6, Math.min(20, activeSize));
    Object.assign($('size-dot').style, { width: `${dotSize}px`, height: `${dotSize}px`, backgroundColor: activeColor });
}

function setTool(tool) {
    activeTool = tool;
    document.querySelectorAll('[data-action="set-tool"]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    stageEl.classList.toggle('tool-text', tool === 'text');
    stageEl.classList.toggle('tool-eraser', tool === 'eraser');
    updateStageHint();
}

function updateStageHint() {
    $('stage-hint').textContent = activeTool === 'text' ? t('text_hint') : t('zoom_hint');
}

function setColor(hex) {
    activeColor = U.normalizeHexColor(hex, '#ffffff');
    renderColorSwatches();
}

function setSize(val) {
    activeSize = Math.round(U.clamp(val, 2, 24, 6));
    $('size-slider').value = String(activeSize);
    $('size-val').textContent = String(activeSize);
    const dotSize = Math.max(6, Math.min(20, activeSize));
    Object.assign($('size-dot').style, { width: `${dotSize}px`, height: `${dotSize}px` });
}

function updateClearButtonLabel(confirming) {
    const btn = $('btn-clear');
    btn.classList.toggle('confirming', confirming);
    btn.textContent = confirming ? t('clear_confirm') : t('clear');
}

// Inline Text Editor
function openTextEditor(nx, ny, existingItem = null) {
    editingTextTarget = { id: existingItem ? existingItem.id : null, nx, ny };
    const [px, py] = fromNormPoint(nx, ny, getViewRect());
    const ed = $('wb-text-editor');
    const inp = $('wb-text-input');
    inp.value = existingItem ? existingItem.text : '';
    ed.classList.remove('hidden');
    const left = Math.max(8, Math.min(viewW - 220, px));
    const top = Math.max(8, Math.min(viewH - 100, py));
    ed.style.left = `${left}px`;
    ed.style.top = `${top}px`;
    setTimeout(() => inp.focus(), 10);
    scheduleDraw();
}

function closeTextEditor(commit) {
    const ed = $('wb-text-editor');
    if (ed.classList.contains('hidden')) return;
    const target = editingTextTarget;
    const text = $('wb-text-input').value.trim();
    editingTextTarget = null;
    ed.classList.add('hidden');
    $('wb-text-input').value = '';

    if (commit && target) {
        const now = Date.now();
        if (target.id) {
            const idx = items.findIndex((it) => it.id === target.id);
            if (idx >= 0) {
                pushUndoSnapshot();
                if (!text) {
                    const removedId = items[idx].id;
                    items.splice(idx, 1);
                    publishOp({ op: 'item-remove', ids: [removedId] });
                } else {
                    items[idx] = { ...items[idx], text, color: activeColor, updatedAt: now };
                    publishOp({ op: 'item-update', id: target.id, patch: { text, color: activeColor, updatedAt: now } });
                }
                schedulePersistBoard();
                updateHistoryButtons();
            }
        } else if (text) {
            pushUndoSnapshot();
            const item = sanitizeItem({
                id: `txt_${now}_${Math.random().toString(36).slice(2, 6)}`,
                kind: 'text',
                color: activeColor,
                fontSize: round4(Math.max(0.024, (activeSize * 5.2) / BASE_REF_HEIGHT)),
                x: target.nx,
                y: target.ny,
                text,
                createdAt: now,
                updatedAt: now,
            }, now);
            if (item) {
                items.push(item);
                if (items.length > MAX_BOARD_ITEMS) items = items.slice(items.length - MAX_BOARD_ITEMS);
                publishOp({ op: 'item-add', item });
                schedulePersistBoard();
                updateHistoryButtons();
            }
        }
    }
    scheduleDraw();
}

// Pointer Events (Desktop Mouse + Mobile Touch + Stylus Pressure + Resize/Pinch)
function eraseAt(nx, ny) {
    const hit = hitTestItem(items, nx, ny, getViewRect(), ctx, { tolerancePx: Math.max(14, activeSize * 2) });
    if (!hit) return;
    if (erasedIdsInDrag.size === 0) pushUndoSnapshot();
    erasedIdsInDrag.add(hit.id);
    items = items.filter((it) => it.id !== hit.id);
    publishOp({ op: 'item-remove', ids: [hit.id] });
    schedulePersistBoard();
    updateHistoryButtons();
    scheduleDraw();
}

canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const rect = canvas.getBoundingClientRect();

    // Track touch pointers for two-finger pinch-to-zoom & pan
    if (e.pointerType === 'touch') {
        touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touchPointers.size === 2) {
            e.preventDefault();
            if (localLive) {
                publishOp({ op: 'stroke-cancel', id: localLive.id });
                localLive = null;
            }
            activePointerId = null;
            resizingHandle = null;
            draggingText = null;
            const [p1, p2] = Array.from(touchPointers.values());
            pinchSession = {
                startDist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
                startScaleX: view.scaleX,
                startScaleY: view.scaleY,
                startMidX: (p1.x + p2.x) / 2,
                startMidY: (p1.y + p2.y) / 2,
                startOffX: view.offsetX,
                startOffY: view.offsetY,
            };
            scheduleDraw();
            return;
        }
    }

    // Edge & corner resize handles work with mouse, touch, AND stylus!
    const handle = hitTestResizeHandle(e.clientX, e.clientY, rect);
    if (handle) {
        e.preventDefault();
        activePointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        const vr = getViewRect();
        resizingHandle = {
            kind: handle.id,
            cx: vr.x + vr.width / 2,
            cy: vr.y + vr.height / 2,
            startScaleX: view.scaleX,
            startScaleY: view.scaleY,
        };
        return;
    }

    if (penOnly && e.pointerType === 'touch') return;
    if (activePointerId !== null || pinchSession) return;

    if (!$('wb-text-editor').classList.contains('hidden')) {
        closeTextEditor(true);
    }

    e.preventDefault();
    activePointerId = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}

    const vr = getViewRect();
    const isPen = e.pointerType === 'pen';
    const pressure = isPen && e.pressure > 0 ? e.pressure : 0.5;
    const pt = toNormPoint(e.clientX, e.clientY, rect, vr, pressure);

    if (activeTool === 'eraser') {
        erasedIdsInDrag = new Set();
        eraseAt(pt[0], pt[1]);
        return;
    }

    if (activeTool === 'text') {
        const hitText = hitTestItem(items, pt[0], pt[1], vr, ctx, { kind: 'text' });
        if (hitText) {
            draggingText = {
                id: hitText.id,
                offsetNx: pt[0] - hitText.x,
                offsetNy: pt[1] - hitText.y,
                moved: false,
                origX: hitText.x,
                origY: hitText.y,
            };
        } else {
            activePointerId = null;
            openTextEditor(U.clamp(pt[0], 0.01, 0.92, 0.1), U.clamp(pt[1], 0.01, 0.92, 0.1));
        }
        return;
    }

    const now = Date.now();
    const id = `it_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const normWidth = round4(activeSize / BASE_REF_HEIGHT);

    if (activeTool === 'pen' || activeTool === 'highlighter') {
        localLive = {
            id,
            kind: activeTool,
            color: activeColor,
            width: normWidth,
            simulatePressure: !isPen,
            points: [pt],
            createdAt: now,
            updatedAt: now,
        };
    } else {
        localLive = {
            id,
            kind: activeTool,
            color: activeColor,
            width: normWidth,
            x1: pt[0],
            y1: pt[1],
            x2: pt[0],
            y2: pt[1],
            createdAt: now,
            updatedAt: now,
        };
    }
    lastLiveSendAt = 0;
    scheduleDraw();
});

canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();

    if (e.pointerType === 'touch' && touchPointers.has(e.pointerId)) {
        touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinchSession && touchPointers.size === 2) {
            e.preventDefault();
            const [p1, p2] = Array.from(touchPointers.values());
            const curDist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
            const midX = (p1.x + p2.x) / 2;
            const midY = (p1.y + p2.y) / 2;
            const ratio = curDist / pinchSession.startDist;
            applyViewChange({
                scaleX: pinchSession.startScaleX * ratio,
                scaleY: pinchSession.startScaleY * ratio,
                offsetX: pinchSession.startOffX + (midX - pinchSession.startMidX) / fitRect.width,
                offsetY: pinchSession.startOffY + (midY - pinchSession.startMidY) / fitRect.height,
            });
            return;
        }
    }

    if (activePointerId === null && e.pointerType === 'mouse') {
        const h = hitTestResizeHandle(e.clientX, e.clientY, rect);
        canvas.style.cursor = h ? h.cursor : '';
        return;
    }

    if (e.pointerId !== activePointerId) return;
    e.preventDefault();

    if (resizingHandle) {
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        const k = resizingHandle.kind;
        let nextSX = view.scaleX;
        let nextSY = view.scaleY;
        const halfW = Math.max(12, Math.abs(lx - resizingHandle.cx));
        const halfH = Math.max(12, Math.abs(ly - resizingHandle.cy));
        if (k === 'w' || k === 'e') {
            nextSX = (halfW * 2) / fitRect.width;
        } else if (k === 'n' || k === 's') {
            nextSY = (halfH * 2) / fitRect.height;
        } else {
            nextSX = (halfW * 2) / fitRect.width;
            nextSY = (halfH * 2) / fitRect.height;
            if (e.shiftKey) {
                const factor = Math.max(nextSX / resizingHandle.startScaleX, nextSY / resizingHandle.startScaleY);
                nextSX = resizingHandle.startScaleX * factor;
                nextSY = resizingHandle.startScaleY * factor;
            }
        }
        applyViewChange({ ...view, scaleX: nextSX, scaleY: nextSY });
        return;
    }

    const isPen = e.pointerType === 'pen';
    const pressure = isPen && e.pressure > 0 ? e.pressure : 0.5;
    const pt = toNormPoint(e.clientX, e.clientY, rect, getViewRect(), pressure);

    if (activeTool === 'eraser') {
        eraseAt(pt[0], pt[1]);
        return;
    }

    if (draggingText) {
        const idx = items.findIndex((it) => it.id === draggingText.id);
        if (idx >= 0) {
            const nx = round4(U.clamp(pt[0] - draggingText.offsetNx, 0, 0.96, draggingText.origX));
            const ny = round4(U.clamp(pt[1] - draggingText.offsetNy, 0, 0.96, draggingText.origY));
            if (!draggingText.moved && (Math.abs(nx - draggingText.origX) > 0.004 || Math.abs(ny - draggingText.origY) > 0.004)) {
                pushUndoSnapshot();
                draggingText.moved = true;
            }
            if (draggingText.moved) {
                items[idx] = { ...items[idx], x: nx, y: ny, updatedAt: Date.now() };
                const now = Date.now();
                if (now - lastLiveSendAt >= 33) {
                    lastLiveSendAt = now;
                    publishOp({ op: 'item-update', id: draggingText.id, patch: { x: nx, y: ny, updatedAt: now } });
                }
                scheduleDraw();
            }
        }
        return;
    }

    if (!localLive) return;
    if (localLive.kind === 'pen' || localLive.kind === 'highlighter') {
        const last = localLive.points[localLive.points.length - 1];
        if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= 0.0012) {
            localLive.points.push(pt);
        }
    } else {
        localLive.x2 = pt[0];
        localLive.y2 = pt[1];
    }

    const now = Date.now();
    if (now - lastLiveSendAt >= 33) {
        lastLiveSendAt = now;
        publishOp({ op: 'stroke-live', item: localLive });
    }
    scheduleDraw();
});

function finishPointer(e, canceled = false) {
    if (e.pointerType === 'touch') {
        touchPointers.delete(e.pointerId);
        if (pinchSession && touchPointers.size < 2) {
            pinchSession = null;
            applyViewChange(view, { immediatePersist: true });
            return;
        }
    }
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}

    if (resizingHandle) {
        resizingHandle = null;
        applyViewChange(view, { immediatePersist: true });
        return;
    }

    if (activeTool === 'eraser') {
        erasedIdsInDrag.clear();
        return;
    }

    if (draggingText) {
        const dt = draggingText;
        draggingText = null;
        const cur = items.find((it) => it.id === dt.id);
        if (dt.moved && cur) {
            publishOp({ op: 'item-update', id: cur.id, patch: { x: cur.x, y: cur.y, updatedAt: cur.updatedAt } });
            schedulePersistBoard();
        } else if (!canceled && cur) {
            openTextEditor(cur.x, cur.y, cur);
        }
        scheduleDraw();
        return;
    }

    if (!localLive) return;
    const finished = localLive;
    localLive = null;

    if (canceled) {
        publishOp({ op: 'stroke-cancel', id: finished.id });
        scheduleDraw();
        return;
    }

    if (finished.kind === 'pen' || finished.kind === 'highlighter') {
        finished.points = simplifyPoints(finished.points, 0.0007);
    } else if (Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) < 0.004) {
        publishOp({ op: 'stroke-cancel', id: finished.id });
        scheduleDraw();
        return;
    }

    const now = Date.now();
    finished.updatedAt = now;
    const clean = sanitizeItem(finished, now);
    if (clean) {
        pushUndoSnapshot();
        items.push(clean);
        if (items.length > MAX_BOARD_ITEMS) items = items.slice(items.length - MAX_BOARD_ITEMS);
        publishOp({ op: 'item-add', item: clean });
        schedulePersistBoard();
        updateHistoryButtons();
    }
    scheduleDraw();
}

canvas.addEventListener('pointerup', (e) => finishPointer(e, false));
canvas.addEventListener('pointercancel', (e) => finishPointer(e, true));
canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
    applyViewChange({ ...view, scaleX: view.scaleX * factor, scaleY: view.scaleY * factor });
}, { passive: false });

$('view-w-input').addEventListener('change', (e) => {
    const v = Number(e.target.value);
    if (Number.isFinite(v)) applyViewChange({ ...view, scaleX: v / 100 }, { immediatePersist: true });
});
$('view-h-input').addEventListener('change', (e) => {
    const v = Number(e.target.value);
    if (Number.isFinite(v)) applyViewChange({ ...view, scaleY: v / 100 }, { immediatePersist: true });
});

// Undo / Redo / Clear
function doUndo() {
    if (!undoStack.length) return;
    redoStack.push(cloneItems(items));
    items = undoStack.pop();
    publishOp({ op: 'board-replace', items });
    schedulePersistBoard(true);
    updateHistoryButtons();
    scheduleDraw();
}

function doRedo() {
    if (!redoStack.length) return;
    undoStack.push(cloneItems(items));
    items = redoStack.pop();
    publishOp({ op: 'board-replace', items });
    schedulePersistBoard(true);
    updateHistoryButtons();
    scheduleDraw();
}

function handleClearBoard() {
    const btn = $('btn-clear');
    if (!btn.classList.contains('confirming')) {
        updateClearButtonLabel(true);
        clearTimeout(clearConfirmTimer);
        clearConfirmTimer = setTimeout(() => updateClearButtonLabel(false), 3200);
        return;
    }
    clearTimeout(clearConfirmTimer);
    updateClearButtonLabel(false);
    if (!items.length) return;
    pushUndoSnapshot();
    items = [];
    publishOp({ op: 'board-replace', items: [] });
    schedulePersistBoard(true);
    updateHistoryButtons();
    scheduleDraw();
    showToast(t('toast_cleared'), 'ok');
}

// Saves & Import / Export
async function listSaveSlots() {
    try {
        const res = await Dambo.storage.list(STORE_SAVES_NS);
        const rows = Array.isArray(res?.entries)
            ? res.entries.map((e) => ({ key: e.key, ...(e.value && typeof e.value === 'object' ? e.value : {}) }))
            : (res && typeof res === 'object'
                ? Object.entries(res).map(([key, value]) => ({ key, ...(value && typeof value === 'object' ? value : {}) }))
                : []);
        return rows
            .filter((s) => s.key && Array.isArray(s.items))
            .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
    } catch (_) {
        return [];
    }
}

async function renderSavesModal() {
    const listEl = $('saves-list');
    const slots = await listSaveSlots();
    if (!slots.length) {
        listEl.replaceChildren(el('div', { className: 'hint', text: t('saves_empty') }));
        return;
    }
    listEl.replaceChildren(
        ...slots.map((slot) => {
            const dt = slot.updatedAt ? new Date(slot.updatedAt).toLocaleString() : '';
            return el(
                'div',
                'wb-save-item',
                slot.thumb
                    ? el('img', { className: 'wb-save-thumb', src: slot.thumb, alt: slot.name || '' })
                    : el('div', 'wb-save-thumb'),
                el(
                    'div',
                    'wb-save-meta',
                    el('div', { className: 'wb-save-name', text: slot.name || slot.key }),
                    el(
                        'div',
                        'wb-save-sub',
                        el('span', { className: 'badge', text: slot.sceneName || 'General' }),
                        el('span', null, t('items_count', { n: slot.items.length })),
                        el('span', null, dt),
                    ),
                ),
                el(
                    'div',
                    'wb-save-actions',
                    el('button', { type: 'button', className: 'tb-btn tb-btn-sm tb-btn-primary', text: t('btn_load_replace'), dataset: { action: 'slot-load', key: slot.key, mode: 'replace' } }),
                    el('button', { type: 'button', className: 'tb-btn tb-btn-sm', text: t('btn_load_append'), dataset: { action: 'slot-load', key: slot.key, mode: 'append' } }),
                    el('button', { type: 'button', className: 'tb-btn tb-btn-sm', text: t('btn_overwrite'), dataset: { action: 'slot-overwrite', key: slot.key } }),
                    el('button', { type: 'button', className: 'tb-btn tb-btn-sm tb-btn-danger', text: t('btn_delete'), dataset: { action: 'slot-delete', key: slot.key } }),
                ),
            );
        }),
    );
}

async function saveCurrentToSlot(rawName, existingKey = null) {
    const name = String(rawName || '').trim().slice(0, 48);
    if (!name) {
        showToast(t('toast_slot_name_req'), 'warn');
        return;
    }
    const existing = await listSaveSlots();
    if (!existingKey && existing.length >= MAX_SAVE_SLOTS) {
        showToast(t('toast_slot_limit'), 'warn');
        return;
    }
    const key = existingKey || U.sanitizeKvKey(`slot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
    const payload = {
        id: key,
        name,
        sceneName: getEditingSceneLabel(),
        aspectRatio: draft.aspect_ratio,
        updatedAt: Date.now(),
        items: cloneItems(items),
        thumb: renderThumbnailDataUrl(items, draft.aspect_ratio, draft),
    };
    await Dambo.storage.set(STORE_SAVES_NS, key, payload);
    $('save-slot-name').value = '';
    showToast(t('toast_slot_saved', { name }), 'ok');
    await renderSavesModal();
}

function applyLoadedItems(rawItems, mode, label) {
    const loaded = sanitizeItems(rawItems, { refreshTimestamp: true, reId: mode === 'append' });
    pushUndoSnapshot();
    if (mode === 'append') {
        items = items.concat(loaded);
        if (items.length > MAX_BOARD_ITEMS) items = items.slice(items.length - MAX_BOARD_ITEMS);
    } else {
        items = loaded;
    }
    publishOp({ op: 'board-replace', items });
    schedulePersistBoard(true);
    updateHistoryButtons();
    scheduleDraw();
    showToast(t(mode === 'append' ? 'toast_slot_appended' : 'toast_slot_loaded', { name: label }), 'ok');
}

function downloadBlob(url, filename) {
    const a = el('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
}

function exportBoardJson() {
    const payload = {
        format: 'dambo-whiteboard',
        version: 1,
        exportedAt: new Date().toISOString(),
        scene: getEditingSceneLabel(),
        aspectRatio: draft.aspect_ratio,
        items: cloneItems(items),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    downloadBlob(url, `whiteboard-${Date.now()}.json`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t('toast_exported_json'), 'ok');
}

function exportBoardPng() {
    const dataUrl = exportTransparentPng(items, draft.aspect_ratio, draft);
    if (!dataUrl) return;
    downloadBlob(dataUrl, `whiteboard-${Date.now()}.png`);
    showToast(t('toast_exported_png'), 'ok');
}

// LAN QR Modal
function buildQrSvg(qr) {
    const NS = 'http://www.w3.org/2000/svg';
    const size = qr.size;
    const quiet = 2;
    const total = size + quiet * 2;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', String(total));
    bg.setAttribute('height', String(total));
    bg.setAttribute('fill', '#ffffff');
    svg.appendChild(bg);
    const parts = [];
    for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
            if (qr.matrix[r * size + c]) {
                parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
            }
        }
    }
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', parts.join(''));
    path.setAttribute('fill', '#0f172a');
    svg.appendChild(path);
    return svg;
}

async function openQrModal() {
    $('qr-modal').classList.add('open');
    const host = $('qr-svg-host');
    const urlEl = $('qr-url-text');
    host.replaceChildren(el('span', { className: 'hint', text: '...' }));
    urlEl.textContent = '';
    currentQrUrl = '';

    const sc = getEditingSceneObj();
    const path = sc ? `/whiteboard/m?scene=${encodeURIComponent(sceneUrlKey(sc))}` : '/whiteboard/m';
    try {
        const res = await fetch(`/api/v1/system/lan-urls?path=${encodeURIComponent(path)}`, { credentials: 'same-origin' });
        const data = await res.json();
        const urls = Array.isArray(data?.urls) ? data.urls : [];
        const target = urls[0]?.url || '';
        if (!target) {
            host.replaceChildren(el('span', { className: 'hint', text: t('qr_empty') }));
            return;
        }
        currentQrUrl = target;
        urlEl.textContent = target;
        const qr = await U.encodeQr(target, 'M');
        if (qr?.matrix && qr?.size) {
            host.replaceChildren(buildQrSvg(qr));
        }
    } catch (_) {
        host.replaceChildren(el('span', { className: 'hint', text: t('qr_empty') }));
    }
}

// Scene & Config Management
function renderSceneSelect() {
    const list = [{ id: 0, name: '默认配置', slug: '0' }, ...liveScenes];
    renderSceneOptions($('scene-select'), list, editingSceneId === 0 ? '0' : String(editingSceneId), {
        formatLabel: (sc) => formatSceneLabelWithKey(sc),
    });
}

function syncModeButtons() {
    document.querySelectorAll('[data-action="quick-mode"]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mode === draft.display_mode);
    });
}

function syncBgControls() {
    const m = draft.bg_mode || 'transparent';
    document.querySelectorAll('[data-action="set-bg-mode"]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.bgMode === m);
    });
    $('bg-color-controls').classList.toggle('hidden', m !== 'color');
    $('bg-image-controls').classList.toggle('hidden', m !== 'image');
    $('bg-color-input').value = draft.bg_color;
    $('bg-opacity-slider').value = String(draft.bg_opacity);
    $('bg-opacity-val').textContent = Number(draft.bg_opacity).toFixed(2);
    $('bg-fit-select').value = draft.bg_image_fit;
    const hasImg = Boolean(draft.bg_image_url);
    $('btn-clear-bg-image').classList.toggle('hidden', !hasImg);
    const prev = $('bg-image-preview');
    prev.classList.toggle('hidden', !hasImg);
    if (hasImg && prev.getAttribute('src') !== draft.bg_image_url) prev.src = draft.bg_image_url;
    syncBgImageLoader();
}

function syncBgImageLoader() {
    const url = draft.bg_mode === 'image' ? draft.bg_image_url : '';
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

function updateBgDraft(patch) {
    draft = normalizeConfig({ ...draft, ...patch });
    Object.keys(patch).forEach((k) => {
        dirtyKeys.add(k);
        dirtyTracker.update(k, draft[k]);
    });
    syncBgControls();
    scheduleDraw();
}

function mountSettingsFields() {
    const fields = [
        {
            key: 'display_mode', group: 'sec_output', label: 'lbl_display_mode',
            options: [{ value: 'persistent', label: t('mode_persistent') }, { value: 'fade', label: t('mode_fade') }],
        },
        { key: 'fade_delay_sec', group: 'sec_output', label: 'lbl_fade_delay', type: 'number', widget: 'number', min: 1, max: 60, step: 1 },
        { key: 'fade_duration_sec', group: 'sec_output', label: 'lbl_fade_dur', type: 'number', widget: 'number', min: 0.3, max: 5, step: 0.1 },
        {
            key: 'aspect_ratio', group: 'sec_output', label: 'lbl_aspect',
            options: [
                { value: '16:9', label: t('aspect_16_9') },
                { value: '9:16', label: t('aspect_9_16') },
                { value: '4:3', label: t('aspect_4_3') },
                { value: '1:1', label: t('aspect_1_1') },
                { value: 'free', label: t('aspect_free') },
            ],
        },
        { key: 'text_outline', group: 'sec_output', label: 'lbl_text_outline', type: 'bool' },
        { key: 'default_color', group: 'sec_brush', label: 'lbl_default_color', type: 'color' },
        { key: 'default_size', group: 'sec_brush', label: 'lbl_default_size', type: 'range', min: 2, max: 24, step: 1 },
    ];
    formApi = renderSchemaFields($('schema-fields'), fields, draft, {
        overrides: activeOverrides(),
        translate: t,
        onFieldChange: (k, raw) => {
            draft = normalizeConfig({ ...draft, [k]: raw });
            dirtyKeys.add(k);
            dirtyTracker.update(k, draft[k]);
            if (k === 'aspect_ratio') fitRect = computeFitRect(viewW, viewH, draft.aspect_ratio);
            if (k === 'display_mode') syncModeButtons();
            if (k === 'default_color') setColor(draft.default_color);
            if (k === 'default_size') setSize(draft.default_size);
            scheduleDraw();
        },
    });
}

async function loadSceneContext(sceneId) {
    editingSceneId = Math.max(0, Math.floor(Number(sceneId) || 0));
    const sc = getEditingSceneObj();
    updateUrlSceneParam(sc ? sceneUrlKey(sc) : '0');

    const ref = editingSceneId > 0 ? String(editingSceneId) : '';
    const entries = await Dambo.config.getEntryForScene(ref).catch(() => ({}));
    const rawVals = {};
    overridden = new Set();
    for (const k of CONFIG_KEYS) {
        if (entries && entries[k]) {
            rawVals[k] = entries[k].value;
            if (entries[k].is_overridden) overridden.add(k);
        }
    }
    draft = normalizeConfig(rawVals);
    dirtyKeys.clear();
    dirtyTracker.setInitial(draft);
    setColor(draft.default_color);
    setSize(draft.default_size);
    syncModeButtons();
    syncBgControls();
    mountSettingsFields();

    // Load scene-isolated whiteboard snapshot
    remoteLiveStrokes.clear();
    localLive = null;
    undoStack.length = 0;
    redoStack.length = 0;
    try {
        const snap = await Dambo.storage.get(STORE_BOARDS_NS, boardKeyForScene(editingSceneId));
        items = sanitizeItems(Array.isArray(snap?.items) ? snap.items : []);
        view = normalizeView(snap?.view);
    } catch (_) {
        items = [];
        view = { ...DEFAULT_VIEW };
    }
    fitRect = computeFitRect(viewW, viewH, draft.aspect_ratio);
    updateZoomReadout();
    updateHistoryButtons();
    scheduleDraw();
}

async function saveConfig(keysToSave = null) {
    if (savingCfg) return;
    savingCfg = true;
    $('btn-save-cfg').textContent = t('btn_saving');
    try {
        const ref = editingSceneId > 0 ? String(editingSceneId) : '';
        const payload = {};
        const keys = keysToSave || CONFIG_KEYS;
        keys.forEach((k) => { payload[k] = draft[k]; });
        await runWithAuthRetry(() => Dambo.config.setForScene(ref, payload), authModal);
        keys.forEach((k) => { overridden.add(k); dirtyKeys.delete(k); });
        dirtyTracker.setInitial(draft);
        formApi?.setOverrides?.(activeOverrides());
        showToast(t('toast_saved_cfg', { scene: getEditingSceneLabel() }), 'ok');
    } catch (err) {
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'err');
    } finally {
        savingCfg = false;
        $('btn-save-cfg').textContent = t('btn_save_cfg');
    }
}

async function resetSceneConfig() {
    try {
        const ref = editingSceneId > 0 ? String(editingSceneId) : '';
        await runWithAuthRetry(() => (ref ? fetch(`/api/v1/plugins/@self/config?scene=${encodeURIComponent(ref)}`, { method: 'DELETE', credentials: 'same-origin', headers: { 'X-Dambo-Plugin': 'whiteboard' } }) : Dambo.config.reset()), authModal);
        showToast(t('toast_reset_ok', { scene: getEditingSceneLabel() }), 'ok');
        await loadSceneContext(editingSceneId);
    } catch (err) {
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'err');
    }
}

// Remote collaborator sync
function handleRemoteOp(msg) {
    const res = applyBoardOp(items, remoteLiveStrokes, msg, { sceneId: editingSceneId, ignoreClientId: clientId });
    if (!res.changed) return;
    items = res.items;
    if (res.view) {
        view = res.view;
        updateZoomReadout();
    }
    if (res.itemsChanged) updateHistoryButtons();
    scheduleDraw();
}

// Event bindings
delegateActions(document.body, {
    'set-tool': (btn) => setTool(btn.dataset.tool),
    'set-color': (btn) => setColor(btn.dataset.color),
    'toggle-pen-only': (btn) => {
        penOnly = !penOnly;
        btn.classList.toggle('active', penOnly);
    },
    undo: doUndo,
    redo: doRedo,
    'clear-board': handleClearBoard,
    'quick-mode': async (btn) => {
        const mode = btn.dataset.mode === 'fade' ? 'fade' : 'persistent';
        if (draft.display_mode === mode) return;
        draft.display_mode = mode;
        syncModeButtons();
        mountSettingsFields();
        scheduleDraw();
        await saveConfig(['display_mode']);
    },
    'toggle-settings': () => $('settings-drawer').classList.toggle('hidden'),
    'save-cfg': () => saveConfig(),
    'reset-scene': () => resetSceneConfig(),
    'open-saves': async () => {
        $('saves-modal').classList.add('open');
        await renderSavesModal();
    },
    'close-saves': () => $('saves-modal').classList.remove('open'),
    'export-json': exportBoardJson,
    'export-png': exportBoardPng,
    'import-json-replace': () => {
        importMode = 'replace';
        $('import-json-input').click();
    },
    'import-json-append': () => {
        importMode = 'append';
        $('import-json-input').click();
    },
    'slot-load': async (btn) => {
        const snap = await Dambo.storage.get(STORE_SAVES_NS, btn.dataset.key).catch(() => null);
        if (!snap || !Array.isArray(snap.items)) return;
        applyLoadedItems(snap.items, btn.dataset.mode === 'append' ? 'append' : 'replace', snap.name || btn.dataset.key);
        $('saves-modal').classList.remove('open');
    },
    'slot-overwrite': async (btn) => {
        const snap = await Dambo.storage.get(STORE_SAVES_NS, btn.dataset.key).catch(() => null);
        await saveCurrentToSlot(snap?.name || btn.dataset.key, btn.dataset.key);
    },
    'slot-delete': async (btn) => {
        const snap = await Dambo.storage.get(STORE_SAVES_NS, btn.dataset.key).catch(() => null);
        await Dambo.storage.delete(STORE_SAVES_NS, btn.dataset.key).catch(() => {});
        showToast(t('toast_slot_deleted', { name: snap?.name || btn.dataset.key }), 'ok');
        await renderSavesModal();
    },
    'open-qr': openQrModal,
    'close-qr': () => $('qr-modal').classList.remove('open'),
    'copy-qr-url': async () => {
        if (!currentQrUrl) return;
        await copyToClipboard(currentQrUrl);
        showToast(t('toast_copied'), 'ok');
    },
    'copy-locked': async () => {
        const sc = getEditingSceneObj();
        const url = `${window.location.origin}/whiteboard/${sc ? `?scene=${encodeURIComponent(sceneUrlKey(sc))}` : ''}`;
        await copyToClipboard(url);
        showToast(t('toast_copied'), 'ok');
    },
    'copy-follow': async () => {
        await copyToClipboard(`${window.location.origin}/whiteboard/`);
        showToast(t('toast_copied'), 'ok');
    },
    'set-bg-mode': (btn) => updateBgDraft({ bg_mode: btn.dataset.bgMode }),
    'set-bg-color': (btn) => updateBgDraft({ bg_mode: 'color', bg_color: btn.dataset.color }),
    'pick-bg-image': () => $('bg-image-input').click(),
    'clear-bg-image': () => updateBgDraft({ bg_image_url: '' }),
    'zoom-in': () => applyViewChange({ ...view, scaleX: view.scaleX * 1.15, scaleY: view.scaleY * 1.15 }, { immediatePersist: true }),
    'zoom-out': () => applyViewChange({ ...view, scaleX: view.scaleX / 1.15, scaleY: view.scaleY / 1.15 }, { immediatePersist: true }),
    'zoom-reset': () => applyViewChange({ ...DEFAULT_VIEW }, { immediatePersist: true }),
    'pick-ref-img': () => $('ref-img-input').click(),
    'clear-ref-img': () => {
        if (refImageUrl) URL.revokeObjectURL(refImageUrl);
        refImageUrl = '';
        refImage = null;
        $('ref-img-input').value = '';
        $('ref-img-controls').classList.add('hidden');
        scheduleDraw();
    },
    'commit-text': () => closeTextEditor(true),
    'cancel-text': () => closeTextEditor(false),
});

$('scene-select').addEventListener('change', (e) => {
    const matched = findSceneByRef([{ id: 0, slug: '0' }, ...liveScenes], e.target.value);
    loadSceneContext(matched ? Number(matched.id) : 0);
});

$('grid-select').addEventListener('change', (e) => {
    gridStyle = e.target.value;
    scheduleDraw();
});

$('custom-color-input').addEventListener('input', (e) => setColor(e.target.value));
$('size-slider').addEventListener('input', (e) => setSize(e.target.value));
$('bg-color-input').addEventListener('input', (e) => updateBgDraft({ bg_mode: 'color', bg_color: e.target.value }));
$('bg-opacity-slider').addEventListener('input', (e) => updateBgDraft({ bg_opacity: Number(e.target.value) }));
$('bg-fit-select').addEventListener('change', (e) => updateBgDraft({ bg_image_fit: e.target.value }));
$('bg-image-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
        const res = await runWithAuthRetry(() => Dambo.assets.upload(file, { name: file.name }), authModal);
        const safeUrl = Dambo.assets.url(res?.asset?.url || res?.url || '');
        if (!safeUrl) throw new Error('Invalid asset URL');
        updateBgDraft({ bg_mode: 'image', bg_image_url: safeUrl });
        showToast(t('toast_bg_uploaded'), 'ok');
    } catch (err) {
        showToast(t('toast_bg_upload_failed', { error: err?.message || String(err) }), 'err');
    }
});

$('ref-img-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (refImageUrl) URL.revokeObjectURL(refImageUrl);
    refImageUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
        refImage = img;
        $('ref-img-controls').classList.remove('hidden');
        scheduleDraw();
    };
    img.src = refImageUrl;
});

$('ref-opacity-range').addEventListener('input', (e) => {
    refOpacity = U.clamp(e.target.value, 0.05, 1, 0.45);
    scheduleDraw();
});

$('save-slot-form').addEventListener('submit', (e) => {
    e.preventDefault();
    saveCurrentToSlot($('save-slot-name').value);
});

$('import-json-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || !Array.isArray(parsed.items)) throw new Error('invalid');
        applyLoadedItems(parsed.items, importMode, file.name);
        $('saves-modal').classList.remove('open');
    } catch (_) {
        showToast(t('toast_invalid_json'), 'err');
    }
});

$('wb-text-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        closeTextEditor(true);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        closeTextEditor(false);
    }
});

window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
    } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        doRedo();
    }
});

// Close modals on backdrop click
['saves-modal', 'qr-modal'].forEach((id) => {
    $(id).addEventListener('click', (e) => {
        if (e.target.id === id) $(id).classList.remove('open');
    });
});

// Bootstrap
async function init() {
    i18n.applyLocale();
    renderColorSwatches();
    setSize(activeSize);
    setTool('pen');

    const ro = new ResizeObserver(() => resizeCanvas());
    ro.observe(stageEl);
    resizeCanvas();

    // Auto-unlock via LAN QR hash token (#t=...) in Strict mode
    await consumeHashUnlockToken((tok) => Dambo.plugin.unlockManage(tok), {
        onError: (err) => authModal.open(err?.message || ''),
    });

    try {
        const res = await Dambo.scene.list();
        liveScenes = (Array.isArray(res?.scenes) ? res.scenes : []).filter((s) => s && Number(s.id) > 0);
        const urlRef = U.getQueryParam('scene', '');
        const matched = urlRef ? findSceneByRef(liveScenes, urlRef) : null;
        const initId = matched ? Number(matched.id) : Number(res?.active_scene || 0);
        editingSceneId = initId;
        renderSceneSelect();
        await loadSceneContext(initId);
    } catch (_) {
        renderSceneSelect();
        await loadSceneContext(0);
    }

    try {
        Dambo.topics.subscribe('@self', TOPIC_OPS, handleRemoteOp);
    } catch (_) {}
}

init();
