use anyhow::{Context, Result};
use redb::{Database, TableDefinition, TableError};
use std::fs;
use std::path::Path;
use std::sync::Arc;

/// Unified host metadata table stored inside the runtime `redb` database (`var/dambo.redb`).
pub const APP_META_TABLE: TableDefinition<&str, &[u8]> = TableDefinition::new("app_meta");

/// Table storing JSON-serialized [`SceneRecord`](crate::scene::SceneRecord) entries keyed by numeric `scene_id`.
pub const SCENES_TABLE: TableDefinition<u32, &[u8]> = TableDefinition::new("scenes");

/// Table storing per-Scene plugin config overrides keyed by `(scene_id, owner_namedomain, key)`.
pub const SCENE_CONFIGS_TABLE: TableDefinition<(u32, &str, &str), &[u8]> =
    TableDefinition::new("scene_plugin_configs");

/// Key in [`APP_META_TABLE`] holding the JSON-serialized Bilibili [`SessionData`](crate::auth::SessionData).
pub const KEY_AUTH_SESSION: &str = "auth_session";

/// Marker key in [`APP_META_TABLE`] recorded once legacy `session.json` migration has been applied.
pub const KEY_AUTH_SESSION_MIGRATED: &str = "auth_session_migrated";

/// Key in [`APP_META_TABLE`] holding the JSON-serialized [`AppPersistedState`](crate::state::AppPersistedState).
pub const KEY_APP_STATE: &str = "app_state";

/// Marker key in [`APP_META_TABLE`] recorded once legacy `state.json` migration has been applied.
pub const KEY_APP_STATE_MIGRATED: &str = "app_state_migrated";

/// Marker key in [`APP_META_TABLE`] recorded once initial preset scenes (`chat`, `game`, `singing`)
/// have been seeded on first startup so user deletions are never re-created.
pub const KEY_SCENES_PRESETS_SEEDED: &str = "scenes_presets_seeded";

/// Open or create the shared runtime `redb` database at `db_path`, restrict permissions on Unix,
/// and ensure [`APP_META_TABLE`] exists.
fn ensure_parent_dir(db_path: &Path) -> Result<()> {
    if let Some(parent) = db_path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)
            .with_context(|| format!("Failed to create database parent directory {:?}", parent))?;
    }
    Ok(())
}

pub fn open_database(db_path: &Path) -> Result<Arc<Database>> {
    ensure_parent_dir(db_path)?;

    let db = Database::create(db_path).with_context(|| {
        format!(
            "Failed to open redb database at {:?} (ensure no other dambo process is using it)",
            db_path
        )
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) = fs::set_permissions(db_path, fs::Permissions::from_mode(0o600)) {
            log::warn!(
                "Failed to restrict permissions (0600) on {:?}: {}",
                db_path,
                e
            );
        }
    }

    let write_txn = db.begin_write()?;
    {
        let _ = write_txn.open_table(APP_META_TABLE)?;
        let _ = write_txn.open_table(SCENES_TABLE)?;
        let _ = write_txn.open_table(SCENE_CONFIGS_TABLE)?;
    }
    write_txn.commit()?;

    Ok(Arc::new(db))
}

/// Open the runtime `redb` database at `db_path`, transparently migrating a legacy plugin database
/// (`var/plugins.redb`) to `db_path` if `db_path` does not yet exist.
pub fn open_runtime_database(
    db_path: &Path,
    legacy_plugin_db_path: Option<&Path>,
) -> Result<Arc<Database>> {
    if !db_path.exists()
        && let Some(legacy) = legacy_plugin_db_path
        && legacy != db_path
        && legacy.exists()
    {
        ensure_parent_dir(db_path)?;
        if let Err(rename_err) = fs::rename(legacy, db_path) {
            fs::copy(legacy, db_path).with_context(|| {
                format!(
                    "Failed to migrate legacy plugin database {:?} -> {:?} (rename error: {})",
                    legacy, db_path, rename_err
                )
            })?;
            if let Err(remove_err) = fs::remove_file(legacy) {
                log::warn!(
                    "Copied legacy plugin database {:?} -> {:?}, but failed to remove legacy file: {}",
                    legacy,
                    db_path,
                    remove_err
                );
            }
        }
        log::info!(
            "Migrated legacy plugin database {:?} -> {:?}",
            legacy,
            db_path
        );
    }

    open_database(db_path)
}

/// Read a raw byte slice for `key` from [`APP_META_TABLE`], returning `None` if absent.
pub fn read_meta(db: &Database, key: &str) -> Result<Option<Vec<u8>>> {
    let read_txn = db.begin_read()?;
    let table = match read_txn.open_table(APP_META_TABLE) {
        Ok(table) => table,
        Err(TableError::TableDoesNotExist(_)) => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    Ok(table.get(key)?.map(|guard| guard.value().to_vec()))
}

/// Write a single `(key, value)` entry to [`APP_META_TABLE`].
pub fn write_meta(db: &Database, key: &str, value: &[u8]) -> Result<()> {
    write_meta_batch(db, &[(key, value)])
}

/// Atomically write multiple `(key, value)` entries to [`APP_META_TABLE`] in a single commit.
pub fn write_meta_batch(db: &Database, entries: &[(&str, &[u8])]) -> Result<()> {
    let write_txn = db.begin_write()?;
    {
        let mut table = write_txn.open_table(APP_META_TABLE)?;
        for &(key, value) in entries {
            table.insert(key, value)?;
        }
    }
    write_txn.commit()?;
    Ok(())
}

/// Remove `key` from [`APP_META_TABLE`].
pub fn delete_meta(db: &Database, key: &str) -> Result<()> {
    let write_txn = db.begin_write()?;
    {
        let mut table = write_txn.open_table(APP_META_TABLE)?;
        table.remove(key)?;
    }
    write_txn.commit()?;
    Ok(())
}

/// One-shot migration helper that loads a legacy plaintext JSON file via `load_fn`,
/// persists it into `redb` under `data_key` alongside a `migrated_key` marker,
/// and removes the legacy file when possible.
pub(crate) fn migrate_legacy_json<T: serde::Serialize>(
    db: &Database,
    legacy_path: &Path,
    data_key: &str,
    migrated_key: &str,
    label: &str,
    load_fn: impl FnOnce(&Path) -> Option<T>,
) -> Option<T> {
    match read_meta(db, migrated_key) {
        Ok(Some(_)) => return None,
        Ok(None) => {}
        Err(e) => log::warn!("Failed to check migration marker {}: {:#}", migrated_key, e),
    }
    if !legacy_path.exists() {
        return None;
    }
    let val = load_fn(legacy_path)?;
    let bytes = match serde_json::to_vec(&val) {
        Ok(b) => b,
        Err(e) => {
            log::warn!("Failed to serialize migrated {}: {}", label, e);
            return Some(val);
        }
    };
    if let Err(e) = write_meta_batch(db, &[(data_key, &bytes), (migrated_key, b"1")]) {
        log::warn!("Failed to migrate {} to redb: {:#}", label, e);
        return Some(val);
    }
    if let Err(e) = fs::remove_file(legacy_path) {
        log::warn!(
            "Migrated {} to redb, but failed to delete legacy file {:?}: {}",
            label,
            legacy_path,
            e
        );
    } else {
        log::info!(
            "Migrated legacy {} {:?} into redb and removed plaintext file",
            label,
            legacy_path
        );
    }
    Some(val)
}

/// Namespace prefix isolating plugin KV entries inside `pekv`.
pub const PLUGIN_SCOPE_PREFIX: &str = "plugin";

/// Topic prefix isolating plugin pub/sub channels inside `pekv`.
pub const PLUGIN_TOPIC_PREFIX: &str = "shared";

/// Reserved namespace under `persist` merged with `plugin.json` `defaults` at read time.
pub const PLUGIN_CONFIG_NAMESPACE: &str = "config";

/// Cooldown window (ms) before a denied ACL request can be re-submitted.
pub const PLUGIN_ACL_DENY_COOLDOWN_MS: i64 = 5_000;

/// Build [`pekv_web::WebStoreConfig`] configured for Dambo's plugin scope/topic layout.
#[must_use]
pub fn dambo_store_config() -> pekv_web::WebStoreConfig {
    pekv_web::WebStoreConfig::default()
        .with_scope_prefix(PLUGIN_SCOPE_PREFIX)
        .with_topic_prefix(PLUGIN_TOPIC_PREFIX)
        .with_protected_config_namespace(PLUGIN_CONFIG_NAMESPACE)
        .with_acl_deny_cooldown_ms(PLUGIN_ACL_DENY_COOLDOWN_MS)
}

/// Wrap an existing shared `redb::Database` into a Dambo-configured [`pekv_web::WebStateStore`].
///
/// Cross-plugin ACL enforcement is always initialized in [`pekv::acl::SecurityMode::Strict`]:
/// `[server].security_mode` (`open` vs `strict`) governs only IP-based HTTP/management-UI access
/// (preventing untrusted public IPs from entering management pages), whereas cross-plugin reads,
/// writes, and private (`public: false`) topic subscriptions always require explicit user approval.
pub fn open_plugin_store_from_db(
    db: Arc<Database>,
) -> Result<Arc<pekv_web::WebStateStore>, pekv::PekvError> {
    let engine = Arc::new(pekv::PekvEngine::from_redb(
        db,
        crate::config::SecurityMode::Strict,
    )?);
    let store = pekv_web::WebStateStore::new(engine, dambo_store_config())
        .map_err(|e| pekv::PekvError::Backend(e.message))?;
    Ok(Arc::new(store))
}

/// Open or create a `redb` database at `db_path` wrapped in a Dambo-configured [`pekv_web::WebStateStore`].
///
/// Always enforces [`pekv::acl::SecurityMode::Strict`] for cross-plugin ACLs.
pub fn open_plugin_store_at(
    db_path: &Path,
) -> Result<Arc<pekv_web::WebStateStore>, pekv::PekvError> {
    let engine = Arc::new(pekv::PekvEngine::open_redb(
        db_path,
        crate::config::SecurityMode::Strict,
    )?);
    let store = pekv_web::WebStateStore::new(engine, dambo_store_config())
        .map_err(|e| pekv::PekvError::Backend(e.message))?;
    Ok(Arc::new(store))
}

#[cfg(test)]
mod tests {
    use super::*;
    use pekv_web::{
        AclLevel, NamespaceRef, StoreKind, TopicVisibility, WriteEntryInput, kv_scope_with_prefix,
    };
    use serde_json::json;
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static DB_TEST_ID: AtomicU64 = AtomicU64::new(1);

    fn temp_db_path(tag: &str) -> PathBuf {
        let id = DB_TEST_ID.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "dambo_store_test_{}_{}_{}/plugins.redb",
            tag,
            std::process::id(),
            id
        ))
    }

    fn cleanup_db(path: &Path) {
        if let Some(dir) = path.parent() {
            let _ = fs::remove_dir_all(dir);
        }
    }

    #[tokio::test]
    async fn test_pekv_adapter_syncs_kv_acl_topics_and_watch_stream() {
        let db_path = temp_db_path("pekv_adapter");
        cleanup_db(&db_path);
        let empty_defs = BTreeMap::new();

        {
            let store = open_plugin_store_at(&db_path).unwrap();
            let engine = store.engine();
            let alice = pekv::CallerId::client("alice@1");
            let bob = pekv::CallerId::client("bob@1");

            // Persist + memory writes mirror into pekv NameScopes
            store
                .put_entry(
                    "alice@1",
                    NamespaceRef::new(StoreKind::Persist, "alice@1", "scores"),
                    "u1",
                    WriteEntryInput {
                        data_type: None,
                        value: json!(77),
                        meta: None,
                    },
                    &empty_defs,
                )
                .await
                .unwrap();
            store
                .put_entry(
                    "alice@1",
                    NamespaceRef::new(StoreKind::Memory, "alice@1", "cmd"),
                    "play",
                    WriteEntryInput {
                        data_type: None,
                        value: json!("sfx"),
                        meta: None,
                    },
                    &empty_defs,
                )
                .await
                .unwrap();

            let db_scope = kv_scope_with_prefix(
                PLUGIN_SCOPE_PREFIX,
                StoreKind::Persist,
                "alice@1",
                "scores",
                "u1",
            )
            .unwrap();
            let mem_scope = kv_scope_with_prefix(
                PLUGIN_SCOPE_PREFIX,
                StoreKind::Memory,
                "alice@1",
                "cmd",
                "play",
            )
            .unwrap();
            assert_eq!(db_scope.as_str(), "plugin:alice@1:db:scores:u1");
            assert_eq!(mem_scope.as_str(), "plugin:alice@1:mem:cmd:play");

            assert!(engine.get(&bob, &db_scope).is_err());
            assert_eq!(
                engine.get(&alice, &db_scope).unwrap().unwrap().value["value"],
                json!(77)
            );
            assert_eq!(
                engine.get(&alice, &mem_scope).unwrap().unwrap().value["value"],
                json!("sfx")
            );

            // Grant read ACL -> synchronized into PekvEngine
            store
                .set_acl_grant("alice@1", "bob@1", "persist:scores", AclLevel::Read, None)
                .await
                .unwrap();
            assert_eq!(
                engine.get(&bob, &db_scope).unwrap().unwrap().value["value"],
                json!(77)
            );

            // Public topic syncs allow rule + publish advances WatchHub; wildcard remains blocked in Strict mode
            store
                .configure_topic("alice@1", "round", TopicVisibility::Public, None)
                .await
                .unwrap();
            assert!(
                engine
                    .watch(
                        &bob,
                        pekv::ScopePattern::parse("shared:alice@1:*").unwrap(),
                        None,
                    )
                    .is_err()
            );
            let mut sub = engine
                .watch(
                    &bob,
                    pekv::ScopePattern::parse("shared:alice@1:round").unwrap(),
                    None,
                )
                .unwrap();
            store
                .publish_topic("alice@1", "round", &json!({"step": 1}))
                .unwrap();
            let ev = sub.try_next().unwrap().unwrap();
            assert_eq!(ev.kind, pekv::WatchEventKind::Publish);
            assert_eq!(ev.value, Some(json!({"step": 1})));
        }

        // Reopening from redb restores ACLs into PekvEngine automatically
        let reopened = open_plugin_store_at(&db_path).unwrap();
        let bob = pekv::CallerId::client("bob@1");
        let db_scope = kv_scope_with_prefix(
            PLUGIN_SCOPE_PREFIX,
            StoreKind::Persist,
            "alice@1",
            "scores",
            "u1",
        )
        .unwrap();
        assert_eq!(
            reopened
                .engine()
                .get(&bob, &db_scope)
                .unwrap()
                .unwrap()
                .value["value"],
            json!(77)
        );

        cleanup_db(&db_path);
    }
}
