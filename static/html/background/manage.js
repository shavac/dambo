import {
    sceneUrlKey, findSceneByRef, updateUrlSceneParam, createToast, copyToClipboard,
    createI18n, createAuthModalController, delegateActions, bindDropzone, SCENE_PRESET_LABELS,
} from '/sdk/shared/manage-kit.js';
import {
    MAX_ITEMS, isVideoAsset, generateItemId, parseRgbaOrHex, hexAndAlphaToCss,
    normalizeConfig, createMediaEl, syncStageDom,
} from './shared.js';

const { el, clamp, roundTo } = Dambo.utils;
const $ = (id) => document.getElementById(id);

const I18N_ROWS = {
    page_title: ['背景与边框 · 素材与画面编排台', 'Background & Frame · Asset & Layout Composer', '背景・フレーム · 素材＆レイアウト編集'],
    brand_title: ['背景与边框', 'Background & Frame', '背景・フレーム'],
    scene_label: ['目标场景', 'Scene', 'シーン'],
    btn_copy_url: ['复制本场景浏览器源', 'Copy Scene URL', 'このシーンのURLをコピー'],
    btn_reset: ['恢复默认', 'Reset', '初期化'],
    btn_save: ['保存并同步', 'Save & Sync', '保存して同期'],
    btn_saving: ['保存中…', 'Saving…', '保存中…'],
    assets_title: ['素材库', 'Asset Library', '素材ライブラリ'],
    drop_title: ['点击或拖拽图片或视频到此上传', 'Click or drag images/videos here to upload', 'クリックまたは画像・動画をドラッグしてアップロード'],
    drop_uploading: ['正在上传 ({{done}}/{{total}})…', 'Uploading ({{done}}/{{total}})…', 'アップロード中 ({{done}}/{{total}})…'],
    drop_hint: ['支持 PNG / JPG / WebP / GIF / APNG / MP4 / WebM / MOV', 'PNG / JPG / WebP / GIF / APNG / MP4 / WebM / MOV', 'PNG / JPG / WebP / GIF / APNG / MP4 / WebM / MOV 対応'],
    filter_all: ['全部', 'All', 'すべて'], filter_upload: ['已上传', 'Uploaded', 'アップロード'],
    filter_preset: ['预设', 'Presets', 'プリセット'], filter_idle: ['闲置', 'Unused', '未使用'],
    quota_unlimited: ['已用 {{used}} · {{count}} 个上传素材（不限容量）', 'Used {{used}} · {{count}} uploaded (Unlimited)', '使用量 {{used}} · {{count}} 件（容量無制限）'],
    quota_limited: ['已用 {{used}} / {{max}} · {{count}} 个素材', 'Used {{used}} / {{max}} · {{count}} assets', '使用量 {{used}} / {{max}} · {{count}} 件'],
    badge_preset: ['内置预设', 'Preset', 'プリセット'], badge_used_here: ['当前使用', 'In Use', '使用中'],
    badge_used_other: ['其他场景使用', 'Other Scene', '他シーン使用'], badge_idle: ['闲置', 'Unused', '未使用'],
    btn_add_to_stage: ['+ 添加', '+ Add', '+ 追加'], btn_delete_asset: ['删除', 'Delete', '削除'],
    assets_empty: ['当前筛选下暂无素材，可点击上方上传图片', 'No matching assets. Upload images above to get started.', '該当する素材がありません。上からアップロードしてください。'],
    mode_label: ['展示模式', 'Display Mode', '表示モード'], mode_stack: ['多图同时叠加', 'Multi-Layer Stack', '複数重ね合わせ'], mode_slideshow: ['多图轮播', 'Slideshow', 'スライドショー'],
    pbg_checker: ['棋盘格', 'Checker', '市松'], pbg_dark: ['深色', 'Dark', 'ダーク'], pbg_light: ['浅色', 'Light', 'ライト'],
    slide_interval: ['切换间隔 (秒)', 'Interval (sec)', '切替間隔 (秒)'], slide_transition: ['淡入淡出 (ms)', 'Fade (ms)', 'フェード (ms)'],
    btn_slide_pause: ['暂停预览', 'Pause', '一時停止'], btn_slide_play: ['继续轮播', 'Play', '再生'], btn_slide_next: ['下一张', 'Next', '次へ'],
    preview_empty: ['从左侧素材库点击图片添加到画面（当前为透明空画面）', 'Add images from the left Asset Library (transparent by default)', '左の素材ライブラリから画像を追加してください（デフォルトは透過）'],
    global_style_title: ['整体视觉调节', 'Global Visual Controls', '全体ビジュアル設定'],
    lbl_bgcolor: ['背景底色', 'Backdrop Color', '背景色'], lbl_transparent: ['透明', 'Transparent', '透過'],
    lbl_brightness: ['整体亮度', 'Brightness', '明るさ'], lbl_global_opacity: ['整体不透明度', 'Opacity', '不透明度'], lbl_radius: ['圆角 (px)', 'Radius (px)', '角丸 (px)'],
    layers_title: ['当前画面图层', 'Active Layers', '配置レイヤー'],
    layers_hint: ['拖拽或点箭头调整叠加顺序（上方图层在前）', 'Drag or use arrows to reorder (top renders in front)', 'ドラッグまたは矢印で重なり順を調整（上が前面）'],
    layers_empty: ['当前场景暂无图片图层', 'No layers in this scene yet', 'レイヤーがまだありません'],
    inspector_title: ['单图属性调节', 'Image Inspector', '画像プロパティ'],
    insp_empty_title: ['未选中图层', 'No Layer Selected', 'レイヤー未選択'],
    insp_empty_desc: ['在上方图层列表点选任意图片，即可独立调节适配模式、位置偏移、缩放、不透明度与模糊度。', 'Select any layer above to configure fit mode, offset, scale, opacity, and blur.', '上のレイヤーを選択すると配置方法・位置・拡大率・不透明度・ぼかしを調整できます。'],
    insp_name: ['图层名称', 'Layer Name', 'レイヤー名'], insp_fit: ['适配模式', 'Fit Mode', '表示方法'],
    fit_cover: ['铺满裁剪', 'Cover', '全体カバー'], fit_contain: ['完整居中', 'Contain', '全体表示'], fit_fill: ['拉伸填充', 'Stretch', '引き伸ばし'],
    insp_offset_x: ['水平偏移 X (%)', 'Offset X (%)', '横位置 X (%)'], insp_offset_y: ['垂直偏移 Y (%)', 'Offset Y (%)', '縦位置 Y (%)'],
    insp_scale: ['缩放比例', 'Scale', '拡大率'], insp_opacity: ['不透明度', 'Opacity', '不透明度'], insp_blur: ['模糊度 (px)', 'Blur (px)', 'ぼかし (px)'],
    btn_reset_transform: ['重置变换', 'Reset Transform', '変形リセット'], btn_duplicate: ['复制图层', 'Duplicate', '複製'], btn_remove: ['移除', 'Remove', '削除'],
    auth_title: ['管理员解锁', 'Admin Unlock', '管理者ロック解除'],
    auth_desc: ['当前处于 Strict 安全模式，请输入管理令牌以继续操作。', 'Strict security mode requires the admin token to modify assets or config.', 'Strict モードでは素材・設定変更に管理トークンが必要です。'],
    auth_placeholder: ['输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'],
    auth_cancel: ['取消', 'Cancel', 'キャンセル'], auth_submit: ['解锁并重试', 'Unlock & Retry', '解除して再試行'],
    auth_failed: ['令牌验证失败：{{error}}', 'Unlock failed: {{error}}', '認証エラー：{{error}}'],
    scene_unselected: ['暂无可用场景', 'No Scenes', 'シーンなし'],
    toast_saved: ['已保存并同步到「{{scene}}」', 'Saved & synced to "{{scene}}"', '「{{scene}}」に保存・同期しました'],
    toast_save_failed: ['保存失败：{{error}}', 'Save failed: {{error}}', '保存失敗：{{error}}'],
    toast_reset_ok: ['已恢复「{{scene}}」的默认配置', 'Reset "{{scene}}" to default', '「{{scene}}」を初期設定に戻しました'],
    toast_copied_url: ['已复制展示链接：{{url}}', 'Copied overlay URL: {{url}}', 'URLをコピーしました：{{url}}'],
    toast_copy_failed: ['复制失败，请检查剪贴板权限', 'Clipboard copy failed', 'コピーに失敗しました'],
    toast_uploaded: ['已上传 {{count}} 个素材', 'Uploaded {{count}} asset(s)', '{{count}} 件の素材をアップロードしました'],
    toast_upload_failed: ['上传「{{name}}」失败：{{error}}', 'Upload "{{name}}" failed: {{error}}', '「{{name}}」のアップロード失敗：{{error}}'],
    toast_deleted_asset: ['已删除素材：{{name}}', 'Deleted asset: {{name}}', '素材を削除しました：{{name}}'],
    toast_delete_failed: ['删除素材失败：{{error}}', 'Delete failed: {{error}}', '削除失敗：{{error}}'],
    toast_max_items: ['最多支持 {{max}} 个图片图层', 'Maximum {{max}} layers allowed', 'レイヤー上限は {{max}} 件です'],
    toast_added_layer: ['已添加图层：{{name}}', 'Added layer: {{name}}', 'レイヤーを追加：{{name}}'],
    confirm_unsaved_switch: ['当前场景有未保存的修改，切换场景将丢弃更改，确定继续吗？', 'You have unsaved changes. Discard and switch scene?', '未保存の変更があります。破棄してシーンを切り替えますか？'],
    confirm_reset_scene: ['确定恢复当前场景为默认透明配置吗？', 'Reset this scene to the default transparent layout?', 'このシーンをデフォルトの透過設定に戻しますか？'],
    confirm_delete_idle: ['确定永久删除闲置素材「{{name}}」吗？', 'Permanently delete unused asset "{{name}}"?', '未使用の素材「{{name}}」を完全に削除しますか？'],
    confirm_delete_used: ['素材「{{name}}」正被以下场景使用：{{scenes}}。删除后这些图层将无法显示，确定仍要删除吗？', 'Asset "{{name}}" is referenced by: {{scenes}}. Delete anyway?', '素材「{{name}}」は次のシーンで使用中です：{{scenes}}。削除しますか？'],
};
const I18N = { 'zh-CN': {}, en: {}, ja: {} };
for (const [k, [zh, en, ja]] of Object.entries(I18N_ROWS)) { I18N['zh-CN'][k] = zh; I18N.en[k] = en; I18N.ja[k] = ja; }

let scenes = [], editingSceneId = Dambo.scene.id, assets = [], assetFilter = 'all';
let quota = { used_bytes: 0, max_total_bytes: 0, max_file_bytes: 0, count: 0, max_count: 0 };
let otherSceneUsageMap = new Map(), state = normalizeConfig({}), selectedItemId = null;
let dirty = false, saving = false, previewAspect = '16x9', previewBg = 'checker';
let previewSlideId = null, previewSlidePlaying = true, previewSlideTimer = null, draggingLayerId = null;
const previewNodes = new Map();

const showToast = createToast($('toast'));
const i18n = createI18n({ dict: I18N, storageKey: 'dambo_admin_locale', selectEl: $('locale-select'), onChange: syncLocaleUI });
const { t } = i18n;
const authModal = createAuthModalController({
    modalEl: $('auth-modal'), inputEl: $('auth-token-input'), submitBtn: $('btn-auth-submit'), cancelBtn: $('btn-auth-cancel'), errorEl: $('auth-error-text'),
    onUnlock: async (token) => { try { await Dambo.plugin.unlockManage(token); } catch (err) { throw new Error(t('auth_failed', { error: err?.message || String(err) })); } },
});
const handleAuthRetry = async (fn) => { if (await authModal.open() && typeof fn === 'function') fn(); };

const formatBytes = (b) => { const n = Number(b || 0); return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(2)} MB` : `${(n / 1073741824).toFixed(2)} GB`; };
const setDirty = (next) => { dirty = Boolean(next); $('save-dirty-dot')?.classList.toggle('hidden', !dirty); $('save-dirty-dot')?.classList.toggle('active', dirty); };
const formatBgSceneName = (sc) => {
    if (!sc || Number(sc.id) <= 0) return t('scene_unselected');
    const labels = SCENE_PRESET_LABELS[i18n.getLocale()] || SCENE_PRESET_LABELS['zh-CN'];
    return labels[String(sc.preset_key || '').trim().toLowerCase()] || sc.name || `#${sc.id}`;
};
const getSceneKey = (sc) => sc ? (String(sc.url_key || '').trim() || sceneUrlKey(sc)) : '';
const currentSceneName = () => formatBgSceneName(scenes.find((s) => Number(s.id) === Number(editingSceneId)) || { id: editingSceneId });
const getSelectedItem = () => (selectedItemId ? state.items.find((it) => it.id === selectedItemId) || null : null);
const isUsedHere = (url) => state.items.some((it) => it.asset_url === url);
const getOtherSceneIds = (url) => [...(otherSceneUsageMap.get(url) || [])].filter((sid) => Number(sid) !== Number(editingSceneId)).sort((a, b) => a - b);

function syncLocaleUI() {
    document.documentElement.lang = i18n.getLocale(); document.title = t('page_title');
    $('ui-save-btn-text').textContent = t(saving ? 'btn_saving' : 'btn_save');
    $('btn-slide-toggle').textContent = t(previewSlidePlaying ? 'btn_slide_pause' : 'btn_slide_play');
    renderSceneSelector(); renderAssetLibrary(); renderGlobalStyleControls(); renderLayerList(); renderInspector();
}

function renderSceneSelector() {
    const sel = $('scene-select'); if (!sel) return;
    const has = scenes.length > 0;
    sel.disabled = !has; $('btn-save-sync').disabled = saving || !has; $('btn-reset-scene').disabled = $('btn-copy-url').disabled = !has;
    if (!has) { sel.replaceChildren(el('option', { value: '', text: t('scene_unselected') })); return; }
    sel.replaceChildren(...scenes.map((sc) => el('option', {
        value: String(sc.id), selected: Number(sc.id) === Number(editingSceneId),
        text: formatBgSceneName(sc) + (String(sc.slug || '').trim() ? ` (${sc.slug.trim()})` : ` (#${sc.id})`),
    })));
}

function renderAssetLibrary() {
    $('asset-usage-badge').textContent = String(assets.length);
    const hasLimit = quota.max_total_bytes > 0;
    $('quota-summary-text').textContent = hasLimit
        ? t('quota_limited', { used: formatBytes(quota.used_bytes), max: formatBytes(quota.max_total_bytes), count: quota.count })
        : t('quota_unlimited', { used: formatBytes(quota.used_bytes), count: quota.count });
    $('quota-bar-wrap').classList.toggle('hidden', !hasLimit);
    if (hasLimit) $('quota-bar-fill').style.width = `${Math.min(100, Math.round((quota.used_bytes / quota.max_total_bytes) * 100))}%`;

    const grid = $('asset-grid'); if (!grid) return;
    const filtered = assets.filter((a) => assetFilter === 'upload' ? a.source === 'upload'
        : assetFilter === 'preset' ? a.source === 'preset'
        : assetFilter === 'idle' ? (a.source === 'upload' && !isUsedHere(a.url) && !getOtherSceneIds(a.url).length) : true);
    if (!filtered.length) { grid.replaceChildren(el('div', 'empty-msg', t('assets_empty'))); return; }
    grid.replaceChildren(...filtered.map((asset) => {
        const [pillCls, pillKey] = asset.readonly ? ['mini-pill-preset', 'badge_preset']
            : isUsedHere(asset.url) ? ['mini-pill-used', 'badge_used_here']
            : getOtherSceneIds(asset.url).length ? ['mini-pill-other', 'badge_used_other'] : ['mini-pill-idle', 'badge_idle'];
        const isVid = isVideoAsset(asset);
        const sub = asset.width > 0 && asset.height > 0 ? `${asset.width}×${asset.height} · ${formatBytes(asset.size)}` : `${isVid ? 'VIDEO' : String(asset.format || '').toUpperCase()} · ${formatBytes(asset.size)}`;
        return el('div', 'asset-card',
            el('div', 'asset-thumb-wrap bg-checker',
                createMediaEl(asset.url, { isVideo: isVid, className: 'asset-thumb', alt: asset.name, play: false }),
                el('div', 'asset-badges', el('span', 'mini-pill mono', String(asset.format || '').toUpperCase()), el('span', `mini-pill ${pillCls}`, t(pillKey)))),
            el('div', 'asset-meta',
                el('div', { className: 'asset-name', text: asset.name, title: asset.name }),
                el('div', 'asset-sub mono', sub),
                el('div', 'asset-actions',
                    el('button', { type: 'button', className: 'asset-btn', text: t('btn_add_to_stage'), dataset: { action: 'asset-add', assetId: asset.id } }),
                    !asset.readonly && el('button', { type: 'button', className: 'asset-btn asset-btn-del', text: t('btn_delete_asset'), dataset: { action: 'asset-del', assetId: asset.id } }))));
    }));
}

function renderModeControls() {
    const isSlide = state.mode === 'slideshow';
    $('btn-mode-stack').classList.toggle('active', !isSlide); $('btn-mode-slideshow').classList.toggle('active', isSlide);
    $('slideshow-bar').classList.toggle('hidden', !isSlide);
    if (document.activeElement !== $('input-slide-interval')) $('input-slide-interval').value = String(state.slideshow.interval_sec);
    if (document.activeElement !== $('input-slide-transition')) $('input-slide-transition').value = String(state.slideshow.transition_ms);
    $('btn-slide-toggle').textContent = t(previewSlidePlaying ? 'btn_slide_pause' : 'btn_slide_play');
}

function renderGlobalStyleControls() {
    const p = parseRgbaOrHex(state.style.bg_color);
    $('chk-bg-transparent').checked = p.transparent; $('input-bg-color').disabled = $('input-bg-alpha').disabled = p.transparent;
    $('input-bg-color').value = p.hex; $('input-bg-alpha').value = String(p.transparent ? 1 : p.alpha);
    $('val-bg-alpha').textContent = p.transparent ? t('lbl_transparent') : `${Math.round(p.alpha * 100)}%`;
    $('input-global-brightness').value = String(state.style.brightness); $('val-global-brightness').textContent = `${Math.round(state.style.brightness * 100)}%`;
    $('input-global-opacity').value = String(state.style.opacity); $('val-global-opacity').textContent = `${Math.round(state.style.opacity * 100)}%`;
    $('input-global-radius').value = String(state.style.border_radius); $('val-global-radius').textContent = `${state.style.border_radius}px`;
}

const clearPreviewTimer = () => { if (previewSlideTimer !== null) { clearInterval(previewSlideTimer); previewSlideTimer = null; } };

function renderPreviewStage() {
    const stageEl = $('preview-stage'); if (!stageEl) return;
    const enabled = state.items.filter((it) => it.enabled), isSlide = state.mode === 'slideshow';
    $('preview-empty-hint').classList.toggle('hidden', !(enabled.length === 0 && state.style.bg_color === 'transparent'));
    if (isSlide) {
        if (!enabled.some((it) => it.id === previewSlideId)) previewSlideId = enabled[0]?.id || null;
        $('slide-indicator').textContent = enabled.length ? `${enabled.findIndex((it) => it.id === previewSlideId) + 1} / ${enabled.length}` : '0 / 0';
    } else previewSlideId = null;
    syncStageDom(stageEl, previewNodes, state, previewSlideId, { layerClass: 'preview-layer', imgClass: 'preview-img', videoClass: 'preview-img preview-video' });
    clearPreviewTimer();
    if (isSlide && previewSlidePlaying && enabled.length > 1) previewSlideTimer = setInterval(advancePreviewSlide, Math.max(1000, Math.round(state.slideshow.interval_sec * 1000)));
}

function advancePreviewSlide() {
    const enabled = state.items.filter((it) => it.enabled);
    if (enabled.length <= 1) return;
    const cur = enabled.findIndex((it) => it.id === previewSlideId);
    previewSlideId = enabled[cur >= 0 ? (cur + 1) % enabled.length : 0].id;
    renderPreviewStage();
}

function renderLayerList() {
    $('layer-count-badge').textContent = String(state.items.length);
    const listEl = $('layer-list'); if (!listEl) return;
    if (!state.items.length) { listEl.replaceChildren(el('div', 'empty-msg', t('layers_empty'))); return; }
    listEl.replaceChildren(...[...state.items].reverse().map((item, revIdx) => {
        const idx = state.items.length - 1 - revIdx;
        return el('div', { className: ['layer-row', item.id === selectedItemId && 'selected', !item.enabled && 'disabled'].filter(Boolean).join(' '), draggable: 'true', dataset: { action: 'layer-select', itemId: item.id } },
            createMediaEl(item.asset_url, { isVideo: isVideoAsset(item.asset_url), className: 'layer-thumb', play: false }),
            el('div', 'layer-info', el('div', 'layer-name', item.name || `#${idx + 1}`), el('div', 'layer-sub mono', `#${idx + 1} · ${t('fit_' + item.fit)} · ${Math.round(item.opacity * 100)}%`)),
            el('div', 'layer-btns',
                el('button', { type: 'button', className: 'icon-btn', text: '↑', disabled: idx === state.items.length - 1, dataset: { action: 'layer-up', idx } }),
                el('button', { type: 'button', className: 'icon-btn', text: '↓', disabled: idx === 0, dataset: { action: 'layer-down', idx } }),
                el('button', { type: 'button', className: `icon-btn${item.enabled ? '' : ' off'}`, text: item.enabled ? '●' : '○', dataset: { action: 'layer-toggle', itemId: item.id } }),
                el('button', { type: 'button', className: 'icon-btn icon-btn-danger', text: '×', dataset: { action: 'layer-del', itemId: item.id } })));
    }));
}

function renderInspector() {
    const item = getSelectedItem();
    $('inspector-empty').classList.toggle('hidden', Boolean(item)); $('inspector-form').classList.toggle('hidden', !item);
    if (!item) return;
    if (document.activeElement !== $('insp-name')) $('insp-name').value = item.name;
    ['cover', 'contain', 'fill'].forEach((f) => $(`btn-fit-${f}`).classList.toggle('active', item.fit === f));
    [['offset_x', 'insp-offset-x'], ['offset_y', 'insp-offset-y'], ['scale', 'insp-scale']].forEach(([p, id]) => {
        $(id).value = String(item[p]); if (document.activeElement !== $(`${id}-num`)) $(`${id}-num`).value = String(item[p]);
    });
    $('insp-opacity').value = String(item.opacity); $('val-insp-opacity').textContent = `${Math.round(item.opacity * 100)}%`;
    $('insp-blur').value = String(item.blur); $('val-insp-blur').textContent = `${item.blur}px`;
}

const renderAll = () => { renderModeControls(); renderGlobalStyleControls(); renderPreviewStage(); renderLayerList(); renderInspector(); renderAssetLibrary(); };
const markMutated = () => { setDirty(true); renderAll(); };

function moveLayer(from, to) {
    if (from < 0 || to < 0 || from >= state.items.length || to >= state.items.length) return;
    state.items.splice(to, 0, state.items.splice(from, 1)[0]); markMutated();
}
function removeLayer(id) {
    const idx = state.items.findIndex((it) => it.id === id); if (idx === -1) return;
    state.items.splice(idx, 1);
    if (selectedItemId === id) selectedItemId = state.items[Math.min(idx, state.items.length - 1)]?.id || null;
    markMutated();
}

async function refreshOtherScenesUsage() {
    const results = await Promise.all(scenes.map((s) => Number(s.id)).filter((id) => id > 0).map((sid) =>
        Dambo.config.getForScene(sid, 'items').then((items) => ({ sid, items: Array.isArray(items) ? items : [] }), () => ({ sid, items: [] }))));
    const map = new Map();
    results.forEach(({ sid, items }) => items.forEach((it) => { const u = Dambo.assets.url(it?.asset_url); if (u) { if (!map.has(u)) map.set(u, new Set()); map.get(u).add(sid); } }));
    otherSceneUsageMap = map; renderAssetLibrary();
}

async function loadAssets() {
    try { const r = await Dambo.assets.list(); assets = Array.isArray(r?.assets) ? [...r.assets] : []; if (r?.quota) quota = r.quota; renderAssetLibrary(); }
    catch (err) { showToast(String(err?.message || err), 'danger'); }
}

async function loadSceneConfig(sceneId) {
    editingSceneId = Math.max(0, Math.floor(Number(sceneId || 0)));
    const matched = findSceneByRef(scenes, editingSceneId);
    updateUrlSceneParam(getSceneKey(matched) || (editingSceneId > 0 ? String(editingSceneId) : '0'));
    renderSceneSelector();
    try { state = normalizeConfig(editingSceneId > 0 ? await Dambo.config.getForScene(editingSceneId) : {}); }
    catch (err) { state = normalizeConfig({}); showToast(String(err?.message || err), 'danger'); }
    selectedItemId = state.items[state.items.length - 1]?.id || null; previewSlideId = null; setDirty(false); renderAll();
}

async function saveConfig() {
    if (saving || editingSceneId <= 0) return;
    saving = true; $('btn-save-sync').disabled = true; $('ui-save-btn-text').textContent = t('btn_saving');
    try {
        await Dambo.config.setForScene(editingSceneId, { mode: state.mode, items: state.items, slideshow: state.slideshow, style: state.style });
        setDirty(false); showToast(t('toast_saved', { scene: currentSceneName() }), 'ok'); refreshOtherScenesUsage();
    } catch (err) {
        if (err?.status === 401) return handleAuthRetry(saveConfig);
        showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
    } finally { saving = false; $('btn-save-sync').disabled = !scenes.length; $('ui-save-btn-text').textContent = t('btn_save'); }
}

async function uploadFiles(fileList) {
    const files = [...(fileList || [])]; if (!files.length) return;
    const dz = $('upload-dropzone'); dz.classList.add('uploading'); let ok = 0;
    for (let i = 0; i < files.length; i++) {
        $('ui-drop-title').textContent = t('drop_uploading', { done: i + 1, total: files.length });
        try { const r = await Dambo.assets.upload(files[i], { name: files[i].name }); ok++; if (r?.quota) quota = r.quota; }
        catch (err) {
            if (err?.status === 401) { dz.classList.remove('uploading'); $('ui-drop-title').textContent = t('drop_title'); return handleAuthRetry(() => uploadFiles(files.slice(i))); }
            showToast(t('toast_upload_failed', { name: files[i].name, error: err?.message || String(err) }), 'danger');
        }
    }
    dz.classList.remove('uploading'); $('ui-drop-title').textContent = t('drop_title');
    if (ok > 0) { showToast(t('toast_uploaded', { count: ok }), 'ok'); loadAssets(); }
}

async function handleDeleteAsset(asset) {
    const refs = [...(isUsedHere(asset.url) ? [currentSceneName()] : []), ...getOtherSceneIds(asset.url).map((sid) => formatBgSceneName(scenes.find((s) => Number(s.id) === sid) || { id: sid }))];
    if (!confirm(refs.length ? t('confirm_delete_used', { name: asset.name, scenes: refs.join(', ') }) : t('confirm_delete_idle', { name: asset.name }))) return;
    try {
        const r = await Dambo.assets.remove(asset.id); if (r?.quota) quota = r.quota;
        const before = state.items.length;
        state.items = state.items.filter((it) => it.asset_url !== asset.url);
        if (state.items.length !== before) {
            if (selectedItemId && !state.items.some((it) => it.id === selectedItemId)) selectedItemId = state.items[state.items.length - 1]?.id || null;
            setDirty(true);
        }
        showToast(t('toast_deleted_asset', { name: asset.name }), 'ok'); await loadAssets(); renderAll();
    } catch (err) {
        if (err?.status === 401) return handleAuthRetry(() => handleDeleteAsset(asset));
        showToast(t('toast_delete_failed', { error: err?.message || String(err) }), 'danger');
    }
}

function bindEvents() {
    delegateActions($('bg-manage-root'), {
        'copy-url': () => {
            if (editingSceneId <= 0) return;
            const url = Dambo.scene.appendToUrl(`${location.origin}/background/`, getSceneKey(findSceneByRef(scenes, editingSceneId)) || editingSceneId);
            copyToClipboard(url).then(() => showToast(t('toast_copied_url', { url }), 'ok'), () => showToast(t('toast_copy_failed'), 'danger'));
        },
        'reset-scene': async () => {
            if (!confirm(t('confirm_reset_scene'))) return;
            try { await Dambo.config.reset(); showToast(t('toast_reset_ok', { scene: currentSceneName() }), 'ok'); await loadSceneConfig(editingSceneId); refreshOtherScenesUsage(); }
            catch (err) { if (err?.status === 401) return handleAuthRetry(() => $('btn-reset-scene').click()); showToast(String(err?.message || err), 'danger'); }
        },
        save: saveConfig,
        filter: (btn) => { assetFilter = btn.dataset.filter || 'all'; document.querySelectorAll('.filter-tab').forEach((b) => b.classList.toggle('active', b === btn)); renderAssetLibrary(); },
        'asset-add': (btn) => {
            const a = assets.find((x) => x.id === btn.dataset.assetId), u = a && Dambo.assets.url(a.url); if (!u) return;
            if (state.items.length >= MAX_ITEMS) return showToast(t('toast_max_items', { max: MAX_ITEMS }), 'warn');
            const item = { id: generateItemId(), name: String(a.name || 'Image').slice(0, 128), asset_url: u, enabled: true, fit: /frame|border/i.test(a.name || '') ? 'fill' : 'cover', offset_x: 0, offset_y: 0, scale: 1, opacity: 1, blur: 0 };
            state.items.push(item); selectedItemId = item.id; if (state.mode === 'slideshow') previewSlideId = item.id;
            markMutated(); showToast(t('toast_added_layer', { name: item.name }), 'ok');
        },
        'asset-del': (btn) => { const a = assets.find((x) => x.id === btn.dataset.assetId); if (a) handleDeleteAsset(a); },
        mode: (btn) => { const m = btn.dataset.mode === 'slideshow' ? 'slideshow' : 'stack'; if (state.mode !== m) { state.mode = m; markMutated(); } },
        aspect: (btn) => { previewAspect = btn.dataset.aspect === '9x16' ? '9x16' : '16x9'; ['16x9', '9x16'].forEach((k) => $(`btn-aspect-${k}`).classList.toggle('active', k === previewAspect)); $('preview-frame').className = `preview-frame aspect-${previewAspect} bg-${previewBg}`; },
        pbg: (btn) => { previewBg = btn.dataset.pbg || 'checker'; ['checker', 'dark', 'light'].forEach((k) => $(`btn-pbg-${k}`).classList.toggle('active', k === previewBg)); $('preview-frame').className = `preview-frame aspect-${previewAspect} bg-${previewBg}`; },
        'slide-toggle': () => { previewSlidePlaying = !previewSlidePlaying; renderModeControls(); renderPreviewStage(); },
        'slide-next': advancePreviewSlide,
        'layer-select': (row) => {
            const item = state.items.find((it) => it.id === row.dataset.itemId); if (!item) return;
            selectedItemId = item.id; if (state.mode === 'slideshow' && item.enabled) { previewSlideId = item.id; renderPreviewStage(); }
            renderLayerList(); renderInspector();
        },
        'layer-up': (b, e) => { e.stopPropagation(); moveLayer(Number(b.dataset.idx), Number(b.dataset.idx) + 1); },
        'layer-down': (b, e) => { e.stopPropagation(); moveLayer(Number(b.dataset.idx), Number(b.dataset.idx) - 1); },
        'layer-toggle': (b, e) => { e.stopPropagation(); const it = state.items.find((x) => x.id === b.dataset.itemId); if (it) { it.enabled = !it.enabled; markMutated(); } },
        'layer-del': (b, e) => { e.stopPropagation(); removeLayer(b.dataset.itemId); },
        fit: (b) => { const it = getSelectedItem(); if (it) { it.fit = b.dataset.fit || 'cover'; markMutated(); } },
        'insp-reset': () => { const it = getSelectedItem(); if (it) { Object.assign(it, { offset_x: 0, offset_y: 0, scale: 1, opacity: 1, blur: 0 }); markMutated(); } },
        'insp-dup': () => {
            const src = getSelectedItem(); if (!src) return;
            if (state.items.length >= MAX_ITEMS) return showToast(t('toast_max_items', { max: MAX_ITEMS }), 'warn');
            const copy = { ...src, id: generateItemId(), name: `${src.name} (Copy)`.slice(0, 128) };
            state.items.push(copy); selectedItemId = copy.id; markMutated();
        },
        'insp-del': () => { if (selectedItemId) removeLayer(selectedItemId); },
    });

    $('scene-select').addEventListener('change', (ev) => {
        const nextId = Number(ev.target.value || 0); if (nextId === editingSceneId) return;
        if (dirty && !confirm(t('confirm_unsaved_switch'))) { ev.target.value = String(editingSceneId); return; }
        loadSceneConfig(nextId);
    });
    bindDropzone($('upload-dropzone'), $('asset-file-input'), uploadFiles);

    const listEl = $('layer-list');
    listEl.addEventListener('dragstart', (ev) => { const r = ev.target.closest?.('.layer-row'); if (!r) return; draggingLayerId = r.dataset.itemId; ev.dataTransfer?.setData('text/plain', draggingLayerId); });
    listEl.addEventListener('dragover', (ev) => { const r = ev.target.closest?.('.layer-row'); if (!r) return; ev.preventDefault(); if (draggingLayerId && draggingLayerId !== r.dataset.itemId) r.classList.add('drag-over'); });
    listEl.addEventListener('dragleave', (ev) => ev.target.closest?.('.layer-row')?.classList.remove('drag-over'));
    listEl.addEventListener('drop', (ev) => {
        const r = ev.target.closest?.('.layer-row'); if (!r) return; ev.preventDefault(); r.classList.remove('drag-over');
        if (draggingLayerId && draggingLayerId !== r.dataset.itemId) {
            const from = state.items.findIndex((x) => x.id === draggingLayerId), to = state.items.findIndex((x) => x.id === r.dataset.itemId);
            if (from !== -1 && to !== -1) moveLayer(from, to);
        }
        draggingLayerId = null;
    });
    listEl.addEventListener('dragend', () => { draggingLayerId = null; });

    $('input-slide-interval').addEventListener('input', (e) => { state.slideshow.interval_sec = roundTo(clamp(e.target.value, 1, 3600, 8), 1); setDirty(true); renderPreviewStage(); });
    $('input-slide-transition').addEventListener('input', (e) => { state.slideshow.transition_ms = Math.round(clamp(e.target.value, 0, 5000, 600)); setDirty(true); renderPreviewStage(); });
    const syncBg = () => { state.style.bg_color = hexAndAlphaToCss($('input-bg-color').value || '#0f172a', clamp($('input-bg-alpha').value, 0, 1, 1), $('chk-bg-transparent').checked); setDirty(true); renderGlobalStyleControls(); renderPreviewStage(); };
    $('chk-bg-transparent').addEventListener('change', () => { if (!$('chk-bg-transparent').checked && Number($('input-bg-alpha').value) <= 0.01) $('input-bg-alpha').value = '1'; syncBg(); });
    $('input-bg-color').addEventListener('input', syncBg); $('input-bg-alpha').addEventListener('input', syncBg);
    [['input-global-brightness', 'brightness', 0, 2, 3], ['input-global-opacity', 'opacity', 0, 1, 3], ['input-global-radius', 'border_radius', 0, 200, 0]].forEach(([id, p, mn, mx, d]) =>
        $(id).addEventListener('input', (e) => { state.style[p] = d ? roundTo(clamp(e.target.value, mn, mx, 1), d) : Math.round(clamp(e.target.value, mn, mx, 0)); setDirty(true); renderGlobalStyleControls(); renderPreviewStage(); }));
    $('insp-name').addEventListener('input', (e) => { const it = getSelectedItem(); if (it) { it.name = e.target.value.slice(0, 128); setDirty(true); renderLayerList(); } });
    [['insp-offset-x', 'offset_x', -100, 100, 2], ['insp-offset-y', 'offset_y', -100, 100, 2], ['insp-scale', 'scale', 0.1, 5, 3]].forEach(([id, p, mn, mx, d]) => {
        const r = $(id), n = $(`${id}-num`);
        const setVal = (raw, target) => { const it = getSelectedItem(); const v = Number(raw); if (!it || !Number.isFinite(v)) return; it[p] = roundTo(clamp(v, mn, mx, it[p]), d); target.value = String(it[p]); setDirty(true); renderPreviewStage(); };
        r.addEventListener('input', () => setVal(r.value, n)); n.addEventListener('input', () => setVal(n.value, r));
    });
    $('insp-opacity').addEventListener('input', (e) => { const it = getSelectedItem(); if (!it) return; it.opacity = roundTo(clamp(e.target.value, 0, 1, 1), 3); $('val-insp-opacity').textContent = `${Math.round(it.opacity * 100)}%`; setDirty(true); renderPreviewStage(); renderLayerList(); });
    $('insp-blur').addEventListener('input', (e) => { const it = getSelectedItem(); if (!it) return; it.blur = roundTo(clamp(e.target.value, 0, 60, 0), 2); $('val-insp-blur').textContent = `${it.blur}px`; setDirty(true); renderPreviewStage(); });
    window.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveConfig(); } });
    window.addEventListener('beforeunload', clearPreviewTimer);
}

async function bootstrap() {
    bindEvents(); i18n.applyLocale(); syncLocaleUI();
    try {
        const resp = await Dambo.scene.list();
        scenes = (Array.isArray(resp?.scenes) ? resp.scenes : []).filter((s) => s && Number(s.id) > 0);
        const urlMatched = findSceneByRef(scenes, Dambo.scene?.key || (Dambo.scene?.id > 0 ? String(Dambo.scene.id) : ''));
        const activeId = Number(resp?.active_scene || 0);
        editingSceneId = urlMatched ? Number(urlMatched.id) : (activeId > 0 && scenes.some((s) => Number(s.id) === activeId) ? activeId : Number(scenes[0]?.id || 0));
    } catch (_) { scenes = []; editingSceneId = 0; }
    renderSceneSelector();
    await Promise.all([loadAssets(), loadSceneConfig(editingSceneId)]);
    refreshOtherScenesUsage();
}

bootstrap();
