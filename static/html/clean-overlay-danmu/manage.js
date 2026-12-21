import {
    formatPresetLabel, updateUrlPresetParam, renderPresetOptions,
    createToast, copyToClipboard, createI18n, createDirtyTracker, createAuthModalController, delegateActions,
    runWithAuthRetry, renderSchemaFields,
} from '/sdk/shared/manage-kit.js';
import { DEFAULTS, CONFIG_KEYS, FIELD_SPECS, normalizeField, applyStyleVars, buildDanmuElement } from './shared.js';

const I18N = [
    ['page_title', '无框浮层弹幕 · 参数配置与实时预览', 'Clean Overlay Danmaku · Settings & Preview', 'フレームレス弾幕 · 設定とプレビュー'],
    ['brand_title', '无框浮层弹幕', 'Clean Overlay Danmaku', 'フレームレス弾幕'], ['preset_label', '配置预设', 'Preset', 'プリセット'],
    ['btn_copy_url', '复制展示链接', 'Copy Display URL', '表示URLをコピー'],
    ['btn_reset', '恢复默认', 'Reset', 'デフォルトに戻す'], ['btn_save', '保存并同步', 'Save & Sync', '保存して同期'], ['btn_saving', '保存中…', 'Saving…', '保存中…'],
    ['preview_title', '实时预览', 'Live Preview', 'リアルタイムプレビュー'], ['btn_clear_preview', '清空预览', 'Clear', 'クリア'],
    ['bg_checker', '棋盘格', 'Checker', '市松模様'], ['bg_dark', '深色', 'Dark', 'ダーク'], ['bg_light', '浅色', 'Light', 'ライト'],
    ['test_placeholder', '输入测试弹幕内容（留空发送随机样例）…', 'Type test danmaku (empty for sample)…', 'テスト弾幕を入力（空欄でサンプル）…'],
    ['btn_send_text', '发送测试弹幕', 'Send Test Text', 'テスト弾幕送信'], ['btn_send_sticker', '发送测试大图表情', 'Send Sticker', '大型スタンプ送信'],
    ['sec_layout', '排版与对齐', 'Alignment & Layout', '配置・レイアウト'], ['lbl_align', '对齐方向', 'Alignment', '揃え方向'],
    ['align_right', '右对齐（默认）', 'Right (Default)', '右揃え（既定）'], ['align_left', '左对齐', 'Left', '左揃え'],
    ['lbl_item_gap', '条目间距 (px)', 'Item Gap (px)', 'アイテム間隔 (px)'], ['lbl_line_height', '正文行高', 'Line Height', '行間'],
    ['lbl_max_items', '最大同屏条数', 'Max Items', '最大表示件数'], ['lbl_fade_height', '顶部渐隐高度 (px)', 'Top Fade (px)', '上部フェード (px)'],
    ['sec_typo', '字体与描边', 'Typography & Stroke', '文字・縁取り'], ['lbl_font_size', '弹幕正文字号 (px)', 'Body Size (px)', '本文サイズ (px)'],
    ['lbl_meta_font_size', '身份栏字号 (px)', 'Identity Size (px)', 'ユーザー情報サイズ (px)'], ['lbl_stroke_width', '描边粗细 (px)', 'Stroke Width (px)', '縁取り太さ (px)'],
    ['lbl_sticker_size', '大图表情尺寸 (px)', 'Sticker Size (px)', 'スタンプサイズ (px)'], ['lbl_text_color', '正文颜色', 'Body Color', '本文色'],
    ['lbl_meta_color', '用户名色', 'Name Color', 'ユーザー名色'], ['lbl_stroke_color', '描边颜色', 'Stroke Color', '縁取り色'],
    ['sec_identity', '身份元素显隐', 'Identity Visibility', 'ユーザー情報の表示'], ['lbl_show_avatar', '显示用户头像', 'Show Avatar', 'アバターを表示'],
    ['lbl_show_medal', '显示粉丝勋章', 'Show Fan Medal', 'ファンバッジを表示'], ['lbl_show_guard', '显示舰长等级图标', 'Show Guard Badge', '艦長アイコンを表示'],
    ['override_badge', '已覆写', 'Custom', '個別設定'], ['preset_default', '默认 (default)', 'Default', 'デフォルト (default)'],
    ['auth_title', '管理员解锁', 'Admin Unlock', '管理者ロック解除'], ['auth_desc', '当前处于 Strict 安全模式，请输入管理令牌以保存配置。', 'Strict mode requires admin token to save.', 'Strict モードでは管理トークンが必要です。'],
    ['auth_placeholder', '输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'], ['auth_cancel', '取消', 'Cancel', 'キャンセル'], ['auth_submit', '解锁并重试', 'Unlock & Retry', '解除して再試行'],
    ['toast_saved', '已保存并同步到「{{preset}}」', 'Saved & synced to "{{preset}}"', '「{{preset}}」に保存・同期しました'], ['toast_save_failed', '保存失败：{{error}}', 'Save failed: {{error}}', '保存失敗：{{error}}'],
    ['toast_reset_ok', '已恢复「{{preset}}」为默认配置', 'Reset "{{preset}}" to defaults', '「{{preset}}」をデフォルトに戻しました'], ['toast_copied', '已复制展示链接：{{url}}', 'Copied URL: {{url}}', 'URLをコピーしました：{{url}}'],
    ['toast_copy_failed', '复制失败，请检查剪贴板权限', 'Clipboard copy failed', 'コピーに失敗しました'],
    ['confirm_unsaved', '当前预设存在未保存修改，确定切换吗？', 'Discard unsaved changes and switch preset?', '未保存の変更を破棄して切り替えますか？'],
    ['confirm_reset', '确定清除当前预设覆写并恢复默认继承值吗？', 'Reset all overrides back to defaults?', '個別設定をクリアして既定値に戻しますか？'],
].reduce((d, [k, z, e, j]) => (d['zh-CN'][k] = z, d.en[k] = e, d.ja[k] = j, d), { 'zh-CN': {}, en: {}, ja: {} });

const svg = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const mkAv = (c1, c2) => svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>`);
const AVS = [mkAv('#38bdf8', '#6366f1'), mkAv('#f472b6', '#fb7185'), mkAv('#34d399', '#0ea5e9')];
const EMOT = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>');
const STICKERS = [
    svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#fff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>'),
    svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#f472b6" stroke="#0f172a" stroke-width="5"/><path d="M70 90 C38 66 28 46 44 33 C55 24 66 32 70 42 C74 32 85 24 96 33 C112 46 102 66 70 90 Z" fill="#fef08a" stroke="#0f172a" stroke-width="4"/></svg>'),
];
const SAMPLES = [
    { kind: 'chat', uname: '星见小夜', face: AVS[0], medal_name: '星光团', medal_level: 24, guard_level: 3, content: '晚上好呀！今天的新立绘和背景超搭的 [比心]', emots: { '[比心]': EMOT } },
    { kind: 'chat', uname: 'Mikan_2048', face: AVS[1], medal_name: '星光团', medal_level: 31, guard_level: 2, content: '无框描边字在浅色画面上也很清楚！！888888 ✨' },
    { kind: 'chat', uname: '夜航舰长', face: AVS[2], medal_name: '夜航', medal_level: 16, guard_level: 1, content: '测试长文本折行与特殊符号：A+B=C / 100% <OK> #Dambo [比心]', emots: { '[比心]': EMOT } },
    { kind: 'chat', uname: '摸鱼路人甲', face: AVS[0], medal_name: '', medal_level: 0, guard_level: 0, content: '前排打卡，今天打算玩什么游戏？' },
];

const $ = (id) => document.getElementById(id);
if (Dambo.utils.getQueryParam('embed') === '1') document.body.classList.add('is-embedded');
const showToast = createToast($('toast')), dirtyTracker = createDirtyTracker();
dirtyTracker.onChange((d) => $('save-dirty-dot')?.classList.toggle('active', d));
const authModal = createAuthModalController({
    modalEl: $('auth-modal'), inputEl: $('auth-token-input'), submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'), errorEl: $('auth-error-text'), onUnlock: (tok) => Dambo.plugin.unlockManage(tok),
});

let presets = [], editingPreset = Dambo.preset?.name || 'default', draft = { ...DEFAULTS }, overridden = new Set(), dirtyKeys = new Set();
let saving = false, sampleIdx = 0, stickerIdx = 0, formApi = null;
const previewItems = [];

const i18n = createI18n({
    dict: I18N, storageKey: 'dambo_admin_locale', selectEl: $('locale-select'),
    onChange: () => { document.documentElement.lang = i18n.getLocale(); document.title = t('page_title'); $('ui-save-btn-text').textContent = t(saving ? 'btn_saving' : 'btn_save'); renderPresetSelect(); mountFields(); },
});
const t = i18n.t;
const activeOverrides = () => new Set([...overridden, ...dirtyKeys]);

function mountFields() {
    const fields = [
        { key: 'align', group: 'sec_layout', label: 'lbl_align', options: [{ value: 'right', label: t('align_right') }, { value: 'left', label: t('align_left') }] },
        ...['item_gap', 'line_height', 'max_items', 'fade_height'].map((k) => ({ ...FIELD_SPECS[k], key: k, group: 'sec_layout', label: `lbl_${k}`, type: 'range' })),
        ...['font_size', 'meta_font_size', 'stroke_width', 'sticker_size'].map((k) => ({ ...FIELD_SPECS[k], key: k, group: 'sec_typo', label: `lbl_${k}`, type: 'range' })),
        ...['text_color', 'meta_color', 'stroke_color'].map((k) => ({ key: k, group: 'sec_typo', label: `lbl_${k}`, type: 'color' })),
        ...['show_avatar', 'show_medal', 'show_guard'].map((k) => ({ key: k, group: 'sec_identity', label: `lbl_${k}`, type: 'bool' })),
    ];
    formApi = renderSchemaFields($('controls-root'), fields, draft, {
        overrides: activeOverrides(), translate: t,
        onFieldChange: (k, raw) => {
            draft[k] = normalizeField(k, raw); dirtyKeys.add(k); dirtyTracker.update(k, draft[k]);
            formApi.sync({}, activeOverrides()); applyStyleVars($('preview-viewport'), $('preview-viewport'), draft);
            if (FIELD_SPECS[k]?.rerender) renderPreview();
        },
    });
    applyStyleVars($('preview-viewport'), $('preview-viewport'), draft);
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

function renderPreview() {
    const list = $('preview-list');
    while (previewItems.length > draft.max_items) previewItems.shift();
    const frag = document.createDocumentFragment();
    for (const it of previewItems) frag.appendChild(buildDanmuElement(it, draft));
    list.replaceChildren(frag); list.scrollTop = list.scrollHeight;
}

async function refreshPresets() {
    try {
        const r = await Dambo.preset.list();
        presets = Array.isArray(r?.presets) ? r.presets : [];
    } catch (_) { presets = []; }
    renderPresetSelect();
}

async function loadPreset(name) {
    editingPreset = String(name || 'default').trim().toLowerCase() || 'default';
    updateUrlPresetParam(editingPreset);
    renderPresetSelect();
    try {
        const map = (await Dambo.config.getEntryForPreset(editingPreset)) || {};
        draft = { ...DEFAULTS }; overridden = new Set(); dirtyKeys = new Set();
        for (const k of CONFIG_KEYS) if (map[k]?.value != null) { draft[k] = normalizeField(k, map[k].value); if (map[k].overridden) overridden.add(k); }
        dirtyTracker.setInitial(draft); formApi.sync(draft, activeOverrides());
        applyStyleVars($('preview-viewport'), $('preview-viewport'), draft); renderPreview();
    } catch (e) { showToast(e?.message || String(e), 'danger'); }
}

async function saveConfig() {
    if (saving) return;
    const keys = [...activeOverrides()], payload = Object.fromEntries((keys.length && editingPreset !== 'default' ? keys : CONFIG_KEYS).map((k) => [k, draft[k]]));
    saving = true; $('btn-save-sync').disabled = true; $('ui-save-btn-text').textContent = t('btn_saving');
    try {
        if (await runWithAuthRetry(() => Dambo.config.setForPreset(editingPreset, payload).then(() => true), authModal)) {
            Object.keys(payload).forEach((k) => overridden.add(k)); dirtyKeys.clear(); dirtyTracker.setInitial(draft); formApi.sync(draft, activeOverrides());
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
    const url = Dambo.preset.appendToUrl(`${location.origin}/clean-overlay-danmu/`, editingPreset);
    try { await copyToClipboard(url); showToast(t('toast_copied', { url }), 'ok'); } catch { showToast(t('toast_copy_failed'), 'danger'); }
}

delegateActions(document.body, {
    'copy-url': copyUrl,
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
    'reset-scene': resetConfig, 'save-sync': saveConfig, 'clear-preview': () => { previewItems.length = 0; renderPreview(); },
    'set-bg': (btn) => { $('preview-frame').className = `preview-frame bg-${btn.dataset.pbg || 'checker'}`; document.querySelectorAll('[data-pbg]').forEach((b) => b.classList.toggle('active', b === btn)); },
    'send-sticker': () => { const i = stickerIdx++; previewItems.push({ kind: 'chat', uname: i % 2 ? 'Mikan_2048' : '星见小夜', face: AVS[i % AVS.length], medal_name: '星光团', medal_level: 24 + ((i + 1) % 10), guard_level: ((i + 1) % 3) + 1, content: '[表情包]', emoticon: STICKERS[i % STICKERS.length] }); renderPreview(); },
});
$('preset-select').addEventListener('change', (ev) => {
    const next = ev.target.value || 'default';
    if (next === editingPreset) return;
    if (dirtyTracker.isDirty() && !window.confirm(t('confirm_unsaved'))) return renderPresetSelect();
    loadPreset(next);
});
$('test-danmu-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const txt = $('test-danmu-input').value.trim(), it = { ...SAMPLES[sampleIdx++ % SAMPLES.length] };
    if (txt) { it.content = txt; it.emots = txt.includes('[比心]') ? { '[比心]': EMOT } : undefined; $('test-danmu-input').value = ''; }
    previewItems.push(it); renderPreview();
});
window.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveConfig(); }
    else if (ev.key === 'Escape') authModal.close(false);
});

i18n.applyLocale(); document.documentElement.lang = i18n.getLocale(); document.title = t('page_title');
mountFields();
previewItems.push(...SAMPLES.map((m) => ({ ...m })), { kind: 'chat', uname: '星见小夜', face: AVS[1], medal_name: '星光团', medal_level: 24, guard_level: 3, content: '[打CALL!]', emoticon: STICKERS[0] });
renderPreview();
refreshPresets().then(() => loadPreset(editingPreset));
