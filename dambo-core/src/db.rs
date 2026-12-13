use anyhow::Result;
use pekv::redb::{Database, TableDefinition};
use pekv::{DEFAULT_HOST_META_TABLE, HostMetaStore, open_redb_secure_with_cache};
use std::path::Path;
use std::sync::Arc;

pub const REDB_CACHE_SIZE_BYTES: usize = 8 * 1024 * 1024;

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
    let db = open_redb_secure_with_cache(db_path, REDB_CACHE_SIZE_BYTES).map_err(|e| {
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
    let _ = HostMetaStore::delete_in(db, DEFAULT_HOST_META_TABLE, key)?;
    Ok(())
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
    let engine_cfg = pekv::EngineConfig::default()
        .with_watch_history_capacity(0)
        .with_watch_channel_capacity(1);
    let engine = pekv::PekvEngine::from_redb_with_config(
        db,
        crate::config::SecurityMode::Strict,
        engine_cfg,
    )?;
    let store = pekv_web::WebStateStore::new(Arc::new(engine), dambo_store_config())
        .map_err(|e| pekv::PekvError::Backend(e.message))?;
    Ok(Arc::new(store))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::TempDirGuard;

    #[test]
    fn test_open_plugin_store_disables_watch_history_ring() {
        let dir = TempDirGuard::new("db_mem_bounds");
        let db = open_database(&dir.join("dambo.redb")).unwrap();
        let store = open_plugin_store_from_db(db).unwrap();
        let engine = store.engine();
        for i in 0..64u32 {
            let scope = pekv::NameScope::parse(&format!("plugin:test@1:kv:k{i}")).unwrap();
            engine
                .put_volatile(&pekv::CallerId::System, scope, serde_json::json!({"i": i}))
                .unwrap();
        }
        assert!(format!("{:?}", engine.watch_hub()).contains("buffered_events: 0"));
    }
}
