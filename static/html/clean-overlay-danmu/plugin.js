(function () {
    'use strict';

    const viewportEl = document.getElementById('danmu-viewport');
    const listEl = document.getElementById('danmu-list');

    const DEFAULTS = {
        align: 'right',
        font_size: 22,
        meta_font_size: 13,
        text_color: '#ffffff',
        meta_color: '#ffffff',
        stroke_width: 2.5,
        stroke_color: '#0f172a',
        line_height: 1.35,
        item_gap: 14,
        show_avatar: true,
        show_medal: true,
        show_guard: true,
        max_items: 25,
        fade_height: 96,
        sticker_size: 96,
    };

    const runtimeConfig = Object.assign({}, DEFAULTS);
    const recentItems = [];

    // Multi-Scene binding:
    // - Without `?scene=`: dynamically follows Dambo's active Live Scene with 3-tier inheritance
    // - With `?scene=<slug_or_id>`: locked to that specific Live Scene
    const explicitSceneKey =
        Dambo.scene && typeof Dambo.scene.key === 'string' && Dambo.scene.key.trim()
            ? Dambo.scene.key.trim()
            : Dambo.scene && Dambo.scene.id > 0
              ? String(Dambo.scene.id)
              : '';
    const isStaticLocked = Boolean(explicitSceneKey);
    let activeFollowSceneId = 0;
    let configReloadSeq = 0;

    const autoScroll = Dambo.utils.createAutoScroll(listEl, {
        thresholdPx: 32,
    });

    function clampNum(raw, min, max, fallback) {
        const n = Number(raw);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    function normalizeHexColor(raw, fallback) {
        const str = String(raw || '').trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(str)) {
            return str;
        }
        return fallback;
    }

    function buildStrokeShadow(widthPx, color) {
        const w = Math.max(0, Number(widthPx) || 0);
        if (w <= 0.05) {
            return '0 1px 3px rgba(0, 0, 0, 0.45)';
        }
        const r = Math.min(6, Math.max(1, w * 0.85));
        const d = (r * 0.72).toFixed(2);
        const rStr = r.toFixed(2);
        return [
            `${rStr}px 0 0 ${color}`,
            `-${rStr}px 0 0 ${color}`,
            `0 ${rStr}px 0 ${color}`,
            `0 -${rStr}px 0 ${color}`,
            `${d}px ${d}px 0 ${color}`,
            `-${d}px ${d}px 0 ${color}`,
            `${d}px -${d}px 0 ${color}`,
            `-${d}px -${d}px 0 ${color}`,
            `0 ${Math.round(w + 2)}px ${Math.round(w * 2 + 4)}px rgba(0, 0, 0, 0.55)`,
        ].join(', ');
    }

    function applyConfigToDom() {
        const root = document.documentElement;
        const align = runtimeConfig.align === 'left' ? 'left' : 'right';
        if (viewportEl) {
            viewportEl.classList.toggle('align-right', align === 'right');
            viewportEl.classList.toggle('align-left', align === 'left');
            viewportEl.classList.toggle('no-fade', runtimeConfig.fade_height <= 0);
        }

        root.style.setProperty('--cod-font-size', runtimeConfig.font_size + 'px');
        root.style.setProperty('--cod-meta-size', runtimeConfig.meta_font_size + 'px');
        root.style.setProperty('--cod-text-color', runtimeConfig.text_color);
        root.style.setProperty('--cod-meta-color', runtimeConfig.meta_color);
        root.style.setProperty('--cod-stroke-width', runtimeConfig.stroke_width + 'px');
        root.style.setProperty('--cod-stroke-color', runtimeConfig.stroke_color);
        root.style.setProperty('--cod-line-height', String(runtimeConfig.line_height));
        root.style.setProperty('--cod-item-gap', runtimeConfig.item_gap + 'px');
        root.style.setProperty('--cod-fade-height', runtimeConfig.fade_height + 'px');
        root.style.setProperty('--cod-sticker-size', runtimeConfig.sticker_size + 'px');
        root.style.setProperty(
            '--cod-stroke-shadow',
            buildStrokeShadow(runtimeConfig.stroke_width, runtimeConfig.stroke_color)
        );
    }

    function applyConfig(rawCfg) {
        const cfg = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
        const prevVisibility = [
            runtimeConfig.show_avatar,
            runtimeConfig.show_medal,
            runtimeConfig.show_guard,
        ].join('|');

        runtimeConfig.align = cfg.align === 'left' ? 'left' : 'right';
        runtimeConfig.font_size = Math.round(clampNum(cfg.font_size, 12, 48, DEFAULTS.font_size));
        runtimeConfig.meta_font_size = Math.round(
            clampNum(cfg.meta_font_size, 10, 28, DEFAULTS.meta_font_size)
        );
        runtimeConfig.text_color = normalizeHexColor(cfg.text_color, DEFAULTS.text_color);
        runtimeConfig.meta_color = normalizeHexColor(cfg.meta_color, DEFAULTS.meta_color);
        runtimeConfig.stroke_width = clampNum(cfg.stroke_width, 0, 8, DEFAULTS.stroke_width);
        runtimeConfig.stroke_color = normalizeHexColor(cfg.stroke_color, DEFAULTS.stroke_color);
        runtimeConfig.line_height = clampNum(cfg.line_height, 1.0, 2.2, DEFAULTS.line_height);
        runtimeConfig.item_gap = Math.round(clampNum(cfg.item_gap, 2, 40, DEFAULTS.item_gap));
        runtimeConfig.show_avatar =
            typeof cfg.show_avatar === 'boolean' ? cfg.show_avatar : DEFAULTS.show_avatar;
        runtimeConfig.show_medal =
            typeof cfg.show_medal === 'boolean' ? cfg.show_medal : DEFAULTS.show_medal;
        runtimeConfig.show_guard =
            typeof cfg.show_guard === 'boolean' ? cfg.show_guard : DEFAULTS.show_guard;
        runtimeConfig.max_items = Math.round(clampNum(cfg.max_items, 5, 100, DEFAULTS.max_items));
        runtimeConfig.fade_height = Math.round(
            clampNum(cfg.fade_height, 0, 320, DEFAULTS.fade_height)
        );
        runtimeConfig.sticker_size = Math.round(
            clampNum(cfg.sticker_size, 48, 180, DEFAULTS.sticker_size)
        );

        applyConfigToDom();
        pruneOverflow();

        const nextVisibility = [
            runtimeConfig.show_avatar,
            runtimeConfig.show_medal,
            runtimeConfig.show_guard,
        ].join('|');
        if (prevVisibility !== nextVisibility) {
            rerenderRecentItems();
        }
    }

    function guardIconForLevel(level) {
        const n = Number(level || 0);
        if (n === 1) return '👑';
        if (n === 2) return '⚓';
        if (n === 3) return '⛵';
        return '';
    }

    function buildDanmuElement(item) {
        const row = document.createElement('div');
        row.className = 'cod-item';

        // Line 1: Identity bar (DOM order: Avatar -> Guard -> Medal -> SC Tag -> Username)
        // CSS `flex-direction: row-reverse` in right-align mode renders right-to-left: Avatar -> Guard/Medal -> Username
        // CSS `flex-direction: row` in left-align mode renders left-to-right: Avatar -> Guard/Medal -> Username
        const meta = document.createElement('div');
        meta.className = 'cod-meta';

        if (runtimeConfig.show_avatar) {
            const avatar = Dambo.utils.createAvatar(item, 'cod-avatar');
            meta.appendChild(avatar);
        }

        if (runtimeConfig.show_guard) {
            const guardLevel = Number(item.guard_level || 0);
            const guardName = Dambo.utils.guardLevelName(guardLevel);
            if (guardName && guardLevel >= 1 && guardLevel <= 3) {
                const guardBadge = document.createElement('span');
                guardBadge.className = 'cod-guard guard-level-' + guardLevel;
                guardBadge.textContent = guardIconForLevel(guardLevel) + ' ' + guardName;
                meta.appendChild(guardBadge);
            }
        }

        if (runtimeConfig.show_medal && item.medal_name) {
            const medalBadge = document.createElement('span');
            medalBadge.className = 'cod-medal';
            const mName = document.createElement('span');
            mName.textContent = String(item.medal_name);
            medalBadge.appendChild(mName);
            const mLvlNum = Number(item.medal_level || 0);
            if (mLvlNum > 0) {
                const mLvl = document.createElement('span');
                mLvl.className = 'cod-medal-lvl';
                mLvl.textContent = String(mLvlNum);
                medalBadge.appendChild(mLvl);
            }
            meta.appendChild(medalBadge);
        }

        if (Dambo.utils.isSuperChat(item.kind)) {
            const cny = Dambo.utils.formatPrice(item.price);
            if (cny) {
                const scTag = document.createElement('span');
                scTag.className = 'cod-sc-tag';
                scTag.textContent = 'SC ' + cny;
                meta.appendChild(scTag);
            }
        }

        const unameEl = document.createElement('span');
        unameEl.className = 'cod-uname';
        unameEl.textContent = String(item.uname || item.username || 'Viewer');
        meta.appendChild(unameEl);

        row.appendChild(meta);

        // Line 2: Message text / mixed emots / standalone large sticker
        const body = document.createElement('div');
        body.className = item.emoticon ? 'cod-body is-sticker' : 'cod-body';
        Dambo.utils.renderContent(body, item, {
            stickerClass: 'cod-sticker',
            emotClass: 'cod-emot',
        });
        row.appendChild(body);

        return row;
    }

    function isDisplayableChatItem(item) {
        if (!item || typeof item !== 'object') return false;
        const kind = String(item.kind || '');
        if (kind !== 'chat' && !Dambo.utils.isSuperChat(kind)) {
            return false;
        }
        return Boolean(item.emoticon || (typeof item.content === 'string' && item.content.length > 0));
    }

    function pruneOverflow() {
        while (recentItems.length > runtimeConfig.max_items) {
            recentItems.shift();
        }
        while (listEl && listEl.children.length > runtimeConfig.max_items) {
            listEl.removeChild(listEl.firstElementChild);
        }
    }

    function rerenderRecentItems() {
        if (!listEl) return;
        listEl.replaceChildren();
        const frag = document.createDocumentFragment();
        const slice = recentItems.slice(-runtimeConfig.max_items);
        for (let i = 0; i < slice.length; i++) {
            frag.appendChild(buildDanmuElement(slice[i]));
        }
        listEl.appendChild(frag);
        autoScroll.schedule();
    }

    function appendItem(item) {
        if (!listEl || !isDisplayableChatItem(item)) return;
        recentItems.push(item);
        listEl.appendChild(buildDanmuElement(item));
        pruneOverflow();
        autoScroll.schedule();
    }

    function clearMessages() {
        recentItems.length = 0;
        if (listEl) {
            listEl.replaceChildren();
        }
        autoScroll.reset();
    }

    function loadEffectiveConfig() {
        const seq = ++configReloadSeq;
        const promise = isStaticLocked
            ? Dambo.config.get()
            : Dambo.config.getForScene(activeFollowSceneId);
        return promise.then(
            function (cfg) {
                if (seq !== configReloadSeq) return;
                applyConfig(cfg);
            },
            function () {}
        );
    }

    function initConfigSync() {
        applyConfigToDom();

        if (isStaticLocked) {
            loadEffectiveConfig();
            try {
                Dambo.config.watch(function () {
                    loadEffectiveConfig();
                });
            } catch (_) {}
            return;
        }

        // Dynamic follow mode: resolve current active scene & follow switches in real time
        Dambo.scene
            .active()
            .then(
                function (sid) {
                    activeFollowSceneId = Number(sid || 0);
                    return loadEffectiveConfig();
                },
                function () {
                    activeFollowSceneId = 0;
                    return loadEffectiveConfig();
                }
            );

        try {
            Dambo.scene.onActiveChange(function (nextId) {
                const normalized = Number(nextId || 0);
                if (normalized === activeFollowSceneId) return;
                activeFollowSceneId = normalized;
                loadEffectiveConfig();
            });
        } catch (_) {}

        try {
            Dambo.config.watchAllScenes(function (ev) {
                const evScene = ev && ev.scene !== undefined ? Number(ev.scene) : null;
                if (evScene === null || evScene === 0 || evScene === activeFollowSceneId) {
                    loadEffectiveConfig();
                }
            });
        } catch (_) {}
    }

    function initStream() {
        const client = Dambo.connect({
            channel: 'feed',
            replaySnapshot: false,
        });

        client.on('snapshot', function (snapshotData) {
            clearMessages();
            const items = snapshotData && Array.isArray(snapshotData.items) ? snapshotData.items : [];
            const chats = items.filter(isDisplayableChatItem).slice(-runtimeConfig.max_items);
            const frag = document.createDocumentFragment();
            for (let i = 0; i < chats.length; i++) {
                recentItems.push(chats[i]);
                frag.appendChild(buildDanmuElement(chats[i]));
            }
            if (listEl) {
                listEl.appendChild(frag);
            }
            autoScroll.schedule();
        });

        client.on('event', function (item) {
            appendItem(item);
        });
    }

    initConfigSync();
    initStream();
})();
