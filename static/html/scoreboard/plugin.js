import { createScoreboardEngine, formatScoreValue, roundClean } from './shared.js';

const U = Dambo.utils;
const { el, clamp } = U;
const $ = (id) => document.getElementById(id);

const PLUGIN_REFRESH_MS = 15000;
const LEADERBOARD_PUBLISH_DEBOUNCE_MS = 350;
const VALID_THEMES = ['glass-dark', 'cyber-neon', 'warm-gold', 'minimal-light', 'transparent-hud'];
const VALID_LAYOUTS = ['list', 'podium', 'compact', 'ticker'];

const FALLBACK_CONFIG = {
    title: '实时积分榜', subtitle: '多插件联动排名', empty_text: '等待积分推送…',
    score_prefix: '', score_unit: '分', score_decimals: 0,
    theme: 'glass-dark', layout: 'list',
    accent_color: '#38bdf8', gold_color: '#f59e0b', text_color: '#f8fafc',
    bg_opacity: 0.86, font_scale: 1, border_radius: 16, row_gap: 8, max_width: 0,
    show_header: true, show_footer: true, show_medals: true, show_avatar: true,
    show_progress_bar: true, show_delta: true, show_source_tag: true, show_empty_state: true,
    delta_ttl_ms: 2800, top_n: 8, sort_order: 'desc', tie_breaker: 'recent', rank_mode: 'sequential',
    min_score: 0, hide_zero_scores: true, auto_paginate: false, page_interval_sec: 8,
    storage_mode: 'persist', auto_discover_topics: true, auto_topic_names: ['scoreboard', 'score', 'scores'],
    sources: [{ id: 'game24_round', enabled: true, plugin: 'game24', mode: 'topic', target: 'round', weight: 10, label: '24点', score_field: 'score', name_field: 'uname' }],
    publish_leaderboard_topic: false,
};

const dom = {
    shell: $('app-shell'), board: $('board'), header: $('board-header'), title: $('board-title'),
    subtitle: $('board-subtitle'), pagePill: $('page-pill'), sourcePill: $('source-pill'),
    podium: $('podium-stage'), rankList: $('rank-list'), emptyState: $('empty-state'),
    emptyText: $('empty-text'), footer: $('board-footer'), footerStats: $('footer-stats'), footerStore: $('footer-store'),
};

if (U.getQueryBool('safe_top', true) === false) dom.shell.classList.add('no-safe-top');

let cfg = { ...FALLBACK_CONFIG };
let installedPlugins = [];
let hasHydrated = false;
const prevDisplayScores = new Map();
const activeDeltas = new Map();
const timers = U.createTimerBag();
let currentPage = 0, totalPages = 1, pageTimerId = null, publishDebounceId = null, lastPublishedSig = '';

const engine = createScoreboardEngine({
    getConfig: () => cfg,
    getInstalledPlugins: () => installedPlugins,
    onUpdate: () => renderLeaderboard(),
    eventWriteDelayMin: 25,
    eventWriteDelaySpan: 65,
    cleanStaleBaselines: true,
});

function parseHexRgb(hex, fallbackHex) {
    const parse = (v) => {
        if (typeof v !== 'string') return null;
        const s = v.trim();
        if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s)) return null;
        const full = U.normalizeHexColor(s, '#000000');
        return { hex: s, rgb: `${parseInt(full.slice(1, 3), 16)}, ${parseInt(full.slice(3, 5), 16)}, ${parseInt(full.slice(5, 7), 16)}` };
    };
    return parse(hex) || parse(fallbackHex);
}

function formatDeltaBadge(diff) {
    const decimals = Math.round(clamp(cfg.score_decimals, 0, 4, 0));
    const fixed = Math.abs(diff).toFixed(decimals);
    const body = decimals === 0 ? fixed : fixed.replace(/\.?0+$/, '');
    return (diff > 0 ? '+' : '-') + body;
}

function applyQueryOverrides(raw) {
    const next = { ...FALLBACK_CONFIG, ...(raw || {}) };
    const q = (k) => U.getQueryParam(k);
    if (q('title') !== null) next.title = q('title');
    if (q('subtitle') !== null) next.subtitle = q('subtitle');
    if (q('theme') && VALID_THEMES.includes(q('theme'))) next.theme = q('theme');
    if (q('layout') && VALID_LAYOUTS.includes(q('layout'))) next.layout = q('layout');
    if (q('accent') && parseHexRgb(q('accent'), null)) next.accent_color = q('accent');
    if (q('top_n') !== null) next.top_n = clamp(q('top_n'), 1, 50, next.top_n);
    if (q('bg_opacity') !== null) next.bg_opacity = clamp(q('bg_opacity'), 0, 1, next.bg_opacity);
    if (q('font_scale') !== null) next.font_scale = clamp(q('font_scale'), 0.7, 1.6, next.font_scale);
    if (q('storage_mode') === 'persist' || q('storage_mode') === 'memory') next.storage_mode = q('storage_mode');
    if (q('sort_order') === 'desc' || q('sort_order') === 'asc') next.sort_order = q('sort_order');
    if (q('show_header') !== null) next.show_header = U.getQueryBool('show_header', next.show_header);
    if (q('show_footer') !== null) next.show_footer = U.getQueryBool('show_footer', next.show_footer);
    if (q('show_avatar') !== null) next.show_avatar = U.getQueryBool('show_avatar', next.show_avatar);
    if (q('show_empty') !== null) next.show_empty_state = U.getQueryBool('show_empty', next.show_empty_state);
    if (!Array.isArray(next.auto_topic_names)) next.auto_topic_names = FALLBACK_CONFIG.auto_topic_names.slice();
    if (!Array.isArray(next.sources)) next.sources = FALLBACK_CONFIG.sources.slice();
    return next;
}

function applyVisualStyles() {
    const theme = VALID_THEMES.includes(cfg.theme) ? cfg.theme : 'glass-dark';
    const layout = VALID_LAYOUTS.includes(cfg.layout) ? cfg.layout : 'list';
    dom.board.className = `board theme-${theme} layout-${layout}`;

    const accent = parseHexRgb(cfg.accent_color, '#38bdf8');
    const gold = parseHexRgb(cfg.gold_color, '#f59e0b');
    const textC = parseHexRgb(cfg.text_color, '#f8fafc');
    const setVar = (k, v) => dom.board.style.setProperty(k, String(v));
    setVar('--sb-accent', accent.hex); setVar('--sb-accent-rgb', accent.rgb);
    setVar('--sb-gold', gold.hex); setVar('--sb-gold-rgb', gold.rgb);
    setVar('--sb-text', textC.hex); setVar('--sb-text-rgb', textC.rgb);
    setVar('--sb-bg-opacity', clamp(cfg.bg_opacity, 0, 1, 0.86));
    setVar('--sb-font-scale', clamp(cfg.font_scale, 0.7, 1.6, 1));
    setVar('--sb-radius', `${clamp(cfg.border_radius, 0, 28, 16)}px`);
    setVar('--sb-gap', `${clamp(cfg.row_gap, 2, 20, 8)}px`);

    const maxW = clamp(cfg.max_width, 0, 1920, 0);
    dom.board.style.maxWidth = maxW > 0 ? `${maxW}px` : '';
    dom.title.textContent = cfg.title || '';
    dom.subtitle.textContent = cfg.subtitle || '';
    dom.subtitle.classList.toggle('hidden', !String(cfg.subtitle || '').trim());
    dom.header.classList.toggle('hidden', !cfg.show_header);
    dom.footer.classList.toggle('hidden', !cfg.show_footer);
    dom.emptyText.textContent = cfg.empty_text || '等待积分推送…';
    dom.footerStore.textContent = cfg.storage_mode === 'memory' ? '内存态 (重启清零)' : '持久化 (重启保留)';
}

function updateDeltaAnimations(ranked) {
    const now = Date.now();
    const ttlMs = clamp(cfg.delta_ttl_ms, 800, 10000, 2800);
    if (hasHydrated) {
        let needCleanup = false;
        for (const row of ranked) {
            const diff = roundClean(row.score - (prevDisplayScores.has(row.playerKey) ? prevDisplayScores.get(row.playerKey) : 0));
            if (diff !== 0) { activeDeltas.set(row.playerKey, { diff, expiresAt: now + ttlMs }); needCleanup = true; }
        }
        if (needCleanup) {
            timers.set(() => {
                const t = Date.now();
                let pruned = false;
                activeDeltas.forEach((v, k) => { if (v.expiresAt <= t) { activeDeltas.delete(k); pruned = true; } });
                if (pruned) renderLeaderboard();
            }, ttlMs + 40);
        }
    }
    prevDisplayScores.clear();
    for (const r of ranked) prevDisplayScores.set(r.playerKey, r.score);
}

const formatRankLabel = (rank) => (cfg.show_medals && rank >= 1 && rank <= 3 ? ['🥇', '🥈', '🥉'][rank - 1] : `#${rank}`);

function makeAvatar(entry, cls) {
    const img = U.createAvatar(entry.face, cls);
    img.alt = entry.uname;
    return img;
}

function renderPodium(topThree) {
    if (topThree.length === 0) { dom.podium.replaceChildren(); dom.podium.classList.add('hidden'); return; }
    dom.podium.classList.remove('hidden');
    const order = topThree.length >= 3 ? [topThree[1], topThree[0], topThree[2]] : topThree;
    dom.podium.replaceChildren(...order.map((entry) => el(
        'div',
        `podium-card rank-${Math.min(3, entry.rank)}`,
        el('div', { className: 'podium-rank', text: formatRankLabel(entry.rank) }),
        cfg.show_avatar && makeAvatar(entry, 'podium-avatar'),
        el('div', { className: 'podium-name', text: entry.uname }),
        el('div', { className: 'podium-score', text: formatScoreValue(entry.score, cfg) })
    )));
}

function createRankRow(entry, progressPct) {
    const deltaInfo = activeDeltas.get(entry.playerKey);
    const hasActiveDelta = Boolean(deltaInfo && deltaInfo.expiresAt > Date.now());
    const tags = cfg.show_source_tag && entry.tags ? Array.from(entry.tags).filter(Boolean).slice(0, 3) : [];

    return el(
        'li',
        `rank-row${entry.rank <= 3 ? ` rank-${entry.rank}` : ''}${hasActiveDelta ? ' is-bumped' : ''}`,
        cfg.show_progress_bar && progressPct > 0 && el('div', { className: 'row-progress', style: { width: `${progressPct.toFixed(1)}%` } }),
        el('span', { className: 'row-rank', text: formatRankLabel(entry.rank) }),
        cfg.show_avatar && makeAvatar(entry, 'row-avatar'),
        el('div', 'row-info',
            el('div', 'row-name-line', el('span', { className: 'row-name', text: entry.uname })),
            tags.length > 0 && el('div', 'row-tags', tags.map((t) => el('span', { className: 'row-tag', text: t })))
        ),
        el('div', 'row-score-wrap',
            cfg.show_delta && hasActiveDelta && el('span', { className: `delta-badge ${deltaInfo.diff > 0 ? 'up' : 'down'}`, text: formatDeltaBadge(deltaInfo.diff) }),
            el('span', { className: 'row-score', text: formatScoreValue(entry.score, cfg) })
        )
    );
}

function scheduleLeaderboardBroadcast(ranked) {
    if (!cfg.publish_leaderboard_topic) return;
    const payload = {
        title: cfg.title, storage_mode: cfg.storage_mode, total: ranked.length,
        top: ranked.slice(0, 20).map((r) => ({ rank: r.rank, uid: r.uid, uname: r.uname, score: r.score, tags: Array.from(r.tags || []) })),
    };
    const sig = JSON.stringify(payload);
    if (sig === lastPublishedSig) return;
    if (publishDebounceId !== null) clearTimeout(publishDebounceId);
    publishDebounceId = setTimeout(() => {
        publishDebounceId = null;
        lastPublishedSig = sig;
        Dambo.topics.publish('leaderboard', payload, { public: true, description: '通用积分榜实时排名快照' }).catch(() => {});
    }, LEADERBOARD_PUBLISH_DEBOUNCE_MS);
}

function syncPaginationTimer() {
    if (pageTimerId !== null) { clearInterval(pageTimerId); pageTimerId = null; }
    if (!cfg.auto_paginate || totalPages <= 1) { currentPage = 0; return; }
    pageTimerId = setInterval(() => {
        if (totalPages > 1) { currentPage = (currentPage + 1) % totalPages; renderLeaderboard(); }
    }, clamp(cfg.page_interval_sec, 3, 60, 8) * 1000);
}

function renderLeaderboard() {
    const { ranked, activeSourceCount } = engine.aggregatePlayers({ applyFilters: true });
    updateDeltaAnimations(ranked);
    dom.sourcePill.textContent = `${activeSourceCount} 源`;
    dom.footerStats.textContent = `共 ${ranked.length} 位上榜`;

    if (ranked.length === 0) {
        totalPages = 1; currentPage = 0;
        dom.pagePill.classList.add('hidden');
        dom.podium.replaceChildren(); dom.podium.classList.add('hidden');
        dom.rankList.replaceChildren(); dom.rankList.classList.add('hidden');
        dom.board.classList.toggle('is-auto-hidden', !cfg.show_empty_state);
        dom.emptyState.classList.toggle('hidden', !cfg.show_empty_state);
        scheduleLeaderboardBroadcast(ranked);
        return;
    }

    dom.board.classList.remove('is-auto-hidden');
    dom.emptyState.classList.add('hidden');
    dom.rankList.classList.remove('hidden');

    const perPage = Math.round(clamp(cfg.top_n, 1, 50, 8));
    const nextTotalPages = cfg.auto_paginate ? Math.max(1, Math.ceil(ranked.length / perPage)) : 1;
    const pageCountChanged = nextTotalPages !== totalPages;
    totalPages = nextTotalPages;
    if (currentPage >= totalPages) currentPage = 0;
    if (pageCountChanged) syncPaginationTimer();

    dom.pagePill.classList.toggle('hidden', totalPages <= 1);
    if (totalPages > 1) dom.pagePill.textContent = `${currentPage + 1}/${totalPages}`;

    const visible = ranked.slice(currentPage * perPage, (currentPage + 1) * perPage);
    const maxAbsScore = ranked.reduce((m, r) => Math.max(m, Math.abs(r.score)), 0);

    let listSlice = visible;
    if (cfg.layout === 'podium' && currentPage === 0) {
        renderPodium(visible.slice(0, 3));
        listSlice = visible.slice(3);
    } else {
        dom.podium.replaceChildren();
        dom.podium.classList.add('hidden');
    }

    dom.rankList.replaceChildren(...listSlice.map((item) => createRankRow(item, maxAbsScore > 0 && item.score > 0 ? Math.min(100, (item.score / maxAbsScore) * 100) : 0)));
    dom.rankList.classList.toggle('hidden', listSlice.length === 0);
    scheduleLeaderboardBroadcast(ranked);
}

async function syncSourcesAndPlugins() {
    installedPlugins = await Dambo.plugins.list().catch(() => []);
    engine.syncSources();
    renderLeaderboard();
}

async function loadConfigAndApply() {
    cfg = applyQueryOverrides(await Dambo.config.get().catch(() => FALLBACK_CONFIG));
    applyVisualStyles();
    await engine.ensureStoreModeSynced(() => {
        hasHydrated = false;
        renderLeaderboard();
        hasHydrated = true;
    });
    syncPaginationTimer();
    await syncSourcesAndPlugins();
}

Dambo.config.watch(() => loadConfigAndApply());
Dambo.acl.onChange(() => engine.refreshExternalKvAfterAclChange());
setInterval(() => { if (cfg.auto_discover_topics) syncSourcesAndPlugins(); }, PLUGIN_REFRESH_MS);
loadConfigAndApply();
