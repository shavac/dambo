export const DEFAULTS = {
    align: 'right', font_size: 22, meta_font_size: 13, text_color: '#ffffff', meta_color: '#ffffff',
    stroke_width: 2.5, stroke_color: '#0f172a', line_height: 1.35, item_gap: 14,
    show_avatar: true, show_medal: true, show_guard: true, max_items: 25, fade_height: 96, sticker_size: 96,
};
export const CONFIG_KEYS = Object.keys(DEFAULTS);
export const FIELD_SPECS = {
    item_gap: { type: 'int', min: 2, max: 40, step: 1, unit: 'px' },
    line_height: { type: 'float', min: 1.0, max: 2.2, step: 0.05, digits: 2 },
    max_items: { type: 'int', min: 5, max: 100, step: 1, rerender: true },
    fade_height: { type: 'int', min: 0, max: 320, step: 4, unit: 'px' },
    font_size: { type: 'int', min: 12, max: 48, step: 1, unit: 'px' },
    meta_font_size: { type: 'int', min: 10, max: 28, step: 1, unit: 'px' },
    stroke_width: { type: 'float', min: 0, max: 8, step: 0.5, digits: 1, unit: 'px' },
    sticker_size: { type: 'int', min: 48, max: 180, step: 4, unit: 'px' },
    text_color: { type: 'color' }, meta_color: { type: 'color' }, stroke_color: { type: 'color' },
    show_avatar: { type: 'bool', rerender: true }, show_medal: { type: 'bool', rerender: true }, show_guard: { type: 'bool', rerender: true },
};
const GUARD_ICONS = { 1: '👑', 2: '⚓', 3: '⛵' };

export function normalizeField(key, raw) {
    if (key === 'align') return raw === 'left' ? 'left' : 'right';
    const spec = FIELD_SPECS[key], fb = DEFAULTS[key];
    if (!spec) return raw !== undefined ? raw : fb;
    if (spec.type === 'bool') return typeof raw === 'boolean' ? raw : Boolean(raw ?? fb);
    if (spec.type === 'color') return Dambo.utils.normalizeHexColor(raw, fb);
    const n = Dambo.utils.clamp(raw, spec.min, spec.max, fb);
    return spec.type === 'int' ? Math.round(n) : Number(n.toFixed(spec.digits || 2));
}
export const normalizeConfig = (raw) => {
    const c = raw && typeof raw === 'object' ? raw : {};
    return Object.fromEntries(CONFIG_KEYS.map((k) => [k, c[k] != null ? normalizeField(k, c[k]) : DEFAULTS[k]]));
};

export function buildStrokeShadow(wPx, color) {
    const w = Math.max(0, Number(wPx) || 0);
    if (w <= 0.05) return '0 1px 3px rgba(0, 0, 0, 0.45)';
    const r = Math.min(6, Math.max(1, w * 0.85)), rs = r.toFixed(2), d = (r * 0.72).toFixed(2);
    return [`${rs}px 0 0 ${color}`, `-${rs}px 0 0 ${color}`, `0 ${rs}px 0 ${color}`, `0 -${rs}px 0 ${color}`,
        `${d}px ${d}px 0 ${color}`, `-${d}px ${d}px 0 ${color}`, `${d}px -${d}px 0 ${color}`, `-${d}px -${d}px 0 ${color}`,
        `0 ${Math.round(w + 2)}px ${Math.round(w * 2 + 4)}px rgba(0,0,0,0.55)`].join(', ');
}

export function applyStyleVars(target, vp, cfg) {
    const align = cfg.align === 'left' ? 'left' : 'right';
    if (vp) { vp.classList.toggle('align-right', align === 'right'); vp.classList.toggle('align-left', align === 'left'); vp.classList.toggle('no-fade', cfg.fade_height <= 0); }
    if (!target) return;
    const vars = {
        '--cod-font-size': `${cfg.font_size}px`, '--cod-meta-size': `${cfg.meta_font_size}px`,
        '--cod-text-color': cfg.text_color, '--cod-meta-color': cfg.meta_color, '--cod-stroke-width': `${cfg.stroke_width}px`,
        '--cod-stroke-color': cfg.stroke_color, '--cod-line-height': String(cfg.line_height), '--cod-item-gap': `${cfg.item_gap}px`,
        '--cod-fade-height': `${cfg.fade_height}px`, '--cod-sticker-size': `${cfg.sticker_size}px`,
        '--cod-stroke-shadow': buildStrokeShadow(cfg.stroke_width, cfg.stroke_color),
    };
    for (const [k, v] of Object.entries(vars)) target.style.setProperty(k, v);
}

export function buildDanmuElement(item, cfg, renderContentFn = Dambo.utils.renderContent) {
    const { el, createAvatar, guardLevelName, isSuperChat, formatPrice } = Dambo.utils;
    const meta = [], lvl = Number(item.guard_level || 0), gName = guardLevelName(lvl);
    const mRid = Number(item.medal_room_id || 0), iRid = Number(item.room_id || 0), mLvl = Number(item.medal_level || 0);
    if (cfg.show_avatar) meta.push(createAvatar(item, 'cod-avatar'));
    if (cfg.show_guard && gName && GUARD_ICONS[lvl]) meta.push(el('span', `cod-guard guard-level-${lvl}`, `${GUARD_ICONS[lvl]} ${gName}`));
    if (cfg.show_medal && item.medal_name && !(mRid > 0 && iRid > 0 && mRid !== iRid)) {
        const mc = Dambo.utils.getBiliMedalColors(mLvl, item.medal_colors);
        meta.push(el('span', { className: 'cod-medal', style: { '--medal-bg': mc.bg, '--medal-border': mc.border } },
            el('span', 'cod-medal-name', String(item.medal_name)),
            mLvl > 0 && el('span', 'cod-medal-lvl', String(mLvl))));
    }
    if (isSuperChat(item.kind)) { const cny = formatPrice(item.price); if (cny) meta.push(el('span', 'cod-sc-tag', `SC ${cny}`)); }
    meta.push(el('span', 'cod-uname', String(item.uname || item.username || 'Viewer')));
    const body = el('div', item.emoticon ? 'cod-body is-sticker' : 'cod-body');
    renderContentFn(body, item, { stickerClass: 'cod-sticker', emotClass: 'cod-emot' });
    return el('div', 'cod-item', el('div', 'cod-meta', meta), body);
}
