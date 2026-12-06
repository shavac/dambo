const invoke = window.__TAURI__?.core?.invoke || window.__TAURI__?.invoke;
const listen = window.__TAURI__?.event?.listen;

let currentRoomState = {
    room_id: 0,
    room_uname: "",
    room_title: "",
    is_live: false,
    connected: false,
    live_start_time: null,
};

let currentAuthState = {
    is_login: false,
    mid: 0,
    uname: "",
};

let currentLocale = "en";
let i18nMessages = {};
let pluginList = [];
let activeSceneId = 0;
let sceneList = [];
let activePluginsState = {
    active_scene: 0,
    active_scene_slug: null,
    active_scene_plugin_count: 0,
    active_scene_plugins: [],
    scenes: [],
};
let sceneCopyResetTimer = null;
let sceneListExpanded = false;
let currentHistoryRooms = [];
let lastRoomOptions = null;
let recordRawEnabled = false;
let activeRoomLabel = "";
let pendingRoomDraft = null;
let skipNextRoomInputMouseUp = false;
let suppressRoomBlurRevert = false;
let isConnecting = false;
let connectingTimeoutId = null;
let isMiniMode = false;
let miniModeTransitioning = false;
let miniDurationTimer = null;
let lastSyncedMiniWidth = null;
let miniMeasureCtx = null;
const MINI_CAPSULE_MIN_WIDTH = 150;
const MINI_CAPSULE_MAX_WIDTH = 300;
const MINI_DRAG_THRESHOLD_PX = 4;
let toastTimer = null;
let pendingAclCount = 0;
let expandedPluginName = null;
let qrDrawerOpen = false;
let qrTarget = "__admin__";
let qrPluginPage = "view";
let qrSelectedIp = "";
let lastQrPayload = null;
let qrFetchSeq = 0;

function t(key, vars) {
    let text = i18nMessages[key] || key;
    if (vars && typeof vars === 'object') {
        Object.entries(vars).forEach(([k, v]) => {
            text = text.replaceAll(`{${k}}`, String(v));
        });
    }
    return text;
}

function showToast(text) {
    const el = document.getElementById('toast-banner');
    if (!el || !text) return;
    el.innerText = text;
    el.classList.remove('hidden');
    if (toastTimer !== null) {
        clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
        el.classList.add('hidden');
        toastTimer = null;
    }, 1800);
}

const PANEL_BASE_MIN_WIDTH = 520;
const PANEL_MAX_WIDTH = 860;
const PANEL_COLLAPSED_HEIGHT = 56;
const INPUT_BAR_LOGICAL_HEIGHT = 52;
const PANEL_EXPANDED_HEIGHT = 440;
const DANMAKU_COOLDOWN_MS = 1200;
const MIN_ROOM_PICKER_WIDTH = 136;
const IS_MACOS = /mac/i.test(navigator.platform || navigator.userAgent || '');
let lastSyncedPanelMinWidth = PANEL_BASE_MIN_WIDTH;
let minWidthSyncRaf = null;
let baseLogicalHeight = null;
let baseLogicalHeightPromise = null;
let heightSyncSeq = 0;
let danmakuBarOpSeq = 0;
let isDanmakuBarOpen = false;
let isSendingDanmaku = false;
let danmakuCooldownUntil = 0;
let danmakuCooldownTimer = null;

function sumOuterWidths(elements) {
    return elements.reduce((sum, el) => {
        return el ? sum + el.getBoundingClientRect().width : sum;
    }, 0);
}

function horizontalBoxChrome(el) {
    if (!el) return 0;
    const cs = window.getComputedStyle(el);
    return (
        parseFloat(cs.paddingLeft || '0') +
        parseFloat(cs.paddingRight || '0') +
        parseFloat(cs.borderLeftWidth || '0') +
        parseFloat(cs.borderRightWidth || '0')
    );
}

function computeRequiredMinPanelWidth() {
    const pod = document.querySelector('.pod-container');
    const podContent = document.querySelector('.pod-content');
    const dragHandle = document.getElementById('drag-handle');
    const accountBadge = document.getElementById('account-badge');
    const roomSwitchBtn = document.getElementById('room-switch-btn');
    const pluginGroup = document.querySelector('.plugin-menu-group');
    const moreGroup = document.querySelector('.more-menu-group');
    const winControls = document.querySelector('.win-controls');
    const resizeHandleRight = document.getElementById('resize-handle-right');
    const dividers = Array.from(document.querySelectorAll('.pod-content > .divider'));
    const roomSelectorGroup = document.querySelector('.room-selector-group');
    if (!pod || !podContent || !accountBadge) return PANEL_BASE_MIN_WIDTH;

    const fixedWidth = sumOuterWidths([
        dragHandle,
        accountBadge,
        ...dividers,
        roomSwitchBtn,
        pluginGroup,
        moreGroup,
        winControls,
        resizeHandleRight,
    ]);

    const podStyle = window.getComputedStyle(pod);
    const podContentStyle = window.getComputedStyle(podContent);
    const roomGroupStyle = roomSelectorGroup ? window.getComputedStyle(roomSelectorGroup) : null;
    const podGap = parseFloat(podStyle.columnGap || podStyle.gap || '8') || 0;
    const contentGap = parseFloat(podContentStyle.columnGap || podContentStyle.gap || '6') || 0;
    const roomGap = roomGroupStyle
        ? parseFloat(roomGroupStyle.columnGap || roomGroupStyle.gap || '6') || 0
        : 6;
    const podChildCount = pod.children.length;
    const contentChildCount = podContent.children.length;
    const totalGaps =
        Math.max(0, podChildCount - 1) * podGap +
        Math.max(0, contentChildCount - 1) * contentGap +
        roomGap;
    const totalChrome = horizontalBoxChrome(document.body) + horizontalBoxChrome(pod);

    const required = Math.ceil(fixedWidth + totalGaps + totalChrome + MIN_ROOM_PICKER_WIDTH + 6);
    return Math.max(PANEL_BASE_MIN_WIDTH, required);
}

function scheduleSyncPanelMinWidth() {
    if (!invoke || isMiniMode) return;
    if (minWidthSyncRaf !== null) {
        cancelAnimationFrame(minWidthSyncRaf);
    }
    minWidthSyncRaf = requestAnimationFrame(() => {
        minWidthSyncRaf = null;
        if (isMiniMode) return;
        const required = computeRequiredMinPanelWidth();
        if (required !== lastSyncedPanelMinWidth) {
            lastSyncedPanelMinWidth = required;
            invoke('sync_panel_min_width', { minWidth: required }).catch(console.error);
        }
    });
}

function applyTranslations(payload) {
    if (payload && payload.locale) {
        currentLocale = payload.locale;
    }
    if (payload && payload.messages) {
        i18nMessages = payload.messages;
    }

    document.documentElement.lang = currentLocale;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.getAttribute('data-i18n');
        if (key) {
            el.innerText = t(key);
        }
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
        const key = el.getAttribute('data-i18n-placeholder');
        if (key) {
            el.placeholder = t(key);
        }
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
        const key = el.getAttribute('data-i18n-title');
        if (key) {
            el.title = t(key);
        }
    });

    updateAccountDisplay(currentAuthState);
    updateRoomDisplay(currentRoomState, { fromBackendEvent: false });
    renderPendingAclBadge(pendingAclCount);
    renderScenes({ active_scene: activeSceneId, scenes: sceneList });
    renderPlugins(pluginList);
    syncQrViewControls();
    if (lastQrPayload) {
        renderQrPayload(lastQrPayload);
    }
    updateLanguageButtons(currentLocale);
    syncPinUiState();
    if (lastRoomOptions) {
        renderRoomOptions({ ...lastRoomOptions, history_rooms: currentHistoryRooms });
    } else {
        renderHistoryList(currentHistoryRooms);
    }
    scheduleSyncPanelMinWidth();
}

function formatRoomLabel(state) {
    if (!state || state.room_id <= 0) return "";
    const head = state.room_uname ? `${state.room_id}(${state.room_uname})` : `${state.room_id}`;
    return state.room_title ? `${head}: ${state.room_title}` : head;
}

function setConnectingState(connecting) {
    if (connectingTimeoutId !== null) {
        clearTimeout(connectingTimeoutId);
        connectingTimeoutId = null;
    }
    isConnecting = Boolean(connecting);
    if (isConnecting) {
        connectingTimeoutId = setTimeout(() => {
            connectingTimeoutId = null;
            if (isConnecting) {
                isConnecting = false;
                syncRoomActionButton();
            }
        }, 15000);
    }
    syncRoomActionButton();
}

function hasPendingRoomSwitchDraft() {
    const roomInput = document.getElementById('room-input');
    const draft = (roomInput?.value || '').trim();
    return Boolean(
        currentRoomState.connected &&
        currentRoomState.room_id > 0 &&
        draft &&
        draft !== activeRoomLabel &&
        draft !== String(currentRoomState.room_id)
    );
}

function syncRoomActionButton() {
    const roomSwitchBtn = document.getElementById('room-switch-btn');
    const labelEl = document.getElementById('room-switch-label');
    const chatIconEl = document.getElementById('room-switch-chat-icon');
    if (!roomSwitchBtn || !labelEl || !chatIconEl) return;

    const setTextMode = (text, { connecting = false, disabled = false, title = '' } = {}) => {
        labelEl.textContent = text;
        labelEl.classList.remove('hidden');
        chatIconEl.classList.add('hidden');
        roomSwitchBtn.classList.remove('chat-mode', 'active');
        roomSwitchBtn.classList.toggle('connecting', connecting);
        roomSwitchBtn.disabled = disabled;
        roomSwitchBtn.title = title;
        roomSwitchBtn.setAttribute('aria-label', title || text);
        roomSwitchBtn.setAttribute('aria-expanded', 'false');
    };

    if (isConnecting) {
        setTextMode(t('panel.connecting'), { connecting: true, disabled: true });
        scheduleSyncPanelMinWidth();
        return;
    }

    if (!currentRoomState.connected || currentRoomState.room_id <= 0) {
        setTextMode(t('panel.connect'));
        scheduleSyncPanelMinWidth();
        return;
    }

    if (hasPendingRoomSwitchDraft()) {
        setTextMode(t('panel.switch'));
        scheduleSyncPanelMinWidth();
        return;
    }

    const eligible = canSendDanmaku();
    const expanded = eligible && isDanmakuBarOpen;
    const title = eligible ? t('danmaku.toggle_title') : t('danmaku.disabled_not_logged_in');
    labelEl.classList.add('hidden');
    chatIconEl.classList.remove('hidden');
    roomSwitchBtn.classList.add('chat-mode');
    roomSwitchBtn.classList.remove('connecting');
    roomSwitchBtn.classList.toggle('active', expanded);
    roomSwitchBtn.disabled = !eligible;
    roomSwitchBtn.title = title;
    roomSwitchBtn.setAttribute('aria-label', title);
    roomSwitchBtn.setAttribute('aria-expanded', String(expanded));
    scheduleSyncPanelMinWidth();
}

function updateRoomDisplay(state, { fromBackendEvent = true } = {}) {
    const prevRoomId = currentRoomState.room_id;
    const prevConnected = currentRoomState.connected;
    currentRoomState = state;
    if (state.room_id !== prevRoomId || state.connected !== prevConnected) {
        pendingRoomDraft = null;
    }
    if (fromBackendEvent && isConnecting && (state.connected || state.room_id === 0)) {
        setConnectingState(false);
    }

    const roomDot = document.getElementById('room-dot');
    const roomInput = document.getElementById('room-input');

    roomDot.className = 'status-dot';
    if (!state.connected) {
        roomDot.classList.add('dot-off');
    } else if (!state.is_live) {
        roomDot.classList.add('dot-yellow');
    } else {
        roomDot.classList.add('dot-green');
    }

    activeRoomLabel = formatRoomLabel(state);
    roomInput.title = activeRoomLabel;
    if (document.activeElement !== roomInput && pendingRoomDraft === null) {
        roomInput.value = activeRoomLabel;
    }
    syncRoomActionButton();
    syncDanmakuUiState();
    updateMiniCapsuleDisplay();
}

function updateAccountDisplay(auth) {
    currentAuthState = auth || { is_login: false, mid: 0, uname: "" };
    const accountDot = document.getElementById('account-dot');
    const accountName = document.getElementById('account-name');

    accountDot.className = 'status-dot';
    if (currentAuthState.is_login) {
        accountDot.classList.add('dot-green');
        accountName.innerText = currentAuthState.uname
            ? `@${currentAuthState.uname}`
            : `@${currentAuthState.mid}`;
    } else {
        accountDot.classList.add('dot-gray');
        accountName.innerText = t('panel.sign_in');
    }

    syncDanmakuUiState();
    scheduleSyncPanelMinWidth();
}

function updateRecordRawDisplay(enabled) {
    recordRawEnabled = Boolean(enabled);
    const check = document.getElementById('more-record-raw-check');
    if (check) {
        check.innerText = recordRawEnabled ? '✓' : '';
    }
}

function createSvgIcon(size, specs) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    specs.forEach(([tag, attrs]) => {
        const node = document.createElementNS(ns, tag);
        Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
        svg.appendChild(node);
    });
    return svg;
}

function formatSceneDisplayName(scene) {
    if (!scene || Number(scene.id) <= 0) {
        return t('scene.unselected');
    }
    if (
        scene.preset_key === 'chat' ||
        scene.preset_key === 'game' ||
        scene.preset_key === 'singing' ||
        scene.preset_key === 'watch'
    ) {
        return t(`scene.preset_${scene.preset_key}`);
    }
    return scene.name || `#${scene.id}`;
}

function getActiveBusinessScene() {
    const sid = Number(activeSceneId || 0);
    if (!Number.isFinite(sid) || sid <= 0) return null;
    return sceneList.find((s) => Number(s.id) === sid) || null;
}

function parseHexColor(hex) {
    if (typeof hex !== 'string') return null;
    const raw = hex.trim();
    if (!raw.startsWith('#')) return null;
    const digits = raw.slice(1);
    if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(digits)) return null;
    const full =
        digits.length === 3
            ? digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2]
            : digits;
    return {
        hex: `#${full.toLowerCase()}`,
        r: parseInt(full.slice(0, 2), 16),
        g: parseInt(full.slice(2, 4), 16),
        b: parseInt(full.slice(4, 6), 16),
    };
}

function computeRelativeLuminance(rgb) {
    const toLinear = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

function getSceneColorVars(hex) {
    const rgb = parseHexColor(hex);
    if (!rgb) return null;
    const lum = computeRelativeLuminance(rgb);
    // WCAG 2.1 contrast ratio against dark ink (#0f172a, L ≈ 0.008) vs white (#ffffff, L = 1.0)
    const darkInkLum = 0.00802;
    const contrastDark = (lum + 0.05) / (darkInkLum + 0.05);
    const contrastLight = (1.0 + 0.05) / (lum + 0.05);
    const isLight = contrastDark >= contrastLight;
    const rgbStr = `${rgb.r}, ${rgb.g}, ${rgb.b}`;
    if (isLight) {
        return {
            bg: rgb.hex,
            rgb: rgbStr,
            fg: '#0f172a',
            fgMuted: 'rgba(15, 23, 42, 0.72)',
            border: 'rgba(15, 23, 42, 0.24)',
            controlBg: 'rgba(15, 23, 42, 0.12)',
            controlBgHover: 'rgba(15, 23, 42, 0.22)',
            isLight: true,
        };
    }
    return {
        bg: rgb.hex,
        rgb: rgbStr,
        fg: '#ffffff',
        fgMuted: 'rgba(255, 255, 255, 0.8)',
        border: 'rgba(255, 255, 255, 0.3)',
        controlBg: 'rgba(255, 255, 255, 0.16)',
        controlBgHover: 'rgba(255, 255, 255, 0.28)',
        isLight: false,
    };
}

function applySceneThemeVars(el, hex) {
    if (!el) return false;
    const vars = getSceneColorVars(hex);
    if (!vars) {
        clearSceneThemeVars(el);
        return false;
    }
    el.style.setProperty('--scene-bg', vars.bg);
    el.style.setProperty('--scene-rgb', vars.rgb);
    el.style.setProperty('--scene-fg', vars.fg);
    el.style.setProperty('--scene-fg-muted', vars.fgMuted);
    el.style.setProperty('--scene-border', vars.border);
    el.style.setProperty('--scene-control-bg', vars.controlBg);
    el.style.setProperty('--scene-control-bg-hover', vars.controlBgHover);
    el.classList.add('scene-themed');
    el.classList.toggle('scene-light', vars.isLight);
    return true;
}

function clearSceneThemeVars(el) {
    if (!el) return;
    el.classList.remove('scene-themed', 'scene-light');
    el.style.removeProperty('--scene-bg');
    el.style.removeProperty('--scene-rgb');
    el.style.removeProperty('--scene-fg');
    el.style.removeProperty('--scene-fg-muted');
    el.style.removeProperty('--scene-border');
    el.style.removeProperty('--scene-control-bg');
    el.style.removeProperty('--scene-control-bg-hover');
}

function getScenePluginDto() {
    return pluginList.find((p) => p && (p.name === 'canvas' || p.name === 'scene')) || null;
}

function getSceneActivePluginCount(sceneId) {
    const sid = Number(sceneId || 0);
    if (!Number.isFinite(sid) || sid <= 0) return 0;
    if (activePluginsState && Array.isArray(activePluginsState.scenes)) {
        const entry = activePluginsState.scenes.find((s) => s && Number(s.scene_id) === sid);
        if (entry && typeof entry.active_plugin_count === 'number') {
            return Math.max(0, Math.floor(entry.active_plugin_count));
        }
    }
    const matched = sceneList.find((s) => s && Number(s.id) === sid);
    if (matched) {
        const raw =
            typeof matched.active_plugin_count === 'number'
                ? matched.active_plugin_count
                : matched.plugin_count;
        return Math.max(0, Math.floor(Number(raw || 0)));
    }
    return 0;
}

function applyActivePluginsState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    activePluginsState = {
        active_scene: Number(snapshot.active_scene || 0),
        active_scene_slug: snapshot.active_scene_slug || null,
        active_scene_plugin_count: Math.max(0, Math.floor(Number(snapshot.active_scene_plugin_count || 0))),
        active_scene_plugins: Array.isArray(snapshot.active_scene_plugins)
            ? snapshot.active_scene_plugins
            : [],
        scenes: Array.isArray(snapshot.scenes) ? snapshot.scenes : [],
    };
}

function updateTopbarTrigger() {
    const activeScene = getActiveBusinessScene();
    const activeName = activeScene ? formatSceneDisplayName(activeScene) : t('scene.unselected');
    const activeCount = activeScene
        ? Number(activePluginsState.active_scene) === Number(activeScene.id) &&
          typeof activePluginsState.active_scene_plugin_count === 'number'
            ? activePluginsState.active_scene_plugin_count
            : getSceneActivePluginCount(activeScene.id)
        : 0;

    const triggerSceneEl = document.getElementById('plugin-trigger-scene');
    if (triggerSceneEl) {
        triggerSceneEl.textContent = activeName;
    }
    const triggerCountEl = document.getElementById('plugin-trigger-count');
    if (triggerCountEl) {
        triggerCountEl.textContent = `(${activeCount})`;
        triggerCountEl.classList.toggle('is-zero', activeCount === 0);
    }

    const triggerBtn = document.getElementById('plugin-dropdown-btn');
    if (triggerBtn) {
        const sceneSuffix = activeScene
            ? activeScene.slug
                ? ` (${activeScene.slug})`
                : ` (#${activeScene.id})`
            : '';
        const pendingPart =
            pendingAclCount > 0
                ? ` · ${t('hub.acl_pending_banner', { count: pendingAclCount })}`
                : '';
        triggerBtn.title = `${t('plugin.trigger_title')} · ${activeName}${sceneSuffix}${pendingPart}`;
        if (activeScene && activeScene.color) {
            applySceneThemeVars(triggerBtn, activeScene.color);
        } else {
            clearSceneThemeVars(triggerBtn);
        }
    }

    const hasScene = Boolean(activeScene);
    const scenePlugin = getScenePluginDto();
    const isSceneDesktopOpen = hasScene && Boolean(scenePlugin && scenePlugin.is_desktop_open);

    const sceneDesktopBtn = document.getElementById('scene-desktop-btn');
    if (sceneDesktopBtn) {
        const enabled = hasScene && Boolean(scenePlugin);
        sceneDesktopBtn.disabled = !enabled;
        sceneDesktopBtn.classList.toggle('active', isSceneDesktopOpen);
        sceneDesktopBtn.textContent = isSceneDesktopOpen
            ? t('hub.plugin_desktop_on')
            : t('hub.plugin_desktop_off');
        sceneDesktopBtn.setAttribute('aria-pressed', String(isSceneDesktopOpen));
        const tip = !hasScene
            ? t('hub.scene_controls_disabled')
            : isSceneDesktopOpen
              ? t('hub.scene_desktop_close_title')
              : t('hub.scene_desktop_open_title');
        sceneDesktopBtn.title = tip;
        sceneDesktopBtn.setAttribute('aria-label', tip);
    }

    const sceneCopyBtn = document.getElementById('scene-copy-url-btn');
    if (sceneCopyBtn) {
        sceneCopyBtn.disabled = !hasScene;
        const tip = hasScene ? t('hub.scene_copy_url_title') : t('hub.scene_controls_disabled');
        sceneCopyBtn.title = tip;
        sceneCopyBtn.setAttribute('aria-label', tip);
    }

    const sceneSettingsBtn = document.getElementById('scene-settings-btn');
    if (sceneSettingsBtn) {
        sceneSettingsBtn.disabled = !hasScene;
        const tip = hasScene ? t('hub.scene_settings_title') : t('hub.scene_controls_disabled');
        sceneSettingsBtn.title = tip;
        sceneSettingsBtn.setAttribute('aria-label', tip);
    }
}

function createGearSvgIcon(size = 11) {
    return createSvgIcon(size, [
        ['circle', { cx: '12', cy: '12', r: '3' }],
        [
            'path',
            {
                d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
            },
        ],
    ]);
}

function setSceneListExpanded(expanded) {
    sceneListExpanded = Boolean(expanded);
    const listEl = document.getElementById('scene-expand-list');
    const toggleBtn = document.getElementById('scene-accordion-toggle');
    if (listEl) {
        listEl.classList.toggle('hidden', !sceneListExpanded);
    }
    if (toggleBtn) {
        toggleBtn.setAttribute('aria-expanded', String(sceneListExpanded));
    }
}

function appendSceneQueryParam(path, sceneId) {
    const sid = Number(sceneId || 0);
    if (!Number.isFinite(sid) || sid <= 0) return path;
    const matched = sceneList.find((s) => Number(s.id) === sid);
    const key = String((matched && (matched.url_key || matched.slug)) || sid).trim();
    if (!key) return path;
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}scene=${encodeURIComponent(key)}`;
}

function renderScenes(payload) {
    if (payload && typeof payload === 'object') {
        if (typeof payload.active_scene === 'number') {
            activeSceneId = payload.active_scene;
        }
        if (Array.isArray(payload.scenes)) {
            sceneList = payload.scenes.filter((s) => s && Number(s.id) > 0);
        }
        if (payload.active_plugins && typeof payload.active_plugins === 'object') {
            applyActivePluginsState(payload.active_plugins);
        }
    }
    const ordered = sceneList
        .filter((s) => s && Number(s.id) > 0)
        .sort((a, b) => Number(a.id) - Number(b.id));
    const activeScene = ordered.find((s) => Number(s.id) === Number(activeSceneId)) || null;
    const activeName = activeScene ? formatSceneDisplayName(activeScene) : t('scene.unselected');

    updateTopbarTrigger();
    const currentLabel = document.getElementById('scene-current-label');
    if (currentLabel) {
        currentLabel.textContent = activeName;
    }
    const sceneToggleBtn = document.getElementById('scene-accordion-toggle');
    if (sceneToggleBtn) {
        if (activeScene && activeScene.color) {
            applySceneThemeVars(sceneToggleBtn, activeScene.color);
        } else {
            clearSceneThemeVars(sceneToggleBtn);
        }
    }
    setSceneListExpanded(sceneListExpanded);

    const listEl = document.getElementById('scene-expand-list');
    if (!listEl) return;
    listEl.replaceChildren();

    ordered.forEach((s) => {
        const isActive = Number(s.id) === Number(activeSceneId);
        const rowName = formatSceneDisplayName(s);
        const cnt = getSceneActivePluginCount(s.id);

        const row = document.createElement('div');
        row.className = `hub-scene-row${isActive ? ' active' : ''}`;
        if (s.color) {
            applySceneThemeVars(row, s.color);
        }

        const mainBtn = document.createElement('button');
        mainBtn.type = 'button';
        mainBtn.className = 'hub-scene-row-main';
        mainBtn.setAttribute('aria-pressed', String(isActive));
        if (s.description) {
            mainBtn.title = s.description;
        }

        const left = document.createElement('span');
        left.className = 'hub-scene-row-left';

        const dot = document.createElement('span');
        dot.className = 'hub-scene-row-dot';
        left.appendChild(dot);

        const nameEl = document.createElement('span');
        nameEl.className = 'hub-scene-row-name';
        nameEl.textContent = rowName;
        left.appendChild(nameEl);

        mainBtn.appendChild(left);

        if (cnt > 0) {
            const countEl = document.createElement('span');
            countEl.className = 'hub-scene-row-count';
            countEl.textContent = t('scene.plugins_count', { count: cnt });
            mainBtn.appendChild(countEl);
        }

        mainBtn.onclick = async (e) => {
            e.stopPropagation();
            if (isActive) {
                setSceneListExpanded(false);
                return;
            }
            if (!invoke) return;
            try {
                const updated = await invoke('set_active_scene', { sceneId: Number(s.id) });
                setSceneListExpanded(false);
                expandedPluginName = null;
                if (updated) {
                    renderScenes(updated);
                }
                const freshPlugins = await invoke('get_plugins');
                if (Array.isArray(freshPlugins)) {
                    renderPlugins(freshPlugins);
                }
                if (qrDrawerOpen) {
                    fetchPluginQrUrls();
                }
                showToast(t('toast.switched_scene', { name: rowName }));
            } catch (err) {
                console.error('set_active_scene failed:', err);
                showToast(t('toast.error_prefix', { error: String(err) }));
            }
        };

        const gearBtn = document.createElement('button');
        gearBtn.type = 'button';
        gearBtn.className = 'hub-scene-row-gear';
        const gearTitle = t('hub.scene_detail_title');
        gearBtn.title = gearTitle;
        gearBtn.setAttribute('aria-label', `${gearTitle} · ${rowName}`);
        gearBtn.appendChild(createGearSvgIcon(11));
        gearBtn.onclick = async (e) => {
            e.stopPropagation();
            if (!invoke) return;
            setPluginMenuOpen(false);
            try {
                await invoke('open_scene_detail', { sceneId: Number(s.id) });
                showToast(t('toast.opened_scene_detail', { name: rowName }));
            } catch (err) {
                console.error('open_scene_detail failed:', err);
                showToast(t('toast.error_prefix', { error: String(err) }));
            }
        };

        row.appendChild(mainBtn);
        row.appendChild(gearBtn);
        listEl.appendChild(row);
    });

    // Bottom action row: "+ New / Manage Scenes" -> /canvas/m
    const footerRow = document.createElement('div');
    footerRow.className = 'hub-scene-popover-footer';

    const manageAllBtn = document.createElement('button');
    manageAllBtn.type = 'button';
    manageAllBtn.className = 'hub-scene-footer-btn';
    manageAllBtn.textContent = t('hub.manage_all_scenes');
    manageAllBtn.onclick = async (e) => {
        e.stopPropagation();
        if (!invoke) return;
        setPluginMenuOpen(false);
        try {
            await invoke('open_scenes_manage');
            showToast(t('toast.opened_scenes'));
        } catch (err) {
            console.error('open_scenes_manage failed:', err);
            showToast(t('toast.error_prefix', { error: String(err) }));
        }
    };

    footerRow.appendChild(manageAllBtn);
    listEl.appendChild(footerRow);

    scheduleSyncPanelMinWidth();
}

function createLinkSvgIcon(size = 11) {
    return createSvgIcon(size, [
        ['path', { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }],
        ['path', { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' }],
    ]);
}

function createQrSvgIcon(size = 11) {
    return createSvgIcon(size, [
        ['rect', { x: '3', y: '3', width: '7', height: '7', rx: '1' }],
        ['rect', { x: '14', y: '3', width: '7', height: '7', rx: '1' }],
        ['rect', { x: '3', y: '14', width: '7', height: '7', rx: '1' }],
        ['path', { d: 'M14 14h3v3h-3zM20 14v3h-3M14 20h6' }],
    ]);
}

function createMoreDotsSvgIcon(size = 12) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    [5, 12, 19].forEach((cx) => {
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', String(cx));
        c.setAttribute('cy', '12');
        c.setAttribute('r', '2');
        svg.appendChild(c);
    });
    return svg;
}

function createCheckSvgIcon(size = 12) {
    return createSvgIcon(size, [
        ['polyline', { points: '20 6 9 17 4 12', 'stroke-width': '2.4' }],
    ]);
}

function createGlobeSvgIcon(size = 12) {
    return createSvgIcon(size, [
        ['circle', { cx: '12', cy: '12', r: '10' }],
        ['line', { x1: '2', y1: '12', x2: '22', y2: '12' }],
        ['path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }],
    ]);
}

function formatCompactCount(raw) {
    const n = Math.max(0, Math.floor(Number(raw || 0)));
    return n > 99 ? '99+' : String(n);
}

function formatSourceCountsLine(byType, includeDesktop) {
    if (!byType) return '';
    const order = includeDesktop
        ? [
              ['desktop', 'hub.source_desktop'],
              ['livehime', 'hub.source_livehime'],
              ['obs', 'hub.source_obs'],
              ['lan', 'hub.source_lan'],
              ['browser', 'hub.source_browser'],
          ]
        : [
              ['livehime', 'hub.source_livehime'],
              ['obs', 'hub.source_obs'],
              ['lan', 'hub.source_lan'],
              ['browser', 'hub.source_browser'],
          ];
    const parts = [];
    order.forEach(([key, labelKey]) => {
        const n = Number(byType[key] || 0);
        if (n > 0) {
            parts.push(`${t(labelKey)} ×${n}`);
        }
    });
    return parts.join(' · ');
}

function formatCountsBreakdownTooltip(summary) {
    if (!summary) return t('hub.tooltip_no_web_clients');
    const segments = [];
    const displayLine = formatSourceCountsLine(summary.display_by_type, false);
    if (displayLine) {
        segments.push(`${t('hub.tooltip_display_prefix')}${displayLine}`);
    }
    const manageLine = formatSourceCountsLine(summary.manage_by_type, false);
    if (manageLine) {
        segments.push(`${t('hub.tooltip_manage_prefix')}${manageLine}`);
    }
    if (segments.length === 0) {
        return t('hub.tooltip_no_web_clients');
    }
    return segments.join(t('hub.tooltip_separator'));
}

function formatPluginDisplayName(p) {
    if (!p) return '';
    const map = p.title_i18n;
    if (map && typeof map === 'object') {
        if (map[currentLocale]) return map[currentLocale];
        const primary = String(currentLocale || '').split('-')[0];
        if (primary && map[primary]) return map[primary];
    }
    return p.title || p.name || '';
}

function renderPlugins(plugins) {
    pluginList = Array.isArray(plugins) ? plugins : [];
    const externalPlugins = pluginList.filter((p) => p && !p.is_builtin);
    if (expandedPluginName && !externalPlugins.some((p) => p.name === expandedPluginName)) {
        expandedPluginName = null;
    }

    const listEl = document.getElementById('plugin-cards-list');
    if (!listEl) return;
    listEl.replaceChildren();

    if (externalPlugins.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'plugin-empty';
        empty.textContent = t('plugin.empty');
        listEl.appendChild(empty);
    } else {
        const hasBusinessScene = Number(activeSceneId) > 0;
        const activeSceneColor = hasBusinessScene ? (getActiveBusinessScene()?.color || null) : null;
        const ssotActiveMap = new Map();
        if (
            hasBusinessScene &&
            activePluginsState &&
            Number(activePluginsState.active_scene) === Number(activeSceneId) &&
            Array.isArray(activePluginsState.active_scene_plugins)
        ) {
            activePluginsState.active_scene_plugins.forEach((ap) => {
                if (ap && ap.plugin_name) ssotActiveMap.set(ap.plugin_name, ap);
            });
        }
        const useSsot =
            hasBusinessScene &&
            activePluginsState &&
            Number(activePluginsState.active_scene) === Number(activeSceneId);

        const isPluginReferenced = (p) => {
            if (!hasBusinessScene || !p) return false;
            return useSsot ? ssotActiveMap.has(p.name) : Boolean(p.is_active_in_scene);
        };

        const appendPluginCard = (p) => {
            const isDesktopOpen = Boolean(p.is_desktop_open);
            const isExpanded = expandedPluginName === p.name;
            const ssotEntry = useSsot ? ssotActiveMap.get(p.name) : null;
            const isCanvasReferenced = hasBusinessScene && (useSsot ? Boolean(ssotEntry?.referenced_by_canvas) : Boolean(p.canvas_referenced));
            const isDisplayActive = hasBusinessScene && (useSsot ? Boolean(ssotEntry?.has_active_display) : Boolean(p.display_active_in_scene));
            const isReferencedInScene = isPluginReferenced(p);
            const sceneOverrideCount =
                hasBusinessScene ? Math.max(0, Number(p.scene_override_count || 0)) : 0;
            const hasSceneOverride = sceneOverrideCount > 0;
            const refTooltip = isCanvasReferenced && isDisplayActive
                ? t('hub.plugin_canvas_and_display_title')
                : isCanvasReferenced
                    ? t('hub.plugin_canvas_ref_title')
                    : isDisplayActive
                        ? t('hub.plugin_display_active_title')
                        : '';
            const overrideTooltip = hasSceneOverride
                ? t('hub.plugin_scene_override_title', { count: sceneOverrideCount })
                : '';
            const displayName = formatPluginDisplayName(p);
            const summary = p.open_instances || null;
            const displayWebCount = summary ? Number(summary.display_web_count || 0) : 0;
            const manageCount = summary ? Number(summary.manage_count || 0) : 0;

            const card = document.createElement('div');
            card.className = `plugin-row-card${isDesktopOpen ? ' desktop-open' : ''}${isExpanded ? ' expanded' : ''}${isReferencedInScene ? ' is-scene-referenced' : ''}`;
            if (isReferencedInScene && activeSceneColor) {
                applySceneThemeVars(card, activeSceneColor);
            }

            const topRow = document.createElement('div');
            topRow.className = 'plugin-row-top';

            // Col 1: Fixed 18px Scene Reference Check Slot (always rendered to prevent horizontal shift)
            const checkSlot = document.createElement('span');
            checkSlot.className = 'plugin-scene-check-slot';
            if (isReferencedInScene) {
                checkSlot.appendChild(createCheckSvgIcon(12));
                checkSlot.title = refTooltip;
            } else {
                checkSlot.setAttribute('aria-hidden', 'true');
            }
            topRow.appendChild(checkSlot);

            // Col 2: Pure Plugin Title Slot
            const title = document.createElement('span');
            title.className = 'plugin-row-title';
            title.textContent = displayName;
            const titleTooltipParts = [
                p.description || '',
                refTooltip,
                overrideTooltip,
                p.url || '',
            ].filter(Boolean);
            if (titleTooltipParts.length > 0) {
                title.title = titleTooltipParts.join('\n');
            }
            topRow.appendChild(title);

            // Col 3 & Col 4: Fixed-Width Display Web & Manage Counters
            const countGroup = document.createElement('div');
            countGroup.className = 'plugin-count-group';
            countGroup.title = formatCountsBreakdownTooltip(summary);

            const displaySlot = document.createElement('span');
            displaySlot.className = `plugin-count-slot${displayWebCount === 0 ? ' is-zero' : ''}`;
            const displayNum = document.createElement('span');
            displayNum.className = 'plugin-count-num';
            displayNum.textContent = formatCompactCount(displayWebCount);
            displaySlot.appendChild(displayNum);
            displaySlot.appendChild(createGlobeSvgIcon(12));

            const manageSlot = document.createElement('span');
            manageSlot.className = `plugin-count-slot${manageCount === 0 ? ' is-zero' : ''}`;
            const manageNum = document.createElement('span');
            manageNum.className = 'plugin-count-num';
            manageNum.textContent = formatCompactCount(manageCount);
            manageSlot.appendChild(manageNum);
            manageSlot.appendChild(createGearSvgIcon(12));

            countGroup.appendChild(displaySlot);
            countGroup.appendChild(manageSlot);
            topRow.appendChild(countGroup);

            // Col 5: Fixed-Width Desktop Overlay Toggle Chip
            const desktopChip = document.createElement('button');
            desktopChip.type = 'button';
            desktopChip.className = `plugin-desktop-chip${isDesktopOpen ? ' active' : ''}`;
            desktopChip.textContent = isDesktopOpen
                ? t('hub.plugin_desktop_on')
                : t('hub.plugin_desktop_off');
            const desktopTitle = isDesktopOpen
                ? t('plugin.close_desktop')
                : t('plugin.open_desktop');
            desktopChip.title = desktopTitle;
            desktopChip.setAttribute('aria-label', `${desktopTitle} · ${displayName}`);
            desktopChip.setAttribute('aria-pressed', String(isDesktopOpen));
            desktopChip.onclick = async (e) => {
                e.stopPropagation();
                if (!invoke) return;
                try {
                    if (isDesktopOpen) {
                        await invoke('close_plugin_desktop', { pluginName: p.name });
                        showToast(t('toast.closed_desktop', { name: displayName }));
                    } else {
                        await invoke('open_plugin_desktop', { pluginName: p.name });
                        showToast(t('toast.opened_desktop', { name: displayName }));
                    }
                    const fresh = await invoke('get_plugins');
                    renderPlugins(fresh);
                } catch (err) {
                    console.error('toggle desktop overlay failed:', err);
                    showToast(t('toast.error_prefix', { error: String(err) }));
                }
            };
            topRow.appendChild(desktopChip);

            // Col 6: External Copy Link Icon Button (1.5s green check feedback)
            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'plugin-copy-btn';
            copyBtn.title = t('plugin.copy_url');
            copyBtn.setAttribute('aria-label', `${t('plugin.copy_url')} · ${displayName}`);
            copyBtn.appendChild(createLinkSvgIcon(12));
            let copyResetTimer = null;
            copyBtn.onclick = async (e) => {
                e.stopPropagation();
                try {
                    await navigator.clipboard.writeText(p.url);
                    if (copyResetTimer !== null) {
                        clearTimeout(copyResetTimer);
                    }
                    copyBtn.classList.add('copied');
                    copyBtn.replaceChildren(createCheckSvgIcon(12));
                    copyResetTimer = setTimeout(() => {
                        copyResetTimer = null;
                        copyBtn.classList.remove('copied');
                        copyBtn.replaceChildren(createLinkSvgIcon(12));
                    }, 1500);
                } catch (err) {
                    console.error('Failed to copy plugin url:', err);
                    showToast(t('toast.error_prefix', { error: String(err) }));
                }
            };
            topRow.appendChild(copyBtn);

            // Col 7: More Actions Accordion Button
            const moreBtn = document.createElement('button');
            moreBtn.type = 'button';
            moreBtn.className = 'plugin-more-btn';
            moreBtn.title = t('hub.plugin_more_title');
            moreBtn.setAttribute('aria-label', `${t('hub.plugin_more_title')} · ${displayName}`);
            moreBtn.setAttribute('aria-expanded', String(isExpanded));
            moreBtn.appendChild(createMoreDotsSvgIcon(12));
            moreBtn.onclick = (e) => {
                e.stopPropagation();
                expandedPluginName = isExpanded ? null : p.name;
                renderPlugins(pluginList);
            };
            topRow.appendChild(moreBtn);

            card.appendChild(topRow);

            // Secondary collapsible bar: only Scan QR + Plugin Params
            const subBar = document.createElement('div');
            subBar.className = `plugin-subactions${isExpanded ? '' : ' hidden'}`;

            const qrBtn = document.createElement('button');
            qrBtn.type = 'button';
            const isQrActive = qrDrawerOpen && qrTarget === p.name;
            qrBtn.className = `plugin-sub-btn${isQrActive ? ' active' : ''}`;
            qrBtn.appendChild(createQrSvgIcon(11));
            const qrLabel = document.createElement('span');
            qrLabel.textContent = t('hub.plugin_action_qr');
            qrBtn.appendChild(qrLabel);
            qrBtn.onclick = (e) => {
                e.stopPropagation();
                if (qrDrawerOpen && qrTarget === p.name) {
                    setQrDrawerOpen(false);
                } else {
                    openPluginQrView(p.name, 'view');
                }
            };

            const manageBtn = document.createElement('button');
            manageBtn.type = 'button';
            manageBtn.className = 'plugin-sub-btn';
            manageBtn.title = t('plugin.open_manage');
            manageBtn.appendChild(createGearSvgIcon(11));
            const manageLabel = document.createElement('span');
            manageLabel.textContent = t('hub.plugin_action_settings');
            manageBtn.appendChild(manageLabel);
            manageBtn.onclick = async (e) => {
                e.stopPropagation();
                if (!invoke) return;
                try {
                    await invoke('open_plugin_manage', { pluginName: p.name });
                    showToast(t('toast.opened_manage', { name: displayName }));
                } catch (err) {
                    console.error('open_plugin_manage failed:', err);
                    showToast(t('toast.error_prefix', { error: String(err) }));
                }
            };

            subBar.appendChild(qrBtn);
            subBar.appendChild(manageBtn);
            card.appendChild(subBar);

            listEl.appendChild(card);
        };

        const appendGroupHeader = (labelText, isReferencedGroup) => {
            const header = document.createElement('div');
            header.className = `plugin-group-header${isReferencedGroup ? ' is-referenced-group' : ''}`;
            if (isReferencedGroup && activeSceneColor) {
                applySceneThemeVars(header, activeSceneColor);
                const dot = document.createElement('span');
                dot.className = 'plugin-group-dot';
                header.appendChild(dot);
            }
            const label = document.createElement('span');
            label.textContent = labelText;
            header.appendChild(label);
            listEl.appendChild(header);
        };

        if (hasBusinessScene) {
            const referencedPlugins = externalPlugins.filter(isPluginReferenced);
            const otherPlugins = externalPlugins.filter((p) => !isPluginReferenced(p));

            if (referencedPlugins.length > 0) {
                appendGroupHeader(
                    t('hub.group_scene_referenced', { count: referencedPlugins.length }),
                    true
                );
                referencedPlugins.forEach(appendPluginCard);
            }
            if (otherPlugins.length > 0) {
                appendGroupHeader(
                    t('hub.group_other_plugins', { count: otherPlugins.length }),
                    false
                );
                otherPlugins.forEach(appendPluginCard);
            }
        } else {
            externalPlugins.forEach(appendPluginCard);
        }
    }

    if (
        qrDrawerOpen &&
        qrTarget !== '__admin__' &&
        !externalPlugins.some((p) => p.name === qrTarget)
    ) {
        setQrDrawerOpen(false);
    } else {
        syncQrViewControls();
    }
    updateTopbarTrigger();
    scheduleSyncPanelMinWidth();
}

function resolveQrRequest() {
    if (qrTarget !== '__admin__') {
        const matched = pluginList.find((p) => p.name === qrTarget);
        if (matched) {
            const title = formatPluginDisplayName(matched);
            if (qrPluginPage === 'manage') {
                return {
                    path: appendSceneQueryParam(`/${matched.name}/m`, activeSceneId),
                    includeToken: true,
                    title,
                };
            }
            return {
                path: appendSceneQueryParam(`/${matched.name}/`, activeSceneId),
                includeToken: false,
                title,
            };
        }
    }
    return {
        path: '/',
        includeToken: true,
        title: t('hub.footer_console'),
    };
}

function syncQrViewControls() {
    const req = resolveQrRequest();
    const titleEl = document.getElementById('plugin-qr-title');
    if (titleEl) {
        titleEl.innerText = req.title;
        titleEl.title = `${req.title} (${req.path})`;
    }

    const pageRow = document.getElementById('plugin-qr-page-row');
    if (pageRow) {
        pageRow.classList.toggle('hidden', qrTarget === '__admin__');
    }

    document.getElementById('qr-mode-view-btn')?.classList.toggle('active', qrPluginPage !== 'manage');
    document.getElementById('qr-mode-manage-btn')?.classList.toggle('active', qrPluginPage === 'manage');

    const consoleQrBtn = document.getElementById('console-qr-btn');
    if (consoleQrBtn) {
        const isConsoleQr = qrDrawerOpen && qrTarget === '__admin__';
        consoleQrBtn.classList.toggle('active', isConsoleQr);
        consoleQrBtn.setAttribute('aria-pressed', String(isConsoleQr));
    }
}

function setQrDrawerOpen(open) {
    qrDrawerOpen = Boolean(open);
    const drawer = document.getElementById('plugin-qr-panel');
    if (drawer) {
        drawer.classList.toggle('open', qrDrawerOpen);
        drawer.setAttribute('aria-hidden', String(!qrDrawerOpen));
    }
    syncQrViewControls();
    if (expandedPluginName) {
        renderPlugins(pluginList);
    }
}

function openPluginQrView(target, page = 'view') {
    qrTarget = target || '__admin__';
    qrPluginPage = page === 'manage' ? 'manage' : 'view';
    setSceneListExpanded(false);
    syncQrViewControls();
    setQrDrawerOpen(true);
    fetchPluginQrUrls();
}

function renderQrPayload(payload) {
    if (!payload) return;
    lastQrPayload = payload;
    syncQrViewControls();

    const modeBadge = document.getElementById('plugin-qr-mode-badge');
    const ipTabsEl = document.getElementById('plugin-qr-ip-tabs');
    const urlTextEl = document.getElementById('plugin-qr-url-text');
    const localNoteEl = document.getElementById('plugin-qr-local-note');
    const qrImgEl = document.getElementById('plugin-qr-img');
    const copyBtn = document.getElementById('plugin-qr-copy-btn');

    const isOpen = payload.security_mode === 'open';
    if (modeBadge) {
        modeBadge.innerText = t(isOpen ? 'lan.mode_open' : 'lan.mode_strict');
        modeBadge.classList.toggle('open', isOpen);
    }

    const urls = Array.isArray(payload.urls) ? payload.urls : [];
    if (payload.local_only || urls.length === 0) {
        const displayUrl = payload.local_url || '';
        if (ipTabsEl) {
            ipTabsEl.replaceChildren();
            ipTabsEl.classList.add('hidden');
        }
        if (urlTextEl) {
            urlTextEl.innerText = displayUrl;
            urlTextEl.title = displayUrl;
        }
        if (copyBtn) copyBtn.dataset.copyUrl = displayUrl;
        if (localNoteEl) {
            localNoteEl.innerText = t('lan.local_only');
            localNoteEl.classList.remove('hidden');
        }
        if (qrImgEl) qrImgEl.classList.add('hidden');
        return;
    }

    if (!urls.some((u) => u.ip === qrSelectedIp)) {
        qrSelectedIp = urls[0].ip;
    }
    const activeEntry = urls.find((u) => u.ip === qrSelectedIp) || urls[0];

    if (localNoteEl) localNoteEl.classList.add('hidden');
    if (urlTextEl) {
        urlTextEl.innerText = activeEntry.url || '';
        urlTextEl.title = activeEntry.url || '';
    }
    if (copyBtn) copyBtn.dataset.copyUrl = activeEntry.url || '';
    if (qrImgEl) {
        if (activeEntry.qr_svg) {
            qrImgEl.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(activeEntry.qr_svg);
            qrImgEl.alt = t('lan.qr_alt');
            qrImgEl.classList.remove('hidden');
        } else {
            qrImgEl.classList.add('hidden');
        }
    }
    if (ipTabsEl) {
        ipTabsEl.replaceChildren();
        if (urls.length > 1) {
            ipTabsEl.classList.remove('hidden');
            urls.forEach((u) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `lan-ip-btn${u.ip === qrSelectedIp ? ' active' : ''}`;
                btn.innerText = u.ip;
                btn.onclick = (e) => {
                    e.stopPropagation();
                    qrSelectedIp = u.ip;
                    renderQrPayload(lastQrPayload);
                };
                ipTabsEl.appendChild(btn);
            });
        } else {
            ipTabsEl.classList.add('hidden');
        }
    }
}

async function fetchPluginQrUrls() {
    if (!invoke) return;
    const seq = ++qrFetchSeq;
    const { path, includeToken } = resolveQrRequest();
    try {
        const payload = await invoke('get_lan_urls', { path, includeToken });
        if (seq !== qrFetchSeq) return;
        renderQrPayload(payload);
    } catch (e) {
        if (seq !== qrFetchSeq) return;
        console.error('Failed to fetch LAN QR URLs:', e);
        showToast(t('toast.error_prefix', { error: String(e) }));
    }
}

function renderPendingAclBadge(count) {
    pendingAclCount = Number.isFinite(Number(count)) ? Math.max(0, Number(count)) : 0;
    const triggerDot = document.getElementById('console-pending-badge');
    if (triggerDot) {
        triggerDot.classList.toggle('hidden', pendingAclCount === 0);
    }
    updateTopbarTrigger();
    const banner = document.getElementById('hub-acl-banner');
    const bannerText = document.getElementById('hub-acl-banner-text');
    if (banner) {
        banner.classList.toggle('hidden', pendingAclCount === 0);
    }
    if (bannerText && pendingAclCount > 0) {
        bannerText.textContent = t('hub.acl_pending_banner', { count: pendingAclCount });
    }
}

async function fetchPendingAclCount() {
    if (!invoke) return;
    try {
        const count = await invoke('get_pending_acl_count');
        renderPendingAclBadge(count);
    } catch (e) {
        console.error('Failed to fetch pending ACL count:', e);
    }
}

function formatLiveDuration(startSec) {
    if (typeof startSec !== 'number' || !Number.isFinite(startSec) || startSec <= 0) {
        return '00:00:00';
    }
    const elapsed = Math.max(0, Math.floor(Date.now() / 1000) - Math.floor(startSec));
    const hours = Math.floor(elapsed / 3600);
    const mins = Math.floor((elapsed % 3600) / 60);
    const secs = elapsed % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
}

function measureMiniTextWidth(text, fontSpec) {
    if (!text) return 0;
    if (!miniMeasureCtx) {
        const canvas = document.createElement('canvas');
        miniMeasureCtx = canvas.getContext('2d');
    }
    if (!miniMeasureCtx) return text.length * 8;
    miniMeasureCtx.font = fontSpec;
    return Math.ceil(miniMeasureCtx.measureText(text).width);
}

function computeMiniCapsuleTargetWidth(nameText, durationText, hasDuration) {
    const family = window.getComputedStyle(document.body).fontFamily || 'sans-serif';
    const nameWidth = measureMiniTextWidth(nameText, `500 12px ${family}`);
    const durWidth = hasDuration ? measureMiniTextWidth(durationText, `500 11px ${family}`) : 0;
    // body padding (8) + capsule padding (28) + border (2) + dot (7) + gaps (9 or 18) + safety buffer (10)
    const gaps = hasDuration ? 18 : 9;
    const raw = Math.ceil(8 + 28 + 2 + 7 + gaps + nameWidth + durWidth + 10);
    return Math.max(MINI_CAPSULE_MIN_WIDTH, Math.min(MINI_CAPSULE_MAX_WIDTH, raw));
}

function syncMiniDurationTimer() {
    const shouldTick = Boolean(
        isMiniMode && currentRoomState.connected && currentRoomState.room_id > 0 && currentRoomState.is_live
    );
    if (shouldTick && miniDurationTimer === null) {
        miniDurationTimer = setInterval(() => {
            updateMiniCapsuleDisplay();
        }, 1000);
    } else if (!shouldTick && miniDurationTimer !== null) {
        clearInterval(miniDurationTimer);
        miniDurationTimer = null;
    }
}

function updateMiniCapsuleDisplay() {
    const dotEl = document.getElementById('mini-room-dot');
    const nameEl = document.getElementById('mini-streamer-name');
    const durEl = document.getElementById('mini-live-duration');
    if (!dotEl || !nameEl || !durEl) return;

    const isConnected = Boolean(currentRoomState.connected && currentRoomState.room_id > 0);
    const isLive = Boolean(isConnected && currentRoomState.is_live);

    dotEl.className = 'status-dot';
    if (!isConnected) {
        dotEl.classList.add('dot-off');
    } else if (!isLive) {
        dotEl.classList.add('dot-yellow');
    } else {
        dotEl.classList.add('dot-green');
    }

    const nameText = !isConnected
        ? t('mini.disconnected')
        : (currentRoomState.room_uname || String(currentRoomState.room_id));
    nameEl.textContent = nameText;

    let durText = '';
    if (!isConnected) {
        durEl.classList.add('hidden');
        durEl.classList.remove('is-live');
        durEl.textContent = '';
    } else if (isLive) {
        durText = formatLiveDuration(currentRoomState.live_start_time);
        durEl.textContent = durText;
        durEl.classList.remove('hidden');
        durEl.classList.add('is-live');
    } else {
        durText = t('mini.standby');
        durEl.textContent = durText;
        durEl.classList.remove('hidden');
        durEl.classList.remove('is-live');
    }

    syncMiniDurationTimer();

    const targetWidth = computeMiniCapsuleTargetWidth(nameText, durText, isConnected);
    if (isMiniMode && invoke && targetWidth !== lastSyncedMiniWidth) {
        lastSyncedMiniWidth = targetWidth;
        invoke('set_panel_mini_width', { width: targetWidth }).catch(console.error);
    }
    return targetWidth;
}

function syncPinUiState() {
    const pinBtn = document.getElementById('pin-btn');
    if (pinBtn) {
        pinBtn.title = t('panel.pin_title');
        pinBtn.setAttribute('aria-label', t('panel.pin_title'));
    }
    const miniCapsule = document.getElementById('mini-capsule');
    if (miniCapsule) {
        miniCapsule.title = t('mini.expand_title');
        miniCapsule.setAttribute('aria-label', t('mini.expand_title'));
    }
    updateMiniCapsuleDisplay();
}

async function setMiniMode(enabled) {
    if (!invoke || miniModeTransitioning) return;
    const next = Boolean(enabled);
    if (next === isMiniMode) return;

    const podEl = document.querySelector('.pod-container');
    const miniEl = document.getElementById('mini-capsule');
    if (!podEl || !miniEl) return;

    miniModeTransitioning = true;
    try {
        if (next) {
            hideAllDropdownMenusOnly();
            danmakuBarOpSeq++;
            if (isDanmakuBarOpen) {
                document.getElementById('danmaku-bar')?.classList.add('hidden');
                document.getElementById('danmaku-input')?.blur();
                isDanmakuBarOpen = false;
                syncDanmakuUiState();
            }
            if (document.activeElement === roomInputEl) {
                roomInputEl.blur();
            }

            const targetWidth = updateMiniCapsuleDisplay() ?? 220;
            isMiniMode = true;
            lastSyncedMiniWidth = targetWidth;
            podEl.classList.add('hidden');
            miniEl.classList.remove('hidden');
            syncMiniDurationTimer();

            await invoke('set_panel_mini_mode', { enabled: true, width: targetWidth });
        } else {
            clearMiniGesture();
            isMiniMode = false;
            lastSyncedMiniWidth = null;
            syncMiniDurationTimer();

            await invoke('set_panel_mini_mode', { enabled: false, width: null });

            miniEl.classList.add('hidden');
            podEl.classList.remove('hidden');
            lastSyncedPanelHeight = null;
            lastSyncedPanelMinWidth = null;
            scheduleSyncPanelMinWidth();
        }
    } catch (e) {
        console.error('Failed to toggle mini capsule mode:', e);
        if (next) {
            isMiniMode = false;
            lastSyncedMiniWidth = null;
            syncMiniDurationTimer();
            miniEl.classList.add('hidden');
            podEl.classList.remove('hidden');
        } else {
            isMiniMode = true;
            podEl.classList.add('hidden');
            miniEl.classList.remove('hidden');
            syncMiniDurationTimer();
        }
        showToast(t('toast.error_prefix', { error: String(e) }));
    } finally {
        miniModeTransitioning = false;
    }
}

function setLangSubmenuOpen(open) {
    const submenu = document.getElementById('more-lang-submenu');
    const trigger = document.getElementById('more-lang-trigger');
    const isOpen = Boolean(open);
    submenu?.classList.toggle('hidden', !isOpen);
    trigger?.classList.toggle('open', isOpen);
    trigger?.setAttribute('aria-expanded', String(isOpen));
}

function updateLanguageButtons(locale) {
    const normalized = String(locale || currentLocale || 'en').trim();
    const currentLabelEl = document.getElementById('more-lang-current');
    let activeLabel = '';
    document.querySelectorAll('#more-lang-submenu .more-lang-option').forEach((btn) => {
        const target = btn.getAttribute('data-locale') || '';
        const active = target === normalized;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-checked', String(active));
        const checkEl = btn.querySelector('.menu-check');
        if (checkEl) {
            checkEl.innerText = active ? '✓' : '';
        }
        if (active) {
            activeLabel = btn.querySelector('.menu-item-label')?.innerText.trim() || normalized;
        }
    });
    if (currentLabelEl && activeLabel) {
        currentLabelEl.innerText = activeLabel;
    }
}

let lastSyncedPanelHeight = null;

function canSendDanmaku() {
    return Boolean(
        currentAuthState.is_login &&
        currentRoomState.connected &&
        currentRoomState.room_id > 0
    );
}

function isAnyMenuOpen() {
    const roomMenu = document.getElementById('room-dropdown-menu');
    const pluginMenu = document.getElementById('plugin-dropdown-menu');
    const moreMenu = document.getElementById('more-dropdown-menu');
    return Boolean(
        (roomMenu && !roomMenu.classList.contains('hidden')) ||
        (pluginMenu && !pluginMenu.classList.contains('hidden')) ||
        (moreMenu && !moreMenu.classList.contains('hidden'))
    );
}

function computePodMinLogicalHeight() {
    const pod = document.querySelector('.pod-container');
    const podHeight = pod ? Math.ceil(pod.getBoundingClientRect().height) : 48;
    const bodyStyle = document.body ? window.getComputedStyle(document.body) : null;
    const padTop = bodyStyle ? parseFloat(bodyStyle.paddingTop) || 0 : 4;
    const padBottom = bodyStyle ? parseFloat(bodyStyle.paddingBottom) || 0 : 4;
    return Math.max(PANEL_COLLAPSED_HEIGHT, Math.ceil(podHeight + padTop + padBottom));
}

function nextAnimationFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitForViewportHeightAtLeast(minLogicalHeight, maxFrames = 6) {
    for (let i = 0; i < maxFrames; i++) {
        await nextAnimationFrame();
        if (window.innerHeight >= minLogicalHeight - 2) {
            return;
        }
    }
}

async function ensureBaseLogicalHeight() {
    if (baseLogicalHeight !== null) return baseLogicalHeight;
    if (baseLogicalHeightPromise) return baseLogicalHeightPromise;

    baseLogicalHeightPromise = (async () => {
        const cssFloor = computePodMinLogicalHeight();
        let measured = PANEL_COLLAPSED_HEIGHT;
        const canMeasureCollapsed = !isAnyMenuOpen() && !isDanmakuBarOpen;
        const cur = window.__TAURI__?.window?.getCurrentWindow?.();
        if (
            canMeasureCollapsed &&
            cur &&
            typeof cur.scaleFactor === 'function' &&
            typeof cur.innerSize === 'function'
        ) {
            try {
                const [factor, inner] = await Promise.all([cur.scaleFactor(), cur.innerSize()]);
                if (
                    canMeasureCollapsed &&
                    !isAnyMenuOpen() &&
                    !isDanmakuBarOpen &&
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
        baseLogicalHeight = Math.max(PANEL_COLLAPSED_HEIGHT, cssFloor, measured);
        return baseLogicalHeight;
    })();

    try {
        return await baseLogicalHeightPromise;
    } finally {
        baseLogicalHeightPromise = null;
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
    return Number.isFinite(window.innerWidth) && window.innerWidth > 0
        ? Math.round(window.innerWidth)
        : null;
}

function computeTargetPanelHeight() {
    const baseH = baseLogicalHeight ?? computePodMinLogicalHeight();
    if (isAnyMenuOpen()) {
        return Math.max(PANEL_EXPANDED_HEIGHT, baseH);
    }
    if (isDanmakuBarOpen) {
        return baseH + INPUT_BAR_LOGICAL_HEIGHT;
    }
    return baseH;
}

async function syncWindowHeight() {
    if (isMiniMode) return;
    const opId = ++heightSyncSeq;
    const baseH = await ensureBaseLogicalHeight();
    const currentLogicalWidth = await readCurrentLogicalWidth();
    if (opId !== heightSyncSeq || isMiniMode) return;

    const targetHeight = computeTargetPanelHeight();
    if (targetHeight === lastSyncedPanelHeight) return;
    lastSyncedPanelHeight = targetHeight;
    if (invoke) {
        try {
            const args = {
                height: targetHeight,
                baseHeight: baseH,
            };
            if (currentLogicalWidth !== null) {
                args.width = currentLogicalWidth;
            }
            await invoke('set_panel_height', args);
        } catch (err) {
            if (opId === heightSyncSeq) {
                lastSyncedPanelHeight = null;
            }
            console.error(err);
        }
    }
}

function syncDanmakuSendButton() {
    const input = document.getElementById('danmaku-input');
    const sendBtn = document.getElementById('danmaku-send-btn');
    if (!sendBtn) return;

    const inCooldown = Date.now() < danmakuCooldownUntil;
    const hasText = Boolean((input?.value || '').trim());
    sendBtn.innerText = isSendingDanmaku ? t('danmaku.sending') : t('danmaku.send');
    sendBtn.disabled = isSendingDanmaku || !canSendDanmaku() || !hasText || inCooldown;
}

function syncDanmakuUiState() {
    const eligible = canSendDanmaku();

    if (!eligible && isDanmakuBarOpen) {
        setDanmakuBarOpen(false);
        return;
    }

    syncRoomActionButton();
    syncDanmakuSendButton();
}

function hideAllDropdownMenusOnly() {
    document.getElementById('room-dropdown-menu')?.classList.add('hidden');
    document.getElementById('plugin-dropdown-menu')?.classList.add('hidden');
    setSceneListExpanded(false);
    expandedPluginName = null;
    setQrDrawerOpen(false);
    document.getElementById('plugin-dropdown-btn')?.classList.remove('active');
    document.getElementById('plugin-dropdown-btn')?.setAttribute('aria-expanded', 'false');
    const moreMenu = document.getElementById('more-dropdown-menu');
    const moreBtn = document.getElementById('more-btn');
    setLangSubmenuOpen(false);
    moreMenu?.classList.add('hidden');
    moreBtn?.classList.remove('active');
    moreBtn?.setAttribute('aria-expanded', 'false');
}

async function setDanmakuBarOpen(open) {
    const bar = document.getElementById('danmaku-bar');
    const input = document.getElementById('danmaku-input');
    if (!bar) return;

    const opSeq = ++danmakuBarOpSeq;

    if (open) {
        if (!canSendDanmaku()) return;
        hideAllDropdownMenusOnly();
        isDanmakuBarOpen = true;
        syncDanmakuUiState();

        const baseH = await ensureBaseLogicalHeight();
        if (opSeq !== danmakuBarOpSeq || !isDanmakuBarOpen || !canSendDanmaku()) return;

        await syncWindowHeight();
        if (opSeq !== danmakuBarOpSeq || !isDanmakuBarOpen || !canSendDanmaku()) return;

        await waitForViewportHeightAtLeast(baseH + INPUT_BAR_LOGICAL_HEIGHT);
        if (opSeq !== danmakuBarOpSeq || !isDanmakuBarOpen || !canSendDanmaku()) return;

        bar.classList.remove('hidden');
        await nextAnimationFrame();
        if (opSeq !== danmakuBarOpSeq || !isDanmakuBarOpen || !canSendDanmaku()) {
            bar.classList.add('hidden');
            return;
        }

        document.documentElement.scrollTop = 0;
        if (document.body) document.body.scrollTop = 0;
        input?.focus({ preventScroll: true });
        document.documentElement.scrollTop = 0;
        if (document.body) document.body.scrollTop = 0;
    } else {
        bar.classList.add('hidden');
        input?.blur();
        isDanmakuBarOpen = false;
        document.documentElement.scrollTop = 0;
        if (document.body) document.body.scrollTop = 0;
        syncDanmakuUiState();

        await nextAnimationFrame();
        if (opSeq !== danmakuBarOpSeq) return;

        await syncWindowHeight();
    }
}

function openSingleDropdownMenu(target) {
    danmakuBarOpSeq++;
    if (isDanmakuBarOpen) {
        document.getElementById('danmaku-bar')?.classList.add('hidden');
        isDanmakuBarOpen = false;
        syncDanmakuUiState();
    }
    hideAllDropdownMenusOnly();
    if (target === 'room') {
        document.getElementById('room-dropdown-menu')?.classList.remove('hidden');
    } else if (target === 'plugin') {
        document.getElementById('plugin-dropdown-menu')?.classList.remove('hidden');
        document.getElementById('plugin-dropdown-btn')?.classList.add('active');
        document.getElementById('plugin-dropdown-btn')?.setAttribute('aria-expanded', 'true');
    } else if (target === 'more') {
        document.getElementById('more-dropdown-menu')?.classList.remove('hidden');
        document.getElementById('more-btn')?.classList.add('active');
        document.getElementById('more-btn')?.setAttribute('aria-expanded', 'true');
    }
}

function setDropdownOpen(open) {
    if (open) {
        openSingleDropdownMenu('room');
    } else {
        document.getElementById('room-dropdown-menu')?.classList.add('hidden');
    }
    syncWindowHeight();
}

function setPluginMenuOpen(open) {
    if (open) {
        openSingleDropdownMenu('plugin');
    } else {
        setSceneListExpanded(false);
        expandedPluginName = null;
        setQrDrawerOpen(false);
        document.getElementById('plugin-dropdown-menu')?.classList.add('hidden');
        document.getElementById('plugin-dropdown-btn')?.classList.remove('active');
        document.getElementById('plugin-dropdown-btn')?.setAttribute('aria-expanded', 'false');
    }
    syncWindowHeight();
}

function setMoreMenuOpen(open) {
    if (open) {
        openSingleDropdownMenu('more');
    } else {
        setLangSubmenuOpen(false);
        document.getElementById('more-dropdown-menu')?.classList.add('hidden');
        document.getElementById('more-btn')?.classList.remove('active');
        document.getElementById('more-btn')?.setAttribute('aria-expanded', 'false');
    }
    syncWindowHeight();
}

function closeAllMenus() {
    hideAllDropdownMenusOnly();
    syncWindowHeight();
}

async function connectTarget(target) {
    if (!invoke || !target || isConnecting) return;
    pendingRoomDraft = null;
    setConnectingState(true);
    try {
        const resolvedId = await invoke('switch_room', { target: String(target) });
        setDropdownOpen(false);
        if (currentRoomState.connected && currentRoomState.room_id === Number(resolvedId)) {
            setConnectingState(false);
        }
    } catch (e) {
        setConnectingState(false);
        console.error('Failed to switch room:', e);
        showToast(t('toast.error_prefix', { error: String(e) }));
    }
}

async function selectAndConnectRoom(roomId) {
    if (!roomId) return;
    const roomInput = document.getElementById('room-input');
    const idStr = String(roomId);
    if (roomInput) {
        roomInput.value = idStr;
        roomInput.title = idStr;
        blurRoomInputWithoutRevert();
    }
    setDropdownOpen(false);
    await connectTarget(idStr);
}

function renderRoomOptions(payload) {
    if (payload) {
        lastRoomOptions = payload;
    }
    const myRoomEl = document.getElementById('my-room-item');
    const followingEl = document.getElementById('following-rooms-list');
    const historyEl = document.getElementById('history-rooms-list');

    if (myRoomEl) {
        if (payload?.my_room) {
            const label = `${payload.my_room.room_id}(${payload.my_room.room_uname})${payload.my_room.title ? ': ' + payload.my_room.title : ''}`;
            myRoomEl.className = 'menu-item';
            myRoomEl.innerText = label;
            myRoomEl.title = label;
            myRoomEl.onclick = (e) => {
                e.stopPropagation();
                selectAndConnectRoom(payload.my_room.room_id);
            };
        } else {
            myRoomEl.className = 'menu-item empty-hint';
            myRoomEl.innerText = t('panel.my_room_empty');
            myRoomEl.title = '';
            myRoomEl.onclick = null;
        }
    }

    if (followingEl) {
        followingEl.replaceChildren();
        const list = payload?.following_live || [];
        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'menu-item empty-hint';
            empty.innerText = t('panel.following_empty');
            followingEl.appendChild(empty);
        } else {
            list.forEach((item) => {
                const label = `${item.room_id}(${item.room_uname})${item.title ? ': ' + item.title : ''}`;
                const row = document.createElement('div');
                row.className = 'menu-item';
                row.innerText = label;
                row.title = label;
                row.onclick = (e) => {
                    e.stopPropagation();
                    selectAndConnectRoom(item.room_id);
                };
                followingEl.appendChild(row);
            });
        }
    }

    if (historyEl) {
        renderHistoryList(payload?.history_rooms || []);
    }
}

function renderHistoryList(historyRooms) {
    currentHistoryRooms = Array.isArray(historyRooms) ? historyRooms : [];
    const historyEl = document.getElementById('history-rooms-list');
    if (!historyEl) return;
    historyEl.replaceChildren();

    if (currentHistoryRooms.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'menu-item empty-hint';
        empty.innerText = t('panel.history_empty');
        historyEl.appendChild(empty);
        return;
    }

    currentHistoryRooms.forEach((entry) => {
        const roomId = typeof entry === 'number' ? entry : entry?.room_id;
        if (!roomId) return;
        const uname = typeof entry === 'object' ? (entry.uname || '') : '';
        const title = typeof entry === 'object' ? (entry.title || '') : '';
        const head = uname ? `${roomId}(${uname})` : `${roomId}`;
        const text = title ? `${head}: ${title}` : head;

        const row = document.createElement('div');
        row.className = 'history-row';

        const label = document.createElement('div');
        label.className = 'menu-item';
        label.innerText = text;
        label.title = text;
        label.onclick = (e) => {
            e.stopPropagation();
            selectAndConnectRoom(roomId);
        };

        const removeBtn = document.createElement('button');
        removeBtn.className = 'history-remove-btn';
        removeBtn.title = t('panel.history_remove');
        removeBtn.innerText = '×';
        removeBtn.onclick = async (e) => {
            e.stopPropagation();
            if (!invoke) return;
            try {
                const updated = await invoke('remove_history_room', { roomId });
                if (lastRoomOptions) {
                    lastRoomOptions.history_rooms = updated;
                }
                renderHistoryList(updated);
            } catch (err) {
                console.error('Failed to remove history room:', err);
            }
        };

        row.appendChild(label);
        row.appendChild(removeBtn);
        historyEl.appendChild(row);
    });
}

async function hydrateInitialState() {
    if (!invoke) return;
    try {
        await ensureBaseLogicalHeight();
        const [i18nPayload, init, plugins, scenesPayload, activePluginsPayload] = await Promise.all([
            invoke('get_i18n'),
            invoke('get_initial_state'),
            invoke('get_plugins'),
            invoke('get_scenes').catch(() => null),
            invoke('get_active_plugins').catch(() => null),
        ]);
        if (i18nPayload) {
            applyTranslations(i18nPayload);
        }
        if (init) {
            if (!currentRoomState.connected || init.room_state?.connected) {
                updateRoomDisplay(init.room_state, { fromBackendEvent: false });
            }
            const stillConnecting = Boolean(init.connecting) && !currentRoomState.connected;
            setConnectingState(stillConnecting);
            updateAccountDisplay(init.auth_state);
            renderHistoryList(init.history_rooms || []);
            updateRecordRawDisplay(init.record_raw);
        }
        if (activePluginsPayload) {
            applyActivePluginsState(activePluginsPayload);
        }
        if (scenesPayload) {
            renderScenes(scenesPayload);
        }
        if (Array.isArray(plugins)) {
            renderPlugins(plugins);
        }
        syncPinUiState();
        updateLanguageButtons(currentLocale);
        await fetchPendingAclCount();
        scheduleSyncPanelMinWidth();
    } catch (e) {
        console.error('Failed to hydrate initial UI state:', e);
    }
}

// Bind Tauri native IPC events (NO /ws subscription in dambo-ui!)
if (listen) {
    listen('room_state_changed', (event) => {
        if (event.payload) {
            updateRoomDisplay(event.payload);
        }
    });

    listen('auth_state_changed', (event) => {
        if (event.payload) {
            updateAccountDisplay(event.payload);
        }
    });

    listen('app_state_changed', (event) => {
        const persisted = event.payload;
        if (!persisted) return;
        if (Array.isArray(persisted.room_history)) {
            if (lastRoomOptions) {
                lastRoomOptions.history_rooms = persisted.room_history;
            }
            renderHistoryList(persisted.room_history);
        }
        if (typeof persisted.record_raw === 'boolean') {
            updateRecordRawDisplay(persisted.record_raw);
        }
    });

    listen('plugins-updated', (event) => {
        if (Array.isArray(event.payload)) {
            renderPlugins(event.payload);
        }
    });

    listen('scenes-updated', (event) => {
        if (event.payload) {
            renderScenes(event.payload);
            renderPlugins(pluginList);
            if (qrDrawerOpen) {
                fetchPluginQrUrls();
            }
        }
    });

    listen('active-plugins-updated', (event) => {
        if (event.payload) {
            applyActivePluginsState(event.payload);
            renderScenes();
            renderPlugins(pluginList);
        }
    });

    listen('acl-updated', () => {
        fetchPendingAclCount();
    });

    listen('i18n-updated', (event) => {
        if (event.payload) {
            applyTranslations(event.payload);
        }
    });
}

function startPanelDragging() {
    const cur = window.__TAURI__?.window?.getCurrentWindow?.();
    if (cur && typeof cur.startDragging === 'function') {
        return cur.startDragging().catch(() =>
            window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_dragging')
        );
    }
    return window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_dragging');
}

function startPanelEastResize() {
    const cur = window.__TAURI__?.window?.getCurrentWindow?.();
    if (cur && typeof cur.startResizeDragging === 'function') {
        return cur.startResizeDragging('East').catch(() =>
            window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_resize_dragging', {
                value: 'East',
            })
        );
    }
    return window.__TAURI_INTERNALS__?.invoke?.('plugin:window|start_resize_dragging', {
        value: 'East',
    });
}

let activePointerResize = null;

function stopPointerEastResize() {
    if (!activePointerResize) return;
    const drag = activePointerResize;
    activePointerResize = null;

    if (drag.rafId !== null) {
        cancelAnimationFrame(drag.rafId);
    }
    window.removeEventListener('pointermove', drag.onMove);
    window.removeEventListener('pointerup', drag.onEnd);
    window.removeEventListener('pointercancel', drag.onEnd);
    drag.handle.removeEventListener('lostpointercapture', drag.onEnd);
    drag.handle.classList.remove('dragging');
    document.documentElement.style.cursor = '';

    try {
        if (drag.handle.hasPointerCapture?.(drag.pointerId)) {
            drag.handle.releasePointerCapture(drag.pointerId);
        }
    } catch (_) {
        // Ignore if capture is already released
    }
}

function startPointerEastResize(handle, startEvent) {
    if (!handle || !invoke) return;
    stopPointerEastResize();

    const pointerId = startEvent.pointerId;
    const startScreenX = startEvent.screenX;
    const startWidth = window.innerWidth;
    let lastSentWidth = Math.round(startWidth);
    let pendingWidth = lastSentWidth;
    let dirty = false;
    let inFlight = false;
    let rafId = null;

    const pumpWidth = async () => {
        if (inFlight || !dirty) return;
        inFlight = true;
        try {
            while (dirty) {
                dirty = false;
                const targetWidth = pendingWidth;
                if (targetWidth === lastSentWidth) continue;
                lastSentWidth = targetWidth;
                try {
                    await invoke('set_panel_width', { width: targetWidth });
                } catch (err) {
                    console.error('Failed to resize panel width:', err);
                }
            }
        } finally {
            inFlight = false;
            if (dirty) {
                pumpWidth();
            }
        }
    };

    const flushWidth = () => {
        rafId = null;
        if (activePointerResize) {
            activePointerResize.rafId = null;
        }
        pumpWidth();
    };

    const onMove = (ev) => {
        if (ev.pointerId !== pointerId) return;
        const deltaX = ev.screenX - startScreenX;
        const maxWidth = Math.max(PANEL_MAX_WIDTH, lastSyncedPanelMinWidth);
        const clamped = Math.max(
            lastSyncedPanelMinWidth,
            Math.min(maxWidth, Math.round(startWidth + deltaX))
        );
        if (clamped !== pendingWidth) {
            pendingWidth = clamped;
            dirty = true;
        }
        if (dirty && rafId === null && !inFlight) {
            rafId = requestAnimationFrame(flushWidth);
            if (activePointerResize) {
                activePointerResize.rafId = rafId;
            }
        }
    };

    const onEnd = (ev) => {
        if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
        if (dirty) {
            pumpWidth();
        }
        stopPointerEastResize();
    };

    activePointerResize = {
        handle,
        pointerId,
        onMove,
        onEnd,
        rafId: null,
    };

    handle.classList.add('dragging');
    document.documentElement.style.cursor = 'ew-resize';
    try {
        handle.setPointerCapture(pointerId);
    } catch (_) {
        // Window listeners continue tracking if capture fails
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    handle.addEventListener('lostpointercapture', onEnd);
}

const resizeHandleEl = document.getElementById('resize-handle-right');
resizeHandleEl?.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (IS_MACOS || e.pointerType !== 'mouse') {
        startPointerEastResize(resizeHandleEl, e);
        return;
    }
    Promise.resolve(startPanelEastResize()).catch(() => {
        startPointerEastResize(resizeHandleEl, e);
    });
});

let activePointerMove = null;

function stopPointerPanelMove() {
    if (!activePointerMove) return;
    const drag = activePointerMove;
    activePointerMove = null;

    if (drag.rafId !== null) {
        cancelAnimationFrame(drag.rafId);
    }
    window.removeEventListener('pointermove', drag.onMove);
    window.removeEventListener('pointerup', drag.onEnd);
    window.removeEventListener('pointercancel', drag.onEnd);
    drag.target.removeEventListener('lostpointercapture', drag.onEnd);

    try {
        if (drag.target.hasPointerCapture?.(drag.pointerId)) {
            drag.target.releasePointerCapture(drag.pointerId);
        }
    } catch (_) {
        // Ignore if capture is already released
    }

    drag.endWhenIdle();
}

function startPointerPanelMove(target, startEvent) {
    if (!target || !invoke) return;
    stopPointerPanelMove();

    const pointerId = startEvent.pointerId;
    const startScreenX = startEvent.screenX;
    const startScreenY = startEvent.screenY;
    let latestDx = 0;
    let latestDy = 0;
    let lastSentDx = 0;
    let lastSentDy = 0;
    let dirty = false;
    let inFlight = false;
    let finished = false;
    let endSent = false;
    let rafId = null;

    try {
        target.setPointerCapture(pointerId);
    } catch (_) {
        // Window listeners continue tracking if capture fails
    }

    const beginPromise = Promise.resolve(invoke('begin_panel_move')).catch((err) => {
        console.error('Failed to begin pointer panel move:', err);
    });

    const finalizeBackendMove = () => {
        if (endSent) return;
        endSent = true;
        invoke('end_panel_move').catch(() => {});
    };

    const pumpMove = async () => {
        if (inFlight || !dirty) return;
        inFlight = true;
        try {
            await beginPromise;
            while (dirty) {
                dirty = false;
                const dx = latestDx;
                const dy = latestDy;
                if (dx === lastSentDx && dy === lastSentDy) continue;
                lastSentDx = dx;
                lastSentDy = dy;
                try {
                    await invoke('move_panel_by', { dx, dy });
                } catch (err) {
                    console.error('Failed to move panel:', err);
                }
            }
        } finally {
            inFlight = false;
            if (dirty) {
                pumpMove();
            } else if (finished) {
                finalizeBackendMove();
            }
        }
    };

    const flushMove = () => {
        rafId = null;
        if (activePointerMove) {
            activePointerMove.rafId = null;
        }
        pumpMove();
    };

    const onMove = (ev) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.screenX - startScreenX;
        const dy = ev.screenY - startScreenY;
        if (dx === latestDx && dy === latestDy) return;
        latestDx = dx;
        latestDy = dy;
        dirty = true;
        if (rafId === null && !inFlight) {
            rafId = requestAnimationFrame(flushMove);
            if (activePointerMove) {
                activePointerMove.rafId = rafId;
            }
        }
    };

    const onEnd = (ev) => {
        if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
        finished = true;
        if (dirty) {
            pumpMove();
        }
        stopPointerPanelMove();
    };

    activePointerMove = {
        target,
        pointerId,
        onMove,
        onEnd,
        rafId: null,
        endWhenIdle: () => {
            finished = true;
            if (!inFlight && !dirty) {
                finalizeBackendMove();
            }
        },
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    target.addEventListener('lostpointercapture', onEnd);
}

const dragHandleEl = document.getElementById('drag-handle');
dragHandleEl?.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.pointerType !== 'mouse') {
        startPointerPanelMove(dragHandleEl, e);
        return;
    }
    Promise.resolve(startPanelDragging()).catch((err) => {
        console.error('Failed to start panel drag:', err);
    });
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
    Promise.resolve(startPanelDragging()).catch((err) => {
        console.error('Failed to start panel drag:', err);
    });
});

const roomInputEl = document.getElementById('room-input');
const roomSwitchBtnEl = document.getElementById('room-switch-btn');

function restoreRoomInputToActive() {
    if (!roomInputEl) return;
    pendingRoomDraft = null;
    roomInputEl.value = activeRoomLabel;
    roomInputEl.title = activeRoomLabel;
    syncRoomActionButton();
}

function blurRoomInputWithoutRevert() {
    if (!roomInputEl) return;
    suppressRoomBlurRevert = true;
    try {
        roomInputEl.blur();
    } finally {
        suppressRoomBlurRevert = false;
    }
}

roomInputEl?.addEventListener('focus', () => {
    skipNextRoomInputMouseUp = true;
    roomInputEl.select();
});

roomInputEl?.addEventListener('mouseup', (e) => {
    if (skipNextRoomInputMouseUp) {
        skipNextRoomInputMouseUp = false;
        e.preventDefault();
    }
});

roomInputEl?.addEventListener('blur', () => {
    skipNextRoomInputMouseUp = false;
    if (!suppressRoomBlurRevert && !isConnecting) {
        restoreRoomInputToActive();
    }
});

roomInputEl?.addEventListener('input', () => {
    pendingRoomDraft = roomInputEl.value;
    syncRoomActionButton();
});

roomInputEl?.addEventListener('keydown', async (e) => {
    skipNextRoomInputMouseUp = false;
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        const input = roomInputEl.value.trim();
        setDropdownOpen(false);
        if (input && !isConnecting) {
            blurRoomInputWithoutRevert();
            await connectTarget(input);
        }
    } else if (e.key === 'Escape') {
        e.preventDefault();
        roomInputEl.blur();
    }
});

document.getElementById('room-dropdown-btn')?.addEventListener('click', async () => {
    const menu = document.getElementById('room-dropdown-menu');
    const willOpen = menu ? menu.classList.contains('hidden') : false;
    setDropdownOpen(willOpen);
    if (willOpen && invoke) {
        try {
            const options = await invoke('fetch_room_options');
            renderRoomOptions(options);
        } catch (e) {
            console.error('Failed to fetch room options:', e);
        }
    }
});

roomSwitchBtnEl?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
});
roomSwitchBtnEl?.addEventListener('mousedown', (e) => {
    e.preventDefault();
});

roomSwitchBtnEl?.addEventListener('click', async () => {
    if (!invoke || isConnecting) return;
    const input = (roomInputEl?.value || '').trim();
    const isConnectedRoom = Boolean(currentRoomState.connected && currentRoomState.room_id > 0);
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
    setDanmakuBarOpen(!isDanmakuBarOpen);
});

document.getElementById('hub-acl-review-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!invoke) return;
    closeAllMenus();
    try {
        await invoke('open_admin_console', { view: 'acl' });
        showToast(t('toast.opened_admin'));
    } catch (err) {
        console.error('open_admin_console(acl) failed:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
});

document.getElementById('console-open-btn')?.addEventListener('click', async () => {
    if (!invoke) return;
    closeAllMenus();
    try {
        await invoke('open_admin_console', { view: 'plugins' });
        showToast(t('toast.opened_admin'));
    } catch (e) {
        console.error('open_admin_console failed:', e);
        showToast(t('toast.error_prefix', { error: String(e) }));
    }
});

document.getElementById('console-qr-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (qrDrawerOpen && qrTarget === '__admin__') {
        setQrDrawerOpen(false);
    } else {
        openPluginQrView('__admin__', 'view');
    }
});

document.getElementById('scene-accordion-toggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setSceneListExpanded(!sceneListExpanded);
});

document.getElementById('scene-desktop-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!invoke) return;
    const activeScene = getActiveBusinessScene();
    const scenePlugin = getScenePluginDto();
    if (!activeScene || !scenePlugin) return;
    const isDesktopOpen = Boolean(scenePlugin.is_desktop_open);
    const displayName = formatSceneDisplayName(activeScene);
    try {
        if (isDesktopOpen) {
            await invoke('close_plugin_desktop', { pluginName: scenePlugin.name });
            showToast(t('toast.closed_desktop', { name: displayName }));
        } else {
            await invoke('open_plugin_desktop', { pluginName: scenePlugin.name });
            showToast(t('toast.opened_desktop', { name: displayName }));
        }
        const [freshScenes, freshPlugins] = await Promise.all([
            invoke('get_scenes').catch(() => null),
            invoke('get_plugins').catch(() => null),
        ]);
        if (freshScenes) {
            renderScenes(freshScenes);
        }
        if (Array.isArray(freshPlugins)) {
            renderPlugins(freshPlugins);
        }
    } catch (err) {
        console.error('toggle desktop scene overlay failed:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
});

document.getElementById('scene-copy-url-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    const activeScene = getActiveBusinessScene();
    if (!activeScene) return;
    const scenePlugin = getScenePluginDto();
    const copyBtn = document.getElementById('scene-copy-url-btn');
    const url = scenePlugin && scenePlugin.url ? scenePlugin.url : '';
    if (!url) return;
    try {
        await navigator.clipboard.writeText(url);
        if (copyBtn) {
            if (sceneCopyResetTimer !== null) {
                clearTimeout(sceneCopyResetTimer);
            }
            copyBtn.classList.add('copied');
            copyBtn.replaceChildren(createCheckSvgIcon(12));
            sceneCopyResetTimer = setTimeout(() => {
                sceneCopyResetTimer = null;
                copyBtn.classList.remove('copied');
                copyBtn.replaceChildren(createLinkSvgIcon(12));
            }, 1500);
        }
        showToast(t('toast.copied_url', { url }));
    } catch (err) {
        console.error('Failed to copy scene url:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
});

document.getElementById('scene-settings-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    const activeScene = getActiveBusinessScene();
    if (!activeScene || !invoke) return;
    const canvasPlugin = getScenePluginDto();
    const pluginName = canvasPlugin ? canvasPlugin.name : 'canvas';
    setPluginMenuOpen(false);
    try {
        await invoke('open_plugin_manage', { pluginName });
        showToast(t('toast.opened_scene_manage', { name: formatSceneDisplayName(activeScene) }));
    } catch (err) {
        console.error('open_plugin_manage(canvas) failed:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
});

document.getElementById('plugin-dropdown-btn')?.addEventListener('click', async () => {
    const menu = document.getElementById('plugin-dropdown-menu');
    const willOpen = menu ? menu.classList.contains('hidden') : false;
    setPluginMenuOpen(willOpen);
    if (willOpen && invoke) {
        try {
            const [scenesPayload, plugins] = await Promise.all([
                invoke('get_scenes'),
                invoke('get_plugins'),
                fetchPendingAclCount(),
            ]);
            if (scenesPayload) {
                renderScenes(scenesPayload);
            }
            if (Array.isArray(plugins)) {
                renderPlugins(plugins);
            }
        } catch (e) {
            console.error('Failed to refresh scenes/plugins:', e);
        }
    }
});

document.getElementById('plugin-qr-close-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setQrDrawerOpen(false);
});

document.querySelectorAll('#plugin-qr-page-row .hub-qr-seg-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const page = btn.getAttribute('data-qr-page') === 'manage' ? 'manage' : 'view';
        if (qrPluginPage === page) return;
        qrPluginPage = page;
        syncQrViewControls();
        fetchPluginQrUrls();
    });
});

document.getElementById('plugin-qr-copy-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    const copyBtn = document.getElementById('plugin-qr-copy-btn');
    const url = copyBtn?.dataset.copyUrl || document.getElementById('plugin-qr-url-text')?.innerText || '';
    if (!url) return;
    try {
        await navigator.clipboard.writeText(url);
        if (copyBtn) {
            copyBtn.classList.add('copied');
            copyBtn.innerText = t('lan.copied');
            setTimeout(() => {
                copyBtn.classList.remove('copied');
                copyBtn.innerText = t('lan.copy_url');
            }, 1500);
        }
    } catch (err) {
        console.error('Failed to copy QR url:', err);
        showToast(t('toast.error_prefix', { error: String(err) }));
    }
});

document.getElementById('plugin-open-dir-btn')?.addEventListener('click', () => {
    if (invoke) {
        invoke('open_plugins_dir').catch(console.error);
    }
});

let miniGesture = null;

function clearMiniGesture() {
    if (!miniGesture) return;
    window.removeEventListener('pointermove', miniGesture.onMove);
    window.removeEventListener('pointerup', miniGesture.onUp);
    window.removeEventListener('pointercancel', miniGesture.onCancel);
    miniGesture = null;
}

document.getElementById('pin-btn')?.addEventListener('click', () => {
    setMiniMode(true);
});

const miniCapsuleEl = document.getElementById('mini-capsule');
miniCapsuleEl?.addEventListener('pointerdown', (e) => {
    if (!isMiniMode || miniModeTransitioning) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    clearMiniGesture();

    const pointerId = e.pointerId;
    const startX = e.screenX;
    const startY = e.screenY;
    const isMouse = e.pointerType === 'mouse' || !e.pointerType;
    let dragged = false;

    const onMove = (ev) => {
        if (ev.pointerId !== pointerId || dragged) return;
        const dist = Math.hypot(ev.screenX - startX, ev.screenY - startY);
        if (dist >= MINI_DRAG_THRESHOLD_PX) {
            dragged = true;
            clearMiniGesture();
            if (isMouse) {
                Promise.resolve(startPanelDragging()).catch((err) => {
                    console.error('Failed to start mini capsule drag:', err);
                });
            } else {
                startPointerPanelMove(miniCapsuleEl, e);
            }
        }
    };

    const onUp = (ev) => {
        if (ev.pointerId !== pointerId) return;
        const shouldExpand = !dragged;
        clearMiniGesture();
        if (shouldExpand && isMiniMode) {
            setMiniMode(false);
        }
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
    if (!isMiniMode) return;
    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setMiniMode(false);
    }
});

document.getElementById('min-btn')?.addEventListener('click', () => {
    if (invoke) invoke('minimize_window').catch(console.error);
});
document.getElementById('close-btn')?.addEventListener('click', () => {
    if (invoke) invoke('close_window').catch(console.error);
});

document.getElementById('account-badge')?.addEventListener('click', () => {
    if (invoke) invoke('open_qr_login').catch(console.error);
});

document.getElementById('more-btn')?.addEventListener('click', () => {
    const moreMenu = document.getElementById('more-dropdown-menu');
    const willOpen = moreMenu ? moreMenu.classList.contains('hidden') : false;
    setMoreMenuOpen(willOpen);
});

document.getElementById('more-record-raw-btn')?.addEventListener('click', async () => {
    if (!invoke) return;
    try {
        const nextState = await invoke('set_record_raw', { enabled: !recordRawEnabled });
        updateRecordRawDisplay(nextState);
        showToast(t(nextState ? 'toast.record_raw_on' : 'toast.record_raw_off'));
    } catch (e) {
        console.error('Failed to toggle record_raw:', e);
        showToast(t('toast.error_prefix', { error: String(e) }));
    } finally {
        setMoreMenuOpen(false);
    }
});

document.getElementById('more-open-config-btn')?.addEventListener('click', () => {
    setMoreMenuOpen(false);
    if (invoke) invoke('open_config_file').catch(console.error);
});

document.getElementById('more-open-rec-btn')?.addEventListener('click', () => {
    setMoreMenuOpen(false);
    if (invoke) invoke('open_folder', { kind: 'record' }).catch(console.error);
});

document.getElementById('more-open-log-btn')?.addEventListener('click', () => {
    setMoreMenuOpen(false);
    if (invoke) invoke('open_folder', { kind: 'log' }).catch(console.error);
});

const langSubmenuGroup = document.getElementById('more-lang-submenu-group');
langSubmenuGroup?.addEventListener('mouseenter', () => {
    setLangSubmenuOpen(true);
});
langSubmenuGroup?.addEventListener('mouseleave', () => {
    setLangSubmenuOpen(false);
});
document.querySelectorAll('#more-dropdown-menu > .more-menu-item').forEach((item) => {
    item.addEventListener('mouseenter', () => {
        setLangSubmenuOpen(false);
    });
});
document.getElementById('more-lang-trigger')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const submenu = document.getElementById('more-lang-submenu');
    const isHidden = submenu ? submenu.classList.contains('hidden') : true;
    setLangSubmenuOpen(isHidden);
});

document.querySelectorAll('#more-lang-submenu .more-lang-option').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const locale = btn.getAttribute('data-locale');
        if (!locale || !invoke) return;
        try {
            const payload = await invoke('set_locale', { locale });
            if (payload) {
                applyTranslations(payload);
            } else {
                updateLanguageButtons(locale);
            }
            const label = btn.querySelector('.menu-item-label')?.innerText.trim() || locale;
            showToast(t('toast.locale_updated', { locale: label }));
        } catch (err) {
            console.error('Failed to switch locale:', err);
            showToast(t('toast.error_prefix', { error: String(err) }));
        } finally {
            setMoreMenuOpen(false);
        }
    });
});

document.addEventListener('click', (e) => {
    if (e.target instanceof Node && !e.target.isConnected) {
        return;
    }

    const roomMenu = document.getElementById('room-dropdown-menu');
    const roomGroup = document.querySelector('.room-selector-group');
    if (roomMenu && !roomMenu.classList.contains('hidden') && roomGroup && !roomGroup.contains(e.target)) {
        setDropdownOpen(false);
    }

    const pluginMenu = document.getElementById('plugin-dropdown-menu');
    const pluginGroup = document.querySelector('.plugin-menu-group');
    if (pluginMenu && !pluginMenu.classList.contains('hidden')) {
        if (pluginGroup && !pluginGroup.contains(e.target)) {
            setPluginMenuOpen(false);
        } else if (sceneListExpanded) {
            const scenePopover = document.getElementById('scene-expand-list');
            const sceneToggle = document.getElementById('scene-accordion-toggle');
            if (
                scenePopover &&
                !scenePopover.contains(e.target) &&
                (!sceneToggle || !sceneToggle.contains(e.target))
            ) {
                setSceneListExpanded(false);
            }
        }
    }

    const moreMenu = document.getElementById('more-dropdown-menu');
    const moreGroup = document.querySelector('.more-menu-group');
    if (moreMenu && !moreMenu.classList.contains('hidden') && moreGroup && !moreGroup.contains(e.target)) {
        setMoreMenuOpen(false);
    }
});

document.addEventListener('pointerdown', (e) => {
    if (!isDanmakuBarOpen) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (target.closest('#danmaku-bar')) return;
    if (target.closest('#room-switch-btn')) return;
    if (target.closest('#drag-handle, #resize-handle-right')) return;
    if (target.closest('button, input, textarea, select, a, .room-pill, .menu-item, .plugin-row')) {
        setDanmakuBarOpen(false);
    }
}, true);

async function submitDanmaku() {
    const input = document.getElementById('danmaku-input');
    if (!invoke || !input || isSendingDanmaku) return;
    if (!canSendDanmaku()) {
        syncDanmakuUiState();
        return;
    }
    if (Date.now() < danmakuCooldownUntil) return;

    const msg = input.value.trim();
    if (!msg) return;

    isSendingDanmaku = true;
    syncDanmakuSendButton();
    try {
        await invoke('send_danmaku', { msg });
        input.value = '';
        danmakuCooldownUntil = Date.now() + DANMAKU_COOLDOWN_MS;
        if (danmakuCooldownTimer !== null) {
            clearTimeout(danmakuCooldownTimer);
        }
        danmakuCooldownTimer = setTimeout(() => {
            danmakuCooldownTimer = null;
            syncDanmakuSendButton();
        }, DANMAKU_COOLDOWN_MS);
    } catch (err) {
        console.error('Failed to send danmaku:', err);
        showToast(String(err));
    } finally {
        isSendingDanmaku = false;
        syncDanmakuSendButton();
        if (isDanmakuBarOpen) {
            input.focus({ preventScroll: true });
        }
    }
}

const danmakuInputEl = document.getElementById('danmaku-input');
danmakuInputEl?.addEventListener('input', syncDanmakuSendButton);
danmakuInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        submitDanmaku();
    }
});

const danmakuSendBtnEl = document.getElementById('danmaku-send-btn');
danmakuSendBtnEl?.addEventListener('pointerdown', (e) => {
    e.preventDefault();
});
danmakuSendBtnEl?.addEventListener('click', () => {
    submitDanmaku();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (sceneListExpanded) {
            setSceneListExpanded(false);
            return;
        }
        closeAllMenus();
        if (isDanmakuBarOpen) {
            setDanmakuBarOpen(false);
        }
    }
});

window.addEventListener('blur', () => {
    clearMiniGesture();
    stopPointerEastResize();
    stopPointerPanelMove();
    closeAllMenus();
    if (document.activeElement === roomInputEl) {
        roomInputEl.blur();
    }
});

document.addEventListener('DOMContentLoaded', hydrateInitialState);
