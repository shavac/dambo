import { copyToClipboard, createAuthModalController, createToast, delegateActions, SCENE_PRESET_LABELS } from '/sdk/shared/manage-kit.js';
import { createIcon } from '/sdk/shared/icons.js';
import {
    DEFAULT_WIDTH, DEFAULT_HEIGHT, MIN_LAYER_SIZE, MIN_CANVAS_RES, MAX_CANVAS_RES,
    ALLOWED_BLEND_MODES, FILTER_DEFAULTS, isSelfCanvasId, sceneUrlKey, findSceneByRef,
    normalizeLayerFilters, buildLayerFilterCss, normalizeLayout,
} from './shared.js';

const { el, clamp, roundTo, normalizeHexColor, resolveLocale } = Dambo.utils;
const $ = (id) => document.getElementById(id);
const setText = (id, text) => { const n = $(id); if (n) n.textContent = text; };

const LOCALE_KEY = 'dambo_admin_locale';
const GRID_STEP = 10, CENTER_SNAP_THRESHOLD = 8, MAX_LAYERS = 64;
const RESOLUTIONS = { landscape: { width: 1920, height: 1080 }, portrait: { width: 1080, height: 1920 } };
const SCENE_COLORS = ['#38bdf8', '#a855f7', '#fb7185', '#f59e0b', '#10b981', '#6366f1', '#ef4444', '#facc15', '#ec4899', '#14b8a6'];

const I18N = {
    page_title: ['场景画布 · 直播场景与可视化编排台', 'Scene Canvas · Live Scene & Layout Manager', 'シーンキャンバス · 配信シーン管理と編集'],
    brand_title: ['场景画布', 'Scene Canvas', 'シーンキャンバス'],
    scene_label: ['直播场景', 'Live Scene', '配信シーン'],
    btn_scene_create: ['新建', 'New', '新規'], btn_scene_edit: ['编辑', 'Edit', '編集'], btn_scene_delete: ['删除', 'Delete', '削除'],
    scene_name_placeholder: ['场景名称…', 'Scene name…', 'シーン名…'],
    scene_slug_placeholder: ['英文标识 (如 chat)', 'Slug (e.g. chat)', '英字ID (例: chat)'],
    create_scene_title: ['新建直播场景', 'New Live Scene', '新規配信シーンを作成'],
    create_scene_desc: ['输入场景名称与英文标识，系统自动分配最小未使用正整数 ID，初始沿用 canvas 默认画布配置。', 'Enter a display name and optional URL-safe slug. The smallest unused positive integer ID is assigned automatically.', '表示名と英字IDを入力します。未使用の最小正整数IDが自動割当されます。'],
    edit_scene_title: ['编辑直播场景', 'Edit Live Scene', '配信シーンを編集'],
    edit_scene_desc: ['修改当前直播场景的显示名称与英文标识，保存后同步更新场景链接。', 'Update the display name and English slug for the current live scene.', '現在の配信シーンの表示名と英字IDを編集します。'],
    scene_modal_name_label: ['场景名称', 'Scene Name', 'シーン名'],
    scene_modal_slug_label: ['英文标识 (Slug)', 'English Slug', '英字ID (Slug)'],
    scene_modal_color_label: ['场景主题色', 'Scene Color', 'シーンテーマカラー'],
    scene_modal_slug_hint: ['须以英文字母开头，仅限字母、数字、-、_（1–32 字符，唯一且选填）', 'Must start with a letter; letters, digits, -, _ only (1–32 chars, unique, optional)', '英字で始まり、英数字・-・_のみ（1〜32文字・重複不可・任意）'],
    create_scene_submit: ['确认创建', 'Create Scene', '作成する'], edit_scene_submit: ['保存修改', 'Save Changes', '変更を保存'],
    res_label: ['分辨率', 'Resolution', '解像度'],
    res_landscape: ['16:9 (1920×1080)', '16:9 (1920×1080)', '16:9 (1920×1080)'],
    res_portrait: ['9:16 (1080×1920)', '9:16 (1080×1920)', '9:16 (1080×1920)'],
    res_custom_w_tip: ['自定义场景宽度 (320–7680)', 'Custom scene width (320–7680)', 'カスタム幅 (320–7680)'],
    res_custom_h_tip: ['自定义场景高度 (320–7680)', 'Custom scene height (320–7680)', 'カスタム高さ (320–7680)'],
    snap_text: ['网格吸附 (10px)', 'Grid Snap (10px)', 'グリッド吸着 (10px)'],
    bg_label: ['预览底色', 'Preview BG', 'プレビュー背景'],
    bg_checker: ['棋盘格', 'Checker', '市松模様'], bg_dark: ['深色底', 'Dark', 'ダーク'], bg_light: ['浅色底', 'Light', 'ライト'],
    btn_copy_locked: ['复制本场景浏览器源', 'Copy Scene Browser Source', 'このシーンのブラウザソースをコピー'],
    btn_copy_locked_tip: ['始终展示本场景画布，适合粘贴到直播姬 / OBS 的独立场景中', 'Always renders this scene canvas; ideal for dedicated LiveHime / OBS scenes', 'このシーンを表示します（LiveHime / OBS の個別シーンに最適）'],
    btn_copy_follow: ['复制随动浏览器源', 'Copy Follow Browser Source', '連動ブラウザソースをコピー'],
    btn_copy_follow_tip: ['随 Dambo 主控切换场景自动切换对应画布', 'Automatically switches canvas when the active scene changes in Dambo', 'Dambo メインパネルのシーン切替に合わせて自動で切り替わります'],
    btn_save: ['保存并同步', 'Save & Sync', '保存して同期'], btn_saving: ['保存中…', 'Saving…', '保存中…'],
    plugins_title: ['插件库', 'Plugin Library', 'プラグイン一覧'],
    plugins_hint: ['点击插件添加到画布（支持多实例，已排除 canvas）', 'Click to add layer (multi-instance supported; canvas excluded)', 'クリックしてレイヤー追加（複数追加可・canvasは除外）'],
    plugin_add: ['+ 添加', '+ Add', '+ 追加'], plugins_empty: ['暂无可添加的子插件', 'No available child plugins', '追加可能なプラグインがありません'],
    layers_title: ['图层列表', 'Layers', 'レイヤー一覧'],
    layers_hint: ['拖拽行排序调整 z-index（上方图层在前）', 'Drag rows to reorder z-index (top renders in front)', 'ドラッグで重なり順（z-index）を変更'],
    layers_empty: ['当前场景暂无图层，点击上方插件即可添加', 'No layers in this scene yet. Click a plugin above to add one.', 'レイヤーがありません。上のプラグインをクリックして追加してください。'],
    stage_kbd_hint: ['方向键 1px · Shift+方向键 10px · Ctrl+S 保存', 'Arrows 1px · Shift+Arrows 10px · Ctrl+S Save', '矢印 1px · Shift+矢印 10px · Ctrl+S 保存'],
    no_business_scenes: ['暂无可用直播场景，请点击上方「新建」创建一个直播场景。', 'No live scenes available. Click "New" above to create one.', '利用可能な配信シーンがありません。上の「新規」から作成してください。'],
    inspector_title: ['属性检查器', 'Inspector', 'インスペクター'],
    insp_empty_title: ['未选中图层', 'No Layer Selected', 'レイヤー未選択'],
    insp_empty_desc: ['点击左侧插件添加图层，或在舞台中点选图层以精确调整位置、尺寸、缩放、不透明度与参数模式。', 'Add a plugin from the left or click a layer on stage to edit geometry, scale, opacity, and parameter mode.', '左のプラグインから追加するか、ステージ上のレイヤーを選択して調整します。'],
    lbl_name: ['图层名称', 'Layer Name', 'レイヤー名'], lbl_plugin: ['来源插件', 'Plugin', 'プラグイン'],
    lbl_use_default: ['使用插件默认参数', 'Use Plugin Default Params', 'プラグインのデフォルト設定を使用'],
    btn_insp_open_plugin_config: ['配置此插件参数 ↗', 'Configure Plugin Params ↗', 'プラグイン設定を開く ↗'],
    lbl_w: ['宽度 (W)', 'Width (W)', '幅 (W)'], lbl_h: ['高度 (H)', 'Height (H)', '高さ (H)'],
    lbl_scale: ['缩放 (Scale)', 'Scale', '拡大率 (Scale)'], lbl_opacity: ['不透明度', 'Opacity', '不透明度'],
    lbl_visible: ['显示图层', 'Visible', '表示'], lbl_locked: ['锁定位置', 'Locked', 'ロック'],
    lbl_filters: ['图层滤镜', 'Layer Filters', 'レイヤーフィルター'], lbl_filter_enabled: ['启用滤镜', 'Enable Filters', 'フィルター有効化'],
    btn_filter_reset: ['重置', 'Reset', 'リセット'],
    filter_badge_on: ['已启用 · {count}', 'On · {count}', '有効 · {count}'], filter_badge_enabled: ['已启用', 'On', '有効'],
    preset_none: ['原画', 'Original', 'オリジナル'], preset_soft: ['柔光', 'Soft Glow', 'ソフト'], preset_mono: ['黑白', 'B&W', 'モノクロ'],
    preset_retro: ['复古', 'Retro', 'レトロ'], preset_vivid: ['鲜艳', 'Vivid', '鮮やか'], preset_shadow: ['投影', 'Drop Shadow', '影付き'],
    lbl_filter_blend: ['混合模式', 'Blend Mode', '描画モード'],
    blend_normal: ['正常 (Normal)', 'Normal', '通常 (Normal)'], blend_screen: ['滤色 (Screen)', 'Screen', 'スクリーン (Screen)'],
    blend_multiply: ['正片叠底 (Multiply)', 'Multiply', '乗算 (Multiply)'], blend_overlay: ['叠加 (Overlay)', 'Overlay', 'オーバーレイ (Overlay)'],
    blend_lighten: ['变亮 (Lighten)', 'Lighten', '比較(明) (Lighten)'], blend_darken: ['变暗 (Darken)', 'Darken', '比較(暗) (Darken)'],
    blend_color_dodge: ['颜色减淡 (Color Dodge)', 'Color Dodge', '覆い焼き (Color Dodge)'],
    lbl_flt_brightness: ['亮度', 'Brightness', '明るさ'], lbl_flt_contrast: ['对比度', 'Contrast', 'コントラスト'],
    lbl_flt_saturate: ['饱和度', 'Saturation', '彩度'], lbl_flt_hue: ['色相旋转', 'Hue Rotate', '色相回転'],
    lbl_flt_blur: ['高斯模糊', 'Gaussian Blur', 'ぼかし'], lbl_flt_grayscale: ['灰度', 'Grayscale', 'グレースケール'],
    lbl_flt_sepia: ['怀旧', 'Sepia', 'セピア'], lbl_flt_invert: ['反色', 'Invert', '色反転'],
    lbl_flt_shadow: ['投影扩散', 'Shadow Blur', 'ドロップシャドウ'],
    lbl_flt_shadow_x: ['阴影 X', 'Shadow X', '影 X'], lbl_flt_shadow_y: ['阴影 Y', 'Shadow Y', '影 Y'], lbl_flt_shadow_color: ['阴影色', 'Color', '影の色'],
    lbl_align: ['一键对齐', 'Quick Align', '整列'],
    align_left: ['左对齐', 'Left', '左揃え'], align_cx: ['水平居中', 'Center X', '左右中央'], align_right: ['右对齐', 'Right', '右揃え'],
    align_top: ['顶对齐', 'Top', '上揃え'], align_cy: ['垂直居中', 'Center Y', '上下中央'], align_bottom: ['底对齐', 'Bottom', '下揃え'],
    btn_duplicate: ['复制图层', 'Duplicate', '複製'], btn_front: ['置顶', 'To Front', '最前面へ'],
    btn_back: ['置底', 'To Back', '最背面へ'], btn_delete: ['删除图层', 'Delete', '削除'],
    auth_title: ['管理员解锁', 'Admin Unlock', '管理者ロック解除'],
    auth_desc: ['当前处于 Strict 安全模式，请输入管理令牌以保存场景修改。', 'Strict security mode requires the admin token to modify scenes.', 'Strict モードではシーン変更に管理トークンが必要です。'],
    auth_placeholder: ['输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'],
    auth_cancel: ['取消', 'Cancel', 'キャンセル'], auth_submit: ['解锁并重试', 'Unlock & Retry', '解除して再試行'],
    drawer_open_tab: ['新标签页打开 ↗', 'Open in New Tab ↗', '新しいタブで開く ↗'],
    layer_default_tag: ['默认参数', 'Default params', 'デフォルト設定'], layer_scene_tag: ['场景 #{id}', 'Scene #{id}', 'シーン #{id}'],
    tip_config_layer: ['打开该插件的配置页', 'Open plugin settings', 'プラグイン設定を開く'],
    tip_toggle_visible: ['切换显隐', 'Toggle visibility', '表示/非表示を切替'],
    tip_toggle_lock: ['切换锁定', 'Toggle lock', 'ロックを切替'], tip_delete_layer: ['删除图层', 'Delete layer', 'レイヤーを削除'],
    toast_saved: ['已保存并同步到场景 #{id}', 'Saved & synced to Scene #{id}', 'シーン #{id} に保存・同期しました'],
    toast_save_failed: ['保存失败：{error}', 'Save failed: {error}', '保存失敗：{error}'],
    toast_copied_locked: ['已复制本场景链接：{url}', 'Copied scene URL: {url}', 'このシーンのURLをコピーしました：{url}'],
    toast_copied_follow: ['已复制多场景可变链接：{url}', 'Copied multi-scene URL: {url}', 'マルチシーン切替URLをコピーしました：{url}'],
    toast_copy_failed: ['复制失败，请检查剪贴板权限', 'Clipboard copy failed', 'コピーに失敗しました'],
    toast_max_layers: ['最多支持 {max} 个图层', 'Maximum {max} layers allowed', 'レイヤー上限は {max} 件です'],
    toast_added_layer: ['已添加图层：{name}', 'Added layer: {name}', 'レイヤーを追加：{name}'],
    toast_unsaved_confirm: ['当前场景有未保存的修改，切换场景将丢弃未保存更改，确定继续吗？', 'You have unsaved changes in this scene. Discard and switch scene?', '未保存の変更があります。破棄してシーンを切り替えますか？'],
    toast_scene_created: ['已新建场景：{name}', 'Created scene: {name}', 'シーンを作成しました：{name}'],
    toast_scene_meta_saved: ['已更新场景信息：{name}', 'Updated scene info: {name}', 'シーン情報を更新しました：{name}'],
    toast_scene_deleted: ['已删除场景：{name}', 'Deleted scene: {name}', 'シーンを削除しました：{name}'],
    confirm_delete_scene: ['确定删除当前场景「{name}」及其全部布局与专属配置吗？此操作不可撤销。', 'Delete scene "{name}" and all its layout/config overrides? This cannot be undone.', '現在のシーン「{name}」を削除しますか？'],
    err_scene_name_empty: ['场景名称不能为空', 'Scene name cannot be empty', 'シーン名を入力してください'],
    err_scene_slug_invalid: ['英文标识须以字母开头，仅含字母/数字/-/_（1–32 字符）', 'Slug must start with a letter and use only letters, digits, - or _ (1–32 chars)', '英字IDは英字で始まり、英数字・-・_のみ（1〜32文字）'],
    err_scene_slug_reserved: ['英文标识不能使用保留字（如 general / new）', 'Slug cannot use a reserved keyword (e.g. general, new)', '予約語（general / new など）は使用できません'],
    err_scene_slug_conflict: ['英文标识「{slug}」已被其他场景占用', 'Slug "{slug}" is already used by another scene', '英字ID「{slug}」は既に使用されています'],
};

const FILTER_PRESETS = {
    none: { ...FILTER_DEFAULTS },
    soft: { ...FILTER_DEFAULTS, enabled: true, brightness: 108, contrast: 94, saturate: 112, blur: 0.5 },
    mono: { ...FILTER_DEFAULTS, enabled: true, grayscale: 100, contrast: 112 },
    retro: { ...FILTER_DEFAULTS, enabled: true, sepia: 58, contrast: 95, brightness: 104, saturate: 88 },
    vivid: { ...FILTER_DEFAULTS, enabled: true, contrast: 114, saturate: 145, brightness: 104 },
    shadow: { ...FILTER_DEFAULTS, enabled: true, drop_shadow_blur: 14, drop_shadow_x: 0, drop_shadow_y: 4, drop_shadow_color: '#000000' },
};

// [inputId, valId, prop, i18nKey, min, max, step, dec, unit]
const FILTER_RANGE_SPECS = [
    ['insp-flt-brightness', 'val-flt-brightness', 'brightness', 'lbl_flt_brightness', 0, 200, 1, 0, '%'],
    ['insp-flt-contrast', 'val-flt-contrast', 'contrast', 'lbl_flt_contrast', 0, 200, 1, 0, '%'],
    ['insp-flt-saturate', 'val-flt-saturate', 'saturate', 'lbl_flt_saturate', 0, 200, 1, 0, '%'],
    ['insp-flt-hue', 'val-flt-hue', 'hue_rotate', 'lbl_flt_hue', -180, 180, 1, 0, '°'],
    ['insp-flt-blur', 'val-flt-blur', 'blur', 'lbl_flt_blur', 0, 40, 0.5, 1, 'px'],
    ['insp-flt-grayscale', 'val-flt-grayscale', 'grayscale', 'lbl_flt_grayscale', 0, 100, 1, 0, '%'],
    ['insp-flt-sepia', 'val-flt-sepia', 'sepia', 'lbl_flt_sepia', 0, 100, 1, 0, '%'],
    ['insp-flt-invert', 'val-flt-invert', 'invert', 'lbl_flt_invert', 0, 100, 1, 0, '%'],
    ['insp-flt-shadow-blur', 'val-flt-shadow-blur', 'drop_shadow_blur', 'lbl_flt_shadow', 0, 60, 1, 0, 'px'],
];
const FILTER_NUM_SPECS = [
    ['insp-flt-shadow-x', 'drop_shadow_x', -40, 40],
    ['insp-flt-shadow-y', 'drop_shadow_y', -40, 40],
];

let locale = resolveLocale((() => { try { return localStorage.getItem(LOCALE_KEY); } catch (_) { return ''; } })() || navigator?.language || 'zh-CN');
const t = (key, vars) => {
    const row = I18N[key];
    const idx = locale === 'en' ? 1 : locale === 'ja' ? 2 : 0;
    const tpl = row ? (row[idx] || row[0]) : key;
    return vars ? tpl.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`)) : tpl;
};

let businessScenes = [], editingSceneId = 0, availablePlugins = [];
let layout = { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] };
let selectedLayerId = null, dirty = false, saving = false, gridSnap = true, previewBg = 'checker';
let stageScale = 0.5, addOffsetStep = 0, draggingLayerListId = null, activeInteraction = null;
let filterDrawerOpen = false, sceneModalMode = 'create', drawerFullUrl = '', drawerPluginId = '', drawerLayerId = '';
const stageNodes = new Map();

const dom = {
    app: $('canvas-editor-app'), sceneSelect: $('scene-select'),
    btnSceneEdit: $('btn-scene-edit'), btnSceneDelete: $('btn-scene-delete'),
    localeSelect: $('locale-select'), btnSaveSync: $('btn-save-sync'), saveDirtyDot: $('save-dirty-dot'),
    btnResLandscape: $('btn-res-landscape'), btnResPortrait: $('btn-res-portrait'),
    inputResW: $('input-res-w'), inputResH: $('input-res-h'), chkGridSnap: $('chk-grid-snap'),
    btnBgChecker: $('btn-bg-checker'), btnBgDark: $('btn-bg-dark'), btnBgLight: $('btn-bg-light'),
    btnCopyLocked: $('btn-copy-locked-url'), btnCopyFollow: $('btn-copy-follow-url'),
    pluginCount: $('plugin-lib-count'), pluginList: $('plugin-library-list'),
    layerCount: $('layer-list-count'), layerList: $('layer-stack-list'),
    stageScenePill: $('stage-scene-pill'), stageResPill: $('stage-res-pill'), stageZoomPill: $('stage-zoom-pill'),
    stageViewport: $('stage-viewport'), stageNoScenes: $('stage-no-scenes'),
    stageFrame: $('stage-frame'), stageLayersHost: $('stage-layers-host'),
    guideV: $('guide-v'), guideH: $('guide-h'), dragShield: $('stage-drag-shield'),
    inspEmpty: $('inspector-empty'), inspForm: $('inspector-form'),
    inspName: $('insp-name'), inspPluginId: $('insp-plugin-id'),
    inspUseDefault: $('insp-use-default'), inspEffectiveUrl: $('insp-effective-url'),
    btnInspOpenConfig: $('btn-insp-open-plugin-config'),
    inspX: $('insp-x'), inspY: $('insp-y'), inspW: $('insp-w'), inspH: $('insp-h'),
    inspScale: $('insp-scale'), inspZ: $('insp-z'),
    inspOpacityRange: $('insp-opacity-range'), inspOpacity: $('insp-opacity'), inspOpacityVal: $('insp-opacity-val'),
    inspVisible: $('insp-visible'), inspLocked: $('insp-locked'),
    filterDrawer: $('insp-filter-drawer'), btnToggleFilterDrawer: $('btn-toggle-filter-drawer'),
    filterDrawerBody: $('insp-filter-drawer-body'), filterBadge: $('insp-filter-badge'),
    filterEnabled: $('insp-filter-enabled'), filterBlend: $('insp-filter-blend'),
    filterSliders: $('insp-filter-sliders'), fltShadowColor: $('insp-flt-shadow-color'),
    sceneModal: $('scene-modal'), sceneModalForm: $('scene-modal-form'),
    sceneModalName: $('scene-modal-name-input'), sceneModalSlug: $('scene-modal-slug-input'),
    sceneModalColor: $('scene-modal-color-input'), sceneModalSwatches: $('scene-modal-color-swatches'),
    sceneModalErr: $('scene-modal-error-text'), btnSceneModalCancel: $('btn-scene-modal-cancel'),
    btnSceneModalSubmit: $('btn-scene-modal-submit'),
    settingsDrawer: $('plugin-settings-drawer'), drawerTitle: $('drawer-plugin-title'),
    drawerSceneBadge: $('drawer-scene-badge'), drawerIframe: $('plugin-settings-iframe'),
    authInput: $('auth-token-input'),
};

const toastFn = createToast($('toast'));
const showToast = (msg, tone = 'ok') => toastFn(msg, tone, 3200);
const authModal = createAuthModalController({
    modalEl: $('auth-modal'), inputEl: dom.authInput, submitBtn: $('btn-auth-submit'),
    cancelBtn: $('btn-auth-cancel'), errorEl: $('auth-error-text'),
    onUnlock: (tok) => Dambo.plugin.unlockManage(tok),
});

async function withAuth(fn) {
    try { return await fn(); }
    catch (err) {
        if (err && (err.status === 401 || err.status === 403 || err.code === 'UNAUTHORIZED')) {
            if (await authModal.open('')) return await fn();
            return null;
        }
        throw err;
    }
}

const generateLayerId = () => (crypto?.randomUUID ? `l-${crypto.randomUUID().slice(0, 12)}` : `l-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
const formatPluginTitle = (p) => {
    const map = p?.title_i18n;
    if (map && typeof map === 'object') return map[locale] || map[locale.split('-')[0]] || p.name || p.plugin_name || p.plugin_id || '';
    return p?.name || p?.plugin_name || p?.plugin_id || '';
};
const formatSceneName = (s) => {
    if (!s) return '';
    const p = String(s.preset_key || '').trim().toLowerCase();
    const presetLabel = SCENE_PRESET_LABELS[locale]?.[p];
    return presetLabel || s.name || `#${s.id}`;
};
const formatSceneLabelWithKey = (s) => {
    if (!s) return '-';
    const name = formatSceneName(s), slug = String(s.slug || '').trim();
    return slug && slug.toLowerCase() === name.trim().toLowerCase() ? name : `${name} (${slug || `#${s.id}`})`;
};
const findScene = (ref) => findSceneByRef(businessScenes, ref);

function resolvePluginRouteName(pluginId) {
    const clean = String(pluginId || '').trim();
    if (!clean || isSelfCanvasId(clean)) return '';
    const m = availablePlugins.find((p) => p.plugin_id === clean || p.plugin_name === clean);
    return m?.plugin_name && !isSelfCanvasId(m.plugin_name) ? m.plugin_name : clean;
}

function buildEffectiveLayerUrl(layer, forPreview) {
    const route = resolvePluginRouteName(layer.plugin_id);
    if (!route) return '';
    const qs = new URLSearchParams();
    if (!layer.use_default_params && editingSceneId > 0) qs.set('scene', sceneUrlKey(findScene(editingSceneId)) || String(editingSceneId));
    if (forPreview) qs.set('canvas_preview', '1');
    const q = qs.toString();
    return `/${encodeURIComponent(route)}/${q ? `?${q}` : ''}`;
}

function buildLayerManageUrl(layer) {
    const route = layer ? resolvePluginRouteName(layer.plugin_id) : '';
    if (!route) return '';
    const base = `/${encodeURIComponent(route)}/m`;
    if (!layer.use_default_params && editingSceneId > 0) {
        return `${base}?scene=${encodeURIComponent(sceneUrlKey(findScene(editingSceneId)) || String(editingSceneId))}`;
    }
    return base;
}

function openPluginSettingsDrawer(layer) {
    const fullUrl = buildLayerManageUrl(layer);
    if (!fullUrl || !dom.settingsDrawer || !dom.drawerIframe) return;
    drawerFullUrl = fullUrl;
    drawerPluginId = String(layer.plugin_id || '');
    drawerLayerId = String(layer.id || '');
    const embedUrl = `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}embed=1`;
    const meta = availablePlugins.find((p) => (p.plugin_id || p.plugin_name || p.name) === layer.plugin_id);
    dom.drawerTitle.textContent = meta ? formatPluginTitle(meta) : (layer.name || layer.plugin_id);
    const sc = findScene(editingSceneId);
    dom.drawerSceneBadge.textContent = layer.use_default_params ? t('layer_default_tag') : (sc ? formatSceneLabelWithKey(sc) : t('layer_scene_tag', { id: editingSceneId }));
    if (dom.drawerIframe.getAttribute('src') !== embedUrl) dom.drawerIframe.setAttribute('src', embedUrl);
    dom.settingsDrawer.classList.add('open');
    dom.settingsDrawer.setAttribute('aria-hidden', 'false');
}

function closePluginSettingsDrawer() {
    dom.settingsDrawer?.classList.remove('open');
    dom.settingsDrawer?.setAttribute('aria-hidden', 'true');
    drawerFullUrl = drawerPluginId = drawerLayerId = '';
}

const openLayerPluginConfig = (layer) => {
    if (dom.settingsDrawer?.classList.contains('open') && drawerLayerId && drawerLayerId === String(layer?.id || '')) closePluginSettingsDrawer();
    else openPluginSettingsDrawer(layer);
};

const buildCanvasOriginUrl = (sceneId) => {
    const base = `${window.location?.origin || ''}/canvas/`;
    return sceneId <= 0 ? base : Dambo.scene.appendToUrl(base, sceneUrlKey(findScene(sceneId)) || String(sceneId));
};

const countActiveFilterEffects = (f) => !f ? 0 :
    [f.blur > 0, f.brightness !== 100, f.contrast !== 100, f.saturate !== 100, f.hue_rotate !== 0,
        f.grayscale > 0, f.sepia > 0, f.invert > 0, f.drop_shadow_blur > 0, Boolean(f.blend_mode && f.blend_mode !== 'normal')].filter(Boolean).length;
const hasNonDefaultFilters = (f) => Boolean(f && (f.enabled || countActiveFilterEffects(f) > 0 || f.drop_shadow_x !== 0 || f.drop_shadow_y !== 4 || f.drop_shadow_color !== '#000000'));

const setDirty = (next) => { dirty = Boolean(next); dom.saveDirtyDot?.classList.toggle('hidden', !dirty); };
const getSelectedLayer = () => (selectedLayerId ? (layout.layers.find((l) => l.id === selectedLayerId) || null) : null);
const maxZIndex = () => layout.layers.reduce((a, l) => Math.max(a, Number(l.z_index || 0)), 0);
const minZIndex = () => (layout.layers.length ? layout.layers.reduce((a, l) => Math.min(a, Number(l.z_index || 0)), Number(layout.layers[0].z_index || 1)) : 1);
const getSortedLayersDesc = () => layout.layers.slice().sort((a, b) => Number(b.z_index || 0) - Number(a.z_index || 0));

function buildFilterSliders() {
    dom.filterSliders.replaceChildren(...FILTER_RANGE_SPECS.map(([id, valId, prop, i18nKey, min, max, step, , unit]) =>
        el('div', 'insp-filter-row',
            el('div', 'insp-label-row',
                el('label', { className: 'insp-label', htmlFor: id, dataset: { i18n: i18nKey } }, t(i18nKey)),
                el('span', { id: valId, className: 'mono muted-sm' }, `${FILTER_DEFAULTS[prop]}${unit}`),
            ),
            el('input', { type: 'range', id, min, max, step, value: FILTER_DEFAULTS[prop], dataset: { fltProp: prop } }),
        )
    ));
}

function setFilterDrawerOpen(nextOpen) {
    filterDrawerOpen = Boolean(nextOpen);
    dom.filterDrawer?.classList.toggle('is-open', filterDrawerOpen);
    dom.btnToggleFilterDrawer?.setAttribute('aria-expanded', String(filterDrawerOpen));
    dom.filterDrawerBody?.classList.toggle('hidden', !filterDrawerOpen);
}

function syncSceneModalText() {
    const isEdit = sceneModalMode === 'edit';
    setText('ui-scene-modal-title', t(isEdit ? 'edit_scene_title' : 'create_scene_title'));
    setText('ui-scene-modal-desc', t(isEdit ? 'edit_scene_desc' : 'create_scene_desc'));
    dom.sceneModalName.placeholder = t('scene_name_placeholder');
    dom.sceneModalSlug.placeholder = t('scene_slug_placeholder');
    setText('btn-scene-modal-submit', t(isEdit ? 'edit_scene_submit' : 'create_scene_submit'));
}

function applyLocale(nextLocale, persist) {
    locale = resolveLocale(nextLocale);
    if (persist) { try { localStorage.setItem(LOCALE_KEY, locale); } catch (_) {} }
    document.documentElement.lang = locale;
    document.title = t('page_title');
    if (dom.localeSelect.value !== locale) dom.localeSelect.value = locale;
    document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = t(n.dataset.i18n); });
    dom.inputResW.title = dom.inputResW.ariaLabel = t('res_custom_w_tip');
    dom.inputResH.title = dom.inputResH.ariaLabel = t('res_custom_h_tip');
    dom.btnCopyLocked.title = t('btn_copy_locked_tip');
    dom.btnCopyFollow.title = t('btn_copy_follow_tip');
    setText('ui-save-btn-text', saving ? t('btn_saving') : t('btn_save'));
    dom.authInput.placeholder = t('auth_placeholder');
    syncSceneModalText();
    renderSceneSelectors(); renderPluginLibrary(); renderLayerList(); renderInspector(); updateStageHeaderPills();
}

function renderSceneSelectors() {
    const has = businessScenes.length > 0 && editingSceneId > 0 && Boolean(findScene(editingSceneId));
    dom.sceneSelect.disabled = businessScenes.length === 0;
    dom.btnSceneEdit.disabled = dom.btnSceneDelete.disabled = dom.btnCopyLocked.disabled = !has;
    dom.btnSaveSync.disabled = saving || !has;
    dom.stageNoScenes.classList.toggle('hidden', businessScenes.length > 0);
    dom.stageFrame.classList.toggle('hidden', businessScenes.length === 0);
    dom.sceneSelect.replaceChildren(...businessScenes.map((s) =>
        el('option', { value: String(s.id), selected: Number(s.id) === Number(editingSceneId) }, formatSceneLabelWithKey(s))
    ));
}

function updateStageHeaderPills() {
    const active = findScene(editingSceneId);
    dom.stageScenePill.textContent = active ? formatSceneLabelWithKey(active) : '-';
    dom.stageResPill.textContent = `${layout.resolution.width} × ${layout.resolution.height}`;
    dom.stageZoomPill.textContent = `${Math.round(stageScale * 100)}%`;
}

function updateStageViewportScale() {
    const availW = Math.max(120, dom.stageViewport.clientWidth - 36);
    const availH = Math.max(120, dom.stageViewport.clientHeight - 36);
    const { width: w, height: h } = layout.resolution;
    stageScale = Math.min(availW / w, availH / h, 1);
    if (!Number.isFinite(stageScale) || stageScale <= 0) stageScale = 0.25;
    Object.assign(dom.stageFrame.style, { width: `${w}px`, height: `${h}px`, transform: `scale(${stageScale})` });
    dom.stageZoomPill.textContent = `${Math.round(stageScale * 100)}%`;
}

function updateResolutionControls() {
    const { width: w, height: h } = layout.resolution;
    dom.btnResLandscape.classList.toggle('active', w === RESOLUTIONS.landscape.width && h === RESOLUTIONS.landscape.height);
    dom.btnResPortrait.classList.toggle('active', w === RESOLUTIONS.portrait.width && h === RESOLUTIONS.portrait.height);
    if (document.activeElement !== dom.inputResW) dom.inputResW.value = String(w);
    if (document.activeElement !== dom.inputResH) dom.inputResH.value = String(h);
    updateStageHeaderPills();
    updateStageViewportScale();
}

function renderPluginLibrary() {
    dom.pluginCount.textContent = String(availablePlugins.length);
    if (!availablePlugins.length) return dom.pluginList.replaceChildren(el('div', 'empty-list-msg', t('plugins_empty')));
    dom.pluginList.replaceChildren(...availablePlugins.map((p, idx) => {
        const dim = p.obs?.width && p.obs?.height ? ` · ${p.obs.width}×${p.obs.height}` : '';
        return el('button', { type: 'button', className: 'plugin-lib-item', dataset: { action: 'add-plugin', idx } },
            el('div', 'plugin-lib-meta', el('span', 'plugin-lib-name', formatPluginTitle(p)), el('span', 'plugin-lib-sub mono', `${p.plugin_id}${dim}`)),
            el('span', 'plugin-lib-add', t('plugin_add')),
        );
    }));
}

function renderLayerList() {
    const sorted = getSortedLayersDesc();
    dom.layerCount.textContent = String(sorted.length);
    if (!sorted.length) return dom.layerList.replaceChildren(el('div', 'empty-list-msg', t('layers_empty')));
    dom.layerList.replaceChildren(...sorted.map((layer) => {
        const modeTag = layer.use_default_params ? t('layer_default_tag') : t('layer_scene_tag', { id: editingSceneId });
        return el('div', {
            className: `layer-row${layer.id === selectedLayerId ? ' selected' : ''}${layer.visible ? '' : ' is-hidden'}`,
            draggable: 'true', dataset: { action: 'select-layer', layerId: layer.id },
        },
            el('span', 'layer-drag-grip', createIcon('grip', 12)),
            el('div', 'layer-row-info',
                el('span', 'layer-row-name', layer.name || layer.plugin_id),
                el('span', 'layer-row-sub mono', `${layer.plugin_id} · Z${layer.z_index} · ${modeTag}`),
            ),
            el('button', { type: 'button', className: 'layer-icon-btn', title: `${t('tip_config_layer')} (${buildLayerManageUrl(layer)})`, dataset: { action: 'layer-cfg', layerId: layer.id } }, createIcon('gear', 13)),
            el('button', { type: 'button', className: `layer-icon-btn${layer.visible ? ' active' : ''}`, title: t('tip_toggle_visible'), dataset: { action: 'layer-vis', layerId: layer.id } }, createIcon(layer.visible ? 'eye' : 'eyeOff', 13)),
            el('button', { type: 'button', className: `layer-icon-btn${layer.locked ? ' active' : ''}`, title: t('tip_toggle_lock'), dataset: { action: 'layer-lock', layerId: layer.id } }, createIcon(layer.locked ? 'lock' : 'unlock', 13)),
            el('button', { type: 'button', className: 'layer-icon-btn danger', title: t('tip_delete_layer'), dataset: { action: 'layer-del', layerId: layer.id } }, createIcon('trash', 13)),
        );
    }));
}

function applyStageNodeGeometry(boxEl, iframeEl, tagEl, layer) {
    Object.assign(boxEl.style, {
        left: `${layer.x}px`, top: `${layer.y}px`, width: `${layer.width}px`, height: `${layer.height}px`,
        zIndex: String(layer.z_index), opacity: String(layer.opacity),
        transform: layer.scale === 1 ? '' : `scale(${layer.scale})`,
        mixBlendMode: layer.filters?.enabled && layer.filters.blend_mode !== 'normal' ? layer.filters.blend_mode : '',
    });
    iframeEl.style.filter = buildLayerFilterCss(layer.filters);
    boxEl.classList.toggle('selected', layer.id === selectedLayerId);
    boxEl.classList.toggle('locked', Boolean(layer.locked));
    boxEl.classList.toggle('is-hidden', !layer.visible);
    tagEl.textContent = `${layer.name || layer.plugin_id} · ${Math.round(layer.width)}×${Math.round(layer.height)}`;
}

function ensureResizeHandles(boxEl, layer) {
    const existing = boxEl.querySelectorAll('.resize-handle');
    if (layer.id !== selectedLayerId || layer.locked) return existing.forEach((h) => h.remove());
    if (existing.length === 8) return;
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((dir) => boxEl.appendChild(el('div', { className: 'resize-handle', dataset: { dir, layerId: layer.id } })));
}

function renderStageLayers() {
    const activeIds = new Set();
    layout.layers.forEach((layer) => {
        if (isSelfCanvasId(layer.plugin_id)) return;
        activeIds.add(layer.id);
        const nextSrc = buildEffectiveLayerUrl(layer, true);
        const existing = stageNodes.get(layer.id);
        if (existing) {
            if (existing.src !== nextSrc) { existing.src = nextSrc; existing.iframeEl.src = nextSrc; }
            applyStageNodeGeometry(existing.boxEl, existing.iframeEl, existing.tagEl, layer);
            return ensureResizeHandles(existing.boxEl, layer);
        }
        const iframeEl = el('iframe', { allowtransparency: 'true', frameborder: '0', scrolling: 'no', title: layer.name || layer.plugin_id, src: nextSrc });
        const tagEl = el('div', 'stage-layer-tag');
        const boxEl = el('div', { className: 'stage-layer-box', dataset: { layerId: layer.id } }, el('div', 'stage-layer-iframe-wrap', iframeEl), tagEl);
        applyStageNodeGeometry(boxEl, iframeEl, tagEl, layer);
        ensureResizeHandles(boxEl, layer);
        dom.stageLayersHost.appendChild(boxEl);
        stageNodes.set(layer.id, { boxEl, iframeEl, tagEl, src: nextSrc });
    });
    stageNodes.forEach((node, id) => { if (!activeIds.has(id)) { node.boxEl?.remove(); stageNodes.delete(id); } });
}

function renderInspector() {
    const layer = getSelectedLayer();
    dom.inspEmpty.classList.toggle('hidden', Boolean(layer));
    dom.inspForm.classList.toggle('hidden', !layer);
    if (!layer) return;

    const setVal = (inp, val) => { if (inp && document.activeElement !== inp) inp.value = String(val); };
    setVal(dom.inspName, layer.name || '');
    dom.inspPluginId.textContent = layer.plugin_id;
    dom.inspUseDefault.checked = Boolean(layer.use_default_params);
    dom.inspEffectiveUrl.textContent = buildEffectiveLayerUrl(layer, false);
    const cfgUrl = buildLayerManageUrl(layer);
    dom.btnInspOpenConfig.disabled = !cfgUrl;
    dom.btnInspOpenConfig.title = cfgUrl || '';
    setVal(dom.inspX, Math.round(layer.x)); setVal(dom.inspY, Math.round(layer.y));
    setVal(dom.inspW, Math.round(layer.width)); setVal(dom.inspH, Math.round(layer.height));
    setVal(dom.inspScale, layer.scale); setVal(dom.inspZ, layer.z_index);
    dom.inspOpacityRange.value = String(layer.opacity);
    setVal(dom.inspOpacity, layer.opacity);
    dom.inspOpacityVal.textContent = `${Math.round(layer.opacity * 100)}%`;
    dom.inspVisible.checked = Boolean(layer.visible);
    dom.inspLocked.checked = Boolean(layer.locked);

    const flt = (layer.filters = normalizeLayerFilters(layer.filters));
    const cnt = countActiveFilterEffects(flt);
    dom.filterBadge.textContent = flt.enabled ? (cnt > 0 ? t('filter_badge_on', { count: cnt }) : t('filter_badge_enabled')) : '';
    dom.filterBadge.classList.toggle('hidden', !flt.enabled);
    dom.filterEnabled.checked = Boolean(flt.enabled);
    dom.filterBlend.value = flt.blend_mode || 'normal';
    dom.fltShadowColor.value = flt.drop_shadow_color || '#000000';
    FILTER_RANGE_SPECS.forEach(([id, valId, prop, , , , , , unit]) => {
        const inp = $(id);
        if (inp) inp.value = String(flt[prop]);
        setText(valId, `${flt[prop]}${unit}`);
    });
    FILTER_NUM_SPECS.forEach(([id, prop]) => setVal($(id), flt[prop]));
}

const renderAll = () => { updateResolutionControls(); renderLayerList(); renderStageLayers(); renderInspector(); };
const markMutated = () => { setDirty(true); renderLayerList(); renderStageLayers(); renderInspector(); };
const selectLayer = (id) => { selectedLayerId = id || null; renderLayerList(); renderStageLayers(); renderInspector(); };
const snapValue = (v) => (gridSnap ? Math.round(v / GRID_STEP) * GRID_STEP : Math.round(v));

function addLayerFromPlugin(plugin) {
    if (!plugin || isSelfCanvasId(plugin.plugin_id) || isSelfCanvasId(plugin.plugin_name)) return;
    if (layout.layers.length >= MAX_LAYERS) return showToast(t('toast_max_layers', { max: MAX_LAYERS }), 'warn');
    const w = Math.min(layout.resolution.width, Math.max(MIN_LAYER_SIZE, Math.round(Number(plugin.obs?.width || 480))));
    const h = Math.min(layout.resolution.height, Math.max(MIN_LAYER_SIZE, Math.round(Number(plugin.obs?.height || 360))));
    const off = (addOffsetStep++ % 6) * 30;
    const layer = {
        id: generateLayerId(), plugin_id: plugin.plugin_id || plugin.plugin_name, name: formatPluginTitle(plugin).slice(0, 64),
        x: snapValue(Math.max(0, Math.round((layout.resolution.width - w) / 2) + off - 60)),
        y: snapValue(Math.max(0, Math.round((layout.resolution.height - h) / 2) + off - 60)),
        width: w, height: h, z_index: maxZIndex() + 1, scale: 1, opacity: 1, visible: true,
        use_default_params: false, locked: false, filters: normalizeLayerFilters(null),
    };
    layout.layers.push(layer);
    selectedLayerId = layer.id;
    markMutated();
    showToast(t('toast_added_layer', { name: layer.name }), 'ok');
}

function deleteLayer(layerId) {
    const idx = layout.layers.findIndex((l) => l.id === layerId);
    if (idx === -1) return;
    layout.layers.splice(idx, 1);
    if (selectedLayerId === layerId) selectedLayerId = layout.layers.at(-1)?.id || null;
    markMutated();
}

function duplicateSelectedLayer() {
    const src = getSelectedLayer();
    if (!src) return;
    if (layout.layers.length >= MAX_LAYERS) return showToast(t('toast_max_layers', { max: MAX_LAYERS }), 'warn');
    const clone = { ...src, id: generateLayerId(), name: `${src.name} Copy`.slice(0, 64), x: Math.round(src.x + 20), y: Math.round(src.y + 20), z_index: maxZIndex() + 1, locked: false, filters: normalizeLayerFilters(src.filters) };
    layout.layers.push(clone);
    selectedLayerId = clone.id;
    markMutated();
}

function reorderLayerAbove(sourceId, targetId) {
    const sorted = getSortedLayersDesc();
    const from = sorted.findIndex((l) => l.id === sourceId), to = sorted.findIndex((l) => l.id === targetId);
    if (from === -1 || to === -1 || from === to) return;
    sorted.splice(to, 0, sorted.splice(from, 1)[0]);
    sorted.forEach((item, idx) => { item.z_index = sorted.length - idx; });
    markMutated();
}

function alignSelectedLayer(mode) {
    const l = getSelectedLayer();
    if (!l || l.locked) return;
    const effW = l.width * l.scale, effH = l.height * l.scale, { width: W, height: H } = layout.resolution;
    const map = { left: ['x', 0], 'center-x': ['x', Math.round((W - effW) / 2)], right: ['x', Math.round(W - effW)], top: ['y', 0], 'center-y': ['y', Math.round((H - effH) / 2)], bottom: ['y', Math.round(H - effH)] };
    if (map[mode]) { l[map[mode][0]] = map[mode][1]; markMutated(); }
}

function beginInteraction(spec) {
    activeInteraction = spec;
    dom.dragShield.classList.remove('hidden');
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
}

function onPointerMove(ev) {
    if (!activeInteraction) return;
    const layer = layout.layers.find((l) => l.id === activeInteraction.layerId);
    if (!layer) return;
    const dx = (ev.clientX - activeInteraction.startClientX) / stageScale;
    const dy = (ev.clientY - activeInteraction.startClientY) / stageScale;
    let snappedV = false, snappedH = false;
    if (activeInteraction.kind === 'move') {
        let nx = snapValue(activeInteraction.origX + dx), ny = snapValue(activeInteraction.origY + dy);
        const effW = layer.width * layer.scale, effH = layer.height * layer.scale;
        if (gridSnap) {
            if (Math.abs(nx + effW / 2 - layout.resolution.width / 2) <= CENTER_SNAP_THRESHOLD) { nx = Math.round(layout.resolution.width / 2 - effW / 2); snappedV = true; }
            if (Math.abs(ny + effH / 2 - layout.resolution.height / 2) <= CENTER_SNAP_THRESHOLD) { ny = Math.round(layout.resolution.height / 2 - effH / 2); snappedH = true; }
        }
        layer.x = clamp(nx, -MAX_CANVAS_RES, MAX_CANVAS_RES, layer.x);
        layer.y = clamp(ny, -MAX_CANVAS_RES, MAX_CANVAS_RES, layer.y);
    } else {
        const { dir, origX, origY, origW, origH } = activeInteraction;
        const sf = layer.scale > 0 ? layer.scale : 1;
        let nx = origX, ny = origY, nw = origW, nh = origH;
        if (dir.includes('e')) nw = Math.max(MIN_LAYER_SIZE, snapValue(origW + dx / sf));
        if (dir.includes('s')) nh = Math.max(MIN_LAYER_SIZE, snapValue(origH + dy / sf));
        if (dir.includes('w')) { nw = Math.max(MIN_LAYER_SIZE, snapValue(origW - dx / sf)); nx = Math.round(origX - (nw - origW) * sf); }
        if (dir.includes('n')) { nh = Math.max(MIN_LAYER_SIZE, snapValue(origH - dy / sf)); ny = Math.round(origY - (nh - origH) * sf); }
        layer.x = clamp(nx, -MAX_CANVAS_RES, MAX_CANVAS_RES, layer.x);
        layer.y = clamp(ny, -MAX_CANVAS_RES, MAX_CANVAS_RES, layer.y);
        layer.width = clamp(nw, MIN_LAYER_SIZE, MAX_CANVAS_RES, layer.width);
        layer.height = clamp(nh, MIN_LAYER_SIZE, MAX_CANVAS_RES, layer.height);
    }
    dom.guideV.classList.toggle('hidden', !snappedV);
    dom.guideH.classList.toggle('hidden', !snappedH);
    const node = stageNodes.get(layer.id);
    if (node) applyStageNodeGeometry(node.boxEl, node.iframeEl, node.tagEl, layer);
    setDirty(true);
    renderInspector();
}

function onPointerEnd() {
    if (!activeInteraction) return;
    activeInteraction = null;
    dom.guideV.classList.add('hidden');
    dom.guideH.classList.add('hidden');
    dom.dragShield.classList.add('hidden');
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerEnd);
    window.removeEventListener('pointercancel', onPointerEnd);
    renderLayerList();
}

function updateUrlSceneParam(sceneId) {
    try {
        const url = new URL(window.location.href);
        const key = sceneUrlKey(findScene(sceneId)) || (sceneId > 0 ? String(sceneId) : '');
        key ? url.searchParams.set('scene', key) : url.searchParams.delete('scene');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (_) {}
}

async function loadEditingScene(sceneId) {
    editingSceneId = Number(sceneId || 0);
    selectedLayerId = null;
    updateUrlSceneParam(editingSceneId);
    renderSceneSelectors();
    if (editingSceneId <= 0) {
        layout = { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] };
        setDirty(false);
        return renderAll();
    }
    try {
        const entry = await Dambo.config.getEntryForScene(editingSceneId, 'layout');
        layout = entry?.source === 'scene_override' && entry.value
            ? normalizeLayout(entry.value, { generateId: generateLayerId, includeLocked: true })
            : { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] };
        if (layout.layers.length) selectedLayerId = getSortedLayersDesc()[0].id;
        setDirty(false);
        renderAll();
    } catch (err) { showToast(String(err?.message || err), 'danger'); }
}

function buildPayloadForSave() {
    const norm = normalizeLayout(layout, { generateId: generateLayerId, includeLocked: true });
    norm.layers = norm.layers.map((l) => {
        const out = { ...l };
        if (!hasNonDefaultFilters(out.filters)) delete out.filters;
        return out;
    });
    return norm;
}

async function saveLayout() {
    if (saving || editingSceneId <= 0) return;
    saving = true;
    dom.btnSaveSync.disabled = true;
    setText('ui-save-btn-text', t('btn_saving'));
    try {
        const ok = await withAuth(() => Dambo.config.setForScene(editingSceneId, 'layout', buildPayloadForSave()));
        if (ok !== null) { setDirty(false); showToast(t('toast_saved', { id: editingSceneId }), 'ok'); }
    } catch (err) {
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    } finally {
        saving = false;
        dom.btnSaveSync.disabled = businessScenes.length === 0;
        setText('ui-save-btn-text', t('btn_save'));
    }
}

async function reloadBusinessScenes(preferredId) {
    const resp = await Dambo.scene.list();
    businessScenes = (Array.isArray(resp?.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
    const nextId = preferredId > 0 && businessScenes.some((s) => Number(s.id) === Number(preferredId))
        ? Number(preferredId) : (businessScenes.length ? Number(businessScenes[0].id) : 0);
    return loadEditingScene(nextId);
}

function validateSceneSlug(rawSlug, excludeId) {
    const slug = String(rawSlug || '').trim().toLowerCase();
    if (!slug) return { ok: true, slug: '' };
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(slug)) return { ok: false, error: t('err_scene_slug_invalid') };
    if (['general', 'new', 'default', '0'].includes(slug)) return { ok: false, error: t('err_scene_slug_reserved') };
    if (businessScenes.some((s) => Number(s.id) !== Number(excludeId || 0) && String(s.slug || '').trim().toLowerCase() === slug)) {
        return { ok: false, error: t('err_scene_slug_conflict', { slug }) };
    }
    return { ok: true, slug };
}

function syncSceneModalSwatches(selectedHex) {
    const norm = String(selectedHex || '').trim().toLowerCase();
    if (!dom.sceneModalSwatches.childElementCount) {
        dom.sceneModalSwatches.replaceChildren(...SCENE_COLORS.map((hex) =>
            el('button', { type: 'button', className: 'scene-modal-color-swatch', style: { background: hex }, title: hex, dataset: { color: hex } })
        ));
    }
    dom.sceneModalSwatches.querySelectorAll('.scene-modal-color-swatch').forEach((b) => b.classList.toggle('active', b.dataset.color === norm));
}

function openSceneModal(mode) {
    const isEdit = mode === 'edit';
    if (isEdit) {
        const active = findScene(editingSceneId);
        if (!active) return;
        sceneModalMode = 'edit';
        syncSceneModalText();
        dom.sceneModalName.value = String(active.name || '');
        dom.sceneModalSlug.value = String(active.slug || '');
        dom.sceneModalColor.value = normalizeHexColor(active.color, SCENE_COLORS[0]);
    } else {
        if (dirty && !window.confirm(t('toast_unsaved_confirm'))) return;
        sceneModalMode = 'create';
        syncSceneModalText();
        dom.sceneModalName.value = dom.sceneModalSlug.value = '';
        const used = new Set(businessScenes.map((s) => String(s?.color || '').trim().toLowerCase()).filter(Boolean));
        dom.sceneModalColor.value = SCENE_COLORS.find((c) => !used.has(c)) || SCENE_COLORS[businessScenes.length % SCENE_COLORS.length];
    }
    syncSceneModalSwatches(dom.sceneModalColor.value);
    dom.sceneModalErr.textContent = '';
    dom.sceneModalErr.classList.add('hidden');
    dom.sceneModal.classList.add('open');
    dom.sceneModalName.focus();
    if (isEdit) dom.sceneModalName.select();
}

const closeSceneModal = () => dom.sceneModal.classList.remove('open');
const showSceneModalError = (msg) => { dom.sceneModalErr.textContent = String(msg || ''); dom.sceneModalErr.classList.remove('hidden'); };

async function submitSceneModal() {
    const isEdit = sceneModalMode === 'edit';
    const cleanName = dom.sceneModalName.value.trim();
    if (!cleanName) { showSceneModalError(t('err_scene_name_empty')); return dom.sceneModalName.focus(); }
    const slugCheck = validateSceneSlug(dom.sceneModalSlug.value, isEdit ? editingSceneId : 0);
    if (!slugCheck.ok) { showSceneModalError(slugCheck.error); return dom.sceneModalSlug.focus(); }
    const cleanColor = /^#[0-9a-f]{6}$/i.test(dom.sceneModalColor.value.trim()) ? dom.sceneModalColor.value.trim().toLowerCase() : '';
    dom.sceneModalErr.classList.add('hidden');
    dom.btnSceneModalSubmit.disabled = true;
    try {
        if (isEdit) {
            const active = findScene(editingSceneId);
            if (!active) return closeSceneModal();
            const body = { name: cleanName, description: active.description || '', slug: slugCheck.slug, ...(cleanColor ? { color: cleanColor } : {}) };
            const res = await withAuth(() => Dambo.scene.update(editingSceneId, body));
            if (res === null) return;
            closeSceneModal();
            const updated = res?.scene;
            if (updated) {
                const idx = businessScenes.findIndex((s) => Number(s.id) === Number(updated.id));
                if (idx !== -1) businessScenes[idx] = { ...businessScenes[idx], ...updated, preset_key: updated.preset_key ?? null, url_key: updated.slug || String(updated.id) };
            }
            updateUrlSceneParam(editingSceneId);
            renderSceneSelectors(); updateStageHeaderPills(); renderLayerList(); renderStageLayers(); renderInspector();
            showToast(t('toast_scene_meta_saved', { name: updated ? formatSceneLabelWithKey(updated) : cleanName }), 'ok');
        } else {
            const payload = { name: cleanName, ...(slugCheck.slug ? { slug: slugCheck.slug } : {}), ...(cleanColor ? { color: cleanColor } : {}) };
            const res = await withAuth(() => Dambo.scene.create(payload));
            if (res === null) return;
            closeSceneModal();
            const created = res?.scene;
            showToast(t('toast_scene_created', { name: created ? formatSceneLabelWithKey(created) : cleanName }), 'ok');
            await reloadBusinessScenes(created ? Number(created.id || 0) : 0);
        }
    } catch (err) {
        showSceneModalError(err?.message || err);
    } finally {
        dom.btnSceneModalSubmit.disabled = false;
    }
}

async function deleteCurrentScene() {
    const active = editingSceneId > 0 ? findScene(editingSceneId) : null;
    if (!active) return;
    const label = formatSceneLabelWithKey(active);
    if (!window.confirm(t('confirm_delete_scene', { name: label }))) return;
    dom.btnSceneDelete.disabled = true;
    try {
        const res = await withAuth(() => Dambo.scene.remove(editingSceneId));
        if (res === null) return;
        setDirty(false);
        showToast(t('toast_scene_deleted', { name: label }), 'ok');
        await reloadBusinessScenes(0);
    } catch (err) { showToast(String(err?.message || err), 'danger'); }
    finally { dom.btnSceneDelete.disabled = businessScenes.length === 0; }
}

function bindEvents() {
    buildFilterSliders();
    setFilterDrawerOpen(false);

    delegateActions(dom.app, {
        'scene-create': () => openSceneModal('create'),
        'scene-edit': () => openSceneModal('edit'),
        'scene-delete': () => deleteCurrentScene(),
        'save-sync': () => saveLayout(),
        'set-res': (btn) => {
            const preset = RESOLUTIONS[btn.dataset.res];
            if (!preset) return;
            layout.resolution = { ...preset };
            dom.inputResW.value = String(preset.width);
            dom.inputResH.value = String(preset.height);
            setDirty(true);
            updateResolutionControls();
        },
        'set-bg': (btn) => {
            previewBg = btn.dataset.bg || 'checker';
            [dom.btnBgChecker, dom.btnBgDark, dom.btnBgLight].forEach((b) => b.classList.toggle('active', b === btn));
            dom.stageFrame.classList.remove('bg-checker', 'bg-dark', 'bg-light');
            dom.stageFrame.classList.add(`bg-${previewBg}`);
        },
        'copy-locked': () => {
            if (editingSceneId <= 0) return;
            const url = buildCanvasOriginUrl(editingSceneId);
            copyToClipboard(url).then(() => showToast(t('toast_copied_locked', { url }), 'ok')).catch(() => showToast(t('toast_copy_failed'), 'danger'));
        },
        'copy-follow': () => {
            const url = buildCanvasOriginUrl(0);
            copyToClipboard(url).then(() => showToast(t('toast_copied_follow', { url }), 'ok')).catch(() => showToast(t('toast_copy_failed'), 'danger'));
        },
        'add-plugin': (btn) => { const p = availablePlugins[Number(btn.dataset.idx)]; if (p) addLayerFromPlugin(p); },
        'select-layer': (row) => selectLayer(row.dataset.layerId),
        'layer-cfg': (btn, ev) => { ev.stopPropagation(); const l = layout.layers.find((x) => x.id === btn.dataset.layerId); if (l) openLayerPluginConfig(l); },
        'layer-vis': (btn, ev) => { ev.stopPropagation(); const l = layout.layers.find((x) => x.id === btn.dataset.layerId); if (l) { l.visible = !l.visible; markMutated(); } },
        'layer-lock': (btn, ev) => { ev.stopPropagation(); const l = layout.layers.find((x) => x.id === btn.dataset.layerId); if (l) { l.locked = !l.locked; markMutated(); } },
        'layer-del': (btn, ev) => { ev.stopPropagation(); deleteLayer(btn.dataset.layerId); },
        'open-plugin-config': () => { const l = getSelectedLayer(); if (l) openLayerPluginConfig(l); },
        'toggle-filter-drawer': () => setFilterDrawerOpen(!filterDrawerOpen),
        'filter-reset': () => { const l = getSelectedLayer(); if (l) { l.filters = normalizeLayerFilters(null); markMutated(); } },
        'filter-preset': (btn) => { const l = getSelectedLayer(), pr = FILTER_PRESETS[btn.dataset.preset]; if (l && pr) { l.filters = normalizeLayerFilters(pr); markMutated(); } },
        'align': (btn) => alignSelectedLayer(btn.dataset.align),
        'layer-duplicate': () => duplicateSelectedLayer(),
        'layer-front': () => { const l = getSelectedLayer(); if (l) { l.z_index = maxZIndex() + 1; markMutated(); } },
        'layer-back': () => { const l = getSelectedLayer(); if (l) { l.z_index = Math.max(0, minZIndex() - 1); markMutated(); } },
        'layer-delete': () => { if (selectedLayerId) deleteLayer(selectedLayerId); },
    });

    delegateActions(dom.settingsDrawer, {
        'drawer-open-tab': () => { if (drawerFullUrl) window.open(drawerFullUrl, '_blank', 'noopener'); },
        'drawer-close': () => closePluginSettingsDrawer(),
    });

    // Delegated layer list drag-and-drop
    const rowFrom = (ev) => ev.target?.closest?.('.layer-row');
    dom.layerList.addEventListener('dragstart', (ev) => {
        const row = rowFrom(ev);
        if (!row) return;
        draggingLayerListId = row.dataset.layerId;
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', draggingLayerListId); }
    });
    dom.layerList.addEventListener('dragover', (ev) => {
        const row = rowFrom(ev);
        if (row && draggingLayerListId && draggingLayerListId !== row.dataset.layerId) { ev.preventDefault(); row.classList.add('drag-over'); }
    });
    dom.layerList.addEventListener('dragleave', (ev) => rowFrom(ev)?.classList.remove('drag-over'));
    dom.layerList.addEventListener('drop', (ev) => {
        const row = rowFrom(ev);
        if (!row) return;
        ev.preventDefault();
        row.classList.remove('drag-over');
        if (draggingLayerListId && draggingLayerListId !== row.dataset.layerId) reorderLayerAbove(draggingLayerListId, row.dataset.layerId);
        draggingLayerListId = null;
    });
    dom.layerList.addEventListener('dragend', () => {
        draggingLayerListId = null;
        dom.layerList.querySelectorAll('.drag-over').forEach((r) => r.classList.remove('drag-over'));
    });

    // Delegated stage pointerdown (box drag / resize handles / deselect)
    dom.stageFrame.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        const handle = ev.target?.closest?.('.resize-handle');
        if (handle) {
            ev.stopPropagation();
            const l = layout.layers.find((x) => x.id === handle.dataset.layerId);
            if (l && !l.locked) beginInteraction({ kind: 'resize', dir: handle.dataset.dir, layerId: l.id, startClientX: ev.clientX, startClientY: ev.clientY, origX: l.x, origY: l.y, origW: l.width, origH: l.height });
            return;
        }
        const box = ev.target?.closest?.('.stage-layer-box');
        if (box) {
            ev.stopPropagation();
            selectLayer(box.dataset.layerId);
            const l = getSelectedLayer();
            if (l && !l.locked) beginInteraction({ kind: 'move', layerId: l.id, startClientX: ev.clientX, startClientY: ev.clientY, origX: l.x, origY: l.y });
            return;
        }
        selectLayer(null);
    });

    window.addEventListener('message', (ev) => {
        if (ev.origin !== window.location.origin || ev.data?.type !== 'dambo:config-saved') return;
        const target = String(ev.data.plugin || drawerPluginId || '');
        dom.stageLayersHost.querySelectorAll('.stage-layer-box').forEach((box) => {
            const l = layout.layers.find((x) => x.id === box.dataset.layerId);
            if (!l || (target && resolvePluginRouteName(l.plugin_id) !== target && l.plugin_id !== target)) return;
            const iframe = box.querySelector('iframe');
            if (iframe?.src) { try { const u = new URL(iframe.src, window.location.origin); u.searchParams.set('_r', String(Date.now())); iframe.src = u.toString(); } catch (_) {} }
        });
    });

    dom.localeSelect.addEventListener('change', () => applyLocale(dom.localeSelect.value, true));
    dom.sceneSelect.addEventListener('change', () => {
        const nextId = Number(dom.sceneSelect.value || 0);
        if (nextId === editingSceneId) return;
        if (dirty && !window.confirm(t('toast_unsaved_confirm'))) { dom.sceneSelect.value = String(editingSceneId); return; }
        loadEditingScene(nextId);
    });
    dom.chkGridSnap.addEventListener('change', () => { gridSnap = dom.chkGridSnap.checked; });

    [[dom.inputResW, 'width'], [dom.inputResH, 'height']].forEach(([inp, axis]) => {
        inp.addEventListener('input', () => {
            const v = Math.round(Number(inp.value));
            if (Number.isFinite(v) && v >= MIN_CANVAS_RES && v <= MAX_CANVAS_RES && layout.resolution[axis] !== v) {
                layout.resolution[axis] = v; setDirty(true); updateResolutionControls();
            }
        });
        inp.addEventListener('change', () => {
            const c = Math.round(clamp(inp.value, MIN_CANVAS_RES, MAX_CANVAS_RES, layout.resolution[axis]));
            inp.value = String(c);
            if (layout.resolution[axis] !== c) { layout.resolution[axis] = c; setDirty(true); }
            updateResolutionControls();
        });
    });

    dom.inspName.addEventListener('input', () => { const l = getSelectedLayer(); if (l) { l.name = dom.inspName.value.slice(0, 64); markMutated(); } });
    [[dom.inspUseDefault, 'use_default_params'], [dom.inspVisible, 'visible'], [dom.inspLocked, 'locked']].forEach(([cb, prop]) =>
        cb.addEventListener('change', () => { const l = getSelectedLayer(); if (l) { l[prop] = cb.checked; markMutated(); } })
    );
    dom.inspOpacityRange.addEventListener('input', () => { const l = getSelectedLayer(); if (l) { l.opacity = roundTo(clamp(dom.inspOpacityRange.value, 0, 1, 1), 2); markMutated(); } });

    [
        [dom.inspX, 'x', -MAX_CANVAS_RES, MAX_CANVAS_RES, 0], [dom.inspY, 'y', -MAX_CANVAS_RES, MAX_CANVAS_RES, 0],
        [dom.inspW, 'width', MIN_LAYER_SIZE, MAX_CANVAS_RES, 0], [dom.inspH, 'height', MIN_LAYER_SIZE, MAX_CANVAS_RES, 0],
        [dom.inspScale, 'scale', 0.1, 4, 3], [dom.inspZ, 'z_index', 0, 9999, 0], [dom.inspOpacity, 'opacity', 0, 1, 3],
    ].forEach(([inp, prop, min, max, dec]) => inp.addEventListener('input', () => {
        const l = getSelectedLayer(), v = Number(inp.value);
        if (!l || !Number.isFinite(v)) return;
        const c = clamp(v, min, max, l[prop]);
        l[prop] = dec > 0 ? roundTo(c, dec) : Math.round(c);
        markMutated();
    }));

    dom.filterEnabled.addEventListener('change', () => { const l = getSelectedLayer(); if (l) { l.filters = normalizeLayerFilters(l.filters); l.filters.enabled = dom.filterEnabled.checked; markMutated(); } });
    dom.filterBlend.addEventListener('change', () => {
        const l = getSelectedLayer();
        if (!l) return;
        l.filters = normalizeLayerFilters(l.filters);
        const b = dom.filterBlend.value || 'normal';
        l.filters.blend_mode = ALLOWED_BLEND_MODES.has(b) ? b : 'normal';
        if (l.filters.blend_mode !== 'normal') l.filters.enabled = true;
        markMutated();
    });
    dom.filterSliders.addEventListener('input', (ev) => {
        const prop = ev.target?.dataset?.fltProp;
        const spec = FILTER_RANGE_SPECS.find((s) => s[2] === prop);
        const l = getSelectedLayer(), v = Number(ev.target.value);
        if (!l || !spec || !Number.isFinite(v)) return;
        l.filters = normalizeLayerFilters(l.filters);
        const c = clamp(v, spec[4], spec[5], FILTER_DEFAULTS[prop]);
        l.filters[prop] = spec[7] > 0 ? roundTo(c, spec[7]) : Math.round(c);
        l.filters.enabled = true;
        markMutated();
    });
    FILTER_NUM_SPECS.forEach(([id, prop, min, max]) => $(id)?.addEventListener('input', (ev) => {
        const l = getSelectedLayer(), v = Number(ev.target.value);
        if (!l || !Number.isFinite(v)) return;
        l.filters = normalizeLayerFilters(l.filters);
        l.filters[prop] = Math.round(clamp(v, min, max, FILTER_DEFAULTS[prop]));
        l.filters.enabled = true;
        markMutated();
    }));
    dom.fltShadowColor.addEventListener('input', () => {
        const l = getSelectedLayer();
        if (!l) return;
        l.filters = normalizeLayerFilters(l.filters);
        l.filters.drop_shadow_color = normalizeHexColor(dom.fltShadowColor.value, '#000000');
        if (l.filters.drop_shadow_blur > 0) l.filters.enabled = true;
        markMutated();
    });

    window.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); return saveLayout(); }
        if (ev.key === 'Escape') {
            if (dom.sceneModal.classList.contains('open')) return closeSceneModal();
            if (dom.settingsDrawer.classList.contains('open')) return closePluginSettingsDrawer();
        }
        const tag = ev.target?.tagName?.toUpperCase() || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        const l = getSelectedLayer();
        if (!l || l.locked) return;
        const step = ev.shiftKey ? 10 : 1;
        const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
        if (!delta) return;
        ev.preventDefault();
        l.x = clamp(l.x + delta[0], -MAX_CANVAS_RES, MAX_CANVAS_RES, l.x);
        l.y = clamp(l.y + delta[1], -MAX_CANVAS_RES, MAX_CANVAS_RES, l.y);
        markMutated();
    });

    dom.btnSceneModalCancel.addEventListener('click', closeSceneModal);
    dom.sceneModal.addEventListener('click', (ev) => { if (ev.target === dom.sceneModal) closeSceneModal(); });
    dom.sceneModalColor.addEventListener('input', (ev) => syncSceneModalSwatches(ev.target.value));
    dom.sceneModalSwatches.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('.scene-modal-color-swatch');
        if (!btn) return;
        dom.sceneModalColor.value = btn.dataset.color;
        syncSceneModalSwatches(btn.dataset.color);
    });
    dom.sceneModalForm.addEventListener('submit', (ev) => { ev.preventDefault(); submitSceneModal(); });

    window.addEventListener('resize', updateStageViewportScale);
    if (typeof ResizeObserver === 'function') new ResizeObserver(updateStageViewportScale).observe(dom.stageViewport);
}

(async function init() {
    bindEvents();
    applyLocale(locale, false);
    try {
        const [pluginsResp, sceneResp] = await Promise.all([Dambo.plugins.list(), Dambo.scene.list()]);
        availablePlugins = (Array.isArray(pluginsResp) ? pluginsResp : []).filter((p) => p && !isSelfCanvasId(p.plugin_id) && !isSelfCanvasId(p.plugin_name));
        businessScenes = (Array.isArray(sceneResp?.scenes) ? sceneResp.scenes : []).filter((s) => s && Number(s.id) > 0);
        const urlRef = (typeof Dambo.scene?.key === 'string' && Dambo.scene.key) || (Dambo.scene?.id > 0 ? String(Dambo.scene.id) : '');
        const urlMatched = findScene(urlRef);
        const activeId = Number(sceneResp?.active_scene || 0);
        const initialId = urlMatched ? Number(urlMatched.id)
            : (activeId > 0 && businessScenes.some((s) => Number(s.id) === activeId) ? activeId : (businessScenes[0]?.id || 0));
        renderPluginLibrary();
        await loadEditingScene(initialId);
        const params = new URLSearchParams(window.location.search || '');
        if (params.get('action') === 'new') {
            params.delete('action');
            const qs = params.toString();
            window.history?.replaceState?.(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
            openSceneModal('create');
        }
    } catch (err) {
        console.error('[canvas/m] bootstrap failed:', err);
        showToast(String(err?.message || err), 'danger');
    }
})();
