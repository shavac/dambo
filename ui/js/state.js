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
    room_id: 0, room_uname: '', room_title: '', is_live: false, connected: false, live_start_time: null,
});
export const DEFAULT_AUTH_STATE = Object.freeze({ is_login: false, mid: 0, uname: '' });
export const DEFAULT_ACTIVE_PLUGINS = Object.freeze({
    active_scene: 0, active_scene_slug: null, active_scene_plugin_count: 0, active_scene_plugins: [], scenes: [],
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

export const canSendDanmaku = () => Boolean(state.auth.is_login && state.room.connected && state.room.room_id > 0);
export const getScenePluginDto = () => state.plugins.find((p) => p?.name === 'canvas') || null;
export const getSceneUrlKey = (scene) => (scene ? String(scene.url_key || scene.slug || scene.id || '').trim() : '');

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

export function buildSceneCanvasUrl(scene) {
    const base = (getScenePluginDto()?.url || '').split('?')[0] || '/canvas/';
    const key = getSceneUrlKey(scene);
    return key ? `${base}?scene=${encodeURIComponent(key)}` : base;
}

export function appendSceneQueryParam(path, sceneId) {
    const sid = Number(sceneId || 0);
    if (!Number.isFinite(sid) || sid <= 0) return path;
    const key = getSceneUrlKey(state.scenes.find((s) => Number(s.id) === sid)) || String(sid);
    return key ? `${path}${path.includes('?') ? '&' : '?'}scene=${encodeURIComponent(key)}` : path;
}
