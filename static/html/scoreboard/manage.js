import {
    DEFAULT_CATEGORIES,
    PERIOD_DEFINITIONS,
    computeSceneContrastVars,
    createScoreboardEngine,
    formatScoreValue,
    normalizeCategoryId,
    normalizeHexColorSafe,
    normalizeSceneKey,
    parseCanonicalIdentity,
    periodLabelOf,
    pickFirstNumber,
    pickFirstText,
    resolveCategoriesCatalog,
    resolveVisiblePeriods,
    roundClean,
    sanitizeKvKey,
} from './shared.js';
import { copyToClipboard, createToast, delegateActions } from '/sdk/shared/manage-kit.js';

const el = Dambo.utils.el;
const $ = (id) => document.getElementById(id);
const urlParams = new URLSearchParams(window.location.search || '');
try { if (urlParams.get('embed') === '1' || window.self !== window.top) document.body.classList.add('is-embedded'); } catch (_) { document.body.classList.add('is-embedded'); }

const dom = {
    root: $('dambo-manage-root'),
    title: $('plugin-title'), desc: $('plugin-desc'), badges: $('plugin-badges'),
    obsUrl: $('obs-url-code'), techMeta: $('plugin-tech-meta'),
    sceneSelect: $('scene-select'), sceneBadge: $('scene-context-badge'),
    tabScores: $('tab-count-scores'), tabSources: $('tab-count-sources'),
    tabConfig: $('tab-count-config'), tabAcl: $('tab-count-acl'), tabTopics: $('tab-count-topics'),
    secScores: $('sec-scores'), secSources: $('sec-sources'), secConfig: $('sec-config'),
    secPush: $('sec-push'), secData: $('sec-data'),
    modeHint: $('scores-mode-hint'), resetScoresBtn: $('reset-all-scores-btn'),
    clearFilteredBtn: $('clear-filtered-btn'), newSessionBtn: $('new-session-btn'),
    filterCatBar: $('filter-category-bar'), filterSceneBar: $('filter-scene-bar'), filterPeriodBar: $('filter-period-bar'),
    dimShowTotalCb: $('dim-show-total-cb'), dimPeriodsChecks: $('dim-periods-checks'),
    dimDefaultCat: $('dim-default-cat'), dimDefaultPeriod: $('dim-default-period'),
    dimDefaultSceneScope: $('dim-default-scene-scope'), dimRotateSec: $('dim-rotate-sec'),
    dimAutoRotateCb: $('dim-auto-rotate-cb'), dimUseSceneColorCb: $('dim-use-scene-color-cb'),
    dimShowBadgeCb: $('dim-show-badge-cb'),
    catEditorList: $('categories-editor-list'), newCatId: $('new-cat-id'),
    newCatName: $('new-cat-name'), newCatColor: $('new-cat-color'),
    manualForm: $('manual-score-form'), mUid: $('m-uid'), mUname: $('m-uname'), mCategory: $('m-category'),
    mOp: $('m-op'), mVal: $('m-val'), mTag: $('m-tag'), mFace: $('m-face'),
    rankList: $('manage-rank-list'),
    autoCb: $('src-auto-discover-cb'), autoNames: $('src-auto-names-input'),
    autoList: $('auto-discovered-list'), sourcesList: $('sources-list'),
    addSourceForm: $('add-source-form'), newSrcPlugin: $('new-src-plugin'),
    newSrcMode: $('new-src-mode'), newSrcTarget: $('new-src-target'),
    newSrcWeight: $('new-src-weight'), newSrcLabel: $('new-src-label'), newSrcCategory: $('new-src-category'),
    newSrcScoreField: $('new-src-score-field'), newSrcNameField: $('new-src-name-field'),
    cfgWrap: $('config-groups-wrap'),
    grantPlugin: $('grant-plugin-select'), grantResource: $('grant-resource-select'),
    aclPending: $('acl-pending-list'), aclGranted: $('acl-granted-list'),
    aclOutgoing: $('acl-outgoing-list'), protocolExamples: $('protocol-examples'),
    topicList: $('topic-list'), nsSelect: $('ns-select'), nsCustom: $('ns-custom-input'),
    prefixFilter: $('prefix-filter-input'), kvList: $('kv-list'),
    authModal: $('auth-modal'), authForm: $('auth-form'),
    authInput: $('auth-token-input'), authErr: $('auth-error-text'),
};

const toast = createToast($('toast'));
const showToast = (msg, isErr) => toast(msg, isErr ? 'danger' : 'ok', 3200);
const badge = (text, cls = '') => el('span', cls ? `badge ${cls}` : 'badge', text);
const renderEmpty = (box, text) => box.replaceChildren(el('div', 'muted', text));

let currentMeta = null, currentCfg = {}, installedPlugins = [], scenesList = [], currentEditingScene = null;
let activeMainTab = 'scores', activeBrowserStore = 'persist', activeBrowserNs = '';
let filterCategory = 'all', filterScene = 'all', filterPeriod = 'all';
let editingCategories = [];
let resetConfirmTimer = null, resetConfirmArmed = false;
let clearFilterTimer = null, clearFilterArmed = false;
let newSessionTimer = null, newSessionArmed = false;
let offCfgWatch = null, offAclWatch = null, offBrowserWatch = null;
let dirtyConfigReaders = [], lastRankedList = [], lastDiscoveredCategories = [];

const getActiveEditingSceneKey = () => (currentEditingScene ? normalizeSceneKey(currentEditingScene.slug || currentEditingScene.url_key || String(currentEditingScene.id)) : '');

const engine = createScoreboardEngine({
    getConfig: () => currentCfg, getInstalledPlugins: () => installedPlugins,
    getActiveSceneRef: () => getActiveEditingSceneKey(),
    onUpdate: () => renderManageRankList(), eventWriteDelayMin: 110, eventWriteDelaySpan: 80, trackBreakdown: true,
});

function applySceneThemeToEl(targetEl, hex) {
    if (!targetEl) return;
    const vars = hex ? computeSceneContrastVars(hex) : null;
    if (!vars) {
        targetEl.classList.remove('scene-themed');
        targetEl.style.removeProperty('--scene-bg');
        targetEl.style.removeProperty('--scene-fg');
        targetEl.style.removeProperty('--scene-border');
        return;
    }
    targetEl.style.setProperty('--scene-bg', vars.bg);
    targetEl.style.setProperty('--scene-fg', vars.fg);
    targetEl.style.setProperty('--scene-border', vars.border);
    targetEl.classList.add('scene-themed');
}

function handleApiError(err, fallbackMsg) {
    if (err && err.code === 'UNAUTHORIZED') {
        dom.authErr.classList.add('hidden');
        dom.authModal.classList.add('open');
        dom.authInput.focus();
        return;
    }
    showToast((err && err.message) || fallbackMsg || '操作失败', true);
}

function resolveCanonicalObsUrl(meta) {
    const rel = meta?.route || (Dambo.scene?.appendToUrl ? Dambo.scene.appendToUrl(`/${Dambo.plugin.name}/`) : `/${Dambo.plugin.name}/`);
    return new URL(rel, window.location.origin).toString();
}

const sceneKeyOf = (s) => String(s?.url_key || s?.slug || (Number(s?.id) > 0 ? s.id : '')).trim();
const sceneLabelOf = (s) => (!s ? '暂无直播场景' : (String(s.slug || '').trim() ? `${s.name} (${s.slug.trim()})` : `${s.name} (#${s.id})`));

function matchSceneByRef(list, ref) {
    const raw = String(ref || '').trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) return Number(raw) > 0 ? (list.find((s) => Number(s.id) === Number(raw)) || null) : null;
    const lower = raw.toLowerCase();
    return list.find((s) => String(s.slug || '').trim().toLowerCase() === lower || String(s.url_key || '').trim().toLowerCase() === lower) || null;
}

async function loadSceneSelector() {
    if (!dom.sceneSelect || !Dambo.scene?.list) return;
    const curRef = String(Dambo.scene.key || '').trim() || (Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
    try {
        const payload = await Dambo.scene.list();
        const list = (Array.isArray(payload?.scenes) ? payload.scenes : []).filter((s) => s && Number(s.id) > 0);
        scenesList = list;
        if (list.length === 0) {
            currentEditingScene = null;
            dom.sceneSelect.disabled = true;
            dom.sceneSelect.replaceChildren(el('option', { value: '' }, '暂无直播场景'));
            if (dom.sceneBadge) {
                dom.sceneBadge.textContent = '暂无直播场景';
                applySceneThemeToEl(dom.sceneBadge, null);
            }
            return;
        }
        dom.sceneSelect.disabled = false;
        const activeId = Number(payload?.active_scene || 0);
        const matched = matchSceneByRef(list, curRef) || (activeId > 0 && list.find((s) => Number(s.id) === activeId)) || list[0];
        currentEditingScene = matched;
        const targetKey = sceneKeyOf(matched);
        if (targetKey && targetKey.toLowerCase() !== curRef.toLowerCase()) {
            try {
                const nextUrl = new URL(window.location.href);
                nextUrl.searchParams.set('scene', targetKey);
                window.history.replaceState(null, '', nextUrl.pathname + nextUrl.search + nextUrl.hash);
            } catch (_) {}
        }
        dom.sceneSelect.replaceChildren(...list.map((s) => el('option', {
            value: sceneKeyOf(s),
            selected: Number(s.id) === Number(matched.id),
        }, sceneLabelOf(s))));
        if (dom.sceneBadge) {
            dom.sceneBadge.textContent = sceneLabelOf(matched);
            applySceneThemeToEl(dom.sceneBadge, matched?.color || null);
        }
    } catch (_) {
        if (dom.sceneBadge) dom.sceneBadge.textContent = curRef ? `Scene ${curRef}` : '未选场景';
    }
}

const TAB_SECTIONS = {
    scores: dom.secScores, sources: dom.secSources, config: dom.secConfig, push: dom.secPush, data: dom.secData,
};

function switchMainTab(tabName) {
    activeMainTab = Object.prototype.hasOwnProperty.call(TAB_SECTIONS, tabName) ? tabName : 'scores';
    document.querySelectorAll('[data-main-tab]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.mainTab === activeMainTab);
    });
    Object.entries(TAB_SECTIONS).forEach(([k, sec]) => sec.classList.toggle('hidden', k !== activeMainTab));
}

// =========================================================================
// Tab 1: 实时榜单展示、多维筛选、维度显示控制与指定分类手动调分
// =========================================================================
function getSceneAliasesByKey(key) {
    if (!key || key === 'all') return [];
    const matched = scenesList.find((s) => normalizeSceneKey(sceneKeyOf(s)) === normalizeSceneKey(key) || String(s.id) === String(key));
    if (!matched) return [normalizeSceneKey(key)];
    return Array.from(new Set([matched.slug, matched.url_key, String(matched.id)].map(normalizeSceneKey).filter(Boolean)));
}

function getEffectiveManualCategory() {
    if (filterCategory && filterCategory !== 'all') return filterCategory;
    return 'manual';
}

function syncManualCategoryDropdown() {
    if (!dom.mCategory) return;
    const { list } = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories);
    const prev = dom.mCategory.value;
    const desired = filterCategory !== 'all' ? filterCategory : (prev || 'manual');
    dom.mCategory.replaceChildren(
        ...list.map((c) => el('option', { value: c.id, selected: c.id === desired }, `${c.name} (${c.id})`))
    );
}

function renderDimensionFilters() {
    const { list: catList } = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories);
    const enabledCats = catList.filter((c) => c.enabled);
    if (filterCategory !== 'all' && !enabledCats.some((c) => c.id === filterCategory)) {
        filterCategory = 'all';
    }

    if (dom.filterCatBar) {
        dom.filterCatBar.replaceChildren(
            el('button', {
                type: 'button',
                className: `filter-chip${filterCategory === 'all' ? ' active' : ''}`,
                dataset: { action: 'filter-cat', value: 'all' },
            }, '全部'),
            ...enabledCats.map((c) => el('button', {
                type: 'button',
                className: `filter-chip${filterCategory === c.id ? ' active' : ''}`,
                dataset: { action: 'filter-cat', value: c.id },
            }, el('span', { className: 'cat-dot', style: { backgroundColor: c.color } }), c.name))
        );
    }

    if (dom.filterSceneBar) {
        dom.filterSceneBar.replaceChildren(
            el('button', {
                type: 'button',
                className: `filter-chip${filterScene === 'all' ? ' active' : ''}`,
                dataset: { action: 'filter-scene', value: 'all' },
            }, '全部场景'),
            ...scenesList.map((s) => {
                const key = normalizeSceneKey(sceneKeyOf(s));
                const btn = el('button', {
                    type: 'button',
                    className: `filter-chip${filterScene === key ? ' active' : ''}`,
                    dataset: { action: 'filter-scene', value: key },
                }, s.name || `#${s.id}`);
                if (s.color) applySceneThemeToEl(btn, s.color);
                return btn;
            })
        );
    }

    if (dom.filterPeriodBar) {
        dom.filterPeriodBar.replaceChildren(
            ...PERIOD_DEFINITIONS.map((p) => el('button', {
                type: 'button',
                className: `filter-chip${filterPeriod === p.id ? ' active' : ''}`,
                dataset: { action: 'filter-period', value: p.id },
            }, p.label))
        );
    }

    syncManualCategoryDropdown();
}

function renderCategoriesEditor() {
    if (!dom.catEditorList) return;
    dom.catEditorList.replaceChildren(
        ...editingCategories.map((cat, idx) => {
            const cb = el('input', {
                type: 'checkbox',
                checked: cat.enabled !== false,
                title: '勾选在展示页显示，取消勾选则隐藏且不参与轮播',
                onChange: (e) => { editingCategories[idx].enabled = e.target.checked; },
            });
            const nameInp = el('input', {
                type: 'text',
                maxlength: '32',
                value: cat.name,
                placeholder: '友好显示名称',
                onInput: (e) => { editingCategories[idx].name = e.target.value; },
            });
            const colorInp = el('input', {
                type: 'color',
                value: normalizeHexColorSafe(cat.color, '#38bdf8'),
                title: '徽章颜色',
                onInput: (e) => { editingCategories[idx].color = e.target.value; },
            });
            const delBtn = cat.id === 'default'
                ? null
                : el('button', {
                    type: 'button',
                    className: 'danger small',
                    onClick: () => {
                        editingCategories.splice(idx, 1);
                        renderCategoriesEditor();
                    },
                }, '移除');
            return el('div', 'cat-editor-row',
                el('label', 'row', cb, el('span', 'cat-editor-id', cat.id)),
                nameInp,
                colorInp,
                delBtn,
            );
        })
    );
}

function renderDimensionConfigPanel() {
    const { list: catList } = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories);
    editingCategories = catList.map((c) => ({ id: c.id, name: c.name, color: c.color, enabled: c.enabled !== false }));

    if (dom.dimShowTotalCb) dom.dimShowTotalCb.checked = currentCfg.show_total_board !== false;
    const visPeriods = new Set(resolveVisiblePeriods(currentCfg));
    if (dom.dimPeriodsChecks) {
        dom.dimPeriodsChecks.replaceChildren(
            ...PERIOD_DEFINITIONS.map((p) => el('label', 'row',
                el('input', {
                    type: 'checkbox',
                    checked: visPeriods.has(p.id),
                    dataset: { dimPeriodCb: p.id },
                }),
                el('span', null, p.label)
            ))
        );
    }

    if (dom.dimDefaultCat) {
        const curDef = String(currentCfg.default_category || 'all').trim().toLowerCase();
        dom.dimDefaultCat.replaceChildren(
            el('option', { value: 'all', selected: curDef === 'all' }, '综合总分榜 (all)'),
            ...editingCategories.map((c) => el('option', { value: c.id, selected: curDef === c.id }, `${c.name} (${c.id})`))
        );
    }
    if (dom.dimDefaultPeriod) dom.dimDefaultPeriod.value = String(currentCfg.default_period || 'all');
    if (dom.dimDefaultSceneScope) dom.dimDefaultSceneScope.value = String(currentCfg.default_scene_scope || 'all');
    if (dom.dimRotateSec) dom.dimRotateSec.value = String(currentCfg.rotate_interval_sec ?? 10);
    if (dom.dimAutoRotateCb) dom.dimAutoRotateCb.checked = Boolean(currentCfg.auto_rotate_dimensions);
    if (dom.dimUseSceneColorCb) dom.dimUseSceneColorCb.checked = currentCfg.use_scene_color !== false;
    if (dom.dimShowBadgeCb) dom.dimShowBadgeCb.checked = currentCfg.show_dimension_badge !== false;

    renderCategoriesEditor();
}

async function saveDimensionSettings() {
    const cleanedCats = [];
    const seen = new Set();
    for (const c of editingCategories) {
        const id = normalizeCategoryId(c.id, '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        cleanedCats.push({
            id,
            name: String(c.name || '').trim() || id,
            color: normalizeHexColorSafe(c.color, '#38bdf8'),
            enabled: c.enabled !== false,
        });
    }
    if (cleanedCats.length === 0) cleanedCats.push(...DEFAULT_CATEGORIES);

    const checkedPeriods = Array.from(document.querySelectorAll('[data-dim-period-cb]'))
        .filter((cb) => cb.checked)
        .map((cb) => cb.dataset.dimPeriodCb);
    const visiblePeriods = checkedPeriods.length > 0 ? checkedPeriods : ['all'];
    const rotateSec = Math.max(3, Math.min(120, Math.round(Number(dom.dimRotateSec?.value || 10))));

    try {
        await Dambo.config.set({
            categories: cleanedCats,
            show_total_board: Boolean(dom.dimShowTotalCb?.checked),
            visible_periods: visiblePeriods,
            default_category: String(dom.dimDefaultCat?.value || 'all'),
            default_period: String(dom.dimDefaultPeriod?.value || 'all'),
            default_scene_scope: String(dom.dimDefaultSceneScope?.value || 'all'),
            auto_rotate_dimensions: Boolean(dom.dimAutoRotateCb?.checked),
            rotate_interval_sec: rotateSec,
            use_scene_color: Boolean(dom.dimUseSceneColorCb?.checked),
            show_dimension_badge: Boolean(dom.dimShowBadgeCb?.checked),
        });
        showToast('已保存维度显示、分类别名与本场景默认维度设置');
        await refreshConfigAndData();
    } catch (err) {
        handleApiError(err, '保存维度设置失败');
    }
}

async function adjustPlayerScore(entry, deltaOrTarget, isSetTarget, explicitCategory = '', explicitTag = '') {
    try {
        const cat = normalizeCategoryId(explicitCategory || getEffectiveManualCategory(), 'manual');
        const targetScene = filterScene !== 'all' ? filterScene : getActiveEditingSceneKey();
        const identity = { playerKey: entry.playerKey, uid: entry.uid || 0, uname: entry.uname, face: entry.face || '' };
        if (isSetTarget) {
            const curCatScore = Number(entry.categoryTotals?.[cat] || 0);
            const curDirectKey = sanitizeKvKey(`cat:${cat}:${entry.playerKey}`, 'cat');
            const prevDirectObj = engine.selfScoresMap.get(curDirectKey);
            const prevDirectScore = prevDirectObj && typeof prevDirectObj === 'object' ? Number(prevDirectObj.score || 0) : 0;
            const otherScoreInCat = roundClean(curCatScore - prevDirectScore);
            await engine.setManualCategoryScore({
                identity,
                targetScore: Number(deltaOrTarget),
                currentOtherScore: otherScoreInCat,
                category: cat,
                scene: targetScene,
                tag: explicitTag || '手动',
            });
        } else {
            await engine.recordManualDelta({
                identity,
                delta: Number(deltaOrTarget),
                category: cat,
                scene: targetScene,
                tag: explicitTag || '手动',
            });
        }
        renderManageRankList();
        const catName = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories).byId.get(cat)?.name || cat;
        showToast(`已更新 ${entry.uname} 在「${catName}」的积分`);
    } catch (err) {
        handleApiError(err, '调整积分失败');
    }
}

async function deleteEntirePlayer(entry) {
    try {
        const store = engine.getActiveStore();
        const delScores = [];
        engine.selfScoresMap.forEach((val, k) => {
            if (k === entry.playerKey || entry.directKeys?.includes(k) || (val && typeof val === 'object' && val.player_key === entry.playerKey)) {
                delScores.push(k);
            }
        });
        for (const k of delScores) {
            engine.selfScoresMap.delete(k);
            await store.delete('scores', k);
        }
        const delEvents = [];
        engine.topicEventsMap.forEach((ev, k) => {
            if (ev && ev.player_key === entry.playerKey) delEvents.push(k);
        });
        for (const k of delEvents) {
            engine.topicEventsMap.delete(k);
            await store.delete('topic_events', k);
        }
        const baselines = engine.getKvBaselines();
        let baseChanged = false;
        engine.externalKvMap.forEach((rec) => {
            const rule = rec.spec;
            rec.entries.forEach((entryVal, k) => {
                const id = parseCanonicalIdentity(typeof entryVal === 'object' ? entryVal : {}, k, rule.name_field);
                if (id.playerKey !== entry.playerKey) return;
                const rawScore = typeof entryVal === 'number' ? entryVal : pickFirstNumber([entryVal[rule.score_field], entryVal.score, entryVal.value]);
                if (rawScore === null) return;
                if (!baselines[rule.id]) baselines[rule.id] = {};
                baselines[rule.id][k] = { rawScore, updatedAt: Date.now() };
                baseChanged = true;
            });
        });
        if (baseChanged) await store.set('meta', 'kv_baselines', baselines);
        renderManageRankList();
        showToast(`已清除玩家 ${entry.uname} 的全部得分`);
    } catch (err) {
        handleApiError(err, '删除玩家失败');
    }
}

async function resetAllScores() {
    try {
        const store = engine.getActiveStore();
        engine.cancelAllPendingWrites();
        const nextBaselines = Object.create(null);
        engine.externalKvMap.forEach((rec) => {
            const rule = rec.spec;
            const bucket = Object.create(null);
            let hasItem = false;
            rec.entries.forEach((entryVal, k) => {
                const rawScore = typeof entryVal === 'number'
                    ? entryVal
                    : pickFirstNumber([entryVal?.[rule.score_field], entryVal?.score, entryVal?.value]);
                if (rawScore !== null) {
                    bucket[k] = { rawScore, updatedAt: Date.now() };
                    hasItem = true;
                }
            });
            if (hasItem) nextBaselines[rule.id] = bucket;
        });
        await Promise.all([store.clearNamespace('scores'), store.clearNamespace('topic_events')]);
        engine.selfScoresMap.clear();
        engine.topicEventsMap.clear();
        engine.setKvBaselines(nextBaselines);
        if (Object.keys(nextBaselines).length > 0) await store.set('meta', 'kv_baselines', nextBaselines);
        else await store.delete('meta', 'kv_baselines').catch(() => {});
        renderManageRankList();
        showToast('已清空当前模式下的全部积分');
    } catch (err) {
        handleApiError(err, '清空积分失败');
    }
}

function renderManageRankList() {
    const sceneAliases = getSceneAliasesByKey(filterScene);
    const { ranked, discoveredCategories } = engine.queryLeaderboard({
        category: filterCategory,
        scene: filterScene,
        sceneAliases,
        period: filterPeriod,
        applyFilters: false,
    });
    lastDiscoveredCategories = discoveredCategories || [];
    const catCatalog = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories);
    renderDimensionFilters();

    lastRankedList = ranked;
    dom.tabScores.textContent = String(ranked.length);
    if (ranked.length === 0) {
        renderEmpty(dom.rankList, '当前筛选维度下暂无玩家积分，可在上方指定分类手动添加、点击“模拟测试加分”，或等待其他插件推分');
        return;
    }
    const frag = document.createDocumentFragment();
    ranked.forEach((entry, idx) => {
        const avatar = Dambo.utils.createAvatar(entry.face, 'm-avatar');
        avatar.alt = entry.uname;
        const catBadges = Object.entries(entry.categoryTotals || {})
            .filter(([, v]) => Number(v) !== 0)
            .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
            .map(([catId, v]) => {
                const meta = catCatalog.byId.get(normalizeCategoryId(catId));
                return el('span', 'badge',
                    meta?.color ? el('span', { className: 'cat-dot', style: { backgroundColor: meta.color } }) : null,
                    `${meta?.name || catId}: ${v}`
                );
            });
        frag.appendChild(el('div', 'rank-item-row',
            el('div', 'rank-item-left',
                el('span', `rank-num${entry.rank <= 3 ? ` top${entry.rank}` : ''}`, `#${entry.rank}`),
                avatar,
                el('div', 'min-w-0',
                    el('div', 'row', el('strong', null, entry.uname), entry.uid > 0 ? badge(`UID ${entry.uid}`) : null),
                    el('div', 'row mt-4', ...catBadges),
                ),
            ),
            el('div', 'row',
                el('span', 'rank-score-big', formatScoreValue(entry.score, currentCfg)),
                el('button', { type: 'button', className: 'small', dataset: { action: 'rank-delta', idx, delta: '1' } }, '+1'),
                el('button', { type: 'button', className: 'small ok', dataset: { action: 'rank-delta', idx, delta: '10' } }, '+10'),
                el('button', { type: 'button', className: 'small', dataset: { action: 'rank-delta', idx, delta: '-1' } }, '-1'),
                el('button', { type: 'button', className: 'small', dataset: { action: 'rank-fill', idx } }, '设分'),
                el('button', { type: 'button', className: 'danger small', dataset: { action: 'rank-del', idx } }, '清除'),
            ),
        ));
    });
    dom.rankList.replaceChildren(frag);
}

// =========================================================================
// Tab 2: 多插件数据源接入配置与 ACL 状态检测
// =========================================================================
function populatePluginDropdowns() {
    const ext = installedPlugins.filter((p) => p && p.plugin_name !== Dambo.plugin.name);
    if (ext.length === 0) {
        dom.newSrcPlugin.replaceChildren(el('option', { value: '' }, '暂无其他已安装插件'));
        dom.grantPlugin.replaceChildren(el('option', { value: '' }, '暂无其他已安装插件'));
        return;
    }
    dom.newSrcPlugin.replaceChildren(...ext.map((p) => el('option', { value: p.plugin_name }, `${p.name || p.plugin_name} (${p.plugin_name})`)));
    dom.grantPlugin.replaceChildren(...ext.map((p) => el('option', { value: p.namedomain }, `${p.name || p.plugin_name} (${p.plugin_name})`)));
}

function updateNewSourcePlaceholder() {
    const p = installedPlugins.find((x) => x && x.plugin_name === dom.newSrcPlugin.value);
    const val = dom.newSrcTarget.value;
    if (dom.newSrcMode.value === 'topic') {
        const firstTopic = p?.topics?.[0]?.name || 'scoreboard';
        if (!val || val === 'scores') dom.newSrcTarget.value = firstTopic;
    } else if (!val || val === 'round' || val === 'scoreboard') {
        dom.newSrcTarget.value = 'scores';
    }
}

const resourceForSourceRule = (r) => (r.mode === 'memory_kv' ? `memory:${r.target}` : (r.mode === 'persist_kv' ? `persist:${r.target}` : `topic:${r.target}`));
const isKnownPublicTopic = (pluginIdent, topicName) => {
    const p = installedPlugins.find((x) => x && (x.plugin_name === pluginIdent || x.plugin_id === pluginIdent));
    return Boolean(p?.topics?.some((t) => t && t.name === topicName && Boolean(t.public)));
};

async function saveUpdatedSourcesArray(nextSources, toastMsg) {
    try {
        await Dambo.config.set('sources', nextSources);
        showToast(toastMsg || '数据源配置已保存');
        await refreshConfigAndData();
    } catch (err) {
        handleApiError(err, '保存数据源失败');
    }
}

function renderSourcesPanel() {
    const catalog = engine.buildCatalog();
    dom.tabSources.textContent = String(catalog.active.length);
    dom.autoCb.checked = Boolean(currentCfg.auto_discover_topics);
    dom.autoNames.value = (Array.isArray(currentCfg.auto_topic_names) ? currentCfg.auto_topic_names : []).join(', ');

    if (!currentCfg.auto_discover_topics) {
        dom.autoList.textContent = '已关闭公开 Topic 自动发现';
    } else if (catalog.autoTopics.length === 0) {
        dom.autoList.textContent = '当前未扫描到匹配的公开 Topic（当其他插件发布 public: true 且名称匹配上述列表的 Topic 时会自动接入）';
    } else {
        dom.autoList.replaceChildren(
            el('span', null, '已自动接入：'),
            ...catalog.autoTopics.flatMap((t) => [badge(`${t.plugin} / ${t.target}`, 'ok'), ' ']),
        );
    }

    const rawSources = Array.isArray(currentCfg.sources) ? currentCfg.sources : [];
    if (rawSources.length === 0) {
        renderEmpty(dom.sourcesList, '暂无显式数据源规则，可在上方一键接入 24点 或在下方自定义添加');
        return;
    }

    dom.sourcesList.replaceChildren(...rawSources.map((rule, idx) => {
        const statusSlot = el('span', 'row');
        const weightInp = el('input', { type: 'number', step: 'any', value: String(rule.weight ?? 1) });
        const tagInp = el('input', { type: 'text', maxlength: '32', value: String(rule.label || '') });
        const catInp = el('input', { type: 'text', maxlength: '48', value: String(rule.category || ''), placeholder: 'default' });
        const sfInp = el('input', { type: 'text', maxlength: '64', value: String(rule.score_field || 'score') });
        const nfInp = el('input', { type: 'text', maxlength: '64', value: String(rule.name_field || 'uname') });

        const box = el('div', rule.enabled !== false ? 'item-box overridden' : 'item-box',
            el('div', 'item-top',
                el('div', 'row',
                    el('strong', null, `${rule.plugin} -> ${rule.target}`),
                    badge(rule.mode, 'accent'),
                    rule.category ? badge(`分类: ${rule.category}`) : null,
                    badge(rule.enabled !== false ? '已启用' : '已停用', rule.enabled !== false ? 'ok' : ''),
                    statusSlot,
                ),
                el('div', 'row', el('input', {
                    type: 'checkbox', title: '启用/停用', checked: rule.enabled !== false,
                    onChange: (e) => saveUpdatedSourcesArray(
                        rawSources.map((it, j) => (j === idx ? { ...it, enabled: e.target.checked } : it)),
                        e.target.checked ? '已启用数据源' : '已停用数据源',
                    ),
                })),
            ),
            el('div', 'field-grid',
                el('label', null, '权重倍率 (weight)', weightInp),
                el('label', null, '展示标签 (label)', tagInp),
                el('label', null, '归属分类 (category)', catInp),
                el('label', null, '分数字段 (score_field)', sfInp),
                el('label', null, '昵称字段 (name_field)', nfInp),
            ),
            el('div', 'row',
                el('button', {
                    type: 'button', className: 'small primary',
                    onClick: () => {
                        const w = Number(weightInp.value);
                        if (!Number.isFinite(w) || w < -1000 || w > 10000) return showToast('权重必须在 -1000 ~ 10000 之间', true);
                        saveUpdatedSourcesArray(rawSources.map((it, j) => (j === idx ? {
                            ...it, weight: w, label: tagInp.value.trim(),
                            category: catInp.value.trim() ? normalizeCategoryId(catInp.value.trim(), 'default') : '',
                            score_field: sfInp.value.trim() || 'score', name_field: nfInp.value.trim() || 'uname',
                        } : it)), '已更新数据源参数');
                    },
                }, '保存规则参数'),
                el('button', {
                    type: 'button', className: 'danger small',
                    onClick: () => saveUpdatedSourcesArray(rawSources.filter((_, j) => j !== idx), '已移除数据源规则'),
                }, '删除'),
            ),
        );

        if (rule.mode === 'topic' && isKnownPublicTopic(rule.plugin, rule.target)) {
            statusSlot.replaceChildren(badge('公开 Topic (免授权)', 'ok'));
        } else {
            const resStr = resourceForSourceRule(rule);
            const reqLevel = rule.mode === 'topic' ? 'subscribe' : 'read';
            Dambo.acl.check(rule.plugin, resStr).then((chk) => {
                if (chk?.effective_level && chk.effective_level !== 'none') return statusSlot.replaceChildren(badge(`权限就绪: ${chk.effective_level}`, 'ok'));
                statusSlot.replaceChildren(badge('未授权', 'warn'), el('button', {
                    type: 'button', className: 'small',
                    onClick: () => Dambo.acl.request(rule.plugin, { resource: resStr, level: reqLevel, reason: '通用积分榜接入数据源并汇总排名' })
                        .then(() => { showToast(`已向 ${rule.plugin} 发起读取/订阅权限申请，请到对方管理页批准`); loadAclPanel(); })
                        .catch((err) => handleApiError(err, '发起权限申请失败')),
                }, '申请权限'));
            }).catch((err) => statusSlot.replaceChildren(badge(err?.code === 'PLUGIN_NOT_FOUND' ? '目标插件未安装' : '状态未知')));
        }
        return box;
    }));
}

// =========================================================================
// Tab 3: 分组外观与排名配置表单
// =========================================================================
const CONFIG_GROUPS = [
    { title: '文案与分值格式', keys: ['title', 'subtitle', 'empty_text', 'score_prefix', 'score_unit', 'score_decimals'] },
    { title: '视觉主题与排版布局', keys: ['theme', 'layout', 'accent_color', 'gold_color', 'text_color', 'bg_opacity', 'font_scale', 'border_radius', 'row_gap', 'max_width'] },
    { title: '展示元素开关与动效', keys: ['show_header', 'show_footer', 'show_medals', 'show_avatar', 'show_progress_bar', 'show_delta', 'show_source_tag', 'show_dimension_badge', 'use_scene_color', 'show_empty_state', 'delta_ttl_ms'] },
    { title: '排名策略、分页与持久化', keys: ['top_n', 'sort_order', 'tie_breaker', 'rank_mode', 'min_score', 'hide_zero_scores', 'auto_paginate', 'page_interval_sec', 'storage_mode', 'publish_leaderboard_topic'] },
];
const SOURCE_MANAGED_KEYS = new Set([
    'auto_discover_topics', 'auto_topic_names', 'sources',
    'categories', 'show_total_board', 'visible_periods',
    'default_category', 'default_period', 'default_scene_scope',
    'auto_rotate_dimensions', 'rotate_interval_sec',
]);

function createTypedInput(entry, readerOut, onChange) {
    const meta = entry.meta || {};
    if (entry.type === 'bool') {
        const cb = el('input', { type: 'checkbox', checked: Boolean(entry.value), onChange });
        readerOut.get = () => cb.checked;
        return el('div', 'row', cb);
    }
    if (entry.type === 'number') {
        const isSlider = meta.format === 'slider';
        const readout = isSlider ? el('span', 'badge', String(entry.value)) : null;
        const inp = el('input', {
            type: isSlider ? 'range' : 'number',
            min: typeof meta.min === 'number' ? String(meta.min) : null,
            max: typeof meta.max === 'number' ? String(meta.max) : null,
            step: typeof meta.step === 'number' ? String(meta.step) : (meta.format === 'integer' ? '1' : 'any'),
            value: String(entry.value),
            onInput: () => { if (readout) readout.textContent = inp.value; onChange(); },
            onChange,
        });
        readerOut.get = () => Number(inp.value);
        return el('div', 'row', inp, readout);
    }
    if (entry.type === 'enum') {
        const sel = el('select', { onChange }, ...(Array.isArray(meta.options) ? meta.options : []).map((opt) => {
            const val = typeof opt === 'string' ? opt : String(opt.value);
            const label = typeof opt === 'string' ? opt : (opt.label ? `${opt.label} (${opt.value})` : String(opt.value));
            return el('option', { value: val, selected: val === String(entry.value) }, label);
        }));
        readerOut.get = () => sel.value;
        return el('div', 'row', sel);
    }
    if (entry.type === 'string') {
        const type = meta.format === 'color' ? 'color' : (meta.format === 'url' ? 'url' : 'text');
        const inp = el('input', {
            type, className: meta.format !== 'color' ? 'cfg-text-input' : null,
            value: String(entry.value ?? ''), onInput: onChange, onChange,
        });
        readerOut.get = () => inp.value;
        return el('div', 'row', inp);
    }
    const ta = el('textarea', { onInput: onChange });
    ta.value = JSON.stringify(entry.value, null, 2);
    readerOut.get = () => JSON.parse(ta.value);
    return el('div', 'row', ta);
}

function renderConfigPanel(meta) {
    const cfgSchema = meta?.config || {};
    const allKeys = Object.keys(cfgSchema);
    dom.tabConfig.textContent = String(allKeys.length);
    dirtyConfigReaders = [];

    const placed = new Set();
    const groups = CONFIG_GROUPS.map((g) => ({
        title: g.title,
        keys: g.keys.filter((k) => Object.prototype.hasOwnProperty.call(cfgSchema, k) && (placed.add(k), true)),
    }));
    const leftover = allKeys.filter((k) => !placed.has(k) && !SOURCE_MANAGED_KEYS.has(k));
    if (leftover.length) groups.push({ title: '其他配置项', keys: leftover });

    const nodes = groups.filter((g) => g.keys.length > 0).map((group) => el('div', 'cfg-group-box',
        el('h3', 'cfg-group-title', group.title),
        el('div', 'cfg-grid', ...group.keys.map((key) => {
            const entry = cfgSchema[key];
            const metaInfo = entry.meta || {};
            const reader = {};
            const initial = JSON.stringify(entry.value);
            const saveBtn = el('button', {
                type: 'button', className: 'small',
                onClick: async () => {
                    try {
                        await Dambo.config.set(key, reader.get());
                        showToast(`已保存 ${metaInfo.label || key}`);
                        await refreshConfigAndData();
                    } catch (err) { handleApiError(err, '保存配置失败'); }
                },
            }, '保存');
            const syncDirty = () => {
                let dirty = true;
                try { dirty = JSON.stringify(reader.get()) !== initial; } catch (_) {}
                saveBtn.classList.toggle('primary', dirty);
            };
            const inputEl = createTypedInput(entry, reader, syncDirty);
            dirtyConfigReaders.push({ key, reader, initial });

            return el('div', entry.is_overridden ? 'item-box overridden' : 'item-box',
                el('div', 'item-top',
                    el('div', 'row', el('strong', null, metaInfo.label || key), entry.is_overridden ? badge('已覆写', 'accent') : null),
                    el('div', 'row',
                        saveBtn,
                        entry.is_overridden ? el('button', {
                            type: 'button', className: 'small',
                            onClick: async () => {
                                try {
                                    await Dambo.config.reset(key);
                                    showToast(`已恢复默认 ${metaInfo.label || key}`);
                                    await refreshConfigAndData();
                                } catch (err) { handleApiError(err, '恢复默认失败'); }
                            },
                        }, '默认') : null,
                    ),
                ),
                metaInfo.description ? el('div', 'muted', metaInfo.description) : null,
                inputEl,
            );
        })),
    ));

    nodes.push(el('div', 'item-box',
        el('div', 'item-top',
            el('span', 'muted', '数据源规则（sources）与公开 Topic 自动发现设置位于「数据源接入」选项卡。'),
            el('button', { type: 'button', className: 'small', dataset: { action: 'main-tab', mainTab: 'sources' } }, '前往数据源接入'),
        ),
    ));
    dom.cfgWrap.replaceChildren(...nodes);
}

// =========================================================================
// Tab 4: ACL 权限控制与推分协议示例
// =========================================================================
const formatRequesterText = (item) => {
    const d = item.requester_display;
    return d?.installed ? `${d.name || d.plugin_name || item.requester} (${item.requester})` : `${item.requester} [已卸载]`;
};
const allowedGrantLevels = (res) => (res.startsWith('topic:') ? ['subscribe'] : (res === 'persist:config' ? ['read'] : ['read', 'write']));
const makeLevelSelect = (levels, selected) => el('select', null, ...levels.map((lvl) => el('option', { value: lvl, selected: selected === lvl }, lvl)));

async function loadAclPanel() {
    try {
        const data = await Dambo.acl.list();
        const incoming = Array.isArray(data.incoming) ? data.incoming : [];
        const outgoing = Array.isArray(data.outgoing) ? data.outgoing : [];
        const pending = incoming.filter((r) => r.status === 'pending');
        const resolved = incoming.filter((r) => r.status !== 'pending');

        dom.tabAcl.textContent = String(pending.length);
        dom.tabAcl.classList.toggle('hidden', pending.length === 0);

        if (pending.length === 0) renderEmpty(dom.aclPending, '暂无待审批申请');
        else dom.aclPending.replaceChildren(...pending.map((rec) => {
            const sel = makeLevelSelect(allowedGrantLevels(rec.resource), rec.requested_level);
            return el('div', 'item-box',
                el('div', 'item-top',
                    el('div', 'row', el('strong', null, formatRequesterText(rec)), badge(rec.resource, 'accent'), rec.requested_level ? badge(`申请: ${rec.requested_level}`, 'warn') : null),
                    el('div', 'row',
                        sel,
                        el('button', { type: 'button', className: 'ok small', onClick: async () => {
                            try { await Dambo.acl.set(rec.requester, { resource: rec.resource, level: sel.value }); showToast(`已批准 ${rec.requester} -> ${rec.resource}`); await loadAclPanel(); }
                            catch (err) { handleApiError(err, '审批失败'); }
                        } }, '批准'),
                        el('button', { type: 'button', className: 'danger small', onClick: async () => {
                            try { await Dambo.acl.set(rec.requester, { resource: rec.resource, level: 'none' }); showToast(`已拒绝 ${rec.requester}`); await loadAclPanel(); }
                            catch (err) { handleApiError(err, '拒绝失败'); }
                        } }, '拒绝'),
                    ),
                ),
                rec.reason ? el('div', 'muted', `申请理由: ${rec.reason}`) : null,
            );
        }));

        if (resolved.length === 0) renderEmpty(dom.aclGranted, '暂无已授权、自动放行或已拒绝规则');
        else dom.aclGranted.replaceChildren(...resolved.map((rec) => {
            const sel = makeLevelSelect(allowedGrantLevels(rec.resource).concat(['none']), rec.level);
            const stBadge = rec.status === 'auto_granted'
                ? badge(`自动放行 (${rec.level})`, 'warn')
                : (rec.status === 'denied' || rec.level === 'none' ? badge('已拒绝', 'danger') : badge(`已授权 (${rec.level})`, 'ok'));
            return el('div', 'item-box',
                el('div', 'item-top',
                    el('div', 'row', el('strong', null, formatRequesterText(rec)), badge(rec.resource, 'accent'), stBadge),
                    el('div', 'row',
                        sel,
                        el('button', { type: 'button', className: 'small', onClick: async () => {
                            try { await Dambo.acl.set(rec.requester, { resource: rec.resource, level: sel.value }); showToast('已更新授权等级'); await loadAclPanel(); }
                            catch (err) { handleApiError(err, '更新失败'); }
                        } }, '更新'),
                        el('button', { type: 'button', className: 'danger small', onClick: async () => {
                            try { await Dambo.acl.remove(rec.requester, rec.resource); showToast('已移除授权规则'); await loadAclPanel(); }
                            catch (err) { handleApiError(err, '移除失败'); }
                        } }, '移除'),
                    ),
                ),
            );
        }));

        if (outgoing.length === 0) renderEmpty(dom.aclOutgoing, '暂无对外发起的权限申请');
        else dom.aclOutgoing.replaceChildren(...outgoing.map((rec) => {
            const cls = rec.status === 'granted' ? 'ok' : (rec.status === 'pending' || rec.status === 'auto_granted' ? 'warn' : 'danger');
            return el('div', 'item-box', el('div', 'row', el('strong', null, `目标: ${rec.owner}`), badge(rec.resource, 'accent'), badge(`${rec.status} (${rec.level})`, cls)));
        }));
    } catch (err) {
        handleApiError(err, '加载 ACL 状态失败');
    }
}

function renderProtocolExamples() {
    const examples = [
        {
            title: '方式一（推荐 / 零 ACL 审批）：通过公开 Topic 实时推分',
            desc: '任意其他插件向自身公开 Topic `scoreboard`（或 `score` / `scores`）发布事件，积分榜将自动发现并累加积分；支持携带可选 `category`、`scene`、`session_id`、`timestamp` 维度字段。',
            code: "// 累加玩家 10 分（兼容旧版无分类写入，未传 category 默认归入 default）\nawait Dambo.topics.publish('scoreboard', {\n  uid: 42,\n  uname: '玩家A',\n  face: 'https://...',\n  delta: 10,\n  category: 'quiz',\n  scene: 'chat',\n  tag: '竞猜',\n  timestamp: Date.now(),\n  event_id: 'round_' + Date.now()\n}, { public: true, description: \"向积分榜推送加分\" });",
        },
        {
            title: '方式二：直接写入积分榜存储（需先在上方授予 write 权限）',
            desc: '适合由外部插件全权维护某个子来源玩家的绝对分值，支持携带可选维度字段，覆盖更新实时同步。',
            code: "// 先在「推送协议与权限」中授予对方插件 persist:scores 的 write 权限\nawait Dambo.storage.of('scoreboard').set('scores', 'src:myplugin:uid:42', {\n  source_id: 'myplugin',\n  uid: 42,\n  uname: '玩家A',\n  score: 120,\n  category: 'gift',\n  scene: 'singing',\n  tag: '礼物答谢',\n  timestamp: Date.now(),\n  updated_at: Date.now()\n});",
        },
        {
            title: '方式三：Topic 批量快照（snapshot）与来源清零（reset）',
            desc: '外部插件也可以定期广播自身完整榜单快照，或发送 reset 指令清空自身来源下的积分。',
            code: "// 发送快照替换本插件在积分榜上的全部条目\nawait Dambo.topics.publish('scoreboard', {\n  action: 'snapshot',\n  label: '答题榜',\n  items: [\n    { uid: 101, uname: '冠军', score: 300 },\n    { uid: 102, uname: '亚军', score: 220 }\n  ]\n}, { public: true });\n\n// 清空本插件贡献的积分\nawait Dambo.topics.publish('scoreboard', { action: 'reset' }, { public: true });",
        },
    ];
    dom.protocolExamples.replaceChildren(...examples.map((ex) => el('div', 'item-box',
        el('div', 'item-top',
            el('strong', null, ex.title),
            el('button', { type: 'button', className: 'small', onClick: () => copyToClipboard(ex.code).then(() => showToast('已复制接入示例代码')).catch(() => showToast('请手动复制代码块中的示例')) }, '复制代码'),
        ),
        el('div', 'muted', ex.desc),
        el('pre', 'code-block', el('code', null, ex.code)),
    )));
}

// =========================================================================
// Tab 5: 存储检查器与自身对外 Topic 管理
// =========================================================================
const currentBrowserHandle = () => (activeBrowserStore === 'memory' ? Dambo.memory : Dambo.storage);

function rebindBrowserWatch(ns) {
    offBrowserWatch?.();
    offBrowserWatch = null;
    if (!ns) return;
    const prefix = dom.prefixFilter.value.trim() || undefined;
    offBrowserWatch = currentBrowserHandle().watch(ns, () => loadBrowserEntries(), prefix ? { prefix } : undefined);
}

async function loadTopicsPanel() {
    try {
        const list = await Dambo.topics.list('@self');
        dom.tabTopics.textContent = String(Array.isArray(list) ? list.length : 0);
        if (!list?.length) return renderEmpty(dom.topicList, '当前尚未发布对外 Topic（在「外观与规则」开启「向外广播排行榜 Topic」后自动生成 leaderboard）');
        dom.topicList.replaceChildren(...list.map((topic) => el('div', 'item-box',
            el('div', 'item-top',
                el('div', 'row', el('strong', null, topic.name), badge(topic.public ? 'public (免ACL)' : 'private (需ACL)', topic.public ? 'ok' : 'warn')),
                el('div', 'row',
                    el('button', { type: 'button', className: 'small', onClick: async () => {
                        try { await Dambo.topics.configure(topic.name, { public: !topic.public, description: topic.description }); showToast('已切换 Topic 可见性'); await loadTopicsPanel(); }
                        catch (err) { handleApiError(err, '切换失败'); }
                    } }, topic.public ? '设为私有' : '设为公开'),
                    el('button', { type: 'button', className: 'danger small', onClick: async () => {
                        try { await Dambo.topics.remove(topic.name); showToast(`已删除 Topic ${topic.name}`); await loadTopicsPanel(); }
                        catch (err) { handleApiError(err, '删除失败'); }
                    } }, '删除'),
                ),
            ),
            topic.description ? el('div', 'muted', topic.description) : null,
        )));
    } catch (err) {
        handleApiError(err, '加载 Topics 失败');
    }
}

async function loadBrowserNamespaces() {
    try {
        const namespaces = await currentBrowserHandle().namespaces();
        dom.nsSelect.replaceChildren(...namespaces.map((ns) => el('option', { value: ns }, ns)));
        const customNs = dom.nsCustom.value.trim();
        if (customNs) activeBrowserNs = customNs;
        else if (namespaces.includes(activeBrowserNs)) dom.nsSelect.value = activeBrowserNs;
        else if (namespaces.length > 0) { activeBrowserNs = namespaces[0]; dom.nsSelect.value = activeBrowserNs; }
        else activeBrowserNs = '';
        rebindBrowserWatch(activeBrowserNs);
        await loadBrowserEntries();
    } catch (err) {
        handleApiError(err, '加载命名空间失败');
    }
}

async function loadBrowserEntries() {
    const ns = dom.nsCustom.value.trim() || dom.nsSelect.value || activeBrowserNs;
    activeBrowserNs = ns;
    if (!ns) return renderEmpty(dom.kvList, '当前存储暂无命名空间');
    try {
        const prefix = dom.prefixFilter.value.trim() || undefined;
        const entries = await currentBrowserHandle().list(ns, { prefix, withSchema: true });
        const keys = Object.keys(entries || {});
        if (keys.length === 0) return renderEmpty(dom.kvList, `命名空间 "${ns}" 下暂无键值`);
        dom.kvList.replaceChildren(...keys.map((key) => {
            const entry = entries[key];
            return el('div', 'item-box',
                el('div', 'item-top',
                    el('div', 'row', el('code', null, key), badge(entry.type)),
                    el('button', { type: 'button', className: 'danger small', onClick: async () => {
                        try { await currentBrowserHandle().delete(ns, key); showToast(`已删除 ${ns}/${key}`); await loadBrowserEntries(); }
                        catch (err) { handleApiError(err, '删除失败'); }
                    } }, '删除'),
                ),
                el('pre', 'code-block', JSON.stringify(entry.value, null, 2)),
            );
        }));
    } catch (err) {
        handleApiError(err, '读取键值失败');
    }
}

// =========================================================================
// 主刷新与事件委托
// =========================================================================
function renderMetaHeader(meta) {
    if (!meta) return;
    currentMeta = meta;
    const displayTitle = meta.name || meta.plugin_name;
    dom.title.textContent = displayTitle;
    document.title = `${displayTitle} · 管理面板`;
    dom.desc.textContent = meta.description || dom.desc.textContent;
    dom.obsUrl.textContent = resolveCanonicalObsUrl(meta);
    dom.badges.replaceChildren(
        badge(`v${meta.version}`, 'accent'),
        badge(currentCfg.storage_mode === 'memory' ? '内存模式' : '持久化模式', 'ok'),
        meta.obs && (meta.obs.width || meta.obs.height) ? badge(`画幅 ${meta.obs.width || '?'}×${meta.obs.height || '?'}`) : null,
    );
    dom.techMeta.textContent = `目录: ${meta.plugin_name} · 数据域: ${meta.namedomain} · 布局: ${currentCfg.layout || 'list'} · 主题: ${currentCfg.theme || 'glass-dark'}`;
}

async function refreshConfigAndData() {
    try {
        const [meta, plugins] = await Promise.all([
            Dambo.plugin.meta({ force: true }),
            Dambo.plugins.list().catch(() => []),
        ]);
        installedPlugins = Array.isArray(plugins) ? plugins : [];
        const cfgSchema = meta?.config || {};
        currentCfg = Object.fromEntries(Object.entries(cfgSchema).map(([k, v]) => [k, v.value]));

        renderMetaHeader(meta);
        populatePluginDropdowns();
        updateNewSourcePlaceholder();

        const isMem = currentCfg.storage_mode === 'memory';
        dom.modeHint.textContent = isMem
            ? '当前存储模式：内存态（重启 Dambo 后清零，实时同步所有在线悬浮窗）'
            : '当前存储模式：持久化（重启保留，实时同步所有在线挂件 / 悬浮窗）';

        await engine.ensureStoreModeSynced();
        engine.syncSources();
        renderManageRankList();
        renderDimensionConfigPanel();
        renderSourcesPanel();
        renderConfigPanel(meta);
    } catch (err) {
        handleApiError(err, '刷新插件配置失败');
    }
}

delegateActions(dom.root, {
    'main-tab': (btn) => switchMainTab(btn.dataset.mainTab),
    'open-scenes': () => window.open('/admin/scene/', '_blank', 'noopener'),
    'reload-all': () => initManagePage(),
    'copy-view': () => {
        const u = resolveCanonicalObsUrl(currentMeta);
        copyToClipboard(u).then(() => showToast('已复制挂件链接（可粘贴到直播姬 / OBS 浏览器源）')).catch(() => showToast(`挂件链接: ${u}`));
    },
    'copy-obs-nosafe': () => {
        const parsed = new URL(resolveCanonicalObsUrl(currentMeta));
        parsed.searchParams.set('safe_top', '0');
        const u = parsed.toString();
        copyToClipboard(u).then(() => showToast('已复制纯净挂件链接 (?safe_top=0)')).catch(() => showToast(`挂件链接: ${u}`));
    },
    'copy-contract': async () => {
        try {
            const payload = await Dambo.plugin.contract();
            const md = payload?.contract_markdown ? String(payload.contract_markdown) : '';
            if (!md) return showToast('契约内容为空', true);
            await copyToClipboard(md);
            showToast('已复制 AI 联动契约（可直接粘贴给 AI 开发联动插件）');
        } catch (err) { handleApiError(err, '复制 AI 联动契约失败'); }
    },
    'sim-push': async () => {
        try {
            const names = ['测试玩家Alpha', '测试玩家Beta', '测试玩家Gamma'];
            const idx = Math.floor(Math.random() * names.length);
            const uid = 9001 + idx;
            const pk = `uid:${uid}`;
            const cat = getEffectiveManualCategory();
            const targetScene = filterScene !== 'all' ? filterScene : getActiveEditingSceneKey();
            await engine.recordManualDelta({
                identity: { playerKey: pk, uid, uname: names[idx], face: '' },
                delta: 10,
                category: cat,
                scene: targetScene,
                tag: '模拟测试',
            });
            renderManageRankList();
            showToast(`已模拟为 ${names[idx]} 在「${cat}」增加 10 分`);
        } catch (err) { handleApiError(err, '模拟推送失败'); }
    },
    'filter-cat': (btn) => {
        filterCategory = btn.dataset.value || 'all';
        renderManageRankList();
    },
    'filter-scene': (btn) => {
        filterScene = btn.dataset.value || 'all';
        renderManageRankList();
    },
    'filter-period': (btn) => {
        filterPeriod = btn.dataset.value || 'all';
        renderManageRankList();
    },
    'save-dim-settings': () => saveDimensionSettings(),
    'add-category': () => {
        const id = normalizeCategoryId(dom.newCatId?.value, '');
        const name = String(dom.newCatName?.value || '').trim() || id;
        const color = normalizeHexColorSafe(dom.newCatColor?.value, '#38bdf8');
        if (!id) return showToast('请输入有效的分类 ID（英文/数字/短横线）', true);
        if (editingCategories.some((c) => c.id === id)) return showToast(`分类 ${id} 已存在`, true);
        editingCategories.push({ id, name, color, enabled: true });
        if (dom.newCatId) dom.newCatId.value = '';
        if (dom.newCatName) dom.newCatName.value = '';
        renderCategoriesEditor();
        showToast(`已添加分类「${name}」，请点击“保存维度与分类设置”生效`);
    },
    'new-session': async () => {
        if (!newSessionArmed) {
            newSessionArmed = true;
            dom.newSessionBtn.textContent = '再次点击确认归档本场';
            newSessionTimer = setTimeout(() => { newSessionArmed = false; dom.newSessionBtn.textContent = '归档本场'; }, 3500);
            return;
        }
        clearTimeout(newSessionTimer);
        newSessionArmed = false;
        dom.newSessionBtn.textContent = '归档本场';
        try {
            await engine.startNewSession();
            renderManageRankList();
            showToast('已归档当前场次并开启新场次（历史总榜已保留）');
        } catch (err) { handleApiError(err, '归档本场失败'); }
    },
    'clear-filtered': async () => {
        if (filterCategory === 'all' && filterScene === 'all' && filterPeriod === 'all') {
            return showToast('请先选择要清空的分类、场景或时间周期，或使用右侧“清空全部积分”', true);
        }
        if (!clearFilterArmed) {
            clearFilterArmed = true;
            dom.clearFilteredBtn.textContent = '再次点击确认清空筛选';
            clearFilterTimer = setTimeout(() => { clearFilterArmed = false; dom.clearFilteredBtn.textContent = '清空当前筛选'; }, 3500);
            return;
        }
        clearTimeout(clearFilterTimer);
        clearFilterArmed = false;
        dom.clearFilteredBtn.textContent = '清空当前筛选';
        try {
            const res = await engine.clearByFilter({
                category: filterCategory,
                scene: filterScene,
                period: filterPeriod,
                sceneAliases: getSceneAliasesByKey(filterScene),
            });
            renderManageRankList();
            showToast(`已精准清理 ${res.deletedScores + res.deletedEvents} 条记录（分类:${filterCategory} · 周期:${periodLabelOf(filterPeriod)}）`);
        } catch (err) { handleApiError(err, '按筛选清空失败'); }
    },
    'reset-all-scores': () => {
        if (!resetConfirmArmed) {
            resetConfirmArmed = true;
            dom.resetScoresBtn.textContent = '再次点击确认清空';
            resetConfirmTimer = setTimeout(() => { resetConfirmArmed = false; dom.resetScoresBtn.textContent = '清空全部积分'; }, 3500);
            return;
        }
        clearTimeout(resetConfirmTimer);
        resetConfirmArmed = false;
        dom.resetScoresBtn.textContent = '清空全部积分';
        resetAllScores();
    },
    'rank-delta': (btn) => {
        const entry = lastRankedList[Number(btn.dataset.idx)];
        if (entry) adjustPlayerScore(entry, Number(btn.dataset.delta), false);
    },
    'rank-fill': (btn) => {
        const entry = lastRankedList[Number(btn.dataset.idx)];
        if (!entry) return;
        const cat = getEffectiveManualCategory();
        dom.mUid.value = entry.uid > 0 ? String(entry.uid) : '';
        dom.mUname.value = entry.uname;
        if (dom.mCategory) dom.mCategory.value = cat;
        dom.mOp.value = 'set';
        dom.mVal.value = String(entry.categoryTotals?.[cat] ?? entry.score);
        dom.mTag.value = '手动';
        dom.mFace.value = entry.face || '';
        dom.mVal.focus();
        dom.mVal.select();
        showToast('已填入上方表单，请修改目标分数后点击“应用积分调整”');
    },
    'rank-del': (btn) => {
        const entry = lastRankedList[Number(btn.dataset.idx)];
        if (entry) deleteEntirePlayer(entry);
    },
    'preset-game24-topic': () => {
        const cur = Array.isArray(currentCfg.sources) ? currentCfg.sources.slice() : [];
        const idx = cur.findIndex((s) => s?.plugin === 'game24' && s.mode === 'topic' && s.target === 'round');
        if (idx !== -1) { cur[idx] = { ...cur[idx], enabled: true }; return saveUpdatedSourcesArray(cur, '已开启 24点 回合流 (game24 / round)'); }
        cur.push({ id: 'game24_round', enabled: true, plugin: 'game24', mode: 'topic', target: 'round', weight: 10, label: '24点', score_field: 'score', name_field: 'uname' });
        saveUpdatedSourcesArray(cur, '已添加 24点 回合流（答对一局默认 +10 分）');
    },
    'preset-game24-kv': async () => {
        const cur = Array.isArray(currentCfg.sources) ? currentCfg.sources.slice() : [];
        const idx = cur.findIndex((s) => s?.plugin === 'game24' && s.mode === 'memory_kv' && s.target === 'scores');
        if (idx !== -1) cur[idx] = { ...cur[idx], enabled: true };
        else cur.push({ id: 'game24_memory_scores', enabled: true, plugin: 'game24', mode: 'memory_kv', target: 'scores', weight: 10, label: '24点KV', score_field: 'score', name_field: 'uname' });
        await saveUpdatedSourcesArray(cur, '已添加 24点 内存榜数据源');
        try {
            const chk = await Dambo.acl.check('game24', 'memory:scores');
            if (!chk || chk.effective_level === 'none') {
                await Dambo.acl.request('game24', { resource: 'memory:scores', level: 'read', reason: '通用积分榜读取 24点 内存榜单' });
                showToast('已向 game24 发送 memory:scores 读取申请，请到 /game24/m 批准');
                loadAclPanel();
            }
        } catch (_) {}
    },
    'save-auto-topics': async () => {
        const names = dom.autoNames.value.split(',').map((s) => s.trim()).filter(Boolean);
        try {
            await Dambo.config.set({ auto_discover_topics: dom.autoCb.checked, auto_topic_names: names.length ? names : ['scoreboard'] });
            showToast('已保存自动发现设置');
            await refreshConfigAndData();
        } catch (err) { handleApiError(err, '保存自动发现失败'); }
    },
    'save-all-cfg': async () => {
        const patch = {};
        for (const item of dirtyConfigReaders) {
            try {
                const val = item.reader.get();
                if (JSON.stringify(val) !== item.initial) patch[item.key] = val;
            } catch (_) { return showToast(`参数 ${item.key} 格式无效`, true); }
        }
        const keys = Object.keys(patch);
        if (!keys.length) return showToast('没有待保存的修改');
        try {
            await Dambo.config.set(patch);
            showToast(`已批量保存 ${keys.length} 项配置`);
            await refreshConfigAndData();
        } catch (err) { handleApiError(err, '批量保存失败'); }
    },
    'reset-all-cfg': async () => {
        try { await Dambo.config.reset(); showToast('已恢复全部默认配置'); await refreshConfigAndData(); }
        catch (err) { handleApiError(err, '恢复默认失败'); }
    },
    'quick-grant-write': async () => {
        const target = dom.grantPlugin.value;
        const resource = dom.grantResource.value;
        if (!target) return showToast('请先选择要授权的插件', true);
        try {
            await Dambo.acl.set(target, { resource, level: 'write', note: '积分榜快捷授予写入权限' });
            showToast(`已授予 ${target} 写入 ${resource} 的权限`);
            await loadAclPanel();
        } catch (err) { handleApiError(err, '授权失败'); }
    },
    'store-tab': (btn) => {
        activeBrowserStore = btn.dataset.storeTab || 'persist';
        document.querySelectorAll('[data-store-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        dom.nsCustom.value = '';
        loadBrowserNamespaces();
    },
    'refresh-data': () => {
        const c = dom.nsCustom.value.trim();
        if (c) activeBrowserNs = c;
        rebindBrowserWatch(activeBrowserNs);
        loadBrowserEntries();
    },
    'clear-ns': async () => {
        const ns = dom.nsCustom.value.trim() || dom.nsSelect.value || activeBrowserNs;
        if (!ns) return;
        try {
            const count = await currentBrowserHandle().clearNamespace(ns);
            showToast(`已清空 ${ns} (${count} 条)`);
            await loadBrowserNamespaces();
            await refreshConfigAndData();
        } catch (err) { handleApiError(err, '清空失败'); }
    },
});

dom.sceneSelect?.addEventListener('change', () => {
    const nextRef = String(dom.sceneSelect.value || '').trim();
    if (!nextRef) return;
    const target = new URL(window.location.href);
    target.searchParams.set('scene', nextRef);
    window.location.assign(target.toString());
});

dom.newSrcPlugin.addEventListener('change', updateNewSourcePlaceholder);
dom.newSrcMode.addEventListener('change', updateNewSourcePlaceholder);
dom.nsSelect.addEventListener('change', () => {
    dom.nsCustom.value = '';
    activeBrowserNs = dom.nsSelect.value;
    rebindBrowserWatch(activeBrowserNs);
    loadBrowserEntries();
});

dom.manualForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const uname = dom.mUname.value.trim();
    const val = Number(dom.mVal.value);
    if (!uname || !Number.isFinite(val)) return showToast('请填写有效昵称和分值', true);
    const uid = dom.mUid.value.trim() ? Math.max(0, Math.floor(Number(dom.mUid.value))) : 0;
    const id = parseCanonicalIdentity({ uid, uname, face: dom.mFace.value.trim() }, '');
    const cat = normalizeCategoryId(dom.mCategory?.value || getEffectiveManualCategory(), 'manual');
    const tag = dom.mTag.value.trim() || '手动';
    const existing = lastRankedList.find((r) => r.playerKey === id.playerKey) || {
        playerKey: id.playerKey, uid: id.uid, uname: id.uname, face: id.face, categoryTotals: Object.create(null), directScore: 0, externalScore: 0, directKeys: [],
    };
    if (id.face) existing.face = id.face;
    try {
        await adjustPlayerScore(existing, val, dom.mOp.value === 'set', cat, tag);
        dom.mUname.value = dom.mUid.value = dom.mFace.value = '';
    } catch (err) { handleApiError(err, '应用调整失败'); }
});

dom.addSourceForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const plugin = dom.newSrcPlugin.value.trim();
    const mode = dom.newSrcMode.value;
    const target = dom.newSrcTarget.value.trim();
    const weight = Number(dom.newSrcWeight.value);
    if (!plugin || !target) return showToast('请选择目标插件并填写 Topic 或命名空间', true);
    if (!Number.isFinite(weight) || weight < -1000 || weight > 10000) return showToast('权重必须在 -1000 ~ 10000 之间', true);
    const cleanId = `${plugin}_${mode}_${target}`.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 48);
    const cur = Array.isArray(currentCfg.sources) ? currentCfg.sources.slice() : [];
    const uniqueId = cur.some((x) => x?.id === cleanId) ? `${cleanId.slice(0, 38)}_${Dambo.utils.fnv1aHex(String(Date.now())).slice(0, 6)}` : cleanId;
    const rawCat = String(dom.newSrcCategory?.value || '').trim();
    cur.push({
        id: uniqueId, enabled: true, plugin, mode, target, weight,
        label: dom.newSrcLabel.value.trim(),
        category: rawCat ? normalizeCategoryId(rawCat, 'default') : '',
        score_field: dom.newSrcScoreField.value.trim() || 'score',
        name_field: dom.newSrcNameField.value.trim() || 'uname',
    });
    await saveUpdatedSourcesArray(cur, '已添加数据源规则');
    dom.newSrcLabel.value = '';
    if (dom.newSrcCategory) dom.newSrcCategory.value = '';
});

dom.authForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
        await Dambo.plugin.unlockManage(dom.authInput.value);
        dom.authModal.classList.remove('open');
        dom.authInput.value = '';
        dom.authErr.classList.add('hidden');
        showToast('远程管理解锁成功');
        await initManagePage();
    } catch (err) {
        dom.authErr.textContent = (err && err.message) || '口令验证失败';
        dom.authErr.classList.remove('hidden');
    }
});

// =========================================================================
// 初始化入口与扫码 #t= 自动解锁
// =========================================================================
async function tryHashTokenUnlock() {
    const rawHash = window.location.hash || '';
    if (!rawHash) return;
    const params = new URLSearchParams(rawHash.startsWith('#') ? rawHash.slice(1) : rawHash);
    const token = params.get('t');
    if (!token) return;
    params.delete('t');
    const rest = params.toString();
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search + (rest ? `#${rest}` : '')); } catch (_) {}
    try {
        await Dambo.plugin.unlockManage(token);
        showToast('已通过二维码口令自动解锁');
    } catch (err) {
        dom.authErr.textContent = (err && err.message) || '二维码口令无效，请手动输入';
        dom.authErr.classList.remove('hidden');
        dom.authModal.classList.add('open');
        throw err;
    }
}

async function initManagePage() {
    renderProtocolExamples();
    await loadSceneSelector();
    if (!offCfgWatch) offCfgWatch = Dambo.config.watch(() => refreshConfigAndData());
    if (!offAclWatch) offAclWatch = Dambo.acl.onChange(() => { loadAclPanel(); refreshConfigAndData(); });
    await refreshConfigAndData();
    await Promise.all([loadAclPanel(), loadTopicsPanel(), loadBrowserNamespaces()]);
}

(async function bootManagePage() {
    const qTab = urlParams.get('tab') || (window.location.hash.startsWith('#') ? new URLSearchParams(window.location.hash.slice(1)).get('tab') : null);
    if (qTab) switchMainTab(qTab);
    try { await tryHashTokenUnlock(); } catch (_) { return; }
    await initManagePage();
})();
