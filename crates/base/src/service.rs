use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::doctor::{BaseDoctorReport, diagnose_base};
use crate::error::BaseError;
use crate::schema::{
    BackupPolicy, Base, BaseDevice, BaseVault, Platform, RemoteConfig, ReplicaRole, ReplicaStatus,
    SnapshotPolicy, SyncPolicy, TemplateRef, VaultReplica, parse_snapshot_policy_value,
    parse_sync_policy_value, parse_template_ref_value, validate_device,
};
use crate::snapshot::{
    BaseSnapshotOutcome, RunVaultSnapshotInput, SnapshotOutcomeError, SnapshotRestoreReport,
    VaultSnapshotList, list_vault_snapshots, restore_vault_snapshot, run_vault_snapshot,
};
use crate::store::{BaseStoreStatus, FileBaseStore};
use crate::sync::{BaseSyncOutcome, RunVaultSyncInput, run_vault_sync};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseSnapshot {
    pub base: Base,
    pub status: BaseStoreStatus,
    pub doctor: BaseDoctorReport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddDeviceInput {
    pub id: String,
    pub name: String,
    pub platform: Platform,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddVaultInput {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub path: String,
    pub device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddReplicaInput {
    pub vault_id: String,
    pub device_id: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<ReplicaRole>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSyncInput {
    pub vault_id: String,
    pub sync: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBackupInput {
    pub vault_id: String,
    pub snapshot: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultAssignment {
    pub vault_id: String,
    pub path: String,
    #[serde(default)]
    pub clone: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinDeviceInput {
    pub device: AddDeviceInput,
    #[serde(default)]
    pub assignments: Vec<VaultAssignment>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncVaultInput {
    pub vault_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passphrase: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncVaultResult {
    pub snapshot: BaseSnapshot,
    pub outcome: BaseSyncOutcome,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSnapshotInput {
    pub vault_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    #[serde(default)]
    pub passphrase: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CreateSnapshotResult {
    pub snapshot: BaseSnapshot,
    pub outcome: BaseSnapshotOutcome,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListSnapshotsInput {
    pub vault_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreSnapshotInput {
    pub vault_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub passphrase: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RestoreSnapshotResult {
    pub snapshot: BaseSnapshot,
    pub report: SnapshotRestoreReport,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JoinAssignmentResult {
    pub vault_id: String,
    pub path: String,
    pub replica_created: bool,
    pub cloned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JoinDeviceResult {
    pub snapshot: BaseSnapshot,
    pub device_created: bool,
    pub assignments: Vec<JoinAssignmentResult>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn device_from_input(input: AddDeviceInput, last_seen: Option<i64>) -> BaseDevice {
    BaseDevice {
        id: input.id,
        name: input.name,
        platform: input.platform,
        app_version: input.app_version,
        last_seen,
        capabilities: input.capabilities.unwrap_or_default(),
    }
}

fn clone_vault_repo(vault: &BaseVault, target: &Path) -> Result<bool, String> {
    let Some(sync) = &vault.sync else {
        return Err("Only git vaults can be cloned".to_string());
    };
    let RemoteConfig::Git { url, branch, .. } = &sync.remote else {
        return Err("Only git vaults can be cloned".to_string());
    };

    match fs::metadata(target) {
        Ok(metadata) if !metadata.is_dir() => {
            return Err(format!("Target path is a file: {}", target.display()));
        }
        Ok(_) => {
            let entries = fs::read_dir(target)
                .map_err(|error| error.to_string())?
                .count();
            if entries > 0 {
                if target.join(".git").is_dir() {
                    return Ok(false);
                }
                return Err(format!(
                    "Target directory is not empty: {}",
                    target.display()
                ));
            }
        }
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }

    let output = Command::new("git")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args([
            "clone",
            "--branch",
            branch,
            url,
            target.to_string_lossy().as_ref(),
        ])
        .output()
        .map_err(|error| format!("Failed to run git: {error}"))?;
    if output.status.success() {
        return Ok(true);
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.is_empty() {
        Err(format!(
            "git clone failed with code {:?}",
            output.status.code()
        ))
    } else {
        Err(stderr)
    }
}

pub struct BaseService {
    store: FileBaseStore,
    default_device: AddDeviceInput,
}

impl BaseService {
    pub fn new(store: FileBaseStore, default_device: Option<AddDeviceInput>) -> Self {
        let default_device = default_device.unwrap_or_else(|| AddDeviceInput {
            id: "pc-local".to_string(),
            name: "This PC".to_string(),
            platform: Platform::current(),
            app_version: None,
            capabilities: None,
        });
        Self {
            store,
            default_device,
        }
    }

    pub fn store(&self) -> &FileBaseStore {
        &self.store
    }

    pub fn ensure_initialized(&self) -> Result<(), BaseError> {
        if !self.store.is_empty() {
            return Ok(());
        }
        let device = device_from_input(self.default_device.clone(), None);
        validate_device(&device)?;
        let base = Base {
            base_version: 1,
            schema_version: 1,
            created_at: now_millis(),
            devices: vec![device],
            vaults: Vec::new(),
            templates: Vec::new(),
        };
        self.store.save(&base)
    }

    pub fn snapshot(&self) -> Result<BaseSnapshot, BaseError> {
        let base = self.store.load()?;
        let status = self.store.status()?;
        let doctor = diagnose_base(&self.store);
        Ok(BaseSnapshot {
            base,
            status,
            doctor,
        })
    }

    pub fn add_device(&self, input: AddDeviceInput) -> Result<BaseSnapshot, BaseError> {
        let mut base = self.store.load()?;
        if base.devices.iter().any(|device| device.id == input.id) {
            return Err(BaseError::conflict(format!(
                "Device already exists: {}",
                input.id
            )));
        }
        let device = device_from_input(input, None);
        validate_device(&device)?;
        base.devices.push(device);
        self.store.save(&base)?;
        self.snapshot()
    }

    pub fn add_vault(&self, input: AddVaultInput) -> Result<BaseSnapshot, BaseError> {
        let mut base = self.store.load()?;
        if base.vaults.iter().any(|vault| vault.id == input.id) {
            return Err(BaseError::conflict(format!(
                "Vault already exists: {}",
                input.id
            )));
        }
        if !base
            .devices
            .iter()
            .any(|device| device.id == input.device_id)
        {
            return Err(BaseError::not_found(format!(
                "Unknown device: {}",
                input.device_id
            )));
        }

        let template: Option<TemplateRef> = match &input.template {
            Some(value) => Some(parse_template_ref_value(value)?),
            None => None,
        };
        let sync: Option<SyncPolicy> = match &input.sync {
            Some(value) => Some(parse_sync_policy_value(value)?),
            None => None,
        };
        let backup: Option<BackupPolicy> = match &input.snapshot {
            Some(value) => Some(BackupPolicy {
                snapshot: parse_snapshot_policy_value(value)?,
            }),
            None => None,
        };

        let vault = BaseVault {
            id: input.id,
            name: input.name,
            description: input.description.unwrap_or_default(),
            enabled: true,
            schema_version: 1,
            template,
            replicas: vec![VaultReplica {
                device_id: input.device_id,
                path: input.path,
                role: ReplicaRole::Primary,
                enabled: true,
                last_sync_at: None,
                last_sync_error: None,
                status: ReplicaStatus::Unknown,
            }],
            sync,
            backup,
            created_at: now_millis(),
        };
        base.vaults.push(vault);
        self.store.save(&base)?;
        self.snapshot()
    }

    pub fn add_replica(&self, input: AddReplicaInput) -> Result<BaseSnapshot, BaseError> {
        let mut base = self.store.load()?;
        let Some(vault) = base
            .vaults
            .iter_mut()
            .find(|vault| vault.id == input.vault_id)
        else {
            return Err(BaseError::not_found(format!(
                "Unknown vault: {}",
                input.vault_id
            )));
        };
        if !base
            .devices
            .iter()
            .any(|device| device.id == input.device_id)
        {
            return Err(BaseError::not_found(format!(
                "Unknown device: {}",
                input.device_id
            )));
        }
        if vault
            .replicas
            .iter()
            .any(|replica| replica.device_id == input.device_id)
        {
            return Err(BaseError::conflict(format!(
                "Vault {} already has a replica on {}",
                input.vault_id, input.device_id
            )));
        }
        vault.replicas.push(VaultReplica {
            device_id: input.device_id,
            path: input.path,
            role: input.role.unwrap_or(ReplicaRole::Replica),
            enabled: true,
            last_sync_at: None,
            last_sync_error: None,
            status: ReplicaStatus::Unknown,
        });
        self.store.save(&base)?;
        self.snapshot()
    }

    pub fn update_sync(&self, input: UpdateSyncInput) -> Result<BaseSnapshot, BaseError> {
        let mut base = self.store.load()?;
        let Some(vault) = base
            .vaults
            .iter_mut()
            .find(|vault| vault.id == input.vault_id)
        else {
            return Err(BaseError::not_found(format!(
                "Unknown vault: {}",
                input.vault_id
            )));
        };
        vault.sync = Some(parse_sync_policy_value(&input.sync)?);
        self.store.save(&base)?;
        self.snapshot()
    }

    pub fn update_backup(&self, input: UpdateBackupInput) -> Result<BaseSnapshot, BaseError> {
        let mut base = self.store.load()?;
        let Some(vault) = base
            .vaults
            .iter_mut()
            .find(|vault| vault.id == input.vault_id)
        else {
            return Err(BaseError::not_found(format!(
                "Unknown vault: {}",
                input.vault_id
            )));
        };
        let snapshot: SnapshotPolicy = parse_snapshot_policy_value(&input.snapshot)?;
        vault.backup = Some(BackupPolicy { snapshot });
        self.store.save(&base)?;
        self.snapshot()
    }

    pub fn join_device(&self, input: JoinDeviceInput) -> Result<JoinDeviceResult, BaseError> {
        let mut base = self.store.load()?;
        let device = device_from_input(input.device, Some(now_millis()));
        validate_device(&device)?;

        let existing = base.devices.iter_mut().find(|item| item.id == device.id);
        let device_created = existing.is_none();
        if let Some(existing) = existing {
            existing.name = device.name.clone();
            existing.platform = device.platform;
            existing.last_seen = device.last_seen;
            if device.app_version.is_some() {
                existing.app_version = device.app_version.clone();
            }
        } else {
            base.devices.push(device.clone());
        }

        let mut assignments = Vec::new();
        for assignment in &input.assignments {
            let Some(vault_index) = base
                .vaults
                .iter()
                .position(|vault| vault.id == assignment.vault_id)
            else {
                assignments.push(JoinAssignmentResult {
                    vault_id: assignment.vault_id.clone(),
                    path: assignment.path.clone(),
                    replica_created: false,
                    cloned: false,
                    error: Some(format!("Unknown vault: {}", assignment.vault_id)),
                });
                continue;
            };

            let replica_created = {
                let vault = &mut base.vaults[vault_index];
                if let Some(existing) = vault
                    .replicas
                    .iter_mut()
                    .find(|replica| replica.device_id == device.id)
                {
                    existing.path = assignment.path.clone();
                    existing.enabled = true;
                    false
                } else {
                    vault.replicas.push(VaultReplica {
                        device_id: device.id.clone(),
                        path: assignment.path.clone(),
                        role: ReplicaRole::Replica,
                        enabled: true,
                        last_sync_at: None,
                        last_sync_error: None,
                        status: ReplicaStatus::Unknown,
                    });
                    true
                }
            };

            let (cloned, error) = if assignment.clone {
                match clone_vault_repo(&base.vaults[vault_index], Path::new(&assignment.path)) {
                    Ok(cloned) => (cloned, None),
                    Err(error) => (false, Some(error)),
                }
            } else {
                (false, None)
            };

            assignments.push(JoinAssignmentResult {
                vault_id: assignment.vault_id.clone(),
                path: assignment.path.clone(),
                replica_created,
                cloned,
                error,
            });
        }

        self.store.save(&base)?;
        Ok(JoinDeviceResult {
            snapshot: self.snapshot()?,
            device_created,
            assignments,
        })
    }

    pub fn doctor(&self) -> BaseDoctorReport {
        diagnose_base(&self.store)
    }

    pub fn sync_vault(&self, input: SyncVaultInput) -> Result<SyncVaultResult, BaseError> {
        let (vault, replica, device_id) =
            self.resolve_vault_context(&input.vault_id, input.device_id.as_deref())?;
        let Some(policy) = vault.sync.clone() else {
            return Err(BaseError::invalid(format!(
                "Vault has no enabled sync policy: {}",
                vault.id
            )));
        };
        if !policy.enabled {
            return Err(BaseError::invalid(format!(
                "Vault has no enabled sync policy: {}",
                vault.id
            )));
        }

        if !input.dry_run {
            self.pre_sync_snapshot(&vault, &replica, input.passphrase.as_deref())?;
        }

        let outcome = run_vault_sync(&RunVaultSyncInput {
            vault_id: vault.id.clone(),
            device_id: device_id.clone(),
            replica_path: replica.path.clone(),
            policy,
            dry_run: input.dry_run,
        });

        if !input.dry_run {
            self.write_replica_state(&vault.id, &device_id, &outcome)?;
        }

        Ok(SyncVaultResult {
            snapshot: self.snapshot()?,
            outcome,
        })
    }

    pub fn create_snapshot(
        &self,
        input: CreateSnapshotInput,
    ) -> Result<CreateSnapshotResult, BaseError> {
        let (vault, replica, device_id) =
            self.resolve_vault_context(&input.vault_id, input.device_id.as_deref())?;
        let policy = require_snapshot_policy(&vault)?;
        let outcome = run_vault_snapshot(&RunVaultSnapshotInput {
            vault_id: vault.id.clone(),
            device_id,
            replica_path: replica.path.clone(),
            policy,
            passphrase: input.passphrase,
            trigger: None,
        });
        Ok(CreateSnapshotResult {
            snapshot: self.snapshot()?,
            outcome,
        })
    }

    pub fn list_snapshots(
        &self,
        input: ListSnapshotsInput,
    ) -> Result<VaultSnapshotList, BaseError> {
        let (vault, _replica, _device_id) =
            self.resolve_vault_context(&input.vault_id, input.device_id.as_deref())?;
        let policy = require_snapshot_policy(&vault)?;
        list_vault_snapshots(&vault.id, &policy)
    }

    pub fn restore_snapshot(
        &self,
        input: RestoreSnapshotInput,
    ) -> Result<RestoreSnapshotResult, BaseError> {
        let (vault, replica, _device_id) =
            self.resolve_vault_context(&input.vault_id, input.device_id.as_deref())?;
        let policy = require_snapshot_policy(&vault)?;
        let report = restore_vault_snapshot(
            &vault.id,
            &replica.path,
            &policy,
            &input.name,
            &input.passphrase,
        )?;
        Ok(RestoreSnapshotResult {
            snapshot: self.snapshot()?,
            report,
        })
    }

    fn pre_sync_snapshot(
        &self,
        vault: &BaseVault,
        replica: &VaultReplica,
        passphrase: Option<&str>,
    ) -> Result<(), BaseError> {
        let Some(policy) = vault
            .backup
            .as_ref()
            .map(|backup| backup.snapshot.clone())
            .filter(|policy| policy.enabled && policy.before_sync)
        else {
            return Ok(());
        };
        let Some(passphrase) = passphrase.map(str::trim).filter(|value| !value.is_empty()) else {
            return Err(BaseError::invalid(format!(
                "Vault {} requires a pre-sync snapshot; passphrase is missing",
                vault.id
            )));
        };
        let outcome = run_vault_snapshot(&RunVaultSnapshotInput {
            vault_id: vault.id.clone(),
            device_id: replica.device_id.clone(),
            replica_path: replica.path.clone(),
            policy,
            passphrase: passphrase.to_string(),
            trigger: Some("pre-sync".to_string()),
        });
        if !outcome.ok {
            let error = outcome.error.unwrap_or(SnapshotOutcomeError {
                code: "UNKNOWN".to_string(),
                message: String::new(),
            });
            return Err(BaseError::invalid(format!(
                "Pre-sync snapshot failed: {}: {}",
                error.code, error.message
            )));
        }
        Ok(())
    }

    fn write_replica_state(
        &self,
        vault_id: &str,
        device_id: &str,
        outcome: &BaseSyncOutcome,
    ) -> Result<(), BaseError> {
        let mut fresh = self.store.load()?;
        let Some(replica) = fresh
            .vaults
            .iter_mut()
            .find(|vault| vault.id == vault_id)
            .and_then(|vault| {
                vault
                    .replicas
                    .iter_mut()
                    .find(|replica| replica.device_id == device_id)
            })
        else {
            return Ok(());
        };
        if outcome.ok {
            replica.status = ReplicaStatus::Ready;
            replica.last_sync_at = Some(outcome.finished_at);
            replica.last_sync_error = None;
        } else {
            replica.status = ReplicaStatus::Error;
            let message = outcome
                .error
                .as_ref()
                .map(|error| format!("{}: {}", error.code, error.message))
                .unwrap_or_else(|| "Sync failed".to_string());
            replica.last_sync_error = Some(message.chars().take(500).collect());
        }
        self.store.save(&fresh)
    }

    fn resolve_vault_context(
        &self,
        vault_id: &str,
        requested_device: Option<&str>,
    ) -> Result<(BaseVault, VaultReplica, String), BaseError> {
        let base = self.store.load()?;
        let env_device = std::env::var("KBO_DEVICE_ID")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        let device_id = requested_device
            .map(ToString::to_string)
            .or(env_device)
            .or_else(|| base.devices.first().map(|device| device.id.clone()));
        let Some(device_id) = device_id else {
            return Err(BaseError::invalid("Base has no devices"));
        };
        if !base.devices.iter().any(|device| device.id == device_id) {
            let known = base
                .devices
                .iter()
                .map(|device| device.id.clone())
                .collect::<Vec<_>>()
                .join(", ");
            return Err(BaseError::not_found(format!(
                "Unknown device \"{device_id}\"; Base knows: {known}"
            )));
        }
        let Some(vault) = base.vaults.into_iter().find(|vault| vault.id == vault_id) else {
            return Err(BaseError::not_found(format!("Unknown vault: {vault_id}")));
        };
        if !vault.enabled {
            return Err(BaseError::invalid(format!(
                "Vault is disabled: {}",
                vault.id
            )));
        }
        let Some(replica) = vault
            .replicas
            .iter()
            .find(|replica| replica.device_id == device_id)
            .cloned()
        else {
            return Err(BaseError::not_found(format!(
                "Vault {} has no replica on device {device_id}",
                vault.id
            )));
        };
        if !replica.enabled {
            return Err(BaseError::invalid(format!(
                "Replica of {} on {device_id} is disabled",
                vault.id
            )));
        }
        Ok((vault, replica, device_id))
    }
}

fn require_snapshot_policy(vault: &BaseVault) -> Result<SnapshotPolicy, BaseError> {
    let Some(policy) = vault.backup.as_ref().map(|backup| backup.snapshot.clone()) else {
        return Err(BaseError::invalid(format!(
            "Vault has no enabled snapshot policy: {}",
            vault.id
        )));
    };
    if !policy.enabled {
        return Err(BaseError::invalid(format!(
            "Vault has no enabled snapshot policy: {}",
            vault.id
        )));
    }
    if policy.target.is_none() {
        return Err(BaseError::invalid(format!(
            "Snapshot policy for {} has no target",
            vault.id
        )));
    }
    Ok(policy)
}
