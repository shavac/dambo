// Dambo QR Code Overlay — Backend QR Matrix (/api/v1/qr via Dambo.utils.encodeQr) + Crisp SVG Renderer + Shared Config/I18N

export const MAX_PRESETS = 24;

export const FALLBACK_CONFIG = {
  presets: [
    { id: 'preset-fans', title: '粉丝交流群', subtitle: '扫码加入吹水群', content: 'https://live.bilibili.com' },
    { id: 'preset-songlist', title: '歌回点歌单', subtitle: '微信 / 浏览器扫码点歌', content: 'https://space.bilibili.com' },
    { id: 'preset-vod', title: '录播频道', subtitle: '错过直播看回放', content: 'https://www.bilibili.com' },
  ],
  active_preset_id: 'preset-fans', auto_rotate: false, rotate_interval_sec: 12,
  logo_url: '', logo_scale: 0.22, logo_radius: 18,
  fg_color: '#0f172a', bg_color: '#ffffff', module_style: 'rounded',
  container_mode: 'card', caption_position: 'bottom',
  card_bg_color: '#0f172a', card_opacity: 0.78, card_padding: 14, card_radius: 18, locale: 'auto',
};

const I18N_ROWS = {
  plugin_title: ['二维码挂件', 'QR Code Overlay', 'QRコードウィジェット'],
  manage_title: ['二维码挂件 · 预设与样式编排台', 'QR Code Overlay · Presets & Style Studio', 'QRコードウィジェット · プリセット＆スタイル編集'],
  scene_label: ['目标场景', 'Scene', '対象シーン'],
  btn_copy_scene_url: ['复制本场景浏览器源', 'Copy Scene URL', 'シーンURLをコピー'],
  btn_copy_follow_url: ['复制随动浏览器源', 'Copy Follow URL', '追従URLをコピー'],
  btn_reset: ['恢复默认', 'Reset', '初期化'],
  btn_save: ['保存并同步', 'Save & Sync', '保存して同期'],
  btn_saving: ['保存中…', 'Saving…', '保存中…'],
  sec_presets: ['多二维码预设管理', 'QR Code Presets', 'QRコードプリセット管理'],
  btn_add_preset: ['+ 新增预设', '+ Add Preset', '+ プリセット追加'],
  badge_active: ['当前激活', 'Active', '表示中'],
  btn_activate: ['设为当前', 'Set Active', '表示に設定'],
  btn_move_up: ['上移', 'Up', '上へ'],
  btn_move_down: ['下移', 'Down', '下へ'],
  btn_duplicate: ['复制', 'Duplicate', '複製'],
  btn_delete: ['删除', 'Delete', '削除'],
  lbl_preset_title: ['标题文案', 'Title', 'タイトル'],
  ph_preset_title: ['例如：粉丝交流群 / 歌回点歌单', 'e.g. Fan Discord / Song Request List', '例：ファンコミュニティ / 歌枠リクエスト'],
  lbl_preset_subtitle: ['副标题 / 引导语', 'Subtitle / Hint', 'サブタイトル / 案内文'],
  ph_preset_subtitle: ['例如：微信或浏览器扫码打开', 'e.g. Scan with camera to open', '例：スマホで読み取ってアクセス'],
  lbl_preset_content: ['目标链接 (URL) 或纯文本内容', 'Target URL or Plain Text', 'URL またはテキスト内容'],
  ph_preset_content: ['输入 https://... 或任意文本，右侧实时生成二维码', 'Enter https://... or any text for live QR preview', 'https://... または任意のテキストを入力'],
  lbl_auto_rotate: ['开启多二维码定时轮播（默认关闭）', 'Timed Multi-QR Rotation (off by default)', '複数QRの自動ローテーション（デフォルトOFF）'],
  lbl_rotate_interval: ['轮播间隔 (秒)', 'Interval (sec)', '切替間隔 (秒)'],
  presets_empty: ['暂无二维码预设，请点击右上角「+ 新增预设」', 'No presets yet. Click "+ Add Preset" above.', 'プリセットがありません。「+ プリセット追加」から作成してください。'],
  sec_logo: ['中心徽标 (Center Logo)', 'Center Logo', '中央ロゴ (Center Logo)'],
  logo_ecc_tip: ['设置中心 Logo 后自动启用高容错级别 ECC Level H（30% 容错）以确保快速扫码', 'ECC Level H (30% recovery) is automatically enabled whenever a Center Logo is active.', '中央ロゴを設定すると、誤り訂正レベル ECC H（30%復元）が自動で有効になります。'],
  drop_title: ['点击或拖拽头像 / 图标上传到安全素材库', 'Click or drag an avatar / icon to upload', 'クリックまたは画像をドラッグしてアップロード'],
  drop_hint: ['支持 PNG / JPG / WebP / GIF / APNG（通过 Dambo.assets 沙箱托管）', 'PNG / JPG / WebP / GIF / APNG (hosted in Dambo.assets sandbox)', 'PNG / JPG / WebP / GIF / APNG 対応（Dambo.assets サンドボックス保管）'],
  drop_uploading: ['正在上传…', 'Uploading…', 'アップロード中…'],
  btn_clear_logo: ['清除中心 Logo', 'Clear Logo', 'ロゴを解除'],
  lbl_logo_scale: ['Logo 尺寸比例', 'Logo Size Ratio', 'ロゴサイズ比率'],
  lbl_logo_radius: ['Logo 圆角 (%)', 'Logo Radius (%)', 'ロゴ角丸 (%)'],
  logo_assets_empty: ['素材库暂无图标，上传后可点击选用为中心徽标', 'No uploaded icons yet. Upload one to select it as your Center Logo.', 'アップロード済みアイコンがありません。追加して中央ロゴに設定できます。'],
  badge_logo_selected: ['已选用', 'Selected', '選択中'],
  sec_style: ['视觉样式与展示容器', 'Visual Style & Container', '外観・コンテナ設定'],
  lbl_fg_color: ['码点前景色', 'Module Color', 'コード前景色'],
  lbl_bg_color: ['码区底色', 'QR Background', 'コード背景色'],
  btn_reset_colors: ['高对比默认色', 'High-Contrast Default', '高コントラスト標準'],
  lbl_module_style: ['码点风格', 'Module Style', 'ドット形状'],
  style_square: ['方正', 'Square', 'スクエア'],
  style_rounded: ['圆润', 'Rounded', 'ラウンド'],
  lbl_container_mode: ['容器模式', 'Container Mode', '表示モード'],
  mode_minimal: ['纯二维码极简', 'Minimal QR', 'QR単体（極簡）'],
  mode_card: ['紧凑卡片', 'Compact Card', 'コンパクトカード'],
  lbl_caption_pos: ['引导文案位置', 'Caption Position', 'テキスト位置'],
  pos_top: ['顶部', 'Top', '上部'],
  pos_bottom: ['底部', 'Bottom', '下部'],
  lbl_card_bg: ['卡片底色', 'Card Color', 'カード背景色'],
  lbl_card_opacity: ['卡片不透明度', 'Card Opacity', 'カード不透明度'],
  lbl_card_padding: ['内边距 (px)', 'Padding (px)', '内側余白 (px)'],
  lbl_card_radius: ['卡片圆角 (px)', 'Card Radius (px)', 'カード角丸 (px)'],
  sec_preview: ['实时高清预览', 'Live High-DPI Preview', 'リアルタイム高精細プレビュー'],
  pbg_checker: ['棋盘格', 'Checker', '市松'],
  pbg_dark: ['深色', 'Dark', 'ダーク'],
  pbg_light: ['浅色', 'Light', 'ライト'],
  meta_version: ['版本', 'Ver', 'Ver'],
  meta_ecc: ['容错', 'ECC', '訂正'],
  meta_bytes: ['字节', 'Bytes', 'バイト'],
  meta_rotating: ['轮播已开启', 'Rotation ON', 'ローテON'],
  btn_preview_next: ['预览下一个', 'Preview Next', '次をプレビュー'],
  qr_empty_hint: ['请输入链接或文本内容以生成二维码', 'Enter a URL or text to generate a QR code', 'URLまたはテキストを入力するとQRコードを生成します'],
  qr_too_long: ['内容超出二维码最大容量，请精简文本', 'Content exceeds QR code capacity; please shorten it', 'テキストが長すぎてQRコードの容量を超えています'],
  auth_title: ['管理员解锁', 'Admin Unlock', '管理者ロック解除'],
  auth_desc: ['当前处于 Strict 安全模式，请输入管理令牌以继续操作。', 'Strict security mode requires the admin token to modify assets or config.', 'Strict モードでは素材・設定変更に管理トークンが必要です。'],
  auth_placeholder: ['输入管理员令牌…', 'Enter admin token…', '管理トークンを入力…'],
  auth_cancel: ['取消', 'Cancel', 'キャンセル'],
  auth_submit: ['解锁并重试', 'Unlock & Retry', '解除して再試行'],
  auth_failed: ['令牌验证失败：{{error}}', 'Unlock failed: {{error}}', '認証エラー：{{error}}'],
  scene_unselected: ['暂无可用场景', 'No Scenes', 'シーンなし'],
  toast_saved: ['已保存并同步到「{{scene}}」', 'Saved & synced to "{{scene}}"', '「{{scene}}」に保存・同期しました'],
  toast_save_failed: ['保存失败：{{error}}', 'Save failed: {{error}}', '保存失敗：{{error}}'],
  toast_reset_ok: ['已恢复「{{scene}}」的默认配置', 'Reset "{{scene}}" to default', '「{{scene}}」を初期設定に戻しました'],
  toast_copied: ['已复制链接：{{url}}', 'Copied URL: {{url}}', 'URLをコピーしました：{{url}}'],
  toast_copy_failed: ['复制失败，请检查剪贴板权限', 'Clipboard copy failed', 'コピーに失敗しました'],
  toast_uploaded: ['已上传徽标并自动选用', 'Logo uploaded and selected', 'ロゴをアップロードして適用しました'],
  toast_upload_failed: ['上传失败：{{error}}', 'Upload failed: {{error}}', 'アップロード失敗：{{error}}'],
  toast_deleted_asset: ['已删除素材：{{name}}', 'Deleted asset: {{name}}', '素材を削除しました：{{name}}'],
  toast_delete_failed: ['删除素材失败：{{error}}', 'Delete failed: {{error}}', '削除失敗：{{error}}'],
  toast_max_presets: ['最多支持 {{max}} 个二维码预设', 'Maximum {{max}} presets allowed', 'プリセット上限は {{max}} 件です'],
  toast_min_presets: ['至少保留 1 个预设', 'Keep at least 1 preset', '最低1件のプリセットが必要です'],
  confirm_unsaved_switch: ['当前场景有未保存的修改，切换场景将丢弃更改，确定继续吗？', 'You have unsaved changes. Discard and switch scene?', '未保存の変更があります。破棄してシーンを切り替えますか？'],
  confirm_reset_scene: ['确定恢复当前场景为默认二维码配置吗？', 'Reset this scene to the default QR configuration?', 'このシーンをデフォルトのQR設定に戻しますか？'],
  confirm_delete_asset: ['确定从素材库永久删除「{{name}}」吗？', 'Permanently delete "{{name}}" from the asset library?', '「{{name}}」を素材ライブラリから完全に削除しますか？'],
  new_preset_title: ['新二维码预设', 'New QR Preset', '新しいQRプリセット'],
  new_preset_subtitle: ['扫码查看详情', 'Scan to open', '読み取って開く'],
};

export const I18N = { 'zh-CN': {}, en: {}, ja: {} };
for (const [k, [zh, en, ja]] of Object.entries(I18N_ROWS)) {
  I18N['zh-CN'][k] = zh; I18N.en[k] = en; I18N.ja[k] = ja;
}

const { clamp, normalizeHexColor, hexToRgba, computeContrastVars, el } = Dambo.utils;
export const normalizeHex = (v, fb = '#0f172a') => normalizeHexColor(v, fb);

export async function encodeQr(text, eccLevel = 'M') {
  const ecc = eccLevel === 'H' ? 'H' : 'M';
  const raw = String(text || '').trim();
  if (!raw) return { ok: false, reason: 'empty', byteLength: 0, ecc };
  const byteLength = new TextEncoder().encode(raw).length;
  try {
    const res = await Dambo.utils.encodeQr(raw, ecc);
    if (!res || !res.size || !Array.isArray(res.modules)) return { ok: false, reason: 'too_long', byteLength, ecc };
    return { ok: true, version: Math.max(1, Math.round((res.size - 17) / 4)), size: res.size, ecc, byteLength, modules: res.modules };
  } catch (_) {
    return { ok: false, reason: 'too_long', byteLength, ecc };
  }
}

export function sanitizeLogoUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  return Dambo.assets?.url ? (Dambo.assets.url(s) || '') : (/^\.\/(_assets|assets)\/[a-zA-Z0-9._/-]+$/.test(s) && !s.includes('..') ? s : '');
}

export const generatePresetId = () =>
  crypto?.randomUUID ? 'qr-' + crypto.randomUUID().slice(0, 10) : 'qr-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

export function normalizeConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const rawPresets = Array.isArray(cfg.presets) ? cfg.presets : FALLBACK_CONFIG.presets;
  const presets = [], seen = new Set();
  for (let i = 0; i < rawPresets.length && presets.length < MAX_PRESETS; i++) {
    const it = rawPresets[i];
    if (!it || typeof it !== 'object') continue;
    const id = String(it.id || '').trim().slice(0, 64) || generatePresetId();
    if (seen.has(id)) continue;
    seen.add(id);
    presets.push({ id, title: String(it.title || '').slice(0, 80), subtitle: String(it.subtitle || '').slice(0, 140), content: String(it.content || '').slice(0, 1024) });
  }
  let activeId = String(cfg.active_preset_id || '').trim().slice(0, 64);
  if (presets.length && !presets.some((p) => p.id === activeId)) activeId = presets[0].id;
  return {
    presets, active_preset_id: activeId, auto_rotate: cfg.auto_rotate === true,
    rotate_interval_sec: Math.round(clamp(cfg.rotate_interval_sec, 3, 3600, 12)),
    logo_url: sanitizeLogoUrl(cfg.logo_url),
    logo_scale: Math.round(clamp(cfg.logo_scale, 0.12, 0.3, 0.22) * 100) / 100,
    logo_radius: Math.round(clamp(cfg.logo_radius, 0, 50, 18)),
    fg_color: normalizeHexColor(cfg.fg_color, '#0f172a'),
    bg_color: normalizeHexColor(cfg.bg_color, '#ffffff'),
    module_style: cfg.module_style === 'square' ? 'square' : 'rounded',
    container_mode: cfg.container_mode === 'minimal' ? 'minimal' : 'card',
    caption_position: cfg.caption_position === 'top' ? 'top' : 'bottom',
    card_bg_color: normalizeHexColor(cfg.card_bg_color, '#0f172a'),
    card_opacity: Math.round(clamp(cfg.card_opacity, 0, 1, 0.78) * 100) / 100,
    card_padding: Math.round(clamp(cfg.card_padding, 4, 36, 14)),
    card_radius: Math.round(clamp(cfg.card_radius, 0, 36, 18)),
    locale: ['auto', 'zh-CN', 'en', 'ja'].includes(cfg.locale) ? cfg.locale : 'auto',
  };
}

export function resolveActivePreset(config, overridePresetId = '') {
  const list = Array.isArray(config.presets) ? config.presets : [];
  if (!list.length) return null;
  return (overridePresetId && list.find((p) => p.id === overridePresetId))
    || list.find((p) => p.id === config.active_preset_id) || list[0];
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
  return n;
};
const isFinder = (r, c, s) => (r < 7 && c < 7) || (r < 7 && c >= s - 7) || (r >= s - 7 && c < 7);

export function createQrSvgElement(qrResult, opts = {}) {
  const { size, modules } = qrResult;
  const darkAt = (r, c) => (Array.isArray(modules[r]) ? modules[r][c] : modules[r * size + c]);
  const quiet = 4, total = size + quiet * 2;
  const fg = normalizeHexColor(opts.fg_color, '#0f172a'), bg = normalizeHexColor(opts.bg_color, '#ffffff');
  const rounded = opts.module_style !== 'square', hasLogo = Boolean(opts.logo_url);
  const cutoutSpan = hasLogo ? size * (clamp(opts.logo_scale, 0.12, 0.3, 0.22) + 0.05) : 0;
  const cutoutMin = size / 2 - cutoutSpan / 2, cutoutMax = size / 2 + cutoutSpan / 2;
  const inCutout = (r, c) => hasLogo && r + 0.5 >= cutoutMin && r + 0.5 <= cutoutMax && c + 0.5 >= cutoutMin && c + 0.5 <= cutoutMax;

  const svg = svgEl('svg', {
    class: 'qr-svg', viewBox: `0 0 ${total} ${total}`, width: '100%', height: '100%',
    role: 'img', 'aria-label': opts.ariaLabel || 'QR Code', 'shape-rendering': rounded ? 'geometricPrecision' : 'crispEdges',
  });
  svg.appendChild(svgEl('rect', { x: 0, y: 0, width: total, height: total, fill: bg }));

  if (rounded) {
    for (const [fr, fc] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
      svg.appendChild(svgEl('rect', { x: quiet + fc + 0.5, y: quiet + fr + 0.5, width: 6, height: 6, rx: 1.45, ry: 1.45, fill: 'none', stroke: fg, 'stroke-width': 1 }));
      svg.appendChild(svgEl('rect', { x: quiet + fc + 2, y: quiet + fr + 2, width: 3, height: 3, rx: 0.85, ry: 0.85, fill: fg }));
    }
    const g = svgEl('g', { fill: fg });
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      if (darkAt(r, c) && !isFinder(r, c, size) && !inCutout(r, c))
        g.appendChild(svgEl('rect', { x: quiet + c + 0.06, y: quiet + r + 0.06, width: 0.88, height: 0.88, rx: 0.34, ry: 0.34 }));
    }
    svg.appendChild(g);
  } else {
    const parts = [];
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      if (darkAt(r, c) && (isFinder(r, c, size) || !inCutout(r, c))) parts.push(`M${quiet + c},${quiet + r}h1v1h-1z`);
    }
    svg.appendChild(svgEl('path', { d: parts.join(''), fill: fg }));
  }
  return svg;
}

const renderSeqMap = new WeakMap();

export async function renderQrWidget(hostEl, config, preset, opts = {}) {
  const seq = (renderSeqMap.get(hostEl) || 0) + 1;
  renderSeqMap.set(hostEl, seq);
  const t = typeof opts.t === 'function' ? opts.t : (k) => k;
  const safeLogo = sanitizeLogoUrl(config.logo_url);
  const content = preset ? String(preset.content || '').trim() : '';
  const title = preset ? String(preset.title || '').trim() : '';
  const subtitle = preset ? String(preset.subtitle || '').trim() : '';
  const qr = await encodeQr(content, safeLogo ? 'H' : 'M');
  if (renderSeqMap.get(hostEl) !== seq) return { qr, widget: null, stale: true };

  const isCard = config.container_mode === 'card';
  const lightCard = isCard && computeContrastVars(config.card_bg_color).isLight && config.card_opacity > 0.35;
  const widget = el('div', `qr-widget mode-${config.container_mode} cap-${config.caption_position} ${lightCard ? 'card-light' : 'card-dark'}${isCard && config.card_opacity <= 0.01 ? ' card-transparent' : ''}`);
  if (isCard) {
    widget.style.setProperty('--qr-card-bg', hexToRgba(config.card_bg_color, config.card_opacity));
    widget.style.setProperty('--qr-card-pad', `${config.card_padding}px`);
    widget.style.setProperty('--qr-card-radius', `${config.card_radius}px`);
  }

  const caption = (title || subtitle) ? el('div', 'qr-caption', title && el('div', 'qr-title', title), subtitle && el('div', 'qr-subtitle', subtitle)) : null;
  if (caption && config.caption_position === 'top') widget.appendChild(caption);

  const stage = el('div', 'qr-stage');
  stage.style.setProperty('--qr-bg', config.bg_color);
  stage.style.setProperty('--qr-inner-radius', isCard ? `${Math.max(4, config.card_radius - 6)}px` : '10px');
  if (qr.ok) {
    stage.appendChild(createQrSvgElement(qr, { fg_color: config.fg_color, bg_color: config.bg_color, module_style: config.module_style, logo_url: safeLogo, logo_scale: config.logo_scale, ariaLabel: title || 'QR Code' }));
    if (safeLogo) {
      const pct = Math.round(config.logo_scale * 1000) / 10;
      stage.appendChild(el('div', { className: 'qr-logo-box', style: { width: `${pct}%`, height: `${pct}%`, borderRadius: `${config.logo_radius}%`, backgroundColor: config.bg_color } },
        el('img', { className: 'qr-logo-img', src: safeLogo, alt: '', decoding: 'async', style: { borderRadius: `${Math.max(0, config.logo_radius - 4)}%` } })));
    }
  } else {
    stage.appendChild(el('div', 'qr-placeholder', qr.reason === 'too_long' ? t('qr_too_long') : t('qr_empty_hint')));
  }
  widget.appendChild(stage);
  if (caption && config.caption_position === 'bottom') widget.appendChild(caption);
  if (opts.rotationCount > 1 && opts.rotationIndex >= 0) {
    widget.appendChild(el('div', { className: 'qr-rot-dots', 'aria-hidden': 'true' },
      Array.from({ length: opts.rotationCount }, (_, i) => el('span', i === opts.rotationIndex ? 'qr-rot-dot active' : 'qr-rot-dot'))));
  }
  hostEl.replaceChildren(widget);
  return { qr, widget };
}
