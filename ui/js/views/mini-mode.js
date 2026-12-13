import { MINI_CAPSULE_MAX_WIDTH, MINI_CAPSULE_MIN_WIDTH, MINI_DRAG_THRESHOLD_PX, state } from '../state.js';
import { $id, showToast, syncFields, t } from '../ui.js';
import { invoke, startPanelDragging } from '../api.js';
import { hideAllDropdownMenusOnly, scheduleSyncPanelMinWidth, startPointerPanelMove } from '../panel-window.js';
import { syncDanmakuUiState } from './danmaku-more.js';

let miniMeasureCtx = null, miniGesture = null;

function formatLiveDuration(startSec) {
    if (typeof startSec !== 'number' || !Number.isFinite(startSec) || startSec <= 0) return '00:00:00';
    const sec = Math.max(0, Math.floor(Date.now() / 1000) - Math.floor(startSec));
    return [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), sec % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

function measureMiniTextWidth(text, fontSpec) {
    if (!text) return 0;
    miniMeasureCtx ||= document.createElement('canvas').getContext('2d');
    if (!miniMeasureCtx) return text.length * 8;
    miniMeasureCtx.font = fontSpec;
    return Math.ceil(miniMeasureCtx.measureText(text).width);
}

function syncMiniDurationTimer() {
    const tick = Boolean(state.isMiniMode && state.room.connected && state.room.room_id > 0 && state.room.is_live);
    if (tick && state.miniDurationTimer === null) state.miniDurationTimer = setInterval(updateMiniCapsuleDisplay, 1000);
    else if (!tick && state.miniDurationTimer !== null) { clearInterval(state.miniDurationTimer); state.miniDurationTimer = null; }
}

export function clearMiniGesture() {
    if (!miniGesture) return;
    ['pointermove', 'pointerup', 'pointercancel'].forEach((ev, i) => window.removeEventListener(ev, miniGesture[i]));
    miniGesture = null;
}

export function updateMiniCapsuleDisplay() {
    const dotEl = $id('mini-room-dot');
    if (!dotEl || !$id('mini-streamer-name') || !$id('mini-live-duration')) return;
    const isConn = Boolean(state.room.connected && state.room.room_id > 0), isLive = Boolean(isConn && state.room.is_live);
    dotEl.className = `status-dot ${!isConn ? 'dot-off' : !isLive ? 'dot-yellow' : 'dot-green'}`;
    const nameText = !isConn ? t('mini.disconnected') : state.room.room_uname || String(state.room.room_id);
    const durText = !isConn ? '' : isLive ? formatLiveDuration(state.room.live_start_time) : t('mini.standby');
    syncFields({ 'mini-streamer-name': { text: nameText }, 'mini-live-duration': { text: durText, hidden: !isConn, classes: { 'is-live': isLive } } });
    syncMiniDurationTimer();

    const fam = getComputedStyle(document.body).fontFamily || 'sans-serif';
    const raw = Math.ceil(55 + (isConn ? 18 : 9) + measureMiniTextWidth(nameText, `500 12px ${fam}`) + (isConn ? measureMiniTextWidth(durText, `500 11px ${fam}`) : 0));
    const width = Math.max(MINI_CAPSULE_MIN_WIDTH, Math.min(MINI_CAPSULE_MAX_WIDTH, raw));
    if (state.isMiniMode && invoke && width !== state.lastSyncedMiniWidth) {
        state.lastSyncedMiniWidth = width;
        invoke('set_panel_mini_width', { width }).catch(console.error);
    }
    return width;
}

export function syncPinUiState() {
    syncFields({ 'pin-btn': { title: t('panel.pin_title'), attrs: { 'aria-label': t('panel.pin_title') } }, 'mini-capsule': { title: t('mini.expand_title'), attrs: { 'aria-label': t('mini.expand_title') } } });
    updateMiniCapsuleDisplay();
}

export async function setMiniMode(enabled) {
    const next = Boolean(enabled), podEl = document.querySelector('.pod-container'), miniEl = $id('mini-capsule');
    if (!invoke || state.miniModeTransitioning || next === state.isMiniMode || !podEl || !miniEl) return;
    const applyVisual = (on) => { podEl.classList.toggle('hidden', on); miniEl.classList.toggle('hidden', !on); };
    state.miniModeTransitioning = true;
    try {
        if (next) {
            hideAllDropdownMenusOnly(); state.danmakuBarOpSeq++;
            if (state.isDanmakuBarOpen) { $id('danmaku-bar')?.classList.add('hidden'); $id('danmaku-input')?.blur(); state.isDanmakuBarOpen = false; syncDanmakuUiState(); }
            const r = $id('room-input'); if (document.activeElement === r) r.blur();
            const width = updateMiniCapsuleDisplay() ?? 220;
            state.isMiniMode = true; state.lastSyncedMiniWidth = width; applyVisual(true); syncMiniDurationTimer();
            await invoke('set_panel_mini_mode', { enabled: true, width });
        } else {
            clearMiniGesture(); state.isMiniMode = false; state.lastSyncedMiniWidth = null; syncMiniDurationTimer();
            await invoke('set_panel_mini_mode', { enabled: false, width: null });
            applyVisual(false); state.lastSyncedPanelHeight = state.lastSyncedPanelMinWidth = null; scheduleSyncPanelMinWidth();
        }
    } catch (err) {
        console.error('Failed to toggle mini capsule mode:', err);
        state.isMiniMode = !next; if (next) state.lastSyncedMiniWidth = null;
        applyVisual(state.isMiniMode); syncMiniDurationTimer(); showToast(t('toast.error_prefix', { error: String(err) }));
    } finally { state.miniModeTransitioning = false; }
}

export function bindMiniModeEvents() {
    $id('pin-btn')?.addEventListener('click', () => setMiniMode(true));
    const miniEl = $id('mini-capsule');
    miniEl?.addEventListener('pointerdown', (e) => {
        if (!state.isMiniMode || state.miniModeTransitioning || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault(); clearMiniGesture();
        const { pointerId: pid, screenX: sx, screenY: sy } = e, isMouse = e.pointerType === 'mouse' || !e.pointerType;
        let dragged = false;
        const onMove = (ev) => {
            if (ev.pointerId !== pid || dragged || Math.hypot(ev.screenX - sx, ev.screenY - sy) < MINI_DRAG_THRESHOLD_PX) return;
            dragged = true; clearMiniGesture();
            isMouse ? Promise.resolve(startPanelDragging()).catch(console.error) : startPointerPanelMove(miniEl, e);
        };
        const onUp = (ev) => { if (ev.pointerId === pid) { const expand = !dragged; clearMiniGesture(); if (expand && state.isMiniMode) setMiniMode(false); } };
        const onCancel = (ev) => { if (ev?.pointerId === undefined || ev.pointerId === pid) clearMiniGesture(); };
        miniGesture = [onMove, onUp, onCancel];
        ['pointermove', 'pointerup', 'pointercancel'].forEach((ev, i) => window.addEventListener(ev, miniGesture[i]));
    });
    miniEl?.addEventListener('keydown', (e) => { if (state.isMiniMode && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setMiniMode(false); } });
}
