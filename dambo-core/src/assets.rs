use crate::plugin::{PluginApiError, is_valid_plugin_id};
use http::StatusCode;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

/// Maximum accepted image width or height in pixels to prevent decompression-bomb dimensions.
pub const ASSET_MAX_DIMENSION: u32 = 16_384;

/// Internal metadata index file stored inside each plugin's asset sandbox directory.
const INDEX_FILE_NAME: &str = "_index.json";

/// Monotonic nonce combined with timestamp for collision-free server-generated asset IDs.
static ASSET_ID_SEQ: AtomicU64 = AtomicU64::new(1);

/// Optional storage quotas for plugin-uploaded assets (`0` = unlimited).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct AssetQuotaConfig {
    /// Maximum size in bytes for a single uploaded file (`0` = unlimited).
    pub max_file_bytes: u64,
    /// Maximum total bytes across all uploaded files for one plugin (`0` = unlimited).
    pub max_plugin_bytes: u64,
    /// Maximum number of uploaded files for one plugin (`0` = unlimited).
    pub max_plugin_count: usize,
}

/// Supported image & animation formats verified strictly by binary magic bytes and headers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImageFormat {
    Png,
    Apng,
    Jpeg,
    Webp,
    Gif,
}

impl ImageFormat {
    /// Canonical lowercase format identifier returned in API metadata.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Apng => "apng",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Gif => "gif",
        }
    }

    /// Canonical filename extension used on disk.
    ///
    /// APNG files are stored with `.png` and served as `image/png` so every browser,
    /// OBS CEF, WebView2, and WebKitGTK engine decodes the `acTL` animation natively.
    #[must_use]
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Png | Self::Apng => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Gif => "gif",
        }
    }

    /// Safe `Content-Type` header derived solely from the verified binary format.
    #[must_use]
    pub const fn mime_type(self) -> &'static str {
        match self {
            Self::Png | Self::Apng => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Gif => "image/gif",
        }
    }
}

/// Verified image metadata parsed directly from raw file bytes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ImageMeta {
    pub format: ImageFormat,
    pub width: u32,
    pub height: u32,
    pub animated: bool,
}

/// Persisted metadata for a single user-uploaded asset stored inside `_index.json`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct StoredAssetRecord {
    id: String,
    filename: String,
    name: String,
    format: String,
    mime: String,
    size: u64,
    width: u32,
    height: u32,
    animated: bool,
    created_at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct StoredAssetIndex {
    #[serde(default)]
    assets: Vec<StoredAssetRecord>,
}

/// Public DTO representing an asset belonging to the calling plugin (`upload` or bundled `preset`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AssetItemDto {
    pub id: String,
    pub name: String,
    pub url: String,
    pub source: String,
    pub readonly: bool,
    pub format: String,
    pub mime: String,
    pub size: u64,
    pub width: u32,
    pub height: u32,
    pub animated: bool,
    pub created_at: u64,
}

/// Quota and current usage summary for a plugin's uploaded asset sandbox (`0` = unlimited).
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AssetQuotaDto {
    pub used_bytes: u64,
    pub max_total_bytes: u64,
    pub max_file_bytes: u64,
    pub count: usize,
    pub max_count: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AssetListResponse {
    pub plugin_id: String,
    pub assets: Vec<AssetItemDto>,
    pub quota: AssetQuotaDto,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AssetUploadResponse {
    pub asset: AssetItemDto,
    pub quota: AssetQuotaDto,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct AssetDeleteResponse {
    pub deleted: bool,
    pub id: String,
    pub quota: AssetQuotaDto,
}

fn now_unix_ms() -> u64 {
    chrono::Utc::now().timestamp_millis().max(0) as u64
}

/// Validate a server-generated uploaded asset ID (`u_<digits>_<hex>`).
#[must_use]
pub fn is_valid_uploaded_asset_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("u_") else {
        return false;
    };
    let Some((ts, nonce)) = rest.split_once('_') else {
        return false;
    };
    !ts.is_empty()
        && ts.len() <= 20
        && ts.bytes().all(|b| b.is_ascii_digit())
        && (4..=16).contains(&nonce.len())
        && nonce
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Validate a server-generated uploaded filename (`u_<digits>_<hex>.<ext>`).
///
/// Strictly rejects path separators, `..`, dotfiles, `_index.json`, and non-image extensions.
#[must_use]
pub fn is_valid_uploaded_filename(filename: &str) -> bool {
    let Some((stem, ext)) = filename.rsplit_once('.') else {
        return false;
    };
    is_valid_uploaded_asset_id(stem) && matches!(ext, "png" | "jpg" | "webp" | "gif")
}

/// Derive safe `Content-Type` from a strictly validated uploaded filename extension.
#[must_use]
pub fn mime_for_uploaded_filename(filename: &str) -> Option<&'static str> {
    if !is_valid_uploaded_filename(filename) {
        return None;
    }
    let ext = filename.rsplit_once('.')?.1;
    match ext {
        "png" => Some("image/png"),
        "jpg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

/// Sanitize an optional user-supplied display name (never used as an on-disk path).
fn sanitize_display_name(raw: Option<&str>, fallback: &str) -> String {
    let Some(raw) = raw else {
        return fallback.to_string();
    };
    // Strip any path prefix if a client sent a full path
    let leaf = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    let cleaned: String = leaf
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(120)
        .collect();
    if cleaned.is_empty() {
        fallback.to_string()
    } else {
        cleaned
    }
}

/// Inspect raw binary bytes to verify that they constitute a structurally valid
/// PNG, APNG, JPEG, GIF, or WebP image.
///
/// Rejects SVG, HTML, polyglot trailing garbage (for PNG), forged headers without
/// valid dimension frames, zero/oversized dimensions, and truncated streams.
pub fn inspect_image_bytes(bytes: &[u8]) -> Result<ImageMeta, PluginApiError> {
    if bytes.is_empty() {
        return Err(PluginApiError::invalid_argument(
            "Uploaded asset payload cannot be empty",
        ));
    }

    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return parse_png_or_apng(bytes);
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return parse_jpeg(bytes);
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return parse_gif(bytes);
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return parse_webp(bytes);
    }

    Err(PluginApiError::new(
        StatusCode::UNSUPPORTED_MEDIA_TYPE,
        "UNSUPPORTED_MEDIA_TYPE",
        "Only valid PNG, APNG, JPG, WebP, and GIF image files are allowed",
    ))
}

fn validate_dimensions(width: u32, height: u32) -> Result<(), PluginApiError> {
    if width == 0 || height == 0 || width > ASSET_MAX_DIMENSION || height > ASSET_MAX_DIMENSION {
        return Err(PluginApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_IMAGE",
            format!(
                "Image dimensions {}x{} are out of supported range (1..={})",
                width, height, ASSET_MAX_DIMENSION
            ),
        ));
    }
    Ok(())
}

fn invalid_image(msg: &str) -> PluginApiError {
    PluginApiError::new(StatusCode::BAD_REQUEST, "INVALID_IMAGE", msg)
}

fn parse_png_or_apng(bytes: &[u8]) -> Result<ImageMeta, PluginApiError> {
    // 8-byte signature + 25-byte IHDR chunk (4 len + 4 type + 13 data + 4 crc)
    if bytes.len() < 33 {
        return Err(invalid_image("Truncated PNG header"));
    }
    let ihdr_len = u32::from_be_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]);
    if ihdr_len != 13 || &bytes[12..16] != b"IHDR" {
        return Err(invalid_image("PNG missing valid IHDR chunk"));
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    validate_dimensions(width, height)?;

    let mut pos: usize = 8;
    let mut seen_idat = false;
    let mut seen_iend = false;
    let mut is_apng = false;

    while pos < bytes.len() {
        let header_end = pos
            .checked_add(8)
            .ok_or_else(|| invalid_image("PNG chunk offset overflow"))?;
        if header_end > bytes.len() {
            return Err(invalid_image("Truncated PNG chunk header"));
        }
        let chunk_len =
            u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]])
                as usize;
        let chunk_type = &bytes[pos + 4..pos + 8];
        let data_start = header_end;
        let data_end = data_start
            .checked_add(chunk_len)
            .ok_or_else(|| invalid_image("PNG chunk length overflow"))?;
        let chunk_end = data_end
            .checked_add(4)
            .ok_or_else(|| invalid_image("PNG chunk CRC overflow"))?;
        if chunk_end > bytes.len() {
            return Err(invalid_image("Truncated PNG chunk body"));
        }

        if chunk_type == b"acTL" && !seen_idat && chunk_len == 8 {
            let num_frames = u32::from_be_bytes([
                bytes[data_start],
                bytes[data_start + 1],
                bytes[data_start + 2],
                bytes[data_start + 3],
            ]);
            if num_frames >= 1 {
                is_apng = true;
            }
        } else if chunk_type == b"IDAT" {
            seen_idat = true;
        } else if chunk_type == b"IEND" {
            if chunk_len != 0 {
                return Err(invalid_image("Invalid non-empty PNG IEND chunk"));
            }
            seen_iend = true;
            pos = chunk_end;
            break;
        }
        pos = chunk_end;
    }

    if !seen_idat || !seen_iend {
        return Err(invalid_image(
            "Incomplete PNG stream (missing IDAT or IEND)",
        ));
    }
    if pos != bytes.len() {
        return Err(invalid_image("Unexpected trailing data after PNG IEND"));
    }

    Ok(ImageMeta {
        format: if is_apng {
            ImageFormat::Apng
        } else {
            ImageFormat::Png
        },
        width,
        height,
        animated: is_apng,
    })
}

fn parse_jpeg(bytes: &[u8]) -> Result<ImageMeta, PluginApiError> {
    if bytes.len() < 16 {
        return Err(invalid_image("Truncated JPEG image"));
    }
    let mut pos: usize = 2;
    let mut dims: Option<(u32, u32)> = None;
    let mut reached_sos = false;

    while pos < bytes.len() {
        if bytes[pos] != 0xFF {
            return Err(invalid_image("Invalid JPEG marker framing"));
        }
        while pos < bytes.len() && bytes[pos] == 0xFF {
            pos += 1;
        }
        if pos >= bytes.len() {
            return Err(invalid_image("Truncated JPEG marker"));
        }
        let marker = bytes[pos];
        pos += 1;

        // End of Image
        if marker == 0xD9 {
            break;
        }
        // Standalone markers with no length field (TEM / RST0..RST7)
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        if pos + 2 > bytes.len() {
            return Err(invalid_image("Truncated JPEG segment length"));
        }
        let seg_len = u16::from_be_bytes([bytes[pos], bytes[pos + 1]]) as usize;
        if seg_len < 2 || pos + seg_len > bytes.len() {
            return Err(invalid_image("Invalid JPEG segment length"));
        }

        // Start Of Frame markers carrying image dimensions
        let is_sof = matches!(
            marker,
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF
        );
        if is_sof {
            if seg_len < 7 {
                return Err(invalid_image("Truncated JPEG SOF frame"));
            }
            let height = u16::from_be_bytes([bytes[pos + 3], bytes[pos + 4]]) as u32;
            let width = u16::from_be_bytes([bytes[pos + 5], bytes[pos + 6]]) as u32;
            validate_dimensions(width, height)?;
            dims = Some((width, height));
        }

        pos += seg_len;

        // Start Of Scan: entropy-coded data runs until EOI (0xFF 0xD9)
        if marker == 0xDA {
            reached_sos = true;
            break;
        }
    }

    let Some((width, height)) = dims else {
        return Err(invalid_image("JPEG missing valid SOF dimension frame"));
    };
    if !reached_sos {
        return Err(invalid_image("JPEG missing SOS scan data"));
    }

    // Confirm EOI marker exists in remaining scan payload
    let has_eoi = bytes[pos..].windows(2).any(|w| w == [0xFF, 0xD9]);
    if !has_eoi {
        return Err(invalid_image("JPEG missing EOI terminator"));
    }

    Ok(ImageMeta {
        format: ImageFormat::Jpeg,
        width,
        height,
        animated: false,
    })
}

fn skip_gif_subblocks(bytes: &[u8], mut pos: usize) -> Result<usize, PluginApiError> {
    loop {
        if pos >= bytes.len() {
            return Err(invalid_image("Truncated GIF sub-block"));
        }
        let block_size = bytes[pos] as usize;
        pos += 1;
        if block_size == 0 {
            return Ok(pos);
        }
        pos = pos
            .checked_add(block_size)
            .ok_or_else(|| invalid_image("GIF sub-block offset overflow"))?;
        if pos > bytes.len() {
            return Err(invalid_image("Truncated GIF sub-block payload"));
        }
    }
}

fn parse_gif(bytes: &[u8]) -> Result<ImageMeta, PluginApiError> {
    // 6-byte signature + 7-byte Logical Screen Descriptor + at least 1 trailer byte
    if bytes.len() < 14 {
        return Err(invalid_image("Truncated GIF header"));
    }
    let width = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
    let height = u16::from_le_bytes([bytes[8], bytes[9]]) as u32;
    validate_dimensions(width, height)?;

    let packed = bytes[10];
    let mut pos: usize = 13;
    if (packed & 0x80) != 0 {
        let gct_entries = 1usize << ((packed & 0x07) + 1);
        pos = pos
            .checked_add(gct_entries * 3)
            .ok_or_else(|| invalid_image("GIF color table overflow"))?;
        if pos > bytes.len() {
            return Err(invalid_image("Truncated GIF global color table"));
        }
    }

    let mut frame_count: usize = 0;
    let mut seen_trailer = false;

    while pos < bytes.len() {
        let introducer = bytes[pos];
        pos += 1;
        match introducer {
            0x2C => {
                // Image Descriptor: 9 bytes + optional LCT + 1 byte LZW min code size + sub-blocks
                if pos + 9 > bytes.len() {
                    return Err(invalid_image("Truncated GIF image descriptor"));
                }
                let img_packed = bytes[pos + 8];
                pos += 9;
                if (img_packed & 0x80) != 0 {
                    let lct_entries = 1usize << ((img_packed & 0x07) + 1);
                    pos = pos
                        .checked_add(lct_entries * 3)
                        .ok_or_else(|| invalid_image("GIF local color table overflow"))?;
                    if pos > bytes.len() {
                        return Err(invalid_image("Truncated GIF local color table"));
                    }
                }
                if pos >= bytes.len() {
                    return Err(invalid_image("Truncated GIF LZW code size"));
                }
                pos += 1; // LZW minimum code size
                pos = skip_gif_subblocks(bytes, pos)?;
                frame_count += 1;
            }
            0x21 => {
                // Extension block: 1 byte label + sub-blocks
                if pos >= bytes.len() {
                    return Err(invalid_image("Truncated GIF extension label"));
                }
                pos += 1;
                pos = skip_gif_subblocks(bytes, pos)?;
            }
            0x3B => {
                seen_trailer = true;
                break;
            }
            0x00 => {
                // Tolerate stray zero pad bytes between blocks
            }
            _ => {
                return Err(invalid_image("Invalid GIF block introducer"));
            }
        }
    }

    if !seen_trailer || frame_count == 0 {
        return Err(invalid_image("Incomplete GIF stream"));
    }

    Ok(ImageMeta {
        format: ImageFormat::Gif,
        width,
        height,
        animated: frame_count > 1,
    })
}

fn parse_webp(bytes: &[u8]) -> Result<ImageMeta, PluginApiError> {
    if bytes.len() < 20 {
        return Err(invalid_image("Truncated WebP header"));
    }
    let riff_size = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
    let expected_end = riff_size
        .checked_add(8)
        .ok_or_else(|| invalid_image("WebP RIFF size overflow"))?;
    if riff_size < 12 || expected_end > bytes.len() || bytes.len() - expected_end > 1 {
        return Err(invalid_image("Invalid WebP RIFF container size"));
    }

    let chunk_type = &bytes[12..16];
    let chunk_size = u32::from_le_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]) as usize;
    let payload_end = 20usize
        .checked_add(chunk_size)
        .ok_or_else(|| invalid_image("WebP chunk size overflow"))?;
    if payload_end > bytes.len() {
        return Err(invalid_image("Truncated WebP primary chunk"));
    }

    let (width, height, animated) = match chunk_type {
        b"VP8 " => {
            if chunk_size < 10 {
                return Err(invalid_image("Truncated WebP VP8 frame"));
            }
            // Keyframe check (bit 0 == 0) + VP8 start code 0x9D 0x01 0x2A
            if (bytes[20] & 0x01) != 0 || &bytes[23..26] != b"\x9d\x01\x2a" {
                return Err(invalid_image("Invalid WebP VP8 keyframe signature"));
            }
            let w = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF) as u32;
            let h = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF) as u32;
            (w, h, false)
        }
        b"VP8L" => {
            if chunk_size < 5 || bytes[20] != 0x2F {
                return Err(invalid_image("Invalid WebP VP8L header"));
            }
            let bits = u32::from_le_bytes([bytes[21], bytes[22], bytes[23], bytes[24]]);
            let w = (bits & 0x3FFF) + 1;
            let h = ((bits >> 14) & 0x3FFF) + 1;
            (w, h, false)
        }
        b"VP8X" => {
            if chunk_size < 10 {
                return Err(invalid_image("Truncated WebP VP8X header"));
            }
            let flags = bytes[20];
            let animated = (flags & 0x02) != 0;
            let w =
                (u32::from(bytes[24]) | (u32::from(bytes[25]) << 8) | (u32::from(bytes[26]) << 16))
                    + 1;
            let h =
                (u32::from(bytes[27]) | (u32::from(bytes[28]) << 8) | (u32::from(bytes[29]) << 16))
                    + 1;
            (w, h, animated)
        }
        _ => {
            return Err(invalid_image("Unsupported WebP chunk type"));
        }
    };

    validate_dimensions(width, height)?;
    Ok(ImageMeta {
        format: ImageFormat::Webp,
        width,
        height,
        animated,
    })
}

/// Persistent, per-plugin isolated asset store rooted outside `static/html/` (default `var/assets/`).
pub struct AssetStore {
    root_dir: PathBuf,
    quota: AssetQuotaConfig,
    plugin_locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl AssetStore {
    #[must_use]
    pub fn new(root_dir: PathBuf, quota: AssetQuotaConfig) -> Self {
        Self {
            root_dir,
            quota,
            plugin_locks: Mutex::new(HashMap::new()),
        }
    }

    #[must_use]
    pub fn root_dir(&self) -> &Path {
        &self.root_dir
    }

    #[must_use]
    pub const fn quota_config(&self) -> AssetQuotaConfig {
        self.quota
    }

    fn plugin_lock(&self, plugin_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut map = self.plugin_locks.lock().unwrap_or_else(|e| e.into_inner());
        Arc::clone(
            map.entry(plugin_id.to_string())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
        )
    }

    fn plugin_dir(&self, plugin_id: &str) -> Result<PathBuf, PluginApiError> {
        if !is_valid_plugin_id(plugin_id) {
            return Err(PluginApiError::invalid_argument(format!(
                "Invalid plugin_id '{}'",
                plugin_id
            )));
        }
        Ok(self.root_dir.join(plugin_id))
    }

    fn load_or_rebuild_index(&self, plugin_dir: &Path) -> StoredAssetIndex {
        if !plugin_dir.is_dir() {
            return StoredAssetIndex::default();
        }
        let index_path = plugin_dir.join(INDEX_FILE_NAME);
        let mut by_filename: HashMap<String, StoredAssetRecord> = HashMap::new();
        if let Ok(raw) = fs::read_to_string(&index_path)
            && let Ok(parsed) = serde_json::from_str::<StoredAssetIndex>(&raw)
        {
            for rec in parsed.assets {
                if is_valid_uploaded_asset_id(&rec.id) && is_valid_uploaded_filename(&rec.filename)
                {
                    by_filename.insert(rec.filename.clone(), rec);
                }
            }
        }

        // Reconcile against actual files on disk (self-healing if _index.json is missing/stale)
        let mut verified: Vec<StoredAssetRecord> = Vec::new();
        let Ok(entries) = fs::read_dir(plugin_dir) else {
            return StoredAssetIndex::default();
        };
        let mut dirty = false;
        let mut seen_count = 0usize;

        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_file() {
                continue;
            }
            let Some(fname) = entry.file_name().to_str().map(ToString::to_string) else {
                continue;
            };
            if !is_valid_uploaded_filename(&fname) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            seen_count += 1;

            if let Some(mut rec) = by_filename.remove(&fname) {
                if rec.size != meta.len() {
                    rec.size = meta.len();
                    dirty = true;
                }
                verified.push(rec);
            } else if let Ok(bytes) = fs::read(entry.path())
                && let Ok(img) = inspect_image_bytes(&bytes)
            {
                let stem = fname.rsplit_once('.').map_or(fname.as_str(), |(s, _)| s);
                verified.push(StoredAssetRecord {
                    id: stem.to_string(),
                    filename: fname.clone(),
                    name: fname,
                    format: img.format.as_str().to_string(),
                    mime: img.format.mime_type().to_string(),
                    size: bytes.len() as u64,
                    width: img.width,
                    height: img.height,
                    animated: img.animated,
                    created_at: now_unix_ms(),
                });
                dirty = true;
            }
        }

        if !by_filename.is_empty() || seen_count == 0 && index_path.is_file() {
            dirty = true;
        }

        verified.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });

        let index = StoredAssetIndex { assets: verified };
        if dirty {
            let _ = self.write_index_atomic(plugin_dir, &index);
        }
        index
    }

    fn write_index_atomic(
        &self,
        plugin_dir: &Path,
        index: &StoredAssetIndex,
    ) -> Result<(), PluginApiError> {
        fs::create_dir_all(plugin_dir).map_err(|e| {
            PluginApiError::internal(format!("Failed to create plugin asset directory: {}", e))
        })?;
        let tmp_name = format!(
            "{}.{}.tmp",
            INDEX_FILE_NAME,
            ASSET_ID_SEQ.fetch_add(1, Ordering::Relaxed)
        );
        let tmp_path = plugin_dir.join(tmp_name);
        let target_path = plugin_dir.join(INDEX_FILE_NAME);
        let json = serde_json::to_vec_pretty(index).map_err(|e| {
            PluginApiError::internal(format!("Failed to serialize asset index: {}", e))
        })?;
        fs::write(&tmp_path, json).map_err(|e| {
            PluginApiError::internal(format!("Failed to write asset index temp file: {}", e))
        })?;
        fs::rename(&tmp_path, &target_path).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            PluginApiError::internal(format!("Failed to commit asset index: {}", e))
        })?;
        Ok(())
    }

    fn build_quota_dto(&self, index: &StoredAssetIndex) -> AssetQuotaDto {
        let used_bytes: u64 = index.assets.iter().map(|r| r.size).sum();
        AssetQuotaDto {
            used_bytes,
            max_total_bytes: self.quota.max_plugin_bytes,
            max_file_bytes: self.quota.max_file_bytes,
            count: index.assets.len(),
            max_count: self.quota.max_plugin_count,
        }
    }

    fn record_to_dto(rec: &StoredAssetRecord) -> AssetItemDto {
        AssetItemDto {
            id: rec.id.clone(),
            name: rec.name.clone(),
            url: format!("./_assets/{}", rec.filename),
            source: "upload".to_string(),
            readonly: false,
            format: rec.format.clone(),
            mime: rec.mime.clone(),
            size: rec.size,
            width: rec.width,
            height: rec.height,
            animated: rec.animated,
            created_at: rec.created_at,
        }
    }

    /// List all uploaded assets (persistent) and bundled read-only preset assets for `plugin_id`.
    pub async fn list_assets(
        &self,
        plugin_id: &str,
        html_dir: &Path,
        plugin_name: &str,
    ) -> Result<AssetListResponse, PluginApiError> {
        let plugin_dir = self.plugin_dir(plugin_id)?;
        let lock = self.plugin_lock(plugin_id);
        let _guard = lock.lock().await;

        let index = self.load_or_rebuild_index(&plugin_dir);
        let quota = self.build_quota_dto(&index);

        let mut assets: Vec<AssetItemDto> = index.assets.iter().map(Self::record_to_dto).collect();
        let presets = scan_bundled_preset_assets(html_dir, plugin_name);
        assets.extend(presets);

        Ok(AssetListResponse {
            plugin_id: plugin_id.to_string(),
            assets,
            quota,
        })
    }

    /// Validate and persist a newly uploaded image into `var/assets/<plugin_id>/`.
    pub async fn save_upload(
        &self,
        plugin_id: &str,
        bytes: &[u8],
        raw_display_name: Option<&str>,
    ) -> Result<AssetUploadResponse, PluginApiError> {
        let plugin_dir = self.plugin_dir(plugin_id)?;
        if bytes.is_empty() {
            return Err(PluginApiError::invalid_argument(
                "Uploaded asset payload cannot be empty",
            ));
        }
        if self.quota.max_file_bytes > 0 && bytes.len() as u64 > self.quota.max_file_bytes {
            return Err(PluginApiError::new(
                StatusCode::PAYLOAD_TOO_LARGE,
                "PAYLOAD_TOO_LARGE",
                format!(
                    "Asset exceeds single-file limit ({} bytes > {} bytes)",
                    bytes.len(),
                    self.quota.max_file_bytes
                ),
            ));
        }

        let img_meta = inspect_image_bytes(bytes)?;
        let lock = self.plugin_lock(plugin_id);
        let _guard = lock.lock().await;

        let mut index = self.load_or_rebuild_index(&plugin_dir);
        let current_bytes: u64 = index.assets.iter().map(|r| r.size).sum();

        if self.quota.max_plugin_count > 0 && index.assets.len() >= self.quota.max_plugin_count {
            return Err(PluginApiError::new(
                StatusCode::CONFLICT,
                "QUOTA_EXCEEDED",
                format!(
                    "Plugin asset count limit reached ({}/{})",
                    index.assets.len(),
                    self.quota.max_plugin_count
                ),
            ));
        }
        if self.quota.max_plugin_bytes > 0
            && current_bytes.saturating_add(bytes.len() as u64) > self.quota.max_plugin_bytes
        {
            return Err(PluginApiError::new(
                StatusCode::CONFLICT,
                "QUOTA_EXCEEDED",
                format!(
                    "Plugin asset storage quota exceeded ({} + {} > {} bytes)",
                    current_bytes,
                    bytes.len(),
                    self.quota.max_plugin_bytes
                ),
            ));
        }

        fs::create_dir_all(&plugin_dir).map_err(|e| {
            PluginApiError::internal(format!("Failed to create plugin asset directory: {}", e))
        })?;

        let ts = now_unix_ms();
        let seq = ASSET_ID_SEQ.fetch_add(1, Ordering::Relaxed);
        let id = format!("u_{}_{:08x}", ts, seq);
        let ext = img_meta.format.extension();
        let filename = format!("{}.{}", id, ext);
        let display_name = sanitize_display_name(raw_display_name, &filename);

        let tmp_path = plugin_dir.join(format!("{}.tmp", filename));
        let final_path = plugin_dir.join(&filename);
        fs::write(&tmp_path, bytes).map_err(|e| {
            PluginApiError::internal(format!("Failed to write uploaded asset file: {}", e))
        })?;
        fs::rename(&tmp_path, &final_path).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            PluginApiError::internal(format!("Failed to commit uploaded asset file: {}", e))
        })?;

        let record = StoredAssetRecord {
            id,
            filename,
            name: display_name,
            format: img_meta.format.as_str().to_string(),
            mime: img_meta.format.mime_type().to_string(),
            size: bytes.len() as u64,
            width: img_meta.width,
            height: img_meta.height,
            animated: img_meta.animated,
            created_at: ts,
        };
        let dto = Self::record_to_dto(&record);
        index.assets.insert(0, record);
        self.write_index_atomic(&plugin_dir, &index)?;
        let quota = self.build_quota_dto(&index);

        Ok(AssetUploadResponse { asset: dto, quota })
    }

    /// Delete a single uploaded asset belonging to `plugin_id`. Bundled `preset:*` assets are rejected.
    pub async fn delete_upload(
        &self,
        plugin_id: &str,
        asset_id: &str,
    ) -> Result<AssetDeleteResponse, PluginApiError> {
        let plugin_dir = self.plugin_dir(plugin_id)?;
        if asset_id.starts_with("preset:") {
            return Err(PluginApiError::new(
                StatusCode::FORBIDDEN,
                "READONLY_ASSET",
                "Bundled preset assets are read-only and cannot be deleted",
            ));
        }
        if !is_valid_uploaded_asset_id(asset_id) {
            return Err(PluginApiError::invalid_argument(format!(
                "Invalid asset id '{}'",
                asset_id
            )));
        }

        let lock = self.plugin_lock(plugin_id);
        let _guard = lock.lock().await;

        let mut index = self.load_or_rebuild_index(&plugin_dir);
        let Some(pos) = index.assets.iter().position(|r| r.id == asset_id) else {
            let quota = self.build_quota_dto(&index);
            return Ok(AssetDeleteResponse {
                deleted: false,
                id: asset_id.to_string(),
                quota,
            });
        };

        let removed = index.assets.remove(pos);
        if is_valid_uploaded_filename(&removed.filename) {
            let file_path = plugin_dir.join(&removed.filename);
            if let Err(e) = fs::remove_file(&file_path)
                && e.kind() != std::io::ErrorKind::NotFound
            {
                return Err(PluginApiError::internal(format!(
                    "Failed to remove asset file: {}",
                    e
                )));
            }
        }
        self.write_index_atomic(&plugin_dir, &index)?;
        let quota = self.build_quota_dto(&index);

        Ok(AssetDeleteResponse {
            deleted: true,
            id: asset_id.to_string(),
            quota,
        })
    }

    /// Safely resolve an uploaded asset path strictly confined to `var/assets/<plugin_id>/`.
    pub async fn resolve_upload_path(
        &self,
        plugin_id: &str,
        filename: &str,
    ) -> Option<(PathBuf, &'static str)> {
        if !is_valid_plugin_id(plugin_id) {
            return None;
        }
        let mime = mime_for_uploaded_filename(filename)?;
        let plugin_dir = self.root_dir.join(plugin_id);
        let candidate = plugin_dir.join(filename);
        let canonical_base = tokio::fs::canonicalize(&plugin_dir).await.ok()?;
        let canonical_target = tokio::fs::canonicalize(&candidate).await.ok()?;
        let meta = tokio::fs::metadata(&canonical_target).await.ok()?;
        (canonical_target.starts_with(&canonical_base) && meta.is_file())
            .then_some((canonical_target, mime))
    }
}

/// Scan read-only bundled preset images under `static/html/<plugin_name>/assets/`.
///
/// Only non-symlink regular files that pass binary magic-byte validation are included.
#[must_use]
pub fn scan_bundled_preset_assets(html_dir: &Path, plugin_name: &str) -> Vec<AssetItemDto> {
    let assets_dir = html_dir.join(plugin_name).join("assets");
    let Ok(entries) = fs::read_dir(&assets_dir) else {
        return Vec::new();
    };
    let mut presets = Vec::new();

    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        // Never follow symlinks when scanning bundled presets
        if !ft.is_file() || ft.is_symlink() {
            continue;
        }
        let Some(fname) = entry.file_name().to_str().map(ToString::to_string) else {
            continue;
        };
        if fname.starts_with('.') || fname.contains('/') || fname.contains('\\') {
            continue;
        }
        let Ok(bytes) = fs::read(entry.path()) else {
            continue;
        };
        let Ok(img) = inspect_image_bytes(&bytes) else {
            continue;
        };
        presets.push(AssetItemDto {
            id: format!("preset:{}", fname),
            name: fname.clone(),
            url: format!("./assets/{}", fname),
            source: "preset".to_string(),
            readonly: true,
            format: img.format.as_str().to_string(),
            mime: img.format.mime_type().to_string(),
            size: bytes.len() as u64,
            width: img.width,
            height: img.height,
            animated: img.animated,
            created_at: 0,
        });
    }

    presets.sort_by(|a, b| a.name.cmp(&b.name));
    presets
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal_png(width: u32, height: u32, with_actl: bool) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(b"\x89PNG\r\n\x1a\n");

        // IHDR
        let mut ihdr = Vec::with_capacity(13);
        ihdr.extend_from_slice(&width.to_be_bytes());
        ihdr.extend_from_slice(&height.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        out.extend_from_slice(&(ihdr.len() as u32).to_be_bytes());
        out.extend_from_slice(b"IHDR");
        out.extend_from_slice(&ihdr);
        out.extend_from_slice(&[0, 0, 0, 0]);

        if with_actl {
            out.extend_from_slice(&8u32.to_be_bytes());
            out.extend_from_slice(b"acTL");
            out.extend_from_slice(&2u32.to_be_bytes()); // num_frames = 2
            out.extend_from_slice(&0u32.to_be_bytes()); // num_plays = 0 (infinite)
            out.extend_from_slice(&[0, 0, 0, 0]);
        }

        // Minimal IDAT
        out.extend_from_slice(&4u32.to_be_bytes());
        out.extend_from_slice(b"IDAT");
        out.extend_from_slice(&[0x78, 0x9C, 0x03, 0x00]);
        out.extend_from_slice(&[0, 0, 0, 0]);

        // IEND
        out.extend_from_slice(&0u32.to_be_bytes());
        out.extend_from_slice(b"IEND");
        out.extend_from_slice(&[0, 0, 0, 0]);
        out
    }

    fn minimal_jpeg(width: u16, height: u16) -> Vec<u8> {
        let mut out = vec![0xFF, 0xD8];
        // SOF0 segment: length = 11 (2 len + 1 prec + 2 h + 2 w + 1 comp + 3 comp data)
        out.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x0B, 0x08]);
        out.extend_from_slice(&height.to_be_bytes());
        out.extend_from_slice(&width.to_be_bytes());
        out.extend_from_slice(&[0x01, 0x01, 0x11, 0x00]);
        // SOS segment + dummy scan + EOI
        out.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]);
        out.extend_from_slice(&[0x00, 0xFF, 0xD9]);
        out
    }

    fn minimal_gif(width: u16, height: u16, frames: usize) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(b"GIF89a");
        out.extend_from_slice(&width.to_le_bytes());
        out.extend_from_slice(&height.to_le_bytes());
        out.extend_from_slice(&[0x00, 0x00, 0x00]); // no GCT
        for _ in 0..frames {
            out.push(0x2C);
            out.extend_from_slice(&[0, 0, 0, 0]); // x, y
            out.extend_from_slice(&width.to_le_bytes());
            out.extend_from_slice(&height.to_le_bytes());
            out.push(0x00); // no LCT
            out.push(0x02); // LZW min code size
            out.extend_from_slice(&[0x02, 0x4C, 0x01, 0x00]); // 1 sub-block + terminator
        }
        out.push(0x3B);
        out
    }

    fn minimal_webp_vp8x(width: u32, height: u32, animated: bool) -> Vec<u8> {
        let w = width - 1;
        let h = height - 1;
        let mut payload = vec![0u8; 10];
        if animated {
            payload[0] = 0x02;
        }
        payload[4] = (w & 0xFF) as u8;
        payload[5] = ((w >> 8) & 0xFF) as u8;
        payload[6] = ((w >> 16) & 0xFF) as u8;
        payload[7] = (h & 0xFF) as u8;
        payload[8] = ((h >> 8) & 0xFF) as u8;
        payload[9] = ((h >> 16) & 0xFF) as u8;

        let riff_size = (4 + 8 + payload.len()) as u32;
        let mut out = Vec::new();
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&riff_size.to_le_bytes());
        out.extend_from_slice(b"WEBP");
        out.extend_from_slice(b"VP8X");
        out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        out.extend_from_slice(&payload);
        out
    }

    #[test]
    fn test_inspect_image_bytes_valid_formats_and_anti_spoofing() {
        let png = inspect_image_bytes(&minimal_png(640, 360, false)).unwrap();
        assert_eq!(png.format, ImageFormat::Png);
        assert_eq!((png.width, png.height, png.animated), (640, 360, false));

        let apng = inspect_image_bytes(&minimal_png(128, 128, true)).unwrap();
        assert_eq!(apng.format, ImageFormat::Apng);
        assert_eq!((apng.width, apng.height, apng.animated), (128, 128, true));

        let jpg = inspect_image_bytes(&minimal_jpeg(1920, 1080)).unwrap();
        assert_eq!(jpg.format, ImageFormat::Jpeg);
        assert_eq!((jpg.width, jpg.height, jpg.animated), (1920, 1080, false));

        let gif_static = inspect_image_bytes(&minimal_gif(32, 32, 1)).unwrap();
        assert_eq!(gif_static.format, ImageFormat::Gif);
        assert!(!gif_static.animated);

        let gif_anim = inspect_image_bytes(&minimal_gif(64, 48, 2)).unwrap();
        assert_eq!(gif_anim.format, ImageFormat::Gif);
        assert!(gif_anim.animated);

        let webp_anim = inspect_image_bytes(&minimal_webp_vp8x(800, 600, true)).unwrap();
        assert_eq!(webp_anim.format, ImageFormat::Webp);
        assert_eq!(
            (webp_anim.width, webp_anim.height, webp_anim.animated),
            (800, 600, true)
        );

        // Reject SVG, HTML, polyglot PNG, spoofed JPEG, and oversized dimensions
        assert_eq!(
            inspect_image_bytes(
                b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"
            )
            .unwrap_err()
            .status,
            415
        );
        assert_eq!(
            inspect_image_bytes(b"\xFF\xD8\xFF<html>evil</html>")
                .unwrap_err()
                .status,
            400
        );
        let mut polyglot_png = minimal_png(10, 10, false);
        polyglot_png.extend_from_slice(b"<script>evil()</script>");
        assert_eq!(inspect_image_bytes(&polyglot_png).unwrap_err().status, 400);
        assert_eq!(
            inspect_image_bytes(&minimal_png(20_000, 10, false))
                .unwrap_err()
                .status,
            400
        );
    }

    #[test]
    fn test_filename_validation_rejects_traversal_and_metadata_files() {
        assert!(is_valid_uploaded_filename("u_1733201234567_00000001.png"));
        assert!(is_valid_uploaded_filename("u_1733201234567_deadbeef.webp"));
        assert!(!is_valid_uploaded_filename("_index.json"));
        assert!(!is_valid_uploaded_filename("../other/u_1_0001.png"));
        assert!(!is_valid_uploaded_filename("u_1_0001.svg"));
        assert!(!is_valid_uploaded_filename("u_1_0001.html"));
        assert!(!is_valid_uploaded_filename("preset:foo.png"));
    }

    #[tokio::test]
    async fn test_asset_store_isolation_quotas_and_self_healing() {
        let base = std::env::temp_dir().join(format!(
            "dambo_asset_store_test_{}",
            ASSET_ID_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let assets_root = base.join("var/assets");
        let html_dir = base.join("static/html");
        fs::create_dir_all(html_dir.join("bg/assets")).unwrap();
        fs::write(
            html_dir.join("bg/assets/default-bg.png"),
            minimal_png(16, 16, false),
        )
        .unwrap();
        fs::write(html_dir.join("bg/assets/ignored.svg"), "<svg/>").unwrap();

        let png_bytes = minimal_png(64, 64, false);
        let store = AssetStore::new(
            assets_root.clone(),
            AssetQuotaConfig {
                max_file_bytes: (png_bytes.len() + 10) as u64,
                max_plugin_bytes: (png_bytes.len() * 2) as u64,
                max_plugin_count: 2,
            },
        );

        let up1 = store
            .save_upload("bg", &png_bytes, Some("../../evil/cover.png"))
            .await
            .unwrap();
        assert_eq!(up1.asset.name, "cover.png");
        assert!(up1.asset.url.starts_with("./_assets/u_"));
        assert_eq!(up1.quota.count, 1);

        // Single-file limit enforced when configured
        let big = minimal_png(64, 64, true); // +20 bytes for acTL > +10 limit
        assert_eq!(
            store
                .save_upload("bg", &big, None)
                .await
                .unwrap_err()
                .status,
            413
        );

        // Second upload fills count/total quota
        let up2 = store
            .save_upload("bg", &png_bytes, Some("frame.png"))
            .await
            .unwrap();
        assert_eq!(up2.quota.count, 2);
        assert_eq!(
            store
                .save_upload("bg", &png_bytes, Some("third.png"))
                .await
                .unwrap_err()
                .status,
            409
        );

        // Other plugin has completely empty isolated sandbox
        let other_list = store
            .list_assets("other", &html_dir, "other")
            .await
            .unwrap();
        assert!(other_list.assets.is_empty());

        // Self-healing: delete _index.json and verify list_assets recovers disk files + preset (ignoring SVG)
        fs::remove_file(assets_root.join("bg").join(INDEX_FILE_NAME)).unwrap();
        let listed = store.list_assets("bg", &html_dir, "bg").await.unwrap();
        assert_eq!(listed.quota.count, 2);
        assert_eq!(listed.assets.len(), 3); // 2 uploads + 1 valid PNG preset (SVG ignored)
        assert!(
            listed
                .assets
                .iter()
                .any(|a| a.id == "preset:default-bg.png" && a.readonly)
        );

        // Preset cannot be deleted
        assert_eq!(
            store
                .delete_upload("bg", "preset:default-bg.png")
                .await
                .unwrap_err()
                .status,
            403
        );

        // Uploaded asset can be deleted
        let del = store.delete_upload("bg", &up1.asset.id).await.unwrap();
        assert!(del.deleted);
        assert_eq!(del.quota.count, 1);

        let _ = fs::remove_dir_all(&base);
    }
}
