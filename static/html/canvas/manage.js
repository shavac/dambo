import { copyToClipboard, createToast, delegateActions } from '/sdk/shared/manage-kit.js';

const LOCALE_STORAGE_KEY = 'dambo_admin_locale';
const SVG_NS = 'http://www.w3.org/2000/svg';
const GRID_STEP = 10;
const CENTER_SNAP_THRESHOLD = 8;
const MIN_LAYER_SIZE = 40;
const MAX_LAYERS = 64;
const MIN_CANVAS_RES = 320;
const MAX_CANVAS_RES = 7680;
const RESOLUTIONS = { landscape: { width: 1920, height: 1080 }, portrait: { width: 1080, height: 1920 } };

// [zh-CN, en, ja]
const I18N_TABLE = {
    page_title: ['场景画布 · 直播场景与可视化编排台', 'Scene Canvas · Live Scene & Layout Manager', 'シーンキャンバス · 配信シーン管理と編集'],
    brand_title: ['场景画布', 'Scene Canvas', 'シーンキャンバス'],
    scene_label: ['直播场景', 'Live Scene', '配信シーン'],
    btn_scene_create: ['新建', 'New', '新規'],
    btn_scene_edit: ['编辑', 'Edit', '編集'],
    btn_scene_delete: ['删除', 'Delete', '削除'],
    scene_name_placeholder: ['场景名称…', 'Scene name…', 'シーン名…'],
    scene_slug_placeholder: ['英文标识 (如 chat)', 'Slug (e.g. chat)', '英字ID (例: chat)'],
    create_scene_title: ['新建直播场景', 'New Live Scene', '新規配信シーンを作成'],
    create_scene_desc: ['输入场景名称与英文标识，系统自动分配最小未使用正整数 ID，初始沿用 canvas 默认画布配置。', 'Enter a display name and optional URL-safe slug. The smallest unused positive integer ID is assigned automatically and inherits canvas defaults.', '表示名と英字IDを入力します。未使用の最小正整数IDが自動割当され、canvasのデフォルト設定を引き継ぎます。'],
    edit_scene_title: ['编辑直播场景', 'Edit Live Scene', '配信シーンを編集'],
    edit_scene_desc: ['修改当前直播场景的显示名称与英文标识，保存后同步更新场景链接。', 'Update the display name and English slug for the current live scene.', '現在の配信シーンの表示名と英字IDを編集します。'],
    scene_modal_name_label: ['场景名称', 'Scene Name', 'シーン名'],
    scene_modal_slug_label: ['英文标识 (Slug)', 'English Slug', '英字ID (Slug)'],
    scene_modal_color_label: ['场景主题色', 'Scene Color', 'シーンテーマカラー'],
    scene_modal_slug_hint: ['须以英文字母开头，仅限字母、数字、-、_（1–32 字符，唯一且选填）', 'Must start with a letter; letters, digits, -, _ only (1–32 chars, unique, optional)', '英字で始まり、英数字・-・_のみ（1〜32文字・重複不可・任意）'],
    create_scene_submit: ['确认创建', 'Create Scene', '作成する'],
    edit_scene_submit: ['保存修改', 'Save Changes', '変更を保存'],
    res_label: ['分辨率', 'Resolution', '解像度'],
    res_landscape: ['16:9 (1920×1080)', '16:9 (1920×1080)', '16:9 (1920×1080)'],
    res_portrait: ['9:16 (1080×1920)', '9:16 (1080×1920)', '9:16 (1080×1920)'],
    res_custom_w_tip: ['自定义场景宽度 (320–7680)', 'Custom scene width (320–7680)', 'カスタム幅 (320–7680)'],
    res_custom_h_tip: ['自定义场景高度 (320–7680)', 'Custom scene height (320–7680)', 'カスタム高さ (320–7680)'],
    snap_text: ['网格吸附 (10px)', 'Grid Snap (10px)', 'グリッド吸着 (10px)'],
    bg_label: ['预览底色', 'Preview BG', 'プレビュー背景'],
    bg_checker: ['棋盘格', 'Checker', '市松模様'],
    bg_dark: ['深色底', 'Dark', 'ダーク'],
    bg_light: ['浅色底', 'Light', 'ライト'],
    btn_copy_locked: ['复制本场景画布链接', 'Copy Scene Canvas URL', 'このシーンのURLをコピー'],
    btn_copy_locked_tip: ['始终展示本场景画布，适合粘贴到直播姬 / OBS 的独立场景中', 'Always renders this scene canvas; ideal for dedicated LiveHime / OBS scenes', 'このシーンを表示します（LiveHime / OBS の個別シーンに最適）'],
    btn_copy_follow: ['复制多场景可变画布链接', 'Copy Multi-Scene Canvas URL', 'マルチシーン切替URLをコピー'],
    btn_copy_follow_tip: ['随 Dambo 主控切换场景自动切换对应画布', 'Automatically switches canvas when the active scene changes in Dambo', 'Dambo メインパネルのシーン切替に合わせて自動で切り替わります'],
    btn_save: ['保存并同步', 'Save & Sync', '保存して同期'],
    btn_saving: ['保存中…', 'Saving…', '保存中…'],
    plugins_title: ['插件库', 'Plugin Library', 'プラグイン一覧'],
    plugins_hint: ['点击插件添加到画布（支持多实例，已排除 canvas）', 'Click to add layer (multi-instance supported; canvas excluded)', 'クリックしてレイヤー追加（複数追加可・canvasは除外）'],
    plugin_add: ['+ 添加', '+ Add', '+ 追加'],
    plugins_empty: ['暂无可添加的子插件', 'No available child plugins', '追加可能なプラグインがありません'],
    layers_title: ['图层列表', 'Layers', 'レイヤー一覧'],
    layers_hint: ['拖拽行排序调整 z-index（上方图层在前）', 'Drag rows to reorder z-index (top renders in front)', 'ドラッグで重なり順（z-index）を変更'],
    layers_empty: ['当前场景暂无图层，点击上方插件即可添加', 'No layers in this scene yet. Click a plugin above to add one.', 'レイヤーがありません。上のプラグインをクリックして追加してください。'],
    stage_kbd_hint: ['方向键 1px · Shift+方向键 10px · Ctrl+S 保存', 'Arrows 1px · Shift+Arrows 10px · Ctrl+S Save', '矢印 1px · Shift+矢印 10px · Ctrl+S 保存'],
    no_business_scenes: ['暂无可用直播场景，请点击上方「新建」创建一个直播场景。', 'No live scenes available. Click "New" above to create one.', '利用可能な配信シーンがありません。上の「新規」から作成してください。'],
    inspector_title: ['属性检查器', 'Inspector', 'インスペクター'],
    insp_empty_title: ['未选中图层', 'No Layer Selected', 'レイヤー未選択'],
    insp_empty_desc: ['点击左侧插件添加图层，或在舞台中点选图层以精确调整位置、尺寸、缩放、不透明度与参数模式。', 'Add a plugin from the left or click a layer on stage to edit geometry, scale, opacity, and parameter mode.', '左のプラグインから追加するか、ステージ上のレイヤーを選択して座標・サイズ・透明度を調整します。'],
    lbl_name: ['图层名称', 'Layer Name', 'レイヤー名'],
    lbl_plugin: ['来源插件', 'Plugin', 'プラグイン'],
    lbl_use_default: ['使用插件默认参数', 'Use Plugin Default Params', 'プラグインのデフォルト設定を使用'],
    btn_insp_open_plugin_config: ['配置此插件参数 ↗', 'Configure Plugin Params ↗', 'プラグイン設定を開く ↗'],
    lbl_w: ['宽度 (W)', 'Width (W)', '幅 (W)'],
    lbl_h: ['高度 (H)', 'Height (H)', '高さ (H)'],
    lbl_scale: ['缩放 (Scale)', 'Scale', '拡大率 (Scale)'],
    lbl_opacity: ['不透明度', 'Opacity', '不透明度'],
    lbl_visible: ['显示图层', 'Visible', '表示'],
    lbl_locked: ['锁定位置', 'Locked', 'ロック'],
    lbl_filters: ['图层滤镜', 'Layer Filters', 'レイヤーフィルター'],
    lbl_filter_enabled: ['启用滤镜', 'Enable Filters', 'フィルター有効化'],
    btn_filter_reset: ['重置', 'Reset', 'リセット'],
    filter_badge_on: ['已启用 · {count}', 'On · {count}', '有効 · {count}'],
    filter_badge_enabled: ['已启用', 'On', '有効'],
    preset_none: ['原画', 'Original', 'オリジナル'],
    preset_soft: ['柔光', 'Soft Glow', 'ソフト'],
    preset_mono: ['黑白', 'B&W', 'モノクロ'],
    preset_retro: ['复古', 'Retro', 'レトロ'],
    preset_vivid: ['鲜艳', 'Vivid', '鮮やか'],
    preset_shadow: ['投影', 'Drop Shadow', '影付き'],
    lbl_filter_blend: ['混合模式', 'Blend Mode', '描画モード'],
    blend_normal: ['正常 (Normal)', 'Normal', '通常 (Normal)'],
    blend_screen: ['滤色 (Screen)', 'Screen', 'スクリーン (Screen)'],
    blend_multiply: ['正片叠底 (Multiply)', 'Multiply', '乗算 (Multiply)'],
    blend_overlay: ['叠加 (Overlay)', 'Overlay', 'オーバーレイ (Overlay)'],
    blend_lighten: ['变亮 (Lighten)', 'Lighten', '比較(明) (Lighten)'],
    blend_darken: ['变暗 (Darken)', 'Darken', '比較(暗) (Darken)'],
    blend_color_dodge: ['颜色减淡 (Color Dodge)', 'Color Dodge', '覆い焼き (Color Dodge)'],
    lbl_flt_brightness: ['亮度', 'Brightness', '明るさ'],
    lbl_flt_contrast: ['对比度', 'Contrast', 'コントラスト'],
    lbl_flt_saturate: ['饱和度', 'Saturation', '彩度'],
    lbl_flt_hue: ['色相旋转', 'Hue Rotate', '色相回転'],
    lbl_flt_blur: ['高斯模糊', 'Gaussian Blur', 'ぼかし'],
    lbl_flt_grayscale: ['灰度', 'Grayscale', 'グレースケール'],
    lbl_flt_sepia: ['怀旧', 'Sepia', 'セピア'],
    lbl_flt_invert: ['反色', 'Invert', '色反転'],
    lbl_flt_shadow: ['投影扩散', 'Shadow Blur', 'ドロップシャドウ'],
    lbl_flt_shadow_x: ['阴影 X', 'Shadow X', '影 X'],
    lbl_flt_shadow_y: ['阴影 Y', 'Shadow Y', '影 Y'],
    lbl_flt_shadow_color: ['阴影色', 'Color', '影の色'],
    lbl_align: ['一键对齐', 'Quick Align', '整列'],
    align_left: ['左对齐', 'Left', '左揃え'],
    align_cx: ['水平居中', 'Center X', '左右中央'],
    align_right: ['右对齐', 'Right', '右揃え'],
    align_top: ['顶对齐', 'Top', '上揃え'],
    align_cy: ['垂直居中', 'Center Y', '上下中央'],
    align_bottom: ['底对齐', 'Bottom', '下揃え'],
    btn_duplicate: ['复制图层', 'Duplicate', '複製'],
    btn_front: ['置顶', 'To Front', '最前面へ'],
    btn_back: ['置底', 'To Back', '最背面へ'],
    btn_delete: ['删除图层', 'Delete', '削除'],
    auth_title: ['管理员解锁', 'Admin Unlock', '管理者ロック解除'],
    auth_desc: ['当前处于 Strict 安全模式，请输入管理令牌以保存场景修改。', 'Strict security mode requires the admin token to modify scenes.', 'Strict モードではシーン変更に管理トークンが必要です。'],
    auth_placeholder: ['输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'],
    auth_cancel: ['取消', 'Cancel', 'キャンセル'],
    auth_submit: ['解锁并重试', 'Unlock & Retry', '解除して再試行'],
    auth_failed: ['令牌验证失败：{error}', 'Unlock failed: {error}', '認証エラー：{error}'],
    scene_preset_chat: ['杂谈', 'Chat', '雑談'],
    scene_preset_game: ['游戏', 'Game', 'ゲーム'],
    scene_preset_sing: ['歌回', 'Sing', '歌枠'],
    scene_preset_watch: ['鉴赏', 'Watch', '同時視聴'],
    scene_preset_dashboard: ['仪表台', 'Dashboard', '配信ダッシュボード'],
    drawer_open_tab: ['新标签页打开 ↗', 'Open in New Tab ↗', '新しいタブで開く ↗'],
    drawer_close: ['关闭', 'Close', '閉じる'],
    layer_default_tag: ['默认参数', 'Default params', 'デフォルト設定'],
    layer_scene_tag: ['场景 #{id}', 'Scene #{id}', 'シーン #{id}'],
    tip_config_layer: ['打开该插件的配置页', 'Open plugin settings', 'プラグイン設定を開く'],
    tip_toggle_visible: ['切换显隐', 'Toggle visibility', '表示/非表示を切替'],
    tip_toggle_lock: ['切换锁定', 'Toggle lock', 'ロックを切替'],
    tip_delete_layer: ['删除图层', 'Delete layer', 'レイヤーを削除'],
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
    confirm_delete_scene: ['确定删除当前场景「{name}」及其全部布局与专属配置吗？此操作不可撤销。', 'Delete scene "{name}" and all its layout/config overrides? This cannot be undone.', '現在のシーン「{name}」を削除しますか？レイアウトと個別設定も削除されます。'],
    err_scene_name_empty: ['场景名称不能为空', 'Scene name cannot be empty', 'シーン名を入力してください'],
    err_scene_slug_invalid: ['英文标识须以字母开头，仅含字母/数字/-/_（1–32 字符）', 'Slug must start with a letter and use only letters, digits, - or _ (1–32 chars)', '英字IDは英字で始まり、英数字・-・_のみ使用できます（1〜32文字）'],
    err_scene_slug_reserved: ['英文标识不能使用保留字（如 general / new）', 'Slug cannot use a reserved keyword (e.g. general, new)', '予約語（general / new など）は使用できません'],
    err_scene_slug_conflict: ['英文标识「{slug}」已被其他场景占用', 'Slug "{slug}" is already used by another scene', '英字ID「{slug}」は既に使用されています'],
};

const STATIC_I18N_MAP = [
    ['ui-brand-title', 'brand_title'], ['ui-scene-label', 'scene_label'],
    ['btn-scene-create', 'btn_scene_create'], ['btn-scene-edit', 'btn_scene_edit'], ['btn-scene-delete', 'btn_scene_delete'],
    ['ui-res-label', 'res_label'], ['btn-res-landscape', 'res_landscape'], ['btn-res-portrait', 'res_portrait'],
    ['ui-snap-text', 'snap_text'], ['ui-bg-label', 'bg_label'],
    ['btn-bg-checker', 'bg_checker'], ['btn-bg-dark', 'bg_dark'], ['btn-bg-light', 'bg_light'],
    ['ui-plugins-title', 'plugins_title'], ['ui-plugins-hint', 'plugins_hint'],
    ['ui-layers-title', 'layers_title'], ['ui-layers-hint', 'layers_hint'],
    ['stage-kbd-hint', 'stage_kbd_hint'], ['stage-no-scenes', 'no_business_scenes'],
    ['ui-inspector-title', 'inspector_title'], ['ui-insp-empty-title', 'insp_empty_title'], ['ui-insp-empty-desc', 'insp_empty_desc'],
    ['ui-lbl-name', 'lbl_name'], ['ui-lbl-plugin', 'lbl_plugin'], ['ui-lbl-use-default', 'lbl_use_default'],
    ['btn-insp-open-plugin-config', 'btn_insp_open_plugin_config'],
    ['btn-drawer-open-tab', 'drawer_open_tab'],
    ['ui-lbl-w', 'lbl_w'], ['ui-lbl-h', 'lbl_h'], ['ui-lbl-scale', 'lbl_scale'], ['ui-lbl-opacity', 'lbl_opacity'],
    ['ui-lbl-visible', 'lbl_visible'], ['ui-lbl-locked', 'lbl_locked'],
    ['ui-lbl-filters', 'lbl_filters'], ['ui-lbl-filter-enabled', 'lbl_filter_enabled'], ['btn-insp-filter-reset', 'btn_filter_reset'],
    ['btn-preset-none', 'preset_none'], ['btn-preset-soft', 'preset_soft'], ['btn-preset-mono', 'preset_mono'],
    ['btn-preset-retro', 'preset_retro'], ['btn-preset-vivid', 'preset_vivid'], ['btn-preset-shadow', 'preset_shadow'],
    ['ui-lbl-filter-blend', 'lbl_filter_blend'], ['opt-blend-normal', 'blend_normal'], ['opt-blend-screen', 'blend_screen'],
    ['opt-blend-multiply', 'blend_multiply'], ['opt-blend-overlay', 'blend_overlay'], ['opt-blend-lighten', 'blend_lighten'],
    ['opt-blend-darken', 'blend_darken'], ['opt-blend-color-dodge', 'blend_color_dodge'],
    ['ui-lbl-flt-brightness', 'lbl_flt_brightness'], ['ui-lbl-flt-contrast', 'lbl_flt_contrast'],
    ['ui-lbl-flt-saturate', 'lbl_flt_saturate'], ['ui-lbl-flt-hue', 'lbl_flt_hue'],
    ['ui-lbl-flt-blur', 'lbl_flt_blur'], ['ui-lbl-flt-grayscale', 'lbl_flt_grayscale'],
    ['ui-lbl-flt-sepia', 'lbl_flt_sepia'], ['ui-lbl-flt-invert', 'lbl_flt_invert'],
    ['ui-lbl-flt-shadow', 'lbl_flt_shadow'], ['ui-lbl-flt-shadow-x', 'lbl_flt_shadow_x'],
    ['ui-lbl-flt-shadow-y', 'lbl_flt_shadow_y'], ['ui-lbl-flt-shadow-color', 'lbl_flt_shadow_color'],
    ['ui-lbl-align', 'lbl_align'], ['btn-align-left', 'align_left'], ['btn-align-cx', 'align_cx'],
    ['btn-align-right', 'align_right'], ['btn-align-top', 'align_top'], ['btn-align-cy', 'align_cy'], ['btn-align-bottom', 'align_bottom'],
    ['btn-layer-duplicate', 'btn_duplicate'], ['btn-layer-front', 'btn_front'], ['btn-layer-back', 'btn_back'], ['btn-layer-delete', 'btn_delete'],
    ['ui-auth-title', 'auth_title'], ['ui-auth-desc', 'auth_desc'], ['btn-auth-cancel', 'auth_cancel'], ['btn-auth-submit', 'auth_submit'],
];

const ALLOWED_BLEND_MODES = new Set(['normal', 'screen', 'multiply', 'overlay', 'lighten', 'darken', 'color-dodge']);
const FILTER_DEFAULTS = {
    enabled: false, blur: 0, brightness: 100, contrast: 100, saturate: 100, hue_rotate: 0,
    grayscale: 0, sepia: 0, invert: 0, drop_shadow_blur: 0, drop_shadow_x: 0, drop_shadow_y: 4,
    drop_shadow_color: '#000000', blend_mode: 'normal',
};
const FILTER_PRESETS = {
    none: { ...FILTER_DEFAULTS },
    soft: { ...FILTER_DEFAULTS, enabled: true, brightness: 108, contrast: 94, saturate: 112, blur: 0.5 },
    mono: { ...FILTER_DEFAULTS, enabled: true, grayscale: 100, contrast: 112 },
    retro: { ...FILTER_DEFAULTS, enabled: true, sepia: 58, contrast: 95, brightness: 104, saturate: 88 },
    vivid: { ...FILTER_DEFAULTS, enabled: true, contrast: 114, saturate: 145, brightness: 104 },
    shadow: { ...FILTER_DEFAULTS, enabled: true, drop_shadow_blur: 14, drop_shadow_x: 0, drop_shadow_y: 4, drop_shadow_color: '#000000' },
};
const FILTER_SLIDERS = [
    ['insp-flt-brightness', 'val-flt-brightness', 'brightness', 0, 200, 0, '%'],
    ['insp-flt-contrast', 'val-flt-contrast', 'contrast', 0, 200, 0, '%'],
    ['insp-flt-saturate', 'val-flt-saturate', 'saturate', 0, 200, 0, '%'],
    ['insp-flt-hue', 'val-flt-hue', 'hue_rotate', -180, 180, 0, '°'],
    ['insp-flt-blur', 'val-flt-blur', 'blur', 0, 40, 1, 'px'],
    ['insp-flt-grayscale', 'val-flt-grayscale', 'grayscale', 0, 100, 0, '%'],
    ['insp-flt-sepia', 'val-flt-sepia', 'sepia', 0, 100, 0, '%'],
    ['insp-flt-invert', 'val-flt-invert', 'invert', 0, 100, 0, '%'],
    ['insp-flt-shadow-blur', 'val-flt-shadow-blur', 'drop_shadow_blur', 0, 60, 0, 'px'],
    ['insp-flt-shadow-x', null, 'drop_shadow_x', -40, 40, 0, ''],
    ['insp-flt-shadow-y', null, 'drop_shadow_y', -40, 40, 0, ''],
];

const el = Dambo.utils.el;
const $ = (id) => document.getElementById(id);
const setText = (id, text) => { const n = $(id); if (n) n.textContent = text; };
const clampNum = (v, min, max, fb) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb; };
const roundTo = (v, d = 0) => { const f = Math.pow(10, d); return Math.round(v * f) / f; };
const normalizeLocale = (raw) => { const s = String(raw || '').trim().toLowerCase(); return s.startsWith('en') ? 'en' : (s.startsWith('ja') ? 'ja' : 'zh-CN'); };
const localeIdx = (loc) => (loc === 'en' ? 1 : (loc === 'ja' ? 2 : 0));

let locale = (() => {
    try { const s = window.localStorage?.getItem(LOCALE_STORAGE_KEY); if (s) return normalizeLocale(s); } catch (_) {}
    return normalizeLocale(navigator?.language || 'zh-CN');
})();

const t = (key, vars) => {
    const row = I18N_TABLE[key];
    const tpl = row ? (row[localeIdx(locale)] || row[0]) : key;
    return vars ? tpl.replace(/\{(\w+)\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`)) : tpl;
};

let businessScenes = [];
let editingSceneId = 0;
let availablePlugins = [];
let layout = { resolution: { width: 1920, height: 1080 }, layers: [] };
let selectedLayerId = null;
let dirty = false;
let saving = false;
let gridSnap = true;
let previewBg = 'checker';
let stageScale = 0.5;
let addOffsetStep = 0;
let draggingLayerListId = null;
let activeInteraction = null;
let pendingAuthRetry = null;
let filterDrawerOpen = false;
let sceneModalMode = 'create';
const stageNodes = new Map();

const dom = {
    app: $('canvas-editor-app'),
    sceneSelect: $('scene-select'), btnSceneEdit: $('btn-scene-edit'), btnSceneDelete: $('btn-scene-delete'),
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
    fltShadowColor: $('insp-flt-shadow-color'),
    sceneModal: $('scene-modal'), sceneModalForm: $('scene-modal-form'),
    sceneModalName: $('scene-modal-name-input'), sceneModalSlug: $('scene-modal-slug-input'),
    sceneModalColor: $('scene-modal-color-input'), sceneModalSwatches: $('scene-modal-color-swatches'),
    sceneModalErr: $('scene-modal-error-text'), btnSceneModalCancel: $('btn-scene-modal-cancel'),
    settingsDrawer: $('plugin-settings-drawer'), drawerTitle: $('drawer-plugin-title'),
    drawerSceneBadge: $('drawer-scene-badge'), drawerIframe: $('plugin-settings-iframe'),
    btnSceneModalSubmit: $('btn-scene-modal-submit'),
    authModal: $('auth-modal'), authForm: $('auth-form'), authInput: $('auth-token-input'), authErr: $('auth-error-text'),
};

const toastFn = createToast($('toast'));
const showToast = (msg, tone = 'ok') => toastFn(msg, tone, 3200);

function isSelfCanvasId(raw) {
    const lower = String(raw || '').trim().toLowerCase();
    return lower === 'scene' || lower === 'canvas';
}

const formatPluginTitle = (p) => {
    if (!p) return '';
    const map = p.title_i18n;
    if (map && typeof map === 'object') {
        if (map[locale]) return map[locale];
        const primary = locale.split('-')[0];
        if (primary && map[primary]) return map[primary];
    }
    return p.name || p.plugin_name || p.plugin_id || '';
};

const formatSceneName = (s) => {
    if (!s) return '';
    const p = String(s.preset_key || '').trim().toLowerCase();
    if (p === 'chat' || p === 'game' || p === 'sing' || p === 'watch' || p === 'dashboard') return t(`scene_preset_${p}`);
    return s.name || `#${s.id}`;
};

const sceneUrlKey = (s) => String(s?.url_key || s?.slug || (Number(s?.id) > 0 ? s.id : '')).trim();
const formatSceneLabelWithKey = (s) => {
    if (!s) return '-';
    const name = formatSceneName(s);
    const slug = String(s.slug || '').trim();
    if (slug && slug.toLowerCase() === String(name || '').trim().toLowerCase()) return name;
    return `${name} (${slug || `#${s.id}`})`;
};

function findBusinessSceneByRef(ref) {
    const raw = String(ref ?? '').trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) return Number(raw) > 0 ? (businessScenes.find((s) => Number(s.id) === Number(raw)) || null) : null;
    const lower = raw.toLowerCase();
    return businessScenes.find((s) => String(s.slug || '').trim().toLowerCase() === lower || String(s.url_key || '').trim().toLowerCase() === lower) || null;
}

const generateLayerId = () => (typeof crypto?.randomUUID === 'function' ? `l-${crypto.randomUUID().slice(0, 12)}` : `l-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);

function resolvePluginRouteName(pluginId) {
    const clean = String(pluginId || '').trim();
    if (!clean || isSelfCanvasId(clean)) return '';
    const matched = availablePlugins.find((p) => p.plugin_id === clean || p.plugin_name === clean);
    return matched?.plugin_name && !isSelfCanvasId(matched.plugin_name) ? matched.plugin_name : clean;
}

function buildEffectiveLayerUrl(layer, forPreview) {
    const routeName = resolvePluginRouteName(layer.plugin_id);
    if (!routeName) return '';
    const base = `/${encodeURIComponent(routeName)}/`;
    const qs = new URLSearchParams();
    if (!layer.use_default_params && editingSceneId > 0) {
        const key = sceneUrlKey(findBusinessSceneByRef(editingSceneId)) || String(editingSceneId);
        qs.set('scene', key);
    }
    if (forPreview) qs.set('canvas_preview', '1');
    const q = qs.toString();
    return q ? `${base}?${q}` : base;
}

function buildLayerManageUrl(layer) {
    const routeName = layer ? resolvePluginRouteName(layer.plugin_id) : '';
    if (!routeName) return '';
    const base = `/${encodeURIComponent(routeName)}/m`;
    if (!layer.use_default_params && editingSceneId > 0) {
        const key = sceneUrlKey(findBusinessSceneByRef(editingSceneId)) || String(editingSceneId);
        return `${base}?scene=${encodeURIComponent(key)}`;
    }
    return base;
}

let drawerFullUrl = '';
let drawerPluginId = '';
let drawerLayerId = '';

function openPluginSettingsDrawer(layer) {
    const fullUrl = buildLayerManageUrl(layer);
    if (!fullUrl || !dom.settingsDrawer || !dom.drawerIframe) return;
    drawerFullUrl = fullUrl;
    drawerPluginId = String(layer.plugin_id || '');
    drawerLayerId = String(layer.id || '');
    const embedUrl = fullUrl + (fullUrl.includes('?') ? '&embed=1' : '?embed=1');
    const pluginMeta = availablePlugins.find((p) => (p.plugin_id || p.plugin_name || p.name) === layer.plugin_id);
    const label = pluginMeta ? formatPluginTitle(pluginMeta) : (layer.name || layer.plugin_id);
    if (dom.drawerTitle) dom.drawerTitle.textContent = label;
    if (dom.drawerSceneBadge) {
        const sceneObj = findBusinessSceneByRef(editingSceneId);
        dom.drawerSceneBadge.textContent = layer.use_default_params
            ? t('layer_default_tag')
            : (sceneObj ? formatSceneLabelWithKey(sceneObj) : t('layer_scene_tag', { id: editingSceneId }));
    }
    if (dom.drawerIframe.getAttribute('src') !== embedUrl) {
        dom.drawerIframe.setAttribute('src', embedUrl);
    }
    dom.settingsDrawer.classList.add('open');
    dom.settingsDrawer.setAttribute('aria-hidden', 'false');
}

function closePluginSettingsDrawer() {
    if (!dom.settingsDrawer) return;
    dom.settingsDrawer.classList.remove('open');
    dom.settingsDrawer.setAttribute('aria-hidden', 'true');
    drawerFullUrl = '';
    drawerPluginId = '';
    drawerLayerId = '';
}

const openLayerPluginConfig = (layer) => {
    if (
        dom.settingsDrawer?.classList.contains('open') &&
        drawerLayerId &&
        drawerLayerId === String(layer?.id || '')
    ) {
        closePluginSettingsDrawer();
        return;
    }
    openPluginSettingsDrawer(layer);
};

function buildCanvasOriginUrl(sceneId) {
    const base = `${window.location?.origin || ''}/canvas/`;
    if (sceneId <= 0) return base;
    const key = sceneUrlKey(findBusinessSceneByRef(sceneId)) || String(sceneId);
    return Dambo.scene.appendToUrl(base, key);
}

function createSvgIcon(paths, size = 13) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
        .forEach(([k, v]) => svg.setAttribute(k, String(v)));
    paths.forEach(([tag, attrs]) => {
        const node = document.createElementNS(SVG_NS, tag);
        Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
        svg.appendChild(node);
    });
    return svg;
}

const ICONS = {
    eyeOn: () => createSvgIcon([['path', { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' }], ['circle', { cx: 12, cy: 12, r: 3 }]]),
    eyeOff: () => createSvgIcon([['path', { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' }], ['path', { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' }], ['line', { x1: 1, y1: 1, x2: 23, y2: 23 }]]),
    lockOn: () => createSvgIcon([['rect', { x: 3, y: 11, width: 18, height: 11, rx: 2, ry: 2 }], ['path', { d: 'M7 11V7a5 5 0 0 1 10 0v4' }]]),
    lockOff: () => createSvgIcon([['rect', { x: 3, y: 11, width: 18, height: 11, rx: 2, ry: 2 }], ['path', { d: 'M7 11V7a5 5 0 0 1 9.9-1' }]]),
    gear: () => createSvgIcon([['circle', { cx: 12, cy: 12, r: 3 }], ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }]]),
    trash: () => createSvgIcon([['polyline', { points: '3 6 5 6 21 6' }], ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }], ['path', { d: 'M10 11v6' }], ['path', { d: 'M14 11v6' }]]),
    grip: () => createSvgIcon([['circle', { cx: 9, cy: 6, r: 1.2 }], ['circle', { cx: 15, cy: 6, r: 1.2 }], ['circle', { cx: 9, cy: 12, r: 1.2 }], ['circle', { cx: 15, cy: 12, r: 1.2 }], ['circle', { cx: 9, cy: 18, r: 1.2 }], ['circle', { cx: 15, cy: 18, r: 1.2 }]], 12),
};

function normalizeFilterColor(raw, fb) {
    const s = String(raw || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
    return fb;
}

function normalizeLayerFilters(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    const blend = String(o.blend_mode || 'normal').trim().toLowerCase();
    return {
        enabled: Boolean(o.enabled),
        blur: roundTo(clampNum(o.blur, 0, 40, 0), 1),
        brightness: Math.round(clampNum(o.brightness, 0, 200, 100)),
        contrast: Math.round(clampNum(o.contrast, 0, 200, 100)),
        saturate: Math.round(clampNum(o.saturate, 0, 200, 100)),
        hue_rotate: Math.round(clampNum(o.hue_rotate, -180, 180, 0)),
        grayscale: Math.round(clampNum(o.grayscale, 0, 100, 0)),
        sepia: Math.round(clampNum(o.sepia, 0, 100, 0)),
        invert: Math.round(clampNum(o.invert, 0, 100, 0)),
        drop_shadow_blur: Math.round(clampNum(o.drop_shadow_blur, 0, 60, 0)),
        drop_shadow_x: Math.round(clampNum(o.drop_shadow_x, -40, 40, 0)),
        drop_shadow_y: Math.round(clampNum(o.drop_shadow_y, -40, 40, 4)),
        drop_shadow_color: normalizeFilterColor(o.drop_shadow_color, '#000000'),
        blend_mode: ALLOWED_BLEND_MODES.has(blend) ? blend : 'normal',
    };
}

function countActiveFilterEffects(f) {
    if (!f) return 0;
    return [f.blur > 0, f.brightness !== 100, f.contrast !== 100, f.saturate !== 100, f.hue_rotate !== 0,
        f.grayscale > 0, f.sepia > 0, f.invert > 0, f.drop_shadow_blur > 0, Boolean(f.blend_mode && f.blend_mode !== 'normal')].filter(Boolean).length;
}

const hasNonDefaultFilters = (f) => Boolean(f && (f.enabled || countActiveFilterEffects(f) > 0 || f.drop_shadow_x !== 0 || f.drop_shadow_y !== 4 || f.drop_shadow_color !== '#000000'));

function buildLayerFilterCss(f) {
    if (!f || !f.enabled) return '';
    const p = [];
    if (f.blur > 0) p.push(`blur(${f.blur}px)`);
    if (f.brightness !== 100) p.push(`brightness(${f.brightness}%)`);
    if (f.contrast !== 100) p.push(`contrast(${f.contrast}%)`);
    if (f.saturate !== 100) p.push(`saturate(${f.saturate}%)`);
    if (f.hue_rotate !== 0) p.push(`hue-rotate(${f.hue_rotate}deg)`);
    if (f.grayscale > 0) p.push(`grayscale(${f.grayscale}%)`);
    if (f.sepia > 0) p.push(`sepia(${f.sepia}%)`);
    if (f.invert > 0) p.push(`invert(${f.invert}%)`);
    if (f.drop_shadow_blur > 0) p.push(`drop-shadow(${f.drop_shadow_x}px ${f.drop_shadow_y}px ${f.drop_shadow_blur}px ${f.drop_shadow_color})`);
    return p.join(' ');
}

function setFilterDrawerOpen(nextOpen) {
    filterDrawerOpen = Boolean(nextOpen);
    dom.filterDrawer?.classList.toggle('is-open', filterDrawerOpen);
    dom.btnToggleFilterDrawer?.setAttribute('aria-expanded', filterDrawerOpen ? 'true' : 'false');
    dom.filterDrawerBody?.classList.toggle('hidden', !filterDrawerOpen);
}

function normalizeLayout(raw) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const res = obj.resolution && typeof obj.resolution === 'object' ? obj.resolution : {};
    const seen = new Set();
    const layers = [];
    (Array.isArray(obj.layers) ? obj.layers : []).forEach((item, i) => {
        if (!item || typeof item !== 'object') return;
        const id = String(item.id || '').trim() || generateLayerId();
        const pluginId = String(item.plugin_id || '').trim();
        if (!pluginId || isSelfCanvasId(pluginId) || seen.has(id)) return;
        seen.add(id);
        layers.push({
            id, plugin_id: pluginId, name: String(item.name || pluginId).trim().slice(0, 64),
            x: Math.round(clampNum(item.x, -7680, 7680, 0)), y: Math.round(clampNum(item.y, -7680, 7680, 0)),
            width: Math.round(clampNum(item.width, MIN_LAYER_SIZE, 7680, 480)), height: Math.round(clampNum(item.height, MIN_LAYER_SIZE, 7680, 360)),
            z_index: Math.round(clampNum(item.z_index, 0, 9999, i + 1)), scale: roundTo(clampNum(item.scale, 0.1, 4, 1), 3),
            opacity: roundTo(clampNum(item.opacity, 0, 1, 1), 3), visible: item.visible !== false,
            use_default_params: Boolean(item.use_default_params), locked: Boolean(item.locked),
            filters: normalizeLayerFilters(item.filters),
        });
    });
    return { resolution: { width: Math.round(clampNum(res.width, 320, 7680, 1920)), height: Math.round(clampNum(res.height, 320, 7680, 1080)) }, layers };
}

const setDirty = (next) => { dirty = Boolean(next); dom.saveDirtyDot?.classList.toggle('hidden', !dirty); };
const getSelectedLayer = () => (selectedLayerId ? (layout.layers.find((l) => l.id === selectedLayerId) || null) : null);
const maxZIndex = () => layout.layers.reduce((acc, l) => Math.max(acc, Number(l.z_index || 0)), 0);
const minZIndex = () => (layout.layers.length ? layout.layers.reduce((acc, l) => Math.min(acc, Number(l.z_index || 0)), Number(layout.layers[0].z_index || 1)) : 1);
const getSortedLayersDesc = () => layout.layers.slice().sort((a, b) => Number(b.z_index || 0) - Number(a.z_index || 0));

function syncSceneModalText() {
    const isEdit = sceneModalMode === 'edit';
    setText('ui-scene-modal-title', t(isEdit ? 'edit_scene_title' : 'create_scene_title'));
    setText('ui-scene-modal-desc', t(isEdit ? 'edit_scene_desc' : 'create_scene_desc'));
    setText('ui-scene-modal-name-label', t('scene_modal_name_label'));
    setText('ui-scene-modal-slug-label', t('scene_modal_slug_label'));
    setText('ui-scene-modal-slug-hint', t('scene_modal_slug_hint'));
    setText('ui-scene-modal-color-label', t('scene_modal_color_label'));
    if (dom.sceneModalName) dom.sceneModalName.placeholder = t('scene_name_placeholder');
    if (dom.sceneModalSlug) dom.sceneModalSlug.placeholder = t('scene_slug_placeholder');
    setText('btn-scene-modal-cancel', t('auth_cancel'));
    setText('btn-scene-modal-submit', t(isEdit ? 'edit_scene_submit' : 'create_scene_submit'));
}

function applyLocale(nextLocale, persist) {
    locale = normalizeLocale(nextLocale);
    if (persist) { try { window.localStorage?.setItem(LOCALE_STORAGE_KEY, locale); } catch (_) {} }
    document.documentElement.lang = locale;
    document.title = t('page_title');
    if (dom.localeSelect && dom.localeSelect.value !== locale) dom.localeSelect.value = locale;
    STATIC_I18N_MAP.forEach(([id, key]) => setText(id, t(key)));
    if (dom.inputResW) { dom.inputResW.title = t('res_custom_w_tip'); dom.inputResW.setAttribute('aria-label', t('res_custom_w_tip')); }
    if (dom.inputResH) { dom.inputResH.title = t('res_custom_h_tip'); dom.inputResH.setAttribute('aria-label', t('res_custom_h_tip')); }
    if (dom.btnCopyLocked) { dom.btnCopyLocked.textContent = t('btn_copy_locked'); dom.btnCopyLocked.title = t('btn_copy_locked_tip'); }
    if (dom.btnCopyFollow) { dom.btnCopyFollow.textContent = t('btn_copy_follow'); dom.btnCopyFollow.title = t('btn_copy_follow_tip'); }
    setText('ui-save-btn-text', saving ? t('btn_saving') : t('btn_save'));
    if (dom.authInput) dom.authInput.placeholder = t('auth_placeholder');
    syncSceneModalText();
    renderSceneSelectors();
    renderPluginLibrary();
    renderLayerList();
    renderInspector();
    updateStageHeaderPills();
}

// =========================================================================
// Rendering
// =========================================================================
function renderSceneSelectors() {
    if (!dom.sceneSelect) return;
    if (businessScenes.length === 0) {
        dom.sceneSelect.replaceChildren();
        dom.sceneSelect.disabled = true;
        if (dom.btnSceneEdit) dom.btnSceneEdit.disabled = true;
        if (dom.btnSceneDelete) dom.btnSceneDelete.disabled = true;
        dom.btnSaveSync.disabled = true;
        dom.btnCopyLocked.disabled = true;
        dom.stageNoScenes.classList.remove('hidden');
        dom.stageFrame.classList.add('hidden');
        return;
    }
    const hasScene = editingSceneId > 0 && Boolean(findBusinessSceneByRef(editingSceneId));
    dom.sceneSelect.disabled = false;
    if (dom.btnSceneEdit) dom.btnSceneEdit.disabled = !hasScene;
    if (dom.btnSceneDelete) dom.btnSceneDelete.disabled = !hasScene;
    dom.btnSaveSync.disabled = saving || !hasScene;
    dom.btnCopyLocked.disabled = !hasScene;
    dom.stageNoScenes.classList.add('hidden');
    dom.stageFrame.classList.remove('hidden');
    dom.sceneSelect.replaceChildren(...businessScenes.map((s) => el('option', { value: String(s.id), selected: Number(s.id) === Number(editingSceneId) }, formatSceneLabelWithKey(s))));
}

function updateStageHeaderPills() {
    const active = businessScenes.find((s) => Number(s.id) === Number(editingSceneId));
    if (dom.stageScenePill) dom.stageScenePill.textContent = active ? formatSceneLabelWithKey(active) : '-';
    if (dom.stageResPill) dom.stageResPill.textContent = `${layout.resolution.width} × ${layout.resolution.height}`;
    if (dom.stageZoomPill) dom.stageZoomPill.textContent = `${Math.round(stageScale * 100)}%`;
}

function updateStageViewportScale() {
    if (!dom.stageViewport || !dom.stageFrame) return;
    const availW = Math.max(120, dom.stageViewport.clientWidth - 36);
    const availH = Math.max(120, dom.stageViewport.clientHeight - 36);
    const { width: w, height: h } = layout.resolution;
    stageScale = Math.min(availW / w, availH / h, 1);
    if (!Number.isFinite(stageScale) || stageScale <= 0) stageScale = 0.25;
    dom.stageFrame.style.width = `${w}px`;
    dom.stageFrame.style.height = `${h}px`;
    dom.stageFrame.style.transform = `scale(${stageScale})`;
    if (dom.stageZoomPill) dom.stageZoomPill.textContent = `${Math.round(stageScale * 100)}%`;
}

function updateResolutionControls() {
    const { width: w, height: h } = layout.resolution;
    dom.btnResLandscape.classList.toggle('active', w === RESOLUTIONS.landscape.width && h === RESOLUTIONS.landscape.height);
    dom.btnResPortrait.classList.toggle('active', w === RESOLUTIONS.portrait.width && h === RESOLUTIONS.portrait.height);
    if (dom.inputResW && document.activeElement !== dom.inputResW) dom.inputResW.value = String(w);
    if (dom.inputResH && document.activeElement !== dom.inputResH) dom.inputResH.value = String(h);
    updateStageHeaderPills();
    updateStageViewportScale();
}

function renderPluginLibrary() {
    if (!dom.pluginList) return;
    if (dom.pluginCount) dom.pluginCount.textContent = String(availablePlugins.length);
    if (availablePlugins.length === 0) {
        dom.pluginList.replaceChildren(el('div', 'empty-list-msg', t('plugins_empty')));
        return;
    }
    dom.pluginList.replaceChildren(...availablePlugins.map((plugin, idx) => {
        const obs = plugin.obs || {};
        const dim = obs.width && obs.height ? ` · ${obs.width}×${obs.height}` : '';
        return el('button', { type: 'button', className: 'plugin-lib-item', dataset: { action: 'add-plugin', idx } },
            el('div', 'plugin-lib-meta',
                el('span', 'plugin-lib-name', formatPluginTitle(plugin)),
                el('span', 'plugin-lib-sub mono', `${plugin.plugin_id}${dim}`),
            ),
            el('span', 'plugin-lib-add', t('plugin_add')),
        );
    }));
}

function renderLayerList() {
    if (!dom.layerList) return;
    const sorted = getSortedLayersDesc();
    if (dom.layerCount) dom.layerCount.textContent = String(sorted.length);
    if (sorted.length === 0) {
        dom.layerList.replaceChildren(el('div', 'empty-list-msg', t('layers_empty')));
        return;
    }
    dom.layerList.replaceChildren(...sorted.map((layer) => {
        const modeTag = layer.use_default_params ? t('layer_default_tag') : t('layer_scene_tag', { id: editingSceneId });
        const row = el('div', {
            className: `layer-row${layer.id === selectedLayerId ? ' selected' : ''}${layer.visible ? '' : ' is-hidden'}`,
            draggable: 'true',
            dataset: { action: 'select-layer', layerId: layer.id },
        },
            el('span', 'layer-drag-grip', ICONS.grip()),
            el('div', 'layer-row-info',
                el('span', 'layer-row-name', layer.name || layer.plugin_id),
                el('span', 'layer-row-sub mono', `${layer.plugin_id} · Z${layer.z_index} · ${modeTag}`),
            ),
            el('button', { type: 'button', className: 'layer-icon-btn', title: `${t('tip_config_layer')} (${buildLayerManageUrl(layer)})`, dataset: { action: 'layer-cfg', layerId: layer.id } }, ICONS.gear()),
            el('button', { type: 'button', className: `layer-icon-btn${layer.visible ? ' active' : ''}`, title: t('tip_toggle_visible'), dataset: { action: 'layer-vis', layerId: layer.id } }, layer.visible ? ICONS.eyeOn() : ICONS.eyeOff()),
            el('button', { type: 'button', className: `layer-icon-btn${layer.locked ? ' active' : ''}`, title: t('tip_toggle_lock'), dataset: { action: 'layer-lock', layerId: layer.id } }, layer.locked ? ICONS.lockOn() : ICONS.lockOff()),
            el('button', { type: 'button', className: 'layer-icon-btn danger', title: t('tip_delete_layer'), dataset: { action: 'layer-del', layerId: layer.id } }, ICONS.trash()),
        );
        row.addEventListener('dragstart', (ev) => { draggingLayerListId = layer.id; if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', layer.id); } });
        row.addEventListener('dragover', (ev) => { if (draggingLayerListId && draggingLayerListId !== layer.id) { ev.preventDefault(); row.classList.add('drag-over'); } });
        row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
        row.addEventListener('drop', (ev) => { ev.preventDefault(); row.classList.remove('drag-over'); if (draggingLayerListId && draggingLayerListId !== layer.id) reorderLayerAbove(draggingLayerListId, layer.id); draggingLayerListId = null; });
        row.addEventListener('dragend', () => { draggingLayerListId = null; row.classList.remove('drag-over'); });
        return row;
    }));
}

function applyStageNodeGeometry(boxEl, iframeEl, tagEl, layer) {
    Object.assign(boxEl.style, {
        left: `${layer.x}px`, top: `${layer.y}px`, width: `${layer.width}px`, height: `${layer.height}px`,
        zIndex: String(layer.z_index), opacity: String(layer.opacity),
        transform: layer.scale === 1 ? '' : `scale(${layer.scale})`,
        mixBlendMode: layer.filters?.enabled && layer.filters.blend_mode !== 'normal' ? layer.filters.blend_mode : '',
    });
    if (iframeEl) iframeEl.style.filter = buildLayerFilterCss(layer.filters);
    boxEl.classList.toggle('selected', layer.id === selectedLayerId);
    boxEl.classList.toggle('locked', Boolean(layer.locked));
    boxEl.classList.toggle('is-hidden', !layer.visible);
    if (tagEl) tagEl.textContent = `${layer.name || layer.plugin_id} · ${Math.round(layer.width)}×${Math.round(layer.height)}`;
}

function ensureResizeHandles(boxEl, layer) {
    const existing = boxEl.querySelectorAll('.resize-handle');
    if (layer.id !== selectedLayerId || layer.locked) { existing.forEach((h) => h.remove()); return; }
    if (existing.length === 8) return;
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((dir) => {
        const handle = el('div', { className: 'resize-handle', dataset: { dir } });
        handle.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); startResize(ev, layer.id, dir); });
        boxEl.appendChild(handle);
    });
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
            ensureResizeHandles(existing.boxEl, layer);
            return;
        }
        const iframeEl = el('iframe', { allowtransparency: 'true', frameborder: '0', scrolling: 'no', title: layer.name || layer.plugin_id, src: nextSrc });
        const tagEl = el('div', 'stage-layer-tag');
        const boxEl = el('div', { className: 'stage-layer-box', dataset: { layerId: layer.id } }, el('div', 'stage-layer-iframe-wrap', iframeEl), tagEl);
        boxEl.addEventListener('pointerdown', (ev) => {
            if (ev.button !== 0) return;
            ev.stopPropagation();
            selectLayer(layer.id);
            const cur = getSelectedLayer();
            if (cur && !cur.locked) startDragMove(ev, cur.id);
        });
        applyStageNodeGeometry(boxEl, iframeEl, tagEl, layer);
        ensureResizeHandles(boxEl, layer);
        dom.stageLayersHost.appendChild(boxEl);
        stageNodes.set(layer.id, { boxEl, iframeEl, tagEl, src: nextSrc });
    });
    stageNodes.forEach((node, id) => {
        if (!activeIds.has(id)) { node.boxEl?.remove(); stageNodes.delete(id); }
    });
}

function renderInspector() {
    const layer = getSelectedLayer();
    dom.inspEmpty.classList.toggle('hidden', Boolean(layer));
    dom.inspForm.classList.toggle('hidden', !layer);
    if (!layer) return;

    const setVal = (input, val) => { if (input && document.activeElement !== input) input.value = String(val); };
    setVal(dom.inspName, layer.name || '');
    dom.inspPluginId.textContent = layer.plugin_id;
    dom.inspUseDefault.checked = Boolean(layer.use_default_params);
    dom.inspEffectiveUrl.textContent = buildEffectiveLayerUrl(layer, false);
    if (dom.btnInspOpenConfig) {
        const url = buildLayerManageUrl(layer);
        dom.btnInspOpenConfig.disabled = !url;
        dom.btnInspOpenConfig.title = url || '';
    }
    setVal(dom.inspX, Math.round(layer.x));
    setVal(dom.inspY, Math.round(layer.y));
    setVal(dom.inspW, Math.round(layer.width));
    setVal(dom.inspH, Math.round(layer.height));
    setVal(dom.inspScale, layer.scale);
    setVal(dom.inspZ, layer.z_index);
    dom.inspOpacityRange.value = String(layer.opacity);
    setVal(dom.inspOpacity, layer.opacity);
    dom.inspOpacityVal.textContent = `${Math.round(layer.opacity * 100)}%`;
    dom.inspVisible.checked = Boolean(layer.visible);
    dom.inspLocked.checked = Boolean(layer.locked);

    if (!layer.filters) layer.filters = normalizeLayerFilters(null);
    const flt = layer.filters;
    const cnt = countActiveFilterEffects(flt);
    if (dom.filterBadge) {
        dom.filterBadge.textContent = flt.enabled ? (cnt > 0 ? t('filter_badge_on', { count: cnt }) : t('filter_badge_enabled')) : '';
        dom.filterBadge.classList.toggle('hidden', !flt.enabled);
    }
    if (dom.filterEnabled) dom.filterEnabled.checked = Boolean(flt.enabled);
    if (dom.filterBlend) dom.filterBlend.value = flt.blend_mode || 'normal';
    if (dom.fltShadowColor) dom.fltShadowColor.value = flt.drop_shadow_color || '#000000';
    FILTER_SLIDERS.forEach(([inputId, valId, prop, , , , unit]) => {
        const inp = $(inputId);
        if (inp && (valId || document.activeElement !== inp)) inp.value = String(flt[prop]);
        if (valId) setText(valId, `${flt[prop]}${unit}`);
    });
}

function renderAll() { updateResolutionControls(); renderLayerList(); renderStageLayers(); renderInspector(); }
function markMutated() { setDirty(true); renderLayerList(); renderStageLayers(); renderInspector(); }
function selectLayer(id) { selectedLayerId = id || null; renderLayerList(); renderStageLayers(); renderInspector(); }

// =========================================================================
// Layer Operations & Drag/Resize
// =========================================================================
function addLayerFromPlugin(plugin) {
    if (!plugin || isSelfCanvasId(plugin.plugin_id) || isSelfCanvasId(plugin.plugin_name)) return;
    if (layout.layers.length >= MAX_LAYERS) return showToast(t('toast_max_layers', { max: MAX_LAYERS }), 'warn');
    const obs = plugin.obs || {};
    const defaultW = Math.min(layout.resolution.width, Math.max(MIN_LAYER_SIZE, Math.round(Number(obs.width || 480))));
    const defaultH = Math.min(layout.resolution.height, Math.max(MIN_LAYER_SIZE, Math.round(Number(obs.height || 360))));
    const offset = (addOffsetStep++ % 6) * 30;
    const baseX = Math.max(0, Math.round((layout.resolution.width - defaultW) / 2) + offset - 60);
    const baseY = Math.max(0, Math.round((layout.resolution.height - defaultH) / 2) + offset - 60);
    const snap = (v) => (gridSnap ? Math.round(v / GRID_STEP) * GRID_STEP : v);
    const layer = {
        id: generateLayerId(), plugin_id: plugin.plugin_id || plugin.plugin_name, name: formatPluginTitle(plugin).slice(0, 64),
        x: snap(baseX), y: snap(baseY), width: defaultW, height: defaultH, z_index: maxZIndex() + 1,
        scale: 1, opacity: 1, visible: true, use_default_params: false, locked: false, filters: normalizeLayerFilters(null),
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
    if (selectedLayerId === layerId) selectedLayerId = layout.layers.length ? layout.layers[layout.layers.length - 1].id : null;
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
    const fromIdx = sorted.findIndex((l) => l.id === sourceId);
    const toIdx = sorted.findIndex((l) => l.id === targetId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    sorted.splice(toIdx, 0, sorted.splice(fromIdx, 1)[0]);
    sorted.forEach((item, idx) => { item.z_index = sorted.length - idx; });
    markMutated();
}

function alignSelectedLayer(mode) {
    const layer = getSelectedLayer();
    if (!layer || layer.locked) return;
    const effW = layer.width * layer.scale;
    const effH = layer.height * layer.scale;
    const { width: W, height: H } = layout.resolution;
    if (mode === 'left') layer.x = 0;
    else if (mode === 'center-x') layer.x = Math.round((W - effW) / 2);
    else if (mode === 'right') layer.x = Math.round(W - effW);
    else if (mode === 'top') layer.y = 0;
    else if (mode === 'center-y') layer.y = Math.round((H - effH) / 2);
    else if (mode === 'bottom') layer.y = Math.round(H - effH);
    markMutated();
}

const snapValue = (v) => (gridSnap ? Math.round(v / GRID_STEP) * GRID_STEP : Math.round(v));

function beginInteraction(spec) {
    activeInteraction = spec;
    dom.dragShield.classList.remove('hidden');
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
}

function startDragMove(ev, layerId) {
    const layer = layout.layers.find((l) => l.id === layerId);
    if (layer && !layer.locked) beginInteraction({ kind: 'move', layerId: layer.id, startClientX: ev.clientX, startClientY: ev.clientY, origX: layer.x, origY: layer.y });
}

function startResize(ev, layerId, dir) {
    const layer = layout.layers.find((l) => l.id === layerId);
    if (layer && !layer.locked) beginInteraction({ kind: 'resize', dir, layerId: layer.id, startClientX: ev.clientX, startClientY: ev.clientY, origX: layer.x, origY: layer.y, origW: layer.width, origH: layer.height });
}

function onPointerMove(ev) {
    if (!activeInteraction) return;
    const layer = layout.layers.find((l) => l.id === activeInteraction.layerId);
    if (!layer) return;
    const dx = (ev.clientX - activeInteraction.startClientX) / stageScale;
    const dy = (ev.clientY - activeInteraction.startClientY) / stageScale;
    let snappedV = false;
    let snappedH = false;

    if (activeInteraction.kind === 'move') {
        let nextX = snapValue(activeInteraction.origX + dx);
        let nextY = snapValue(activeInteraction.origY + dy);
        const effW = layer.width * layer.scale;
        const effH = layer.height * layer.scale;
        if (gridSnap) {
            if (Math.abs(nextX + effW / 2 - layout.resolution.width / 2) <= CENTER_SNAP_THRESHOLD) { nextX = Math.round(layout.resolution.width / 2 - effW / 2); snappedV = true; }
            if (Math.abs(nextY + effH / 2 - layout.resolution.height / 2) <= CENTER_SNAP_THRESHOLD) { nextY = Math.round(layout.resolution.height / 2 - effH / 2); snappedH = true; }
        }
        layer.x = clampNum(nextX, -7680, 7680, layer.x);
        layer.y = clampNum(nextY, -7680, 7680, layer.y);
    } else {
        const { dir, origX, origY, origW, origH } = activeInteraction;
        const sf = layer.scale > 0 ? layer.scale : 1;
        let nextX = origX, nextY = origY, nextW = origW, nextH = origH;
        if (dir.includes('e')) nextW = Math.max(MIN_LAYER_SIZE, snapValue(origW + dx / sf));
        if (dir.includes('s')) nextH = Math.max(MIN_LAYER_SIZE, snapValue(origH + dy / sf));
        if (dir.includes('w')) { nextW = Math.max(MIN_LAYER_SIZE, snapValue(origW - dx / sf)); nextX = Math.round(origX - (nextW - origW) * sf); }
        if (dir.includes('n')) { nextH = Math.max(MIN_LAYER_SIZE, snapValue(origH - dy / sf)); nextY = Math.round(origY - (nextH - origH) * sf); }
        layer.x = clampNum(nextX, -7680, 7680, layer.x);
        layer.y = clampNum(nextY, -7680, 7680, layer.y);
        layer.width = clampNum(nextW, MIN_LAYER_SIZE, 7680, layer.width);
        layer.height = clampNum(nextH, MIN_LAYER_SIZE, 7680, layer.height);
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

// =========================================================================
// Data Loading, Saving & Scene CRUD
// =========================================================================
function updateUrlSceneParam(sceneId) {
    try {
        const url = new URL(window.location.href);
        const key = sceneUrlKey(findBusinessSceneByRef(sceneId)) || (sceneId > 0 ? String(sceneId) : '');
        if (key) url.searchParams.set('scene', key);
        else url.searchParams.delete('scene');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch (_) {}
}

async function loadEditingScene(sceneId) {
    editingSceneId = Number(sceneId || 0);
    selectedLayerId = null;
    updateUrlSceneParam(editingSceneId);
    renderSceneSelectors();
    if (editingSceneId <= 0) {
        layout = { resolution: { width: 1920, height: 1080 }, layers: [] };
        setDirty(false);
        renderAll();
        return;
    }
    try {
        const entry = await Dambo.config.getEntryForScene(editingSceneId, 'layout');
        const loaded = entry?.source === 'scene_override' && entry.value ? normalizeLayout(entry.value) : null;
        layout = loaded || { resolution: { width: 1920, height: 1080 }, layers: [] };
        if (layout.layers.length > 0) selectedLayerId = getSortedLayersDesc()[0].id;
        setDirty(false);
        renderAll();
    } catch (err) {
        console.error('[canvas/m] failed to load layout:', err);
        showToast(String(err?.message || err), 'danger');
    }
}

function buildPayloadForSave() {
    return {
        resolution: { width: Math.round(clampNum(layout.resolution.width, 320, 7680, 1920)), height: Math.round(clampNum(layout.resolution.height, 320, 7680, 1080)) },
        layers: layout.layers.filter((l) => l && !isSelfCanvasId(l.plugin_id)).map((l) => {
            const out = {
                id: String(l.id), plugin_id: String(l.plugin_id), name: String(l.name || l.plugin_id).slice(0, 64),
                x: Math.round(clampNum(l.x, -7680, 7680, 0)), y: Math.round(clampNum(l.y, -7680, 7680, 0)),
                width: Math.round(clampNum(l.width, MIN_LAYER_SIZE, 7680, 480)), height: Math.round(clampNum(l.height, MIN_LAYER_SIZE, 7680, 360)),
                z_index: Math.round(clampNum(l.z_index, 0, 9999, 1)), scale: roundTo(clampNum(l.scale, 0.1, 4, 1), 3),
                opacity: roundTo(clampNum(l.opacity, 0, 1, 1), 3), visible: Boolean(l.visible),
                use_default_params: Boolean(l.use_default_params), locked: Boolean(l.locked),
            };
            const nf = normalizeLayerFilters(l.filters);
            if (hasNonDefaultFilters(nf)) out.filters = nf;
            return out;
        }),
    };
}

async function saveLayout() {
    if (saving || editingSceneId <= 0) return;
    saving = true;
    dom.btnSaveSync.disabled = true;
    setText('ui-save-btn-text', t('btn_saving'));
    try {
        await Dambo.config.setForScene(editingSceneId, 'layout', buildPayloadForSave());
        setDirty(false);
        showToast(t('toast_saved', { id: editingSceneId }), 'ok');
    } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) openAuthModal(saveLayout);
        else showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    } finally {
        saving = false;
        dom.btnSaveSync.disabled = businessScenes.length === 0;
        setText('ui-save-btn-text', t('btn_save'));
    }
}

async function reloadBusinessScenes(preferredSceneId) {
    const resp = await Dambo.scene.list();
    businessScenes = (Array.isArray(resp?.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
    const nextId = preferredSceneId > 0 && businessScenes.some((s) => Number(s.id) === Number(preferredSceneId))
        ? Number(preferredSceneId)
        : (businessScenes.length ? Number(businessScenes[0].id) : 0);
    return loadEditingScene(nextId);
}

function validateSceneSlugInput(rawSlug, excludeId) {
    const slug = String(rawSlug || '').trim().toLowerCase();
    if (!slug) return { ok: true, slug: '' };
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(slug)) return { ok: false, error: t('err_scene_slug_invalid') };
    if (['general', 'new', 'default', '0'].includes(slug)) return { ok: false, error: t('err_scene_slug_reserved') };
    if (businessScenes.some((s) => s && Number(s.id) !== Number(excludeId || 0) && String(s.slug || '').trim().toLowerCase() === slug)) {
        return { ok: false, error: t('err_scene_slug_conflict', { slug }) };
    }
    return { ok: true, slug };
}

const SCENE_COLOR_PALETTE = ['#38bdf8', '#a855f7', '#fb7185', '#f59e0b', '#10b981', '#6366f1', '#ef4444', '#facc15', '#ec4899', '#14b8a6'];
function pickNextUnusedSceneColor() {
    const used = new Set(businessScenes.map((s) => String(s?.color || '').trim().toLowerCase()).filter(Boolean));
    const unused = SCENE_COLOR_PALETTE.find((hex) => !used.has(hex));
    return unused || SCENE_COLOR_PALETTE[businessScenes.length % SCENE_COLOR_PALETTE.length];
}
function syncSceneModalColorSwatches(selectedHex) {
    const wrap = dom.sceneModalSwatches;
    if (!wrap) return;
    const norm = String(selectedHex || '').trim().toLowerCase();
    if (!wrap.childElementCount) {
        SCENE_COLOR_PALETTE.forEach((hex) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'scene-modal-color-swatch';
            btn.style.background = hex;
            btn.title = hex;
            btn.dataset.color = hex;
            btn.addEventListener('click', () => {
                if (dom.sceneModalColor) dom.sceneModalColor.value = hex;
                syncSceneModalColorSwatches(hex);
            });
            wrap.appendChild(btn);
        });
    }
    wrap.querySelectorAll('.scene-modal-color-swatch').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.color === norm);
    });
}

function openSceneModal(mode) {
    const isEdit = mode === 'edit';
    if (isEdit) {
        const active = findBusinessSceneByRef(editingSceneId);
        if (!active) return;
        sceneModalMode = 'edit';
        syncSceneModalText();
        dom.sceneModalName.value = String(active.name || '');
        dom.sceneModalSlug.value = active.slug ? String(active.slug) : '';
        const col = /^#[0-9a-f]{6}$/i.test(active.color || '') ? active.color.toLowerCase() : SCENE_COLOR_PALETTE[0];
        if (dom.sceneModalColor) dom.sceneModalColor.value = col;
        syncSceneModalColorSwatches(col);
    } else {
        if (dirty && !window.confirm(t('toast_unsaved_confirm'))) return;
        sceneModalMode = 'create';
        syncSceneModalText();
        dom.sceneModalName.value = '';
        dom.sceneModalSlug.value = '';
        const col = pickNextUnusedSceneColor();
        if (dom.sceneModalColor) dom.sceneModalColor.value = col;
        syncSceneModalColorSwatches(col);
    }
    dom.sceneModalErr.textContent = '';
    dom.sceneModalErr.classList.add('hidden');
    dom.sceneModal.classList.remove('hidden');
    dom.sceneModalName.focus();
    if (isEdit) dom.sceneModalName.select();
}

const closeSceneModal = () => dom.sceneModal?.classList.add('hidden');
const showSceneModalError = (msg) => {
    if (dom.sceneModalErr) { dom.sceneModalErr.textContent = String(msg || ''); dom.sceneModalErr.classList.remove('hidden'); }
    else showToast(String(msg || ''), 'danger');
};

async function submitSceneModal(mode, nameVal, slugVal, colorVal) {
    const isEdit = mode === 'edit';
    const cleanName = String(nameVal || '').trim();
    if (!cleanName) { showSceneModalError(t('err_scene_name_empty')); dom.sceneModalName?.focus(); return; }
    const slugCheck = validateSceneSlugInput(slugVal, isEdit ? editingSceneId : 0);
    if (!slugCheck.ok) { showSceneModalError(slugCheck.error); dom.sceneModalSlug?.focus(); return; }
    const cleanColor = /^#[0-9a-f]{6}$/i.test(String(colorVal || '').trim()) ? String(colorVal).trim().toLowerCase() : '';
    dom.sceneModalErr.textContent = '';
    dom.sceneModalErr.classList.add('hidden');
    dom.btnSceneModalSubmit.disabled = true;

    try {
        if (isEdit) {
            const active = findBusinessSceneByRef(editingSceneId);
            if (!active) { closeSceneModal(); return; }
            const body = { name: cleanName, description: active.description || '', slug: slugCheck.slug };
            if (cleanColor) body.color = cleanColor;
            const res = await Dambo.scene.update(editingSceneId, body);
            closeSceneModal();
            const updated = res?.scene || null;
            if (updated) {
                const idx = businessScenes.findIndex((s) => Number(s.id) === Number(updated.id));
                if (idx !== -1) {
                    businessScenes[idx] = {
                        ...businessScenes[idx],
                        ...updated,
                        preset_key: updated.preset_key ?? null,
                        url_key: updated.slug || String(updated.id),
                    };
                }
            }
            updateUrlSceneParam(editingSceneId);
            renderSceneSelectors();
            updateStageHeaderPills();
            renderLayerList();
            renderStageLayers();
            renderInspector();
            showToast(t('toast_scene_meta_saved', { name: updated ? formatSceneLabelWithKey(updated) : cleanName }), 'ok');
        } else {
            const payload = slugCheck.slug ? { name: cleanName, slug: slugCheck.slug } : { name: cleanName };
            if (cleanColor) payload.color = cleanColor;
            const res = await Dambo.scene.create(payload);
            closeSceneModal();
            const created = res?.scene || null;
            showToast(t('toast_scene_created', { name: created ? formatSceneLabelWithKey(created) : cleanName }), 'ok');
            await reloadBusinessScenes(created ? Number(created.id || 0) : 0);
        }
    } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) {
            closeSceneModal();
            openAuthModal(() => submitSceneModal(mode, cleanName, slugCheck.slug, cleanColor));
        } else {
            showSceneModalError(err?.message || err);
        }
    } finally {
        dom.btnSceneModalSubmit.disabled = false;
    }
}

async function deleteCurrentScene() {
    if (editingSceneId <= 0) return;
    const active = findBusinessSceneByRef(editingSceneId);
    if (!active) return;
    const label = formatSceneLabelWithKey(active);
    if (!window.confirm(t('confirm_delete_scene', { name: label }))) return;
    dom.btnSceneDelete.disabled = true;
    try {
        await Dambo.scene.remove(editingSceneId);
        setDirty(false);
        showToast(t('toast_scene_deleted', { name: label }), 'ok');
        await reloadBusinessScenes(0);
    } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) openAuthModal(deleteCurrentScene);
        else showToast(String(err?.message || err), 'danger');
    } finally {
        dom.btnSceneDelete.disabled = businessScenes.length === 0;
    }
}

function openAuthModal(onUnlocked) {
    pendingAuthRetry = onUnlocked || null;
    dom.authErr.textContent = '';
    dom.authErr.classList.add('hidden');
    dom.authInput.value = '';
    dom.authModal.classList.remove('hidden');
    dom.authInput.focus();
}
const closeAuthModal = () => { pendingAuthRetry = null; dom.authModal.classList.add('hidden'); };

// =========================================================================
// Event Bindings & Delegation
// =========================================================================
function bindEvents() {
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
        'filter-preset': (btn) => {
            const l = getSelectedLayer();
            const preset = FILTER_PRESETS[btn.dataset.preset];
            if (l && preset) { l.filters = normalizeLayerFilters(preset); markMutated(); }
        },
        'align': (btn) => alignSelectedLayer(btn.dataset.align),
        'layer-duplicate': () => duplicateSelectedLayer(),
        'layer-front': () => { const l = getSelectedLayer(); if (l) { l.z_index = maxZIndex() + 1; markMutated(); } },
        'layer-back': () => { const l = getSelectedLayer(); if (l) { l.z_index = Math.max(0, minZIndex() - 1); markMutated(); } },
        'layer-delete': () => { if (selectedLayerId) deleteLayer(selectedLayerId); },
    });

    if (dom.settingsDrawer) {
        delegateActions(dom.settingsDrawer, {
            'drawer-open-tab': () => { if (drawerFullUrl) window.open(drawerFullUrl, '_blank', 'noopener'); },
            'drawer-close': () => closePluginSettingsDrawer(),
        });
    }

    window.addEventListener('message', (ev) => {
        if (ev.origin !== window.location.origin) return;
        if (ev.data && ev.data.type === 'dambo:config-saved') {
            const targetPlugin = String(ev.data.plugin || drawerPluginId || '');
            dom.stageLayersHost.querySelectorAll('.stage-layer-box').forEach((box) => {
                const layer = layout.layers.find((x) => x.id === box.dataset.layerId);
                if (!layer) return;
                if (targetPlugin && resolvePluginRouteName(layer.plugin_id) !== targetPlugin && layer.plugin_id !== targetPlugin) return;
                const iframe = box.querySelector('iframe');
                if (iframe && iframe.src) {
                    try {
                        const u = new URL(iframe.src, window.location.origin);
                        u.searchParams.set('_r', String(Date.now()));
                        iframe.src = u.toString();
                    } catch (_) {}
                }
            });
        }
    });

    document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && dom.settingsDrawer?.classList.contains('open')) {
            closePluginSettingsDrawer();
        }
    });

    dom.localeSelect.addEventListener('change', () => applyLocale(dom.localeSelect.value, true));
    dom.sceneSelect.addEventListener('change', () => {
        const nextId = Number(dom.sceneSelect.value || 0);
        if (nextId === editingSceneId) return;
        if (dirty && !window.confirm(t('toast_unsaved_confirm'))) { dom.sceneSelect.value = String(editingSceneId); return; }
        loadEditingScene(nextId);
    });
    dom.chkGridSnap.addEventListener('change', () => { gridSnap = Boolean(dom.chkGridSnap.checked); });

    [[dom.inputResW, 'width'], [dom.inputResH, 'height']].forEach(([inp, axis]) => {
        if (!inp) return;
        inp.addEventListener('input', () => {
            const v = Math.round(Number(inp.value));
            if (Number.isFinite(v) && v >= MIN_CANVAS_RES && v <= MAX_CANVAS_RES && layout.resolution[axis] !== v) {
                layout.resolution[axis] = v; setDirty(true); updateResolutionControls();
            }
        });
        inp.addEventListener('change', () => {
            const c = Math.round(clampNum(inp.value, MIN_CANVAS_RES, MAX_CANVAS_RES, layout.resolution[axis]));
            inp.value = String(c);
            if (layout.resolution[axis] !== c) { layout.resolution[axis] = c; setDirty(true); }
            updateResolutionControls();
        });
    });

    dom.stageFrame.addEventListener('pointerdown', (ev) => {
        if (ev.target === dom.stageFrame || ev.target === dom.stageLayersHost) selectLayer(null);
    });

    dom.inspName.addEventListener('input', () => { const l = getSelectedLayer(); if (l) { l.name = dom.inspName.value.slice(0, 64); markMutated(); } });
    dom.inspUseDefault.addEventListener('change', () => { const l = getSelectedLayer(); if (l) { l.use_default_params = Boolean(dom.inspUseDefault.checked); markMutated(); } });
    dom.inspVisible.addEventListener('change', () => { const l = getSelectedLayer(); if (l) { l.visible = Boolean(dom.inspVisible.checked); markMutated(); } });
    dom.inspLocked.addEventListener('change', () => { const l = getSelectedLayer(); if (l) { l.locked = Boolean(dom.inspLocked.checked); markMutated(); } });
    dom.inspOpacityRange.addEventListener('input', () => { const l = getSelectedLayer(); if (l) { l.opacity = roundTo(clampNum(dom.inspOpacityRange.value, 0, 1, 1), 2); markMutated(); } });

    [
        [dom.inspX, 'x', -7680, 7680, 0], [dom.inspY, 'y', -7680, 7680, 0],
        [dom.inspW, 'width', MIN_LAYER_SIZE, 7680, 0], [dom.inspH, 'height', MIN_LAYER_SIZE, 7680, 0],
        [dom.inspScale, 'scale', 0.1, 4, 3], [dom.inspZ, 'z_index', 0, 9999, 0], [dom.inspOpacity, 'opacity', 0, 1, 3],
    ].forEach(([inp, prop, min, max, dec]) => inp.addEventListener('input', () => {
        const l = getSelectedLayer();
        const v = Number(inp.value);
        if (!l || !Number.isFinite(v)) return;
        const c = clampNum(v, min, max, l[prop]);
        l[prop] = dec > 0 ? roundTo(c, dec) : Math.round(c);
        markMutated();
    }));

    dom.filterEnabled?.addEventListener('change', () => {
        const l = getSelectedLayer();
        if (!l) return;
        l.filters = normalizeLayerFilters(l.filters);
        l.filters.enabled = Boolean(dom.filterEnabled.checked);
        markMutated();
    });
    dom.filterBlend?.addEventListener('change', () => {
        const l = getSelectedLayer();
        if (!l) return;
        l.filters = normalizeLayerFilters(l.filters);
        const b = String(dom.filterBlend.value || 'normal');
        l.filters.blend_mode = ALLOWED_BLEND_MODES.has(b) ? b : 'normal';
        if (l.filters.blend_mode !== 'normal') l.filters.enabled = true;
        markMutated();
    });
    FILTER_SLIDERS.forEach(([inputId, , prop, min, max, dec]) => $(inputId)?.addEventListener('input', (ev) => {
        const l = getSelectedLayer();
        const v = Number(ev.target.value);
        if (!l || !Number.isFinite(v)) return;
        l.filters = normalizeLayerFilters(l.filters);
        const c = clampNum(v, min, max, FILTER_DEFAULTS[prop]);
        l.filters[prop] = dec > 0 ? roundTo(c, dec) : Math.round(c);
        l.filters.enabled = true;
        markMutated();
    }));
    dom.fltShadowColor?.addEventListener('input', () => {
        const l = getSelectedLayer();
        if (!l) return;
        l.filters = normalizeLayerFilters(l.filters);
        l.filters.drop_shadow_color = normalizeFilterColor(dom.fltShadowColor.value, '#000000');
        if (l.filters.drop_shadow_blur > 0) l.filters.enabled = true;
        markMutated();
    });

    window.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveLayout(); return; }
        if (ev.key === 'Escape' && !dom.sceneModal.classList.contains('hidden')) { closeSceneModal(); return; }
        const tag = ev.target?.tagName?.toUpperCase() || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        const l = getSelectedLayer();
        if (!l || l.locked) return;
        const step = ev.shiftKey ? 10 : 1;
        const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
        if (!delta) return;
        ev.preventDefault();
        l.x = clampNum(l.x + delta[0], -7680, 7680, l.x);
        l.y = clampNum(l.y + delta[1], -7680, 7680, l.y);
        markMutated();
    });

    dom.btnSceneModalCancel?.addEventListener('click', closeSceneModal);
    dom.sceneModal?.addEventListener('click', (ev) => { if (ev.target === dom.sceneModal) closeSceneModal(); });
    dom.sceneModalColor?.addEventListener('input', (ev) => syncSceneModalColorSwatches(ev.target.value));
    dom.sceneModalForm?.addEventListener('submit', (ev) => { ev.preventDefault(); submitSceneModal(sceneModalMode, dom.sceneModalName.value, dom.sceneModalSlug.value, dom.sceneModalColor?.value || ''); });

    $('btn-auth-cancel').addEventListener('click', closeAuthModal);
    dom.authForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const tok = dom.authInput.value.trim();
        if (!tok) return;
        try {
            await Dambo.plugin.unlockManage(tok);
            const retry = pendingAuthRetry;
            closeAuthModal();
            if (typeof retry === 'function') retry();
        } catch (err) {
            dom.authErr.textContent = t('auth_failed', { error: err?.message || String(err) });
            dom.authErr.classList.remove('hidden');
        }
    });

    window.addEventListener('resize', updateStageViewportScale);
    if (typeof ResizeObserver === 'function' && dom.stageViewport) new ResizeObserver(updateStageViewportScale).observe(dom.stageViewport);
}

// =========================================================================
// Bootstrap
// =========================================================================
(async function init() {
    bindEvents();
    applyLocale(locale, false);
    try {
        const [pluginsResp, sceneResp] = await Promise.all([Dambo.plugins.list(), Dambo.scene.list()]);
        availablePlugins = (Array.isArray(pluginsResp) ? pluginsResp : []).filter((p) => p && !isSelfCanvasId(p.plugin_id) && !isSelfCanvasId(p.plugin_name));
        businessScenes = (Array.isArray(sceneResp?.scenes) ? sceneResp.scenes : []).filter((s) => s && Number(s.id) > 0);

        const urlRef = (typeof Dambo.scene?.key === 'string' && Dambo.scene.key) || (Dambo.scene?.id > 0 ? String(Dambo.scene.id) : '');
        const urlMatched = findBusinessSceneByRef(urlRef);
        const activeId = Number(sceneResp?.active_scene || 0);
        const initialId = urlMatched ? Number(urlMatched.id)
            : (activeId > 0 && businessScenes.some((s) => Number(s.id) === activeId) ? activeId
                : (businessScenes.length ? Number(businessScenes[0].id) : 0));

        renderPluginLibrary();
        await loadEditingScene(initialId);

        try {
            const params = new URLSearchParams(window.location.search || '');
            if (params.get('action') === 'new') {
                params.delete('action');
                const qs = params.toString();
                window.history?.replaceState?.(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
                openSceneModal('create');
            }
        } catch (_) {}
    } catch (err) {
        console.error('[canvas/m] bootstrap failed:', err);
        showToast(String(err?.message || err), 'danger');
    }
})();
