import {
    sceneUrlKey, formatSceneName, formatSceneLabelWithKey, findSceneByRef,
    updateUrlSceneParam, renderSceneOptions, createToast, copyToClipboard,
    createI18n, createDirtyTracker, createAuthModalController, delegateActions,
} from '/sdk/shared/manage-kit.js';
import {
    DEFAULTS, CONFIG_KEYS, FIELD_SPECS, normalizeField, applyStyleVars, buildDanmuElement,
} from './shared.js';

const I18N = {
    'zh-CN': {
        page_title: '无框浮层弹幕 · 参数配置与实时预览', brand_title: '无框浮层弹幕', scene_label: '直播场景',
        btn_copy_locked: '复制本场景浏览器源', btn_copy_follow: '复制随动浏览器源', btn_reset: '恢复默认',
        btn_save: '保存并同步', btn_saving: '保存中…', preview_title: '实时预览',
        bg_checker: '棋盘格', bg_dark: '深色', bg_light: '浅色', btn_clear_preview: '清空预览',
        test_placeholder: '输入测试弹幕内容（留空发送随机样例）…', btn_send_text: '发送测试弹幕', btn_send_sticker: '发送测试大图表情',
        sec_layout: '排版与对齐', lbl_align: '对齐方向', align_right: '右对齐（默认）', align_left: '左对齐',
        lbl_item_gap: '条目间距 (px)', lbl_line_height: '正文行高', lbl_max_items: '最大同屏条数', lbl_fade_height: '顶部渐隐高度 (px)',
        sec_typo: '字体与描边', lbl_font_size: '弹幕正文字号 (px)', lbl_meta_font_size: '身份栏字号 (px)', lbl_stroke_width: '描边粗细 (px)',
        lbl_text_color: '正文颜色', lbl_meta_color: '用户名色', lbl_stroke_color: '描边颜色', lbl_sticker_size: '大图表情尺寸 (px)',
        sec_identity: '身份元素显隐', lbl_show_avatar: '显示用户头像', lbl_show_medal: '显示粉丝勋章', lbl_show_guard: '显示舰长等级图标',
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
        page_title: 'Clean Overlay Danmaku · Settings & Live Preview', brand_title: 'Clean Overlay Danmaku', scene_label: 'Live Scene',
        btn_copy_locked: 'Copy Scene URL', btn_copy_follow: 'Copy Follow URL', btn_reset: 'Reset',
        btn_save: 'Save & Sync', btn_saving: 'Saving…', preview_title: 'Live Preview',
        bg_checker: 'Checker', bg_dark: 'Dark', bg_light: 'Light', btn_clear_preview: 'Clear',
        test_placeholder: 'Type test danmaku (leave empty for random sample)…', btn_send_text: 'Send Test Text', btn_send_sticker: 'Send Test Sticker',
        sec_layout: 'Alignment & Layout', lbl_align: 'Alignment', align_right: 'Right (Default)', align_left: 'Left',
        lbl_item_gap: 'Item Gap (px)', lbl_line_height: 'Line Height', lbl_max_items: 'Max Items', lbl_fade_height: 'Top Fade Height (px)',
        sec_typo: 'Typography & Stroke', lbl_font_size: 'Body Font Size (px)', lbl_meta_font_size: 'Identity Font Size (px)', lbl_stroke_width: 'Stroke Width (px)',
        lbl_text_color: 'Body Color', lbl_meta_color: 'Name Color', lbl_stroke_color: 'Stroke Color', lbl_sticker_size: 'Sticker Size (px)',
        sec_identity: 'Identity Visibility', lbl_show_avatar: 'Show Avatar', lbl_show_medal: 'Show Fan Medal', lbl_show_guard: 'Show Guard Badge',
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
        page_title: 'フレームレス弾幕 · 設定とリアルタイムプレビュー', brand_title: 'フレームレス弾幕', scene_label: '配信シーン',
        btn_copy_locked: 'シーンURLをコピー', btn_copy_follow: '連動URLをコピー', btn_reset: 'デフォルトに戻す',
        btn_save: '保存して同期', btn_saving: '保存中…', preview_title: 'リアルタイムプレビュー',
        bg_checker: '市松模様', bg_dark: 'ダーク', bg_light: 'ライト', btn_clear_preview: 'クリア',
        test_placeholder: 'テスト弾幕を入力（空欄でサンプル送信）…', btn_send_text: 'テスト弾幕送信', btn_send_sticker: '大型スタンプ送信',
        sec_layout: '配置・レイアウト', lbl_align: '揃え方向', align_right: '右揃え（既定）', align_left: '左揃え',
        lbl_item_gap: 'アイテム間隔 (px)', lbl_line_height: '行間', lbl_max_items: '最大表示件数', lbl_fade_height: '上部フェード高さ (px)',
        sec_typo: '文字・縁取り', lbl_font_size: '本文サイズ (px)', lbl_meta_font_size: 'ユーザー情報サイズ (px)', lbl_stroke_width: '縁取り太さ (px)',
        lbl_text_color: '本文色', lbl_meta_color: 'ユーザー名色', lbl_stroke_color: '縁取り色', lbl_sticker_size: 'スタンプサイズ (px)',
        sec_identity: 'ユーザー情報の表示', lbl_show_avatar: 'アバターを表示', lbl_show_medal: 'ファンバッジを表示', lbl_show_guard: '艦長アイコンを表示',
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
const makeAvatar = (c1, c2) => svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>`
);
const SAMPLE_AVATARS = [makeAvatar('#38bdf8', '#6366f1'), makeAvatar('#f472b6', '#fb7185'), makeAvatar('#34d399', '#0ea5e9')];
const SAMPLE_INLINE_EMOT = svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>');
const SAMPLE_STICKERS = [
    svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#ffffff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>'),
    svgUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#f472b6" stroke="#0f172a" stroke-width="5"/><path d="M70 90 C38 66 28 46 44 33 C55 24 66 32 70 42 C74 32 85 24 96 33 C112 46 102 66 70 90 Z" fill="#fef08a" stroke="#0f172a" stroke-width="4"/></svg>'),
];
const SAMPLE_MESSAGES = [
    { kind: 'chat', uname: '星见小夜', face: SAMPLE_AVATARS[0], medal_name: '星光团', medal_level: 24, guard_level: 3, content: '晚上好呀！今天的新立绘和背景超搭的 [比心]', emots: { '[比心]': SAMPLE_INLINE_EMOT } },
    { kind: 'chat', uname: 'Mikan_2048', face: SAMPLE_AVATARS[1], medal_name: '星光团', medal_level: 31, guard_level: 2, content: '无框描边字在浅色画面上也很清楚！！888888 ✨' },
    { kind: 'chat', uname: '夜航舰长', face: SAMPLE_AVATARS[2], medal_name: '夜航', medal_level: 16, guard_level: 1, content: '测试长文本折行与特殊符号：A+B=C / 100% <OK> #Dambo [比心]', emots: { '[比心]': SAMPLE_INLINE_EMOT } },
    { kind: 'chat', uname: '摸鱼路人甲', face: SAMPLE_AVATARS[0], medal_name: '', medal_level: 0, guard_level: 0, content: '前排打卡，今天打算玩什么游戏？' },
];

const $ = (id) => document.getElementById(id);
const sceneSelectEl = $('scene-select');
const btnCopyLockedEl = $('btn-copy-locked-url');
const btnSaveEl = $('btn-save-sync');
const saveBtnTextEl = $('ui-save-btn-text');
const dirtyDotEl = $('save-dirty-dot');
const previewScenePillEl = $('preview-scene-pill');
const previewFrameEl = $('preview-frame');
const previewViewportEl = $('preview-viewport');
const previewListEl = $('preview-list');
const testInputEl = $('test-danmu-input');
const controlsRootEl = $('controls-root');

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
let stickerCursor = 0;
const previewItems = [];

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
    renderSceneOptions(sceneSelectEl, liveScenes, matched ? sceneUrlKey(matched) : editingSceneId, {
        formatLabel: formatSceneLabel,
    });
    if (previewScenePillEl) previewScenePillEl.textContent = matched ? formatSceneLabel(matched) : t('scene_empty');
}

function renderPreviewList() {
    if (!previewListEl) return;
    while (previewItems.length > draftConfig.max_items) previewItems.shift();
    previewListEl.replaceChildren();
    const frag = document.createDocumentFragment();
    for (const item of previewItems) frag.appendChild(buildDanmuElement(item, draftConfig));
    previewListEl.appendChild(frag);
    previewListEl.scrollTop = previewListEl.scrollHeight;
}

function pushPreviewItem(item) {
    previewItems.push(item);
    while (previewItems.length > draftConfig.max_items) previewItems.shift();
    if (!previewListEl) return;
    previewListEl.appendChild(buildDanmuElement(item, draftConfig));
    while (previewListEl.children.length > draftConfig.max_items) {
        previewListEl.removeChild(previewListEl.firstElementChild);
    }
    previewListEl.scrollTop = previewListEl.scrollHeight;
}

function syncFormFromDraft() {
    document.querySelectorAll('[data-align]').forEach((b) => {
        b.classList.toggle('active', b.dataset.align === (draftConfig.align === 'left' ? 'left' : 'right'));
    });
    controlsRootEl?.querySelectorAll('[data-cfg-key]').forEach((inp) => {
        const key = inp.dataset.cfgKey;
        const spec = FIELD_SPECS[key];
        const val = draftConfig[key];
        if (inp.type === 'checkbox') inp.checked = Boolean(val);
        else inp.value = String(val);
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
    applyStyleVars(previewViewportEl, previewViewportEl, draftConfig);
}

function updateDraftField(key, nextVal, rerender = false) {
    if (draftConfig[key] === nextVal) return;
    draftConfig[key] = nextVal;
    dirtyKeys.add(key);
    dirtyTracker.update(key, nextVal);
    syncFormFromDraft();
    if (rerender) renderPreviewList();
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
        renderPreviewList();
    } catch (err) {
        showToast(err?.message || String(err), 'danger');
    }
}

async function saveCurrentSceneConfig() {
    if (saving) return;
    const keys = [...new Set([...overriddenKeys, ...dirtyKeys])];
    const payload = {};
    for (const k of (keys.length ? keys : CONFIG_KEYS)) payload[k] = draftConfig[k];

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
        if (err && (err.status === 401 || err.status === 403)) {
            if (await authModal.open()) return saveCurrentSceneConfig();
            return;
        }
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    } finally {
        saving = false;
        btnSaveEl.disabled = false;
        if (saveBtnTextEl) saveBtnTextEl.textContent = t('btn_save');
    }
}

async function resetCurrentSceneConfig() {
    if (!window.confirm(t('confirm_reset'))) return;
    const sceneLabel = formatSceneLabel(findSceneByRef(liveScenes, editingSceneId));
    try {
        await Dambo.config.reset();
        showToast(t('toast_reset_ok', { scene: sceneLabel }), 'ok');
        await loadSceneConfig(editingSceneId);
    } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) {
            if (await authModal.open()) return resetCurrentSceneConfig();
            return;
        }
        showToast(err?.message || String(err), 'danger');
    }
}

function buildOverlayUrl(sceneId) {
    const base = (window.location?.origin || '') + '/clean-overlay-danmu/';
    if (sceneId <= 0) return base;
    const matched = findSceneByRef(liveScenes, sceneId);
    return Dambo.scene.appendToUrl(base, (matched && sceneUrlKey(matched)) || String(sceneId));
}

async function copyUrl(sceneId) {
    const url = buildOverlayUrl(sceneId);
    try {
        await copyToClipboard(url);
        showToast(t('toast_copied', { url }), 'ok');
    } catch {
        showToast(t('toast_copy_failed'), 'danger');
    }
}

delegateActions(document.body, {
    'copy-locked': () => { if (editingSceneId > 0) copyUrl(editingSceneId); },
    'copy-follow': () => copyUrl(0),
    'reset-scene': resetCurrentSceneConfig,
    'save-sync': saveCurrentSceneConfig,
    'clear-preview': () => { previewItems.length = 0; renderPreviewList(); },
    'set-bg': (btn) => {
        const bg = btn.dataset.pbg || 'checker';
        previewFrameEl?.classList.remove('bg-checker', 'bg-dark', 'bg-light');
        previewFrameEl?.classList.add('bg-' + bg);
        document.querySelectorAll('[data-pbg]').forEach((b) => b.classList.toggle('active', b === btn));
    },
    'set-align': (btn) => updateDraftField('align', btn.dataset.align === 'left' ? 'left' : 'right', false),
    'send-sticker': () => {
        const idx = stickerCursor++;
        pushPreviewItem({
            kind: 'chat', uname: idx % 2 === 0 ? '星见小夜' : 'Mikan_2048',
            face: SAMPLE_AVATARS[idx % SAMPLE_AVATARS.length], medal_name: '星光团',
            medal_level: 24 + ((idx + 1) % 10), guard_level: ((idx + 1) % 3) + 1,
            content: '[表情包]', emoticon: SAMPLE_STICKERS[idx % SAMPLE_STICKERS.length],
        });
    },
});

const handleFieldEvent = (ev) => {
    const key = ev.target?.dataset?.cfgKey;
    if (!key || !FIELD_SPECS[key]) return;
    const spec = FIELD_SPECS[key];
    const raw = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value;
    updateDraftField(key, normalizeField(key, raw), Boolean(spec.rerender));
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
    const item = { ...SAMPLE_MESSAGES[sampleCursor++ % SAMPLE_MESSAGES.length] };
    if (customText) {
        item.content = customText;
        item.emots = customText.includes('[比心]') ? { '[比心]': SAMPLE_INLINE_EMOT } : undefined;
        testInputEl.value = '';
    }
    pushPreviewItem(item);
});

window.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && String(ev.key || '').toLowerCase() === 's') {
        ev.preventDefault();
        saveCurrentSceneConfig();
    } else if (ev.key === 'Escape') {
        authModal.close(false);
    }
});

// Boot
i18n.applyLocale();
document.documentElement.lang = i18n.getLocale();
document.title = t('page_title');
previewItems.push(...SAMPLE_MESSAGES.map((m) => ({ ...m })), {
    kind: 'chat', uname: '星见小夜', face: SAMPLE_AVATARS[1], medal_name: '星光团',
    medal_level: 24, guard_level: 3, content: '[打CALL!]', emoticon: SAMPLE_STICKERS[0],
});
renderPreviewList();

Dambo.scene.list().then((resp) => {
    liveScenes = (Array.isArray(resp?.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
    const urlRef = (Dambo.scene?.key && String(Dambo.scene.key)) || (Dambo.scene?.id > 0 ? String(Dambo.scene.id) : '');
    const matchedUrl = findSceneByRef(liveScenes, urlRef);
    const activeId = Number(resp?.active_scene || 0);
    const initialId = matchedUrl ? Number(matchedUrl.id)
        : liveScenes.some((s) => Number(s.id) === activeId) ? activeId
            : liveScenes.length ? Number(liveScenes[0].id) : 0;
    return loadSceneConfig(initialId);
}).catch((err) => showToast(err?.message || String(err), 'danger'));
