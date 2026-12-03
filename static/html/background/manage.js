(function () {
    'use strict';

    const LOCALE_STORAGE_KEY = 'dambo_admin_locale';
    const MAX_ITEMS = 32;

    const I18N = {
        'zh-CN': {
            page_title: '背景与边框 · 素材与画面编排台',
            brand_title: '背景与边框',
            scene_label: '目标场景',
            btn_copy_url: '复制本场景链接',
            btn_reset: '恢复默认',
            btn_save: '保存并同步',
            btn_saving: '保存中…',
            assets_title: '素材库',
            drop_title: '点击或拖拽图片到此上传',
            drop_uploading: '正在上传 ({done}/{total})…',
            drop_hint: '支持 PNG / JPG / WebP / GIF / APNG',
            filter_all: '全部',
            filter_upload: '已上传',
            filter_preset: '预设',
            filter_idle: '闲置',
            quota_unlimited: '已用 {used} · {count} 个上传素材（不限容量）',
            quota_limited: '已用 {used} / {max} · {count} 个素材',
            badge_preset: '内置预设',
            badge_used_here: '当前使用',
            badge_used_other: '其他场景使用',
            badge_idle: '闲置',
            btn_add_to_stage: '+ 添加',
            btn_delete_asset: '删除',
            assets_empty: '当前筛选下暂无素材，可点击上方上传图片',
            mode_label: '展示模式',
            mode_stack: '多图同时叠加',
            mode_slideshow: '多图轮播',
            pbg_checker: '棋盘格',
            pbg_dark: '深色',
            pbg_light: '浅色',
            slide_interval: '切换间隔 (秒)',
            slide_transition: '淡入淡出 (ms)',
            btn_slide_pause: '暂停预览',
            btn_slide_play: '继续轮播',
            btn_slide_next: '下一张',
            preview_empty: '从左侧素材库点击图片添加到画面（当前为透明空画面）',
            global_style_title: '整体视觉调节',
            lbl_bgcolor: '背景底色',
            lbl_transparent: '透明',
            lbl_brightness: '整体亮度',
            lbl_global_opacity: '整体不透明度',
            lbl_radius: '圆角 (px)',
            layers_title: '当前画面图层',
            layers_hint: '拖拽或点箭头调整叠加顺序（上方图层在前）',
            layers_empty: '当前场景暂无图片图层',
            inspector_title: '单图属性调节',
            insp_empty_title: '未选中图层',
            insp_empty_desc: '在上方图层列表点选任意图片，即可独立调节适配模式、位置偏移、缩放、不透明度与模糊度。',
            insp_name: '图层名称',
            insp_fit: '适配模式',
            fit_cover: '铺满裁剪',
            fit_contain: '完整居中',
            fit_fill: '拉伸填充',
            insp_offset_x: '水平偏移 X (%)',
            insp_offset_y: '垂直偏移 Y (%)',
            insp_scale: '缩放比例',
            insp_opacity: '不透明度',
            insp_blur: '模糊度 (px)',
            btn_reset_transform: '重置变换',
            btn_duplicate: '复制图层',
            btn_remove: '移除',
            auth_title: '管理员解锁',
            auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以继续操作。',
            auth_placeholder: '输入管理员令牌…',
            auth_cancel: '取消',
            auth_submit: '解锁并重试',
            auth_failed: '令牌验证失败：{error}',
            scene_unselected: '暂无可用场景',
            scene_preset_chat: '杂谈',
            scene_preset_game: '游戏',
            scene_preset_singing: '歌回',
            scene_preset_watch: '一起看',
            toast_saved: '已保存并同步到「{scene}」',
            toast_save_failed: '保存失败：{error}',
            toast_reset_ok: '已恢复「{scene}」的默认配置',
            toast_copied_url: '已复制展示链接：{url}',
            toast_copy_failed: '复制失败，请检查剪贴板权限',
            toast_uploaded: '已上传 {count} 个素材',
            toast_upload_failed: '上传「{name}」失败：{error}',
            toast_deleted_asset: '已删除素材：{name}',
            toast_delete_failed: '删除素材失败：{error}',
            toast_max_items: '最多支持 {max} 个图片图层',
            toast_added_layer: '已添加图层：{name}',
            confirm_unsaved_switch: '当前场景有未保存的修改，切换场景将丢弃更改，确定继续吗？',
            confirm_reset_scene: '确定恢复当前场景为默认透明配置吗？',
            confirm_delete_idle: '确定永久删除闲置素材「{name}」吗？',
            confirm_delete_used: '素材「{name}」正被以下场景使用：{scenes}。删除后这些图层将无法显示，确定仍要删除吗？',
        },
        'en': {
            page_title: 'Background & Frame · Asset & Layout Composer',
            brand_title: 'Background & Frame',
            scene_label: 'Scene',
            btn_copy_url: 'Copy Scene URL',
            btn_reset: 'Reset',
            btn_save: 'Save & Sync',
            btn_saving: 'Saving…',
            assets_title: 'Asset Library',
            drop_title: 'Click or drag images here to upload',
            drop_uploading: 'Uploading ({done}/{total})…',
            drop_hint: 'PNG / JPG / WebP / GIF / APNG',
            filter_all: 'All',
            filter_upload: 'Uploaded',
            filter_preset: 'Presets',
            filter_idle: 'Unused',
            quota_unlimited: 'Used {used} · {count} uploaded (Unlimited)',
            quota_limited: 'Used {used} / {max} · {count} assets',
            badge_preset: 'Preset',
            badge_used_here: 'In Use',
            badge_used_other: 'Other Scene',
            badge_idle: 'Unused',
            btn_add_to_stage: '+ Add',
            btn_delete_asset: 'Delete',
            assets_empty: 'No matching assets. Upload images above to get started.',
            mode_label: 'Display Mode',
            mode_stack: 'Multi-Layer Stack',
            mode_slideshow: 'Slideshow',
            pbg_checker: 'Checker',
            pbg_dark: 'Dark',
            pbg_light: 'Light',
            slide_interval: 'Interval (sec)',
            slide_transition: 'Fade (ms)',
            btn_slide_pause: 'Pause',
            btn_slide_play: 'Play',
            btn_slide_next: 'Next',
            preview_empty: 'Add images from the left Asset Library (transparent by default)',
            global_style_title: 'Global Visual Controls',
            lbl_bgcolor: 'Backdrop Color',
            lbl_transparent: 'Transparent',
            lbl_brightness: 'Brightness',
            lbl_global_opacity: 'Opacity',
            lbl_radius: 'Radius (px)',
            layers_title: 'Active Layers',
            layers_hint: 'Drag or use arrows to reorder (top renders in front)',
            layers_empty: 'No layers in this scene yet',
            inspector_title: 'Image Inspector',
            insp_empty_title: 'No Layer Selected',
            insp_empty_desc: 'Select any layer above to configure fit mode, offset, scale, opacity, and blur.',
            insp_name: 'Layer Name',
            insp_fit: 'Fit Mode',
            fit_cover: 'Cover',
            fit_contain: 'Contain',
            fit_fill: 'Stretch',
            insp_offset_x: 'Offset X (%)',
            insp_offset_y: 'Offset Y (%)',
            insp_scale: 'Scale',
            insp_opacity: 'Opacity',
            insp_blur: 'Blur (px)',
            btn_reset_transform: 'Reset Transform',
            btn_duplicate: 'Duplicate',
            btn_remove: 'Remove',
            auth_title: 'Admin Unlock',
            auth_desc: 'Strict security mode requires the admin token to modify assets or config.',
            auth_placeholder: 'Enter admin token…',
            auth_cancel: 'Cancel',
            auth_submit: 'Unlock & Retry',
            auth_failed: 'Unlock failed: {error}',
            scene_unselected: 'No Scenes',
            scene_preset_chat: 'Chatting',
            scene_preset_game: 'Gaming',
            scene_preset_singing: 'Singing',
            scene_preset_watch: 'Watch Party',
            toast_saved: 'Saved & synced to "{scene}"',
            toast_save_failed: 'Save failed: {error}',
            toast_reset_ok: 'Reset "{scene}" to default',
            toast_copied_url: 'Copied overlay URL: {url}',
            toast_copy_failed: 'Clipboard copy failed',
            toast_uploaded: 'Uploaded {count} asset(s)',
            toast_upload_failed: 'Upload "{name}" failed: {error}',
            toast_deleted_asset: 'Deleted asset: {name}',
            toast_delete_failed: 'Delete failed: {error}',
            toast_max_items: 'Maximum {max} layers allowed',
            toast_added_layer: 'Added layer: {name}',
            confirm_unsaved_switch: 'You have unsaved changes. Discard and switch scene?',
            confirm_reset_scene: 'Reset this scene to the default transparent layout?',
            confirm_delete_idle: 'Permanently delete unused asset "{name}"?',
            confirm_delete_used: 'Asset "{name}" is referenced by: {scenes}. Delete anyway?',
        },
        'ja': {
            page_title: '背景・フレーム · 素材＆レイアウト編集',
            brand_title: '背景・フレーム',
            scene_label: 'シーン',
            btn_copy_url: 'このシーンのURLをコピー',
            btn_reset: '初期化',
            btn_save: '保存して同期',
            btn_saving: '保存中…',
            assets_title: '素材ライブラリ',
            drop_title: 'クリックまたは画像をドラッグしてアップロード',
            drop_uploading: 'アップロード中 ({done}/{total})…',
            drop_hint: 'PNG / JPG / WebP / GIF / APNG 対応',
            filter_all: 'すべて',
            filter_upload: 'アップロード',
            filter_preset: 'プリセット',
            filter_idle: '未使用',
            quota_unlimited: '使用量 {used} · {count} 件（容量無制限）',
            quota_limited: '使用量 {used} / {max} · {count} 件',
            badge_preset: 'プリセット',
            badge_used_here: '使用中',
            badge_used_other: '他シーン使用',
            badge_idle: '未使用',
            btn_add_to_stage: '+ 追加',
            btn_delete_asset: '削除',
            assets_empty: '該当する素材がありません。上からアップロードしてください。',
            mode_label: '表示モード',
            mode_stack: '複数重ね合わせ',
            mode_slideshow: 'スライドショー',
            pbg_checker: '市松',
            pbg_dark: 'ダーク',
            pbg_light: 'ライト',
            slide_interval: '切替間隔 (秒)',
            slide_transition: 'フェード (ms)',
            btn_slide_pause: '一時停止',
            btn_slide_play: '再生',
            btn_slide_next: '次へ',
            preview_empty: '左の素材ライブラリから画像を追加してください（デフォルトは透過）',
            global_style_title: '全体ビジュアル設定',
            lbl_bgcolor: '背景色',
            lbl_transparent: '透過',
            lbl_brightness: '明るさ',
            lbl_global_opacity: '不透明度',
            lbl_radius: '角丸 (px)',
            layers_title: '配置レイヤー',
            layers_hint: 'ドラッグまたは矢印で重なり順を調整（上が前面）',
            layers_empty: 'レイヤーがまだありません',
            inspector_title: '画像プロパティ',
            insp_empty_title: 'レイヤー未選択',
            insp_empty_desc: '上のレイヤーを選択すると配置方法・位置・拡大率・不透明度・ぼかしを調整できます。',
            insp_name: 'レイヤー名',
            insp_fit: '表示方法',
            fit_cover: '全体カバー',
            fit_contain: '全体表示',
            fit_fill: '引き伸ばし',
            insp_offset_x: '横位置 X (%)',
            insp_offset_y: '縦位置 Y (%)',
            insp_scale: '拡大率',
            insp_opacity: '不透明度',
            insp_blur: 'ぼかし (px)',
            btn_reset_transform: '変形リセット',
            btn_duplicate: '複製',
            btn_remove: '削除',
            auth_title: '管理者ロック解除',
            auth_desc: 'Strict モードでは素材・設定変更に管理トークンが必要です。',
            auth_placeholder: '管理トークンを入力…',
            auth_cancel: 'キャンセル',
            auth_submit: '解除して再試行',
            auth_failed: '認証エラー：{error}',
            scene_unselected: 'シーンなし',
            scene_preset_chat: '雑談',
            scene_preset_game: 'ゲーム',
            scene_preset_singing: '歌枠',
            scene_preset_watch: '同時視聴',
            toast_saved: '「{scene}」に保存・同期しました',
            toast_save_failed: '保存失敗：{error}',
            toast_reset_ok: '「{scene}」を初期設定に戻しました',
            toast_copied_url: 'URLをコピーしました：{url}',
            toast_copy_failed: 'コピーに失敗しました',
            toast_uploaded: '{count} 件の素材をアップロードしました',
            toast_upload_failed: '「{name}」のアップロード失敗：{error}',
            toast_deleted_asset: '素材を削除しました：{name}',
            toast_delete_failed: '削除失敗：{error}',
            toast_max_items: 'レイヤー上限は {max} 件です',
            toast_added_layer: 'レイヤーを追加：{name}',
            confirm_unsaved_switch: '未保存の変更があります。破棄してシーンを切り替えますか？',
            confirm_reset_scene: 'このシーンをデフォルトの透過設定に戻しますか？',
            confirm_delete_idle: '未使用の素材「{name}」を完全に削除しますか？',
            confirm_delete_used: '素材「{name}」は次のシーンで使用中です：{scenes}。削除しますか？',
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
    let scenes = [];
    let editingSceneId = Dambo.scene.id;
    let assets = [];
    let quota = { used_bytes: 0, max_total_bytes: 0, max_file_bytes: 0, count: 0, max_count: 0 };
    let assetFilter = 'all';
    /** @type {Map<string, Set<number>>} asset_url -> set of scene IDs referencing it */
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
    let toastTimer = null;
    let pendingAuthRetry = null;

    /** @type {Map<string, { wrapEl: HTMLDivElement, imgEl: HTMLImageElement, src: string }>} */
    const previewNodes = new Map();

    // =========================================================================
    // DOM References
    // =========================================================================
    const $ = function (id) {
        return document.getElementById(id);
    };

    const sceneSelectEl = $('scene-select');
    const localeSelectEl = $('locale-select');
    const btnCopyUrlEl = $('btn-copy-url');
    const btnResetSceneEl = $('btn-reset-scene');
    const btnSaveSyncEl = $('btn-save-sync');
    const saveDirtyDotEl = $('save-dirty-dot');

    const assetUsageBadgeEl = $('asset-usage-badge');
    const uploadDropzoneEl = $('upload-dropzone');
    const assetFileInputEl = $('asset-file-input');
    const quotaSummaryTextEl = $('quota-summary-text');
    const quotaBarWrapEl = $('quota-bar-wrap');
    const quotaBarFillEl = $('quota-bar-fill');
    const assetGridEl = $('asset-grid');

    const btnModeStackEl = $('btn-mode-stack');
    const btnModeSlideshowEl = $('btn-mode-slideshow');
    const btnAspect16x9El = $('btn-aspect-16x9');
    const btnAspect9x16El = $('btn-aspect-9x16');
    const btnPbgCheckerEl = $('btn-pbg-checker');
    const btnPbgDarkEl = $('btn-pbg-dark');
    const btnPbgLightEl = $('btn-pbg-light');

    const slideshowBarEl = $('slideshow-bar');
    const inputSlideIntervalEl = $('input-slide-interval');
    const inputSlideTransitionEl = $('input-slide-transition');
    const btnSlideToggleEl = $('btn-slide-toggle');
    const btnSlideNextEl = $('btn-slide-next');
    const slideIndicatorEl = $('slide-indicator');

    const previewFrameEl = $('preview-frame');
    const previewStageEl = $('preview-stage');
    const previewEmptyHintEl = $('preview-empty-hint');

    const chkBgTransparentEl = $('chk-bg-transparent');
    const inputBgColorEl = $('input-bg-color');
    const inputBgAlphaEl = $('input-bg-alpha');
    const valBgAlphaEl = $('val-bg-alpha');
    const inputGlobalBrightnessEl = $('input-global-brightness');
    const valGlobalBrightnessEl = $('val-global-brightness');
    const inputGlobalOpacityEl = $('input-global-opacity');
    const valGlobalOpacityEl = $('val-global-opacity');
    const inputGlobalRadiusEl = $('input-global-radius');
    const valGlobalRadiusEl = $('val-global-radius');

    const layerCountBadgeEl = $('layer-count-badge');
    const layerListEl = $('layer-list');
    const inspectorEmptyEl = $('inspector-empty');
    const inspectorFormEl = $('inspector-form');
    const inspNameEl = $('insp-name');
    const btnFitCoverEl = $('btn-fit-cover');
    const btnFitContainEl = $('btn-fit-contain');
    const btnFitFillEl = $('btn-fit-fill');
    const inspOffsetXEl = $('insp-offset-x');
    const inspOffsetXNumEl = $('insp-offset-x-num');
    const inspOffsetYEl = $('insp-offset-y');
    const inspOffsetYNumEl = $('insp-offset-y-num');
    const inspScaleEl = $('insp-scale');
    const inspScaleNumEl = $('insp-scale-num');
    const inspOpacityEl = $('insp-opacity');
    const valInspOpacityEl = $('val-insp-opacity');
    const inspBlurEl = $('insp-blur');
    const valInspBlurEl = $('val-insp-blur');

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

    function clampNum(val, min, max, fallback) {
        const n = Number(val);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    function roundTo(val, decimals) {
        const f = Math.pow(10, decimals || 0);
        return Math.round(val * f) / f;
    }

    function formatBytes(bytes) {
        const n = Number(bytes || 0);
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
        if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + ' MB';
        return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    }

    function generateItemId() {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return 'img-' + crypto.randomUUID().slice(0, 12);
        }
        return 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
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

    function setDirty(next) {
        dirty = Boolean(next);
        if (saveDirtyDotEl) {
            saveDirtyDotEl.classList.toggle('hidden', !dirty);
        }
    }

    function formatSceneName(sc) {
        if (!sc || Number(sc.id) <= 0) return t('scene_unselected');
        const preset = String(sc.preset_key || '').trim().toLowerCase();
        if (preset === 'chat') return t('scene_preset_chat');
        if (preset === 'game') return t('scene_preset_game');
        if (preset === 'singing') return t('scene_preset_singing');
        if (preset === 'watch') return t('scene_preset_watch');
        return sc.name || ('#' + sc.id);
    }

    function sceneUrlKey(sc) {
        if (!sc) return '';
        const key = String(sc.url_key || sc.slug || '').trim();
        if (key) return key;
        const id = Number(sc.id || 0);
        return id > 0 ? String(id) : '';
    }

    function findSceneByRef(ref) {
        if (ref === null || ref === undefined) return null;
        const raw = String(ref).trim();
        if (!raw) return null;
        if (/^\d+$/.test(raw)) {
            const num = Number(raw);
            if (num <= 0) return null;
            return (
                scenes.find(function (s) {
                    return Number(s.id) === num;
                }) || null
            );
        }
        const lower = raw.toLowerCase();
        return (
            scenes.find(function (s) {
                const slug = String(s.slug || '').trim().toLowerCase();
                const uk = String(s.url_key || '').trim().toLowerCase();
                return slug === lower || uk === lower;
            }) || null
        );
    }

    function currentSceneDisplayName() {
        const found = scenes.find(function (s) {
            return Number(s.id) === Number(editingSceneId);
        });
        return formatSceneName(found || { id: editingSceneId });
    }

    function parseRgbaOrHex(raw) {
        const s = String(raw || '').trim();
        if (!s || s.toLowerCase() === 'transparent') {
            return { transparent: true, hex: '#0f172a', alpha: 0 };
        }
        const hexMatch = /^#([0-9a-fA-F]{6})$/.exec(s);
        if (hexMatch) {
            return { transparent: false, hex: '#' + hexMatch[1].toLowerCase(), alpha: 1 };
        }
        const rgbaMatch =
            /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(
                s
            );
        if (rgbaMatch) {
            const r = Math.min(255, Number(rgbaMatch[1]));
            const g = Math.min(255, Number(rgbaMatch[2]));
            const b = Math.min(255, Number(rgbaMatch[3]));
            const a = rgbaMatch[4] !== undefined ? clampNum(rgbaMatch[4], 0, 1, 1) : 1;
            const hex =
                '#' +
                [r, g, b]
                    .map(function (c) {
                        return c.toString(16).padStart(2, '0');
                    })
                    .join('');
            return { transparent: a <= 0.001, hex: hex, alpha: a };
        }
        return { transparent: true, hex: '#0f172a', alpha: 0 };
    }

    function hexAndAlphaToCss(hex, alpha, isTransparent) {
        if (isTransparent || alpha <= 0.001) return 'transparent';
        const clean = /^#([0-9a-fA-F]{6})$/.exec(String(hex || '')) ? hex : '#0f172a';
        const r = parseInt(clean.slice(1, 3), 16);
        const g = parseInt(clean.slice(3, 5), 16);
        const b = parseInt(clean.slice(5, 7), 16);
        if (alpha >= 0.999) {
            return clean.toLowerCase();
        }
        return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + roundTo(alpha, 2) + ')';
    }

    function normalizeConfig(raw) {
        const cfg = raw && typeof raw === 'object' ? raw : {};
        const mode = cfg.mode === 'slideshow' ? 'slideshow' : 'stack';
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
            const fit = it.fit === 'contain' || it.fit === 'fill' ? it.fit : 'cover';
            items.push({
                id: id,
                name: String(it.name || '').trim().slice(0, 128),
                asset_url: safeUrl,
                enabled: it.enabled !== false,
                fit: fit,
                offset_x: roundTo(clampNum(it.offset_x, -100, 100, 0), 2),
                offset_y: roundTo(clampNum(it.offset_y, -100, 100, 0), 2),
                scale: roundTo(clampNum(it.scale, 0.1, 5, 1), 3),
                opacity: roundTo(clampNum(it.opacity, 0, 1, 1), 3),
                blur: roundTo(clampNum(it.blur, 0, 60, 0), 2),
            });
        }

        const rawSlide = cfg.slideshow && typeof cfg.slideshow === 'object' ? cfg.slideshow : {};
        const rawStyle = cfg.style && typeof cfg.style === 'object' ? cfg.style : {};
        const parsedColor = parseRgbaOrHex(rawStyle.bg_color);

        return {
            mode: mode,
            items: items,
            slideshow: {
                interval_sec: roundTo(clampNum(rawSlide.interval_sec, 1, 3600, 8), 1),
                transition_ms: Math.round(clampNum(rawSlide.transition_ms, 0, 5000, 600)),
            },
            style: {
                bg_color: hexAndAlphaToCss(
                    parsedColor.hex,
                    parsedColor.alpha,
                    parsedColor.transparent
                ),
                brightness: roundTo(clampNum(rawStyle.brightness, 0, 2, 1), 3),
                opacity: roundTo(clampNum(rawStyle.opacity, 0, 1, 1), 3),
                border_radius: Math.round(clampNum(rawStyle.border_radius, 0, 200, 0)),
            },
        };
    }

    function getSelectedItem() {
        if (!selectedItemId) return null;
        return (
            state.items.find(function (it) {
                return it.id === selectedItemId;
            }) || null
        );
    }

    function isUrlUsedInCurrentScene(url) {
        return state.items.some(function (it) {
            return it.asset_url === url;
        });
    }

    function getOtherReferencingSceneIds(url) {
        const set = otherSceneUsageMap.get(url);
        if (!set) return [];
        const out = [];
        set.forEach(function (sid) {
            if (Number(sid) !== Number(editingSceneId)) {
                out.push(sid);
            }
        });
        out.sort(function (a, b) {
            return a - b;
        });
        return out;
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
        setText('btn-copy-url', t('btn_copy_url'));
        setText('btn-reset-scene', t('btn_reset'));
        setText('ui-save-btn-text', saving ? t('btn_saving') : t('btn_save'));

        setText('ui-assets-title', t('assets_title'));
        setText('ui-drop-title', t('drop_title'));
        setText('ui-drop-hint', t('drop_hint'));
        setText('tab-filter-all', t('filter_all'));
        setText('tab-filter-upload', t('filter_upload'));
        setText('tab-filter-preset', t('filter_preset'));
        setText('tab-filter-idle', t('filter_idle'));

        setText('ui-mode-label', t('mode_label'));
        setText('btn-mode-stack', t('mode_stack'));
        setText('btn-mode-slideshow', t('mode_slideshow'));
        setText('btn-pbg-checker', t('pbg_checker'));
        setText('btn-pbg-dark', t('pbg_dark'));
        setText('btn-pbg-light', t('pbg_light'));
        setText('ui-slide-interval', t('slide_interval'));
        setText('ui-slide-transition', t('slide_transition'));
        setText(
            'btn-slide-toggle',
            previewSlidePlaying ? t('btn_slide_pause') : t('btn_slide_play')
        );
        setText('btn-slide-next', t('btn_slide_next'));
        setText('preview-empty-hint', t('preview_empty'));

        setText('ui-global-style-title', t('global_style_title'));
        setText('ui-lbl-bgcolor', t('lbl_bgcolor'));
        setText('ui-lbl-transparent', t('lbl_transparent'));
        setText('ui-lbl-brightness', t('lbl_brightness'));
        setText('ui-lbl-global-opacity', t('lbl_global_opacity'));
        setText('ui-lbl-radius', t('lbl_radius'));

        setText('ui-layers-title', t('layers_title'));
        setText('ui-layers-hint', t('layers_hint'));
        setText('ui-inspector-title', t('inspector_title'));
        setText('ui-insp-empty-title', t('insp_empty_title'));
        setText('ui-insp-empty-desc', t('insp_empty_desc'));
        setText('ui-insp-name', t('insp_name'));
        setText('ui-insp-fit', t('insp_fit'));
        setText('btn-fit-cover', t('fit_cover'));
        setText('btn-fit-contain', t('fit_contain'));
        setText('btn-fit-fill', t('fit_fill'));
        setText('ui-insp-offset-x', t('insp_offset_x'));
        setText('ui-insp-offset-y', t('insp_offset_y'));
        setText('ui-insp-scale', t('insp_scale'));
        setText('ui-insp-opacity', t('insp_opacity'));
        setText('ui-insp-blur', t('insp_blur'));
        setText('btn-insp-reset-transform', t('btn_reset_transform'));
        setText('btn-insp-duplicate', t('btn_duplicate'));
        setText('btn-insp-delete', t('btn_remove'));

        setText('ui-auth-title', t('auth_title'));
        setText('ui-auth-desc', t('auth_desc'));
        if (authTokenInputEl) authTokenInputEl.placeholder = t('auth_placeholder');
        setText('btn-auth-cancel', t('auth_cancel'));
        setText('btn-auth-submit', t('auth_submit'));

        renderSceneSelector();
        renderAssetLibrary();
        renderGlobalStyleControls();
        renderLayerList();
        renderInspector();
    }

    // =========================================================================
    // Rendering
    // =========================================================================
    function renderSceneSelector() {
        if (!sceneSelectEl) return;
        sceneSelectEl.replaceChildren();
        const hasScenes = scenes.length > 0;
        sceneSelectEl.disabled = !hasScenes;
        if (btnSaveSyncEl) btnSaveSyncEl.disabled = saving || !hasScenes;
        if (btnResetSceneEl) btnResetSceneEl.disabled = !hasScenes;
        if (btnCopyUrlEl) btnCopyUrlEl.disabled = !hasScenes;
        if (!hasScenes) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = t('scene_unselected');
            sceneSelectEl.appendChild(opt);
            return;
        }
        scenes.forEach(function (sc) {
            const opt = document.createElement('option');
            opt.value = String(sc.id);
            const slug = String(sc.slug || '').trim();
            const suffix = slug ? ' (' + slug + ')' : ' (#' + sc.id + ')';
            opt.textContent = formatSceneName(sc) + suffix;
            if (Number(sc.id) === Number(editingSceneId)) {
                opt.selected = true;
            }
            sceneSelectEl.appendChild(opt);
        });
    }

    function renderQuota() {
        if (assetUsageBadgeEl) {
            assetUsageBadgeEl.textContent = String(assets.length);
        }
        if (quotaSummaryTextEl) {
            if (quota.max_total_bytes > 0) {
                quotaSummaryTextEl.textContent = t('quota_limited', {
                    used: formatBytes(quota.used_bytes),
                    max: formatBytes(quota.max_total_bytes),
                    count: quota.count,
                });
            } else {
                quotaSummaryTextEl.textContent = t('quota_unlimited', {
                    used: formatBytes(quota.used_bytes),
                    count: quota.count,
                });
            }
        }
        if (quotaBarWrapEl && quotaBarFillEl) {
            if (quota.max_total_bytes > 0) {
                quotaBarWrapEl.classList.remove('hidden');
                const pct = Math.min(100, Math.round((quota.used_bytes / quota.max_total_bytes) * 100));
                quotaBarFillEl.style.width = pct + '%';
            } else {
                quotaBarWrapEl.classList.add('hidden');
            }
        }
    }

    function renderAssetLibrary() {
        renderQuota();
        if (!assetGridEl) return;
        assetGridEl.replaceChildren();

        const filtered = assets.filter(function (a) {
            const usedHere = isUrlUsedInCurrentScene(a.url);
            const usedOther = getOtherReferencingSceneIds(a.url).length > 0;
            const isIdle = !usedHere && !usedOther;
            if (assetFilter === 'upload') return a.source === 'upload';
            if (assetFilter === 'preset') return a.source === 'preset';
            if (assetFilter === 'idle') return a.source === 'upload' && isIdle;
            return true;
        });

        if (filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-msg';
            empty.textContent = t('assets_empty');
            assetGridEl.appendChild(empty);
            return;
        }

        filtered.forEach(function (asset) {
            const usedHere = isUrlUsedInCurrentScene(asset.url);
            const otherIds = getOtherReferencingSceneIds(asset.url);
            const card = document.createElement('div');
            card.className = 'asset-card';

            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'asset-thumb-wrap';

            const img = document.createElement('img');
            img.className = 'asset-thumb';
            img.src = asset.url;
            img.alt = asset.name;
            img.loading = 'lazy';
            thumbWrap.appendChild(img);

            const badges = document.createElement('div');
            badges.className = 'asset-badges';

            const fmtPill = document.createElement('span');
            fmtPill.className = 'mini-pill mono';
            fmtPill.textContent = String(asset.format || '').toUpperCase();
            badges.appendChild(fmtPill);

            const statusPill = document.createElement('span');
            if (asset.readonly) {
                statusPill.className = 'mini-pill mini-pill-preset';
                statusPill.textContent = t('badge_preset');
            } else if (usedHere) {
                statusPill.className = 'mini-pill mini-pill-used';
                statusPill.textContent = t('badge_used_here');
            } else if (otherIds.length > 0) {
                statusPill.className = 'mini-pill mini-pill-other';
                statusPill.textContent = t('badge_used_other');
            } else {
                statusPill.className = 'mini-pill mini-pill-idle';
                statusPill.textContent = t('badge_idle');
            }
            badges.appendChild(statusPill);
            thumbWrap.appendChild(badges);
            card.appendChild(thumbWrap);

            const meta = document.createElement('div');
            meta.className = 'asset-meta';

            const nameEl = document.createElement('div');
            nameEl.className = 'asset-name';
            nameEl.textContent = asset.name;
            nameEl.title = asset.name;
            meta.appendChild(nameEl);

            const subEl = document.createElement('div');
            subEl.className = 'asset-sub mono';
            subEl.textContent = asset.width + '×' + asset.height + ' · ' + formatBytes(asset.size);
            meta.appendChild(subEl);

            const actions = document.createElement('div');
            actions.className = 'asset-actions';

            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'asset-btn';
            addBtn.textContent = t('btn_add_to_stage');
            addBtn.addEventListener('click', function () {
                addAssetAsLayer(asset);
            });
            actions.appendChild(addBtn);

            if (!asset.readonly) {
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'asset-btn asset-btn-del';
                delBtn.textContent = t('btn_delete_asset');
                delBtn.addEventListener('click', function () {
                    handleDeleteAsset(asset);
                });
                actions.appendChild(delBtn);
            }

            meta.appendChild(actions);
            card.appendChild(meta);
            assetGridEl.appendChild(card);
        });
    }

    function renderModeControls() {
        const isSlideshow = state.mode === 'slideshow';
        btnModeStackEl.classList.toggle('active', !isSlideshow);
        btnModeSlideshowEl.classList.toggle('active', isSlideshow);
        slideshowBarEl.classList.toggle('hidden', !isSlideshow);
        if (document.activeElement !== inputSlideIntervalEl) {
            inputSlideIntervalEl.value = String(state.slideshow.interval_sec);
        }
        if (document.activeElement !== inputSlideTransitionEl) {
            inputSlideTransitionEl.value = String(state.slideshow.transition_ms);
        }
        btnSlideToggleEl.textContent = previewSlidePlaying
            ? t('btn_slide_pause')
            : t('btn_slide_play');
    }

    function renderGlobalStyleControls() {
        const parsed = parseRgbaOrHex(state.style.bg_color);
        chkBgTransparentEl.checked = parsed.transparent;
        inputBgColorEl.disabled = parsed.transparent;
        inputBgAlphaEl.disabled = parsed.transparent;
        inputBgColorEl.value = parsed.hex;
        inputBgAlphaEl.value = String(parsed.transparent ? 1 : parsed.alpha);
        valBgAlphaEl.textContent = parsed.transparent
            ? t('lbl_transparent')
            : Math.round(parsed.alpha * 100) + '%';

        inputGlobalBrightnessEl.value = String(state.style.brightness);
        valGlobalBrightnessEl.textContent = Math.round(state.style.brightness * 100) + '%';

        inputGlobalOpacityEl.value = String(state.style.opacity);
        valGlobalOpacityEl.textContent = Math.round(state.style.opacity * 100) + '%';

        inputGlobalRadiusEl.value = String(state.style.border_radius);
        valGlobalRadiusEl.textContent = state.style.border_radius + 'px';
    }

    function clearPreviewSlideTimer() {
        if (previewSlideTimer !== null) {
            clearInterval(previewSlideTimer);
            previewSlideTimer = null;
        }
    }

    function applyPreviewLayerStyle(node, item, idx, isSlideshow, isActiveSlide, transitionMs) {
        node.imgEl.style.objectFit = item.fit;
        const hasTransform =
            Math.abs(item.offset_x) > 0.001 ||
            Math.abs(item.offset_y) > 0.001 ||
            Math.abs(item.scale - 1) > 0.001;
        node.imgEl.style.transform = hasTransform
            ? 'translate(' + item.offset_x + '%, ' + item.offset_y + '%) scale(' + item.scale + ')'
            : '';
        node.imgEl.style.filter = item.blur > 0.01 ? 'blur(' + item.blur + 'px)' : '';

        if (isSlideshow) {
            node.wrapEl.style.transition =
                transitionMs > 0 ? 'opacity ' + transitionMs + 'ms ease' : 'none';
            node.wrapEl.style.zIndex = isActiveSlide ? '2' : '1';
            node.wrapEl.style.opacity = isActiveSlide ? String(item.opacity) : '0';
        } else {
            node.wrapEl.style.transition = 'none';
            node.wrapEl.style.zIndex = String(idx + 1);
            node.wrapEl.style.opacity = String(item.opacity);
        }
    }

    function renderPreviewStage() {
        if (!previewStageEl) return;
        previewStageEl.style.backgroundColor = state.style.bg_color;
        previewStageEl.style.opacity = String(state.style.opacity);
        previewStageEl.style.borderRadius =
            state.style.border_radius > 0 ? state.style.border_radius + 'px' : '';
        previewStageEl.style.filter =
            Math.abs(state.style.brightness - 1) > 0.001
                ? 'brightness(' + state.style.brightness + ')'
                : '';

        const enabledItems = state.items.filter(function (it) {
            return it.enabled;
        });
        const isSlideshow = state.mode === 'slideshow';
        const transitionMs = state.slideshow.transition_ms;

        if (previewEmptyHintEl) {
            const isEmpty =
                enabledItems.length === 0 && state.style.bg_color === 'transparent';
            previewEmptyHintEl.classList.toggle('hidden', !isEmpty);
        }

        if (isSlideshow) {
            const exists =
                previewSlideId !== null &&
                enabledItems.some(function (it) {
                    return it.id === previewSlideId;
                });
            if (!exists) {
                previewSlideId = enabledItems.length > 0 ? enabledItems[0].id : null;
            }
            const curIdx = enabledItems.findIndex(function (it) {
                return it.id === previewSlideId;
            });
            if (slideIndicatorEl) {
                slideIndicatorEl.textContent =
                    enabledItems.length > 0 ? curIdx + 1 + ' / ' + enabledItems.length : '0 / 0';
            }
        } else {
            previewSlideId = null;
        }

        const nextIds = new Set();
        for (let i = 0; i < enabledItems.length; i++) {
            const item = enabledItems[i];
            nextIds.add(item.id);
            let node = previewNodes.get(item.id);
            if (!node) {
                const wrapEl = document.createElement('div');
                wrapEl.className = 'preview-layer';
                const imgEl = document.createElement('img');
                imgEl.className = 'preview-img';
                imgEl.alt = '';
                imgEl.src = item.asset_url;
                wrapEl.appendChild(imgEl);
                previewStageEl.appendChild(wrapEl);
                node = { wrapEl: wrapEl, imgEl: imgEl, src: item.asset_url };
                previewNodes.set(item.id, node);
            } else if (node.src !== item.asset_url) {
                node.src = item.asset_url;
                node.imgEl.src = item.asset_url;
            }
            applyPreviewLayerStyle(
                node,
                item,
                i,
                isSlideshow,
                isSlideshow && item.id === previewSlideId,
                transitionMs
            );
        }

        previewNodes.forEach(function (node, id) {
            if (!nextIds.has(id)) {
                if (node.wrapEl && node.wrapEl.parentNode) {
                    node.wrapEl.parentNode.removeChild(node.wrapEl);
                }
                previewNodes.delete(id);
            }
        });

        restartPreviewSlideTimer(enabledItems);
    }

    function advancePreviewSlide() {
        const enabledItems = state.items.filter(function (it) {
            return it.enabled;
        });
        if (enabledItems.length <= 1) return;
        const curIdx = enabledItems.findIndex(function (it) {
            return it.id === previewSlideId;
        });
        const nextIdx = curIdx >= 0 ? (curIdx + 1) % enabledItems.length : 0;
        previewSlideId = enabledItems[nextIdx].id;
        renderPreviewStage();
    }

    function restartPreviewSlideTimer(enabledItems) {
        clearPreviewSlideTimer();
        if (state.mode !== 'slideshow' || !previewSlidePlaying || enabledItems.length <= 1) {
            return;
        }
        const intervalMs = Math.max(1000, Math.round(state.slideshow.interval_sec * 1000));
        previewSlideTimer = setInterval(advancePreviewSlide, intervalMs);
    }

    function renderLayerList() {
        if (layerCountBadgeEl) {
            layerCountBadgeEl.textContent = String(state.items.length);
        }
        if (!layerListEl) return;
        layerListEl.replaceChildren();

        if (state.items.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'empty-msg';
            empty.textContent = t('layers_empty');
            layerListEl.appendChild(empty);
            return;
        }

        // Display top-most layer first (reverse array order: last array item renders on top)
        for (let revIdx = state.items.length - 1; revIdx >= 0; revIdx--) {
            (function (idx) {
                const item = state.items[idx];
                const row = document.createElement('div');
                row.className = 'layer-row';
                if (item.id === selectedItemId) row.classList.add('selected');
                if (!item.enabled) row.classList.add('disabled');
                row.draggable = true;
                row.dataset.itemId = item.id;

                row.addEventListener('click', function () {
                    selectedItemId = item.id;
                    if (state.mode === 'slideshow' && item.enabled) {
                        previewSlideId = item.id;
                        renderPreviewStage();
                    }
                    renderLayerList();
                    renderInspector();
                });

                row.addEventListener('dragstart', function (ev) {
                    draggingLayerId = item.id;
                    if (ev.dataTransfer) {
                        ev.dataTransfer.effectAllowed = 'move';
                        ev.dataTransfer.setData('text/plain', item.id);
                    }
                });

                row.addEventListener('dragover', function (ev) {
                    ev.preventDefault();
                    if (draggingLayerId && draggingLayerId !== item.id) {
                        row.classList.add('drag-over');
                    }
                });

                row.addEventListener('dragleave', function () {
                    row.classList.remove('drag-over');
                });

                row.addEventListener('drop', function (ev) {
                    ev.preventDefault();
                    row.classList.remove('drag-over');
                    if (!draggingLayerId || draggingLayerId === item.id) return;
                    reorderLayers(draggingLayerId, item.id);
                    draggingLayerId = null;
                });

                row.addEventListener('dragend', function () {
                    draggingLayerId = null;
                });

                const thumb = document.createElement('img');
                thumb.className = 'layer-thumb';
                thumb.src = item.asset_url;
                thumb.alt = '';
                row.appendChild(thumb);

                const info = document.createElement('div');
                info.className = 'layer-info';

                const nameEl = document.createElement('div');
                nameEl.className = 'layer-name';
                nameEl.textContent = item.name || ('#' + (idx + 1));
                info.appendChild(nameEl);

                const subEl = document.createElement('div');
                subEl.className = 'layer-sub mono';
                subEl.textContent =
                    '#' +
                    (idx + 1) +
                    ' · ' +
                    t('fit_' + item.fit) +
                    ' · ' +
                    Math.round(item.opacity * 100) +
                    '%';
                info.appendChild(subEl);
                row.appendChild(info);

                const btns = document.createElement('div');
                btns.className = 'layer-btns';

                const upBtn = document.createElement('button');
                upBtn.type = 'button';
                upBtn.className = 'icon-btn';
                upBtn.textContent = '↑';
                upBtn.disabled = idx === state.items.length - 1;
                upBtn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    moveLayer(idx, idx + 1);
                });
                btns.appendChild(upBtn);

                const downBtn = document.createElement('button');
                downBtn.type = 'button';
                downBtn.className = 'icon-btn';
                downBtn.textContent = '↓';
                downBtn.disabled = idx === 0;
                downBtn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    moveLayer(idx, idx - 1);
                });
                btns.appendChild(downBtn);

                const eyeBtn = document.createElement('button');
                eyeBtn.type = 'button';
                eyeBtn.className = 'icon-btn' + (item.enabled ? '' : ' off');
                eyeBtn.textContent = item.enabled ? '●' : '○';
                eyeBtn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    item.enabled = !item.enabled;
                    markMutated();
                });
                btns.appendChild(eyeBtn);

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'icon-btn icon-btn-danger';
                delBtn.textContent = '×';
                delBtn.addEventListener('click', function (ev) {
                    ev.stopPropagation();
                    removeLayer(item.id);
                });
                btns.appendChild(delBtn);

                row.appendChild(btns);
                layerListEl.appendChild(row);
            })(revIdx);
        }
    }

    function renderInspector() {
        const item = getSelectedItem();
        if (!item) {
            inspectorEmptyEl.classList.remove('hidden');
            inspectorFormEl.classList.add('hidden');
            return;
        }
        inspectorEmptyEl.classList.add('hidden');
        inspectorFormEl.classList.remove('hidden');

        if (document.activeElement !== inspNameEl) {
            inspNameEl.value = item.name;
        }
        btnFitCoverEl.classList.toggle('active', item.fit === 'cover');
        btnFitContainEl.classList.toggle('active', item.fit === 'contain');
        btnFitFillEl.classList.toggle('active', item.fit === 'fill');

        inspOffsetXEl.value = String(item.offset_x);
        if (document.activeElement !== inspOffsetXNumEl) {
            inspOffsetXNumEl.value = String(item.offset_x);
        }
        inspOffsetYEl.value = String(item.offset_y);
        if (document.activeElement !== inspOffsetYNumEl) {
            inspOffsetYNumEl.value = String(item.offset_y);
        }
        inspScaleEl.value = String(item.scale);
        if (document.activeElement !== inspScaleNumEl) {
            inspScaleNumEl.value = String(item.scale);
        }
        inspOpacityEl.value = String(item.opacity);
        valInspOpacityEl.textContent = Math.round(item.opacity * 100) + '%';

        inspBlurEl.value = String(item.blur);
        valInspBlurEl.textContent = item.blur + 'px';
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

    // =========================================================================
    // Layer Mutations
    // =========================================================================
    function addAssetAsLayer(asset) {
        if (state.items.length >= MAX_ITEMS) {
            showToast(t('toast_max_items', { max: MAX_ITEMS }), 'warn');
            return;
        }
        const safeUrl = Dambo.assets.url(asset.url);
        if (!safeUrl) return;
        const defaultFit =
            asset.name && /frame|border/i.test(asset.name) ? 'fill' : 'cover';
        const newItem = {
            id: generateItemId(),
            name: String(asset.name || 'Image').slice(0, 128),
            asset_url: safeUrl,
            enabled: true,
            fit: defaultFit,
            offset_x: 0,
            offset_y: 0,
            scale: 1,
            opacity: 1,
            blur: 0,
        };
        state.items.push(newItem);
        selectedItemId = newItem.id;
        if (state.mode === 'slideshow') {
            previewSlideId = newItem.id;
        }
        markMutated();
        showToast(t('toast_added_layer', { name: newItem.name }), 'ok');
    }

    function moveLayer(fromIdx, toIdx) {
        if (
            fromIdx < 0 ||
            toIdx < 0 ||
            fromIdx >= state.items.length ||
            toIdx >= state.items.length
        ) {
            return;
        }
        const moved = state.items.splice(fromIdx, 1)[0];
        state.items.splice(toIdx, 0, moved);
        markMutated();
    }

    function reorderLayers(dragId, targetId) {
        const fromIdx = state.items.findIndex(function (it) {
            return it.id === dragId;
        });
        const toIdx = state.items.findIndex(function (it) {
            return it.id === targetId;
        });
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
        moveLayer(fromIdx, toIdx);
    }

    function removeLayer(id) {
        const idx = state.items.findIndex(function (it) {
            return it.id === id;
        });
        if (idx === -1) return;
        state.items.splice(idx, 1);
        if (selectedItemId === id) {
            selectedItemId =
                state.items.length > 0
                    ? state.items[Math.min(idx, state.items.length - 1)].id
                    : null;
        }
        markMutated();
    }

    function duplicateSelectedLayer() {
        const src = getSelectedItem();
        if (!src) return;
        if (state.items.length >= MAX_ITEMS) {
            showToast(t('toast_max_items', { max: MAX_ITEMS }), 'warn');
            return;
        }
        const copy = Object.assign({}, src, {
            id: generateItemId(),
            name: (src.name + ' (Copy)').slice(0, 128),
        });
        state.items.push(copy);
        selectedItemId = copy.id;
        markMutated();
    }

    // =========================================================================
    // API & Persistence
    // =========================================================================
    function openAuthModal(retryFn) {
        pendingAuthRetry = retryFn || null;
        authErrorEl.textContent = '';
        authErrorEl.classList.add('hidden');
        authTokenInputEl.value = '';
        authModalEl.classList.remove('hidden');
        setTimeout(function () {
            authTokenInputEl.focus();
        }, 30);
    }

    function closeAuthModal() {
        pendingAuthRetry = null;
        authModalEl.classList.add('hidden');
    }

    function refreshOtherScenesUsage() {
        const allIds = scenes
            .map(function (s) {
                return Number(s.id);
            })
            .filter(function (id) {
                return id > 0;
            });
        const tasks = allIds.map(function (sid) {
            return Dambo.config.getForScene(sid, 'items').then(
                function (items) {
                    return { sid: sid, items: Array.isArray(items) ? items : [] };
                },
                function () {
                    return { sid: sid, items: [] };
                }
            );
        });
        return Promise.all(tasks).then(function (results) {
            const map = new Map();
            results.forEach(function (res) {
                res.items.forEach(function (it) {
                    const url = Dambo.assets.url(it && it.asset_url);
                    if (!url) return;
                    let set = map.get(url);
                    if (!set) {
                        set = new Set();
                        map.set(url, set);
                    }
                    set.add(res.sid);
                });
            });
            otherSceneUsageMap = map;
            renderAssetLibrary();
        });
    }

    function loadAssets() {
        return Dambo.assets.list().then(
            function (resp) {
                assets = (resp && Array.isArray(resp.assets) ? resp.assets : []).slice();
                if (resp && resp.quota) {
                    quota = resp.quota;
                }
                renderAssetLibrary();
            },
            function (err) {
                showToast(String((err && err.message) || err), 'danger');
            }
        );
    }

    function loadSceneConfig(sceneId) {
        editingSceneId = Math.max(0, Math.floor(Number(sceneId || 0)));
        updateUrlSceneParam(editingSceneId);
        renderSceneSelector();
        if (editingSceneId <= 0) {
            state = normalizeConfig({});
            selectedItemId = null;
            previewSlideId = null;
            setDirty(false);
            renderAll();
            return Promise.resolve();
        }
        return Dambo.config.getForScene(editingSceneId).then(
            function (cfg) {
                state = normalizeConfig(cfg);
                selectedItemId =
                    state.items.length > 0 ? state.items[state.items.length - 1].id : null;
                previewSlideId = null;
                setDirty(false);
                renderAll();
            },
            function (err) {
                showToast(String((err && err.message) || err), 'danger');
            }
        );
    }

    function updateUrlSceneParam(sceneId) {
        try {
            const url = new URL(window.location.href);
            const matched = findSceneByRef(sceneId);
            const key = sceneUrlKey(matched) || (sceneId > 0 ? String(sceneId) : '');
            if (key) {
                url.searchParams.set('scene', key);
            } else {
                url.searchParams.delete('scene');
            }
            window.history.replaceState(null, '', url.pathname + url.search + url.hash);
        } catch (_) {}
    }

    function saveConfig() {
        if (saving || editingSceneId <= 0) return Promise.resolve();
        saving = true;
        btnSaveSyncEl.disabled = true;
        setText('ui-save-btn-text', t('btn_saving'));

        const payload = {
            mode: state.mode,
            items: state.items,
            slideshow: state.slideshow,
            style: state.style,
        };

        return Dambo.config.setForScene(editingSceneId, payload).then(
            function () {
                saving = false;
                btnSaveSyncEl.disabled = false;
                setText('ui-save-btn-text', t('btn_save'));
                setDirty(false);
                showToast(t('toast_saved', { scene: currentSceneDisplayName() }), 'ok');
                refreshOtherScenesUsage();
            },
            function (err) {
                saving = false;
                btnSaveSyncEl.disabled = false;
                setText('ui-save-btn-text', t('btn_save'));
                if (err && err.status === 401) {
                    openAuthModal(saveConfig);
                    return;
                }
                showToast(
                    t('toast_save_failed', { error: (err && err.message) || String(err) }),
                    'danger'
                );
            }
        );
    }

    function resetCurrentScene() {
        if (!window.confirm(t('confirm_reset_scene'))) return;
        Dambo.config.reset().then(
            function () {
                showToast(t('toast_reset_ok', { scene: currentSceneDisplayName() }), 'ok');
                return loadSceneConfig(editingSceneId).then(refreshOtherScenesUsage);
            },
            function (err) {
                if (err && err.status === 401) {
                    openAuthModal(resetCurrentScene);
                    return;
                }
                showToast(String((err && err.message) || err), 'danger');
            }
        );
    }

    function uploadFiles(fileList) {
        const files = Array.prototype.slice.call(fileList || []);
        if (files.length === 0) return;

        uploadDropzoneEl.classList.add('uploading');
        let uploadedCount = 0;
        let idx = 0;

        function next() {
            if (idx >= files.length) {
                uploadDropzoneEl.classList.remove('uploading');
                setText('ui-drop-title', t('drop_title'));
                if (uploadedCount > 0) {
                    showToast(t('toast_uploaded', { count: uploadedCount }), 'ok');
                    loadAssets();
                }
                return;
            }
            const file = files[idx];
            setText('ui-drop-title', t('drop_uploading', { done: idx + 1, total: files.length }));
            Dambo.assets.upload(file, { name: file.name }).then(
                function (resp) {
                    uploadedCount++;
                    if (resp && resp.quota) quota = resp.quota;
                    idx++;
                    next();
                },
                function (err) {
                    if (err && err.status === 401) {
                        uploadDropzoneEl.classList.remove('uploading');
                        setText('ui-drop-title', t('drop_title'));
                        const remaining = files.slice(idx);
                        openAuthModal(function () {
                            uploadFiles(remaining);
                        });
                        return;
                    }
                    showToast(
                        t('toast_upload_failed', {
                            name: file.name,
                            error: (err && err.message) || String(err),
                        }),
                        'danger'
                    );
                    idx++;
                    next();
                }
            );
        }

        next();
    }

    function handleDeleteAsset(asset) {
        const usedHere = isUrlUsedInCurrentScene(asset.url);
        const otherIds = getOtherReferencingSceneIds(asset.url);
        const refNames = [];
        if (usedHere) refNames.push(currentSceneDisplayName());
        otherIds.forEach(function (sid) {
            const sc = scenes.find(function (s) {
                return Number(s.id) === sid;
            });
            refNames.push(formatSceneName(sc || { id: sid }));
        });

        const promptText =
            refNames.length > 0
                ? t('confirm_delete_used', { name: asset.name, scenes: refNames.join(', ') })
                : t('confirm_delete_idle', { name: asset.name });
        if (!window.confirm(promptText)) return;

        Dambo.assets.remove(asset.id).then(
            function (resp) {
                if (resp && resp.quota) quota = resp.quota;
                // Remove deleted asset from current scene preview if present
                const beforeLen = state.items.length;
                state.items = state.items.filter(function (it) {
                    return it.asset_url !== asset.url;
                });
                if (state.items.length !== beforeLen) {
                    if (
                        selectedItemId &&
                        !state.items.some(function (it) {
                            return it.id === selectedItemId;
                        })
                    ) {
                        selectedItemId =
                            state.items.length > 0 ? state.items[state.items.length - 1].id : null;
                    }
                    setDirty(true);
                }
                showToast(t('toast_deleted_asset', { name: asset.name }), 'ok');
                loadAssets().then(function () {
                    renderAll();
                });
            },
            function (err) {
                if (err && err.status === 401) {
                    openAuthModal(function () {
                        handleDeleteAsset(asset);
                    });
                    return;
                }
                showToast(
                    t('toast_delete_failed', { error: (err && err.message) || String(err) }),
                    'danger'
                );
            }
        );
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
            if (dirty && !window.confirm(t('confirm_unsaved_switch'))) {
                sceneSelectEl.value = String(editingSceneId);
                return;
            }
            loadSceneConfig(nextId);
        });

        btnCopyUrlEl.addEventListener('click', function () {
            if (editingSceneId <= 0) return;
            const origin =
                window.location && window.location.origin ? window.location.origin : '';
            const matched = findSceneByRef(editingSceneId);
            const key = sceneUrlKey(matched) || editingSceneId;
            const url = Dambo.scene.appendToUrl(origin + '/background/', key);
            copyTextToClipboard(url).then(
                function () {
                    showToast(t('toast_copied_url', { url: url }), 'ok');
                },
                function () {
                    showToast(t('toast_copy_failed'), 'danger');
                }
            );
        });

        btnSaveSyncEl.addEventListener('click', saveConfig);
        btnResetSceneEl.addEventListener('click', resetCurrentScene);

        // Dropzone & File picker
        uploadDropzoneEl.addEventListener('click', function () {
            assetFileInputEl.click();
        });
        uploadDropzoneEl.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault();
                assetFileInputEl.click();
            }
        });
        assetFileInputEl.addEventListener('change', function () {
            if (assetFileInputEl.files && assetFileInputEl.files.length > 0) {
                uploadFiles(assetFileInputEl.files);
                assetFileInputEl.value = '';
            }
        });
        uploadDropzoneEl.addEventListener('dragover', function (ev) {
            ev.preventDefault();
            uploadDropzoneEl.classList.add('drag-over');
        });
        uploadDropzoneEl.addEventListener('dragleave', function () {
            uploadDropzoneEl.classList.remove('drag-over');
        });
        uploadDropzoneEl.addEventListener('drop', function (ev) {
            ev.preventDefault();
            uploadDropzoneEl.classList.remove('drag-over');
            if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length > 0) {
                uploadFiles(ev.dataTransfer.files);
            }
        });

        // Asset filter tabs
        document.querySelectorAll('.filter-tab').forEach(function (tab) {
            tab.addEventListener('click', function () {
                assetFilter = tab.dataset.filter || 'all';
                document.querySelectorAll('.filter-tab').forEach(function (btn) {
                    btn.classList.toggle('active', btn === tab);
                });
                renderAssetLibrary();
            });
        });

        // Display mode & slideshow controls
        [btnModeStackEl, btnModeSlideshowEl].forEach(function (btn) {
            btn.addEventListener('click', function () {
                const nextMode = btn.dataset.mode === 'slideshow' ? 'slideshow' : 'stack';
                if (state.mode === nextMode) return;
                state.mode = nextMode;
                markMutated();
            });
        });

        inputSlideIntervalEl.addEventListener('input', function () {
            const v = clampNum(inputSlideIntervalEl.value, 1, 3600, state.slideshow.interval_sec);
            state.slideshow.interval_sec = roundTo(v, 1);
            setDirty(true);
            renderPreviewStage();
        });
        inputSlideTransitionEl.addEventListener('input', function () {
            const v = Math.round(
                clampNum(inputSlideTransitionEl.value, 0, 5000, state.slideshow.transition_ms)
            );
            state.slideshow.transition_ms = v;
            setDirty(true);
            renderPreviewStage();
        });

        btnSlideToggleEl.addEventListener('click', function () {
            previewSlidePlaying = !previewSlidePlaying;
            renderModeControls();
            renderPreviewStage();
        });
        btnSlideNextEl.addEventListener('click', advancePreviewSlide);

        // Preview aspect & backdrop
        [btnAspect16x9El, btnAspect9x16El].forEach(function (btn) {
            btn.addEventListener('click', function () {
                previewAspect = btn.dataset.aspect === '9x16' ? '9x16' : '16x9';
                btnAspect16x9El.classList.toggle('active', previewAspect === '16x9');
                btnAspect9x16El.classList.toggle('active', previewAspect === '9x16');
                previewFrameEl.classList.remove('aspect-16x9', 'aspect-9x16');
                previewFrameEl.classList.add('aspect-' + previewAspect);
            });
        });

        [btnPbgCheckerEl, btnPbgDarkEl, btnPbgLightEl].forEach(function (btn) {
            btn.addEventListener('click', function () {
                previewBg = btn.dataset.pbg || 'checker';
                [btnPbgCheckerEl, btnPbgDarkEl, btnPbgLightEl].forEach(function (b) {
                    b.classList.toggle('active', b === btn);
                });
                previewFrameEl.classList.remove('pbg-checker', 'pbg-dark', 'pbg-light');
                previewFrameEl.classList.add('pbg-' + previewBg);
            });
        });

        // Global visual style controls
        function syncBackdropColorFromInputs() {
            const isTrans = Boolean(chkBgTransparentEl.checked);
            const hex = inputBgColorEl.value || '#0f172a';
            const alpha = clampNum(inputBgAlphaEl.value, 0, 1, 1);
            state.style.bg_color = hexAndAlphaToCss(hex, alpha, isTrans);
            setDirty(true);
            renderGlobalStyleControls();
            renderPreviewStage();
        }
        chkBgTransparentEl.addEventListener('change', function () {
            if (!chkBgTransparentEl.checked && Number(inputBgAlphaEl.value) <= 0.01) {
                inputBgAlphaEl.value = '1';
            }
            syncBackdropColorFromInputs();
        });
        inputBgColorEl.addEventListener('input', syncBackdropColorFromInputs);
        inputBgAlphaEl.addEventListener('input', syncBackdropColorFromInputs);

        inputGlobalBrightnessEl.addEventListener('input', function () {
            state.style.brightness = roundTo(clampNum(inputGlobalBrightnessEl.value, 0, 2, 1), 3);
            setDirty(true);
            renderGlobalStyleControls();
            renderPreviewStage();
        });
        inputGlobalOpacityEl.addEventListener('input', function () {
            state.style.opacity = roundTo(clampNum(inputGlobalOpacityEl.value, 0, 1, 1), 3);
            setDirty(true);
            renderGlobalStyleControls();
            renderPreviewStage();
        });
        inputGlobalRadiusEl.addEventListener('input', function () {
            state.style.border_radius = Math.round(
                clampNum(inputGlobalRadiusEl.value, 0, 200, 0)
            );
            setDirty(true);
            renderGlobalStyleControls();
            renderPreviewStage();
        });

        // Single-image inspector controls
        inspNameEl.addEventListener('input', function () {
            const item = getSelectedItem();
            if (!item) return;
            item.name = inspNameEl.value.slice(0, 128);
            setDirty(true);
            renderLayerList();
        });

        [btnFitCoverEl, btnFitContainEl, btnFitFillEl].forEach(function (btn) {
            btn.addEventListener('click', function () {
                const item = getSelectedItem();
                if (!item) return;
                item.fit = btn.dataset.fit || 'cover';
                markMutated();
            });
        });

        function bindPairedRangeAndNumber(rangeEl, numEl, prop, min, max, decimals) {
            rangeEl.addEventListener('input', function () {
                const item = getSelectedItem();
                if (!item) return;
                item[prop] = roundTo(clampNum(rangeEl.value, min, max, item[prop]), decimals);
                numEl.value = String(item[prop]);
                setDirty(true);
                renderPreviewStage();
            });
            numEl.addEventListener('input', function () {
                const item = getSelectedItem();
                if (!item) return;
                const parsed = Number(numEl.value);
                if (!Number.isFinite(parsed)) return;
                item[prop] = roundTo(clampNum(parsed, min, max, item[prop]), decimals);
                rangeEl.value = String(item[prop]);
                setDirty(true);
                renderPreviewStage();
            });
        }

        bindPairedRangeAndNumber(inspOffsetXEl, inspOffsetXNumEl, 'offset_x', -100, 100, 2);
        bindPairedRangeAndNumber(inspOffsetYEl, inspOffsetYNumEl, 'offset_y', -100, 100, 2);
        bindPairedRangeAndNumber(inspScaleEl, inspScaleNumEl, 'scale', 0.1, 5, 3);

        inspOpacityEl.addEventListener('input', function () {
            const item = getSelectedItem();
            if (!item) return;
            item.opacity = roundTo(clampNum(inspOpacityEl.value, 0, 1, 1), 3);
            valInspOpacityEl.textContent = Math.round(item.opacity * 100) + '%';
            setDirty(true);
            renderPreviewStage();
            renderLayerList();
        });

        inspBlurEl.addEventListener('input', function () {
            const item = getSelectedItem();
            if (!item) return;
            item.blur = roundTo(clampNum(inspBlurEl.value, 0, 60, 0), 2);
            valInspBlurEl.textContent = item.blur + 'px';
            setDirty(true);
            renderPreviewStage();
        });

        $('btn-insp-reset-transform').addEventListener('click', function () {
            const item = getSelectedItem();
            if (!item) return;
            item.offset_x = 0;
            item.offset_y = 0;
            item.scale = 1;
            item.opacity = 1;
            item.blur = 0;
            markMutated();
        });
        $('btn-insp-duplicate').addEventListener('click', duplicateSelectedLayer);
        $('btn-insp-delete').addEventListener('click', function () {
            if (selectedItemId) removeLayer(selectedItemId);
        });

        // Auth unlock modal
        $('btn-auth-cancel').addEventListener('click', closeAuthModal);
        authFormEl.addEventListener('submit', function (ev) {
            ev.preventDefault();
            const token = authTokenInputEl.value;
            Dambo.plugin.unlockManage(token).then(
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

        // Ctrl/Cmd + S shortcut
        window.addEventListener('keydown', function (ev) {
            if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
                ev.preventDefault();
                saveConfig();
            }
        });
        window.addEventListener('beforeunload', clearPreviewSlideTimer);
    }

    // =========================================================================
    // Bootstrap
    // =========================================================================
    function bootstrap() {
        bindEvents();
        applyLocale(locale, false);

        Dambo.scene
            .list()
            .then(
                function (resp) {
                    const all = resp && Array.isArray(resp.scenes) ? resp.scenes : [];
                    scenes = all.filter(function (s) {
                        return s && Number(s.id) > 0;
                    });
                    const urlRef =
                        (Dambo.scene && typeof Dambo.scene.key === 'string' && Dambo.scene.key) ||
                        (Dambo.scene && Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
                    const urlMatched = findSceneByRef(urlRef);
                    const activeId = Number((resp && resp.active_scene) || 0);
                    if (urlMatched) {
                        editingSceneId = Number(urlMatched.id);
                    } else if (
                        activeId > 0 &&
                        scenes.some(function (s) {
                            return Number(s.id) === activeId;
                        })
                    ) {
                        editingSceneId = activeId;
                    } else if (scenes.length > 0) {
                        editingSceneId = Number(scenes[0].id);
                    } else {
                        editingSceneId = 0;
                    }
                    renderSceneSelector();
                },
                function () {
                    scenes = [];
                    editingSceneId = 0;
                    renderSceneSelector();
                }
            )
            .then(function () {
                return Promise.all([loadAssets(), loadSceneConfig(editingSceneId)]);
            })
            .then(function () {
                return refreshOtherScenesUsage();
            });
    }

    bootstrap();
})();
