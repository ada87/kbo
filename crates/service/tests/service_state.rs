use std::fs;
use std::process::Command;

use std::path::PathBuf;

use serde_json::json;
use service::{AppPaths, AppState, OpenMode};
use tempfile::tempdir;

fn test_paths(temp: &tempfile::TempDir, base_root: PathBuf, ui_file: Option<PathBuf>) -> AppPaths {
    let home = temp.path().join("home");
    AppPaths {
        base_root,
        core_vault_root: home.join("main"),
        ui_file: ui_file.unwrap_or_else(|| home.join("ui.json")),
        addons_file: home.join("addons.json"),
        secrets_file: home.join("secrets.enc"),
        materials_file: home.join("materials.json"),
        ai_file: home.join("ai.json"),
        ai_sessions_dir: home.join("ai").join("sessions"),
        ai_models_file: home.join("ai").join("models.json"),
    }
}

#[test]
fn dispatch_covers_base_vault_reader_actions() {
    let temp = tempdir().unwrap();
    let base_root = temp.path().join("base");
    let vault_root = temp.path().join("vault");
    fs::create_dir_all(vault_root.join("documents")).unwrap();
    fs::write(
        vault_root.join("documents").join("hello.md"),
        "---\ntitle: \"Hello KBO\"\n---\n# Hello\n\nHello world.\n",
    )
    .unwrap();

    let state = AppState::open(test_paths(&temp, base_root.clone(), None), false).unwrap();

    let snapshot = state.call("snapshot", &json!(null)).unwrap();
    assert_eq!(snapshot["base"]["devices"][0]["id"], "pc-local");

    let added_device = state
        .call(
            "addDevice",
            &json!({ "id": "pc-two", "name": "PC Two", "platform": "windows" }),
        )
        .unwrap();
    assert_eq!(added_device["base"]["devices"].as_array().unwrap().len(), 2);

    let added_vault = state
        .call(
            "addVault",
            &json!({
                "id": "notes",
                "name": "Notes",
                "path": vault_root.display().to_string(),
                "deviceId": "pc-local"
            }),
        )
        .unwrap();
    assert_eq!(added_vault["base"]["vaults"][0]["id"], "notes");

    let listing = state.call("docsVaults", &json!(null)).unwrap();
    assert_eq!(listing["vaults"][0]["id"], "notes");
    assert_eq!(listing["vaults"][0]["available"], true);

    let recent = state.call("docsRecent", &json!({ "limit": 5 })).unwrap();
    assert_eq!(recent.as_array().unwrap().len(), 1);
    assert_eq!(recent[0]["id"], "notes:documents/hello.md");

    let search = state
        .call("docsSearch", &json!({ "query": "hello", "limit": 5 }))
        .unwrap();
    assert_eq!(search.as_array().unwrap().len(), 1);

    let content = state
        .call("docsRead", &json!({ "id": "notes:documents/hello.md" }))
        .unwrap();
    assert_eq!(content["title"], "Hello KBO");

    let startup = state.call("startup", &json!(null)).unwrap();
    assert_eq!(startup["vaultCount"], 1);
    assert_eq!(startup["deviceId"], "pc-local");

    let prefs = state
        .call(
            "uiSetVaultMode",
            &json!({ "vaultId": "notes", "mode": "reader" }),
        )
        .unwrap();
    assert_eq!(prefs["vaultModes"]["notes"], "reader");
    assert_eq!(prefs["version"], 1);

    let marked = state
        .call("uiMarkOpened", &json!({ "vaultId": "notes" }))
        .unwrap();
    assert_eq!(marked["lastVaultId"], "notes");
    assert_eq!(marked["firstRunDone"], true);

    let startup = state.call("startup", &json!(null)).unwrap();
    assert_eq!(startup["lastVaultId"], "notes");

    let addons = state.call("addons", &json!(null)).unwrap();
    assert_eq!(addons["enabled"]["materials"], false);
    let enabled = state
        .call("addonsSet", &json!({ "materials": true }))
        .unwrap();
    assert_eq!(enabled["enabled"]["materials"], true);
    let secure = state
        .call("addonsSet", &json!({ "secure": true }))
        .unwrap_err();
    assert!(secure.message.contains("device password"));

    let detected = state
        .call(
            "vaultDetect",
            &json!({ "path": vault_root.display().to_string() }),
        )
        .unwrap();
    assert_eq!(detected["markdownCount"], 1);

    let secret_status = state.call("secretStatus", &json!(null)).unwrap();
    assert_eq!(secret_status["initialized"], false);
    assert_eq!(secret_status["unlocked"], false);

    let pending = state
        .call("sync", &json!({ "vaultId": "notes" }))
        .unwrap_err();
    assert_eq!(pending.code, "INVALID");
    assert!(pending.message.contains("no enabled sync policy"));

    let unknown = state.call("doesNotExist", &json!(null)).unwrap_err();
    assert_eq!(unknown.code, "UNKNOWN_ACTION");
}

#[test]
fn core_vault_setup_initializes_and_restores() {
    let temp = tempdir().unwrap();
    let base_root = temp.path().join("base");
    let state = AppState::open(test_paths(&temp, base_root.clone(), None), false).unwrap();
    let default_path = state.core_vault_root().display().to_string();

    let startup = state.call("startup", &json!(null)).unwrap();
    assert_eq!(startup["defaultCoreVaultPath"], default_path);

    let missing = state
        .call(
            "coreVaultInspect",
            &json!({ "path": temp.path().join("missing").display().to_string() }),
        )
        .unwrap();
    assert_eq!(missing["exists"], false);
    assert_eq!(missing["isCoreVault"], false);

    let created = state.call("coreVaultSetup", &json!(null)).unwrap();
    assert_eq!(created["vaultId"], "main");
    assert_eq!(created["restored"], false);
    assert!(state.core_vault_root().join("corevault.json").is_file());
    let prefs = state.call("uiPrefs", &json!(null)).unwrap();
    assert_eq!(prefs["lastVaultId"], "main");

    let inspected = state
        .call("coreVaultInspect", &json!({ "path": default_path }))
        .unwrap();
    assert_eq!(inspected["isCoreVault"], true);
    assert_eq!(inspected["manifest"]["tag"], "corevault");

    let custom = temp.path().join("custom-vault");
    fs::create_dir_all(&custom).unwrap();
    let created_custom = state
        .call(
            "coreVaultSetup",
            &json!({ "path": custom.display().to_string() }),
        )
        .unwrap();
    assert_eq!(created_custom["vaultId"], "custom-vault");
    assert_eq!(created_custom["restored"], false);

    let not_empty = temp.path().join("not-empty");
    fs::create_dir_all(&not_empty).unwrap();
    fs::write(not_empty.join("note.md"), "# Existing").unwrap();
    let rejected = state
        .call(
            "coreVaultSetup",
            &json!({ "path": not_empty.display().to_string() }),
        )
        .unwrap_err();
    assert_eq!(rejected.code, "CORE_VAULT_NOT_EMPTY");
    assert!(rejected.message.contains("不能选择已存在内容的文件夹"));

    let restored = state
        .call(
            "coreVaultSetup",
            &json!({ "path": custom.display().to_string() }),
        )
        .unwrap();
    assert_eq!(restored["vaultId"], "custom-vault");
    assert_eq!(restored["restored"], true);

    // A fresh Base pointing at an existing core vault restores its manifest identity.
    let restore_home = temp.path().join("restore-home");
    let restore_paths = AppPaths {
        base_root: temp.path().join("restore-base"),
        core_vault_root: custom.clone(),
        ui_file: restore_home.join("ui.json"),
        addons_file: restore_home.join("addons.json"),
        secrets_file: restore_home.join("secrets.enc"),
        materials_file: restore_home.join("materials.json"),
        ai_file: restore_home.join("ai.json"),
        ai_sessions_dir: restore_home.join("ai").join("sessions"),
        ai_models_file: restore_home.join("ai").join("models.json"),
    };
    let restore_state = AppState::open(restore_paths, false).unwrap();
    let restored_fresh = restore_state
        .call(
            "coreVaultSetup",
            &json!({ "path": custom.display().to_string() }),
        )
        .unwrap();
    assert_eq!(restored_fresh["vaultId"], "custom-vault");
    assert_eq!(restored_fresh["restored"], true);
    let snapshot = restore_state.call("snapshot", &json!(null)).unwrap();
    assert_eq!(snapshot["base"]["vaults"].as_array().unwrap().len(), 1);
}

#[test]
fn dir_list_action_lists_child_directories() {
    let temp = tempdir().unwrap();
    let state = AppState::open(test_paths(&temp, temp.path().join("base"), None), false).unwrap();
    let root = temp.path().join("browse-root");
    fs::create_dir_all(root.join("zeta")).unwrap();
    fs::create_dir_all(root.join("alpha")).unwrap();
    fs::write(root.join("file.txt"), "not a directory").unwrap();

    let listing = state
        .call("dirList", &json!({ "path": root.display().to_string() }))
        .unwrap();
    assert_eq!(listing["kind"], "directory");
    assert_eq!(listing["path"], root.display().to_string());
    let names: Vec<&str> = listing["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["alpha", "zeta"]);
    assert_eq!(listing["truncated"], false);

    let initial = state.call("dirList", &json!({})).unwrap();
    #[cfg(windows)]
    assert_eq!(initial["kind"], "roots");
    #[cfg(not(windows))]
    assert_eq!(initial["kind"], "directory");

    let invalid = state
        .call("dirList", &json!({ "path": "relative/path" }))
        .unwrap_err();
    assert_eq!(invalid.code, "INVALID_PATH");
}

#[test]
fn base_git_and_startup_remote() {
    let temp = tempdir().unwrap();
    let base_root = temp.path().join("base");
    let state = AppState::open(test_paths(&temp, base_root.clone(), None), false).unwrap();
    assert_eq!(
        state.call("baseGit", &json!(null)).unwrap()["isGitRepo"],
        false
    );

    let status = Command::new("git")
        .args(["init", "-q"])
        .current_dir(&base_root)
        .status()
        .unwrap();
    assert!(status.success());
    let _ = Command::new("git")
        .args([
            "remote",
            "add",
            "origin",
            "https://example.invalid/kbo-base.git",
        ])
        .current_dir(&base_root)
        .status();
    let git = state.call("baseGit", &json!(null)).unwrap();
    assert_eq!(git["isGitRepo"], true);
    assert_eq!(git["remote"], "https://example.invalid/kbo-base.git");
    let startup = state.call("startup", &json!(null)).unwrap();
    assert_eq!(
        startup["baseRemote"],
        "https://example.invalid/kbo-base.git"
    );
}

#[test]
fn prefs_ignore_corrupt_file_and_roundtrip_keybindings() {
    let temp = tempdir().unwrap();
    let ui_file = temp.path().join("ui.json");
    fs::write(&ui_file, "not json").unwrap();
    let state = AppState::open(
        test_paths(&temp, temp.path().join("base"), Some(ui_file.clone())),
        false,
    )
    .unwrap();
    let prefs = state.call("uiPrefs", &json!(null)).unwrap();
    assert_eq!(prefs["version"], 1);
    assert_eq!(prefs["vaultModes"], json!({}));

    let updated = state
        .call(
            "uiUpdatePrefs",
            &json!({ "keybindings": { "palette.open": ["Alt+Q"] }, "lastVaultId": "notes" }),
        )
        .unwrap();
    assert_eq!(updated["keybindings"]["palette.open"][0], "Alt+Q");
    assert_eq!(updated["lastVaultId"], "notes");
    let cleared = state
        .call("uiUpdatePrefs", &json!({ "lastVaultId": null }))
        .unwrap();
    assert!(cleared.get("lastVaultId").is_none());
    let parsed: serde_json::Value = serde_json::from_slice(&fs::read(&ui_file).unwrap()).unwrap();
    assert_eq!(parsed["keybindings"]["palette.open"][0], "Alt+Q");
    assert_eq!(OpenMode::parse("reader"), Some(OpenMode::Reader));
}
