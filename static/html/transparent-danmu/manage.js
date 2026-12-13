import {
    sceneUrlKey, formatSceneName, formatSceneLabelWithKey, findSceneByRef, updateUrlSceneParam, renderSceneOptions,
    createToast, copyToClipboard, createI18n, createDirtyTracker, createAuthModalController, delegateActions,
    runWithAuthRetry, renderSchemaFields, SCENE_PRESET_LABELS,
} from '/sdk/shared/manage-kit.js';
import { DEFAULTS, CONFIG_KEYS, FIELD_SPECS, normalizeField, applyVisualStyles, buildUserIdentity, buildPinCard, buildChatItem, buildSuperChatItem, buildGuardItem, buildGiftCard } from './shared.js';

const I18N = [
    ['page_title', '透明弹幕 · 参数配置与实时预览', 'Transparent Danmaku · Settings & Preview', '透過弾幕 · 設定とプレビュー'],
    ['brand_title', '透明弹幕', 'Transparent Danmaku', '透過弾幕'], ['scene_label', '直播场景', 'Live Scene', '配信シーン'],
    ['btn_copy_locked', '复制本场景浏览器源', 'Copy Scene URL', 'シーンURLをコピー'], ['btn_copy_follow', '复制随动浏览器源', 'Copy Follow URL', '連動URLをコピー'],
    ['btn_reset', '恢复默认', 'Reset', 'デフォルトに戻す'], ['btn_save', '保存并同步', 'Save & Sync', '保存して同期'], ['btn_saving', '保存中…', 'Saving…', '保存中…'],
    ['preview_title', '实时预览', 'Live Preview', 'リアルタイムプレビュー'], ['btn_clear_preview', '清空预览', 'Clear', 'クリア'],
    ['bg_checker', '棋盘格', 'Checker', '市松模様'], ['bg_dark', '深色', 'Dark', 'ダーク'], ['bg_light', '浅色', 'Light', 'ライト'],
    ['test_placeholder', '输入测试弹幕内容（留空发送随机样例）…', 'Type test chat (empty for sample)…', 'テスト弾幕を入力（空欄でサンプル）…'],
    ['btn_test_chat', '测试弹幕', 'Test Chat', '弾幕テスト'], ['btn_test_sc', '测试 SC', 'Test SC', 'SCテスト'], ['btn_test_guard', '测试上舰', 'Test Guard', '艦長テスト'], ['btn_test_enter', '测试进房', 'Test Enter', '入室テスト'],
    ['sec_typo', '字体与字重', 'Font Family & Weight', 'フォント・太さ'], ['lbl_font_family', '字体', 'Font Family', 'フォント'],
    ['font_system', '系统默认', 'System Default', 'システム標準'], ['font_sans', '无衬线黑体', 'Sans-Serif', 'ゴシック体'], ['font_rounded', '圆体', 'Rounded', '丸ゴシック'],
    ['font_serif', '宋体 / 衬线', 'Serif', '明朝体'], ['font_mono', '等宽字体', 'Monospace', '等幅フォント'], ['font_custom', '自定义字体', 'Custom Font', 'カスタムフォント'],
    ['lbl_custom_font', '自定义字体名称', 'Custom Font Name', 'カスタムフォント名'], ['ph_custom_font', '如 LXGW WenKai, HarmonyOS Sans SC', 'e.g. LXGW WenKai, Inter', '例: Yu Gothic, Noto Sans JP'],
    ['lbl_font_weight', '字体粗细', 'Font Weight', '文字の太さ'], ['weight_normal', '常规', 'Normal', '標準'], ['weight_bold', '加粗', 'Bold', '太字'],
    ['sec_colors', '颜色与描边投影', 'Colors & Outline / Shadow', '文字色・縁取り/影'], ['lbl_name_color_mode', '用户名颜色模式', 'Username Color Mode', 'ユーザー名色モード'],
    ['name_identity', '跟随身份色', 'Follow Identity', 'ステータス連動'], ['name_custom', '自定义颜色', 'Custom Color', 'カスタム色'],
    ['lbl_text_color', '正文颜色', 'Body Color', '本文色'], ['lbl_name_color', '用户名色', 'Name Color', 'ユーザー名色'], ['lbl_stroke_color', '描边投影色', 'Stroke / Shadow', '縁取り/影色'],
    ['lbl_stroke_strength', '描边 / 投影强度', 'Stroke / Shadow Strength', '縁取り / 影の強さ'], ['sec_scale', '缩放与布局', 'Scale & Layout', '拡大縮小・余白'],
    ['lbl_font_scale', '字体缩放', 'Font Scale', '文字スケール'], ['lbl_spacing_scale', '间距缩放', 'Spacing Scale', '間隔スケール'], ['lbl_bg_opacity', '背景不透明度', 'Background Opacity', '背景の不透明度'],
    ['sec_events', '显示元素与上限', 'Display & Limits', '表示要素・上限'], ['lbl_max_items', '最大保留弹幕条数', 'Max Retained Items', '最大保持件数'],
    ['lbl_max_pin_cards', '顶部置顶 SC/上舰卡片数', 'Max Pinned Cards', '上部ピン留め数'], ['lbl_enter_ttl_ms', '进房提示停留时长 (ms)', 'Enter Dock TTL (ms)', '入室表示時間 (ms)'],
    ['lbl_show_avatar', '显示观众头像', 'Show Avatar', 'アバターを表示'], ['lbl_show_medal', '显示粉丝牌', 'Show Fan Medal', 'ファンバッジを表示'],
    ['lbl_show_enter', '显示底部进房停靠栏', 'Show Enter Dock', '下部入室ドックを表示'], ['lbl_show_like', '显示观众点赞提醒', 'Show Like Events', 'いいね通知を表示'],
    ['override_badge', '已覆写', 'Custom', '個別設定'], ['scene_empty', '暂无直播场景（编辑全局默认）', 'No Live Scenes (Defaults)', '配信シーンなし（既定）'],
    ['auth_title', '管理员解锁', 'Admin Unlock', '管理者ロック解除'], ['auth_desc', '当前处于 Strict 安全模式，请输入管理令牌以保存配置。', 'Strict mode requires admin token.', 'Strict モードでは管理トークンが必要です。'],
    ['auth_placeholder', '输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'], ['auth_cancel', '取消', 'Cancel', 'キャンセル'], ['auth_submit', '解锁并重试', 'Unlock & Retry', '解除して再試行'],
    ['toast_saved', '已保存并同步到「{{scene}}」', 'Saved & synced to "{{scene}}"', '「{{scene}}」に保存・同期しました'], ['toast_save_failed', '保存失败：{{error}}', 'Save failed: {{error}}', '保存失敗：{{error}}'],
    ['toast_reset_ok', '已恢复「{{scene}}」为默认继承配置', 'Reset "{{scene}}" to defaults', '「{{scene}}」をデフォルトに戻しました'],
    ['toast_copied', '已复制展示链接：{{url}}', 'Copied URL: {{url}}', 'URLをコピーしました：{{url}}'], ['toast_copy_failed', '复制失败，请检查剪贴板权限', 'Clipboard copy failed', 'コピーに失敗しました'],
    ['confirm_unsaved', '当前场景有未保存修改，确定切换场景吗？', 'Discard unsaved changes and switch scene?', '未保存の変更を破棄して切り替えますか？'],
    ['confirm_reset', '确定清除当前场景覆写并恢复默认继承值吗？', 'Reset all overrides back to defaults?', '個別設定をクリアして既定値に戻しますか？'],
].reduce((d, [k, z, e, j]) => (d['zh-CN'][k] = z, d.en[k] = e, d.ja[k] = j, d), { 'zh-CN': {}, en: {}, ja: {} });

const svg = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const mkAv = (c) => svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${c}"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>`);
const AVS = [mkAv('#38bdf8'), mkAv('#f472b6'), mkAv('#34d399')];
const EMOT = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>');
const SAMPLES = [
    { kind: 'chat', uname: '星河总督', face: AVS[0], medal_name: '星光团', medal_level: 38, guard_level: 1, content: '总督报到！今天的新配色字体好清晰 [比心]', emots: { '[比心]': EMOT } },
    { kind: 'chat', uname: 'Mikan_2048', face: AVS[1], medal_name: '星光团', medal_level: 31, guard_level: 2, content: '提督打卡，字体缩放和间距缩放调起来太顺手了！' },
    { kind: 'chat', uname: '星见小夜', face: AVS[0], medal_name: '星光团', medal_level: 24, guard_level: 3, content: '舰长晚上好呀，右侧锚点对齐超舒服~' },
    { kind: 'chat', uname: '摸鱼路人甲', face: AVS[2], medal_name: '', medal_level: 0, guard_level: 0, content: '前排打卡，无本房舰长留空后排版完全一致！' },
];

const $ = (id) => document.getElementById(id);
if (Dambo.utils.getQueryParam('embed') === '1') document.body.classList.add('is-embedded');
const showToast = createToast($('toast')), dirtyTracker = createDirtyTracker();
dirtyTracker.onChange((d) => $('save-dirty-dot')?.classList.toggle('active', d));
const authModal = createAuthModalController({ modalEl: $('auth-modal'), inputEl: $('auth-token-input'), submitBtn: $('btn-auth-submit'), cancelBtn: $('btn-auth-cancel'), errorEl: $('auth-error-text'), onUnlock: (tok) => Dambo.plugin.unlockManage(tok) });

let liveScenes = [], editingSceneId = 0, draft = { ...DEFAULTS }, overridden = new Set(), dirtyKeys = new Set(), saving = false, sampleIdx = 0, formApi = null, previewEnter = null;
const previewItems = [], previewPinned = [];
const activeOverrides = () => new Set([...overridden, ...dirtyKeys]);

const i18n = createI18n({
    dict: I18N, storageKey: 'dambo_admin_locale', selectEl: $('locale-select'),
    onChange: () => { document.documentElement.lang = i18n.getLocale(); document.title = t('page_title'); $('ui-save-btn-text').textContent = t(saving ? 'btn_saving' : 'btn_save'); renderSceneSelect(); mountFields(); },
});
const t = i18n.t;

function syncConditionalUi() {
    formApi?.controls.get('custom_font')?.node.closest('.field')?.classList.toggle('hidden', draft.font_family !== 'custom');
    formApi?.controls.get('name_color')?.node.closest('.field')?.classList.toggle('is-dimmed', draft.name_color_mode !== 'custom');
    applyVisualStyles($('preview-layout')?.style, $('preview-layout'), $('preview-enter-dock'), draft);
}

function mountFields() {
    const fields = [
        { key: 'font_family', group: 'sec_typo', label: 'lbl_font_family', options: ['system', 'sans', 'rounded', 'serif', 'mono', 'custom'].map((v) => ({ value: v, label: t(`font_${v}`) })) },
        { key: 'custom_font', group: 'sec_typo', label: 'lbl_custom_font', type: 'string', placeholder: t('ph_custom_font') },
        { key: 'font_weight', group: 'sec_typo', label: 'lbl_font_weight', options: [{ value: 'normal', label: t('weight_normal') }, { value: 'bold', label: t('weight_bold') }] },
        { key: 'name_color_mode', group: 'sec_colors', label: 'lbl_name_color_mode', options: [{ value: 'identity', label: t('name_identity') }, { value: 'custom', label: t('name_custom') }] },
        ...['text_color', 'name_color', 'stroke_color'].map((k) => ({ key: k, group: 'sec_colors', label: `lbl_${k}`, type: 'color' })),
        { ...FIELD_SPECS.stroke_strength, key: 'stroke_strength', group: 'sec_colors', label: 'lbl_stroke_strength', type: 'range' },
        ...['font_scale', 'spacing_scale', 'bg_opacity'].map((k) => ({ ...FIELD_SPECS[k], key: k, group: 'sec_scale', label: `lbl_${k}`, type: 'range' })),
        ...['max_items', 'max_pin_cards', 'enter_ttl_ms'].map((k) => ({ ...FIELD_SPECS[k], key: k, group: 'sec_events', label: `lbl_${k}`, type: 'range' })),
        ...['show_avatar', 'show_medal', 'show_enter', 'show_like'].map((k) => ({ key: k, group: 'sec_events', label: `lbl_${k}`, type: 'bool' })),
    ];
    formApi = renderSchemaFields($('controls-root'), fields, draft, {
        overrides: activeOverrides(), translate: t,
        onFieldChange: (k, raw) => { draft[k] = normalizeField(k, raw); dirtyKeys.add(k); dirtyTracker.update(k, draft[k]); formApi.sync({}, activeOverrides()); syncConditionalUi(); if (FIELD_SPECS[k]?.rerender) renderPreview(); },
    });
    syncConditionalUi();
}

function formatSceneLabel(sc) {
    if (!sc) return t('scene_empty');
    const presets = SCENE_PRESET_LABELS[i18n.getLocale()] || SCENE_PRESET_LABELS['zh-CN'];
    if (sc.preset_key && presets[sc.preset_key]) { const key = sceneUrlKey(sc), name = presets[sc.preset_key]; return key && key.toLowerCase() !== name.toLowerCase() ? `${name} (${key})` : name; }
    return formatSceneLabelWithKey(sc, formatSceneName(sc));
}

function renderSceneSelect() {
    const sel = $('scene-select'), copyLocked = $('btn-copy-locked-url'), pill = $('preview-scene-pill');
    if (!liveScenes.length) { sel.replaceChildren(Dambo.utils.el('option', { value: '0', text: t('scene_empty') })); sel.disabled = copyLocked.disabled = true; pill.textContent = t('scene_empty'); return; }
    sel.disabled = copyLocked.disabled = false;
    const m = findSceneByRef(liveScenes, editingSceneId);
    renderSceneOptions(sel, liveScenes, m ? sceneUrlKey(m) : editingSceneId, { formatLabel: formatSceneLabel });
    pill.textContent = m ? formatSceneLabel(m) : t('scene_empty');
}

function renderPreview() {
    const pinBar = $('preview-sc-pin-bar'), box = $('preview-danmaku-container'), dock = $('preview-enter-dock'), pins = previewPinned.slice(0, draft.max_pin_cards);
    pinBar.classList.toggle('hidden', !draft.max_pin_cards || !pins.length);
    pinBar.replaceChildren(...pins.map((it) => buildPinCard(it, draft, { transform: 'scaleX(0.68)' }).card));
    while (previewItems.length > draft.max_items) previewItems.shift();
    box.replaceChildren(...previewItems.map((it) => it.kind === 'superchat' ? buildSuperChatItem(it, draft) : it.kind === 'guard' ? buildGuardItem(it, draft) : it.kind === 'gift' ? buildGiftCard(it, draft, it.gift_name || '小花花', 'gold', it.num || 1, it.price || 0).el : buildChatItem(it, draft)));
    box.scrollTop = box.scrollHeight;
    dock.replaceChildren(...(draft.show_enter && previewEnter ? [Dambo.utils.el('div', 'item-enter', buildUserIdentity(previewEnter, draft, { showAvatar: true }), Dambo.utils.el('span', 'event-action', Dambo.utils.formatInteract(previewEnter).summaryText))] : []));
}

async function loadScene(sid) {
    editingSceneId = Number(sid || 0);
    const m = findSceneByRef(liveScenes, editingSceneId);
    updateUrlSceneParam(m ? sceneUrlKey(m) : editingSceneId > 0 ? String(editingSceneId) : ''); renderSceneSelect();
    try {
        const map = (await Dambo.config.getEntryForScene(editingSceneId)) || {};
        draft = { ...DEFAULTS }; overridden = new Set(); dirtyKeys = new Set();
        for (const k of CONFIG_KEYS) if (map[k]?.value != null) { draft[k] = normalizeField(k, map[k].value); if (map[k].is_overridden) overridden.add(k); }
        dirtyTracker.setInitial(draft); formApi.sync(draft, activeOverrides()); syncConditionalUi(); renderPreview();
    } catch (e) { showToast(t('toast_save_failed', { error: e?.message || String(e) }), 'danger'); }
}

async function saveConfig() {
    if (saving) return;
    const keys = [...activeOverrides()], payload = Object.fromEntries((keys.length && editingSceneId > 0 ? keys : CONFIG_KEYS).map((k) => [k, draft[k]]));
    saving = true; $('btn-save-sync').disabled = true; $('ui-save-btn-text').textContent = t('btn_saving');
    try {
        if (await runWithAuthRetry(() => Dambo.config.setForScene(editingSceneId, payload).then(() => true), authModal)) {
            Object.keys(payload).forEach((k) => overridden.add(k)); dirtyKeys.clear(); dirtyTracker.setInitial(draft); formApi.sync(draft, activeOverrides());
            showToast(t('toast_saved', { scene: formatSceneLabel(findSceneByRef(liveScenes, editingSceneId)) }), 'ok');
        }
    } catch (e) { showToast(t('toast_save_failed', { error: e?.message || String(e) }), 'danger'); }
    finally { saving = false; $('btn-save-sync').disabled = false; $('ui-save-btn-text').textContent = t('btn_save'); }
}

async function resetConfig() {
    if (!window.confirm(t('confirm_reset'))) return;
    try {
        const m = findSceneByRef(liveScenes, editingSceneId);
        if (editingSceneId > 0) updateUrlSceneParam((m && sceneUrlKey(m)) || String(editingSceneId));
        if (await runWithAuthRetry(() => Dambo.config.reset().then(() => true), authModal)) { showToast(t('toast_reset_ok', { scene: formatSceneLabel(m) }), 'ok'); await loadScene(editingSceneId); }
    } catch (e) { showToast(t('toast_save_failed', { error: e?.message || String(e) }), 'danger'); }
}

async function copyUrl(locked) {
    const m = findSceneByRef(liveScenes, editingSceneId), rel = locked && editingSceneId > 0 ? Dambo.scene.appendToUrl('/transparent-danmu/', m ? sceneUrlKey(m) : editingSceneId) : '/transparent-danmu/';
    const url = new URL(rel, location.origin).href;
    try { await copyToClipboard(url); showToast(t('toast_copied', { url }), 'ok'); } catch { showToast(t('toast_copy_failed'), 'warn'); }
}

delegateActions(document.body, {
    'copy-locked': () => copyUrl(true), 'copy-follow': () => copyUrl(false), 'reset-scene': resetConfig, 'save-sync': saveConfig,
    'clear-preview': () => { previewItems.length = 0; previewPinned.length = 0; previewEnter = null; renderPreview(); },
    'set-bg': (btn) => { $('preview-frame').className = `preview-frame bg-${btn.dataset.pbg || 'checker'}`; document.querySelectorAll('[data-pbg]').forEach((b) => b.classList.toggle('active', b === btn)); },
    'test-sc': () => { const sc = { kind: 'superchat', uname: '热心老板', face: AVS[sampleIdx++ % AVS.length], medal_name: '星光团', medal_level: 30, guard_level: 1, price: 50000, content: '测试 SC 醒目留言：字体和描边清晰度检查！' }; previewPinned.unshift(sc); previewItems.push(sc); renderPreview(); },
    'test-guard': () => { const g = { kind: 'guard', uname: '星辰守护者', face: AVS[sampleIdx++ % AVS.length], medal_name: '星光团', medal_level: 26, guard_level: 3, price: 198000, content: '开通了舰长' }; previewPinned.unshift(g); previewItems.push(g); renderPreview(); },
    'test-enter': () => { previewEnter = { kind: 'enter', uname: '围观路人_' + ((sampleIdx % 90) + 10), face: AVS[sampleIdx++ % AVS.length], medal_name: '星光团', medal_level: 14, content: '进入了直播间' }; renderPreview(); },
});
$('scene-select').addEventListener('change', (ev) => { const m = findSceneByRef(liveScenes, ev.target.value), id = m ? Number(m.id) : 0; if (id !== editingSceneId) { if (dirtyTracker.isDirty() && !window.confirm(t('confirm_unsaved'))) return renderSceneSelect(); loadScene(id); } });
$('test-danmu-form').addEventListener('submit', (ev) => { ev.preventDefault(); const txt = $('test-danmu-input').value.trim(), it = { ...SAMPLES[sampleIdx++ % SAMPLES.length] }; if (txt) { it.content = txt; delete it.emots; $('test-danmu-input').value = ''; } previewItems.push(it); renderPreview(); });
window.addEventListener('keydown', (ev) => { if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveConfig(); } else if (ev.key === 'Escape') authModal.close(false); });

i18n.applyLocale(); document.documentElement.lang = i18n.getLocale(); document.title = t('page_title'); mountFields();
previewPinned.push({ kind: 'superchat', uname: '夜航老板', face: AVS[0], medal_name: '星光团', medal_level: 28, guard_level: 1, price: 30000, content: '加油直播！新样式看着特别舒服！' });
previewItems.push(...SAMPLES.map((m) => ({ ...m })), { kind: 'gift', uname: '星见小夜', face: AVS[1], medal_name: '星光团', medal_level: 24, gift_name: '小花花', num: 6, price: 600 }, { kind: 'guard', uname: '月光舰长', face: AVS[2], medal_name: '星光团', medal_level: 21, guard_level: 3, price: 198000, content: '开通了舰长' });
previewEnter = { kind: 'enter', uname: '新来的小伙伴', face: AVS[0], medal_name: '星光团', medal_level: 12, content: '进入了直播间' }; renderPreview();
Dambo.scene.list().then((d) => { liveScenes = (Array.isArray(d?.scenes) ? d.scenes : []).filter((s) => s && Number(s.id) > 0); const sc = findSceneByRef(liveScenes, Dambo.utils.getQueryParam('scene', '')) || findSceneByRef(liveScenes, Number(d?.active_scene || 0)) || liveScenes[0] || null; return loadScene(sc ? sc.id : 0); }).catch(() => loadScene(0));
