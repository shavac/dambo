import {
    formatPresetLabel, updateUrlPresetParam, renderPresetOptions,
    createToast, copyToClipboard, createI18n, createDirtyTracker, createAuthModalController, delegateActions,
    runWithAuthRetry, renderSchemaFields,
} from '/sdk/shared/manage-kit.js';

const U = Dambo.utils, $ = (id) => document.getElementById(id);
if (U.getQueryParam('embed') === '1') document.body.classList.add('is-embedded');
const svg = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const TEST_EMOT = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>');
const TEST_STICKER = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#fff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>');
const TEST_AVATAR = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#38bdf8"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>');
const PHRASE_PACKS = {
    chat: ['晚上好！', '欢迎新来的小伙伴~', '点点关注不迷路！', '感谢投喂！', '休息一下马上回来'],
    game: ['这波操作太帅了！', '666666', '差点就过了！', '下一把必赢！', '求带飞~'],
    debug: ['测试弹幕 [比心]', '8/(3-8/3)', '(6+6)*(1+1)', '跳过', '无解'],
};
const DEFAULTS = { default_mode: 'real', quick_phrases: [], sim_uname: '测试观众', sim_medal_name: '星光团', sim_medal_level: 20, sim_guard_level: '0', show_quick_phrases: true, clear_after_send: true, compact_opacity: 0.3 };
const CONFIG_KEYS = Object.keys(DEFAULTS);

const I18N = [
    ['page_title', '弹幕输入器 · 快捷常用语与预设配置', 'Danmaku Sender · Quick Phrases & Settings', '弾幕送信ツール · 定型文とプリセット設定'],
    ['brand_title', '弹幕输入器', 'Danmaku Sender', '弾幕送信ツール'], ['preset_label', '配置预设', 'Preset', 'プリセット'],
    ['btn_copy_url', '复制输入端链接', 'Copy Input URL', '入力URLをコピー'],
    ['btn_reset', '恢复默认', 'Reset', 'デフォルトに戻す'], ['btn_save', '保存并同步', 'Save & Sync', '保存して同期'], ['btn_saving', '保存中…', 'Saving…', '保存中…'],
    ['console_title', '联调发送台', 'Live Test Console', '送信テストコンソール'], ['console_hint', '点击下方快捷语或输入文本立即验证发送效果', 'Click any phrase or type below to test sends', '定型文クリックまたは入力で送信テスト'],
    ['mode_real', '真实发送', 'Live Room', '配信へ送信'], ['mode_sim', '模拟调试', 'Local Sim', '模擬デバッグ'],
    ['console_ph', '输入弹幕内容，回车发送…', 'Type message and press Enter…', '弾幕を入力して Enter で送信…'], ['btn_console_send', '立即发送', 'Send Now', '今すぐ送信'],
    ['btn_console_sticker', '发送测试大图表情', 'Send Test Sticker', 'テストスタンプ送信'], ['btn_console_sc', '模拟 SC', 'Sim SC', 'SC模擬'], ['btn_console_gift', '模拟礼物', 'Sim Gift', 'ギフト模擬'],
    ['log_title', '最近发送记录', 'Recent Send Log', '送信履歴'], ['btn_clear_log', '清空记录', 'Clear', 'クリア'],
    ['sec_mode', '默认模式与界面', 'Default Mode & Panel', '既定モードと表示'], ['lbl_default_mode', '默认发送模式', 'Default Send Mode', 'デフォルト送信モード'],
    ['def_real', '真实直播间弹幕', 'Real Live Room', '配信ルームへ実送信'], ['def_sim', '本地模拟调试', 'Local Simulation', 'ローカル模擬デバッグ'],
    ['lbl_compact_opacity', '悬浮面板背景不透明度', 'Floating Card Opacity', 'パネル背景の不透明度'], ['lbl_show_quick_phrases', '显示快捷常用语栏', 'Show Quick Phrases Bar', '定型文バーを表示'],
    ['lbl_clear_after_send', '发送后自动清空输入框', 'Clear Input After Send', '送信後に入力欄をクリア'], ['sec_phrases', '快捷常用语标签', 'Quick Phrase Chips', '定型文チップ'],
    ['pack_chat', '杂谈模板', 'Chatting Pack', '雑談プリセット'], ['pack_game', '游戏模板', 'Gaming Pack', 'ゲームプリセット'], ['pack_debug', '调试模板', 'Debug Pack', 'デバッグ用'],
    ['ph_new_phrase', '新增一条快捷弹幕（最多 40 字）…', 'Add a quick phrase (max 40 chars)…', '定型文を追加（最大40文字）…'], ['btn_add_phrase', '添加', 'Add', '追加'],
    ['sec_sim', '本地模拟默认身份', 'Default Simulated Identity', '模擬送信デフォルト情報'], ['lbl_sim_uname', '发送者昵称', 'Sender Nickname', '送信者ニックネーム'],
    ['lbl_sim_medal_name', '粉丝勋章名', 'Fan Medal Name', 'ファンバッジ名'], ['lbl_sim_medal_level', '勋章等级', 'Medal Level', 'バッジレベル'], ['lbl_sim_guard_level', '大航海身份', 'Guard Role', '艦長ステータス'],
    ['guard_0', '普通观众', 'Viewer', '一般視聴者'], ['guard_3', '舰长', 'Captain', '艦長'], ['guard_2', '提督', 'Admiral', '提督'], ['guard_1', '总督', 'Governor', '総督'],
    ['override_badge', '已覆写', 'Custom', '個別設定'], ['preset_default', '默认 (default)', 'Default', 'デフォルト (default)'],
    ['auth_title', '管理员解锁', 'Admin Unlock', '管理者ロック解除'], ['auth_desc', '当前处于 Strict 安全模式，请输入管理令牌以继续操作。', 'Strict mode requires admin token.', 'Strict モードでは管理トークンが必要です。'],
    ['auth_placeholder', '输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'], ['auth_cancel', '取消', 'Cancel', 'キャンセル'], ['auth_submit', '解锁并重试', 'Unlock & Retry', '解除して再試行'],
    ['toast_saved', '已保存并同步到「{{preset}}」', 'Saved & synced to "{{preset}}"', '「{{preset}}」に保存・同期しました'], ['toast_save_failed', '保存失败：{{error}}', 'Save failed: {{error}}', '保存失敗：{{error}}'],
    ['toast_reset_ok', '已恢复「{{preset}}」为默认配置', 'Reset "{{preset}}" to defaults', '「{{preset}}」をデフォルトに戻しました'],
    ['toast_copied', '已复制链接：{{url}}', 'Copied URL: {{url}}', 'URLをコピーしました：{{url}}'], ['toast_copy_failed', '复制失败，请检查剪贴板权限', 'Clipboard copy failed', 'コピーに失敗しました'],
    ['confirm_unsaved', '当前预设存在未保存修改，确定切换吗？', 'Discard unsaved changes and switch preset?', '未保存の変更を破棄して切り替えますか？'],
    ['confirm_reset', '确定清除当前预设覆写并恢复默认继承值吗？', 'Reset all overrides back to defaults?', '個別設定をクリアして既定値に戻しますか？'],
    ['phrases_empty', '暂无快捷常用语，请在上方添加或选择模板', 'No quick phrases yet. Add one or pick a pack.', '定型文がありません。上から追加するかプリセットを選んでください。'],
    ['status_connected', '已连接：{{room}}', 'Connected: {{room}}', '接続中：{{room}}'], ['status_disconnected', '直播间未连接', 'Room Disconnected', 'ルーム未接続'],
].reduce((d, [k, z, e, j]) => (d['zh-CN'][k] = z, d.en[k] = e, d.ja[k] = j, d), { 'zh-CN': {}, en: {}, ja: {} });

const showToast = createToast($('toast')), dirtyTracker = createDirtyTracker();
dirtyTracker.onChange((d) => $('save-dirty-dot')?.classList.toggle('active', d));
const authModal = createAuthModalController({ modalEl: $('auth-modal'), inputEl: $('auth-token-input'), submitBtn: $('btn-auth-submit'), cancelBtn: $('btn-auth-cancel'), errorEl: $('auth-error-text'), onUnlock: (tok) => Dambo.plugin.unlockManage(tok) });

let presets = [], editingPreset = Dambo.preset?.name || 'default', draft = { ...DEFAULTS, quick_phrases: [] }, overridden = new Set(), dirtyKeys = new Set();
let testMode = 'simulate', saving = false, formApi = null;
const activeOverrides = () => new Set([...overridden, ...dirtyKeys]);

const i18n = createI18n({
    dict: I18N, storageKey: 'dambo_admin_locale', selectEl: $('locale-select'),
    onChange: () => { document.documentElement.lang = i18n.getLocale(); document.title = t('page_title'); $('ui-save-btn-text').textContent = t(saving ? 'btn_saving' : 'btn_save'); renderPresetSelect(); mountFields(); renderPhrases(); refreshLiveStatus(); },
});
const t = i18n.t;

function mountFields() {
    const fields = [
        { key: 'default_mode', group: 'sec_mode', label: 'lbl_default_mode', options: [{ value: 'real', label: t('def_real') }, { value: 'simulate', label: t('def_sim') }] },
        { key: 'compact_opacity', group: 'sec_mode', label: 'lbl_compact_opacity', type: 'range', min: 0, max: 1, step: 0.05 },
        { key: 'show_quick_phrases', group: 'sec_mode', label: 'lbl_show_quick_phrases', type: 'bool' },
        { key: 'clear_after_send', group: 'sec_mode', label: 'lbl_clear_after_send', type: 'bool' },
        { key: 'sim_uname', group: 'sec_sim', label: 'lbl_sim_uname', type: 'string' },
        { key: 'sim_medal_name', group: 'sec_sim', label: 'lbl_sim_medal_name', type: 'string' },
        { key: 'sim_medal_level', group: 'sec_sim', label: 'lbl_sim_medal_level', type: 'number', widget: 'number', min: 0, max: 240, step: 1 },
        { key: 'sim_guard_level', group: 'sec_sim', label: 'lbl_sim_guard_level', options: ['0', '3', '2', '1'].map((v) => ({ value: v, label: t(`guard_${v}`) })) },
    ];
    formApi = renderSchemaFields($('schema-fields'), fields, draft, {
        overrides: activeOverrides(), translate: t,
        onFieldChange: (k, raw) => {
            draft[k] = k === 'compact_opacity' ? U.clamp(raw, 0, 1, 0.3) : k === 'sim_medal_level' ? Math.floor(U.clamp(raw, 0, 240, 0)) : raw;
            dirtyKeys.add(k); dirtyTracker.update(k, draft[k]); formApi.sync({}, activeOverrides());
        },
    });
}

function curPresetLabel() {
    if (editingPreset === 'default') return t('preset_default');
    const found = presets.find((p) => p.name === editingPreset);
    return formatPresetLabel(found || editingPreset, i18n.getLocale(), editingPreset);
}

function renderPresetSelect() {
    const sel = $('preset-select'), pill = $('preview-scene-pill'), delBtn = $('btn-del-preset');
    renderPresetOptions(sel, presets, editingPreset, { defaultLabel: t('preset_default'), locale: i18n.getLocale() });
    if (pill) pill.textContent = curPresetLabel();
    if (delBtn) delBtn.style.display = editingPreset === 'default' ? 'none' : '';
}

function renderPhrases() {
    const list = draft.quick_phrases || [];
    $('badge-quick-phrases').classList.toggle('hidden', !activeOverrides().has('quick_phrases'));
    $('preview-phrases').replaceChildren(...(list.length ? list.map((p) => U.el('button', { type: 'button', className: 'preview-phrase-btn', dataset: { action: 'send-phrase', phrase: p }, text: p })) : [U.el('span', 'hint', t('phrases_empty'))]));
    $('phrases-editor-list').replaceChildren(...(list.length ? list.map((p, i) => U.el('div', 'phrase-edit-row',
        U.el('span', { className: 'phrase-edit-text', text: p, title: p }),
        U.el('button', { type: 'button', className: 'phrase-icon-btn', text: '↑', disabled: i === 0, dataset: { action: 'phrase-move', idx: i, dir: -1 } }),
        U.el('button', { type: 'button', className: 'phrase-icon-btn', text: '↓', disabled: i === list.length - 1, dataset: { action: 'phrase-move', idx: i, dir: 1 } }),
        U.el('button', { type: 'button', className: 'phrase-icon-btn danger', text: '×', dataset: { action: 'phrase-del', idx: i } }),
    )) : [U.el('div', 'hint', t('phrases_empty'))]));
}

function updatePhrases(next) { draft.quick_phrases = next; dirtyKeys.add('quick_phrases'); dirtyTracker.update('quick_phrases', next); renderPhrases(); }
function appendLog(text, tone) {
    const list = $('send-log-list');
    list.prepend(U.el('div', tone ? `log-row ${tone}` : 'log-row', U.el('span', null, text), U.el('span', 'hint mono', U.formatClockTime(Date.now()))));
    while (list.children.length > 30) list.removeChild(list.lastChild);
}
function updateTestModeUi() {
    document.querySelectorAll('[data-tmode]').forEach((b) => b.classList.toggle('active', b.dataset.tmode === testMode));
    $('console-sim-actions').classList.toggle('hidden', testMode !== 'simulate');
}

async function triggerSend(rawText, kind, stickerUrl) {
    const text = String(rawText || '').trim(), useSim = testMode === 'simulate' || kind !== 'chat' || Boolean(stickerUrl);
    try {
        await runWithAuthRetry(async () => {
            if (useSim) {
                const gl = Number(draft.sim_guard_level || 0), medal = String(draft.sim_medal_name || '').trim();
                const payload = { kind: kind || 'chat', content: stickerUrl ? '[打CALL!]' : text, uname: String(draft.sim_uname || '').trim() || '测试观众', face: TEST_AVATAR, medal_name: medal || undefined, medal_level: medal ? Math.max(1, Number(draft.sim_medal_level) || 1) : undefined, guard_level: gl >= 1 && gl <= 3 ? gl : 0, emoticon: stickerUrl || undefined, emots: text.includes('[比心]') ? { '[比心]': TEST_EMOT } : undefined };
                if (kind === 'superchat') { payload.price = 30000; if (!payload.content) payload.content = '这是一条本地模拟 SC 醒目留言！'; }
                else if (kind === 'gift') { payload.content = '小花花 x5'; payload.num = 5; payload.price = 500; }
                await Dambo.system.simulateEvent(payload); appendLog(`[SIM/${payload.kind}] ${payload.uname}: ${payload.content}`, 'ok');
            } else if (text) { await Dambo.system.sendDanmaku(text); appendLog(`[LIVE] ${text}`, 'ok'); }
        }, authModal);
    } catch (e) { appendLog(`ERR: ${e?.message || String(e)}`, 'danger'); showToast(e?.message || String(e), 'danger'); }
}

async function refreshPresets() {
    try {
        const d = await Dambo.preset.list();
        presets = Array.isArray(d?.presets) ? d.presets : [];
    } catch (_) { presets = []; }
    renderPresetSelect();
}

async function loadPreset(name) {
    editingPreset = String(name || 'default').trim().toLowerCase() || 'default';
    updateUrlPresetParam(editingPreset); renderPresetSelect();
    try {
        const map = (await Dambo.config.getEntryForPreset(editingPreset)) || {};
        draft = { ...DEFAULTS, quick_phrases: [] }; overridden = new Set(); dirtyKeys = new Set();
        for (const k of CONFIG_KEYS) {
            const e = map[k]; if (e?.value == null) continue;
            draft[k] = k === 'quick_phrases' ? (Array.isArray(e.value) ? e.value.map((v) => String(v || '').trim()).filter(Boolean) : [])
                : (k === 'show_quick_phrases' || k === 'clear_after_send') ? Boolean(e.value)
                : (k === 'compact_opacity' || k === 'sim_medal_level') ? Number(e.value) : String(e.value);
            if (e.overridden) overridden.add(k);
        }
        testMode = draft.default_mode === 'real' ? 'real' : 'simulate';
        dirtyTracker.setInitial(draft); updateTestModeUi(); formApi.sync(draft, activeOverrides()); renderPhrases();
    } catch (e) { showToast(t('toast_save_failed', { error: e?.message || String(e) }), 'danger'); }
}

async function saveConfig() {
    if (saving) return;
    const keys = [...activeOverrides()], payload = Object.fromEntries((keys.length && editingPreset !== 'default' ? keys : CONFIG_KEYS).map((k) => [k, draft[k]]));
    saving = true; $('btn-save-sync').disabled = true; $('ui-save-btn-text').textContent = t('btn_saving');
    try {
        if (await runWithAuthRetry(() => Dambo.config.setForPreset(editingPreset, payload).then(() => true), authModal)) {
            Object.keys(payload).forEach((k) => overridden.add(k)); dirtyKeys.clear(); dirtyTracker.setInitial(draft); formApi.sync(draft, activeOverrides()); renderPhrases();
            showToast(t('toast_saved', { preset: curPresetLabel() }), 'ok');
        }
    } catch (e) { showToast(t('toast_save_failed', { error: e?.message || String(e) }), 'danger'); }
    finally { saving = false; $('btn-save-sync').disabled = false; $('ui-save-btn-text').textContent = t('btn_save'); }
}

async function resetConfig() {
    if (!window.confirm(t('confirm_reset'))) return;
    try {
        if (await runWithAuthRetry(() => Dambo.config.resetForPreset(editingPreset).then(() => true), authModal)) {
            showToast(t('toast_reset_ok', { preset: curPresetLabel() }), 'ok'); await loadPreset(editingPreset);
        }
    } catch (e) { showToast(t('toast_save_failed', { error: e?.message || String(e) }), 'danger'); }
}

async function copyUrl() {
    const rel = Dambo.preset.appendToUrl('/danmu-sender/i', editingPreset);
    const url = new URL(rel, location.origin).href;
    try { await copyToClipboard(url); showToast(t('toast_copied', { url }), 'ok'); } catch { showToast(t('toast_copy_failed'), 'warn'); }
}

function refreshLiveStatus() {
    Dambo.system.status().then((st) => {
        const rs = st?.room_state;
        $('live-status-pill').textContent = rs?.connected ? t('status_connected', { room: rs.room_uname ? `${rs.room_uname} (${rs.room_id})` : `#${rs.room_id}` }) : t('status_disconnected');
    }).catch(() => { $('live-status-pill').textContent = t('status_disconnected'); });
}

delegateActions(document.body, {
    'copy-url': copyUrl, 'reset-scene': resetConfig, 'save-sync': saveConfig,
    'add-preset': () => runWithAuthRetry(async () => {
        const raw = window.prompt('输入新预设名称 (小写字母/数字/-/_)：', '');
        if (!raw) return;
        const name = raw.trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name) || name === 'default') return showToast('预设名不合法', 'danger');
        await Dambo.preset.create({ name, label: name });
        await refreshPresets(); await loadPreset(name);
    }, authModal).catch((e) => showToast(e?.message || String(e), 'danger')),
    'del-preset': () => runWithAuthRetry(async () => {
        if (editingPreset === 'default' || !window.confirm(`删除预设 "${editingPreset}"？`)) return;
        await Dambo.preset.remove(editingPreset);
        await refreshPresets(); await loadPreset('default');
    }, authModal).catch((e) => showToast(e?.message || String(e), 'danger')),
    'set-test-mode': (b) => { testMode = b.dataset.tmode === 'real' ? 'real' : 'simulate'; updateTestModeUi(); },
    'console-emot': () => { const i = $('console-input'); i.value = i.value ? `${i.value} [比心]` : '[比心]'; i.focus(); },
    'console-sticker': () => triggerSend('[打CALL!]', 'chat', TEST_STICKER), 'console-sc': () => triggerSend($('console-input').value, 'superchat', null),
    'console-gift': () => triggerSend('', 'gift', null), 'clear-log': () => $('send-log-list').replaceChildren(),
    'send-phrase': (b) => triggerSend(b.dataset.phrase || '', 'chat', null),
    'apply-pack': (b) => { const p = PHRASE_PACKS[b.dataset.pack]; if (p) updatePhrases([...p]); },
    'phrase-move': (b) => { const i = Number(b.dataset.idx), d = Number(b.dataset.dir), l = [...(draft.quick_phrases || [])]; if (i + d >= 0 && i + d < l.length) { [l[i], l[i + d]] = [l[i + d], l[i]]; updatePhrases(l); } },
    'phrase-del': (b) => updatePhrases((draft.quick_phrases || []).filter((_, i) => i !== Number(b.dataset.idx))),
});
$('preset-select').addEventListener('change', (ev) => { const next = ev.target.value || 'default'; if (next !== editingPreset) { if (dirtyTracker.isDirty() && !window.confirm(t('confirm_unsaved'))) return renderPresetSelect(); loadPreset(next); } });
$('console-send-form').addEventListener('submit', (ev) => { ev.preventDefault(); const v = $('console-input').value.trim(); if (v) { triggerSend(v, 'chat', null); $('console-input').value = ''; } });
$('add-phrase-form').addEventListener('submit', (ev) => { ev.preventDefault(); const v = $('inp-new-phrase').value.trim(), l = [...(draft.quick_phrases || [])]; if (v && l.length < 30) { l.push(v); $('inp-new-phrase').value = ''; updatePhrases(l); } });
window.addEventListener('keydown', (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveConfig(); } else if (ev.key === 'Escape') authModal.close(false); });

i18n.applyLocale(); document.documentElement.lang = i18n.getLocale(); document.title = t('page_title'); mountFields(); refreshLiveStatus();
refreshPresets().then(() => loadPreset(editingPreset));
