use std::fs;
use std::path::PathBuf;
use std::process::Command;

use base::schema::Platform;
use base::snapshot::{
    RunVaultSnapshotInput, SnapshotArtifact, list_snapshot_files, list_snapshots,
    plan_snapshot_retention, restore_vault_snapshot, run_vault_snapshot,
};
use base::{
    AddDeviceInput, AddVaultInput, BaseService, FileBaseStore, SnapshotPolicy, SnapshotTarget,
    SyncVaultInput,
};
use serde_json::json;
use tempfile::tempdir;

fn snapshot_crypto_path() -> Option<PathBuf> {
    if let Ok(value) = std::env::var("KBO_SNAPSHOT_CRYPTO") {
        if !value.trim().is_empty() {
            return Some(PathBuf::from(value));
        }
    }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = manifest.parent()?.parent()?;
    let candidates = [
        root.join("target/release/snapshot-crypto.exe"),
        root.join("target/release/snapshot-crypto"),
    ];
    candidates.into_iter().find(|path| path.exists())
}

fn device() -> AddDeviceInput {
    AddDeviceInput {
        id: "pc-a".to_string(),
        name: "PC A".to_string(),
        platform: Platform::Windows,
        app_version: None,
        capabilities: None,
    }
}

fn git(args: &[&str], cwd: &std::path::Path) -> String {
    let output = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "git {:?} failed: {}",
        args,
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).to_string()
}

fn init_bare_remote(remote: &std::path::Path) {
    fs::create_dir_all(remote).unwrap();
    git(&["init", "--bare"], remote);
    git(&["symbolic-ref", "HEAD", "refs/heads/main"], remote);
}

fn setup_remote_vault(root: &std::path::Path) -> (PathBuf, PathBuf) {
    let remote = root.join("remote.git");
    init_bare_remote(&remote);

    let vault = root.join("vault");
    fs::create_dir_all(&vault).unwrap();
    git(&["init", "-b", "main"], &vault);
    git(&["config", "user.name", "Test"], &vault);
    git(&["config", "user.email", "test@example.invalid"], &vault);
    fs::write(vault.join("hello.md"), "# Hello\n\nInitial content.\n").unwrap();
    git(&["add", "-A"], &vault);
    git(&["commit", "-m", "initial"], &vault);
    git(
        &["remote", "add", "origin", remote.to_str().unwrap()],
        &vault,
    );
    git(&["push", "-u", "origin", "main"], &vault);
    (remote, vault)
}

#[test]
fn snapshot_create_list_restore_and_retention() {
    let temp = tempdir().unwrap();
    let vault_dir = temp.path().join("notes");
    fs::create_dir_all(vault_dir.join("documents")).unwrap();
    fs::write(
        vault_dir.join("documents/hello.md"),
        "# Hello\n\nSnapshot body.\n",
    )
    .unwrap();
    fs::write(vault_dir.join("documents/other.txt"), "Second file.\n").unwrap();
    fs::create_dir_all(vault_dir.join(".git")).unwrap();
    fs::write(vault_dir.join(".git/config"), "ignored").unwrap();

    let files = list_snapshot_files(&vault_dir).unwrap();
    assert!(files.iter().any(|file| file.path == "documents/hello.md"));

    let plan = plan_snapshot_retention(
        &[
            SnapshotArtifact {
                name: "a".to_string(),
                path: "a".to_string(),
                checksum: "c".to_string(),
                size: 1,
                created_at: 1_700_000_000_000,
            },
            SnapshotArtifact {
                name: "b".to_string(),
                path: "b".to_string(),
                checksum: "c".to_string(),
                size: 1,
                created_at: 1_700_100_000_000,
            },
        ],
        &Default::default(),
    );
    assert_eq!(plan.keep.len(), 2);

    let Some(crypto) = snapshot_crypto_path() else {
        eprintln!("skipping snapshot roundtrip: snapshot-crypto binary not built");
        return;
    };
    // Rust 2024 marks process-wide environment mutation as unsafe; this test only
    // sets it for the snapshot helper executable path.
    unsafe {
        std::env::set_var("KBO_SNAPSHOT_CRYPTO", &crypto);
    }

    let target_dir = temp.path().join("backups");
    let policy = SnapshotPolicy {
        enabled: true,
        before_sync: false,
        encryption: "age-passphrase".to_string(),
        retention: Default::default(),
        target: Some(SnapshotTarget::Local {
            path: target_dir.display().to_string(),
        }),
    };
    let outcome = run_vault_snapshot(&RunVaultSnapshotInput {
        vault_id: "notes".to_string(),
        device_id: "pc-a".to_string(),
        replica_path: vault_dir.display().to_string(),
        policy: policy.clone(),
        passphrase: "snapshot-pass".to_string(),
        trigger: None,
    });
    assert!(outcome.ok, "outcome error: {:?}", outcome.error);
    let artifact = outcome.artifact.clone().unwrap();
    assert!(artifact.name.ends_with(".tar.zst.age"));
    let artifacts = list_snapshots(&policy.target.clone().unwrap()).unwrap();
    assert_eq!(artifacts.len(), 1);

    // Modify and restore from the snapshot.
    fs::write(vault_dir.join("documents/hello.md"), "changed\n").unwrap();
    fs::write(vault_dir.join("extra.md"), "# Extra\n").unwrap();
    let report = restore_vault_snapshot(
        "notes",
        &vault_dir.display().to_string(),
        &policy,
        &artifact.name,
        "snapshot-pass",
    )
    .unwrap();
    assert_eq!(report.files, 2);
    assert!(vault_dir.join("documents/hello.md").exists());
    assert!(!vault_dir.join("extra.md").exists());
    assert!(PathBuf::from(report.backup_path.unwrap()).exists());
}

#[test]
fn git_sync_plan_apply_and_conflict() {
    let temp = tempdir().unwrap();
    let (remote, vault_path) = setup_remote_vault(temp.path());
    let store = FileBaseStore::new(temp.path().join("base"));
    let service = BaseService::new(store, Some(device()));
    service.ensure_initialized().unwrap();
    service
        .add_vault(AddVaultInput {
            id: "notes".to_string(),
            name: "Notes".to_string(),
            description: None,
            path: vault_path.display().to_string(),
            device_id: "pc-a".to_string(),
            template: None,
            sync: Some(json!({
                "remote": {
                    "provider": "git",
                    "url": remote.display().to_string(),
                    "branch": "main"
                },
                "direction": "bidirectional",
                "trigger": "manual",
                "autoCommit": true,
                "autoPush": true
            })),
            snapshot: None,
        })
        .unwrap();

    // Commit a local change and sync.
    git(&["config", "user.name", "Test"], &vault_path);
    git(
        &["config", "user.email", "test@example.invalid"],
        &vault_path,
    );
    fs::write(vault_path.join("hello.md"), "# Hello\n\nUpdated locally.\n").unwrap();
    let plan = service
        .sync_vault(SyncVaultInput {
            vault_id: "notes".to_string(),
            device_id: None,
            dry_run: true,
            passphrase: None,
        })
        .unwrap();
    assert!(plan.outcome.ok, "{:?}", plan.outcome.error);
    assert_eq!(plan.outcome.plan.as_ref().unwrap().upload_count, 1);

    // Dry run must not push: remote main still at initial commit message.
    let remote_log = git(
        &[
            "--git-dir",
            remote.to_str().unwrap(),
            "log",
            "main",
            "-1",
            "--format=%s",
        ],
        temp.path(),
    );
    assert_eq!(remote_log.trim(), "initial");

    let applied = service
        .sync_vault(SyncVaultInput {
            vault_id: "notes".to_string(),
            device_id: None,
            dry_run: false,
            passphrase: None,
        })
        .unwrap();
    assert!(applied.outcome.ok, "{:?}", applied.outcome.error);
    let remote_log = git(
        &[
            "--git-dir",
            remote.to_str().unwrap(),
            "log",
            "main",
            "-1",
            "--format=%s",
        ],
        temp.path(),
    );
    assert!(remote_log.contains("KBO: sync"), "{remote_log}");
    let updated = service.snapshot().unwrap();
    assert_eq!(
        updated.base.vaults[0].replicas[0].status,
        base::ReplicaStatus::Ready
    );

    // Create a diverging remote commit and local commit: sync must report CONFLICT.
    let other_clone = temp.path().join("other");
    git(
        &[
            "clone",
            "--branch",
            "main",
            remote.to_str().unwrap(),
            other_clone.to_str().unwrap(),
        ],
        temp.path(),
    );
    git(&["config", "user.name", "Other"], &other_clone);
    git(
        &["config", "user.email", "other@example.invalid"],
        &other_clone,
    );
    fs::write(other_clone.join("remote.md"), "remote change\n").unwrap();
    git(&["add", "-A"], &other_clone);
    git(&["commit", "-m", "remote commit"], &other_clone);
    git(&["push", "origin", "main"], &other_clone);

    fs::write(vault_path.join("local.md"), "local change\n").unwrap();
    git(&["add", "-A"], &vault_path);
    git(&["commit", "-m", "local commit"], &vault_path);
    let conflict = service
        .sync_vault(SyncVaultInput {
            vault_id: "notes".to_string(),
            device_id: None,
            dry_run: false,
            passphrase: None,
        })
        .unwrap();
    assert!(!conflict.outcome.ok);
    assert_eq!(conflict.outcome.error.unwrap().code, "CONFLICT");
}

#[test]
fn base_link_creates_git_repo_and_pushes() {
    let temp = tempdir().unwrap();
    let base = temp.path().join("base");
    let store = FileBaseStore::new(&base);
    let service = BaseService::new(store, Some(device()));
    service.ensure_initialized().unwrap();
    service
        .add_vault(AddVaultInput {
            id: "notes".to_string(),
            name: "Notes".to_string(),
            description: None,
            path: temp.path().join("vault").display().to_string(),
            device_id: "pc-a".to_string(),
            template: None,
            sync: None,
            snapshot: None,
        })
        .unwrap();

    let remote = temp.path().join("base-remote.git");
    init_bare_remote(&remote);

    let result = base::link_base(
        &base,
        remote.to_str().unwrap(),
        "main",
        base::BaseLinkMode::Create,
    )
    .unwrap();
    assert!(result.is_git_repo);
    assert!(result.pushed, "{:?}", result.error);

    let log = git(
        &[
            "--git-dir",
            remote.to_str().unwrap(),
            "log",
            "-1",
            "--format=%s",
        ],
        temp.path(),
    );
    assert!(log.contains("initialize KBO base"), "{log}");
}
