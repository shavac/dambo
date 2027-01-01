import { getStroke, traceOutlineOnContext } from './perfect-freehand.mjs';

export const TOPIC_OPS = 'board-ops';
export const STORE_BOARDS_NS = 'boards';
export const STORE_SAVES_NS = 'saves';
export const MAX_BOARD_ITEMS = 300;
export const MAX_SAVE_SLOTS = 40;
export const MAX_POINTS_PER_STROKE = 600;
export const BASE_REF_HEIGHT = 1080;

export const ASPECT_RATIOS = {
    '16:9': 16 / 9,
    '9:16': 9 / 16,
    '4:3': 4 / 3,
    '1:1': 1,
    free: 0,
};

export const COLOR_PALETTE = [
    '#ffffff', '#facc15', '#fb7185', '#ef4444',
    '#38bdf8', '#22c55e', '#c084fc', '#111827',
];

export const DEFAULTS = {
    display_mode: 'persistent',
    fade_delay_sec: 6,
    fade_duration_sec: 1.2,
    aspect_ratio: '16:9',
    bg_mode: 'transparent',
    bg_color: '#0f172a',
    bg_opacity: 0.3,
    bg_image_url: '',
    bg_image_fit: 'contain',
    text_outline: true,
    default_color: '#ffffff',
    default_size: 6,
};

export const CONFIG_KEYS = Object.keys(DEFAULTS);

const clampNum = (v, min, max, fb) => Dambo.utils.clamp(v, min, max, fb);
const normHex = (raw, fb = '#ffffff') => Dambo.utils.normalizeHexColor(raw, fb);
export const round4 = (v) => Dambo.utils.roundTo(v, 4);

export function normalizeConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const mode = src.display_mode === 'fade' ? 'fade' : 'persistent';
    const ratio = Object.prototype.hasOwnProperty.call(ASPECT_RATIOS, src.aspect_ratio) ? src.aspect_ratio : DEFAULTS.aspect_ratio;
    const bgMode = ['transparent', 'color', 'image'].includes(src.bg_mode) ? src.bg_mode : DEFAULTS.bg_mode;
    const bgFit = ['contain', 'cover', 'fill'].includes(src.bg_image_fit) ? src.bg_image_fit : DEFAULTS.bg_image_fit;
    const rawBgUrl = typeof src.bg_image_url === 'string' ? src.bg_image_url.trim().slice(0, 256) : '';
    const safeBgUrl = typeof globalThis !== 'undefined' && globalThis.Dambo?.assets?.url
        ? globalThis.Dambo.assets.url(rawBgUrl)
        : rawBgUrl;
    return {
        display_mode: mode,
        fade_delay_sec: Math.round(clampNum(src.fade_delay_sec, 1, 60, DEFAULTS.fade_delay_sec)),
        fade_duration_sec: Math.round(clampNum(src.fade_duration_sec, 0.3, 5, DEFAULTS.fade_duration_sec) * 10) / 10,
        aspect_ratio: ratio,
        bg_mode: bgMode,
        bg_color: normHex(src.bg_color, DEFAULTS.bg_color),
        bg_opacity: clampNum(src.bg_opacity, 0, 1, DEFAULTS.bg_opacity),
        bg_image_url: safeBgUrl,
        bg_image_fit: bgFit,
        text_outline: src.text_outline !== undefined ? Boolean(src.text_outline) : DEFAULTS.text_outline,
        default_color: normHex(src.default_color, DEFAULTS.default_color),
        default_size: Math.round(clampNum(src.default_size, 2, 24, DEFAULTS.default_size)),
    };
}

// Each view owns a loader. Compare image identity as the URL can change A → B → A.
export function createBackgroundLoader(redraw) {
    let source = '', pending = null, image = null;
    return {
        get image() { return image; },
        sync(config) {
            const url = config.bg_mode === 'image' ? config.bg_image_url : '';
            if (url === source) return;
            source = url;
            if (!url) {
                image = pending = null;
                redraw();
                return;
            }
            const next = new Image();
            pending = next;
            function finish(value) {
                if (pending !== next) return;
                pending = null;
                image = value;
                redraw();
            }
            next.onload = () => finish(next);
            next.onerror = () => finish(null);
            next.src = url;
        },
    };
}

export function renderBoardBackground(ctx, fitRect, cfg, bgImg) {
    if (!ctx || !fitRect || !cfg) return;
    const opacity = clampNum(cfg.bg_opacity, 0, 1, DEFAULTS.bg_opacity);
    if (opacity <= 0.001) return;
    const { x, y, width, height } = fitRect;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    ctx.globalAlpha = opacity;
    if (cfg.bg_mode === 'transparent') {
        ctx.fillStyle = '#0a0e18';
        ctx.fillRect(x, y, width, height);
    } else if (cfg.bg_mode === 'color') {
        ctx.fillStyle = normHex(cfg.bg_color, DEFAULTS.bg_color);
        ctx.fillRect(x, y, width, height);
    } else if (cfg.bg_mode === 'image' && bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
        const iw = bgImg.naturalWidth, ih = bgImg.naturalHeight;
        if (cfg.bg_image_fit === 'fill') {
            ctx.drawImage(bgImg, x, y, width, height);
        } else {
            const ir = iw / ih, fr = width / height;
            let dw, dh;
            if (cfg.bg_image_fit === 'cover') {
                if (ir > fr) { dh = height; dw = height * ir; }
                else { dw = width; dh = width / ir; }
            } else {
                if (ir > fr) { dw = width; dh = width / ir; }
                else { dh = height; dw = height * ir; }
            }
            ctx.drawImage(bgImg, x + (width - dw) / 2, y + (height - dh) / 2, dw, dh);
        }
    }
    ctx.restore();
}

export function boardKeyForPreset(presetName) {
    const clean = String(presetName || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'default';
    return `preset_${clean}`;
}

export function computeFitRect(containerW, containerH, aspectKey) {
    const cw = Math.max(1, Number(containerW) || 1);
    const ch = Math.max(1, Number(containerH) || 1);
    const ratio = ASPECT_RATIOS[aspectKey] || 0;
    if (!ratio || ratio <= 0) {
        return { x: 0, y: 0, width: cw, height: ch };
    }
    let w = cw;
    let h = cw / ratio;
    if (h > ch) {
        h = ch;
        w = ch * ratio;
    }
    return {
        x: Math.round((cw - w) / 2),
        y: Math.round((ch - h) / 2),
        width: Math.max(1, Math.round(w)),
        height: Math.max(1, Math.round(h)),
    };
}

export const DEFAULT_VIEW = { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0 };

export function normalizeView(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
        scaleX: round4(clampNum(src.scaleX, 0.15, 4, 1)),
        scaleY: round4(clampNum(src.scaleY, 0.15, 4, 1)),
        offsetX: round4(clampNum(src.offsetX, -1.5, 1.5, 0)),
        offsetY: round4(clampNum(src.offsetY, -1.5, 1.5, 0)),
    };
}

export function computeViewRect(fitRect, view) {
    const v = normalizeView(view);
    const w = Math.max(1, fitRect.width * v.scaleX);
    const h = Math.max(1, fitRect.height * v.scaleY);
    return {
        x: fitRect.x + (fitRect.width - w) / 2 + v.offsetX * fitRect.width,
        y: fitRect.y + (fitRect.height - h) / 2 + v.offsetY * fitRect.height,
        width: w,
        height: h,
    };
}

export function toNormPoint(clientX, clientY, canvasRect, fitRect, pressure = 0.5) {
    const lx = clientX - canvasRect.left - fitRect.x;
    const ly = clientY - canvasRect.top - fitRect.y;
    return [
        round4(clampNum(lx / fitRect.width, -0.05, 1.05, 0)),
        round4(clampNum(ly / fitRect.height, -0.05, 1.05, 0)),
        round4(clampNum(pressure, 0.05, 1, 0.5)),
    ];
}

export function fromNormPoint(nx, ny, fitRect) {
    return [fitRect.x + nx * fitRect.width, fitRect.y + ny * fitRect.height];
}

/** Ramer-Douglas-Peucker simplification preserving pressure channel */
export function simplifyPoints(points, epsilon = 0.0007) {
    if (!Array.isArray(points) || points.length <= 3) return Array.isArray(points) ? points.slice() : [];
    const sqEps = epsilon * epsilon;
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;

    const stack = [[0, points.length - 1]];
    while (stack.length) {
        const [start, end] = stack.pop();
        let maxDistSq = 0;
        let index = -1;
        const [x1, y1] = points[start];
        const [x2, y2] = points[end];
        const dx = x2 - x1;
        const dy = y2 - y1;
        const segLenSq = dx * dx + dy * dy;

        for (let i = start + 1; i < end; i += 1) {
            const [px, py] = points[i];
            let distSq;
            if (segLenSq === 0) {
                distSq = (px - x1) * (px - x1) + (py - y1) * (py - y1);
            } else {
                const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / segLenSq));
                const projX = x1 + t * dx;
                const projY = y1 + t * dy;
                distSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
            }
            if (distSq > maxDistSq) {
                maxDistSq = distSq;
                index = i;
            }
        }
        if (maxDistSq > sqEps && index !== -1) {
            keep[index] = 1;
            stack.push([start, index], [index, end]);
        }
    }

    const out = [];
    for (let i = 0; i < points.length; i += 1) {
        if (keep[i]) out.push(points[i]);
    }
    if (out.length > MAX_POINTS_PER_STROKE) {
        const stride = Math.ceil(out.length / MAX_POINTS_PER_STROKE);
        return out.filter((_, idx) => idx === 0 || idx === out.length - 1 || idx % stride === 0);
    }
    return out;
}

export function sanitizeItem(raw, fallbackNow = Date.now()) {
    if (!raw || typeof raw !== 'object') return null;
    const kind = String(raw.kind || '');
    const id = String(raw.id || '').trim().slice(0, 64) || `it_${fallbackNow}_${Math.random().toString(36).slice(2, 7)}`;
    const color = normHex(raw.color, '#ffffff');
    const createdAt = Number.isFinite(Number(raw.createdAt)) && Number(raw.createdAt) > 0 ? Number(raw.createdAt) : fallbackNow;
    const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : createdAt;

    if (kind === 'pen' || kind === 'highlighter') {
        if (!Array.isArray(raw.points) || raw.points.length === 0) return null;
        const pts = raw.points
            .slice(0, MAX_POINTS_PER_STROKE)
            .map((p) => (Array.isArray(p) && p.length >= 2
                ? [round4(clampNum(p[0], -0.1, 1.1, 0)), round4(clampNum(p[1], -0.1, 1.1, 0)), round4(clampNum(p[2], 0.05, 1, 0.5))]
                : null))
            .filter(Boolean);
        if (!pts.length) return null;
        return {
            id,
            kind,
            color,
            width: round4(clampNum(raw.width, 0.001, 0.12, 0.006)),
            simulatePressure: raw.simulatePressure !== false,
            points: pts,
            createdAt,
            updatedAt,
        };
    }

    if (kind === 'line' || kind === 'arrow' || kind === 'rect' || kind === 'ellipse') {
        return {
            id,
            kind,
            color,
            width: round4(clampNum(raw.width, 0.001, 0.08, 0.005)),
            x1: round4(clampNum(raw.x1, -0.1, 1.1, 0)),
            y1: round4(clampNum(raw.y1, -0.1, 1.1, 0)),
            x2: round4(clampNum(raw.x2, -0.1, 1.1, 0)),
            y2: round4(clampNum(raw.y2, -0.1, 1.1, 0)),
            createdAt,
            updatedAt,
        };
    }

    if (kind === 'text') {
        const text = String(raw.text || '').trim().slice(0, 300);
        if (!text) return null;
        return {
            id,
            kind: 'text',
            color,
            fontSize: round4(clampNum(raw.fontSize, 0.015, 0.16, 0.042)),
            x: round4(clampNum(raw.x, 0, 1, 0.5)),
            y: round4(clampNum(raw.y, 0, 1, 0.5)),
            text,
            createdAt,
            updatedAt,
        };
    }

    return null;
}

export function sanitizeItems(list, options = {}) {
    if (!Array.isArray(list)) return [];
    const now = options.refreshTimestamp ? Date.now() : null;
    const out = [];
    for (const raw of list) {
        const item = sanitizeItem(raw, now || Date.now());
        if (!item) continue;
        if (now) {
            item.createdAt = now;
            item.updatedAt = now;
        }
        if (options.reId) {
            item.id = `it_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        }
        out.push(item);
    }
    return out.length > MAX_BOARD_ITEMS ? out.slice(out.length - MAX_BOARD_ITEMS) : out;
}

export function computeItemFadeAlpha(item, cfg, nowMs) {
    if (cfg.display_mode !== 'fade') return 1;
    const refTs = Number(item.updatedAt || item.createdAt || nowMs);
    const ageMs = Math.max(0, nowMs - refTs);
    const delayMs = cfg.fade_delay_sec * 1000;
    if (ageMs <= delayMs) return 1;
    const durMs = Math.max(200, cfg.fade_duration_sec * 1000);
    const t = Math.min(1, (ageMs - delayMs) / durMs);
    const eased = 1 - Math.pow(t, 1.6);
    return eased <= 0.005 ? 0 : eased;
}

function drawPenStroke(ctx, item, fitRect, alpha) {
    const pxPts = item.points.map(([nx, ny, p]) => [fitRect.x + nx * fitRect.width, fitRect.y + ny * fitRect.height, p]);
    const sizePx = Math.max(1.5, item.width * fitRect.height);
    const outline = getStroke(pxPts, {
        size: sizePx,
        thinning: 0.55,
        smoothing: 0.5,
        streamline: 0.5,
        simulatePressure: item.simulatePressure !== false,
        start: { cap: true, taper: Math.min(sizePx * 1.1, 14) },
        end: { cap: true, taper: Math.min(sizePx * 1.4, 18) },
        last: true,
    });
    if (!traceOutlineOnContext(ctx, outline)) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = item.color;
    ctx.fill();
    ctx.restore();
}

function drawHighlighterStroke(ctx, item, fitRect, alpha) {
    if (!item.points.length) return;
    const widthPx = Math.max(4, item.width * fitRect.height * 2.8);
    ctx.save();
    ctx.globalAlpha = alpha * 0.36;
    ctx.strokeStyle = item.color;
    ctx.lineWidth = widthPx;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const [sx, sy] = fromNormPoint(item.points[0][0], item.points[0][1], fitRect);
    ctx.moveTo(sx, sy);
    if (item.points.length === 1) {
        ctx.lineTo(sx + 0.1, sy + 0.1);
    } else {
        for (let i = 1; i < item.points.length - 1; i += 1) {
            const [cx, cy] = fromNormPoint(item.points[i][0], item.points[i][1], fitRect);
            const [nx, ny] = fromNormPoint(item.points[i + 1][0], item.points[i + 1][1], fitRect);
            ctx.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
        }
        const last = item.points[item.points.length - 1];
        const [lx, ly] = fromNormPoint(last[0], last[1], fitRect);
        ctx.lineTo(lx, ly);
    }
    ctx.stroke();
    ctx.restore();
}

function drawShape(ctx, item, fitRect, alpha) {
    const [x1, y1] = fromNormPoint(item.x1, item.y1, fitRect);
    const [x2, y2] = fromNormPoint(item.x2, item.y2, fitRect);
    const lw = Math.max(1.5, item.width * fitRect.height);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (item.kind === 'line' || item.kind === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (item.kind === 'arrow') {
            const dx = x2 - x1, dy = y2 - y1;
            const d = Math.hypot(dx, dy);
            if (d > 2) {
                const angle = Math.atan2(dy, dx);
                const headLen = Math.min(d * 0.45, Math.max(12, lw * 3.8));
                const spread = Math.PI / 6.5;
                ctx.beginPath();
                ctx.moveTo(x2, y2);
                ctx.lineTo(x2 - headLen * Math.cos(angle - spread), y2 - headLen * Math.sin(angle - spread));
                ctx.moveTo(x2, y2);
                ctx.lineTo(x2 - headLen * Math.cos(angle + spread), y2 - headLen * Math.sin(angle + spread));
                ctx.stroke();
            }
        }
    } else if (item.kind === 'rect') {
        const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
        const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
        ctx.strokeRect(rx, ry, rw, rh);
    } else if (item.kind === 'ellipse') {
        const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
        const rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
        ctx.stroke();
    }
    ctx.restore();
}

export function measureTextBox(ctx, item, fitRect) {
    const fs = Math.max(12, item.fontSize * fitRect.height);
    const lineH = fs * 1.24;
    const lines = String(item.text || '').split('\n');
    ctx.save();
    ctx.font = `700 ${fs}px Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
    let maxW = 0;
    for (const line of lines) {
        maxW = Math.max(maxW, ctx.measureText(line).width);
    }
    ctx.restore();
    const [x, y] = fromNormPoint(item.x, item.y, fitRect);
    return { x, y, width: Math.max(24, maxW), height: Math.max(lineH, lines.length * lineH), fontSizePx: fs, lineHeightPx: lineH, lines };
}

function drawTextItem(ctx, item, fitRect, alpha, textOutline, isSelected) {
    const box = measureTextBox(ctx, item, fitRect);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `700 ${box.fontSizePx}px Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';

    box.lines.forEach((line, idx) => {
        const ly = box.y + idx * box.lineHeightPx;
        if (textOutline) {
            ctx.lineWidth = Math.max(2.5, box.fontSizePx * 0.14);
            ctx.strokeStyle = 'rgba(2, 6, 23, 0.86)';
            ctx.strokeText(line, box.x, ly);
        }
        ctx.fillStyle = item.color;
        ctx.fillText(line, box.x, ly);
    });

    if (isSelected) {
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(box.x - 6, box.y - 4, box.width + 12, box.height + 8);
    }
    ctx.restore();
}

export function renderBoard(ctx, items, liveStrokes, fitRect, opts = {}) {
    const cfg = opts.cfg || DEFAULTS;
    const nowMs = opts.nowMs ?? Date.now();
    const applyFade = opts.applyFade !== false;
    const selectedId = opts.selectedId || null;
    let hasFading = false;

    const drawOne = (item, isLive) => {
        const alpha = isLive || !applyFade ? 1 : computeItemFadeAlpha(item, cfg, nowMs);
        if (alpha <= 0) return;
        if (!isLive && applyFade && cfg.display_mode === 'fade') hasFading = true;

        if (item.kind === 'pen') drawPenStroke(ctx, item, fitRect, alpha);
        else if (item.kind === 'highlighter') drawHighlighterStroke(ctx, item, fitRect, alpha);
        else if (item.kind === 'text') drawTextItem(ctx, item, fitRect, alpha, cfg.text_outline !== false, item.id === selectedId);
        else drawShape(ctx, item, fitRect, alpha);
    };

    if (Array.isArray(items)) {
        for (const item of items) drawOne(item, false);
    }
    if (liveStrokes) {
        const iter = liveStrokes instanceof Map ? liveStrokes.values() : Array.isArray(liveStrokes) ? liveStrokes : [];
        for (const live of iter) {
            if (live) drawOne(live, true);
        }
    }
    return { hasFading };
}

function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestItem(items, nx, ny, fitRect, ctx, opts = {}) {
    if (!Array.isArray(items) || !items.length) return null;
    const [px, py] = fromNormPoint(nx, ny, fitRect);
    const padPx = Math.max(10, Number(opts.tolerancePx) || 14);
    const filterKind = opts.kind || null;

    for (let i = items.length - 1; i >= 0; i -= 1) {
        const it = items[i];
        if (filterKind && it.kind !== filterKind) continue;

        if (it.kind === 'text') {
            if (ctx) {
                const b = measureTextBox(ctx, it, fitRect);
                if (px >= b.x - 8 && px <= b.x + b.width + 8 && py >= b.y - 6 && py <= b.y + b.height + 6) return it;
            }
            continue;
        }

        if (it.kind === 'pen' || it.kind === 'highlighter') {
            const tol = Math.max(padPx, (it.width * fitRect.height) * (it.kind === 'highlighter' ? 1.5 : 0.7));
            const pts = it.points;
            if (pts.length === 1) {
                const [ax, ay] = fromNormPoint(pts[0][0], pts[0][1], fitRect);
                if (Math.hypot(px - ax, py - ay) <= tol) return it;
            } else {
                for (let j = 0; j < pts.length - 1; j += 1) {
                    const [ax, ay] = fromNormPoint(pts[j][0], pts[j][1], fitRect);
                    const [bx, by] = fromNormPoint(pts[j + 1][0], pts[j + 1][1], fitRect);
                    if (distToSegment(px, py, ax, ay, bx, by) <= tol) return it;
                }
            }
            continue;
        }

        const [x1, y1] = fromNormPoint(it.x1, it.y1, fitRect);
        const [x2, y2] = fromNormPoint(it.x2, it.y2, fitRect);
        const tol = Math.max(padPx, it.width * fitRect.height);
        if (it.kind === 'line' || it.kind === 'arrow') {
            if (distToSegment(px, py, x1, y1, x2, y2) <= tol) return it;
        } else if (it.kind === 'rect') {
            const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
            const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
            const nearEdge = distToSegment(px, py, minX, minY, maxX, minY) <= tol
                || distToSegment(px, py, maxX, minY, maxX, maxY) <= tol
                || distToSegment(px, py, maxX, maxY, minX, maxY) <= tol
                || distToSegment(px, py, minX, maxY, minX, minY) <= tol;
            if (nearEdge) return it;
        } else if (it.kind === 'ellipse') {
            const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
            const rx = Math.max(4, Math.abs(x2 - x1) / 2), ry = Math.max(4, Math.abs(y2 - y1) / 2);
            const normR = Math.hypot((px - cx) / rx, (py - cy) / ry);
            const band = tol / Math.min(rx, ry);
            if (Math.abs(normR - 1) <= Math.max(0.16, band)) return it;
        }
    }
    return null;
}

export function renderThumbnailDataUrl(items, aspectKey, cfg) {
    if (typeof document === 'undefined') return '';
    const ratio = ASPECT_RATIOS[aspectKey] || (16 / 9);
    const w = 160;
    const h = Math.max(60, Math.min(160, Math.round(w / ratio)));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    renderBoard(ctx, items, null, { x: 0, y: 0, width: w, height: h }, { cfg, applyFade: false });
    try {
        return canvas.toDataURL('image/png');
    } catch (_) {
        return '';
    }
}

export function exportTransparentPng(items, aspectKey, cfg) {
    const ratio = ASPECT_RATIOS[aspectKey] || (16 / 9);
    const h = 1080;
    const w = Math.round(h * ratio);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    renderBoard(ctx, items, null, { x: 0, y: 0, width: w, height: h }, { cfg, applyFade: false });
    return canvas.toDataURL('image/png');
}

/**
 * Shared state reducer for incoming `board-ops` topic events (used by `/drawboard/`, `/drawboard/i`, and `/drawboard/s`).
 * Returns `{ changed: boolean, itemsChanged: boolean, items: Array }`.
 */
export function applyBoardOp(currentItems, liveMap, msg, opts = {}) {
    const payload = msg && typeof msg === 'object' && msg.payload && typeof msg.payload === 'object' ? msg.payload : msg;
    if (!payload || typeof payload !== 'object') return { changed: false, itemsChanged: false, items: currentItems };
    if (opts.ignoreClientId && payload.clientId === opts.ignoreClientId) {
        return { changed: false, itemsChanged: false, items: currentItems };
    }
    const evPreset = String(payload.preset || 'default').trim().toLowerCase() || 'default';
    if (typeof opts.preset === 'string' && opts.preset && evPreset !== opts.preset.trim().toLowerCase()) {
        return { changed: false, itemsChanged: false, items: currentItems };
    }

    const op = payload.op;
    const now = opts.nowMs ?? Date.now();
    let nextItems = currentItems;

    if (op === 'stroke-live') {
        const clean = sanitizeItem(payload.item, now);
        if (!clean) return { changed: false, itemsChanged: false, items: currentItems };
        liveMap.set(clean.id, { item: clean, touchedAt: now });
        return { changed: true, itemsChanged: false, items: currentItems };
    }
    if (op === 'stroke-cancel' && payload.id) {
        liveMap.delete(String(payload.id));
        return { changed: true, itemsChanged: false, items: currentItems };
    }
    if (op === 'item-add') {
        const clean = sanitizeItem(payload.item, now);
        if (!clean) return { changed: false, itemsChanged: false, items: currentItems };
        liveMap.delete(clean.id);
        const idx = nextItems.findIndex((it) => it.id === clean.id);
        if (idx >= 0) nextItems[idx] = clean;
        else nextItems.push(clean);
        if (nextItems.length > MAX_BOARD_ITEMS) nextItems = nextItems.slice(nextItems.length - MAX_BOARD_ITEMS);
        return { changed: true, itemsChanged: true, items: nextItems };
    }
    if (op === 'item-update' && payload.id) {
        const idx = nextItems.findIndex((it) => it.id === payload.id);
        if (idx < 0) return { changed: false, itemsChanged: false, items: currentItems };
        const merged = sanitizeItem({ ...nextItems[idx], ...(payload.patch || {}), updatedAt: now }, now);
        if (merged) nextItems[idx] = merged;
        return { changed: true, itemsChanged: false, items: nextItems };
    }
    if (op === 'item-remove' && Array.isArray(payload.ids)) {
        const del = new Set(payload.ids.map(String));
        nextItems = nextItems.filter((it) => !del.has(it.id));
        del.forEach((id) => liveMap.delete(id));
        return { changed: true, itemsChanged: true, items: nextItems };
    }
    if (op === 'view-update') {
        return { changed: true, itemsChanged: false, items: currentItems, view: normalizeView(payload.view) };
    }
    if (op === 'board-replace') {
        liveMap.clear();
        nextItems = sanitizeItems(payload.items || []);
        const out = { changed: true, itemsChanged: true, items: nextItems };
        if (payload.view) out.view = normalizeView(payload.view);
        return out;
    }
    return { changed: false, itemsChanged: false, items: currentItems };
}

export const I18N = [
    ['page_title', '互动画板 · 创作与同步控制端', 'Interactive Canvas Board · Studio & Sync', 'インタラクティブ画板 · 作成＆同期'],
    ['brand_title', '互动画板', 'Canvas Board', 'インタラクティブ画板'],
    ['preset_label', '预设', 'Preset', 'プリセット'],
    ['mode_persistent', '常驻保留', 'Persistent', '常駐表示'],
    ['mode_fade', '临时淡出', 'Auto-Fade', '自動フェード'],
    ['btn_saves', '存档 / 导入导出', 'Save / Load', '保存・読込'],
    ['btn_qr', '扫码画板', 'Mobile QR', 'スマホQR'],
    ['btn_settings', '背景设置', 'Background', '背景設定'],
    ['btn_copy_locked', '复制本场景源', 'Copy Scene URL', 'シーンURL'],
    ['btn_reset', '恢复默认', 'Reset', '既定に戻す'],
    ['btn_save_cfg', '保存配置', 'Save Config', '設定保存'],
    ['btn_saving', '保存中…', 'Saving…', '保存中…'],
    ['tool_pen', '画笔', 'Pen', 'ペン'],
    ['tool_highlighter', '荧光笔', 'Highlighter', '蛍光ペン'],
    ['tool_line', '直线', 'Line', '直線'],
    ['tool_arrow', '箭头', 'Arrow', '矢印'],
    ['tool_rect', '矩形', 'Rect', '四角形'],
    ['tool_ellipse', '圆圈', 'Circle', '楕円'],
    ['tool_text', '文字', 'Text', 'テキスト'],
    ['tool_eraser', '橡皮', 'Eraser', '消しゴム'],
    ['pen_only', '仅手写笔', 'Pen Only', 'ペンのみ'],
    ['pen_only_title', '开启后忽略手指触控，防止手掌误触', 'Ignore touch input to prevent palm strokes', 'タッチ入力を無視しパームリジェクションを有効化'],
    ['undo', '撤销', 'Undo', '元に戻す'],
    ['redo', '重做', 'Redo', 'やり直す'],
    ['clear', '清屏', 'Clear', '全消去'],
    ['clear_confirm', '再次点击确认清屏', 'Tap again to clear', 'もう一度押して全消去'],
    ['grid_dots', '深色点阵', 'Dark Dots', 'ドット'],
    ['grid_lines', '浅色网格', 'Light Grid', 'グリッド'],
    ['grid_checker', '透明棋盘', 'Checker', '市松模様'],
    ['grid_none', '纯透明', 'Blank', 'なし'],
    ['ref_img_load', '参考底图', 'Ref Image', '下絵読込'],
    ['ref_img_clear', '移除底图', 'Clear Ref', '下絵消去'],
    ['zoom_reset', '复位', 'Reset', 'リセット'],
    ['zoom_hint', '拖动四边/四角手柄或输入宽高调整画布尺寸并同步至展示端', 'Drag edges/corners or enter W×H to resize & sync to output', '四辺/四隅ドラッグや数値入力でサイズ変更し出力へ同期'],
    ['ref_img_hint', '参考底图与网格仅在本控制端显示，绝不输出到直播端', 'Reference image & grid are local only and never appear on stream output', '下絵とグリッドは操作画面のみ表示され、配信画面には出力されません'],
    ['text_placeholder', '输入标注文字（Enter 确认，Shift+Enter 换行）…', 'Type text (Enter to confirm, Shift+Enter newline)…', 'テキストを入力（Enterで確定、Shift+Enterで改行）…'],
    ['text_hint', '点击空白处新建文字，点击已有文字可编辑或拖动位置', 'Click empty area to add text; click or drag existing text', '空白クリックで新規作成、既存テキストはクリック編集・ドラッグ移動'],
    ['saves_title', '画板存档库与文件导入导出', 'Board Saves & Import / Export', '画板アーカイブと入出力'],
    ['save_name_ph', '输入存档名称（如：BOSS 机制讲解图）…', 'Save slot name (e.g. Boss Mechanics)…', '保存名を入力（例：ボスギミック図）…'],
    ['btn_save_slot', '保存当前画布', 'Save Board', '現在を保存'],
    ['btn_export_json', '导出 JSON', 'Export JSON', 'JSON書出'],
    ['btn_import_json', '导入 JSON', 'Import JSON', 'JSON読込'],
    ['btn_export_png', '导出透明 PNG', 'Export PNG', '透過PNG書出'],
    ['saves_empty', '暂无命名存档，可在上方输入名称保存当前画布（跨场景共享）', 'No saved boards yet. Save current canvas above (shared across scenes).', '保存済みデータがありません。上から名前を付けて保存できます（全シーン共有）。'],
    ['btn_load_replace', '加载', 'Load', '読込'],
    ['btn_load_append', '叠加', 'Overlay', '重ねる'],
    ['btn_overwrite', '覆盖', 'Overwrite', '上書'],
    ['btn_delete', '删除', 'Delete', '削除'],
    ['import_mode_title', '导入 JSON 到当前画布', 'Import JSON to Current Board', 'JSONを現在の画板へ読込'],
    ['import_replace', '替换当前画布（可撤销）', 'Replace Current (Undoable)', '現在の画板を置換（元に戻せる）'],
    ['import_append', '叠加到当前画布（可撤销）', 'Overlay onto Current', '現在の画板に重ねる'],
    ['qr_title', '手机 / 平板扫码创作', 'Scan on Phone / Tablet', 'スマホ・タブレットでスキャン'],
    ['qr_desc', '确保手机/平板与电脑在同一局域网，扫码后即可使用触控或手写笔实时绘画，画面将自动归一化同步到直播输出端。', 'Scan with a phone or tablet on the same LAN to draw live with touch or stylus.', '同じLAN内のスマホ・タブレットでスキャンすると、タッチやスタイラスでリアルタイム描画できます。'],
    ['qr_copy', '复制局域网链接', 'Copy LAN URL', 'LAN URLをコピー'],
    ['qr_empty', '未检测到可用局域网地址，请确认服务监听配置（如 0.0.0.0）', 'No LAN IP detected. Check server bind address (e.g. 0.0.0.0).', '利用可能なLANアドレスが見つかりません。'],
    ['sec_output', '输出与画幅设置', 'Output & Aspect Settings', '出力と比率設定'],
    ['sec_brush', '默认画笔设置', 'Default Brush Settings', '既定ブラシ設定'],
    ['lbl_display_mode', '输出端显示模式', 'Output Display Mode', '出力表示モード'],
    ['lbl_fade_delay', '临时讲解停留时长 (秒)', 'Fade Hold Duration (s)', 'フェード待機時間 (秒)'],
    ['lbl_fade_dur', '淡出消隐时长 (秒)', 'Fade-Out Duration (s)', 'フェード時間 (秒)'],
    ['lbl_aspect', '逻辑画幅比例', 'Logical Aspect Ratio', '論理アスペクト比'],
    ['sec_bg', '画板背景（同步输出端）', 'Board Background (Synced)', '画板背景（出力同期）'],
    ['bg_transparent', '透明', 'Transparent', '透過'],
    ['bg_color', '颜色填充', 'Color Fill', '単色'],
    ['bg_image', '背景图', 'Image', '画像'],
    ['lbl_bg_color', '背景颜色', 'Background Color', '背景色'],
    ['lbl_bg_opacity', '背景不透明度', 'Background Opacity', '背景の不透明度'],
    ['lbl_bg_fit', '背景图填充方式', 'Image Fit', '画像フィット'],
    ['fit_contain', '完整显示（留边）', 'Contain', '全体表示'],
    ['fit_cover', '铺满画幅（裁剪）', 'Cover', '全面表示（トリミング）'],
    ['fit_fill', '拉伸铺满', 'Stretch', '引き伸ばし'],
    ['btn_upload_bg', '上传背景图', 'Upload Image', '画像をアップロード'],
    ['btn_clear_bg', '清除背景图', 'Clear Image', '画像をクリア'],
    ['toast_bg_uploaded', '背景图已上传，点击「保存配置」生效', 'Background uploaded (click Save Config to sync)', '背景画像をアップロードしました'],
    ['toast_bg_upload_failed', '背景图上传失败：{{error}}', 'Upload failed: {{error}}', 'アップロード失敗：{{error}}'],
    ['lbl_text_outline', '文字深色描边', 'Text Dark Outline', 'テキスト黒縁取り'],
    ['lbl_default_color', '默认画笔颜色', 'Default Brush Color', '既定ブラシ色'],
    ['lbl_default_size', '默认笔触粗细', 'Default Brush Size', '既定ブラシ太さ'],
    ['aspect_16_9', '16:9 横屏直播（默认）', '16:9 Landscape (Default)', '16:9 横画面（既定）'],
    ['aspect_9_16', '9:16 竖屏直播', '9:16 Portrait', '9:16 縦画面'],
    ['aspect_4_3', '4:3 标准画幅', '4:3 Standard', '4:3 標準'],
    ['aspect_1_1', '1:1 方形画幅', '1:1 Square', '1:1 正方形'],
    ['aspect_free', '自适应铺满容器', 'Free Fill', 'コンテナに合わせる'],
    ['override_badge', '已覆写', 'Custom', '個別'],
    ['auth_title', '管理员解锁', 'Admin Unlock', '管理者ロック解除'],
    ['auth_desc', '当前处于 Strict 安全模式，请输入管理令牌以继续操作。', 'Strict mode requires admin token.', 'Strict モードでは管理トークンが必要です。'],
    ['auth_placeholder', '输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'],
    ['auth_cancel', '取消', 'Cancel', 'キャンセル'],
    ['auth_submit', '解锁并重试', 'Unlock & Retry', '解除して再試行'],
    ['toast_saved_cfg', '已保存并同步到「{{scene}}」', 'Saved config to "{{scene}}"', '「{{scene}}」に設定を保存しました'],
    ['toast_save_failed', '保存失败：{{error}}', 'Save failed: {{error}}', '保存失敗：{{error}}'],
    ['toast_reset_ok', '已恢复「{{scene}}」为默认配置', 'Reset "{{scene}}" to defaults', '「{{scene}}」を既定に戻しました'],
    ['toast_copied', '已复制链接', 'Copied URL', 'URLをコピーしました'],
    ['toast_slot_saved', '已保存存档「{{name}}」', 'Saved "{{name}}"', '「{{name}}」を保存しました'],
    ['toast_slot_loaded', '已加载「{{name}}」（可撤销）', 'Loaded "{{name}}" (undoable)', '「{{name}}」を読み込みました'],
    ['toast_slot_appended', '已叠加「{{name}}」（可撤销）', 'Overlaid "{{name}}" (undoable)', '「{{name}}」を重ねました'],
    ['toast_slot_deleted', '已删除存档「{{name}}」', 'Deleted "{{name}}"', '「{{name}}」を削除しました'],
    ['toast_cleared', '已清屏（可撤销）', 'Board cleared (undoable)', '全消去しました（元に戻せます）'],
    ['toast_exported_json', '已导出画板 JSON 文件', 'Exported board JSON', 'JSONファイルを書き出しました'],
    ['toast_exported_png', '已导出透明 PNG 图片', 'Exported transparent PNG', '透過PNGを書き出しました'],
    ['toast_invalid_json', '文件格式无效，请选择互动画板 JSON 文件', 'Invalid board JSON file', '無効なJSONファイルです'],
    ['toast_slot_name_req', '请输入存档名称', 'Please enter a save name', '保存名を入力してください'],
    ['toast_slot_limit', '存档数量已达上限（40），请先删除旧存档', 'Max 40 save slots reached', '保存枠の上限(40)に達しました'],
    ['items_count', '{{n}} 项', '{{n}} items', '{{n}} 件'],
    ['close', '关闭', 'Close', '閉じる'],
].reduce((d, [k, z, e, j]) => ((d['zh-CN'][k] = z), (d.en[k] = e), (d.ja[k] = j), d), { 'zh-CN': {}, en: {}, ja: {} });
