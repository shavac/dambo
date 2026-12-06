(function () {
    'use strict';

    const { clamp, el } = Dambo.utils;
    const stageEl = document.getElementById('bg-stage');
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

    function sanitizeColor(raw) {
        if (typeof raw !== 'string') return 'transparent';
        const s = raw.trim();
        if (!s || s.toLowerCase() === 'transparent') return 'transparent';
        if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
        if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(s)) return s;
        return 'transparent';
    }

    function normalizeConfig(raw) {
        const cfg = raw && typeof raw === 'object' ? raw : {};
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
                id,
                name: String(it.name || '').trim(),
                asset_url: safeUrl,
                enabled: it.enabled !== false,
                fit: it.fit === 'contain' || it.fit === 'fill' ? it.fit : 'cover',
                offset_x: clamp(it.offset_x, -100, 100, 0),
                offset_y: clamp(it.offset_y, -100, 100, 0),
                scale: clamp(it.scale, 0.1, 5, 1),
                opacity: clamp(it.opacity, 0, 1, 1),
                blur: clamp(it.blur, 0, 60, 0),
            });
        }

        const rawSlide = cfg.slideshow && typeof cfg.slideshow === 'object' ? cfg.slideshow : {};
        const rawStyle = cfg.style && typeof cfg.style === 'object' ? cfg.style : {};
        return {
            mode: cfg.mode === 'slideshow' ? 'slideshow' : 'stack',
            items,
            slideshow: {
                interval_sec: clamp(rawSlide.interval_sec, 1, 3600, 8),
                transition_ms: Math.round(clamp(rawSlide.transition_ms, 0, 5000, 600)),
            },
            style: {
                bg_color: sanitizeColor(rawStyle.bg_color),
                brightness: clamp(rawStyle.brightness, 0, 2, 1),
                opacity: clamp(rawStyle.opacity, 0, 1, 1),
                border_radius: Math.round(clamp(rawStyle.border_radius, 0, 200, 0)),
            },
        };
    }

    function clearSlideTimer() {
        if (slideTimer !== null) {
            clearInterval(slideTimer);
            slideTimer = null;
        }
    }

    function isVideoUrl(url) {
        return typeof url === 'string' && /\.(mp4|webm|mov)(?:[?#]|$)/i.test(url);
    }

    function createMediaElement(url, isVideo) {
        if (isVideo) {
            const videoEl = el('video', {
                className: 'bg-video',
                src: url,
                autoplay: true,
                loop: true,
                muted: true,
                playsInline: true,
                preload: 'auto',
            });
            videoEl.muted = true;
            videoEl.defaultMuted = true;
            videoEl.playsInline = true;
            videoEl.disablePictureInPicture = true;
            videoEl.setAttribute('muted', '');
            videoEl.setAttribute('playsinline', '');
            videoEl.setAttribute('autoplay', '');
            videoEl.setAttribute('loop', '');
            return videoEl;
        }
        return el('img', { className: 'bg-img', alt: '', decoding: 'async', src: url });
    }

    function disposeNode(node) {
        if (!node) return;
        if (node.isVideo && node.mediaEl) {
            try {
                node.mediaEl.pause();
                node.mediaEl.removeAttribute('src');
                node.mediaEl.load();
            } catch (_) {}
        }
        node.wrapEl?.parentNode?.removeChild(node.wrapEl);
    }

    function syncVideoPlayback(node, shouldPlay) {
        if (!node || !node.isVideo || !node.mediaEl) return;
        if (shouldPlay) {
            if (node.mediaEl.paused) {
                node.mediaEl.play().catch(() => {});
            }
        } else if (!node.mediaEl.paused) {
            node.mediaEl.pause();
        }
    }

    function applyItemStyles(node, item, idx, isSlideshow, isActiveSlide, transitionMs) {
        const { wrapEl, mediaEl } = node;
        mediaEl.style.objectFit = item.fit;
        const hasTx = Math.abs(item.offset_x) > 0.001 || Math.abs(item.offset_y) > 0.001 || Math.abs(item.scale - 1) > 0.001;
        mediaEl.style.transform = hasTx ? `translate(${item.offset_x}%, ${item.offset_y}%) scale(${item.scale})` : '';
        mediaEl.style.filter = item.blur > 0.01 ? `blur(${item.blur}px)` : '';
        wrapEl.style.transition = isSlideshow && transitionMs > 0 ? `opacity ${transitionMs}ms ease` : 'none';
        wrapEl.style.zIndex = isSlideshow ? (isActiveSlide ? '2' : '1') : String(idx + 1);
        wrapEl.style.opacity = isSlideshow ? (isActiveSlide ? String(item.opacity) : '0') : String(item.opacity);
        syncVideoPlayback(node, !isSlideshow || isActiveSlide);
    }

    function renderState() {
        if (!stageEl) return;
        const { style, mode, slideshow } = currentState;
        stageEl.style.backgroundColor = style.bg_color;
        stageEl.style.opacity = String(style.opacity);
        stageEl.style.borderRadius = style.border_radius > 0 ? `${style.border_radius}px` : '';
        stageEl.style.filter = Math.abs(style.brightness - 1) > 0.001 ? `brightness(${style.brightness})` : '';

        const enabledItems = currentState.items.filter((it) => it.enabled);
        const isSlideshow = mode === 'slideshow';
        const transitionMs = slideshow.transition_ms;

        if (isSlideshow) {
            if (!activeSlideId || !enabledItems.some((it) => it.id === activeSlideId)) {
                activeSlideId = enabledItems.length > 0 ? enabledItems[0].id : null;
            }
        } else {
            activeSlideId = null;
        }

        const nextIds = new Set();
        enabledItems.forEach((item, i) => {
            nextIds.add(item.id);
            const wantVideo = isVideoUrl(item.asset_url);
            let node = mountedNodes.get(item.id);
            if (!node || node.isVideo !== wantVideo) {
                if (node) {
                    disposeNode(node);
                }
                const mediaEl = createMediaElement(item.asset_url, wantVideo);
                const wrapEl = el('div', { className: 'bg-layer', dataset: { itemId: item.id } }, mediaEl);
                stageEl.appendChild(wrapEl);
                node = { wrapEl, mediaEl, src: item.asset_url, isVideo: wantVideo };
                mountedNodes.set(item.id, node);
            } else if (node.src !== item.asset_url) {
                node.src = item.asset_url;
                node.mediaEl.src = item.asset_url;
                if (node.isVideo) {
                    node.mediaEl.load();
                }
            }
            applyItemStyles(node, item, i, isSlideshow, isSlideshow && item.id === activeSlideId, transitionMs);
        });

        mountedNodes.forEach((node, id) => {
            if (!nextIds.has(id)) {
                disposeNode(node);
                mountedNodes.delete(id);
            }
        });

        clearSlideTimer();
        if (isSlideshow && enabledItems.length > 1) {
            const intervalMs = Math.max(1000, Math.round(slideshow.interval_sec * 1000));
            slideTimer = setInterval(() => {
                const activeList = currentState.items.filter((it) => it.enabled);
                if (activeList.length <= 1) return clearSlideTimer();
                const curIdx = activeList.findIndex((it) => it.id === activeSlideId);
                activeSlideId = activeList[curIdx >= 0 ? (curIdx + 1) % activeList.length : 0].id;
                activeList.forEach((it, i) => {
                    const node = mountedNodes.get(it.id);
                    if (node) applyItemStyles(node, it, i, true, it.id === activeSlideId, currentState.slideshow.transition_ms);
                });
            }, intervalMs);
        }
    }

    function loadAndApplyConfig() {
        const mySeq = ++loadSeq;
        return Dambo.config.get().then(
            (cfg) => {
                if (mySeq !== loadSeq) return;
                currentState = normalizeConfig(cfg);
                renderState();
            },
            () => {}
        );
    }

    function scheduleReload() {
        if (reloadTimer !== null) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
            reloadTimer = null;
            loadAndApplyConfig();
        }, 40);
    }

    Dambo.config.watch(scheduleReload);
    window.addEventListener('beforeunload', clearSlideTimer);
    loadAndApplyConfig();
})();
