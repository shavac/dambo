(function () {
    'use strict';
    const U = Dambo.utils, $ = (id) => document.getElementById(id);
    const svg = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
    const EMOTS = {
        '[比心]': svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>'),
        '[打call]': svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#38bdf8" stroke="#0f172a" stroke-width="3"/><path d="M15 30 L20 14 L24 22 L28 14 L33 30" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
    };
    const STICKERS = {
        call: { label: '[打CALL!]', url: svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#fff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>') },
        heart: { label: '[爱心]', url: svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#f472b6" stroke="#0f172a" stroke-width="5"/><path d="M70 90 C38 66 28 46 44 33 C55 24 66 32 70 42 C74 32 85 24 96 33 C112 46 102 66 70 90 Z" fill="#fef08a" stroke="#0f172a" stroke-width="4"/></svg>') },
    };
    const AVATAR = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#8b5cf6"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>');

    const I18N = [
        ['title', '弹幕输入器', 'Danmaku Sender', '弾幕送信ツール'], ['mode_real', '真实发送', 'Live Room', '配信へ送信'],
        ['mode_sim', '模拟调试', 'Local Sim', '模擬デバッグ'], ['status_sim', '本地事件总线', 'Local Event Bus', 'ローカルイベントバス'],
        ['status_disconnected', '未连接直播间', 'Room Disconnected', 'ルーム未接続'], ['status_not_logged_in', '未登录 B 站账号', 'Not Signed In', '未ログイン'],
        ['status_ready', '{{room}}', '{{room}}', '{{room}}'], ['ph_real', '输入真实弹幕（回车发送，最多 40 字）…', 'Send live danmaku (Enter, max 40 chars)…', '配信弾幕を入力（Enter で送信・最大40文字）…'],
        ['ph_sim', '输入模拟弹幕（回车注入事件总线）…', 'Inject simulated danmaku (Enter)…', '模擬弾幕を入力（Enter でイベント注入）…'],
        ['ph_uname', '发送者昵称', 'Nickname', 'ニックネーム'], ['ph_medal', '勋章名（可空）', 'Medal (optional)', 'バッジ名（任意）'],
        ['guard_0', '无大航海', 'No Guard', '一般視聴者'], ['guard_3', '舰长', 'Captain', '艦長'], ['guard_2', '提督', 'Admiral', '提督'], ['guard_1', '总督', 'Governor', '総督'],
        ['lbl_emotes', '测试表情', 'Test Emotes', 'テスト絵文字'], ['sticker_call', '大图: 打CALL!', 'Sticker: CALL!', 'スタンプ: CALL!'], ['sticker_heart', '大图: 爱心', 'Sticker: Heart', 'スタンプ: ハート'],
        ['btn_send', '发送', 'Send', '送信'], ['btn_sending', '发送中', 'Sending', '送信中'],
        ['sent_real', '已发送真实弹幕：{{text}}', 'Sent live danmaku: {{text}}', '弾幕を送信しました：{{text}}'],
        ['sent_sim', '已注入模拟弹幕：{{text}}', 'Injected simulated danmaku: {{text}}', '模擬弾幕を注入しました：{{text}}'],
        ['err_empty', '请输入弹幕内容', 'Please enter a message', 'メッセージを入力してください'],
        ['err_strict', '当前处于 Strict 安全模式，请在 /danmu-sender/m 管理页内发送或切换为 Open 模式。', 'Strict mode is enabled. Send via /danmu-sender/m or switch to Open mode.', 'Strict モードでは /danmu-sender/m から送信するか Open モードへ切り替えてください。'],
        ['err_generic', '发送失败：{{error}}', 'Send failed: {{error}}', '送信失敗：{{error}}'],
    ].reduce((d, [k, z, e, j]) => (d['zh-CN'][k] = z, d.en[k] = e, d.ja[k] = j, d), { 'zh-CN': {}, en: {}, ja: {} });

    let locale = U.resolveLocale((() => { try { return localStorage.getItem('dambo_admin_locale'); } catch (_) { return ''; } })());
    const t = U.createTranslator(I18N, () => locale);

    const DEFAULTS = { default_mode: 'real', quick_phrases: [], sim_uname: '测试观众', sim_medal_name: '星光团', sim_medal_level: 20, sim_guard_level: '0', show_quick_phrases: true, clear_after_send: true, compact_opacity: 0.88 };
    const cfg = { ...DEFAULTS };
    const sys = { connected: false, roomId: 0, roomUname: '', isLogin: false, accountUname: '' };
    let mode = 'real', userPickedMode = false, simTouched = false, sending = false, fbTimer = null, lastSceneId = null;

    const cardEl = $('sender-card'), btnReal = $('btn-mode-real'), btnSim = $('btn-mode-sim'), statusPill = $('status-pill');
    const statusDot = $('status-dot'), statusText = $('status-text'), simPanel = $('sim-panel'), phrasesBar = $('phrases-bar');
    const simUname = $('sim-uname'), simMedal = $('sim-medal-name'), simMedalLv = $('sim-medal-level'), simGuard = $('sim-guard-level');
    const inputEl = $('danmu-input'), charCount = $('char-count'), btnSend = $('btn-send'), fbBar = $('feedback-bar');

    function showFeedback(text, tone) {
        fbBar.textContent = String(text || ''); fbBar.className = `feedback-bar${tone ? ' ' + tone : ''}`;
        clearTimeout(fbTimer); fbTimer = setTimeout(() => { fbTimer = null; fbBar.classList.add('hidden'); }, 3200);
    }

    function updateCounter() {
        const max = mode === 'simulate' ? 200 : 40; inputEl.maxLength = max;
        charCount.textContent = `${Array.from(String(inputEl.value || '')).length}/${max}`;
    }

    function updateStatusUi() {
        if (mode === 'simulate') { statusDot.className = 'status-dot dot-sim'; statusText.textContent = statusPill.title = t('status_sim'); return; }
        if (!sys.isLogin) { statusDot.className = 'status-dot dot-warn'; statusText.textContent = statusPill.title = t('status_not_logged_in'); return; }
        if (!sys.connected) { statusDot.className = 'status-dot dot-off'; statusText.textContent = statusPill.title = t('status_disconnected'); return; }
        const room = sys.roomUname ? `${sys.roomUname} (${sys.roomId})` : `#${sys.roomId}`;
        statusDot.className = 'status-dot dot-ok'; statusText.textContent = t('status_ready', { room });
        statusPill.title = sys.accountUname ? `${sys.accountUname} → ${room}` : room;
    }

    function updateModeUi() {
        const isSim = mode === 'simulate';
        cardEl.classList.toggle('mode-simulate', isSim);
        btnReal.classList.toggle('active', !isSim); btnReal.setAttribute('aria-selected', String(!isSim));
        btnSim.classList.toggle('active', isSim); btnSim.setAttribute('aria-selected', String(isSim));
        simPanel.classList.toggle('hidden', !isSim);
        inputEl.placeholder = isSim ? t('ph_sim') : t('ph_real');
        updateCounter(); updateStatusUi();
    }

    function applyLocale() {
        document.documentElement.lang = locale; document.title = t('title');
        btnReal.textContent = t('mode_real'); btnSim.textContent = t('mode_sim');
        simUname.placeholder = t('ph_uname'); simMedal.placeholder = t('ph_medal');
        [0, 3, 2, 1].forEach((n) => { $(`opt-guard-${n}`).textContent = t(`guard_${n}`); });
        $('lbl-test-emotes').textContent = t('lbl_emotes');
        $('btn-sticker-call').textContent = t('sticker_call'); $('btn-sticker-heart').textContent = t('sticker_heart');
        btnSend.textContent = t(sending ? 'btn_sending' : 'btn_send');
        updateModeUi();
    }

    function renderPhrases() {
        const list = Array.isArray(cfg.quick_phrases) ? cfg.quick_phrases : [];
        phrasesBar.classList.toggle('hidden', !cfg.show_quick_phrases || !list.length);
        phrasesBar.replaceChildren(...list.filter(Boolean).map((p) => U.el('button', { type: 'button', className: 'phrase-chip', title: p, onClick: () => sendMessage(p, null) }, p)));
    }

    function applyConfig(raw) {
        if (!raw || typeof raw !== 'object') return;
        cfg.default_mode = raw.default_mode === 'simulate' ? 'simulate' : 'real';
        cfg.quick_phrases = Array.isArray(raw.quick_phrases) ? raw.quick_phrases.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 30) : [];
        cfg.sim_uname = typeof raw.sim_uname === 'string' && raw.sim_uname.trim() ? raw.sim_uname.trim() : DEFAULTS.sim_uname;
        cfg.sim_medal_name = typeof raw.sim_medal_name === 'string' ? raw.sim_medal_name.trim() : DEFAULTS.sim_medal_name;
        cfg.sim_medal_level = Math.floor(U.clamp(raw.sim_medal_level, 0, 240, DEFAULTS.sim_medal_level));
        const g = String(raw.sim_guard_level ?? DEFAULTS.sim_guard_level);
        cfg.sim_guard_level = ['1', '2', '3'].includes(g) ? g : '0';
        cfg.show_quick_phrases = typeof raw.show_quick_phrases === 'boolean' ? raw.show_quick_phrases : DEFAULTS.show_quick_phrases;
        cfg.clear_after_send = typeof raw.clear_after_send === 'boolean' ? raw.clear_after_send : DEFAULTS.clear_after_send;
        cfg.compact_opacity = U.clamp(raw.compact_opacity, 0.3, 1, DEFAULTS.compact_opacity);
        document.documentElement.style.setProperty('--ds-card-bg', `rgba(18, 22, 32, ${cfg.compact_opacity.toFixed(2)})`);
        if (!userPickedMode) mode = cfg.default_mode;
        if (!simTouched) { simUname.value = cfg.sim_uname; simMedal.value = cfg.sim_medal_name; simMedalLv.value = String(cfg.sim_medal_level); simGuard.value = cfg.sim_guard_level; }
        renderPhrases(); updateModeUi();
    }

    function setSending(active) {
        sending = active; btnSend.disabled = active; btnSend.textContent = t(active ? 'btn_sending' : 'btn_send');
        phrasesBar.querySelectorAll('.phrase-chip').forEach((b) => { b.disabled = active; });
    }

    function sendMessage(rawText, stickerKey) {
        if (sending) return;
        const text = String(rawText || '').trim(), sticker = stickerKey ? STICKERS[stickerKey] : null;
        if (!text && !sticker) return showFeedback(t('err_empty'), 'warn');
        setSending(true);
        let req;
        if (mode === 'simulate' || sticker) {
            const medalName = String(simMedal.value || '').trim(), gl = Number(simGuard.value || 0);
            const matchedEmots = Object.fromEntries(Object.entries(EMOTS).filter(([k]) => text.includes(k)));
            req = Dambo.system.simulateEvent({
                kind: 'chat', content: sticker ? sticker.label : text, uname: String(simUname.value || '').trim() || cfg.sim_uname || '测试观众',
                face: AVATAR, medal_name: medalName || undefined, medal_level: medalName ? Math.max(1, Math.floor(U.clamp(simMedalLv.value, 0, 240, 1))) : undefined,
                guard_level: gl >= 1 && gl <= 3 ? gl : 0, emoticon: sticker ? sticker.url : undefined,
                emots: !sticker && Object.keys(matchedEmots).length ? matchedEmots : undefined,
            }).then(() => showFeedback(t('sent_sim', { text: sticker ? sticker.label : text }), 'ok'));
        } else {
            req = Dambo.system.sendDanmaku(text).then(() => showFeedback(t('sent_real', { text }), 'ok'));
        }
        req.then(() => { if (!sticker && cfg.clear_after_send && rawText === inputEl.value) { inputEl.value = ''; updateCounter(); } })
            .catch((e) => showFeedback((e && (e.status === 401 || e.code === 'UNAUTHORIZED')) ? t('err_strict') : t('err_generic', { error: e?.message || String(e) }), (e && (e.status === 401 || e.code === 'UNAUTHORIZED')) ? 'warn' : 'danger'))
            .finally(() => setSending(false));
    }

    btnReal.addEventListener('click', () => { mode = 'real'; userPickedMode = true; updateModeUi(); });
    btnSim.addEventListener('click', () => { mode = 'simulate'; userPickedMode = true; updateModeUi(); });
    [simUname, simMedal, simMedalLv, simGuard].forEach((n) => ['input', 'change'].forEach((ev) => n.addEventListener(ev, () => { simTouched = true; })));
    document.querySelectorAll('[data-insert-emot]').forEach((b) => b.addEventListener('click', () => {
        const tok = b.dataset.insertEmot; if (!tok) return;
        inputEl.value = inputEl.value ? `${inputEl.value} ${tok}` : tok; updateCounter(); inputEl.focus();
    }));
    document.querySelectorAll('[data-send-sticker]').forEach((b) => b.addEventListener('click', () => sendMessage('', b.dataset.sendSticker)));
    inputEl.addEventListener('input', updateCounter);
    $('send-form').addEventListener('submit', (e) => { e.preventDefault(); sendMessage(inputEl.value, null); });

    applyLocale(); applyConfig(DEFAULTS);
    Dambo.config?.followActive?.((c, meta) => {
        if (meta && !meta.isStaticLocked && lastSceneId !== null && meta.sceneId !== lastSceneId) { userPickedMode = false; simTouched = false; }
        if (meta) lastSceneId = meta.sceneId;
        applyConfig(c);
    });
    Dambo.system?.status?.().then((st) => {
        if (!st || typeof st !== 'object') return;
        if (st.locale) { const n = U.resolveLocale(st.locale); if (n !== locale) { locale = n; applyLocale(); } }
        if (st.room_state) { sys.connected = Boolean(st.room_state.connected); sys.roomId = Number(st.room_state.room_id || 0); sys.roomUname = String(st.room_state.room_uname || ''); }
        if (st.auth) { sys.isLogin = Boolean(st.auth.is_login); sys.accountUname = String(st.auth.uname || ''); }
        updateStatusUi();
    }).catch(() => {});
    const onRoom = (st) => { if (!st) return; sys.connected = Boolean(st.connected); sys.roomId = Number(st.room_id || 0); sys.roomUname = String(st.room_uname || ''); updateStatusUi(); };
    const client = Dambo.connect({ channel: 'feed', replaySnapshot: false });
    client.on('snapshot', onRoom); client.on('room_state', onRoom);
})();
