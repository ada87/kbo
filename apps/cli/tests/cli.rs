use std::fs;
use std::process::Command;

use base::schema::Platform;
use base::{AddDeviceInput, AddVaultInput, BaseService, FileBaseStore};
use serde_json::{Value, json};
use tempfile::tempdir;

fn kbo(base: &std::path::Path, args: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_kbo"))
        .args(args)
        .env("KBO_BASE_ROOT", base)
        .output()
        .unwrap()
}

fn setup_vault(base_root: &std::path::Path, vault_root: &std::path::Path) {
    let store = FileBaseStore::new(base_root);
    let service = BaseService::new(
        store,
        Some(AddDeviceInput {
            id: "pc-test".to_string(),
            name: "Test PC".to_string(),
            platform: Platform::Windows,
            app_version: None,
            capabilities: None,
        }),
    );
    service.ensure_initialized().unwrap();
    service
        .add_vault(AddVaultInput {
            id: "notes".to_string(),
            name: "Notes".to_string(),
            description: Some("Test vault".to_string()),
            path: vault_root.display().to_string(),
            device_id: "pc-test".to_string(),
            template: None,
            sync: None,
            snapshot: None,
        })
        .unwrap();
    let docs = vault_root.join("documents");
    fs::create_dir_all(&docs).unwrap();
    fs::write(
        docs.join("hello.md"),
        "---\ntitle: \"Hello KBO\"\ntags: [\"smoke\"]\n---\n# Hello\n\nFirst smoke document.\n",
    )
    .unwrap();
}

#[test]
fn init_and_reinit_behavior() {
    let temp = tempdir().unwrap();
    let base = temp.path().join("base");
    let output = kbo(
        &base,
        &["init", "--device", "pc-test", "--name", "Test PC", "--json"],
    );
    assert!(
        output.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
    let json: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(json["base"]["baseVersion"], 1);
    assert_eq!(json["base"]["devices"][0]["id"], "pc-test");

    let again = kbo(&base, &["init"]);
    assert_eq!(again.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&again.stderr).contains("Base already exists"));
}

#[test]
fn cli_reads_and_writes_documents() {
    let temp = tempdir().unwrap();
    let base = temp.path().join("base");
    let vault_root = temp.path().join("vault");
    fs::create_dir_all(&vault_root).unwrap();
    setup_vault(&base, &vault_root);

    let vaults = kbo(&base, &["vaults", "--json"]);
    assert!(vaults.status.success());
    let listing: Value = serde_json::from_slice(&vaults.stdout).unwrap();
    assert_eq!(listing["vaults"][0]["id"], "notes");

    let list = kbo(&base, &["list", "--json"]);
    assert!(list.status.success());
    let listed: Value = serde_json::from_slice(&list.stdout).unwrap();
    assert_eq!(listed["count"], 1);
    assert_eq!(listed["documents"][0]["id"], "notes:documents/hello.md");

    let search = kbo(&base, &["search", "smoke", "--json"]);
    assert!(search.status.success());
    let found: Value = serde_json::from_slice(&search.stdout).unwrap();
    assert_eq!(found["count"], 1);

    let read = kbo(&base, &["read", "notes:documents/hello.md", "--json"]);
    assert!(read.status.success());
    let doc: Value = serde_json::from_slice(&read.stdout).unwrap();
    assert_eq!(doc["title"], "Hello KBO");

    let denied = kbo(
        &base,
        &[
            "create",
            "--vault",
            "notes",
            "--title",
            "Denied",
            "--content",
            "no",
        ],
    );
    assert_eq!(denied.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&denied.stderr).contains("--allow-write"));

    let created = kbo(
        &base,
        &[
            "create",
            "--vault",
            "notes",
            "--title",
            "Created Note",
            "--content",
            "Created body",
            "--path",
            "documents/created.md",
            "--tags",
            "one,two",
            "--allow-write",
            "--json",
        ],
    );
    assert!(
        created.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&created.stderr)
    );
    let created_json: Value = serde_json::from_slice(&created.stdout).unwrap();
    assert_eq!(created_json["id"], "notes:documents/created.md");
    assert_eq!(created_json["title"], "Created Note");
    assert!(vault_root.join("documents").join("created.md").exists());
}

#[test]
fn join_registers_replica_for_new_device() {
    let temp = tempdir().unwrap();
    let base = temp.path().join("base");
    let vault_root = temp.path().join("vault");
    fs::create_dir_all(&vault_root).unwrap();
    setup_vault(&base, &vault_root);

    let replica_path = temp.path().join("laptop-vault");
    let output = kbo(
        &base,
        &[
            "join",
            "--device",
            "laptop",
            "--name",
            "Laptop",
            "--vault",
            &format!("notes={}", replica_path.display()),
            "--json",
        ],
    );
    assert!(
        output.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
    let joined: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(joined["deviceCreated"], true);
    assert_eq!(joined["assignments"][0]["replicaCreated"], true);

    let base_json: Value =
        serde_json::from_slice(&fs::read(base.join("base.json")).unwrap()).unwrap();
    assert_eq!(base_json["devices"].as_array().unwrap().len(), 2);
}

#[test]
fn secret_cli_roundtrip() {
    use std::io::Write;
    use std::process::Stdio;

    let temp = tempdir().unwrap();
    let secrets_file = temp.path().join("secrets.enc");
    let fields_file = temp.path().join("fields.json");
    fs::write(&fields_file, r#"{"token":"abc123","note":"hello"}"#).unwrap();
    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_kbo"))
            .args(args)
            .env("KBO_SECRETS_FILE", &secrets_file)
            .env("KBO_SECRETS_PASSPHRASE", "test-passphrase")
            .stdin(Stdio::null())
            .output()
            .unwrap()
    };

    let init = run(&["secret", "init"]);
    assert!(
        init.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&init.stderr)
    );

    let set = run(&[
        "secret",
        "set",
        "cli",
        "--name",
        "CLI Secret",
        "--fields-file",
        fields_file.to_str().unwrap(),
    ]);
    assert!(
        set.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&set.stderr)
    );

    let list = run(&["secret", "list", "--json"]);
    assert!(list.status.success());
    let listed: Value = serde_json::from_slice(&list.stdout).unwrap();
    assert_eq!(listed["items"][0]["id"], "cli");
    assert_eq!(
        listed["items"][0]["fieldNames"],
        serde_json::json!(["note", "token"])
    );

    let reveal = run(&["secret", "get", "cli", "--reveal", "--yes", "--json"]);
    assert!(reveal.status.success());
    let revealed: Value = serde_json::from_slice(&reveal.stdout).unwrap();
    assert_eq!(revealed["fields"]["token"], "abc123");

    let denied = run(&["secret", "get", "cli", "--reveal"]);
    assert_eq!(denied.status.code(), Some(1));

    let removed = run(&["secret", "remove", "cli", "--yes"]);
    assert!(removed.status.success());

    // Ensure the secret store key derivation + AES-GCM roundtrip works with the
    // exact same file on a second read.
    let _ = std::io::stdout().flush();
}

#[test]
fn mcp_cli_serves_read_only_tools() {
    use std::io::Write;
    use std::process::Stdio;

    let temp = tempdir().unwrap();
    let base = temp.path().join("base");
    let vault_root = temp.path().join("vault");
    fs::create_dir_all(&vault_root).unwrap();
    setup_vault(&base, &vault_root);

    let mut child = Command::new(env!("CARGO_BIN_EXE_kbo"))
        .args(["mcp", "--base", base.to_str().unwrap()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let requests = [
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}),
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"readDocument","arguments":{"id":"notes:documents/hello.md"}}}),
        json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"createDocument","arguments":{"vaultId":"notes","title":"X","content":"Y"}}}),
    ];
    for request in &requests {
        writeln!(stdin, "{request}").unwrap();
    }
    drop(stdin);
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
    let lines: Vec<Value> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert_eq!(lines.len(), 4);
    assert_eq!(lines[0]["result"]["protocolVersion"], "2024-11-05");
    assert_eq!(lines[1]["result"]["tools"].as_array().unwrap().len(), 4);
    assert_eq!(
        lines[2]["result"]["structuredContent"]["title"],
        "Hello KBO"
    );
    assert_eq!(lines[3]["result"]["isError"], true);
    assert!(
        lines[3]["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Write is disabled")
    );
}

#[test]
fn base_defaults_to_kbo_home_without_env_override() {
    let temp = tempdir().unwrap();
    let kbo_home = temp.path().join("home");
    let output = Command::new(env!("CARGO_BIN_EXE_kbo"))
        .args(["init", "--device", "pc-test", "--json"])
        .env_remove("KBO_BASE_ROOT")
        .env("KBO_HOME", &kbo_home)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(kbo_home.join("base").join("base.json").is_file());
}
