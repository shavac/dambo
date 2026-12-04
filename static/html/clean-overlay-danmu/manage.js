(function () {
    'use strict';

    const LOCALE_STORAGE_KEY = 'dambo_admin_locale';

    const DEFAULTS = {
        align: 'right',
        font_size: 22,
        meta_font_size: 13,
        text_color: '#ffffff',
        meta_color: '#ffffff',
        stroke_width: 2.5,
        stroke_color: '#0f172a',
        line_height: 1.35,
        item_gap: 14,
        show_avatar: true,
        show_medal: true,
        show_guard: true,
        max_items: 25,
        fade_height: 96,
        sticker_size: 96,
    };

    const CONFIG_KEYS = Object.keys(DEFAULTS);

    const I18N = {
        'zh-CN': {
            page_title: '无框浮层弹幕 · 参数配置与实时预览',
            brand_title: '无框浮层弹幕',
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
            btn_send_text: '发送测试弹幕',
            btn_send_sticker: '发送测试大图表情',
            sec_layout: '排版与对齐',
            lbl_align: '对齐方向',
            align_right: '右对齐（默认）',
            align_left: '左对齐',
            lbl_item_gap: '条目间距 (px)',
            lbl_line_height: '正文行高',
            lbl_max_items: '最大同屏条数',
            lbl_fade_height: '顶部渐隐高度 (px)',
            sec_typo: '字体与描边',
            lbl_font_size: '弹幕正文字号 (px)',
            lbl_meta_font_size: '身份栏字号 (px)',
            lbl_stroke_width: '描边粗细 (px)',
            lbl_text_color: '正文颜色',
            lbl_meta_color: '用户名色',
            lbl_stroke_color: '描边颜色',
            lbl_sticker_size: '大图表情尺寸 (px)',
            sec_identity: '身份元素显隐',
            lbl_show_avatar: '显示用户头像',
            lbl_show_medal: '显示粉丝勋章',
            lbl_show_guard: '显示舰长等级图标',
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
            page_title: 'Clean Overlay Danmaku · Settings & Live Preview',
            brand_title: 'Clean Overlay Danmaku',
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
            test_placeholder: 'Type test danmaku (leave empty for random sample)…',
            btn_send_text: 'Send Test Text',
            btn_send_sticker: 'Send Test Sticker',
            sec_layout: 'Alignment & Layout',
            lbl_align: 'Alignment',
            align_right: 'Right (Default)',
            align_left: 'Left',
            lbl_item_gap: 'Item Gap (px)',
            lbl_line_height: 'Line Height',
            lbl_max_items: 'Max Items',
            lbl_fade_height: 'Top Fade Height (px)',
            sec_typo: 'Typography & Stroke',
            lbl_font_size: 'Body Font Size (px)',
            lbl_meta_font_size: 'Identity Font Size (px)',
            lbl_stroke_width: 'Stroke Width (px)',
            lbl_text_color: 'Body Color',
            lbl_meta_color: 'Name Color',
            lbl_stroke_color: 'Stroke Color',
            lbl_sticker_size: 'Sticker Size (px)',
            sec_identity: 'Identity Visibility',
            lbl_show_avatar: 'Show Avatar',
            lbl_show_medal: 'Show Fan Medal',
            lbl_show_guard: 'Show Guard Badge',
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
            page_title: 'フレームレス弾幕 · 設定とリアルタイムプレビュー',
            brand_title: 'フレームレス弾幕',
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
            btn_send_text: 'テスト弾幕送信',
            btn_send_sticker: '大型スタンプ送信',
            sec_layout: '配置・レイアウト',
            lbl_align: '揃え方向',
            align_right: '右揃え（既定）',
            align_left: '左揃え',
            lbl_item_gap: 'アイテム間隔 (px)',
            lbl_line_height: '行間',
            lbl_max_items: '最大表示件数',
            lbl_fade_height: '上部フェード高さ (px)',
            sec_typo: '文字・縁取り',
            lbl_font_size: '本文サイズ (px)',
            lbl_meta_font_size: 'ユーザー情報サイズ (px)',
            lbl_stroke_width: '縁取り太さ (px)',
            lbl_text_color: '本文色',
            lbl_meta_color: 'ユーザー名色',
            lbl_stroke_color: '縁取り色',
            lbl_sticker_size: 'スタンプサイズ (px)',
            sec_identity: 'ユーザー情報の表示',
            lbl_show_avatar: 'アバターを表示',
            lbl_show_medal: 'ファンバッジを表示',
            lbl_show_guard: '艦長アイコンを表示',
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
        makeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#6366f1"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'
        ),
        makeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f472b6"/><stop offset="100%" stop-color="#fb7185"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'
        ),
        makeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#34d399"/><stop offset="100%" stop-color="#0ea5e9"/></linearGradient></defs><circle cx="32" cy="32" r="32" fill="url(#g)"/><circle cx="32" cy="25" r="11" fill="#fff" opacity="0.92"/><path d="M14 55c3-11 11-16 18-16s15 5 18 16" fill="#fff" opacity="0.92"/></svg>'
        ),
    ];

    const SAMPLE_INLINE_EMOT = makeSvgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#facc15" stroke="#0f172a" stroke-width="3"/><circle cx="17" cy="20" r="3.2" fill="#0f172a"/><circle cx="31" cy="20" r="3.2" fill="#0f172a"/><path d="M14 29c3 6 17 6 20 0" fill="none" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/></svg>'
    );

    const SAMPLE_STICKERS = [
        makeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#38bdf8" stroke="#0f172a" stroke-width="5"/><circle cx="48" cy="52" r="7" fill="#0f172a"/><circle cx="92" cy="52" r="7" fill="#0f172a"/><path d="M44 74c10 14 42 14 52 0" fill="none" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/><text x="70" y="31" text-anchor="middle" font-family="sans-serif" font-size="16" font-weight="900" fill="#ffffff" stroke="#0f172a" stroke-width="3" paint-order="stroke">打CALL!</text></svg>'
        ),
        makeSvgDataUri(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120"><rect x="6" y="10" width="128" height="100" rx="22" fill="#f472b6" stroke="#0f172a" stroke-width="5"/><path d="M70 90 C38 66 28 46 44 33 C55 24 66 32 70 42 C74 32 85 24 96 33 C112 46 102 66 70 90 Z" fill="#fef08a" stroke="#0f172a" stroke-width="4"/></svg>'
        ),
    ];

    const SAMPLE_MESSAGES = [
        {
            kind: 'chat',
            uname: '星见小夜',
            face: SAMPLE_AVATARS[0],
            medal_name: '星光团',
            medal_level: 24,
            guard_level: 3,
            content: '晚上好呀！今天的新立绘和背景超搭的 [比心]',
            emots: { '[比心]': SAMPLE_INLINE_EMOT },
        },
        {
            kind: 'chat',
            uname: 'Mikan_2048',
            face: SAMPLE_AVATARS[1],
            medal_name: '星光团',
            medal_level: 31,
            guard_level: 2,
            content: '无框描边字在浅色画面上也很清楚！！888888 ✨',
        },
        {
            kind: 'chat',
            uname: '夜航舰长',
            face: SAMPLE_AVATARS[2],
            medal_name: '夜航',
            medal_level: 16,
            guard_level: 1,
            content: '测试长文本折行与特殊符号：A+B=C / 100% <OK> #Dambo [比心]',
            emots: { '[比心]': SAMPLE_INLINE_EMOT },
        },
        {
            kind: 'chat',
            uname: '摸鱼路人甲',
            face: SAMPLE_AVATARS[0],
            medal_name: '',
            medal_level: 0,
            guard_level: 0,
            content: '前排打卡，今天打算玩什么游戏？',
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
    let stickerCursor = 0;
    const previewItems = [];

    const $ = function (id) {
        return document.getElementById(id);
    };

    const sceneSelectEl = $('scene-select');
    const btnCopyLockedEl = $('btn-copy-locked-url');
    const btnCopyFollowEl = $('btn-copy-follow-url');
    const localeSelectEl = $('locale-select');
    const btnResetEl = $('btn-reset-scene');
    const btnSaveEl = $('btn-save-sync');
    const dirtyDotEl = $('save-dirty-dot');

    const previewScenePillEl = $('preview-scene-pill');
    const previewFrameEl = $('preview-frame');
    const previewViewportEl = $('preview-viewport');
    const previewListEl = $('preview-list');
    const btnClearPreviewEl = $('btn-clear-preview');
    const testFormEl = $('test-danmu-form');
    const testInputEl = $('test-danmu-input');
    const btnSendStickerEl = $('btn-send-test-sticker');

    const btnAlignRightEl = $('btn-align-right');
    const btnAlignLeftEl = $('btn-align-left');
    const inpItemGapEl = $('inp-item-gap');
    const inpLineHeightEl = $('inp-line-height');
    const inpMaxItemsEl = $('inp-max-items');
    const inpFadeHeightEl = $('inp-fade-height');
    const inpFontSizeEl = $('inp-font-size');
    const inpMetaFontSizeEl = $('inp-meta-font-size');
    const inpStrokeWidthEl = $('inp-stroke-width');
    const inpTextColorEl = $('inp-text-color');
    const inpMetaColorEl = $('inp-meta-color');
    const inpStrokeColorEl = $('inp-stroke-color');
    const inpStickerSizeEl = $('inp-sticker-size');
    const chkShowAvatarEl = $('chk-show-avatar');
    const chkShowMedalEl = $('chk-show-medal');
    const chkShowGuardEl = $('chk-show-guard');

    const authModalEl = $('auth-modal');
    const authFormEl = $('auth-form');
    const authTokenInputEl = $('auth-token-input');
    const authErrorEl = $('auth-error-text');
    const toastEl = $('toast');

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
        }, 3000);
    }

    function clampNum(raw, min, max, fallback) {
        const n = Number(raw);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    }

    function normalizeHexColor(raw, fallback) {
        const str = String(raw || '').trim();
        if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(str)) {
            if (str.length === 4) {
                return (
                    '#' +
                    str[1] +
                    str[1] +
                    str[2] +
                    str[2] +
                    str[3] +
                    str[3]
                ).toLowerCase();
            }
            return str.toLowerCase();
        }
        return fallback;
    }

    function buildStrokeShadow(widthPx, color) {
        const w = Math.max(0, Number(widthPx) || 0);
        if (w <= 0.05) {
            return '0 1px 3px rgba(0, 0, 0, 0.45)';
        }
        const r = Math.min(6, Math.max(1, w * 0.85));
        const d = (r * 0.72).toFixed(2);
        const rStr = r.toFixed(2);
        return [
            `${rStr}px 0 0 ${color}`,
            `-${rStr}px 0 0 ${color}`,
            `0 ${rStr}px 0 ${color}`,
            `0 -${rStr}px 0 ${color}`,
            `${d}px ${d}px 0 ${color}`,
            `-${d}px ${d}px 0 ${color}`,
            `${d}px -${d}px 0 ${color}`,
            `-${d}px -${d}px 0 ${color}`,
            `0 ${Math.round(w + 2)}px ${Math.round(w * 2 + 4)}px rgba(0, 0, 0, 0.55)`,
        ].join(', ');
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
            return (
                liveScenes.find(function (s) {
                    return Number(s.id) === num;
                }) || null
            );
        }
        const lower = raw.toLowerCase();
        return (
            liveScenes.find(function (s) {
                const slug = String(s.slug || '').trim().toLowerCase();
                const uk = String(s.url_key || '').trim().toLowerCase();
                return slug === lower || uk === lower;
            }) || null
        );
    }

    function formatSceneName(scene) {
        if (!scene) return t('scene_empty');
        if (
            scene.preset_key === 'chat' ||
            scene.preset_key === 'game' ||
            scene.preset_key === 'singing' ||
            scene.preset_key === 'watch'
        ) {
            return t('scene_preset_' + scene.preset_key);
        }
        return scene.name || '#' + scene.id;
    }

    function formatSceneLabelWithKey(scene) {
        if (!scene) return t('scene_empty');
        const key = sceneUrlKey(scene);
        const name = formatSceneName(scene);
        return key ? name + ' (' + key + ')' : name;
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

    function setDirtyState() {
        const isDirty = dirtyKeys.size > 0;
        if (dirtyDotEl) {
            dirtyDotEl.classList.toggle('hidden', !isDirty);
        }
    }

    function applyPreviewStyles() {
        if (!previewViewportEl) return;
        const align = draftConfig.align === 'left' ? 'left' : 'right';
        previewViewportEl.classList.toggle('align-right', align === 'right');
        previewViewportEl.classList.toggle('align-left', align === 'left');
        previewViewportEl.classList.toggle('no-fade', draftConfig.fade_height <= 0);

        previewViewportEl.style.setProperty('--cod-font-size', draftConfig.font_size + 'px');
        previewViewportEl.style.setProperty('--cod-meta-size', draftConfig.meta_font_size + 'px');
        previewViewportEl.style.setProperty('--cod-text-color', draftConfig.text_color);
        previewViewportEl.style.setProperty('--cod-meta-color', draftConfig.meta_color);
        previewViewportEl.style.setProperty('--cod-stroke-width', draftConfig.stroke_width + 'px');
        previewViewportEl.style.setProperty('--cod-stroke-color', draftConfig.stroke_color);
        previewViewportEl.style.setProperty('--cod-line-height', String(draftConfig.line_height));
        previewViewportEl.style.setProperty('--cod-item-gap', draftConfig.item_gap + 'px');
        previewViewportEl.style.setProperty('--cod-fade-height', draftConfig.fade_height + 'px');
        previewViewportEl.style.setProperty('--cod-sticker-size', draftConfig.sticker_size + 'px');
        previewViewportEl.style.setProperty(
            '--cod-stroke-shadow',
            buildStrokeShadow(draftConfig.stroke_width, draftConfig.stroke_color)
        );
    }

    function guardIconForLevel(level) {
        const n = Number(level || 0);
        if (n === 1) return '👑';
        if (n === 2) return '⚓';
        if (n === 3) return '⛵';
        return '';
    }

    function buildPreviewElement(item) {
        const row = document.createElement('div');
        row.className = 'cod-item';

        const meta = document.createElement('div');
        meta.className = 'cod-meta';

        if (draftConfig.show_avatar) {
            const avatar = Dambo.utils.createAvatar(item, 'cod-avatar');
            meta.appendChild(avatar);
        }

        if (draftConfig.show_guard) {
            const guardLevel = Number(item.guard_level || 0);
            const guardName = Dambo.utils.guardLevelName(guardLevel);
            if (guardName && guardLevel >= 1 && guardLevel <= 3) {
                const guardBadge = document.createElement('span');
                guardBadge.className = 'cod-guard guard-level-' + guardLevel;
                guardBadge.textContent = guardIconForLevel(guardLevel) + ' ' + guardName;
                meta.appendChild(guardBadge);
            }
        }

        if (draftConfig.show_medal && item.medal_name) {
            const medalBadge = document.createElement('span');
            medalBadge.className = 'cod-medal';
            const mName = document.createElement('span');
            mName.textContent = String(item.medal_name);
            medalBadge.appendChild(mName);
            const mLvlNum = Number(item.medal_level || 0);
            if (mLvlNum > 0) {
                const mLvl = document.createElement('span');
                mLvl.className = 'cod-medal-lvl';
                mLvl.textContent = String(mLvlNum);
                medalBadge.appendChild(mLvl);
            }
            meta.appendChild(medalBadge);
        }

        const unameEl = document.createElement('span');
        unameEl.className = 'cod-uname';
        unameEl.textContent = String(item.uname || 'Viewer');
        meta.appendChild(unameEl);

        row.appendChild(meta);

        const body = document.createElement('div');
        body.className = item.emoticon ? 'cod-body is-sticker' : 'cod-body';
        Dambo.utils.renderContent(body, item, {
            stickerClass: 'cod-sticker',
            emotClass: 'cod-emot',
        });
        row.appendChild(body);
        return row;
    }

    function renderPreviewList() {
        if (!previewListEl) return;
        while (previewItems.length > draftConfig.max_items) {
            previewItems.shift();
        }
        previewListEl.replaceChildren();
        const frag = document.createDocumentFragment();
        for (let i = 0; i < previewItems.length; i++) {
            frag.appendChild(buildPreviewElement(previewItems[i]));
        }
        previewListEl.appendChild(frag);
        previewListEl.scrollTop = previewListEl.scrollHeight;
    }

    function pushPreviewItem(item) {
        previewItems.push(item);
        while (previewItems.length > draftConfig.max_items) {
            previewItems.shift();
        }
        if (!previewListEl) return;
        previewListEl.appendChild(buildPreviewElement(item));
        while (previewListEl.children.length > draftConfig.max_items) {
            previewListEl.removeChild(previewListEl.firstElementChild);
        }
        previewListEl.scrollTop = previewListEl.scrollHeight;
    }

    function seedInitialPreviewSamples() {
        previewItems.length = 0;
        for (let i = 0; i < SAMPLE_MESSAGES.length; i++) {
            previewItems.push(Object.assign({}, SAMPLE_MESSAGES[i]));
        }
        previewItems.push({
            kind: 'chat',
            uname: '星见小夜',
            face: SAMPLE_AVATARS[1],
            medal_name: '星光团',
            medal_level: 24,
            guard_level: 3,
            content: '[打CALL!]',
            emoticon: SAMPLE_STICKERS[0],
        });
        renderPreviewList();
    }

    function syncFormFromDraft() {
        btnAlignRightEl.classList.toggle('active', draftConfig.align !== 'left');
        btnAlignLeftEl.classList.toggle('active', draftConfig.align === 'left');

        inpItemGapEl.value = String(draftConfig.item_gap);
        setText('val-item-gap', draftConfig.item_gap + 'px');

        inpLineHeightEl.value = String(draftConfig.line_height);
        setText('val-line-height', Number(draftConfig.line_height).toFixed(2));

        inpMaxItemsEl.value = String(draftConfig.max_items);
        setText('val-max-items', String(draftConfig.max_items));

        inpFadeHeightEl.value = String(draftConfig.fade_height);
        setText('val-fade-height', draftConfig.fade_height + 'px');

        inpFontSizeEl.value = String(draftConfig.font_size);
        setText('val-font-size', draftConfig.font_size + 'px');

        inpMetaFontSizeEl.value = String(draftConfig.meta_font_size);
        setText('val-meta-font-size', draftConfig.meta_font_size + 'px');

        inpStrokeWidthEl.value = String(draftConfig.stroke_width);
        setText('val-stroke-width', Number(draftConfig.stroke_width).toFixed(1) + 'px');

        inpTextColorEl.value = draftConfig.text_color;
        setText('val-text-color', draftConfig.text_color);

        inpMetaColorEl.value = draftConfig.meta_color;
        setText('val-meta-color', draftConfig.meta_color);

        inpStrokeColorEl.value = draftConfig.stroke_color;
        setText('val-stroke-color', draftConfig.stroke_color);

        inpStickerSizeEl.value = String(draftConfig.sticker_size);
        setText('val-sticker-size', draftConfig.sticker_size + 'px');

        chkShowAvatarEl.checked = Boolean(draftConfig.show_avatar);
        chkShowMedalEl.checked = Boolean(draftConfig.show_medal);
        chkShowGuardEl.checked = Boolean(draftConfig.show_guard);

        document.querySelectorAll('[data-badge]').forEach(function (badgeEl) {
            const key = badgeEl.getAttribute('data-badge');
            const show = Boolean(key && (overriddenKeys.has(key) || dirtyKeys.has(key)));
            badgeEl.textContent = t('badge_override');
            badgeEl.classList.toggle('hidden', !show);
        });

        applyPreviewStyles();
        setDirtyState();
    }

    function updateDraftField(key, nextVal, rerenderList) {
        if (draftConfig[key] === nextVal) return;
        draftConfig[key] = nextVal;
        dirtyKeys.add(key);
        syncFormFromDraft();
        if (rerenderList) {
            renderPreviewList();
        }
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
        liveScenes.forEach(function (s) {
            const opt = document.createElement('option');
            opt.value = String(s.id);
            opt.textContent = formatSceneLabelWithKey(s);
            if (Number(s.id) === Number(editingSceneId)) {
                opt.selected = true;
            }
            sceneSelectEl.appendChild(opt);
        });
        const matched = findSceneByRef(editingSceneId);
        setText('preview-scene-pill', matched ? formatSceneLabelWithKey(matched) : t('scene_empty'));
    }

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
        setText('btn-send-test-text', t('btn_send_text'));
        setText('btn-send-test-sticker', t('btn_send_sticker'));

        setText('ui-sec-layout', t('sec_layout'));
        setText('ui-lbl-align', t('lbl_align'));
        setText('btn-align-right', t('align_right'));
        setText('btn-align-left', t('align_left'));
        setText('ui-lbl-item-gap', t('lbl_item_gap'));
        setText('ui-lbl-line-height', t('lbl_line_height'));
        setText('ui-lbl-max-items', t('lbl_max_items'));
        setText('ui-lbl-fade-height', t('lbl_fade_height'));

        setText('ui-sec-typo', t('sec_typo'));
        setText('ui-lbl-font-size', t('lbl_font_size'));
        setText('ui-lbl-meta-font-size', t('lbl_meta_font_size'));
        setText('ui-lbl-stroke-width', t('lbl_stroke_width'));
        setText('ui-lbl-text-color', t('lbl_text_color'));
        setText('ui-lbl-meta-color', t('lbl_meta_color'));
        setText('ui-lbl-stroke-color', t('lbl_stroke_color'));
        setText('ui-lbl-sticker-size', t('lbl_sticker_size'));

        setText('ui-sec-identity', t('sec_identity'));
        setText('ui-lbl-show-avatar', t('lbl_show_avatar'));
        setText('ui-lbl-show-medal', t('lbl_show_medal'));
        setText('ui-lbl-show-guard', t('lbl_show_guard'));

        setText('ui-auth-title', t('auth_title'));
        setText('ui-auth-desc', t('auth_desc'));
        if (authTokenInputEl) authTokenInputEl.placeholder = t('auth_placeholder');
        setText('btn-auth-cancel', t('auth_cancel'));
        setText('btn-auth-submit', t('auth_submit'));

        renderSceneSelect();
        syncFormFromDraft();
    }

    function loadSceneConfig(sceneId) {
        editingSceneId = Number(sceneId || 0);
        updateUrlSceneParam(editingSceneId);
        renderSceneSelect();

        return Dambo.config.getEntryForScene(editingSceneId).then(
            function (entries) {
                const map = entries && typeof entries === 'object' ? entries : {};
                draftConfig = Object.assign({}, DEFAULTS);
                overriddenKeys = new Set();
                dirtyKeys = new Set();

                CONFIG_KEYS.forEach(function (k) {
                    const entry = map[k];
                    if (entry && entry.value !== undefined && entry.value !== null) {
                        if (k === 'align') {
                            draftConfig[k] = entry.value === 'left' ? 'left' : 'right';
                        } else if (k === 'text_color' || k === 'meta_color' || k === 'stroke_color') {
                            draftConfig[k] = normalizeHexColor(entry.value, DEFAULTS[k]);
                        } else if (k === 'show_avatar' || k === 'show_medal' || k === 'show_guard') {
                            draftConfig[k] = Boolean(entry.value);
                        } else {
                            draftConfig[k] = Number(entry.value);
                        }
                        if (entry.is_overridden) {
                            overriddenKeys.add(k);
                        }
                    }
                });

                syncFormFromDraft();
                renderPreviewList();
            },
            function (err) {
                showToast(String((err && err.message) || err), 'danger');
            }
        );
    }

    function saveCurrentSceneConfig() {
        if (saving) return;
        const keysToWrite = Array.from(new Set(Array.from(overriddenKeys).concat(Array.from(dirtyKeys))));
        const payload = {};
        if (keysToWrite.length === 0) {
            CONFIG_KEYS.forEach(function (k) {
                payload[k] = draftConfig[k];
            });
        } else {
            keysToWrite.forEach(function (k) {
                payload[k] = draftConfig[k];
            });
        }

        saving = true;
        btnSaveEl.disabled = true;
        setText('ui-save-btn-text', t('btn_saving'));

        const sceneLabel = formatSceneLabelWithKey(findSceneByRef(editingSceneId));
        Dambo.config
            .setForScene(editingSceneId, payload)
            .then(
                function () {
                    Object.keys(payload).forEach(function (k) {
                        overriddenKeys.add(k);
                    });
                    dirtyKeys.clear();
                    syncFormFromDraft();
                    showToast(t('toast_saved', { scene: sceneLabel }), 'ok');
                },
                function (err) {
                    if (err && (err.status === 401 || err.status === 403)) {
                        openAuthModal(saveCurrentSceneConfig);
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
                btnSaveEl.disabled = false;
                setText('ui-save-btn-text', t('btn_save'));
            });
    }

    function resetCurrentSceneConfig() {
        if (!window.confirm(t('confirm_reset'))) return;
        const sceneLabel = formatSceneLabelWithKey(findSceneByRef(editingSceneId));
        Dambo.config.reset().then(
            function () {
                showToast(t('toast_reset_ok', { scene: sceneLabel }), 'ok');
                return loadSceneConfig(editingSceneId);
            },
            function (err) {
                if (err && (err.status === 401 || err.status === 403)) {
                    openAuthModal(resetCurrentSceneConfig);
                    return;
                }
                showToast(String((err && err.message) || err), 'danger');
            }
        );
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
                else reject(new Error('copy failed'));
            } catch (err) {
                reject(err);
            }
        });
    }

    function buildOverlayUrl(sceneId) {
        const origin = window.location && window.location.origin ? window.location.origin : '';
        const base = origin + '/clean-overlay-danmu/';
        if (sceneId <= 0) return base;
        const matched = findSceneByRef(sceneId);
        const key = sceneUrlKey(matched) || String(sceneId);
        return Dambo.scene.appendToUrl(base, key);
    }

    function openAuthModal(onUnlocked) {
        pendingAuthRetry = onUnlocked || null;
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

    function bindEvents() {
        localeSelectEl.addEventListener('change', function () {
            applyLocale(localeSelectEl.value, true);
        });

        sceneSelectEl.addEventListener('change', function () {
            const nextId = Number(sceneSelectEl.value || 0);
            if (nextId === editingSceneId) return;
            if (dirtyKeys.size > 0 && !window.confirm(t('confirm_unsaved'))) {
                sceneSelectEl.value = String(editingSceneId);
                return;
            }
            loadSceneConfig(nextId);
        });

        btnCopyLockedEl.addEventListener('click', function () {
            if (editingSceneId <= 0) return;
            const url = buildOverlayUrl(editingSceneId);
            copyTextToClipboard(url).then(
                function () {
                    showToast(t('toast_copied', { url: url }), 'ok');
                },
                function () {
                    showToast(t('toast_copy_failed'), 'danger');
                }
            );
        });

        btnCopyFollowEl.addEventListener('click', function () {
            const url = buildOverlayUrl(0);
            copyTextToClipboard(url).then(
                function () {
                    showToast(t('toast_copied', { url: url }), 'ok');
                },
                function () {
                    showToast(t('toast_copy_failed'), 'danger');
                }
            );
        });

        btnResetEl.addEventListener('click', resetCurrentSceneConfig);
        btnSaveEl.addEventListener('click', saveCurrentSceneConfig);

        document.querySelectorAll('[data-pbg]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                const bg = btn.getAttribute('data-pbg') || 'checker';
                previewFrameEl.classList.remove('bg-checker', 'bg-dark', 'bg-light');
                previewFrameEl.classList.add('bg-' + bg);
                document.querySelectorAll('[data-pbg]').forEach(function (other) {
                    other.classList.toggle('active', other === btn);
                });
            });
        });

        btnClearPreviewEl.addEventListener('click', function () {
            previewItems.length = 0;
            renderPreviewList();
        });

        testFormEl.addEventListener('submit', function (ev) {
            ev.preventDefault();
            const customText = testInputEl ? testInputEl.value.trim() : '';
            const base = SAMPLE_MESSAGES[sampleCursor % SAMPLE_MESSAGES.length];
            sampleCursor += 1;
            const item = Object.assign({}, base);
            if (customText) {
                item.content = customText;
                item.emots = customText.indexOf('[比心]') !== -1
                    ? { '[比心]': SAMPLE_INLINE_EMOT }
                    : undefined;
                testInputEl.value = '';
            }
            pushPreviewItem(item);
        });

        btnSendStickerEl.addEventListener('click', function () {
            const stickerUrl = SAMPLE_STICKERS[stickerCursor % SAMPLE_STICKERS.length];
            const avatarUrl = SAMPLE_AVATARS[stickerCursor % SAMPLE_AVATARS.length];
            stickerCursor += 1;
            pushPreviewItem({
                kind: 'chat',
                uname: stickerCursor % 2 === 1 ? '星见小夜' : 'Mikan_2048',
                face: avatarUrl,
                medal_name: '星光团',
                medal_level: 24 + (stickerCursor % 10),
                guard_level: (stickerCursor % 3) + 1,
                content: '[表情包]',
                emoticon: stickerUrl,
            });
        });

        btnAlignRightEl.addEventListener('click', function () {
            updateDraftField('align', 'right', false);
        });
        btnAlignLeftEl.addEventListener('click', function () {
            updateDraftField('align', 'left', false);
        });

        inpItemGapEl.addEventListener('input', function () {
            updateDraftField('item_gap', Math.round(clampNum(inpItemGapEl.value, 2, 40, DEFAULTS.item_gap)), false);
        });
        inpLineHeightEl.addEventListener('input', function () {
            updateDraftField(
                'line_height',
                Number(clampNum(inpLineHeightEl.value, 1.0, 2.2, DEFAULTS.line_height).toFixed(2)),
                false
            );
        });
        inpMaxItemsEl.addEventListener('input', function () {
            updateDraftField(
                'max_items',
                Math.round(clampNum(inpMaxItemsEl.value, 5, 100, DEFAULTS.max_items)),
                true
            );
        });
        inpFadeHeightEl.addEventListener('input', function () {
            updateDraftField(
                'fade_height',
                Math.round(clampNum(inpFadeHeightEl.value, 0, 320, DEFAULTS.fade_height)),
                false
            );
        });
        inpFontSizeEl.addEventListener('input', function () {
            updateDraftField(
                'font_size',
                Math.round(clampNum(inpFontSizeEl.value, 12, 48, DEFAULTS.font_size)),
                false
            );
        });
        inpMetaFontSizeEl.addEventListener('input', function () {
            updateDraftField(
                'meta_font_size',
                Math.round(clampNum(inpMetaFontSizeEl.value, 10, 28, DEFAULTS.meta_font_size)),
                false
            );
        });
        inpStrokeWidthEl.addEventListener('input', function () {
            updateDraftField(
                'stroke_width',
                Number(clampNum(inpStrokeWidthEl.value, 0, 8, DEFAULTS.stroke_width).toFixed(1)),
                false
            );
        });
        inpTextColorEl.addEventListener('input', function () {
            updateDraftField('text_color', normalizeHexColor(inpTextColorEl.value, DEFAULTS.text_color), false);
        });
        inpMetaColorEl.addEventListener('input', function () {
            updateDraftField('meta_color', normalizeHexColor(inpMetaColorEl.value, DEFAULTS.meta_color), false);
        });
        inpStrokeColorEl.addEventListener('input', function () {
            updateDraftField('stroke_color', normalizeHexColor(inpStrokeColorEl.value, DEFAULTS.stroke_color), false);
        });
        inpStickerSizeEl.addEventListener('input', function () {
            updateDraftField(
                'sticker_size',
                Math.round(clampNum(inpStickerSizeEl.value, 48, 180, DEFAULTS.sticker_size)),
                false
            );
        });

        chkShowAvatarEl.addEventListener('change', function () {
            updateDraftField('show_avatar', Boolean(chkShowAvatarEl.checked), true);
        });
        chkShowMedalEl.addEventListener('change', function () {
            updateDraftField('show_medal', Boolean(chkShowMedalEl.checked), true);
        });
        chkShowGuardEl.addEventListener('change', function () {
            updateDraftField('show_guard', Boolean(chkShowGuardEl.checked), true);
        });

        window.addEventListener('keydown', function (ev) {
            if ((ev.ctrlKey || ev.metaKey) && String(ev.key || '').toLowerCase() === 's') {
                ev.preventDefault();
                saveCurrentSceneConfig();
            } else if (ev.key === 'Escape' && authModalEl && !authModalEl.classList.contains('hidden')) {
                closeAuthModal();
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
    }

    function init() {
        bindEvents();
        applyLocale(locale, false);
        seedInitialPreviewSamples();

        Dambo.scene.list().then(
            function (resp) {
                const all = Array.isArray(resp && resp.scenes) ? resp.scenes : [];
                liveScenes = all.filter(function (s) {
                    return s && Number(s.id) > 0;
                });

                const urlRef =
                    (Dambo.scene && typeof Dambo.scene.key === 'string' && Dambo.scene.key) ||
                    (Dambo.scene && Dambo.scene.id > 0 ? String(Dambo.scene.id) : '');
                const matchedUrl = findSceneByRef(urlRef);
                const activeId = Number((resp && resp.active_scene) || 0);
                let initialId = 0;

                if (matchedUrl) {
                    initialId = Number(matchedUrl.id);
                } else if (
                    activeId > 0 &&
                    liveScenes.some(function (s) {
                        return Number(s.id) === activeId;
                    })
                ) {
                    initialId = activeId;
                } else if (liveScenes.length > 0) {
                    initialId = Number(liveScenes[0].id);
                }

                return loadSceneConfig(initialId);
            },
            function (err) {
                showToast(String((err && err.message) || err), 'danger');
            }
        );
    }

    init();
})();
