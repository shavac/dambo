import { canSendDanmaku, DEFAULT_AUTH_STATE, DEFAULT_ROOM_STATE, state } from '../state.js';
import { $id, el, showToast, syncFields, t } from '../ui.js';
import { invoke } from '../api.js';
import { scheduleSyncPanelMinWidth, setDropdownOpen } from '../panel-window.js';
import { setDanmakuBarOpen, syncDanmakuUiState } from './danmaku-more.js';
import { updateMiniCapsuleDisplay } from './mini-mode.js';

export function formatRoomLabel(room) {
    const id = typeof room === 'number' ? room : room?.room_id;
    if (!id || id <= 0) return '';
    const uname = typeof room === 'object' ? room.room_uname || room.uname || '' : '';
    const title = typeof room === 'object' ? room.room_title || room.title || '' : '';
    return `${uname ? `${id}(${uname})` : id}${title ? `: ${title}` : ''}`;
}

export function setConnectingState(connecting) {
    clearTimeout(state.connectingTimeoutId);
    state.connectingTimeoutId = null;
    state.isConnecting = Boolean(connecting);
    if (state.isConnecting) {
        state.connectingTimeoutId = setTimeout(() => { state.connectingTimeoutId = null; if (state.isConnecting) { state.isConnecting = false; syncRoomActionButton(); } }, 15000);
    }
    syncRoomActionButton();
}

export const hasPendingRoomSwitchDraft = () => {
    const draft = ($id('room-input')?.value || '').trim();
    return Boolean(state.room.connected && state.room.room_id > 0 && draft && draft !== state.activeRoomLabel && draft !== String(state.room.room_id));
};

export function syncRoomActionButton() {
    if (!$id('room-switch-btn') || !$id('room-switch-label') || !$id('room-switch-chat-icon')) return;
    const apply = (chatMode, { text = '', connecting = false, disabled = false, active = false, title = '', expanded = false } = {}) => {
        syncFields({
            'room-switch-label': { ...(chatMode ? {} : { text }), hidden: chatMode },
            'room-switch-chat-icon': { hidden: !chatMode },
            'room-switch-btn': { classes: { 'chat-mode': chatMode, active, connecting }, disabled, title, attrs: { 'aria-label': title || text, 'aria-expanded': String(expanded) } },
        });
        scheduleSyncPanelMinWidth();
    };
    if (state.isConnecting) return apply(false, { text: t('panel.connecting'), connecting: true, disabled: true });
    if (!state.room.connected || state.room.room_id <= 0) return apply(false, { text: t('panel.connect') });
    if (hasPendingRoomSwitchDraft()) return apply(false, { text: t('panel.switch') });
    const eligible = canSendDanmaku(), expanded = eligible && state.isDanmakuBarOpen;
    apply(true, { active: expanded, disabled: !eligible, expanded, title: t(eligible ? 'danmaku.toggle_title' : 'danmaku.disabled_not_logged_in') });
}

export function updateRoomDisplay(nextRoom, { fromBackendEvent = true } = {}) {
    const prevId = state.room.room_id, prevConn = state.room.connected;
    state.room = { ...DEFAULT_ROOM_STATE, ...(nextRoom || {}) };
    if (state.room.room_id !== prevId || state.room.connected !== prevConn) state.pendingRoomDraft = null;
    if (fromBackendEvent && state.isConnecting && (state.room.connected || state.room.room_id === 0)) setConnectingState(false);
    const roomDot = $id('room-dot'), roomInput = $id('room-input');
    if (roomDot) roomDot.className = `status-dot ${!state.room.connected ? 'dot-off' : !state.room.is_live ? 'dot-yellow' : 'dot-green'}`;
    state.activeRoomLabel = formatRoomLabel(state.room);
    if (roomInput) {
        roomInput.title = state.activeRoomLabel;
        if (document.activeElement !== roomInput && state.pendingRoomDraft === null) roomInput.value = state.activeRoomLabel;
    }
    syncRoomActionButton(); syncDanmakuUiState(); updateMiniCapsuleDisplay();
}

export function updateAccountDisplay(auth) {
    state.auth = { ...DEFAULT_AUTH_STATE, ...(auth || {}) };
    const dot = $id('account-dot');
    if (dot) dot.className = `status-dot ${state.auth.is_login ? 'dot-green' : 'dot-gray'}`;
    syncFields({ 'account-name': { text: state.auth.is_login ? `@${state.auth.uname || state.auth.mid}` : t('panel.sign_in') } });
    syncDanmakuUiState(); scheduleSyncPanelMinWidth();
}

export const updateRecordRawDisplay = (enabled) => {
    state.recordRawEnabled = Boolean(enabled);
    syncFields({ 'more-record-raw-check': { text: state.recordRawEnabled ? '✓' : '' } });
};

export function restoreRoomInputToActive() {
    const i = $id('room-input');
    if (i) { state.pendingRoomDraft = null; i.value = i.title = state.activeRoomLabel; syncRoomActionButton(); }
}

export function blurRoomInputWithoutRevert() {
    const i = $id('room-input');
    if (!i) return;
    state.suppressRoomBlurRevert = true;
    try { i.blur(); } finally { state.suppressRoomBlurRevert = false; }
}

export async function connectTarget(target) {
    if (!invoke || !target || state.isConnecting) return;
    state.pendingRoomDraft = null; setConnectingState(true);
    try {
        const resolvedId = await invoke('switch_room', { target: String(target) });
        setDropdownOpen(false);
        if (state.room.connected && state.room.room_id === Number(resolvedId)) setConnectingState(false);
    } catch (err) {
        setConnectingState(false);
        console.error('Failed to switch room:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
}

export async function selectAndConnectRoom(roomId) {
    if (!roomId) return;
    const input = $id('room-input'), idStr = String(roomId);
    if (input) { input.value = input.title = idStr; blurRoomInputWithoutRevert(); }
    setDropdownOpen(false); await connectTarget(idStr);
}

const roomMenuItem = (entry) => {
    const id = typeof entry === 'number' ? entry : entry?.room_id, label = formatRoomLabel(entry);
    return el('div', { className: 'menu-item', text: label, title: label, onclick: (e) => { e.stopPropagation(); selectAndConnectRoom(id); } });
};

export function renderHistoryList(historyRooms) {
    state.historyRooms = Array.isArray(historyRooms) ? historyRooms : [];
    const elList = $id('history-rooms-list');
    if (!elList) return;
    if (!state.historyRooms.length) return void elList.replaceChildren(el('div', { className: 'menu-item empty-hint', text: t('panel.history_empty') }));
    elList.replaceChildren(...state.historyRooms.filter((e) => (typeof e === 'number' ? e : e?.room_id)).map((entry) => {
        const roomId = typeof entry === 'number' ? entry : entry.room_id;
        return el('div', { className: 'history-row' }, [
            roomMenuItem(entry),
            el('button', {
                className: 'history-remove-btn', title: t('panel.history_remove'), text: '×',
                onclick: async (e) => {
                    e.stopPropagation();
                    const updated = await invoke?.('remove_history_room', { roomId }).catch(console.error);
                    if (updated) { if (state.lastRoomOptions) state.lastRoomOptions.history_rooms = updated; renderHistoryList(updated); }
                },
            }),
        ]);
    }));
}

export function renderRoomOptions(payload) {
    if (payload) state.lastRoomOptions = payload;
    const myEl = $id('my-room-item'), followEl = $id('following-rooms-list'), my = payload?.my_room, list = payload?.following_live || [];
    if (myEl) {
        const label = my ? formatRoomLabel(my) : '';
        myEl.className = my ? 'menu-item' : 'menu-item empty-hint';
        myEl.textContent = my ? label : t('panel.my_room_empty');
        myEl.title = label;
        myEl.onclick = my ? (e) => { e.stopPropagation(); selectAndConnectRoom(my.room_id); } : null;
    }
    if (followEl) followEl.replaceChildren(...(list.length ? list.map(roomMenuItem) : [el('div', { className: 'menu-item empty-hint', text: t('panel.following_empty') })]));
    if ($id('history-rooms-list')) renderHistoryList(payload?.history_rooms || []);
}

export function bindRoomEvents() {
    const input = $id('room-input'), switchBtn = $id('room-switch-btn');
    input?.addEventListener('focus', () => { state.skipNextRoomInputMouseUp = true; input.select(); });
    input?.addEventListener('mouseup', (e) => { if (state.skipNextRoomInputMouseUp) { state.skipNextRoomInputMouseUp = false; e.preventDefault(); } });
    input?.addEventListener('blur', () => { state.skipNextRoomInputMouseUp = false; if (!state.suppressRoomBlurRevert && !state.isConnecting) restoreRoomInputToActive(); });
    input?.addEventListener('input', () => { state.pendingRoomDraft = input.value; syncRoomActionButton(); });
    input?.addEventListener('keydown', async (e) => {
        state.skipNextRoomInputMouseUp = false;
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault(); setDropdownOpen(false);
            const val = input.value.trim();
            if (val && !state.isConnecting) { blurRoomInputWithoutRevert(); await connectTarget(val); }
        } else if (e.key === 'Escape') { e.preventDefault(); input.blur(); }
    });
    $id('room-dropdown-btn')?.addEventListener('click', () => {
        const willOpen = Boolean($id('room-dropdown-menu')?.classList.contains('hidden'));
        setDropdownOpen(willOpen);
        if (willOpen && invoke) invoke('fetch_room_options').then(renderRoomOptions).catch(console.error);
    });
    ['pointerdown', 'mousedown'].forEach((ev) => switchBtn?.addEventListener(ev, (e) => e.preventDefault()));
    switchBtn?.addEventListener('click', async () => {
        if (!invoke || state.isConnecting) return;
        const val = (input?.value || '').trim();
        if (!state.room.connected || state.room.room_id <= 0) {
            setDropdownOpen(false);
            if (val) { blurRoomInputWithoutRevert(); await connectTarget(val); } else input?.focus();
        } else if (hasPendingRoomSwitchDraft()) {
            setDropdownOpen(false); blurRoomInputWithoutRevert(); await connectTarget(val);
        } else { canSendDanmaku() ? setDanmakuBarOpen(!state.isDanmakuBarOpen) : syncDanmakuUiState(); }
    });
    $id('account-badge')?.addEventListener('click', () => invoke?.('open_qr_login').catch(console.error));
}
