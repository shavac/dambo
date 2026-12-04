(function () {
    'use strict';

    const LOCALE_STORAGE_KEY = 'dambo_admin_locale';

    function makeSvgDataUri(svgMarkup) {
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgMarkup);
    }

    const BUILTIN_INLINE_EMOTS = {
        '[比心]': makeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>'
        ),
        '[打call]': makeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#38bdf8" stroke="#0f172a" stroke-width="3"/><path d="M15 30 L20 14 L24 22 L28 14 L33 30" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        ),
    };

    const BUILTIN_STICKERS = {
        call: {
            label: '[打CALL!]',
            url: makeSvgDataUri(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#ffffff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>'
            ),
        },
        heart: {
            label: '[爱心]',
            url: makeSvgDataUri(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#f472b6" stroke="#0f172a" stroke-width="5"/><path d="M70 90 C38 66 28 46 44 33 C55 24 66 32 70 42 C74 32 85 24 96 33 C112 46 102 66 70 90 Z" fill="#fef08a" stroke="#0f172a" stroke-width="4"/></svg>'
            ),
        },
    };

    const BUILTIN_AVATAR = makeSvgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#8b5cf6"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'
    );

    const I18N = {
        'zh-CN': {
            title: '弹幕输入器',
            mode_real: '真实发送',
            mode_sim: '模拟调试',
            status_sim: '本地事件总线',
            status_disconnected: '未连接直播间',
            status_not_logged_in: '未登录 B 站账号',
            status_ready: '{room}',
            ph_real: '输入真实弹幕（回车发送，最多 40 字）…',
            ph_sim: '输入模拟弹幕（回车注入事件总线）…',
            ph_uname: '发送者昵称',
            ph_medal: '勋章名（可空）',
            guard_0: '无大航海',
            guard_3: '舰长',
            guard_2: '提督',
            guard_1: '总督',
            lbl_emotes: '测试表情',
            sticker_call: '大图: 打CALL!',
            sticker_heart: '大图: 爱心',
            btn_send: '发送',
            btn_sending: '发送中',
            sent_real: '已发送真实弹幕：{text}',
            sent_sim: '已注入模拟弹幕：{text}',
            err_empty: '请输入弹幕内容',
            err_strict: '当前处于 Strict 安全模式，请在 /danmu-sender/m 管理页内发送或切换为 Open 模式。',
            err_generic: '发送失败：{error}',
        },
        en: {
            title: 'Danmaku Sender',
            mode_real: 'Live Room',
            mode_sim: 'Local Sim',
            status_sim: 'Local Event Bus',
            status_disconnected: 'Room Disconnected',
            status_not_logged_in: 'Not Signed In',
            status_ready: '{room}',
            ph_real: 'Send live danmaku (Enter, max 40 chars)…',
            ph_sim: 'Inject simulated danmaku (Enter)…',
            ph_uname: 'Nickname',
            ph_medal: 'Medal (optional)',
            guard_0: 'No Guard',
            guard_3: 'Captain',
            guard_2: 'Admiral',
            guard_1: 'Governor',
            lbl_emotes: 'Test Emotes',
            sticker_call: 'Sticker: CALL!',
            sticker_heart: 'Sticker: Heart',
            btn_send: 'Send',
            btn_sending: 'Sending',
            sent_real: 'Sent live danmaku: {text}',
            sent_sim: 'Injected simulated danmaku: {text}',
            err_empty: 'Please enter a message',
            err_strict: 'Strict security mode is enabled. Send via /danmu-sender/m or switch to Open mode.',
            err_generic: 'Send failed: {error}',
        },
        ja: {
            title: '弾幕送信ツール',
            mode_real: '配信へ送信',
            mode_sim: '模擬デバッグ',
            status_sim: 'ローカルイベントバス',
            status_disconnected: 'ルーム未接続',
            status_not_logged_in: '未ログイン',
            status_ready: '{room}',
            ph_real: '配信弾幕を入力（Enter で送信・最大40文字）…',
            ph_sim: '模擬弾幕を入力（Enter でイベント注入）…',
            ph_uname: 'ニックネーム',
            ph_medal: 'バッジ名（任意）',
            guard_0: '一般視聴者',
            guard_3: '艦長',
            guard_2: '提督',
            guard_1: '総督',
            lbl_emotes: 'テスト絵文字',
            sticker_call: 'スタンプ: CALL!',
            sticker_heart: 'スタンプ: ハート',
            btn_send: '送信',
            btn_sending: '送信中',
            sent_real: '弾幕を送信しました：{text}',
            sent_sim: '模擬弾幕を注入しました：{text}',
            err_empty: 'メッセージを入力してください',
            err_strict: 'Strict モードでは /danmu-sender/m から送信するか Open モードへ切り替えてください。',
            err_generic: '送信失敗：{error}',
        },
    };

    function normalizeLocale(raw) {
        const s = String(raw || '').trim().toLowerCase();
        if (s.indexOf('en') === 0) return 'en';
        if (s.indexOf('ja') === 0) return 'ja';
        return 'zh-CN';
    }

    function detectLocale() {
        try {
            const saved = window.localStorage && window.localStorage.getItem(LOCALE_STORAGE_KEY);
            if (saved) return normalizeLocale(saved);
        } catch (_) {}
        return normalizeLocale((navigator && navigator.language) || 'zh-CN');
    }

    let locale = detectLocale();
    function t(key, vars) {
        const dict = I18N[locale] || I18N['zh-CN'];
        const tpl = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : (I18N['zh-CN'][key] || key);
        if (!vars) return tpl;
        return tpl.replace(/\{(\w+)\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`));
    }

    const DEFAULTS = {
        default_mode: 'real',
        quick_phrases: ['晚上好！', '666666', '欢迎新来的小伙伴~', '感谢投喂！', '休息一下马上回来'],
        sim_uname: '测试观众',
        sim_medal_name: '星光团',
        sim_medal_level: 20,
        sim_guard_level: '0',
        show_quick_phrases: true,
        clear_after_send: true,
        compact_opacity: 0.88,
    };

    const runtimeConfig = Object.assign({}, DEFAULTS);
    let currentMode = 'real';
    let userPickedMode = false;
    let simUserTouched = false;
    let sending = false;
    let feedbackTimer = null;

    let systemState = {
        connected: false,
        roomId: 0,
        roomUname: '',
        isLogin: false,
        accountUname: '',
    };

    const $ = (id) => document.getElementById(id);
    const cardEl = $('sender-card');
    const btnModeRealEl = $('btn-mode-real');
    const btnModeSimEl = $('btn-mode-sim');
    const statusPillEl = $('status-pill');
    const statusDotEl = $('status-dot');
    const statusTextEl = $('status-text');
    const simPanelEl = $('sim-panel');
    const simUnameEl = $('sim-uname');
    const simMedalNameEl = $('sim-medal-name');
    const simMedalLevelEl = $('sim-medal-level');
    const simGuardLevelEl = $('sim-guard-level');
    const phrasesBarEl = $('phrases-bar');
    const sendFormEl = $('send-form');
    const inputEl = $('danmu-input');
    const charCountEl = $('char-count');
    const btnSendEl = $('btn-send');
    const feedbackBarEl = $('feedback-bar');

    function showFeedback(text, tone) {
        if (!feedbackBarEl) return;
        feedbackBarEl.textContent = String(text || '');
        feedbackBarEl.className = 'feedback-bar' + (tone ? ' ' + tone : '');
        if (feedbackTimer !== null) clearTimeout(feedbackTimer);
        feedbackTimer = setTimeout(() => {
            feedbackTimer = null;
            feedbackBarEl.classList.add('hidden');
        }, 3200);
    }

    function applyLocaleTexts() {
        document.documentElement.lang = locale;
        document.title = t('title');
        btnModeRealEl.textContent = t('mode_real');
        btnModeSimEl.textContent = t('mode_sim');
        simUnameEl.placeholder = t('ph_uname');
        simMedalNameEl.placeholder = t('ph_medal');
        $('opt-guard-0').textContent = t('guard_0');
        $('opt-guard-3').textContent = t('guard_3');
        $('opt-guard-2').textContent = t('guard_2');
        $('opt-guard-1').textContent = t('guard_1');
        $('lbl-test-emotes').textContent = t('lbl_emotes');
        $('btn-sticker-call').textContent = t('sticker_call');
        $('btn-sticker-heart').textContent = t('sticker_heart');
        btnSendEl.textContent = sending ? t('btn_sending') : t('btn_send');
        updateModeUi();
    }

    function updateCharCounter() {
        const maxLen = currentMode === 'simulate' ? 200 : 40;
        inputEl.maxLength = maxLen;
        const len = Array.from(String(inputEl.value || '')).length;
        charCountEl.textContent = `${len}/${maxLen}`;
    }

    function updateStatusUi() {
        if (currentMode === 'simulate') {
            statusDotEl.className = 'status-dot dot-sim';
            statusTextEl.textContent = t('status_sim');
            statusPillEl.title = t('status_sim');
            return;
        }
        if (!systemState.isLogin) {
            statusDotEl.className = 'status-dot dot-warn';
            statusTextEl.textContent = t('status_not_logged_in');
            statusPillEl.title = t('status_not_logged_in');
            return;
        }
        if (!systemState.connected) {
            statusDotEl.className = 'status-dot dot-off';
            statusTextEl.textContent = t('status_disconnected');
            statusPillEl.title = t('status_disconnected');
            return;
        }
        const roomLabel = systemState.roomUname
            ? `${systemState.roomUname} (${systemState.roomId})`
            : `#${systemState.roomId}`;
        statusDotEl.className = 'status-dot dot-ok';
        statusTextEl.textContent = t('status_ready', { room: roomLabel });
        statusPillEl.title = systemState.accountUname
            ? `${systemState.accountUname} → ${roomLabel}`
            : roomLabel;
    }

    function updateModeUi() {
        const isSim = currentMode === 'simulate';
        cardEl.classList.toggle('mode-simulate', isSim);
        btnModeRealEl.classList.toggle('active', !isSim);
        btnModeRealEl.setAttribute('aria-selected', String(!isSim));
        btnModeSimEl.classList.toggle('active', isSim);
        btnModeSimEl.setAttribute('aria-selected', String(isSim));
        simPanelEl.classList.toggle('hidden', !isSim);
        inputEl.placeholder = isSim ? t('ph_sim') : t('ph_real');
        updateCharCounter();
        updateStatusUi();
    }

    function setMode(nextMode, manual) {
        currentMode = nextMode === 'simulate' ? 'simulate' : 'real';
        if (manual) userPickedMode = true;
        updateModeUi();
    }

    function renderPhrases() {
        if (!phrasesBarEl) return;
        phrasesBarEl.replaceChildren();
        const list = Array.isArray(runtimeConfig.quick_phrases) ? runtimeConfig.quick_phrases : [];
        if (!runtimeConfig.show_quick_phrases || list.length === 0) {
            phrasesBarEl.classList.add('hidden');
            return;
        }
        phrasesBarEl.classList.remove('hidden');
        const frag = document.createDocumentFragment();
        list.forEach((raw) => {
            const text = String(raw || '').trim();
            if (!text) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'phrase-chip';
            btn.textContent = text;
            btn.title = text;
            btn.addEventListener('click', () => {
                sendMessage(text, null);
            });
            frag.appendChild(btn);
        });
        phrasesBarEl.appendChild(frag);
    }

    function applyConfig(cfg) {
        if (!cfg || typeof cfg !== 'object') return;
        runtimeConfig.default_mode = cfg.default_mode === 'simulate' ? 'simulate' : 'real';
        runtimeConfig.quick_phrases = Array.isArray(cfg.quick_phrases)
            ? cfg.quick_phrases.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 30)
            : DEFAULTS.quick_phrases.slice();
        runtimeConfig.sim_uname = typeof cfg.sim_uname === 'string' && cfg.sim_uname.trim()
            ? cfg.sim_uname.trim()
            : DEFAULTS.sim_uname;
        runtimeConfig.sim_medal_name = typeof cfg.sim_medal_name === 'string'
            ? cfg.sim_medal_name.trim()
            : DEFAULTS.sim_medal_name;
        const mLvl = Number(cfg.sim_medal_level);
        runtimeConfig.sim_medal_level = Number.isFinite(mLvl) ? Math.max(0, Math.min(240, Math.floor(mLvl))) : DEFAULTS.sim_medal_level;
        const gStr = String(cfg.sim_guard_level !== undefined ? cfg.sim_guard_level : DEFAULTS.sim_guard_level);
        runtimeConfig.sim_guard_level = (gStr === '1' || gStr === '2' || gStr === '3') ? gStr : '0';
        runtimeConfig.show_quick_phrases = typeof cfg.show_quick_phrases === 'boolean'
            ? cfg.show_quick_phrases
            : DEFAULTS.show_quick_phrases;
        runtimeConfig.clear_after_send = typeof cfg.clear_after_send === 'boolean'
            ? cfg.clear_after_send
            : DEFAULTS.clear_after_send;
        const op = Number(cfg.compact_opacity);
        runtimeConfig.compact_opacity = Number.isFinite(op) ? Math.max(0.3, Math.min(1, op)) : DEFAULTS.compact_opacity;

        document.documentElement.style.setProperty(
            '--ds-card-bg',
            `rgba(18, 22, 32, ${runtimeConfig.compact_opacity.toFixed(2)})`
        );

        if (!userPickedMode) {
            currentMode = runtimeConfig.default_mode;
        }
        if (!simUserTouched) {
            simUnameEl.value = runtimeConfig.sim_uname;
            simMedalNameEl.value = runtimeConfig.sim_medal_name;
            simMedalLevelEl.value = String(runtimeConfig.sim_medal_level);
            simGuardLevelEl.value = runtimeConfig.sim_guard_level;
        }

        renderPhrases();
        updateModeUi();
    }

    function collectInlineEmots(text) {
        const matched = {};
        Object.keys(BUILTIN_INLINE_EMOTS).forEach((key) => {
            if (text.indexOf(key) !== -1) {
                matched[key] = BUILTIN_INLINE_EMOTS[key];
            }
        });
        return Object.keys(matched).length > 0 ? matched : undefined;
    }

    function setSendingState(active) {
        sending = active;
        btnSendEl.disabled = active;
        btnSendEl.textContent = active ? t('btn_sending') : t('btn_send');
        phrasesBarEl.querySelectorAll('.phrase-chip').forEach((btn) => {
            btn.disabled = active;
        });
    }

    function sendMessage(rawText, stickerKey) {
        if (sending) return;
        const text = String(rawText || '').trim();
        const sticker = stickerKey && BUILTIN_STICKERS[stickerKey] ? BUILTIN_STICKERS[stickerKey] : null;
        if (!text && !sticker) {
            showFeedback(t('err_empty'), 'warn');
            return;
        }

        setSendingState(true);
        let reqPromise;

        if (currentMode === 'simulate' || sticker) {
            const uname = String(simUnameEl.value || '').trim() || runtimeConfig.sim_uname || '测试观众';
            const medalName = String(simMedalNameEl.value || '').trim();
            const medalLevel = Math.max(0, Math.min(240, Math.floor(Number(simMedalLevelEl.value) || 0)));
            const guardLevel = Number(simGuardLevelEl.value || 0);
            const payload = {
                kind: 'chat',
                content: sticker ? sticker.label : text,
                uname,
                face: BUILTIN_AVATAR,
                medal_name: medalName || undefined,
                medal_level: medalName ? Math.max(1, medalLevel) : undefined,
                guard_level: guardLevel >= 1 && guardLevel <= 3 ? guardLevel : 0,
                emoticon: sticker ? sticker.url : undefined,
                emots: sticker ? undefined : collectInlineEmots(text),
            };
            reqPromise = Dambo.system.simulateEvent(payload).then(() => {
                showFeedback(t('sent_sim', { text: sticker ? sticker.label : text }), 'ok');
            });
        } else {
            reqPromise = Dambo.system.sendDanmaku(text).then(() => {
                showFeedback(t('sent_real', { text }), 'ok');
            });
        }

        reqPromise
            .then(() => {
                if (!sticker && runtimeConfig.clear_after_send && rawText === inputEl.value) {
                    inputEl.value = '';
                    updateCharCounter();
                }
            })
            .catch((err) => {
                if (err && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
                    showFeedback(t('err_strict'), 'warn');
                    return;
                }
                showFeedback(t('err_generic', { error: err?.message || String(err) }), 'danger');
            })
            .finally(() => {
                setSendingState(false);
            });
    }

    function refreshSystemStatus() {
        if (!Dambo.system || typeof Dambo.system.status !== 'function') return;
        Dambo.system
            .status()
            .then((st) => {
                if (!st || typeof st !== 'object') return;
                if (st.locale) {
                    const nextLoc = normalizeLocale(st.locale);
                    if (nextLoc !== locale) {
                        locale = nextLoc;
                        applyLocaleTexts();
                    }
                }
                if (st.room_state) {
                    systemState.connected = Boolean(st.room_state.connected);
                    systemState.roomId = Number(st.room_state.room_id || 0);
                    systemState.roomUname = String(st.room_state.room_uname || '');
                }
                if (st.auth) {
                    systemState.isLogin = Boolean(st.auth.is_login);
                    systemState.accountUname = String(st.auth.uname || '');
                }
                updateStatusUi();
            })
            .catch(() => {});
    }

    // Wire UI interactions
    btnModeRealEl.addEventListener('click', () => setMode('real', true));
    btnModeSimEl.addEventListener('click', () => setMode('simulate', true));

    [simUnameEl, simMedalNameEl, simMedalLevelEl, simGuardLevelEl].forEach((el) => {
        el.addEventListener('input', () => { simUserTouched = true; });
        el.addEventListener('change', () => { simUserTouched = true; });
    });

    document.querySelectorAll('[data-insert-emot]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const token = btn.getAttribute('data-insert-emot') || '';
            if (!token) return;
            inputEl.value = inputEl.value ? `${inputEl.value} ${token}` : token;
            updateCharCounter();
            inputEl.focus();
        });
    });

    document.querySelectorAll('[data-send-sticker]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const key = btn.getAttribute('data-send-sticker') || '';
            sendMessage('', key);
        });
    });

    inputEl.addEventListener('input', updateCharCounter);
    sendFormEl.addEventListener('submit', (e) => {
        e.preventDefault();
        sendMessage(inputEl.value, null);
    });

    // Multi-Scene config sync
    const isStaticSceneLocked = Boolean(
        Dambo.scene && ((typeof Dambo.scene.key === 'string' && Dambo.scene.key.trim()) || Dambo.scene.id > 0)
    );
    let activeFollowSceneId = 0;
    let configReloadSeq = 0;

    function loadEffectiveConfig() {
        const seq = ++configReloadSeq;
        const promise = isStaticSceneLocked
            ? Dambo.config.get()
            : Dambo.config.getForScene(activeFollowSceneId);
        promise
            .then((cfg) => {
                if (seq !== configReloadSeq) return;
                applyConfig(cfg);
            })
            .catch(() => {});
    }

    applyLocaleTexts();
    applyConfig(DEFAULTS);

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
                    userPickedMode = false;
                    simUserTouched = false;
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

    // Live room status subscription
    refreshSystemStatus();
    const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
    client.on('snapshot', (snap) => {
        if (!snap) return;
        systemState.connected = Boolean(snap.connected);
        systemState.roomId = Number(snap.room_id || 0);
        systemState.roomUname = String(snap.room_uname || '');
        updateStatusUi();
    });
    client.on('room_state', (st) => {
        if (!st) return;
        systemState.connected = Boolean(st.connected);
        systemState.roomId = Number(st.room_id || 0);
        systemState.roomUname = String(st.room_uname || '');
        updateStatusUi();
    });
})();
