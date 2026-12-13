use crate::db;
use crate::model::{AuthState, RoomQuickItem};
use anyhow::{Context, Result, anyhow};
use blive_proto::api::BiliApiClient;
pub use blive_proto::auth::{DANMAKU_MAX_CHARS, QrPollStatus, SendDanmakuError, SessionData};
use pekv::redb::Database;
use qrcode::QrCode;
use qrcode::render::{svg, unicode};
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::watch;

pub fn render_qr(url: &str) -> Result<(String, String)> {
    let code = QrCode::new(url.as_bytes()).context("Failed to encode QR code")?;
    let svg_xml = code
        .render::<svg::Color>()
        .min_dimensions(180, 180)
        .dark_color(svg::Color("#000000"))
        .light_color(svg::Color("#ffffff"))
        .build();
    let term = code
        .render::<unicode::Dense1x2>()
        .dark_color(unicode::Dense1x2::Light)
        .light_color(unicode::Dense1x2::Dark)
        .quiet_zone(true)
        .build();
    Ok((svg_xml, term))
}

fn auth_state_from_session(s: &SessionData) -> AuthState {
    let u = s.uname.trim();
    AuthState {
        is_login: true,
        uname: if u.is_empty() {
            format!("UID:{}", s.dede_user_id)
        } else {
            u.into()
        },
        mid: s.dede_user_id.parse().unwrap_or(0),
        face: s.face.clone(),
    }
}

fn apply_profile(s: &mut SessionData, uname: &str, face: &str) -> bool {
    let (u, f) = (uname.trim(), face.trim());
    let mut changed = false;
    if !u.is_empty() && !u.starts_with("UID:") && s.uname != u {
        s.uname = u.into();
        changed = true;
    }
    if !f.is_empty() && s.face != f {
        s.face = f.into();
        changed = true;
    }
    changed
}

fn save_session_to_db(db: &Database, session: &SessionData) -> Result<()> {
    let bytes = serde_json::to_vec(session).context("Failed to serialize SessionData")?;
    db::write_meta(db, db::KEY_AUTH_SESSION, &bytes).context("Failed to persist auth_session")
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct QrGenerateResult {
    pub url: String,
    pub qrcode_key: String,
    pub svg: String,
    pub terminal_qr: String,
}

pub struct AuthManager {
    db: Arc<Database>,
    write_lock: Mutex<()>,
    session: RwLock<Option<SessionData>>,
    state_tx: watch::Sender<AuthState>,
    api: BiliApiClient,
}

impl AuthManager {
    pub fn open<P: AsRef<Path>>(db_path: P) -> Result<Self> {
        Ok(Self::from_db(db::open_database(db_path.as_ref())?))
    }

    pub fn from_db(db: Arc<Database>) -> Self {
        let loaded = db::read_meta(&db, db::KEY_AUTH_SESSION)
            .ok()
            .flatten()
            .and_then(|b| serde_json::from_slice::<SessionData>(&b).ok())
            .filter(SessionData::is_valid_format);
        let (state_tx, _) = watch::channel(
            loaded
                .as_ref()
                .map(auth_state_from_session)
                .unwrap_or_default(),
        );
        Self {
            db,
            write_lock: Mutex::new(()),
            session: RwLock::new(loaded),
            state_tx,
            api: BiliApiClient::new(),
        }
    }

    pub fn subscribe(&self) -> watch::Receiver<AuthState> {
        self.state_tx.subscribe()
    }
    pub fn current_state(&self) -> AuthState {
        self.state_tx.borrow().clone()
    }
    pub fn current_session(&self) -> Option<SessionData> {
        self.session.read().expect("AuthManager poisoned").clone()
    }

    pub fn save_session(
        &self,
        mut session: SessionData,
        uname: String,
        face: String,
    ) -> Result<()> {
        apply_profile(&mut session, &uname, &face);
        let _g = self.write_lock.lock().expect("AuthManager poisoned");
        save_session_to_db(&self.db, &session)?;
        let mid = session.dede_user_id.parse().unwrap_or(0);
        *self.session.write().expect("AuthManager poisoned") = Some(session);
        self.state_tx.send_replace(AuthState {
            is_login: true,
            uname,
            mid,
            face,
        });
        Ok(())
    }

    fn persist_profile_cache(&self, uname: &str, face: &str) {
        let _g = self.write_lock.lock().expect("AuthManager poisoned");
        let Some(mut updated) = self.current_session() else {
            return;
        };
        if !apply_profile(&mut updated, uname, face) {
            return;
        }
        if let Err(e) = save_session_to_db(&self.db, &updated) {
            log::warn!("Failed to persist cached profile name to redb: {e:#}");
            return;
        }
        *self.session.write().expect("AuthManager poisoned") = Some(updated);
    }

    fn clear_session_inner(&self) -> Result<()> {
        let _g = self.write_lock.lock().expect("AuthManager poisoned");
        let res = db::delete_meta(&self.db, db::KEY_AUTH_SESSION)
            .context("Failed to remove auth_session from redb");
        *self.session.write().expect("AuthManager poisoned") = None;
        self.state_tx.send_replace(AuthState::default());
        res
    }

    pub fn logout(&self) -> Result<()> {
        self.clear_session_inner()?;
        log::info!("🔓 Bilibili session cleared");
        Ok(())
    }

    pub fn invalidate_session(&self) {
        if let Err(e) = self.clear_session_inner() {
            log::warn!("Failed to remove expired auth_session from redb: {e}");
        }
        log::warn!("⚠️ Cleared expired Bilibili session");
    }

    pub async fn send_danmaku(
        &self,
        room_id: u64,
        msg: &str,
    ) -> std::result::Result<(), SendDanmakuError> {
        if room_id == 0 {
            return Err(SendDanmakuError::NotConnected);
        }
        let Some(s) = self
            .current_session()
            .filter(|s| s.is_valid_format() && self.current_state().is_login)
        else {
            return Err(SendDanmakuError::NotLoggedIn);
        };
        let res = self.api.send_danmaku(&s, room_id, msg).await;
        if matches!(res, Err(SendDanmakuError::AuthExpired(_))) {
            self.invalidate_session();
        }
        res
    }

    pub async fn validate_session(&self) -> Result<AuthState> {
        let Some(session) = self.current_session().filter(SessionData::is_valid_format) else {
            self.state_tx.send_replace(AuthState::default());
            return Ok(AuthState::default());
        };
        let state = self
            .api
            .validate_session(&session)
            .await
            .map_err(|e| anyhow!(e))?;
        if state.is_login {
            self.persist_profile_cache(&state.uname, &state.face);
            self.state_tx.send_replace(state.clone());
            log::info!(
                "✅ Bilibili session validated: @{} ({})",
                state.uname,
                state.mid
            );
            Ok(state)
        } else {
            log::warn!("⚠️ Bilibili stored session expired or invalid");
            self.state_tx.send_replace(AuthState::default());
            Ok(AuthState::default())
        }
    }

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
                log::warn!("Post-login nav validation failed transiently: {e:#}");
                self.state_tx.send_replace(AuthState {
                    is_login: true,
                    uname: format!("UID:{mid}"),
                    mid,
                    face: String::new(),
                });
            }
        }
        Ok(status)
    }

    pub async fn fetch_my_room(&self) -> Result<Option<RoomQuickItem>> {
        let Some(s) = self.current_session() else {
            return Ok(None);
        };
        let uname = self.current_state().uname;
        self.api
            .fetch_my_room(&s, &uname)
            .await
            .map_err(|e| anyhow!(e))
    }

    pub async fn fetch_following_live(&self) -> Result<Vec<RoomQuickItem>> {
        let Some(s) = self.current_session() else {
            return Ok(Vec::new());
        };
        self.api
            .fetch_following_live(&s)
            .await
            .map_err(|e| anyhow!(e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn test_session_persistence_profile_and_logout() {
        let dir = TempDirGuard::new("sess");
        let db_path = dir.join("dambo.redb");
        let session = SessionData {
            sessdata: "abc%2Cdef".into(),
            bili_jct: "csrf123".into(),
            dede_user_id: "3829104".into(),
            uname: String::new(),
            face: String::new(),
        };
        let mgr = AuthManager::open(&db_path).unwrap();
        mgr.save_session(session, String::new(), String::new())
            .unwrap();
        assert_eq!(mgr.current_state().mid, 3829104);
        mgr.persist_profile_cache("测试主播", "https://example.com/face.jpg");
        drop(mgr);

        let reopened = AuthManager::open(&db_path).unwrap();
        assert_eq!(reopened.current_state().uname, "测试主播");
        assert_eq!(
            reopened.current_state().face,
            "https://example.com/face.jpg"
        );
        reopened.logout().unwrap();
        assert!(!reopened.current_state().is_login);
        drop(reopened);
        assert!(
            AuthManager::open(&db_path)
                .unwrap()
                .current_session()
                .is_none()
        );
    }
}
