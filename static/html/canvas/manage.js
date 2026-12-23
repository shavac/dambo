import { copyToClipboard, createAuthModalController, createToast, delegateActions, formatPresetLabel, updateUrlPresetParam } from '/sdk/shared/manage-kit.js';
import { createIcon } from '/sdk/shared/icons.js';
import {
    DEFAULT_WIDTH, DEFAULT_HEIGHT, MIN_LAYER_SIZE, MIN_CANVAS_RES, MAX_CANVAS_RES,
    ALLOWED_BLEND_MODES, FILTER_DEFAULTS, isSelfCanvasId, normalizeLayerRole, normalizeLayerPreset,
    normalizeLayerFilters, buildLayerFilterCss, normalizeLayout,
} from './shared.js';

const { el, clamp, roundTo, normalizeHexColor, resolveLocale } = Dambo.utils;
const $ = (id) => document.getElementById(id);
const setText = (id, text) => { const n = $(id); if (n) n.textContent = text; };

const LOCALE_KEY = 'dambo_admin_locale';
const GRID_STEP = 10, CENTER_SNAP_THRESHOLD = 8, MAX_LAYERS = 64;
const RESOLUTION_GROUPS = [
    {
        groupKey: 'res_group_live',
        items: [
            { id: 'live_1080p', width: 1920, height: 1080, labelKey: 'res_live_1080p' },
            { id: 'live_720p', width: 1280, height: 720, labelKey: 'res_live_720p' },
            { id: 'live_1080p_v', width: 1080, height: 1920, labelKey: 'res_live_1080p_v' },
            { id: 'live_720p_v', width: 720, height: 1280, labelKey: 'res_live_720p_v' },
            { id: 'live_2k_v', width: 1440, height: 2560, labelKey: 'res_live_2k_v' },
        ],
    },
    {
        groupKey: 'res_group_desktop',
        items: [
            { id: 'desk_4k', width: 3840, height: 2160, labelKey: 'res_desk_4k' },
            { id: 'desk_2k', width: 2560, height: 1440, labelKey: 'res_desk_2k' },
            { id: 'desk_uw_2k', width: 3440, height: 1440, labelKey: 'res_desk_uw_2k' },
            { id: 'desk_uw_1080', width: 2560, height: 1080, labelKey: 'res_desk_uw_1080' },
            { id: 'desk_16_10_2k', width: 2560, height: 1600, labelKey: 'res_desk_16_10_2k' },
            { id: 'desk_16_10_1200', width: 1920, height: 1200, labelKey: 'res_desk_16_10_1200' },
            { id: 'desk_5k', width: 5120, height: 2880, labelKey: 'res_desk_5k' },
        ],
    },
];
const ALL_RESOLUTIONS = RESOLUTION_GROUPS.flatMap((g) => g.items);

const I18N = {
    page_title: ['画布编排器 · Canvas Preset 编辑器', 'Canvas Editor · Preset Layout Manager', 'キャンバスエディタ · プリセット配置'],
    brand_title: ['画布编排', 'Canvas', 'キャンバス'],
    preset_label: ['画布预设', 'Canvas Preset', 'プリセット'],
    btn_preset_create: ['新建', 'New', '新規'], btn_preset_edit: ['重命名', 'Rename', '名前変更'], btn_preset_delete: ['删除', 'Delete', '削除'],
    preset_key_placeholder: ['英文标识 (如 chat / raid)', 'Key (e.g. chat / raid)', '英字キー (例: chat)'],
    preset_label_placeholder: ['显示名称…', 'Display label…', '表示名…'],
    create_preset_title: ['新建画布预设', 'New Canvas Preset', '新規キャンバスプリセット'],
    create_preset_desc: ['输入预设英文标识与显示名称，创建后可通过 /canvas/?preset=<key> 访问。', 'Enter a URL-safe preset key and label. Access via /canvas/?preset=<key>.', '英字キーと表示名を入力します。/canvas/?preset=<key> でアクセスできます。'],
    edit_preset_title: ['重命名画布预设', 'Rename Canvas Preset', 'プリセット名を変更'],
    edit_preset_desc: ['修改当前画布预设的显示名称。', 'Update the display label for the current canvas preset.', '現在のプリセットの表示名を変更します。'],
    preset_modal_key_label: ['英文标识 (Preset)', 'Preset Key', '英字キー (Preset)'],
    preset_modal_label_label: ['显示名称', 'Display Label', '表示名'],
    preset_modal_key_hint: ['小写字母或数字开头，仅限 a-z、0-9、-、_（1–32 字符，不可为 default）', 'Start with a-z or 0-9; lowercase letters, digits, -, _ only (1–32 chars, not default)', '英小文字・数字で始まり、a-z / 0-9 / - / _ のみ（1〜32文字・default不可）'],
    create_preset_submit: ['确认创建', 'Create Preset', '作成する'], edit_preset_submit: ['保存修改', 'Save Changes', '変更を保存'],
    res_label: ['分辨率', 'Resolution', '解像度'],
    res_group_live: ['直播常用', 'Live Streaming', '配信向け'],
    res_group_desktop: ['桌面常用', 'Desktop', 'デスクトップ'],
    res_live_1080p: ['1080p 横屏 16:9 (1920×1080)', '1080p Landscape 16:9 (1920×1080)', '1080p 横 16:9 (1920×1080)'],
    res_live_720p: ['720p 横屏 16:9 (1280×720)', '720p Landscape 16:9 (1280×720)', '720p 横 16:9 (1280×720)'],
    res_live_1080p_v: ['1080p 竖屏 9:16 (1080×1920)', '1080p Portrait 9:16 (1080×1920)', '1080p 縦 9:16 (1080×1920)'],
    res_live_720p_v: ['720p 竖屏 9:16 (720×1280)', '720p Portrait 9:16 (720×1280)', '720p 縦 9:16 (720×1280)'],
    res_live_2k_v: ['2K 竖屏 9:16 (1440×2560)', '2K Portrait 9:16 (1440×2560)', '2K 縦 9:16 (1440×2560)'],
    res_desk_4k: ['4K UHD 16:9 (3840×2160)', '4K UHD 16:9 (3840×2160)', '4K UHD 16:9 (3840×2160)'],
    res_desk_2k: ['2K QHD 16:9 (2560×1440)', '2K QHD 16:9 (2560×1440)', '2K QHD 16:9 (2560×1440)'],
    res_desk_uw_2k: ['2K 带鱼屏 21:9 (3440×1440)', '2K Ultrawide 21:9 (3440×1440)', '2K ウルトラワイド 21:9 (3440×1440)'],
    res_desk_uw_1080: ['1080p 带鱼屏 21:9 (2560×1080)', '1080p Ultrawide 21:9 (2560×1080)', '1080p ウルトラワイド 21:9 (2560×1080)'],
    res_desk_16_10_2k: ['2.5K 16:10 (2560×1600)', '2.5K 16:10 (2560×1600)', '2.5K 16:10 (2560×1600)'],
    res_desk_16_10_1200: ['WUXGA 16:10 (1920×1200)', 'WUXGA 16:10 (1920×1200)', 'WUXGA 16:10 (1920×1200)'],
    res_desk_5k: ['5K 16:9 (5120×2880)', '5K 16:9 (5120×2880)', '5K 16:9 (5120×2880)'],
    res_custom: ['自定义分辨率…', 'Custom…', 'カスタム…'],
    res_custom_w_tip: ['自定义画布宽度 (320–7680)', 'Custom width (320–7680)', 'カスタム幅 (320–7680)'],
    res_custom_h_tip: ['自定义画布高度 (320–7680)', 'Custom height (320–7680)', 'カスタム高さ (320–7680)'],
    snap_text: ['网格吸附 (10px)', 'Grid Snap (10px)', 'グリッド吸着 (10px)'],
    bg_label: ['预览底色', 'Preview BG', 'プレビュー背景'],
    bg_checker: ['棋盘格', 'Checker', '市松模様'], bg_dark: ['深色底', 'Dark', 'ダーク'], bg_light: ['浅色底', 'Light', 'ライト'],
    btn_copy_locked: ['复制画布链接', 'Copy Canvas URL', 'キャンバスURLをコピー'],
    btn_copy_locked_tip: ['复制当前预设的画布展示端链接 (/canvas/?preset=…)', 'Copy display URL for this canvas preset (/canvas/?preset=…)', 'このプリセットのキャンバス表示URLをコピー'],
    btn_save: ['保存并同步', 'Save & Sync', '保存して同期'], btn_saving: ['保存中…', 'Saving…', '保存中…'],
    plugins_title: ['插件库', 'Plugin Library', 'プラグイン一覧'],
    plugins_hint: ['点击插件添加到画布（仅挂载展示端或输入端）', 'Click to add layer (display or input role only)', 'クリックしてレイヤー追加（表示端または入力端のみ）'],
    plugin_add: ['+ 添加', '+ Add', '+ 追加'], plugins_empty: ['暂无可添加的子插件', 'No available child plugins', '追加可能なプラグインがありません'],
    layers_title: ['图层列表', 'Layers', 'レイヤー一覧'],
    layers_hint: ['拖拽行排序调整 z-index（上方图层在前）', 'Drag rows to reorder z-index (top renders in front)', 'ドラッグで重なり順（z-index）を変更'],
    layers_empty: ['当前预设暂无图层，点击上方插件即可添加', 'No layers in this preset yet. Click a plugin above to add one.', 'レイヤーがありません。上のプラグインをクリックして追加してください。'],
    stage_kbd_hint: ['方向键 1px · Shift+方向键 10px · Ctrl+S 保存', 'Arrows 1px · Shift+Arrows 10px · Ctrl+S Save', '矢印 1px · Shift+矢印 10px · Ctrl+S 保存'],
    no_business_scenes: ['暂无可用画布预设，请点击上方「新建」创建一个预设。', 'No canvas presets available. Click "New" above to create one.', 'プリセットがありません。上の「新規」から作成してください。'],
    inspector_title: ['属性检查器', 'Inspector', 'インスペクター'],
    insp_empty_title: ['未选中图层', 'No Layer Selected', 'レイヤー未選択'],
    insp_empty_desc: ['点击左侧插件添加图层，或在舞台中点选图层以调整位置、挂载端别与插件 Preset。', 'Add a plugin from the left or click a layer on stage to edit geometry, role, and preset.', '左のプラグインから追加するか、ステージ上のレイヤーを選択して調整します。'],
    lbl_name: ['图层名称', 'Layer Name', 'レイヤー名'], lbl_plugin: ['来源插件', 'Plugin', 'プラグイン'],
    lbl_layer_role: ['挂载端别', 'Mounted Role', 'マウント端'],
    layer_role_display: ['▣ 展示端 (/)', '▣ Display (/)', '▣ 表示端 (/)'],
    layer_role_input: ['✎ 输入端 (/i)', '✎ Input (/i)', '✎ 入力端 (/i)'],
    lbl_layer_preset: ['插件预设 (Preset)', 'Plugin Preset', 'プラグインプリセット'],
    preset_default_opt: ['默认 (default)', 'Default (default)', 'デフォルト (default)'],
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
    auth_desc: ['当前处于 Strict 安全模式，请输入管理令牌以保存画布修改。', 'Strict security mode requires the admin token to modify canvas presets.', 'Strict モードでは変更に管理トークンが必要です。'],
    auth_placeholder: ['输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'],
    auth_cancel: ['取消', 'Cancel', 'キャンセル'], auth_submit: ['解锁并重试', 'Unlock & Retry', '解除して再試行'],
    drawer_open_tab: ['新标签页打开 ↗', 'Open in New Tab ↗', '新しいタブで開く ↗'],
    tip_config_layer: ['打开该插件的设置页', 'Open plugin settings', 'プラグイン設定を開く'],
    tip_toggle_visible: ['切换显隐', 'Toggle visibility', '表示/非表示を切替'],
    tip_toggle_lock: ['切换锁定', 'Toggle lock', 'ロックを切替'], tip_delete_layer: ['删除图层', 'Delete layer', 'レイヤーを削除'],
    toast_saved: ['已保存并同步预设：{preset}', 'Saved & synced preset: {preset}', 'プリセット「{preset}」を保存しました'],
    toast_save_failed: ['保存失败：{error}', 'Save failed: {error}', '保存失敗：{error}'],
    toast_copied_locked: ['已复制画布链接：{url}', 'Copied canvas URL: {url}', 'キャンバスURLをコピーしました：{url}'],
    toast_copy_failed: ['复制失败，请检查剪贴板权限', 'Clipboard copy failed', 'コピーに失敗しました'],
    toast_max_layers: ['最多支持 {max} 个图层', 'Maximum {max} layers allowed', 'レイヤー上限は {max} 件です'],
    toast_added_layer: ['已添加图层：{name}', 'Added layer: {name}', 'レイヤーを追加：{name}'],
    toast_unsaved_confirm: ['当前预设存在未保存修改，切换将丢弃更改，确定继续吗？', 'You have unsaved changes. Discard and switch preset?', '未保存の変更があります。破棄して切り替えますか？'],
    toast_preset_created: ['已新建预设：{name}', 'Created preset: {name}', 'プリセットを作成しました：{name}'],
    toast_preset_saved: ['已更新预设：{name}', 'Updated preset: {name}', 'プリセットを更新しました：{name}'],
    toast_preset_deleted: ['已删除预设：{name}', 'Deleted preset: {name}', 'プリセットを削除しました：{name}'],
    confirm_delete_preset: ['确定删除画布预设「{name}」及其布局配置吗？此操作不可撤销。', 'Delete canvas preset "{name}" and its layout? This cannot be undone.', 'プリセット「{name}」を削除しますか？'],
    err_preset_key_invalid: ['英文标识须以小写字母或数字开头，仅限 a-z/0-9/-/_（1–32 字符，不可为 default）', 'Key must start with a-z or 0-9, only a-z/0-9/-/_ (1–32 chars, not default)', '英字キーの形式が無効です（a-z/0-9/-/_、1〜32文字、default不可）'],
    err_preset_label_empty: ['显示名称不能为空', 'Display label cannot be empty', '表示名を入力してください'],
};

const FILTER_PRESETS = {
    none: { ...FILTER_DEFAULTS },
    soft: { ...FILTER_DEFAULTS, enabled: true, brightness: 108, contrast: 94, saturate: 112, blur: 0.5 },
    mono: { ...FILTER_DEFAULTS, enabled: true, grayscale: 100, contrast: 112 },
    retro: { ...FILTER_DEFAULTS, enabled: true, sepia: 58, contrast: 95, brightness: 104, saturate: 88 },
    vivid: { ...FILTER_DEFAULTS, enabled: true, contrast: 114, saturate: 145, brightness: 104 },
    shadow: { ...FILTER_DEFAULTS, enabled: true, drop_shadow_blur: 14, drop_shadow_x: 0, drop_shadow_y: 4, drop_shadow_color: '#000000' },
};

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

let canvasPresets = [], editingPreset = 'chat', availablePlugins = [];
let layout = { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] };
let selectedLayerId = null, dirty = false, saving = false, gridSnap = true, previewBg = 'checker';
let stageScale = 0.5, addOffsetStep = 0, draggingLayerListId = null, activeInteraction = null;
let filterDrawerOpen = false, presetModalMode = 'create', drawerFullUrl = '', drawerPluginId = '', drawerLayerId = '';
const stageNodes = new Map();

const dom = {
    app: $('canvas-editor-app'), presetSelect: $('preset-select'),
    btnPresetEdit: $('btn-preset-edit'), btnPresetDelete: $('btn-preset-delete'),
    localeSelect: $('locale-select'), btnSaveSync: $('btn-save-sync'), saveDirtyDot: $('save-dirty-dot'),
    resPresetSelect: $('res-preset-select'),
    inputResW: $('input-res-w'), inputResH: $('input-res-h'), chkGridSnap: $('chk-grid-snap'),
    btnBgChecker: $('btn-bg-checker'), btnBgDark: $('btn-bg-dark'), btnBgLight: $('btn-bg-light'),
    btnCopyLocked: $('btn-copy-locked-url'),
    pluginCount: $('plugin-lib-count'), pluginList: $('plugin-library-list'),
    layerCount: $('layer-list-count'), layerList: $('layer-stack-list'),
    stageScenePill: $('stage-scene-pill'), stageResPill: $('stage-res-pill'), stageZoomPill: $('stage-zoom-pill'),
    stageViewport: $('stage-viewport'), stageNoScenes: $('stage-no-scenes'),
    stageFrame: $('stage-frame'), stageLayersHost: $('stage-layers-host'),
    guideV: $('guide-v'), guideH: $('guide-h'), dragShield: $('stage-drag-shield'),
    inspEmpty: $('inspector-empty'), inspForm: $('inspector-form'),
    inspName: $('insp-name'), inspPluginId: $('insp-plugin-id'),
    inspLayerRole: $('insp-layer-role'), inspLayerPreset: $('insp-layer-preset'),
    inspEffectiveUrl: $('insp-effective-url'),
    btnInspOpenConfig: $('btn-insp-open-plugin-config'),
    inspX: $('insp-x'), inspY: $('insp-y'), inspW: $('insp-w'), inspH: $('insp-h'),
    inspScale: $('insp-scale'), inspZ: $('insp-z'),
    inspOpacityRange: $('insp-opacity-range'), inspOpacity: $('insp-opacity'), inspOpacityVal: $('insp-opacity-val'),
    inspVisible: $('insp-visible'), inspLocked: $('insp-locked'),
    filterDrawer: $('insp-filter-drawer'), btnToggleFilterDrawer: $('btn-toggle-filter-drawer'),
    filterDrawerBody: $('insp-filter-drawer-body'), filterBadge: $('insp-filter-badge'),
    filterEnabled: $('insp-filter-enabled'), filterBlend: $('insp-filter-blend'),
    filterSliders: $('insp-filter-sliders'), fltShadowColor: $('insp-flt-shadow-color'),
    presetModal: $('preset-modal'), presetModalForm: $('preset-modal-form'),
    presetModalKey: $('preset-modal-key-input'), presetModalLabel: $('preset-modal-label-input'),
    presetModalErr: $('preset-modal-error-text'), btnPresetModalCancel: $('btn-preset-modal-cancel'),
    btnPresetModalSubmit: $('btn-preset-modal-submit'),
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
const findPreset = (name) => canvasPresets.find((p) => p.name === name) || null;
const formatCanvasPresetLabel = (p) => {
    if (!p) return editingPreset || 'default';
    const lbl = formatPresetLabel(p, locale, p.name);
    return lbl === p.name ? p.name : `${lbl} (${p.name})`;
};

function resolvePluginMeta(pluginId) {
    const clean = String(pluginId || '').trim();
    if (!clean || isSelfCanvasId(clean)) return null;
    return availablePlugins.find((p) => p.plugin_id === clean || p.plugin_name === clean) || null;
}

function resolvePluginRouteName(pluginId) {
    const m = resolvePluginMeta(pluginId);
    if (m?.plugin_name && !isSelfCanvasId(m.plugin_name)) return m.plugin_name;
    const clean = String(pluginId || '').trim();
    return clean && !isSelfCanvasId(clean) ? clean : '';
}

const scenePresetName = () => normalizeLayerPreset(editingPreset);

function buildEffectiveLayerUrl(layer, forPreview) {
    const route = resolvePluginRouteName(layer.plugin_id);
    if (!route) return '';
    const role = normalizeLayerRole(layer.role);
    const preset = normalizeLayerPreset(layer.preset);
    const qs = new URLSearchParams();
    if (preset !== 'default') qs.set('preset', preset);
    if (forPreview) qs.set('canvas_preview', '1');
    const q = qs.toString();
    return `/${encodeURIComponent(route)}/${role === 'input' ? 'i' : ''}${q ? `?${q}` : ''}`;
}

function buildLayerSettingsUrl(layer) {
    const route = layer ? resolvePluginRouteName(layer.plugin_id) : '';
    if (!route) return '';
    const preset = scenePresetName();
    const base = `/${encodeURIComponent(route)}/s`;
    return preset !== 'default' ? `${base}?preset=${encodeURIComponent(preset)}` : base;
}

function openPluginSettingsDrawer(layer) {
    if (!layer) return;
    const targetPreset = scenePresetName();
    if (normalizeLayerPreset(layer.preset) !== targetPreset) {
        layer.preset = targetPreset;
        markMutated();
    }
    const fullUrl = buildLayerSettingsUrl(layer);
    if (!fullUrl || !dom.settingsDrawer || !dom.drawerIframe) return;
    drawerFullUrl = fullUrl;
    drawerPluginId = String(layer.plugin_id || '');
    drawerLayerId = String(layer.id || '');
    const embedUrl = `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}embed=1`;
    const meta = resolvePluginMeta(layer.plugin_id);
    dom.drawerTitle.textContent = meta ? formatPluginTitle(meta) : (layer.name || layer.plugin_id);
    dom.drawerSceneBadge.textContent = `preset: ${targetPreset}`;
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

const buildCanvasOriginUrl = (presetName) => {
    const base = `${window.location?.origin || ''}/canvas/`;
    return presetName && presetName !== 'default' ? Dambo.preset.appendToUrl(base, presetName) : base;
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

function syncPresetModalText() {
    const isEdit = presetModalMode === 'edit';
    setText('ui-preset-modal-title', t(isEdit ? 'edit_preset_title' : 'create_preset_title'));
    setText('ui-preset-modal-desc', t(isEdit ? 'edit_preset_desc' : 'create_preset_desc'));
    dom.presetModalKey.placeholder = t('preset_key_placeholder');
    dom.presetModalLabel.placeholder = t('preset_label_placeholder');
    dom.presetModalKey.disabled = isEdit;
    setText('btn-preset-modal-submit', t(isEdit ? 'edit_preset_submit' : 'create_preset_submit'));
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
    setText('ui-save-btn-text', saving ? t('btn_saving') : t('btn_save'));
    dom.authInput.placeholder = t('auth_placeholder');
    syncPresetModalText();
    renderResolutionSelect(); renderPresetSelectors(); renderPluginLibrary(); renderLayerList(); renderInspector(); updateStageHeaderPills();
}

function renderPresetSelectors() {
    const has = canvasPresets.length > 0 && Boolean(findPreset(editingPreset));
    dom.presetSelect.disabled = canvasPresets.length === 0;
    dom.btnPresetEdit.disabled = dom.btnPresetDelete.disabled = dom.btnCopyLocked.disabled = !has;
    dom.btnSaveSync.disabled = saving || !has;
    dom.stageNoScenes.classList.toggle('hidden', canvasPresets.length > 0);
    dom.stageFrame.classList.toggle('hidden', canvasPresets.length === 0);
    dom.presetSelect.replaceChildren(...canvasPresets.map((p) =>
        el('option', { value: p.name, selected: p.name === editingPreset }, formatCanvasPresetLabel(p))
    ));
}

function updateStageHeaderPills() {
    const active = findPreset(editingPreset);
    dom.stageScenePill.textContent = active ? formatCanvasPresetLabel(active) : (editingPreset || '-');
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

function findMatchingResolutionId(w, h) {
    const hit = ALL_RESOLUTIONS.find((r) => r.width === w && r.height === h);
    return hit ? hit.id : 'custom';
}

function renderResolutionSelect() {
    if (!dom.resPresetSelect) return;
    const currentId = findMatchingResolutionId(layout.resolution.width, layout.resolution.height);
    const nodes = RESOLUTION_GROUPS.map((grp) =>
        el('optgroup', { label: t(grp.groupKey) },
            ...grp.items.map((item) => el('option', { value: item.id, selected: item.id === currentId }, t(item.labelKey))),
        ),
    );
    nodes.push(el('option', { value: 'custom', selected: currentId === 'custom' }, t('res_custom')));
    dom.resPresetSelect.replaceChildren(...nodes);
    dom.resPresetSelect.value = currentId;
}

function updateResolutionControls() {
    const { width: w, height: h } = layout.resolution;
    if (dom.resPresetSelect) dom.resPresetSelect.value = findMatchingResolutionId(w, h);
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
        const roleTag = normalizeLayerRole(layer.role) === 'input' ? '/i' : '/';
        const presetTag = normalizeLayerPreset(layer.preset);
        return el('div', {
            className: `layer-row${layer.id === selectedLayerId ? ' selected' : ''}${layer.visible ? '' : ' is-hidden'}`,
            draggable: 'true', dataset: { action: 'select-layer', layerId: layer.id },
        },
            el('span', 'layer-drag-grip', createIcon('grip', 12)),
            el('div', 'layer-row-info',
                el('span', 'layer-row-name', layer.name || layer.plugin_id),
                el('span', 'layer-row-sub mono', `${layer.plugin_id}${roleTag} · ${presetTag} · Z${layer.z_index}`),
            ),
            el('button', { type: 'button', className: 'layer-icon-btn', title: `${t('tip_config_layer')} (${buildLayerSettingsUrl(layer)})`, dataset: { action: 'layer-cfg', layerId: layer.id } }, createIcon('gear', 13)),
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

function renderLayerPresetOptions(layer) {
    const meta = resolvePluginMeta(layer.plugin_id);
    const list = Array.isArray(meta?.presets) ? meta.presets : [];
    const cur = normalizeLayerPreset(layer.preset);
    const opts = [el('option', { value: 'default', selected: cur === 'default' }, t('preset_default_opt'))];
    const seen = new Set(['default']);
    for (const p of list) {
        const name = String(p?.name || '').trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const lbl = p.label && p.label !== name ? `${p.label} (${name})` : name;
        opts.push(el('option', { value: name, selected: cur === name }, lbl));
    }
    if (cur !== 'default' && !seen.has(cur)) {
        opts.push(el('option', { value: cur, selected: true }, cur));
    }
    dom.inspLayerPreset.replaceChildren(...opts);
    dom.inspLayerPreset.value = cur;
}

function renderInspector() {
    const layer = getSelectedLayer();
    dom.inspEmpty.classList.toggle('hidden', Boolean(layer));
    dom.inspForm.classList.toggle('hidden', !layer);
    if (!layer) return;

    const setVal = (inp, val) => { if (inp && document.activeElement !== inp) inp.value = String(val); };
    setVal(dom.inspName, layer.name || '');
    dom.inspPluginId.textContent = layer.plugin_id;
    dom.inspLayerRole.value = normalizeLayerRole(layer.role);
    renderLayerPresetOptions(layer);
    dom.inspEffectiveUrl.textContent = buildEffectiveLayerUrl(layer, false);
    const cfgUrl = buildLayerSettingsUrl(layer);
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
        role: 'display', preset: scenePresetName(),
        x: snapValue(Math.max(0, Math.round((layout.resolution.width - w) / 2) + off - 60)),
        y: snapValue(Math.max(0, Math.round((layout.resolution.height - h) / 2) + off - 60)),
        width: w, height: h, z_index: maxZIndex() + 1, scale: 1, opacity: 1, visible: true,
        locked: false, filters: normalizeLayerFilters(null),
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

async function loadEditingPreset(presetName) {
    editingPreset = String(presetName || '').trim().toLowerCase() || (canvasPresets[0]?.name || '');
    selectedLayerId = null;
    updateUrlPresetParam(editingPreset);
    renderPresetSelectors();
    if (!editingPreset) {
        layout = { resolution: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }, layers: [] };
        setDirty(false);
        return renderAll();
    }
    try {
        const val = await Dambo.config.getForPreset(editingPreset, 'layout');
        layout = val ? normalizeLayout(val, { generateId: generateLayerId, includeLocked: true })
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
    if (saving || !editingPreset) return;
    saving = true;
    dom.btnSaveSync.disabled = true;
    setText('ui-save-btn-text', t('btn_saving'));
    try {
        const ok = await withAuth(() => Dambo.config.setForPreset(editingPreset, 'layout', buildPayloadForSave()));
        if (ok !== null) { setDirty(false); showToast(t('toast_saved', { preset: editingPreset }), 'ok'); }
    } catch (err) {
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    } finally {
        saving = false;
        dom.btnSaveSync.disabled = canvasPresets.length === 0;
        setText('ui-save-btn-text', t('btn_save'));
    }
}

async function reloadCanvasPresets(preferredName) {
    const resp = await Dambo.preset.list();
    canvasPresets = Array.isArray(resp?.presets) ? resp.presets : [];
    const next = preferredName && canvasPresets.some((p) => p.name === preferredName)
        ? preferredName : (canvasPresets[0]?.name || '');
    return loadEditingPreset(next);
}

function openPresetModal(mode) {
    const isEdit = mode === 'edit';
    if (isEdit) {
        const active = findPreset(editingPreset);
        if (!active) return;
        presetModalMode = 'edit';
        syncPresetModalText();
        dom.presetModalKey.value = active.name;
        dom.presetModalLabel.value = active.label || active.name;
    } else {
        if (dirty && !window.confirm(t('toast_unsaved_confirm'))) return;
        presetModalMode = 'create';
        syncPresetModalText();
        dom.presetModalKey.value = dom.presetModalLabel.value = '';
    }
    dom.presetModalErr.textContent = '';
    dom.presetModalErr.classList.add('hidden');
    dom.presetModal.classList.add('open');
    (isEdit ? dom.presetModalLabel : dom.presetModalKey).focus();
}

const closePresetModal = () => dom.presetModal.classList.remove('open');
const showPresetModalError = (msg) => { dom.presetModalErr.textContent = String(msg || ''); dom.presetModalErr.classList.remove('hidden'); };

async function submitPresetModal() {
    const isEdit = presetModalMode === 'edit';
    const key = dom.presetModalKey.value.trim().toLowerCase();
    const label = dom.presetModalLabel.value.trim();
    if (!isEdit && (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(key) || key === 'default')) {
        showPresetModalError(t('err_preset_key_invalid'));
        return dom.presetModalKey.focus();
    }
    if (!label) { showPresetModalError(t('err_preset_label_empty')); return dom.presetModalLabel.focus(); }
    dom.presetModalErr.classList.add('hidden');
    dom.btnPresetModalSubmit.disabled = true;
    try {
        if (isEdit) {
            const res = await withAuth(() => Dambo.preset.update(editingPreset, { label }));
            if (res === null) return;
            closePresetModal();
            showToast(t('toast_preset_saved', { name: label }), 'ok');
            await reloadCanvasPresets(editingPreset);
        } else {
            const res = await withAuth(() => Dambo.preset.create({ name: key, label }));
            if (res === null) return;
            closePresetModal();
            showToast(t('toast_preset_created', { name: label }), 'ok');
            await reloadCanvasPresets(key);
        }
    } catch (err) {
        showPresetModalError(err?.message || err);
    } finally {
        dom.btnPresetModalSubmit.disabled = false;
    }
}

async function deleteCurrentPreset() {
    const active = findPreset(editingPreset);
    if (!active) return;
    const label = formatCanvasPresetLabel(active);
    if (!window.confirm(t('confirm_delete_preset', { name: label }))) return;
    dom.btnPresetDelete.disabled = true;
    try {
        const res = await withAuth(() => Dambo.preset.remove(active.name));
        if (res === null) return;
        setDirty(false);
        showToast(t('toast_preset_deleted', { name: label }), 'ok');
        await reloadCanvasPresets('');
    } catch (err) { showToast(String(err?.message || err), 'danger'); }
    finally { dom.btnPresetDelete.disabled = canvasPresets.length === 0; }
}

function bindEvents() {
    buildFilterSliders();
    setFilterDrawerOpen(false);

    delegateActions(dom.app, {
        'preset-create': () => openPresetModal('create'),
        'preset-edit': () => openPresetModal('edit'),
        'preset-delete': () => deleteCurrentPreset(),
        'save-sync': () => saveLayout(),
        'set-bg': (btn) => {
            previewBg = btn.dataset.bg || 'checker';
            [dom.btnBgChecker, dom.btnBgDark, dom.btnBgLight].forEach((b) => b.classList.toggle('active', b === btn));
            dom.stageFrame.classList.remove('bg-checker', 'bg-dark', 'bg-light');
            dom.stageFrame.classList.add(`bg-${previewBg}`);
        },
        'copy-locked': () => {
            if (!editingPreset) return;
            const url = buildCanvasOriginUrl(editingPreset);
            copyToClipboard(url).then(() => showToast(t('toast_copied_locked', { url }), 'ok')).catch(() => showToast(t('toast_copy_failed'), 'danger'));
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
    dom.presetSelect.addEventListener('change', () => {
        const next = dom.presetSelect.value;
        if (next === editingPreset) return;
        if (dirty && !window.confirm(t('toast_unsaved_confirm'))) { dom.presetSelect.value = editingPreset; return; }
        loadEditingPreset(next);
    });
    dom.chkGridSnap.addEventListener('change', () => { gridSnap = dom.chkGridSnap.checked; });
    dom.resPresetSelect?.addEventListener('change', () => {
        const val = dom.resPresetSelect.value;
        if (val === 'custom') {
            dom.inputResW.focus();
            dom.inputResW.select();
            return;
        }
        const preset = ALL_RESOLUTIONS.find((r) => r.id === val);
        if (!preset) return;
        layout.resolution = { width: preset.width, height: preset.height };
        dom.inputResW.value = String(preset.width);
        dom.inputResH.value = String(preset.height);
        setDirty(true);
        updateResolutionControls();
    });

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
    dom.inspLayerRole.addEventListener('change', () => { const l = getSelectedLayer(); if (l) { l.role = normalizeLayerRole(dom.inspLayerRole.value); markMutated(); } });
    dom.inspLayerPreset.addEventListener('change', () => { const l = getSelectedLayer(); if (l) { l.preset = normalizeLayerPreset(dom.inspLayerPreset.value); markMutated(); } });
    [[dom.inspVisible, 'visible'], [dom.inspLocked, 'locked']].forEach(([cb, prop]) =>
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
            if (dom.presetModal.classList.contains('open')) return closePresetModal();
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

    dom.btnPresetModalCancel.addEventListener('click', closePresetModal);
    dom.presetModal.addEventListener('click', (ev) => { if (ev.target === dom.presetModal) closePresetModal(); });
    dom.presetModalForm.addEventListener('submit', (ev) => { ev.preventDefault(); submitPresetModal(); });

    window.addEventListener('resize', updateStageViewportScale);
    if (typeof ResizeObserver === 'function') new ResizeObserver(updateStageViewportScale).observe(dom.stageViewport);
}

(async function init() {
    bindEvents();
    applyLocale(locale, false);
    try {
        const [pluginsResp, presetResp] = await Promise.all([Dambo.plugins.list(), Dambo.preset.list()]);
        availablePlugins = (Array.isArray(pluginsResp) ? pluginsResp : []).filter((p) => p && !isSelfCanvasId(p.plugin_id) && !isSelfCanvasId(p.plugin_name));
        canvasPresets = Array.isArray(presetResp?.presets) ? presetResp.presets : [];
        const urlPreset = Dambo.preset?.name && Dambo.preset.name !== 'default' ? Dambo.preset.name : '';
        const initial = urlPreset && canvasPresets.some((p) => p.name === urlPreset) ? urlPreset : (canvasPresets[0]?.name || '');
        renderPluginLibrary();
        await loadEditingPreset(initial);
    } catch (err) {
        console.error('[canvas/s] bootstrap failed:', err);
        showToast(String(err?.message || err), 'danger');
    }
})();
