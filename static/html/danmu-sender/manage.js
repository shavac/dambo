import {
    sceneUrlKey, formatSceneName, formatSceneLabelWithKey, findSceneByRef,
    updateUrlSceneParam, renderSceneOptions, createToast, copyToClipboard,
    createI18n, createDirtyTracker, createAuthModalController, delegateActions,
} from '/sdk/shared/manage-kit.js';

const svgUri = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const TEST_EMOT = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>');
const TEST_STICKER = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#ffffff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>');
const TEST_AVATAR = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#38bdf8"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>');

const PHRASE_PACKS = {
    chat: ['晚上好！', '欢迎新来的小伙伴~', '点点关注不迷路！', '感谢投喂！', '休息一下马上回来'],
    game: ['这波操作太帅了！', '666666', '差点就过了！', '下一把必赢！', '求带飞~'],
    debug: ['测试弹幕 [比心]', '8/(3-8/3)', '(6+6)*(1+1)', '跳过', '无解'],
};

const DEFAULTS = {
    default_mode: 'real',
    quick_phrases: [],
    sim_uname: '测试观众', sim_medal_name: '星光团', sim_medal_level: 20, sim_guard_level: '0',
    show_quick_phrases: true, clear_after_send: true, compact_opacity: 0.88,
};
const CONFIG_KEYS = Object.keys(DEFAULTS);

const I18N = {
    'zh-CN': {
        page_title: '弹幕输入器 · 快捷常用语与场景配置', brand_title: '弹幕输入器', scene_label: '直播场景',
        btn_copy_locked: '复制本场景浏览器源', btn_copy_follow: '复制随动浏览器源', btn_reset: '恢复默认', btn_save: '保存并同步', btn_saving: '保存中…',
        console_title: '联调发送台', console_hint: '点击下方快捷语或输入文本立即验证发送效果', mode_real: '真实发送', mode_sim: '模拟调试',
        console_ph: '输入弹幕内容，回车发送…', btn_console_send: '立即发送', btn_console_sticker: '发送测试大图表情',
        btn_console_sc: '模拟 SC', btn_console_gift: '模拟礼物', log_title: '最近发送记录', btn_clear_log: '清空记录',
        sec_mode: '默认模式与界面', lbl_default_mode: '默认发送模式', def_real: '真实直播间弹幕', def_sim: '本地模拟调试',
        lbl_opacity: '悬浮面板背景不透明度', lbl_show_phrases: '显示快捷常用语栏', lbl_clear_after: '发送后自动清空输入框',
        sec_phrases: '快捷常用语标签', pack_chat: '杂谈模板', pack_game: '游戏模板', pack_debug: '调试模板',
        ph_new_phrase: '新增一条快捷弹幕（最多 40 字）…', btn_add_phrase: '添加',
        sec_sim: '本地模拟默认身份', lbl_sim_uname: '发送者昵称', lbl_sim_medal_name: '粉丝勋章名', lbl_sim_medal_level: '勋章等级', lbl_sim_guard: '大航海身份',
        guard_0: '普通观众', guard_3: '舰长', guard_2: '提督', guard_1: '总督',
        badge_override: '已覆写', scene_empty: '暂无直播场景（编辑全局默认）',
        scene_preset_chat: '杂谈', scene_preset_game: '游戏', scene_preset_sing: '歌回', scene_preset_watch: '鉴赏', scene_preset_dashboard: '仪表台',
        auth_title: '管理员解锁', auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以继续操作。', auth_placeholder: '输入管理员令牌…', auth_cancel: '取消', auth_submit: '解锁并重试',
        toast_saved: '已保存并同步到「{{scene}}」', toast_save_failed: '保存失败：{{error}}', toast_reset_ok: '已恢复「{{scene}}」为默认继承配置',
        toast_copied: '已复制展示链接：{{url}}', toast_copy_failed: '复制失败，请检查剪贴板权限',
        confirm_unsaved: '当前场景有未保存修改，切换场景将丢弃未保存更改，确定继续吗？', confirm_reset: '确定清除当前场景的专属覆写并恢复为默认继承值吗？',
        phrases_empty: '暂无快捷常用语，请在上方添加或选择模板', status_connected: '已连接：{{room}}', status_disconnected: '直播间未连接',
    },
    en: {
        page_title: 'Danmaku Sender · Quick Phrases & Scene Settings', brand_title: 'Danmaku Sender', scene_label: 'Live Scene',
        btn_copy_locked: 'Copy Scene URL', btn_copy_follow: 'Copy Follow URL', btn_reset: 'Reset', btn_save: 'Save & Sync', btn_saving: 'Saving…',
        console_title: 'Live Test Console', console_hint: 'Click any quick phrase or type below to test real or simulated sends', mode_real: 'Live Room', mode_sim: 'Local Sim',
        console_ph: 'Type message and press Enter…', btn_console_send: 'Send Now', btn_console_sticker: 'Send Test Sticker',
        btn_console_sc: 'Sim SC', btn_console_gift: 'Sim Gift', log_title: 'Recent Send Log', btn_clear_log: 'Clear',
        sec_mode: 'Default Mode & Panel', lbl_default_mode: 'Default Send Mode', def_real: 'Real Live Room', def_sim: 'Local Simulation',
        lbl_opacity: 'Floating Card Opacity', lbl_show_phrases: 'Show Quick Phrases Bar', lbl_clear_after: 'Clear Input After Send',
        sec_phrases: 'Quick Phrase Chips', pack_chat: 'Chatting Pack', pack_game: 'Gaming Pack', pack_debug: 'Debug Pack',
        ph_new_phrase: 'Add a quick phrase (max 40 chars)…', btn_add_phrase: 'Add',
        sec_sim: 'Default Simulated Identity', lbl_sim_uname: 'Sender Nickname', lbl_sim_medal_name: 'Fan Medal Name', lbl_sim_medal_level: 'Medal Level', lbl_sim_guard: 'Guard Role',
        guard_0: 'Viewer', guard_3: 'Captain', guard_2: 'Admiral', guard_1: 'Governor',
        badge_override: 'Custom', scene_empty: 'No Live Scenes (Global Defaults)',
        scene_preset_chat: 'Chat', scene_preset_game: 'Game', scene_preset_sing: 'Sing', scene_preset_watch: 'Watch', scene_preset_dashboard: 'Dashboard',
        auth_title: 'Admin Unlock', auth_desc: 'Strict security mode requires the admin token to continue.', auth_placeholder: 'Enter admin token…', auth_cancel: 'Cancel', auth_submit: 'Unlock & Retry',
        toast_saved: 'Saved & synced to "{{scene}}"', toast_save_failed: 'Save failed: {{error}}', toast_reset_ok: 'Reset "{{scene}}" to inherited defaults',
        toast_copied: 'Copied overlay URL: {{url}}', toast_copy_failed: 'Clipboard copy failed',
        confirm_unsaved: 'You have unsaved changes. Discard and switch scene?', confirm_reset: 'Reset all scene-specific overrides back to inherited defaults?',
        phrases_empty: 'No quick phrases yet. Add one above or pick a starter pack.', status_connected: 'Connected: {{room}}', status_disconnected: 'Room Disconnected',
    },
    ja: {
        page_title: '弾幕送信ツール · 定型文とシーン設定', brand_title: '弾幕送信ツール', scene_label: '配信シーン',
        btn_copy_locked: 'シーンURLをコピー', btn_copy_follow: '連動URLをコピー', btn_reset: 'デフォルトに戻す', btn_save: '保存して同期', btn_saving: '保存中…',
        console_title: '送信テストコンソール', console_hint: '定型文のクリックまたは入力で実送信／模擬送信をテストできます', mode_real: '配信へ送信', mode_sim: '模擬デバッグ',
        console_ph: '弾幕を入力して Enter で送信…', btn_console_send: '今すぐ送信', btn_console_sticker: 'テストスタンプ送信',
        btn_console_sc: 'SC模擬', btn_console_gift: 'ギフト模擬', log_title: '送信履歴', btn_clear_log: 'クリア',
        sec_mode: '既定モードと表示', lbl_default_mode: 'デフォルト送信モード', def_real: '配信ルームへ実送信', def_sim: 'ローカル模擬デバッグ',
        lbl_opacity: 'パネル背景の不透明度', lbl_show_phrases: '定型文バーを表示', lbl_clear_after: '送信後に入力欄をクリア',
        sec_phrases: '定型文チップ', pack_chat: '雑談プリセット', pack_game: 'ゲームプリセット', pack_debug: 'デバッグ用',
        ph_new_phrase: '定型文を追加（最大40文字）…', btn_add_phrase: '追加',
        sec_sim: '模擬送信デフォルト情報', lbl_sim_uname: '送信者ニックネーム', lbl_sim_medal_name: 'ファンバッジ名', lbl_sim_medal_level: 'バッジレベル', lbl_sim_guard: '艦長ステータス',
        guard_0: '一般視聴者', guard_3: '艦長', guard_2: '提督', guard_1: '総督',
        badge_override: '個別設定', scene_empty: '配信シーンなし（既定設定）',
        scene_preset_chat: '雑談', scene_preset_game: 'ゲーム', scene_preset_sing: '歌枠', scene_preset_watch: '同時視聴', scene_preset_dashboard: '配信ダッシュボード',
        auth_title: '管理者ロック解除', auth_desc: 'Strict モードでは操作の続行に管理トークンが必要です。', auth_placeholder: '管理トークンを入力…', auth_cancel: 'キャンセル', auth_submit: '解除して再試行',
        toast_saved: '「{{scene}}」に保存・同期しました', toast_save_failed: '保存失敗：{{error}}', toast_reset_ok: '「{{scene}}」の設定をデフォルトに戻しました',
        toast_copied: 'URLをコピーしました：{{url}}', toast_copy_failed: 'コピーに失敗しました',
        confirm_unsaved: '未保存の変更があります。破棄してシーンを切り替えますか？', confirm_reset: 'このシーンの個別設定をクリアして既定値に戻しますか？',
        phrases_empty: '定型文がありません。上から追加するかプリセットを選んでください。', status_connected: '接続中：{{room}}', status_disconnected: 'ルーム未接続',
    },
};

const $ = (id) => document.getElementById(id);
const sceneSelectEl = $('scene-select');
const btnCopyLockedEl = $('btn-copy-locked-url');
const btnSaveEl = $('btn-save-sync');
const saveBtnTextEl = $('ui-save-btn-text');
const previewScenePillEl = $('preview-scene-pill');
const liveStatusPillEl = $('live-status-pill');
const previewPhrasesEl = $('preview-phrases');
const consoleInputEl = $('console-input');
const sendLogListEl = $('send-log-list');
const inpNewPhraseEl = $('inp-new-phrase');
const phrasesEditorListEl = $('phrases-editor-list');
const controlsRootEl = $('controls-root');

const showToast = createToast($('toast'));
const dirtyTracker = createDirtyTracker();
dirtyTracker.onChange((dirty) => $('save-dirty-dot')?.classList.toggle('active', dirty));

let liveScenes = [];
let editingSceneId = 0;
let draftConfig = { ...DEFAULTS, quick_phrases: [...DEFAULTS.quick_phrases] };
let overriddenKeys = new Set();
let dirtyKeys = new Set();
let testMode = 'simulate';
let saving = false;

const isAuthErr = (err) => Boolean(err && (err.status === 401 || err.status === 403 || err.code === 'UNAUTHORIZED'));
const authModal = createAuthModalController({
    modalEl: $('auth-modal'), inputEl: $('auth-token-input'), submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'), errorEl: $('auth-error-text'),
    onUnlock: (tok) => Dambo.plugin.unlockManage(tok),
});

const i18n = createI18n({
    dict: I18N, storageKey: 'dambo_admin_locale', selectEl: $('locale-select'),
    onChange: () => {
        document.documentElement.lang = i18n.getLocale();
        document.title = i18n.t('page_title');
        if (saveBtnTextEl) saveBtnTextEl.textContent = i18n.t(saving ? 'btn_saving' : 'btn_save');
        renderSceneSelect();
        syncFormFromDraft();
        refreshLiveStatus();
    },
});
const t = i18n.t;

function formatSceneLabel(scene) {
    if (!scene) return t('scene_empty');
    if (['chat', 'game', 'sing', 'watch', 'dashboard'].includes(scene.preset_key)) {
        const key = sceneUrlKey(scene);
        const name = t('scene_preset_' + scene.preset_key);
        return key && key.toLowerCase() !== String(name || '').toLowerCase() ? `${name} (${key})` : name;
    }
    return formatSceneLabelWithKey(scene, formatSceneName(scene));
}

function appendLog(text, tone) {
    const d = new Date();
    const ts = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
    sendLogListEl.prepend(Dambo.utils.el('div', tone ? `log-row ${tone}` : 'log-row',
        Dambo.utils.el('span', null, text), Dambo.utils.el('span', 'log-time mono', ts),
    ));
    while (sendLogListEl.children.length > 30) sendLogListEl.removeChild(sendLogListEl.lastChild);
}

function renderSceneSelect() {
    if (!sceneSelectEl) return;
    if (liveScenes.length === 0) {
        sceneSelectEl.replaceChildren(Dambo.utils.el('option', { value: '0', text: t('scene_empty') }));
        sceneSelectEl.disabled = true;
        if (btnCopyLockedEl) btnCopyLockedEl.disabled = true;
        if (previewScenePillEl) previewScenePillEl.textContent = t('scene_empty');
        return;
    }
    sceneSelectEl.disabled = false;
    if (btnCopyLockedEl) btnCopyLockedEl.disabled = false;
    const matched = findSceneByRef(liveScenes, editingSceneId);
    renderSceneOptions(sceneSelectEl, liveScenes, matched ? sceneUrlKey(matched) : editingSceneId, { formatLabel: formatSceneLabel });
    if (previewScenePillEl) previewScenePillEl.textContent = matched ? formatSceneLabel(matched) : t('scene_empty');
}

function renderPhrasesEditorAndPreview() {
    const { el } = Dambo.utils;
    const list = Array.isArray(draftConfig.quick_phrases) ? draftConfig.quick_phrases : [];
    previewPhrasesEl.replaceChildren(...(list.length
        ? list.map((p) => el('button', { type: 'button', className: 'preview-phrase-btn', dataset: { action: 'send-phrase', phrase: p }, text: p }))
        : [el('span', 'muted-hint', t('phrases_empty'))]));
    phrasesEditorListEl.replaceChildren(...(list.length
        ? list.map((p, i) => el('div', 'phrase-edit-row',
            el('span', { className: 'phrase-edit-text', text: p, title: p }),
            el('button', { type: 'button', className: 'phrase-icon-btn', text: '↑', disabled: i === 0, dataset: { action: 'phrase-move', idx: i, dir: -1 } }),
            el('button', { type: 'button', className: 'phrase-icon-btn', text: '↓', disabled: i === list.length - 1, dataset: { action: 'phrase-move', idx: i, dir: 1 } }),
            el('button', { type: 'button', className: 'phrase-icon-btn danger', text: '×', dataset: { action: 'phrase-del', idx: i } }),
        ))
        : [el('div', 'muted-hint', t('phrases_empty'))]));
}

function syncFormFromDraft() {
    document.querySelectorAll('[data-def-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.defMode === (draftConfig.default_mode === 'simulate' ? 'simulate' : 'real'));
    });
    controlsRootEl?.querySelectorAll('[data-cfg-key]').forEach((inp) => {
        const key = inp.dataset.cfgKey;
        const val = draftConfig[key];
        if (inp.type === 'checkbox') inp.checked = Boolean(val);
        else if (inp.value !== String(val)) inp.value = String(val);
        const pill = $('val-' + key);
        if (pill) pill.textContent = key === 'compact_opacity' ? Number(val).toFixed(2) : String(val);
    });
    renderPhrasesEditorAndPreview();
    document.querySelectorAll('[data-badge]').forEach((badge) => {
        const key = badge.dataset.badge;
        badge.textContent = t('badge_override');
        badge.classList.toggle('hidden', !(key && (overriddenKeys.has(key) || dirtyKeys.has(key))));
    });
}

function updateDraftField(key, nextVal) {
    draftConfig[key] = nextVal;
    dirtyKeys.add(key);
    dirtyTracker.update(key, nextVal);
    syncFormFromDraft();
}

function updateTestModeUi() {
    document.querySelectorAll('[data-tmode]').forEach((b) => b.classList.toggle('active', b.dataset.tmode === testMode));
    $('console-sim-actions')?.classList.toggle('hidden', testMode !== 'simulate');
}

async function triggerConsoleSend(rawText, kind, stickerUrl) {
    const text = String(rawText || '').trim();
    const useSim = testMode === 'simulate' || kind !== 'chat' || Boolean(stickerUrl);
    try {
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
                emots: text.includes('[比心]') ? { '[比心]': TEST_EMOT } : undefined,
            };
            if (kind === 'superchat') { payload.price = 30000; if (!payload.content) payload.content = '这是一条本地模拟 SC 醒目留言！'; }
            else if (kind === 'gift') { payload.content = '小花花 x5'; payload.num = 5; payload.price = 500; }
            await Dambo.system.simulateEvent(payload);
            appendLog(`[SIM/${payload.kind}] ${payload.uname}: ${payload.content}`, 'ok');
        } else if (text) {
            await Dambo.system.sendDanmaku(text);
            appendLog(`[LIVE] ${text}`, 'ok');
        }
    } catch (err) {
        if (isAuthErr(err)) { if (await authModal.open()) return triggerConsoleSend(rawText, kind, stickerUrl); return; }
        appendLog(`ERR: ${err?.message || String(err)}`, 'danger');
        showToast(err?.message || String(err), 'danger');
    }
}

async function loadSceneConfig(sceneId) {
    editingSceneId = Number(sceneId || 0);
    const matched = findSceneByRef(liveScenes, editingSceneId);
    updateUrlSceneParam(matched ? sceneUrlKey(matched) : editingSceneId > 0 ? String(editingSceneId) : '');
    renderSceneSelect();
    try {
        const map = (await Dambo.config.getEntryForScene(editingSceneId)) || {};
        draftConfig = { ...DEFAULTS, quick_phrases: [...DEFAULTS.quick_phrases] };
        overriddenKeys = new Set();
        dirtyKeys = new Set();
        for (const k of CONFIG_KEYS) {
            const entry = map[k];
            if (!entry || entry.value === undefined || entry.value === null) continue;
            if (k === 'quick_phrases') {
                draftConfig[k] = Array.isArray(entry.value) ? entry.value.map((v) => String(v || '').trim()).filter(Boolean) : [...DEFAULTS.quick_phrases];
            } else if (k === 'show_quick_phrases' || k === 'clear_after_send') draftConfig[k] = Boolean(entry.value);
            else if (k === 'compact_opacity' || k === 'sim_medal_level') draftConfig[k] = Number(entry.value);
            else draftConfig[k] = String(entry.value);
            if (entry.is_overridden) overriddenKeys.add(k);
        }
        testMode = draftConfig.default_mode === 'real' ? 'real' : 'simulate';
        dirtyTracker.setInitial(draftConfig);
        updateTestModeUi();
        syncFormFromDraft();
    } catch (err) {
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    }
}

async function saveDraftToScene() {
    if (saving) return;
    const keys = [...new Set([...overriddenKeys, ...dirtyKeys])];
    const payload = {};
    for (const k of (keys.length && editingSceneId > 0 ? keys : CONFIG_KEYS)) payload[k] = draftConfig[k];

    saving = true;
    btnSaveEl.disabled = true;
    if (saveBtnTextEl) saveBtnTextEl.textContent = t('btn_saving');
    const sceneLabel = formatSceneLabel(findSceneByRef(liveScenes, editingSceneId));
    try {
        await Dambo.config.setForScene(editingSceneId, payload);
        for (const k of Object.keys(payload)) overriddenKeys.add(k);
        dirtyKeys.clear();
        dirtyTracker.setInitial(draftConfig);
        syncFormFromDraft();
        showToast(t('toast_saved', { scene: sceneLabel }), 'ok');
    } catch (err) {
        if (isAuthErr(err)) { if (await authModal.open()) return saveDraftToScene(); return; }
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    } finally {
        saving = false;
        btnSaveEl.disabled = false;
        if (saveBtnTextEl) saveBtnTextEl.textContent = t('btn_save');
    }
}

async function resetCurrentScene() {
    if (!window.confirm(t('confirm_reset'))) return;
    const sceneLabel = formatSceneLabel(findSceneByRef(liveScenes, editingSceneId));
    try {
        const matched = findSceneByRef(liveScenes, editingSceneId);
        if (editingSceneId > 0) updateUrlSceneParam((matched && sceneUrlKey(matched)) || String(editingSceneId));
        await Dambo.config.reset();
        showToast(t('toast_reset_ok', { scene: sceneLabel }), 'ok');
        await loadSceneConfig(editingSceneId);
    } catch (err) {
        if (isAuthErr(err)) { if (await authModal.open()) return resetCurrentScene(); return; }
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    }
}

async function copyOverlayUrl(locked) {
    const matched = findSceneByRef(liveScenes, editingSceneId);
    const rel = locked && editingSceneId > 0
        ? Dambo.scene.appendToUrl('/danmu-sender/', matched ? sceneUrlKey(matched) : editingSceneId) : '/danmu-sender/';
    const url = new URL(rel, window.location.origin).href;
    try { await copyToClipboard(url); showToast(t('toast_copied', { url }), 'ok'); }
    catch { showToast(t('toast_copy_failed'), 'warn'); }
}

function refreshLiveStatus() {
    Dambo.system.status().then((st) => {
        const rs = st?.room_state;
        if (liveStatusPillEl) {
            liveStatusPillEl.textContent = rs?.connected
                ? t('status_connected', { room: rs.room_uname ? `${rs.room_uname} (${rs.room_id})` : `#${rs.room_id}` })
                : t('status_disconnected');
        }
    }).catch(() => { if (liveStatusPillEl) liveStatusPillEl.textContent = t('status_disconnected'); });
}

delegateActions(document.body, {
    'copy-locked': () => copyOverlayUrl(true),
    'copy-follow': () => copyOverlayUrl(false),
    'reset-scene': resetCurrentScene,
    'save-sync': saveDraftToScene,
    'set-test-mode': (btn) => { testMode = btn.dataset.tmode === 'real' ? 'real' : 'simulate'; updateTestModeUi(); },
    'set-def-mode': (btn) => updateDraftField('default_mode', btn.dataset.defMode === 'simulate' ? 'simulate' : 'real'),
    'console-emot': () => { consoleInputEl.value = consoleInputEl.value ? `${consoleInputEl.value} [比心]` : '[比心]'; consoleInputEl.focus(); },
    'console-sticker': () => triggerConsoleSend('[打CALL!]', 'chat', TEST_STICKER),
    'console-sc': () => triggerConsoleSend(consoleInputEl.value, 'superchat', null),
    'console-gift': () => triggerConsoleSend('', 'gift', null),
    'clear-log': () => sendLogListEl?.replaceChildren(),
    'send-phrase': (btn) => triggerConsoleSend(btn.dataset.phrase || '', 'chat', null),
    'apply-pack': (btn) => { const p = PHRASE_PACKS[btn.dataset.pack]; if (p) updateDraftField('quick_phrases', [...p]); },
    'phrase-move': (btn) => {
        const idx = Number(btn.dataset.idx), dir = Number(btn.dataset.dir);
        const list = [...(draftConfig.quick_phrases || [])];
        if (idx + dir < 0 || idx + dir >= list.length) return;
        [list[idx], list[idx + dir]] = [list[idx + dir], list[idx]];
        updateDraftField('quick_phrases', list);
    },
    'phrase-del': (btn) => updateDraftField('quick_phrases', (draftConfig.quick_phrases || []).filter((_, i) => i !== Number(btn.dataset.idx))),
});

const handleFieldEvent = (ev) => {
    const key = ev.target?.dataset?.cfgKey;
    if (!key) return;
    if (key === 'compact_opacity') updateDraftField(key, Dambo.utils.clamp(ev.target.value, 0.3, 1, 0.88));
    else if (key === 'sim_medal_level') updateDraftField(key, Math.floor(Dambo.utils.clamp(ev.target.value, 0, 240, 0)));
    else if (ev.target.type === 'checkbox') updateDraftField(key, ev.target.checked);
    else updateDraftField(key, ev.target.value);
};
controlsRootEl?.addEventListener('input', handleFieldEvent);
controlsRootEl?.addEventListener('change', handleFieldEvent);

sceneSelectEl?.addEventListener('change', () => {
    const matched = findSceneByRef(liveScenes, sceneSelectEl.value);
    const nextId = matched ? Number(matched.id) : 0;
    if (nextId === editingSceneId) return;
    if (dirtyTracker.isDirty() && !window.confirm(t('confirm_unsaved'))) { renderSceneSelect(); return; }
    loadSceneConfig(nextId);
});

$('console-send-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const val = consoleInputEl?.value.trim() || '';
    if (!val) return;
    triggerConsoleSend(val, 'chat', null);
    consoleInputEl.value = '';
});

$('add-phrase-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const val = inpNewPhraseEl?.value.trim() || '';
    const list = [...(draftConfig.quick_phrases || [])];
    if (!val || list.length >= 30) return;
    list.push(val);
    inpNewPhraseEl.value = '';
    updateDraftField('quick_phrases', list);
});

window.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && String(ev.key || '').toLowerCase() === 's') { ev.preventDefault(); saveDraftToScene(); }
    else if (ev.key === 'Escape') authModal.close(false);
});

i18n.applyLocale();
document.documentElement.lang = i18n.getLocale();
document.title = t('page_title');
refreshLiveStatus();

Dambo.scene.list().then((data) => {
    liveScenes = (Array.isArray(data?.scenes) ? data.scenes : []).filter((s) => s && Number(s.id) > 0);
    const byUrl = findSceneByRef(liveScenes, Dambo.utils.getQueryParam('scene', ''));
    const byActive = findSceneByRef(liveScenes, Number(data?.active_scene || 0));
    const target = byUrl || byActive || liveScenes[0] || null;
    return loadSceneConfig(target ? target.id : 0);
}).catch(() => loadSceneConfig(0));
