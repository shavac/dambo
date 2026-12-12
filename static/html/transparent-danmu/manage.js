import {
    sceneUrlKey, formatSceneName, formatSceneLabelWithKey, findSceneByRef,
    updateUrlSceneParam, renderSceneOptions, createToast, copyToClipboard,
    createI18n, createDirtyTracker, createAuthModalController, delegateActions,
} from '/sdk/shared/manage-kit.js';
import {
    DEFAULTS, CONFIG_KEYS, FIELD_SPECS, normalizeField, applyVisualStyles,
    buildUserIdentity, buildPinCard, buildChatItem, buildSuperChatItem, buildGuardItem, buildGiftCard,
} from './shared.js';

const I18N = {
    'zh-CN': {
        page_title: '透明弹幕 · 参数配置与实时预览', brand_title: '透明弹幕', scene_label: '直播场景',
        btn_copy_locked: '复制本场景浏览器源', btn_copy_follow: '复制随动浏览器源', btn_reset: '恢复默认',
        btn_save: '保存并同步', btn_saving: '保存中…', preview_title: '实时预览',
        bg_checker: '棋盘格', bg_dark: '深色', bg_light: '浅色', btn_clear_preview: '清空预览',
        test_placeholder: '输入测试弹幕内容（留空发送随机样例）…',
        btn_test_chat: '测试弹幕', btn_test_sc: '测试 SC', btn_test_guard: '测试上舰', btn_test_enter: '测试进房',
        sec_typo: '字体与字重', lbl_font_family: '字体', font_system: '系统默认', font_sans: '无衬线黑体',
        font_rounded: '圆体', font_serif: '宋体 / 衬线', font_mono: '等宽字体', font_custom: '自定义字体',
        lbl_custom_font: '自定义字体名称', ph_custom_font: '如 LXGW WenKai, HarmonyOS Sans SC',
        lbl_font_weight: '字体粗细', weight_normal: '常规', weight_bold: '加粗',
        sec_colors: '颜色与描边投影', lbl_name_color_mode: '用户名颜色模式', name_identity: '跟随身份色', name_custom: '自定义颜色',
        lbl_text_color: '正文颜色', lbl_name_color: '用户名色', lbl_stroke_color: '描边投影色', lbl_stroke_strength: '描边 / 投影强度',
        sec_scale: '缩放与布局', lbl_font_scale: '字体缩放 (Font Scale)', lbl_spacing_scale: '间距缩放 (Spacing Scale)', lbl_bg_opacity: '背景不透明度',
        sec_events: '显示元素与上限', lbl_max_items: '最大保留弹幕条数', lbl_max_pin_cards: '顶部置顶 SC/上舰卡片数', lbl_enter_ttl: '进房提示停留时长 (ms)',
        lbl_show_avatar: '显示观众头像', lbl_show_medal: '显示粉丝牌', lbl_show_enter: '显示底部进房停靠栏', lbl_show_like: '显示观众点赞提醒',
        badge_override: '已覆写', scene_empty: '暂无直播场景（编辑全局默认）',
        scene_preset_chat: '杂谈', scene_preset_game: '游戏', scene_preset_sing: '歌回', scene_preset_watch: '鉴赏', scene_preset_dashboard: '仪表台',
        auth_title: '管理员解锁', auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以保存配置。',
        auth_placeholder: '输入管理员令牌…', auth_cancel: '取消', auth_submit: '解锁并重试',
        toast_saved: '已保存并同步到「{{scene}}」', toast_save_failed: '保存失败：{{error}}',
        toast_reset_ok: '已恢复「{{scene}}」为默认继承配置', toast_copied: '已复制展示链接：{{url}}',
        toast_copy_failed: '复制失败，请检查剪贴板权限',
        confirm_unsaved: '当前场景有未保存修改，切换场景将丢弃未保存更改，确定继续吗？',
        confirm_reset: '确定清除当前场景的专属覆写并恢复为默认继承值吗？',
    },
    en: {
        page_title: 'Transparent Danmaku · Settings & Live Preview', brand_title: 'Transparent Danmaku', scene_label: 'Live Scene',
        btn_copy_locked: 'Copy Scene URL', btn_copy_follow: 'Copy Follow URL', btn_reset: 'Reset',
        btn_save: 'Save & Sync', btn_saving: 'Saving…', preview_title: 'Live Preview',
        bg_checker: 'Checker', bg_dark: 'Dark', bg_light: 'Light', btn_clear_preview: 'Clear',
        test_placeholder: 'Type test chat (leave empty for random sample)…',
        btn_test_chat: 'Test Chat', btn_test_sc: 'Test SC', btn_test_guard: 'Test Guard', btn_test_enter: 'Test Enter',
        sec_typo: 'Font Family & Weight', lbl_font_family: 'Font Family', font_system: 'System Default', font_sans: 'Sans-Serif',
        font_rounded: 'Rounded', font_serif: 'Serif', font_mono: 'Monospace', font_custom: 'Custom Font',
        lbl_custom_font: 'Custom Font Name', ph_custom_font: 'e.g. LXGW WenKai, Inter',
        lbl_font_weight: 'Font Weight', weight_normal: 'Normal', weight_bold: 'Bold',
        sec_colors: 'Colors & Outline / Shadow', lbl_name_color_mode: 'Username Color Mode', name_identity: 'Follow Identity', name_custom: 'Custom Color',
        lbl_text_color: 'Body Color', lbl_name_color: 'Name Color', lbl_stroke_color: 'Stroke / Shadow', lbl_stroke_strength: 'Stroke / Shadow Strength',
        sec_scale: 'Scale & Layout', lbl_font_scale: 'Font Scale', lbl_spacing_scale: 'Spacing Scale', lbl_bg_opacity: 'Background Opacity',
        sec_events: 'Display & Limits', lbl_max_items: 'Max Retained Items', lbl_max_pin_cards: 'Max Pinned SC/Guard Cards', lbl_enter_ttl: 'Enter Dock Duration (ms)',
        lbl_show_avatar: 'Show Avatar', lbl_show_medal: 'Show Fan Medal', lbl_show_enter: 'Show Enter Dock', lbl_show_like: 'Show Like Events',
        badge_override: 'Custom', scene_empty: 'No Live Scenes (Global Defaults)',
        scene_preset_chat: 'Chat', scene_preset_game: 'Game', scene_preset_sing: 'Sing', scene_preset_watch: 'Watch', scene_preset_dashboard: 'Dashboard',
        auth_title: 'Admin Unlock', auth_desc: 'Strict security mode requires the admin token to save changes.',
        auth_placeholder: 'Enter admin token…', auth_cancel: 'Cancel', auth_submit: 'Unlock & Retry',
        toast_saved: 'Saved & synced to "{{scene}}"', toast_save_failed: 'Save failed: {{error}}',
        toast_reset_ok: 'Reset "{{scene}}" to inherited defaults', toast_copied: 'Copied overlay URL: {{url}}',
        toast_copy_failed: 'Clipboard copy failed',
        confirm_unsaved: 'You have unsaved changes. Discard and switch scene?',
        confirm_reset: 'Reset all scene-specific overrides back to inherited defaults?',
    },
    ja: {
        page_title: '透過弾幕 · 設定とリアルタイムプレビュー', brand_title: '透過弾幕', scene_label: '配信シーン',
        btn_copy_locked: 'シーンURLをコピー', btn_copy_follow: '連動URLをコピー', btn_reset: 'デフォルトに戻す',
        btn_save: '保存して同期', btn_saving: '保存中…', preview_title: 'リアルタイムプレビュー',
        bg_checker: '市松模様', bg_dark: 'ダーク', bg_light: 'ライト', btn_clear_preview: 'クリア',
        test_placeholder: 'テスト弾幕を入力（空欄でサンプル送信）…',
        btn_test_chat: '弾幕テスト', btn_test_sc: 'SCテスト', btn_test_guard: '艦長テスト', btn_test_enter: '入室テスト',
        sec_typo: 'フォント・太さ', lbl_font_family: 'フォント', font_system: 'システム標準', font_sans: 'ゴシック体（サンセリフ）',
        font_rounded: '丸ゴシック', font_serif: '明朝体（セリフ）', font_mono: '等幅フォント', font_custom: 'カスタムフォント',
        lbl_custom_font: 'カスタムフォント名', ph_custom_font: '例: Yu Gothic, Noto Sans JP',
        lbl_font_weight: '文字の太さ', weight_normal: '標準', weight_bold: '太字',
        sec_colors: '文字色・縁取り/影', lbl_name_color_mode: 'ユーザー名色モード', name_identity: 'ステータス連動', name_custom: 'カスタム色',
        lbl_text_color: '本文色', lbl_name_color: 'ユーザー名色', lbl_stroke_color: '縁取り/影色', lbl_stroke_strength: '縁取り / 影の強さ',
        sec_scale: '拡大縮小・余白', lbl_font_scale: '文字スケール (Font Scale)', lbl_spacing_scale: '間隔スケール (Spacing Scale)', lbl_bg_opacity: '背景の不透明度',
        sec_events: '表示要素・上限', lbl_max_items: '最大保持件数', lbl_max_pin_cards: '上部ピン留め SC/艦長数', lbl_enter_ttl: '入室表示時間 (ms)',
        lbl_show_avatar: 'アバターを表示', lbl_show_medal: 'ファンバッジを表示', lbl_show_enter: '下部入室ドックを表示', lbl_show_like: 'いいね通知を表示',
        badge_override: '個別設定', scene_empty: '配信シーンなし（既定設定）',
        scene_preset_chat: '雑談', scene_preset_game: 'ゲーム', scene_preset_sing: '歌枠', scene_preset_watch: '同時視聴', scene_preset_dashboard: '配信ダッシュボード',
        auth_title: '管理者ロック解除', auth_desc: 'Strict モードでは設定保存に管理トークンが必要です。',
        auth_placeholder: '管理トークンを入力…', auth_cancel: 'キャンセル', auth_submit: '解除して再試行',
        toast_saved: '「{{scene}}」に保存・同期しました', toast_save_failed: '保存失敗：{{error}}',
        toast_reset_ok: '「{{scene}}」の設定をデフォルトに戻しました', toast_copied: 'URLをコピーしました：{{url}}',
        toast_copy_failed: 'コピーに失敗しました',
        confirm_unsaved: '未保存の変更があります。破棄してシーンを切り替えますか？',
        confirm_reset: 'このシーンの個別設定をクリアして既定値に戻しますか？',
    },
};

const svgUri = (s) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const makeAvatar = (c) => svgUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${c}"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>`);
const SAMPLE_AVATARS = [makeAvatar('#38bdf8'), makeAvatar('#f472b6'), makeAvatar('#34d399')];
const SAMPLE_INLINE_EMOT = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>');

const SAMPLE_CHAT_MESSAGES = [
    { kind: 'chat', uname: '星河总督', face: SAMPLE_AVATARS[0], medal_name: '星光团', medal_level: 38, guard_level: 1, content: '总督报到！今天的新配色字体好清晰 [比心]', emots: { '[比心]': SAMPLE_INLINE_EMOT } },
    { kind: 'chat', uname: 'Mikan_2048', face: SAMPLE_AVATARS[1], medal_name: '星光团', medal_level: 31, guard_level: 2, content: '提督打卡，字体缩放和间距缩放调起来太顺手了！' },
    { kind: 'chat', uname: '星见小夜', face: SAMPLE_AVATARS[0], medal_name: '星光团', medal_level: 24, guard_level: 3, content: '舰长晚上好呀，右侧锚点对齐超舒服~' },
    { kind: 'chat', uname: '摸鱼路人甲', face: SAMPLE_AVATARS[2], medal_name: '', medal_level: 0, guard_level: 0, content: '前排打卡，无本房舰长留空后排版完全一致！' },
];

const $ = (id) => document.getElementById(id);
const sceneSelectEl = $('scene-select');
const btnCopyLockedEl = $('btn-copy-locked-url');
const btnSaveEl = $('btn-save-sync');
const saveBtnTextEl = $('ui-save-btn-text');
const dirtyDotEl = $('save-dirty-dot');
const previewScenePillEl = $('preview-scene-pill');
const previewFrameEl = $('preview-frame');
const previewLayoutEl = $('preview-layout');
const previewPinBarEl = $('preview-sc-pin-bar');
const previewContainerEl = $('preview-danmaku-container');
const previewEnterDockEl = $('preview-enter-dock');
const testInputEl = $('test-danmu-input');
const controlsRootEl = $('controls-root');
const fieldCustomFontEl = $('field-custom-font');
const fieldNameColorEl = $('field-name-color');

const showToast = createToast($('toast'));
const dirtyTracker = createDirtyTracker();
dirtyTracker.onChange((dirty) => dirtyDotEl?.classList.toggle('active', dirty));

let liveScenes = [];
let editingSceneId = 0;
let draftConfig = { ...DEFAULTS };
let overriddenKeys = new Set();
let dirtyKeys = new Set();
let saving = false;
let sampleCursor = 0;
const previewItems = [];
const previewPinned = [];
let previewEnterItem = null;

const authModal = createAuthModalController({
    modalEl: $('auth-modal'),
    inputEl: $('auth-token-input'),
    submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'),
    errorEl: $('auth-error-text'),
    onUnlock: (tok) => Dambo.plugin.unlockManage(tok),
});

const i18n = createI18n({
    dict: I18N,
    storageKey: 'dambo_admin_locale',
    selectEl: $('locale-select'),
    onChange: () => {
        document.documentElement.lang = i18n.getLocale();
        document.title = i18n.t('page_title');
        if (saveBtnTextEl) saveBtnTextEl.textContent = i18n.t(saving ? 'btn_saving' : 'btn_save');
        renderSceneSelect();
        syncFormFromDraft();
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

function buildPreviewRow(item) {
    if (item.kind === 'superchat') return buildSuperChatItem(item, draftConfig);
    if (item.kind === 'guard') return buildGuardItem(item, draftConfig);
    if (item.kind === 'gift') return buildGiftCard(item, draftConfig, item.gift_name || '小花花', 'gold', item.num || 1, item.price || 0).el;
    return buildChatItem(item, draftConfig);
}

function renderPreview() {
    if (previewPinBarEl) {
        previewPinBarEl.replaceChildren();
        const pins = previewPinned.slice(0, draftConfig.max_pin_cards);
        previewPinBarEl.classList.toggle('hidden', draftConfig.max_pin_cards === 0 || pins.length === 0);
        for (const item of pins) {
            previewPinBarEl.appendChild(buildPinCard(item, draftConfig, { transform: 'scaleX(0.68)' }).card);
        }
    }
    if (previewContainerEl) {
        while (previewItems.length > draftConfig.max_items) previewItems.shift();
        previewContainerEl.replaceChildren();
        const frag = document.createDocumentFragment();
        for (const item of previewItems) frag.appendChild(buildPreviewRow(item));
        previewContainerEl.appendChild(frag);
        previewContainerEl.scrollTop = previewContainerEl.scrollHeight;
    }
    if (previewEnterDockEl) {
        previewEnterDockEl.replaceChildren();
        if (draftConfig.show_enter && previewEnterItem) {
            previewEnterDockEl.appendChild(Dambo.utils.el('div', 'item-enter',
                buildUserIdentity(previewEnterItem, draftConfig, { showAvatar: true }),
                Dambo.utils.el('span', 'event-action', Dambo.utils.formatInteract(previewEnterItem).summaryText),
            ));
        }
    }
}

function seedInitialPreview() {
    previewItems.length = 0;
    previewPinned.length = 0;
    previewPinned.push({
        kind: 'superchat', uname: '夜航老板', face: SAMPLE_AVATARS[0], medal_name: '星光团',
        medal_level: 28, guard_level: 1, price: 30000, content: '加油直播！新样式看着特别舒服！',
    });
    previewItems.push(
        ...SAMPLE_CHAT_MESSAGES.map((m) => ({ ...m })),
        { kind: 'gift', uname: '星见小夜', face: SAMPLE_AVATARS[1], medal_name: '星光团', medal_level: 24, gift_name: '小花花', num: 6, price: 600 },
        { kind: 'guard', uname: '月光舰长', face: SAMPLE_AVATARS[2], medal_name: '星光团', medal_level: 21, guard_level: 3, price: 198000, content: '开通了舰长' },
    );
    previewEnterItem = { kind: 'enter', uname: '新来的小伙伴', face: SAMPLE_AVATARS[0], medal_name: '星光团', medal_level: 12, content: '进入了直播间' };
    renderPreview();
}

function syncFormFromDraft() {
    fieldCustomFontEl?.classList.toggle('hidden', draftConfig.font_family !== 'custom');
    fieldNameColorEl?.classList.toggle('is-dimmed', draftConfig.name_color_mode !== 'custom');
    document.querySelectorAll('[data-weight]').forEach((b) => b.classList.toggle('active', b.dataset.weight === draftConfig.font_weight));
    document.querySelectorAll('[data-name-mode]').forEach((b) => b.classList.toggle('active', b.dataset.nameMode === draftConfig.name_color_mode));

    controlsRootEl?.querySelectorAll('[data-cfg-key]').forEach((inp) => {
        const key = inp.dataset.cfgKey;
        const spec = FIELD_SPECS[key];
        const val = draftConfig[key];
        if (inp.type === 'checkbox') inp.checked = Boolean(val);
        else if (inp.value !== String(val)) inp.value = String(val);
        const pill = $('val-' + key);
        if (pill) {
            pill.textContent = spec?.type === 'float'
                ? Number(val).toFixed(spec.digits || 2) + (spec.unit || '')
                : String(val) + (spec?.unit || '');
        }
    });
    document.querySelectorAll('[data-badge]').forEach((badge) => {
        const key = badge.dataset.badge;
        badge.textContent = t('badge_override');
        badge.classList.toggle('hidden', !(key && (overriddenKeys.has(key) || dirtyKeys.has(key))));
    });
    applyVisualStyles(previewLayoutEl?.style, previewLayoutEl, previewEnterDockEl, draftConfig);
}

function updateDraftField(key, nextVal, rerender = false) {
    if (draftConfig[key] === nextVal) return;
    draftConfig[key] = nextVal;
    dirtyKeys.add(key);
    dirtyTracker.update(key, nextVal);
    syncFormFromDraft();
    if (rerender) renderPreview();
}

async function loadSceneConfig(sceneId) {
    editingSceneId = Number(sceneId || 0);
    const matched = findSceneByRef(liveScenes, editingSceneId);
    updateUrlSceneParam(matched ? sceneUrlKey(matched) : editingSceneId > 0 ? String(editingSceneId) : '');
    renderSceneSelect();
    try {
        const map = (await Dambo.config.getEntryForScene(editingSceneId)) || {};
        draftConfig = { ...DEFAULTS };
        overriddenKeys = new Set();
        dirtyKeys = new Set();
        for (const k of CONFIG_KEYS) {
            const entry = map[k];
            if (entry && entry.value !== undefined && entry.value !== null) {
                draftConfig[k] = normalizeField(k, entry.value);
                if (entry.is_overridden) overriddenKeys.add(k);
            }
        }
        dirtyTracker.setInitial(draftConfig);
        syncFormFromDraft();
        renderPreview();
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
        if (err && (err.status === 401 || err.status === 403 || err.code === 'UNAUTHORIZED')) {
            if (await authModal.open()) return saveDraftToScene();
            return;
        }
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
        if (err && (err.status === 401 || err.status === 403 || err.code === 'UNAUTHORIZED')) {
            if (await authModal.open()) return resetCurrentScene();
            return;
        }
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    }
}

async function copyOverlayUrl(locked) {
    const matched = findSceneByRef(liveScenes, editingSceneId);
    const rel = locked && editingSceneId > 0
        ? Dambo.scene.appendToUrl('/transparent-danmu/', matched ? sceneUrlKey(matched) : editingSceneId)
        : '/transparent-danmu/';
    const url = new URL(rel, window.location.origin).href;
    try {
        await copyToClipboard(url);
        showToast(t('toast_copied', { url }), 'ok');
    } catch {
        showToast(t('toast_copy_failed'), 'warn');
    }
}

delegateActions(document.body, {
    'copy-locked': () => copyOverlayUrl(true),
    'copy-follow': () => copyOverlayUrl(false),
    'reset-scene': resetCurrentScene,
    'save-sync': saveDraftToScene,
    'clear-preview': () => { previewItems.length = 0; previewPinned.length = 0; previewEnterItem = null; renderPreview(); },
    'set-bg': (btn) => {
        const bg = btn.dataset.pbg || 'checker';
        previewFrameEl?.classList.remove('bg-checker', 'bg-dark', 'bg-light');
        previewFrameEl?.classList.add('bg-' + bg);
        document.querySelectorAll('[data-pbg]').forEach((b) => b.classList.toggle('active', b === btn));
    },
    'set-weight': (btn) => updateDraftField('font_weight', btn.dataset.weight === 'bold' ? 'bold' : 'normal', false),
    'set-name-mode': (btn) => updateDraftField('name_color_mode', btn.dataset.nameMode === 'custom' ? 'custom' : 'identity', false),
    'test-sc': () => {
        const sc = {
            kind: 'superchat', uname: '热心老板', face: SAMPLE_AVATARS[sampleCursor++ % SAMPLE_AVATARS.length],
            medal_name: '星光团', medal_level: 30, guard_level: 1, price: 50000, content: '测试 SC 醒目留言：字体和描边清晰度检查！',
        };
        previewPinned.unshift(sc);
        previewItems.push(sc);
        renderPreview();
    },
    'test-guard': () => {
        const g = {
            kind: 'guard', uname: '星辰守护者', face: SAMPLE_AVATARS[sampleCursor++ % SAMPLE_AVATARS.length],
            medal_name: '星光团', medal_level: 26, guard_level: 3, price: 198000, content: '开通了舰长',
        };
        previewPinned.unshift(g);
        previewItems.push(g);
        renderPreview();
    },
    'test-enter': () => {
        previewEnterItem = {
            kind: 'enter', uname: '围观路人_' + ((sampleCursor % 90) + 10),
            face: SAMPLE_AVATARS[sampleCursor++ % SAMPLE_AVATARS.length], medal_name: '星光团', medal_level: 14, content: '进入了直播间',
        };
        renderPreview();
    },
});

const handleFieldEvent = (ev) => {
    const key = ev.target?.dataset?.cfgKey;
    if (!key || !FIELD_SPECS[key]) return;
    const raw = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value;
    updateDraftField(key, normalizeField(key, raw), Boolean(FIELD_SPECS[key].rerender));
};
controlsRootEl?.addEventListener('input', handleFieldEvent);
controlsRootEl?.addEventListener('change', handleFieldEvent);

sceneSelectEl?.addEventListener('change', () => {
    const matched = findSceneByRef(liveScenes, sceneSelectEl.value);
    const nextId = matched ? Number(matched.id) : 0;
    if (nextId === editingSceneId) return;
    if (dirtyTracker.isDirty() && !window.confirm(t('confirm_unsaved'))) {
        renderSceneSelect();
        return;
    }
    loadSceneConfig(nextId);
});

$('test-danmu-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const customText = testInputEl?.value.trim() || '';
    const item = { ...SAMPLE_CHAT_MESSAGES[sampleCursor++ % SAMPLE_CHAT_MESSAGES.length] };
    if (customText) {
        item.content = customText;
        delete item.emots;
        testInputEl.value = '';
    }
    previewItems.push(item);
    renderPreview();
});

window.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && String(ev.key || '').toLowerCase() === 's') {
        ev.preventDefault();
        saveDraftToScene();
    } else if (ev.key === 'Escape') {
        authModal.close(false);
    }
});

// Boot
i18n.applyLocale();
document.documentElement.lang = i18n.getLocale();
document.title = t('page_title');
seedInitialPreview();

Dambo.scene.list().then((data) => {
    liveScenes = (Array.isArray(data?.scenes) ? data.scenes : []).filter((s) => s && Number(s.id) > 0);
    const byUrl = findSceneByRef(liveScenes, Dambo.utils.getQueryParam('scene', ''));
    const byActive = findSceneByRef(liveScenes, Number(data?.active_scene || 0));
    const target = byUrl || byActive || liveScenes[0] || null;
    return loadSceneConfig(target ? target.id : 0);
}).catch(() => loadSceneConfig(0));
