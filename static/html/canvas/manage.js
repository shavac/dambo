(function () {
    'use strict';

    const LOCALE_STORAGE_KEY = 'dambo_admin_locale';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const GRID_STEP = 10;
    const CENTER_SNAP_THRESHOLD = 8;
    const MIN_LAYER_SIZE = 40;
    const MAX_LAYERS = 64;
    const MIN_CANVAS_RES = 320;
    const MAX_CANVAS_RES = 7680;

    const RESOLUTIONS = {
        landscape: { width: 1920, height: 1080 },
        portrait: { width: 1080, height: 1920 },
    };

    const I18N = {
        'zh-CN': {
            page_title: '场景画布 · 直播场景与可视化编排台',
            brand_title: '场景画布',
            scene_label: '直播场景',
            btn_scene_create: '新建',
            btn_scene_edit: '编辑',
            btn_scene_delete: '删除',
            scene_name_placeholder: '场景名称…',
            scene_slug_placeholder: '英文标识 (如 chat)',
            create_scene_title: '新建直播场景',
            create_scene_desc: '输入场景名称与英文标识，系统自动分配最小未使用正整数 ID，初始沿用 canvas 默认画布配置。',
            edit_scene_title: '编辑直播场景',
            edit_scene_desc: '修改当前直播场景的显示名称与英文标识，保存后同步更新场景链接。',
            scene_modal_name_label: '场景名称',
            scene_modal_slug_label: '英文标识 (Slug)',
            scene_modal_slug_hint: '须以英文字母开头，仅限字母、数字、-、_（1–32 字符，唯一且选填）',
            create_scene_submit: '确认创建',
            edit_scene_submit: '保存修改',
            res_label: '分辨率',
            res_landscape: '16:9 (1920×1080)',
            res_portrait: '9:16 (1080×1920)',
            res_custom_w_tip: '自定义场景宽度 (320–7680)',
            res_custom_h_tip: '自定义场景高度 (320–7680)',
            snap_text: '网格吸附 (10px)',
            bg_label: '预览底色',
            bg_checker: '棋盘格',
            bg_dark: '深色底',
            bg_light: '浅色底',
            btn_copy_locked: '复制本场景画布链接',
            btn_copy_locked_tip: '始终展示本场景画布，适合粘贴到直播姬 / OBS 的独立场景中',
            btn_copy_follow: '复制多场景可变画布链接',
            btn_copy_follow_tip: '随 Dambo 主控切换场景自动切换对应画布',
            btn_save: '保存并同步',
            btn_saving: '保存中…',
            plugins_title: '插件库',
            plugins_hint: '点击插件添加到画布（支持多实例，已排除 canvas）',
            plugin_add: '+ 添加',
            plugins_empty: '暂无可添加的子插件',
            layers_title: '图层列表',
            layers_hint: '拖拽行排序调整 z-index（上方图层在前）',
            layers_empty: '当前场景暂无图层，点击上方插件即可添加',
            stage_kbd_hint: '方向键 1px · Shift+方向键 10px · Ctrl+S 保存',
            no_business_scenes: '暂无可用直播场景，请点击上方「新建」创建一个直播场景。',
            inspector_title: '属性检查器',
            insp_empty_title: '未选中图层',
            insp_empty_desc: '点击左侧插件添加图层，或在舞台中点选图层以精确调整位置、尺寸、缩放、不透明度与参数模式。',
            lbl_name: '图层名称',
            lbl_plugin: '来源插件',
            lbl_use_default: '使用插件默认参数',
            btn_insp_open_plugin_config: '配置此插件参数 ↗',
            lbl_w: '宽度 (W)',
            lbl_h: '高度 (H)',
            lbl_scale: '缩放 (Scale)',
            lbl_opacity: '不透明度',
            lbl_visible: '显示图层',
            lbl_locked: '锁定位置',
            lbl_filters: '图层滤镜',
            lbl_filter_enabled: '启用滤镜',
            btn_filter_reset: '重置',
            filter_badge_on: '已启用 · {count}',
            filter_badge_enabled: '已启用',
            preset_none: '原画',
            preset_soft: '柔光',
            preset_mono: '黑白',
            preset_retro: '复古',
            preset_vivid: '鲜艳',
            preset_shadow: '投影',
            lbl_filter_blend: '混合模式',
            blend_normal: '正常 (Normal)',
            blend_screen: '滤色 (Screen)',
            blend_multiply: '正片叠底 (Multiply)',
            blend_overlay: '叠加 (Overlay)',
            blend_lighten: '变亮 (Lighten)',
            blend_darken: '变暗 (Darken)',
            blend_color_dodge: '颜色减淡 (Color Dodge)',
            lbl_flt_brightness: '亮度',
            lbl_flt_contrast: '对比度',
            lbl_flt_saturate: '饱和度',
            lbl_flt_hue: '色相旋转',
            lbl_flt_blur: '高斯模糊',
            lbl_flt_grayscale: '灰度',
            lbl_flt_sepia: '怀旧',
            lbl_flt_invert: '反色',
            lbl_flt_shadow: '投影扩散',
            lbl_flt_shadow_x: '阴影 X',
            lbl_flt_shadow_y: '阴影 Y',
            lbl_flt_shadow_color: '阴影色',
            lbl_align: '一键对齐',
            align_left: '左对齐',
            align_cx: '水平居中',
            align_right: '右对齐',
            align_top: '顶对齐',
            align_cy: '垂直居中',
            align_bottom: '底对齐',
            btn_duplicate: '复制图层',
            btn_front: '置顶',
            btn_back: '置底',
            btn_delete: '删除图层',
            auth_title: '管理员解锁',
            auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以保存场景修改。',
            auth_placeholder: '输入管理员令牌…',
            auth_cancel: '取消',
            auth_submit: '解锁并重试',
            auth_failed: '令牌验证失败：{error}',
            scene_preset_chat: '杂谈',
            scene_preset_game: '游戏',
            scene_preset_singing: '歌回',
            scene_preset_watch: '一起看',
            layer_default_tag: '默认参数',
            layer_scene_tag: '场景 #{id}',
            tip_config_layer: '打开该插件的配置页',
            tip_toggle_visible: '切换显隐',
            tip_toggle_lock: '切换锁定',
            tip_delete_layer: '删除图层',
            toast_saved: '已保存并同步到场景 #{id}',
            toast_save_failed: '保存失败：{error}',
            toast_copied_locked: '已复制本场景链接：{url}',
            toast_copied_follow: '已复制多场景可变链接：{url}',
            toast_copy_failed: '复制失败，请检查剪贴板权限',
            toast_max_layers: '最多支持 {max} 个图层',
            toast_added_layer: '已添加图层：{name}',
            toast_unsaved_confirm: '当前场景有未保存的修改，切换场景将丢弃未保存更改，确定继续吗？',
            toast_scene_created: '已新建场景：{name}',
            toast_scene_meta_saved: '已更新场景信息：{name}',
            toast_scene_deleted: '已删除场景：{name}',
            confirm_delete_scene: '确定删除当前场景「{name}」及其全部布局与专属配置吗？此操作不可撤销。',
            err_scene_name_empty: '场景名称不能为空',
            err_scene_slug_invalid: '英文标识须以字母开头，仅含字母/数字/-/_（1–32 字符）',
            err_scene_slug_reserved: '英文标识不能使用保留字（如 general / new）',
            err_scene_slug_conflict: '英文标识「{slug}」已被其他场景占用',
        },
        'en': {
            page_title: 'Scene Canvas · Live Scene & Layout Manager',
            brand_title: 'Scene Canvas',
            scene_label: 'Live Scene',
            btn_scene_create: 'New',
            btn_scene_edit: 'Edit',
            btn_scene_delete: 'Delete',
            scene_name_placeholder: 'Scene name…',
            scene_slug_placeholder: 'Slug (e.g. chat)',
            create_scene_title: 'New Live Scene',
            create_scene_desc: 'Enter a display name and optional URL-safe slug. The smallest unused positive integer ID is assigned automatically and inherits canvas defaults.',
            edit_scene_title: 'Edit Live Scene',
            edit_scene_desc: 'Update the display name and English slug for the current live scene.',
            scene_modal_name_label: 'Scene Name',
            scene_modal_slug_label: 'English Slug',
            scene_modal_slug_hint: 'Must start with a letter; letters, digits, -, _ only (1–32 chars, unique, optional)',
            create_scene_submit: 'Create Scene',
            edit_scene_submit: 'Save Changes',
            res_label: 'Resolution',
            res_landscape: '16:9 (1920×1080)',
            res_portrait: '9:16 (1080×1920)',
            res_custom_w_tip: 'Custom scene width (320–7680)',
            res_custom_h_tip: 'Custom scene height (320–7680)',
            snap_text: 'Grid Snap (10px)',
            bg_label: 'Preview BG',
            bg_checker: 'Checker',
            bg_dark: 'Dark',
            bg_light: 'Light',
            btn_copy_locked: 'Copy Scene Canvas URL',
            btn_copy_locked_tip: 'Always renders this scene canvas; ideal for dedicated LiveHime / OBS scenes',
            btn_copy_follow: 'Copy Multi-Scene Canvas URL',
            btn_copy_follow_tip: 'Automatically switches canvas when the active scene changes in Dambo',
            btn_save: 'Save & Sync',
            btn_saving: 'Saving…',
            plugins_title: 'Plugin Library',
            plugins_hint: 'Click to add layer (multi-instance supported; canvas excluded)',
            plugin_add: '+ Add',
            plugins_empty: 'No available child plugins',
            layers_title: 'Layers',
            layers_hint: 'Drag rows to reorder z-index (top renders in front)',
            layers_empty: 'No layers in this scene yet. Click a plugin above to add one.',
            stage_kbd_hint: 'Arrows 1px · Shift+Arrows 10px · Ctrl+S Save',
            no_business_scenes: 'No live scenes available. Click "New" above to create one.',
            inspector_title: 'Inspector',
            insp_empty_title: 'No Layer Selected',
            insp_empty_desc: 'Add a plugin from the left or click a layer on stage to edit geometry, scale, opacity, and parameter mode.',
            lbl_name: 'Layer Name',
            lbl_plugin: 'Plugin',
            lbl_use_default: 'Use Plugin Default Params',
            btn_insp_open_plugin_config: 'Configure Plugin Params ↗',
            lbl_w: 'Width (W)',
            lbl_h: 'Height (H)',
            lbl_scale: 'Scale',
            lbl_opacity: 'Opacity',
            lbl_visible: 'Visible',
            lbl_locked: 'Locked',
            lbl_filters: 'Layer Filters',
            lbl_filter_enabled: 'Enable Filters',
            btn_filter_reset: 'Reset',
            filter_badge_on: 'On · {count}',
            filter_badge_enabled: 'On',
            preset_none: 'Original',
            preset_soft: 'Soft Glow',
            preset_mono: 'B&W',
            preset_retro: 'Retro',
            preset_vivid: 'Vivid',
            preset_shadow: 'Drop Shadow',
            lbl_filter_blend: 'Blend Mode',
            blend_normal: 'Normal',
            blend_screen: 'Screen',
            blend_multiply: 'Multiply',
            blend_overlay: 'Overlay',
            blend_lighten: 'Lighten',
            blend_darken: 'Darken',
            blend_color_dodge: 'Color Dodge',
            lbl_flt_brightness: 'Brightness',
            lbl_flt_contrast: 'Contrast',
            lbl_flt_saturate: 'Saturation',
            lbl_flt_hue: 'Hue Rotate',
            lbl_flt_blur: 'Gaussian Blur',
            lbl_flt_grayscale: 'Grayscale',
            lbl_flt_sepia: 'Sepia',
            lbl_flt_invert: 'Invert',
            lbl_flt_shadow: 'Shadow Blur',
            lbl_flt_shadow_x: 'Shadow X',
            lbl_flt_shadow_y: 'Shadow Y',
            lbl_flt_shadow_color: 'Color',
            lbl_align: 'Quick Align',
            align_left: 'Left',
            align_cx: 'Center X',
            align_right: 'Right',
            align_top: 'Top',
            align_cy: 'Center Y',
            align_bottom: 'Bottom',
            btn_duplicate: 'Duplicate',
            btn_front: 'To Front',
            btn_back: 'To Back',
            btn_delete: 'Delete',
            auth_title: 'Admin Unlock',
            auth_desc: 'Strict security mode requires the admin token to modify scenes.',
            auth_placeholder: 'Enter admin token…',
            auth_cancel: 'Cancel',
            auth_submit: 'Unlock & Retry',
            auth_failed: 'Unlock failed: {error}',
            scene_preset_chat: 'Chatting',
            scene_preset_game: 'Gaming',
            scene_preset_singing: 'Singing',
            scene_preset_watch: 'Watch Party',
            layer_default_tag: 'Default params',
            layer_scene_tag: 'Scene #{id}',
            tip_config_layer: 'Open plugin settings',
            tip_toggle_visible: 'Toggle visibility',
            tip_toggle_lock: 'Toggle lock',
            tip_delete_layer: 'Delete layer',
            toast_saved: 'Saved & synced to Scene #{id}',
            toast_save_failed: 'Save failed: {error}',
            toast_copied_locked: 'Copied scene URL: {url}',
            toast_copied_follow: 'Copied multi-scene URL: {url}',
            toast_copy_failed: 'Clipboard copy failed',
            toast_max_layers: 'Maximum {max} layers allowed',
            toast_added_layer: 'Added layer: {name}',
            toast_unsaved_confirm: 'You have unsaved changes in this scene. Discard and switch scene?',
            toast_scene_created: 'Created scene: {name}',
            toast_scene_meta_saved: 'Updated scene info: {name}',
            toast_scene_deleted: 'Deleted scene: {name}',
            confirm_delete_scene: 'Delete scene "{name}" and all its layout/config overrides? This cannot be undone.',
            err_scene_name_empty: 'Scene name cannot be empty',
            err_scene_slug_invalid: 'Slug must start with a letter and use only letters, digits, - or _ (1–32 chars)',
            err_scene_slug_reserved: 'Slug cannot use a reserved keyword (e.g. general, new)',
            err_scene_slug_conflict: 'Slug "{slug}" is already used by another scene',
        },
        'ja': {
            page_title: 'シーンキャンバス · 配信シーン管理と編集',
            brand_title: 'シーンキャンバス',
            scene_label: '配信シーン',
            btn_scene_create: '新規',
            btn_scene_edit: '編集',
            btn_scene_delete: '削除',
            scene_name_placeholder: 'シーン名…',
            scene_slug_placeholder: '英字ID (例: chat)',
            create_scene_title: '新規配信シーンを作成',
            create_scene_desc: '表示名と英字IDを入力します。未使用の最小正整数IDが自動割当され、canvasのデフォルト設定を引き継ぎます。',
            edit_scene_title: '配信シーンを編集',
            edit_scene_desc: '現在の配信シーンの表示名と英字IDを編集します。',
            scene_modal_name_label: 'シーン名',
            scene_modal_slug_label: '英字ID (Slug)',
            scene_modal_slug_hint: '英字で始まり、英数字・-・_のみ（1〜32文字・重複不可・任意）',
            create_scene_submit: '作成する',
            edit_scene_submit: '変更を保存',
            res_label: '解像度',
            res_landscape: '16:9 (1920×1080)',
            res_portrait: '9:16 (1080×1920)',
            res_custom_w_tip: 'カスタム幅 (320–7680)',
            res_custom_h_tip: 'カスタム高さ (320–7680)',
            snap_text: 'グリッド吸着 (10px)',
            bg_label: 'プレビュー背景',
            bg_checker: '市松模様',
            bg_dark: 'ダーク',
            bg_light: 'ライト',
            btn_copy_locked: 'このシーンのURLをコピー',
            btn_copy_locked_tip: 'このシーンを表示します（LiveHime / OBS の個別シーンに最適）',
            btn_copy_follow: 'マルチシーン切替URLをコピー',
            btn_copy_follow_tip: 'Dambo メインパネルのシーン切替に合わせて自動で切り替わります',
            btn_save: '保存して同期',
            btn_saving: '保存中…',
            plugins_title: 'プラグイン一覧',
            plugins_hint: 'クリックしてレイヤー追加（複数追加可・canvasは除外）',
            plugin_add: '+ 追加',
            plugins_empty: '追加可能なプラグインがありません',
            layers_title: 'レイヤー一覧',
            layers_hint: 'ドラッグで重なり順（z-index）を変更',
            layers_empty: 'レイヤーがありません。上のプラグインをクリックして追加してください。',
            stage_kbd_hint: '矢印 1px · Shift+矢印 10px · Ctrl+S 保存',
            no_business_scenes: '利用可能な配信シーンがありません。上の「新規」から作成してください。',
            inspector_title: 'インスペクター',
            insp_empty_title: 'レイヤー未選択',
            insp_empty_desc: '左のプラグインから追加するか、ステージ上のレイヤーを選択して座標・サイズ・透明度を調整します。',
            lbl_name: 'レイヤー名',
            lbl_plugin: 'プラグイン',
            lbl_use_default: 'プラグインのデフォルト設定を使用',
            btn_insp_open_plugin_config: 'プラグイン設定を開く ↗',
            lbl_w: '幅 (W)',
            lbl_h: '高さ (H)',
            lbl_scale: '拡大率 (Scale)',
            lbl_opacity: '不透明度',
            lbl_visible: '表示',
            lbl_locked: 'ロック',
            lbl_filters: 'レイヤーフィルター',
            lbl_filter_enabled: 'フィルター有効化',
            btn_filter_reset: 'リセット',
            filter_badge_on: '有効 · {count}',
            filter_badge_enabled: '有効',
            preset_none: 'オリジナル',
            preset_soft: 'ソフト',
            preset_mono: 'モノクロ',
            preset_retro: 'レトロ',
            preset_vivid: '鮮やか',
            preset_shadow: '影付き',
            lbl_filter_blend: '描画モード',
            blend_normal: '通常 (Normal)',
            blend_screen: 'スクリーン (Screen)',
            blend_multiply: '乗算 (Multiply)',
            blend_overlay: 'オーバーレイ (Overlay)',
            blend_lighten: '比較(明) (Lighten)',
            blend_darken: '比較(暗) (Darken)',
            blend_color_dodge: '覆い焼き (Color Dodge)',
            lbl_flt_brightness: '明るさ',
            lbl_flt_contrast: 'コントラスト',
            lbl_flt_saturate: '彩度',
            lbl_flt_hue: '色相回転',
            lbl_flt_blur: 'ぼかし',
            lbl_flt_grayscale: 'グレースケール',
            lbl_flt_sepia: 'セピア',
            lbl_flt_invert: '色反転',
            lbl_flt_shadow: 'ドロップシャドウ',
            lbl_flt_shadow_x: '影 X',
            lbl_flt_shadow_y: '影 Y',
            lbl_flt_shadow_color: '影の色',
            lbl_align: '整列',
            align_left: '左揃え',
            align_cx: '左右中央',
            align_right: '右揃え',
            align_top: '上揃え',
            align_cy: '上下中央',
            align_bottom: '下揃え',
            btn_duplicate: '複製',
            btn_front: '最前面へ',
            btn_back: '最背面へ',
            btn_delete: '削除',
            auth_title: '管理者ロック解除',
            auth_desc: 'Strict モードではシーン変更に管理トークンが必要です。',
            auth_placeholder: '管理トークンを入力…',
            auth_cancel: 'キャンセル',
            auth_submit: '解除して再試行',
            auth_failed: '認証エラー：{error}',
            scene_preset_chat: '雑談',
            scene_preset_game: 'ゲーム',
            scene_preset_singing: '歌枠',
            scene_preset_watch: '同時視聴',
            layer_default_tag: 'デフォルト設定',
            layer_scene_tag: 'シーン #{id}',
            tip_config_layer: 'プラグイン設定を開く',
            tip_toggle_visible: '表示/非表示を切替',
            tip_toggle_lock: 'ロックを切替',
            tip_delete_layer: 'レイヤーを削除',
            toast_saved: 'シーン #{id} に保存・同期しました',
            toast_save_failed: '保存失敗：{error}',
            toast_copied_locked: 'このシーンのURLをコピーしました：{url}',
            toast_copied_follow: 'マルチシーン切替URLをコピーしました：{url}',
            toast_copy_failed: 'コピーに失敗しました',
            toast_max_layers: 'レイヤー上限は {max} 件です',
            toast_added_layer: 'レイヤーを追加：{name}',
            toast_unsaved_confirm: '未保存の変更があります。破棄してシーンを切り替えますか？',
            toast_scene_created: 'シーンを作成しました：{name}',
            toast_scene_meta_saved: 'シーン情報を更新しました：{name}',
            toast_scene_deleted: 'シーンを削除しました：{name}',
            confirm_delete_scene: '現在のシーン「{name}」を削除しますか？レイアウトと個別設定も削除されます。',
            err_scene_name_empty: 'シーン名を入力してください',
            err_scene_slug_invalid: '英字IDは英字で始まり、英数字・-・_のみ使用できます（1〜32文字）',
            err_scene_slug_reserved: '予約語（general / new など）は使用できません',
            err_scene_slug_conflict: '英字ID「{slug}」は既に使用されています',
        },
    };

    // =========================================================================
    // State
    // =========================================================================
    function normalizeLocale(raw) {
        const s = String(raw || '').trim().toLowerCase();
        if (s.indexOf('en') === 0) return 'en';
        if (s.indexOf('ja') === 0) return 'ja';
        return 'zh-CN';
    }

    function detectInitialLocale() {
        try {
            const saved = window.localStorage && window.localStorage.getItem(LOCALE_STORAGE_KEY);
            if (saved) return normalizeLocale(saved);
        } catch (_) {}
        return normalizeLocale((navigator && navigator.language) || 'zh-CN');
    }

    let locale = detectInitialLocale();
    let businessScenes = [];
    let editingSceneId = 0;
    let availablePlugins = [];
    let layout = {
        resolution: { width: 1920, height: 1080 },
        layers: [],
    };
    let selectedLayerId = null;
    let dirty = false;
    let saving = false;
    let gridSnap = true;
    let previewBg = 'checker';
    let stageScale = 0.5;
    let addOffsetStep = 0;
    let draggingLayerListId = null;
    let activeInteraction = null;
    let toastTimer = null;
    let pendingAuthRetry = null;
    let filterDrawerOpen = false;

    /**
     * Reuse stage preview layer DOM nodes by `layer.id` so drag/resize never reloads preview iframes.
     * @type {Map<string, { boxEl: HTMLDivElement, iframeEl: HTMLIFrameElement, tagEl: HTMLDivElement, src: string }>}
     */
    const stageNodes = new Map();

    // =========================================================================
    // DOM References
    // =========================================================================
    const $ = function (id) {
        return document.getElementById(id);
    };

    const sceneSelectEl = $('scene-select');
    const btnSceneCreateEl = $('btn-scene-create');
    const btnSceneEditEl = $('btn-scene-edit');
    const btnSceneDeleteEl = $('btn-scene-delete');
    const localeSelectEl = $('locale-select');
    const btnSaveSyncEl = $('btn-save-sync');
    const saveDirtyDotEl = $('save-dirty-dot');
    const btnResLandscapeEl = $('btn-res-landscape');
    const btnResPortraitEl = $('btn-res-portrait');
    const inputResWEl = $('input-res-w');
    const inputResHEl = $('input-res-h');
    const chkGridSnapEl = $('chk-grid-snap');
    const btnBgCheckerEl = $('btn-bg-checker');
    const btnBgDarkEl = $('btn-bg-dark');
    const btnBgLightEl = $('btn-bg-light');
    const btnCopyLockedUrlEl = $('btn-copy-locked-url');
    const btnCopyFollowUrlEl = $('btn-copy-follow-url');

    const pluginLibCountEl = $('plugin-lib-count');
    const pluginLibListEl = $('plugin-library-list');
    const layerListCountEl = $('layer-list-count');
    const layerStackListEl = $('layer-stack-list');

    const stageScenePillEl = $('stage-scene-pill');
    const stageResPillEl = $('stage-res-pill');
    const stageZoomPillEl = $('stage-zoom-pill');
    const stageViewportEl = $('stage-viewport');
    const stageNoScenesEl = $('stage-no-scenes');
    const stageFrameEl = $('stage-frame');
    const stageLayersHostEl = $('stage-layers-host');
    const guideVEl = $('guide-v');
    const guideHEl = $('guide-h');
    const stageDragShieldEl = $('stage-drag-shield');

    const inspectorEmptyEl = $('inspector-empty');
    const inspectorFormEl = $('inspector-form');
    const inspNameEl = $('insp-name');
    const inspPluginIdEl = $('insp-plugin-id');
    const inspUseDefaultEl = $('insp-use-default');
    const inspEffectiveUrlEl = $('insp-effective-url');
    const btnInspOpenPluginConfigEl = $('btn-insp-open-plugin-config');
    const inspXEl = $('insp-x');
    const inspYEl = $('insp-y');
    const inspWEl = $('insp-w');
    const inspHEl = $('insp-h');
    const inspScaleEl = $('insp-scale');
    const inspZEl = $('insp-z');
    const inspOpacityRangeEl = $('insp-opacity-range');
    const inspOpacityEl = $('insp-opacity');
    const inspOpacityValEl = $('insp-opacity-val');
    const inspVisibleEl = $('insp-visible');
    const inspLockedEl = $('insp-locked');
    const inspFilterDrawerEl = $('insp-filter-drawer');
    const btnToggleFilterDrawerEl = $('btn-toggle-filter-drawer');
    const inspFilterDrawerBodyEl = $('insp-filter-drawer-body');
    const inspFilterBadgeEl = $('insp-filter-badge');
    const inspFilterEnabledEl = $('insp-filter-enabled');
    const btnInspFilterResetEl = $('btn-insp-filter-reset');
    const inspFilterBlendEl = $('insp-filter-blend');
    const inspFltBrightnessEl = $('insp-flt-brightness');
    const inspFltContrastEl = $('insp-flt-contrast');
    const inspFltSaturateEl = $('insp-flt-saturate');
    const inspFltHueEl = $('insp-flt-hue');
    const inspFltBlurEl = $('insp-flt-blur');
    const inspFltGrayscaleEl = $('insp-flt-grayscale');
    const inspFltSepiaEl = $('insp-flt-sepia');
    const inspFltInvertEl = $('insp-flt-invert');
    const inspFltShadowBlurEl = $('insp-flt-shadow-blur');
    const inspFltShadowXEl = $('insp-flt-shadow-x');
    const inspFltShadowYEl = $('insp-flt-shadow-y');
    const inspFltShadowColorEl = $('insp-flt-shadow-color');

    const sceneModalEl = $('scene-modal');
    const sceneModalFormEl = $('scene-modal-form');
    const sceneModalNameInputEl = $('scene-modal-name-input');
    const sceneModalSlugInputEl = $('scene-modal-slug-input');
    const sceneModalErrorEl = $('scene-modal-error-text');
    const btnSceneModalCancelEl = $('btn-scene-modal-cancel');
    const btnSceneModalSubmitEl = $('btn-scene-modal-submit');
    let sceneModalMode = 'create';

    const authModalEl = $('auth-modal');
    const authFormEl = $('auth-form');
    const authTokenInputEl = $('auth-token-input');
    const authErrorEl = $('auth-error-text');
    const toastEl = $('toast');

    // =========================================================================
    // Helpers
    // =========================================================================
    function t(key, vars) {
        const dict = I18N[locale] || I18N['zh-CN'];
        const tpl = Object.prototype.hasOwnProperty.call(dict, key)
            ? dict[key]
            : I18N['zh-CN'][key] || key;
        if (!vars) return tpl;
        return tpl.replace(/\{(\w+)\}/g, function (_, k) {
            return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : '{' + k + '}';
        });
    }

    function setText(id, text) {
        const el = $(id);
        if (el) el.textContent = text;
    }

    function showToast(msg, tone) {
        if (!toastEl) return;
        toastEl.textContent = String(msg || '');
        toastEl.className = 'toast' + (tone ? ' ' + tone : '');
        if (toastTimer !== null) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            toastTimer = null;
            toastEl.classList.add('hidden');
        }, 3200);
    }

    function isSelfCanvasId(raw) {
        const lower = String(raw || '').trim().toLowerCase();
        return lower === 'scene' || lower === 'canvas';
    }

    function clampNum(val, min, max, fallback) {
        const n = Number(val);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    function roundTo(val, decimals) {
        const factor = Math.pow(10, decimals || 0);
        return Math.round(val * factor) / factor;
    }

    function formatPluginTitle(plugin) {
        if (!plugin) return '';
        const i18nMap = plugin.title_i18n;
        if (i18nMap && typeof i18nMap === 'object') {
            if (i18nMap[locale]) return i18nMap[locale];
            const primary = locale.split('-')[0];
            if (primary && i18nMap[primary]) return i18nMap[primary];
        }
        return plugin.name || plugin.plugin_name || plugin.plugin_id || '';
    }

    function formatSceneName(scene) {
        if (!scene) return '';
        const preset = String(scene.preset_key || '').trim().toLowerCase();
        if (preset === 'chat') return t('scene_preset_chat');
        if (preset === 'game') return t('scene_preset_game');
        if (preset === 'singing') return t('scene_preset_singing');
        if (preset === 'watch') return t('scene_preset_watch');
        return scene.name || ('#' + scene.id);
    }

    function sceneUrlKey(scene) {
        if (!scene) return '';
        const key = String(scene.url_key || scene.slug || '').trim();
        if (key) return key;
        const id = Number(scene.id || 0);
        return id > 0 ? String(id) : '';
    }

    function formatSceneLabelWithKey(scene) {
        if (!scene) return '-';
        const slug = String(scene.slug || '').trim();
        const suffix = slug ? ' (' + slug + ')' : ' (#' + scene.id + ')';
        return formatSceneName(scene) + suffix;
    }

    function findBusinessSceneByRef(ref) {
        if (ref === null || ref === undefined) return null;
        const raw = String(ref).trim();
        if (!raw) return null;
        if (/^\d+$/.test(raw)) {
            const num = Number(raw);
            if (num <= 0) return null;
            return (
                businessScenes.find(function (s) {
                    return Number(s.id) === num;
                }) || null
            );
        }
        const lower = raw.toLowerCase();
        return (
            businessScenes.find(function (s) {
                const slug = String(s.slug || '').trim().toLowerCase();
                const uk = String(s.url_key || '').trim().toLowerCase();
                return slug === lower || uk === lower;
            }) || null
        );
    }

    function generateLayerId() {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return 'l-' + crypto.randomUUID().slice(0, 12);
        }
        return (
            'l-' +
            Date.now().toString(36) +
            '-' +
            Math.random().toString(36).slice(2, 8)
        );
    }

    function normalizeLegacyPluginId(rawId) {
        const clean = String(rawId || '').trim();
        if (clean.toLowerCase() === 'default') {
            const hasLiteralDefault = availablePlugins.some(function (p) {
                return p && (p.plugin_id === 'default' || p.plugin_name === 'default');
            });
            if (!hasLiteralDefault) {
                return 'transparent-danmu';
            }
        }
        return clean;
    }

    function findPluginById(pluginId) {
        const key = normalizeLegacyPluginId(pluginId);
        return (
            availablePlugins.find(function (p) {
                return p.plugin_id === key || p.plugin_name === key;
            }) || null
        );
    }

    function resolvePluginRouteName(pluginId) {
        const clean = normalizeLegacyPluginId(pluginId);
        if (!clean || isSelfCanvasId(clean)) return '';
        const matched = findPluginById(clean);
        if (matched && matched.plugin_name && !isSelfCanvasId(matched.plugin_name)) {
            return matched.plugin_name;
        }
        return clean;
    }

    function buildEffectiveLayerUrl(layer, forPreview) {
        const routeName = resolvePluginRouteName(layer.plugin_id);
        if (!routeName) return '';
        const base = '/' + encodeURIComponent(routeName) + '/';
        const qs = new URLSearchParams();
        if (!layer.use_default_params && editingSceneId > 0) {
            const activeScene = findBusinessSceneByRef(editingSceneId);
            const key = sceneUrlKey(activeScene) || String(editingSceneId);
            qs.set('scene', key);
        }
        if (forPreview) {
            qs.set('canvas_preview', '1');
        }
        const queryStr = qs.toString();
        return queryStr ? base + '?' + queryStr : base;
    }

    function buildLayerManageUrl(layer) {
        if (!layer) return '';
        const routeName = resolvePluginRouteName(layer.plugin_id);
        if (!routeName) return '';
        const base = '/' + encodeURIComponent(routeName) + '/m';
        if (!layer.use_default_params && editingSceneId > 0) {
            const activeScene = findBusinessSceneByRef(editingSceneId);
            const key = sceneUrlKey(activeScene) || String(editingSceneId);
            return base + '?scene=' + encodeURIComponent(key);
        }
        return base;
    }

    function openLayerPluginConfig(layer) {
        const url = buildLayerManageUrl(layer);
        if (!url) return;
        window.open(url, '_blank', 'noopener');
    }

    function buildCanvasOriginUrl(sceneId) {
        const origin =
            window.location && window.location.origin
                ? window.location.origin
                : '';
        const base = origin + '/canvas/';
        if (sceneId <= 0) return base;
        const matched = findBusinessSceneByRef(sceneId);
        const key = sceneUrlKey(matched) || String(sceneId);
        return Dambo.scene.appendToUrl(base, key);
    }

    function copyTextToClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                document.body.removeChild(ta);
                if (ok) resolve();
                else reject(new Error('execCommand copy failed'));
            } catch (err) {
                reject(err);
            }
        });
    }

    function createSvgIcon(paths, size) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', String(size || 13));
        svg.setAttribute('height', String(size || 13));
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        paths.forEach(function (spec) {
            const node = document.createElementNS(SVG_NS, spec.tag);
            Object.keys(spec.attrs).forEach(function (k) {
                node.setAttribute(k, spec.attrs[k]);
            });
            svg.appendChild(node);
        });
        return svg;
    }

    function makeEyeIcon(visible) {
        if (visible) {
            return createSvgIcon([
                { tag: 'path', attrs: { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' } },
                { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
            ]);
        }
        return createSvgIcon([
            { tag: 'path', attrs: { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' } },
            { tag: 'path', attrs: { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' } },
            { tag: 'line', attrs: { x1: '1', y1: '1', x2: '23', y2: '23' } },
        ]);
    }

    function makeLockIcon(locked) {
        if (locked) {
            return createSvgIcon([
                { tag: 'rect', attrs: { x: '3', y: '11', width: '18', height: '11', rx: '2', ry: '2' } },
                { tag: 'path', attrs: { d: 'M7 11V7a5 5 0 0 1 10 0v4' } },
            ]);
        }
        return createSvgIcon([
            { tag: 'rect', attrs: { x: '3', y: '11', width: '18', height: '11', rx: '2', ry: '2' } },
            { tag: 'path', attrs: { d: 'M7 11V7a5 5 0 0 1 9.9-1' } },
        ]);
    }

    function makeGearIcon() {
        return createSvgIcon([
            { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
            {
                tag: 'path',
                attrs: {
                    d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
                },
            },
        ]);
    }

    function makeTrashIcon() {
        return createSvgIcon([
            { tag: 'polyline', attrs: { points: '3 6 5 6 21 6' } },
            { tag: 'path', attrs: { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' } },
            { tag: 'path', attrs: { d: 'M10 11v6' } },
            { tag: 'path', attrs: { d: 'M14 11v6' } },
        ]);
    }

    function makeGripIcon() {
        return createSvgIcon(
            [
                { tag: 'circle', attrs: { cx: '9', cy: '6', r: '1.2' } },
                { tag: 'circle', attrs: { cx: '15', cy: '6', r: '1.2' } },
                { tag: 'circle', attrs: { cx: '9', cy: '12', r: '1.2' } },
                { tag: 'circle', attrs: { cx: '15', cy: '12', r: '1.2' } },
                { tag: 'circle', attrs: { cx: '9', cy: '18', r: '1.2' } },
                { tag: 'circle', attrs: { cx: '15', cy: '18', r: '1.2' } },
            ],
            12
        );
    }

    const ALLOWED_BLEND_MODES = new Set([
        'normal',
        'screen',
        'multiply',
        'overlay',
        'lighten',
        'darken',
        'color-dodge',
    ]);

    const FILTER_DEFAULTS = {
        enabled: false,
        blur: 0,
        brightness: 100,
        contrast: 100,
        saturate: 100,
        hue_rotate: 0,
        grayscale: 0,
        sepia: 0,
        invert: 0,
        drop_shadow_blur: 0,
        drop_shadow_x: 0,
        drop_shadow_y: 4,
        drop_shadow_color: '#000000',
        blend_mode: 'normal',
    };

    const FILTER_PRESETS = {
        none: Object.assign({}, FILTER_DEFAULTS),
        soft: Object.assign({}, FILTER_DEFAULTS, {
            enabled: true,
            brightness: 108,
            contrast: 94,
            saturate: 112,
            blur: 0.5,
        }),
        mono: Object.assign({}, FILTER_DEFAULTS, {
            enabled: true,
            grayscale: 100,
            contrast: 112,
        }),
        retro: Object.assign({}, FILTER_DEFAULTS, {
            enabled: true,
            sepia: 58,
            contrast: 95,
            brightness: 104,
            saturate: 88,
        }),
        vivid: Object.assign({}, FILTER_DEFAULTS, {
            enabled: true,
            contrast: 114,
            saturate: 145,
            brightness: 104,
        }),
        shadow: Object.assign({}, FILTER_DEFAULTS, {
            enabled: true,
            drop_shadow_blur: 14,
            drop_shadow_x: 0,
            drop_shadow_y: 4,
            drop_shadow_color: '#000000',
        }),
    };

    function normalizeFilterColor(raw, fallback) {
        const s = String(raw || '').trim();
        if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
        if (/^#[0-9a-fA-F]{3}$/.test(s)) {
            return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
        }
        return fallback;
    }

    function normalizeLayerFilters(raw) {
        const obj = raw && typeof raw === 'object' ? raw : {};
        const rawBlend = String(obj.blend_mode || 'normal').trim().toLowerCase();
        return {
            enabled: Boolean(obj.enabled),
            blur: roundTo(clampNum(obj.blur, 0, 40, 0), 1),
            brightness: Math.round(clampNum(obj.brightness, 0, 200, 100)),
            contrast: Math.round(clampNum(obj.contrast, 0, 200, 100)),
            saturate: Math.round(clampNum(obj.saturate, 0, 200, 100)),
            hue_rotate: Math.round(clampNum(obj.hue_rotate, -180, 180, 0)),
            grayscale: Math.round(clampNum(obj.grayscale, 0, 100, 0)),
            sepia: Math.round(clampNum(obj.sepia, 0, 100, 0)),
            invert: Math.round(clampNum(obj.invert, 0, 100, 0)),
            drop_shadow_blur: Math.round(clampNum(obj.drop_shadow_blur, 0, 60, 0)),
            drop_shadow_x: Math.round(clampNum(obj.drop_shadow_x, -40, 40, 0)),
            drop_shadow_y: Math.round(clampNum(obj.drop_shadow_y, -40, 40, 4)),
            drop_shadow_color: normalizeFilterColor(obj.drop_shadow_color, '#000000'),
            blend_mode: ALLOWED_BLEND_MODES.has(rawBlend) ? rawBlend : 'normal',
        };
    }

    function countActiveFilterEffects(filters) {
        if (!filters) return 0;
        let count = 0;
        if (filters.blur > 0) count += 1;
        if (filters.brightness !== 100) count += 1;
        if (filters.contrast !== 100) count += 1;
        if (filters.saturate !== 100) count += 1;
        if (filters.hue_rotate !== 0) count += 1;
        if (filters.grayscale > 0) count += 1;
        if (filters.sepia > 0) count += 1;
        if (filters.invert > 0) count += 1;
        if (filters.drop_shadow_blur > 0) count += 1;
        if (filters.blend_mode && filters.blend_mode !== 'normal') count += 1;
        return count;
    }

    function hasNonDefaultFilters(filters) {
        if (!filters) return false;
        return (
            Boolean(filters.enabled) ||
            countActiveFilterEffects(filters) > 0 ||
            filters.drop_shadow_x !== 0 ||
            filters.drop_shadow_y !== 4 ||
            filters.drop_shadow_color !== '#000000'
        );
    }

    function buildLayerFilterCss(filters) {
        if (!filters || !filters.enabled) return '';
        const parts = [];
        if (filters.blur > 0) parts.push('blur(' + filters.blur + 'px)');
        if (filters.brightness !== 100) parts.push('brightness(' + filters.brightness + '%)');
        if (filters.contrast !== 100) parts.push('contrast(' + filters.contrast + '%)');
        if (filters.saturate !== 100) parts.push('saturate(' + filters.saturate + '%)');
        if (filters.hue_rotate !== 0) parts.push('hue-rotate(' + filters.hue_rotate + 'deg)');
        if (filters.grayscale > 0) parts.push('grayscale(' + filters.grayscale + '%)');
        if (filters.sepia > 0) parts.push('sepia(' + filters.sepia + '%)');
        if (filters.invert > 0) parts.push('invert(' + filters.invert + '%)');
        if (filters.drop_shadow_blur > 0) {
            parts.push(
                'drop-shadow(' +
                    filters.drop_shadow_x + 'px ' +
                    filters.drop_shadow_y + 'px ' +
                    filters.drop_shadow_blur + 'px ' +
                    filters.drop_shadow_color + ')'
            );
        }
        return parts.join(' ');
    }

    function setFilterDrawerOpen(nextOpen) {
        filterDrawerOpen = Boolean(nextOpen);
        if (inspFilterDrawerEl) {
            inspFilterDrawerEl.classList.toggle('is-open', filterDrawerOpen);
        }
        if (btnToggleFilterDrawerEl) {
            btnToggleFilterDrawerEl.setAttribute('aria-expanded', filterDrawerOpen ? 'true' : 'false');
        }
        if (inspFilterDrawerBodyEl) {
            inspFilterDrawerBodyEl.classList.toggle('hidden', !filterDrawerOpen);
        }
    }

    function normalizeLayout(raw) {
        const obj = raw && typeof raw === 'object' ? raw : {};
        const res = obj.resolution && typeof obj.resolution === 'object' ? obj.resolution : {};
        const width = Math.round(clampNum(res.width, 320, 7680, 1920));
        const height = Math.round(clampNum(res.height, 320, 7680, 1080));
        const rawLayers = Array.isArray(obj.layers) ? obj.layers : [];
        const layers = [];
        const seenIds = new Set();

        for (let i = 0; i < rawLayers.length; i++) {
            const item = rawLayers[i];
            if (!item || typeof item !== 'object') continue;
            const id = String(item.id || '').trim() || generateLayerId();
            const pluginId = normalizeLegacyPluginId(item.plugin_id);
            if (!pluginId || isSelfCanvasId(pluginId) || seenIds.has(id)) continue;
            seenIds.add(id);
            layers.push({
                id: id,
                plugin_id: pluginId,
                name: String(item.name || pluginId).trim().slice(0, 64),
                x: Math.round(clampNum(item.x, -7680, 7680, 0)),
                y: Math.round(clampNum(item.y, -7680, 7680, 0)),
                width: Math.round(clampNum(item.width, MIN_LAYER_SIZE, 7680, 480)),
                height: Math.round(clampNum(item.height, MIN_LAYER_SIZE, 7680, 360)),
                z_index: Math.round(clampNum(item.z_index, 0, 9999, i + 1)),
                scale: roundTo(clampNum(item.scale, 0.1, 4, 1), 3),
                opacity: roundTo(clampNum(item.opacity, 0, 1, 1), 3),
                visible: item.visible !== false,
                use_default_params: Boolean(item.use_default_params),
                locked: Boolean(item.locked),
                filters: normalizeLayerFilters(item.filters),
            });
        }

        return {
            resolution: { width: width, height: height },
            layers: layers,
        };
    }

    function setDirty(next) {
        dirty = Boolean(next);
        if (saveDirtyDotEl) {
            saveDirtyDotEl.classList.toggle('hidden', !dirty);
        }
    }

    function getSelectedLayer() {
        if (!selectedLayerId) return null;
        return (
            layout.layers.find(function (l) {
                return l.id === selectedLayerId;
            }) || null
        );
    }

    function maxZIndex() {
        return layout.layers.reduce(function (acc, l) {
            return Math.max(acc, Number(l.z_index || 0));
        }, 0);
    }

    function minZIndex() {
        if (layout.layers.length === 0) return 1;
        return layout.layers.reduce(function (acc, l) {
            return Math.min(acc, Number(l.z_index || 0));
        }, Number(layout.layers[0].z_index || 1));
    }

    // =========================================================================
    // Localization
    // =========================================================================
    function applyLocale(nextLocale, persist) {
        locale = normalizeLocale(nextLocale);
        if (persist) {
            try {
                if (window.localStorage) {
                    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
                }
            } catch (_) {}
        }
        document.documentElement.lang = locale;
        document.title = t('page_title');
        if (localeSelectEl && localeSelectEl.value !== locale) {
            localeSelectEl.value = locale;
        }

        setText('ui-brand-title', t('brand_title'));
        setText('ui-scene-label', t('scene_label'));
        setText('btn-scene-create', t('btn_scene_create'));
        setText('btn-scene-edit', t('btn_scene_edit'));
        setText('btn-scene-delete', t('btn_scene_delete'));
        setText('ui-res-label', t('res_label'));
        setText('btn-res-landscape', t('res_landscape'));
        setText('btn-res-portrait', t('res_portrait'));
        if (inputResWEl) {
            inputResWEl.title = t('res_custom_w_tip');
            inputResWEl.setAttribute('aria-label', t('res_custom_w_tip'));
        }
        if (inputResHEl) {
            inputResHEl.title = t('res_custom_h_tip');
            inputResHEl.setAttribute('aria-label', t('res_custom_h_tip'));
        }
        setText('ui-snap-text', t('snap_text'));
        setText('ui-bg-label', t('bg_label'));
        setText('btn-bg-checker', t('bg_checker'));
        setText('btn-bg-dark', t('bg_dark'));
        setText('btn-bg-light', t('bg_light'));

        if (btnCopyLockedUrlEl) {
            btnCopyLockedUrlEl.textContent = t('btn_copy_locked');
            btnCopyLockedUrlEl.title = t('btn_copy_locked_tip');
        }
        if (btnCopyFollowUrlEl) {
            btnCopyFollowUrlEl.textContent = t('btn_copy_follow');
            btnCopyFollowUrlEl.title = t('btn_copy_follow_tip');
        }
        setText('ui-save-btn-text', saving ? t('btn_saving') : t('btn_save'));

        setText('ui-plugins-title', t('plugins_title'));
        setText('ui-plugins-hint', t('plugins_hint'));
        setText('ui-layers-title', t('layers_title'));
        setText('ui-layers-hint', t('layers_hint'));
        setText('stage-kbd-hint', t('stage_kbd_hint'));
        setText('stage-no-scenes', t('no_business_scenes'));

        setText('ui-inspector-title', t('inspector_title'));
        setText('ui-insp-empty-title', t('insp_empty_title'));
        setText('ui-insp-empty-desc', t('insp_empty_desc'));
        setText('ui-lbl-name', t('lbl_name'));
        setText('ui-lbl-plugin', t('lbl_plugin'));
        setText('ui-lbl-use-default', t('lbl_use_default'));
        setText('btn-insp-open-plugin-config', t('btn_insp_open_plugin_config'));
        setText('ui-lbl-w', t('lbl_w'));
        setText('ui-lbl-h', t('lbl_h'));
        setText('ui-lbl-scale', t('lbl_scale'));
        setText('ui-lbl-opacity', t('lbl_opacity'));
        setText('ui-lbl-visible', t('lbl_visible'));
        setText('ui-lbl-locked', t('lbl_locked'));
        setText('ui-lbl-filters', t('lbl_filters'));
        setText('ui-lbl-filter-enabled', t('lbl_filter_enabled'));
        setText('btn-insp-filter-reset', t('btn_filter_reset'));
        setText('btn-preset-none', t('preset_none'));
        setText('btn-preset-soft', t('preset_soft'));
        setText('btn-preset-mono', t('preset_mono'));
        setText('btn-preset-retro', t('preset_retro'));
        setText('btn-preset-vivid', t('preset_vivid'));
        setText('btn-preset-shadow', t('preset_shadow'));
        setText('ui-lbl-filter-blend', t('lbl_filter_blend'));
        setText('opt-blend-normal', t('blend_normal'));
        setText('opt-blend-screen', t('blend_screen'));
        setText('opt-blend-multiply', t('blend_multiply'));
        setText('opt-blend-overlay', t('blend_overlay'));
        setText('opt-blend-lighten', t('blend_lighten'));
        setText('opt-blend-darken', t('blend_darken'));
        setText('opt-blend-color-dodge', t('blend_color_dodge'));
        setText('ui-lbl-flt-brightness', t('lbl_flt_brightness'));
        setText('ui-lbl-flt-contrast', t('lbl_flt_contrast'));
        setText('ui-lbl-flt-saturate', t('lbl_flt_saturate'));
        setText('ui-lbl-flt-hue', t('lbl_flt_hue'));
        setText('ui-lbl-flt-blur', t('lbl_flt_blur'));
        setText('ui-lbl-flt-grayscale', t('lbl_flt_grayscale'));
        setText('ui-lbl-flt-sepia', t('lbl_flt_sepia'));
        setText('ui-lbl-flt-invert', t('lbl_flt_invert'));
        setText('ui-lbl-flt-shadow', t('lbl_flt_shadow'));
        setText('ui-lbl-flt-shadow-x', t('lbl_flt_shadow_x'));
        setText('ui-lbl-flt-shadow-y', t('lbl_flt_shadow_y'));
        setText('ui-lbl-flt-shadow-color', t('lbl_flt_shadow_color'));
        setText('ui-lbl-align', t('lbl_align'));
        setText('btn-align-left', t('align_left'));
        setText('btn-align-cx', t('align_cx'));
        setText('btn-align-right', t('align_right'));
        setText('btn-align-top', t('align_top'));
        setText('btn-align-cy', t('align_cy'));
        setText('btn-align-bottom', t('align_bottom'));
        setText('btn-layer-duplicate', t('btn_duplicate'));
        setText('btn-layer-front', t('btn_front'));
        setText('btn-layer-back', t('btn_back'));
        setText('btn-layer-delete', t('btn_delete'));

        syncSceneModalText();

        setText('ui-auth-title', t('auth_title'));
        setText('ui-auth-desc', t('auth_desc'));
        if (authTokenInputEl) authTokenInputEl.placeholder = t('auth_placeholder');
        setText('btn-auth-cancel', t('auth_cancel'));
        setText('btn-auth-submit', t('auth_submit'));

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
        if (!sceneSelectEl) return;
        sceneSelectEl.replaceChildren();

        if (businessScenes.length === 0) {
            sceneSelectEl.disabled = true;
            if (btnSceneEditEl) btnSceneEditEl.disabled = true;
            if (btnSceneDeleteEl) btnSceneDeleteEl.disabled = true;
            btnSaveSyncEl.disabled = true;
            btnCopyLockedUrlEl.disabled = true;
            stageNoScenesEl.classList.remove('hidden');
            stageFrameEl.classList.add('hidden');
            return;
        }

        const hasSelectedScene = editingSceneId > 0 && Boolean(findBusinessSceneByRef(editingSceneId));
        sceneSelectEl.disabled = false;
        if (btnSceneEditEl) btnSceneEditEl.disabled = !hasSelectedScene;
        if (btnSceneDeleteEl) btnSceneDeleteEl.disabled = !hasSelectedScene;
        btnSaveSyncEl.disabled = saving || !hasSelectedScene;
        btnCopyLockedUrlEl.disabled = !hasSelectedScene;
        stageNoScenesEl.classList.add('hidden');
        stageFrameEl.classList.remove('hidden');

        businessScenes.forEach(function (s) {
            const opt = document.createElement('option');
            opt.value = String(s.id);
            opt.textContent = formatSceneLabelWithKey(s);
            if (Number(s.id) === Number(editingSceneId)) {
                opt.selected = true;
            }
            sceneSelectEl.appendChild(opt);
        });
    }

    function updateResolutionControls() {
        const w = layout.resolution.width;
        const h = layout.resolution.height;
        btnResLandscapeEl.classList.toggle(
            'active',
            w === RESOLUTIONS.landscape.width && h === RESOLUTIONS.landscape.height
        );
        btnResPortraitEl.classList.toggle(
            'active',
            w === RESOLUTIONS.portrait.width && h === RESOLUTIONS.portrait.height
        );
        if (inputResWEl && document.activeElement !== inputResWEl) {
            inputResWEl.value = String(w);
        }
        if (inputResHEl && document.activeElement !== inputResHEl) {
            inputResHEl.value = String(h);
        }
        updateStageHeaderPills();
        updateStageViewportScale();
    }

    function updateStageHeaderPills() {
        const activeScene = businessScenes.find(function (s) {
            return Number(s.id) === Number(editingSceneId);
        });
        if (stageScenePillEl) {
            stageScenePillEl.textContent = activeScene
                ? formatSceneLabelWithKey(activeScene)
                : '-';
        }
        if (stageResPillEl) {
            stageResPillEl.textContent =
                layout.resolution.width + ' × ' + layout.resolution.height;
        }
        if (stageZoomPillEl) {
            stageZoomPillEl.textContent = Math.round(stageScale * 100) + '%';
        }
    }

    function updateStageViewportScale() {
        if (!stageViewportEl || !stageFrameEl) return;
        const pad = 36;
        const availW = Math.max(120, stageViewportEl.clientWidth - pad);
        const availH = Math.max(120, stageViewportEl.clientHeight - pad);
        const w = layout.resolution.width;
        const h = layout.resolution.height;
        stageScale = Math.min(availW / w, availH / h, 1);
        if (!Number.isFinite(stageScale) || stageScale <= 0) stageScale = 0.25;
        stageFrameEl.style.width = w + 'px';
        stageFrameEl.style.height = h + 'px';
        stageFrameEl.style.transform = 'scale(' + stageScale + ')';
        if (stageZoomPillEl) {
            stageZoomPillEl.textContent = Math.round(stageScale * 100) + '%';
        }
    }

    function renderPluginLibrary() {
        if (!pluginLibListEl) return;
        pluginLibListEl.replaceChildren();
        if (pluginLibCountEl) {
            pluginLibCountEl.textContent = String(availablePlugins.length);
        }

        if (availablePlugins.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-list-msg';
            empty.textContent = t('plugins_empty');
            pluginLibListEl.appendChild(empty);
            return;
        }

        availablePlugins.forEach(function (plugin) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'plugin-lib-item';

            const meta = document.createElement('div');
            meta.className = 'plugin-lib-meta';

            const nameEl = document.createElement('span');
            nameEl.className = 'plugin-lib-name';
            nameEl.textContent = formatPluginTitle(plugin);

            const subEl = document.createElement('span');
            subEl.className = 'plugin-lib-sub mono';
            const obs = plugin.obs || {};
            const dim =
                obs.width && obs.height ? ' · ' + obs.width + '×' + obs.height : '';
            subEl.textContent = plugin.plugin_id + dim;

            meta.appendChild(nameEl);
            meta.appendChild(subEl);

            const addTag = document.createElement('span');
            addTag.className = 'plugin-lib-add';
            addTag.textContent = t('plugin_add');

            btn.appendChild(meta);
            btn.appendChild(addTag);
            btn.addEventListener('click', function () {
                addLayerFromPlugin(plugin);
            });
            pluginLibListEl.appendChild(btn);
        });
    }

    function getSortedLayersDesc() {
        return layout.layers.slice().sort(function (a, b) {
            return Number(b.z_index || 0) - Number(a.z_index || 0);
        });
    }

    function renderLayerList() {
        if (!layerStackListEl) return;
        layerStackListEl.replaceChildren();
        const sorted = getSortedLayersDesc();
        if (layerListCountEl) {
            layerListCountEl.textContent = String(sorted.length);
        }

        if (sorted.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-list-msg';
            empty.textContent = t('layers_empty');
            layerStackListEl.appendChild(empty);
            return;
        }

        sorted.forEach(function (layer) {
            const row = document.createElement('div');
            row.className =
                'layer-row' +
                (layer.id === selectedLayerId ? ' selected' : '') +
                (layer.visible ? '' : ' is-hidden');
            row.draggable = true;
            row.dataset.layerId = layer.id;

            row.addEventListener('dragstart', function (ev) {
                draggingLayerListId = layer.id;
                if (ev.dataTransfer) {
                    ev.dataTransfer.effectAllowed = 'move';
                    ev.dataTransfer.setData('text/plain', layer.id);
                }
            });
            row.addEventListener('dragover', function (ev) {
                if (!draggingLayerListId || draggingLayerListId === layer.id) return;
                ev.preventDefault();
                row.classList.add('drag-over');
            });
            row.addEventListener('dragleave', function () {
                row.classList.remove('drag-over');
            });
            row.addEventListener('drop', function (ev) {
                ev.preventDefault();
                row.classList.remove('drag-over');
                if (draggingLayerListId && draggingLayerListId !== layer.id) {
                    reorderLayerAbove(draggingLayerListId, layer.id);
                }
                draggingLayerListId = null;
            });
            row.addEventListener('dragend', function () {
                draggingLayerListId = null;
                row.classList.remove('drag-over');
            });
            row.addEventListener('click', function () {
                selectLayer(layer.id);
            });

            const grip = document.createElement('span');
            grip.className = 'layer-drag-grip';
            grip.appendChild(makeGripIcon());

            const info = document.createElement('div');
            info.className = 'layer-row-info';

            const nameEl = document.createElement('span');
            nameEl.className = 'layer-row-name';
            nameEl.textContent = layer.name || layer.plugin_id;

            const subEl = document.createElement('span');
            subEl.className = 'layer-row-sub mono';
            const modeTag = layer.use_default_params
                ? t('layer_default_tag')
                : t('layer_scene_tag', { id: editingSceneId });
            subEl.textContent =
                layer.plugin_id + ' · Z' + layer.z_index + ' · ' + modeTag;

            info.appendChild(nameEl);
            info.appendChild(subEl);

            const cfgBtn = document.createElement('button');
            cfgBtn.type = 'button';
            cfgBtn.className = 'layer-icon-btn';
            cfgBtn.title = t('tip_config_layer') + ' (' + buildLayerManageUrl(layer) + ')';
            cfgBtn.appendChild(makeGearIcon());
            cfgBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                openLayerPluginConfig(layer);
            });

            const visBtn = document.createElement('button');
            visBtn.type = 'button';
            visBtn.className = 'layer-icon-btn' + (layer.visible ? ' active' : '');
            visBtn.title = t('tip_toggle_visible');
            visBtn.appendChild(makeEyeIcon(layer.visible));
            visBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                layer.visible = !layer.visible;
                markMutated();
            });

            const lockBtn = document.createElement('button');
            lockBtn.type = 'button';
            lockBtn.className = 'layer-icon-btn' + (layer.locked ? ' active' : '');
            lockBtn.title = t('tip_toggle_lock');
            lockBtn.appendChild(makeLockIcon(layer.locked));
            lockBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                layer.locked = !layer.locked;
                markMutated();
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'layer-icon-btn danger';
            delBtn.title = t('tip_delete_layer');
            delBtn.appendChild(makeTrashIcon());
            delBtn.addEventListener('click', function (ev) {
                ev.stopPropagation();
                deleteLayer(layer.id);
            });

            row.appendChild(grip);
            row.appendChild(info);
            row.appendChild(cfgBtn);
            row.appendChild(visBtn);
            row.appendChild(lockBtn);
            row.appendChild(delBtn);
            layerStackListEl.appendChild(row);
        });
    }

    function applyStageNodeGeometry(boxEl, iframeEl, tagEl, layer) {
        boxEl.style.left = layer.x + 'px';
        boxEl.style.top = layer.y + 'px';
        boxEl.style.width = layer.width + 'px';
        boxEl.style.height = layer.height + 'px';
        boxEl.style.zIndex = String(layer.z_index);
        boxEl.style.opacity = String(layer.opacity);
        boxEl.style.transform = layer.scale === 1 ? '' : 'scale(' + layer.scale + ')';
        const blendMode =
            layer.filters && layer.filters.enabled && layer.filters.blend_mode !== 'normal'
                ? layer.filters.blend_mode
                : '';
        boxEl.style.mixBlendMode = blendMode;
        if (iframeEl) {
            iframeEl.style.filter = buildLayerFilterCss(layer.filters);
        }
        boxEl.classList.toggle('selected', layer.id === selectedLayerId);
        boxEl.classList.toggle('locked', Boolean(layer.locked));
        boxEl.classList.toggle('is-hidden', !layer.visible);
        if (tagEl) {
            tagEl.textContent =
                (layer.name || layer.plugin_id) +
                ' · ' +
                Math.round(layer.width) +
                '×' +
                Math.round(layer.height);
        }
    }

    function ensureResizeHandles(boxEl, layer) {
        const existing = boxEl.querySelectorAll('.resize-handle');
        const shouldShow = layer.id === selectedLayerId && !layer.locked;
        if (!shouldShow) {
            existing.forEach(function (h) {
                if (h.parentNode) h.parentNode.removeChild(h);
            });
            return;
        }
        if (existing.length === 8) return;
        const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
        dirs.forEach(function (dir) {
            const handle = document.createElement('div');
            handle.className = 'resize-handle';
            handle.dataset.dir = dir;
            handle.addEventListener('pointerdown', function (ev) {
                ev.stopPropagation();
                startResize(ev, layer.id, dir);
            });
            boxEl.appendChild(handle);
        });
    }

    function renderStageLayers() {
        const activeIds = new Set();

        layout.layers.forEach(function (layer) {
            if (isSelfCanvasId(layer.plugin_id)) return;
            activeIds.add(layer.id);
            const nextSrc = buildEffectiveLayerUrl(layer, true);
            const existing = stageNodes.get(layer.id);

            if (existing) {
                if (existing.src !== nextSrc) {
                    existing.src = nextSrc;
                    existing.iframeEl.src = nextSrc;
                }
                applyStageNodeGeometry(existing.boxEl, existing.iframeEl, existing.tagEl, layer);
                ensureResizeHandles(existing.boxEl, layer);
            } else {
                const boxEl = document.createElement('div');
                boxEl.className = 'stage-layer-box';
                boxEl.dataset.layerId = layer.id;

                const iframeWrap = document.createElement('div');
                iframeWrap.className = 'stage-layer-iframe-wrap';

                const iframeEl = document.createElement('iframe');
                iframeEl.setAttribute('allowtransparency', 'true');
                iframeEl.setAttribute('frameborder', '0');
                iframeEl.setAttribute('scrolling', 'no');
                iframeEl.title = layer.name || layer.plugin_id;
                iframeEl.src = nextSrc;
                iframeWrap.appendChild(iframeEl);

                const tagEl = document.createElement('div');
                tagEl.className = 'stage-layer-tag';

                boxEl.appendChild(iframeWrap);
                boxEl.appendChild(tagEl);
                boxEl.addEventListener('pointerdown', function (ev) {
                    if (ev.button !== 0) return;
                    ev.stopPropagation();
                    selectLayer(layer.id);
                    const current = getSelectedLayer();
                    if (current && !current.locked) {
                        startDragMove(ev, current.id);
                    }
                });

                applyStageNodeGeometry(boxEl, iframeEl, tagEl, layer);
                ensureResizeHandles(boxEl, layer);
                stageLayersHostEl.appendChild(boxEl);

                stageNodes.set(layer.id, {
                    boxEl: boxEl,
                    iframeEl: iframeEl,
                    tagEl: tagEl,
                    src: nextSrc,
                });
            }
        });

        stageNodes.forEach(function (node, id) {
            if (!activeIds.has(id)) {
                if (node.boxEl && node.boxEl.parentNode) {
                    node.boxEl.parentNode.removeChild(node.boxEl);
                }
                stageNodes.delete(id);
            }
        });
    }

    function renderInspector() {
        const layer = getSelectedLayer();
        if (!layer) {
            inspectorEmptyEl.classList.remove('hidden');
            inspectorFormEl.classList.add('hidden');
            return;
        }
        inspectorEmptyEl.classList.add('hidden');
        inspectorFormEl.classList.remove('hidden');

        if (document.activeElement !== inspNameEl) inspNameEl.value = layer.name || '';
        inspPluginIdEl.textContent = layer.plugin_id;
        inspUseDefaultEl.checked = Boolean(layer.use_default_params);
        inspEffectiveUrlEl.textContent = buildEffectiveLayerUrl(layer, false);
        if (btnInspOpenPluginConfigEl) {
            const manageUrl = buildLayerManageUrl(layer);
            btnInspOpenPluginConfigEl.disabled = !manageUrl;
            btnInspOpenPluginConfigEl.title = manageUrl || '';
        }

        if (document.activeElement !== inspXEl) inspXEl.value = String(Math.round(layer.x));
        if (document.activeElement !== inspYEl) inspYEl.value = String(Math.round(layer.y));
        if (document.activeElement !== inspWEl) inspWEl.value = String(Math.round(layer.width));
        if (document.activeElement !== inspHEl) inspHEl.value = String(Math.round(layer.height));
        if (document.activeElement !== inspScaleEl) inspScaleEl.value = String(layer.scale);
        if (document.activeElement !== inspZEl) inspZEl.value = String(layer.z_index);

        inspOpacityRangeEl.value = String(layer.opacity);
        if (document.activeElement !== inspOpacityEl) inspOpacityEl.value = String(layer.opacity);
        inspOpacityValEl.textContent = Math.round(layer.opacity * 100) + '%';

        inspVisibleEl.checked = Boolean(layer.visible);
        inspLockedEl.checked = Boolean(layer.locked);

        if (!layer.filters) {
            layer.filters = normalizeLayerFilters(null);
        }
        const flt = layer.filters;
        const activeEffectCount = countActiveFilterEffects(flt);
        if (inspFilterBadgeEl) {
            if (flt.enabled) {
                inspFilterBadgeEl.textContent =
                    activeEffectCount > 0
                        ? t('filter_badge_on', { count: activeEffectCount })
                        : t('filter_badge_enabled');
                inspFilterBadgeEl.classList.remove('hidden');
            } else {
                inspFilterBadgeEl.textContent = '';
                inspFilterBadgeEl.classList.add('hidden');
            }
        }
        if (inspFilterEnabledEl) inspFilterEnabledEl.checked = Boolean(flt.enabled);
        if (inspFilterBlendEl) inspFilterBlendEl.value = flt.blend_mode || 'normal';
        if (inspFltBrightnessEl) inspFltBrightnessEl.value = String(flt.brightness);
        if (inspFltContrastEl) inspFltContrastEl.value = String(flt.contrast);
        if (inspFltSaturateEl) inspFltSaturateEl.value = String(flt.saturate);
        if (inspFltHueEl) inspFltHueEl.value = String(flt.hue_rotate);
        if (inspFltBlurEl) inspFltBlurEl.value = String(flt.blur);
        if (inspFltGrayscaleEl) inspFltGrayscaleEl.value = String(flt.grayscale);
        if (inspFltSepiaEl) inspFltSepiaEl.value = String(flt.sepia);
        if (inspFltInvertEl) inspFltInvertEl.value = String(flt.invert);
        if (inspFltShadowBlurEl) inspFltShadowBlurEl.value = String(flt.drop_shadow_blur);
        if (inspFltShadowXEl && document.activeElement !== inspFltShadowXEl) {
            inspFltShadowXEl.value = String(flt.drop_shadow_x);
        }
        if (inspFltShadowYEl && document.activeElement !== inspFltShadowYEl) {
            inspFltShadowYEl.value = String(flt.drop_shadow_y);
        }
        if (inspFltShadowColorEl) inspFltShadowColorEl.value = flt.drop_shadow_color || '#000000';

        setText('val-flt-brightness', flt.brightness + '%');
        setText('val-flt-contrast', flt.contrast + '%');
        setText('val-flt-saturate', flt.saturate + '%');
        setText('val-flt-hue', flt.hue_rotate + '°');
        setText('val-flt-blur', flt.blur + 'px');
        setText('val-flt-grayscale', flt.grayscale + '%');
        setText('val-flt-sepia', flt.sepia + '%');
        setText('val-flt-invert', flt.invert + '%');
        setText('val-flt-shadow-blur', flt.drop_shadow_blur + 'px');
    }

    function renderAll() {
        updateResolutionControls();
        renderLayerList();
        renderStageLayers();
        renderInspector();
    }

    function markMutated() {
        setDirty(true);
        renderLayerList();
        renderStageLayers();
        renderInspector();
    }

    // =========================================================================
    // Layer Operations
    // =========================================================================
    function selectLayer(layerId) {
        selectedLayerId = layerId || null;
        renderLayerList();
        renderStageLayers();
        renderInspector();
    }

    function addLayerFromPlugin(plugin) {
        if (!plugin || isSelfCanvasId(plugin.plugin_id) || isSelfCanvasId(plugin.plugin_name)) {
            return;
        }
        if (layout.layers.length >= MAX_LAYERS) {
            showToast(t('toast_max_layers', { max: MAX_LAYERS }), 'warn');
            return;
        }
        const obs = plugin.obs || {};
        const defaultW = Math.min(
            layout.resolution.width,
            Math.max(MIN_LAYER_SIZE, Math.round(Number(obs.width || 480)))
        );
        const defaultH = Math.min(
            layout.resolution.height,
            Math.max(MIN_LAYER_SIZE, Math.round(Number(obs.height || 360)))
        );
        const offset = (addOffsetStep % 6) * 30;
        addOffsetStep += 1;

        const baseX = Math.max(
            0,
            Math.round((layout.resolution.width - defaultW) / 2) + offset - 60
        );
        const baseY = Math.max(
            0,
            Math.round((layout.resolution.height - defaultH) / 2) + offset - 60
        );

        const newLayer = {
            id: generateLayerId(),
            plugin_id: plugin.plugin_id || plugin.plugin_name,
            name: formatPluginTitle(plugin).slice(0, 64),
            x: gridSnap ? Math.round(baseX / GRID_STEP) * GRID_STEP : baseX,
            y: gridSnap ? Math.round(baseY / GRID_STEP) * GRID_STEP : baseY,
            width: defaultW,
            height: defaultH,
            z_index: maxZIndex() + 1,
            scale: 1,
            opacity: 1,
            visible: true,
            use_default_params: false,
            locked: false,
            filters: normalizeLayerFilters(null),
        };

        layout.layers.push(newLayer);
        selectedLayerId = newLayer.id;
        markMutated();
        showToast(t('toast_added_layer', { name: newLayer.name }), 'ok');
    }

    function deleteLayer(layerId) {
        const idx = layout.layers.findIndex(function (l) {
            return l.id === layerId;
        });
        if (idx === -1) return;
        layout.layers.splice(idx, 1);
        if (selectedLayerId === layerId) {
            selectedLayerId = layout.layers.length > 0 ? layout.layers[layout.layers.length - 1].id : null;
        }
        markMutated();
    }

    function duplicateSelectedLayer() {
        const src = getSelectedLayer();
        if (!src) return;
        if (layout.layers.length >= MAX_LAYERS) {
            showToast(t('toast_max_layers', { max: MAX_LAYERS }), 'warn');
            return;
        }
        const clone = Object.assign({}, src, {
            id: generateLayerId(),
            name: (src.name + ' Copy').slice(0, 64),
            x: Math.round(src.x + 20),
            y: Math.round(src.y + 20),
            z_index: maxZIndex() + 1,
            locked: false,
            filters: normalizeLayerFilters(src.filters),
        });
        layout.layers.push(clone);
        selectedLayerId = clone.id;
        markMutated();
    }

    function reorderLayerAbove(sourceId, targetId) {
        const sorted = getSortedLayersDesc();
        const fromIdx = sorted.findIndex(function (l) {
            return l.id === sourceId;
        });
        const toIdx = sorted.findIndex(function (l) {
            return l.id === targetId;
        });
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
        const moved = sorted.splice(fromIdx, 1)[0];
        sorted.splice(toIdx, 0, moved);
        // Reassign clean ascending z-index values (top of list gets highest z_index)
        const total = sorted.length;
        sorted.forEach(function (item, idx) {
            item.z_index = total - idx;
        });
        markMutated();
    }

    function alignSelectedLayer(mode) {
        const layer = getSelectedLayer();
        if (!layer || layer.locked) return;
        const effW = layer.width * layer.scale;
        const effH = layer.height * layer.scale;
        const W = layout.resolution.width;
        const H = layout.resolution.height;

        if (mode === 'left') layer.x = 0;
        else if (mode === 'center-x') layer.x = Math.round((W - effW) / 2);
        else if (mode === 'right') layer.x = Math.round(W - effW);
        else if (mode === 'top') layer.y = 0;
        else if (mode === 'center-y') layer.y = Math.round((H - effH) / 2);
        else if (mode === 'bottom') layer.y = Math.round(H - effH);

        markMutated();
    }

    // =========================================================================
    // Drag Move & 8-Direction Resize with Pointer Shield + Magnetic Guides
    // =========================================================================
    function hideGuides() {
        guideVEl.classList.add('hidden');
        guideHEl.classList.add('hidden');
    }

    function snapValue(val) {
        return gridSnap ? Math.round(val / GRID_STEP) * GRID_STEP : Math.round(val);
    }

    function startDragMove(ev, layerId) {
        const layer = layout.layers.find(function (l) {
            return l.id === layerId;
        });
        if (!layer || layer.locked) return;
        activeInteraction = {
            kind: 'move',
            layerId: layer.id,
            startClientX: ev.clientX,
            startClientY: ev.clientY,
            origX: layer.x,
            origY: layer.y,
        };
        stageDragShieldEl.classList.remove('hidden');
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerEnd);
        window.addEventListener('pointercancel', onPointerEnd);
    }

    function startResize(ev, layerId, dir) {
        const layer = layout.layers.find(function (l) {
            return l.id === layerId;
        });
        if (!layer || layer.locked) return;
        activeInteraction = {
            kind: 'resize',
            dir: dir,
            layerId: layer.id,
            startClientX: ev.clientX,
            startClientY: ev.clientY,
            origX: layer.x,
            origY: layer.y,
            origW: layer.width,
            origH: layer.height,
        };
        stageDragShieldEl.classList.remove('hidden');
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerEnd);
        window.addEventListener('pointercancel', onPointerEnd);
    }

    function onPointerMove(ev) {
        if (!activeInteraction) return;
        const layer = layout.layers.find(function (l) {
            return l.id === activeInteraction.layerId;
        });
        if (!layer) return;

        const dx = (ev.clientX - activeInteraction.startClientX) / stageScale;
        const dy = (ev.clientY - activeInteraction.startClientY) / stageScale;
        const W = layout.resolution.width;
        const H = layout.resolution.height;
        const centerX = W / 2;
        const centerY = H / 2;

        let snappedV = false;
        let snappedH = false;

        if (activeInteraction.kind === 'move') {
            let nextX = snapValue(activeInteraction.origX + dx);
            let nextY = snapValue(activeInteraction.origY + dy);
            const effW = layer.width * layer.scale;
            const effH = layer.height * layer.scale;

            if (gridSnap) {
                if (Math.abs(nextX + effW / 2 - centerX) <= CENTER_SNAP_THRESHOLD) {
                    nextX = Math.round(centerX - effW / 2);
                    snappedV = true;
                }
                if (Math.abs(nextY + effH / 2 - centerY) <= CENTER_SNAP_THRESHOLD) {
                    nextY = Math.round(centerY - effH / 2);
                    snappedH = true;
                }
            }

            layer.x = clampNum(nextX, -7680, 7680, layer.x);
            layer.y = clampNum(nextY, -7680, 7680, layer.y);
        } else if (activeInteraction.kind === 'resize') {
            const dir = activeInteraction.dir;
            const scaleFactor = layer.scale > 0 ? layer.scale : 1;
            const sdx = dx / scaleFactor;
            const sdy = dy / scaleFactor;

            let nextX = activeInteraction.origX;
            let nextY = activeInteraction.origY;
            let nextW = activeInteraction.origW;
            let nextH = activeInteraction.origH;

            if (dir.indexOf('e') !== -1) {
                nextW = Math.max(MIN_LAYER_SIZE, snapValue(activeInteraction.origW + sdx));
            }
            if (dir.indexOf('s') !== -1) {
                nextH = Math.max(MIN_LAYER_SIZE, snapValue(activeInteraction.origH + sdy));
            }
            if (dir.indexOf('w') !== -1) {
                const rawW = Math.max(MIN_LAYER_SIZE, snapValue(activeInteraction.origW - sdx));
                const appliedDeltaW = rawW - activeInteraction.origW;
                nextW = rawW;
                nextX = Math.round(activeInteraction.origX - appliedDeltaW * scaleFactor);
            }
            if (dir.indexOf('n') !== -1) {
                const rawH = Math.max(MIN_LAYER_SIZE, snapValue(activeInteraction.origH - sdy));
                const appliedDeltaH = rawH - activeInteraction.origH;
                nextH = rawH;
                nextY = Math.round(activeInteraction.origY - appliedDeltaH * scaleFactor);
            }

            layer.x = clampNum(nextX, -7680, 7680, layer.x);
            layer.y = clampNum(nextY, -7680, 7680, layer.y);
            layer.width = clampNum(nextW, MIN_LAYER_SIZE, 7680, layer.width);
            layer.height = clampNum(nextH, MIN_LAYER_SIZE, 7680, layer.height);
        }

        guideVEl.classList.toggle('hidden', !snappedV);
        guideHEl.classList.toggle('hidden', !snappedH);

        const node = stageNodes.get(layer.id);
        if (node) {
            applyStageNodeGeometry(node.boxEl, node.tagEl, layer);
        }
        setDirty(true);
        renderInspector();
    }

    function onPointerEnd() {
        if (!activeInteraction) return;
        activeInteraction = null;
        hideGuides();
        stageDragShieldEl.classList.add('hidden');
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
        renderLayerList();
    }

    // =========================================================================
    // Data Loading & Saving
    // =========================================================================
    function fetchSceneLayout(sceneId) {
        return Dambo.config.getEntryForScene(sceneId, 'layout').then(function (entry) {
            // Strictly business-Scene owned: ignore Scene 0 (`general_scene`) fallback
            if (!entry || entry.source !== 'scene_override' || !entry.value) {
                return null;
            }
            return normalizeLayout(entry.value);
        });
    }

    function updateUrlSceneParam(sceneId) {
        try {
            const url = new URL(window.location.href);
            const matched = findBusinessSceneByRef(sceneId);
            const key = sceneUrlKey(matched) || (sceneId > 0 ? String(sceneId) : '');
            if (key) {
                url.searchParams.set('scene', key);
            } else {
                url.searchParams.delete('scene');
            }
            window.history.replaceState(null, '', url.pathname + url.search + url.hash);
        } catch (_) {}
    }

    function loadEditingScene(sceneId) {
        editingSceneId = Number(sceneId || 0);
        selectedLayerId = null;
        updateUrlSceneParam(editingSceneId);
        renderSceneSelectors();
        if (editingSceneId <= 0) {
            layout = { resolution: { width: 1920, height: 1080 }, layers: [] };
            setDirty(false);
            renderAll();
            return Promise.resolve();
        }
        return fetchSceneLayout(editingSceneId).then(
            function (loaded) {
                layout = loaded || {
                    resolution: { width: 1920, height: 1080 },
                    layers: [],
                };
                if (layout.layers.length > 0) {
                    selectedLayerId = getSortedLayersDesc()[0].id;
                }
                setDirty(false);
                renderAll();
            },
            function (err) {
                console.error('[canvas/m] failed to load layout:', err);
                showToast(String((err && err.message) || err), 'danger');
            }
        );
    }

    function buildPayloadForSave() {
        return {
            resolution: {
                width: Math.round(clampNum(layout.resolution.width, 320, 7680, 1920)),
                height: Math.round(clampNum(layout.resolution.height, 320, 7680, 1080)),
            },
            layers: layout.layers
                .filter(function (l) {
                    return l && !isSelfCanvasId(l.plugin_id);
                })
                .map(function (l) {
                    const serialized = {
                        id: String(l.id),
                        plugin_id: String(l.plugin_id),
                        name: String(l.name || l.plugin_id).slice(0, 64),
                        x: Math.round(clampNum(l.x, -7680, 7680, 0)),
                        y: Math.round(clampNum(l.y, -7680, 7680, 0)),
                        width: Math.round(clampNum(l.width, MIN_LAYER_SIZE, 7680, 480)),
                        height: Math.round(clampNum(l.height, MIN_LAYER_SIZE, 7680, 360)),
                        z_index: Math.round(clampNum(l.z_index, 0, 9999, 1)),
                        scale: roundTo(clampNum(l.scale, 0.1, 4, 1), 3),
                        opacity: roundTo(clampNum(l.opacity, 0, 1, 1), 3),
                        visible: Boolean(l.visible),
                        use_default_params: Boolean(l.use_default_params),
                        locked: Boolean(l.locked),
                    };
                    const normalizedFilters = normalizeLayerFilters(l.filters);
                    if (hasNonDefaultFilters(normalizedFilters)) {
                        serialized.filters = normalizedFilters;
                    }
                    return serialized;
                }),
        };
    }

    function saveLayout() {
        if (saving || editingSceneId <= 0) return;
        saving = true;
        btnSaveSyncEl.disabled = true;
        setText('ui-save-btn-text', t('btn_saving'));

        const payload = buildPayloadForSave();
        Dambo.config
            .setForScene(editingSceneId, 'layout', payload)
            .then(
                function () {
                    setDirty(false);
                    showToast(t('toast_saved', { id: editingSceneId }), 'ok');
                },
                function (err) {
                    if (err && (err.status === 401 || err.status === 403)) {
                        openAuthModal(function () {
                            saveLayout();
                        });
                        return;
                    }
                    showToast(
                        t('toast_save_failed', { error: (err && err.message) || String(err) }),
                        'danger'
                    );
                }
            )
            .finally(function () {
                saving = false;
                btnSaveSyncEl.disabled = businessScenes.length === 0;
                setText('ui-save-btn-text', t('btn_save'));
            });
    }

    function reloadBusinessScenes(preferredSceneId) {
        return Dambo.scene.list().then(function (sceneResp) {
            const allScenes = Array.isArray(sceneResp && sceneResp.scenes) ? sceneResp.scenes : [];
            businessScenes = allScenes.filter(function (s) {
                return s && Number(s.id) > 0;
            });
            let nextId = 0;
            if (
                preferredSceneId > 0 &&
                businessScenes.some(function (s) {
                    return Number(s.id) === Number(preferredSceneId);
                })
            ) {
                nextId = Number(preferredSceneId);
            } else if (businessScenes.length > 0) {
                nextId = Number(businessScenes[0].id);
            }
            return loadEditingScene(nextId);
        });
    }

    function validateSceneSlugInput(rawSlug, excludeSceneId) {
        const slug = String(rawSlug || '').trim().toLowerCase();
        if (!slug) return { ok: true, slug: '' };
        if (!/^[a-z][a-z0-9_-]{0,31}$/.test(slug)) {
            return { ok: false, error: t('err_scene_slug_invalid') };
        }
        if (slug === 'general' || slug === 'new' || slug === 'default' || slug === '0') {
            return { ok: false, error: t('err_scene_slug_reserved') };
        }
        const conflict = businessScenes.some(function (s) {
            return (
                s &&
                Number(s.id) !== Number(excludeSceneId || 0) &&
                typeof s.slug === 'string' &&
                s.slug.trim().toLowerCase() === slug
            );
        });
        if (conflict) {
            return { ok: false, error: t('err_scene_slug_conflict', { slug: slug }) };
        }
        return { ok: true, slug: slug };
    }

    function syncSceneModalText() {
        const isEdit = sceneModalMode === 'edit';
        setText('ui-scene-modal-title', t(isEdit ? 'edit_scene_title' : 'create_scene_title'));
        setText('ui-scene-modal-desc', t(isEdit ? 'edit_scene_desc' : 'create_scene_desc'));
        setText('ui-scene-modal-name-label', t('scene_modal_name_label'));
        setText('ui-scene-modal-slug-label', t('scene_modal_slug_label'));
        setText('ui-scene-modal-slug-hint', t('scene_modal_slug_hint'));
        if (sceneModalNameInputEl) sceneModalNameInputEl.placeholder = t('scene_name_placeholder');
        if (sceneModalSlugInputEl) sceneModalSlugInputEl.placeholder = t('scene_slug_placeholder');
        setText('btn-scene-modal-cancel', t('auth_cancel'));
        setText('btn-scene-modal-submit', t(isEdit ? 'edit_scene_submit' : 'create_scene_submit'));
    }

    function openSceneModal(mode) {
        const isEdit = mode === 'edit';
        if (isEdit) {
            const activeScene = findBusinessSceneByRef(editingSceneId);
            if (!activeScene) return;
            sceneModalMode = 'edit';
            syncSceneModalText();
            if (sceneModalNameInputEl) sceneModalNameInputEl.value = String(activeScene.name || '');
            if (sceneModalSlugInputEl) {
                sceneModalSlugInputEl.value = activeScene.slug ? String(activeScene.slug) : '';
            }
        } else {
            if (dirty && !window.confirm(t('toast_unsaved_confirm'))) return;
            sceneModalMode = 'create';
            syncSceneModalText();
            if (sceneModalNameInputEl) sceneModalNameInputEl.value = '';
            if (sceneModalSlugInputEl) sceneModalSlugInputEl.value = '';
        }
        if (sceneModalErrorEl) {
            sceneModalErrorEl.textContent = '';
            sceneModalErrorEl.classList.add('hidden');
        }
        if (sceneModalEl) {
            sceneModalEl.classList.remove('hidden');
        }
        if (sceneModalNameInputEl) {
            sceneModalNameInputEl.focus();
            if (isEdit) sceneModalNameInputEl.select();
        }
    }

    function openCreateSceneModal() {
        openSceneModal('create');
    }

    function openEditSceneModal() {
        openSceneModal('edit');
    }

    function closeSceneModal() {
        if (sceneModalEl) {
            sceneModalEl.classList.add('hidden');
        }
    }

    function showSceneModalError(msg) {
        if (sceneModalErrorEl) {
            sceneModalErrorEl.textContent = String(msg || '');
            sceneModalErrorEl.classList.remove('hidden');
        } else {
            showToast(String(msg || ''), 'danger');
        }
    }

    function submitSceneModal(mode, nameVal, slugVal) {
        const isEdit = mode === 'edit';
        const cleanName = String(nameVal || '').trim();
        if (!cleanName) {
            showSceneModalError(t('err_scene_name_empty'));
            if (sceneModalNameInputEl) sceneModalNameInputEl.focus();
            return;
        }
        const excludeId = isEdit ? editingSceneId : 0;
        const slugCheck = validateSceneSlugInput(slugVal, excludeId);
        if (!slugCheck.ok) {
            showSceneModalError(slugCheck.error);
            if (sceneModalSlugInputEl) sceneModalSlugInputEl.focus();
            return;
        }
        if (sceneModalErrorEl) {
            sceneModalErrorEl.textContent = '';
            sceneModalErrorEl.classList.add('hidden');
        }
        if (btnSceneModalSubmitEl) btnSceneModalSubmitEl.disabled = true;

        if (isEdit) {
            const activeScene = findBusinessSceneByRef(editingSceneId);
            if (!activeScene) {
                if (btnSceneModalSubmitEl) btnSceneModalSubmitEl.disabled = false;
                closeSceneModal();
                return;
            }
            Dambo.scene
                .update(editingSceneId, {
                    name: cleanName,
                    description: activeScene.description || '',
                    slug: slugCheck.slug,
                })
                .then(
                    function (res) {
                        closeSceneModal();
                        const updated = res && res.scene ? res.scene : null;
                        if (updated) {
                            const idx = businessScenes.findIndex(function (s) {
                                return Number(s.id) === Number(updated.id);
                            });
                            if (idx !== -1) {
                                businessScenes[idx] = Object.assign({}, businessScenes[idx], updated, {
                                    url_key: updated.slug || String(updated.id),
                                });
                            }
                        }
                        updateUrlSceneParam(editingSceneId);
                        renderSceneSelectors();
                        updateStageHeaderPills();
                        renderLayerList();
                        renderStageLayers();
                        renderInspector();
                        showToast(
                            t('toast_scene_meta_saved', {
                                name: updated ? formatSceneLabelWithKey(updated) : cleanName,
                            }),
                            'ok'
                        );
                    },
                    function (err) {
                        if (err && (err.status === 401 || err.status === 403)) {
                            closeSceneModal();
                            openAuthModal(function () {
                                submitSceneModal('edit', cleanName, slugCheck.slug);
                            });
                            return;
                        }
                        showSceneModalError((err && err.message) || err);
                    }
                )
                .finally(function () {
                    if (btnSceneModalSubmitEl) btnSceneModalSubmitEl.disabled = false;
                });
            return;
        }

        const payload = { name: cleanName };
        if (slugCheck.slug) {
            payload.slug = slugCheck.slug;
        }
        Dambo.scene
            .create(payload)
            .then(
                function (res) {
                    closeSceneModal();
                    const created = res && res.scene ? res.scene : null;
                    const createdId = created ? Number(created.id || 0) : 0;
                    showToast(
                        t('toast_scene_created', {
                            name: created ? formatSceneLabelWithKey(created) : cleanName,
                        }),
                        'ok'
                    );
                    return reloadBusinessScenes(createdId);
                },
                function (err) {
                    if (err && (err.status === 401 || err.status === 403)) {
                        closeSceneModal();
                        openAuthModal(function () {
                            submitSceneModal('create', cleanName, slugCheck.slug);
                        });
                        return;
                    }
                    showSceneModalError((err && err.message) || err);
                }
            )
            .finally(function () {
                if (btnSceneModalSubmitEl) btnSceneModalSubmitEl.disabled = false;
            });
    }

    function deleteCurrentScene() {
        if (editingSceneId <= 0) return;
        const activeScene = findBusinessSceneByRef(editingSceneId);
        if (!activeScene) return;
        const label = formatSceneLabelWithKey(activeScene);
        if (!window.confirm(t('confirm_delete_scene', { name: label }))) return;
        if (btnSceneDeleteEl) btnSceneDeleteEl.disabled = true;
        Dambo.scene
            .remove(editingSceneId)
            .then(
                function () {
                    setDirty(false);
                    showToast(t('toast_scene_deleted', { name: label }), 'ok');
                    return reloadBusinessScenes(0);
                },
                function (err) {
                    if (err && (err.status === 401 || err.status === 403)) {
                        openAuthModal(deleteCurrentScene);
                        return;
                    }
                    showToast(String((err && err.message) || err), 'danger');
                }
            )
            .finally(function () {
                if (btnSceneDeleteEl) btnSceneDeleteEl.disabled = businessScenes.length === 0;
            });
    }

    function openAuthModal(onUnlocked) {
        pendingAuthRetry = onUnlocked || null;
        authErrorEl.textContent = '';
        authErrorEl.classList.add('hidden');
        authTokenInputEl.value = '';
        authModalEl.classList.remove('hidden');
        authTokenInputEl.focus();
    }

    function closeAuthModal() {
        pendingAuthRetry = null;
        authModalEl.classList.add('hidden');
    }

    // =========================================================================
    // Event Bindings
    // =========================================================================
    function bindEvents() {
        localeSelectEl.addEventListener('change', function () {
            applyLocale(localeSelectEl.value, true);
        });

        sceneSelectEl.addEventListener('change', function () {
            const nextId = Number(sceneSelectEl.value || 0);
            if (nextId === editingSceneId) return;
            if (dirty && !window.confirm(t('toast_unsaved_confirm'))) {
                sceneSelectEl.value = String(editingSceneId);
                return;
            }
            loadEditingScene(nextId);
        });

        if (btnSceneCreateEl) {
            btnSceneCreateEl.addEventListener('click', openCreateSceneModal);
        }
        if (btnSceneEditEl) {
            btnSceneEditEl.addEventListener('click', openEditSceneModal);
        }
        if (btnSceneDeleteEl) {
            btnSceneDeleteEl.addEventListener('click', deleteCurrentScene);
        }
        if (btnInspOpenPluginConfigEl) {
            btnInspOpenPluginConfigEl.addEventListener('click', function () {
                const layer = getSelectedLayer();
                if (layer) openLayerPluginConfig(layer);
            });
        }

        btnSaveSyncEl.addEventListener('click', saveLayout);

        [btnResLandscapeEl, btnResPortraitEl].forEach(function (btn) {
            btn.addEventListener('click', function () {
                const preset = RESOLUTIONS[btn.dataset.res];
                if (!preset) return;
                layout.resolution = { width: preset.width, height: preset.height };
                if (inputResWEl) inputResWEl.value = String(preset.width);
                if (inputResHEl) inputResHEl.value = String(preset.height);
                setDirty(true);
                updateResolutionControls();
            });
        });

        [
            { el: inputResWEl, axis: 'width' },
            { el: inputResHEl, axis: 'height' },
        ].forEach(function (pair) {
            if (!pair.el) return;
            pair.el.addEventListener('input', function () {
                const parsed = Math.round(Number(pair.el.value));
                if (!Number.isFinite(parsed) || parsed < MIN_CANVAS_RES || parsed > MAX_CANVAS_RES) {
                    return;
                }
                if (layout.resolution[pair.axis] !== parsed) {
                    layout.resolution[pair.axis] = parsed;
                    setDirty(true);
                    updateResolutionControls();
                }
            });
            pair.el.addEventListener('change', function () {
                const clamped = Math.round(
                    clampNum(pair.el.value, MIN_CANVAS_RES, MAX_CANVAS_RES, layout.resolution[pair.axis])
                );
                pair.el.value = String(clamped);
                if (layout.resolution[pair.axis] !== clamped) {
                    layout.resolution[pair.axis] = clamped;
                    setDirty(true);
                }
                updateResolutionControls();
            });
        });

        chkGridSnapEl.addEventListener('change', function () {
            gridSnap = Boolean(chkGridSnapEl.checked);
        });

        [btnBgCheckerEl, btnBgDarkEl, btnBgLightEl].forEach(function (btn) {
            btn.addEventListener('click', function () {
                previewBg = btn.dataset.bg || 'checker';
                [btnBgCheckerEl, btnBgDarkEl, btnBgLightEl].forEach(function (b) {
                    b.classList.toggle('active', b === btn);
                });
                stageFrameEl.classList.remove('bg-checker', 'bg-dark', 'bg-light');
                stageFrameEl.classList.add('bg-' + previewBg);
            });
        });

        btnCopyLockedUrlEl.addEventListener('click', function () {
            if (editingSceneId <= 0) return;
            const url = buildCanvasOriginUrl(editingSceneId);
            copyTextToClipboard(url).then(
                function () {
                    showToast(t('toast_copied_locked', { url: url }), 'ok');
                },
                function () {
                    showToast(t('toast_copy_failed'), 'danger');
                }
            );
        });

        btnCopyFollowUrlEl.addEventListener('click', function () {
            const url = buildCanvasOriginUrl(0);
            copyTextToClipboard(url).then(
                function () {
                    showToast(t('toast_copied_follow', { url: url }), 'ok');
                },
                function () {
                    showToast(t('toast_copy_failed'), 'danger');
                }
            );
        });

        stageFrameEl.addEventListener('pointerdown', function (ev) {
            if (ev.target === stageFrameEl || ev.target === stageLayersHostEl) {
                selectLayer(null);
            }
        });

        // Inspector field bindings
        inspNameEl.addEventListener('input', function () {
            const layer = getSelectedLayer();
            if (!layer) return;
            layer.name = inspNameEl.value.slice(0, 64);
            markMutated();
        });

        inspUseDefaultEl.addEventListener('change', function () {
            const layer = getSelectedLayer();
            if (!layer) return;
            layer.use_default_params = Boolean(inspUseDefaultEl.checked);
            markMutated();
        });

        function bindNumberInput(el, prop, min, max, decimals) {
            el.addEventListener('input', function () {
                const layer = getSelectedLayer();
                if (!layer) return;
                const parsed = Number(el.value);
                if (!Number.isFinite(parsed)) return;
                const clamped = clampNum(parsed, min, max, layer[prop]);
                layer[prop] = decimals > 0 ? roundTo(clamped, decimals) : Math.round(clamped);
                markMutated();
            });
        }

        bindNumberInput(inspXEl, 'x', -7680, 7680, 0);
        bindNumberInput(inspYEl, 'y', -7680, 7680, 0);
        bindNumberInput(inspWEl, 'width', MIN_LAYER_SIZE, 7680, 0);
        bindNumberInput(inspHEl, 'height', MIN_LAYER_SIZE, 7680, 0);
        bindNumberInput(inspScaleEl, 'scale', 0.1, 4, 3);
        bindNumberInput(inspZEl, 'z_index', 0, 9999, 0);
        bindNumberInput(inspOpacityEl, 'opacity', 0, 1, 3);

        inspOpacityRangeEl.addEventListener('input', function () {
            const layer = getSelectedLayer();
            if (!layer) return;
            layer.opacity = roundTo(clampNum(inspOpacityRangeEl.value, 0, 1, 1), 2);
            markMutated();
        });

        inspVisibleEl.addEventListener('change', function () {
            const layer = getSelectedLayer();
            if (!layer) return;
            layer.visible = Boolean(inspVisibleEl.checked);
            markMutated();
        });

        inspLockedEl.addEventListener('change', function () {
            const layer = getSelectedLayer();
            if (!layer) return;
            layer.locked = Boolean(inspLockedEl.checked);
            markMutated();
        });

        // Collapsible Layer Filter Drawer bindings (collapsed by default)
        setFilterDrawerOpen(false);
        if (btnToggleFilterDrawerEl) {
            btnToggleFilterDrawerEl.addEventListener('click', function () {
                setFilterDrawerOpen(!filterDrawerOpen);
            });
        }
        if (inspFilterEnabledEl) {
            inspFilterEnabledEl.addEventListener('change', function () {
                const layer = getSelectedLayer();
                if (!layer) return;
                layer.filters = normalizeLayerFilters(layer.filters);
                layer.filters.enabled = Boolean(inspFilterEnabledEl.checked);
                markMutated();
            });
        }
        if (btnInspFilterResetEl) {
            btnInspFilterResetEl.addEventListener('click', function () {
                const layer = getSelectedLayer();
                if (!layer) return;
                layer.filters = normalizeLayerFilters(null);
                markMutated();
            });
        }
        document.querySelectorAll('.filter-preset-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const layer = getSelectedLayer();
                if (!layer) return;
                const preset = FILTER_PRESETS[btn.dataset.preset];
                if (!preset) return;
                layer.filters = normalizeLayerFilters(preset);
                markMutated();
            });
        });
        if (inspFilterBlendEl) {
            inspFilterBlendEl.addEventListener('change', function () {
                const layer = getSelectedLayer();
                if (!layer) return;
                layer.filters = normalizeLayerFilters(layer.filters);
                const nextBlend = String(inspFilterBlendEl.value || 'normal');
                layer.filters.blend_mode = ALLOWED_BLEND_MODES.has(nextBlend) ? nextBlend : 'normal';
                if (layer.filters.blend_mode !== 'normal') {
                    layer.filters.enabled = true;
                }
                markMutated();
            });
        }

        function bindFilterRangeInput(el, prop, min, max, decimals) {
            if (!el) return;
            el.addEventListener('input', function () {
                const layer = getSelectedLayer();
                if (!layer) return;
                const parsed = Number(el.value);
                if (!Number.isFinite(parsed)) return;
                layer.filters = normalizeLayerFilters(layer.filters);
                const clamped = clampNum(parsed, min, max, FILTER_DEFAULTS[prop]);
                layer.filters[prop] = decimals > 0 ? roundTo(clamped, decimals) : Math.round(clamped);
                layer.filters.enabled = true;
                markMutated();
            });
        }

        bindFilterRangeInput(inspFltBrightnessEl, 'brightness', 0, 200, 0);
        bindFilterRangeInput(inspFltContrastEl, 'contrast', 0, 200, 0);
        bindFilterRangeInput(inspFltSaturateEl, 'saturate', 0, 200, 0);
        bindFilterRangeInput(inspFltHueEl, 'hue_rotate', -180, 180, 0);
        bindFilterRangeInput(inspFltBlurEl, 'blur', 0, 40, 1);
        bindFilterRangeInput(inspFltGrayscaleEl, 'grayscale', 0, 100, 0);
        bindFilterRangeInput(inspFltSepiaEl, 'sepia', 0, 100, 0);
        bindFilterRangeInput(inspFltInvertEl, 'invert', 0, 100, 0);
        bindFilterRangeInput(inspFltShadowBlurEl, 'drop_shadow_blur', 0, 60, 0);
        bindFilterRangeInput(inspFltShadowXEl, 'drop_shadow_x', -40, 40, 0);
        bindFilterRangeInput(inspFltShadowYEl, 'drop_shadow_y', -40, 40, 0);

        if (inspFltShadowColorEl) {
            inspFltShadowColorEl.addEventListener('input', function () {
                const layer = getSelectedLayer();
                if (!layer) return;
                layer.filters = normalizeLayerFilters(layer.filters);
                layer.filters.drop_shadow_color = normalizeFilterColor(
                    inspFltShadowColorEl.value,
                    '#000000'
                );
                if (layer.filters.drop_shadow_blur > 0) {
                    layer.filters.enabled = true;
                }
                markMutated();
            });
        }

        document.querySelectorAll('.align-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                alignSelectedLayer(btn.dataset.align);
            });
        });

        $('btn-layer-duplicate').addEventListener('click', duplicateSelectedLayer);
        $('btn-layer-front').addEventListener('click', function () {
            const layer = getSelectedLayer();
            if (!layer) return;
            layer.z_index = maxZIndex() + 1;
            markMutated();
        });
        $('btn-layer-back').addEventListener('click', function () {
            const layer = getSelectedLayer();
            if (!layer) return;
            layer.z_index = Math.max(0, minZIndex() - 1);
            markMutated();
        });
        $('btn-layer-delete').addEventListener('click', function () {
            if (selectedLayerId) deleteLayer(selectedLayerId);
        });

        // Keyboard shortcuts: Arrow nudging (1px / Shift+10px) + Ctrl/Cmd+S save
        window.addEventListener('keydown', function (ev) {
            if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
                ev.preventDefault();
                saveLayout();
                return;
            }
            const tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : '';
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

            const layer = getSelectedLayer();
            if (!layer || layer.locked) return;
            const step = ev.shiftKey ? 10 : 1;
            if (ev.key === 'ArrowLeft') {
                ev.preventDefault();
                layer.x = clampNum(layer.x - step, -7680, 7680, layer.x);
                markMutated();
            } else if (ev.key === 'ArrowRight') {
                ev.preventDefault();
                layer.x = clampNum(layer.x + step, -7680, 7680, layer.x);
                markMutated();
            } else if (ev.key === 'ArrowUp') {
                ev.preventDefault();
                layer.y = clampNum(layer.y - step, -7680, 7680, layer.y);
                markMutated();
            } else if (ev.key === 'ArrowDown') {
                ev.preventDefault();
                layer.y = clampNum(layer.y + step, -7680, 7680, layer.y);
                markMutated();
            }
        });

        // Minimal dual-mode Live Scene modal (Create / Edit)
        if (btnSceneModalCancelEl) {
            btnSceneModalCancelEl.addEventListener('click', closeSceneModal);
        }
        if (sceneModalEl) {
            sceneModalEl.addEventListener('click', function (ev) {
                if (ev.target === sceneModalEl) {
                    closeSceneModal();
                }
            });
        }
        if (sceneModalFormEl) {
            sceneModalFormEl.addEventListener('submit', function (ev) {
                ev.preventDefault();
                submitSceneModal(
                    sceneModalMode,
                    sceneModalNameInputEl ? sceneModalNameInputEl.value : '',
                    sceneModalSlugInputEl ? sceneModalSlugInputEl.value : ''
                );
            });
        }
        window.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape' && sceneModalEl && !sceneModalEl.classList.contains('hidden')) {
                closeSceneModal();
            }
        });

        $('btn-auth-cancel').addEventListener('click', closeAuthModal);
        authFormEl.addEventListener('submit', function (ev) {
            ev.preventDefault();
            const tok = authTokenInputEl.value.trim();
            if (!tok) return;
            Dambo.plugin.unlockManage(tok).then(
                function () {
                    const retry = pendingAuthRetry;
                    closeAuthModal();
                    if (typeof retry === 'function') retry();
                },
                function (err) {
                    authErrorEl.textContent = t('auth_failed', {
                        error: (err && err.message) || String(err),
                    });
                    authErrorEl.classList.remove('hidden');
                }
            );
        });

        window.addEventListener('resize', updateStageViewportScale);
        if (typeof ResizeObserver === 'function' && stageViewportEl) {
            const ro = new ResizeObserver(updateStageViewportScale);
            ro.observe(stageViewportEl);
        }
    }

    // =========================================================================
    // Bootstrap
    // =========================================================================
    function init() {
        bindEvents();
        applyLocale(locale, false);

        Promise.all([Dambo.plugins.list(), Dambo.scene.list()]).then(
            function (results) {
                const plugins = Array.isArray(results[0]) ? results[0] : [];
                // Anti-nesting rule: strictly exclude `canvas` from the selectable plugin library
                availablePlugins = plugins.filter(function (p) {
                    return (
                        p &&
                        !isSelfCanvasId(p.plugin_id) &&
                        !isSelfCanvasId(p.plugin_name)
                    );
                });

                const sceneResp = results[1] || {};
                const allScenes = Array.isArray(sceneResp.scenes) ? sceneResp.scenes : [];
                // Canvas only belongs to business Scenes (id > 0); filter out Scene 0 (Default)
                businessScenes = allScenes.filter(function (s) {
                    return s && Number(s.id) > 0;
                });

                const urlSceneRef =
                    (Dambo.scene && typeof Dambo.scene.key === 'string' && Dambo.scene.key) ||
                    (Dambo.scene && Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
                const urlMatched = findBusinessSceneByRef(urlSceneRef);
                const activeSceneId = Number(sceneResp.active_scene || 0);
                let initialSceneId = 0;

                if (urlMatched) {
                    initialSceneId = Number(urlMatched.id);
                } else if (
                    activeSceneId > 0 &&
                    businessScenes.some(function (s) {
                        return Number(s.id) === activeSceneId;
                    })
                ) {
                    initialSceneId = activeSceneId;
                } else if (businessScenes.length > 0) {
                    initialSceneId = Number(businessScenes[0].id);
                }

                renderPluginLibrary();
                return loadEditingScene(initialSceneId).then(function () {
                    try {
                        const params = new URLSearchParams(window.location.search || '');
                        if (params.get('action') === 'new') {
                            params.delete('action');
                            const qs = params.toString();
                            const cleanUrl = window.location.pathname + (qs ? '?' + qs : '');
                            if (window.history && typeof window.history.replaceState === 'function') {
                                window.history.replaceState(null, '', cleanUrl);
                            }
                            openCreateSceneModal();
                        }
                    } catch (_) {}
                });
            },
            function (err) {
                console.error('[canvas/m] bootstrap failed:', err);
                showToast(String((err && err.message) || err), 'danger');
            }
        );
    }

    init();
})();
