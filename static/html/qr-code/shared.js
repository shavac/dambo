// Dambo QR Code Overlay — Pure Offline ISO/IEC 18004 QR Encoder + Crisp SVG Renderer + Shared Config/I18N

export const MAX_PRESETS = 24;

export const FALLBACK_CONFIG = {
  presets: [
    {
      id: 'preset-fans',
      title: '粉丝交流群',
      subtitle: '扫码加入吹水群',
      content: 'https://live.bilibili.com',
    },
    {
      id: 'preset-songlist',
      title: '歌回点歌单',
      subtitle: '微信 / 浏览器扫码点歌',
      content: 'https://space.bilibili.com',
    },
    {
      id: 'preset-vod',
      title: '录播频道',
      subtitle: '错过直播看回放',
      content: 'https://www.bilibili.com',
    },
  ],
  active_preset_id: 'preset-fans',
  auto_rotate: false,
  rotate_interval_sec: 12,
  logo_url: '',
  logo_scale: 0.22,
  logo_radius: 18,
  fg_color: '#0f172a',
  bg_color: '#ffffff',
  module_style: 'rounded',
  container_mode: 'card',
  caption_position: 'bottom',
  card_bg_color: '#0f172a',
  card_opacity: 0.78,
  card_padding: 14,
  card_radius: 18,
  locale: 'auto',
};

export const I18N = {
  'zh-CN': {
    plugin_title: '二维码挂件',
    manage_title: '二维码挂件 · 预设与样式编排台',
    scene_label: '目标场景',
    btn_copy_scene_url: '复制本场景浏览器源',
    btn_copy_follow_url: '复制随动浏览器源',
    btn_reset: '恢复默认',
    btn_save: '保存并同步',
    btn_saving: '保存中…',
    sec_presets: '多二维码预设管理',
    btn_add_preset: '+ 新增预设',
    badge_active: '当前激活',
    btn_activate: '设为当前',
    btn_move_up: '上移',
    btn_move_down: '下移',
    btn_duplicate: '复制',
    btn_delete: '删除',
    lbl_preset_title: '标题文案',
    ph_preset_title: '例如：粉丝交流群 / 歌回点歌单',
    lbl_preset_subtitle: '副标题 / 引导语',
    ph_preset_subtitle: '例如：微信或浏览器扫码打开',
    lbl_preset_content: '目标链接 (URL) 或纯文本内容',
    ph_preset_content: '输入 https://... 或任意文本，右侧实时离线生成二维码',
    lbl_auto_rotate: '开启多二维码定时轮播（默认关闭）',
    lbl_rotate_interval: '轮播间隔 (秒)',
    presets_empty: '暂无二维码预设，请点击右上角「+ 新增预设」',
    sec_logo: '中心徽标 (Center Logo)',
    logo_ecc_tip: '设置中心 Logo 后自动启用高容错级别 ECC Level H（30% 容错）以确保快速扫码',
    drop_title: '点击或拖拽头像 / 图标上传到安全素材库',
    drop_hint: '支持 PNG / JPG / WebP / GIF / APNG（通过 Dambo.assets 沙箱托管）',
    drop_uploading: '正在上传…',
    btn_clear_logo: '清除中心 Logo',
    lbl_logo_scale: 'Logo 尺寸比例',
    lbl_logo_radius: 'Logo 圆角 (%)',
    logo_assets_empty: '素材库暂无图标，上传后可点击选用为中心徽标',
    btn_use_logo: '选用',
    badge_logo_selected: '已选用',
    sec_style: '视觉样式与展示容器',
    lbl_fg_color: '码点前景色',
    lbl_bg_color: '码区底色',
    btn_reset_colors: '高对比默认色',
    lbl_module_style: '码点风格',
    style_square: '方正',
    style_rounded: '圆润',
    lbl_container_mode: '容器模式',
    mode_minimal: '纯二维码极简',
    mode_card: '紧凑卡片',
    lbl_caption_pos: '引导文案位置',
    pos_top: '顶部',
    pos_bottom: '底部',
    lbl_card_bg: '卡片底色',
    lbl_card_opacity: '卡片不透明度',
    lbl_card_padding: '内边距 (px)',
    lbl_card_radius: '卡片圆角 (px)',
    sec_preview: '实时高清预览（纯本地离线生成）',
    pbg_checker: '棋盘格',
    pbg_dark: '深色',
    pbg_light: '浅色',
    meta_version: '版本',
    meta_ecc: '容错',
    meta_bytes: '字节',
    meta_rotating: '轮播已开启',
    btn_preview_next: '预览下一个',
    qr_empty_hint: '请输入链接或文本内容以生成二维码',
    qr_too_long: '内容超出二维码最大容量，请精简文本',
    auth_title: '管理员解锁',
    auth_desc: '当前处于 Strict 安全模式，请输入管理令牌以继续操作。',
    auth_placeholder: '输入管理员令牌…',
    auth_cancel: '取消',
    auth_submit: '解锁并重试',
    auth_failed: '令牌验证失败：{{error}}',
    scene_unselected: '暂无可用场景',
    scene_preset_chat: '杂谈',
    scene_preset_game: '游戏',
    scene_preset_sing: '歌回',
    scene_preset_watch: '鉴赏',
    scene_preset_dashboard: '仪表台',
    toast_saved: '已保存并同步到「{{scene}}」',
    toast_save_failed: '保存失败：{{error}}',
    toast_reset_ok: '已恢复「{{scene}}」的默认配置',
    toast_copied: '已复制链接：{{url}}',
    toast_copy_failed: '复制失败，请检查剪贴板权限',
    toast_uploaded: '已上传徽标并自动选用',
    toast_upload_failed: '上传失败：{{error}}',
    toast_deleted_asset: '已删除素材：{{name}}',
    toast_delete_failed: '删除素材失败：{{error}}',
    toast_max_presets: '最多支持 {{max}} 个二维码预设',
    toast_min_presets: '至少保留 1 个预设',
    confirm_unsaved_switch: '当前场景有未保存的修改，切换场景将丢弃更改，确定继续吗？',
    confirm_reset_scene: '确定恢复当前场景为默认二维码配置吗？',
    confirm_delete_asset: '确定从素材库永久删除「{{name}}」吗？',
    new_preset_title: '新二维码预设',
    new_preset_subtitle: '扫码查看详情',
  },
  en: {
    plugin_title: 'QR Code Overlay',
    manage_title: 'QR Code Overlay · Presets & Style Studio',
    scene_label: 'Scene',
    btn_copy_scene_url: 'Copy Scene URL',
    btn_copy_follow_url: 'Copy Follow URL',
    btn_reset: 'Reset',
    btn_save: 'Save & Sync',
    btn_saving: 'Saving…',
    sec_presets: 'QR Code Presets',
    btn_add_preset: '+ Add Preset',
    badge_active: 'Active',
    btn_activate: 'Set Active',
    btn_move_up: 'Up',
    btn_move_down: 'Down',
    btn_duplicate: 'Duplicate',
    btn_delete: 'Delete',
    lbl_preset_title: 'Title',
    ph_preset_title: 'e.g. Fan Discord / Song Request List',
    lbl_preset_subtitle: 'Subtitle / Hint',
    ph_preset_subtitle: 'e.g. Scan with camera to open',
    lbl_preset_content: 'Target URL or Plain Text',
    ph_preset_content: 'Enter https://... or any text for instant offline QR preview',
    lbl_auto_rotate: 'Timed Multi-QR Rotation (off by default)',
    lbl_rotate_interval: 'Interval (sec)',
    presets_empty: 'No presets yet. Click "+ Add Preset" above.',
    sec_logo: 'Center Logo',
    logo_ecc_tip: 'ECC Level H (30% recovery) is automatically enabled whenever a Center Logo is active.',
    drop_title: 'Click or drag an avatar / icon to upload',
    drop_hint: 'PNG / JPG / WebP / GIF / APNG (hosted in Dambo.assets sandbox)',
    drop_uploading: 'Uploading…',
    btn_clear_logo: 'Clear Logo',
    lbl_logo_scale: 'Logo Size Ratio',
    lbl_logo_radius: 'Logo Radius (%)',
    logo_assets_empty: 'No uploaded icons yet. Upload one to select it as your Center Logo.',
    btn_use_logo: 'Use',
    badge_logo_selected: 'Selected',
    sec_style: 'Visual Style & Container',
    lbl_fg_color: 'Module Color',
    lbl_bg_color: 'QR Background',
    btn_reset_colors: 'High-Contrast Default',
    lbl_module_style: 'Module Style',
    style_square: 'Square',
    style_rounded: 'Rounded',
    lbl_container_mode: 'Container Mode',
    mode_minimal: 'Minimal QR',
    mode_card: 'Compact Card',
    lbl_caption_pos: 'Caption Position',
    pos_top: 'Top',
    pos_bottom: 'Bottom',
    lbl_card_bg: 'Card Color',
    lbl_card_opacity: 'Card Opacity',
    lbl_card_padding: 'Padding (px)',
    lbl_card_radius: 'Card Radius (px)',
    sec_preview: 'Live High-DPI Preview (Offline)',
    pbg_checker: 'Checker',
    pbg_dark: 'Dark',
    pbg_light: 'Light',
    meta_version: 'Ver',
    meta_ecc: 'ECC',
    meta_bytes: 'Bytes',
    meta_rotating: 'Rotation ON',
    btn_preview_next: 'Preview Next',
    qr_empty_hint: 'Enter a URL or text to generate a QR code',
    qr_too_long: 'Content exceeds QR code capacity; please shorten it',
    auth_title: 'Admin Unlock',
    auth_desc: 'Strict security mode requires the admin token to modify assets or config.',
    auth_placeholder: 'Enter admin token…',
    auth_cancel: 'Cancel',
    auth_submit: 'Unlock & Retry',
    auth_failed: 'Unlock failed: {{error}}',
    scene_unselected: 'No Scenes',
    scene_preset_chat: 'Chat',
    scene_preset_game: 'Game',
    scene_preset_sing: 'Sing',
    scene_preset_watch: 'Watch',
    scene_preset_dashboard: 'Dashboard',
    toast_saved: 'Saved & synced to "{{scene}}"',
    toast_save_failed: 'Save failed: {{error}}',
    toast_reset_ok: 'Reset "{{scene}}" to default',
    toast_copied: 'Copied URL: {{url}}',
    toast_copy_failed: 'Clipboard copy failed',
    toast_uploaded: 'Logo uploaded and selected',
    toast_upload_failed: 'Upload failed: {{error}}',
    toast_deleted_asset: 'Deleted asset: {{name}}',
    toast_delete_failed: 'Delete failed: {{error}}',
    toast_max_presets: 'Maximum {{max}} presets allowed',
    toast_min_presets: 'Keep at least 1 preset',
    confirm_unsaved_switch: 'You have unsaved changes. Discard and switch scene?',
    confirm_reset_scene: 'Reset this scene to the default QR configuration?',
    confirm_delete_asset: 'Permanently delete "{{name}}" from the asset library?',
    new_preset_title: 'New QR Preset',
    new_preset_subtitle: 'Scan to open',
  },
  ja: {
    plugin_title: 'QRコードウィジェット',
    manage_title: 'QRコードウィジェット · プリセット＆スタイル編集',
    scene_label: '対象シーン',
    btn_copy_scene_url: 'シーンURLをコピー',
    btn_copy_follow_url: '追従URLをコピー',
    btn_reset: '初期化',
    btn_save: '保存して同期',
    btn_saving: '保存中…',
    sec_presets: 'QRコードプリセット管理',
    btn_add_preset: '+ プリセット追加',
    badge_active: '表示中',
    btn_activate: '表示に設定',
    btn_move_up: '上へ',
    btn_move_down: '下へ',
    btn_duplicate: '複製',
    btn_delete: '削除',
    lbl_preset_title: 'タイトル',
    ph_preset_title: '例：ファンコミュニティ / 歌枠リクエスト',
    lbl_preset_subtitle: 'サブタイトル / 案内文',
    ph_preset_subtitle: '例：スマホで読み取ってアクセス',
    lbl_preset_content: 'URL またはテキスト内容',
    ph_preset_content: 'https://... または任意のテキストを入力（ローカル即時生成）',
    lbl_auto_rotate: '複数QRの自動ローテーション（デフォルトOFF）',
    lbl_rotate_interval: '切替間隔 (秒)',
    presets_empty: 'プリセットがありません。「+ プリセット追加」から作成してください。',
    sec_logo: '中央ロゴ (Center Logo)',
    logo_ecc_tip: '中央ロゴを設定すると、誤り訂正レベル ECC H（30%復元）が自動で有効になります。',
    drop_title: 'クリックまたは画像をドラッグしてアップロード',
    drop_hint: 'PNG / JPG / WebP / GIF / APNG 対応（Dambo.assets サンドボックス保管）',
    drop_uploading: 'アップロード中…',
    btn_clear_logo: 'ロゴを解除',
    lbl_logo_scale: 'ロゴサイズ比率',
    lbl_logo_radius: 'ロゴ角丸 (%)',
    logo_assets_empty: 'アップロード済みアイコンがありません。追加して中央ロゴに設定できます。',
    btn_use_logo: '使用',
    badge_logo_selected: '選択中',
    sec_style: '外観・コンテナ設定',
    lbl_fg_color: 'コード前景色',
    lbl_bg_color: 'コード背景色',
    btn_reset_colors: '高コントラスト標準',
    lbl_module_style: 'ドット形状',
    style_square: 'スクエア',
    style_rounded: 'ラウンド',
    lbl_container_mode: '表示モード',
    mode_minimal: 'QR単体（極簡）',
    mode_card: 'コンパクトカード',
    lbl_caption_pos: 'テキスト位置',
    pos_top: '上部',
    pos_bottom: '下部',
    lbl_card_bg: 'カード背景色',
    lbl_card_opacity: 'カード不透明度',
    lbl_card_padding: '内側余白 (px)',
    lbl_card_radius: 'カード角丸 (px)',
    sec_preview: 'リアルタイム高精細プレビュー（オフライン生成）',
    pbg_checker: '市松',
    pbg_dark: 'ダーク',
    pbg_light: 'ライト',
    meta_version: 'Ver',
    meta_ecc: '訂正',
    meta_bytes: 'バイト',
    meta_rotating: 'ローテON',
    btn_preview_next: '次をプレビュー',
    qr_empty_hint: 'URLまたはテキストを入力するとQRコードを生成します',
    qr_too_long: 'テキストが長すぎてQRコードの容量を超えています',
    auth_title: '管理者ロック解除',
    auth_desc: 'Strict モードでは素材・設定変更に管理トークンが必要です。',
    auth_placeholder: '管理トークンを入力…',
    auth_cancel: 'キャンセル',
    auth_submit: '解除して再試行',
    auth_failed: '認証エラー：{{error}}',
    scene_unselected: 'シーンなし',
    scene_preset_chat: '雑談',
    scene_preset_game: 'ゲーム',
    scene_preset_sing: '歌枠',
    scene_preset_watch: '同時視聴',
    scene_preset_dashboard: '配信ダッシュボード',
    toast_saved: '「{{scene}}」に保存・同期しました',
    toast_save_failed: '保存失敗：{{error}}',
    toast_reset_ok: '「{{scene}}」を初期設定に戻しました',
    toast_copied: 'URLをコピーしました：{{url}}',
    toast_copy_failed: 'コピーに失敗しました',
    toast_uploaded: 'ロゴをアップロードして適用しました',
    toast_upload_failed: 'アップロード失敗：{{error}}',
    toast_deleted_asset: '素材を削除しました：{{name}}',
    toast_delete_failed: '削除失敗：{{error}}',
    toast_max_presets: 'プリセット上限は {{max}} 件です',
    toast_min_presets: '最低1件のプリセットが必要です',
    confirm_unsaved_switch: '未保存の変更があります。破棄してシーンを切り替えますか？',
    confirm_reset_scene: 'このシーンをデフォルトのQR設定に戻しますか？',
    confirm_delete_asset: '「{{name}}」を素材ライブラリから完全に削除しますか？',
    new_preset_title: '新しいQRプリセット',
    new_preset_subtitle: '読み取って開く',
  },
};

// ============================================================================
// Pure Offline ISO/IEC 18004 QR Code Encoder (Byte Mode, Versions 1..14, M & H)
// ============================================================================

// [totalDataCW, ecCWPerBlock, g1Blocks, g1DataCW, g2Blocks, g2DataCW]
const EC_TABLE = {
  M: [
    null,
    [16, 10, 1, 16, 0, 0],   // v1
    [28, 16, 1, 28, 0, 0],   // v2
    [44, 26, 1, 44, 0, 0],   // v3
    [64, 18, 2, 32, 0, 0],   // v4
    [86, 24, 2, 43, 0, 0],   // v5
    [108, 16, 4, 27, 0, 0],  // v6
    [124, 18, 4, 31, 0, 0],  // v7
    [154, 22, 2, 38, 2, 39], // v8
    [182, 22, 3, 36, 2, 37], // v9
    [216, 26, 4, 43, 1, 44], // v10
    [254, 30, 1, 50, 4, 51], // v11
    [290, 22, 6, 36, 2, 37], // v12
    [334, 22, 8, 37, 1, 38], // v13
    [365, 24, 4, 40, 5, 41], // v14
  ],
  H: [
    null,
    [9, 17, 1, 9, 0, 0],     // v1
    [16, 28, 1, 16, 0, 0],   // v2
    [26, 22, 2, 13, 0, 0],   // v3
    [36, 16, 4, 9, 0, 0],    // v4
    [46, 22, 2, 11, 2, 12],  // v5
    [60, 28, 4, 15, 0, 0],   // v6
    [66, 26, 4, 13, 1, 14],  // v7
    [86, 26, 4, 14, 2, 15],  // v8
    [100, 24, 4, 12, 4, 13], // v9
    [122, 28, 6, 15, 2, 16], // v10
    [140, 24, 3, 12, 8, 13], // v11
    [158, 28, 7, 14, 4, 15], // v12
    [180, 22, 12, 11, 4, 12],// v13
    [197, 24, 11, 12, 5, 13],// v14
  ],
};

const ALIGNMENT_POS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

const RS_POLY_CACHE = new Map();
function rsGeneratorPoly(degree) {
  if (RS_POLY_CACHE.has(degree)) return RS_POLY_CACHE.get(degree);
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  RS_POLY_CACHE.set(degree, poly);
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(out);
}

function pickVersion(byteLen, ecc) {
  const table = EC_TABLE[ecc];
  for (let v = 1; v <= 14; v++) {
    const totalDataCW = table[v][0];
    const countBits = v < 10 ? 8 : 16;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= totalDataCW * 8) return v;
  }
  return -1;
}

function buildCodewords(bytes, version, ecc) {
  const [totalDataCW, ecPerBlock, g1B, g1DCW, g2B, g2DCW] = EC_TABLE[ecc][version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version < 10 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);

  const capacityBits = totalDataCW * 8;
  const termLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCW = new Uint8Array(totalDataCW);
  let cwIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataCW[cwIdx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (cwIdx < totalDataCW) {
    dataCW[cwIdx++] = padBytes[padIdx];
    padIdx ^= 1;
  }

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let b = 0; b < g1B; b++) {
    const slice = dataCW.subarray(offset, offset + g1DCW);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
    offset += g1DCW;
  }
  for (let b = 0; b < g2B; b++) {
    const slice = dataCW.subarray(offset, offset + g2DCW);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
    offset += g2DCW;
  }

  const totalBlocks = g1B + g2B;
  const maxDataLen = Math.max(g1DCW, g2DCW);
  const interleaved = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < totalBlocks; b++) {
      if (i < dataBlocks[b].length) interleaved.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < totalBlocks; b++) {
      interleaved.push(ecBlocks[b][i]);
    }
  }
  return new Uint8Array(interleaved);
}

function bchFormatInfo(ecc, mask) {
  const ecBits = ecc === 'H' ? 0b10 : 0b00; // H = 10, M = 00
  const data = (ecBits << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionInfo(version) {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) {
    if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
  }
  return (version << 12) | rem;
}

function buildBaseMatrix(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + 1-module white separator
  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = (i & 1) === 0;
    if (!isFunc[6][i]) setFunc(6, i, dark);
    if (!isFunc[i][6]) setFunc(i, 6, dark);
  }

  // Alignment patterns
  const centers = ALIGNMENT_POS[version];
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const cr = centers[i];
      const cc = centers[j];
      if (isFunc[cr][cc]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Reserve format info strips
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);

  // Fixed dark module
  setFunc(size - 8, 8, true);

  // Version info (v7+)
  if (version >= 7) {
    const vBits = bchVersionInfo(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  return { size, modules, isFunc };
}

function placeDataBits(size, modules, isFunc, codewords) {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = rightCol - dx;
        if (isFunc[r][c]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          dark = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        modules[r][c] = dark;
      }
    }
    upward = !upward;
  }
}

function maskCond(mask, r, c) {
  switch (mask) {
    case 0: return ((r + c) & 1) === 0;
    case 1: return (r & 1) === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (((r >>> 1) + Math.floor(c / 3)) & 1) === 0;
    case 5: return ((r * c) & 1) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) & 1) + ((r * c) % 3)) & 1) === 0;
    case 7: return ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0;
    default: return false;
  }
}

function writeFormatInfo(size, modules, ecc, mask) {
  const bits = bchFormatInfo(ecc, mask);
  const b = (pos) => (bits >>> pos) & 1;

  // Copy 1: around top-left finder
  for (let i = 0; i <= 5; i++) modules[8][i] = b(14 - i);
  modules[8][7] = b(8);
  modules[8][8] = b(7);
  modules[7][8] = b(6);
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = b(5 - i);

  // Copy 2: bottom-left + top-right
  for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = b(14 - i);
  for (let i = 0; i < 8; i++) modules[8][size - 8 + i] = b(7 - i);
}

function evaluatePenalty(size, m) {
  let score = 0;

  // Rule 1: 5+ consecutive same-color modules in rows and columns
  for (let r = 0; r < size; r++) {
    let runColor = m[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (m[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = m[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = m[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (m[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = m[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const checkLine = (getBit) => {
    let bits = 0;
    for (let i = 0; i < size; i++) {
      bits = ((bits << 1) | getBit(i)) & 0x7ff;
      if (i >= 10 && (bits === 0b10111010000 || bits === 0b00001011101)) {
        score += 40;
      }
    }
  };
  for (let r = 0; r < size; r++) checkLine((c) => m[r][c]);
  for (let c = 0; c < size; c++) checkLine((r) => m[r][c]);

  // Rule 4: Dark/light balance
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) dark += m[r][c];
  }
  const total = size * size;
  const k = Math.floor(Math.abs((dark * 20) - (total * 10)) / total);
  score += k * 10;

  return score;
}

export function encodeQr(text, eccLevel = 'M') {
  const ecc = eccLevel === 'H' ? 'H' : 'M';
  const raw = String(text || '');
  if (!raw) return { ok: false, reason: 'empty', byteLength: 0, ecc };

  const bytes = utf8Bytes(raw);
  const version = pickVersion(bytes.length, ecc);
  if (version < 0) return { ok: false, reason: 'too_long', byteLength: bytes.length, ecc };

  const codewords = buildCodewords(bytes, version, ecc);
  const { size, modules, isFunc } = buildBaseMatrix(version);
  placeDataBits(size, modules, isFunc, codewords);

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = modules.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCond(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatInfo(size, candidate, ecc, mask);
    const score = evaluatePenalty(size, candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return {
    ok: true,
    version,
    size,
    ecc,
    mask: bestMask,
    byteLength: bytes.length,
    modules: bestModules,
  };
}

// ============================================================================
// Shared Config Normalization & Helpers
// ============================================================================

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeHex(val, fallback) {
  const s = String(val || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
  }
  return fallback;
}

export function hexToRgbaCss(hex, alpha) {
  const clean = normalizeHex(hex, '#0f172a');
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  const a = Math.round(clampNum(alpha, 0, 1, 1) * 100) / 100;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function isLightHex(hex) {
  const clean = normalizeHex(hex, '#0f172a');
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62;
}

export function sanitizeLogoUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (typeof Dambo !== 'undefined' && Dambo.assets && typeof Dambo.assets.url === 'function') {
    return Dambo.assets.url(s) || '';
  }
  if (/^\.\/(_assets|assets)\/[a-zA-Z0-9._/-]+$/.test(s) && !s.includes('..')) {
    return s;
  }
  return '';
}

export function generatePresetId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'qr-' + crypto.randomUUID().slice(0, 10);
  }
  return 'qr-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

export function normalizeConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const rawPresets = Array.isArray(cfg.presets) ? cfg.presets : FALLBACK_CONFIG.presets;
  const presets = [];
  const seen = new Set();

  for (let i = 0; i < rawPresets.length && presets.length < MAX_PRESETS; i++) {
    const it = rawPresets[i];
    if (!it || typeof it !== 'object') continue;
    const id = String(it.id || '').trim().slice(0, 64) || generatePresetId();
    if (seen.has(id)) continue;
    seen.add(id);
    presets.push({
      id,
      title: String(it.title || '').slice(0, 80),
      subtitle: String(it.subtitle || '').slice(0, 140),
      content: String(it.content || '').slice(0, 1024),
    });
  }

  let activeId = String(cfg.active_preset_id || '').trim().slice(0, 64);
  if (presets.length > 0 && !presets.some((p) => p.id === activeId)) {
    activeId = presets[0].id;
  }

  const locale = ['auto', 'zh-CN', 'en', 'ja'].includes(cfg.locale) ? cfg.locale : 'auto';

  return {
    presets,
    active_preset_id: activeId,
    auto_rotate: cfg.auto_rotate === true,
    rotate_interval_sec: Math.round(clampNum(cfg.rotate_interval_sec, 3, 3600, 12)),
    logo_url: sanitizeLogoUrl(cfg.logo_url),
    logo_scale: Math.round(clampNum(cfg.logo_scale, 0.12, 0.3, 0.22) * 100) / 100,
    logo_radius: Math.round(clampNum(cfg.logo_radius, 0, 50, 18)),
    fg_color: normalizeHex(cfg.fg_color, '#0f172a'),
    bg_color: normalizeHex(cfg.bg_color, '#ffffff'),
    module_style: cfg.module_style === 'square' ? 'square' : 'rounded',
    container_mode: cfg.container_mode === 'minimal' ? 'minimal' : 'card',
    caption_position: cfg.caption_position === 'top' ? 'top' : 'bottom',
    card_bg_color: normalizeHex(cfg.card_bg_color, '#0f172a'),
    card_opacity: Math.round(clampNum(cfg.card_opacity, 0, 1, 0.78) * 100) / 100,
    card_padding: Math.round(clampNum(cfg.card_padding, 4, 36, 14)),
    card_radius: Math.round(clampNum(cfg.card_radius, 0, 36, 18)),
    locale,
  };
}

export function resolveActivePreset(config, overridePresetId = '') {
  const list = Array.isArray(config.presets) ? config.presets : [];
  if (!list.length) return null;
  if (overridePresetId) {
    const found = list.find((p) => p.id === overridePresetId);
    if (found) return found;
  }
  return list.find((p) => p.id === config.active_preset_id) || list[0];
}

// ============================================================================
// Crisp High-DPI Vector SVG Renderer + Shared Widget Renderer (Pure DOM API)
// ============================================================================

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function isFinderCell(r, c, size) {
  if (r < 7 && c < 7) return true;
  if (r < 7 && c >= size - 7) return true;
  if (r >= size - 7 && c < 7) return true;
  return false;
}

export function createQrSvgElement(qrResult, opts = {}) {
  const { size, modules } = qrResult;
  const quiet = 4;
  const total = size + quiet * 2;
  const fg = normalizeHex(opts.fg_color, '#0f172a');
  const bg = normalizeHex(opts.bg_color, '#ffffff');
  const rounded = opts.module_style !== 'square';
  const hasLogo = Boolean(opts.logo_url);
  const logoScale = clampNum(opts.logo_scale, 0.12, 0.3, 0.22);

  // Safe center cutout window in module coordinates when a Center Logo is active
  const cutoutSpan = hasLogo ? size * (logoScale + 0.05) : 0;
  const center = size / 2;
  const cutoutMin = center - cutoutSpan / 2;
  const cutoutMax = center + cutoutSpan / 2;

  const svg = svgEl('svg', {
    class: 'qr-svg',
    viewBox: `0 0 ${total} ${total}`,
    width: '100%',
    height: '100%',
    role: 'img',
    'aria-label': opts.ariaLabel || 'QR Code',
    'shape-rendering': rounded ? 'geometricPrecision' : 'crispEdges',
  });

  // Quiet zone + QR background
  svg.appendChild(svgEl('rect', {
    x: 0,
    y: 0,
    width: total,
    height: total,
    fill: bg,
  }));

  if (rounded) {
    // Draw 3 smooth rounded finder patterns
    const finders = [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ];
    for (const [fr, fc] of finders) {
      svg.appendChild(svgEl('rect', {
        x: quiet + fc + 0.5,
        y: quiet + fr + 0.5,
        width: 6,
        height: 6,
        rx: 1.45,
        ry: 1.45,
        fill: 'none',
        stroke: fg,
        'stroke-width': 1,
      }));
      svg.appendChild(svgEl('rect', {
        x: quiet + fc + 2,
        y: quiet + fr + 2,
        width: 3,
        height: 3,
        rx: 0.85,
        ry: 0.85,
        fill: fg,
      }));
    }

    // Draw rounded data modules
    const g = svgEl('g', { fill: fg });
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!modules[r][c] || isFinderCell(r, c, size)) continue;
        if (hasLogo && r + 0.5 >= cutoutMin && r + 0.5 <= cutoutMax && c + 0.5 >= cutoutMin && c + 0.5 <= cutoutMax) {
          continue;
        }
        g.appendChild(svgEl('rect', {
          x: quiet + c + 0.06,
          y: quiet + r + 0.06,
          width: 0.88,
          height: 0.88,
          rx: 0.34,
          ry: 0.34,
        }));
      }
    }
    svg.appendChild(g);
  } else {
    // Crisp square modules combined into a single SVG path for razor-sharp rendering
    const parts = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!modules[r][c]) continue;
        if (hasLogo && !isFinderCell(r, c, size) && r + 0.5 >= cutoutMin && r + 0.5 <= cutoutMax && c + 0.5 >= cutoutMin && c + 0.5 <= cutoutMax) {
          continue;
        }
        parts.push(`M${quiet + c},${quiet + r}h1v1h-1z`);
      }
    }
    svg.appendChild(svgEl('path', {
      d: parts.join(''),
      fill: fg,
    }));
  }

  return svg;
}

function createDomEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function renderQrWidget(hostEl, config, preset, opts = {}) {
  const t = typeof opts.t === 'function' ? opts.t : (k) => k;
  const safeLogo = sanitizeLogoUrl(config.logo_url);
  const eccLevel = safeLogo ? 'H' : 'M';
  const content = preset ? String(preset.content || '').trim() : '';
  const title = preset ? String(preset.title || '').trim() : '';
  const subtitle = preset ? String(preset.subtitle || '').trim() : '';
  const qr = encodeQr(content, eccLevel);

  const widget = createDomEl(
    'div',
    `qr-widget mode-${config.container_mode} cap-${config.caption_position}`
  );

  if (config.container_mode === 'card') {
    widget.style.setProperty('--qr-card-bg', hexToRgbaCss(config.card_bg_color, config.card_opacity));
    widget.style.setProperty('--qr-card-pad', `${config.card_padding}px`);
    widget.style.setProperty('--qr-card-radius', `${config.card_radius}px`);
    const lightCard = isLightHex(config.card_bg_color) && config.card_opacity > 0.35;
    widget.classList.add(lightCard ? 'card-light' : 'card-dark');
    if (config.card_opacity <= 0.01) widget.classList.add('card-transparent');
  } else {
    widget.classList.add('card-dark');
  }

  const hasCaption = Boolean(title || subtitle);
  const buildCaption = () => {
    const cap = createDomEl('div', 'qr-caption');
    if (title) cap.appendChild(createDomEl('div', 'qr-title', title));
    if (subtitle) cap.appendChild(createDomEl('div', 'qr-subtitle', subtitle));
    return cap;
  };

  if (hasCaption && config.caption_position === 'top') {
    widget.appendChild(buildCaption());
  }

  const stage = createDomEl('div', 'qr-stage');
  stage.style.setProperty('--qr-bg', config.bg_color);
  stage.style.setProperty('--qr-inner-radius', config.container_mode === 'card'
    ? `${Math.max(4, config.card_radius - 6)}px`
    : '10px');

  if (qr.ok) {
    const svg = createQrSvgElement(qr, {
      fg_color: config.fg_color,
      bg_color: config.bg_color,
      module_style: config.module_style,
      logo_url: safeLogo,
      logo_scale: config.logo_scale,
      ariaLabel: title || 'QR Code',
    });
    stage.appendChild(svg);

    if (safeLogo) {
      const pct = Math.round(config.logo_scale * 1000) / 10;
      const logoBox = createDomEl('div', 'qr-logo-box');
      logoBox.style.width = `${pct}%`;
      logoBox.style.height = `${pct}%`;
      logoBox.style.borderRadius = `${config.logo_radius}%`;
      logoBox.style.backgroundColor = config.bg_color;

      const img = document.createElement('img');
      img.className = 'qr-logo-img';
      img.src = safeLogo;
      img.alt = '';
      img.decoding = 'async';
      img.style.borderRadius = `${Math.max(0, config.logo_radius - 4)}%`;
      logoBox.appendChild(img);
      stage.appendChild(logoBox);
    }
  } else {
    const msg = qr.reason === 'too_long' ? t('qr_too_long') : t('qr_empty_hint');
    stage.appendChild(createDomEl('div', 'qr-placeholder', msg));
  }

  widget.appendChild(stage);

  if (hasCaption && config.caption_position === 'bottom') {
    widget.appendChild(buildCaption());
  }

  if (opts.rotationCount > 1 && opts.rotationIndex >= 0) {
    const dots = createDomEl('div', 'qr-rot-dots');
    dots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < opts.rotationCount; i++) {
      dots.appendChild(createDomEl('span', i === opts.rotationIndex ? 'qr-rot-dot active' : 'qr-rot-dot'));
    }
    widget.appendChild(dots);
  }

  hostEl.replaceChildren(widget);
  return { qr, widget };
}
