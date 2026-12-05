(function () {
    'use strict';

    const LOCALE_STORAGE_KEY = 'dambo_admin_locale';

    const FONT_STACKS = {
        system: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif',
        sans: '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
        rounded: '"SF Pro Rounded", "Hiragino Maru Gothic ProN", "YouYuan", "PingFang SC", "Microsoft YaHei", ui-rounded, sans-serif',
        serif: '"Songti SC", "Noto Serif CJK SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
        mono: '"JetBrains Mono", "SFMono-Regular", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    };

    const DEFAULTS = {
        bg_opacity: 0.75,
        font_family: 'system',
        custom_font: '',
        font_weight: 'normal',
        text_color: '#f8fafc',
        name_color_mode: 'identity',
        name_color: '#94a3b8',
        stroke_color: '#000000',
        stroke_strength: 1,
        font_scale: 1,
        spacing_scale: 1,
        max_items: 60,
        max_pin_cards: 4,
        show_like: false,
        show_enter: true,
        enter_ttl_ms: 3000,
        show_avatar: true,
        show_medal: true,
    };

    const CONFIG_KEYS = Object.keys(DEFAULTS);

    const I18N = {
        'zh-CN': {
            page_title: '透明弹幕 · 参数配置与实时预览',
            brand_title: '透明弹幕',
            scene_label: '直播场景',
            btn_copy_locked: '复制本场景链接',
            btn_copy_follow: '复制随动链接',
            btn_reset: '恢复默认',
            btn_save: '保存并同步',
            btn_saving: '保存中…',
            preview_title: '实时预览',
            bg_checker: '棋盘格',
            bg_dark: '深色',
            bg_light: '浅色',
            btn_clear_preview: '清空预览',
            test_placeholder: '输入测试弹幕内容（留空发送随机样例）…',
            btn_test_chat: '测试弹幕',
            btn_test_sc: '测试 SC',
            btn_test_guard: '测试上舰',
            btn_test_enter: '测试进房',
            sec_typo: '字体与字重',
            lbl_font_family: '字体',
            font_system: '系统默认',
            font_sans: '无衬线黑体',
            font_rounded: '圆体',
            font_serif: '宋体 / 衬线',
            font_mono: '等宽字体',
            font_custom: '自定义字体',
            lbl_custom_font: '自定义字体名称',
            ph_custom_font: '如 LXGW WenKai, HarmonyOS Sans SC',
            lbl_font_weight: '字体粗细',
            weight_normal: '常规',
            weight_bold: '加粗',
            sec_colors: '颜色与描边投影',
            lbl_name_color_mode: '用户名颜色模式',
            name_identity: '跟随身份色',
            name_custom: '自定义颜色',
            lbl_text_color: '正文颜色',
            lbl_name_color: '用户名色',
            lbl_stroke_color: '描边投影色',
            lbl_stroke_strength: '描边 / 投影强度',
            sec_scale: '缩放与布局',
            lbl_font_scale: '字体缩放 (Font Scale)',
            lbl_spacing_scale: '间距缩放 (Spacing Scale)',
            lbl_bg_opacity: '背景不透明度',
            sec_events: '显示元素与上限',
            lbl_max_items: '最大保留弹幕条数',
            lbl_max_pin_cards: '顶部置顶 SC/上舰卡片数',
            lbl_enter_ttl: '进房提示停留时长 (ms)',
            lbl_show_avatar: '显示观众头像',
            lbl_show_medal: '显示粉丝牌',
            lbl_show_enter: '显示底部进房停靠栏',
            lbl_show_like: '显示观众点赞提醒',
            badge_override: '已覆写',
            scene_empty: '暂无直播场景（编辑全局默认）',
            scene_preset_chat: '杂谈',
            scene_preset_game: '游戏',
            scene_preset_singing: '歌回',
            scene_preset_watch: '一起看',
            auth_title: '管理员解锁',
            auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以保存配置。',
            auth_placeholder: '输入管理员令牌…',
            auth_cancel: '取消',
            auth_submit: '解锁并重试',
            auth_failed: '令牌验证失败：{error}',
            toast_saved: '已保存并同步到「{scene}」',
            toast_save_failed: '保存失败：{error}',
            toast_reset_ok: '已恢复「{scene}」为默认继承配置',
            toast_copied: '已复制展示链接：{url}',
            toast_copy_failed: '复制失败，请检查剪贴板权限',
            confirm_unsaved: '当前场景有未保存修改，切换场景将丢弃未保存更改，确定继续吗？',
            confirm_reset: '确定清除当前场景的专属覆写并恢复为默认继承值吗？',
        },
        en: {
            page_title: 'Transparent Danmaku · Settings & Live Preview',
            brand_title: 'Transparent Danmaku',
            scene_label: 'Live Scene',
            btn_copy_locked: 'Copy Scene URL',
            btn_copy_follow: 'Copy Follow URL',
            btn_reset: 'Reset',
            btn_save: 'Save & Sync',
            btn_saving: 'Saving…',
            preview_title: 'Live Preview',
            bg_checker: 'Checker',
            bg_dark: 'Dark',
            bg_light: 'Light',
            btn_clear_preview: 'Clear',
            test_placeholder: 'Type test chat (leave empty for random sample)…',
            btn_test_chat: 'Test Chat',
            btn_test_sc: 'Test SC',
            btn_test_guard: 'Test Guard',
            btn_test_enter: 'Test Enter',
            sec_typo: 'Font Family & Weight',
            lbl_font_family: 'Font Family',
            font_system: 'System Default',
            font_sans: 'Sans-Serif',
            font_rounded: 'Rounded',
            font_serif: 'Serif',
            font_mono: 'Monospace',
            font_custom: 'Custom Font',
            lbl_custom_font: 'Custom Font Name',
            ph_custom_font: 'e.g. LXGW WenKai, Inter',
            lbl_font_weight: 'Font Weight',
            weight_normal: 'Normal',
            weight_bold: 'Bold',
            sec_colors: 'Colors & Outline / Shadow',
            lbl_name_color_mode: 'Username Color Mode',
            name_identity: 'Follow Identity',
            name_custom: 'Custom Color',
            lbl_text_color: 'Body Color',
            lbl_name_color: 'Name Color',
            lbl_stroke_color: 'Stroke / Shadow',
            lbl_stroke_strength: 'Stroke / Shadow Strength',
            sec_scale: 'Scale & Layout',
            lbl_font_scale: 'Font Scale',
            lbl_spacing_scale: 'Spacing Scale',
            lbl_bg_opacity: 'Background Opacity',
            sec_events: 'Display & Limits',
            lbl_max_items: 'Max Retained Items',
            lbl_max_pin_cards: 'Max Pinned SC/Guard Cards',
            lbl_enter_ttl: 'Enter Dock Duration (ms)',
            lbl_show_avatar: 'Show Avatar',
            lbl_show_medal: 'Show Fan Medal',
            lbl_show_enter: 'Show Enter Dock',
            lbl_show_like: 'Show Like Events',
            badge_override: 'Custom',
            scene_empty: 'No Live Scenes (Global Defaults)',
            scene_preset_chat: 'Chatting',
            scene_preset_game: 'Gaming',
            scene_preset_singing: 'Singing',
            scene_preset_watch: 'Watch Party',
            auth_title: 'Admin Unlock',
            auth_desc: 'Strict security mode requires the admin token to save changes.',
            auth_placeholder: 'Enter admin token…',
            auth_cancel: 'Cancel',
            auth_submit: 'Unlock & Retry',
            auth_failed: 'Unlock failed: {error}',
            toast_saved: 'Saved & synced to "{scene}"',
            toast_save_failed: 'Save failed: {error}',
            toast_reset_ok: 'Reset "{scene}" to inherited defaults',
            toast_copied: 'Copied overlay URL: {url}',
            toast_copy_failed: 'Clipboard copy failed',
            confirm_unsaved: 'You have unsaved changes. Discard and switch scene?',
            confirm_reset: 'Reset all scene-specific overrides back to inherited defaults?',
        },
        ja: {
            page_title: '透過弾幕 · 設定とリアルタイムプレビュー',
            brand_title: '透過弾幕',
            scene_label: '配信シーン',
            btn_copy_locked: 'シーンURLをコピー',
            btn_copy_follow: '連動URLをコピー',
            btn_reset: 'デフォルトに戻す',
            btn_save: '保存して同期',
            btn_saving: '保存中…',
            preview_title: 'リアルタイムプレビュー',
            bg_checker: '市松模様',
            bg_dark: 'ダーク',
            bg_light: 'ライト',
            btn_clear_preview: 'クリア',
            test_placeholder: 'テスト弾幕を入力（空欄でサンプル送信）…',
            btn_test_chat: '弾幕テスト',
            btn_test_sc: 'SCテスト',
            btn_test_guard: '艦長テスト',
            btn_test_enter: '入室テスト',
            sec_typo: 'フォント・太さ',
            lbl_font_family: 'フォント',
            font_system: 'システム標準',
            font_sans: 'ゴシック体（サンセリフ）',
            font_rounded: '丸ゴシック',
            font_serif: '明朝体（セリフ）',
            font_mono: '等幅フォント',
            font_custom: 'カスタムフォント',
            lbl_custom_font: 'カスタムフォント名',
            ph_custom_font: '例: Yu Gothic, Noto Sans JP',
            lbl_font_weight: '文字の太さ',
            weight_normal: '標準',
            weight_bold: '太字',
            sec_colors: '文字色・縁取り/影',
            lbl_name_color_mode: 'ユーザー名色モード',
            name_identity: 'ステータス連動',
            name_custom: 'カスタム色',
            lbl_text_color: '本文色',
            lbl_name_color: 'ユーザー名色',
            lbl_stroke_color: '縁取り/影色',
            lbl_stroke_strength: '縁取り / 影の強さ',
            sec_scale: '拡大縮小・余白',
            lbl_font_scale: '文字スケール (Font Scale)',
            lbl_spacing_scale: '間隔スケール (Spacing Scale)',
            lbl_bg_opacity: '背景の不透明度',
            sec_events: '表示要素・上限',
            lbl_max_items: '最大保持件数',
            lbl_max_pin_cards: '上部ピン留め SC/艦長数',
            lbl_enter_ttl: '入室表示時間 (ms)',
            lbl_show_avatar: 'アバターを表示',
            lbl_show_medal: 'ファンバッジを表示',
            lbl_show_enter: '下部入室ドックを表示',
            lbl_show_like: 'いいね通知を表示',
            badge_override: '個別設定',
            scene_empty: '配信シーンなし（既定設定）',
            scene_preset_chat: '雑談',
            scene_preset_game: 'ゲーム',
            scene_preset_singing: '歌枠',
            scene_preset_watch: '同時視聴',
            auth_title: '管理者ロック解除',
            auth_desc: 'Strict モードでは設定保存に管理トークンが必要です。',
            auth_placeholder: '管理トークンを入力…',
            auth_cancel: 'キャンセル',
            auth_submit: '解除して再試行',
            auth_failed: '認証エラー：{error}',
            toast_saved: '「{scene}」に保存・同期しました',
            toast_save_failed: '保存失敗：{error}',
            toast_reset_ok: '「{scene}」の設定をデフォルトに戻しました',
            toast_copied: 'URLをコピーしました：{url}',
            toast_copy_failed: 'コピーに失敗しました',
            confirm_unsaved: '未保存の変更があります。破棄してシーンを切り替えますか？',
            confirm_reset: 'このシーンの個別設定をクリアして既定値に戻しますか？',
        },
    };

    function makeSvgDataUri(svgMarkup) {
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgMarkup);
    }

    const SAMPLE_AVATARS = [
        makeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#38bdf8"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'),
        makeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#f472b6"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'),
        makeSvgDataUri('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#34d399"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'),
    ];

    const SAMPLE_INLINE_EMOT = makeSvgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>'
    );

    const SAMPLE_CHAT_MESSAGES = [
        {
            kind: 'chat',
            uname: '星河总督',
            face: SAMPLE_AVATARS[0],
            medal_name: '星光团',
            medal_level: 38,
            guard_level: 1,
            content: '总督报到！今天的新配色字体好清晰 [比心]',
            emots: { '[比心]': SAMPLE_INLINE_EMOT },
        },
        {
            kind: 'chat',
            uname: 'Mikan_2048',
            face: SAMPLE_AVATARS[1],
            medal_name: '星光团',
            medal_level: 31,
            guard_level: 2,
            content: '提督打卡，字体缩放和间距缩放调起来太顺手了！',
        },
        {
            kind: 'chat',
            uname: '星见小夜',
            face: SAMPLE_AVATARS[0],
            medal_name: '星光团',
            medal_level: 24,
            guard_level: 3,
            content: '舰长晚上好呀，右侧锚点对齐超舒服~',
        },
        {
            kind: 'chat',
            uname: '摸鱼路人甲',
            face: SAMPLE_AVATARS[2],
            medal_name: '',
            medal_level: 0,
            guard_level: 0,
            content: '前排打卡，无本房舰长留空后排版完全一致！',
        },
    ];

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

    function clampNum(raw, min, max, fallback) {
        const n = Number(raw);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, n));
    }

    function normalizeHexColor(raw, fallback) {
        const str = String(raw || '').trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(str)) {
            if (str.length === 4) {
                return ('#' + str[1] + str[1] + str[2] + str[2] + str[3] + str[3]).toLowerCase();
            }
            return str.toLowerCase();
        }
        return fallback;
    }

    function hexToRgba(hex, alpha) {
        const norm = normalizeHexColor(hex, '#000000');
        const r = parseInt(norm.slice(1, 3), 16);
        const g = parseInt(norm.slice(3, 5), 16);
        const b = parseInt(norm.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
    }

    function resolveFontFamily(preset, customFont) {
        if (preset === 'custom') {
            const parts = String(customFont || '')
                .split(',')
                .map((s) => s.trim().replace(/^["']+|["']+$/g, '').replace(/[;"'\\]/g, ''))
                .filter(Boolean)
                .map((name) => (/^[a-zA-Z0-9_-]+$/.test(name) ? name : `"${name}"`));
            if (parts.length > 0) {
                return `${parts.join(', ')}, ${FONT_STACKS.system}`;
            }
        }
        return FONT_STACKS[preset] || FONT_STACKS.system;
    }

    function buildTextStrokeAndShadow(strengthRaw, colorHex) {
        const s = clampNum(strengthRaw, 0, 4, 1);
        const hex = normalizeHexColor(colorHex, '#000000');
        if (s <= 0.01) {
            return { stroke: '0px transparent', shadow: 'none' };
        }
        if (s <= 1.05) {
            const a1 = (0.78 * s).toFixed(2);
            const a2 = (0.45 * s).toFixed(2);
            return {
                stroke: '0px transparent',
                shadow: `0 1px ${(2 * s).toFixed(1)}px ${hexToRgba(hex, Number(a1))}, 0 0 ${(6 * s).toFixed(1)}px ${hexToRgba(hex, Number(a2))}`,
            };
        }
        const outline = Math.min(3.6, (s - 0.6) * 0.85);
        const r = Math.min(3.5, Math.max(0.8, (s - 0.5) * 0.65));
        const d = (r * 0.72).toFixed(2);
        const rStr = r.toFixed(2);
        return {
            stroke: `${outline.toFixed(2)}px ${hex}`,
            shadow: [
                `${rStr}px 0 0 ${hex}`,
                `-${rStr}px 0 0 ${hex}`,
                `0 ${rStr}px 0 ${hex}`,
                `0 -${rStr}px 0 ${hex}`,
                `${d}px ${d}px 0 ${hex}`,
                `-${d}px ${d}px 0 ${hex}`,
                `${d}px -${d}px 0 ${hex}`,
                `-${d}px -${d}px 0 ${hex}`,
                `0 ${Math.round(s + 1)}px ${Math.round(s * 2.5 + 2)}px ${hexToRgba(hex, 0.58)}`,
            ].join(', '),
        };
    }

    let locale = detectInitialLocale();
    let liveScenes = [];
    let editingSceneId = 0;
    let draftConfig = Object.assign({}, DEFAULTS);
    let overriddenKeys = new Set();
    let dirtyKeys = new Set();
    let saving = false;
    let toastTimer = null;
    let pendingAuthRetry = null;
    let sampleCursor = 0;
    const previewItems = [];
    const previewPinned = [];
    let previewEnterItem = null;

    const $ = (id) => document.getElementById(id);

    const sceneSelectEl = $('scene-select');
    const btnCopyLockedEl = $('btn-copy-locked-url');
    const btnCopyFollowEl = $('btn-copy-follow-url');
    const localeSelectEl = $('locale-select');
    const btnResetEl = $('btn-reset-scene');
    const btnSaveEl = $('btn-save-sync');
    const dirtyDotEl = $('save-dirty-dot');

    const previewFrameEl = $('preview-frame');
    const previewLayoutEl = $('preview-layout');
    const previewPinBarEl = $('preview-sc-pin-bar');
    const previewContainerEl = $('preview-danmaku-container');
    const previewEnterDockEl = $('preview-enter-dock');
    const btnClearPreviewEl = $('btn-clear-preview');
    const testFormEl = $('test-danmu-form');
    const testInputEl = $('test-danmu-input');
    const btnTestScEl = $('btn-send-test-sc');
    const btnTestGuardEl = $('btn-send-test-guard');
    const btnTestEnterEl = $('btn-send-test-enter');

    const selFontFamilyEl = $('sel-font-family');
    const fieldCustomFontEl = $('field-custom-font');
    const inpCustomFontEl = $('inp-custom-font');
    const btnWeightNormalEl = $('btn-weight-normal');
    const btnWeightBoldEl = $('btn-weight-bold');
    const btnNameIdentityEl = $('btn-name-identity');
    const btnNameCustomEl = $('btn-name-custom');
    const fieldNameColorEl = $('field-name-color');
    const inpTextColorEl = $('inp-text-color');
    const inpNameColorEl = $('inp-name-color');
    const inpStrokeColorEl = $('inp-stroke-color');
    const inpStrokeStrengthEl = $('inp-stroke-strength');
    const inpFontScaleEl = $('inp-font-scale');
    const inpSpacingScaleEl = $('inp-spacing-scale');
    const inpBgOpacityEl = $('inp-bg-opacity');
    const inpMaxItemsEl = $('inp-max-items');
    const inpMaxPinCardsEl = $('inp-max-pin-cards');
    const inpEnterTtlEl = $('inp-enter-ttl');
    const chkShowAvatarEl = $('chk-show-avatar');
    const chkShowMedalEl = $('chk-show-medal');
    const chkShowEnterEl = $('chk-show-enter');
    const chkShowLikeEl = $('chk-show-like');

    const authModalEl = $('auth-modal');
    const authFormEl = $('auth-form');
    const authTokenInputEl = $('auth-token-input');
    const authErrorEl = $('auth-error-text');
    const toastEl = $('toast');

    function t(key, vars) {
        const dict = I18N[locale] || I18N['zh-CN'];
        const tpl = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : (I18N['zh-CN'][key] || key);
        if (!vars) return tpl;
        return tpl.replace(/\{(\w+)\}/g, (_, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : `{${k}}`));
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
        toastTimer = setTimeout(() => {
            toastTimer = null;
            toastEl.classList.add('hidden');
        }, 3000);
    }

    function createSpan(className, text) {
        const span = document.createElement('span');
        span.className = className;
        span.textContent = text;
        return span;
    }

    function appendSpan(parentEl, className, text) {
        const span = createSpan(className, text);
        parentEl.appendChild(span);
        return span;
    }

    function sceneUrlKey(sc) {
        if (!sc) return '';
        const key = String(sc.url_key || sc.slug || '').trim();
        if (key) return key;
        return Number(sc.id) > 0 ? String(sc.id) : '';
    }

    function findSceneByRef(ref) {
        if (ref === null || ref === undefined) return null;
        const raw = String(ref).trim();
        if (!raw) return null;
        if (/^\d+$/.test(raw)) {
            const num = Number(raw);
            return liveScenes.find((s) => Number(s.id) === num) || null;
        }
        const lower = raw.toLowerCase();
        return liveScenes.find((s) => {
            const slug = String(s.slug || '').trim().toLowerCase();
            const uk = String(s.url_key || '').trim().toLowerCase();
            return slug === lower || uk === lower;
        }) || null;
    }

    function formatSceneName(scene) {
        if (!scene) return t('scene_empty');
        if (scene.preset_key === 'chat' || scene.preset_key === 'game' || scene.preset_key === 'singing' || scene.preset_key === 'watch') {
            return t('scene_preset_' + scene.preset_key);
        }
        return scene.name || '#' + scene.id;
    }

    function formatSceneLabelWithKey(scene) {
        if (!scene) return t('scene_empty');
        const key = sceneUrlKey(scene);
        const name = formatSceneName(scene);
        return key ? `${name} (${key})` : name;
    }

    function updateUrlSceneParam(sceneId) {
        try {
            const url = new URL(window.location.href);
            if (sceneId > 0) {
                const matched = findSceneByRef(sceneId);
                url.searchParams.set('scene', sceneUrlKey(matched) || String(sceneId));
            } else {
                url.searchParams.delete('scene');
            }
            window.history.replaceState(null, '', url.pathname + url.search);
        } catch (_) {}
    }

    function applyPreviewStyles() {
        if (!previewLayoutEl) return;
        const alpha = clampNum(draftConfig.bg_opacity, 0, 1, 0.75);
        const borderAlpha = Math.min(0.24, alpha * 0.16);
        const dividerAlpha = Math.min(0.2, alpha * (0.1 / 0.75));
        const isBold = draftConfig.font_weight === 'bold';
        const fx = buildTextStrokeAndShadow(draftConfig.stroke_strength, draftConfig.stroke_color);

        previewLayoutEl.style.setProperty('--capsule-bg', `rgba(18, 20, 26, ${alpha.toFixed(3)})`);
        previewLayoutEl.style.setProperty('--capsule-border', `rgba(255, 255, 255, ${borderAlpha.toFixed(3)})`);
        previewLayoutEl.style.setProperty('--hairline-divider', `rgba(255, 255, 255, ${dividerAlpha.toFixed(3)})`);
        previewLayoutEl.style.setProperty('--capsule-blur', alpha > 0.001 ? 'blur(8px)' : 'none');

        previewLayoutEl.style.setProperty('--td-font-family', resolveFontFamily(draftConfig.font_family, draftConfig.custom_font));
        previewLayoutEl.style.setProperty('--td-font-weight', isBold ? '700' : '400');
        previewLayoutEl.style.setProperty('--td-name-weight', isBold ? '700' : '500');
        previewLayoutEl.style.setProperty('--td-strong-weight', isBold ? '800' : '700');
        previewLayoutEl.style.setProperty('--td-text-color', draftConfig.text_color);
        previewLayoutEl.style.setProperty('--td-name-color', draftConfig.name_color);
        previewLayoutEl.style.setProperty('--td-text-stroke', fx.stroke);
        previewLayoutEl.style.setProperty('--td-text-shadow', fx.shadow);
        previewLayoutEl.style.setProperty('--td-font-scale', String(draftConfig.font_scale));
        previewLayoutEl.style.setProperty('--td-spacing-scale', String(draftConfig.spacing_scale));

        previewLayoutEl.classList.toggle('custom-name-color', draftConfig.name_color_mode === 'custom');
        if (previewEnterDockEl) {
            previewEnterDockEl.classList.toggle('hidden', !draftConfig.show_enter);
        }
    }

    function createGuardAnchorSlot(guardLevel) {
        const level = Number(guardLevel) || 0;
        const span = document.createElement('span');
        if (level === 1 || level === 2 || level === 3) {
            span.className = `guard-anchor-slot guard-level-${level}`;
            span.textContent = '\u2693\uFE0E';
            const label = Dambo.utils.guardLevelName(level);
            if (label) {
                span.title = label;
                span.setAttribute('aria-label', label);
            }
        } else {
            span.className = 'guard-anchor-slot is-empty';
            span.setAttribute('aria-hidden', 'true');
        }
        return span;
    }

    function buildPreviewIdentity(item, options = {}) {
        const showAvatar = options.showAvatar !== false && draftConfig.show_avatar;
        const showMedal = options.showMedal !== false && draftConfig.show_medal;
        const showGuard = options.showGuard !== false;
        const showColon = Boolean(options.showColon);

        const identity = document.createElement('span');
        identity.className = showColon ? 'user-identity has-colon' : 'user-identity';

        if (showAvatar) {
            identity.appendChild(Dambo.utils.createAvatar(item, 'avatar'));
        }
        if (showMedal && item.medal_name) {
            appendSpan(identity, 'medal-badge', `${item.medal_name} ${item.medal_level || ''}`.trim());
        }
        if (options.extraBadge && options.extraBadge.text) {
            appendSpan(identity, options.extraBadge.className, options.extraBadge.text);
        }
        appendSpan(identity, 'sender-name', item.uname || 'Viewer');
        identity.appendChild(createGuardAnchorSlot(showGuard ? item?.guard_level : 0));
        if (showColon) {
            appendSpan(identity, 'name-colon', '：');
        }
        return identity;
    }

    function buildPreviewRow(item) {
        if (item.kind === 'superchat') {
            const div = document.createElement('div');
            div.className = 'danmaku-item item-superchat item-super_chat';
            const header = document.createElement('div');
            header.className = 'sc-header';
            header.appendChild(buildPreviewIdentity(item));
            appendSpan(header, 'price-badge price-sc', `SC ${Dambo.utils.formatPrice(item.price) || '¥30'}`);
            div.appendChild(header);
            const body = document.createElement('div');
            body.className = 'sc-body';
            Dambo.utils.renderContent(body, item, { stickerClass: 'danmaku-sticker', emotClass: 'danmaku-emot' });
            div.appendChild(body);
            return div;
        }
        if (item.kind === 'guard') {
            const info = Dambo.utils.formatGuard(item);
            const div = document.createElement('div');
            div.className = 'danmaku-item item-guard';
            div.appendChild(
                buildPreviewIdentity(item, {
                    extraBadge: { className: 'event-badge badge-guard', text: info.badgeLabel },
                })
            );
            if (info.actionText) appendSpan(div, 'event-action', info.actionText);
            appendSpan(div, 'event-highlight', info.highlightText || '大航海');
            const cny = Dambo.utils.formatPrice(item.price);
            if (cny) appendSpan(div, 'price-badge', cny);
            return div;
        }
        if (item.kind === 'gift') {
            const div = document.createElement('div');
            div.className = 'danmaku-item item-gift';
            div.appendChild(
                buildPreviewIdentity(item, {
                    extraBadge: { className: 'event-badge badge-gift', text: '🎁' },
                })
            );
            appendSpan(div, 'event-action', '送出了');
            appendSpan(div, 'event-highlight', item.gift_name || '小花花');
            appendSpan(div, 'gift-combo-count', `× ${item.num || 1}`);
            const cny = Dambo.utils.formatPrice(item.price);
            if (cny) appendSpan(div, 'price-badge', cny);
            return div;
        }
        const div = document.createElement('div');
        div.className = 'danmaku-item item-chat';
        div.appendChild(buildPreviewIdentity(item, { showColon: true }));
        const content = document.createElement('span');
        content.className = 'danmaku-content';
        Dambo.utils.renderContent(content, item, { stickerClass: 'danmaku-sticker', emotClass: 'danmaku-emot' });
        div.appendChild(content);
        return div;
    }

    function renderPreview() {
        if (previewPinBarEl) {
            previewPinBarEl.replaceChildren();
            const pins = previewPinned.slice(0, draftConfig.max_pin_cards);
            if (draftConfig.max_pin_cards === 0 || pins.length === 0) {
                previewPinBarEl.classList.add('hidden');
            } else {
                previewPinBarEl.classList.remove('hidden');
                pins.forEach((item) => {
                    const isGuard = item.kind === 'guard';
                    const guardInfo = isGuard ? Dambo.utils.formatGuard(item) : null;
                    const card = document.createElement('div');
                    card.className = `sc-pin-card ${isGuard ? 'kind-guard' : 'kind-sc'}`;
                    const header = document.createElement('div');
                    header.className = 'sc-pin-header';
                    header.appendChild(buildPreviewIdentity(item, { showAvatar: true }));
                    const cnyText = Dambo.utils.formatPrice(item.price);
                    const badgeText = isGuard
                        ? (cnyText ? `${guardInfo.badgeLabel} ${cnyText}` : guardInfo.badgeLabel)
                        : `SC ${cnyText || '¥30'}`;
                    appendSpan(header, 'price-badge price-sc', badgeText);
                    card.appendChild(header);
                    const bodyText = isGuard ? guardInfo.summaryText : (item.content || '');
                    if (bodyText) {
                        const body = document.createElement('div');
                        body.className = 'sc-pin-body';
                        body.textContent = bodyText;
                        card.appendChild(body);
                    }
                    const track = document.createElement('div');
                    track.className = 'sc-pin-progress-track';
                    const bar = document.createElement('div');
                    bar.className = 'sc-pin-progress-bar';
                    bar.style.transform = 'scaleX(0.68)';
                    track.appendChild(bar);
                    card.appendChild(track);
                    previewPinBarEl.appendChild(card);
                });
            }
        }

        if (previewContainerEl) {
            while (previewItems.length > draftConfig.max_items) previewItems.shift();
            previewContainerEl.replaceChildren();
            const frag = document.createDocumentFragment();
            previewItems.forEach((item) => frag.appendChild(buildPreviewRow(item)));
            previewContainerEl.appendChild(frag);
            previewContainerEl.scrollTop = previewContainerEl.scrollHeight;
        }

        if (previewEnterDockEl) {
            previewEnterDockEl.replaceChildren();
            if (draftConfig.show_enter && previewEnterItem) {
                const row = document.createElement('div');
                row.className = 'item-enter';
                row.appendChild(buildPreviewIdentity(previewEnterItem, { showAvatar: true }));
                appendSpan(row, 'event-action', Dambo.utils.formatInteract(previewEnterItem).summaryText);
                previewEnterDockEl.appendChild(row);
            }
        }
    }

    function seedInitialPreview() {
        previewItems.length = 0;
        previewPinned.length = 0;
        const scSample = {
            kind: 'superchat',
            uname: '夜航老板',
            face: SAMPLE_AVATARS[0],
            medal_name: '星光团',
            medal_level: 28,
            guard_level: 1,
            price: 30000,
            content: '加油直播！新样式看着特别舒服！',
        };
        previewPinned.push(scSample);
        SAMPLE_CHAT_MESSAGES.forEach((m) => previewItems.push(Object.assign({}, m)));
        previewItems.push({
            kind: 'gift',
            uname: '星见小夜',
            face: SAMPLE_AVATARS[1],
            medal_name: '星光团',
            medal_level: 24,
            gift_name: '小花花',
            num: 6,
            price: 600,
        });
        previewItems.push({
            kind: 'guard',
            uname: '月光舰长',
            face: SAMPLE_AVATARS[2],
            medal_name: '星光团',
            medal_level: 21,
            guard_level: 3,
            price: 198000,
            content: '开通了舰长',
        });
        previewEnterItem = {
            kind: 'enter',
            uname: '新来的小伙伴',
            face: SAMPLE_AVATARS[0],
            medal_name: '星光团',
            medal_level: 12,
            content: '进入了直播间',
        };
        renderPreview();
    }

    function syncFormFromDraft() {
        selFontFamilyEl.value = draftConfig.font_family;
        fieldCustomFontEl.classList.toggle('hidden', draftConfig.font_family !== 'custom');
        if (inpCustomFontEl.value !== draftConfig.custom_font) {
            inpCustomFontEl.value = draftConfig.custom_font;
        }
        btnWeightNormalEl.classList.toggle('active', draftConfig.font_weight !== 'bold');
        btnWeightBoldEl.classList.toggle('active', draftConfig.font_weight === 'bold');

        btnNameIdentityEl.classList.toggle('active', draftConfig.name_color_mode !== 'custom');
        btnNameCustomEl.classList.toggle('active', draftConfig.name_color_mode === 'custom');
        fieldNameColorEl.classList.toggle('is-dimmed', draftConfig.name_color_mode !== 'custom');

        inpTextColorEl.value = draftConfig.text_color;
        setText('val-text-color', draftConfig.text_color);
        inpNameColorEl.value = draftConfig.name_color;
        setText('val-name-color', draftConfig.name_color);
        inpStrokeColorEl.value = draftConfig.stroke_color;
        setText('val-stroke-color', draftConfig.stroke_color);

        inpStrokeStrengthEl.value = String(draftConfig.stroke_strength);
        setText('val-stroke-strength', Number(draftConfig.stroke_strength).toFixed(2));
        inpFontScaleEl.value = String(draftConfig.font_scale);
        setText('val-font-scale', Number(draftConfig.font_scale).toFixed(2) + 'x');
        inpSpacingScaleEl.value = String(draftConfig.spacing_scale);
        setText('val-spacing-scale', Number(draftConfig.spacing_scale).toFixed(2) + 'x');
        inpBgOpacityEl.value = String(draftConfig.bg_opacity);
        setText('val-bg-opacity', Number(draftConfig.bg_opacity).toFixed(2));

        inpMaxItemsEl.value = String(draftConfig.max_items);
        setText('val-max-items', String(draftConfig.max_items));
        inpMaxPinCardsEl.value = String(draftConfig.max_pin_cards);
        setText('val-max-pin-cards', String(draftConfig.max_pin_cards));
        inpEnterTtlEl.value = String(draftConfig.enter_ttl_ms);
        setText('val-enter-ttl', draftConfig.enter_ttl_ms + 'ms');

        chkShowAvatarEl.checked = Boolean(draftConfig.show_avatar);
        chkShowMedalEl.checked = Boolean(draftConfig.show_medal);
        chkShowEnterEl.checked = Boolean(draftConfig.show_enter);
        chkShowLikeEl.checked = Boolean(draftConfig.show_like);

        document.querySelectorAll('[data-badge]').forEach((badgeEl) => {
            const key = badgeEl.getAttribute('data-badge');
            const show = Boolean(key && (overriddenKeys.has(key) || dirtyKeys.has(key)));
            badgeEl.textContent = t('badge_override');
            badgeEl.classList.toggle('hidden', !show);
        });

        if (dirtyDotEl) {
            dirtyDotEl.classList.toggle('hidden', dirtyKeys.size === 0);
        }
        applyPreviewStyles();
    }

    function updateDraftField(key, nextVal, rerenderDom) {
        if (draftConfig[key] === nextVal) return;
        draftConfig[key] = nextVal;
        dirtyKeys.add(key);
        syncFormFromDraft();
        if (rerenderDom) renderPreview();
    }

    function renderSceneSelect() {
        if (!sceneSelectEl) return;
        sceneSelectEl.replaceChildren();
        if (liveScenes.length === 0) {
            const opt = document.createElement('option');
            opt.value = '0';
            opt.textContent = t('scene_empty');
            sceneSelectEl.appendChild(opt);
            sceneSelectEl.disabled = true;
            if (btnCopyLockedEl) btnCopyLockedEl.disabled = true;
            setText('preview-scene-pill', t('scene_empty'));
            return;
        }
        sceneSelectEl.disabled = false;
        if (btnCopyLockedEl) btnCopyLockedEl.disabled = false;
        liveScenes.forEach((s) => {
            const opt = document.createElement('option');
            opt.value = String(s.id);
            opt.textContent = formatSceneLabelWithKey(s);
            if (Number(s.id) === Number(editingSceneId)) opt.selected = true;
            sceneSelectEl.appendChild(opt);
        });
        const matched = findSceneByRef(editingSceneId);
        setText('preview-scene-pill', matched ? formatSceneLabelWithKey(matched) : t('scene_empty'));
    }

    function applyLocale(nextLocale, persist) {
        locale = normalizeLocale(nextLocale);
        if (persist) {
            try {
                window.localStorage && window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
            } catch (_) {}
        }
        document.documentElement.lang = locale;
        document.title = t('page_title');
        if (localeSelectEl && localeSelectEl.value !== locale) {
            localeSelectEl.value = locale;
        }
        setText('ui-brand-title', t('brand_title'));
        setText('ui-scene-label', t('scene_label'));
        setText('btn-copy-locked-url', t('btn_copy_locked'));
        setText('btn-copy-follow-url', t('btn_copy_follow'));
        setText('btn-reset-scene', t('btn_reset'));
        setText('ui-save-btn-text', saving ? t('btn_saving') : t('btn_save'));

        setText('ui-preview-title', t('preview_title'));
        setText('btn-bg-checker', t('bg_checker'));
        setText('btn-bg-dark', t('bg_dark'));
        setText('btn-bg-light', t('bg_light'));
        setText('btn-clear-preview', t('btn_clear_preview'));
        if (testInputEl) testInputEl.placeholder = t('test_placeholder');
        setText('btn-send-test-chat', t('btn_test_chat'));
        setText('btn-send-test-sc', t('btn_test_sc'));
        setText('btn-send-test-guard', t('btn_test_guard'));
        setText('btn-send-test-enter', t('btn_test_enter'));

        setText('ui-sec-typo', t('sec_typo'));
        setText('ui-lbl-font-family', t('lbl_font_family'));
        setText('opt-font-system', t('font_system'));
        setText('opt-font-sans', t('font_sans'));
        setText('opt-font-rounded', t('font_rounded'));
        setText('opt-font-serif', t('font_serif'));
        setText('opt-font-mono', t('font_mono'));
        setText('opt-font-custom', t('font_custom'));
        setText('ui-lbl-custom-font', t('lbl_custom_font'));
        if (inpCustomFontEl) inpCustomFontEl.placeholder = t('ph_custom_font');
        setText('ui-lbl-font-weight', t('lbl_font_weight'));
        setText('btn-weight-normal', t('weight_normal'));
        setText('btn-weight-bold', t('weight_bold'));

        setText('ui-sec-colors', t('sec_colors'));
        setText('ui-lbl-name-color-mode', t('lbl_name_color_mode'));
        setText('btn-name-identity', t('name_identity'));
        setText('btn-name-custom', t('name_custom'));
        setText('ui-lbl-text-color', t('lbl_text_color'));
        setText('ui-lbl-name-color', t('lbl_name_color'));
        setText('ui-lbl-stroke-color', t('lbl_stroke_color'));
        setText('ui-lbl-stroke-strength', t('lbl_stroke_strength'));

        setText('ui-sec-scale', t('sec_scale'));
        setText('ui-lbl-font-scale', t('lbl_font_scale'));
        setText('ui-lbl-spacing-scale', t('lbl_spacing_scale'));
        setText('ui-lbl-bg-opacity', t('lbl_bg_opacity'));

        setText('ui-sec-events', t('sec_events'));
        setText('ui-lbl-max-items', t('lbl_max_items'));
        setText('ui-lbl-max-pin-cards', t('lbl_max_pin_cards'));
        setText('ui-lbl-enter-ttl', t('lbl_enter_ttl'));
        setText('ui-lbl-show-avatar', t('lbl_show_avatar'));
        setText('ui-lbl-show-medal', t('lbl_show_medal'));
        setText('ui-lbl-show-enter', t('lbl_show_enter'));
        setText('ui-lbl-show-like', t('lbl_show_like'));

        setText('ui-auth-title', t('auth_title'));
        setText('ui-auth-desc', t('auth_desc'));
        if (authTokenInputEl) authTokenInputEl.placeholder = t('auth_placeholder');
        setText('btn-auth-cancel', t('auth_cancel'));
        setText('btn-auth-submit', t('auth_submit'));

        renderSceneSelect();
        syncFormFromDraft();
    }

    function openAuthModal(retryFn) {
        pendingAuthRetry = retryFn;
        if (authErrorEl) {
            authErrorEl.textContent = '';
            authErrorEl.classList.add('hidden');
        }
        if (authTokenInputEl) authTokenInputEl.value = '';
        if (authModalEl) authModalEl.classList.remove('hidden');
        if (authTokenInputEl) authTokenInputEl.focus();
    }

    function closeAuthModal() {
        pendingAuthRetry = null;
        if (authModalEl) authModalEl.classList.add('hidden');
    }

    function loadSceneConfig(sceneId) {
        editingSceneId = Number(sceneId || 0);
        updateUrlSceneParam(editingSceneId);
        renderSceneSelect();

        return Dambo.config.getEntryForScene(editingSceneId).then(
            (entries) => {
                const map = entries && typeof entries === 'object' ? entries : {};
                draftConfig = Object.assign({}, DEFAULTS);
                overriddenKeys = new Set();
                dirtyKeys = new Set();

                CONFIG_KEYS.forEach((k) => {
                    const entry = map[k];
                    if (entry && entry.value !== undefined && entry.value !== null) {
                        if (k === 'font_family') {
                            draftConfig[k] = (entry.value in FONT_STACKS || entry.value === 'custom') ? entry.value : 'system';
                        } else if (k === 'custom_font') {
                            draftConfig[k] = String(entry.value);
                        } else if (k === 'font_weight') {
                            draftConfig[k] = entry.value === 'bold' ? 'bold' : 'normal';
                        } else if (k === 'name_color_mode') {
                            draftConfig[k] = entry.value === 'custom' ? 'custom' : 'identity';
                        } else if (k === 'text_color' || k === 'name_color' || k === 'stroke_color') {
                            draftConfig[k] = normalizeHexColor(entry.value, DEFAULTS[k]);
                        } else if (k === 'show_avatar' || k === 'show_medal' || k === 'show_enter' || k === 'show_like') {
                            draftConfig[k] = Boolean(entry.value);
                        } else {
                            draftConfig[k] = Number(entry.value);
                        }
                        if (entry.is_overridden) overriddenKeys.add(k);
                    }
                });
                syncFormFromDraft();
                renderPreview();
            },
            (err) => {
                showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
            }
        );
    }

    function saveDraftToScene() {
        if (saving) return;
        const payload = {};
        CONFIG_KEYS.forEach((k) => {
            if (dirtyKeys.has(k) || overriddenKeys.has(k) || editingSceneId === 0) {
                payload[k] = draftConfig[k];
            }
        });
        if (Object.keys(payload).length === 0) {
            CONFIG_KEYS.forEach((k) => {
                payload[k] = draftConfig[k];
            });
        }
        saving = true;
        btnSaveEl.disabled = true;
        setText('ui-save-btn-text', t('btn_saving'));

        const sceneLabel = formatSceneName(findSceneByRef(editingSceneId));
        Dambo.config.setForScene(editingSceneId, payload).then(
            () => {
                saving = false;
                btnSaveEl.disabled = false;
                setText('ui-save-btn-text', t('btn_save'));
                dirtyKeys.forEach((k) => overriddenKeys.add(k));
                dirtyKeys.clear();
                syncFormFromDraft();
                showToast(t('toast_saved', { scene: sceneLabel }), 'ok');
            },
            (err) => {
                saving = false;
                btnSaveEl.disabled = false;
                setText('ui-save-btn-text', t('btn_save'));
                if (err && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
                    openAuthModal(() => saveDraftToScene());
                    return;
                }
                showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
            }
        );
    }

    function resetCurrentScene() {
        if (!window.confirm(t('confirm_reset'))) return;
        const sceneLabel = formatSceneName(findSceneByRef(editingSceneId));
        const resetPromise = editingSceneId > 0
            ? Promise.resolve().then(() => {
                const ref = sceneUrlKey(findSceneByRef(editingSceneId)) || String(editingSceneId);
                return Dambo.config.reset ? (async () => {
                    // Clear via SDK: update URL temporarily or call per-scene reset
                    const url = new URL(window.location.href);
                    url.searchParams.set('scene', ref);
                    window.history.replaceState(null, '', url.pathname + url.search);
                    return Dambo.config.reset();
                })() : Promise.resolve();
            })
            : Dambo.config.reset();

        resetPromise.then(
            () => {
                showToast(t('toast_reset_ok', { scene: sceneLabel }), 'ok');
                return loadSceneConfig(editingSceneId);
            },
            (err) => {
                if (err && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
                    openAuthModal(() => resetCurrentScene());
                    return;
                }
                showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
            }
        );
    }

    function copyTextToClipboard(text) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text);
        }
        return new Promise((resolve, reject) => {
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                const ok = document.execCommand('copy');
                ta.remove();
                if (ok) resolve();
                else reject(new Error('copy failed'));
            } catch (e) {
                reject(e);
            }
        });
    }

    function wireEvents() {
        localeSelectEl.addEventListener('change', () => applyLocale(localeSelectEl.value, true));

        sceneSelectEl.addEventListener('change', () => {
            const nextId = Number(sceneSelectEl.value || 0);
            if (nextId === editingSceneId) return;
            if (dirtyKeys.size > 0 && !window.confirm(t('confirm_unsaved'))) {
                sceneSelectEl.value = String(editingSceneId);
                return;
            }
            loadSceneConfig(nextId);
        });

        btnCopyLockedEl.addEventListener('click', () => {
            const matched = findSceneByRef(editingSceneId);
            const rel = Dambo.scene.appendToUrl('/transparent-danmu/', matched ? sceneUrlKey(matched) : editingSceneId);
            const fullUrl = new URL(rel, window.location.origin).href;
            copyTextToClipboard(fullUrl)
                .then(() => showToast(t('toast_copied', { url: fullUrl }), 'ok'))
                .catch(() => showToast(t('toast_copy_failed'), 'warn'));
        });

        btnCopyFollowEl.addEventListener('click', () => {
            const fullUrl = new URL('/transparent-danmu/', window.location.origin).href;
            copyTextToClipboard(fullUrl)
                .then(() => showToast(t('toast_copied', { url: fullUrl }), 'ok'))
                .catch(() => showToast(t('toast_copy_failed'), 'warn'));
        });

        btnResetEl.addEventListener('click', resetCurrentScene);
        btnSaveEl.addEventListener('click', saveDraftToScene);

        document.querySelectorAll('[data-pbg]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.getAttribute('data-pbg') || 'checker';
                document.querySelectorAll('[data-pbg]').forEach((b) => b.classList.toggle('active', b === btn));
                previewFrameEl.className = 'preview-frame bg-' + mode;
            });
        });

        btnClearPreviewEl.addEventListener('click', () => {
            previewItems.length = 0;
            previewPinned.length = 0;
            previewEnterItem = null;
            renderPreview();
        });

        testFormEl.addEventListener('submit', (e) => {
            e.preventDefault();
            const customText = String(testInputEl.value || '').trim();
            const tpl = SAMPLE_CHAT_MESSAGES[sampleCursor % SAMPLE_CHAT_MESSAGES.length];
            sampleCursor += 1;
            const item = Object.assign({}, tpl);
            if (customText) {
                item.content = customText;
                delete item.emots;
                testInputEl.value = '';
            }
            previewItems.push(item);
            renderPreview();
        });

        btnTestScEl.addEventListener('click', () => {
            const sc = {
                kind: 'superchat',
                uname: '热心老板',
                face: SAMPLE_AVATARS[sampleCursor % SAMPLE_AVATARS.length],
                medal_name: '星光团',
                medal_level: 30,
                guard_level: 1,
                price: 50000,
                content: '测试 SC 醒目留言：字体和描边清晰度检查！',
            };
            sampleCursor += 1;
            previewPinned.unshift(sc);
            previewItems.push(sc);
            renderPreview();
        });

        btnTestGuardEl.addEventListener('click', () => {
            const g = {
                kind: 'guard',
                uname: '星辰守护者',
                face: SAMPLE_AVATARS[sampleCursor % SAMPLE_AVATARS.length],
                medal_name: '星光团',
                medal_level: 26,
                guard_level: 3,
                price: 198000,
                content: '开通了舰长',
            };
            sampleCursor += 1;
            previewPinned.unshift(g);
            previewItems.push(g);
            renderPreview();
        });

        btnTestEnterEl.addEventListener('click', () => {
            previewEnterItem = {
                kind: 'enter',
                uname: '围观路人_' + ((sampleCursor % 90) + 10),
                face: SAMPLE_AVATARS[sampleCursor % SAMPLE_AVATARS.length],
                medal_name: '星光团',
                medal_level: 14,
                content: '进入了直播间',
            };
            sampleCursor += 1;
            renderPreview();
        });

        selFontFamilyEl.addEventListener('change', () => updateDraftField('font_family', selFontFamilyEl.value, false));
        inpCustomFontEl.addEventListener('input', () => updateDraftField('custom_font', inpCustomFontEl.value, false));
        btnWeightNormalEl.addEventListener('click', () => updateDraftField('font_weight', 'normal', false));
        btnWeightBoldEl.addEventListener('click', () => updateDraftField('font_weight', 'bold', false));

        btnNameIdentityEl.addEventListener('click', () => updateDraftField('name_color_mode', 'identity', false));
        btnNameCustomEl.addEventListener('click', () => updateDraftField('name_color_mode', 'custom', false));
        inpTextColorEl.addEventListener('input', () => updateDraftField('text_color', normalizeHexColor(inpTextColorEl.value, DEFAULTS.text_color), false));
        inpNameColorEl.addEventListener('input', () => updateDraftField('name_color', normalizeHexColor(inpNameColorEl.value, DEFAULTS.name_color), false));
        inpStrokeColorEl.addEventListener('input', () => updateDraftField('stroke_color', normalizeHexColor(inpStrokeColorEl.value, DEFAULTS.stroke_color), false));
        inpStrokeStrengthEl.addEventListener('input', () => updateDraftField('stroke_strength', clampNum(inpStrokeStrengthEl.value, 0, 4, DEFAULTS.stroke_strength), false));

        inpFontScaleEl.addEventListener('input', () => updateDraftField('font_scale', clampNum(inpFontScaleEl.value, 0.5, 2.5, DEFAULTS.font_scale), false));
        inpSpacingScaleEl.addEventListener('input', () => updateDraftField('spacing_scale', clampNum(inpSpacingScaleEl.value, 0.4, 2.5, DEFAULTS.spacing_scale), false));
        inpBgOpacityEl.addEventListener('input', () => updateDraftField('bg_opacity', clampNum(inpBgOpacityEl.value, 0, 1, DEFAULTS.bg_opacity), false));

        inpMaxItemsEl.addEventListener('input', () => updateDraftField('max_items', Math.round(clampNum(inpMaxItemsEl.value, 10, 200, DEFAULTS.max_items)), true));
        inpMaxPinCardsEl.addEventListener('input', () => updateDraftField('max_pin_cards', Math.round(clampNum(inpMaxPinCardsEl.value, 0, 10, DEFAULTS.max_pin_cards)), true));
        inpEnterTtlEl.addEventListener('input', () => updateDraftField('enter_ttl_ms', Math.round(clampNum(inpEnterTtlEl.value, 1000, 15000, DEFAULTS.enter_ttl_ms)), false));

        chkShowAvatarEl.addEventListener('change', () => updateDraftField('show_avatar', chkShowAvatarEl.checked, true));
        chkShowMedalEl.addEventListener('change', () => updateDraftField('show_medal', chkShowMedalEl.checked, true));
        chkShowEnterEl.addEventListener('change', () => updateDraftField('show_enter', chkShowEnterEl.checked, true));
        chkShowLikeEl.addEventListener('change', () => updateDraftField('show_like', chkShowLikeEl.checked, false));

        $('btn-auth-cancel').addEventListener('click', closeAuthModal);
        authFormEl.addEventListener('submit', (e) => {
            e.preventDefault();
            const token = String(authTokenInputEl.value || '').trim();
            if (!token) return;
            Dambo.plugin.unlockManage(token).then(
                () => {
                    const retry = pendingAuthRetry;
                    closeAuthModal();
                    if (typeof retry === 'function') retry();
                },
                (err) => {
                    if (authErrorEl) {
                        authErrorEl.textContent = t('auth_failed', { error: err?.message || String(err) });
                        authErrorEl.classList.remove('hidden');
                    }
                }
            );
        });
    }

    function bootstrap() {
        applyLocale(locale, false);
        seedInitialPreview();
        wireEvents();

        Dambo.scene.list().then(
            (data) => {
                liveScenes = (data && Array.isArray(data.scenes) ? data.scenes : []).filter((s) => Number(s.id) > 0);
                const urlRef = Dambo.utils.getQueryParam('scene', '');
                const byUrl = findSceneByRef(urlRef);
                const activeId = Number((data && data.active_scene) || 0);
                const byActive = findSceneByRef(activeId);
                const targetScene = byUrl || byActive || liveScenes[0] || null;
                return loadSceneConfig(targetScene ? targetScene.id : 0);
            },
            () => loadSceneConfig(0)
        );
    }

    bootstrap();
})();
