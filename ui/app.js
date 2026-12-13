import { applyActivePluginsState, state } from './js/state.js';
import { applyI18nAttributes } from './js/ui.js';
import { bindBackendEvents, invoke } from './js/api.js';
import { bindPanelDragAndResize, ensureBaseLogicalHeight, registerMenuHooks, scheduleSyncPanelMinWidth } from './js/panel-window.js';
import { bindRoomEvents, renderHistoryList, renderRoomOptions, setConnectingState, updateAccountDisplay, updateRecordRawDisplay, updateRoomDisplay } from './js/views/room.js';
import { bindSceneHubEvents, renderScenes } from './js/views/scene-hub.js';
import { bindPluginHubEvents, fetchPendingAclCount, renderPendingAclBadge, renderPlugins } from './js/views/plugins.js';
import { bindQrDrawerEvents, fetchPluginQrUrls, renderQrPayload, setQrDrawerOpen, syncQrViewControls } from './js/views/qr-drawer.js';
import { bindMiniModeEvents, syncPinUiState } from './js/views/mini-mode.js';
import { bindDanmakuAndMoreEvents, setLangSubmenuOpen, syncDanmakuUiState, updateLanguageButtons } from './js/views/danmaku-more.js';

function applyTranslations(payload) {
    applyI18nAttributes(payload);
    updateAccountDisplay(state.auth);
    updateRoomDisplay(state.room, { fromBackendEvent: false });
    renderPendingAclBadge(state.pendingAclCount);
    renderScenes({ active_scene: state.activeSceneId, scenes: state.scenes });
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
    onClosePluginMenu: () => setQrDrawerOpen(false),
    onCloseMoreMenu: () => setLangSubmenuOpen(false),
    onCloseDanmaku: () => syncDanmakuUiState(),
});

async function hydrateInitialState() {
    if (!invoke) return;
    try {
        await ensureBaseLogicalHeight();
        const [i18nPayload, init, plugins, scenesPayload, activePluginsPayload] = await Promise.all([
            invoke('get_i18n'), invoke('get_initial_state'), invoke('get_plugins'),
            invoke('get_scenes').catch(() => null), invoke('get_active_plugins').catch(() => null),
        ]);
        if (i18nPayload) applyTranslations(i18nPayload);
        if (init) {
            if (!state.room.connected || init.room_state?.connected) updateRoomDisplay(init.room_state, { fromBackendEvent: false });
            setConnectingState(Boolean(init.connecting) && !state.room.connected);
            updateAccountDisplay(init.auth_state);
            renderHistoryList(init.history_rooms || []);
            updateRecordRawDisplay(init.record_raw);
        }
        if (activePluginsPayload) applyActivePluginsState(activePluginsPayload);
        if (scenesPayload) renderScenes(scenesPayload);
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
        if (typeof p.record_raw === 'boolean') updateRecordRawDisplay(p.record_raw);
    },
    'plugins-updated': (p) => Array.isArray(p) && renderPlugins(p),
    'scenes-updated': (p) => {
        if (!p) return;
        renderScenes(p);
        renderPlugins(state.plugins);
        if (state.qrDrawerOpen) fetchPluginQrUrls();
    },
    'active-plugins-updated': (p) => {
        if (!p) return;
        applyActivePluginsState(p);
        renderScenes();
        renderPlugins(state.plugins);
    },
    'acl-updated': () => fetchPendingAclCount(),
    'i18n-updated': (p) => p && applyTranslations(p),
});

bindPanelDragAndResize();
bindRoomEvents();
bindSceneHubEvents();
bindPluginHubEvents();
bindQrDrawerEvents();
bindMiniModeEvents();
bindDanmakuAndMoreEvents({ applyTranslations });
document.addEventListener('DOMContentLoaded', hydrateInitialState);
