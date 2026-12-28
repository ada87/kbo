use std::fs;

use base::schema::{Platform, ReplicaRole};
use base::{AddDeviceInput, AddVaultInput, BaseService, FileBaseStore};
use tempfile::tempdir;
use vault::{
    BaseCreateDocumentInput, BaseDocumentStore, CoreVaultManifest, CreateDocumentInput,
    FsDocumentStore, detect_directory, initialize_core_vault, inspect_core_vault,
};

fn write_doc(root: &std::path::Path, relative: &str, text: &str) {
    let path = root.join(relative);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, text).unwrap();
}

fn setup_base(root: &std::path::Path, vault_path: &std::path::Path) {
    let store = FileBaseStore::new(root.join("base"));
    let service = BaseService::new(
        store,
        Some(AddDeviceInput {
            id: "pc-a".to_string(),
            name: "PC A".to_string(),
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
            description: Some("Smoke vault".to_string()),
            path: vault_path.display().to_string(),
            device_id: "pc-a".to_string(),
            template: None,
            sync: None,
            snapshot: None,
        })
        .unwrap();
}

#[test]
fn lists_searches_reads_and_creates_documents() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("vault");
    fs::create_dir_all(&vault_root).unwrap();
    write_doc(
        &vault_root,
        "documents/hello.md",
        "---\ntitle: \"Hello KBO\"\ncreatedAt: 1000\ntags: [\"smoke\",\"docs\"]\n---\n# Ignored heading\n\nHello world from KBO.",
    );
    write_doc(
        &vault_root,
        "documents/other.md",
        "# Other Note\n\nAnother document mentions hello once.\n",
    );
    write_doc(&vault_root, "node_modules/skip.md", "# Skipped");
    write_doc(&vault_root, ".kbo/hidden.md", "# Hidden");

    let store = FsDocumentStore::new(&vault_root);
    let recent = store.list_recent(10).unwrap();
    assert_eq!(recent.len(), 2);
    assert!(recent.iter().all(|doc| doc.path != "node_modules/skip.md"));

    let hello = store.read("documents/hello.md").unwrap();
    assert_eq!(hello.id, "documents/hello.md");
    assert_eq!(hello.title, "Hello KBO");
    assert_eq!(hello.created_at, 1000);
    assert_eq!(hello.tags, vec!["smoke", "docs"]);
    assert!(hello.content.starts_with("# Ignored heading"));

    let results = store.search("hello", 10).unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].title, "Hello KBO");
    assert!(results[0].excerpt.to_lowercase().contains("hello"));

    assert!(store.search("   ", 10).is_err());
    let unsafe_error = store.read("../escape.md").unwrap_err();
    assert_eq!(unsafe_error.code, "UNSAFE_PATH");

    let created = store
        .create(CreateDocumentInput {
            title: "Fresh Note".to_string(),
            content: "# Fresh Note\n\nBody text".to_string(),
            format: None,
            tags: Some(vec!["new".to_string()]),
            path: Some("documents/fresh.md".to_string()),
            client_request_id: Some("req-1".to_string()),
        })
        .unwrap();
    assert_eq!(created.title, "Fresh Note");
    assert_eq!(created.tags, vec!["new"]);
    let raw = fs::read_to_string(vault_root.join("documents/fresh.md")).unwrap();
    assert!(raw.starts_with("---\ntitle: \"Fresh Note\"\ncreatedAt: "));
    assert!(raw.contains("tags: [\"new\"]"));

    let existing = store
        .create(CreateDocumentInput {
            title: "Fresh Note".to_string(),
            content: "duplicate".to_string(),
            format: None,
            tags: None,
            path: Some("documents/fresh.md".to_string()),
            client_request_id: None,
        })
        .unwrap_err();
    assert_eq!(existing.code, "DOCUMENT_EXISTS");

    let idempotent = store
        .create(CreateDocumentInput {
            title: "Fresh Note".to_string(),
            content: "duplicate".to_string(),
            format: None,
            tags: None,
            path: Some("documents/other-path.md".to_string()),
            client_request_id: Some("req-1".to_string()),
        })
        .unwrap();
    assert_eq!(idempotent.path, "documents/fresh.md");
}

#[test]
fn base_document_store_wraps_vault_documents() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("vault");
    fs::create_dir_all(&vault_root).unwrap();
    write_doc(
        &vault_root,
        "documents/hello.md",
        "# Hello KBO\n\nHello world.",
    );
    setup_base(temp.path(), &vault_root);

    let store = BaseDocumentStore::new(temp.path().join("base"), None);
    let listing = store.list_vaults().unwrap();
    assert_eq!(listing.base.device_id, "pc-a");
    assert_eq!(listing.vaults.len(), 1);
    assert_eq!(listing.vaults[0].role, ReplicaRole::Primary);
    assert!(listing.vaults[0].available);

    let recent = store.list_recent(10, Some("notes")).unwrap();
    assert_eq!(recent.len(), 1);
    assert_eq!(recent[0].id, "notes:documents/hello.md");
    assert_eq!(recent[0].vault_id, "notes");

    let content = store.read("documents/hello.md", Some("notes")).unwrap();
    assert_eq!(content.id, "notes:documents/hello.md");
    assert_eq!(content.title, "Hello KBO");
    let content2 = store.read("notes:documents/hello.md", None).unwrap();
    assert_eq!(content2.title, "Hello KBO");

    let created = store
        .create(BaseCreateDocumentInput {
            vault_id: Some("notes".to_string()),
            document: CreateDocumentInput {
                title: "Second".to_string(),
                content: "Second body".to_string(),
                format: None,
                tags: None,
                path: None,
                client_request_id: None,
            },
        })
        .unwrap();
    assert!(created.id.starts_with("notes:documents/second-"));
}

#[test]
fn core_vault_inspect_and_initialize() {
    let temp = tempdir().unwrap();
    let missing = temp.path().join("missing");
    let missing_info = inspect_core_vault(&missing);
    assert!(!missing_info.exists);
    assert!(!missing_info.is_core_vault);

    let root = temp.path().join("core");
    fs::create_dir_all(&root).unwrap();
    let empty_info = inspect_core_vault(&root);
    assert!(empty_info.exists);
    assert!(empty_info.is_directory);
    assert!(empty_info.empty);
    assert!(!empty_info.is_core_vault);

    let manifest = CoreVaultManifest::new("main", "核心库", "知识库入口");
    initialize_core_vault(&root, &manifest).unwrap();
    assert!(root.join("documents").is_dir());
    let content: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(root.join("corevault.json")).unwrap()).unwrap();
    assert_eq!(content["tag"], "corevault");
    assert_eq!(content["id"], "main");

    let info = inspect_core_vault(&root);
    assert!(!info.empty);
    assert!(info.is_core_vault);
    assert_eq!(info.manifest.unwrap().id, "main");

    let other = temp.path().join("other");
    fs::create_dir_all(&other).unwrap();
    write_doc(&other, "note.md", "# Existing");
    let other_info = inspect_core_vault(&other);
    assert!(!other_info.empty);
    assert!(!other_info.is_core_vault);

    let invalid = temp.path().join("invalid");
    fs::create_dir_all(&invalid).unwrap();
    fs::write(
        invalid.join("corevault.json"),
        "{\"version\":1,\"tag\":\"not-corevault\",\"id\":\"x\",\"name\":\"X\"}",
    )
    .unwrap();
    let invalid_info = inspect_core_vault(&invalid);
    assert!(!invalid_info.is_core_vault);
}

#[test]
fn detects_directories_and_git_metadata() {
    let temp = tempdir().unwrap();
    let missing = detect_directory(&temp.path().join("missing").display().to_string());
    assert!(!missing.exists);

    let vault_root = temp.path().join("vault");
    fs::create_dir_all(vault_root.join(".git")).unwrap();
    fs::write(
        vault_root.join(".git").join("config"),
        "[remote \"origin\"]\n\turl = https://example.invalid/notes.git\n[branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n",
    )
    .unwrap();
    write_doc(&vault_root, "a.md", "# A");
    write_doc(&vault_root, "b.txt", "b");

    let info = detect_directory(&vault_root.display().to_string());
    assert!(info.exists);
    assert!(info.is_directory);
    assert!(info.is_git_repo);
    assert_eq!(
        info.git_remote.as_deref(),
        Some("https://example.invalid/notes.git")
    );
    assert_eq!(info.git_branch.as_deref(), Some("main"));
    assert_eq!(info.file_count, 2);
    assert_eq!(info.markdown_count, 1);
    assert!(!info.empty);
}
