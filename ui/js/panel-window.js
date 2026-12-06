import {
    INPUT_BAR_LOGICAL_HEIGHT,
    IS_MACOS,
    MIN_ROOM_PICKER_WIDTH,
    PANEL_BASE_MIN_WIDTH,
    PANEL_COLLAPSED_HEIGHT,
    PANEL_EXPANDED_HEIGHT,
    PANEL_MAX_WIDTH,
    state,
} from './state.js';
import { $id } from './ui.js';
import { invoke, startPanelDragging, startPanelEastResize } from './api.js';

const menuHooks = {
    onClosePluginMenu: () => {},
    onCloseMoreMenu: () => {},
    onCloseDanmaku: () => {},
};

export function registerMenuHooks(hooks) {
    Object.assign(menuHooks, hooks);
}

function sumOuterWidths(elements) {
    return elements.reduce((sum, node) => (node ? sum + node.getBoundingClientRect().width : sum), 0);
}

function horizontalBoxChrome(node) {
    if (!node) return 0;
    const cs = window.getComputedStyle(node);
    return (
        parseFloat(cs.paddingLeft || '0') +
        parseFloat(cs.paddingRight || '0') +
        parseFloat(cs.borderLeftWidth || '0') +
        parseFloat(cs.borderRightWidth || '0')
    );
}

export function computeRequiredMinPanelWidth() {
    const pod = document.querySelector('.pod-container');
    const podContent = document.querySelector('.pod-content');
    const accountBadge = $id('account-badge');
    if (!pod || !podContent || !accountBadge) return PANEL_BASE_MIN_WIDTH;

    const fixedWidth = sumOuterWidths([
        $id('drag-handle'),
        accountBadge,
        ...document.querySelectorAll('.pod-content > .divider'),
        $id('room-switch-btn'),
        document.querySelector('.plugin-menu-group'),
        document.querySelector('.more-menu-group'),
        document.querySelector('.win-controls'),
        $id('resize-handle-right'),
    ]);

    const gapOf = (node, fallback) => {
        if (!node) return fallback;
        const cs = window.getComputedStyle(node);
        return parseFloat(cs.columnGap || cs.gap || String(fallback)) || 0;
    };
    const totalGaps =
        Math.max(0, pod.children.length - 1) * gapOf(pod, 8) +
        Math.max(0, podContent.children.length - 1) * gapOf(podContent, 6) +
        gapOf(document.querySelector('.room-selector-group'), 6);
    const totalChrome = horizontalBoxChrome(document.body) + horizontalBoxChrome(pod);
    return Math.max(PANEL_BASE_MIN_WIDTH, Math.ceil(fixedWidth + totalGaps + totalChrome + MIN_ROOM_PICKER_WIDTH + 6));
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

export function isAnyMenuOpen() {
    return ['room-dropdown-menu', 'plugin-dropdown-menu', 'more-dropdown-menu'].some((id) => {
        const node = $id(id);
        return Boolean(node && !node.classList.contains('hidden'));
    });
}

function computePodMinLogicalHeight() {
    const pod = document.querySelector('.pod-container');
    const podHeight = pod ? Math.ceil(pod.getBoundingClientRect().height) : 48;
    const cs = document.body ? window.getComputedStyle(document.body) : null;
    const padTop = cs ? parseFloat(cs.paddingTop) || 0 : 4;
    const padBottom = cs ? parseFloat(cs.paddingBottom) || 0 : 4;
    return Math.max(PANEL_COLLAPSED_HEIGHT, Math.ceil(podHeight + padTop + padBottom));
}

export function nextAnimationFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

export async function waitForViewportHeightAtLeast(minLogicalHeight, maxFrames = 6) {
    for (let i = 0; i < maxFrames; i++) {
        await nextAnimationFrame();
        if (window.innerHeight >= minLogicalHeight - 2) return;
    }
}

export async function ensureBaseLogicalHeight() {
    if (state.baseLogicalHeight !== null) return state.baseLogicalHeight;
    if (state.baseLogicalHeightPromise) return state.baseLogicalHeightPromise;

    state.baseLogicalHeightPromise = (async () => {
        const cssFloor = computePodMinLogicalHeight();
        let measured = PANEL_COLLAPSED_HEIGHT;
        const canMeasure = !isAnyMenuOpen() && !state.isDanmakuBarOpen;
        const cur = window.__TAURI__?.window?.getCurrentWindow?.();
        if (canMeasure && cur && typeof cur.scaleFactor === 'function' && typeof cur.innerSize === 'function') {
            try {
                const [factor, inner] = await Promise.all([cur.scaleFactor(), cur.innerSize()]);
                if (
                    !isAnyMenuOpen() &&
                    !state.isDanmakuBarOpen &&
                    typeof factor === 'number' &&
                    factor > 0 &&
                    inner &&
                    typeof inner.height === 'number' &&
                    Number.isFinite(inner.height) &&
                    inner.height > 0
                ) {
                    const logicalH = Math.round(inner.height / factor);
                    if (logicalH < PANEL_COLLAPSED_HEIGHT + INPUT_BAR_LOGICAL_HEIGHT) {
                        measured = logicalH;
                    }
                }
            } catch (err) {
                console.warn('Failed to measure initial panel base height:', err);
            }
        }
        state.baseLogicalHeight = Math.max(PANEL_COLLAPSED_HEIGHT, cssFloor, measured);
        return state.baseLogicalHeight;
    })();

    try {
        return await state.baseLogicalHeightPromise;
    } finally {
        state.baseLogicalHeightPromise = null;
    }
}

async function readCurrentLogicalWidth() {
    const cur = window.__TAURI__?.window?.getCurrentWindow?.();
    if (cur && typeof cur.scaleFactor === 'function' && typeof cur.innerSize === 'function') {
        try {
            const [factor, inner] = await Promise.all([cur.scaleFactor(), cur.innerSize()]);
            if (
                typeof factor === 'number' &&
                factor > 0 &&
                inner &&
                typeof inner.width === 'number' &&
                Number.isFinite(inner.width) &&
                inner.width > 0
            ) {
                return Math.round(inner.width / factor);
            }
        } catch (err) {
            console.warn('Failed to read current logical width:', err);
        }
    }
    return Number.isFinite(window.innerWidth) && window.innerWidth > 0 ? Math.round(window.innerWidth) : null;
}

function computeTargetPanelHeight() {
    const baseH = state.baseLogicalHeight ?? computePodMinLogicalHeight();
    if (isAnyMenuOpen()) return Math.max(PANEL_EXPANDED_HEIGHT, baseH);
    if (state.isDanmakuBarOpen) return baseH + INPUT_BAR_LOGICAL_HEIGHT;
    return baseH;
}

export async function syncWindowHeight() {
    if (state.isMiniMode) return;
    const opId = ++state.heightSyncSeq;
    const baseH = await ensureBaseLogicalHeight();
    const currentLogicalWidth = await readCurrentLogicalWidth();
    if (opId !== state.heightSyncSeq || state.isMiniMode) return;

    const targetHeight = computeTargetPanelHeight();
    if (targetHeight === state.lastSyncedPanelHeight) return;
    state.lastSyncedPanelHeight = targetHeight;
    if (!invoke) return;
    try {
        const args = { height: targetHeight, baseHeight: baseH };
        if (currentLogicalWidth !== null) args.width = currentLogicalWidth;
        await invoke('set_panel_height', args);
    } catch (err) {
        if (opId === state.heightSyncSeq) state.lastSyncedPanelHeight = null;
        console.error(err);
    }
}

function setMenuTriggerVisual(btnId, open) {
    const btn = $id(btnId);
    if (!btn) return;
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-expanded', String(open));
}

export function hideAllDropdownMenusOnly() {
    $id('room-dropdown-menu')?.classList.add('hidden');
    $id('plugin-dropdown-menu')?.classList.add('hidden');
    menuHooks.onClosePluginMenu();
    setMenuTriggerVisual('plugin-dropdown-btn', false);
    menuHooks.onCloseMoreMenu();
    $id('more-dropdown-menu')?.classList.add('hidden');
    setMenuTriggerVisual('more-btn', false);
}

const MENU_TARGETS = {
    room: { menuId: 'room-dropdown-menu', btnId: null },
    plugin: { menuId: 'plugin-dropdown-menu', btnId: 'plugin-dropdown-btn' },
    more: { menuId: 'more-dropdown-menu', btnId: 'more-btn' },
};

export function openSingleDropdownMenu(target) {
    state.danmakuBarOpSeq++;
    if (state.isDanmakuBarOpen) {
        $id('danmaku-bar')?.classList.add('hidden');
        state.isDanmakuBarOpen = false;
        menuHooks.onCloseDanmaku();
    }
    hideAllDropdownMenusOnly();
    const spec = MENU_TARGETS[target];
    if (!spec) return;
    $id(spec.menuId)?.classList.remove('hidden');
    if (spec.btnId) setMenuTriggerVisual(spec.btnId, true);
}

export function setDropdownOpen(open) {
    if (open) openSingleDropdownMenu('room');
    else $id('room-dropdown-menu')?.classList.add('hidden');
    syncWindowHeight();
}

export function setPluginMenuOpen(open) {
    if (open) {
        openSingleDropdownMenu('plugin');
    } else {
        menuHooks.onClosePluginMenu();
        $id('plugin-dropdown-menu')?.classList.add('hidden');
        setMenuTriggerVisual('plugin-dropdown-btn', false);
    }
    syncWindowHeight();
}

export function setMoreMenuOpen(open) {
    if (open) {
        openSingleDropdownMenu('more');
    } else {
        menuHooks.onCloseMoreMenu();
        $id('more-dropdown-menu')?.classList.add('hidden');
        setMenuTriggerVisual('more-btn', false);
    }
    syncWindowHeight();
}

export function closeAllMenus() {
    hideAllDropdownMenusOnly();
    syncWindowHeight();
}

function createPointerSessionController() {
    let active = null;
    const stop = () => {
        if (!active) return;
        const session = active;
        active = null;
        if (session.rafId !== null) cancelAnimationFrame(session.rafId);
        window.removeEventListener('pointermove', session.onMove);
        window.removeEventListener('pointerup', session.onEnd);
        window.removeEventListener('pointercancel', session.onEnd);
        session.target.removeEventListener('lostpointercapture', session.onEnd);
        try {
            if (session.target.hasPointerCapture?.(session.pointerId)) {
                session.target.releasePointerCapture(session.pointerId);
            }
        } catch (_) {
            // Ignore if capture is already released
        }
        session.onCleanup?.();
    };

    const start = (target, startEvent, { onStart, onDelta, onFlush, onCleanup }) => {
        if (!target || !invoke) return;
        stop();
        const pointerId = startEvent.pointerId;
        const startX = startEvent.screenX;
        const startY = startEvent.screenY;
        let dirty = false;
        let inFlight = false;
        let finished = false;

        const pump = async () => {
            if (inFlight || !dirty) return;
            inFlight = true;
            try {
                while (dirty) {
                    dirty = false;
                    await onFlush();
                }
            } finally {
                inFlight = false;
                if (dirty) pump();
                else if (finished) session.onIdleEnd?.();
            }
        };

        const flush = () => {
            session.rafId = null;
            pump();
        };

        const onMove = (ev) => {
            if (ev.pointerId !== pointerId) return;
            if (onDelta(ev.screenX - startX, ev.screenY - startY)) {
                dirty = true;
                if (session.rafId === null && !inFlight) {
                    session.rafId = requestAnimationFrame(flush);
                }
            }
        };

        const onEnd = (ev) => {
            if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
            finished = true;
            if (dirty) pump();
            stop();
        };

        const session = {
            target,
            pointerId,
            onMove,
            onEnd,
            rafId: null,
            onCleanup: () => {
                finished = true;
                onCleanup?.(!inFlight && !dirty);
            },
            onIdleEnd: null,
        };
        active = session;
        session.onIdleEnd = onStart?.() || null;

        try {
            target.setPointerCapture(pointerId);
        } catch (_) {
            // Window listeners continue tracking if capture fails
        }
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
        target.addEventListener('lostpointercapture', onEnd);
    };

    return { start, stop };
}

const resizeSession = createPointerSessionController();
const moveSession = createPointerSessionController();

export const stopPointerEastResize = () => resizeSession.stop();
export const stopPointerPanelMove = () => moveSession.stop();

export function startPointerEastResize(handle, startEvent) {
    const startWidth = window.innerWidth;
    let lastSentWidth = Math.round(startWidth);
    let pendingWidth = lastSentWidth;

    resizeSession.start(handle, startEvent, {
        onStart: () => {
            handle.classList.add('dragging');
            document.documentElement.style.cursor = 'ew-resize';
            return null;
        },
        onDelta: (dx) => {
            const maxWidth = Math.max(PANEL_MAX_WIDTH, state.lastSyncedPanelMinWidth);
            const clamped = Math.max(state.lastSyncedPanelMinWidth, Math.min(maxWidth, Math.round(startWidth + dx)));
            if (clamped === pendingWidth) return false;
            pendingWidth = clamped;
            return true;
        },
        onFlush: async () => {
            const targetWidth = pendingWidth;
            if (targetWidth === lastSentWidth) return;
            lastSentWidth = targetWidth;
            try {
                await invoke('set_panel_width', { width: targetWidth });
            } catch (err) {
                console.error('Failed to resize panel width:', err);
            }
        },
        onCleanup: () => {
            handle.classList.remove('dragging');
            document.documentElement.style.cursor = '';
        },
    });
}

export function startPointerPanelMove(target, startEvent) {
    let latestDx = 0;
    let latestDy = 0;
    let lastSentDx = 0;
    let lastSentDy = 0;
    let endSent = false;
    let beginPromise = null;

    const finalize = () => {
        if (endSent) return;
        endSent = true;
        invoke('end_panel_move').catch(() => {});
    };

    moveSession.start(target, startEvent, {
        onStart: () => {
            beginPromise = Promise.resolve(invoke('begin_panel_move')).catch((err) => {
                console.error('Failed to begin pointer panel move:', err);
            });
            return finalize;
        },
        onDelta: (dx, dy) => {
            if (dx === latestDx && dy === latestDy) return false;
            latestDx = dx;
            latestDy = dy;
            return true;
        },
        onFlush: async () => {
            await beginPromise;
            const dx = latestDx;
            const dy = latestDy;
            if (dx === lastSentDx && dy === lastSentDy) return;
            lastSentDx = dx;
            lastSentDy = dy;
            try {
                await invoke('move_panel_by', { dx, dy });
            } catch (err) {
                console.error('Failed to move panel:', err);
            }
        },
        onCleanup: (isIdle) => {
            if (isIdle) finalize();
        },
    });
}

export function bindPanelDragAndResize() {
    const resizeHandleEl = $id('resize-handle-right');
    resizeHandleEl?.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        if (IS_MACOS || e.pointerType !== 'mouse') {
            startPointerEastResize(resizeHandleEl, e);
            return;
        }
        Promise.resolve(startPanelEastResize()).catch(() => startPointerEastResize(resizeHandleEl, e));
    });

    const dragHandleEl = $id('drag-handle');
    dragHandleEl?.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        if (e.pointerType !== 'mouse') {
            startPointerPanelMove(dragHandleEl, e);
            return;
        }
        Promise.resolve(startPanelDragging()).catch((err) => console.error('Failed to start panel drag:', err));
    });

    const podContainerEl = document.querySelector('.pod-container');
    podContainerEl?.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (
            e.target instanceof Element &&
            e.target.closest(
                'button, input, textarea, select, a, .room-pill, .resize-handle-right, .dropdown-menu, .plugin-dropdown-menu, .more-dropdown-menu'
            )
        ) {
            return;
        }
        if (e.pointerType !== 'mouse') {
            e.preventDefault();
            startPointerPanelMove(podContainerEl, e);
            return;
        }
        Promise.resolve(startPanelDragging()).catch((err) => console.error('Failed to start panel drag:', err));
    });
}
