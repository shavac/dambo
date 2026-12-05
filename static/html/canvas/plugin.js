(function () {
    'use strict';

    const { clamp, normalizeHexColor, el, getQueryBool } = Dambo.utils;
    const DEFAULT_WIDTH = 1920;
    const DEFAULT_HEIGHT = 1080;
    const ALLOWED_BLEND_MODES = new Set(['normal', 'screen', 'multiply', 'overlay', 'lighten', 'darken', 'color-dodge']);

    const viewportEl = document.getElementById('canvas-viewport');
    const stageEl = document.getElementById('canvas-stage');
    const debugBannerEl = document.getElementById('canvas-debug-banner');

    const explicitSceneKey =
        Dambo.scene && typeof Dambo.scene.key === 'string' && Dambo.scene.key.trim()
            ? Dambo.scene.key.trim()
            : Dambo.scene.id > 0 ? String(Dambo.scene.id) : '';
    const isDesktopOverlay = Boolean(typeof window !== 'undefined' && window.__DAMBO_OVERLAY_CTRL__);
    const isStaticLocked = Boolean(explicitSceneKey);
    const isDebugMode = getQueryBool('debug', false);
    if (isDebugMode) document.body.classList.add('canvas-debug-mode');

    let logicalWidth = DEFAULT_WIDTH;
    let logicalHeight = DEFAULT_HEIGHT;
    let currentStageScale = 1;
    let targetSceneId = 0;
    let targetSceneUrlKey = '';
    let sceneDirectory = [];
    let renderSeq = 0;
    let reloadTimer = null;

    const pluginRouteMap = new Map();
    const mountedLayers = new Map();

    const sceneUrlKey = (sc) => {
        if (!sc) return '';
        const key = String(sc.url_key || sc.slug || '').trim();
        return key || (Number(sc.id || 0) > 0 ? String(sc.id) : '');
    };

    function findSceneInDir(ref) {
        if (ref === null || ref === undefined) return null;
        const raw = String(ref).trim();
        if (!raw) return null;
        if (/^\d+$/.test(raw)) {
            const num = Number(raw);
            return num > 0 ? sceneDirectory.find((s) => Number(s.id) === num) || null : null;
        }
        const lower = raw.toLowerCase();
        return sceneDirectory.find((s) =>
            String(s.slug || '').trim().toLowerCase() === lower || String(s.url_key || '').trim().toLowerCase() === lower
        ) || null;
    }

    function debugMessage(reason, sceneId) {
        const lang = String(navigator?.language || 'zh-CN').toLowerCase();
        const loc = lang.startsWith('en') ? 'en' : lang.startsWith('ja') ? 'ja' : 'zh-CN';
        if (reason === 'no_scene') {
            return loc === 'en' ? 'No active Scene selected (Default / empty canvas)'
                : loc === 'ja' ? 'シーン未選択（デフォルト状態 / 空キャンバス）'
                : '当前未选择直播场景（默认状态 / 空画布）';
        }
        return loc === 'en' ? `Scene #${sceneId} canvas is empty`
            : loc === 'ja' ? `シーン #${sceneId} のキャンバスは空です`
            : `场景 #${sceneId} 暂无画布图层（空画布）`;
    }

    function setDebugHint(text) {
        if (!debugBannerEl) return;
        const show = isDebugMode && Boolean(text);
        debugBannerEl.textContent = show ? text : '';
        debugBannerEl.classList.toggle('hidden', !show);
    }

    function isSelfCanvasId(rawId) {
        const lower = String(rawId || '').trim().toLowerCase();
        return lower === 'scene' || lower === 'canvas';
    }

    function normalizeLegacyPluginId(rawId) {
        const clean = String(rawId || '').trim();
        return clean.toLowerCase() === 'default' && !pluginRouteMap.has('default') ? 'transparent-danmu' : clean;
    }

    function normalizeLayerFilters(raw) {
        const obj = raw && typeof raw === 'object' ? raw : {};
        const rawBlend = String(obj.blend_mode || 'normal').trim().toLowerCase();
        return {
            enabled: Boolean(obj.enabled),
            blur: clamp(obj.blur, 0, 40, 0),
            brightness: clamp(obj.brightness, 0, 200, 100),
            contrast: clamp(obj.contrast, 0, 200, 100),
            saturate: clamp(obj.saturate, 0, 200, 100),
            hue_rotate: clamp(obj.hue_rotate, -180, 180, 0),
            grayscale: clamp(obj.grayscale, 0, 100, 0),
            sepia: clamp(obj.sepia, 0, 100, 0),
            invert: clamp(obj.invert, 0, 100, 0),
            drop_shadow_blur: clamp(obj.drop_shadow_blur, 0, 60, 0),
            drop_shadow_x: clamp(obj.drop_shadow_x, -40, 40, 0),
            drop_shadow_y: clamp(obj.drop_shadow_y, -40, 40, 4),
            drop_shadow_color: normalizeHexColor(obj.drop_shadow_color, '#000000'),
            blend_mode: ALLOWED_BLEND_MODES.has(rawBlend) ? rawBlend : 'normal',
        };
    }

    function buildLayerFilterCss(filters) {
        if (!filters || !filters.enabled) return '';
        const parts = [];
        if (filters.blur > 0) parts.push(`blur(${filters.blur}px)`);
        if (filters.brightness !== 100) parts.push(`brightness(${filters.brightness}%)`);
        if (filters.contrast !== 100) parts.push(`contrast(${filters.contrast}%)`);
        if (filters.saturate !== 100) parts.push(`saturate(${filters.saturate}%)`);
        if (filters.hue_rotate !== 0) parts.push(`hue-rotate(${filters.hue_rotate}deg)`);
        if (filters.grayscale > 0) parts.push(`grayscale(${filters.grayscale}%)`);
        if (filters.sepia > 0) parts.push(`sepia(${filters.sepia}%)`);
        if (filters.invert > 0) parts.push(`invert(${filters.invert}%)`);
        if (filters.drop_shadow_blur > 0) {
            parts.push(`drop-shadow(${filters.drop_shadow_x}px ${filters.drop_shadow_y}px ${filters.drop_shadow_blur}px ${filters.drop_shadow_color})`);
        }
        return parts.join(' ');
    }

    function applyLayerStyles(wrapEl, iframeEl, layer) {
        const s = currentStageScale > 0 ? currentStageScale : 1;
        const totalScale = layer.scale * s;
        Object.assign(wrapEl.style, {
            left: `${Math.round(layer.x * s)}px`,
            top: `${Math.round(layer.y * s)}px`,
            width: `${Math.max(1, Math.round(layer.width * totalScale))}px`,
            height: `${Math.max(1, Math.round(layer.height * totalScale))}px`,
            zIndex: String(layer.z_index),
            opacity: String(layer.opacity),
            display: layer.visible ? 'block' : 'none',
            mixBlendMode: layer.filters?.enabled && layer.filters.blend_mode !== 'normal' ? layer.filters.blend_mode : '',
        });
        Object.assign(iframeEl.style, {
            width: `${layer.width}px`,
            height: `${layer.height}px`,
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
            left: `${Math.round((vw - scaledW) / 2)}px`,
            top: `${Math.round((vh - scaledH) / 2)}px`,
            width: `${scaledW}px`,
            height: `${scaledH}px`,
        });
        mountedLayers.forEach((entry) => {
            if (entry.layer) applyLayerStyles(entry.wrapEl, entry.iframeEl, entry.layer);
        });
    }

    function normalizeLayout(raw) {
        const obj = raw && typeof raw === 'object' ? raw : {};
        const res = obj.resolution && typeof obj.resolution === 'object' ? obj.resolution : {};
        const rawLayers = Array.isArray(obj.layers) ? obj.layers : [];
        const layers = [];
        const seenIds = new Set();
        for (let i = 0; i < rawLayers.length; i++) {
            const item = rawLayers[i];
            if (!item || typeof item !== 'object') continue;
            const id = String(item.id || '').trim();
            const pluginId = normalizeLegacyPluginId(item.plugin_id);
            if (!id || !pluginId || isSelfCanvasId(pluginId) || seenIds.has(id)) continue;
            seenIds.add(id);
            layers.push({
                id,
                plugin_id: pluginId,
                name: String(item.name || pluginId).trim(),
                x: clamp(item.x, -7680, 7680, 0),
                y: clamp(item.y, -7680, 7680, 0),
                width: clamp(item.width, 40, 7680, 480),
                height: clamp(item.height, 40, 7680, 360),
                z_index: Math.round(clamp(item.z_index, 0, 9999, i + 1)),
                scale: clamp(item.scale, 0.1, 4, 1),
                opacity: clamp(item.opacity, 0, 1, 1),
                visible: item.visible !== false,
                use_default_params: Boolean(item.use_default_params),
                filters: normalizeLayerFilters(item.filters),
            });
        }
        return {
            resolution: {
                width: Math.round(clamp(res.width, 320, 7680, DEFAULT_WIDTH)),
                height: Math.round(clamp(res.height, 320, 7680, DEFAULT_HEIGHT)),
            },
            layers,
        };
    }

    function buildChildIframeSrc(layer, sceneRef) {
        const clean = normalizeLegacyPluginId(layer.plugin_id);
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
                if (existing.src !== src) {
                    existing.src = src;
                    existing.pluginId = layer.plugin_id;
                    existing.iframeEl.src = src;
                }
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
            if (!nextIds.has(id)) {
                entry.wrapEl?.parentNode?.removeChild(entry.wrapEl);
                mountedLayers.delete(id);
            }
        });

        if (!sceneRef || String(sceneRef) === '0') setDebugHint(debugMessage('no_scene', 0));
        else if (nextIds.size === 0) setDebugHint(debugMessage('empty', debugSceneLabel || sceneRef));
        else setDebugHint('');
    }

    async function refreshSceneDirectory() {
        try {
            const resp = await Dambo.scene.list();
            sceneDirectory = (Array.isArray(resp?.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
        } catch (err) {
            console.warn('[canvas] failed to refresh scene directory:', err);
        }
    }

    async function refreshPluginRoutes() {
        try {
            const list = await Dambo.plugins.list();
            pluginRouteMap.clear();
            (Array.isArray(list) ? list : []).forEach((p) => {
                if (!p) return;
                const pName = String(p.plugin_name || '').trim();
                const pId = String(p.plugin_id || pName).trim();
                if (!pName || isSelfCanvasId(pName) || isSelfCanvasId(pId)) return;
                pluginRouteMap.set(pName, pName);
                if (!pluginRouteMap.has(pId)) pluginRouteMap.set(pId, pName);
            });
        } catch (err) {
            console.warn('[canvas] failed to refresh plugin list:', err);
        }
    }

    async function loadAndRenderScene(sceneRef) {
        const rawRef = sceneRef == null ? '' : String(sceneRef).trim();
        const matched = findSceneInDir(rawRef);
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
        } catch (err) {
            console.error('[canvas] failed to load scene layout:', err);
        }
    }

    function scheduleReload(sceneRef) {
        if (reloadTimer !== null) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(async () => {
            reloadTimer = null;
            if (!findSceneInDir(sceneRef) && sceneRef && String(sceneRef) !== '0') await refreshSceneDirectory();
            loadAndRenderScene(sceneRef);
        }, 40);
    }

    function init() {
        updateStageTransform();
        window.addEventListener('resize', updateStageTransform);
        if (typeof ResizeObserver === 'function' && viewportEl) new ResizeObserver(updateStageTransform).observe(viewportEl);

        try {
            Dambo.config.watchAllScenes((ev) => {
                const evScene = ev && ev.scene !== undefined ? Number(ev.scene) : null;
                const evSlug = ev && typeof ev.scene_slug === 'string' ? ev.scene_slug.trim().toLowerCase() : '';
                const curKey = targetSceneUrlKey.toLowerCase();
                if ((targetSceneId > 0 || targetSceneUrlKey) && (evScene === null || (targetSceneId > 0 && evScene === targetSceneId) || (evSlug && curKey && evSlug === curKey))) {
                    scheduleReload(targetSceneUrlKey || targetSceneId);
                }
            });
        } catch (err) {
            console.warn('[canvas] watchAllScenes unavailable:', err);
        }

        if (isDesktopOverlay && isStaticLocked) {
            window.addEventListener('dambo-active-scene', (ev) => {
                const detail = ev?.detail || {};
                const nextId = Number(detail.active_scene || 0);
                const explicitKey = typeof detail.scene_url_key === 'string' ? detail.scene_url_key.trim() : '';
                const nextKey = explicitKey || sceneUrlKey(nextId > 0 ? findSceneInDir(nextId) : null) || (nextId > 0 ? String(nextId) : '');
                try {
                    window.history?.replaceState?.(null, '', nextKey ? `/canvas/?scene=${encodeURIComponent(nextKey)}` : '/canvas/');
                } catch (_) {}
                if (nextId !== targetSceneId || nextKey !== targetSceneUrlKey) scheduleReload(nextKey || nextId);
            });
        }

        if (!isStaticLocked) {
            try {
                Dambo.scene.onActiveChange((nextSceneId) => {
                    if (Number(nextSceneId || 0) !== targetSceneId) scheduleReload(nextSceneId);
                });
            } catch (err) {
                console.warn('[canvas] scene.onActiveChange unavailable:', err);
            }
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    Dambo.scene.active().then((activeId) => {
                        if (Number(activeId || 0) !== targetSceneId) scheduleReload(activeId);
                    }, () => {});
                }
            });
        }

        Promise.all([refreshPluginRoutes(), refreshSceneDirectory()]).then(() => {
            if (isStaticLocked) return loadAndRenderScene(explicitSceneKey);
            return Dambo.scene.active().then((id) => loadAndRenderScene(id), () => loadAndRenderScene(0));
        });
    }

    init();
})();
