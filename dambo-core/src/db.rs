use anyhow::Result;
use pekv::{DEFAULT_HOST_META_TABLE, HostMetaStore, open_redb_secure};
use redb::{Database, TableDefinition};
use std::path::Path;
use std::sync::Arc;

pub const APP_META_TABLE: TableDefinition<&str, &[u8]> =
    TableDefinition::new(DEFAULT_HOST_META_TABLE);
pub const SCENES_TABLE: TableDefinition<u32, &[u8]> = TableDefinition::new("scenes");
pub const SCENE_CONFIGS_TABLE: TableDefinition<(u32, &str, &str), &[u8]> =
    TableDefinition::new("scene_plugin_configs");

pub const KEY_AUTH_SESSION: &str = "auth_session";
pub const KEY_APP_STATE: &str = "app_state";
pub const KEY_SCENES_PRESETS_SEEDED: &str = "scenes_presets_seeded";

pub const PLUGIN_SCOPE_PREFIX: &str = "plugin";
pub const PLUGIN_TOPIC_PREFIX: &str = "shared";
pub const PLUGIN_CONFIG_NAMESPACE: &str = "config";
pub const PLUGIN_ACL_DENY_COOLDOWN_MS: i64 = 5_000;

pub fn open_database(db_path: &Path) -> Result<Arc<Database>> {
    let db = open_redb_secure(db_path).map_err(|e| {
        anyhow::anyhow!("Failed to open redb database at {db_path:?} (ensure no other dambo process is using it): {e}")
    })?;
    let txn = db.begin_write()?;
    {
        let _ = txn.open_table(APP_META_TABLE)?;
        let _ = txn.open_table(SCENES_TABLE)?;
        let _ = txn.open_table(SCENE_CONFIGS_TABLE)?;
    }
    txn.commit()?;
    Ok(db)
}

pub fn read_meta(db: &Database, key: &str) -> Result<Option<Vec<u8>>> {
    HostMetaStore::get_in(db, DEFAULT_HOST_META_TABLE, key).map_err(Into::into)
}

pub fn write_meta(db: &Database, key: &str, value: &[u8]) -> Result<()> {
    HostMetaStore::put_batch_in(db, DEFAULT_HOST_META_TABLE, &[(key, value)]).map_err(Into::into)
}

pub fn delete_meta(db: &Database, key: &str) -> Result<()> {
    HostMetaStore::delete_in(db, DEFAULT_HOST_META_TABLE, key).map_err(Into::into)
}

#[must_use]
pub fn dambo_store_config() -> pekv_web::WebStoreConfig {
    pekv_web::WebStoreConfig::default()
        .with_scope_prefix(PLUGIN_SCOPE_PREFIX)
        .with_topic_prefix(PLUGIN_TOPIC_PREFIX)
        .with_protected_config_namespace(PLUGIN_CONFIG_NAMESPACE)
        .with_acl_deny_cooldown_ms(PLUGIN_ACL_DENY_COOLDOWN_MS)
}

pub fn open_plugin_store_from_db(
    db: Arc<Database>,
) -> Result<Arc<pekv_web::WebStateStore>, pekv::PekvError> {
    let engine = pekv::PekvEngine::from_redb(db, crate::config::SecurityMode::Strict)?;
    let store = pekv_web::WebStateStore::new(Arc::new(engine), dambo_store_config())
        .map_err(|e| pekv::PekvError::Backend(e.message))?;
    Ok(Arc::new(store))
}
