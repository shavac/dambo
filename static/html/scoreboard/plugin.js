import {
    DEFAULT_CATEGORIES, buildEnabledDimensions, computeSceneContrastVars, createScoreboardEngine,
    formatScoreValue, normalizeCategoryId, normalizeHexColorSafe, normalizeSceneKey, resolveCategoriesCatalog, roundClean,
} from './shared.js';

const U = Dambo.utils, { el, clamp } = U, $ = (id) => document.getElementById(id);
const THEMES = ['glass-dark', 'cyber-neon', 'warm-gold', 'minimal-light', 'transparent-hud'];
const LAYOUTS = ['list', 'podium', 'compact', 'ticker'];
const FALLBACK_CONFIG = {
    title: '实时积分榜', subtitle: '多插件联动排名', empty_text: '等待积分推送…', score_prefix: '', score_unit: '分', score_decimals: 0,
    theme: 'glass-dark', layout: 'list', accent_color: '#38bdf8', gold_color: '#f59e0b', text_color: '#f8fafc',
    bg_opacity: 0.86, font_scale: 1, border_radius: 16, row_gap: 8, max_width: 0, show_header: true, show_footer: true,
    show_medals: true, show_avatar: true, show_progress_bar: true, show_delta: true, show_source_tag: true, show_empty_state: true,
    show_dimension_badge: true, use_scene_color: true, delta_ttl_ms: 2800, top_n: 8, sort_order: 'desc', tie_breaker: 'recent',
    rank_mode: 'sequential', min_score: 0, hide_zero_scores: true, auto_paginate: false, page_interval_sec: 8, storage_mode: 'persist',
    auto_discover_topics: true, auto_topic_names: ['scoreboard', 'score', 'scores'], categories: DEFAULT_CATEGORIES,
    sources: [{ id: 'game24_round', enabled: true, plugin: 'game24', mode: 'topic', target: 'round', weight: 10, label: '24点', category: 'game-24', score_field: 'score', name_field: 'uname' }],
    show_total_board: true, visible_periods: ['all', 'session', 'day', 'week'], default_category: 'all', default_period: 'all',
    default_scene_scope: 'all', auto_rotate_dimensions: false, rotate_interval_sec: 10, publish_leaderboard_topic: false,
};

const dom = Object.fromEntries(['app-shell', 'board', 'board-header', 'board-title', 'board-subtitle', 'dim-pill', 'page-pill', 'source-pill', 'podium-stage', 'rank-list', 'empty-state', 'empty-text', 'rotation-dots', 'board-footer', 'footer-stats', 'footer-store'].map((id) => [id.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), $(id)]));
if (U.getQueryBool('safe_top', true) === false) dom.appShell.classList.add('no-safe-top');

let cfg = { ...FALLBACK_CONFIG }, installedPlugins = [], currentSceneObj = null, hasHydrated = false;
const prevDisplayScores = new Map(), activeDeltas = new Map(), timers = U.createTimerBag();
let currentPage = 0, totalPages = 1, pageTimerId = null, enabledDimensions = [], currentDimIndex = 0, rotateTimerId = null, lastDimKey = '', publishDebounceId = null, lastPublishedSig = '';

const getActiveSceneKey = () => currentSceneObj ? normalizeSceneKey(currentSceneObj.slug || currentSceneObj.url_key || (currentSceneObj.id > 0 ? String(currentSceneObj.id) : '')) : '';
const engine = createScoreboardEngine({ getConfig: () => cfg, getInstalledPlugins: () => installedPlugins, getActiveSceneRef: getActiveSceneKey, onUpdate: () => renderLeaderboard(), eventWriteDelayMin: 25, eventWriteDelaySpan: 65, cleanStaleBaselines: true });

function applyQueryOverrides(raw) {
    const n = { ...FALLBACK_CONFIG, ...(raw || {}) }, q = (k) => U.getQueryParam(k);
    [['title'], ['subtitle']].forEach(([k]) => { if (q(k) !== null) n[k] = q(k); });
    [['theme', THEMES], ['layout', LAYOUTS], ['storage_mode', ['persist', 'memory']], ['sort_order', ['desc', 'asc']]].forEach(([k, l]) => { if (q(k) && l.includes(q(k))) n[k] = q(k); });
    [['top_n', 1, 50], ['bg_opacity', 0, 1], ['font_scale', 0.7, 1.6]].forEach(([k, lo, hi]) => { if (q(k) !== null) n[k] = clamp(q(k), lo, hi, n[k]); });
    [['show_header', 'show_header'], ['show_footer', 'show_footer'], ['show_avatar', 'show_avatar'], ['show_empty', 'show_empty_state'], ['rotate', 'auto_rotate_dimensions']].forEach(([qk, ck]) => { if (q(qk) !== null) n[ck] = U.getQueryBool(qk, n[ck]); });
    if (q('accent') && normalizeHexColorSafe(q('accent'), '')) n.accent_color = q('accent');
    if (q('category')?.trim()) n.default_category = q('category').trim();
    if (q('period')?.trim()) n.default_period = q('period').trim();
    for (const k of ['auto_topic_names', 'sources', 'categories', 'visible_periods']) if (!Array.isArray(n[k])) n[k] = FALLBACK_CONFIG[k].slice();
    return n;
}

async function refreshSceneContext() {
    if (!Dambo.scene?.list) return;
    try {
        const payload = await Dambo.scene.list(), list = (Array.isArray(payload?.scenes) ? payload.scenes : []).filter((s) => s && Number(s.id) > 0);
        const ref = (String(Dambo.scene.key || '').trim() || (Dambo.scene.id > 0 ? String(Dambo.scene.id) : '')).toLowerCase(), activeId = Number(payload?.active_scene || 0);
        currentSceneObj = ref ? (/^\d+$/.test(ref) ? list.find((s) => Number(s.id) === Number(ref)) : list.find((s) => [s.slug, s.url_key].some((k) => String(k || '').trim().toLowerCase() === ref))) || null
            : (activeId > 0 ? list.find((s) => Number(s.id) === activeId) || null : null);
    } catch (_) { currentSceneObj = null; }
    applySceneThemeSignature();
}

function applySceneThemeSignature() {
    const v = cfg.use_scene_color && currentSceneObj?.color ? computeSceneContrastVars(currentSceneObj.color) : null;
    dom.board.classList.toggle('has-scene-theme', Boolean(v)); dom.dimPill.classList.toggle('scene-themed', Boolean(v));
    for (const [p, val] of [['--scene-bg', v?.bg], ['--scene-fg', v?.fg], ['--scene-fg-muted', v?.fgMuted], ['--scene-border', v?.border], ['--scene-control-bg', v?.controlBg]]) {
        if (val) dom.board.style.setProperty(p, val); else dom.board.style.removeProperty(p);
    }
}

function applyVisualStyles() {
    dom.board.className = `board theme-${THEMES.includes(cfg.theme) ? cfg.theme : 'glass-dark'} layout-${LAYOUTS.includes(cfg.layout) ? cfg.layout : 'list'}`;
    applySceneThemeSignature();
    const sv = (k, v) => dom.board.style.setProperty(k, String(v));
    for (const [name, raw, fb] of [['accent', cfg.accent_color, '#38bdf8'], ['gold', cfg.gold_color, '#f59e0b'], ['text', cfg.text_color, '#f8fafc']]) {
        const c = U.computeContrastVars(normalizeHexColorSafe(raw, fb)); sv(`--sb-${name}`, c.hex); sv(`--sb-${name}-rgb`, c.rgb);
    }
    sv('--sb-bg-opacity', clamp(cfg.bg_opacity, 0, 1, 0.86)); sv('--sb-font-scale', clamp(cfg.font_scale, 0.7, 1.6, 1));
    sv('--sb-radius', `${clamp(cfg.border_radius, 0, 28, 16)}px`); sv('--sb-gap', `${clamp(cfg.row_gap, 2, 20, 8)}px`);
    const maxW = clamp(cfg.max_width, 0, 1920, 0); dom.board.style.maxWidth = maxW > 0 ? `${maxW}px` : '';
    dom.boardTitle.textContent = cfg.title || ''; dom.boardSubtitle.textContent = cfg.subtitle || '';
    dom.boardSubtitle.classList.toggle('hidden', !String(cfg.subtitle || '').trim());
    dom.boardHeader.classList.toggle('hidden', !cfg.show_header); dom.boardFooter.classList.toggle('hidden', !cfg.show_footer);
    dom.emptyText.textContent = cfg.empty_text || '等待积分推送…';
    dom.footerStore.textContent = cfg.storage_mode === 'memory' ? '内存态 (重启清零)' : '持久化 (重启保留)';
}

function updateDeltaAnimations(ranked, dimKey) {
    const now = Date.now(), ttlMs = clamp(cfg.delta_ttl_ms, 800, 10000, 2800);
    if (hasHydrated && dimKey === lastDimKey) {
        let any = false;
        for (const r of ranked) { const d = roundClean(r.score - (prevDisplayScores.get(r.playerKey) || 0)); if (d !== 0) { activeDeltas.set(r.playerKey, { diff: d, expiresAt: now + ttlMs }); any = true; } }
        if (any) timers.set(() => { const t = Date.now(); let p = false; activeDeltas.forEach((v, k) => { if (v.expiresAt <= t) { activeDeltas.delete(k); p = true; } }); if (p) renderLeaderboard(); }, ttlMs + 40);
    } else if (dimKey !== lastDimKey) activeDeltas.clear();
    lastDimKey = dimKey; prevDisplayScores.clear(); ranked.forEach((r) => prevDisplayScores.set(r.playerKey, r.score));
}

const fmtDelta = (d) => { const dec = Math.round(clamp(cfg.score_decimals, 0, 4, 0)), f = Math.abs(d).toFixed(dec); return (d > 0 ? '+' : '-') + (dec === 0 ? f : f.replace(/\.?0+$/, '')); };
const rankBadge = (r) => (cfg.show_medals && r >= 1 && r <= 3 ? el('span', `rank-badge-medal medal-${r}`, ['👑 1', '🥈 2', '🥉 3'][r - 1]) : el('span', null, `#${r}`));
const mkAvatar = (e, cls) => Object.assign(U.createAvatar(e.face, cls), { alt: e.uname });

function buildRowTags(entry, activeDim, catCatalog) {
    if (!cfg.show_source_tag) return [];
    if (activeDim.category === 'all' && entry.categoryTotals) {
        const list = Object.entries(entry.categoryTotals).filter(([, v]) => Number(v) !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
        if (list.length) return list.map(([cid]) => { const m = catCatalog.byId.get(normalizeCategoryId(cid)); return el('span', 'row-tag', m?.color ? el('span', { className: 'row-tag-dot', style: { backgroundColor: m.color } }) : null, m?.name || cid); });
    }
    return Array.from(entry.tags || []).filter(Boolean).slice(0, 3).map((t) => el('span', { className: 'row-tag', text: t }));
}

function scheduleLeaderboardBroadcast(ranked, activeDim) {
    if (!cfg.publish_leaderboard_topic) return;
    const top20 = ranked.slice(0, 20);
    const payload = {
        event: 'snapshot', title: cfg.title, storage_mode: cfg.storage_mode, category: activeDim.category, period: activeDim.period, scene: getActiveSceneKey() || 'all',
        total_players: ranked.length, total: ranked.length,
        entries: top20.map((r) => ({ rank: r.rank, uid: r.uid, uname: r.uname, score: r.score, categories: r.categoryTotals || {}, tags: Array.from(r.tags || []) })),
        top: top20.map((r) => ({ rank: r.rank, uid: r.uid, uname: r.uname, score: r.score, tags: Array.from(r.tags || []) })),
    };
    const sig = JSON.stringify(payload); if (sig === lastPublishedSig) return;
    clearTimeout(publishDebounceId);
    publishDebounceId = setTimeout(() => { publishDebounceId = null; lastPublishedSig = sig; Dambo.topics.publish('leaderboard', payload, { public: true, description: '通用积分榜实时排名快照' }).catch(() => {}); }, 350);
}

function syncTimers() {
    clearInterval(pageTimerId); pageTimerId = null;
    if (cfg.auto_paginate && totalPages > 1) pageTimerId = setInterval(() => { if (totalPages > 1) { currentPage = (currentPage + 1) % totalPages; renderLeaderboard(); } }, clamp(cfg.page_interval_sec, 3, 60, 8) * 1000);
    else currentPage = 0;
    clearInterval(rotateTimerId); rotateTimerId = null;
    if (cfg.auto_rotate_dimensions && enabledDimensions.length > 1) {
        rotateTimerId = setInterval(() => {
            if (enabledDimensions.length <= 1) return;
            currentDimIndex = (currentDimIndex + 1) % enabledDimensions.length; currentPage = 0;
            dom.rankList.classList.add('is-switching');
            setTimeout(() => { renderLeaderboard(); dom.rankList.classList.remove('is-switching'); }, 120);
        }, Math.round(clamp(cfg.rotate_interval_sec, 3, 120, 10) * 1000));
    } else currentDimIndex = 0;
}

function renderLeaderboard() {
    const probe = engine.queryLeaderboard({ applyFilters: false }), nextDims = buildEnabledDimensions(cfg, probe.discoveredCategories);
    const dimsChanged = JSON.stringify(nextDims.map((d) => d.key)) !== JSON.stringify(enabledDimensions.map((d) => d.key));
    enabledDimensions = nextDims; if (currentDimIndex >= enabledDimensions.length) currentDimIndex = 0;
    if (dimsChanged) syncTimers();

    const activeDim = enabledDimensions[currentDimIndex] || { key: 'all::all', category: 'all', period: 'all', categoryLabel: '总分榜', periodLabel: '总榜' };
    const scopeScene = cfg.default_scene_scope === 'current' && currentSceneObj ? getActiveSceneKey() : 'all';
    const sceneAliases = scopeScene !== 'all' ? Array.from(new Set([currentSceneObj.slug, currentSceneObj.url_key, Number(currentSceneObj.id) > 0 ? String(currentSceneObj.id) : ''].map(normalizeSceneKey).filter(Boolean))) : [];
    const { ranked, activeSourceCount } = engine.queryLeaderboard({ category: activeDim.category, scene: scopeScene, sceneAliases, period: activeDim.period, applyFilters: true });
    const catCatalog = resolveCategoriesCatalog(cfg, probe.discoveredCategories);

    updateDeltaAnimations(ranked, activeDim.key);
    dom.sourcePill.textContent = `${activeSourceCount} 源`; dom.footerStats.textContent = `共 ${ranked.length} 位上榜`;
    const showDim = cfg.show_dimension_badge !== false; dom.dimPill.classList.toggle('hidden', !showDim);
    if (showDim) dom.dimPill.textContent = `${activeDim.categoryLabel} · ${activeDim.periodLabel}${scopeScene !== 'all' && currentSceneObj?.name ? ` · ${currentSceneObj.name}` : ''}`;
    const showDots = cfg.auto_rotate_dimensions && enabledDimensions.length > 1; dom.rotationDots.classList.toggle('hidden', !showDots);
    dom.rotationDots.replaceChildren(...(showDots ? enabledDimensions.map((d, i) => el('span', { className: `rotation-dot${i === currentDimIndex ? ' active' : ''}`, title: `${d.categoryLabel} · ${d.periodLabel}` })) : []));

    if (!ranked.length) {
        totalPages = 1; currentPage = 0; dom.pagePill.classList.add('hidden');
        dom.podiumStage.replaceChildren(); dom.podiumStage.classList.add('hidden'); dom.rankList.replaceChildren(); dom.rankList.classList.add('hidden');
        dom.board.classList.toggle('is-auto-hidden', !cfg.show_empty_state); dom.emptyState.classList.toggle('hidden', !cfg.show_empty_state);
        return scheduleLeaderboardBroadcast(ranked, activeDim);
    }

    dom.board.classList.remove('is-auto-hidden'); dom.emptyState.classList.add('hidden');
    const perPage = Math.round(clamp(cfg.top_n, 1, 50, 8)), nextPages = cfg.auto_paginate ? Math.max(1, Math.ceil(ranked.length / perPage)) : 1;
    if (nextPages !== totalPages) { totalPages = nextPages; syncTimers(); }
    if (currentPage >= totalPages) currentPage = 0;
    dom.pagePill.classList.toggle('hidden', totalPages <= 1); if (totalPages > 1) dom.pagePill.textContent = `${currentPage + 1}/${totalPages}`;

    const visible = ranked.slice(currentPage * perPage, (currentPage + 1) * perPage), maxAbs = ranked.reduce((m, r) => Math.max(m, Math.abs(r.score)), 0);
    let listSlice = visible;
    if (cfg.layout === 'podium' && currentPage === 0) {
        const top3 = visible.slice(0, 3), order = top3.length >= 3 ? [top3[1], top3[0], top3[2]] : top3;
        dom.podiumStage.classList.toggle('hidden', !top3.length);
        dom.podiumStage.replaceChildren(...order.map((e) => el('div', `podium-card rank-${Math.min(3, e.rank)}`, el('div', 'podium-rank', rankBadge(e.rank)), cfg.show_avatar && mkAvatar(e, 'podium-avatar'), el('div', { className: 'podium-name', text: e.uname }), el('div', { className: 'podium-score', text: formatScoreValue(e.score, cfg) }))));
        listSlice = visible.slice(3);
    } else { dom.podiumStage.replaceChildren(); dom.podiumStage.classList.add('hidden'); }

    dom.rankList.replaceChildren(...listSlice.map((e) => {
        const pct = maxAbs > 0 && e.score > 0 ? Math.min(100, (e.score / maxAbs) * 100) : 0;
        const di = activeDeltas.get(e.playerKey), hd = Boolean(di && di.expiresAt > Date.now()), tags = buildRowTags(e, activeDim, catCatalog);
        return el('li', `rank-row${e.rank <= 3 ? ` rank-${e.rank}` : ''}${hd ? ' is-bumped' : ''}`,
            cfg.show_progress_bar && pct > 0 && el('div', { className: 'row-progress', style: { width: `${pct.toFixed(1)}%` } }),
            el('span', 'row-rank', rankBadge(e.rank)), cfg.show_avatar && mkAvatar(e, 'row-avatar'),
            el('div', 'row-info', el('div', 'row-name-line', el('span', { className: 'row-name', text: e.uname })), tags.length > 0 && el('div', 'row-tags', ...tags)),
            el('div', 'row-score-wrap', cfg.show_delta && hd && el('span', { className: `delta-badge ${di.diff > 0 ? 'up' : 'down'}`, text: fmtDelta(di.diff) }), el('span', { className: 'row-score', text: formatScoreValue(e.score, cfg) })),
        );
    }));
    dom.rankList.classList.toggle('hidden', !listSlice.length);
    scheduleLeaderboardBroadcast(ranked, activeDim);
}

const syncSourcesAndPlugins = async () => { installedPlugins = await Dambo.plugins.list().catch(() => []); engine.syncSources(); renderLeaderboard(); };
async function loadConfigAndApply() {
    cfg = applyQueryOverrides(await Dambo.config.get().catch(() => FALLBACK_CONFIG));
    await refreshSceneContext(); applyVisualStyles();
    await engine.ensureStoreModeSynced(() => { hasHydrated = false; renderLeaderboard(); hasHydrated = true; });
    currentDimIndex = 0; syncTimers(); await syncSourcesAndPlugins();
}
Dambo.config.watch(loadConfigAndApply);
Dambo.acl.onChange(() => engine.refreshExternalKvAfterAclChange());
setInterval(() => refreshSceneContext().then(() => (cfg.auto_discover_topics ? syncSourcesAndPlugins() : renderLeaderboard())), 15000);
loadConfigAndApply();
