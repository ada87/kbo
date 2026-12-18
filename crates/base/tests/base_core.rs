use std::fs;

use base::schema::{Platform, ReplicaRole, SyncTrigger};
use base::{
    AddDeviceInput, AddReplicaInput, AddVaultInput, BaseService, FileBaseStore, JoinDeviceInput,
    UpdateSyncInput, VaultAssignment,
};
use serde_json::json;
use tempfile::tempdir;

fn device(id: &str) -> AddDeviceInput {
    AddDeviceInput {
        id: id.to_string(),
        name: format!("Device {id}"),
        platform: Platform::Windows,
        app_version: None,
        capabilities: None,
    }
}

fn git_sync(trigger: &str) -> serde_json::Value {
    json!({
        "enabled": true,
        "remote": { "provider": "git", "url": "https://example.invalid/notes.git", "branch": "main" },
        "trigger": trigger
    })
}

#[test]
fn initializes_and_roundtrips_base_json() {
    let temp = tempdir().unwrap();
    let store = FileBaseStore::new(temp.path().join("base"));
    let service = BaseService::new(store, Some(device("pc-a")));
    service.ensure_initialized().unwrap();

    let snapshot = service.snapshot().unwrap();
    assert_eq!(snapshot.base.base_version, 1);
    assert_eq!(snapshot.base.devices.len(), 1);
    assert_eq!(snapshot.base.devices[0].id, "pc-a");
    assert!(snapshot.doctor.ok);

    let raw = fs::read_to_string(temp.path().join("base").join("base.json")).unwrap();
    assert!(raw.contains("\"baseVersion\": 1"));
    assert!(raw.contains("\"capabilities\": []"));
    assert!(raw.ends_with('\n'));
    let loaded = service.store().load().unwrap();
    assert_eq!(loaded, snapshot.base);
}

#[test]
fn rejects_secret_like_keys_before_parsing() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("base");
    fs::create_dir_all(&root).unwrap();
    fs::write(
        root.join("base.json"),
        r#"{
          "baseVersion": 1,
          "schemaVersion": 1,
          "createdAt": 0,
          "devices": [{ "id": "pc", "name": "PC", "platform": "windows", "apiKey": "nope" }]
        }"#,
    )
    .unwrap();

    let store = FileBaseStore::new(&root);
    let error = store.load().unwrap_err();
    assert_eq!(error.code, "base.invalid");
    assert!(
        error
            .issues
            .iter()
            .any(|issue| issue.code == "secret-like-key")
    );
}

#[test]
fn accepts_defaults_from_existing_base_json() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("base");
    fs::create_dir_all(&root).unwrap();
    fs::write(
        root.join("base.json"),
        r#"{
          "baseVersion": 1,
          "schemaVersion": 1,
          "createdAt": 0,
          "devices": [{ "id": "pc", "name": "PC", "platform": "windows" }],
          "vaults": [{
            "id": "notes",
            "name": "Notes",
            "replicas": [{ "deviceId": "pc", "path": "/tmp/notes" }],
            "createdAt": 0
          }]
        }"#,
    )
    .unwrap();

    let base = FileBaseStore::new(&root).load().unwrap();
    assert_eq!(base.devices[0].capabilities.len(), 0);
    assert_eq!(base.vaults[0].description, "");
    assert!(base.vaults[0].enabled);
    assert_eq!(base.vaults[0].schema_version, 1);
    assert_eq!(base.vaults[0].replicas[0].role, ReplicaRole::Replica);
    assert!(base.vaults[0].replicas[0].enabled);
}

#[test]
fn validates_semantics_and_roundtrips_sync_policies() {
    let temp = tempdir().unwrap();
    let store = FileBaseStore::new(temp.path().join("base"));
    let service = BaseService::new(store, Some(device("pc-a")));
    service.ensure_initialized().unwrap();

    let snapshot = service
        .add_vault(AddVaultInput {
            id: "notes".to_string(),
            name: "Notes".to_string(),
            description: Some("Personal notes".to_string()),
            path: temp.path().join("notes").display().to_string(),
            device_id: "pc-a".to_string(),
            template: None,
            sync: Some(git_sync("onOpen")),
            snapshot: None,
        })
        .unwrap();
    let vault = &snapshot.base.vaults[0];
    assert_eq!(vault.replicas[0].role, ReplicaRole::Primary);
    let sync = vault.sync.as_ref().unwrap();
    assert_eq!(sync.trigger, SyncTrigger::OnOpen);
    assert_eq!(sync.interval_minutes, 30);
    assert_eq!(sync.include.len(), 0);
    assert_eq!(sync.exclude, vec![".kbo/**", ".git/**"]);

    let raw = fs::read_to_string(temp.path().join("base").join("base.json")).unwrap();
    assert!(raw.contains("\"trigger\": \"onOpen\""));
    assert!(raw.contains("\"deviceId\": \"pc-a\""));

    let duplicate = service
        .add_vault(AddVaultInput {
            id: "notes".to_string(),
            name: "Notes".to_string(),
            description: None,
            path: temp.path().join("notes2").display().to_string(),
            device_id: "pc-a".to_string(),
            template: None,
            sync: None,
            snapshot: None,
        })
        .unwrap_err();
    assert_eq!(duplicate.code, "CONFLICT");

    let cloud = service
        .update_sync(UpdateSyncInput {
            vault_id: "notes".to_string(),
            sync: json!({
                "remote": { "provider": "webdav", "url": "https://dav.example.com", "root": "/kbo" }
            }),
        })
        .unwrap_err();
    assert!(cloud.message.contains("maxDelete"));

    let updated = service
        .update_sync(UpdateSyncInput {
            vault_id: "notes".to_string(),
            sync: json!({
                "remote": { "provider": "webdav", "url": "https://dav.example.com", "root": "/kbo" },
                "maxDelete": 50
            }),
        })
        .unwrap();
    let sync = updated.base.vaults[0].sync.as_ref().unwrap();
    assert_eq!(sync.remote.provider(), "webdav");
    assert_eq!(sync.max_delete, Some(50));
}

#[test]
fn adds_replica_and_joins_device() {
    let temp = tempdir().unwrap();
    let store = FileBaseStore::new(temp.path().join("base"));
    let service = BaseService::new(store, Some(device("pc-a")));
    service.ensure_initialized().unwrap();
    service
        .add_vault(AddVaultInput {
            id: "notes".to_string(),
            name: "Notes".to_string(),
            description: None,
            path: temp.path().join("notes").display().to_string(),
            device_id: "pc-a".to_string(),
            template: None,
            sync: Some(git_sync("manual")),
            snapshot: None,
        })
        .unwrap();

    service.add_device(device("phone")).unwrap();
    let snapshot = service
        .add_replica(AddReplicaInput {
            vault_id: "notes".to_string(),
            device_id: "phone".to_string(),
            path: temp.path().join("phone-notes").display().to_string(),
            role: Some(ReplicaRole::Replica),
        })
        .unwrap();
    assert_eq!(snapshot.base.vaults[0].replicas.len(), 2);

    let duplicate = service
        .add_replica(AddReplicaInput {
            vault_id: "notes".to_string(),
            device_id: "phone".to_string(),
            path: temp.path().join("other").display().to_string(),
            role: None,
        })
        .unwrap_err();
    assert_eq!(duplicate.code, "CONFLICT");

    let joined = service
        .join_device(JoinDeviceInput {
            device: device("pc-b"),
            assignments: vec![VaultAssignment {
                vault_id: "notes".to_string(),
                path: temp.path().join("pc-b-notes").display().to_string(),
                clone: false,
            }],
        })
        .unwrap();
    assert!(joined.device_created);
    assert_eq!(joined.assignments.len(), 1);
    assert!(joined.assignments[0].replica_created);
    assert!(joined.assignments[0].error.is_none());

    let again = service
        .join_device(JoinDeviceInput {
            device: device("pc-b"),
            assignments: vec![VaultAssignment {
                vault_id: "missing".to_string(),
                path: "/tmp/x".to_string(),
                clone: false,
            }],
        })
        .unwrap();
    assert!(!again.device_created);
    assert!(again.assignments[0].error.is_some());
}
