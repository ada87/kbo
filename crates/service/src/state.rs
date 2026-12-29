use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base::git::{BaseGitInfo, BaseLinkMode, read_base_git};
use base::paths::{
    absolute_path, default_addons_file, default_ai_file, default_ai_models_file,
    default_ai_sessions_dir, default_base_root, default_core_vault_root, default_materials_file,
    default_secrets_file, default_ui_file,
};
use base::util::{now_millis, random_hex};
use base::{
    AddVaultInput, BaseError, BaseService, BaseSnapshot, CreateSnapshotInput, FileBaseStore,
    ListSnapshotsInput, RestoreSnapshotInput, SyncVaultInput, link_base,
};
use serde::Serialize;
use serde_json::{Value, json};
use vault::{
    BaseDocumentStore, CoreVaultManifest, VaultError, detect_directory, initialize_core_vault,
    inspect_core_vault,
};

use crate::addons::AddonsStore;
use crate::ai::service::AiService;
use crate::ai::types::{AiChatRequest, AiDraftInput, AiEvent, AiProfileInput};
use crate::materials::{MaterialInput, MaterialPatch, MaterialsService};
use crate::prefs::UiPrefsStore;
use crate::secrets::{self, SaveSecretInput, SecretSession};

#[derive(Debug, Clone)]
pub struct ServiceError {
    pub code: String,
    pub message: String,
}

impl ServiceError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl fmt::Display for ServiceError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}", self.message)
    }
}

impl std::error::Error for ServiceError {}

impl From<BaseError> for ServiceError {
    fn from(error: BaseError) -> Self {
        Self {
            code: error.code,
            message: error.message,
        }
    }
}

impl From<VaultError> for ServiceError {
    fn from(error: VaultError) -> Self {
        match error {
            VaultError::Document(error) => Self {
                code: error.code.to_string(),
                message: error.message,
            },
            VaultError::Base(error) => Self::from(error),
        }
    }
}

fn to_value<T: Serialize>(value: &T) -> Result<Value, ServiceError> {
    serde_json::to_value(value).map_err(|error| ServiceError::new("INVALID", error.to_string()))
}

fn parse_payload<T: for<'de> serde::Deserialize<'de>>(
    payload: &Value,
    label: &str,
) -> Result<T, ServiceError> {
    serde_json::from_value(payload.clone())
        .map_err(|error| ServiceError::new("INVALID", format!("Invalid {label}: {error}")))
}

fn payload_string(payload: &Value, key: &str) -> Option<String> {
    payload
        .get(key)
        .and_then(Value::as_str)
        .map(|value| value.to_string())
        .filter(|value| !value.is_empty())
}

fn payload_limit(payload: &Value, fallback: usize) -> usize {
    payload
        .get("limit")
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
        .map(|value| if value <= 0.0 { 0 } else { value as usize })
        .unwrap_or(fallback)
}

fn payload_bool(payload: &Value, key: &str) -> bool {
    payload.get(key).and_then(Value::as_bool) == Some(true)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StartupState {
    #[serde(skip_serializing_if = "Option::is_none")]
    last_vault_id: Option<String>,
    vault_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    device_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    base_remote: Option<String>,
    default_core_vault_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CoreVaultSetupResult {
    vault_id: String,
    name: String,
    path: String,
    restored: bool,
}

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub base_root: PathBuf,
    pub core_vault_root: PathBuf,
    pub ui_file: PathBuf,
    pub addons_file: PathBuf,
    pub secrets_file: PathBuf,
    pub materials_file: PathBuf,
    pub ai_file: PathBuf,
    pub ai_sessions_dir: PathBuf,
    pub ai_models_file: PathBuf,
}

impl AppPaths {
    pub fn from_env() -> Self {
        Self {
            base_root: default_base_root(),
            core_vault_root: default_core_vault_root(),
            ui_file: default_ui_file(),
            addons_file: default_addons_file(),
            secrets_file: default_secrets_file(),
            materials_file: default_materials_file(),
            ai_file: default_ai_file(),
            ai_sessions_dir: default_ai_sessions_dir(),
            ai_models_file: default_ai_models_file(),
        }
    }

    pub fn for_base(base_root: PathBuf) -> Self {
        let mut paths = Self::from_env();
        paths.base_root = base_root;
        paths
    }
}

pub struct AppState {
    base_root: PathBuf,
    core_vault_root: PathBuf,
    base: BaseService,
    docs: BaseDocumentStore,
    prefs: UiPrefsStore,
    addons: AddonsStore,
    materials: MaterialsService,
    secrets: SecretSession,
    ai: AiService,
    lock: Mutex<()>,
}

fn slugify_vault_id(value: &str) -> String {
    let mut result = String::new();
    let mut pending_dash = false;
    for ch in value.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            if pending_dash && !result.is_empty() {
                result.push('-');
            }
            pending_dash = false;
            result.push(ch);
        } else {
            pending_dash = true;
        }
    }
    let trimmed: String = result.trim_matches('-').chars().take(48).collect();
    if trimmed.is_empty() {
        "core".to_string()
    } else {
        trimmed
    }
}

fn unique_vault_id(base: &str, used: &[String]) -> String {
    if !used.iter().any(|id| id == base) {
        return base.to_string();
    }
    for index in 2.. {
        let candidate = format!("{base}-{index}");
        if !used.iter().any(|id| id == &candidate) {
            return candidate;
        }
    }
    unreachable!("infinite suffix search always returns a unique id")
}

fn folder_name(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().to_string())
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "core".to_string())
}

impl AppState {
    pub fn open(paths: AppPaths, use_os_credentials: bool) -> Result<Self, ServiceError> {
        let base_root = absolute_path(&paths.base_root);
        let core_vault_root = absolute_path(&paths.core_vault_root);
        let store = FileBaseStore::new(&base_root);
        let base = BaseService::new(store, None);
        base.ensure_initialized()?;
        let docs = BaseDocumentStore::new(&base_root, None);
        let secrets = SecretSession::new(&paths.secrets_file);
        if use_os_credentials {
            if let Some(remembered) = secrets::load_remembered_passphrase() {
                if secrets.unlock(&remembered).is_ok() {
                    eprintln!("[kbo] secrets: unlocked from OS credential store");
                } else {
                    secrets::forget_passphrase();
                }
            }
        }
        let ai = AiService::new(
            &paths.ai_file,
            &paths.ai_sessions_dir,
            &paths.ai_models_file,
            use_os_credentials,
        );
        Ok(Self {
            base_root,
            core_vault_root,
            base,
            docs,
            prefs: UiPrefsStore::new(paths.ui_file),
            addons: AddonsStore::new(paths.addons_file),
            materials: MaterialsService::new(paths.materials_file),
            secrets,
            ai,
            lock: Mutex::new(()),
        })
    }

    pub fn open_from_env() -> Result<Self, ServiceError> {
        Self::open(AppPaths::from_env(), true)
    }

    pub fn open_for_base(
        base_root: PathBuf,
        use_os_credentials: bool,
    ) -> Result<Self, ServiceError> {
        Self::open(AppPaths::for_base(base_root), use_os_credentials)
    }

    pub fn base_root(&self) -> &Path {
        &self.base_root
    }

    pub fn core_vault_root(&self) -> &Path {
        &self.core_vault_root
    }

    fn register_core_vault(
        &self,
        manifest: &CoreVaultManifest,
        path: &Path,
        restored: bool,
    ) -> Result<CoreVaultSetupResult, ServiceError> {
        let snapshot = self.base.snapshot()?;
        if let Some(vault) = snapshot.base.vaults.iter().find(|vault| {
            vault
                .replicas
                .iter()
                .any(|replica| absolute_path(&replica.path) == path)
        }) {
            self.prefs
                .mark_opened(&vault.id, None)
                .map_err(|message| ServiceError::new("IO", message))?;
            return Ok(CoreVaultSetupResult {
                vault_id: vault.id.clone(),
                name: vault.name.clone(),
                path: path.display().to_string(),
                restored: true,
            });
        }
        if snapshot
            .base
            .vaults
            .iter()
            .any(|vault| vault.id == manifest.id)
        {
            return Err(ServiceError::new(
                "CONFLICT",
                format!("Base 中已存在同名知识库：{}", manifest.id),
            ));
        }
        let device_id = snapshot
            .base
            .devices
            .first()
            .map(|device| device.id.clone())
            .ok_or_else(|| ServiceError::new("INVALID", "Base has no registered device"))?;

        self.base.add_vault(AddVaultInput {
            id: manifest.id.clone(),
            name: manifest.name.clone(),
            description: if manifest.description.trim().is_empty() {
                None
            } else {
                Some(manifest.description.clone())
            },
            path: path.display().to_string(),
            device_id,
            template: None,
            sync: None,
            snapshot: None,
        })?;
        self.prefs
            .mark_opened(&manifest.id, None)
            .map_err(|message| ServiceError::new("IO", message))?;
        Ok(CoreVaultSetupResult {
            vault_id: manifest.id.clone(),
            name: manifest.name.clone(),
            path: path.display().to_string(),
            restored,
        })
    }

    pub fn call(&self, action: &str, payload: &Value) -> Result<Value, ServiceError> {
        let _guard = self.lock.lock().unwrap_or_else(|error| error.into_inner());
        match action {
            "snapshot" | "doctor" => {
                let snapshot: BaseSnapshot = self.base.snapshot()?;
                to_value(&snapshot)
            }
            "startup" => {
                let current = self.base.snapshot()?;
                let prefs = self.prefs.load();
                let enabled_ids: Vec<String> = current
                    .base
                    .vaults
                    .iter()
                    .filter(|vault| vault.enabled)
                    .map(|vault| vault.id.clone())
                    .collect();
                let last_vault_id = prefs.last_vault_id.filter(|id| enabled_ids.contains(id));
                let git = read_base_git(&self.base_root);
                let state = StartupState {
                    last_vault_id,
                    vault_count: enabled_ids.len(),
                    device_id: current.base.devices.first().map(|device| device.id.clone()),
                    base_remote: git.remote,
                    default_core_vault_path: self.core_vault_root.display().to_string(),
                };
                to_value(&state)
            }
            "docsVaults" => {
                let listing = self.docs.list_vaults()?;
                to_value(&listing)
            }
            "docsRecent" => {
                let vault_id = payload_string(payload, "vaultId");
                let documents = self
                    .docs
                    .list_recent(payload_limit(payload, 20), vault_id.as_deref())?;
                to_value(&documents)
            }
            "docsSearch" => {
                let query = payload_string(payload, "query").unwrap_or_default();
                let vault_id = payload_string(payload, "vaultId");
                let documents =
                    self.docs
                        .search(&query, payload_limit(payload, 20), vault_id.as_deref())?;
                to_value(&documents)
            }
            "docsRead" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                let vault_id = payload_string(payload, "vaultId");
                let document = self.docs.read(&id, vault_id.as_deref())?;
                to_value(&document)
            }
            "addDevice" => {
                let input = parse_payload(payload, "device")?;
                let snapshot = self.base.add_device(input)?;
                to_value(&snapshot)
            }
            "addVault" => {
                let input = parse_payload(payload, "vault")?;
                let snapshot = self.base.add_vault(input)?;
                to_value(&snapshot)
            }
            "addReplica" => {
                let input = parse_payload(payload, "replica")?;
                let snapshot = self.base.add_replica(input)?;
                to_value(&snapshot)
            }
            "updateSync" => {
                let input = parse_payload(payload, "sync input")?;
                let snapshot = self.base.update_sync(input)?;
                to_value(&snapshot)
            }
            "updateBackup" => {
                let input = parse_payload(payload, "backup input")?;
                let snapshot = self.base.update_backup(input)?;
                to_value(&snapshot)
            }
            "sync" => {
                let mut input: SyncVaultInput = parse_payload(payload, "sync input")?;
                if input
                    .passphrase
                    .as_deref()
                    .map(str::trim)
                    .unwrap_or("")
                    .is_empty()
                {
                    input.passphrase = self.secrets.current();
                }
                let result = self.base.sync_vault(input)?;
                to_value(&result)
            }
            "createSnapshot" => {
                let mut input: CreateSnapshotInput = parse_payload(payload, "snapshot input")?;
                if input.passphrase.trim().is_empty() {
                    input.passphrase = self.secrets.current().unwrap_or_default();
                }
                let result = self.base.create_snapshot(input)?;
                to_value(&result)
            }
            "listSnapshots" => {
                let input: ListSnapshotsInput = parse_payload(payload, "snapshot list input")?;
                let result = self.base.list_snapshots(input)?;
                to_value(&result)
            }
            "restoreSnapshot" => {
                let mut input: RestoreSnapshotInput =
                    parse_payload(payload, "snapshot restore input")?;
                if input.passphrase.trim().is_empty() {
                    input.passphrase = self.secrets.current().unwrap_or_default();
                }
                let result = self.base.restore_snapshot(input)?;
                to_value(&result)
            }
            "uiPrefs" => to_value(&self.prefs.load()),
            "uiUpdatePrefs" => {
                let prefs = self
                    .prefs
                    .update(payload)
                    .map_err(|message| ServiceError::new("INVALID", message))?;
                to_value(&prefs)
            }
            "uiSetVaultMode" => {
                let vault_id = payload_string(payload, "vaultId").unwrap_or_default();
                let mode = payload.get("mode").cloned().unwrap_or(Value::Null);
                let prefs = self
                    .prefs
                    .set_vault_mode(&vault_id, &mode)
                    .map_err(|message| ServiceError::new("INVALID", message))?;
                to_value(&prefs)
            }
            "uiMarkOpened" => {
                let vault_id = payload_string(payload, "vaultId").unwrap_or_default();
                let mode = payload.get("mode").cloned();
                let prefs = self
                    .prefs
                    .mark_opened(&vault_id, mode.as_ref())
                    .map_err(|message| ServiceError::new("INVALID", message))?;
                to_value(&prefs)
            }
            "addons" => to_value(&self.addons.load()),
            "addonsSet" => {
                if payload.get("secure").is_some() {
                    return Err(ServiceError::new(
                        "INVALID",
                        "Secure must be enabled or disabled with a device password",
                    ));
                }
                let addons = self
                    .addons
                    .set(payload)
                    .map_err(|message| ServiceError::new("INVALID", message))?;
                to_value(&addons)
            }
            "secretStatus" => to_value(&self.secrets.status()),
            "secretInit" => {
                let passphrase = payload
                    .get("passphrase")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let status = self.secrets.init(passphrase)?;
                if payload_bool(payload, "remember") {
                    if let Err(error) = secrets::remember_passphrase(passphrase) {
                        eprintln!("[kbo] failed to remember device password: {error}");
                    }
                }
                to_value(&status)
            }
            "secretUnlock" => {
                let passphrase = payload
                    .get("passphrase")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let status = self.secrets.unlock(passphrase)?;
                if payload_bool(payload, "remember") {
                    if let Err(error) = secrets::remember_passphrase(passphrase) {
                        eprintln!("[kbo] failed to remember device password: {error}");
                    }
                }
                to_value(&status)
            }
            "secretLock" => {
                let status = self.secrets.lock();
                secrets::forget_passphrase();
                to_value(&status)
            }
            "secureEnable" => {
                let passphrase = payload
                    .get("passphrase")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if passphrase.is_empty() {
                    return Err(ServiceError::new("INVALID", "Device password is required"));
                }
                if self.addons.is_enabled("secure") {
                    return Err(ServiceError::new("INVALID", "Secure is already enabled"));
                }
                let status = self.secrets.status();
                let next = if status.initialized {
                    self.secrets.unlock(passphrase)?
                } else {
                    self.secrets.init(passphrase)?
                };
                let _ = self.addons.set(&json!({ "secure": true }));
                to_value(&next)
            }
            "secureDisable" => {
                self.secrets.disable()?;
                let _ = self.addons.set(&json!({ "secure": false }));
                secrets::forget_passphrase();
                Ok(Value::Null)
            }
            "secureChangePassphrase" => {
                let current = payload.get("current").and_then(Value::as_str).unwrap_or("");
                let next = payload.get("next").and_then(Value::as_str).unwrap_or("");
                if current.is_empty() || next.is_empty() {
                    return Err(ServiceError::new(
                        "INVALID",
                        "Current and new passwords are required",
                    ));
                }
                let status = self.secrets.change_passphrase(current, next)?;
                secrets::forget_passphrase();
                to_value(&status)
            }
            "listSecrets" => to_value(&self.secrets.list()?),
            "saveSecret" => {
                let input: SaveSecretInput = parse_payload(payload, "secret")?;
                let metadata = self.secrets.save(input)?;
                to_value(&metadata)
            }
            "removeSecret" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                self.secrets.remove(&id)?;
                Ok(Value::Null)
            }
            "revealSecret" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                let revealed = self.secrets.reveal(&id)?;
                to_value(&revealed)
            }
            "materials" => to_value(&self.materials.list()),
            "materialsAdd" => {
                let input: MaterialInput = parse_payload(payload, "material")?;
                let summary = self.materials.add(input)?;
                to_value(&summary)
            }
            "materialsUpdate" => {
                let id = payload_string(payload, "id")
                    .ok_or_else(|| ServiceError::new("INVALID", "Material id is required"))?;
                let patch: MaterialPatch = parse_payload(payload, "material patch")?;
                let summary = self.materials.update(&id, &patch)?;
                to_value(&summary)
            }
            "materialsRemove" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                self.materials.remove(&id)?;
                Ok(Value::Null)
            }
            "vaultDetect" => {
                let path = payload_string(payload, "path").unwrap_or_default();
                to_value(&detect_directory(&path))
            }
            "dirList" => {
                let requested = payload_string(payload, "path");
                to_value(&crate::browse::list(requested.as_deref())?)
            }
            "coreVaultInspect" => {
                let requested = payload_string(payload, "path")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| self.core_vault_root.clone());
                let path = absolute_path(requested);
                to_value(&inspect_core_vault(&path))
            }
            "coreVaultSetup" => {
                let requested = payload_string(payload, "path")
                    .map(|value| value.trim().to_string())
                    .map(PathBuf::from)
                    .unwrap_or_else(|| self.core_vault_root.clone());
                let path = absolute_path(requested);
                let using_default = path == self.core_vault_root;
                let info = inspect_core_vault(&path);
                if info.exists && !info.is_directory {
                    return Err(ServiceError::new("INVALID", "该路径不是文件夹"));
                }
                if !info.exists && !using_default {
                    return Err(ServiceError::new("NOT_FOUND", "文件夹不存在，请检查路径"));
                }

                let (manifest, restored) = if info.is_core_vault {
                    let manifest = info
                        .manifest
                        .ok_or_else(|| ServiceError::new("INVALID", "核心库标签无效，无法还原"))?;
                    (manifest, true)
                } else if !info.exists || info.empty {
                    let snapshot = self.base.snapshot()?;
                    let used_ids: Vec<String> = snapshot
                        .base
                        .vaults
                        .iter()
                        .map(|vault| vault.id.clone())
                        .collect();
                    let name = if using_default {
                        "核心库".to_string()
                    } else {
                        folder_name(&path)
                    };
                    let id_seed = if using_default {
                        "main".to_string()
                    } else {
                        slugify_vault_id(&name)
                    };
                    let manifest = CoreVaultManifest::new(
                        unique_vault_id(&id_seed, &used_ids),
                        name,
                        if using_default { "知识库入口" } else { "" },
                    );
                    initialize_core_vault(&path, &manifest).map_err(|error| {
                        ServiceError::new("IO", format!("初始化核心库失败：{error}"))
                    })?;
                    (manifest, false)
                } else {
                    return Err(ServiceError::new(
                        "CORE_VAULT_NOT_EMPTY",
                        "不能选择已存在内容的文件夹（仅支持空文件夹或包含 corevault 标签的核心库）",
                    ));
                };

                let result = self.register_core_vault(&manifest, &path, restored)?;
                to_value(&result)
            }
            "baseGit" => {
                let info: BaseGitInfo = read_base_git(&self.base_root);
                to_value(&info)
            }
            "baseLink" => {
                let url = payload_string(payload, "url")
                    .map(|value| value.trim().to_string())
                    .unwrap_or_default();
                if url.is_empty() {
                    return Err(ServiceError::new("INVALID", "Git remote is required"));
                }
                let branch =
                    payload_string(payload, "branch").unwrap_or_else(|| "main".to_string());
                let mode = match payload.get("mode").and_then(Value::as_str) {
                    Some("auto") => BaseLinkMode::Auto,
                    Some("restore") => BaseLinkMode::Restore,
                    Some("local") => BaseLinkMode::Local,
                    Some("merge") => BaseLinkMode::Merge,
                    _ => BaseLinkMode::Create,
                };
                let result = link_base(&self.base_root, &url, &branch, mode)?;
                to_value(&result)
            }
            "aiStatus" => to_value(&self.ai.status()?),
            "aiProfiles" => to_value(&self.ai.list_profiles()?),
            "aiSaveProfile" => {
                let input: AiProfileInput = parse_payload(payload, "AI profile")?;
                let summary = self.ai.save_profile(input)?;
                to_value(&summary)
            }
            "aiSetDefaultProfile" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                self.ai.set_default_profile(&id)?;
                Ok(Value::Null)
            }
            "aiRemoveProfile" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                self.ai.remove_profile(&id)?;
                Ok(Value::Null)
            }
            "aiTestProfile" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                to_value(&self.ai.test_profile(&id)?)
            }
            "aiTestDraft" => {
                let input: AiDraftInput = parse_payload(payload, "AI draft")?;
                to_value(&self.ai.test_draft(input)?)
            }
            "aiModelsDraft" => {
                let input: AiDraftInput = parse_payload(payload, "AI draft")?;
                to_value(&self.ai.list_models_draft(input)?)
            }
            "aiModels" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                to_value(&self.ai.list_models(&id)?)
            }
            "aiSessions" => to_value(&self.ai.list_sessions(100)?),
            "aiSession" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                to_value(&self.ai.get_session(&id)?)
            }
            "aiDeleteSession" => {
                let id = payload_string(payload, "id").unwrap_or_default();
                self.ai.delete_session(&id)?;
                Ok(Value::Null)
            }
            other => Err(ServiceError::new(
                "UNKNOWN_ACTION",
                format!("Unknown action: {other}"),
            )),
        }
    }

    pub fn start_ai_chat(
        self: &Arc<Self>,
        request: AiChatRequest,
        emit: impl Fn(String, AiEvent) + Send + 'static,
    ) -> Result<String, ServiceError> {
        let request_id = random_hex(16);
        let cancel = self.ai.register_cancellation(&request_id);
        let state = Arc::clone(self);
        let thread_request_id = request_id.clone();
        let callback_request_id = request_id.clone();
        std::thread::spawn(move || {
            let materials_enabled = state.addons.is_enabled("materials");
            let cancelled = move || cancel.load(Ordering::SeqCst);
            let result = state.ai.stream_chat(
                &state.docs,
                &state.materials,
                materials_enabled,
                request,
                &mut |event| emit(callback_request_id.clone(), event),
                &cancelled,
            );
            if let Err(error) = result {
                emit(
                    callback_request_id.clone(),
                    AiEvent::Error {
                        message: error.message,
                    },
                );
            }
            state.ai.finish_cancellation(&thread_request_id);
        });
        Ok(request_id)
    }

    pub fn cancel_ai_chat(&self, request_id: &str) -> bool {
        self.ai.cancel_request(request_id)
    }

    fn sync_passphrase(&self) -> String {
        self.secrets
            .current()
            .or_else(|| {
                std::env::var("KBO_SNAPSHOT_PASSPHRASE")
                    .ok()
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty())
            })
            .unwrap_or_default()
    }

    fn run_sync_vault(&self, vault_id: &str, trigger: &str) {
        let payload = json!({
            "vaultId": vault_id,
            "dryRun": false,
            "passphrase": self.sync_passphrase(),
        });
        match self.call("sync", &payload) {
            Ok(value) => {
                let ok = value
                    .get("outcome")
                    .and_then(|outcome| outcome.get("ok"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if ok {
                    eprintln!("[sync] {vault_id} {trigger}: ok");
                } else {
                    let code = value
                        .pointer("/outcome/error/code")
                        .and_then(Value::as_str)
                        .unwrap_or("SYNC_FAILED");
                    let message = value
                        .pointer("/outcome/error/message")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    eprintln!("[sync] {vault_id} {trigger}: failed {code}: {message}");
                }
            }
            Err(error) => eprintln!("[sync] {vault_id} {trigger}: error {}", error.message),
        }
    }

    fn run_sync_trigger(&self, trigger: &str) {
        let Ok(snapshot) = self.call("snapshot", &Value::Null) else {
            return;
        };
        let Some(vaults) = snapshot
            .get("base")
            .and_then(|base| base.get("vaults"))
            .and_then(Value::as_array)
        else {
            return;
        };
        for vault in vaults {
            let enabled = vault
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let sync_enabled = vault
                .pointer("/sync/enabled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let vault_trigger = vault
                .pointer("/sync/trigger")
                .and_then(Value::as_str)
                .unwrap_or("manual");
            if !enabled || !sync_enabled || vault_trigger != trigger {
                continue;
            }
            if let Some(id) = vault.get("id").and_then(Value::as_str) {
                self.run_sync_vault(id, trigger);
            }
        }
    }

    pub fn start_scheduler(self: &Arc<Self>) {
        let state = Arc::clone(self);
        std::thread::spawn(move || {
            state.run_sync_trigger("onOpen");
            let mut next_due: HashMap<String, i64> = HashMap::new();
            loop {
                if let Ok(snapshot) = state.call("snapshot", &Value::Null) {
                    if let Some(vaults) = snapshot
                        .get("base")
                        .and_then(|base| base.get("vaults"))
                        .and_then(Value::as_array)
                    {
                        let now = now_millis();
                        for vault in vaults {
                            let id = vault.get("id").and_then(Value::as_str).unwrap_or("");
                            let enabled = vault
                                .get("enabled")
                                .and_then(Value::as_bool)
                                .unwrap_or(false);
                            let sync_enabled = vault
                                .pointer("/sync/enabled")
                                .and_then(Value::as_bool)
                                .unwrap_or(false);
                            let trigger = vault
                                .pointer("/sync/trigger")
                                .and_then(Value::as_str)
                                .unwrap_or("manual");
                            if id.is_empty() || !enabled || !sync_enabled || trigger != "interval" {
                                next_due.remove(id);
                                continue;
                            }
                            let minutes = vault
                                .pointer("/sync/intervalMinutes")
                                .and_then(Value::as_i64)
                                .unwrap_or(30)
                                .max(1);
                            let due = *next_due
                                .entry(id.to_string())
                                .or_insert_with(|| now + minutes * 60_000);
                            if now >= due {
                                state.run_sync_vault(id, "interval");
                                next_due.insert(id.to_string(), now + minutes * 60_000);
                            }
                        }
                    }
                }
                std::thread::sleep(Duration::from_secs(5));
            }
        });
    }
}
