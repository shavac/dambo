import {
    DEFAULT_WIDTH, DEFAULT_HEIGHT, isSelfCanvasId,
    normalizeLayerRole, normalizeLayerPreset, buildLayerFilterCss, normalizeLayout,
} from './shared.js';

const { el, getQueryBool, resolveLocale } = Dambo.utils;
const viewportEl = document.getElementById('canvas-viewport');
const stageEl = document.getElementById('canvas-stage');
const debugBannerEl = document.getElementById('canvas-debug-banner');

const currentPreset = Dambo.preset?.name || 'default';
const isDebugMode = getQueryBool('debug', false);
if (isDebugMode) document.body.classList.add('canvas-debug-mode');

let logicalWidth = DEFAULT_WIDTH, logicalHeight = DEFAULT_HEIGHT, currentStageScale = 1;
let renderSeq = 0, reloadTimer = null;
const pluginRouteMap = new Map();
const mountedLayers = new Map();

function debugMessage(preset) {
    const loc = resolveLocale(navigator?.language || 'zh-CN');
    return loc === 'en' ? `Canvas preset "${preset}" is empty`
        : loc === 'ja' ? `キャンバスプリセット「${preset}」は空です`
        : `画布预设「${preset}」暂无图层（空画布）`;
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

function buildChildIframeSrc(layer) {
    const clean = String(layer.plugin_id || '').trim();
    const routeName = !clean || isSelfCanvasId(clean) ? '' : (pluginRouteMap.get(clean) || clean);
    if (!routeName || isSelfCanvasId(routeName)) return '';
    const role = normalizeLayerRole(layer.role);
    const preset = normalizeLayerPreset(layer.preset);
    const base = `/${encodeURIComponent(routeName)}/${role === 'input' ? 'i' : ''}`;
    return preset !== 'default' ? Dambo.preset.appendToUrl(base, preset) : base;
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

function reconcileStage(layout) {
    logicalWidth = layout.resolution.width;
    logicalHeight = layout.resolution.height;
    updateStageTransform();

    const nextIds = new Set();
    layout.layers.forEach((layer) => {
        const src = buildChildIframeSrc(layer);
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
    setDebugHint(nextIds.size === 0 ? debugMessage(currentPreset) : '');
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

async function loadAndRender() {
    const seq = ++renderSeq;
    const emptyLayout = { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] };
    try {
        const val = await Dambo.config.getForPreset(currentPreset, 'layout');
        if (seq !== renderSeq) return;
        reconcileStage(val ? normalizeLayout(val) : emptyLayout);
    } catch (err) { console.error('[canvas] failed to load preset layout:', err); }
}

function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => { reloadTimer = null; loadAndRender(); }, 40);
}

updateStageTransform();
window.addEventListener('resize', updateStageTransform);
if (typeof ResizeObserver === 'function' && viewportEl) new ResizeObserver(updateStageTransform).observe(viewportEl);

try {
    Dambo.config.watch(() => scheduleReload());
} catch (err) { console.warn('[canvas] config.watch unavailable:', err); }

refreshPluginRoutes().then(() => loadAndRender());
