use crate::db;
use crate::model::{AuthState, RoomQuickItem};
use anyhow::{Context, Result, anyhow};
use blive_proto::api::BiliApiClient;
pub use blive_proto::auth::{DANMAKU_MAX_CHARS, QrPollStatus, SendDanmakuError, SessionData};
use qrcode::QrCode;
use qrcode::render::{svg, unicode};
use redb::Database;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, RwLock, RwLockReadGuard, RwLockWriteGuard};
use tokio::sync::watch;

/// Render a URL string into `(svg_xml, terminal_unicode_qr)`.
pub fn render_qr(url: &str) -> Result<(String, String)> {
    let code = QrCode::new(url.as_bytes()).context("Failed to encode QR code")?;
    let svg_xml = code
        .render::<svg::Color>()
        .min_dimensions(180, 180)
        .dark_color(svg::Color("#000000"))
        .light_color(svg::Color("#ffffff"))
        .build();
    let terminal_qr = code
        .render::<unicode::Dense1x2>()
        .dark_color(unicode::Dense1x2::Light)
        .light_color(unicode::Dense1x2::Dark)
        .quiet_zone(true)
        .build();
    Ok((svg_xml, terminal_qr))
}

fn auth_state_from_session(s: &SessionData) -> AuthState {
    let trimmed = s.uname.trim();
    AuthState {
        is_login: true,
        uname: if trimmed.is_empty() {
            format!("UID:{}", s.dede_user_id)
        } else {
            trimmed.to_string()
        },
        mid: s.dede_user_id.parse().unwrap_or(0),
        face: s.face.clone(),
    }
}

fn load_session_from_db(db: &Database) -> Result<Option<SessionData>> {
    let Some(bytes) = db::read_meta(db, db::KEY_AUTH_SESSION)? else {
        return Ok(None);
    };
    let parsed: SessionData = serde_json::from_slice(&bytes)
        .context("Failed to deserialize auth_session JSON from redb")?;
    Ok(Some(parsed))
}

fn save_session_to_db(db: &Database, session: &SessionData) -> Result<()> {
    let bytes = serde_json::to_vec(session).context("Failed to serialize SessionData")?;
    db::write_meta(db, db::KEY_AUTH_SESSION, &bytes)
        .context("Failed to persist auth_session to redb")
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct QrGenerateResult {
    pub url: String,
    pub qrcode_key: String,
    pub svg: String,
    pub terminal_qr: String,
}

/// Manages Bilibili authentication state, session persistence, and QR login lifecycle.
pub struct AuthManager {
    db: Arc<Database>,
    write_lock: Mutex<()>,
    session: RwLock<Option<SessionData>>,
    state_tx: watch::Sender<AuthState>,
    api: BiliApiClient,
}

impl AuthManager {
    /// Open a dedicated `redb` database at `db_path`.
    pub fn open<P: AsRef<Path>>(db_path: P) -> Result<Self> {
        let db = db::open_database(db_path.as_ref())?;
        Ok(Self::from_db(db))
    }

    /// Initialize [`AuthManager`] backed by a shared `redb::Database`.
    pub fn from_db(db: Arc<Database>) -> Self {
        let loaded = match load_session_from_db(&db) {
            Ok(Some(s)) if s.is_valid_format() => Some(s),
            Ok(Some(_)) => {
                log::warn!("Stored auth_session in redb has invalid format; ignoring");
                None
            }
            Err(e) => {
                log::warn!("Failed to load auth_session from redb: {}", e);
                None
            }
            Ok(None) => None,
        };

        let initial_state = loaded
            .as_ref()
            .map(auth_state_from_session)
            .unwrap_or_default();

        let (state_tx, _) = watch::channel(initial_state);
        Self {
            db,
            write_lock: Mutex::new(()),
            session: RwLock::new(loaded),
            state_tx,
            api: BiliApiClient::new(),
        }
    }

    fn lock_write(&self) -> MutexGuard<'_, ()> {
        self.write_lock
            .lock()
            .expect("AuthManager write_lock poisoned")
    }

    fn read_session(&self) -> RwLockReadGuard<'_, Option<SessionData>> {
        self.session.read().expect("AuthManager RwLock poisoned")
    }

    fn write_session(&self) -> RwLockWriteGuard<'_, Option<SessionData>> {
        self.session.write().expect("AuthManager RwLock poisoned")
    }

    pub fn subscribe(&self) -> watch::Receiver<AuthState> {
        self.state_tx.subscribe()
    }

    pub fn current_state(&self) -> AuthState {
        self.state_tx.borrow().clone()
    }

    pub fn current_session(&self) -> Option<SessionData> {
        self.read_session().clone()
    }

    pub fn save_session(
        &self,
        mut session: SessionData,
        uname: String,
        face: String,
    ) -> Result<()> {
        let trimmed_uname = uname.trim();
        if !trimmed_uname.is_empty() && !trimmed_uname.starts_with("UID:") {
            session.uname = trimmed_uname.to_string();
        }
        let trimmed_face = face.trim();
        if !trimmed_face.is_empty() {
            session.face = trimmed_face.to_string();
        }
        let _guard = self.lock_write();
        save_session_to_db(&self.db, &session)?;
        let mid = session.dede_user_id.parse().unwrap_or(0);
        *self.write_session() = Some(session);
        self.state_tx.send_replace(AuthState {
            is_login: true,
            uname,
            mid,
            face,
        });
        Ok(())
    }

    fn persist_profile_cache(&self, uname: &str, face: &str) {
        let trimmed_uname = uname.trim();
        let trimmed_face = face.trim();
        if trimmed_uname.is_empty() || trimmed_uname.starts_with("UID:") {
            return;
        }
        let _guard = self.lock_write();
        let updated = {
            let guard = self.read_session();
            let Some(ref sess) = *guard else {
                return;
            };
            if sess.uname == trimmed_uname && (trimmed_face.is_empty() || sess.face == trimmed_face)
            {
                return;
            }
            let mut updated = sess.clone();
            updated.uname = trimmed_uname.to_string();
            if !trimmed_face.is_empty() {
                updated.face = trimmed_face.to_string();
            }
            updated
        };
        if let Err(e) = save_session_to_db(&self.db, &updated) {
            log::warn!("Failed to persist cached profile name to redb: {:#}", e);
            return;
        }
        *self.write_session() = Some(updated);
    }

    fn apply_validated_auth(&self, state: AuthState) -> AuthState {
        if state.is_login {
            self.persist_profile_cache(&state.uname, &state.face);
            self.state_tx.send_replace(state.clone());
            log::info!(
                "✅ Bilibili session validated: @{} ({})",
                state.uname,
                state.mid
            );
            state
        } else {
            log::warn!("⚠️ Bilibili stored session expired or invalid");
            self.state_tx.send_replace(AuthState::default());
            AuthState::default()
        }
    }

    fn clear_session_inner(&self) -> Result<()> {
        let _guard = self.lock_write();
        let res = db::delete_meta(&self.db, db::KEY_AUTH_SESSION)
            .context("Failed to remove auth_session from redb");
        *self.write_session() = None;
        self.state_tx.send_replace(AuthState::default());
        res
    }

    pub fn logout(&self) -> Result<()> {
        self.clear_session_inner()?;
        log::info!("🔓 Bilibili session cleared");
        Ok(())
    }

    /// Clear in-memory and on-disk session credentials when an authenticated API reports expiry.
    pub fn invalidate_session(&self) {
        if let Err(e) = self.clear_session_inner() {
            log::warn!("Failed to remove expired auth_session from redb: {}", e);
        }
        log::warn!("⚠️ Cleared expired Bilibili session");
    }

    /// Send a live danmaku text message to `room_id` via `blive-proto`.
    pub async fn send_danmaku(
        &self,
        room_id: u64,
        msg: &str,
    ) -> std::result::Result<(), SendDanmakuError> {
        if room_id == 0 {
            return Err(SendDanmakuError::NotConnected);
        }
        let Some(session) = self
            .current_session()
            .filter(|s| s.is_valid_format() && self.current_state().is_login)
        else {
            return Err(SendDanmakuError::NotLoggedIn);
        };

        let res = self.api.send_danmaku(&session, room_id, msg).await;
        if matches!(res, Err(SendDanmakuError::AuthExpired(_))) {
            self.invalidate_session();
        }
        res
    }

    /// Validate stored cookies via `blive-proto` (`nav` with live user-info fallback).
    pub async fn validate_session(&self) -> Result<AuthState> {
        let Some(session) = self.current_session().filter(SessionData::is_valid_format) else {
            let state = AuthState::default();
            self.state_tx.send_replace(state.clone());
            return Ok(state);
        };

        let state = self
            .api
            .validate_session(&session)
            .await
            .map_err(|e| anyhow!(e))?;
        Ok(self.apply_validated_auth(state))
    }

    /// Request a fresh QR login URL & key from Bilibili and render SVG + terminal QR codes.
    pub async fn generate_qr(&self) -> Result<QrGenerateResult> {
        let qr = self.api.generate_qr().await.map_err(|e| anyhow!(e))?;
        let (svg, terminal_qr) = render_qr(&qr.url)?;
        Ok(QrGenerateResult {
            url: qr.url,
            qrcode_key: qr.qrcode_key,
            svg,
            terminal_qr,
        })
    }

    /// Poll QR scan confirmation status and persist the session on success.
    pub async fn poll_qr(&self, qrcode_key: &str) -> Result<QrPollStatus> {
        let status = self.api.poll_qr(qrcode_key).await.map_err(|e| anyhow!(e))?;
        if let QrPollStatus::Success(ref session) = status {
            let mid = session.dede_user_id.parse().unwrap_or(0);
            self.save_session(
                session.clone(),
                format!("UID:{}", session.dede_user_id),
                String::new(),
            )?;
            if let Err(e) = self.validate_session().await {
                log::warn!("Post-login nav validation failed transiently: {:#}", e);
                self.state_tx.send_replace(AuthState {
                    is_login: true,
                    uname: format!("UID:{}", mid),
                    mid,
                    face: String::new(),
                });
            }
        }
        Ok(status)
    }

    /// Fetch the logged-in user's own live room via `DedeUserID`.
    pub async fn fetch_my_room(&self) -> Result<Option<RoomQuickItem>> {
        let Some(session) = self.current_session() else {
            return Ok(None);
        };
        let uname = self.current_state().uname;
        self.api
            .fetch_my_room(&session, &uname)
            .await
            .map_err(|e| anyhow!(e))
    }

    /// Fetch followed streamers that are currently live.
    pub async fn fetch_following_live(&self) -> Result<Vec<RoomQuickItem>> {
        let Some(session) = self.current_session() else {
            return Ok(Vec::new());
        };
        self.api
            .fetch_following_live(&session)
            .await
            .map_err(|e| anyhow!(e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn test_session_save_load_and_cookie_header() {
        let dir = TempDirGuard::new("sess");
        let db_path = dir.join("dambo.redb");

        let session = SessionData {
            sessdata: "abc%2Cdef".to_string(),
            bili_jct: "csrf123".to_string(),
            dede_user_id: "3829104".to_string(),
            uname: String::new(),
            face: String::new(),
        };
        assert!(session.is_valid_format());
        assert_eq!(
            session.to_cookie_header(),
            "SESSDATA=abc%2Cdef; bili_jct=csrf123; DedeUserID=3829104"
        );

        let mgr = AuthManager::open(&db_path).unwrap();
        assert!(!mgr.current_state().is_login);
        mgr.save_session(session, String::new(), String::new())
            .unwrap();
        assert!(mgr.current_state().is_login);
        assert_eq!(mgr.current_state().mid, 3829104);
        drop(mgr);

        // Reopening with empty stored `uname` falls back to "UID:<mid>"
        let mgr = AuthManager::open(&db_path).unwrap();
        assert!(mgr.current_state().is_login);
        assert_eq!(mgr.current_state().mid, 3829104);
        assert_eq!(mgr.current_state().uname, "UID:3829104");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&db_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        mgr.persist_profile_cache("测试主播", "https://example.com/face.jpg");
        drop(mgr);

        let reopened = AuthManager::open(&db_path).unwrap();
        assert!(reopened.current_state().is_login);
        assert_eq!(reopened.current_state().uname, "测试主播");
        assert_eq!(
            reopened.current_state().face,
            "https://example.com/face.jpg"
        );
        assert_eq!(reopened.current_session().unwrap().sessdata, "abc%2Cdef");

        reopened.logout().unwrap();
        assert!(!reopened.current_state().is_login);
        drop(reopened);

        let after_logout = AuthManager::open(&db_path).unwrap();
        assert!(!after_logout.current_state().is_login);
        assert!(after_logout.current_session().is_none());
    }
}
