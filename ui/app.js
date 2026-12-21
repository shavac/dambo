import { state } from './js/state.js';
import { applyI18nAttributes } from './js/ui.js';
import { bindBackendEvents, invoke } from './js/api.js';
import { bindPanelDragAndResize, ensureBaseLogicalHeight, registerMenuHooks, scheduleSyncPanelMinWidth } from './js/panel-window.js';
import { bindRoomEvents, renderHistoryList, renderRoomOptions, setConnectingState, updateAccountDisplay, updateRoomDisplay } from './js/views/room.js';
import { bindPluginHubEvents, closeRolePopover, fetchPendingAclCount, renderPendingAclBadge, renderPlugins } from './js/views/plugins.js';
import { bindQrDrawerEvents, renderQrPayload, setQrDrawerOpen, syncQrViewControls } from './js/views/qr-drawer.js';
import { bindMiniModeEvents, syncPinUiState } from './js/views/mini-mode.js';
import { bindDanmakuAndMoreEvents, setLangSubmenuOpen, syncDanmakuUiState, updateLanguageButtons } from './js/views/danmaku-more.js';

function applyTranslations(payload) {
    applyI18nAttributes(payload);
    updateAccountDisplay(state.auth);
    updateRoomDisplay(state.room, { fromBackendEvent: false });
    renderPendingAclBadge(state.pendingAclCount);
    renderPlugins(state.plugins);
    syncQrViewControls();
    if (state.lastQrPayload) renderQrPayload(state.lastQrPayload);
    updateLanguageButtons(state.locale);
    syncPinUiState();
    state.lastRoomOptions
        ? renderRoomOptions({ ...state.lastRoomOptions, history_rooms: state.historyRooms })
        : renderHistoryList(state.historyRooms);
    scheduleSyncPanelMinWidth();
}

registerMenuHooks({
    onClosePluginMenu: () => { setQrDrawerOpen(false); closeRolePopover(); },
    onCloseMoreMenu: () => setLangSubmenuOpen(false),
    onCloseDanmaku: () => syncDanmakuUiState(),
});

async function hydrateInitialState() {
    if (!invoke) return;
    try {
        await ensureBaseLogicalHeight();
        const [i18nPayload, init, plugins] = await Promise.all([
            invoke('get_i18n'), invoke('get_initial_state'), invoke('get_plugins'),
        ]);
        if (i18nPayload) applyTranslations(i18nPayload);
        if (init) {
            if (!state.room.connected || init.room_state?.connected) updateRoomDisplay(init.room_state, { fromBackendEvent: false });
            setConnectingState(Boolean(init.connecting) && !state.room.connected);
            updateAccountDisplay(init.auth_state);
            renderHistoryList(init.history_rooms || []);
            if (init.role_last_actions && typeof init.role_last_actions === 'object') {
                Object.assign(state.roleLastActions, init.role_last_actions);
            }
        }
        if (Array.isArray(plugins)) renderPlugins(plugins);
        syncPinUiState();
        updateLanguageButtons(state.locale);
        await fetchPendingAclCount();
        scheduleSyncPanelMinWidth();
    } catch (err) { console.error('Failed to hydrate initial UI state:', err); }
}

bindBackendEvents({
    room_state_changed: (p) => p && updateRoomDisplay(p),
    auth_state_changed: (p) => p && updateAccountDisplay(p),
    app_state_changed: (p) => {
        if (!p) return;
        if (Array.isArray(p.room_history)) {
            if (state.lastRoomOptions) state.lastRoomOptions.history_rooms = p.room_history;
            renderHistoryList(p.room_history);
        }
        if (p.role_last_action && typeof p.role_last_action === 'object') {
            Object.assign(state.roleLastActions, p.role_last_action);
        }
    },
    'plugins-updated': (p) => Array.isArray(p) && renderPlugins(p),
    'acl-updated': () => fetchPendingAclCount(),
    'i18n-updated': (p) => p && applyTranslations(p),
});

bindPanelDragAndResize();
bindRoomEvents();
bindPluginHubEvents();
bindQrDrawerEvents();
bindMiniModeEvents();
bindDanmakuAndMoreEvents({ applyTranslations });
document.addEventListener('DOMContentLoaded', hydrateInitialState);
