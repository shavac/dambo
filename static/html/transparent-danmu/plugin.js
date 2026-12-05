(function () {
    const overlayLayout = document.querySelector('.overlay-layout');
    const scPinBar = document.getElementById('sc-pin-bar');
    const container = document.getElementById('danmaku-container');
    const enterDock = document.getElementById('enter-dock');

    const FONT_STACKS = {
        system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
        sans: '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
        rounded: '"SF Pro Rounded", "Hiragino Maru Gothic ProN", "YouYuan", "PingFang SC", "Microsoft YaHei", ui-rounded, sans-serif',
        serif: '"Songti SC", "Noto Serif CJK SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
        mono: '"JetBrains Mono", "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    };

    const searchParams = new URLSearchParams(window.location.search);
    const hasQueryOverride = {
        bg_opacity: searchParams.has('bg_opacity') || searchParams.has('opacity'),
        font_family: searchParams.has('font_family'),
        custom_font: searchParams.has('custom_font'),
        font_weight: searchParams.has('font_weight'),
        text_color: searchParams.has('text_color'),
        name_color_mode: searchParams.has('name_color_mode'),
        name_color: searchParams.has('name_color'),
        stroke_color: searchParams.has('stroke_color'),
        stroke_strength: searchParams.has('stroke_strength'),
        font_scale: searchParams.has('font_scale'),
        spacing_scale: searchParams.has('spacing_scale'),
        show_like: searchParams.has('show_like'),
        max_items: searchParams.has('max_items'),
        max_pin_cards: searchParams.has('max_pin_cards'),
        show_enter: searchParams.has('show_enter'),
        enter_ttl_ms: searchParams.has('enter_ttl_ms'),
        show_avatar: searchParams.has('show_avatar'),
        show_medal: searchParams.has('show_medal'),
    };

    function clampNum(raw, min, max, fallback) {
        const n = Number(raw);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, n));
    }

    function normalizeHexColor(raw, fallback) {
        const str = String(raw || '').trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(str)) {
            if (str.length === 4) {
                return (
                    '#' +
                    str[1] + str[1] +
                    str[2] + str[2] +
                    str[3] + str[3]
                ).toLowerCase();
            }
            return str.toLowerCase();
        }
        return fallback;
    }

    function hexToRgba(hex, alpha) {
        const norm = normalizeHexColor(hex, '#000000');
        const r = parseInt(norm.slice(1, 3), 16);
        const g = parseInt(norm.slice(3, 5), 16);
        const b = parseInt(norm.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
    }

    function resolveFontFamily(preset, customFont) {
        if (preset === 'custom') {
            const parts = String(customFont || '')
                .split(',')
                .map((s) => s.trim().replace(/^["']+|["']+$/g, '').replace(/[;"'\\]/g, ''))
                .filter(Boolean)
                .map((name) => (/^[a-zA-Z0-9_-]+$/.test(name) ? name : `"${name}"`));
            if (parts.length > 0) {
                return `${parts.join(', ')}, ${FONT_STACKS.system}`;
            }
        }
        return FONT_STACKS[preset] || FONT_STACKS.system;
    }

    function buildTextStrokeAndShadow(strengthRaw, colorHex) {
        const s = clampNum(strengthRaw, 0, 4, 1);
        const hex = normalizeHexColor(colorHex, '#000000');
        if (s <= 0.01) {
            return { stroke: '0px transparent', shadow: 'none' };
        }
        if (s <= 1.05) {
            const a1 = (0.78 * s).toFixed(2);
            const a2 = (0.45 * s).toFixed(2);
            return {
                stroke: '0px transparent',
                shadow: `0 1px ${(2 * s).toFixed(1)}px ${hexToRgba(hex, Number(a1))}, 0 0 ${(6 * s).toFixed(1)}px ${hexToRgba(hex, Number(a2))}`,
            };
        }
        const outline = Math.min(3.6, (s - 0.6) * 0.85);
        const r = Math.min(3.5, Math.max(0.8, (s - 0.5) * 0.65));
        const d = (r * 0.72).toFixed(2);
        const rStr = r.toFixed(2);
        const shadowParts = [
            `${rStr}px 0 0 ${hex}`,
            `-${rStr}px 0 0 ${hex}`,
            `0 ${rStr}px 0 ${hex}`,
            `0 -${rStr}px 0 ${hex}`,
            `${d}px ${d}px 0 ${hex}`,
            `-${d}px ${d}px 0 ${hex}`,
            `${d}px -${d}px 0 ${hex}`,
            `-${d}px -${d}px 0 ${hex}`,
            `0 ${Math.round(s + 1)}px ${Math.round(s * 2.5 + 2)}px ${hexToRgba(hex, 0.58)}`,
        ];
        return {
            stroke: `${outline.toFixed(2)}px ${hex}`,
            shadow: shadowParts.join(', '),
        };
    }

    const rawQueryOpacity = searchParams.has('bg_opacity')
        ? searchParams.get('bg_opacity')
        : searchParams.get('opacity');
    const rawQueryFont = Dambo.utils.getQueryParam('font_family', 'system');
    const runtimeConfig = {
        bgOpacity: hasQueryOverride.bg_opacity ? clampNum(rawQueryOpacity, 0, 1, 0.75) : 0.75,
        fontFamily: (rawQueryFont && (rawQueryFont in FONT_STACKS || rawQueryFont === 'custom')) ? rawQueryFont : 'system',
        customFont: String(Dambo.utils.getQueryParam('custom_font', '') || ''),
        fontWeight: Dambo.utils.getQueryParam('font_weight', 'normal') === 'bold' ? 'bold' : 'normal',
        textColor: normalizeHexColor(Dambo.utils.getQueryParam('text_color', '#f8fafc'), '#f8fafc'),
        nameColorMode: Dambo.utils.getQueryParam('name_color_mode', 'identity') === 'custom' ? 'custom' : 'identity',
        nameColor: normalizeHexColor(Dambo.utils.getQueryParam('name_color', '#94a3b8'), '#94a3b8'),
        strokeColor: normalizeHexColor(Dambo.utils.getQueryParam('stroke_color', '#000000'), '#000000'),
        strokeStrength: clampNum(Dambo.utils.getQueryParam('stroke_strength', '1'), 0, 4, 1),
        fontScale: clampNum(Dambo.utils.getQueryParam('font_scale', '1'), 0.5, 2.5, 1),
        spacingScale: clampNum(Dambo.utils.getQueryParam('spacing_scale', '1'), 0.4, 2.5, 1),
        showLike: Dambo.utils.getQueryBool('show_like', false),
        maxItems: Math.max(10, Math.min(200, Number(Dambo.utils.getQueryParam('max_items', '60')) || 60)),
        maxPinCards: Math.max(0, Math.min(10, Number(Dambo.utils.getQueryParam('max_pin_cards', '4')) || 4)),
        showEnter: Dambo.utils.getQueryBool('show_enter', true),
        enterTtlMs: Math.max(1000, Math.min(15000, Number(Dambo.utils.getQueryParam('enter_ttl_ms', '3000')) || 3000)),
        showAvatar: Dambo.utils.getQueryBool('show_avatar', true),
        showMedal: Dambo.utils.getQueryBool('show_medal', true),
    };

    const GIFT_COMBO_WINDOW_MS = 4000;
    const RECENT_GIFT_TAIL_LIMIT = 8;
    const SCROLL_BOTTOM_THRESHOLD_PX = 24;
    const FADE_MS = 280;

    const INTERACT_ICONS = {
        guard_enter: '',
        follow: '❤️',
        special_follow: '⭐',
        mutual_follow: '🤝',
        share: '🔗',
        like: '👍',
    };

    const SYSTEM_EVENT_SPECS = {
        live: { icon: '🟢', fallback: '直播开始', alert: false },
        preparing: { icon: '🌙', fallback: '主播下播', alert: false },
        room_change: { icon: '📢', prefix: '房间变更：', fallback: '房间信息变更', alert: false },
        room_silent: { icon: '🔇', fallback: '房间禁言状态变更', alert: false },
        room_block: { icon: '🚫', includeUname: true, fallback: '被禁言', alert: true },
        warning: { icon: '⚠️', fallback: '系统警告', alert: true },
        cut_off: { icon: '⚠️', fallback: '直播已切断', alert: true },
    };

    const timerBag = Dambo.utils.createTimerBag();
    const enterTimers = Dambo.utils.createTimerBag();
    const autoScroll = Dambo.utils.createAutoScroll(container, {
        thresholdPx: SCROLL_BOTTOM_THRESHOLD_PX,
    });
    const comboEntriesByEl = new WeakMap();
    const seenPinKeys = new Set();

    function applyVisualConfig() {
        const rootStyle = document.documentElement && document.documentElement.style;
        if (rootStyle) {
            const alpha = clampNum(runtimeConfig.bgOpacity, 0, 1, 0.75);
            const borderAlpha = Math.min(0.24, alpha * 0.16);
            const dividerAlpha = Math.min(0.2, alpha * (0.1 / 0.75));
            const isBold = runtimeConfig.fontWeight === 'bold';
            const fx = buildTextStrokeAndShadow(runtimeConfig.strokeStrength, runtimeConfig.strokeColor);

            rootStyle.setProperty('--capsule-bg', `rgba(18, 20, 26, ${alpha.toFixed(3)})`);
            rootStyle.setProperty('--capsule-border', `rgba(255, 255, 255, ${borderAlpha.toFixed(3)})`);
            rootStyle.setProperty('--hairline-divider', `rgba(255, 255, 255, ${dividerAlpha.toFixed(3)})`);
            rootStyle.setProperty('--capsule-blur', alpha > 0.001 ? 'blur(8px)' : 'none');

            rootStyle.setProperty('--td-font-family', resolveFontFamily(runtimeConfig.fontFamily, runtimeConfig.customFont));
            rootStyle.setProperty('--td-font-weight', isBold ? '700' : '400');
            rootStyle.setProperty('--td-name-weight', isBold ? '700' : '500');
            rootStyle.setProperty('--td-strong-weight', isBold ? '800' : '700');
            rootStyle.setProperty('--td-text-color', runtimeConfig.textColor);
            rootStyle.setProperty('--td-name-color', runtimeConfig.nameColor);
            rootStyle.setProperty('--td-text-stroke', fx.stroke);
            rootStyle.setProperty('--td-text-shadow', fx.shadow);
            rootStyle.setProperty('--td-font-scale', String(runtimeConfig.fontScale));
            rootStyle.setProperty('--td-spacing-scale', String(runtimeConfig.spacingScale));
        }
        if (overlayLayout) {
            overlayLayout.classList.toggle('custom-name-color', runtimeConfig.nameColorMode === 'custom');
        }
        if (enterDock) {
            enterDock.classList.toggle('hidden', !runtimeConfig.showEnter);
        }
    }

    function applyPlatformConfig(cfg) {
        if (!cfg || typeof cfg !== 'object') return;
        if (!hasQueryOverride.bg_opacity && typeof cfg.bg_opacity === 'number' && Number.isFinite(cfg.bg_opacity)) {
            runtimeConfig.bgOpacity = clampNum(cfg.bg_opacity, 0, 1, 0.75);
        }
        if (!hasQueryOverride.font_family && typeof cfg.font_family === 'string') {
            runtimeConfig.fontFamily = (cfg.font_family in FONT_STACKS || cfg.font_family === 'custom')
                ? cfg.font_family
                : 'system';
        }
        if (!hasQueryOverride.custom_font && typeof cfg.custom_font === 'string') {
            runtimeConfig.customFont = cfg.custom_font;
        }
        if (!hasQueryOverride.font_weight && typeof cfg.font_weight === 'string') {
            runtimeConfig.fontWeight = cfg.font_weight === 'bold' ? 'bold' : 'normal';
        }
        if (!hasQueryOverride.text_color && typeof cfg.text_color === 'string') {
            runtimeConfig.textColor = normalizeHexColor(cfg.text_color, '#f8fafc');
        }
        if (!hasQueryOverride.name_color_mode && typeof cfg.name_color_mode === 'string') {
            runtimeConfig.nameColorMode = cfg.name_color_mode === 'custom' ? 'custom' : 'identity';
        }
        if (!hasQueryOverride.name_color && typeof cfg.name_color === 'string') {
            runtimeConfig.nameColor = normalizeHexColor(cfg.name_color, '#94a3b8');
        }
        if (!hasQueryOverride.stroke_color && typeof cfg.stroke_color === 'string') {
            runtimeConfig.strokeColor = normalizeHexColor(cfg.stroke_color, '#000000');
        }
        if (!hasQueryOverride.stroke_strength && typeof cfg.stroke_strength === 'number' && Number.isFinite(cfg.stroke_strength)) {
            runtimeConfig.strokeStrength = clampNum(cfg.stroke_strength, 0, 4, 1);
        }
        if (!hasQueryOverride.font_scale && typeof cfg.font_scale === 'number' && Number.isFinite(cfg.font_scale)) {
            runtimeConfig.fontScale = clampNum(cfg.font_scale, 0.5, 2.5, 1);
        }
        if (!hasQueryOverride.spacing_scale && typeof cfg.spacing_scale === 'number' && Number.isFinite(cfg.spacing_scale)) {
            runtimeConfig.spacingScale = clampNum(cfg.spacing_scale, 0.4, 2.5, 1);
        }
        if (!hasQueryOverride.show_like && typeof cfg.show_like === 'boolean') {
            runtimeConfig.showLike = cfg.show_like;
        }
        if (!hasQueryOverride.max_items && typeof cfg.max_items === 'number' && Number.isFinite(cfg.max_items)) {
            runtimeConfig.maxItems = Math.max(10, Math.min(200, Math.floor(cfg.max_items)));
            pruneOverflowItems();
        }
        if (!hasQueryOverride.max_pin_cards && typeof cfg.max_pin_cards === 'number' && Number.isFinite(cfg.max_pin_cards)) {
            runtimeConfig.maxPinCards = Math.max(0, Math.min(10, Math.floor(cfg.max_pin_cards)));
            if (scPinBar) {
                while (scPinBar.children.length > runtimeConfig.maxPinCards) {
                    scPinBar.removeChild(scPinBar.lastChild);
                }
                if (runtimeConfig.maxPinCards === 0 || scPinBar.children.length === 0) {
                    scPinBar.classList.add('hidden');
                }
            }
        }
        if (!hasQueryOverride.show_enter && typeof cfg.show_enter === 'boolean') {
            runtimeConfig.showEnter = cfg.show_enter;
            if (!runtimeConfig.showEnter && enterDock) {
                enterTimers.clearAll();
                enterDock.replaceChildren();
            }
        }
        if (!hasQueryOverride.enter_ttl_ms && typeof cfg.enter_ttl_ms === 'number' && Number.isFinite(cfg.enter_ttl_ms)) {
            runtimeConfig.enterTtlMs = Math.max(1000, Math.min(15000, Math.floor(cfg.enter_ttl_ms)));
        }
        if (!hasQueryOverride.show_avatar && typeof cfg.show_avatar === 'boolean') {
            runtimeConfig.showAvatar = cfg.show_avatar;
        }
        if (!hasQueryOverride.show_medal && typeof cfg.show_medal === 'boolean') {
            runtimeConfig.showMedal = cfg.show_medal;
        }
        applyVisualConfig();
    }

    function clearAllState() {
        timerBag.clearAll();
        giftCombos.clear();
        enterTimers.clearAll();
        autoScroll.reset();
        seenPinKeys.clear();
        container.replaceChildren();
        if (enterDock) {
            enterDock.replaceChildren();
        }
        if (scPinBar) {
            scPinBar.replaceChildren();
            scPinBar.classList.add('hidden');
        }
    }

    function createSpan(className, text) {
        const span = document.createElement('span');
        span.className = className;
        span.textContent = text;
        return span;
    }

    function appendSpan(parentEl, className, text) {
        const span = createSpan(className, text);
        parentEl.appendChild(span);
        return span;
    }

    function replayClassAnimation(el, className) {
        if (!el) return;
        el.classList.remove(className);
        void el.offsetWidth;
        el.classList.add(className);
    }

    function createGuardAnchorSlot(guardLevel) {
        const level = Number(guardLevel) || 0;
        const span = document.createElement('span');
        if (level === 1 || level === 2 || level === 3) {
            span.className = `guard-anchor-slot guard-level-${level}`;
            span.textContent = '\u2693\uFE0E';
            const label = Dambo.utils.guardLevelName(level);
            if (label) {
                span.title = label;
                span.setAttribute('aria-label', label);
            }
        } else {
            span.className = 'guard-anchor-slot is-empty';
            span.setAttribute('aria-hidden', 'true');
        }
        return span;
    }

    function buildUserIdentity(item, options = {}) {
        const showAvatar = options.showAvatar !== false && runtimeConfig.showAvatar;
        const showMedal = options.showMedal !== false && runtimeConfig.showMedal;
        const showGuard = options.showGuard !== false;
        const showColon = Boolean(options.showColon);

        const identity = document.createElement('span');
        identity.className = showColon ? 'user-identity has-colon' : 'user-identity';

        if (showAvatar) {
            if (options.avatarFallbackIcon && !item.face) {
                appendSpan(identity, 'event-icon', options.avatarFallbackIcon);
            } else {
                const avatar = Dambo.utils.createAvatar(item, 'avatar');
                if (options.avatarFallbackIcon) {
                    avatar.onerror = () => {
                        avatar.replaceWith(createSpan('event-icon', options.avatarFallbackIcon));
                    };
                }
                identity.appendChild(avatar);
            }
        }

        if (showMedal && item.medal_name) {
            appendSpan(
                identity,
                'medal-badge',
                `${item.medal_name} ${item.medal_level || ''}`.trim()
            );
        }

        if (options.extraBadge && options.extraBadge.text) {
            appendSpan(identity, options.extraBadge.className, options.extraBadge.text);
        }

        appendSpan(identity, 'sender-name', item.uname || item.username || 'Viewer');
        identity.appendChild(createGuardAnchorSlot(showGuard ? item?.guard_level : 0));
        if (showColon) {
            appendSpan(identity, 'name-colon', '：');
        }
        return identity;
    }

    function renderTextOrEmotes(parentEl, item) {
        Dambo.utils.renderContent(parentEl, item, {
            stickerClass: 'danmaku-sticker',
            emotClass: 'danmaku-emot',
        });
    }

    function showEnterInDock(item, options) {
        if (!enterDock || !item || !runtimeConfig.showEnter) return;

        const delayMs = Dambo.utils.remainingDurationMs(item, runtimeConfig.enterTtlMs, {
            isSnapshot: Boolean(options?.isSnapshot),
        });
        if (delayMs <= 0) return;

        enterTimers.clearAll();
        enterDock.replaceChildren();

        const row = document.createElement('div');
        row.className = 'item-enter';
        row.appendChild(
            buildUserIdentity(item, {
                showAvatar: true,
                avatarFallbackIcon: '👋',
            })
        );
        appendSpan(row, 'event-action', Dambo.utils.formatInteract(item).summaryText);
        enterDock.appendChild(row);

        enterTimers.set(() => {
            if (!row.isConnected) return;
            row.classList.add('fade-out');
            enterTimers.set(() => {
                if (row.parentElement === enterDock) {
                    row.remove();
                }
            }, FADE_MS);
        }, delayMs);
    }

    function pinnedHighlightKey(item) {
        if (item.id !== undefined && item.id !== null) {
            return `id:${item.id}`;
        }
        return `${item.kind}:${item.uid || 0}:${item.timestamp || 0}:${item.content || ''}`;
    }

    function addPinnedHighlight(item, options) {
        if (!scPinBar || runtimeConfig.maxPinCards === 0) return;
        if (!Dambo.utils.isSuperChat(item.kind) && item.kind !== 'guard') return;
        const key = pinnedHighlightKey(item);
        if (seenPinKeys.has(key)) return;

        const totalMs = Dambo.utils.superChatDurationMs(item);
        const remainingMs = Dambo.utils.remainingDurationMs(item, totalMs, {
            isSnapshot: Boolean(options?.isSnapshot),
            minMs: 3000,
        });
        if (remainingMs <= 0) return;
        seenPinKeys.add(key);

        const isGuard = item.kind === 'guard';
        const guardInfo = isGuard ? Dambo.utils.formatGuard(item) : null;
        const card = document.createElement('div');
        card.className = `sc-pin-card ${isGuard ? 'kind-guard' : 'kind-sc'}`;

        const header = document.createElement('div');
        header.className = 'sc-pin-header';
        header.appendChild(buildUserIdentity(item, { showAvatar: true }));
        const cnyText = Dambo.utils.formatPrice(item.price);
        const badgeText = isGuard
            ? (cnyText ? `${guardInfo.badgeLabel} ${cnyText}` : guardInfo.badgeLabel)
            : `SC ${cnyText || '¥0'}`;
        appendSpan(header, 'price-badge price-sc', badgeText);
        card.appendChild(header);

        const bodyText = isGuard ? guardInfo.summaryText : (item.content || '');
        if (bodyText || item.emoticon) {
            const body = document.createElement('div');
            body.className = 'sc-pin-body';
            if (isGuard && !item.emoticon) {
                body.textContent = bodyText;
            } else {
                renderTextOrEmotes(body, item);
            }
            card.appendChild(body);
        }

        const track = document.createElement('div');
        track.className = 'sc-pin-progress-track';
        const bar = document.createElement('div');
        bar.className = 'sc-pin-progress-bar';
        bar.style.transition = `transform ${remainingMs}ms linear`;
        track.appendChild(bar);
        card.appendChild(track);

        scPinBar.classList.remove('hidden');
        scPinBar.prepend(card);
        while (scPinBar.children.length > runtimeConfig.maxPinCards) {
            scPinBar.removeChild(scPinBar.lastChild);
        }

        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                bar.style.transform = 'scaleX(0)';
            });
        });

        timerBag.set(() => {
            if (!card.isConnected) return;
            card.classList.add('fade-out');
            timerBag.set(() => {
                if (card.isConnected) {
                    card.remove();
                }
                if (scPinBar.children.length === 0) {
                    scPinBar.classList.add('hidden');
                }
            }, FADE_MS);
        }, remainingMs);
    }

    function formatGiftComboCount(totalCount) {
        return `× ${Math.max(1, Math.floor(totalCount))}`;
    }

    function shouldRelocateGiftToBottom(el) {
        if (!el || !container || el.parentElement !== container || !el.nextElementSibling) {
            return false;
        }
        let afterCount = 0;
        for (let cur = el.nextElementSibling; cur; cur = cur.nextElementSibling) {
            afterCount++;
            if (afterCount >= RECENT_GIFT_TAIL_LIMIT) return true;
        }
        const cRect = container.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        return cRect.height > 0 && eRect.height > 0 && eRect.top < cRect.top - 2;
    }

    function pruneOverflowItems() {
        while (container.children.length > runtimeConfig.maxItems) {
            const oldest = container.firstElementChild;
            if (!oldest) break;
            const comboKey = oldest.dataset ? oldest.dataset.giftComboKey : '';
            const trackedEntry = comboEntriesByEl.get(oldest);
            oldest.remove();
            if (comboKey && trackedEntry) {
                giftCombos.expire(comboKey, trackedEntry);
            }
        }
    }

    function buildGiftCard(item, giftName, coinType, initialCount, initialPriceSeeds) {
        const div = document.createElement('div');
        div.className = 'danmaku-item item-gift';

        div.appendChild(
            buildUserIdentity(item, {
                extraBadge: { className: 'event-badge badge-gift', text: '🎁' },
            })
        );
        appendSpan(div, 'event-action', '送出了');
        appendSpan(div, 'event-highlight', giftName);
        const countEl = appendSpan(div, 'gift-combo-count', formatGiftComboCount(initialCount));

        let priceEl = null;
        const cny = coinType === 'gold' ? Dambo.utils.formatPrice(initialPriceSeeds) : '';
        if (cny) {
            priceEl = appendSpan(div, 'price-badge', cny);
        }
        return { el: div, countEl, priceEl };
    }

    function updateGiftPriceBadge(entry) {
        if (entry.coinType !== 'gold' || !entry.data) return;
        const cny = Dambo.utils.formatPrice(entry.totalPriceSeeds);
        if (!cny) return;
        if (!entry.data.priceEl) {
            entry.data.priceEl = appendSpan(entry.data.el, 'price-badge', cny);
        } else {
            entry.data.priceEl.textContent = cny;
        }
    }

    const giftCombos = Dambo.utils.createGiftComboTracker({
        windowMs: GIFT_COMBO_WINDOW_MS,
        useServerComboStayTime: true,
        canMerge: (entry) => Boolean(entry.data && entry.data.el && entry.data.el.isConnected),
        onCreate: (entry, item, opts) => {
            const isSnapshot = Boolean(opts?.isSnapshot);
            const ui = buildGiftCard(
                item,
                entry.giftName,
                entry.coinType,
                entry.totalCount,
                entry.totalPriceSeeds
            );
            ui.el.dataset.giftComboKey = entry.key;
            comboEntriesByEl.set(ui.el, entry);
            entry.data = ui;

            container.appendChild(ui.el);
            pruneOverflowItems();

            if (ui.el.isConnected && !isSnapshot) {
                replayClassAnimation(ui.countEl, 'is-pulsing');
            }
            autoScroll.schedule();
        },
        onUpdate: (entry, _delta, _item, opts) => {
            const ui = entry.data;
            if (!ui || !ui.el.isConnected) return;
            const isSnapshot = Boolean(opts?.isSnapshot);

            if (shouldRelocateGiftToBottom(ui.el)) {
                container.appendChild(ui.el);
                if (!isSnapshot) {
                    replayClassAnimation(ui.el, 'is-relocated');
                }
            }

            ui.countEl.textContent = formatGiftComboCount(entry.totalCount);
            updateGiftPriceBadge(entry);

            if (!isSnapshot) {
                replayClassAnimation(ui.countEl, 'is-pulsing');
            }
            autoScroll.schedule();
        },
        onExpire: (entry) => {
            const ui = entry.data;
            if (ui && ui.el && ui.el.dataset && ui.el.dataset.giftComboKey === entry.key) {
                delete ui.el.dataset.giftComboKey;
            }
        },
    });

    function buildGuardItem(item) {
        const guardInfo = Dambo.utils.formatGuard(item);
        const div = document.createElement('div');
        div.className = 'danmaku-item item-guard';

        div.appendChild(
            buildUserIdentity(item, {
                extraBadge: { className: 'event-badge badge-guard', text: guardInfo.badgeLabel },
            })
        );
        if (guardInfo.actionText) {
            appendSpan(div, 'event-action', guardInfo.actionText);
        }
        appendSpan(div, 'event-highlight', guardInfo.highlightText || '大航海');

        const cny = Dambo.utils.formatPrice(item.price);
        if (cny) {
            appendSpan(div, 'price-badge', cny);
        }
        return div;
    }

    function buildSuperChatItem(item) {
        const div = document.createElement('div');
        div.className = 'danmaku-item item-superchat item-super_chat';

        const header = document.createElement('div');
        header.className = 'sc-header';
        header.appendChild(buildUserIdentity(item));
        const priceText = Dambo.utils.formatPrice(item.price) || '¥0';
        appendSpan(header, 'price-badge price-sc', `SC ${priceText}`);
        div.appendChild(header);

        if (item.content || item.emoticon) {
            const body = document.createElement('div');
            body.className = 'sc-body';
            renderTextOrEmotes(body, item);
            div.appendChild(body);
        }
        return div;
    }

    function buildInteractionItem(kind, item) {
        const div = document.createElement('div');
        div.className = `danmaku-item item-interaction item-${kind}`;

        const icon = INTERACT_ICONS[kind] || '';
        div.appendChild(
            buildUserIdentity(item, {
                extraBadge: icon ? { className: 'event-icon', text: icon } : null,
            })
        );
        const actionText =
            kind === 'like'
                ? item.content || '为主播点赞了'
                : Dambo.utils.formatInteract(item).summaryText;
        appendSpan(div, 'event-action', actionText);
        return div;
    }

    function buildSystemItem(kind, item) {
        const spec = SYSTEM_EVENT_SPECS[kind] || { icon: '📢', fallback: '', alert: false };
        const div = document.createElement('div');
        div.className = `danmaku-item item-system${spec.alert ? ' item-alert' : ''}`;

        let text = item.content || '';
        if (spec.prefix) {
            text = text ? `${spec.prefix}${text}` : spec.fallback;
        } else if (spec.includeUname) {
            const uname = item.uname ? `${item.uname} ` : '';
            text = `${uname}${text || spec.fallback}`;
        } else {
            text = text || spec.fallback;
        }

        appendSpan(div, 'event-icon', spec.icon);
        appendSpan(div, 'system-text', text);
        return div;
    }

    function buildChatItem(item) {
        const div = document.createElement('div');
        div.className = 'danmaku-item item-chat';

        div.appendChild(buildUserIdentity(item, { showColon: true }));
        const content = document.createElement('span');
        content.className = 'danmaku-content';
        renderTextOrEmotes(content, item);
        div.appendChild(content);
        return div;
    }

    function renderItem(item, options = {}) {
        if (!item) return;
        const kind = item.kind || 'chat';

        if (kind === 'like' && !runtimeConfig.showLike) return;
        if (
            kind === 'room_info' ||
            kind === 'session_end' ||
            kind === 'reconnected' ||
            kind === 'superchat_delete' ||
            kind === 'combo_end'
        ) {
            return;
        }

        if (kind === 'enter') {
            showEnterInDock(item, options);
            return;
        }

        if (Dambo.utils.isSuperChat(kind) || kind === 'guard') {
            addPinnedHighlight(item, options);
        }

        if (kind === 'gift') {
            giftCombos.push(item, options);
            return;
        }

        let div = null;
        if (kind === 'guard') {
            div = buildGuardItem(item);
        } else if (Dambo.utils.isSuperChat(kind)) {
            div = buildSuperChatItem(item);
        } else if (kind in INTERACT_ICONS) {
            div = buildInteractionItem(kind, item);
        } else if (kind in SYSTEM_EVENT_SPECS) {
            div = buildSystemItem(kind, item);
        } else {
            div = buildChatItem(item);
        }

        if (!div) return;
        container.appendChild(div);
        pruneOverflowItems();
        autoScroll.schedule();
    }

    applyVisualConfig();

    const isStaticSceneLocked = Boolean(
        Dambo.scene && ((typeof Dambo.scene.key === 'string' && Dambo.scene.key.trim()) || Dambo.scene.id > 0)
    );
    let activeFollowSceneId = 0;
    let configReloadSeq = 0;

    function loadEffectiveConfig() {
        if (!Dambo.config) return;
        const seq = ++configReloadSeq;
        const promise = isStaticSceneLocked
            ? Dambo.config.get()
            : Dambo.config.getForScene(activeFollowSceneId);
        promise
            .then((cfg) => {
                if (seq !== configReloadSeq) return;
                applyPlatformConfig(cfg);
            })
            .catch(() => {});
    }

    if (isStaticSceneLocked) {
        loadEffectiveConfig();
        if (Dambo.config && typeof Dambo.config.watch === 'function') {
            Dambo.config.watch(() => loadEffectiveConfig());
        }
    } else {
        if (Dambo.scene && typeof Dambo.scene.active === 'function') {
            Dambo.scene
                .active()
                .then((sid) => {
                    activeFollowSceneId = Number(sid || 0);
                    loadEffectiveConfig();
                })
                .catch(() => {
                    activeFollowSceneId = 0;
                    loadEffectiveConfig();
                });
        } else {
            loadEffectiveConfig();
        }
        if (Dambo.scene && typeof Dambo.scene.onActiveChange === 'function') {
            try {
                Dambo.scene.onActiveChange((nextId) => {
                    const normalized = Number(nextId || 0);
                    if (normalized === activeFollowSceneId) return;
                    activeFollowSceneId = normalized;
                    loadEffectiveConfig();
                });
            } catch (_) {}
        }
        if (Dambo.config && typeof Dambo.config.watchAllScenes === 'function') {
            try {
                Dambo.config.watchAllScenes((ev) => {
                    const evScene = ev && ev.scene !== undefined ? Number(ev.scene) : null;
                    if (evScene === null || evScene === 0 || evScene === activeFollowSceneId) {
                        loadEffectiveConfig();
                    }
                });
            } catch (_) {}
        }
    }

    const client = Dambo.connect({
        channel: 'feed',
        replaySnapshot: false,
    });

    client.on('snapshot', (snapshotData) => {
        clearAllState();
        const items = snapshotData?.items;
        if (!Array.isArray(items)) return;

        const now = Date.now();
        items
            .filter((it) => it && it.kind !== 'enter')
            .slice(-runtimeConfig.maxItems)
            .forEach((it) => renderItem(it, { isSnapshot: true }));

        giftCombos.pruneExpiredSnapshots();

        for (let i = items.length - 1; i >= 0; i--) {
            const it = items[i];
            if (it && it.kind === 'enter') {
                if (it.timestamp && now - it.timestamp < runtimeConfig.enterTtlMs) {
                    showEnterInDock(it, { isSnapshot: true });
                }
                break;
            }
        }
    });

    client.on('event', (item, meta) => {
        renderItem(item, meta || { isSnapshot: false });
    });
})();
