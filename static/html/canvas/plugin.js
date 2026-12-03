(function () {
    'use strict';

    const DEFAULT_WIDTH = 1920;
    const DEFAULT_HEIGHT = 1080;

    const viewportEl = document.getElementById('canvas-viewport');
    const stageEl = document.getElementById('canvas-stage');
    const debugBannerEl = document.getElementById('canvas-debug-banner');

    // URL determines behavior strictly:
    // - `/canvas/` (no `?scene=` or `?scene=0`): dynamically follows Dambo's active Scene
    // - `/canvas/?scene=<id>` (`id > 0`): statically locked to Scene `<id>`, never changes on panel switches
    const explicitSceneId = Dambo.scene.id;
    const isStaticLocked = explicitSceneId > 0;
    const isDebugMode = Dambo.utils.getQueryBool('debug', false);

    if (isDebugMode) {
        document.body.classList.add('canvas-debug-mode');
    }

    let logicalWidth = DEFAULT_WIDTH;
    let logicalHeight = DEFAULT_HEIGHT;
    let currentStageScale = 1;
    let targetSceneId = isStaticLocked ? explicitSceneId : 0;
    let renderSeq = 0;
    let reloadTimer = null;

    /** @type {Map<string, string>} plugin_id / plugin_name -> directory route name */
    const pluginRouteMap = new Map();

    /**
     * Active mounted layer DOM nodes keyed by `layer.id` for zero-flicker diff patching.
     * @type {Map<string, { wrapEl: HTMLDivElement, iframeEl: HTMLIFrameElement, pluginId: string, src: string, layer: Object }>}
     */
    const mountedLayers = new Map();

    function detectDebugLocale() {
        const lang = String((navigator && navigator.language) || 'zh-CN').toLowerCase();
        if (lang.indexOf('en') === 0) return 'en';
        if (lang.indexOf('ja') === 0) return 'ja';
        return 'zh-CN';
    }

    function debugMessage(reason, sceneId) {
        const locale = detectDebugLocale();
        if (reason === 'no_scene') {
            if (locale === 'en') return 'No active Scene selected (Default / empty canvas)';
            if (locale === 'ja') return 'シーン未選択（デフォルト状態 / 空キャンバス）';
            return '当前未选择业务场景（默认状态 / 空画布）';
        }
        if (locale === 'en') return 'Scene #' + sceneId + ' canvas is empty';
        if (locale === 'ja') return 'シーン #' + sceneId + ' のキャンバスは空です';
        return '场景 #' + sceneId + ' 暂无画布图层（空画布）';
    }

    function setDebugHint(text) {
        if (!debugBannerEl) return;
        if (!isDebugMode || !text) {
            debugBannerEl.textContent = '';
            debugBannerEl.classList.add('hidden');
            return;
        }
        debugBannerEl.textContent = text;
        debugBannerEl.classList.remove('hidden');
    }

    function isSelfCanvasId(rawId) {
        return String(rawId || '').trim().toLowerCase() === 'canvas';
    }

    function clampNum(val, min, max, fallback) {
        const n = Number(val);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    function updateStageTransform() {
        if (!viewportEl || !stageEl) return;
        const vw = viewportEl.clientWidth || window.innerWidth || logicalWidth;
        const vh = viewportEl.clientHeight || window.innerHeight || logicalHeight;
        const scale = Math.min(vw / logicalWidth, vh / logicalHeight);
        currentStageScale = Number.isFinite(scale) && scale > 0 ? scale : 1;

        const scaledW = Math.round(logicalWidth * currentStageScale);
        const scaledH = Math.round(logicalHeight * currentStageScale);
        const offsetX = Math.round((vw - scaledW) / 2);
        const offsetY = Math.round((vh - scaledH) / 2);

        stageEl.style.left = offsetX + 'px';
        stageEl.style.top = offsetY + 'px';
        stageEl.style.width = scaledW + 'px';
        stageEl.style.height = scaledH + 'px';

        mountedLayers.forEach(function (entry) {
            if (entry.layer) {
                applyLayerStyles(entry.wrapEl, entry.iframeEl, entry.layer);
            }
        });
    }

    function normalizeLayout(raw) {
        const obj = raw && typeof raw === 'object' ? raw : {};
        const res = obj.resolution && typeof obj.resolution === 'object' ? obj.resolution : {};
        const width = Math.round(clampNum(res.width, 320, 7680, DEFAULT_WIDTH));
        const height = Math.round(clampNum(res.height, 320, 7680, DEFAULT_HEIGHT));
        const rawLayers = Array.isArray(obj.layers) ? obj.layers : [];
        const layers = [];
        const seenIds = new Set();

        for (let i = 0; i < rawLayers.length; i++) {
            const item = rawLayers[i];
            if (!item || typeof item !== 'object') continue;
            const id = String(item.id || '').trim();
            const pluginId = String(item.plugin_id || '').trim();
            // Anti-nesting rule: strictly forbid mounting `canvas` inside `canvas`
            if (!id || !pluginId || isSelfCanvasId(pluginId) || seenIds.has(id)) {
                continue;
            }
            seenIds.add(id);
            layers.push({
                id: id,
                plugin_id: pluginId,
                name: String(item.name || pluginId).trim(),
                x: clampNum(item.x, -7680, 7680, 0),
                y: clampNum(item.y, -7680, 7680, 0),
                width: clampNum(item.width, 40, 7680, 480),
                height: clampNum(item.height, 40, 7680, 360),
                z_index: Math.round(clampNum(item.z_index, 0, 9999, i + 1)),
                scale: clampNum(item.scale, 0.1, 4, 1),
                opacity: clampNum(item.opacity, 0, 1, 1),
                visible: item.visible !== false,
                use_default_params: Boolean(item.use_default_params),
            });
        }

        return {
            resolution: { width: width, height: height },
            layers: layers,
        };
    }

    function resolvePluginRouteName(pluginId) {
        const clean = String(pluginId || '').trim();
        if (!clean || isSelfCanvasId(clean)) return '';
        const mapped = pluginRouteMap.get(clean);
        if (mapped && !isSelfCanvasId(mapped)) {
            return mapped;
        }
        return clean;
    }

    function buildChildIframeSrc(layer, sceneId) {
        const routeName = resolvePluginRouteName(layer.plugin_id);
        if (!routeName || isSelfCanvasId(routeName)) return '';
        const base = '/' + encodeURIComponent(routeName) + '/';
        if (layer.use_default_params || sceneId <= 0) {
            return base;
        }
        return Dambo.scene.appendToUrl(base, sceneId);
    }

    function patchChildIframeCompositing(iframeEl) {
        try {
            const doc = iframeEl.contentDocument;
            if (!doc || !doc.head) return;
            if (doc.getElementById('dambo-canvas-iframe-fix')) return;
            const style = doc.createElement('style');
            style.id = 'dambo-canvas-iframe-fix';
            style.textContent =
                'html, body { background: transparent !important; overflow: hidden !important; }' +
                ' * { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }';
            doc.head.appendChild(style);
        } catch (_) {
            // ignore cross-origin or uninitialized iframe documents
        }
    }

    function applyLayerStyles(wrapEl, iframeEl, layer) {
        const s = currentStageScale > 0 ? currentStageScale : 1;
        const totalScale = layer.scale * s;
        wrapEl.style.left = Math.round(layer.x * s) + 'px';
        wrapEl.style.top = Math.round(layer.y * s) + 'px';
        wrapEl.style.width = Math.max(1, Math.round(layer.width * totalScale)) + 'px';
        wrapEl.style.height = Math.max(1, Math.round(layer.height * totalScale)) + 'px';
        wrapEl.style.zIndex = String(layer.z_index);
        wrapEl.style.opacity = String(layer.opacity);
        wrapEl.style.display = layer.visible ? 'block' : 'none';

        iframeEl.style.width = layer.width + 'px';
        iframeEl.style.height = layer.height + 'px';
        iframeEl.style.transform = totalScale === 1 ? '' : 'scale(' + totalScale + ')';
    }

    function reconcileStage(layout, sceneId) {
        logicalWidth = layout.resolution.width;
        logicalHeight = layout.resolution.height;
        updateStageTransform();

        const nextIds = new Set();

        for (let i = 0; i < layout.layers.length; i++) {
            const layer = layout.layers[i];
            const src = buildChildIframeSrc(layer, sceneId);
            if (!src) continue;
            nextIds.add(layer.id);

            const existing = mountedLayers.get(layer.id);
            if (existing) {
                // Zero-flicker diff update: keep iframe DOM untouched when URL is unchanged
                if (existing.src !== src) {
                    existing.src = src;
                    existing.pluginId = layer.plugin_id;
                    existing.iframeEl.src = src;
                }
                existing.layer = layer;
                existing.wrapEl.dataset.pluginId = layer.plugin_id;
                applyLayerStyles(existing.wrapEl, existing.iframeEl, layer);
            } else {
                const wrapEl = document.createElement('div');
                wrapEl.className = 'canvas-layer';
                wrapEl.dataset.layerId = layer.id;
                wrapEl.dataset.pluginId = layer.plugin_id;

                const iframeEl = document.createElement('iframe');
                iframeEl.setAttribute('allowtransparency', 'true');
                iframeEl.setAttribute('frameborder', '0');
                iframeEl.setAttribute('scrolling', 'no');
                iframeEl.title = layer.name || layer.plugin_id;
                iframeEl.addEventListener('load', function () {
                    patchChildIframeCompositing(iframeEl);
                });
                applyLayerStyles(wrapEl, iframeEl, layer);
                iframeEl.src = src;

                wrapEl.appendChild(iframeEl);
                stageEl.appendChild(wrapEl);
                mountedLayers.set(layer.id, {
                    wrapEl: wrapEl,
                    iframeEl: iframeEl,
                    pluginId: layer.plugin_id,
                    src: src,
                    layer: layer,
                });
            }
        }

        // Remove deleted layers
        mountedLayers.forEach(function (entry, id) {
            if (!nextIds.has(id)) {
                if (entry.wrapEl && entry.wrapEl.parentNode) {
                    entry.wrapEl.parentNode.removeChild(entry.wrapEl);
                }
                mountedLayers.delete(id);
            }
        });

        if (sceneId <= 0) {
            setDebugHint(debugMessage('no_scene', 0));
        } else if (nextIds.size === 0) {
            setDebugHint(debugMessage('empty', sceneId));
        } else {
            setDebugHint('');
        }
    }

    function refreshPluginRoutes() {
        return Dambo.plugins.list().then(
            function (list) {
                pluginRouteMap.clear();
                (Array.isArray(list) ? list : []).forEach(function (p) {
                    if (!p) return;
                    const pName = String(p.plugin_name || '').trim();
                    const pId = String(p.plugin_id || pName).trim();
                    if (!pName || isSelfCanvasId(pName) || isSelfCanvasId(pId)) return;
                    pluginRouteMap.set(pName, pName);
                    if (!pluginRouteMap.has(pId)) {
                        pluginRouteMap.set(pId, pName);
                    }
                });
            },
            function (err) {
                console.warn('[canvas] failed to refresh plugin list:', err);
            }
        );
    }

    function loadAndRenderScene(sceneId) {
        const sid = Math.max(0, Math.floor(Number(sceneId || 0)));
        targetSceneId = sid;
        const seq = ++renderSeq;

        // Scene 0 (Default / no-scene state) always renders a completely empty transparent canvas
        if (sid === 0) {
            reconcileStage(
                { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] },
                0
            );
            return Promise.resolve();
        }

        return Dambo.config.getEntryForScene(sid, 'layout').then(
            function (entry) {
                if (seq !== renderSeq) return;
                // Strictly NO fallback to Scene 0 (`general_scene`): only render layouts saved for this business Scene
                if (!entry || entry.source !== 'scene_override' || !entry.value) {
                    reconcileStage(
                        { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] },
                        sid
                    );
                    return;
                }
                const layout = normalizeLayout(entry.value);
                reconcileStage(layout, sid);
            },
            function (err) {
                console.error('[canvas] failed to load scene layout:', err);
            }
        );
    }

    function scheduleReload(sceneId) {
        if (reloadTimer !== null) {
            clearTimeout(reloadTimer);
        }
        reloadTimer = setTimeout(function () {
            reloadTimer = null;
            loadAndRenderScene(sceneId);
        }, 40);
    }

    function init() {
        updateStageTransform();
        window.addEventListener('resize', updateStageTransform);
        if (typeof ResizeObserver === 'function' && viewportEl) {
            const ro = new ResizeObserver(updateStageTransform);
            ro.observe(viewportEl);
        }

        // Subscribe to canvas layout updates across Scenes for zero-flicker live sync
        try {
            Dambo.config.watchAllScenes(function (ev) {
                const evScene = ev && ev.scene !== undefined ? Number(ev.scene) : null;
                if (targetSceneId > 0 && (evScene === null || evScene === targetSceneId)) {
                    scheduleReload(targetSceneId);
                }
            });
        } catch (err) {
            console.warn('[canvas] watchAllScenes unavailable:', err);
        }

        // Dynamic follow mode (`/canvas/`): follow global active Scene changes in real time
        if (!isStaticLocked) {
            try {
                Dambo.scene.onActiveChange(function (nextSceneId) {
                    if (nextSceneId !== targetSceneId) {
                        scheduleReload(nextSceneId);
                    }
                });
            } catch (err) {
                console.warn('[canvas] scene.onActiveChange unavailable:', err);
            }
            document.addEventListener('visibilitychange', function () {
                if (document.visibilityState === 'visible') {
                    Dambo.scene.active().then(
                        function (activeId) {
                            if (activeId !== targetSceneId) {
                                scheduleReload(activeId);
                            }
                        },
                        function () {}
                    );
                }
            });
        }

        refreshPluginRoutes().then(function () {
            if (isStaticLocked) {
                return loadAndRenderScene(explicitSceneId);
            }
            return Dambo.scene.active().then(
                function (activeId) {
                    return loadAndRenderScene(activeId);
                },
                function () {
                    return loadAndRenderScene(0);
                }
            );
        });
    }

    init();
})();
