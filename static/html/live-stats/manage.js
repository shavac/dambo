import {
    FALLBACK_CONFIG,
    STORAGE_NS,
    archiveAndStartNewSession,
    createEmptySession,
    createTranslator,
    formatDateTime,
    formatMoney,
    loadRoomArchiveIndex,
    loadRoomSession,
    normalizeSession,
    resolveLocale,
    roomArchiveIndexKey,
    roomArchiveKey,
} from './shared.js';
import {
    copyToClipboard,
    createAuthModalController,
    createToast,
    delegateActions,
    findSceneByRef,
    sceneUrlKey,
    updateUrlSceneParam,
} from '/sdk/shared/manage-kit.js';

const { el, clamp } = Dambo.utils;
const $ = (id) => document.getElementById(id);
const showToast = createToast($('toast'));

const dom = {
    root: $('dambo-manage-root'),
    sceneSelect: $('scene-select'),
    newSessionBtn: $('btn-new-session'),
    curSessionMeta: $('cur-session-meta'),
    kpiGrid: $('manage-kpi-grid'),
    hideAmounts: $('cfg-hide-amounts'),
    showDanmuInFeed: $('cfg-show-danmu-feed'),
    autoNewLive: $('cfg-auto-new-live'),
    currencyMode: $('cfg-currency-mode'),
    defaultTab: $('cfg-default-tab'),
    maxItems: $('cfg-max-items'),
    vipMedalMinLevel: $('cfg-vip-medal-min-level'),
    bgStyle: $('cfg-bg-style'),
    bgOpacity: $('cfg-bg-opacity'),
    valBgOpacity: $('val-bg-opacity'),
    locale: $('cfg-locale'),
    archiveCount: $('archive-count-badge'),
    archiveList: $('archive-list'),
    archiveDetail: $('archive-detail'),
};

let scenes = [];
let editingSceneId = 0;
let activeRoomId = 0;
let activeRoomState = null;
let cfg = { ...FALLBACK_CONFIG };
let t = createTranslator(resolveLocale(cfg.locale));
let curSession = createEmptySession();
let archiveIndex = [];
let newSessionArmed = false;
let newSessionTimer = null;

const authModal = createAuthModalController({
    modalEl: $('auth-modal'),
    inputEl: $('auth-token-input'),
    submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'),
    errorEl: $('auth-error-text'),
    onUnlock: async (token) => {
        await Dambo.plugin.unlockManage(token);
    },
});

async function withAuthRetry(fn) {
    try {
        return await fn();
    } catch (err) {
        if (err && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
            const ok = await authModal.open();
            if (ok) return await fn();
            return null;
        }
        showToast((err && err.message) || String(err), 'danger');
        return null;
    }
}

function renderSceneSelect() {
    dom.sceneSelect.replaceChildren();
    if (scenes.length === 0) {
        dom.sceneSelect.disabled = true;
        dom.sceneSelect.appendChild(el('option', { value: '' }, '默认场景'));
        return;
    }
    dom.sceneSelect.disabled = false;
    scenes.forEach((sc) => {
        const key = String(sc.url_key || '').trim() || sceneUrlKey(sc);
        const label = sc.slug ? `${sc.name} (${sc.slug})` : `${sc.name} (#${sc.id})`;
        dom.sceneSelect.appendChild(el('option', {
            value: String(sc.id),
            selected: Number(sc.id) === Number(editingSceneId),
        }, label));
    });
}

function renderConfigForm() {
    const loc = resolveLocale(cfg.locale);
    document.documentElement.lang = loc;
    t = createTranslator(loc);
    document.title = t('manage_title');
    $('ui-manage-title').textContent = t('manage_title');
    $('lbl-scene').textContent = t('scene_label');
    $('btn-copy-url').textContent = t('btn_copy_url');
    $('btn-copy-nosafe').textContent = t('btn_copy_nosafe');
    if (!newSessionArmed) dom.newSessionBtn.textContent = t('btn_new_session');
    $('btn-save-cfg').textContent = t('btn_save');
    $('btn-reset-cfg').textContent = t('btn_reset');
    $('ui-archive-title').textContent = t('archive_title');

    dom.hideAmounts.checked = Boolean(cfg.hide_amounts);
    dom.showDanmuInFeed.checked = Boolean(cfg.show_danmu_in_feed);
    dom.autoNewLive.checked = Boolean(cfg.auto_new_session_on_live);
    dom.currencyMode.value = cfg.currency_mode === 'battery' ? 'battery' : 'cny';
    dom.defaultTab.value = cfg.default_tab || 'all';
    dom.maxItems.value = String(clamp(cfg.max_items, 50, 3000, 500));
    if (dom.vipMedalMinLevel) {
        dom.vipMedalMinLevel.value = String(clamp(cfg.vip_medal_min_level, 1, 60, 10));
    }
    dom.bgStyle.value = cfg.bg_style === 'transparent' ? 'transparent' : 'glass';
    const op = clamp(cfg.bg_opacity, 0, 1, 0.88);
    dom.bgOpacity.value = String(op);
    dom.valBgOpacity.textContent = `${Math.round(op * 100)}%`;
    dom.locale.value = cfg.locale || 'auto';
}

function renderCurrentKpi() {
    const k = curSession.kpi;
    const roomLabel = activeRoomId > 0
        ? (activeRoomState?.room_uname ? `${activeRoomState.room_uname} (${activeRoomId})` : `#${activeRoomId}`)
        : t('room_none');
    dom.curSessionMeta.textContent = `${roomLabel} · ${t('session_started')}: ${formatDateTime(curSession.started_at)}`;
    const cards = [
        [t('kpi_revenue'), formatMoney(k.revenue_seeds, cfg, t)],
        [t('kpi_sc'), `${k.sc_count} (${formatMoney(k.sc_seeds, cfg, t)})`],
        [t('kpi_guard'), `${k.guard_count}`],
        [t('kpi_like'), Number(k.like_count || 0).toLocaleString()],
        [t('kpi_danmu'), Number(k.danmu_count || 0).toLocaleString()],
        [t('kpi_social'), `${k.follow_count} / ${k.enter_count}`],
    ];
    dom.kpiGrid.replaceChildren(...cards.map(([label, val]) => el('div', 'kpi-box',
        el('span', null, label),
        el('strong', null, val)
    )));
}

function renderArchives() {
    dom.archiveCount.textContent = String(archiveIndex.length);
    if (archiveIndex.length === 0) {
        dom.archiveList.replaceChildren(el('div', 'muted', t('archive_empty')));
        return;
    }
    dom.archiveList.replaceChildren(...archiveIndex.map((item) => {
        const k = item.kpi || {};
        const summary = `${t('kpi_revenue')}: ${formatMoney(k.revenue_seeds, cfg, t)} · SC ${k.sc_count || 0} · 大航海 ${k.guard_count || 0} · 赞 ${k.like_count || 0} · 弹幕 ${k.danmu_count || 0}`;
        return el('div', 'archive-row',
            el('div', null,
                el('div', null, el('strong', null, `${formatDateTime(item.started_at)} → ${formatDateTime(item.ended_at)}`)),
                el('div', 'muted', summary)
            ),
            el('div', 'row',
                el('button', { type: 'button', className: 'small', dataset: { action: 'view-archive', id: item.id } }, t('archive_view')),
                el('button', { type: 'button', className: 'danger small', dataset: { action: 'del-archive', id: item.id } }, t('archive_delete'))
            )
        );
    }));
}

async function inspectArchive(id) {
    const raw = await Dambo.storage.get(STORAGE_NS, roomArchiveKey(activeRoomId, id)).catch(() => null)
        || await Dambo.storage.get(STORAGE_NS, `archive_${id}`).catch(() => null);
    if (!raw) {
        showToast('未找到该归档详情', 'danger');
        return;
    }
    const sess = normalizeSession(raw);
    const k = sess.kpi;
    dom.archiveDetail.classList.remove('hidden');
    dom.archiveDetail.replaceChildren(
        el('div', 'between',
            el('strong', null, `归档详情：${formatDateTime(sess.started_at)} → ${formatDateTime(sess.ended_at)}`),
            el('button', { type: 'button', className: 'small', onClick: () => dom.archiveDetail.classList.add('hidden') }, t('archive_close'))
        ),
        el('div', 'muted', `收益 ${formatMoney(k.revenue_seeds, cfg, t)} · SC ${k.sc_count} 条 · 大航海 ${k.guard_count} · 礼物 ${k.gift_count} · 点赞 ${k.like_count} · 弹幕 ${k.danmu_count} · 关注 ${k.follow_count} · 进房 ${k.enter_count}`),
        sess.sc_list.length > 0
            ? el('div', 'detail-sc-list',
                ...sess.sc_list.map((sc) => el('div', 'detail-sc-item',
                    el('strong', null, `${sc.uname} (${formatMoney(sc.price, cfg, t)})：`),
                    sc.content || '(无留言)'
                ))
            )
            : el('div', 'muted', t('sc_empty'))
    );
}

async function deleteArchive(id) {
    await withAuthRetry(async () => {
        await Dambo.storage.delete(STORAGE_NS, roomArchiveKey(activeRoomId, id)).catch(() => {});
        const nextIdx = archiveIndex.filter((x) => x && x.id !== id);
        await Dambo.storage.set(STORAGE_NS, roomArchiveIndexKey(activeRoomId), nextIdx);
        archiveIndex = nextIdx;
        dom.archiveDetail.classList.add('hidden');
        renderArchives();
        showToast('已删除该历史归档', 'ok');
    });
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
    renderConfigForm();
    renderCurrentKpi();
    renderArchives();
}

async function loadSessionData() {
    const [cur, idx] = await Promise.all([
        loadRoomSession(activeRoomId, activeRoomState),
        loadRoomArchiveIndex(activeRoomId),
    ]);
    curSession = cur;
    archiveIndex = Array.isArray(idx) ? idx : [];
    dom.archiveDetail.classList.add('hidden');
    renderCurrentKpi();
    renderArchives();
}

delegateActions(dom.root, {
    'copy-url': () => {
        const url = `${window.location.origin}/live-stats/`;
        copyToClipboard(url).then(() => showToast(t('toast_copied'), 'ok')).catch(() => showToast(url, 'warn'));
    },
    'copy-nosafe': () => {
        const url = `${window.location.origin}/live-stats/?safe_top=0`;
        copyToClipboard(url).then(() => showToast(t('toast_copied'), 'ok')).catch(() => showToast(url, 'warn'));
    },
    'new-session': async () => {
        if (!newSessionArmed) {
            newSessionArmed = true;
            dom.newSessionBtn.textContent = t('btn_confirm_new_session');
            newSessionTimer = setTimeout(() => {
                newSessionArmed = false;
                dom.newSessionBtn.textContent = t('btn_new_session');
            }, 3500);
            return;
        }
        clearTimeout(newSessionTimer);
        newSessionArmed = false;
        dom.newSessionBtn.textContent = t('btn_new_session');
        await withAuthRetry(async () => {
            curSession = await archiveAndStartNewSession(curSession, activeRoomState || (activeRoomId > 0 ? { room_id: activeRoomId } : null));
            await loadSessionData();
            showToast(t('toast_new_session'), 'ok');
        });
    },
    'save-cfg': async () => {
        const patch = {
            hide_amounts: Boolean(dom.hideAmounts.checked),
            show_danmu_in_feed: Boolean(dom.showDanmuInFeed.checked),
            auto_new_session_on_live: Boolean(dom.autoNewLive.checked),
            currency_mode: dom.currencyMode.value === 'battery' ? 'battery' : 'cny',
            default_tab: dom.defaultTab.value || 'all',
            max_items: Math.round(clamp(dom.maxItems.value, 50, 3000, 500)),
            vip_medal_min_level: Math.round(clamp(dom.vipMedalMinLevel?.value, 1, 60, 10)),
            bg_style: dom.bgStyle.value === 'transparent' ? 'transparent' : 'glass',
            bg_opacity: clamp(dom.bgOpacity.value, 0, 1, 0.88),
            locale: dom.locale.value || 'auto',
        };
        await withAuthRetry(async () => {
            if (editingSceneId > 0) await Dambo.config.setForScene(editingSceneId, patch);
            else await Dambo.config.set(patch);
            cfg = { ...cfg, ...patch };
            renderConfigForm();
            renderCurrentKpi();
            renderArchives();
            showToast(t('toast_saved'), 'ok');
        });
    },
    'reset-cfg': async () => {
        await withAuthRetry(async () => {
            await Dambo.config.reset();
            await loadSceneConfig(editingSceneId);
            showToast(t('toast_reset'), 'ok');
        });
    },
    'view-archive': (btn) => inspectArchive(btn.dataset.id),
    'del-archive': (btn) => deleteArchive(btn.dataset.id),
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
        editingSceneId = matched
            ? Number(matched.id)
            : (activeId > 0 && scenes.some((s) => Number(s.id) === activeId) ? activeId : (scenes[0] ? Number(scenes[0].id) : 0));
    } catch (_) {
        scenes = [];
        editingSceneId = 0;
    }
    const srv = Dambo?.system?.currentSession
        ? await Dambo.system.currentSession().catch(() => null)
        : null;
    if (srv && Number(srv.room_id || 0) > 0) {
        activeRoomId = Number(srv.room_id);
        activeRoomState = srv;
    }
    await Promise.all([loadSceneConfig(editingSceneId), loadSessionData()]);
    Dambo.storage.watch(STORAGE_NS, () => loadSessionData());

    // Live-sync active room switch in /live-stats/m
    const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
    client.on('room_state', (rs) => {
        const nextRoomId = Number(rs?.room_id || 0);
        if (nextRoomId !== activeRoomId) {
            activeRoomId = nextRoomId;
            activeRoomState = rs;
            loadSessionData();
        } else if (rs) {
            activeRoomState = rs;
            renderCurrentKpi();
        }
    });
}

boot();
