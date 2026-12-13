const { clamp, roundTo, normalizeHexColor } = Dambo.utils;

export const DEFAULT_WIDTH = 1920;
export const DEFAULT_HEIGHT = 1080;
export const MIN_LAYER_SIZE = 40;
export const MIN_CANVAS_RES = 320;
export const MAX_CANVAS_RES = 7680;
export const ALLOWED_BLEND_MODES = new Set(['normal', 'screen', 'multiply', 'overlay', 'lighten', 'darken', 'color-dodge']);
export const FILTER_DEFAULTS = {
    enabled: false, blur: 0, brightness: 100, contrast: 100, saturate: 100, hue_rotate: 0,
    grayscale: 0, sepia: 0, invert: 0, drop_shadow_blur: 0, drop_shadow_x: 0, drop_shadow_y: 4,
    drop_shadow_color: '#000000', blend_mode: 'normal',
};

export function isSelfCanvasId(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return s === 'canvas' || s === 'scene';
}

export function sceneUrlKey(sc) {
    if (!sc) return '';
    const key = String(sc.url_key || sc.slug || '').trim();
    return key || (Number(sc.id || 0) > 0 ? String(sc.id) : '');
}

export function findSceneByRef(list, ref) {
    const raw = String(ref ?? '').trim();
    if (!raw || !Array.isArray(list)) return null;
    if (/^\d+$/.test(raw)) {
        const n = Number(raw);
        return n > 0 ? (list.find((s) => Number(s.id) === n) || null) : null;
    }
    const lower = raw.toLowerCase();
    return list.find((s) =>
        String(s.slug || '').trim().toLowerCase() === lower ||
        String(s.url_key || '').trim().toLowerCase() === lower
    ) || null;
}

export function normalizeLayerFilters(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const blend = String(o.blend_mode || 'normal').trim().toLowerCase();
    return {
        enabled: Boolean(o.enabled),
        blur: roundTo(clamp(o.blur, 0, 40, 0), 1),
        brightness: Math.round(clamp(o.brightness, 0, 200, 100)),
        contrast: Math.round(clamp(o.contrast, 0, 200, 100)),
        saturate: Math.round(clamp(o.saturate, 0, 200, 100)),
        hue_rotate: Math.round(clamp(o.hue_rotate, -180, 180, 0)),
        grayscale: Math.round(clamp(o.grayscale, 0, 100, 0)),
        sepia: Math.round(clamp(o.sepia, 0, 100, 0)),
        invert: Math.round(clamp(o.invert, 0, 100, 0)),
        drop_shadow_blur: Math.round(clamp(o.drop_shadow_blur, 0, 60, 0)),
        drop_shadow_x: Math.round(clamp(o.drop_shadow_x, -40, 40, 0)),
        drop_shadow_y: Math.round(clamp(o.drop_shadow_y, -40, 40, 4)),
        drop_shadow_color: normalizeHexColor(o.drop_shadow_color, '#000000'),
        blend_mode: ALLOWED_BLEND_MODES.has(blend) ? blend : 'normal',
    };
}

export function buildLayerFilterCss(f) {
    if (!f || !f.enabled) return '';
    const p = [];
    if (f.blur > 0) p.push(`blur(${f.blur}px)`);
    if (f.brightness !== 100) p.push(`brightness(${f.brightness}%)`);
    if (f.contrast !== 100) p.push(`contrast(${f.contrast}%)`);
    if (f.saturate !== 100) p.push(`saturate(${f.saturate}%)`);
    if (f.hue_rotate !== 0) p.push(`hue-rotate(${f.hue_rotate}deg)`);
    if (f.grayscale > 0) p.push(`grayscale(${f.grayscale}%)`);
    if (f.sepia > 0) p.push(`sepia(${f.sepia}%)`);
    if (f.invert > 0) p.push(`invert(${f.invert}%)`);
    if (f.drop_shadow_blur > 0) p.push(`drop-shadow(${f.drop_shadow_x}px ${f.drop_shadow_y}px ${f.drop_shadow_blur}px ${f.drop_shadow_color})`);
    return p.join(' ');
}

export function normalizeLayout(raw, { generateId, includeLocked = false } = {}) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const res = obj.resolution && typeof obj.resolution === 'object' ? obj.resolution : {};
    const seen = new Set();
    const layers = [];
    (Array.isArray(obj.layers) ? obj.layers : []).forEach((item, i) => {
        if (!item || typeof item !== 'object') return;
        const id = String(item.id || '').trim() || (typeof generateId === 'function' ? generateId() : '');
        const pluginId = String(item.plugin_id || '').trim();
        if (!id || !pluginId || isSelfCanvasId(pluginId) || seen.has(id)) return;
        seen.add(id);
        const layer = {
            id, plugin_id: pluginId, name: String(item.name || pluginId).trim().slice(0, 64),
            x: Math.round(clamp(item.x, -MAX_CANVAS_RES, MAX_CANVAS_RES, 0)),
            y: Math.round(clamp(item.y, -MAX_CANVAS_RES, MAX_CANVAS_RES, 0)),
            width: Math.round(clamp(item.width, MIN_LAYER_SIZE, MAX_CANVAS_RES, 480)),
            height: Math.round(clamp(item.height, MIN_LAYER_SIZE, MAX_CANVAS_RES, 360)),
            z_index: Math.round(clamp(item.z_index, 0, 9999, i + 1)),
            scale: roundTo(clamp(item.scale, 0.1, 4, 1), 3),
            opacity: roundTo(clamp(item.opacity, 0, 1, 1), 3),
            visible: item.visible !== false,
            use_default_params: Boolean(item.use_default_params),
            filters: normalizeLayerFilters(item.filters),
        };
        if (includeLocked) layer.locked = Boolean(item.locked);
        layers.push(layer);
    });
    return {
        resolution: {
            width: Math.round(clamp(res.width, MIN_CANVAS_RES, MAX_CANVAS_RES, DEFAULT_WIDTH)),
            height: Math.round(clamp(res.height, MIN_CANVAS_RES, MAX_CANVAS_RES, DEFAULT_HEIGHT)),
        },
        layers,
    };
}
