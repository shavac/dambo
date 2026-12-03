(function () {
    'use strict';

    const stageEl = document.getElementById('bg-stage');

    /**
     * Reuse DOM nodes keyed by `item.id` so live parameter tweaks never reload images or reset GIF/APNG playback.
     * @type {Map<string, { wrapEl: HTMLDivElement, imgEl: HTMLImageElement, src: string }>}
     */
    const mountedNodes = new Map();

    let currentState = {
        mode: 'stack',
        items: [],
        slideshow: { interval_sec: 8, transition_ms: 600 },
        style: { bg_color: 'transparent', brightness: 1, opacity: 1, border_radius: 0 },
    };
    let activeSlideId = null;
    let slideTimer = null;
    let reloadTimer = null;
    let loadSeq = 0;

    function clampNum(val, min, max, fallback) {
        const n = Number(val);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    function sanitizeColor(raw) {
        if (typeof raw !== 'string') return 'transparent';
        const trimmed = raw.trim();
        if (!trimmed || trimmed.toLowerCase() === 'transparent') return 'transparent';
        if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
        if (
            /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(
                trimmed
            )
        ) {
            return trimmed;
        }
        return 'transparent';
    }

    function normalizeFit(raw) {
        if (raw === 'contain' || raw === 'fill') return raw;
        return 'cover';
    }

    function normalizeConfig(raw) {
        const cfg = raw && typeof raw === 'object' ? raw : {};
        const mode = cfg.mode === 'slideshow' ? 'slideshow' : 'stack';
        const rawItems = Array.isArray(cfg.items) ? cfg.items : [];
        const items = [];
        const seenIds = new Set();

        for (let i = 0; i < rawItems.length && items.length < 32; i++) {
            const it = rawItems[i];
            if (!it || typeof it !== 'object') continue;
            const id = String(it.id || '').trim();
            const safeUrl = Dambo.assets.url(it.asset_url);
            if (!id || !safeUrl || seenIds.has(id)) continue;
            seenIds.add(id);
            items.push({
                id: id,
                name: String(it.name || '').trim(),
                asset_url: safeUrl,
                enabled: it.enabled !== false,
                fit: normalizeFit(it.fit),
                offset_x: clampNum(it.offset_x, -100, 100, 0),
                offset_y: clampNum(it.offset_y, -100, 100, 0),
                scale: clampNum(it.scale, 0.1, 5, 1),
                opacity: clampNum(it.opacity, 0, 1, 1),
                blur: clampNum(it.blur, 0, 60, 0),
            });
        }

        const rawSlide = cfg.slideshow && typeof cfg.slideshow === 'object' ? cfg.slideshow : {};
        const slideshow = {
            interval_sec: clampNum(rawSlide.interval_sec, 1, 3600, 8),
            transition_ms: Math.round(clampNum(rawSlide.transition_ms, 0, 5000, 600)),
        };

        const rawStyle = cfg.style && typeof cfg.style === 'object' ? cfg.style : {};
        const style = {
            bg_color: sanitizeColor(rawStyle.bg_color),
            brightness: clampNum(rawStyle.brightness, 0, 2, 1),
            opacity: clampNum(rawStyle.opacity, 0, 1, 1),
            border_radius: Math.round(clampNum(rawStyle.border_radius, 0, 200, 0)),
        };

        return {
            mode: mode,
            items: items,
            slideshow: slideshow,
            style: style,
        };
    }

    function clearSlideTimer() {
        if (slideTimer !== null) {
            clearInterval(slideTimer);
            slideTimer = null;
        }
    }

    function applyStageStyle(style) {
        if (!stageEl) return;
        stageEl.style.backgroundColor = style.bg_color;
        stageEl.style.opacity = String(style.opacity);
        stageEl.style.borderRadius = style.border_radius > 0 ? style.border_radius + 'px' : '';
        stageEl.style.filter =
            Math.abs(style.brightness - 1) > 0.001
                ? 'brightness(' + style.brightness + ')'
                : '';
    }

    function applyItemStyles(node, item, idx, isSlideshow, isActiveSlide, transitionMs) {
        const wrapEl = node.wrapEl;
        const imgEl = node.imgEl;

        imgEl.style.objectFit = item.fit;
        const hasTransform =
            Math.abs(item.offset_x) > 0.001 ||
            Math.abs(item.offset_y) > 0.001 ||
            Math.abs(item.scale - 1) > 0.001;
        imgEl.style.transform = hasTransform
            ? 'translate(' + item.offset_x + '%, ' + item.offset_y + '%) scale(' + item.scale + ')'
            : '';
        imgEl.style.filter = item.blur > 0.01 ? 'blur(' + item.blur + 'px)' : '';

        if (isSlideshow) {
            wrapEl.style.transition =
                transitionMs > 0 ? 'opacity ' + transitionMs + 'ms ease' : 'none';
            wrapEl.style.zIndex = isActiveSlide ? '2' : '1';
            wrapEl.style.opacity = isActiveSlide ? String(item.opacity) : '0';
        } else {
            wrapEl.style.transition = 'none';
            wrapEl.style.zIndex = String(idx + 1);
            wrapEl.style.opacity = String(item.opacity);
        }
    }

    function renderState() {
        if (!stageEl) return;
        applyStageStyle(currentState.style);

        const enabledItems = currentState.items.filter(function (it) {
            return it.enabled;
        });
        const isSlideshow = currentState.mode === 'slideshow';
        const transitionMs = currentState.slideshow.transition_ms;

        if (isSlideshow) {
            const hasCurrent =
                activeSlideId !== null &&
                enabledItems.some(function (it) {
                    return it.id === activeSlideId;
                });
            if (!hasCurrent) {
                activeSlideId = enabledItems.length > 0 ? enabledItems[0].id : null;
            }
        } else {
            activeSlideId = null;
        }

        const nextIds = new Set();
        for (let i = 0; i < enabledItems.length; i++) {
            const item = enabledItems[i];
            nextIds.add(item.id);
            let node = mountedNodes.get(item.id);
            if (!node) {
                const wrapEl = document.createElement('div');
                wrapEl.className = 'bg-layer';
                wrapEl.dataset.itemId = item.id;

                const imgEl = document.createElement('img');
                imgEl.className = 'bg-img';
                imgEl.alt = '';
                imgEl.decoding = 'async';
                imgEl.src = item.asset_url;

                wrapEl.appendChild(imgEl);
                stageEl.appendChild(wrapEl);
                node = { wrapEl: wrapEl, imgEl: imgEl, src: item.asset_url };
                mountedNodes.set(item.id, node);
            } else if (node.src !== item.asset_url) {
                node.src = item.asset_url;
                node.imgEl.src = item.asset_url;
            }
            applyItemStyles(
                node,
                item,
                i,
                isSlideshow,
                isSlideshow && item.id === activeSlideId,
                transitionMs
            );
        }

        mountedNodes.forEach(function (node, id) {
            if (!nextIds.has(id)) {
                if (node.wrapEl && node.wrapEl.parentNode) {
                    node.wrapEl.parentNode.removeChild(node.wrapEl);
                }
                mountedNodes.delete(id);
            }
        });

        restartSlideshowTimer(enabledItems);
    }

    function restartSlideshowTimer(enabledItems) {
        clearSlideTimer();
        if (currentState.mode !== 'slideshow' || enabledItems.length <= 1) {
            return;
        }
        const intervalMs = Math.max(1000, Math.round(currentState.slideshow.interval_sec * 1000));
        slideTimer = setInterval(function () {
            const activeList = currentState.items.filter(function (it) {
                return it.enabled;
            });
            if (activeList.length <= 1) {
                clearSlideTimer();
                return;
            }
            const curIdx = activeList.findIndex(function (it) {
                return it.id === activeSlideId;
            });
            const nextIdx = curIdx >= 0 ? (curIdx + 1) % activeList.length : 0;
            activeSlideId = activeList[nextIdx].id;
            const transitionMs = currentState.slideshow.transition_ms;
            for (let i = 0; i < activeList.length; i++) {
                const it = activeList[i];
                const node = mountedNodes.get(it.id);
                if (node) {
                    applyItemStyles(node, it, i, true, it.id === activeSlideId, transitionMs);
                }
            }
        }, intervalMs);
    }

    function loadAndApplyConfig() {
        const mySeq = ++loadSeq;
        return Dambo.config.get().then(
            function (cfg) {
                if (mySeq !== loadSeq) return;
                currentState = normalizeConfig(cfg);
                renderState();
            },
            function () {
                // Keep previous state on transient network error
            }
        );
    }

    function scheduleReload() {
        if (reloadTimer !== null) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(function () {
            reloadTimer = null;
            loadAndApplyConfig();
        }, 40);
    }

    Dambo.config.watch(scheduleReload);
    window.addEventListener('beforeunload', clearSlideTimer);
    loadAndApplyConfig();
})();
