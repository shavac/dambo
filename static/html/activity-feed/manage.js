import {
    FALLBACK_CONFIG,
    STORAGE_NS,
    createEmptyRoomActivity,
    createTranslator,
    resolveLocale,
    roomStateKey,
    roomVeteransKey,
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
    showEnter: $('cfg-show-enter'),
    showLike: $('cfg-show-like'),
    showFollow: $('cfg-show-follow'),
    showShare: $('cfg-show-share'),
    showMedal: $('cfg-show-medal'),
    mergeWindow: $('cfg-merge-window'),
    vipMedal: $('cfg-vip-medal'),
    maxItems: $('cfg-max-items'),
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
    $('btn-copy-url').textContent = t('btn_copy_url');
    $('btn-copy-nosafe').textContent = t('btn_copy_nosafe');
    renderRoomLabel();

    dom.showEnter.checked = Boolean(cfg.show_enter);
    dom.showLike.checked = Boolean(cfg.show_like);
    dom.showFollow.checked = Boolean(cfg.show_follow);
    dom.showShare.checked = Boolean(cfg.show_share);
    dom.showMedal.checked = Boolean(cfg.show_medal_upgrade);
    dom.mergeWindow.value = String(Math.round(clamp(cfg.merge_window_ms, 0, 15000, 4000)));
    dom.vipMedal.value = String(Math.round(clamp(cfg.vip_medal_min_level, 1, 60, 10)));
    dom.maxItems.value = String(Math.round(clamp(cfg.max_items, 20, 500, 120)));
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
    'copy-url': () => {
        const url = `${window.location.origin}/activity-feed/`;
        copyToClipboard(url).then(() => showToast(t('toast_copied'), 'ok')).catch(() => showToast(url, 'warn'));
    },
    'copy-nosafe': () => {
        const url = `${window.location.origin}/activity-feed/?safe_top=0`;
        copyToClipboard(url).then(() => showToast(t('toast_copied'), 'ok')).catch(() => showToast(url, 'warn'));
    },
    'clear-room': async () => {
        try {
            await runWithAuthRetry(async () => {
                const key = roomStateKey(activeRoomId);
                const prev = await Dambo.storage.get(STORAGE_NS, key).catch(() => null);
                if (activeRoomId > 0 && prev && Array.isArray(prev.items)) {
                    const vKey = roomVeteransKey(activeRoomId);
                    const prevV = await Dambo.storage.get(STORAGE_NS, vKey).catch(() => ({}));
                    const nextV = prevV && typeof prevV === 'object' ? { ...prevV } : {};
                    for (const it of prev.items) {
                        if (it?.uid > 0) nextV[String(it.uid)] = Math.max(Number(nextV[String(it.uid)] || 0), Number(it.ts || Date.now()));
                    }
                    await Dambo.storage.set(STORAGE_NS, vKey, nextV);
                }
                await Dambo.storage.set(STORAGE_NS, key, createEmptyRoomActivity(activeRoomId));
                showToast(t('toast_cleared'), 'ok');
            }, authModal);
        } catch (err) {
            showToast(err?.message || String(err), 'danger');
        }
    },
    'save-cfg': async () => {
        const patch = {
            show_enter: Boolean(dom.showEnter.checked),
            show_like: Boolean(dom.showLike.checked),
            show_follow: Boolean(dom.showFollow.checked),
            show_share: Boolean(dom.showShare.checked),
            show_medal_upgrade: Boolean(dom.showMedal.checked),
            merge_window_ms: Math.round(clamp(dom.mergeWindow.value, 0, 15000, 4000)),
            vip_medal_min_level: Math.round(clamp(dom.vipMedal.value, 1, 60, 10)),
            max_items: Math.round(clamp(dom.maxItems.value, 20, 500, 120)),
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
