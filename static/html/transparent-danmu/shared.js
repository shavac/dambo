export const FONT_STACKS = {
    system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
    sans: '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
    rounded: '"SF Pro Rounded", "Hiragino Maru Gothic ProN", "YouYuan", "PingFang SC", "Microsoft YaHei", ui-rounded, sans-serif',
    serif: '"Songti SC", "Noto Serif CJK SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
    mono: '"JetBrains Mono", "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
};
export const DEFAULTS = {
    bg_opacity: 0.1, font_family: 'system', custom_font: '', font_weight: 'normal', text_color: '#f8fafc',
    name_color_mode: 'identity', name_color: '#94a3b8', stroke_color: '#000000', stroke_strength: 1,
    font_scale: 1, spacing_scale: 1, max_items: 60, max_pin_cards: 4, show_like: false, show_enter: true, enter_ttl_ms: 3000, show_avatar: true, show_medal: true,
};
export const CONFIG_KEYS = Object.keys(DEFAULTS);
export const FIELD_SPECS = {
    font_family: { type: 'enum', values: [...Object.keys(FONT_STACKS), 'custom'] }, custom_font: { type: 'string' },
    font_weight: { type: 'enum', values: ['normal', 'bold'] }, name_color_mode: { type: 'enum', values: ['identity', 'custom'] },
    text_color: { type: 'color' }, name_color: { type: 'color' }, stroke_color: { type: 'color' },
    stroke_strength: { type: 'float', min: 0, max: 4, step: 0.25, digits: 2 },
    font_scale: { type: 'float', min: 0.5, max: 2.5, step: 0.05, digits: 2, unit: 'x' },
    spacing_scale: { type: 'float', min: 0.4, max: 2.5, step: 0.05, digits: 2, unit: 'x' },
    bg_opacity: { type: 'float', min: 0, max: 1, step: 0.05, digits: 2 },
    max_items: { type: 'int', min: 10, max: 200, step: 5, rerender: true }, max_pin_cards: { type: 'int', min: 0, max: 10, step: 1, rerender: true },
    enter_ttl_ms: { type: 'int', min: 1000, max: 15000, step: 500, unit: 'ms' },
    show_avatar: { type: 'bool', rerender: true }, show_medal: { type: 'bool', rerender: true }, show_enter: { type: 'bool', rerender: true }, show_like: { type: 'bool' },
};

export function normalizeField(key, raw) {
    const s = FIELD_SPECS[key], fb = DEFAULTS[key];
    if (!s) return raw !== undefined ? raw : fb;
    if (s.type === 'string') return String(raw ?? fb);
    if (s.type === 'enum') return s.values.includes(raw) ? raw : fb;
    if (s.type === 'bool') return typeof raw === 'boolean' ? raw : Boolean(raw ?? fb);
    if (s.type === 'color') return Dambo.utils.normalizeHexColor(raw, fb);
    const n = Dambo.utils.clamp(raw, s.min, s.max, fb);
    return s.type === 'int' ? Math.round(n) : Number(n);
}

export function resolveFontFamily(preset, customFont) {
    if (preset === 'custom') {
        const parts = String(customFont || '').split(',').map((s) => s.trim().replace(/^["']+|["']+$/g, '').replace(/[;"'\\]/g, '')).filter(Boolean).map((n) => (/^[a-zA-Z0-9_-]+$/.test(n) ? n : `"${n}"`));
        if (parts.length) return `${parts.join(', ')}, ${FONT_STACKS.system}`;
    }
    return FONT_STACKS[preset] || FONT_STACKS.system;
}

export function buildTextStrokeAndShadow(strengthRaw, colorHex) {
    const s = Dambo.utils.clamp(strengthRaw, 0, 4, 1), hex = Dambo.utils.normalizeHexColor(colorHex, '#000000');
    const rgba = (a) => Dambo.utils.hexToRgba(hex, Number(a.toFixed(2)));
    if (s <= 0.01) return { stroke: '0px transparent', shadow: 'none' };
    if (s <= 1.05) return { stroke: '0px transparent', shadow: `0 1px ${(2 * s).toFixed(1)}px ${rgba(0.78 * s)}, 0 0 ${(6 * s).toFixed(1)}px ${rgba(0.45 * s)}` };
    const r = Math.min(3.5, Math.max(0.8, (s - 0.5) * 0.65)), rs = r.toFixed(2), d = (r * 0.72).toFixed(2);
    return {
        stroke: `${Math.min(3.6, (s - 0.6) * 0.85).toFixed(2)}px ${hex}`,
        shadow: [`${rs}px 0 0 ${hex}`, `-${rs}px 0 0 ${hex}`, `0 ${rs}px 0 ${hex}`, `0 -${rs}px 0 ${hex}`,
            `${d}px ${d}px 0 ${hex}`, `-${d}px ${d}px 0 ${hex}`, `${d}px -${d}px 0 ${hex}`, `-${d}px -${d}px 0 ${hex}`,
            `0 ${Math.round(s + 1)}px ${Math.round(s * 2.5 + 2)}px ${rgba(0.58)}`].join(', '),
    };
}

export function applyVisualStyles(styleTarget, overlayLayout, enterDock, cfg) {
    if (styleTarget) {
        const a = Dambo.utils.clamp(cfg.bg_opacity, 0, 1, 0.1), bold = cfg.font_weight === 'bold', fx = buildTextStrokeAndShadow(cfg.stroke_strength, cfg.stroke_color);
        for (const [k, v] of Object.entries({
            '--capsule-bg': `rgba(18, 20, 26, ${a.toFixed(3)})`, '--capsule-border': `rgba(255, 255, 255, ${Math.min(0.24, a * 0.16).toFixed(3)})`,
            '--hairline-divider': `rgba(255, 255, 255, ${Math.min(0.2, a * (0.1 / 0.75)).toFixed(3)})`, '--capsule-blur': a > 0.001 ? 'blur(8px)' : 'none',
            '--td-font-family': resolveFontFamily(cfg.font_family, cfg.custom_font), '--td-font-weight': bold ? '700' : '400', '--td-name-weight': bold ? '700' : '500',
            '--td-strong-weight': bold ? '800' : '700', '--td-text-color': cfg.text_color, '--td-name-color': cfg.name_color,
            '--td-text-stroke': fx.stroke, '--td-text-shadow': fx.shadow, '--td-font-scale': String(cfg.font_scale), '--td-spacing-scale': String(cfg.spacing_scale),
        })) styleTarget.setProperty(k, v);
    }
    overlayLayout?.classList.toggle('custom-name-color', cfg.name_color_mode === 'custom');
    enterDock?.classList.toggle('hidden', !cfg.show_enter);
}

export const renderTextOrEmotes = (p, it) => Dambo.utils.renderContent(p, it, { stickerClass: 'danmaku-sticker', emotClass: 'danmaku-emot' });

export function createGuardAnchorSlot(lvlRaw) {
    const lvl = Number(lvlRaw) || 0, label = lvl >= 1 && lvl <= 3 ? Dambo.utils.guardLevelName(lvl) : '';
    return lvl >= 1 && lvl <= 3
        ? Dambo.utils.el('span', { className: `guard-anchor-slot guard-level-${lvl}`, text: '\u2693\uFE0E', title: label || undefined, 'aria-label': label || undefined })
        : Dambo.utils.el('span', { className: 'guard-anchor-slot is-empty', 'aria-hidden': 'true' });
}

export function buildUserIdentity(item, cfg, opts = {}) {
    const { el, createAvatar } = Dambo.utils, children = [];
    if (opts.showAvatar !== false && cfg.show_avatar) {
        if (opts.avatarFallbackIcon && !item.face) children.push(el('span', 'event-icon', opts.avatarFallbackIcon));
        else { const av = createAvatar(item, 'avatar'); if (opts.avatarFallbackIcon) av.onerror = () => av.replaceWith(el('span', 'event-icon', opts.avatarFallbackIcon)); children.push(av); }
    }
    const mRid = Number(item.medal_room_id || 0), iRid = Number(item.room_id || 0);
    if (opts.showMedal !== false && cfg.show_medal && item.medal_name && !(mRid > 0 && iRid > 0 && mRid !== iRid)) {
        const mc = Dambo.utils.getBiliMedalColors(item.medal_level, item.medal_colors);
        children.push(el('span', { className: 'medal-badge', style: { '--medal-bg': mc.bg, '--medal-border': mc.border, '--medal-text': mc.text || '#ffffff' } },
            el('span', 'medal-name', String(item.medal_name)),
            Number(item.medal_level || 0) > 0 && el('span', 'medal-lv', String(item.medal_level))));
    }
    if (opts.extraBadge?.text) children.push(el('span', opts.extraBadge.className, opts.extraBadge.text));
    children.push(el('span', 'sender-name', item.uname || item.username || 'Viewer'), createGuardAnchorSlot(opts.showGuard !== false ? item?.guard_level : 0), opts.showColon && el('span', 'name-colon', '：'));
    return el('span', opts.showColon ? 'user-identity has-colon' : 'user-identity', children);
}

export function buildPinCard(item, cfg, barStyle = {}) {
    const { el, formatGuard, formatPrice } = Dambo.utils, isG = item.kind === 'guard', g = isG ? formatGuard(item) : null;
    const cny = formatPrice(item.price), badge = isG ? (cny ? `${g.badgeLabel} ${cny}` : g.badgeLabel) : `SC ${cny || '¥0'}`;
    const bodyText = isG ? g.summaryText : (item.content || '');
    let bodyEl = null;
    if (bodyText || item.emoticon) { bodyEl = el('div', 'sc-pin-body'); if (isG && !item.emoticon) bodyEl.textContent = bodyText; else renderTextOrEmotes(bodyEl, item); }
    const bar = el('div', { className: 'sc-pin-progress-bar', style: barStyle });
    return { card: el('div', `sc-pin-card ${isG ? 'kind-guard' : 'kind-sc'}`, el('div', 'sc-pin-header', buildUserIdentity(item, cfg, { showAvatar: true }), el('span', 'price-badge price-sc', badge)), bodyEl, el('div', 'sc-pin-progress-track', bar)), bar };
}

export function buildChatItem(it, cfg) { const c = Dambo.utils.el('span', 'danmaku-content'); renderTextOrEmotes(c, it); return Dambo.utils.el('div', 'danmaku-item item-chat', buildUserIdentity(it, cfg, { showColon: true }), c); }
export function buildSuperChatItem(it, cfg) {
    const { el, formatPrice } = Dambo.utils; let b = null;
    if (it.content || it.emoticon) { b = el('div', 'sc-body'); renderTextOrEmotes(b, it); }
    return el('div', 'danmaku-item item-superchat item-super_chat', el('div', 'sc-header', buildUserIdentity(it, cfg), el('span', 'price-badge price-sc', `SC ${formatPrice(it.price) || '¥0'}`)), b);
}
export function buildGuardItem(it, cfg) {
    const { el, formatGuard, formatPrice } = Dambo.utils, info = formatGuard(it), cny = formatPrice(it.price);
    return el('div', 'danmaku-item item-guard', buildUserIdentity(it, cfg, { extraBadge: { className: 'event-badge badge-guard', text: info.badgeLabel } }), info.actionText && el('span', 'event-action', info.actionText), el('span', 'event-highlight', info.highlightText || '大航海'), cny && el('span', 'price-badge', cny));
}
export function buildGiftCard(it, cfg, name, coin, count, seeds) {
    const { el, formatPrice } = Dambo.utils, countEl = el('span', 'gift-combo-count', `× ${Math.max(1, Math.floor(count))}`);
    const cny = coin === 'gold' ? formatPrice(seeds) : '', priceEl = cny ? el('span', 'price-badge', cny) : null;
    return { el: el('div', 'danmaku-item item-gift', buildUserIdentity(it, cfg, { extraBadge: { className: 'event-badge badge-gift', text: '🎁' } }), el('span', 'event-action', '送出了'), el('span', 'event-highlight', name), countEl, priceEl), countEl, priceEl };
}
