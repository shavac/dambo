use crate::model::now_unix_ms;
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

#[inline]
fn be_u32(b: &[u8], o: usize) -> u32 {
    u32::from_be_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

#[inline]
fn le_u32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

#[inline]
fn be_u16(b: &[u8], o: usize) -> u16 {
    u16::from_be_bytes([b[o], b[o + 1]])
}

#[inline]
fn le_u16(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}

#[inline]
fn checked_advance(
    pos: usize,
    delta: usize,
    len: usize,
    msg: &str,
) -> Result<usize, PluginApiError> {
    let next = pos.checked_add(delta).ok_or_else(|| invalid_image(msg))?;
    if next > len {
        return Err(invalid_image(msg));
    }
    Ok(next)
}

fn parse_png_or_apng(bytes: &[u8]) -> Result<ImageMeta, PluginApiError> {
    // 8-byte signature + 25-byte IHDR chunk (4 len + 4 type + 13 data + 4 crc)
    if bytes.len() < 33 {
        return Err(invalid_image("Truncated PNG header"));
    }
    if be_u32(bytes, 8) != 13 || &bytes[12..16] != b"IHDR" {
        return Err(invalid_image("PNG missing valid IHDR chunk"));
    }
    let (width, height) = (be_u32(bytes, 16), be_u32(bytes, 20));
    validate_dimensions(width, height)?;

    let (mut pos, mut seen_idat, mut seen_iend, mut is_apng) = (8usize, false, false, false);
    while pos < bytes.len() {
        let data_start = checked_advance(pos, 8, bytes.len(), "Truncated PNG chunk header")?;
        let chunk_len = be_u32(bytes, pos) as usize;
        let chunk_type = &bytes[pos + 4..pos + 8];
        let data_end = checked_advance(
            data_start,
            chunk_len,
            bytes.len(),
            "Truncated PNG chunk body",
        )?;
        let chunk_end = checked_advance(data_end, 4, bytes.len(), "Truncated PNG chunk body")?;

        match chunk_type {
            b"acTL" if !seen_idat && chunk_len == 8 && be_u32(bytes, data_start) >= 1 => {
                is_apng = true;
            }
            b"IDAT" => seen_idat = true,
            b"IEND" => {
                if chunk_len != 0 {
                    return Err(invalid_image("Invalid non-empty PNG IEND chunk"));
                }
                seen_iend = true;
                pos = chunk_end;
                break;
            }
            _ => {}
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
    let (mut pos, mut dims, mut reached_sos) = (2usize, None, false);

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

        if marker == 0xD9 {
            break;
        }
        // Standalone markers with no length field (TEM / RST0..RST7)
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        checked_advance(pos, 2, bytes.len(), "Truncated JPEG segment length")?;
        let seg_len = be_u16(bytes, pos) as usize;
        if seg_len < 2 || pos + seg_len > bytes.len() {
            return Err(invalid_image("Invalid JPEG segment length"));
        }

        // Start Of Frame markers carrying image dimensions
        if matches!(
            marker,
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF
        ) {
            if seg_len < 7 {
                return Err(invalid_image("Truncated JPEG SOF frame"));
            }
            let (height, width) = (be_u16(bytes, pos + 3) as u32, be_u16(bytes, pos + 5) as u32);
            validate_dimensions(width, height)?;
            dims = Some((width, height));
        }

        pos += seg_len;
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
    if !bytes[pos..].windows(2).any(|w| w == [0xFF, 0xD9]) {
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
        pos = checked_advance(
            pos,
            block_size,
            bytes.len(),
            "Truncated GIF sub-block payload",
        )?;
    }
}

fn skip_gif_color_table(
    bytes: &[u8],
    pos: usize,
    packed: u8,
    msg: &str,
) -> Result<usize, PluginApiError> {
    if (packed & 0x80) == 0 {
        return Ok(pos);
    }
    let entries = 1usize << ((packed & 0x07) + 1);
    checked_advance(pos, entries * 3, bytes.len(), msg)
}

fn parse_gif(bytes: &[u8]) -> Result<ImageMeta, PluginApiError> {
    // 6-byte signature + 7-byte Logical Screen Descriptor + at least 1 trailer byte
    if bytes.len() < 14 {
        return Err(invalid_image("Truncated GIF header"));
    }
    let (width, height) = (le_u16(bytes, 6) as u32, le_u16(bytes, 8) as u32);
    validate_dimensions(width, height)?;

    let mut pos = skip_gif_color_table(bytes, 13, bytes[10], "Truncated GIF global color table")?;
    let (mut frame_count, mut seen_trailer) = (0usize, false);

    while pos < bytes.len() {
        let introducer = bytes[pos];
        pos += 1;
        match introducer {
            0x2C => {
                // Image Descriptor: 9 bytes + optional LCT + 1 byte LZW min code size + sub-blocks
                let next = checked_advance(pos, 9, bytes.len(), "Truncated GIF image descriptor")?;
                let img_packed = bytes[pos + 8];
                pos = skip_gif_color_table(
                    bytes,
                    next,
                    img_packed,
                    "Truncated GIF local color table",
                )?;
                pos = checked_advance(pos, 1, bytes.len(), "Truncated GIF LZW code size")?;
                pos = skip_gif_subblocks(bytes, pos)?;
                frame_count += 1;
            }
            0x21 => {
                // Extension block: 1 byte label + sub-blocks
                pos = checked_advance(pos, 1, bytes.len(), "Truncated GIF extension label")?;
                pos = skip_gif_subblocks(bytes, pos)?;
            }
            0x3B => {
                seen_trailer = true;
                break;
            }
            0x00 => {} // Tolerate stray zero pad bytes between blocks
            _ => return Err(invalid_image("Invalid GIF block introducer")),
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
    let riff_size = le_u32(bytes, 4) as usize;
    let expected_end = checked_advance(
        riff_size,
        8,
        bytes.len(),
        "Invalid WebP RIFF container size",
    )?;
    if riff_size < 12 || bytes.len() - expected_end > 1 {
        return Err(invalid_image("Invalid WebP RIFF container size"));
    }

    let chunk_type = &bytes[12..16];
    let chunk_size = le_u32(bytes, 16) as usize;
    checked_advance(20, chunk_size, bytes.len(), "Truncated WebP primary chunk")?;

    let (width, height, animated) = match chunk_type {
        b"VP8 " => {
            if chunk_size < 10 {
                return Err(invalid_image("Truncated WebP VP8 frame"));
            }
            // Keyframe check (bit 0 == 0) + VP8 start code 0x9D 0x01 0x2A
            if (bytes[20] & 0x01) != 0 || &bytes[23..26] != b"\x9d\x01\x2a" {
                return Err(invalid_image("Invalid WebP VP8 keyframe signature"));
            }
            (
                (le_u16(bytes, 26) & 0x3FFF) as u32,
                (le_u16(bytes, 28) & 0x3FFF) as u32,
                false,
            )
        }
        b"VP8L" => {
            if chunk_size < 5 || bytes[20] != 0x2F {
                return Err(invalid_image("Invalid WebP VP8L header"));
            }
            let bits = le_u32(bytes, 21);
            ((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1, false)
        }
        b"VP8X" => {
            if chunk_size < 10 {
                return Err(invalid_image("Truncated WebP VP8X header"));
            }
            let u24 = |o: usize| {
                u32::from(bytes[o])
                    | (u32::from(bytes[o + 1]) << 8)
                    | (u32::from(bytes[o + 2]) << 16)
            };
            (u24(24) + 1, u24(27) + 1, (bytes[20] & 0x02) != 0)
        }
        _ => return Err(invalid_image("Unsupported WebP chunk type")),
    };

    validate_dimensions(width, height)?;
    Ok(ImageMeta {
        format: ImageFormat::Webp,
        width,
        height,
        animated,
    })
}

fn atomic_write(target: &Path, bytes: &[u8], label: &str) -> Result<(), PluginApiError> {
    let parent = target
        .parent()
        .ok_or_else(|| PluginApiError::internal(format!("Invalid {label} target path")))?;
    fs::create_dir_all(parent).map_err(|e| {
        PluginApiError::internal(format!("Failed to create plugin asset directory: {e}"))
    })?;
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("asset");
    let tmp_path = parent.join(format!(
        "{name}.{}.tmp",
        ASSET_ID_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    fs::write(&tmp_path, bytes)
        .map_err(|e| PluginApiError::internal(format!("Failed to write {label}: {e}")))?;
    fs::rename(&tmp_path, target).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        PluginApiError::internal(format!("Failed to commit {label}: {e}"))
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
        let mut by_filename: HashMap<String, StoredAssetRecord> = fs::read_to_string(&index_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<StoredAssetIndex>(&raw).ok())
            .into_iter()
            .flat_map(|parsed| parsed.assets)
            .filter(|r| {
                is_valid_uploaded_asset_id(&r.id) && is_valid_uploaded_filename(&r.filename)
            })
            .map(|r| (r.filename.clone(), r))
            .collect();

        // Reconcile against actual files on disk (self-healing if _index.json is missing/stale)
        let Ok(entries) = fs::read_dir(plugin_dir) else {
            return StoredAssetIndex::default();
        };
        let (mut dirty, mut seen_count) = (false, 0usize);
        let mut verified: Vec<StoredAssetRecord> = entries
            .flatten()
            .filter_map(|entry| {
                if !entry.file_type().ok()?.is_file() {
                    return None;
                }
                let fname = entry.file_name().to_str()?.to_string();
                if !is_valid_uploaded_filename(&fname) {
                    return None;
                }
                let meta = entry.metadata().ok()?;
                seen_count += 1;

                if let Some(mut rec) = by_filename.remove(&fname) {
                    if rec.size != meta.len() {
                        rec.size = meta.len();
                        dirty = true;
                    }
                    return Some(rec);
                }
                let bytes = fs::read(entry.path()).ok()?;
                let img = inspect_image_bytes(&bytes).ok()?;
                let stem = fname.rsplit_once('.').map_or(fname.as_str(), |(s, _)| s);
                dirty = true;
                Some(StoredAssetRecord {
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
                })
            })
            .collect();

        if !by_filename.is_empty() || (seen_count == 0 && index_path.is_file()) {
            dirty = true;
        }
        verified.sort_by(|a, b| {
            b.created_at
                .cmp(&a.created_at)
                .then_with(|| b.id.cmp(&a.id))
        });

        let index = StoredAssetIndex { assets: verified };
        if dirty {
            let _ = Self::write_index_atomic(plugin_dir, &index);
        }
        index
    }

    fn write_index_atomic(
        plugin_dir: &Path,
        index: &StoredAssetIndex,
    ) -> Result<(), PluginApiError> {
        let json = serde_json::to_vec_pretty(index).map_err(|e| {
            PluginApiError::internal(format!("Failed to serialize asset index: {e}"))
        })?;
        atomic_write(&plugin_dir.join(INDEX_FILE_NAME), &json, "asset index")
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

        let ts = now_unix_ms();
        let seq = ASSET_ID_SEQ.fetch_add(1, Ordering::Relaxed);
        let id = format!("u_{ts}_{seq:08x}");
        let filename = format!("{id}.{}", img_meta.format.extension());
        let display_name = sanitize_display_name(raw_display_name, &filename);

        atomic_write(&plugin_dir.join(&filename), bytes, "uploaded asset file")?;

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
        Self::write_index_atomic(&plugin_dir, &index)?;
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
        Self::write_index_atomic(&plugin_dir, &index)?;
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
    let Ok(entries) = fs::read_dir(html_dir.join(plugin_name).join("assets")) else {
        return Vec::new();
    };
    let mut presets: Vec<AssetItemDto> = entries
        .flatten()
        .filter_map(|entry| {
            let ft = entry.file_type().ok()?;
            // Never follow symlinks when scanning bundled presets
            if !ft.is_file() || ft.is_symlink() {
                return None;
            }
            let fname = entry.file_name().to_str()?.to_string();
            if fname.starts_with('.') || fname.contains(['/', '\\']) {
                return None;
            }
            let bytes = fs::read(entry.path()).ok()?;
            let img = inspect_image_bytes(&bytes).ok()?;
            Some(AssetItemDto {
                id: format!("preset:{fname}"),
                url: format!("./assets/{fname}"),
                name: fname,
                source: "preset".to_string(),
                readonly: true,
                format: img.format.as_str().to_string(),
                mime: img.format.mime_type().to_string(),
                size: bytes.len() as u64,
                width: img.width,
                height: img.height,
                animated: img.animated,
                created_at: 0,
            })
        })
        .collect();
    presets.sort_by(|a, b| a.name.cmp(&b.name));
    presets
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    fn push_png_chunk(out: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(tag);
        out.extend_from_slice(data);
        out.extend_from_slice(&[0, 0, 0, 0]);
    }

    fn minimal_png(width: u32, height: u32, with_actl: bool) -> Vec<u8> {
        let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut ihdr = Vec::with_capacity(13);
        ihdr.extend_from_slice(&width.to_be_bytes());
        ihdr.extend_from_slice(&height.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        push_png_chunk(&mut out, b"IHDR", &ihdr);
        if with_actl {
            push_png_chunk(&mut out, b"acTL", &[0, 0, 0, 2, 0, 0, 0, 0]);
        }
        push_png_chunk(&mut out, b"IDAT", &[0x78, 0x9C, 0x03, 0x00]);
        push_png_chunk(&mut out, b"IEND", &[]);
        out
    }

    fn minimal_jpeg(width: u16, height: u16) -> Vec<u8> {
        let mut out = vec![0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08];
        out.extend_from_slice(&height.to_be_bytes());
        out.extend_from_slice(&width.to_be_bytes());
        out.extend_from_slice(&[0x01, 0x01, 0x11, 0x00]);
        out.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]);
        out.extend_from_slice(&[0x00, 0xFF, 0xD9]);
        out
    }

    fn minimal_gif(width: u16, height: u16, frames: usize) -> Vec<u8> {
        let mut out = b"GIF89a".to_vec();
        out.extend_from_slice(&width.to_le_bytes());
        out.extend_from_slice(&height.to_le_bytes());
        out.extend_from_slice(&[0x00, 0x00, 0x00]);
        for _ in 0..frames {
            out.extend_from_slice(&[0x2C, 0, 0, 0, 0]);
            out.extend_from_slice(&width.to_le_bytes());
            out.extend_from_slice(&height.to_le_bytes());
            out.extend_from_slice(&[0x00, 0x02, 0x02, 0x4C, 0x01, 0x00]);
        }
        out.push(0x3B);
        out
    }

    fn minimal_webp_vp8x(width: u32, height: u32, animated: bool) -> Vec<u8> {
        let (w, h) = (width - 1, height - 1);
        let payload = [
            if animated { 0x02 } else { 0 },
            0,
            0,
            0,
            (w & 0xFF) as u8,
            ((w >> 8) & 0xFF) as u8,
            ((w >> 16) & 0xFF) as u8,
            (h & 0xFF) as u8,
            ((h >> 8) & 0xFF) as u8,
            ((h >> 16) & 0xFF) as u8,
        ];
        let mut out = b"RIFF".to_vec();
        out.extend_from_slice(&((4 + 8 + payload.len()) as u32).to_le_bytes());
        out.extend_from_slice(b"WEBPVP8X");
        out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        out.extend_from_slice(&payload);
        out
    }

    #[test]
    fn test_inspect_image_bytes_valid_formats_and_anti_spoofing() {
        let valid_cases = [
            (
                minimal_png(640, 360, false),
                ImageFormat::Png,
                640,
                360,
                false,
            ),
            (
                minimal_png(128, 128, true),
                ImageFormat::Apng,
                128,
                128,
                true,
            ),
            (
                minimal_jpeg(1920, 1080),
                ImageFormat::Jpeg,
                1920,
                1080,
                false,
            ),
            (minimal_gif(32, 32, 1), ImageFormat::Gif, 32, 32, false),
            (minimal_gif(64, 48, 2), ImageFormat::Gif, 64, 48, true),
            (
                minimal_webp_vp8x(800, 600, true),
                ImageFormat::Webp,
                800,
                600,
                true,
            ),
        ];
        for (bytes, format, width, height, animated) in valid_cases {
            let meta = inspect_image_bytes(&bytes).unwrap();
            assert_eq!(
                meta,
                ImageMeta {
                    format,
                    width,
                    height,
                    animated
                }
            );
        }

        // Reject SVG, HTML, polyglot PNG, spoofed JPEG, and oversized dimensions
        let mut polyglot_png = minimal_png(10, 10, false);
        polyglot_png.extend_from_slice(b"<script>evil()</script>");
        let invalid_cases: Vec<(Vec<u8>, u16)> = vec![
            (
                b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>".to_vec(),
                415,
            ),
            (b"\xFF\xD8\xFF<html>evil</html>".to_vec(), 400),
            (polyglot_png, 400),
            (minimal_png(20_000, 10, false), 400),
        ];
        for (bytes, status) in invalid_cases {
            assert_eq!(inspect_image_bytes(&bytes).unwrap_err().status, status);
        }
    }

    #[test]
    fn test_filename_validation_rejects_traversal_and_metadata_files() {
        for (name, valid) in [
            ("u_1733201234567_00000001.png", true),
            ("u_1733201234567_deadbeef.webp", true),
            ("_index.json", false),
            ("../other/u_1_0001.png", false),
            ("u_1_0001.svg", false),
            ("u_1_0001.html", false),
            ("preset:foo.png", false),
        ] {
            assert_eq!(is_valid_uploaded_filename(name), valid, "filename={name}");
        }
    }

    #[tokio::test]
    async fn test_asset_store_isolation_quotas_and_self_healing() {
        let base = TempDirGuard::new("asset_store_test");
        let (assets_root, html_dir) = (base.join("var/assets"), base.join("static/html"));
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

        // Single-file limit enforced when configured (+20 bytes for acTL > +10 limit)
        let big = minimal_png(64, 64, true);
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
        assert!(
            store
                .list_assets("other", &html_dir, "other")
                .await
                .unwrap()
                .assets
                .is_empty()
        );

        // Self-healing: delete _index.json and verify list_assets recovers disk files + preset (ignoring SVG)
        fs::remove_file(assets_root.join("bg").join(INDEX_FILE_NAME)).unwrap();
        let listed = store.list_assets("bg", &html_dir, "bg").await.unwrap();
        assert_eq!((listed.quota.count, listed.assets.len()), (2, 3));
        assert!(
            listed
                .assets
                .iter()
                .any(|a| a.id == "preset:default-bg.png" && a.readonly)
        );

        // Preset cannot be deleted; uploaded asset can
        assert_eq!(
            store
                .delete_upload("bg", "preset:default-bg.png")
                .await
                .unwrap_err()
                .status,
            403
        );
        let del = store.delete_upload("bg", &up1.asset.id).await.unwrap();
        assert!(del.deleted);
        assert_eq!(del.quota.count, 1);
    }
}
