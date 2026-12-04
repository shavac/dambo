(function () {
    'use strict';

    const LOCALE_STORAGE_KEY = 'dambo_admin_locale';

    function makeSvgDataUri(svgMarkup) {
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgMarkup);
    }

    const TEST_EMOT = makeSvgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>'
    );

    const TEST_STICKER = makeSvgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#ffffff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>'
    );

    const TEST_AVATAR = makeSvgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#38bdf8"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'
    );

    const PHRASE_PACKS = {
        chat: ['晚上好！', '欢迎新来的小伙伴~', '点点关注不迷路！', '感谢投喂！', '休息一下马上回来'],
        game: ['这波操作太帅了！', '666666', '差点就过了！', '下一把必赢！', '求带飞~'],
        debug: ['测试弹幕 [比心]', '8/(3-8/3)', '(6+6)*(1+1)', '跳过', '无解'],
    };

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

    const CONFIG_KEYS = Object.keys(DEFAULTS);

    const I18N = {
        'zh-CN': {
            page_title: '弹幕输入器 · 快捷常用语与场景配置',
            brand_title: '弹幕输入器',
            scene_label: '直播场景',
            btn_copy_locked: '复制本场景链接',
            btn_copy_follow: '复制随动链接',
            btn_reset: '恢复默认',
            btn_save: '保存并同步',
            btn_saving: '保存中…',
            console_title: '联调发送台',
            console_hint: '点击下方快捷语或输入文本立即验证发送效果',
            mode_real: '真实发送',
            mode_sim: '模拟调试',
            console_ph: '输入弹幕内容，回车发送…',
            btn_console_send: '立即发送',
            btn_console_sticker: '发送测试大图表情',
            btn_console_sc: '模拟 SC',
            btn_console_gift: '模拟礼物',
            log_title: '最近发送记录',
            btn_clear_log: '清空记录',
            sec_mode: '默认模式与界面',
            lbl_default_mode: '默认发送模式',
            def_real: '真实直播间弹幕',
            def_sim: '本地模拟调试',
            lbl_opacity: '悬浮面板背景不透明度',
            lbl_show_phrases: '显示快捷常用语栏',
            lbl_clear_after: '发送后自动清空输入框',
            sec_phrases: '快捷常用语标签',
            pack_chat: '杂谈模板',
            pack_game: '游戏模板',
            pack_debug: '调试模板',
            ph_new_phrase: '新增一条快捷弹幕（最多 40 字）…',
            btn_add_phrase: '添加',
            sec_sim: '本地模拟默认身份',
            lbl_sim_uname: '发送者昵称',
            lbl_sim_medal_name: '粉丝勋章名',
            lbl_sim_medal_level: '勋章等级',
            lbl_sim_guard: '大航海身份',
            guard_0: '普通观众',
            guard_3: '舰长',
            guard_2: '提督',
            guard_1: '总督',
            badge_override: '已覆写',
            scene_empty: '暂无直播场景（编辑全局默认）',
            scene_preset_chat: '杂谈',
            scene_preset_game: '游戏',
            scene_preset_singing: '歌回',
            scene_preset_watch: '一起看',
            auth_title: '管理员解锁',
            auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以继续操作。',
            auth_placeholder: '输入管理员令牌…',
            auth_cancel: '取消',
            auth_submit: '解锁并重试',
            auth_failed: '令牌验证失败：{error}',
            toast_saved: '已保存并同步到「{scene}」',
            toast_save_failed: '保存失败：{error}',
            toast_reset_ok: '已恢复「{scene}」为默认继承配置',
            toast_copied: '已复制展示链接：{url}',
            toast_copy_failed: '复制失败，请检查剪贴板权限',
            confirm_unsaved: '当前场景有未保存修改，切换场景将丢弃未保存更改，确定继续吗？',
            confirm_reset: '确定清除当前场景的专属覆写并恢复为默认继承值吗？',
            phrases_empty: '暂无快捷常用语，请在上方添加或选择模板',
            status_connected: '已连接：{room}',
            status_disconnected: '直播间未连接',
        },
        en: {
            page_title: 'Danmaku Sender · Quick Phrases & Scene Settings',
            brand_title: 'Danmaku Sender',
            scene_label: 'Live Scene',
            btn_copy_locked: 'Copy Scene URL',
            btn_copy_follow: 'Copy Follow URL',
            btn_reset: 'Reset',
            btn_save: 'Save & Sync',
            btn_saving: 'Saving…',
            console_title: 'Live Test Console',
            console_hint: 'Click any quick phrase or type below to test real or simulated sends',
            mode_real: 'Live Room',
            mode_sim: 'Local Sim',
            console_ph: 'Type message and press Enter…',
            btn_console_send: 'Send Now',
            btn_console_sticker: 'Send Test Sticker',
            btn_console_sc: 'Sim SC',
            btn_console_gift: 'Sim Gift',
            log_title: 'Recent Send Log',
            btn_clear_log: 'Clear',
            sec_mode: 'Default Mode & Panel',
            lbl_default_mode: 'Default Send Mode',
            def_real: 'Real Live Room',
            def_sim: 'Local Simulation',
            lbl_opacity: 'Floating Card Opacity',
            lbl_show_phrases: 'Show Quick Phrases Bar',
            lbl_clear_after: 'Clear Input After Send',
            sec_phrases: 'Quick Phrase Chips',
            pack_chat: 'Chatting Pack',
            pack_game: 'Gaming Pack',
            pack_debug: 'Debug Pack',
            ph_new_phrase: 'Add a quick phrase (max 40 chars)…',
            btn_add_phrase: 'Add',
            sec_sim: 'Default Simulated Identity',
            lbl_sim_uname: 'Sender Nickname',
            lbl_sim_medal_name: 'Fan Medal Name',
            lbl_sim_medal_level: 'Medal Level',
            lbl_sim_guard: 'Guard Role',
            guard_0: 'Viewer',
            guard_3: 'Captain',
            guard_2: 'Admiral',
            guard_1: 'Governor',
            badge_override: 'Custom',
            scene_empty: 'No Live Scenes (Global Defaults)',
            scene_preset_chat: 'Chatting',
            scene_preset_game: 'Gaming',
            scene_preset_singing: 'Singing',
            scene_preset_watch: 'Watch Party',
            auth_title: 'Admin Unlock',
            auth_desc: 'Strict security mode requires the admin token to continue.',
            auth_placeholder: 'Enter admin token…',
            auth_cancel: 'Cancel',
            auth_submit: 'Unlock & Retry',
            auth_failed: 'Unlock failed: {error}',
            toast_saved: 'Saved & synced to "{scene}"',
            toast_save_failed: 'Save failed: {error}',
            toast_reset_ok: 'Reset "{scene}" to inherited defaults',
            toast_copied: 'Copied overlay URL: {url}',
            toast_copy_failed: 'Clipboard copy failed',
            confirm_unsaved: 'You have unsaved changes. Discard and switch scene?',
            confirm_reset: 'Reset all scene-specific overrides back to inherited defaults?',
            phrases_empty: 'No quick phrases yet. Add one above or pick a starter pack.',
            status_connected: 'Connected: {room}',
            status_disconnected: 'Room Disconnected',
        },
        ja: {
            page_title: '弾幕送信ツール · 定型文とシーン設定',
            brand_title: '弾幕送信ツール',
            scene_label: '配信シーン',
            btn_copy_locked: 'シーンURLをコピー',
            btn_copy_follow: '連動URLをコピー',
            btn_reset: 'デフォルトに戻す',
            btn_save: '保存して同期',
            btn_saving: '保存中…',
            console_title: '送信テストコンソール',
            console_hint: '定型文のクリックまたは入力で実送信／模擬送信をテストできます',
            mode_real: '配信へ送信',
            mode_sim: '模擬デバッグ',
            console_ph: '弾幕を入力して Enter で送信…',
            btn_console_send: '今すぐ送信',
            btn_console_sticker: 'テストスタンプ送信',
            btn_console_sc: 'SC模擬',
            btn_console_gift: 'ギフト模擬',
            log_title: '送信履歴',
            btn_clear_log: 'クリア',
            sec_mode: '既定モードと表示',
            lbl_default_mode: 'デフォルト送信モード',
            def_real: '配信ルームへ実送信',
            def_sim: 'ローカル模擬デバッグ',
            lbl_opacity: 'パネル背景の不透明度',
            lbl_show_phrases: '定型文バーを表示',
            lbl_clear_after: '送信後に入力欄をクリア',
            sec_phrases: '定型文チップ',
            pack_chat: '雑談プリセット',
            pack_game: 'ゲームプリセット',
            pack_debug: 'デバッグ用',
            ph_new_phrase: '定型文を追加（最大40文字）…',
            btn_add_phrase: '追加',
            sec_sim: '模擬送信デフォルト情報',
            lbl_sim_uname: '送信者ニックネーム',
            lbl_sim_medal_name: 'ファンバッジ名',
            lbl_sim_medal_level: 'バッジレベル',
            lbl_sim_guard: '艦長ステータス',
            guard_0: '一般視聴者',
            guard_3: '艦長',
            guard_2: '提督',
            guard_1: '総督',
            badge_override: '個別設定',
            scene_empty: '配信シーンなし（既定設定）',
            scene_preset_chat: '雑談',
            scene_preset_game: 'ゲーム',
            scene_preset_singing: '歌枠',
            scene_preset_watch: '同時視聴',
            auth_title: '管理者ロック解除',
            auth_desc: 'Strict モードでは操作の続行に管理トークンが必要です。',
            auth_placeholder: '管理トークンを入力…',
            auth_cancel: 'キャンセル',
            auth_submit: '解除して再試行',
            auth_failed: '認証エラー：{error}',
            toast_saved: '「{scene}」に保存・同期しました',
            toast_save_failed: '保存失敗：{error}',
            toast_reset_ok: '「{scene}」の設定をデフォルトに戻しました',
            toast_copied: 'URLをコピーしました：{url}',
            toast_copy_failed: 'コピーに失敗しました',
            confirm_unsaved: '未保存の変更があります。破棄してシーンを切り替えますか？',
            confirm_reset: 'このシーンの個別設定をクリアして既定値に戻しますか？',
            phrases_empty: '定型文がありません。上から追加するかプリセットを選んでください。',
            status_connected: '接続中：{room}',
            status_disconnected: 'ルーム未接続',
        },
    };

    function normalizeLocale(raw) {
        const s = String(raw || '').trim().toLowerCase();
        if (s.indexOf('en') === 0) return 'en';
        if (s.indexOf('ja') === 0) return 'ja';
        return 'zh-CN';
    }

    function detectInitialLocale() {
        try {
            const saved = window.localStorage && window.localStorage.getItem(LOCALE_STORAGE_KEY);
            if (saved) return normalizeLocale(saved);
        } catch (_) {}
        return normalizeLocale((navigator && navigator.language) || 'zh-CN');
    }

    let locale = detectInitialLocale();
    let liveScenes = [];
    let editingSceneId = 0;
    let draftConfig = Object.assign({}, DEFAULTS, { quick_phrases: DEFAULTS.quick_phrases.slice() });
    let overriddenKeys = new Set();
    let dirtyKeys = new Set();
    let testMode = 'simulate';
    let saving = false;
    let toastTimer = null;
    let pendingAuthRetry = null;

    const $ = (id) => document.getElementById(id);

    const sceneSelectEl = $('scene-select');
    const btnCopyLockedEl = $('btn-copy-locked-url');
    const btnCopyFollowEl = $('btn-copy-follow-url');
    const localeSelectEl = $('locale-select');
    const btnResetEl = $('btn-reset-scene');
    const btnSaveEl = $('btn-save-sync');
    const dirtyDotEl = $('save-dirty-dot');

    const btnTestModeRealEl = $('btn-test-mode-real');
    const btnTestModeSimEl = $('btn-test-mode-sim');
    const previewPhrasesEl = $('preview-phrases');
    const consoleFormEl = $('console-send-form');
    const consoleInputEl = $('console-input');
    const consoleSimActionsEl = $('console-sim-actions');
    const sendLogListEl = $('send-log-list');

    const btnDefRealEl = $('btn-def-real');
    const btnDefSimEl = $('btn-def-sim');
    const inpOpacityEl = $('inp-opacity');
    const chkShowPhrasesEl = $('chk-show-phrases');
    const chkClearAfterEl = $('chk-clear-after');
    const addPhraseFormEl = $('add-phrase-form');
    const inpNewPhraseEl = $('inp-new-phrase');
    const phrasesEditorListEl = $('phrases-editor-list');
    const inpSimUnameEl = $('inp-sim-uname');
    const inpSimMedalNameEl = $('inp-sim-medal-name');
    const inpSimMedalLevelEl = $('inp-sim-medal-level');
    const selSimGuardEl = $('sel-sim-guard');

    const authModalEl = $('auth-modal');
    const authFormEl = $('auth-form');
    const authTokenInputEl = $('auth-token-input');
    const authErrorEl = $('auth-error-text');
    const toastEl = $('toast');

    function t(key, vars) {
        const dict = I18N[locale] || I18N['zh-CN'];
        const tpl = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : (I18N['zh-CN'][key] || key);
        if (!vars) return tpl;
        return tpl.replace(/\{(\w+)\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`));
    }

    function setText(id, text) {
        const el = $(id);
        if (el) el.textContent = text;
    }

    function showToast(msg, tone) {
        if (!toastEl) return;
        toastEl.textContent = String(msg || '');
        toastEl.className = 'toast' + (tone ? ' ' + tone : '');
        if (toastTimer !== null) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toastTimer = null;
            toastEl.classList.add('hidden');
        }, 3000);
    }

    function appendLog(text, tone) {
        const row = document.createElement('div');
        row.className = 'log-row' + (tone ? ' ' + tone : '');
        const msgEl = document.createElement('span');
        msgEl.textContent = text;
        const timeEl = document.createElement('span');
        timeEl.className = 'log-time mono';
        const d = new Date();
        timeEl.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
        row.appendChild(msgEl);
        row.appendChild(timeEl);
        sendLogListEl.prepend(row);
        while (sendLogListEl.children.length > 30) {
            sendLogListEl.removeChild(sendLogListEl.lastChild);
        }
    }

    function sceneUrlKey(sc) {
        if (!sc) return '';
        const key = String(sc.url_key || sc.slug || '').trim();
        if (key) return key;
        return Number(sc.id) > 0 ? String(sc.id) : '';
    }

    function findSceneByRef(ref) {
        if (ref === null || ref === undefined) return null;
        const raw = String(ref).trim();
        if (!raw) return null;
        if (/^\d+$/.test(raw)) {
            const num = Number(raw);
            return liveScenes.find((s) => Number(s.id) === num) || null;
        }
        const lower = raw.toLowerCase();
        return liveScenes.find((s) => {
            const slug = String(s.slug || '').trim().toLowerCase();
            const uk = String(s.url_key || '').trim().toLowerCase();
            return slug === lower || uk === lower;
        }) || null;
    }

    function formatSceneName(scene) {
        if (!scene) return t('scene_empty');
        if (scene.preset_key === 'chat' || scene.preset_key === 'game' || scene.preset_key === 'singing' || scene.preset_key === 'watch') {
            return t('scene_preset_' + scene.preset_key);
        }
        return scene.name || '#' + scene.id;
    }

    function formatSceneLabelWithKey(scene) {
        if (!scene) return t('scene_empty');
        const key = sceneUrlKey(scene);
        const name = formatSceneName(scene);
        return key ? `${name} (${key})` : name;
    }

    function updateUrlSceneParam(sceneId) {
        try {
            const url = new URL(window.location.href);
            if (sceneId > 0) {
                const matched = findSceneByRef(sceneId);
                url.searchParams.set('scene', sceneUrlKey(matched) || String(sceneId));
            } else {
                url.searchParams.delete('scene');
            }
            window.history.replaceState(null, '', url.pathname + url.search);
        } catch (_) {}
    }

    function openAuthModal(retryFn) {
        pendingAuthRetry = retryFn;
        if (authErrorEl) {
            authErrorEl.textContent = '';
            authErrorEl.classList.add('hidden');
        }
        if (authTokenInputEl) authTokenInputEl.value = '';
        if (authModalEl) authModalEl.classList.remove('hidden');
        if (authTokenInputEl) authTokenInputEl.focus();
    }

    function closeAuthModal() {
        pendingAuthRetry = null;
        if (authModalEl) authModalEl.classList.add('hidden');
    }

    function renderPhrasesEditorAndPreview() {
        const list = Array.isArray(draftConfig.quick_phrases) ? draftConfig.quick_phrases : [];

        previewPhrasesEl.replaceChildren();
        if (list.length === 0) {
            const hint = document.createElement('span');
            hint.className = 'muted-hint';
            hint.textContent = t('phrases_empty');
            previewPhrasesEl.appendChild(hint);
        } else {
            list.forEach((phrase) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'preview-phrase-btn';
                btn.textContent = phrase;
                btn.addEventListener('click', () => triggerConsoleSend(phrase, 'chat', null));
                previewPhrasesEl.appendChild(btn);
            });
        }

        phrasesEditorListEl.replaceChildren();
        if (list.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'muted-hint';
            empty.textContent = t('phrases_empty');
            phrasesEditorListEl.appendChild(empty);
            return;
        }
        list.forEach((phrase, idx) => {
            const row = document.createElement('div');
            row.className = 'phrase-edit-row';

            const txt = document.createElement('span');
            txt.className = 'phrase-edit-text';
            txt.textContent = phrase;
            txt.title = phrase;
            row.appendChild(txt);

            const upBtn = document.createElement('button');
            upBtn.type = 'button';
            upBtn.className = 'phrase-icon-btn';
            upBtn.textContent = '↑';
            upBtn.disabled = idx === 0;
            upBtn.addEventListener('click', () => {
                const next = list.slice();
                const tmp = next[idx - 1];
                next[idx - 1] = next[idx];
                next[idx] = tmp;
                updateDraftField('quick_phrases', next);
            });
            row.appendChild(upBtn);

            const downBtn = document.createElement('button');
            downBtn.type = 'button';
            downBtn.className = 'phrase-icon-btn';
            downBtn.textContent = '↓';
            downBtn.disabled = idx === list.length - 1;
            downBtn.addEventListener('click', () => {
                const next = list.slice();
                const tmp = next[idx + 1];
                next[idx + 1] = next[idx];
                next[idx] = tmp;
                updateDraftField('quick_phrases', next);
            });
            row.appendChild(downBtn);

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'phrase-icon-btn danger';
            delBtn.textContent = '×';
            delBtn.addEventListener('click', () => {
                const next = list.filter((_, i) => i !== idx);
                updateDraftField('quick_phrases', next);
            });
            row.appendChild(delBtn);

            phrasesEditorListEl.appendChild(row);
        });
    }

    function syncFormFromDraft() {
        btnDefRealEl.classList.toggle('active', draftConfig.default_mode !== 'simulate');
        btnDefSimEl.classList.toggle('active', draftConfig.default_mode === 'simulate');
        inpOpacityEl.value = String(draftConfig.compact_opacity);
        setText('val-opacity', Number(draftConfig.compact_opacity).toFixed(2));
        chkShowPhrasesEl.checked = Boolean(draftConfig.show_quick_phrases);
        chkClearAfterEl.checked = Boolean(draftConfig.clear_after_send);

        if (inpSimUnameEl.value !== draftConfig.sim_uname) inpSimUnameEl.value = draftConfig.sim_uname;
        if (inpSimMedalNameEl.value !== draftConfig.sim_medal_name) inpSimMedalNameEl.value = draftConfig.sim_medal_name;
        if (inpSimMedalLevelEl.value !== String(draftConfig.sim_medal_level)) inpSimMedalLevelEl.value = String(draftConfig.sim_medal_level);
        selSimGuardEl.value = String(draftConfig.sim_guard_level || '0');

        renderPhrasesEditorAndPreview();

        document.querySelectorAll('[data-badge]').forEach((badgeEl) => {
            const key = badgeEl.getAttribute('data-badge');
            const show = Boolean(key && (overriddenKeys.has(key) || dirtyKeys.has(key)));
            badgeEl.textContent = t('badge_override');
            badgeEl.classList.toggle('hidden', !show);
        });

        if (dirtyDotEl) {
            dirtyDotEl.classList.toggle('hidden', dirtyKeys.size === 0);
        }
    }

    function updateDraftField(key, nextVal) {
        draftConfig[key] = nextVal;
        dirtyKeys.add(key);
        syncFormFromDraft();
    }

    function updateTestModeUi() {
        const isSim = testMode === 'simulate';
        btnTestModeRealEl.classList.toggle('active', !isSim);
        btnTestModeSimEl.classList.toggle('active', isSim);
        consoleSimActionsEl.classList.toggle('hidden', !isSim);
    }

    function triggerConsoleSend(rawText, kind, stickerUrl) {
        const text = String(rawText || '').trim();
        const useSim = testMode === 'simulate' || kind !== 'chat' || Boolean(stickerUrl);
        let p;
        if (useSim) {
            const guardNum = Number(draftConfig.sim_guard_level || 0);
            const medalName = String(draftConfig.sim_medal_name || '').trim();
            const payload = {
                kind: kind || 'chat',
                content: stickerUrl ? '[打CALL!]' : text,
                uname: String(draftConfig.sim_uname || '').trim() || '测试观众',
                face: TEST_AVATAR,
                medal_name: medalName || undefined,
                medal_level: medalName ? Math.max(1, Number(draftConfig.sim_medal_level) || 1) : undefined,
                guard_level: guardNum >= 1 && guardNum <= 3 ? guardNum : 0,
                emoticon: stickerUrl || undefined,
                emots: text.indexOf('[比心]') !== -1 ? { '[比心]': TEST_EMOT } : undefined,
            };
            if (kind === 'superchat') {
                payload.price = 30000;
                if (!payload.content) payload.content = '这是一条本地模拟 SC 醒目留言！';
            } else if (kind === 'gift') {
                payload.content = '小花花 x5';
                payload.num = 5;
                payload.price = 500;
            }
            p = Dambo.system.simulateEvent(payload).then(() => {
                appendLog(`[SIM/${payload.kind}] ${payload.uname}: ${payload.content}`, 'ok');
            });
        } else {
            if (!text) return;
            p = Dambo.system.sendDanmaku(text).then(() => {
                appendLog(`[LIVE] ${text}`, 'ok');
            });
        }

        p.catch((err) => {
            if (err && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
                openAuthModal(() => triggerConsoleSend(rawText, kind, stickerUrl));
                return;
            }
            appendLog(`ERR: ${err?.message || String(err)}`, 'danger');
            showToast(err?.message || String(err), 'danger');
        });
    }

    function renderSceneSelect() {
        sceneSelectEl.replaceChildren();
        if (liveScenes.length === 0) {
            const opt = document.createElement('option');
            opt.value = '0';
            opt.textContent = t('scene_empty');
            sceneSelectEl.appendChild(opt);
            sceneSelectEl.disabled = true;
            btnCopyLockedEl.disabled = true;
            setText('preview-scene-pill', t('scene_empty'));
            return;
        }
        sceneSelectEl.disabled = false;
        btnCopyLockedEl.disabled = false;
        liveScenes.forEach((s) => {
            const opt = document.createElement('option');
            opt.value = String(s.id);
            opt.textContent = formatSceneLabelWithKey(s);
            if (Number(s.id) === Number(editingSceneId)) opt.selected = true;
            sceneSelectEl.appendChild(opt);
        });
        const matched = findSceneByRef(editingSceneId);
        setText('preview-scene-pill', matched ? formatSceneLabelWithKey(matched) : t('scene_empty'));
    }

    function applyLocale(nextLocale, persist) {
        locale = normalizeLocale(nextLocale);
        if (persist) {
            try {
                window.localStorage && window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
            } catch (_) {}
        }
        document.documentElement.lang = locale;
        document.title = t('page_title');
        if (localeSelectEl && localeSelectEl.value !== locale) localeSelectEl.value = locale;

        setText('ui-brand-title', t('brand_title'));
        setText('ui-scene-label', t('scene_label'));
        setText('btn-copy-locked-url', t('btn_copy_locked'));
        setText('btn-copy-follow-url', t('btn_copy_follow'));
        setText('btn-reset-scene', t('btn_reset'));
        setText('ui-save-btn-text', saving ? t('btn_saving') : t('btn_save'));

        setText('ui-console-title', t('console_title'));
        setText('ui-console-hint', t('console_hint'));
        setText('btn-test-mode-real', t('mode_real'));
        setText('btn-test-mode-sim', t('mode_sim'));
        consoleInputEl.placeholder = t('console_ph');
        setText('btn-console-send', t('btn_console_send'));
        setText('btn-console-sticker', t('btn_console_sticker'));
        setText('btn-console-sc', t('btn_console_sc'));
        setText('btn-console-gift', t('btn_console_gift'));
        setText('ui-log-title', t('log_title'));
        setText('btn-clear-log', t('btn_clear_log'));

        setText('ui-sec-mode', t('sec_mode'));
        setText('ui-lbl-default-mode', t('lbl_default_mode'));
        setText('btn-def-real', t('def_real'));
        setText('btn-def-sim', t('def_sim'));
        setText('ui-lbl-opacity', t('lbl_opacity'));
        setText('ui-lbl-show-phrases', t('lbl_show_phrases'));
        setText('ui-lbl-clear-after', t('lbl_clear_after'));

        setText('ui-sec-phrases', t('sec_phrases'));
        setText('btn-pack-chat', t('pack_chat'));
        setText('btn-pack-game', t('pack_game'));
        setText('btn-pack-debug', t('pack_debug'));
        inpNewPhraseEl.placeholder = t('ph_new_phrase');
        setText('btn-add-phrase', t('btn_add_phrase'));

        setText('ui-sec-sim', t('sec_sim'));
        setText('ui-lbl-sim-uname', t('lbl_sim_uname'));
        setText('ui-lbl-sim-medal-name', t('lbl_sim_medal_name'));
        setText('ui-lbl-sim-medal-level', t('lbl_sim_medal_level'));
        setText('ui-lbl-sim-guard', t('lbl_sim_guard'));
        setText('opt-mgr-guard-0', t('guard_0'));
        setText('opt-mgr-guard-3', t('guard_3'));
        setText('opt-mgr-guard-2', t('guard_2'));
        setText('opt-mgr-guard-1', t('guard_1'));

        setText('ui-auth-title', t('auth_title'));
        setText('ui-auth-desc', t('auth_desc'));
        authTokenInputEl.placeholder = t('auth_placeholder');
        setText('btn-auth-cancel', t('auth_cancel'));
        setText('btn-auth-submit', t('auth_submit'));

        renderSceneSelect();
        syncFormFromDraft();
    }

    function loadSceneConfig(sceneId) {
        editingSceneId = Number(sceneId || 0);
        updateUrlSceneParam(editingSceneId);
        renderSceneSelect();

        return Dambo.config.getEntryForScene(editingSceneId).then(
            (entries) => {
                const map = entries && typeof entries === 'object' ? entries : {};
                draftConfig = Object.assign({}, DEFAULTS, { quick_phrases: DEFAULTS.quick_phrases.slice() });
                overriddenKeys = new Set();
                dirtyKeys = new Set();

                CONFIG_KEYS.forEach((k) => {
                    const entry = map[k];
                    if (entry && entry.value !== undefined && entry.value !== null) {
                        if (k === 'quick_phrases') {
                            draftConfig[k] = Array.isArray(entry.value)
                                ? entry.value.map((v) => String(v || '').trim()).filter(Boolean)
                                : DEFAULTS.quick_phrases.slice();
                        } else if (k === 'show_quick_phrases' || k === 'clear_after_send') {
                            draftConfig[k] = Boolean(entry.value);
                        } else if (k === 'compact_opacity' || k === 'sim_medal_level') {
                            draftConfig[k] = Number(entry.value);
                        } else {
                            draftConfig[k] = String(entry.value);
                        }
                        if (entry.is_overridden) overriddenKeys.add(k);
                    }
                });
                testMode = draftConfig.default_mode === 'real' ? 'real' : 'simulate';
                updateTestModeUi();
                syncFormFromDraft();
            },
            (err) => {
                showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
            }
        );
    }

    function saveDraftToScene() {
        if (saving) return;
        const payload = {};
        CONFIG_KEYS.forEach((k) => {
            if (dirtyKeys.has(k) || overriddenKeys.has(k) || editingSceneId === 0) {
                payload[k] = draftConfig[k];
            }
        });
        if (Object.keys(payload).length === 0) {
            CONFIG_KEYS.forEach((k) => { payload[k] = draftConfig[k]; });
        }
        saving = true;
        btnSaveEl.disabled = true;
        setText('ui-save-btn-text', t('btn_saving'));
        const sceneLabel = formatSceneName(findSceneByRef(editingSceneId));

        Dambo.config.setForScene(editingSceneId, payload).then(
            () => {
                saving = false;
                btnSaveEl.disabled = false;
                setText('ui-save-btn-text', t('btn_save'));
                dirtyKeys.forEach((k) => overriddenKeys.add(k));
                dirtyKeys.clear();
                syncFormFromDraft();
                showToast(t('toast_saved', { scene: sceneLabel }), 'ok');
            },
            (err) => {
                saving = false;
                btnSaveEl.disabled = false;
                setText('ui-save-btn-text', t('btn_save'));
                if (err && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
                    openAuthModal(() => saveDraftToScene());
                    return;
                }
                showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
            }
        );
    }

    function resetCurrentScene() {
        if (!window.confirm(t('confirm_reset'))) return;
        const sceneLabel = formatSceneName(findSceneByRef(editingSceneId));
        const doReset = () => {
            if (editingSceneId > 0) {
                const matched = findSceneByRef(editingSceneId);
                const ref = sceneUrlKey(matched) || String(editingSceneId);
                const url = new URL(window.location.href);
                url.searchParams.set('scene', ref);
                window.history.replaceState(null, '', url.pathname + url.search);
            }
            return Dambo.config.reset();
        };
        Promise.resolve()
            .then(doReset)
            .then(
                () => {
                    showToast(t('toast_reset_ok', { scene: sceneLabel }), 'ok');
                    return loadSceneConfig(editingSceneId);
                },
                (err) => {
                    if (err && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
                        openAuthModal(() => resetCurrentScene());
                        return;
                    }
                    showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
                }
            );
    }

    function copyTextToClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text);
        }
        return new Promise((resolve, reject) => {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                if (ok) resolve();
                else reject(new Error('copy failed'));
            } catch (e) {
                reject(e);
            }
        });
    }

    function refreshLiveStatus() {
        Dambo.system.status().then(
            (st) => {
                const rs = st && st.room_state;
                if (rs && rs.connected) {
                    const roomText = rs.room_uname ? `${rs.room_uname} (${rs.room_id})` : `#${rs.room_id}`;
                    setText('live-status-pill', t('status_connected', { room: roomText }));
                } else {
                    setText('live-status-pill', t('status_disconnected'));
                }
            },
            () => setText('live-status-pill', t('status_disconnected'))
        );
    }

    function wireEvents() {
        localeSelectEl.addEventListener('change', () => applyLocale(localeSelectEl.value, true));
        sceneSelectEl.addEventListener('change', () => {
            const nextId = Number(sceneSelectEl.value || 0);
            if (nextId === editingSceneId) return;
            if (dirtyKeys.size > 0 && !window.confirm(t('confirm_unsaved'))) {
                sceneSelectEl.value = String(editingSceneId);
                return;
            }
            loadSceneConfig(nextId);
        });

        btnCopyLockedEl.addEventListener('click', () => {
            const matched = findSceneByRef(editingSceneId);
            const rel = Dambo.scene.appendToUrl('/danmu-sender/', matched ? sceneUrlKey(matched) : editingSceneId);
            const fullUrl = new URL(rel, window.location.origin).href;
            copyTextToClipboard(fullUrl)
                .then(() => showToast(t('toast_copied', { url: fullUrl }), 'ok'))
                .catch(() => showToast(t('toast_copy_failed'), 'warn'));
        });

        btnCopyFollowEl.addEventListener('click', () => {
            const fullUrl = new URL('/danmu-sender/', window.location.origin).href;
            copyTextToClipboard(fullUrl)
                .then(() => showToast(t('toast_copied', { url: fullUrl }), 'ok'))
                .catch(() => showToast(t('toast_copy_failed'), 'warn'));
        });

        btnResetEl.addEventListener('click', resetCurrentScene);
        btnSaveEl.addEventListener('click', saveDraftToScene);

        btnTestModeRealEl.addEventListener('click', () => { testMode = 'real'; updateTestModeUi(); });
        btnTestModeSimEl.addEventListener('click', () => { testMode = 'simulate'; updateTestModeUi(); });

        consoleFormEl.addEventListener('submit', (e) => {
            e.preventDefault();
            const val = String(consoleInputEl.value || '').trim();
            if (!val) return;
            triggerConsoleSend(val, 'chat', null);
            consoleInputEl.value = '';
        });

        $('btn-console-emot').addEventListener('click', () => {
            consoleInputEl.value = consoleInputEl.value ? `${consoleInputEl.value} [比心]` : '[比心]';
            consoleInputEl.focus();
        });
        $('btn-console-sticker').addEventListener('click', () => triggerConsoleSend('[打CALL!]', 'chat', TEST_STICKER));
        $('btn-console-sc').addEventListener('click', () => triggerConsoleSend(consoleInputEl.value, 'superchat', null));
        $('btn-console-gift').addEventListener('click', () => triggerConsoleSend('', 'gift', null));
        $('btn-clear-log').addEventListener('click', () => sendLogListEl.replaceChildren());

        btnDefRealEl.addEventListener('click', () => updateDraftField('default_mode', 'real'));
        btnDefSimEl.addEventListener('click', () => updateDraftField('default_mode', 'simulate'));
        inpOpacityEl.addEventListener('input', () => updateDraftField('compact_opacity', Math.max(0.3, Math.min(1, Number(inpOpacityEl.value) || 0.88))));
        chkShowPhrasesEl.addEventListener('change', () => updateDraftField('show_quick_phrases', chkShowPhrasesEl.checked));
        chkClearAfterEl.addEventListener('change', () => updateDraftField('clear_after_send', chkClearAfterEl.checked));

        document.querySelectorAll('[data-pack]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const pack = btn.getAttribute('data-pack');
                if (pack && PHRASE_PACKS[pack]) {
                    updateDraftField('quick_phrases', PHRASE_PACKS[pack].slice());
                }
            });
        });

        addPhraseFormEl.addEventListener('submit', (e) => {
            e.preventDefault();
            const val = String(inpNewPhraseEl.value || '').trim();
            if (!val) return;
            const list = Array.isArray(draftConfig.quick_phrases) ? draftConfig.quick_phrases.slice() : [];
            if (list.length >= 30) return;
            list.push(val);
            inpNewPhraseEl.value = '';
            updateDraftField('quick_phrases', list);
        });

        inpSimUnameEl.addEventListener('input', () => updateDraftField('sim_uname', inpSimUnameEl.value));
        inpSimMedalNameEl.addEventListener('input', () => updateDraftField('sim_medal_name', inpSimMedalNameEl.value));
        inpSimMedalLevelEl.addEventListener('input', () => {
            const n = Math.max(0, Math.min(240, Math.floor(Number(inpSimMedalLevelEl.value) || 0)));
            updateDraftField('sim_medal_level', n);
        });
        selSimGuardEl.addEventListener('change', () => updateDraftField('sim_guard_level', selSimGuardEl.value));

        $('btn-auth-cancel').addEventListener('click', closeAuthModal);
        authFormEl.addEventListener('submit', (e) => {
            e.preventDefault();
            const token = String(authTokenInputEl.value || '').trim();
            if (!token) return;
            Dambo.plugin.unlockManage(token).then(
                () => {
                    const retry = pendingAuthRetry;
                    closeAuthModal();
                    if (typeof retry === 'function') retry();
                },
                (err) => {
                    if (authErrorEl) {
                        authErrorEl.textContent = t('auth_failed', { error: err?.message || String(err) });
                        authErrorEl.classList.remove('hidden');
                    }
                }
            );
        });
    }

    function bootstrap() {
        applyLocale(locale, false);
        wireEvents();
        refreshLiveStatus();

        Dambo.scene.list().then(
            (data) => {
                liveScenes = (data && Array.isArray(data.scenes) ? data.scenes : []).filter((s) => Number(s.id) > 0);
                const urlRef = Dambo.utils.getQueryParam('scene', '');
                const byUrl = findSceneByRef(urlRef);
                const activeId = Number((data && data.active_scene) || 0);
                const byActive = findSceneByRef(activeId);
                const targetScene = byUrl || byActive || liveScenes[0] || null;
                return loadSceneConfig(targetScene ? targetScene.id : 0);
            },
            () => loadSceneConfig(0)
        );
    }

    bootstrap();
})();
