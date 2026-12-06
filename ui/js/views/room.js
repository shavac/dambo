import { canSendDanmaku, DEFAULT_AUTH_STATE, DEFAULT_ROOM_STATE, state } from '../state.js';
import { $id, el, showToast, syncFields, t } from '../ui.js';
import { invoke } from '../api.js';
import { scheduleSyncPanelMinWidth, setDropdownOpen } from '../panel-window.js';
import { setDanmakuBarOpen, syncDanmakuUiState } from './danmaku-more.js';
import { updateMiniCapsuleDisplay } from './mini-mode.js';

export function formatRoomLabel(room) {
    if (!room || room.room_id <= 0) return '';
    const head = room.room_uname ? `${room.room_id}(${room.room_uname})` : `${room.room_id}`;
    return room.room_title ? `${head}: ${room.room_title}` : head;
}

export function setConnectingState(connecting) {
    if (state.connectingTimeoutId !== null) {
        clearTimeout(state.connectingTimeoutId);
        state.connectingTimeoutId = null;
    }
    state.isConnecting = Boolean(connecting);
    if (state.isConnecting) {
        state.connectingTimeoutId = setTimeout(() => {
            state.connectingTimeoutId = null;
            if (state.isConnecting) {
                state.isConnecting = false;
                syncRoomActionButton();
            }
        }, 15000);
    }
    syncRoomActionButton();
}

export function hasPendingRoomSwitchDraft() {
    const draft = ($id('room-input')?.value || '').trim();
    return Boolean(
        state.room.connected &&
            state.room.room_id > 0 &&
            draft &&
            draft !== state.activeRoomLabel &&
            draft !== String(state.room.room_id)
    );
}

export function syncRoomActionButton() {
    if (!$id('room-switch-btn') || !$id('room-switch-label') || !$id('room-switch-chat-icon')) return;

    const setTextMode = (text, { connecting = false, disabled = false, title = '' } = {}) => {
        syncFields({
            'room-switch-label': { text, hidden: false },
            'room-switch-chat-icon': { hidden: true },
            'room-switch-btn': {
                classes: { 'chat-mode': false, active: false, connecting },
                disabled,
                title,
                attrs: { 'aria-label': title || text, 'aria-expanded': 'false' },
            },
        });
        scheduleSyncPanelMinWidth();
    };

    if (state.isConnecting) return setTextMode(t('panel.connecting'), { connecting: true, disabled: true });
    if (!state.room.connected || state.room.room_id <= 0) return setTextMode(t('panel.connect'));
    if (hasPendingRoomSwitchDraft()) return setTextMode(t('panel.switch'));

    const eligible = canSendDanmaku();
    const expanded = eligible && state.isDanmakuBarOpen;
    const title = t(eligible ? 'danmaku.toggle_title' : 'danmaku.disabled_not_logged_in');
    syncFields({
        'room-switch-label': { hidden: true },
        'room-switch-chat-icon': { hidden: false },
        'room-switch-btn': {
            classes: { 'chat-mode': true, connecting: false, active: expanded },
            disabled: !eligible,
            title,
            attrs: { 'aria-label': title, 'aria-expanded': String(expanded) },
        },
    });
    scheduleSyncPanelMinWidth();
}

export function updateRoomDisplay(nextRoom, { fromBackendEvent = true } = {}) {
    const prevRoomId = state.room.room_id;
    const prevConnected = state.room.connected;
    state.room = { ...DEFAULT_ROOM_STATE, ...(nextRoom || {}) };
    if (state.room.room_id !== prevRoomId || state.room.connected !== prevConnected) {
        state.pendingRoomDraft = null;
    }
    if (fromBackendEvent && state.isConnecting && (state.room.connected || state.room.room_id === 0)) {
        setConnectingState(false);
    }

    const roomDot = $id('room-dot');
    const roomInput = $id('room-input');
    if (roomDot) {
        roomDot.className = `status-dot ${!state.room.connected ? 'dot-off' : !state.room.is_live ? 'dot-yellow' : 'dot-green'}`;
    }

    state.activeRoomLabel = formatRoomLabel(state.room);
    if (roomInput) {
        roomInput.title = state.activeRoomLabel;
        if (document.activeElement !== roomInput && state.pendingRoomDraft === null) {
            roomInput.value = state.activeRoomLabel;
        }
    }
    syncRoomActionButton();
    syncDanmakuUiState();
    updateMiniCapsuleDisplay();
}

export function updateAccountDisplay(auth) {
    state.auth = { ...DEFAULT_AUTH_STATE, ...(auth || {}) };
    const accountDot = $id('account-dot');
    if (accountDot) {
        accountDot.className = `status-dot ${state.auth.is_login ? 'dot-green' : 'dot-gray'}`;
    }
    syncFields({
        'account-name': {
            text: state.auth.is_login
                ? state.auth.uname
                    ? `@${state.auth.uname}`
                    : `@${state.auth.mid}`
                : t('panel.sign_in'),
        },
    });
    syncDanmakuUiState();
    scheduleSyncPanelMinWidth();
}

export function updateRecordRawDisplay(enabled) {
    state.recordRawEnabled = Boolean(enabled);
    syncFields({ 'more-record-raw-check': { text: state.recordRawEnabled ? '✓' : '' } });
}

export function restoreRoomInputToActive() {
    const roomInputEl = $id('room-input');
    if (!roomInputEl) return;
    state.pendingRoomDraft = null;
    roomInputEl.value = state.activeRoomLabel;
    roomInputEl.title = state.activeRoomLabel;
    syncRoomActionButton();
}

export function blurRoomInputWithoutRevert() {
    const roomInputEl = $id('room-input');
    if (!roomInputEl) return;
    state.suppressRoomBlurRevert = true;
    try {
        roomInputEl.blur();
    } finally {
        state.suppressRoomBlurRevert = false;
    }
}

export async function connectTarget(target) {
    if (!invoke || !target || state.isConnecting) return;
    state.pendingRoomDraft = null;
    setConnectingState(true);
    try {
        const resolvedId = await invoke('switch_room', { target: String(target) });
        setDropdownOpen(false);
        if (state.room.connected && state.room.room_id === Number(resolvedId)) {
            setConnectingState(false);
        }
    } catch (err) {
        setConnectingState(false);
        console.error('Failed to switch room:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
}

export async function selectAndConnectRoom(roomId) {
    if (!roomId) return;
    const roomInput = $id('room-input');
    const idStr = String(roomId);
    if (roomInput) {
        roomInput.value = idStr;
        roomInput.title = idStr;
        blurRoomInputWithoutRevert();
    }
    setDropdownOpen(false);
    await connectTarget(idStr);
}

export function renderHistoryList(historyRooms) {
    state.historyRooms = Array.isArray(historyRooms) ? historyRooms : [];
    const historyEl = $id('history-rooms-list');
    if (!historyEl) return;
    historyEl.replaceChildren();

    if (state.historyRooms.length === 0) {
        historyEl.appendChild(el('div', { className: 'menu-item empty-hint', text: t('panel.history_empty') }));
        return;
    }

    state.historyRooms.forEach((entry) => {
        const roomId = typeof entry === 'number' ? entry : entry?.room_id;
        if (!roomId) return;
        const uname = typeof entry === 'object' ? entry.uname || '' : '';
        const title = typeof entry === 'object' ? entry.title || '' : '';
        const head = uname ? `${roomId}(${uname})` : `${roomId}`;
        const text = title ? `${head}: ${title}` : head;

        historyEl.appendChild(
            el('div', { className: 'history-row' }, [
                el('div', {
                    className: 'menu-item',
                    text,
                    title: text,
                    onclick: (e) => {
                        e.stopPropagation();
                        selectAndConnectRoom(roomId);
                    },
                }),
                el('button', {
                    className: 'history-remove-btn',
                    title: t('panel.history_remove'),
                    text: '×',
                    onclick: async (e) => {
                        e.stopPropagation();
                        if (!invoke) return;
                        try {
                            const updated = await invoke('remove_history_room', { roomId });
                            if (state.lastRoomOptions) state.lastRoomOptions.history_rooms = updated;
                            renderHistoryList(updated);
                        } catch (err) {
                            console.error('Failed to remove history room:', err);
                        }
                    },
                }),
            ])
        );
    });
}

export function renderRoomOptions(payload) {
    if (payload) state.lastRoomOptions = payload;
    const myRoomEl = $id('my-room-item');
    const followingEl = $id('following-rooms-list');

    if (myRoomEl) {
        if (payload?.my_room) {
            const label = `${payload.my_room.room_id}(${payload.my_room.room_uname})${payload.my_room.title ? ': ' + payload.my_room.title : ''}`;
            myRoomEl.className = 'menu-item';
            myRoomEl.textContent = label;
            myRoomEl.title = label;
            myRoomEl.onclick = (e) => {
                e.stopPropagation();
                selectAndConnectRoom(payload.my_room.room_id);
            };
        } else {
            myRoomEl.className = 'menu-item empty-hint';
            myRoomEl.textContent = t('panel.my_room_empty');
            myRoomEl.title = '';
            myRoomEl.onclick = null;
        }
    }

    if (followingEl) {
        followingEl.replaceChildren();
        const list = payload?.following_live || [];
        if (list.length === 0) {
            followingEl.appendChild(el('div', { className: 'menu-item empty-hint', text: t('panel.following_empty') }));
        } else {
            list.forEach((item) => {
                const label = `${item.room_id}(${item.room_uname})${item.title ? ': ' + item.title : ''}`;
                followingEl.appendChild(
                    el('div', {
                        className: 'menu-item',
                        text: label,
                        title: label,
                        onclick: (e) => {
                            e.stopPropagation();
                            selectAndConnectRoom(item.room_id);
                        },
                    })
                );
            });
        }
    }

    if ($id('history-rooms-list')) {
        renderHistoryList(payload?.history_rooms || []);
    }
}

export function bindRoomEvents() {
    const roomInputEl = $id('room-input');
    const roomSwitchBtnEl = $id('room-switch-btn');

    roomInputEl?.addEventListener('focus', () => {
        state.skipNextRoomInputMouseUp = true;
        roomInputEl.select();
    });
    roomInputEl?.addEventListener('mouseup', (e) => {
        if (state.skipNextRoomInputMouseUp) {
            state.skipNextRoomInputMouseUp = false;
            e.preventDefault();
        }
    });
    roomInputEl?.addEventListener('blur', () => {
        state.skipNextRoomInputMouseUp = false;
        if (!state.suppressRoomBlurRevert && !state.isConnecting) restoreRoomInputToActive();
    });
    roomInputEl?.addEventListener('input', () => {
        state.pendingRoomDraft = roomInputEl.value;
        syncRoomActionButton();
    });
    roomInputEl?.addEventListener('keydown', async (e) => {
        state.skipNextRoomInputMouseUp = false;
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            const input = roomInputEl.value.trim();
            setDropdownOpen(false);
            if (input && !state.isConnecting) {
                blurRoomInputWithoutRevert();
                await connectTarget(input);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            roomInputEl.blur();
        }
    });

    $id('room-dropdown-btn')?.addEventListener('click', async () => {
        const menu = $id('room-dropdown-menu');
        const willOpen = menu ? menu.classList.contains('hidden') : false;
        setDropdownOpen(willOpen);
        if (willOpen && invoke) {
            try {
                renderRoomOptions(await invoke('fetch_room_options'));
            } catch (err) {
                console.error('Failed to fetch room options:', err);
            }
        }
    });

    const preventFocusSteal = (e) => e.preventDefault();
    roomSwitchBtnEl?.addEventListener('pointerdown', preventFocusSteal);
    roomSwitchBtnEl?.addEventListener('mousedown', preventFocusSteal);
    roomSwitchBtnEl?.addEventListener('click', async () => {
        if (!invoke || state.isConnecting) return;
        const input = (roomInputEl?.value || '').trim();
        const isConnectedRoom = Boolean(state.room.connected && state.room.room_id > 0);
        if (!isConnectedRoom) {
            setDropdownOpen(false);
            if (input) {
                blurRoomInputWithoutRevert();
                await connectTarget(input);
            } else {
                roomInputEl?.focus();
            }
            return;
        }
        if (hasPendingRoomSwitchDraft()) {
            setDropdownOpen(false);
            blurRoomInputWithoutRevert();
            await connectTarget(input);
            return;
        }
        if (!canSendDanmaku()) {
            syncDanmakuUiState();
            return;
        }
        setDanmakuBarOpen(!state.isDanmakuBarOpen);
    });

    $id('account-badge')?.addEventListener('click', () => {
        if (invoke) invoke('open_qr_login').catch(console.error);
    });
}
