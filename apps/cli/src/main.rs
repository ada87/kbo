use std::collections::BTreeMap;
use std::fs;
use std::io::{BufReader, Read};
use std::process::Command;

use base::paths::default_base_root;
use base::schema::{Platform, ReplicaRole};
use base::util::{now_millis, random_hex, write_atomic};
use base::{
    AddDeviceInput, BaseError, BaseService, CreateSnapshotInput, FileBaseStore, JoinDeviceInput,
    ListSnapshotsInput, RestoreSnapshotInput, SyncVaultInput, VaultAssignment,
};
use chrono::{SecondsFormat, Utc};
use clap::{Args, CommandFactory, Parser, Subcommand};
use serde_json::{Value, json};
use service::http::{WebServerOptions, resolve_web_dist, start_web_server};
use service::mcp::{KboMcpServer, run_mcp_server};
use service::secrets::{SecretItem, SecretStore};
use vault::{
    BaseCreateDocumentInput, BaseDocumentStore, CreateDocumentInput, DocumentStoreError, VaultError,
};

const HELP_NOTE: &str = "Notes:
  - --base points at the directory that contains base.json; defaults to KBO_BASE_ROOT or <KBO_HOME>/base.
  - Document ids look like \"<vaultId>:<relative path>\".
  - create requires --allow-write.
  - web serves a local UI and read-only document API; it prints a one-time URL with a token.
  - sync and snapshot are Base management actions; they are not exposed over MCP.
  - snapshot reads the passphrase from --passphrase-env (default KBO_SNAPSHOT_PASSPHRASE).
  - secret uses KBO_SECRETS_PASSPHRASE; values are never taken from argv.
  - mcp is read-only unless --allow-write is passed and never exposes Base management.";

#[derive(Parser)]
#[command(
    name = "kbo",
    version,
    about = "KBO — Knowledge Base Organizer",
    disable_help_subcommand = true,
    after_help = HELP_NOTE
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Subcommand)]
enum Commands {
    /// Serve a local web UI and read-only document API
    Web(WebArgs),
    /// Create base.json and this device
    Init(InitArgs),
    /// Register or update a device and its vault replicas
    Join(JoinArgs),
    /// List vaults available to this device
    Vaults(StoreArgs),
    /// List recent documents
    List(ListArgs),
    /// Search document titles and contents
    Search(SearchArgs),
    /// Read a document
    Read(ReadArgs),
    /// Create a Markdown document (requires --allow-write)
    Create(CreateArgs),
    /// Sync one or all vaults
    Sync(SyncArgs),
    /// Create, list or restore encrypted snapshots
    Snapshot(SnapshotArgs),
    /// Run the stdio MCP server
    Mcp(McpArgs),
    /// Manage encrypted secrets (use without --help)
    #[command(disable_help_flag = true)]
    Secret(SecretArgs),
}

#[derive(Args)]
struct WebArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    port: Option<String>,
    #[arg(long)]
    no_open: bool,
    #[arg(long)]
    no_sync: bool,
    #[arg(long, hide = true)]
    dev_token_file: Option<String>,
}

#[derive(Args)]
struct StoreArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct InitArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    name: Option<String>,
    #[arg(long)]
    platform: Option<String>,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct JoinArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    name: Option<String>,
    #[arg(long)]
    platform: Option<String>,
    #[arg(long)]
    vault: Option<String>,
    #[arg(long)]
    clone: bool,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct ListArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    vault: Option<String>,
    #[arg(long)]
    limit: Option<String>,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct SearchArgs {
    query: Option<String>,
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    vault: Option<String>,
    #[arg(long)]
    limit: Option<String>,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct ReadArgs {
    id: Option<String>,
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    vault: Option<String>,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct CreateArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    vault: Option<String>,
    #[arg(long)]
    title: Option<String>,
    #[arg(long)]
    content: Option<String>,
    #[arg(long)]
    content_file: Option<String>,
    #[arg(long)]
    path: Option<String>,
    #[arg(long)]
    tags: Option<String>,
    #[arg(long)]
    client_request_id: Option<String>,
    #[arg(long)]
    allow_write: bool,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct SyncArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    vault: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    plan: bool,
    #[arg(long)]
    passphrase_env: Option<String>,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct SnapshotArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    vault: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    list: bool,
    #[arg(long)]
    restore: Option<String>,
    #[arg(long)]
    passphrase_env: Option<String>,
    #[arg(long)]
    json: bool,
}

#[derive(Args)]
struct McpArgs {
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    device: Option<String>,
    #[arg(long)]
    allow_write: bool,
}

#[derive(Args)]
struct SecretArgs {
    #[arg(trailing_var_arg = true, allow_hyphen_values = true, num_args = 0..)]
    args: Vec<String>,
}

fn require_base(flag: &Option<String>) -> Result<String, String> {
    if let Some(base) = flag
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Ok(base.to_string());
    }
    if let Ok(base) = std::env::var("KBO_BASE_ROOT") {
        let base = base.trim();
        if !base.is_empty() {
            return Ok(base.to_string());
        }
    }
    Ok(default_base_root().to_string_lossy().into_owned())
}

fn platform_flag(flag: &Option<String>) -> Platform {
    flag.as_deref()
        .and_then(Platform::parse)
        .unwrap_or_else(Platform::current)
}

fn number_flag(flag: &Option<String>, fallback: usize) -> usize {
    flag.as_deref()
        .and_then(|value| value.parse::<usize>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(fallback)
}

fn print_json(value: &Value) -> Result<(), String> {
    println!(
        "{}",
        serde_json::to_string_pretty(value).map_err(|error| error.to_string())?
    );
    Ok(())
}

fn document_error(error: DocumentStoreError) -> String {
    format!("{}: {}", error.code, error.message)
}

fn vault_error(error: VaultError) -> String {
    match error {
        VaultError::Document(error) => document_error(error),
        VaultError::Base(error) => base_error(error),
    }
}

fn base_error(error: BaseError) -> String {
    error.message
}

fn role_label(role: ReplicaRole) -> &'static str {
    match role {
        ReplicaRole::Primary => "primary",
        ReplicaRole::Replica => "replica",
        ReplicaRole::Readonly => "readonly",
        ReplicaRole::Archive => "archive",
    }
}

fn print_summary(document: &vault::BaseDocumentSummary) {
    let tags = if document.tags.is_empty() {
        String::new()
    } else {
        format!(" [{}]", document.tags.join(", "))
    };
    println!("{}{}", document.id, tags);
    println!("  {}", document.title);
    println!("  {}", document.excerpt);
}

fn read_stdin() -> Result<String, String> {
    let mut text = String::new();
    std::io::stdin()
        .read_to_string(&mut text)
        .map_err(|error| error.to_string())?;
    Ok(text)
}

fn read_content_flag(args: &CreateArgs) -> Result<String, String> {
    if let Some(file) = args.content_file.as_deref() {
        if file == "-" {
            return read_stdin();
        }
        return fs::read_to_string(file).map_err(|error| error.to_string());
    }
    Ok(args.content.clone().unwrap_or_default())
}

fn open_browser(url: &str) {
    #[cfg(target_os = "windows")]
    let _ = Command::new("cmd").args(["/C", "start", "", url]).spawn();
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = Command::new("xdg-open").arg(url).spawn();
}

fn run_web(args: WebArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let static_dir = resolve_web_dist().ok_or_else(|| {
        "Web UI not built (dist/reader.html missing); run \"pnpm web:build\" first".to_string()
    })?;
    let port = args
        .port
        .as_deref()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(0);
    let token = random_hex(24);
    let token_file = args
        .dev_token_file
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(std::path::PathBuf::from);
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())?;
    if let Some(path) = &token_file {
        write_dev_token(path, &token)?;
    }
    let outcome = runtime.block_on(async move {
        let server = start_web_server(WebServerOptions {
            base_root: std::path::PathBuf::from(&base),
            host: "127.0.0.1".to_string(),
            port,
            static_dir: Some(static_dir),
            token: Some(token.clone()),
            use_os_credentials: false,
            start_scheduler: !args.no_sync,
        })
        .await
        .map_err(base_error)?;
        let url = format!("http://127.0.0.1:{}/?token={token}", server.port);
        println!("KBO web: {url}");
        println!("Base: {base}");
        if !args.no_open {
            open_browser(&url);
        }
        server.wait().await;
        Ok::<i32, String>(0)
    });
    if let Some(path) = &token_file {
        let _ = fs::remove_file(path);
    }
    outcome
}

fn write_dev_token(path: &std::path::Path, token: &str) -> Result<(), String> {
    write_atomic(path, token).map_err(|error| format!("Failed to write dev token file: {error}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn run_init(args: InitArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let store = FileBaseStore::new(&base);
    if !store.is_empty() {
        return Err(format!("Base already exists at {}", store.path().display()));
    }
    let device_id = args.device.unwrap_or_else(|| "pc-local".to_string());
    let service = BaseService::new(
        store,
        Some(AddDeviceInput {
            id: device_id.clone(),
            name: args.name.unwrap_or_else(|| device_id.clone()),
            platform: platform_flag(&args.platform),
            app_version: None,
            capabilities: None,
        }),
    );
    service.ensure_initialized().map_err(base_error)?;
    let snapshot = service.snapshot().map_err(base_error)?;
    if args.json {
        print_json(&serde_json::to_value(&snapshot).map_err(|e| e.to_string())?)?;
    } else {
        println!("created {}", snapshot.status.path);
        println!("device: {device_id}");
    }
    Ok(0)
}

fn run_join(args: JoinArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let Some(device_id) = args.device else {
        return Err("join requires --device <id>".to_string());
    };
    let mut assignments = Vec::new();
    if let Some(flag) = args.vault {
        let Some((vault_id, path)) = flag.split_once('=') else {
            return Err("--vault must be <vaultId>=<path>".to_string());
        };
        let vault_id = vault_id.trim();
        let path = path.trim();
        if vault_id.is_empty() || path.is_empty() {
            return Err("--vault must be <vaultId>=<path>".to_string());
        }
        assignments.push(VaultAssignment {
            vault_id: vault_id.to_string(),
            path: path.to_string(),
            clone: args.clone,
        });
    }
    let service = BaseService::new(FileBaseStore::new(&base), None);
    let result = service
        .join_device(JoinDeviceInput {
            device: AddDeviceInput {
                id: device_id.clone(),
                name: args.name.unwrap_or_else(|| device_id.clone()),
                platform: platform_flag(&args.platform),
                app_version: None,
                capabilities: None,
            },
            assignments,
        })
        .map_err(base_error)?;

    if args.json {
        print_json(&serde_json::to_value(&result).map_err(|e| e.to_string())?)?;
    } else {
        println!(
            "device: {}{}",
            device_id,
            if result.device_created {
                " (created)"
            } else {
                " (updated)"
            }
        );
        for assignment in &result.assignments {
            let mut line = format!("{}: {}", assignment.vault_id, assignment.path);
            if assignment.replica_created {
                line.push_str(" (replica created)");
            }
            if assignment.cloned {
                line.push_str(" (cloned)");
            }
            println!("{line}");
            if let Some(error) = &assignment.error {
                println!("  {error}");
            }
        }
        if result.assignments.is_empty() {
            let vaults = result
                .snapshot
                .base
                .vaults
                .iter()
                .map(|vault| vault.id.clone())
                .collect::<Vec<_>>()
                .join(", ");
            println!(
                "no vault assigned; available: {}",
                if vaults.is_empty() {
                    "none".to_string()
                } else {
                    vaults
                }
            );
        }
    }

    Ok(
        if result.assignments.iter().all(|item| item.error.is_none()) {
            0
        } else {
            1
        },
    )
}

fn run_vaults(args: StoreArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let store = BaseDocumentStore::new(base, args.device);
    let listing = store.list_vaults().map_err(vault_error)?;
    if args.json {
        print_json(&serde_json::to_value(&listing).map_err(|e| e.to_string())?)?;
    } else {
        println!("base: {}", listing.base.path);
        println!("device: {}", listing.base.device_id);
        for vault in &listing.vaults {
            let state = if vault.available {
                ""
            } else {
                " (unavailable)"
            };
            println!();
            println!("{}{}", vault.id, state);
            println!("  {}", vault.name);
            println!(
                "  {}",
                if vault.description.is_empty() {
                    "(no description)"
                } else {
                    &vault.description
                }
            );
            println!("  {} · {}", vault.path, role_label(vault.role));
        }
    }
    Ok(0)
}

fn run_list(args: ListArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let store = BaseDocumentStore::new(base, args.device);
    let limit = number_flag(&args.limit, 20);
    let documents = store
        .list_recent(limit, args.vault.as_deref())
        .map_err(vault_error)?;
    if args.json {
        print_json(&json!({ "count": documents.len(), "documents": documents }))?;
    } else {
        for document in &documents {
            print_summary(document);
        }
    }
    Ok(0)
}

fn run_search(args: SearchArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let Some(query) = args.query else {
        return Err("Missing search query".to_string());
    };
    let store = BaseDocumentStore::new(base, args.device);
    let limit = number_flag(&args.limit, 20);
    let documents = store
        .search(&query, limit, args.vault.as_deref())
        .map_err(vault_error)?;
    if args.json {
        print_json(&json!({ "query": query, "count": documents.len(), "documents": documents }))?;
    } else {
        for document in &documents {
            print_summary(document);
        }
    }
    Ok(0)
}

fn run_read(args: ReadArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let Some(id) = args.id else {
        return Err("Missing document id".to_string());
    };
    let store = BaseDocumentStore::new(base, args.device);
    let document = store
        .read(&id, args.vault.as_deref())
        .map_err(vault_error)?;
    if args.json {
        print_json(&serde_json::to_value(&document).map_err(|e| e.to_string())?)?;
    } else {
        print!(
            "{}\n{}\n\n{}\n",
            document.id, document.title, document.content
        );
    }
    Ok(0)
}

fn run_create(args: CreateArgs) -> Result<i32, String> {
    if !args.allow_write {
        return Err("create requires --allow-write".to_string());
    }
    let base = require_base(&args.base)?;
    let content = read_content_flag(&args)?;
    let tags = args.tags.map(|value| {
        value
            .split(',')
            .map(|tag| tag.trim().to_string())
            .filter(|tag| !tag.is_empty())
            .collect()
    });
    let store = BaseDocumentStore::new(base, args.device);
    let input = BaseCreateDocumentInput {
        vault_id: args.vault,
        document: CreateDocumentInput {
            title: args.title.unwrap_or_default(),
            content,
            format: None,
            tags,
            path: args.path,
            client_request_id: args.client_request_id,
        },
    };
    let document = store.create(input).map_err(vault_error)?;
    if args.json {
        print_json(&serde_json::to_value(&document).map_err(|e| e.to_string())?)?;
    } else {
        println!("created {}", document.id);
    }
    Ok(0)
}

fn run_sync(args: SyncArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let service = BaseService::new(FileBaseStore::new(&base), None);
    let passphrase_env = args
        .passphrase_env
        .unwrap_or_else(|| "KBO_SNAPSHOT_PASSPHRASE".to_string());
    let passphrase = std::env::var(&passphrase_env)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let snapshot = service.snapshot().map_err(base_error)?;
    let targets: Vec<String> = if let Some(vault_id) = args.vault.clone() {
        vec![vault_id]
    } else {
        snapshot
            .base
            .vaults
            .iter()
            .filter(|vault| {
                vault.enabled
                    && vault
                        .sync
                        .as_ref()
                        .map(|sync| sync.enabled)
                        .unwrap_or(false)
            })
            .map(|vault| vault.id.clone())
            .collect()
    };
    if targets.is_empty() {
        return Err("No vault has an enabled sync policy".to_string());
    }
    let mut outcomes = Vec::new();
    for id in targets {
        let result = service
            .sync_vault(SyncVaultInput {
                vault_id: id,
                device_id: args.device.clone(),
                dry_run: args.plan,
                passphrase: passphrase.clone(),
            })
            .map_err(base_error)?;
        outcomes.push(result.outcome);
    }
    if args.json {
        print_json(&json!({ "dryRun": args.plan, "outcomes": outcomes }))?;
    } else {
        for outcome in &outcomes {
            println!(
                "{}: {} · {}{}",
                outcome.vault_id,
                if outcome.ok { "ok" } else { "failed" },
                outcome.provider,
                if outcome.dry_run { " (plan)" } else { "" }
            );
            if let Some(plan) = &outcome.plan {
                println!(
                    "  upload {} · download {} · conflict {}",
                    plan.upload_count, plan.download_count, plan.conflict_count
                );
            }
            if let Some(error) = &outcome.error {
                println!("  {}: {}", error.code, error.message);
            }
        }
    }
    Ok(if outcomes.iter().all(|outcome| outcome.ok) {
        0
    } else {
        1
    })
}

fn artifact_time(created_at: i64) -> String {
    chrono::DateTime::<Utc>::from_timestamp_millis(created_at)
        .map(|date| date.to_rfc3339_opts(SecondsFormat::Millis, true))
        .unwrap_or_else(|| created_at.to_string())
}

fn run_snapshot(args: SnapshotArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let service = BaseService::new(FileBaseStore::new(&base), None);
    let passphrase_env = args
        .passphrase_env
        .clone()
        .unwrap_or_else(|| "KBO_SNAPSHOT_PASSPHRASE".to_string());
    let passphrase = std::env::var(&passphrase_env)
        .ok()
        .map(|value| value.trim().to_string())
        .unwrap_or_default();

    if args.list {
        let snapshot = service.snapshot().map_err(base_error)?;
        let targets: Vec<String> = if let Some(vault_id) = args.vault.clone() {
            vec![vault_id]
        } else {
            snapshot
                .base
                .vaults
                .iter()
                .map(|vault| vault.id.clone())
                .collect()
        };
        let mut lists = Vec::new();
        for id in targets {
            lists.push(
                service
                    .list_snapshots(ListSnapshotsInput {
                        vault_id: id,
                        device_id: args.device.clone(),
                    })
                    .map_err(base_error)?,
            );
        }
        if args.json {
            print_json(&json!({ "lists": lists }))?;
        } else {
            for list in &lists {
                println!("{} ({})", list.vault_id, list.target.kind());
                if list.artifacts.is_empty() {
                    println!("  (none)");
                }
                for artifact in &list.artifacts {
                    println!(
                        "  {} · {} bytes · {}",
                        artifact.name,
                        artifact.size,
                        artifact_time(artifact.created_at)
                    );
                }
            }
        }
        return Ok(0);
    }

    if let Some(restore_name) = args.restore.clone() {
        let Some(vault_id) = args.vault.clone() else {
            return Err("--restore requires --vault <id>".to_string());
        };
        let result = service
            .restore_snapshot(RestoreSnapshotInput {
                vault_id,
                device_id: args.device.clone(),
                name: restore_name,
                passphrase,
            })
            .map_err(base_error)?;
        if args.json {
            print_json(&serde_json::to_value(&result).map_err(|e| e.to_string())?)?;
        } else {
            println!(
                "restored {} → {}",
                result.report.artifact.name, result.report.target_path
            );
        }
        return Ok(0);
    }

    let snapshot = service.snapshot().map_err(base_error)?;
    let targets: Vec<String> = if let Some(vault_id) = args.vault.clone() {
        vec![vault_id]
    } else {
        snapshot
            .base
            .vaults
            .iter()
            .filter(|vault| {
                vault
                    .backup
                    .as_ref()
                    .map(|backup| backup.snapshot.enabled)
                    .unwrap_or(false)
            })
            .map(|vault| vault.id.clone())
            .collect()
    };
    if targets.is_empty() {
        return Err("No vault has an enabled snapshot policy".to_string());
    }
    let mut outcomes = Vec::new();
    for id in targets {
        let result = service
            .create_snapshot(CreateSnapshotInput {
                vault_id: id,
                device_id: args.device.clone(),
                passphrase: passphrase.clone(),
            })
            .map_err(base_error)?;
        outcomes.push(result.outcome);
    }
    if args.json {
        print_json(&json!({ "outcomes": outcomes }))?;
    } else {
        for outcome in &outcomes {
            let mut line = format!(
                "{}: {}",
                outcome.vault_id,
                if outcome.ok { "ok" } else { "failed" }
            );
            if let Some(artifact) = &outcome.artifact {
                line.push_str(&format!(" · {}", artifact.name));
            }
            println!("{line}");
            if let Some(error) = &outcome.error {
                println!("  {}: {}", error.code, error.message);
            }
        }
    }
    Ok(if outcomes.iter().all(|outcome| outcome.ok) {
        0
    } else {
        1
    })
}

fn run_mcp(args: McpArgs) -> Result<i32, String> {
    let base = require_base(&args.base)?;
    let store = BaseDocumentStore::new(base, args.device);
    let server = KboMcpServer::new(store, args.allow_write);
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let reader = BufReader::new(stdin.lock());
    let mut writer = stdout.lock();
    run_mcp_server(&server, reader, &mut writer).map_err(base_error)?;
    Ok(0)
}

fn secret_error(error: BaseError) -> String {
    format!("{}: {}", error.code, error.message)
}

fn parse_secret_fields(text: &str) -> Result<BTreeMap<String, String>, String> {
    let parsed: Value = serde_json::from_str(text).map_err(|error| error.to_string())?;
    let Some(object) = parsed.as_object() else {
        return Err("Secret fields must be a JSON object of string values".to_string());
    };
    let mut fields = BTreeMap::new();
    for (key, value) in object {
        if key.trim().is_empty() || !value.is_string() {
            return Err("Secret fields must be a JSON object of string values".to_string());
        }
        fields.insert(key.clone(), value.as_str().unwrap_or("").to_string());
    }
    if fields.is_empty() {
        return Err("Secret fields must not be empty".to_string());
    }
    Ok(fields)
}

fn run_secret_cli(args: &[String]) -> Result<i32, String> {
    let separator = args.iter().position(|arg| arg == "--");
    let (before, child_args) = match separator {
        Some(index) => (&args[..index], &args[index + 1..]),
        None => (args, &[][..]),
    };
    let mut positionals: Vec<String> = Vec::new();
    let mut flags: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut boolean_flags: Vec<String> = Vec::new();
    let mut index = 0;
    while index < before.len() {
        let arg = &before[index];
        if let Some(rest) = arg.strip_prefix("--") {
            if let Some((key, value)) = rest.split_once('=') {
                flags
                    .entry(key.to_string())
                    .or_default()
                    .push(value.to_string());
            } else {
                let next = before.get(index + 1);
                if next.is_some() && !next.unwrap().starts_with("--") {
                    flags
                        .entry(rest.to_string())
                        .or_default()
                        .push(next.unwrap().clone());
                    index += 1;
                } else {
                    boolean_flags.push(rest.to_string());
                }
            }
        } else {
            positionals.push(arg.clone());
        }
        index += 1;
    }
    let has_flag = |name: &str| boolean_flags.iter().any(|flag| flag == name);
    let string_flag = |name: &str| flags.get(name).and_then(|values| values.last()).cloned();

    let Some(subcommand) = positionals.first().map(String::as_str) else {
        return Err("Unknown secret command. Use init/list/set/get/remove/run.".to_string());
    };
    if !["init", "list", "set", "get", "remove", "run"].contains(&subcommand) {
        return Err("Unknown secret command. Use init/list/set/get/remove/run.".to_string());
    }

    let store = SecretStore::new(base::paths::default_secrets_file());
    let passphrase = std::env::var("KBO_SECRETS_PASSPHRASE")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            "Missing KBO_SECRETS_PASSPHRASE; interactive unlock is not implemented yet".to_string()
        })?;

    match subcommand {
        "init" => {
            store
                .init(&passphrase, has_flag("force"))
                .map_err(secret_error)?;
            println!("initialized {}", store.path().display());
            Ok(0)
        }
        "list" => {
            let items = store.list(&passphrase).map_err(secret_error)?;
            if has_flag("json") {
                print_json(&json!({ "items": items }))?;
            } else {
                for item in &items {
                    println!(
                        "{} · {} · {} · {}",
                        item.id,
                        item.name,
                        item.scope,
                        item.field_names.join(", ")
                    );
                }
                if items.is_empty() {
                    println!("(no secrets)");
                }
            }
            Ok(0)
        }
        "set" => {
            let Some(id) = positionals.get(1) else {
                return Err("secret set requires <id>".to_string());
            };
            let fields_file = string_flag("fields-file");
            let use_stdin = has_flag("stdin");
            if fields_file.is_some() && use_stdin {
                return Err("Use either --fields-file or --stdin, not both".to_string());
            }
            let text = if let Some(file) = fields_file {
                fs::read_to_string(file).map_err(|error| error.to_string())?
            } else if use_stdin {
                read_stdin()?
            } else {
                return Err("secret set requires --fields-file <path> or --stdin".to_string());
            };
            let fields = parse_secret_fields(&text)?;
            let now = now_millis();
            let item = SecretItem {
                id: id.clone(),
                name: string_flag("name").unwrap_or_else(|| id.clone()),
                scope: string_flag("scope").unwrap_or_else(|| "global".to_string()),
                fields,
                notes: string_flag("notes").unwrap_or_default(),
                created_at: now,
                updated_at: now,
                last_used_at: None,
            };
            let saved = store.set(&passphrase, item).map_err(secret_error)?;
            println!(
                "saved {} ({})",
                saved.id,
                saved.fields.keys().cloned().collect::<Vec<_>>().join(", ")
            );
            Ok(0)
        }
        "get" => {
            let Some(id) = positionals.get(1) else {
                return Err("secret get requires <id>".to_string());
            };
            let reveal = has_flag("reveal");
            if reveal && !has_flag("yes") {
                return Err("secret get --reveal requires --yes".to_string());
            }
            let item = store.get(&passphrase, id, reveal).map_err(secret_error)?;
            if !reveal {
                let metadata = json!({
                    "id": item.id,
                    "name": item.name,
                    "scope": item.scope,
                    "fieldNames": item.fields.keys().cloned().collect::<Vec<_>>(),
                    "createdAt": item.created_at,
                    "updatedAt": item.updated_at,
                });
                if has_flag("json") {
                    print_json(&metadata)?;
                } else {
                    println!(
                        "{} · {} · {}",
                        item.id,
                        item.name,
                        item.fields.keys().cloned().collect::<Vec<_>>().join(", ")
                    );
                }
                return Ok(0);
            }
            if has_flag("json") {
                print_json(&json!({ "id": item.id, "fields": item.fields }))?;
            } else {
                for (name, value) in &item.fields {
                    println!("{name}={value}");
                }
            }
            Ok(0)
        }
        "remove" => {
            let Some(id) = positionals.get(1) else {
                return Err("secret remove requires <id>".to_string());
            };
            if !has_flag("yes") {
                return Err("secret remove requires --yes".to_string());
            }
            store.remove(&passphrase, id).map_err(secret_error)?;
            println!("removed {id}");
            Ok(0)
        }
        "run" => {
            if child_args.is_empty() {
                return Err("secret run requires -- <command...>".to_string());
            }
            let specs = flags.get("env").cloned().unwrap_or_default();
            if specs.is_empty() {
                return Err("secret run requires at least one --env KEY=<id>[.<field>]".to_string());
            }
            let mut env: Vec<(String, String)> = Vec::new();
            for spec in &specs {
                let Some((env_name, reference)) = spec.split_once('=') else {
                    return Err(format!("Invalid --env spec: {spec}"));
                };
                if env_name.is_empty() {
                    return Err(format!("Invalid --env spec: {spec}"));
                }
                let (id, field) = match reference.find('.') {
                    Some(index) if index > 0 => {
                        (&reference[..index], Some(&reference[index + 1..]))
                    }
                    _ => (reference, None),
                };
                let item = store.get(&passphrase, id, true).map_err(secret_error)?;
                let value = match field {
                    Some(field) => item.fields.get(field).cloned(),
                    None => item.fields.get("value").cloned().or_else(|| {
                        if item.fields.len() == 1 {
                            item.fields.values().next().cloned()
                        } else {
                            None
                        }
                    }),
                };
                let Some(value) = value else {
                    return Err(format!(
                        "Secret {id} has no field {}; fields: {}",
                        field.unwrap_or("value"),
                        item.fields.keys().cloned().collect::<Vec<_>>().join(", ")
                    ));
                };
                env.push((env_name.to_string(), value));
            }
            let mut command = Command::new(&child_args[0]);
            command.args(&child_args[1..]);
            for (key, value) in env {
                command.env(key, value);
            }
            let status = command.status().map_err(|error| error.to_string())?;
            Ok(status.code().unwrap_or(1))
        }
        _ => Ok(1),
    }
}

fn run(cli: Cli) -> Result<i32, String> {
    let Some(command) = cli.command else {
        print!("{}", Cli::command().render_help());
        return Ok(0);
    };
    match command {
        Commands::Web(args) => run_web(args),
        Commands::Init(args) => run_init(args),
        Commands::Join(args) => run_join(args),
        Commands::Vaults(args) => run_vaults(args),
        Commands::List(args) => run_list(args),
        Commands::Search(args) => run_search(args),
        Commands::Read(args) => run_read(args),
        Commands::Create(args) => run_create(args),
        Commands::Sync(args) => run_sync(args),
        Commands::Snapshot(args) => run_snapshot(args),
        Commands::Mcp(args) => run_mcp(args),
        Commands::Secret(args) => run_secret_cli(&args.args),
    }
}

fn main() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if argv.first().map(String::as_str) == Some("secret") {
        match run_secret_cli(&argv[1..]) {
            Ok(code) => std::process::exit(code),
            Err(error) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
        }
    }
    let cli = Cli::parse();
    match run(cli) {
        Ok(code) => std::process::exit(code),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
