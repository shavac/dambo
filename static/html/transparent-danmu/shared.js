export const FONT_STACKS = {
    system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
    sans: '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
    rounded: '"SF Pro Rounded", "Hiragino Maru Gothic ProN", "YouYuan", "PingFang SC", "Microsoft YaHei", ui-rounded, sans-serif',
    serif: '"Songti SC", "Noto Serif CJK SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
    mono: '"JetBrains Mono", "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
};

export const DEFAULTS = {
    bg_opacity: 0.75,
    font_family: 'system',
    custom_font: '',
    font_weight: 'normal',
    text_color: '#f8fafc',
    name_color_mode: 'identity',
    name_color: '#94a3b8',
    stroke_color: '#000000',
    stroke_strength: 1,
    font_scale: 1,
    spacing_scale: 1,
    max_items: 60,
    max_pin_cards: 4,
    show_like: false,
    show_enter: true,
    enter_ttl_ms: 3000,
    show_avatar: true,
    show_medal: true,
};

export const CONFIG_KEYS = Object.keys(DEFAULTS);

export const FIELD_SPECS = {
    font_family: { type: 'enum', values: [...Object.keys(FONT_STACKS), 'custom'] },
    custom_font: { type: 'string' },
    font_weight: { type: 'enum', values: ['normal', 'bold'] },
    name_color_mode: { type: 'enum', values: ['identity', 'custom'] },
    text_color: { type: 'color' },
    name_color: { type: 'color' },
    stroke_color: { type: 'color' },
    stroke_strength: { type: 'float', min: 0, max: 4, digits: 2 },
    font_scale: { type: 'float', min: 0.5, max: 2.5, digits: 2, unit: 'x' },
    spacing_scale: { type: 'float', min: 0.4, max: 2.5, digits: 2, unit: 'x' },
    bg_opacity: { type: 'float', min: 0, max: 1, digits: 2 },
    max_items: { type: 'int', min: 10, max: 200, rerender: true },
    max_pin_cards: { type: 'int', min: 0, max: 10, rerender: true },
    enter_ttl_ms: { type: 'int', min: 1000, max: 15000, unit: 'ms' },
    show_avatar: { type: 'bool', rerender: true },
    show_medal: { type: 'bool', rerender: true },
    show_enter: { type: 'bool', rerender: true },
    show_like: { type: 'bool' },
};

export function normalizeField(key, raw) {
    const spec = FIELD_SPECS[key];
    const fb = DEFAULTS[key];
    if (!spec) return raw !== undefined ? raw : fb;
    if (spec.type === 'string') return String(raw ?? fb);
    if (spec.type === 'enum') return spec.values.includes(raw) ? raw : fb;
    if (spec.type === 'bool') return typeof raw === 'boolean' ? raw : Boolean(raw ?? fb);
    if (spec.type === 'color') return Dambo.utils.normalizeHexColor(raw, fb);
    const n = Dambo.utils.clamp(raw, spec.min, spec.max, fb);
    return spec.type === 'int' ? Math.round(n) : Number(n);
}

export function resolveFontFamily(preset, customFont) {
    if (preset === 'custom') {
        const parts = String(customFont || '')
            .split(',')
            .map((s) => s.trim().replace(/^["']+|["']+$/g, '').replace(/[;"'\\]/g, ''))
            .filter(Boolean)
            .map((name) => (/^[a-zA-Z0-9_-]+$/.test(name) ? name : `"${name}"`));
        if (parts.length > 0) return `${parts.join(', ')}, ${FONT_STACKS.system}`;
    }
    return FONT_STACKS[preset] || FONT_STACKS.system;
}

export function buildTextStrokeAndShadow(strengthRaw, colorHex) {
    const s = Dambo.utils.clamp(strengthRaw, 0, 4, 1);
    const hex = Dambo.utils.normalizeHexColor(colorHex, '#000000');
    const rgba = (a) => Dambo.utils.hexToRgba(hex, Number(a.toFixed(2)));
    if (s <= 0.01) return { stroke: '0px transparent', shadow: 'none' };
    if (s <= 1.05) {
        return {
            stroke: '0px transparent',
            shadow: `0 1px ${(2 * s).toFixed(1)}px ${rgba(0.78 * s)}, 0 0 ${(6 * s).toFixed(1)}px ${rgba(0.45 * s)}`,
        };
    }
    const outline = Math.min(3.6, (s - 0.6) * 0.85);
    const r = Math.min(3.5, Math.max(0.8, (s - 0.5) * 0.65));
    const rStr = r.toFixed(2);
    const d = (r * 0.72).toFixed(2);
    return {
        stroke: `${outline.toFixed(2)}px ${hex}`,
        shadow: [
            `${rStr}px 0 0 ${hex}`, `-${rStr}px 0 0 ${hex}`,
            `0 ${rStr}px 0 ${hex}`, `0 -${rStr}px 0 ${hex}`,
            `${d}px ${d}px 0 ${hex}`, `-${d}px ${d}px 0 ${hex}`,
            `${d}px -${d}px 0 ${hex}`, `-${d}px -${d}px 0 ${hex}`,
            `0 ${Math.round(s + 1)}px ${Math.round(s * 2.5 + 2)}px ${rgba(0.58)}`,
        ].join(', '),
    };
}

export function applyVisualStyles(styleTarget, overlayLayout, enterDock, cfg) {
    if (styleTarget) {
        const alpha = Dambo.utils.clamp(cfg.bg_opacity, 0, 1, 0.75);
        const borderAlpha = Math.min(0.24, alpha * 0.16);
        const dividerAlpha = Math.min(0.2, alpha * (0.1 / 0.75));
        const isBold = cfg.font_weight === 'bold';
        const fx = buildTextStrokeAndShadow(cfg.stroke_strength, cfg.stroke_color);
        const vars = {
            '--capsule-bg': `rgba(18, 20, 26, ${alpha.toFixed(3)})`,
            '--capsule-border': `rgba(255, 255, 255, ${borderAlpha.toFixed(3)})`,
            '--hairline-divider': `rgba(255, 255, 255, ${dividerAlpha.toFixed(3)})`,
            '--capsule-blur': alpha > 0.001 ? 'blur(8px)' : 'none',
            '--td-font-family': resolveFontFamily(cfg.font_family, cfg.custom_font),
            '--td-font-weight': isBold ? '700' : '400',
            '--td-name-weight': isBold ? '700' : '500',
            '--td-strong-weight': isBold ? '800' : '700',
            '--td-text-color': cfg.text_color,
            '--td-name-color': cfg.name_color,
            '--td-text-stroke': fx.stroke,
            '--td-text-shadow': fx.shadow,
            '--td-font-scale': String(cfg.font_scale),
            '--td-spacing-scale': String(cfg.spacing_scale),
        };
        for (const [k, v] of Object.entries(vars)) styleTarget.setProperty(k, v);
    }
    overlayLayout?.classList.toggle('custom-name-color', cfg.name_color_mode === 'custom');
    enterDock?.classList.toggle('hidden', !cfg.show_enter);
}

export function renderTextOrEmotes(parentEl, item) {
    Dambo.utils.renderContent(parentEl, item, { stickerClass: 'danmaku-sticker', emotClass: 'danmaku-emot' });
}

export function createGuardAnchorSlot(guardLevel) {
    const level = Number(guardLevel) || 0;
    if (level >= 1 && level <= 3) {
        const label = Dambo.utils.guardLevelName(level);
        return Dambo.utils.el('span', {
            className: `guard-anchor-slot guard-level-${level}`,
            text: '\u2693\uFE0E',
            title: label || undefined,
            'aria-label': label || undefined,
        });
    }
    return Dambo.utils.el('span', { className: 'guard-anchor-slot is-empty', 'aria-hidden': 'true' });
}

export function buildUserIdentity(item, cfg, options = {}) {
    const { el, createAvatar } = Dambo.utils;
    const showAvatar = options.showAvatar !== false && cfg.show_avatar;
    const showMedal = options.showMedal !== false && cfg.show_medal;
    const showGuard = options.showGuard !== false;
    const showColon = Boolean(options.showColon);
    const children = [];

    if (showAvatar) {
        if (options.avatarFallbackIcon && !item.face) {
            children.push(el('span', 'event-icon', options.avatarFallbackIcon));
        } else {
            const avatar = createAvatar(item, 'avatar');
            if (options.avatarFallbackIcon) {
                avatar.onerror = () => avatar.replaceWith(el('span', 'event-icon', options.avatarFallbackIcon));
            }
            children.push(avatar);
        }
    }
    const medalRoomId = Number(item.medal_room_id || 0);
    const itemRoomId = Number(item.room_id || 0);
    const isCrossRoomMedal = medalRoomId > 0 && itemRoomId > 0 && medalRoomId !== itemRoomId;
    if (showMedal && item.medal_name && !isCrossRoomMedal) {
        children.push(el('span', 'medal-badge', `${item.medal_name} ${item.medal_level || ''}`.trim()));
    }
    if (options.extraBadge?.text) {
        children.push(el('span', options.extraBadge.className, options.extraBadge.text));
    }
    children.push(
        el('span', 'sender-name', item.uname || item.username || 'Viewer'),
        createGuardAnchorSlot(showGuard ? item?.guard_level : 0),
        showColon && el('span', 'name-colon', '：'),
    );
    return el('span', showColon ? 'user-identity has-colon' : 'user-identity', children);
}

export function buildPinCard(item, cfg, barStyle = {}) {
    const { el, formatGuard, formatPrice } = Dambo.utils;
    const isGuard = item.kind === 'guard';
    const guardInfo = isGuard ? formatGuard(item) : null;
    const cnyText = formatPrice(item.price);
    const badgeText = isGuard
        ? (cnyText ? `${guardInfo.badgeLabel} ${cnyText}` : guardInfo.badgeLabel)
        : `SC ${cnyText || '¥0'}`;

    const bodyText = isGuard ? guardInfo.summaryText : (item.content || '');
    let bodyEl = null;
    if (bodyText || item.emoticon) {
        bodyEl = el('div', 'sc-pin-body');
        if (isGuard && !item.emoticon) bodyEl.textContent = bodyText;
        else renderTextOrEmotes(bodyEl, item);
    }
    const bar = el('div', { className: 'sc-pin-progress-bar', style: barStyle });
    const card = el('div', `sc-pin-card ${isGuard ? 'kind-guard' : 'kind-sc'}`,
        el('div', 'sc-pin-header',
            buildUserIdentity(item, cfg, { showAvatar: true }),
            el('span', 'price-badge price-sc', badgeText),
        ),
        bodyEl,
        el('div', 'sc-pin-progress-track', bar),
    );
    return { card, bar };
}

export function buildChatItem(item, cfg) {
    const content = Dambo.utils.el('span', 'danmaku-content');
    renderTextOrEmotes(content, item);
    return Dambo.utils.el('div', 'danmaku-item item-chat', buildUserIdentity(item, cfg, { showColon: true }), content);
}

export function buildSuperChatItem(item, cfg) {
    const { el, formatPrice } = Dambo.utils;
    let bodyEl = null;
    if (item.content || item.emoticon) {
        bodyEl = el('div', 'sc-body');
        renderTextOrEmotes(bodyEl, item);
    }
    return el('div', 'danmaku-item item-superchat item-super_chat',
        el('div', 'sc-header',
            buildUserIdentity(item, cfg),
            el('span', 'price-badge price-sc', `SC ${formatPrice(item.price) || '¥0'}`),
        ),
        bodyEl,
    );
}

export function buildGuardItem(item, cfg) {
    const { el, formatGuard, formatPrice } = Dambo.utils;
    const info = formatGuard(item);
    const cny = formatPrice(item.price);
    return el('div', 'danmaku-item item-guard',
        buildUserIdentity(item, cfg, { extraBadge: { className: 'event-badge badge-guard', text: info.badgeLabel } }),
        info.actionText && el('span', 'event-action', info.actionText),
        el('span', 'event-highlight', info.highlightText || '大航海'),
        cny && el('span', 'price-badge', cny),
    );
}

export function buildGiftCard(item, cfg, giftName, coinType, initialCount, initialPriceSeeds) {
    const { el, formatPrice } = Dambo.utils;
    const countEl = el('span', 'gift-combo-count', `× ${Math.max(1, Math.floor(initialCount))}`);
    const cny = coinType === 'gold' ? formatPrice(initialPriceSeeds) : '';
    const priceEl = cny ? el('span', 'price-badge', cny) : null;
    const div = el('div', 'danmaku-item item-gift',
        buildUserIdentity(item, cfg, { extraBadge: { className: 'event-badge badge-gift', text: '🎁' } }),
        el('span', 'event-action', '送出了'),
        el('span', 'event-highlight', giftName),
        countEl,
        priceEl,
    );
    return { el: div, countEl, priceEl };
}
