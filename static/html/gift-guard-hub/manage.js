import {
    FALLBACK_CONFIG,
    STORAGE_NS,
    createEmptyHubState,
    createTranslator,
    resolveLocale,
    roomHubKey,
} from './shared.js';
import {
    copyToClipboard,
    createAuthModalController,
    createToast,
    delegateActions,
    findSceneByRef,
    runWithAuthRetry,
    sceneUrlKey,
    updateUrlSceneParam,
} from '/sdk/shared/manage-kit.js';

const { el, clamp } = Dambo.utils;
const $ = (id) => document.getElementById(id);
const showToast = createToast($('toast'));

const dom = {
    root: $('dambo-manage-root'),
    sceneSelect: $('scene-select'),
    roomMeta: $('room-meta-label'),
    viewMode: $('cfg-view-mode'),
    currencyMode: $('cfg-currency-mode'),
    viewerMinBat: $('cfg-viewer-min-bat'),
    hideAmounts: $('cfg-hide-amounts'),
    goalEnabled: $('cfg-goal-enabled'),
    goalType: $('cfg-goal-type'),
    goalTitle: $('cfg-goal-title'),
    goalGiftName: $('cfg-goal-gift-name'),
    goalTarget: $('cfg-goal-target'),
    goalAutoNext: $('cfg-goal-auto-next'),
    goalNextStep: $('cfg-goal-next-step'),
    linkScoreboard: $('cfg-link-scoreboard'),
    scoreboardBonus: $('cfg-scoreboard-bonus'),
    bgStyle: $('cfg-bg-style'),
    bgOpacity: $('cfg-bg-opacity'),
    valBgOpacity: $('val-bg-opacity'),
    locale: $('cfg-locale'),
};

let scenes = [];
let editingSceneId = 0;
let activeRoomId = 0;
let activeRoomName = '';
let cfg = { ...FALLBACK_CONFIG };
let t = createTranslator(resolveLocale(cfg.locale));

const authModal = createAuthModalController({
    modalEl: $('auth-modal'),
    inputEl: $('auth-token-input'),
    submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'),
    errorEl: $('auth-error-text'),
    onUnlock: async (token) => Dambo.plugin.unlockManage(token),
});

function renderSceneSelect() {
    dom.sceneSelect.replaceChildren();
    if (scenes.length === 0) {
        dom.sceneSelect.disabled = true;
        dom.sceneSelect.appendChild(el('option', { value: '' }, '默认场景'));
        return;
    }
    dom.sceneSelect.disabled = false;
    scenes.forEach((sc) => {
        const label = sc.slug ? `${sc.name} (${sc.slug})` : `${sc.name} (#${sc.id})`;
        dom.sceneSelect.appendChild(el('option', {
            value: String(sc.id),
            selected: Number(sc.id) === Number(editingSceneId),
        }, label));
    });
}

function renderRoomLabel() {
    dom.roomMeta.textContent = activeRoomId > 0
        ? (activeRoomName ? `${activeRoomName} (${activeRoomId})` : `#${activeRoomId}`)
        : t('room_none');
}

function renderForm() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = t('manage_title');
    $('ui-manage-title').textContent = t('manage_title');
    $('btn-save-cfg').textContent = t('btn_save');
    $('btn-reset-cfg').textContent = t('btn_reset');
    $('btn-clear-room').textContent = t('btn_clear_room');
    $('btn-copy-host').textContent = t('btn_copy_host');
    $('btn-copy-viewer').textContent = t('btn_copy_viewer');
    renderRoomLabel();

    dom.viewMode.value = cfg.view_mode === 'viewer' ? 'viewer' : 'host';
    dom.currencyMode.value = cfg.currency_mode === 'battery' ? 'battery' : 'cny';
    dom.viewerMinBat.value = String(Math.round(clamp(cfg.viewer_min_battery, 0, 10000, 10)));
    dom.hideAmounts.checked = Boolean(cfg.hide_amounts);
    dom.goalEnabled.checked = cfg.goal_enabled !== false;
    dom.goalType.value = ['guard', 'gift_count', 'battery'].includes(cfg.goal_type) ? cfg.goal_type : 'guard';
    dom.goalTitle.value = String(cfg.goal_title || '');
    dom.goalGiftName.value = String(cfg.goal_gift_name || '');
    dom.goalTarget.value = String(Math.round(clamp(cfg.goal_target, 1, 1000000, 5)));
    dom.goalAutoNext.checked = cfg.goal_auto_next !== false;
    dom.goalNextStep.value = String(Math.round(clamp(cfg.goal_next_step, 0, 100000, 5)));
    dom.linkScoreboard.checked = Boolean(cfg.link_scoreboard);
    dom.scoreboardBonus.value = String(Math.round(clamp(cfg.scoreboard_bonus, 1, 100000, 100)));
    dom.bgStyle.value = cfg.bg_style === 'transparent' ? 'transparent' : 'glass';
    const op = clamp(cfg.bg_opacity, 0, 1, 0.86);
    dom.bgOpacity.value = String(op);
    dom.valBgOpacity.textContent = `${Math.round(op * 100)}%`;
    dom.locale.value = cfg.locale || 'auto';
}

async function loadSceneConfig(sceneId) {
    editingSceneId = Math.max(0, Math.floor(Number(sceneId || 0)));
    const matched = findSceneByRef(scenes, editingSceneId);
    if (matched) updateUrlSceneParam(String(matched.url_key || '').trim() || sceneUrlKey(matched));
    renderSceneSelect();
    const raw = editingSceneId > 0
        ? await Dambo.config.getForScene(editingSceneId).catch(() => FALLBACK_CONFIG)
        : await Dambo.config.get().catch(() => FALLBACK_CONFIG);
    cfg = { ...FALLBACK_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) };
    renderForm();
}

delegateActions(dom.root, {
    'copy-host': () => {
        const url = `${window.location.origin}/gift-guard-hub/?mode=host`;
        copyToClipboard(url).then(() => showToast(t('toast_copied'), 'ok')).catch(() => showToast(url, 'warn'));
    },
    'copy-viewer': () => {
        const url = `${window.location.origin}/gift-guard-hub/?mode=viewer&safe_top=0`;
        copyToClipboard(url).then(() => showToast(t('toast_copied'), 'ok')).catch(() => showToast(url, 'warn'));
    },
    'clear-room': async () => {
        try {
            await runWithAuthRetry(async () => {
                await Dambo.storage.set(STORAGE_NS, roomHubKey(activeRoomId), createEmptyHubState(activeRoomId));
                showToast(t('toast_cleared'), 'ok');
            }, authModal);
        } catch (err) {
            showToast(err?.message || String(err), 'danger');
        }
    },
    'save-cfg': async () => {
        const patch = {
            view_mode: dom.viewMode.value === 'viewer' ? 'viewer' : 'host',
            currency_mode: dom.currencyMode.value === 'battery' ? 'battery' : 'cny',
            viewer_min_battery: Math.round(clamp(dom.viewerMinBat.value, 0, 10000, 10)),
            hide_amounts: Boolean(dom.hideAmounts.checked),
            goal_enabled: Boolean(dom.goalEnabled.checked),
            goal_type: ['guard', 'gift_count', 'battery'].includes(dom.goalType.value) ? dom.goalType.value : 'guard',
            goal_title: String(dom.goalTitle.value || '').trim().slice(0, 40),
            goal_gift_name: String(dom.goalGiftName.value || '').trim().slice(0, 32),
            goal_target: Math.round(clamp(dom.goalTarget.value, 1, 1000000, 5)),
            goal_auto_next: Boolean(dom.goalAutoNext.checked),
            goal_next_step: Math.round(clamp(dom.goalNextStep.value, 0, 100000, 5)),
            link_scoreboard: Boolean(dom.linkScoreboard.checked),
            scoreboard_bonus: Math.round(clamp(dom.scoreboardBonus.value, 1, 100000, 100)),
            bg_style: dom.bgStyle.value === 'transparent' ? 'transparent' : 'glass',
            bg_opacity: clamp(dom.bgOpacity.value, 0, 1, 0.86),
            locale: dom.locale.value || 'auto',
        };
        try {
            await runWithAuthRetry(async () => {
                if (editingSceneId > 0) await Dambo.config.setForScene(editingSceneId, patch);
                else await Dambo.config.set(patch);
                cfg = { ...cfg, ...patch };
                renderForm();
                showToast(t('toast_saved'), 'ok');
            }, authModal);
        } catch (err) {
            showToast(err?.message || String(err), 'danger');
        }
    },
    'reset-cfg': async () => {
        try {
            await runWithAuthRetry(async () => {
                await Dambo.config.reset();
                await loadSceneConfig(editingSceneId);
                showToast(t('toast_reset'), 'ok');
            }, authModal);
        } catch (err) {
            showToast(err?.message || String(err), 'danger');
        }
    },
});

dom.sceneSelect.addEventListener('change', (ev) => {
    const nextId = Number(ev.target.value || 0);
    if (nextId !== editingSceneId) loadSceneConfig(nextId);
});
dom.bgOpacity.addEventListener('input', () => {
    dom.valBgOpacity.textContent = `${Math.round(Number(dom.bgOpacity.value || 0) * 100)}%`;
});

async function boot() {
    try {
        const resp = await Dambo.scene.list();
        scenes = (Array.isArray(resp?.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
        const urlRef = String(Dambo.scene?.key || '').trim() || (Dambo.scene?.id > 0 ? String(Dambo.scene.id) : '');
        const matched = findSceneByRef(scenes, urlRef);
        const activeId = Number(resp?.active_scene || 0);
        editingSceneId = matched ? Number(matched.id) : (activeId > 0 && scenes.some((s) => Number(s.id) === activeId) ? activeId : (scenes[0] ? Number(scenes[0].id) : 0));
    } catch (_) {
        scenes = [];
        editingSceneId = 0;
    }
    const srv = Dambo?.system?.currentSession ? await Dambo.system.currentSession().catch(() => null) : null;
    if (srv?.room_id > 0) {
        activeRoomId = Number(srv.room_id);
        activeRoomName = srv.room_uname || '';
    }
    await loadSceneConfig(editingSceneId);

    const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
    client.on('room_state', (rs) => {
        activeRoomId = Math.floor(Number(rs?.room_id || 0));
        activeRoomName = rs?.room_uname || '';
        renderRoomLabel();
    });
}

boot();
