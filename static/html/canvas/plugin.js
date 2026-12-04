(function () {
    'use strict';

    const DEFAULT_WIDTH = 1920;
    const DEFAULT_HEIGHT = 1080;

    const viewportEl = document.getElementById('canvas-viewport');
    const stageEl = document.getElementById('canvas-stage');
    const debugBannerEl = document.getElementById('canvas-debug-banner');

    // URL determines behavior strictly:
    // - `/canvas/` (no `?scene=`): dynamically follows Dambo's active Scene
    // - `/canvas/?scene=<slug_or_id>`: statically bound to that business Scene in OBS/browser
    //   (Desktop transparent overlays also accept live `dambo-active-scene` switches with URL sync)
    const explicitSceneKey =
        Dambo.scene && typeof Dambo.scene.key === 'string' && Dambo.scene.key.trim()
            ? Dambo.scene.key.trim()
            : Dambo.scene.id > 0
              ? String(Dambo.scene.id)
              : '';
    const isDesktopOverlay = Boolean(
        typeof window !== 'undefined' && window.__DAMBO_OVERLAY_CTRL__
    );
    const isStaticLocked = Boolean(explicitSceneKey);
    const isDebugMode = Dambo.utils.getQueryBool('debug', false);

    if (isDebugMode) {
        document.body.classList.add('canvas-debug-mode');
    }

    let logicalWidth = DEFAULT_WIDTH;
    let logicalHeight = DEFAULT_HEIGHT;
    let currentStageScale = 1;
    let targetSceneId = 0;
    let targetSceneUrlKey = '';
    let sceneDirectory = [];
    let renderSeq = 0;
    let reloadTimer = null;

    /** @type {Map<string, string>} plugin_id / plugin_name -> directory route name */
    const pluginRouteMap = new Map();

    function sceneUrlKey(sc) {
        if (!sc) return '';
        const key = String(sc.url_key || sc.slug || '').trim();
        if (key) return key;
        const id = Number(sc.id || 0);
        return id > 0 ? String(id) : '';
    }

    function findSceneInDir(ref) {
        if (ref === null || ref === undefined) return null;
        const raw = String(ref).trim();
        if (!raw) return null;
        if (/^\d+$/.test(raw)) {
            const num = Number(raw);
            if (num <= 0) return null;
            return (
                sceneDirectory.find(function (s) {
                    return Number(s.id) === num;
                }) || null
            );
        }
        const lower = raw.toLowerCase();
        return (
            sceneDirectory.find(function (s) {
                const slug = String(s.slug || '').trim().toLowerCase();
                const uk = String(s.url_key || '').trim().toLowerCase();
                return slug === lower || uk === lower;
            }) || null
        );
    }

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
            return '当前未选择直播场景（默认状态 / 空画布）';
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
        const lower = String(rawId || '').trim().toLowerCase();
        return lower === 'scene' || lower === 'canvas';
    }

    function normalizeLegacyPluginId(rawId) {
        const clean = String(rawId || '').trim();
        if (clean.toLowerCase() === 'default' && !pluginRouteMap.has('default')) {
            return 'transparent-danmu';
        }
        return clean;
    }

    function clampNum(val, min, max, fallback) {
        const n = Number(val);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    const ALLOWED_BLEND_MODES = new Set([
        'normal',
        'screen',
        'multiply',
        'overlay',
        'lighten',
        'darken',
        'color-dodge',
    ]);

    function normalizeFilterColor(raw, fallback) {
        const s = String(raw || '').trim();
        if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
        if (/^#[0-9a-fA-F]{3}$/.test(s)) {
            return (
                '#' +
                s[1] + s[1] +
                s[2] + s[2] +
                s[3] + s[3]
            ).toLowerCase();
        }
        return fallback;
    }

    function normalizeLayerFilters(raw) {
        const obj = raw && typeof raw === 'object' ? raw : {};
        const rawBlend = String(obj.blend_mode || 'normal').trim().toLowerCase();
        return {
            enabled: Boolean(obj.enabled),
            blur: clampNum(obj.blur, 0, 40, 0),
            brightness: clampNum(obj.brightness, 0, 200, 100),
            contrast: clampNum(obj.contrast, 0, 200, 100),
            saturate: clampNum(obj.saturate, 0, 200, 100),
            hue_rotate: clampNum(obj.hue_rotate, -180, 180, 0),
            grayscale: clampNum(obj.grayscale, 0, 100, 0),
            sepia: clampNum(obj.sepia, 0, 100, 0),
            invert: clampNum(obj.invert, 0, 100, 0),
            drop_shadow_blur: clampNum(obj.drop_shadow_blur, 0, 60, 0),
            drop_shadow_x: clampNum(obj.drop_shadow_x, -40, 40, 0),
            drop_shadow_y: clampNum(obj.drop_shadow_y, -40, 40, 4),
            drop_shadow_color: normalizeFilterColor(obj.drop_shadow_color, '#000000'),
            blend_mode: ALLOWED_BLEND_MODES.has(rawBlend) ? rawBlend : 'normal',
        };
    }

    function buildLayerFilterCss(filters) {
        if (!filters || !filters.enabled) return '';
        const parts = [];
        if (filters.blur > 0) parts.push('blur(' + filters.blur + 'px)');
        if (filters.brightness !== 100) parts.push('brightness(' + filters.brightness + '%)');
        if (filters.contrast !== 100) parts.push('contrast(' + filters.contrast + '%)');
        if (filters.saturate !== 100) parts.push('saturate(' + filters.saturate + '%)');
        if (filters.hue_rotate !== 0) parts.push('hue-rotate(' + filters.hue_rotate + 'deg)');
        if (filters.grayscale > 0) parts.push('grayscale(' + filters.grayscale + '%)');
        if (filters.sepia > 0) parts.push('sepia(' + filters.sepia + '%)');
        if (filters.invert > 0) parts.push('invert(' + filters.invert + '%)');
        if (filters.drop_shadow_blur > 0) {
            parts.push(
                'drop-shadow(' +
                    filters.drop_shadow_x + 'px ' +
                    filters.drop_shadow_y + 'px ' +
                    filters.drop_shadow_blur + 'px ' +
                    filters.drop_shadow_color + ')'
            );
        }
        return parts.join(' ');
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
            const pluginId = normalizeLegacyPluginId(item.plugin_id);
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
                filters: normalizeLayerFilters(item.filters),
            });
        }

        return {
            resolution: { width: width, height: height },
            layers: layers,
        };
    }

    function resolvePluginRouteName(pluginId) {
        const clean = normalizeLegacyPluginId(pluginId);
        if (!clean || isSelfCanvasId(clean)) return '';
        const mapped = pluginRouteMap.get(clean);
        if (mapped && !isSelfCanvasId(mapped)) {
            return mapped;
        }
        return clean;
    }

    function buildChildIframeSrc(layer, sceneRef) {
        const routeName = resolvePluginRouteName(layer.plugin_id);
        if (!routeName || isSelfCanvasId(routeName)) return '';
        const base = '/' + encodeURIComponent(routeName) + '/';
        const refStr = String(sceneRef || '').trim();
        if (layer.use_default_params || !refStr || refStr === '0') {
            return base;
        }
        return Dambo.scene.appendToUrl(base, refStr);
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
        const blendMode =
            layer.filters && layer.filters.enabled && layer.filters.blend_mode !== 'normal'
                ? layer.filters.blend_mode
                : '';
        wrapEl.style.mixBlendMode = blendMode;

        iframeEl.style.width = layer.width + 'px';
        iframeEl.style.height = layer.height + 'px';
        iframeEl.style.transform = totalScale === 1 ? '' : 'scale(' + totalScale + ')';
        iframeEl.style.filter = buildLayerFilterCss(layer.filters);
    }

    function reconcileStage(layout, sceneRef, debugSceneLabel) {
        logicalWidth = layout.resolution.width;
        logicalHeight = layout.resolution.height;
        updateStageTransform();

        const nextIds = new Set();

        for (let i = 0; i < layout.layers.length; i++) {
            const layer = layout.layers[i];
            const src = buildChildIframeSrc(layer, sceneRef);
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

        if (!sceneRef || String(sceneRef) === '0') {
            setDebugHint(debugMessage('no_scene', 0));
        } else if (nextIds.size === 0) {
            setDebugHint(debugMessage('empty', debugSceneLabel || sceneRef));
        } else {
            setDebugHint('');
        }
    }

    function refreshSceneDirectory() {
        return Dambo.scene.list().then(
            function (resp) {
                const list = resp && Array.isArray(resp.scenes) ? resp.scenes : [];
                sceneDirectory = list.filter(function (s) {
                    return s && Number(s.id) > 0;
                });
            },
            function (err) {
                console.warn('[canvas] failed to refresh scene directory:', err);
            }
        );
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

    function loadAndRenderScene(sceneRef) {
        const rawRef = sceneRef === null || sceneRef === undefined ? '' : String(sceneRef).trim();
        const matched = findSceneInDir(rawRef);
        const sid = matched
            ? Number(matched.id)
            : /^\d+$/.test(rawRef)
              ? Math.max(0, Math.floor(Number(rawRef)))
              : 0;
        const urlKey = matched
            ? sceneUrlKey(matched)
            : rawRef && rawRef !== '0'
              ? rawRef
              : sid > 0
                ? String(sid)
                : '';

        targetSceneId = sid;
        targetSceneUrlKey = urlKey;
        const seq = ++renderSeq;

        // No business scene selected: render an empty transparent canvas
        if (!urlKey && sid === 0) {
            reconcileStage(
                { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] },
                '',
                0
            );
            return Promise.resolve();
        }

        const queryRef = urlKey || sid;
        return Dambo.config.getEntryForScene(queryRef, 'layout').then(
            function (entry) {
                if (seq !== renderSeq) return;
                if (!entry || entry.source !== 'scene_override' || !entry.value) {
                    reconcileStage(
                        { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] },
                        urlKey,
                        urlKey || sid
                    );
                    return;
                }
                const layout = normalizeLayout(entry.value);
                reconcileStage(layout, urlKey, urlKey || sid);
            },
            function (err) {
                console.error('[canvas] failed to load scene layout:', err);
            }
        );
    }

    function scheduleReload(sceneRef) {
        if (reloadTimer !== null) {
            clearTimeout(reloadTimer);
        }
        reloadTimer = setTimeout(function () {
            reloadTimer = null;
            const matched = findSceneInDir(sceneRef);
            if (!matched && sceneRef && String(sceneRef) !== '0') {
                refreshSceneDirectory().then(function () {
                    loadAndRenderScene(sceneRef);
                });
                return;
            }
            loadAndRenderScene(sceneRef);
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
                const evSlug = ev && typeof ev.scene_slug === 'string' ? ev.scene_slug.trim().toLowerCase() : '';
                const curKey = targetSceneUrlKey.toLowerCase();
                const matchesId = targetSceneId > 0 && evScene === targetSceneId;
                const matchesSlug = Boolean(evSlug && curKey && evSlug === curKey);
                if ((targetSceneId > 0 || targetSceneUrlKey) && (evScene === null || matchesId || matchesSlug)) {
                    scheduleReload(targetSceneUrlKey || targetSceneId);
                }
            });
        } catch (err) {
            console.warn('[canvas] watchAllScenes unavailable:', err);
        }

        // Desktop transparent overlay: sync `/canvas/?scene=<slug_or_id>` in-place when active scene switches
        if (isDesktopOverlay && isStaticLocked) {
            window.addEventListener('dambo-active-scene', function (ev) {
                const detail = (ev && ev.detail) || {};
                const nextId = Number(detail.active_scene || 0);
                const explicitKey =
                    typeof detail.scene_url_key === 'string' ? detail.scene_url_key.trim() : '';
                const matched = nextId > 0 ? findSceneInDir(nextId) : null;
                const nextKey = explicitKey || sceneUrlKey(matched) || (nextId > 0 ? String(nextId) : '');
                try {
                    if (window.history && typeof window.history.replaceState === 'function') {
                        const nextUrl = nextKey
                            ? '/canvas/?scene=' + encodeURIComponent(nextKey)
                            : '/canvas/';
                        window.history.replaceState(null, '', nextUrl);
                    }
                } catch (_) {}
                if (nextId !== targetSceneId || nextKey !== targetSceneUrlKey) {
                    scheduleReload(nextKey || nextId);
                }
            });
        }

        // Dynamic follow mode (`/canvas/`): follow global active Scene changes in real time
        if (!isStaticLocked) {
            try {
                Dambo.scene.onActiveChange(function (nextSceneId) {
                    if (Number(nextSceneId || 0) !== targetSceneId) {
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
                            if (Number(activeId || 0) !== targetSceneId) {
                                scheduleReload(activeId);
                            }
                        },
                        function () {}
                    );
                }
            });
        }

        Promise.all([refreshPluginRoutes(), refreshSceneDirectory()]).then(function () {
            if (isStaticLocked) {
                return loadAndRenderScene(explicitSceneKey);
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
