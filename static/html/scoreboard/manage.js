import {
    DEFAULT_CATEGORIES, PERIOD_DEFINITIONS, computeSceneContrastVars, createScoreboardEngine, formatScoreValue,
    normalizeCategoryId, normalizeHexColorSafe, normalizeSceneKey, parseCanonicalIdentity, periodLabelOf,
    pickFirstNumber, resolveCategoriesCatalog, resolveVisiblePeriods, roundClean, sanitizeKvKey,
} from './shared.js';
import {
    copyToClipboard, createArmedConfirmButton, createAuthModalController, createToast, createTypedInput,
    delegateActions, findSceneByRef, mountAclPanel, mountDataBrowser, mountTopicsPanel, sceneUrlKey,
} from '/sdk/shared/manage-kit.js';

const { el, clamp } = Dambo.utils, $ = (id) => document.getElementById(id);
const urlParams = new URLSearchParams(window.location.search || '');
try { if (urlParams.get('embed') === '1' || window.self !== window.top) document.body.classList.add('is-embedded'); } catch (_) { document.body.classList.add('is-embedded'); }
const rawToast = createToast($('toast'));
const showToast = (msg, toneOrErr = 'ok') => rawToast(msg, toneOrErr === true || toneOrErr === 'danger' ? 'danger' : (toneOrErr === 'warn' ? 'warn' : 'ok'), 3200);
const badge = (text, cls = '') => el('span', cls ? `badge ${cls}` : 'badge', text);
const renderEmpty = (box, text) => box.replaceChildren(el('div', 'muted', text));
const authModal = createAuthModalController({
    modalEl: $('auth-modal'), inputEl: $('auth-token-input'), submitBtn: $('auth-submit-btn'), cancelBtn: $('auth-cancel-btn'), errorEl: $('auth-error-text'),
    onUnlock: async (tok) => { await Dambo.plugin.unlockManage(tok); showToast('远程管理解锁成功'); await initManagePage(); },
});
const handleApiError = (err, fb) => (err?.code === 'UNAUTHORIZED' ? authModal.open('') : showToast(err?.message || fb || '操作失败', true));
const safeRun = (fb, fn) => Promise.resolve().then(fn).catch((err) => handleApiError(err, fb));

let currentMeta = null, currentCfg = {}, installedPlugins = [], scenesList = [], currentEditingScene = null;
let filterCategory = 'all', filterScene = 'all', filterPeriod = 'all', editingCategories = [];
let offCfgWatch = null, offAclWatch = null, dirtyConfigReaders = [], lastRankedList = [], lastDiscoveredCategories = [];
let reloadAcl = null, reloadTopics = null, reloadData = null;

const sceneKeyOf = (s) => String(s?.url_key || s?.slug || (Number(s?.id) > 0 ? s.id : '')).trim();
const sceneLabelOf = (s) => (!s ? '暂无直播场景' : (String(s.slug || '').trim() ? `${s.name} (${s.slug.trim()})` : `${s.name} (#${s.id})`));
const getActiveEditingSceneKey = () => (currentEditingScene ? normalizeSceneKey(sceneKeyOf(currentEditingScene)) : '');
const getEffectiveManualCategory = () => (filterCategory && filterCategory !== 'all' ? filterCategory : 'manual');
const resolveObsUrl = (meta) => new URL(meta?.route || (Dambo.scene?.appendToUrl ? Dambo.scene.appendToUrl(`/${Dambo.plugin.name}/`) : `/${Dambo.plugin.name}/`), window.location.origin).toString();
const engine = createScoreboardEngine({ getConfig: () => currentCfg, getInstalledPlugins: () => installedPlugins, getActiveSceneRef: getActiveEditingSceneKey, onUpdate: () => renderManageRankList(), eventWriteDelayMin: 110, eventWriteDelaySpan: 80, trackBreakdown: true });

function applySceneTheme(node, hex) {
    if (!node) return;
    const v = hex ? computeSceneContrastVars(hex) : null;
    node.classList.toggle('scene-themed', Boolean(v));
    for (const [k, val] of [['--scene-bg', v?.bg], ['--scene-fg', v?.fg], ['--scene-border', v?.border]]) if (val) node.style.setProperty(k, val); else node.style.removeProperty(k);
}
async function loadSceneSelector() {
    const sel = $('scene-select'), sb = $('scene-context-badge');
    if (!sel || !Dambo.scene?.list) return;
    const curRef = String(Dambo.scene.key || '').trim() || (Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
    try {
        const payload = await Dambo.scene.list();
        scenesList = (Array.isArray(payload?.scenes) ? payload.scenes : []).filter((s) => s && Number(s.id) > 0);
        if (!scenesList.length) { currentEditingScene = null; sel.disabled = true; sel.replaceChildren(el('option', { value: '' }, '暂无直播场景')); sb.textContent = '暂无直播场景'; applySceneTheme(sb, null); return; }
        sel.disabled = false;
        const activeId = Number(payload?.active_scene || 0);
        const matched = findSceneByRef(scenesList, curRef) || (activeId > 0 && scenesList.find((s) => Number(s.id) === activeId)) || scenesList[0];
        currentEditingScene = matched;
        const targetKey = sceneKeyOf(matched) || sceneUrlKey(matched);
        if (targetKey && targetKey.toLowerCase() !== curRef.toLowerCase()) { try { const u = new URL(window.location.href); u.searchParams.set('scene', targetKey); window.history.replaceState(null, '', u.pathname + u.search + u.hash); } catch (_) {} }
        sel.replaceChildren(...scenesList.map((s) => el('option', { value: sceneKeyOf(s), selected: Number(s.id) === Number(matched.id) }, sceneLabelOf(s))));
        sb.textContent = sceneLabelOf(matched); applySceneTheme(sb, matched?.color || null);
    } catch (_) { sb.textContent = curRef ? `Scene ${curRef}` : '未选场景'; }
}
const TABS = ['scores', 'sources', 'config', 'push', 'data'];
function switchMainTab(tab) {
    const active = TABS.includes(tab) ? tab : 'scores';
    document.querySelectorAll('[data-main-tab]').forEach((b) => b.classList.toggle('active', b.dataset.mainTab === active));
    TABS.forEach((k) => $(`sec-${k}`).classList.toggle('hidden', k !== active));
}
function getSceneAliasesByKey(key) {
    if (!key || key === 'all') return [];
    const m = scenesList.find((s) => normalizeSceneKey(sceneKeyOf(s)) === normalizeSceneKey(key) || String(s.id) === String(key));
    return m ? Array.from(new Set([m.slug, m.url_key, String(m.id)].map(normalizeSceneKey).filter(Boolean))) : [normalizeSceneKey(key)];
}
function renderDimensionFilters() {
    const { list: catList } = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories), enabledCats = catList.filter((c) => c.enabled);
    if (filterCategory !== 'all' && !enabledCats.some((c) => c.id === filterCategory)) filterCategory = 'all';
    const chip = (action, value, active, ...ch) => el('button', { type: 'button', className: `filter-chip${active ? ' active' : ''}`, dataset: { action, value } }, ...ch);
    $('filter-category-bar').replaceChildren(chip('filter-cat', 'all', filterCategory === 'all', '全部'), ...enabledCats.map((c) => chip('filter-cat', c.id, filterCategory === c.id, el('span', { className: 'cat-dot', style: { backgroundColor: c.color } }), c.name)));
    $('filter-scene-bar').replaceChildren(chip('filter-scene', 'all', filterScene === 'all', '全部场景'), ...scenesList.map((s) => { const k = normalizeSceneKey(sceneKeyOf(s)), b = chip('filter-scene', k, filterScene === k, s.name || `#${s.id}`); if (s.color) applySceneTheme(b, s.color); return b; }));
    $('filter-period-bar').replaceChildren(...PERIOD_DEFINITIONS.map((p) => chip('filter-period', p.id, filterPeriod === p.id, p.label)));
    const mc = $('m-category'), desired = filterCategory !== 'all' ? filterCategory : (mc.value || 'manual');
    mc.replaceChildren(...catList.map((c) => el('option', { value: c.id, selected: c.id === desired }, `${c.name} (${c.id})`)));
}
function renderCategoriesEditor() {
    $('categories-editor-list').replaceChildren(...editingCategories.map((cat, idx) => el('div', 'cat-editor-row',
        el('label', 'row', el('input', { type: 'checkbox', checked: cat.enabled !== false, onChange: (e) => { editingCategories[idx].enabled = e.target.checked; } }), el('span', 'cat-editor-id', cat.id)),
        el('input', { type: 'text', maxlength: '32', value: cat.name, placeholder: '友好显示名称', onInput: (e) => { editingCategories[idx].name = e.target.value; } }),
        el('input', { type: 'color', value: normalizeHexColorSafe(cat.color, '#38bdf8'), onInput: (e) => { editingCategories[idx].color = e.target.value; } }),
        cat.id !== 'default' && el('button', { type: 'button', className: 'danger small', onClick: () => { editingCategories.splice(idx, 1); renderCategoriesEditor(); } }, '移除'),
    )));
}
function renderDimensionConfigPanel() {
    const { list } = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories);
    editingCategories = list.map((c) => ({ id: c.id, name: c.name, color: c.color, enabled: c.enabled !== false }));
    $('dim-show-total-cb').checked = currentCfg.show_total_board !== false;
    const vis = new Set(resolveVisiblePeriods(currentCfg));
    $('dim-periods-checks').replaceChildren(...PERIOD_DEFINITIONS.map((p) => el('label', 'row', el('input', { type: 'checkbox', checked: vis.has(p.id), dataset: { dimPeriodCb: p.id } }), el('span', null, p.label))));
    const curDef = String(currentCfg.default_category || 'all').trim().toLowerCase();
    $('dim-default-cat').replaceChildren(el('option', { value: 'all', selected: curDef === 'all' }, '综合总分榜 (all)'), ...editingCategories.map((c) => el('option', { value: c.id, selected: curDef === c.id }, `${c.name} (${c.id})`)));
    $('dim-default-period').value = String(currentCfg.default_period || 'all'); $('dim-default-scene-scope').value = String(currentCfg.default_scene_scope || 'all');
    $('dim-rotate-sec').value = String(currentCfg.rotate_interval_sec ?? 10); $('dim-auto-rotate-cb').checked = Boolean(currentCfg.auto_rotate_dimensions);
    $('dim-use-scene-color-cb').checked = currentCfg.use_scene_color !== false; $('dim-show-badge-cb').checked = currentCfg.show_dimension_badge !== false;
    renderCategoriesEditor();
}
const saveDimensionSettings = () => safeRun('保存维度设置失败', async () => {
    const seen = new Set(), cats = [];
    for (const c of editingCategories) { const id = normalizeCategoryId(c.id, ''); if (id && !seen.has(id)) { seen.add(id); cats.push({ id, name: String(c.name || '').trim() || id, color: normalizeHexColorSafe(c.color, '#38bdf8'), enabled: c.enabled !== false }); } }
    const vp = Array.from(document.querySelectorAll('[data-dim-period-cb]')).filter((cb) => cb.checked).map((cb) => cb.dataset.dimPeriodCb);
    await Dambo.config.set({
        categories: cats.length ? cats : DEFAULT_CATEGORIES, show_total_board: $('dim-show-total-cb').checked, visible_periods: vp.length ? vp : ['all'],
        default_category: $('dim-default-cat').value || 'all', default_period: $('dim-default-period').value || 'all', default_scene_scope: $('dim-default-scene-scope').value || 'all',
        auto_rotate_dimensions: $('dim-auto-rotate-cb').checked, rotate_interval_sec: Math.round(clamp($('dim-rotate-sec').value, 3, 120, 10)),
        use_scene_color: $('dim-use-scene-color-cb').checked, show_dimension_badge: $('dim-show-badge-cb').checked,
    });
    showToast('已保存维度显示、分类别名与本场景默认维度设置'); await refreshConfigAndData();
});
const adjustPlayerScore = (entry, val, isSet, explicitCat = '', explicitTag = '') => safeRun('调整积分失败', async () => {
    const cat = normalizeCategoryId(explicitCat || getEffectiveManualCategory(), 'manual'), scene = filterScene !== 'all' ? filterScene : getActiveEditingSceneKey();
    const identity = { playerKey: entry.playerKey, uid: entry.uid || 0, uname: entry.uname, face: entry.face || '' };
    if (isSet) {
        const prev = engine.selfScoresMap.get(sanitizeKvKey(`cat:${cat}:${entry.playerKey}`, 'cat'));
        await engine.setManualCategoryScore({ identity, targetScore: Number(val), currentOtherScore: roundClean(Number(entry.categoryTotals?.[cat] || 0) - Number(prev?.score || 0)), category: cat, scene, tag: explicitTag || '手动' });
    } else await engine.recordManualDelta({ identity, delta: Number(val), category: cat, scene, tag: explicitTag || '手动' });
    renderManageRankList();
    showToast(`已更新 ${entry.uname} 在「${resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories).byId.get(cat)?.name || cat}」的积分`);
});
const deleteEntirePlayer = (entry) => safeRun('删除玩家失败', async () => {
    const store = engine.getActiveStore();
    for (const [k, v] of Array.from(engine.selfScoresMap.entries())) if (k === entry.playerKey || entry.directKeys?.includes(k) || v?.player_key === entry.playerKey) { engine.selfScoresMap.delete(k); await store.delete('scores', k); }
    for (const [k, ev] of Array.from(engine.topicEventsMap.entries())) if (ev?.player_key === entry.playerKey) { engine.topicEventsMap.delete(k); await store.delete('topic_events', k); }
    const baselines = engine.getKvBaselines(); let changed = false;
    engine.externalKvMap.forEach((rec) => rec.entries.forEach((v, k) => {
        if (parseCanonicalIdentity(typeof v === 'object' ? v : {}, k, rec.spec.name_field).playerKey !== entry.playerKey) return;
        const raw = typeof v === 'number' ? v : pickFirstNumber([v[rec.spec.score_field], v.score, v.value]);
        if (raw !== null) { (baselines[rec.spec.id] ||= {})[k] = { rawScore: raw, updatedAt: Date.now() }; changed = true; }
    }));
    if (changed) await store.set('meta', 'kv_baselines', baselines);
    renderManageRankList(); showToast(`已清除玩家 ${entry.uname} 的全部得分`);
});
const resetAllScores = () => safeRun('清空积分失败', async () => {
    const store = engine.getActiveStore(); engine.cancelAllPendingWrites(); const nextBase = Object.create(null);
    engine.externalKvMap.forEach((rec) => {
        const b = Object.create(null); let any = false;
        rec.entries.forEach((v, k) => { const raw = typeof v === 'number' ? v : pickFirstNumber([v?.[rec.spec.score_field], v?.score, v?.value]); if (raw !== null) { b[k] = { rawScore: raw, updatedAt: Date.now() }; any = true; } });
        if (any) nextBase[rec.spec.id] = b;
    });
    await Promise.all([store.clearNamespace('scores'), store.clearNamespace('topic_events')]);
    engine.selfScoresMap.clear(); engine.topicEventsMap.clear(); engine.setKvBaselines(nextBase);
    if (Object.keys(nextBase).length) await store.set('meta', 'kv_baselines', nextBase); else await store.delete('meta', 'kv_baselines').catch(() => {});
    renderManageRankList(); showToast('已清空当前模式下的全部积分');
});

function renderManageRankList() {
    const { ranked, discoveredCategories } = engine.queryLeaderboard({ category: filterCategory, scene: filterScene, sceneAliases: getSceneAliasesByKey(filterScene), period: filterPeriod, applyFilters: false });
    lastDiscoveredCategories = discoveredCategories || []; const catCatalog = resolveCategoriesCatalog(currentCfg, lastDiscoveredCategories);
    renderDimensionFilters(); lastRankedList = ranked; $('tab-count-scores').textContent = String(ranked.length);
    if (!ranked.length) return renderEmpty($('manage-rank-list'), '当前筛选维度下暂无玩家积分，可在上方指定分类手动添加、点击“模拟测试加分”，或等待其他插件推分');
    $('manage-rank-list').replaceChildren(...ranked.map((e, idx) => {
        const av = Object.assign(Dambo.utils.createAvatar(e.face, 'm-avatar'), { alt: e.uname });
        const catBadges = Object.entries(e.categoryTotals || {}).filter(([, v]) => Number(v) !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([cid, v]) => {
            const m = catCatalog.byId.get(normalizeCategoryId(cid));
            return el('span', 'badge', m?.color ? el('span', { className: 'cat-dot', style: { backgroundColor: m.color } }) : null, `${m?.name || cid}: ${v}`);
        });
        return el('div', 'rank-item-row',
            el('div', 'rank-item-left', el('span', `rank-num${e.rank <= 3 ? ` top${e.rank}` : ''}`, `#${e.rank}`), av,
                el('div', 'min-w-0', el('div', 'row', el('strong', null, e.uname), e.uid > 0 && badge(`UID ${e.uid}`)), el('div', 'row mt-4', ...catBadges))),
            el('div', 'row', el('span', 'rank-score-big', formatScoreValue(e.score, currentCfg)),
                el('button', { type: 'button', className: 'small', dataset: { action: 'rank-delta', idx, delta: '1' } }, '+1'),
                el('button', { type: 'button', className: 'small ok', dataset: { action: 'rank-delta', idx, delta: '10' } }, '+10'),
                el('button', { type: 'button', className: 'small', dataset: { action: 'rank-delta', idx, delta: '-1' } }, '-1'),
                el('button', { type: 'button', className: 'small', dataset: { action: 'rank-fill', idx } }, '设分'),
                el('button', { type: 'button', className: 'danger small', dataset: { action: 'rank-del', idx } }, '清除')));
    }));
}

function populatePluginDropdowns() {
    const ext = installedPlugins.filter((p) => p && p.plugin_name !== Dambo.plugin.name), none = () => [el('option', { value: '' }, '暂无其他已安装插件')];
    $('new-src-plugin').replaceChildren(...(ext.length ? ext.map((p) => el('option', { value: p.plugin_name }, `${p.name || p.plugin_name} (${p.plugin_name})`)) : none()));
    $('grant-plugin-select').replaceChildren(...(ext.length ? ext.map((p) => el('option', { value: p.namedomain }, `${p.name || p.plugin_name} (${p.plugin_name})`)) : none()));
}
function updateNewSourcePlaceholder() {
    const p = installedPlugins.find((x) => x?.plugin_name === $('new-src-plugin').value), t = $('new-src-target');
    if ($('new-src-mode').value === 'topic') { if (!t.value || t.value === 'scores') t.value = p?.topics?.[0]?.name || 'scoreboard'; }
    else if (!t.value || t.value === 'round' || t.value === 'scoreboard') t.value = 'scores';
}
const saveUpdatedSources = (next, msg) => safeRun('保存数据源失败', async () => { await Dambo.config.set('sources', next); showToast(msg || '数据源配置已保存'); await refreshConfigAndData(); });
const upsertGame24Source = (mode, target, id, label, msg) => {
    const cur = Array.isArray(currentCfg.sources) ? currentCfg.sources.slice() : [], i = cur.findIndex((s) => s?.plugin === 'game24' && s.mode === mode && s.target === target);
    if (i !== -1) cur[i] = { ...cur[i], enabled: true };
    else cur.push({ id, enabled: true, plugin: 'game24', mode, target, weight: 10, label, score_field: 'score', name_field: 'uname' });
    return saveUpdatedSources(cur, msg);
};

function renderSourcesPanel() {
    const catalog = engine.buildCatalog(); $('tab-count-sources').textContent = String(catalog.active.length);
    $('src-auto-discover-cb').checked = Boolean(currentCfg.auto_discover_topics);
    $('src-auto-names-input').value = (Array.isArray(currentCfg.auto_topic_names) ? currentCfg.auto_topic_names : []).join(', ');
    const autoList = $('auto-discovered-list');
    if (!currentCfg.auto_discover_topics) autoList.textContent = '已关闭公开 Topic 自动发现';
    else if (!catalog.autoTopics.length) autoList.textContent = '当前未扫描到匹配的公开 Topic';
    else autoList.replaceChildren(el('span', null, '已自动接入：'), ...catalog.autoTopics.flatMap((t) => [badge(`${t.plugin} / ${t.target}`, 'ok'), ' ']));

    const rawSources = Array.isArray(currentCfg.sources) ? currentCfg.sources : [];
    if (!rawSources.length) return renderEmpty($('sources-list'), '暂无显式数据源规则，可在上方一键接入 24点 或在下方自定义添加');
    $('sources-list').replaceChildren(...rawSources.map((rule, idx) => {
        const slot = el('span', 'row');
        const wI = el('input', { type: 'number', step: 'any', value: String(rule.weight ?? 1) }), tI = el('input', { type: 'text', maxlength: '32', value: String(rule.label || '') });
        const cI = el('input', { type: 'text', maxlength: '48', value: String(rule.category || ''), placeholder: 'default' }), sfI = el('input', { type: 'text', maxlength: '64', value: String(rule.score_field || 'score') }), nfI = el('input', { type: 'text', maxlength: '64', value: String(rule.name_field || 'uname') });
        const box = el('div', rule.enabled !== false ? 'item-box overridden' : 'item-box',
            el('div', 'item-top', el('div', 'row', el('strong', null, `${rule.plugin} -> ${rule.target}`), badge(rule.mode, 'accent'), rule.category && badge(`分类: ${rule.category}`), badge(rule.enabled !== false ? '已启用' : '已停用', rule.enabled !== false ? 'ok' : ''), slot),
                el('input', { type: 'checkbox', title: '启用/停用', checked: rule.enabled !== false, onChange: (e) => saveUpdatedSources(rawSources.map((it, j) => (j === idx ? { ...it, enabled: e.target.checked } : it)), e.target.checked ? '已启用数据源' : '已停用数据源') })),
            el('div', 'field-grid', el('label', null, '权重倍率', wI), el('label', null, '展示标签', tI), el('label', null, '归属分类', cI), el('label', null, '分数字段', sfI), el('label', null, '昵称字段', nfI)),
            el('div', 'row',
                el('button', { type: 'button', className: 'small primary', onClick: () => { const w = Number(wI.value); if (!Number.isFinite(w) || w < -1000 || w > 10000) return showToast('权重必须在 -1000 ~ 10000 之间', true); saveUpdatedSources(rawSources.map((it, j) => (j === idx ? { ...it, weight: w, label: tI.value.trim(), category: cI.value.trim() ? normalizeCategoryId(cI.value.trim(), 'default') : '', score_field: sfI.value.trim() || 'score', name_field: nfI.value.trim() || 'uname' } : it)), '已更新数据源参数'); } }, '保存规则参数'),
                el('button', { type: 'button', className: 'danger small', onClick: () => saveUpdatedSources(rawSources.filter((_, j) => j !== idx), '已移除数据源规则') }, '删除')));
        const isPub = rule.mode === 'topic' && Boolean(installedPlugins.find((x) => x && (x.plugin_name === rule.plugin || x.plugin_id === rule.plugin))?.topics?.some((t) => t?.name === rule.target && t.public));
        if (isPub) slot.replaceChildren(badge('公开 Topic (免授权)', 'ok'));
        else {
            const resStr = rule.mode === 'memory_kv' ? `memory:${rule.target}` : (rule.mode === 'persist_kv' ? `persist:${rule.target}` : `topic:${rule.target}`);
            Dambo.acl.check(rule.plugin, resStr).then((chk) => {
                if (chk?.effective_level && chk.effective_level !== 'none') return slot.replaceChildren(badge(`权限就绪: ${chk.effective_level}`, 'ok'));
                slot.replaceChildren(badge('未授权', 'warn'), el('button', { type: 'button', className: 'small', onClick: () => safeRun('发起权限申请失败', async () => { await Dambo.acl.request(rule.plugin, { resource: resStr, level: rule.mode === 'topic' ? 'subscribe' : 'read', reason: '通用积分榜接入数据源并汇总排名' }); showToast(`已向 ${rule.plugin} 发起权限申请`); reloadSharedPanels(); }) }, '申请权限'));
            }).catch((err) => slot.replaceChildren(badge(err?.code === 'PLUGIN_NOT_FOUND' ? '目标插件未安装' : '状态未知')));
        }
        return box;
    }));
}

const CONFIG_GROUPS = [
    ['文案与分值格式', ['title', 'subtitle', 'empty_text', 'score_prefix', 'score_unit', 'score_decimals']],
    ['视觉主题与排版布局', ['theme', 'layout', 'accent_color', 'gold_color', 'text_color', 'bg_opacity', 'font_scale', 'border_radius', 'row_gap', 'max_width']],
    ['展示元素开关与动效', ['show_header', 'show_footer', 'show_medals', 'show_avatar', 'show_progress_bar', 'show_delta', 'show_source_tag', 'show_dimension_badge', 'use_scene_color', 'show_empty_state', 'delta_ttl_ms']],
    ['排名策略、分页与持久化', ['top_n', 'sort_order', 'tie_breaker', 'rank_mode', 'min_score', 'hide_zero_scores', 'auto_paginate', 'page_interval_sec', 'storage_mode', 'publish_leaderboard_topic']],
];
const SOURCE_KEYS = new Set(['auto_discover_topics', 'auto_topic_names', 'sources', 'categories', 'show_total_board', 'visible_periods', 'default_category', 'default_period', 'default_scene_scope', 'auto_rotate_dimensions', 'rotate_interval_sec']);

function renderConfigPanel(meta) {
    const cfgSchema = meta?.config || {}, allKeys = Object.keys(cfgSchema), placed = new Set();
    $('tab-count-config').textContent = String(allKeys.length); dirtyConfigReaders = [];
    const groups = CONFIG_GROUPS.map(([title, ks]) => [title, ks.filter((k) => Object.prototype.hasOwnProperty.call(cfgSchema, k) && (placed.add(k), true))]);
    const leftover = allKeys.filter((k) => !placed.has(k) && !SOURCE_KEYS.has(k));
    if (leftover.length) groups.push(['其他配置项', leftover]);
    const nodes = groups.filter(([, ks]) => ks.length).map(([title, ks]) => el('div', 'cfg-group-box', el('h3', 'cfg-group-title', title),
        el('div', 'cfg-grid', ...ks.map((key) => {
            const entry = cfgSchema[key], m = entry.meta || {}, initial = JSON.stringify(entry.value);
            const saveBtn = el('button', { type: 'button', className: 'small', onClick: () => safeRun('保存配置失败', async () => { await Dambo.config.set(key, ctrl.get()); showToast(`已保存 ${m.label || key}`); await refreshConfigAndData(); }) }, '保存');
            const ctrl = createTypedInput(key, entry.value, {
                type: entry.type === 'enum' ? 'string' : (m.format === 'color' ? 'color' : (m.format === 'slider' ? 'range' : entry.type)),
                widget: entry.type === 'number' && m.format !== 'slider' ? 'number' : undefined, min: m.min, max: m.max, step: m.step ?? (m.format === 'integer' ? 1 : undefined),
                options: Array.isArray(m.options) ? m.options.map((o) => (typeof o === 'string' ? o : { value: o.value, label: o.label ? `${o.label} (${o.value})` : o.value })) : undefined,
            }, () => { let d = true; try { d = JSON.stringify(ctrl.get()) !== initial; } catch (_) {} saveBtn.classList.toggle('primary', d); });
            dirtyConfigReaders.push({ key, ctrl, initial });
            return el('div', entry.is_overridden ? 'item-box overridden' : 'item-box',
                el('div', 'item-top', el('div', 'row', el('strong', null, m.label || key), entry.is_overridden && badge('已覆写', 'accent')),
                    el('div', 'row', saveBtn, entry.is_overridden && el('button', { type: 'button', className: 'small', onClick: () => safeRun('恢复默认失败', async () => { await Dambo.config.reset(key); showToast(`已恢复默认 ${m.label || key}`); await refreshConfigAndData(); }) }, '默认'))),
                m.description && el('div', 'muted', m.description), ctrl.node);
        }))));
    nodes.push(el('div', 'item-box', el('div', 'item-top', el('span', 'muted', '数据源规则与自动发现位于「数据源接入」选项卡。'), el('button', { type: 'button', className: 'small', dataset: { action: 'main-tab', mainTab: 'sources' } }, '前往数据源接入'))));
    $('config-groups-wrap').replaceChildren(...nodes);
}

function renderProtocolExamples() {
    const exs = [
        ['方式一（推荐 / 零 ACL）：公开 Topic 实时推分', '向公开 Topic `scoreboard`/`score`/`scores` 发布事件，支持可选 `category`/`scene`/`session_id`/`timestamp`。', "await Dambo.topics.publish('scoreboard', { uid: 42, uname: '玩家A', delta: 10, category: 'quiz', scene: 'chat', tag: '竞猜', event_id: 'round_' + Date.now() }, { public: true });"],
        ['方式二：直接写入存储（需授予 write 权限）', '由外部插件覆盖更新子来源玩家绝对分值。', "await Dambo.storage.of('scoreboard').set('scores', 'src:myplugin:uid:42', { source_id: 'myplugin', uid: 42, uname: '玩家A', score: 120, category: 'gift', updated_at: Date.now() });"],
        ['方式三：批量快照 (snapshot) 与清零 (reset)', '定期广播完整榜单或清空自身来源积分。', "await Dambo.topics.publish('scoreboard', { action: 'snapshot', label: '答题榜', items: [{ uid: 101, uname: '冠军', score: 300 }] }, { public: true });\nawait Dambo.topics.publish('scoreboard', { action: 'reset' }, { public: true });"],
    ];
    $('protocol-examples').replaceChildren(...exs.map(([t, d, c]) => el('div', 'item-box',
        el('div', 'item-top', el('strong', null, t), el('button', { type: 'button', className: 'small', onClick: () => copyToClipboard(c).then(() => showToast('已复制示例代码')).catch(() => showToast('请手动复制')) }, '复制代码')),
        el('div', 'muted', d), el('pre', 'code-block', el('code', null, c)))));
}

async function reloadSharedPanels() {
    const opts = { authModal, showToast };
    await Promise.all([
        reloadAcl ? reloadAcl() : mountAclPanel($('acl-mount'), opts).then((fn) => { reloadAcl = fn; }),
        reloadTopics ? reloadTopics() : mountTopicsPanel($('topics-mount'), opts).then((fn) => { reloadTopics = fn; }),
        reloadData ? reloadData() : mountDataBrowser($('data-mount'), opts).then((fn) => { reloadData = fn; }),
    ]);
    const [aclData, topicList] = await Promise.all([Dambo.acl.list().catch(() => ({ incoming: [] })), Dambo.topics.list('@self').catch(() => [])]);
    const pending = (aclData?.incoming || []).filter((r) => r.status === 'pending').length;
    $('tab-count-acl').textContent = String(pending); $('tab-count-acl').classList.toggle('hidden', pending === 0);
    $('tab-count-topics').textContent = String(Array.isArray(topicList) ? topicList.length : 0);
}

const refreshConfigAndData = () => safeRun('刷新插件配置失败', async () => {
    const [meta, plugins] = await Promise.all([Dambo.plugin.meta({ force: true }), Dambo.plugins.list().catch(() => [])]);
    installedPlugins = Array.isArray(plugins) ? plugins : []; currentMeta = meta;
    currentCfg = Object.fromEntries(Object.entries(meta?.config || {}).map(([k, v]) => [k, v.value]));
    const title = meta.name || meta.plugin_name;
    $('plugin-title').textContent = title; document.title = `${title} · 管理面板`; $('plugin-desc').textContent = meta.description || $('plugin-desc').textContent; $('obs-url-code').textContent = resolveObsUrl(meta);
    $('plugin-badges').replaceChildren(badge(`v${meta.version}`, 'accent'), badge(currentCfg.storage_mode === 'memory' ? '内存模式' : '持久化模式', 'ok'), meta.obs && (meta.obs.width || meta.obs.height) && badge(`画幅 ${meta.obs.width || '?'}×${meta.obs.height || '?'}`));
    $('plugin-tech-meta').textContent = `目录: ${meta.plugin_name} · 数据域: ${meta.namedomain} · 布局: ${currentCfg.layout || 'list'} · 主题: ${currentCfg.theme || 'glass-dark'}`;
    populatePluginDropdowns(); updateNewSourcePlaceholder();
    $('scores-mode-hint').textContent = currentCfg.storage_mode === 'memory' ? '当前存储模式：内存态（重启清零，实时同步挂件）' : '当前存储模式：持久化（重启保留，实时同步挂件）';
    await engine.ensureStoreModeSynced(); engine.syncSources();
    renderManageRankList(); renderDimensionConfigPanel(); renderSourcesPanel(); renderConfigPanel(meta);
});

createArmedConfirmButton($('new-session-btn'), { armedText: '再次点击确认归档本场', onConfirm: () => safeRun('归档本场失败', async () => { await engine.startNewSession(); renderManageRankList(); showToast('已归档当前场次并开启新场次'); }) });
$('clear-filtered-btn').addEventListener('click', (ev) => { if (filterCategory === 'all' && filterScene === 'all' && filterPeriod === 'all') { ev.stopImmediatePropagation(); showToast('请先选择分类、场景或时间周期，或使用“清空全部积分”', true); } });
createArmedConfirmButton($('clear-filtered-btn'), { armedText: '再次点击确认清空筛选', onConfirm: () => safeRun('按筛选清空失败', async () => { const r = await engine.clearByFilter({ category: filterCategory, scene: filterScene, period: filterPeriod, sceneAliases: getSceneAliasesByKey(filterScene) }); renderManageRankList(); showToast(`已清理 ${r.deletedScores + r.deletedEvents} 条（${filterCategory} · ${periodLabelOf(filterPeriod)}）`); }) });
createArmedConfirmButton($('reset-all-scores-btn'), { armedText: '再次点击确认清空', onConfirm: resetAllScores });

delegateActions($('dambo-manage-root'), {
    'main-tab': (b) => switchMainTab(b.dataset.mainTab), 'open-scenes': () => window.open('/admin/scene/', '_blank', 'noopener'), 'reload-all': () => initManagePage(),
    'copy-view': () => { const u = resolveObsUrl(currentMeta); copyToClipboard(u).then(() => showToast('已复制挂件链接')).catch(() => showToast(`挂件链接: ${u}`)); },
    'copy-contract': () => safeRun('复制 AI 联动契约失败', async () => { const md = String((await Dambo.plugin.contract())?.contract_markdown || ''); if (!md) return showToast('契约内容为空', true); await copyToClipboard(md); showToast('已复制 AI 联动契约'); }),
    'sim-push': () => safeRun('模拟推送失败', async () => {
        const names = ['测试玩家Alpha', '测试玩家Beta', '测试玩家Gamma'], i = Math.floor(Math.random() * 3), uid = 9001 + i, cat = getEffectiveManualCategory();
        await engine.recordManualDelta({ identity: { playerKey: `uid:${uid}`, uid, uname: names[i], face: '' }, delta: 10, category: cat, scene: filterScene !== 'all' ? filterScene : getActiveEditingSceneKey(), tag: '模拟测试' });
        renderManageRankList(); showToast(`已模拟为 ${names[i]} 在「${cat}」增加 10 分`);
    }),
    'filter-cat': (b) => { filterCategory = b.dataset.value || 'all'; renderManageRankList(); },
    'filter-scene': (b) => { filterScene = b.dataset.value || 'all'; renderManageRankList(); },
    'filter-period': (b) => { filterPeriod = b.dataset.value || 'all'; renderManageRankList(); },
    'save-dim-settings': saveDimensionSettings,
    'add-category': () => {
        const id = normalizeCategoryId($('new-cat-id').value, ''), name = $('new-cat-name').value.trim() || id, color = normalizeHexColorSafe($('new-cat-color').value, '#38bdf8');
        if (!id) return showToast('请输入有效的分类 ID', true);
        if (editingCategories.some((c) => c.id === id)) return showToast(`分类 ${id} 已存在`, true);
        editingCategories.push({ id, name, color, enabled: true }); $('new-cat-id').value = $('new-cat-name').value = '';
        renderCategoriesEditor(); showToast(`已添加分类「${name}」，请保存维度设置生效`);
    },
    'rank-delta': (b) => { const e = lastRankedList[Number(b.dataset.idx)]; if (e) adjustPlayerScore(e, Number(b.dataset.delta), false); },
    'rank-fill': (b) => {
        const e = lastRankedList[Number(b.dataset.idx)]; if (!e) return; const cat = getEffectiveManualCategory();
        $('m-uid').value = e.uid > 0 ? String(e.uid) : ''; $('m-uname').value = e.uname; $('m-category').value = cat; $('m-op').value = 'set';
        $('m-val').value = String(e.categoryTotals?.[cat] ?? e.score); $('m-tag').value = '手动'; $('m-face').value = e.face || '';
        $('m-val').focus(); $('m-val').select(); showToast('已填入表单，请修改目标分数后应用');
    },
    'rank-del': (b) => { const e = lastRankedList[Number(b.dataset.idx)]; if (e) deleteEntirePlayer(e); },
    'preset-game24-topic': () => upsertGame24Source('topic', 'round', 'game24_round', '24点', '已启用 24点 回合流 (game24 / round)'),
    'preset-game24-kv': async () => {
        await upsertGame24Source('memory_kv', 'scores', 'game24_memory_scores', '24点KV', '已添加 24点 内存榜数据源');
        try { const chk = await Dambo.acl.check('game24', 'memory:scores'); if (!chk || chk.effective_level === 'none') { await Dambo.acl.request('game24', { resource: 'memory:scores', level: 'read', reason: '通用积分榜读取 24点 内存榜单' }); showToast('已向 game24 发送 memory:scores 读取申请'); reloadSharedPanels(); } } catch (_) {}
    },
    'save-auto-topics': () => safeRun('保存自动发现失败', async () => { const names = $('src-auto-names-input').value.split(',').map((s) => s.trim()).filter(Boolean); await Dambo.config.set({ auto_discover_topics: $('src-auto-discover-cb').checked, auto_topic_names: names.length ? names : ['scoreboard'] }); showToast('已保存自动发现设置'); await refreshConfigAndData(); }),
    'save-all-cfg': () => safeRun('批量保存失败', async () => {
        const patch = {};
        for (const it of dirtyConfigReaders) { try { const v = it.ctrl.get(); if (JSON.stringify(v) !== it.initial) patch[it.key] = v; } catch (_) { return showToast(`参数 ${it.key} 格式无效`, true); } }
        const ks = Object.keys(patch); if (!ks.length) return showToast('没有待保存的修改');
        await Dambo.config.set(patch); showToast(`已批量保存 ${ks.length} 项配置`); await refreshConfigAndData();
    }),
    'reset-all-cfg': () => safeRun('恢复默认失败', async () => { await Dambo.config.reset(); showToast('已恢复全部默认配置'); await refreshConfigAndData(); }),
    'quick-grant-write': () => safeRun('授权失败', async () => {
        const target = $('grant-plugin-select').value, resource = $('grant-resource-select').value; if (!target) return showToast('请先选择要授权的插件', true);
        await Dambo.acl.set(target, { resource, level: 'write', note: '积分榜快捷授予写入权限' }); showToast(`已授予 ${target} 写入 ${resource} 权限`); await reloadSharedPanels();
    }),
});

$('scene-select')?.addEventListener('change', (e) => { const ref = e.target.value.trim(); if (!ref) return; const u = new URL(window.location.href); u.searchParams.set('scene', ref); window.location.assign(u.toString()); });
$('new-src-plugin').addEventListener('change', updateNewSourcePlaceholder);
$('new-src-mode').addEventListener('change', updateNewSourcePlaceholder);
$('manual-score-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const uname = $('m-uname').value.trim(), val = Number($('m-val').value); if (!uname || !Number.isFinite(val)) return showToast('请填写有效昵称和分值', true);
    const id = parseCanonicalIdentity({ uid: $('m-uid').value.trim() ? Math.max(0, Math.floor(Number($('m-uid').value))) : 0, uname, face: $('m-face').value.trim() }, '');
    const existing = lastRankedList.find((r) => r.playerKey === id.playerKey) || { playerKey: id.playerKey, uid: id.uid, uname: id.uname, face: id.face, categoryTotals: Object.create(null), directKeys: [] };
    if (id.face) existing.face = id.face;
    await adjustPlayerScore(existing, val, $('m-op').value === 'set', normalizeCategoryId($('m-category').value || getEffectiveManualCategory(), 'manual'), $('m-tag').value.trim() || '手动');
    $('m-uname').value = $('m-uid').value = $('m-face').value = '';
});
$('add-source-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const plugin = $('new-src-plugin').value.trim(), mode = $('new-src-mode').value, target = $('new-src-target').value.trim(), weight = Number($('new-src-weight').value);
    if (!plugin || !target) return showToast('请选择目标插件并填写 Topic 或命名空间', true);
    if (!Number.isFinite(weight) || weight < -1000 || weight > 10000) return showToast('权重必须在 -1000 ~ 10000 之间', true);
    const cleanId = `${plugin}_${mode}_${target}`.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 48), cur = Array.isArray(currentCfg.sources) ? currentCfg.sources.slice() : [];
    const id = cur.some((x) => x?.id === cleanId) ? `${cleanId.slice(0, 38)}_${Dambo.utils.fnv1aHex(String(Date.now())).slice(0, 6)}` : cleanId;
    const rawCat = $('new-src-category').value.trim();
    cur.push({ id, enabled: true, plugin, mode, target, weight, label: $('new-src-label').value.trim(), category: rawCat ? normalizeCategoryId(rawCat, 'default') : '', score_field: $('new-src-score-field').value.trim() || 'score', name_field: $('new-src-name-field').value.trim() || 'uname' });
    await saveUpdatedSources(cur, '已添加数据源规则'); $('new-src-label').value = $('new-src-category').value = '';
});

async function initManagePage() {
    renderProtocolExamples(); await loadSceneSelector();
    if (!offCfgWatch) offCfgWatch = Dambo.config.watch(refreshConfigAndData);
    if (!offAclWatch) offAclWatch = Dambo.acl.onChange(() => { reloadSharedPanels(); refreshConfigAndData(); });
    await refreshConfigAndData(); await reloadSharedPanels();
}
(async () => {
    const qTab = urlParams.get('tab') || (window.location.hash.startsWith('#') ? new URLSearchParams(window.location.hash.slice(1)).get('tab') : null);
    if (qTab) switchMainTab(qTab);
    if (window.location.hash) {
        const p = new URLSearchParams(window.location.hash.slice(1)), tok = p.get('t');
        if (tok) {
            p.delete('t'); try { window.history.replaceState(null, '', window.location.pathname + window.location.search + (p.toString() ? `#${p}` : '')); } catch (_) {}
            try { await Dambo.plugin.unlockManage(tok); showToast('已通过二维码口令自动解锁'); } catch (e) { authModal.open(e?.message || '二维码口令无效'); return; }
        }
    }
    await initManagePage();
})();
