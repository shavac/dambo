import {
    DEFAULT_WIDTH, DEFAULT_HEIGHT, isSelfCanvasId, sceneUrlKey,
    findSceneByRef, buildLayerFilterCss, normalizeLayout,
} from './shared.js';

const { el, getQueryBool, resolveLocale } = Dambo.utils;
const viewportEl = document.getElementById('canvas-viewport');
const stageEl = document.getElementById('canvas-stage');
const debugBannerEl = document.getElementById('canvas-debug-banner');

const explicitSceneKey =
    (typeof Dambo.scene?.key === 'string' && Dambo.scene.key.trim()) ||
    (Dambo.scene?.id > 0 ? String(Dambo.scene.id) : '');
const isDesktopOverlay = Boolean(window.__DAMBO_OVERLAY_CTRL__);
const isStaticLocked = Boolean(explicitSceneKey);
const isDebugMode = getQueryBool('debug', false);
if (isDebugMode) document.body.classList.add('canvas-debug-mode');

let logicalWidth = DEFAULT_WIDTH, logicalHeight = DEFAULT_HEIGHT, currentStageScale = 1;
let targetSceneId = 0, targetSceneUrlKey = '', sceneDirectory = [], renderSeq = 0, reloadTimer = null;
const pluginRouteMap = new Map();
const mountedLayers = new Map();

function debugMessage(reason, sceneId) {
    const loc = resolveLocale(navigator?.language || 'zh-CN');
    if (reason === 'no_scene') {
        return loc === 'en' ? 'No active Scene selected (Default / empty canvas)'
            : loc === 'ja' ? 'シーン未選択（デフォルト状態 / 空キャンバス）' : '当前未选择直播场景（默认状态 / 空画布）';
    }
    return loc === 'en' ? `Scene #${sceneId} canvas is empty`
        : loc === 'ja' ? `シーン #${sceneId} のキャンバスは空です` : `场景 #${sceneId} 暂无画布图层（空画布）`;
}

function setDebugHint(text) {
    if (!debugBannerEl) return;
    const show = isDebugMode && Boolean(text);
    debugBannerEl.textContent = show ? text : '';
    debugBannerEl.classList.toggle('hidden', !show);
}

function applyLayerStyles(wrapEl, iframeEl, layer) {
    const s = currentStageScale > 0 ? currentStageScale : 1;
    const totalScale = layer.scale * s;
    Object.assign(wrapEl.style, {
        left: `${Math.round(layer.x * s)}px`, top: `${Math.round(layer.y * s)}px`,
        width: `${Math.max(1, Math.round(layer.width * totalScale))}px`,
        height: `${Math.max(1, Math.round(layer.height * totalScale))}px`,
        zIndex: String(layer.z_index), opacity: String(layer.opacity),
        display: layer.visible ? 'block' : 'none',
        mixBlendMode: layer.filters?.enabled && layer.filters.blend_mode !== 'normal' ? layer.filters.blend_mode : '',
    });
    Object.assign(iframeEl.style, {
        width: `${layer.width}px`, height: `${layer.height}px`,
        transform: totalScale === 1 ? '' : `scale(${totalScale})`,
        filter: buildLayerFilterCss(layer.filters),
    });
}

function updateStageTransform() {
    if (!viewportEl || !stageEl) return;
    const vw = viewportEl.clientWidth || window.innerWidth || logicalWidth;
    const vh = viewportEl.clientHeight || window.innerHeight || logicalHeight;
    const scale = Math.min(vw / logicalWidth, vh / logicalHeight);
    currentStageScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const scaledW = Math.round(logicalWidth * currentStageScale);
    const scaledH = Math.round(logicalHeight * currentStageScale);
    Object.assign(stageEl.style, {
        left: `${Math.round((vw - scaledW) / 2)}px`, top: `${Math.round((vh - scaledH) / 2)}px`,
        width: `${scaledW}px`, height: `${scaledH}px`,
    });
    mountedLayers.forEach((e) => { if (e.layer) applyLayerStyles(e.wrapEl, e.iframeEl, e.layer); });
}

function buildChildIframeSrc(layer, sceneRef) {
    const clean = String(layer.plugin_id || '').trim();
    const routeName = !clean || isSelfCanvasId(clean) ? '' : (pluginRouteMap.get(clean) || clean);
    if (!routeName || isSelfCanvasId(routeName)) return '';
    const base = `/${encodeURIComponent(routeName)}/`;
    const refStr = String(sceneRef || '').trim();
    return layer.use_default_params || !refStr || refStr === '0' ? base : Dambo.scene.appendToUrl(base, refStr);
}

function patchChildIframeCompositing(iframeEl) {
    try {
        const doc = iframeEl.contentDocument;
        if (!doc?.head || doc.getElementById('dambo-canvas-iframe-fix')) return;
        const style = doc.createElement('style');
        style.id = 'dambo-canvas-iframe-fix';
        style.textContent = 'html, body { background: transparent !important; overflow: hidden !important; } * { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }';
        doc.head.appendChild(style);
    } catch (_) {}
}

function reconcileStage(layout, sceneRef, debugSceneLabel) {
    logicalWidth = layout.resolution.width;
    logicalHeight = layout.resolution.height;
    updateStageTransform();

    const nextIds = new Set();
    layout.layers.forEach((layer) => {
        const src = buildChildIframeSrc(layer, sceneRef);
        if (!src) return;
        nextIds.add(layer.id);
        const existing = mountedLayers.get(layer.id);
        if (existing) {
            if (existing.src !== src) { existing.src = src; existing.pluginId = layer.plugin_id; existing.iframeEl.src = src; }
            existing.layer = layer;
            existing.wrapEl.dataset.pluginId = layer.plugin_id;
            applyLayerStyles(existing.wrapEl, existing.iframeEl, layer);
        } else {
            const iframeEl = el('iframe', {
                allowtransparency: 'true', frameborder: '0', scrolling: 'no',
                title: layer.name || layer.plugin_id,
                onLoad: () => patchChildIframeCompositing(iframeEl),
            });
            const wrapEl = el('div', { className: 'canvas-layer', dataset: { layerId: layer.id, pluginId: layer.plugin_id } }, iframeEl);
            applyLayerStyles(wrapEl, iframeEl, layer);
            iframeEl.src = src;
            stageEl.appendChild(wrapEl);
            mountedLayers.set(layer.id, { wrapEl, iframeEl, pluginId: layer.plugin_id, src, layer });
        }
    });
    mountedLayers.forEach((entry, id) => {
        if (!nextIds.has(id)) { entry.wrapEl?.remove(); mountedLayers.delete(id); }
    });
    if (!sceneRef || String(sceneRef) === '0') setDebugHint(debugMessage('no_scene', 0));
    else if (nextIds.size === 0) setDebugHint(debugMessage('empty', debugSceneLabel || sceneRef));
    else setDebugHint('');
}

async function refreshSceneDirectory() {
    try {
        const resp = await Dambo.scene.list();
        sceneDirectory = (Array.isArray(resp?.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
    } catch (err) { console.warn('[canvas] failed to refresh scene directory:', err); }
}

async function refreshPluginRoutes() {
    try {
        const list = await Dambo.plugins.list();
        pluginRouteMap.clear();
        (Array.isArray(list) ? list : []).forEach((p) => {
            const pName = String(p?.plugin_name || '').trim();
            const pId = String(p?.plugin_id || pName).trim();
            if (!pName || isSelfCanvasId(pName) || isSelfCanvasId(pId)) return;
            pluginRouteMap.set(pName, pName);
            if (!pluginRouteMap.has(pId)) pluginRouteMap.set(pId, pName);
        });
    } catch (err) { console.warn('[canvas] failed to refresh plugin list:', err); }
}

async function loadAndRenderScene(sceneRef) {
    const rawRef = String(sceneRef ?? '').trim();
    const matched = findSceneByRef(sceneDirectory, rawRef);
    const sid = matched ? Number(matched.id) : /^\d+$/.test(rawRef) ? Math.max(0, Math.floor(Number(rawRef))) : 0;
    const urlKey = matched ? sceneUrlKey(matched) : (rawRef && rawRef !== '0' ? rawRef : sid > 0 ? String(sid) : '');
    targetSceneId = sid;
    targetSceneUrlKey = urlKey;
    const seq = ++renderSeq;
    const emptyLayout = { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] };
    if (!urlKey && sid === 0) return reconcileStage(emptyLayout, '', 0);
    try {
        const entry = await Dambo.config.getEntryForScene(urlKey || sid, 'layout');
        if (seq !== renderSeq) return;
        const layout = entry?.source === 'scene_override' && entry.value ? normalizeLayout(entry.value) : emptyLayout;
        reconcileStage(layout, urlKey, urlKey || sid);
    } catch (err) { console.error('[canvas] failed to load scene layout:', err); }
}

function scheduleReload(sceneRef) {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
        reloadTimer = null;
        if (!findSceneByRef(sceneDirectory, sceneRef) && sceneRef && String(sceneRef) !== '0') await refreshSceneDirectory();
        loadAndRenderScene(sceneRef);
    }, 40);
}

updateStageTransform();
window.addEventListener('resize', updateStageTransform);
if (typeof ResizeObserver === 'function' && viewportEl) new ResizeObserver(updateStageTransform).observe(viewportEl);

try {
    Dambo.config.watchAllScenes((ev) => {
        const evScene = ev?.scene !== undefined ? Number(ev.scene) : null;
        const evSlug = typeof ev?.scene_slug === 'string' ? ev.scene_slug.trim().toLowerCase() : '';
        const curKey = targetSceneUrlKey.toLowerCase();
        if ((targetSceneId > 0 || targetSceneUrlKey) && (evScene === null || (targetSceneId > 0 && evScene === targetSceneId) || (evSlug && curKey && evSlug === curKey))) {
            scheduleReload(targetSceneUrlKey || targetSceneId);
        }
    });
} catch (err) { console.warn('[canvas] watchAllScenes unavailable:', err); }

if (isDesktopOverlay && isStaticLocked) {
    window.addEventListener('dambo-active-scene', (ev) => {
        const detail = ev?.detail || {};
        const nextId = Number(detail.active_scene || 0);
        const explicitKey = typeof detail.scene_url_key === 'string' ? detail.scene_url_key.trim() : '';
        const nextKey = explicitKey || sceneUrlKey(nextId > 0 ? findSceneByRef(sceneDirectory, nextId) : null) || (nextId > 0 ? String(nextId) : '');
        try { window.history?.replaceState?.(null, '', nextKey ? `/canvas/?scene=${encodeURIComponent(nextKey)}` : '/canvas/'); } catch (_) {}
        if (nextId !== targetSceneId || nextKey !== targetSceneUrlKey) scheduleReload(nextKey || nextId);
    });
}

if (!isStaticLocked) {
    try { Dambo.scene.onActiveChange((id) => { if (Number(id || 0) !== targetSceneId) scheduleReload(id); }); } catch (_) {}
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            Dambo.scene.active().then((id) => { if (Number(id || 0) !== targetSceneId) scheduleReload(id); }, () => {});
        }
    });
}

Promise.all([refreshPluginRoutes(), refreshSceneDirectory()]).then(() =>
    isStaticLocked ? loadAndRenderScene(explicitSceneKey) : Dambo.scene.active().then(loadAndRenderScene, () => loadAndRenderScene(0))
);
