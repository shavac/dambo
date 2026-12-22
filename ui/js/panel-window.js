import {
    INPUT_BAR_LOGICAL_HEIGHT, IS_MACOS, MIN_ROOM_PICKER_WIDTH,
    PANEL_BASE_MIN_WIDTH, PANEL_COLLAPSED_HEIGHT, PANEL_EXPANDED_HEIGHT, PANEL_MAX_WIDTH, state,
} from './state.js';
import { $id } from './ui.js';
import { invoke, startPanelDragging, startPanelEastResize } from './api.js';

const menuHooks = { onClosePluginMenu: () => {}, onCloseMoreMenu: () => {}, onCloseDanmaku: () => {} };
export const registerMenuHooks = (hooks) => Object.assign(menuHooks, hooks);

const px = (cs, ...keys) => keys.reduce((s, k) => s + (parseFloat(cs?.[k] || '0') || 0), 0);
const gap = (n, fb) => parseFloat((n && getComputedStyle(n).columnGap) || (n && getComputedStyle(n).gap) || fb) || 0;

export function computeRequiredMinPanelWidth() {
    const pod = document.querySelector('.pod-container'), content = document.querySelector('.pod-content'), badge = $id('account-badge');
    if (!pod || !content || !badge) return PANEL_BASE_MIN_WIDTH;
    const fixed = [
        $id('drag-handle'), badge, ...document.querySelectorAll('.pod-content > .divider'), $id('room-switch-btn'),
        document.querySelector('.plugin-menu-group'), document.querySelector('.more-menu-group'),
        document.querySelector('.win-controls'), $id('resize-handle-right'),
    ].reduce((s, n) => (n ? s + n.getBoundingClientRect().width : s), 0);
    const gaps = Math.max(0, pod.children.length - 1) * gap(pod, 8)
        + Math.max(0, content.children.length - 1) * gap(content, 6)
        + gap(document.querySelector('.room-selector-group'), 6);
    const chrome = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'];
    const pad = px(getComputedStyle(document.body), ...chrome) + px(getComputedStyle(pod), ...chrome);
    return Math.max(PANEL_BASE_MIN_WIDTH, Math.ceil(fixed + gaps + pad + MIN_ROOM_PICKER_WIDTH + 6));
}

export function scheduleSyncPanelMinWidth() {
    if (!invoke || state.isMiniMode) return;
    if (state.minWidthSyncRaf !== null) cancelAnimationFrame(state.minWidthSyncRaf);
    state.minWidthSyncRaf = requestAnimationFrame(() => {
        state.minWidthSyncRaf = null;
        if (state.isMiniMode) return;
        const required = computeRequiredMinPanelWidth();
        if (required !== state.lastSyncedPanelMinWidth) {
            state.lastSyncedPanelMinWidth = required;
            invoke('sync_panel_min_width', { minWidth: required }).catch(console.error);
        }
    });
}

const MENU_TARGETS = {
    room: { menuId: 'room-dropdown-menu' },
    plugin: { menuId: 'plugin-dropdown-menu', btnId: 'plugin-dropdown-btn', hook: 'onClosePluginMenu' },
    more: { menuId: 'more-dropdown-menu', btnId: 'more-btn', hook: 'onCloseMoreMenu' },
};
export const isAnyMenuOpen = () => Object.values(MENU_TARGETS).some(({ menuId }) => Boolean($id(menuId) && !$id(menuId).classList.contains('hidden')));
export const nextAnimationFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
export async function waitForViewportHeightAtLeast(minH, maxFrames = 6) {
    for (let i = 0; i < maxFrames; i++) { await nextAnimationFrame(); if (window.innerHeight >= minH - 2) return; }
}

async function readLogicalSize() {
    const cur = window.__TAURI__?.window?.getCurrentWindow?.();
    if (typeof cur?.scaleFactor !== 'function' || typeof cur?.innerSize !== 'function') return null;
    try {
        const [f, sz] = await Promise.all([cur.scaleFactor(), cur.innerSize()]);
        return f > 0 && sz?.width > 0 && sz?.height > 0 ? { width: Math.round(sz.width / f), height: Math.round(sz.height / f) } : null;
    } catch { return null; }
}

export async function ensureBaseLogicalHeight() {
    if (state.baseLogicalHeight !== null) return state.baseLogicalHeight;
    if (!state.baseLogicalHeightPromise) {
        state.baseLogicalHeightPromise = (async () => {
            const podH = Math.ceil(document.querySelector('.pod-container')?.getBoundingClientRect().height || 48);
            const cssFloor = Math.max(PANEL_COLLAPSED_HEIGHT, Math.ceil(podH + (document.body ? px(getComputedStyle(document.body), 'paddingTop', 'paddingBottom') : 8)));
            let measured = PANEL_COLLAPSED_HEIGHT;
            if (!isAnyMenuOpen() && !state.isDanmakuBarOpen) {
                const sz = await readLogicalSize();
                if (sz && !isAnyMenuOpen() && !state.isDanmakuBarOpen && sz.height < PANEL_COLLAPSED_HEIGHT + INPUT_BAR_LOGICAL_HEIGHT) measured = sz.height;
            }
            return (state.baseLogicalHeight = Math.max(PANEL_COLLAPSED_HEIGHT, cssFloor, measured));
        })().finally(() => { state.baseLogicalHeightPromise = null; });
    }
    return state.baseLogicalHeightPromise;
}

export async function syncWindowHeight() {
    if (state.isMiniMode) return;
    const opId = ++state.heightSyncSeq;
    const baseH = await ensureBaseLogicalHeight();
    const width = (await readLogicalSize())?.width ?? (window.innerWidth > 0 ? Math.round(window.innerWidth) : null);
    if (opId !== state.heightSyncSeq || state.isMiniMode) return;
    const height = isAnyMenuOpen() ? Math.max(PANEL_EXPANDED_HEIGHT, baseH) : state.isDanmakuBarOpen ? baseH + INPUT_BAR_LOGICAL_HEIGHT : baseH;
    if (height === state.lastSyncedPanelHeight) return;
    state.lastSyncedPanelHeight = height;
    if (!invoke) return;
    try {
        await invoke('set_panel_height', width !== null ? { height, baseHeight: baseH, width } : { height, baseHeight: baseH });
    } catch (err) {
        if (opId === state.heightSyncSeq) state.lastSyncedPanelHeight = null;
        console.error(err);
    }
}

const setTrigger = (btnId, open) => {
    const b = btnId && $id(btnId);
    if (b) { b.classList.toggle('active', open); b.setAttribute('aria-expanded', String(open)); }
};
const closeMenuSpec = (s) => { if (!s) return; $id(s.menuId)?.classList.add('hidden'); if (s.hook) menuHooks[s.hook](); setTrigger(s.btnId, false); };
export const hideAllDropdownMenusOnly = () => Object.values(MENU_TARGETS).forEach(closeMenuSpec);
export function openSingleDropdownMenu(target) {
    state.danmakuBarOpSeq++;
    if (state.isDanmakuBarOpen) { $id('danmaku-bar')?.classList.add('hidden'); state.isDanmakuBarOpen = false; menuHooks.onCloseDanmaku(); }
    hideAllDropdownMenusOnly();
    const s = MENU_TARGETS[target];
    if (s) { $id(s.menuId)?.classList.remove('hidden'); setTrigger(s.btnId, true); }
}
const setMenuOpen = (target, open) => { open ? openSingleDropdownMenu(target) : closeMenuSpec(MENU_TARGETS[target]); syncWindowHeight(); };
export const setDropdownOpen = (open) => setMenuOpen('room', open);
export const setPluginMenuOpen = (open) => setMenuOpen('plugin', open);
export const setMoreMenuOpen = (open) => setMenuOpen('more', open);
export const closeAllMenus = () => { hideAllDropdownMenusOnly(); syncWindowHeight(); };

function createPointerSession() {
    let active = null;
    const stop = () => {
        if (!active) return;
        const s = active; active = null;
        if (s.rafId !== null) cancelAnimationFrame(s.rafId);
        ['pointermove', 'pointerup', 'pointercancel'].forEach((t, i) => window.removeEventListener(t, i ? s.onEnd : s.onMove));
        s.target.removeEventListener('lostpointercapture', s.onEnd);
        try { if (s.target.hasPointerCapture?.(s.pid)) s.target.releasePointerCapture(s.pid); } catch (_) {}
        s.onCleanup();
    };
    const start = (target, ev, { onStart, onDelta, onFlush, onCleanup }) => {
        if (!target || !invoke) return;
        stop();
        const { pointerId: pid, screenX: sx, screenY: sy } = ev;
        let dirty = false, inFlight = false, done = false, idleEnd = null;
        const pump = async () => {
            if (inFlight || !dirty) return;
            inFlight = true;
            try { while (dirty) { dirty = false; await onFlush(); } }
            finally { inFlight = false; if (dirty) pump(); else if (done) idleEnd?.(); }
        };
        const onMove = (e) => {
            if (e.pointerId === pid && onDelta(e.screenX - sx, e.screenY - sy)) {
                dirty = true;
                if (active && active.rafId === null && !inFlight) active.rafId = requestAnimationFrame(() => { if (active) active.rafId = null; pump(); });
            }
        };
        const onEnd = (e) => { if (e?.pointerId !== undefined && e.pointerId !== pid) return; done = true; if (dirty) pump(); stop(); };
        active = { target, pid, onMove, onEnd, rafId: null, onCleanup: () => { done = true; onCleanup?.(!inFlight && !dirty); } };
        idleEnd = onStart?.() || null;
        try { target.setPointerCapture(pid); } catch (_) {}
        ['pointermove', 'pointerup', 'pointercancel'].forEach((t, i) => window.addEventListener(t, i ? onEnd : onMove));
        target.addEventListener('lostpointercapture', onEnd);
    };
    return { start, stop };
}

const resizeSession = createPointerSession();
export const stopPointerEastResize = () => resizeSession.stop();

let panelMoveDrag = null;
export function stopPointerPanelMove(finalDelta = null) {
    if (!panelMoveDrag) return;
    const d = panelMoveDrag;
    panelMoveDrag = null;
    if (d.timerId !== null) clearTimeout(d.timerId);
    d.target.removeEventListener('pointerrawupdate', d.onMove);
    window.removeEventListener('pointermove', d.onMove);
    window.removeEventListener('pointerup', d.onEnd);
    window.removeEventListener('pointercancel', d.onEnd);
    d.target.removeEventListener('lostpointercapture', d.onEnd);
    try { if (d.target.hasPointerCapture?.(d.pid)) d.target.releasePointerCapture(d.pid); } catch (_) {}
    invoke?.('end_panel_move', finalDelta || {}).catch(() => {});
}

export function startPointerEastResize(handle, startEvent) {
    const startW = window.innerWidth;
    let lastW = Math.round(startW), pendingW = lastW;
    resizeSession.start(handle, startEvent, {
        onStart: () => { handle.classList.add('dragging'); document.documentElement.style.cursor = 'ew-resize'; },
        onDelta: (dx) => {
            const clamped = Math.max(state.lastSyncedPanelMinWidth, Math.min(Math.max(PANEL_MAX_WIDTH, state.lastSyncedPanelMinWidth), Math.round(startW + dx)));
            return clamped !== pendingW && ((pendingW = clamped), true);
        },
        onFlush: async () => { if (pendingW !== lastW) await invoke('set_panel_width', { width: (lastW = pendingW) }).catch(console.error); },
        onCleanup: () => { handle.classList.remove('dragging'); document.documentElement.style.cursor = ''; },
    });
}

export function startPointerPanelMove(target, startEvent) {
    if (!target || !invoke) return;
    stopPointerPanelMove();
    invoke('begin_panel_move').catch(console.error);
    const { pointerId: pid, screenX: sx, screenY: sy } = startEvent;
    const MIN_INTERVAL_MS = 4;
    let dx = 0, dy = 0, sentDx = 0, sentDy = 0, dirty = false, lastSend = 0;
    try { target.setPointerCapture(pid); } catch (_) {}

    const sendNow = () => {
        if (panelMoveDrag && panelMoveDrag.timerId !== null) {
            clearTimeout(panelMoveDrag.timerId);
            panelMoveDrag.timerId = null;
        }
        if (!dirty) return;
        dirty = false;
        if (dx === sentDx && dy === sentDy) return;
        sentDx = dx; sentDy = dy;
        lastSend = performance.now();
        invoke('move_panel_by', { dx, dy }).catch(() => {});
    };

    const onMove = (e) => {
        if (e.pointerId !== pid) return;
        const ndx = e.screenX - sx, ndy = e.screenY - sy;
        if (ndx === dx && ndy === dy) return;
        dx = ndx; dy = ndy; dirty = true;
        const elapsed = performance.now() - lastSend;
        if (elapsed >= MIN_INTERVAL_MS) {
            sendNow();
        } else if (panelMoveDrag && panelMoveDrag.timerId === null) {
            panelMoveDrag.timerId = setTimeout(sendNow, MIN_INTERVAL_MS - elapsed);
        }
    };
    const onEnd = (e) => {
        if (e?.pointerId !== undefined && e.pointerId !== pid) return;
        const finalDelta = dirty && (dx !== sentDx || dy !== sentDy) ? { dx, dy } : null;
        stopPointerPanelMove(finalDelta);
    };

    panelMoveDrag = { target, pid, onMove, onEnd, timerId: null };
    target.addEventListener('pointerrawupdate', onMove);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    target.addEventListener('lostpointercapture', onEnd);
}

const NO_DRAG = 'button, input, textarea, select, a, .room-pill, .resize-handle-right, .dropdown-menu, .plugin-dropdown-menu, .more-dropdown-menu';
export function bindPanelDragAndResize() {
    const resizeEl = $id('resize-handle-right'), dragEl = $id('drag-handle'), podEl = document.querySelector('.pod-container');
    resizeEl?.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation(); e.preventDefault();
        if (IS_MACOS || e.pointerType !== 'mouse') return startPointerEastResize(resizeEl, e);
        Promise.resolve(startPanelEastResize()).catch(() => startPointerEastResize(resizeEl, e));
    });
    const startDrag = (target, e, stop) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (stop) e.stopPropagation();
        if (stop || e.pointerType !== 'mouse') e.preventDefault();
        if (e.pointerType !== 'mouse') return startPointerPanelMove(target, e);
        Promise.resolve(startPanelDragging()).catch(console.error);
    };
    dragEl?.addEventListener('pointerdown', (e) => startDrag(dragEl, e, true));
    podEl?.addEventListener('pointerdown', (e) => { if (!(e.target instanceof Element && e.target.closest(NO_DRAG))) startDrag(podEl, e, false); });
}
