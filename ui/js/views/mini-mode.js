import {
    MINI_CAPSULE_MAX_WIDTH,
    MINI_CAPSULE_MIN_WIDTH,
    MINI_DRAG_THRESHOLD_PX,
    state,
} from '../state.js';
import { $id, showToast, syncFields, t } from '../ui.js';
import { invoke, startPanelDragging } from '../api.js';
import { hideAllDropdownMenusOnly, scheduleSyncPanelMinWidth, startPointerPanelMove } from '../panel-window.js';
import { syncDanmakuUiState } from './danmaku-more.js';

let miniMeasureCtx = null;
let miniGesture = null;

function formatLiveDuration(startSec) {
    if (typeof startSec !== 'number' || !Number.isFinite(startSec) || startSec <= 0) return '00:00:00';
    const elapsed = Math.max(0, Math.floor(Date.now() / 1000) - Math.floor(startSec));
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(Math.floor(elapsed / 3600))}:${pad(Math.floor((elapsed % 3600) / 60))}:${pad(elapsed % 60)}`;
}

function measureMiniTextWidth(text, fontSpec) {
    if (!text) return 0;
    if (!miniMeasureCtx) miniMeasureCtx = document.createElement('canvas').getContext('2d');
    if (!miniMeasureCtx) return text.length * 8;
    miniMeasureCtx.font = fontSpec;
    return Math.ceil(miniMeasureCtx.measureText(text).width);
}

function computeMiniCapsuleTargetWidth(nameText, durationText, hasDuration) {
    const family = window.getComputedStyle(document.body).fontFamily || 'sans-serif';
    const nameWidth = measureMiniTextWidth(nameText, `500 12px ${family}`);
    const durWidth = hasDuration ? measureMiniTextWidth(durationText, `500 11px ${family}`) : 0;
    // body padding (8) + capsule padding (28) + border (2) + dot (7) + gaps (9 or 18) + safety buffer (10)
    const raw = Math.ceil(8 + 28 + 2 + 7 + (hasDuration ? 18 : 9) + nameWidth + durWidth + 10);
    return Math.max(MINI_CAPSULE_MIN_WIDTH, Math.min(MINI_CAPSULE_MAX_WIDTH, raw));
}

function syncMiniDurationTimer() {
    const shouldTick = Boolean(
        state.isMiniMode && state.room.connected && state.room.room_id > 0 && state.room.is_live
    );
    if (shouldTick && state.miniDurationTimer === null) {
        state.miniDurationTimer = setInterval(() => updateMiniCapsuleDisplay(), 1000);
    } else if (!shouldTick && state.miniDurationTimer !== null) {
        clearInterval(state.miniDurationTimer);
        state.miniDurationTimer = null;
    }
}

export function clearMiniGesture() {
    if (!miniGesture) return;
    window.removeEventListener('pointermove', miniGesture.onMove);
    window.removeEventListener('pointerup', miniGesture.onUp);
    window.removeEventListener('pointercancel', miniGesture.onCancel);
    miniGesture = null;
}

export function updateMiniCapsuleDisplay() {
    const dotEl = $id('mini-room-dot');
    const nameEl = $id('mini-streamer-name');
    const durEl = $id('mini-live-duration');
    if (!dotEl || !nameEl || !durEl) return;

    const isConnected = Boolean(state.room.connected && state.room.room_id > 0);
    const isLive = Boolean(isConnected && state.room.is_live);

    dotEl.className = `status-dot ${!isConnected ? 'dot-off' : !isLive ? 'dot-yellow' : 'dot-green'}`;
    const nameText = !isConnected
        ? t('mini.disconnected')
        : state.room.room_uname || String(state.room.room_id);
    const durText = !isConnected
        ? ''
        : isLive
          ? formatLiveDuration(state.room.live_start_time)
          : t('mini.standby');

    syncFields({
        'mini-streamer-name': { text: nameText },
        'mini-live-duration': { text: durText, hidden: !isConnected, classes: { 'is-live': isLive } },
    });

    syncMiniDurationTimer();
    const targetWidth = computeMiniCapsuleTargetWidth(nameText, durText, isConnected);
    if (state.isMiniMode && invoke && targetWidth !== state.lastSyncedMiniWidth) {
        state.lastSyncedMiniWidth = targetWidth;
        invoke('set_panel_mini_width', { width: targetWidth }).catch(console.error);
    }
    return targetWidth;
}

export function syncPinUiState() {
    syncFields({
        'pin-btn': { title: t('panel.pin_title'), attrs: { 'aria-label': t('panel.pin_title') } },
        'mini-capsule': { title: t('mini.expand_title'), attrs: { 'aria-label': t('mini.expand_title') } },
    });
    updateMiniCapsuleDisplay();
}

export async function setMiniMode(enabled) {
    if (!invoke || state.miniModeTransitioning) return;
    const next = Boolean(enabled);
    if (next === state.isMiniMode) return;

    const podEl = document.querySelector('.pod-container');
    const miniEl = $id('mini-capsule');
    if (!podEl || !miniEl) return;

    const applyVisual = (miniOn) => {
        podEl.classList.toggle('hidden', miniOn);
        miniEl.classList.toggle('hidden', !miniOn);
    };

    state.miniModeTransitioning = true;
    try {
        if (next) {
            hideAllDropdownMenusOnly();
            state.danmakuBarOpSeq++;
            if (state.isDanmakuBarOpen) {
                $id('danmaku-bar')?.classList.add('hidden');
                $id('danmaku-input')?.blur();
                state.isDanmakuBarOpen = false;
                syncDanmakuUiState();
            }
            const roomInputEl = $id('room-input');
            if (document.activeElement === roomInputEl) roomInputEl.blur();

            const targetWidth = updateMiniCapsuleDisplay() ?? 220;
            state.isMiniMode = true;
            state.lastSyncedMiniWidth = targetWidth;
            applyVisual(true);
            syncMiniDurationTimer();
            await invoke('set_panel_mini_mode', { enabled: true, width: targetWidth });
        } else {
            clearMiniGesture();
            state.isMiniMode = false;
            state.lastSyncedMiniWidth = null;
            syncMiniDurationTimer();
            await invoke('set_panel_mini_mode', { enabled: false, width: null });
            applyVisual(false);
            state.lastSyncedPanelHeight = null;
            state.lastSyncedPanelMinWidth = null;
            scheduleSyncPanelMinWidth();
        }
    } catch (err) {
        console.error('Failed to toggle mini capsule mode:', err);
        state.isMiniMode = !next;
        if (next) state.lastSyncedMiniWidth = null;
        applyVisual(state.isMiniMode);
        syncMiniDurationTimer();
        showToast(t('toast.error_prefix', { error: String(err) }));
    } finally {
        state.miniModeTransitioning = false;
    }
}

export function bindMiniModeEvents() {
    $id('pin-btn')?.addEventListener('click', () => setMiniMode(true));

    const miniCapsuleEl = $id('mini-capsule');
    miniCapsuleEl?.addEventListener('pointerdown', (e) => {
        if (!state.isMiniMode || state.miniModeTransitioning) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        clearMiniGesture();

        const { pointerId, screenX: startX, screenY: startY } = e;
        const isMouse = e.pointerType === 'mouse' || !e.pointerType;
        let dragged = false;

        const onMove = (ev) => {
            if (ev.pointerId !== pointerId || dragged) return;
            if (Math.hypot(ev.screenX - startX, ev.screenY - startY) >= MINI_DRAG_THRESHOLD_PX) {
                dragged = true;
                clearMiniGesture();
                if (isMouse) {
                    Promise.resolve(startPanelDragging()).catch((err) =>
                        console.error('Failed to start mini capsule drag:', err)
                    );
                } else {
                    startPointerPanelMove(miniCapsuleEl, e);
                }
            }
        };
        const onUp = (ev) => {
            if (ev.pointerId !== pointerId) return;
            const shouldExpand = !dragged;
            clearMiniGesture();
            if (shouldExpand && state.isMiniMode) setMiniMode(false);
        };
        const onCancel = (ev) => {
            if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
            clearMiniGesture();
        };

        miniGesture = { onMove, onUp, onCancel };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
    });

    miniCapsuleEl?.addEventListener('keydown', (e) => {
        if (!state.isMiniMode) return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setMiniMode(false);
        }
    });
}
