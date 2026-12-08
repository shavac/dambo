export const MINI_CAPSULE_MIN_WIDTH = 150;
export const MINI_CAPSULE_MAX_WIDTH = 300;
export const MINI_DRAG_THRESHOLD_PX = 4;

export const PANEL_BASE_MIN_WIDTH = 520;
export const PANEL_MAX_WIDTH = 860;
export const PANEL_COLLAPSED_HEIGHT = 56;
export const INPUT_BAR_LOGICAL_HEIGHT = 52;
export const PANEL_EXPANDED_HEIGHT = 440;
export const DANMAKU_COOLDOWN_MS = 1200;
export const MIN_ROOM_PICKER_WIDTH = 136;
export const IS_MACOS = /mac/i.test(navigator.platform || navigator.userAgent || '');

export const DEFAULT_ROOM_STATE = Object.freeze({
    room_id: 0,
    room_uname: '',
    room_title: '',
    is_live: false,
    connected: false,
    live_start_time: null,
});

export const DEFAULT_AUTH_STATE = Object.freeze({
    is_login: false,
    mid: 0,
    uname: '',
});

export const DEFAULT_ACTIVE_PLUGINS = Object.freeze({
    active_scene: 0,
    active_scene_slug: null,
    active_scene_plugin_count: 0,
    active_scene_plugins: [],
    scenes: [],
});

export const state = {
    room: { ...DEFAULT_ROOM_STATE },
    auth: { ...DEFAULT_AUTH_STATE },
    locale: 'en',
    i18nMessages: {},
    plugins: [],
    activeSceneId: 0,
    scenes: [],
    desktopOpenSceneIds: [],
    activePlugins: { ...DEFAULT_ACTIVE_PLUGINS },
    historyRooms: [],
    lastRoomOptions: null,
    recordRawEnabled: false,
    activeRoomLabel: '',
    pendingRoomDraft: null,
    skipNextRoomInputMouseUp: false,
    suppressRoomBlurRevert: false,
    isConnecting: false,
    connectingTimeoutId: null,
    isMiniMode: false,
    miniModeTransitioning: false,
    miniDurationTimer: null,
    lastSyncedMiniWidth: null,
    pendingAclCount: 0,
    expandedRowKey: null,
    qrDrawerOpen: false,
    qrTarget: '__admin__',
    qrPluginPage: 'view',
    qrSelectedIp: '',
    lastQrPayload: null,
    qrFetchSeq: 0,
    lastSyncedPanelMinWidth: PANEL_BASE_MIN_WIDTH,
    minWidthSyncRaf: null,
    baseLogicalHeight: null,
    baseLogicalHeightPromise: null,
    heightSyncSeq: 0,
    lastSyncedPanelHeight: null,
    danmakuBarOpSeq: 0,
    isDanmakuBarOpen: false,
    isSendingDanmaku: false,
    danmakuCooldownUntil: 0,
    danmakuCooldownTimer: null,
};

export function canSendDanmaku() {
    return Boolean(state.auth.is_login && state.room.connected && state.room.room_id > 0);
}

export function getActiveBusinessScene() {
    const sid = Number(state.activeSceneId || 0);
    if (!Number.isFinite(sid) || sid <= 0) return null;
    return state.scenes.find((s) => Number(s.id) === sid) || null;
}

export function getScenePluginDto() {
    return state.plugins.find((p) => p && (p.name === 'canvas' || p.name === 'scene')) || null;
}

export function getSceneActivePluginCount(sceneId) {
    const sid = Number(sceneId || 0);
    if (!Number.isFinite(sid) || sid <= 0) return 0;
    if (state.activePlugins && Array.isArray(state.activePlugins.scenes)) {
        const entry = state.activePlugins.scenes.find((s) => s && Number(s.scene_id) === sid);
        if (entry && typeof entry.active_plugin_count === 'number') {
            return Math.max(0, Math.floor(entry.active_plugin_count));
        }
    }
    const matched = state.scenes.find((s) => s && Number(s.id) === sid);
    if (matched) {
        const raw =
            typeof matched.active_plugin_count === 'number'
                ? matched.active_plugin_count
                : matched.plugin_count;
        return Math.max(0, Math.floor(Number(raw || 0)));
    }
    return 0;
}

export function applyActivePluginsState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    state.activePlugins = {
        ...DEFAULT_ACTIVE_PLUGINS,
        active_scene: Number(snapshot.active_scene || 0),
        active_scene_slug: snapshot.active_scene_slug || null,
        active_scene_plugin_count: Math.max(0, Math.floor(Number(snapshot.active_scene_plugin_count || 0))),
        active_scene_plugins: Array.isArray(snapshot.active_scene_plugins) ? snapshot.active_scene_plugins : [],
        scenes: Array.isArray(snapshot.scenes) ? snapshot.scenes : [],
    };
}

export function getSceneUrlKey(scene) {
    if (!scene) return '';
    return String(scene.url_key || scene.slug || scene.id || '').trim();
}

export function buildSceneCanvasUrl(scene) {
    const baseRaw = getScenePluginDto()?.url || '';
    const base = baseRaw.split('?')[0] || '/canvas/';
    const key = getSceneUrlKey(scene);
    return key ? `${base}?scene=${encodeURIComponent(key)}` : base;
}

export function appendSceneQueryParam(path, sceneId) {
    const sid = Number(sceneId || 0);
    if (!Number.isFinite(sid) || sid <= 0) return path;
    const matched = state.scenes.find((s) => Number(s.id) === sid);
    const key = getSceneUrlKey(matched) || String(sid);
    if (!key) return path;
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}scene=${encodeURIComponent(key)}`;
}
