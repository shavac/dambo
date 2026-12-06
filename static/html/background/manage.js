import {
    sceneUrlKey,
    findSceneByRef,
    updateUrlSceneParam,
    createToast,
    copyToClipboard,
    createI18n,
    createAuthModalController,
    delegateActions,
} from '/sdk/shared/manage-kit.js';

const { el, clamp, roundTo, normalizeHexColor, hexToRgba } = Dambo.utils;
const MAX_ITEMS = 32;

const I18N = {
    'zh-CN': {
        page_title: '背景与边框 · 素材与画面编排台', brand_title: '背景与边框', scene_label: '目标场景',
        btn_copy_url: '复制本场景链接', btn_reset: '恢复默认', btn_save: '保存并同步', btn_saving: '保存中…',
        assets_title: '素材库', drop_title: '点击或拖拽图片或视频到此上传', drop_uploading: '正在上传 ({{done}}/{{total}})…',
        drop_hint: '支持 PNG / JPG / WebP / GIF / APNG / MP4 / WebM / MOV', filter_all: '全部', filter_upload: '已上传',
        filter_preset: '预设', filter_idle: '闲置',
        quota_unlimited: '已用 {{used}} · {{count}} 个上传素材（不限容量）', quota_limited: '已用 {{used}} / {{max}} · {{count}} 个素材',
        badge_preset: '内置预设', badge_used_here: '当前使用', badge_used_other: '其他场景使用', badge_idle: '闲置',
        btn_add_to_stage: '+ 添加', btn_delete_asset: '删除', assets_empty: '当前筛选下暂无素材，可点击上方上传图片',
        mode_label: '展示模式', mode_stack: '多图同时叠加', mode_slideshow: '多图轮播',
        pbg_checker: '棋盘格', pbg_dark: '深色', pbg_light: '浅色',
        slide_interval: '切换间隔 (秒)', slide_transition: '淡入淡出 (ms)',
        btn_slide_pause: '暂停预览', btn_slide_play: '继续轮播', btn_slide_next: '下一张',
        preview_empty: '从左侧素材库点击图片添加到画面（当前为透明空画面）', global_style_title: '整体视觉调节',
        lbl_bgcolor: '背景底色', lbl_transparent: '透明', lbl_brightness: '整体亮度', lbl_global_opacity: '整体不透明度', lbl_radius: '圆角 (px)',
        layers_title: '当前画面图层', layers_hint: '拖拽或点箭头调整叠加顺序（上方图层在前）', layers_empty: '当前场景暂无图片图层',
        inspector_title: '单图属性调节', insp_empty_title: '未选中图层',
        insp_empty_desc: '在上方图层列表点选任意图片，即可独立调节适配模式、位置偏移、缩放、不透明度与模糊度。',
        insp_name: '图层名称', insp_fit: '适配模式', fit_cover: '铺满裁剪', fit_contain: '完整居中', fit_fill: '拉伸填充',
        insp_offset_x: '水平偏移 X (%)', insp_offset_y: '垂直偏移 Y (%)', insp_scale: '缩放比例', insp_opacity: '不透明度', insp_blur: '模糊度 (px)',
        btn_reset_transform: '重置变换', btn_duplicate: '复制图层', btn_remove: '移除',
        auth_title: '管理员解锁', auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以继续操作。',
        auth_placeholder: '输入管理员令牌…', auth_cancel: '取消', auth_submit: '解锁并重试', auth_failed: '令牌验证失败：{{error}}',
        scene_unselected: '暂无可用场景', scene_preset_chat: '杂谈', scene_preset_game: '游戏', scene_preset_singing: '歌回', scene_preset_watch: '一起看',
        toast_saved: '已保存并同步到「{{scene}}」', toast_save_failed: '保存失败：{{error}}', toast_reset_ok: '已恢复「{{scene}}」的默认配置',
        toast_copied_url: '已复制展示链接：{{url}}', toast_copy_failed: '复制失败，请检查剪贴板权限',
        toast_uploaded: '已上传 {{count}} 个素材', toast_upload_failed: '上传「{{name}}」失败：{{error}}',
        toast_deleted_asset: '已删除素材：{{name}}', toast_delete_failed: '删除素材失败：{{error}}',
        toast_max_items: '最多支持 {{max}} 个图片图层', toast_added_layer: '已添加图层：{{name}}',
        confirm_unsaved_switch: '当前场景有未保存的修改，切换场景将丢弃更改，确定继续吗？',
        confirm_reset_scene: '确定恢复当前场景为默认透明配置吗？',
        confirm_delete_idle: '确定永久删除闲置素材「{{name}}」吗？',
        confirm_delete_used: '素材「{{name}}」正被以下场景使用：{{scenes}}。删除后这些图层将无法显示，确定仍要删除吗？',
    },
    en: {
        page_title: 'Background & Frame · Asset & Layout Composer', brand_title: 'Background & Frame', scene_label: 'Scene',
        btn_copy_url: 'Copy Scene URL', btn_reset: 'Reset', btn_save: 'Save & Sync', btn_saving: 'Saving…',
        assets_title: 'Asset Library', drop_title: 'Click or drag images/videos here to upload', drop_uploading: 'Uploading ({{done}}/{{total}})…',
        drop_hint: 'PNG / JPG / WebP / GIF / APNG / MP4 / WebM / MOV', filter_all: 'All', filter_upload: 'Uploaded',
        filter_preset: 'Presets', filter_idle: 'Unused',
        quota_unlimited: 'Used {{used}} · {{count}} uploaded (Unlimited)', quota_limited: 'Used {{used}} / {{max}} · {{count}} assets',
        badge_preset: 'Preset', badge_used_here: 'In Use', badge_used_other: 'Other Scene', badge_idle: 'Unused',
        btn_add_to_stage: '+ Add', btn_delete_asset: 'Delete', assets_empty: 'No matching assets. Upload images above to get started.',
        mode_label: 'Display Mode', mode_stack: 'Multi-Layer Stack', mode_slideshow: 'Slideshow',
        pbg_checker: 'Checker', pbg_dark: 'Dark', pbg_light: 'Light',
        slide_interval: 'Interval (sec)', slide_transition: 'Fade (ms)',
        btn_slide_pause: 'Pause', btn_slide_play: 'Play', btn_slide_next: 'Next',
        preview_empty: 'Add images from the left Asset Library (transparent by default)', global_style_title: 'Global Visual Controls',
        lbl_bgcolor: 'Backdrop Color', lbl_transparent: 'Transparent', lbl_brightness: 'Brightness', lbl_global_opacity: 'Opacity', lbl_radius: 'Radius (px)',
        layers_title: 'Active Layers', layers_hint: 'Drag or use arrows to reorder (top renders in front)', layers_empty: 'No layers in this scene yet',
        inspector_title: 'Image Inspector', insp_empty_title: 'No Layer Selected',
        insp_empty_desc: 'Select any layer above to configure fit mode, offset, scale, opacity, and blur.',
        insp_name: 'Layer Name', insp_fit: 'Fit Mode', fit_cover: 'Cover', fit_contain: 'Contain', fit_fill: 'Stretch',
        insp_offset_x: 'Offset X (%)', insp_offset_y: 'Offset Y (%)', insp_scale: 'Scale', insp_opacity: 'Opacity', insp_blur: 'Blur (px)',
        btn_reset_transform: 'Reset Transform', btn_duplicate: 'Duplicate', btn_remove: 'Remove',
        auth_title: 'Admin Unlock', auth_desc: 'Strict security mode requires the admin token to modify assets or config.',
        auth_placeholder: 'Enter admin token…', auth_cancel: 'Cancel', auth_submit: 'Unlock & Retry', auth_failed: 'Unlock failed: {{error}}',
        scene_unselected: 'No Scenes', scene_preset_chat: 'Chatting', scene_preset_game: 'Gaming', scene_preset_singing: 'Singing', scene_preset_watch: 'Watch Party',
        toast_saved: 'Saved & synced to "{{scene}}"', toast_save_failed: 'Save failed: {{error}}', toast_reset_ok: 'Reset "{{scene}}" to default',
        toast_copied_url: 'Copied overlay URL: {{url}}', toast_copy_failed: 'Clipboard copy failed',
        toast_uploaded: 'Uploaded {{count}} asset(s)', toast_upload_failed: 'Upload "{{name}}" failed: {{error}}',
        toast_deleted_asset: 'Deleted asset: {{name}}', toast_delete_failed: 'Delete failed: {{error}}',
        toast_max_items: 'Maximum {{max}} layers allowed', toast_added_layer: 'Added layer: {{name}}',
        confirm_unsaved_switch: 'You have unsaved changes. Discard and switch scene?',
        confirm_reset_scene: 'Reset this scene to the default transparent layout?',
        confirm_delete_idle: 'Permanently delete unused asset "{{name}}"?',
        confirm_delete_used: 'Asset "{{name}}" is referenced by: {{scenes}}. Delete anyway?',
    },
    ja: {
        page_title: '背景・フレーム · 素材＆レイアウト編集', brand_title: '背景・フレーム', scene_label: 'シーン',
        btn_copy_url: 'このシーンのURLをコピー', btn_reset: '初期化', btn_save: '保存して同期', btn_saving: '保存中…',
        assets_title: '素材ライブラリ', drop_title: 'クリックまたは画像・動画をドラッグしてアップロード', drop_uploading: 'アップロード中 ({{done}}/{{total}})…',
        drop_hint: 'PNG / JPG / WebP / GIF / APNG / MP4 / WebM / MOV 対応', filter_all: 'すべて', filter_upload: 'アップロード',
        filter_preset: 'プリセット', filter_idle: '未使用',
        quota_unlimited: '使用量 {{used}} · {{count}} 件（容量無制限）', quota_limited: '使用量 {{used}} / {{max}} · {{count}} 件',
        badge_preset: 'プリセット', badge_used_here: '使用中', badge_used_other: '他シーン使用', badge_idle: '未使用',
        btn_add_to_stage: '+ 追加', btn_delete_asset: '削除', assets_empty: '該当する素材がありません。上からアップロードしてください。',
        mode_label: '表示モード', mode_stack: '複数重ね合わせ', mode_slideshow: 'スライドショー',
        pbg_checker: '市松', pbg_dark: 'ダーク', pbg_light: 'ライト',
        slide_interval: '切替間隔 (秒)', slide_transition: 'フェード (ms)',
        btn_slide_pause: '一時停止', btn_slide_play: '再生', btn_slide_next: '次へ',
        preview_empty: '左の素材ライブラリから画像を追加してください（デフォルトは透過）', global_style_title: '全体ビジュアル設定',
        lbl_bgcolor: '背景色', lbl_transparent: '透過', lbl_brightness: '明るさ', lbl_global_opacity: '不透明度', lbl_radius: '角丸 (px)',
        layers_title: '配置レイヤー', layers_hint: 'ドラッグまたは矢印で重なり順を調整（上が前面）', layers_empty: 'レイヤーがまだありません',
        inspector_title: '画像プロパティ', insp_empty_title: 'レイヤー未選択',
        insp_empty_desc: '上のレイヤーを選択すると配置方法・位置・拡大率・不透明度・ぼかしを調整できます。',
        insp_name: 'レイヤー名', insp_fit: '表示方法', fit_cover: '全体カバー', fit_contain: '全体表示', fit_fill: '引き伸ばし',
        insp_offset_x: '横位置 X (%)', insp_offset_y: '縦位置 Y (%)', insp_scale: '拡大率', insp_opacity: '不透明度', insp_blur: 'ぼかし (px)',
        btn_reset_transform: '変形リセット', btn_duplicate: '複製', btn_remove: '削除',
        auth_title: '管理者ロック解除', auth_desc: 'Strict モードでは素材・設定変更に管理トークンが必要です。',
        auth_placeholder: '管理トークンを入力…', auth_cancel: 'キャンセル', auth_submit: '解除して再試行', auth_failed: '認証エラー：{{error}}',
        scene_unselected: 'シーンなし', scene_preset_chat: '雑談', scene_preset_game: 'ゲーム', scene_preset_singing: '歌枠', scene_preset_watch: '同時視聴',
        toast_saved: '「{{scene}}」に保存・同期しました', toast_save_failed: '保存失敗：{{error}}', toast_reset_ok: '「{{scene}}」を初期設定に戻しました',
        toast_copied_url: 'URLをコピーしました：{{url}}', toast_copy_failed: 'コピーに失敗しました',
        toast_uploaded: '{{count}} 件の素材をアップロードしました', toast_upload_failed: '「{{name}}」のアップロード失敗：{{error}}',
        toast_deleted_asset: '素材を削除しました：{{name}}', toast_delete_failed: '削除失敗：{{error}}',
        toast_max_items: 'レイヤー上限は {{max}} 件です', toast_added_layer: 'レイヤーを追加：{{name}}',
        confirm_unsaved_switch: '未保存の変更があります。破棄してシーンを切り替えますか？',
        confirm_reset_scene: 'このシーンをデフォルトの透過設定に戻しますか？',
        confirm_delete_idle: '未使用の素材「{{name}}」を完全に削除しますか？',
        confirm_delete_used: '素材「{{name}}」は次のシーンで使用中です：{{scenes}}。削除しますか？',
    },
};

const $ = (id) => document.getElementById(id);

let scenes = [];
let editingSceneId = Dambo.scene.id;
let assets = [];
let quota = { used_bytes: 0, max_total_bytes: 0, max_file_bytes: 0, count: 0, max_count: 0 };
let assetFilter = 'all';
let otherSceneUsageMap = new Map();
let state = {
    mode: 'stack',
    items: [],
    slideshow: { interval_sec: 8, transition_ms: 600 },
    style: { bg_color: 'transparent', brightness: 1, opacity: 1, border_radius: 0 },
};
let selectedItemId = null;
let dirty = false;
let saving = false;
let previewAspect = '16x9';
let previewBg = 'checker';
let previewSlideId = null;
let previewSlidePlaying = true;
let previewSlideTimer = null;
let draggingLayerId = null;
const previewNodes = new Map();

const showToast = createToast($('toast'));
const i18n = createI18n({
    dict: I18N,
    storageKey: 'dambo_admin_locale',
    selectEl: $('locale-select'),
    onChange: syncLocaleUI,
});
const { t } = i18n;

const authModal = createAuthModalController({
    modalEl: $('auth-modal'),
    inputEl: $('auth-token-input'),
    submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'),
    errorEl: $('auth-error-text'),
    onUnlock: async (token) => {
        try {
            await Dambo.plugin.unlockManage(token);
        } catch (err) {
            throw new Error(t('auth_failed', { error: (err && err.message) || String(err) }));
        }
    },
});

async function handleAuthRetry(retryFn) {
    const ok = await authModal.open();
    if (ok && typeof retryFn === 'function') retryFn();
}

function syncLocaleUI() {
    document.documentElement.lang = i18n.getLocale();
    document.title = t('page_title');
    $('ui-save-btn-text').textContent = saving ? t('btn_saving') : t('btn_save');
    $('btn-slide-toggle').textContent = previewSlidePlaying ? t('btn_slide_pause') : t('btn_slide_play');
    renderSceneSelector();
    renderAssetLibrary();
    renderGlobalStyleControls();
    renderLayerList();
    renderInspector();
}

function isVideoAsset(assetOrUrl) {
    if (!assetOrUrl) return false;
    if (typeof assetOrUrl === 'object') {
        if (typeof assetOrUrl.mime === 'string' && /^video\//i.test(assetOrUrl.mime)) return true;
        return typeof assetOrUrl.url === 'string' && /\.(mp4|webm|mov)(?:[?#]|$)/i.test(assetOrUrl.url);
    }
    return typeof assetOrUrl === 'string' && /\.(mp4|webm|mov)(?:[?#]|$)/i.test(assetOrUrl);
}

function createThumbMediaEl(url, className, altText, isVideo) {
    if (isVideo) {
        const videoEl = el('video', {
            className,
            src: url,
            muted: true,
            playsInline: true,
            preload: 'metadata',
        });
        videoEl.muted = true;
        videoEl.defaultMuted = true;
        videoEl.playsInline = true;
        videoEl.disablePictureInPicture = true;
        videoEl.setAttribute('muted', '');
        videoEl.setAttribute('playsinline', '');
        return videoEl;
    }
    return el('img', { className, src: url, alt: altText || '', loading: 'lazy' });
}

function createPreviewMediaEl(url, isVideo) {
    if (isVideo) {
        const videoEl = el('video', {
            className: 'preview-img preview-video',
            src: url,
            autoplay: true,
            loop: true,
            muted: true,
            playsInline: true,
            preload: 'auto',
        });
        videoEl.muted = true;
        videoEl.defaultMuted = true;
        videoEl.playsInline = true;
        videoEl.disablePictureInPicture = true;
        videoEl.setAttribute('muted', '');
        videoEl.setAttribute('playsinline', '');
        videoEl.setAttribute('autoplay', '');
        videoEl.setAttribute('loop', '');
        return videoEl;
    }
    return el('img', { className: 'preview-img', alt: '', src: url });
}

function disposePreviewNode(node) {
    if (!node) return;
    if (node.isVideo && node.mediaEl) {
        try {
            node.mediaEl.pause();
            node.mediaEl.removeAttribute('src');
            node.mediaEl.load();
        } catch (_) {}
    }
    node.wrapEl?.parentNode?.removeChild(node.wrapEl);
}

function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1073741824) return `${(n / 1048576).toFixed(2)} MB`;
    return `${(n / 1073741824).toFixed(2)} GB`;
}

function generateItemId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return 'img-' + crypto.randomUUID().slice(0, 12);
    }
    return 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function setDirty(next) {
    dirty = Boolean(next);
    const dot = $('save-dirty-dot');
    if (dot) {
        dot.classList.toggle('hidden', !dirty);
        dot.classList.toggle('active', dirty);
    }
}

function formatBgSceneName(sc) {
    if (!sc || Number(sc.id) <= 0) return t('scene_unselected');
    const preset = String(sc.preset_key || '').trim().toLowerCase();
    const map = { chat: 'scene_preset_chat', game: 'scene_preset_game', singing: 'scene_preset_singing', watch: 'scene_preset_watch' };
    return map[preset] ? t(map[preset]) : (sc.name || `#${sc.id}`);
}

function getSceneKey(sc) {
    if (!sc) return '';
    return String(sc.url_key || '').trim() || sceneUrlKey(sc);
}

function currentSceneDisplayName() {
    const found = scenes.find((s) => Number(s.id) === Number(editingSceneId));
    return formatBgSceneName(found || { id: editingSceneId });
}

function parseRgbaOrHex(raw) {
    const s = String(raw || '').trim();
    if (!s || s.toLowerCase() === 'transparent') return { transparent: true, hex: '#0f172a', alpha: 0 };
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return { transparent: false, hex: s.toLowerCase(), alpha: 1 };
    const m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(s);
    if (m) {
        const hex = '#' + [m[1], m[2], m[3]].map((c) => Math.min(255, Number(c)).toString(16).padStart(2, '0')).join('');
        const a = m[4] !== undefined ? clamp(m[4], 0, 1, 1) : 1;
        return { transparent: a <= 0.001, hex, alpha: a };
    }
    return { transparent: true, hex: '#0f172a', alpha: 0 };
}

function hexAndAlphaToCss(hex, alpha, isTransparent) {
    if (isTransparent || alpha <= 0.001) return 'transparent';
    const clean = normalizeHexColor(hex, '#0f172a');
    return alpha >= 0.999 ? clean : hexToRgba(clean, roundTo(alpha, 2));
}

function normalizeConfig(raw) {
    const cfg = raw && typeof raw === 'object' ? raw : {};
    const rawItems = Array.isArray(cfg.items) ? cfg.items : [];
    const items = [];
    const seen = new Set();
    for (let i = 0; i < rawItems.length && items.length < MAX_ITEMS; i++) {
        const it = rawItems[i];
        if (!it || typeof it !== 'object') continue;
        const id = String(it.id || '').trim() || generateItemId();
        const safeUrl = Dambo.assets.url(it.asset_url);
        if (!safeUrl || seen.has(id)) continue;
        seen.add(id);
        items.push({
            id,
            name: String(it.name || '').trim().slice(0, 128),
            asset_url: safeUrl,
            enabled: it.enabled !== false,
            fit: it.fit === 'contain' || it.fit === 'fill' ? it.fit : 'cover',
            offset_x: roundTo(clamp(it.offset_x, -100, 100, 0), 2),
            offset_y: roundTo(clamp(it.offset_y, -100, 100, 0), 2),
            scale: roundTo(clamp(it.scale, 0.1, 5, 1), 3),
            opacity: roundTo(clamp(it.opacity, 0, 1, 1), 3),
            blur: roundTo(clamp(it.blur, 0, 60, 0), 2),
        });
    }
    const rawSlide = cfg.slideshow && typeof cfg.slideshow === 'object' ? cfg.slideshow : {};
    const rawStyle = cfg.style && typeof cfg.style === 'object' ? cfg.style : {};
    const parsedColor = parseRgbaOrHex(rawStyle.bg_color);
    return {
        mode: cfg.mode === 'slideshow' ? 'slideshow' : 'stack',
        items,
        slideshow: {
            interval_sec: roundTo(clamp(rawSlide.interval_sec, 1, 3600, 8), 1),
            transition_ms: Math.round(clamp(rawSlide.transition_ms, 0, 5000, 600)),
        },
        style: {
            bg_color: hexAndAlphaToCss(parsedColor.hex, parsedColor.alpha, parsedColor.transparent),
            brightness: roundTo(clamp(rawStyle.brightness, 0, 2, 1), 3),
            opacity: roundTo(clamp(rawStyle.opacity, 0, 1, 1), 3),
            border_radius: Math.round(clamp(rawStyle.border_radius, 0, 200, 0)),
        },
    };
}

const getSelectedItem = () => (selectedItemId ? state.items.find((it) => it.id === selectedItemId) || null : null);
const isUrlUsedInCurrentScene = (url) => state.items.some((it) => it.asset_url === url);
function getOtherReferencingSceneIds(url) {
    const set = otherSceneUsageMap.get(url);
    return set ? Array.from(set).filter((sid) => Number(sid) !== Number(editingSceneId)).sort((a, b) => a - b) : [];
}

function renderSceneSelector() {
    const sel = $('scene-select');
    if (!sel) return;
    sel.replaceChildren();
    const hasScenes = scenes.length > 0;
    sel.disabled = !hasScenes;
    $('btn-save-sync').disabled = saving || !hasScenes;
    $('btn-reset-scene').disabled = !hasScenes;
    $('btn-copy-url').disabled = !hasScenes;
    if (!hasScenes) {
        sel.appendChild(el('option', { value: '', text: t('scene_unselected') }));
        return;
    }
    scenes.forEach((sc) => {
        const slug = String(sc.slug || '').trim();
        const opt = el('option', {
            value: String(sc.id),
            text: formatBgSceneName(sc) + (slug ? ` (${slug})` : ` (#${sc.id})`),
        });
        if (Number(sc.id) === Number(editingSceneId)) opt.selected = true;
        sel.appendChild(opt);
    });
}

function renderQuota() {
    $('asset-usage-badge').textContent = String(assets.length);
    const hasLimit = quota.max_total_bytes > 0;
    $('quota-summary-text').textContent = hasLimit
        ? t('quota_limited', { used: formatBytes(quota.used_bytes), max: formatBytes(quota.max_total_bytes), count: quota.count })
        : t('quota_unlimited', { used: formatBytes(quota.used_bytes), count: quota.count });
    $('quota-bar-wrap').classList.toggle('hidden', !hasLimit);
    if (hasLimit) {
        $('quota-bar-fill').style.width = `${Math.min(100, Math.round((quota.used_bytes / quota.max_total_bytes) * 100))}%`;
    }
}

function renderAssetLibrary() {
    renderQuota();
    const grid = $('asset-grid');
    if (!grid) return;
    grid.replaceChildren();
    const filtered = assets.filter((a) => {
        const isIdle = !isUrlUsedInCurrentScene(a.url) && getOtherReferencingSceneIds(a.url).length === 0;
        if (assetFilter === 'upload') return a.source === 'upload';
        if (assetFilter === 'preset') return a.source === 'preset';
        if (assetFilter === 'idle') return a.source === 'upload' && isIdle;
        return true;
    });
    if (filtered.length === 0) {
        grid.appendChild(el('div', { className: 'empty-msg', text: t('assets_empty') }));
        return;
    }
    filtered.forEach((asset) => {
        const usedHere = isUrlUsedInCurrentScene(asset.url);
        const otherIds = getOtherReferencingSceneIds(asset.url);
        const [pillCls, pillKey] = asset.readonly
            ? ['mini-pill-preset', 'badge_preset']
            : usedHere ? ['mini-pill-used', 'badge_used_here']
            : otherIds.length > 0 ? ['mini-pill-other', 'badge_used_other']
            : ['mini-pill-idle', 'badge_idle'];
        const isVid = isVideoAsset(asset);
        const subText =
            asset.width > 0 && asset.height > 0
                ? `${asset.width}×${asset.height} · ${formatBytes(asset.size)}`
                : `${isVid ? 'VIDEO' : String(asset.format || '').toUpperCase()} · ${formatBytes(asset.size)}`;
        grid.appendChild(
            el('div', 'asset-card',
                el('div', 'asset-thumb-wrap',
                    createThumbMediaEl(asset.url, 'asset-thumb', asset.name, isVid),
                    el('div', 'asset-badges',
                        el('span', { className: 'mini-pill mono', text: String(asset.format || '').toUpperCase() }),
                        el('span', { className: `mini-pill ${pillCls}`, text: t(pillKey) })
                    )
                ),
                el('div', 'asset-meta',
                    el('div', { className: 'asset-name', text: asset.name, title: asset.name }),
                    el('div', { className: 'asset-sub mono', text: subText }),
                    el('div', 'asset-actions',
                        el('button', { type: 'button', className: 'asset-btn', text: t('btn_add_to_stage'), dataset: { action: 'asset-add', assetId: asset.id } }),
                        !asset.readonly && el('button', { type: 'button', className: 'asset-btn asset-btn-del', text: t('btn_delete_asset'), dataset: { action: 'asset-del', assetId: asset.id } })
                    )
                )
            )
        );
    });
}

function renderModeControls() {
    const isSlideshow = state.mode === 'slideshow';
    $('btn-mode-stack').classList.toggle('active', !isSlideshow);
    $('btn-mode-slideshow').classList.toggle('active', isSlideshow);
    $('slideshow-bar').classList.toggle('hidden', !isSlideshow);
    if (document.activeElement !== $('input-slide-interval')) $('input-slide-interval').value = String(state.slideshow.interval_sec);
    if (document.activeElement !== $('input-slide-transition')) $('input-slide-transition').value = String(state.slideshow.transition_ms);
    $('btn-slide-toggle').textContent = previewSlidePlaying ? t('btn_slide_pause') : t('btn_slide_play');
}

function renderGlobalStyleControls() {
    const parsed = parseRgbaOrHex(state.style.bg_color);
    $('chk-bg-transparent').checked = parsed.transparent;
    $('input-bg-color').disabled = parsed.transparent;
    $('input-bg-alpha').disabled = parsed.transparent;
    $('input-bg-color').value = parsed.hex;
    $('input-bg-alpha').value = String(parsed.transparent ? 1 : parsed.alpha);
    $('val-bg-alpha').textContent = parsed.transparent ? t('lbl_transparent') : `${Math.round(parsed.alpha * 100)}%`;
    $('input-global-brightness').value = String(state.style.brightness);
    $('val-global-brightness').textContent = `${Math.round(state.style.brightness * 100)}%`;
    $('input-global-opacity').value = String(state.style.opacity);
    $('val-global-opacity').textContent = `${Math.round(state.style.opacity * 100)}%`;
    $('input-global-radius').value = String(state.style.border_radius);
    $('val-global-radius').textContent = `${state.style.border_radius}px`;
}

function clearPreviewSlideTimer() {
    if (previewSlideTimer !== null) {
        clearInterval(previewSlideTimer);
        previewSlideTimer = null;
    }
}

function applyPreviewLayerStyle(node, item, idx, isSlideshow, isActiveSlide, transitionMs) {
    node.mediaEl.style.objectFit = item.fit;
    const hasTx = Math.abs(item.offset_x) > 0.001 || Math.abs(item.offset_y) > 0.001 || Math.abs(item.scale - 1) > 0.001;
    node.mediaEl.style.transform = hasTx ? `translate(${item.offset_x}%, ${item.offset_y}%) scale(${item.scale})` : '';
    node.mediaEl.style.filter = item.blur > 0.01 ? `blur(${item.blur}px)` : '';
    node.wrapEl.style.transition = isSlideshow && transitionMs > 0 ? `opacity ${transitionMs}ms ease` : 'none';
    node.wrapEl.style.zIndex = isSlideshow ? (isActiveSlide ? '2' : '1') : String(idx + 1);
    node.wrapEl.style.opacity = isSlideshow ? (isActiveSlide ? String(item.opacity) : '0') : String(item.opacity);
    if (node.isVideo) {
        const shouldPlay = !isSlideshow || isActiveSlide;
        if (shouldPlay) {
            if (node.mediaEl.paused) node.mediaEl.play().catch(() => {});
        } else if (!node.mediaEl.paused) {
            node.mediaEl.pause();
        }
    }
}

function renderPreviewStage() {
    const stageEl = $('preview-stage');
    if (!stageEl) return;
    const { style, mode, slideshow } = state;
    stageEl.style.backgroundColor = style.bg_color;
    stageEl.style.opacity = String(style.opacity);
    stageEl.style.borderRadius = style.border_radius > 0 ? `${style.border_radius}px` : '';
    stageEl.style.filter = Math.abs(style.brightness - 1) > 0.001 ? `brightness(${style.brightness})` : '';

    const enabledItems = state.items.filter((it) => it.enabled);
    const isSlideshow = mode === 'slideshow';
    $('preview-empty-hint').classList.toggle('hidden', !(enabledItems.length === 0 && style.bg_color === 'transparent'));

    if (isSlideshow) {
        if (!previewSlideId || !enabledItems.some((it) => it.id === previewSlideId)) {
            previewSlideId = enabledItems.length > 0 ? enabledItems[0].id : null;
        }
        const curIdx = enabledItems.findIndex((it) => it.id === previewSlideId);
        $('slide-indicator').textContent = enabledItems.length > 0 ? `${curIdx + 1} / ${enabledItems.length}` : '0 / 0';
    } else {
        previewSlideId = null;
    }

    const nextIds = new Set();
    enabledItems.forEach((item, i) => {
        nextIds.add(item.id);
        const wantVideo = isVideoAsset(item.asset_url);
        let node = previewNodes.get(item.id);
        if (!node || node.isVideo !== wantVideo) {
            if (node) disposePreviewNode(node);
            const mediaEl = createPreviewMediaEl(item.asset_url, wantVideo);
            const wrapEl = el('div', 'preview-layer', mediaEl);
            stageEl.appendChild(wrapEl);
            node = { wrapEl, mediaEl, src: item.asset_url, isVideo: wantVideo };
            previewNodes.set(item.id, node);
        } else if (node.src !== item.asset_url) {
            node.src = item.asset_url;
            node.mediaEl.src = item.asset_url;
            if (node.isVideo) node.mediaEl.load();
        }
        applyPreviewLayerStyle(node, item, i, isSlideshow, isSlideshow && item.id === previewSlideId, slideshow.transition_ms);
    });

    previewNodes.forEach((node, id) => {
        if (!nextIds.has(id)) {
            disposePreviewNode(node);
            previewNodes.delete(id);
        }
    });

    clearPreviewSlideTimer();
    if (isSlideshow && previewSlidePlaying && enabledItems.length > 1) {
        previewSlideTimer = setInterval(advancePreviewSlide, Math.max(1000, Math.round(slideshow.interval_sec * 1000)));
    }
}

function advancePreviewSlide() {
    const enabledItems = state.items.filter((it) => it.enabled);
    if (enabledItems.length <= 1) return;
    const curIdx = enabledItems.findIndex((it) => it.id === previewSlideId);
    previewSlideId = enabledItems[curIdx >= 0 ? (curIdx + 1) % enabledItems.length : 0].id;
    renderPreviewStage();
}

function renderLayerList() {
    $('layer-count-badge').textContent = String(state.items.length);
    const listEl = $('layer-list');
    if (!listEl) return;
    listEl.replaceChildren();
    if (state.items.length === 0) {
        listEl.appendChild(el('div', { className: 'empty-msg', text: t('layers_empty') }));
        return;
    }
    for (let idx = state.items.length - 1; idx >= 0; idx--) {
        const item = state.items[idx];
        const cls = ['layer-row', item.id === selectedItemId && 'selected', !item.enabled && 'disabled'].filter(Boolean).join(' ');
        listEl.appendChild(
            el('div', { className: cls, draggable: 'true', dataset: { action: 'layer-select', itemId: item.id } },
                createThumbMediaEl(item.asset_url, 'layer-thumb', '', isVideoAsset(item.asset_url)),
                el('div', 'layer-info',
                    el('div', { className: 'layer-name', text: item.name || `#${idx + 1}` }),
                    el('div', { className: 'layer-sub mono', text: `#${idx + 1} · ${t('fit_' + item.fit)} · ${Math.round(item.opacity * 100)}%` })
                ),
                el('div', 'layer-btns',
                    el('button', { type: 'button', className: 'icon-btn', text: '↑', disabled: idx === state.items.length - 1, dataset: { action: 'layer-up', idx } }),
                    el('button', { type: 'button', className: 'icon-btn', text: '↓', disabled: idx === 0, dataset: { action: 'layer-down', idx } }),
                    el('button', { type: 'button', className: `icon-btn${item.enabled ? '' : ' off'}`, text: item.enabled ? '●' : '○', dataset: { action: 'layer-toggle', itemId: item.id } }),
                    el('button', { type: 'button', className: 'icon-btn icon-btn-danger', text: '×', dataset: { action: 'layer-del', itemId: item.id } })
                )
            )
        );
    }
}

function renderInspector() {
    const item = getSelectedItem();
    $('inspector-empty').classList.toggle('hidden', Boolean(item));
    $('inspector-form').classList.toggle('hidden', !item);
    if (!item) return;
    if (document.activeElement !== $('insp-name')) $('insp-name').value = item.name;
    ['cover', 'contain', 'fill'].forEach((f) => $(`btn-fit-${f}`).classList.toggle('active', item.fit === f));
    $('insp-offset-x').value = String(item.offset_x);
    if (document.activeElement !== $('insp-offset-x-num')) $('insp-offset-x-num').value = String(item.offset_x);
    $('insp-offset-y').value = String(item.offset_y);
    if (document.activeElement !== $('insp-offset-y-num')) $('insp-offset-y-num').value = String(item.offset_y);
    $('insp-scale').value = String(item.scale);
    if (document.activeElement !== $('insp-scale-num')) $('insp-scale-num').value = String(item.scale);
    $('insp-opacity').value = String(item.opacity);
    $('val-insp-opacity').textContent = `${Math.round(item.opacity * 100)}%`;
    $('insp-blur').value = String(item.blur);
    $('val-insp-blur').textContent = `${item.blur}px`;
}

function renderAll() {
    renderModeControls();
    renderGlobalStyleControls();
    renderPreviewStage();
    renderLayerList();
    renderInspector();
    renderAssetLibrary();
}

function markMutated() {
    setDirty(true);
    renderAll();
}

function addAssetAsLayer(asset) {
    if (state.items.length >= MAX_ITEMS) return showToast(t('toast_max_items', { max: MAX_ITEMS }), 'warn');
    const safeUrl = Dambo.assets.url(asset.url);
    if (!safeUrl) return;
    const newItem = {
        id: generateItemId(),
        name: String(asset.name || 'Image').slice(0, 128),
        asset_url: safeUrl,
        enabled: true,
        fit: asset.name && /frame|border/i.test(asset.name) ? 'fill' : 'cover',
        offset_x: 0, offset_y: 0, scale: 1, opacity: 1, blur: 0,
    };
    state.items.push(newItem);
    selectedItemId = newItem.id;
    if (state.mode === 'slideshow') previewSlideId = newItem.id;
    markMutated();
    showToast(t('toast_added_layer', { name: newItem.name }), 'ok');
}

function moveLayer(fromIdx, toIdx) {
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= state.items.length || toIdx >= state.items.length) return;
    const [moved] = state.items.splice(fromIdx, 1);
    state.items.splice(toIdx, 0, moved);
    markMutated();
}

function removeLayer(id) {
    const idx = state.items.findIndex((it) => it.id === id);
    if (idx === -1) return;
    state.items.splice(idx, 1);
    if (selectedItemId === id) {
        selectedItemId = state.items.length > 0 ? state.items[Math.min(idx, state.items.length - 1)].id : null;
    }
    markMutated();
}

function duplicateSelectedLayer() {
    const src = getSelectedItem();
    if (!src) return;
    if (state.items.length >= MAX_ITEMS) return showToast(t('toast_max_items', { max: MAX_ITEMS }), 'warn');
    const copy = { ...src, id: generateItemId(), name: `${src.name} (Copy)`.slice(0, 128) };
    state.items.push(copy);
    selectedItemId = copy.id;
    markMutated();
}

async function refreshOtherScenesUsage() {
    const allIds = scenes.map((s) => Number(s.id)).filter((id) => id > 0);
    const results = await Promise.all(
        allIds.map((sid) =>
            Dambo.config.getForScene(sid, 'items').then(
                (items) => ({ sid, items: Array.isArray(items) ? items : [] }),
                () => ({ sid, items: [] })
            )
        )
    );
    const map = new Map();
    results.forEach(({ sid, items }) => {
        items.forEach((it) => {
            const url = Dambo.assets.url(it && it.asset_url);
            if (!url) return;
            if (!map.has(url)) map.set(url, new Set());
            map.get(url).add(sid);
        });
    });
    otherSceneUsageMap = map;
    renderAssetLibrary();
}

async function loadAssets() {
    try {
        const resp = await Dambo.assets.list();
        assets = (resp && Array.isArray(resp.assets) ? resp.assets : []).slice();
        if (resp && resp.quota) quota = resp.quota;
        renderAssetLibrary();
    } catch (err) {
        showToast(String((err && err.message) || err), 'danger');
    }
}

async function loadSceneConfig(sceneId) {
    editingSceneId = Math.max(0, Math.floor(Number(sceneId || 0)));
    const matched = findSceneByRef(scenes, editingSceneId);
    updateUrlSceneParam(getSceneKey(matched) || (editingSceneId > 0 ? String(editingSceneId) : '0'));
    renderSceneSelector();
    if (editingSceneId <= 0) {
        state = normalizeConfig({});
        selectedItemId = null;
        previewSlideId = null;
        setDirty(false);
        return renderAll();
    }
    try {
        const cfg = await Dambo.config.getForScene(editingSceneId);
        state = normalizeConfig(cfg);
        selectedItemId = state.items.length > 0 ? state.items[state.items.length - 1].id : null;
        previewSlideId = null;
        setDirty(false);
        renderAll();
    } catch (err) {
        showToast(String((err && err.message) || err), 'danger');
    }
}

async function saveConfig() {
    if (saving || editingSceneId <= 0) return;
    saving = true;
    $('btn-save-sync').disabled = true;
    $('ui-save-btn-text').textContent = t('btn_saving');
    try {
        await Dambo.config.setForScene(editingSceneId, {
            mode: state.mode, items: state.items, slideshow: state.slideshow, style: state.style,
        });
        setDirty(false);
        showToast(t('toast_saved', { scene: currentSceneDisplayName() }), 'ok');
        refreshOtherScenesUsage();
    } catch (err) {
        if (err && err.status === 401) return handleAuthRetry(saveConfig);
        showToast(t('toast_save_failed', { error: (err && err.message) || String(err) }), 'danger');
    } finally {
        saving = false;
        $('btn-save-sync').disabled = scenes.length === 0;
        $('ui-save-btn-text').textContent = t('btn_save');
    }
}

async function resetCurrentScene() {
    if (!window.confirm(t('confirm_reset_scene'))) return;
    try {
        await Dambo.config.reset();
        showToast(t('toast_reset_ok', { scene: currentSceneDisplayName() }), 'ok');
        await loadSceneConfig(editingSceneId);
        refreshOtherScenesUsage();
    } catch (err) {
        if (err && err.status === 401) return handleAuthRetry(resetCurrentScene);
        showToast(String((err && err.message) || err), 'danger');
    }
}

async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    const dropzone = $('upload-dropzone');
    dropzone.classList.add('uploading');
    let uploadedCount = 0;
    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        $('ui-drop-title').textContent = t('drop_uploading', { done: i + 1, total: files.length });
        try {
            const resp = await Dambo.assets.upload(file, { name: file.name });
            uploadedCount++;
            if (resp && resp.quota) quota = resp.quota;
        } catch (err) {
            if (err && err.status === 401) {
                dropzone.classList.remove('uploading');
                $('ui-drop-title').textContent = t('drop_title');
                const remaining = files.slice(i);
                return handleAuthRetry(() => uploadFiles(remaining));
            }
            showToast(t('toast_upload_failed', { name: file.name, error: (err && err.message) || String(err) }), 'danger');
        }
    }
    dropzone.classList.remove('uploading');
    $('ui-drop-title').textContent = t('drop_title');
    if (uploadedCount > 0) {
        showToast(t('toast_uploaded', { count: uploadedCount }), 'ok');
        loadAssets();
    }
}

async function handleDeleteAsset(asset) {
    const refNames = [];
    if (isUrlUsedInCurrentScene(asset.url)) refNames.push(currentSceneDisplayName());
    getOtherReferencingSceneIds(asset.url).forEach((sid) => {
        refNames.push(formatBgSceneName(scenes.find((s) => Number(s.id) === sid) || { id: sid }));
    });
    const promptText = refNames.length > 0
        ? t('confirm_delete_used', { name: asset.name, scenes: refNames.join(', ') })
        : t('confirm_delete_idle', { name: asset.name });
    if (!window.confirm(promptText)) return;
    try {
        const resp = await Dambo.assets.remove(asset.id);
        if (resp && resp.quota) quota = resp.quota;
        const beforeLen = state.items.length;
        state.items = state.items.filter((it) => it.asset_url !== asset.url);
        if (state.items.length !== beforeLen) {
            if (selectedItemId && !state.items.some((it) => it.id === selectedItemId)) {
                selectedItemId = state.items.length > 0 ? state.items[state.items.length - 1].id : null;
            }
            setDirty(true);
        }
        showToast(t('toast_deleted_asset', { name: asset.name }), 'ok');
        await loadAssets();
        renderAll();
    } catch (err) {
        if (err && err.status === 401) return handleAuthRetry(() => handleDeleteAsset(asset));
        showToast(t('toast_delete_failed', { error: (err && err.message) || String(err) }), 'danger');
    }
}

function bindEvents() {
    delegateActions($('bg-manage-root'), {
        'copy-url': () => {
            if (editingSceneId <= 0) return;
            const matched = findSceneByRef(scenes, editingSceneId);
            const url = Dambo.scene.appendToUrl((window.location?.origin || '') + '/background/', getSceneKey(matched) || editingSceneId);
            copyToClipboard(url).then(
                () => showToast(t('toast_copied_url', { url }), 'ok'),
                () => showToast(t('toast_copy_failed'), 'danger')
            );
        },
        'reset-scene': resetCurrentScene,
        save: saveConfig,
        filter: (btn) => {
            assetFilter = btn.dataset.filter || 'all';
            document.querySelectorAll('.filter-tab').forEach((b) => b.classList.toggle('active', b === btn));
            renderAssetLibrary();
        },
        'asset-add': (btn) => {
            const asset = assets.find((a) => a.id === btn.dataset.assetId);
            if (asset) addAssetAsLayer(asset);
        },
        'asset-del': (btn) => {
            const asset = assets.find((a) => a.id === btn.dataset.assetId);
            if (asset) handleDeleteAsset(asset);
        },
        mode: (btn) => {
            const nextMode = btn.dataset.mode === 'slideshow' ? 'slideshow' : 'stack';
            if (state.mode !== nextMode) { state.mode = nextMode; markMutated(); }
        },
        aspect: (btn) => {
            previewAspect = btn.dataset.aspect === '9x16' ? '9x16' : '16x9';
            $('btn-aspect-16x9').classList.toggle('active', previewAspect === '16x9');
            $('btn-aspect-9x16').classList.toggle('active', previewAspect === '9x16');
            $('preview-frame').classList.remove('aspect-16x9', 'aspect-9x16');
            $('preview-frame').classList.add('aspect-' + previewAspect);
        },
        pbg: (btn) => {
            previewBg = btn.dataset.pbg || 'checker';
            ['checker', 'dark', 'light'].forEach((k) => $(`btn-pbg-${k}`).classList.toggle('active', k === previewBg));
            $('preview-frame').classList.remove('pbg-checker', 'pbg-dark', 'pbg-light');
            $('preview-frame').classList.add('pbg-' + previewBg);
        },
        'slide-toggle': () => { previewSlidePlaying = !previewSlidePlaying; renderModeControls(); renderPreviewStage(); },
        'slide-next': advancePreviewSlide,
        'layer-select': (row) => {
            const item = state.items.find((it) => it.id === row.dataset.itemId);
            if (!item) return;
            selectedItemId = item.id;
            if (state.mode === 'slideshow' && item.enabled) { previewSlideId = item.id; renderPreviewStage(); }
            renderLayerList();
            renderInspector();
        },
        'layer-up': (btn, ev) => { ev.stopPropagation(); const i = Number(btn.dataset.idx); moveLayer(i, i + 1); },
        'layer-down': (btn, ev) => { ev.stopPropagation(); const i = Number(btn.dataset.idx); moveLayer(i, i - 1); },
        'layer-toggle': (btn, ev) => {
            ev.stopPropagation();
            const item = state.items.find((it) => it.id === btn.dataset.itemId);
            if (item) { item.enabled = !item.enabled; markMutated(); }
        },
        'layer-del': (btn, ev) => { ev.stopPropagation(); removeLayer(btn.dataset.itemId); },
        fit: (btn) => {
            const item = getSelectedItem();
            if (item) { item.fit = btn.dataset.fit || 'cover'; markMutated(); }
        },
        'insp-reset': () => {
            const item = getSelectedItem();
            if (!item) return;
            Object.assign(item, { offset_x: 0, offset_y: 0, scale: 1, opacity: 1, blur: 0 });
            markMutated();
        },
        'insp-dup': duplicateSelectedLayer,
        'insp-del': () => { if (selectedItemId) removeLayer(selectedItemId); },
    });

    $('scene-select').addEventListener('change', (ev) => {
        const nextId = Number(ev.target.value || 0);
        if (nextId === editingSceneId) return;
        if (dirty && !window.confirm(t('confirm_unsaved_switch'))) {
            ev.target.value = String(editingSceneId);
            return;
        }
        loadSceneConfig(nextId);
    });

    // Dropzone & File picker
    const dropzone = $('upload-dropzone');
    const fileInput = $('asset-file-input');
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fileInput.click(); }
    });
    fileInput.addEventListener('change', () => {
        if (fileInput.files?.length) { uploadFiles(fileInput.files); fileInput.value = ''; }
    });
    dropzone.addEventListener('dragover', (ev) => { ev.preventDefault(); dropzone.classList.add('drag-over'); });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
    dropzone.addEventListener('drop', (ev) => {
        ev.preventDefault();
        dropzone.classList.remove('drag-over');
        if (ev.dataTransfer?.files?.length) uploadFiles(ev.dataTransfer.files);
    });

    // Delegated drag-reorder on layer list
    const listEl = $('layer-list');
    listEl.addEventListener('dragstart', (ev) => {
        const row = ev.target.closest?.('.layer-row');
        if (!row) return;
        draggingLayerId = row.dataset.itemId;
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', draggingLayerId); }
    });
    listEl.addEventListener('dragover', (ev) => {
        const row = ev.target.closest?.('.layer-row');
        if (!row) return;
        ev.preventDefault();
        if (draggingLayerId && draggingLayerId !== row.dataset.itemId) row.classList.add('drag-over');
    });
    listEl.addEventListener('dragleave', (ev) => {
        const row = ev.target.closest?.('.layer-row');
        if (row) row.classList.remove('drag-over');
    });
    listEl.addEventListener('drop', (ev) => {
        const row = ev.target.closest?.('.layer-row');
        if (!row) return;
        ev.preventDefault();
        row.classList.remove('drag-over');
        const targetId = row.dataset.itemId;
        if (draggingLayerId && draggingLayerId !== targetId) {
            const fromIdx = state.items.findIndex((it) => it.id === draggingLayerId);
            const toIdx = state.items.findIndex((it) => it.id === targetId);
            if (fromIdx !== -1 && toIdx !== -1) moveLayer(fromIdx, toIdx);
        }
        draggingLayerId = null;
    });
    listEl.addEventListener('dragend', () => { draggingLayerId = null; });

    // Slideshow & global style inputs
    $('input-slide-interval').addEventListener('input', (ev) => {
        state.slideshow.interval_sec = roundTo(clamp(ev.target.value, 1, 3600, state.slideshow.interval_sec), 1);
        setDirty(true);
        renderPreviewStage();
    });
    $('input-slide-transition').addEventListener('input', (ev) => {
        state.slideshow.transition_ms = Math.round(clamp(ev.target.value, 0, 5000, state.slideshow.transition_ms));
        setDirty(true);
        renderPreviewStage();
    });

    const syncBackdrop = () => {
        state.style.bg_color = hexAndAlphaToCss($('input-bg-color').value || '#0f172a', clamp($('input-bg-alpha').value, 0, 1, 1), Boolean($('chk-bg-transparent').checked));
        setDirty(true);
        renderGlobalStyleControls();
        renderPreviewStage();
    };
    $('chk-bg-transparent').addEventListener('change', () => {
        if (!$('chk-bg-transparent').checked && Number($('input-bg-alpha').value) <= 0.01) $('input-bg-alpha').value = '1';
        syncBackdrop();
    });
    $('input-bg-color').addEventListener('input', syncBackdrop);
    $('input-bg-alpha').addEventListener('input', syncBackdrop);

    $('input-global-brightness').addEventListener('input', (ev) => {
        state.style.brightness = roundTo(clamp(ev.target.value, 0, 2, 1), 3);
        setDirty(true); renderGlobalStyleControls(); renderPreviewStage();
    });
    $('input-global-opacity').addEventListener('input', (ev) => {
        state.style.opacity = roundTo(clamp(ev.target.value, 0, 1, 1), 3);
        setDirty(true); renderGlobalStyleControls(); renderPreviewStage();
    });
    $('input-global-radius').addEventListener('input', (ev) => {
        state.style.border_radius = Math.round(clamp(ev.target.value, 0, 200, 0));
        setDirty(true); renderGlobalStyleControls(); renderPreviewStage();
    });

    // Inspector inputs
    $('insp-name').addEventListener('input', (ev) => {
        const item = getSelectedItem();
        if (item) { item.name = ev.target.value.slice(0, 128); setDirty(true); renderLayerList(); }
    });
    const bindPaired = (rId, nId, prop, min, max, dec) => {
        const rEl = $(rId), nEl = $(nId);
        rEl.addEventListener('input', () => {
            const item = getSelectedItem();
            if (!item) return;
            item[prop] = roundTo(clamp(rEl.value, min, max, item[prop]), dec);
            nEl.value = String(item[prop]);
            setDirty(true); renderPreviewStage();
        });
        nEl.addEventListener('input', () => {
            const item = getSelectedItem();
            const parsed = Number(nEl.value);
            if (!item || !Number.isFinite(parsed)) return;
            item[prop] = roundTo(clamp(parsed, min, max, item[prop]), dec);
            rEl.value = String(item[prop]);
            setDirty(true); renderPreviewStage();
        });
    };
    bindPaired('insp-offset-x', 'insp-offset-x-num', 'offset_x', -100, 100, 2);
    bindPaired('insp-offset-y', 'insp-offset-y-num', 'offset_y', -100, 100, 2);
    bindPaired('insp-scale', 'insp-scale-num', 'scale', 0.1, 5, 3);

    $('insp-opacity').addEventListener('input', (ev) => {
        const item = getSelectedItem();
        if (!item) return;
        item.opacity = roundTo(clamp(ev.target.value, 0, 1, 1), 3);
        $('val-insp-opacity').textContent = `${Math.round(item.opacity * 100)}%`;
        setDirty(true); renderPreviewStage(); renderLayerList();
    });
    $('insp-blur').addEventListener('input', (ev) => {
        const item = getSelectedItem();
        if (!item) return;
        item.blur = roundTo(clamp(ev.target.value, 0, 60, 0), 2);
        $('val-insp-blur').textContent = `${item.blur}px`;
        setDirty(true); renderPreviewStage();
    });

    window.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveConfig(); }
    });
    window.addEventListener('beforeunload', clearPreviewSlideTimer);
}

async function bootstrap() {
    bindEvents();
    i18n.applyLocale();
    syncLocaleUI();
    try {
        const resp = await Dambo.scene.list();
        scenes = (resp && Array.isArray(resp.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
        const urlRef = (Dambo.scene && typeof Dambo.scene.key === 'string' && Dambo.scene.key) || (Dambo.scene && Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
        const urlMatched = findSceneByRef(scenes, urlRef);
        const activeId = Number((resp && resp.active_scene) || 0);
        if (urlMatched) editingSceneId = Number(urlMatched.id);
        else if (activeId > 0 && scenes.some((s) => Number(s.id) === activeId)) editingSceneId = activeId;
        else editingSceneId = scenes.length > 0 ? Number(scenes[0].id) : 0;
    } catch (_) {
        scenes = [];
        editingSceneId = 0;
    }
    renderSceneSelector();
    await Promise.all([loadAssets(), loadSceneConfig(editingSceneId)]);
    refreshOtherScenesUsage();
}

bootstrap();
