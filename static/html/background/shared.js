export const MAX_ITEMS = 32;

const { el, clamp, roundTo, normalizeHexColor, hexToRgba } = Dambo.utils;

export const isVideoAsset = (a) => {
    if (!a) return false;
    if (typeof a === 'object') return /^video\//i.test(String(a.mime || '')) || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(String(a.url || ''));
    return /\.(mp4|webm|mov)(?:[?#]|$)/i.test(String(a));
};

export const generateItemId = () =>
    crypto?.randomUUID ? 'img-' + crypto.randomUUID().slice(0, 12) : 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);

export function parseRgbaOrHex(raw) {
    const s = String(raw || '').trim();
    if (!s || s.toLowerCase() === 'transparent') return { transparent: true, hex: '#0f172a', alpha: 0 };
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return { transparent: false, hex: s.toLowerCase(), alpha: 1 };
    const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(s);
    if (m) {
        const hex = '#' + [m[1], m[2], m[3]].map((c) => Math.min(255, Number(c)).toString(16).padStart(2, '0')).join('');
        const a = m[4] !== undefined ? clamp(m[4], 0, 1, 1) : 1;
        return { transparent: a <= 0.001, hex, alpha: a };
    }
    return { transparent: true, hex: '#0f172a', alpha: 0 };
}

export function hexAndAlphaToCss(hex, alpha, isTransparent) {
    if (isTransparent || alpha <= 0.001) return 'transparent';
    const clean = normalizeHexColor(hex, '#0f172a');
    return alpha >= 0.999 ? clean : hexToRgba(clean, roundTo(alpha, 2));
}

export function normalizeConfig(raw) {
    const cfg = raw && typeof raw === 'object' ? raw : {};
    const rawItems = Array.isArray(cfg.items) ? cfg.items : [];
    const items = [], seen = new Set();
    for (let i = 0; i < rawItems.length && items.length < MAX_ITEMS; i++) {
        const it = rawItems[i];
        if (!it || typeof it !== 'object') continue;
        const id = String(it.id || '').trim() || generateItemId();
        const safeUrl = Dambo.assets.url(it.asset_url);
        if (!safeUrl || seen.has(id)) continue;
        seen.add(id);
        items.push({
            id, name: String(it.name || '').trim().slice(0, 128), asset_url: safeUrl, enabled: it.enabled !== false,
            fit: it.fit === 'contain' || it.fit === 'fill' ? it.fit : 'cover',
            offset_x: roundTo(clamp(it.offset_x, -100, 100, 0), 2), offset_y: roundTo(clamp(it.offset_y, -100, 100, 0), 2),
            scale: roundTo(clamp(it.scale, 0.1, 5, 1), 3), opacity: roundTo(clamp(it.opacity, 0, 1, 1), 3),
            blur: roundTo(clamp(it.blur, 0, 60, 0), 2),
        });
    }
    const rs = cfg.slideshow && typeof cfg.slideshow === 'object' ? cfg.slideshow : {};
    const st = cfg.style && typeof cfg.style === 'object' ? cfg.style : {};
    const pc = parseRgbaOrHex(st.bg_color);
    return {
        mode: cfg.mode === 'slideshow' ? 'slideshow' : 'stack', items,
        slideshow: { interval_sec: roundTo(clamp(rs.interval_sec, 1, 3600, 8), 1), transition_ms: Math.round(clamp(rs.transition_ms, 0, 5000, 600)) },
        style: {
            bg_color: hexAndAlphaToCss(pc.hex, pc.alpha, pc.transparent),
            brightness: roundTo(clamp(st.brightness, 0, 2, 1), 3), opacity: roundTo(clamp(st.opacity, 0, 1, 1), 3),
            border_radius: Math.round(clamp(st.border_radius, 0, 200, 0)),
        },
    };
}

export function createMediaEl(url, { isVideo, className, alt = '', play = true }) {
    if (!isVideo) return el('img', { className, src: url, alt, decoding: 'async', loading: play ? undefined : 'lazy' });
    const v = el('video', { className, src: url, muted: true, playsInline: true, preload: play ? 'auto' : 'metadata', ...(play ? { autoplay: true, loop: true } : {}) });
    Object.assign(v, { muted: true, defaultMuted: true, playsInline: true, disablePictureInPicture: true });
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    if (play) { v.setAttribute('autoplay', ''); v.setAttribute('loop', ''); }
    return v;
}

export function disposeStageNode(node) {
    if (!node) return;
    if (node.isVideo && node.mediaEl) { try { node.mediaEl.pause(); node.mediaEl.removeAttribute('src'); node.mediaEl.load(); } catch (_) {} }
    node.wrapEl?.remove();
}

export function applyLayerStyle(node, item, idx, isSlideshow, isActiveSlide, transitionMs) {
    const { wrapEl, mediaEl } = node;
    mediaEl.style.objectFit = item.fit;
    const hasTx = Math.abs(item.offset_x) > 0.001 || Math.abs(item.offset_y) > 0.001 || Math.abs(item.scale - 1) > 0.001;
    mediaEl.style.transform = hasTx ? `translate(${item.offset_x}%, ${item.offset_y}%) scale(${item.scale})` : '';
    mediaEl.style.filter = item.blur > 0.01 ? `blur(${item.blur}px)` : '';
    wrapEl.style.transition = isSlideshow && transitionMs > 0 ? `opacity ${transitionMs}ms ease` : 'none';
    wrapEl.style.zIndex = isSlideshow ? (isActiveSlide ? '2' : '1') : String(idx + 1);
    wrapEl.style.opacity = isSlideshow ? (isActiveSlide ? String(item.opacity) : '0') : String(item.opacity);
    if (node.isVideo && mediaEl) {
        if (!isSlideshow || isActiveSlide) { if (mediaEl.paused) mediaEl.play().catch(() => {}); }
        else if (!mediaEl.paused) mediaEl.pause();
    }
}

export function syncStageDom(stageEl, mountedNodes, state, activeSlideId, { layerClass, imgClass, videoClass }) {
    const { style, mode, slideshow } = state;
    stageEl.style.backgroundColor = style.bg_color;
    stageEl.style.opacity = String(style.opacity);
    stageEl.style.borderRadius = style.border_radius > 0 ? `${style.border_radius}px` : '';
    stageEl.style.filter = Math.abs(style.brightness - 1) > 0.001 ? `brightness(${style.brightness})` : '';
    const enabled = state.items.filter((it) => it.enabled), isSlide = mode === 'slideshow', nextIds = new Set();
    enabled.forEach((item, i) => {
        nextIds.add(item.id);
        const wantVideo = isVideoAsset(item.asset_url);
        let node = mountedNodes.get(item.id);
        if (!node || node.isVideo !== wantVideo) {
            if (node) disposeStageNode(node);
            const mediaEl = createMediaEl(item.asset_url, { isVideo: wantVideo, className: wantVideo ? videoClass : imgClass, play: true });
            const wrapEl = el('div', { className: layerClass, dataset: { itemId: item.id } }, mediaEl);
            stageEl.appendChild(wrapEl);
            node = { wrapEl, mediaEl, src: item.asset_url, isVideo: wantVideo };
            mountedNodes.set(item.id, node);
        } else if (node.src !== item.asset_url) {
            node.src = item.asset_url; node.mediaEl.src = item.asset_url;
            if (node.isVideo) node.mediaEl.load();
        }
        applyLayerStyle(node, item, i, isSlide, isSlide && item.id === activeSlideId, slideshow.transition_ms);
    });
    mountedNodes.forEach((node, id) => { if (!nextIds.has(id)) { disposeStageNode(node); mountedNodes.delete(id); } });
    return enabled;
}
