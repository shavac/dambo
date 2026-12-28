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

export const state = {
    room: { ...DEFAULT_ROOM_STATE },
    auth: { ...DEFAULT_AUTH_STATE },
    locale: 'en',
    i18nMessages: {},
    plugins: [],
    roleLastActions: { display: 'overlay', input: 'overlay', control: 'overlay' },
    historyRooms: [],
    lastRoomOptions: null,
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
    suppressBlurCloseUntil: 0,
    popoverOpen: false,
    popoverCtx: null, // { pluginName, preset, role, displayName, path, includeToken }
    popoverSelectedIp: '',
    popoverPayload: null,
    popoverFetchSeq: 0,
    qrDrawerOpen: false,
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

export function buildRolePath(pluginName, role, preset) {
    const suffix = role === 'input' ? '/i' : role === 'control' ? '/c' : role === 'settings' ? '/s' : '/';
    const base = `/${encodeURIComponent(pluginName)}${suffix}`;
    const p = String(preset || '').trim();
    return p && p !== 'default' ? `${base}?preset=${encodeURIComponent(p)}` : base;
}
