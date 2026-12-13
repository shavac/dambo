import { applyLayerStyle, normalizeConfig, syncStageDom } from './shared.js';

const stageEl = document.getElementById('bg-stage');
const mountedNodes = new Map();
let currentState = normalizeConfig({}), activeSlideId = null, slideTimer = null, reloadTimer = null, loadSeq = 0;

const clearSlideTimer = () => { if (slideTimer !== null) { clearInterval(slideTimer); slideTimer = null; } };

function renderState() {
    if (!stageEl) return;
    const enabled = currentState.items.filter((it) => it.enabled), isSlide = currentState.mode === 'slideshow';
    activeSlideId = isSlide ? (enabled.some((it) => it.id === activeSlideId) ? activeSlideId : (enabled[0]?.id || null)) : null;
    syncStageDom(stageEl, mountedNodes, currentState, activeSlideId, { layerClass: 'bg-layer', imgClass: 'bg-img', videoClass: 'bg-video' });
    clearSlideTimer();
    if (isSlide && enabled.length > 1) {
        slideTimer = setInterval(() => {
            const list = currentState.items.filter((it) => it.enabled);
            if (list.length <= 1) return clearSlideTimer();
            const cur = list.findIndex((it) => it.id === activeSlideId);
            activeSlideId = list[cur >= 0 ? (cur + 1) % list.length : 0].id;
            list.forEach((it, i) => { const n = mountedNodes.get(it.id); if (n) applyLayerStyle(n, it, i, true, it.id === activeSlideId, currentState.slideshow.transition_ms); });
        }, Math.max(1000, Math.round(currentState.slideshow.interval_sec * 1000)));
    }
}

function loadAndApplyConfig() {
    const seq = ++loadSeq;
    return Dambo.config.get().then((cfg) => { if (seq === loadSeq) { currentState = normalizeConfig(cfg); renderState(); } }, () => {});
}

Dambo.config.watch(() => { if (reloadTimer) clearTimeout(reloadTimer); reloadTimer = setTimeout(() => { reloadTimer = null; loadAndApplyConfig(); }, 40); });
window.addEventListener('beforeunload', clearSlideTimer);
loadAndApplyConfig();
