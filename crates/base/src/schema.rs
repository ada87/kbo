use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::BaseError;
use crate::validation::{ValidationIssue, find_secret_like_keys};

fn default_true() -> bool {
    true
}

fn default_branch() -> String {
    "main".to_string()
}

fn default_system_git() -> String {
    "system-git".to_string()
}

fn default_system_rclone() -> String {
    "system-rclone".to_string()
}

fn default_slash() -> String {
    "/".to_string()
}

fn default_interval() -> u32 {
    30
}

fn default_exclude() -> Vec<String> {
    vec![".kbo/**".to_string(), ".git/**".to_string()]
}

fn default_encryption() -> String {
    "age-passphrase".to_string()
}

fn default_schema_version() -> u32 {
    1
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Windows,
    Macos,
    Linux,
    Android,
    Ios,
    Other,
}

impl Platform {
    pub fn current() -> Self {
        if cfg!(target_os = "windows") {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::Macos
        } else if cfg!(target_os = "linux") {
            Self::Linux
        } else {
            Self::Other
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "windows" => Some(Self::Windows),
            "macos" => Some(Self::Macos),
            "linux" => Some(Self::Linux),
            "android" => Some(Self::Android),
            "ios" => Some(Self::Ios),
            "other" => Some(Self::Other),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TemplateRef {
    pub id: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TemplateRegistryEntry {
    pub id: String,
    pub version: String,
    pub source: String,
    pub checksum: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseDevice {
    pub id: String,
    pub name: String,
    pub platform: Platform,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_seen: Option<i64>,
    #[serde(default)]
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ReplicaRole {
    Primary,
    Replica,
    Readonly,
    Archive,
}

fn default_role() -> ReplicaRole {
    ReplicaRole::Replica
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ReplicaStatus {
    #[default]
    Unknown,
    Ready,
    Syncing,
    Offline,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VaultReplica {
    pub device_id: String,
    pub path: String,
    #[serde(default = "default_role")]
    pub role: ReplicaRole,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sync_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sync_error: Option<String>,
    #[serde(default)]
    pub status: ReplicaStatus,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SyncDirection {
    Push,
    Pull,
    Bidirectional,
}

fn default_direction() -> SyncDirection {
    SyncDirection::Bidirectional
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum SyncTrigger {
    #[serde(rename = "manual")]
    Manual,
    #[serde(rename = "onOpen")]
    OnOpen,
    #[serde(rename = "interval")]
    Interval,
}

fn default_trigger() -> SyncTrigger {
    SyncTrigger::Manual
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum SyncConflict {
    #[serde(rename = "keep-both")]
    KeepBoth,
    #[serde(rename = "manual")]
    Manual,
}

fn default_conflict() -> SyncConflict {
    SyncConflict::KeepBoth
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "provider",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum RemoteConfig {
    Git {
        url: String,
        #[serde(default = "default_branch")]
        branch: String,
        #[serde(default = "default_system_git")]
        auth_type: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account_label: Option<String>,
    },
    Webdav {
        url: String,
        #[serde(default = "default_slash")]
        root: String,
        #[serde(default = "default_system_rclone")]
        auth_type: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account_label: Option<String>,
    },
    S3 {
        endpoint: String,
        region: String,
        bucket: String,
        #[serde(default)]
        prefix: String,
        #[serde(default)]
        path_style: bool,
        #[serde(default = "default_system_rclone")]
        auth_type: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account_label: Option<String>,
    },
}

impl RemoteConfig {
    pub fn provider(&self) -> &'static str {
        match self {
            Self::Git { .. } => "git",
            Self::Webdav { .. } => "webdav",
            Self::S3 { .. } => "s3",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncPolicy {
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub remote: RemoteConfig,
    #[serde(default = "default_direction")]
    pub direction: SyncDirection,
    #[serde(default = "default_trigger")]
    pub trigger: SyncTrigger,
    #[serde(default = "default_interval")]
    pub interval_minutes: u32,
    #[serde(default = "default_conflict")]
    pub conflict: SyncConflict,
    #[serde(default = "default_true")]
    pub auto_commit: bool,
    #[serde(default)]
    pub auto_push: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_delete: Option<u32>,
    #[serde(default)]
    pub include: Vec<String>,
    #[serde(default = "default_exclude")]
    pub exclude: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRetention {
    #[serde(default = "default_daily")]
    pub daily: u32,
    #[serde(default = "default_weekly")]
    pub weekly: u32,
    #[serde(default = "default_monthly")]
    pub monthly: u32,
}

fn default_daily() -> u32 {
    7
}
fn default_weekly() -> u32 {
    4
}
fn default_monthly() -> u32 {
    12
}

impl Default for SnapshotRetention {
    fn default() -> Self {
        Self {
            daily: default_daily(),
            weekly: default_weekly(),
            monthly: default_monthly(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum SnapshotTarget {
    Local {
        path: String,
    },
    Webdav {
        url: String,
        #[serde(default = "default_slash")]
        root: String,
        #[serde(default = "default_system_rclone")]
        auth_type: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account_label: Option<String>,
    },
    S3 {
        endpoint: String,
        region: String,
        bucket: String,
        #[serde(default)]
        prefix: String,
        #[serde(default)]
        path_style: bool,
        #[serde(default = "default_system_rclone")]
        auth_type: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        account_label: Option<String>,
    },
}

impl SnapshotTarget {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Local { .. } => "local",
            Self::Webdav { .. } => "webdav",
            Self::S3 { .. } => "s3",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotPolicy {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub before_sync: bool,
    #[serde(default = "default_encryption")]
    pub encryption: String,
    #[serde(default)]
    pub retention: SnapshotRetention,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<SnapshotTarget>,
}

impl Default for SnapshotPolicy {
    fn default() -> Self {
        Self {
            enabled: false,
            before_sync: true,
            encryption: default_encryption(),
            retention: SnapshotRetention::default(),
            target: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupPolicy {
    pub snapshot: SnapshotPolicy,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseVault {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<TemplateRef>,
    pub replicas: Vec<VaultReplica>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync: Option<SyncPolicy>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backup: Option<BackupPolicy>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Base {
    pub base_version: u32,
    pub schema_version: u32,
    pub created_at: i64,
    pub devices: Vec<BaseDevice>,
    #[serde(default)]
    pub vaults: Vec<BaseVault>,
    #[serde(default)]
    pub templates: Vec<TemplateRegistryEntry>,
}

pub struct ParsedBase {
    pub base: Base,
    pub warnings: Vec<ValidationIssue>,
}

fn push_issue(issues: &mut Vec<ValidationIssue>, path: String, code: &str, message: String) {
    issues.push(ValidationIssue::new(path, code, message));
}

pub fn valid_template_id(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
}

pub fn valid_template_version(value: &str) -> bool {
    let (core, suffix) = match value.find(['-', '+']) {
        Some(index) => (&value[..index], Some(&value[index + 1..])),
        None => (value, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    if parts.len() != 3
        || parts
            .iter()
            .any(|part| part.is_empty() || !part.chars().all(|ch| ch.is_ascii_digit()))
    {
        return false;
    }
    match suffix {
        None => true,
        Some(rest) => {
            let rest = rest.trim_start_matches(['-', '+']);
            !rest.is_empty()
                && rest
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '.' || ch == '-')
        }
    }
}

fn valid_checksum(value: &str) -> bool {
    let Some(hex) = value.strip_prefix("sha256:") else {
        return false;
    };
    hex.len() == 64
        && hex
            .chars()
            .all(|ch| ch.is_ascii_hexdigit() && !ch.is_ascii_uppercase())
}

fn is_url_like(value: &str) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty() && trimmed.contains("://")
}

fn validate_account_label(value: &Option<String>, path: &str, issues: &mut Vec<ValidationIssue>) {
    if let Some(label) = value {
        if label.trim().is_empty() || label.chars().count() > 80 {
            push_issue(
                issues,
                path.to_string(),
                "sync.invalid-account-label",
                "accountLabel must be 1-80 characters".to_string(),
            );
        }
    }
}

fn validate_connection_auth(auth_type: &str, path: String, issues: &mut Vec<ValidationIssue>) {
    if auth_type != "system-rclone" && auth_type != "device-keychain" {
        push_issue(
            issues,
            path,
            "sync.invalid-auth",
            format!("Unsupported auth type: {auth_type}"),
        );
    }
}

fn validate_sync_policy_inner(
    policy: &SyncPolicy,
    prefix: &str,
    issues: &mut Vec<ValidationIssue>,
) {
    if !(5..=1440).contains(&policy.interval_minutes) {
        push_issue(
            issues,
            format!("{prefix}.intervalMinutes"),
            "sync.invalid-interval",
            "intervalMinutes must be between 5 and 1440".to_string(),
        );
    }
    if let Some(max_delete) = policy.max_delete {
        if max_delete == 0 {
            push_issue(
                issues,
                format!("{prefix}.maxDelete"),
                "sync.invalid-max-delete",
                "maxDelete must be a positive integer".to_string(),
            );
        }
    }
    match &policy.remote {
        RemoteConfig::Git {
            url,
            branch,
            auth_type,
            account_label,
        } => {
            if url.trim().is_empty() {
                push_issue(
                    issues,
                    format!("{prefix}.remote.url"),
                    "sync.invalid-url",
                    "Git remote url is required".to_string(),
                );
            }
            if branch.trim().is_empty() {
                push_issue(
                    issues,
                    format!("{prefix}.remote.branch"),
                    "sync.invalid-branch",
                    "Git branch is required".to_string(),
                );
            }
            if auth_type != "system-git" {
                push_issue(
                    issues,
                    format!("{prefix}.remote.authType"),
                    "sync.invalid-auth",
                    format!("Unsupported auth type: {auth_type}"),
                );
            }
            validate_account_label(
                account_label,
                &format!("{prefix}.remote.accountLabel"),
                issues,
            );
        }
        RemoteConfig::Webdav {
            url,
            auth_type,
            account_label,
            ..
        } => {
            if !is_url_like(url) {
                push_issue(
                    issues,
                    format!("{prefix}.remote.url"),
                    "sync.invalid-url",
                    "WebDAV url must be a URL".to_string(),
                );
            }
            validate_connection_auth(auth_type, format!("{prefix}.remote.authType"), issues);
            validate_account_label(
                account_label,
                &format!("{prefix}.remote.accountLabel"),
                issues,
            );
        }
        RemoteConfig::S3 {
            endpoint,
            region,
            bucket,
            auth_type,
            account_label,
            ..
        } => {
            if !is_url_like(endpoint) {
                push_issue(
                    issues,
                    format!("{prefix}.remote.endpoint"),
                    "sync.invalid-url",
                    "S3 endpoint must be a URL".to_string(),
                );
            }
            if region.trim().is_empty() {
                push_issue(
                    issues,
                    format!("{prefix}.remote.region"),
                    "sync.invalid-region",
                    "S3 region is required".to_string(),
                );
            }
            if bucket.trim().is_empty() {
                push_issue(
                    issues,
                    format!("{prefix}.remote.bucket"),
                    "sync.invalid-bucket",
                    "S3 bucket is required".to_string(),
                );
            }
            validate_connection_auth(auth_type, format!("{prefix}.remote.authType"), issues);
            validate_account_label(
                account_label,
                &format!("{prefix}.remote.accountLabel"),
                issues,
            );
        }
    }
}

fn validate_snapshot_target(
    target: &SnapshotTarget,
    prefix: String,
    issues: &mut Vec<ValidationIssue>,
) {
    match target {
        SnapshotTarget::Local { path } => {
            if path.trim().is_empty() {
                push_issue(
                    issues,
                    format!("{prefix}.path"),
                    "snapshot.invalid-target",
                    "Snapshot local target path is required".to_string(),
                );
            }
        }
        SnapshotTarget::Webdav {
            url,
            auth_type,
            account_label,
            ..
        } => {
            if !is_url_like(url) {
                push_issue(
                    issues,
                    format!("{prefix}.url"),
                    "snapshot.invalid-target",
                    "WebDAV target url must be a URL".to_string(),
                );
            }
            validate_connection_auth(auth_type, format!("{prefix}.authType"), issues);
            validate_account_label(account_label, &format!("{prefix}.accountLabel"), issues);
        }
        SnapshotTarget::S3 {
            endpoint,
            region,
            bucket,
            auth_type,
            account_label,
            ..
        } => {
            if !is_url_like(endpoint) {
                push_issue(
                    issues,
                    format!("{prefix}.endpoint"),
                    "snapshot.invalid-target",
                    "S3 target endpoint must be a URL".to_string(),
                );
            }
            if region.trim().is_empty() || bucket.trim().is_empty() {
                push_issue(
                    issues,
                    format!("{prefix}.region"),
                    "snapshot.invalid-target",
                    "S3 target region and bucket are required".to_string(),
                );
            }
            validate_connection_auth(auth_type, format!("{prefix}.authType"), issues);
            validate_account_label(account_label, &format!("{prefix}.accountLabel"), issues);
        }
    }
}

fn validate_snapshot_policy_inner(
    policy: &SnapshotPolicy,
    prefix: &str,
    issues: &mut Vec<ValidationIssue>,
) {
    if policy.encryption != "age-passphrase" {
        push_issue(
            issues,
            format!("{prefix}.encryption"),
            "snapshot.invalid-encryption",
            "Snapshot encryption must be age-passphrase".to_string(),
        );
    }
    if let Some(target) = &policy.target {
        validate_snapshot_target(target, format!("{prefix}.target"), issues);
    }
}

fn validate_template_ref_inner(
    template: &TemplateRef,
    prefix: &str,
    issues: &mut Vec<ValidationIssue>,
) {
    if !valid_template_id(&template.id) {
        push_issue(
            issues,
            format!("{prefix}.id"),
            "template.invalid-id",
            format!("Invalid template id: {}", template.id),
        );
    }
    if !valid_template_version(&template.version) {
        push_issue(
            issues,
            format!("{prefix}.version"),
            "template.invalid-version",
            format!("Invalid template version: {}", template.version),
        );
    }
}

fn validate_device_inner(device: &BaseDevice, prefix: &str, issues: &mut Vec<ValidationIssue>) {
    if device.id.trim().is_empty() {
        push_issue(
            issues,
            format!("{prefix}.id"),
            "device.invalid-id",
            "Device id is required".to_string(),
        );
    }
    if device.name.trim().is_empty() {
        push_issue(
            issues,
            format!("{prefix}.name"),
            "device.invalid-name",
            "Device name is required".to_string(),
        );
    }
    if let Some(version) = &device.app_version {
        if version.trim().is_empty() {
            push_issue(
                issues,
                format!("{prefix}.appVersion"),
                "device.invalid-app-version",
                "appVersion must not be empty".to_string(),
            );
        }
    }
    for (index, capability) in device.capabilities.iter().enumerate() {
        if capability.trim().is_empty() {
            push_issue(
                issues,
                format!("{prefix}.capabilities[{index}]"),
                "device.invalid-capability",
                "capability must not be empty".to_string(),
            );
        }
    }
}

pub fn validate_base_semantics(base: &Base) -> (Vec<ValidationIssue>, Vec<ValidationIssue>) {
    let mut issues = Vec::new();
    let mut warnings = Vec::new();

    if base.base_version != 1 {
        push_issue(
            &mut issues,
            "baseVersion".to_string(),
            "base.version",
            "baseVersion must be 1".to_string(),
        );
    }
    if base.schema_version != 1 {
        push_issue(
            &mut issues,
            "schemaVersion".to_string(),
            "schema.version",
            "schemaVersion must be 1".to_string(),
        );
    }
    if base.devices.is_empty() {
        push_issue(
            &mut issues,
            "devices".to_string(),
            "devices.empty",
            "Base must contain at least one device".to_string(),
        );
    }

    let mut device_ids = std::collections::HashSet::new();
    for (index, device) in base.devices.iter().enumerate() {
        validate_device_inner(device, &format!("devices[{index}]"), &mut issues);
        if !device_ids.insert(device.id.clone()) {
            push_issue(
                &mut issues,
                format!("devices[{index}].id"),
                "device.duplicate-id",
                format!("Duplicate device id \"{}\"", device.id),
            );
        }
    }

    for (index, template) in base.templates.iter().enumerate() {
        let prefix = format!("templates[{index}]");
        if !valid_template_id(&template.id) {
            push_issue(
                &mut issues,
                format!("{prefix}.id"),
                "template.invalid-id",
                format!("Invalid template id: {}", template.id),
            );
        }
        if !valid_template_version(&template.version) {
            push_issue(
                &mut issues,
                format!("{prefix}.version"),
                "template.invalid-version",
                format!("Invalid template version: {}", template.version),
            );
        }
        if template.source.trim().is_empty() {
            push_issue(
                &mut issues,
                format!("{prefix}.source"),
                "template.invalid-source",
                "Template source is required".to_string(),
            );
        }
        if !valid_checksum(&template.checksum) {
            push_issue(
                &mut issues,
                format!("{prefix}.checksum"),
                "template.invalid-checksum",
                "Template checksum must be sha256:<64 lowercase hex>".to_string(),
            );
        }
    }

    let mut vault_ids = std::collections::HashSet::new();
    for (vault_index, vault) in base.vaults.iter().enumerate() {
        let prefix = format!("vaults[{vault_index}]");
        if vault.id.trim().is_empty() {
            push_issue(
                &mut issues,
                format!("{prefix}.id"),
                "vault.invalid-id",
                "Vault id is required".to_string(),
            );
        }
        if vault.name.trim().is_empty() {
            push_issue(
                &mut issues,
                format!("{prefix}.name"),
                "vault.invalid-name",
                "Vault name is required".to_string(),
            );
        }
        if vault.description.chars().count() > 280 {
            push_issue(
                &mut issues,
                format!("{prefix}.description"),
                "vault.description-too-long",
                "Vault description must be at most 280 characters".to_string(),
            );
        }
        if !vault_ids.insert(vault.id.clone()) {
            push_issue(
                &mut issues,
                format!("{prefix}.id"),
                "vault.duplicate-id",
                format!("Duplicate vault id \"{}\"", vault.id),
            );
        }
        if vault.replicas.is_empty() {
            push_issue(
                &mut issues,
                format!("{prefix}.replicas"),
                "vault.replicas-empty",
                format!("Vault \"{}\" must have at least one replica", vault.id),
            );
        }
        if let Some(template) = &vault.template {
            validate_template_ref_inner(template, &format!("{prefix}.template"), &mut issues);
        }

        let mut primary_count = 0usize;
        let mut replica_devices = std::collections::HashSet::new();
        for (replica_index, replica) in vault.replicas.iter().enumerate() {
            let replica_prefix = format!("{prefix}.replicas[{replica_index}]");
            if replica.path.trim().is_empty() {
                push_issue(
                    &mut issues,
                    format!("{replica_prefix}.path"),
                    "replica.invalid-path",
                    "Replica path is required".to_string(),
                );
            }
            if !device_ids.contains(&replica.device_id) {
                push_issue(
                    &mut issues,
                    format!("{replica_prefix}.deviceId"),
                    "replica.unknown-device",
                    format!(
                        "Replica references unknown device \"{}\"",
                        replica.device_id
                    ),
                );
            }
            if !replica_devices.insert(replica.device_id.clone()) {
                push_issue(
                    &mut issues,
                    format!("{replica_prefix}.deviceId"),
                    "replica.duplicate-device",
                    format!(
                        "Vault \"{}\" has more than one replica on device \"{}\"",
                        vault.id, replica.device_id
                    ),
                );
            }
            if replica.role == ReplicaRole::Primary {
                primary_count += 1;
            }
        }

        if primary_count > 1 {
            push_issue(
                &mut issues,
                format!("{prefix}.replicas"),
                "vault.multiple-primary",
                format!("Vault \"{}\" has more than one primary replica", vault.id),
            );
        }
        if primary_count == 0 && vault.enabled {
            warnings.push(ValidationIssue::new(
                format!("{prefix}.replicas"),
                "vault.primary-missing",
                format!("Vault \"{}\" has no primary replica", vault.id),
            ));
        }

        if let Some(backup) = &vault.backup {
            validate_snapshot_policy_inner(
                &backup.snapshot,
                &format!("{prefix}.backup.snapshot"),
                &mut issues,
            );
            if backup.snapshot.enabled && backup.snapshot.target.is_none() {
                push_issue(
                    &mut issues,
                    format!("{prefix}.backup.snapshot.target"),
                    "snapshot.target-missing",
                    format!("Vault \"{}\" has snapshots enabled but no target", vault.id),
                );
            }
        }

        if let Some(sync) = &vault.sync {
            validate_sync_policy_inner(sync, &format!("{prefix}.sync"), &mut issues);
            if sync.remote.provider() != "git" && sync.max_delete.is_none() {
                push_issue(
                    &mut issues,
                    format!("{prefix}.sync.maxDelete"),
                    "sync.max-delete-missing",
                    format!(
                        "Cloud sync for vault \"{}\" must define maxDelete",
                        vault.id
                    ),
                );
            }
        }
    }

    (issues, warnings)
}

pub fn parse_base_value(value: &Value) -> Result<ParsedBase, Vec<ValidationIssue>> {
    let mut secret_issues = Vec::new();
    find_secret_like_keys(value, "", &mut secret_issues);
    if !secret_issues.is_empty() {
        return Err(secret_issues);
    }

    let base: Base = serde_json::from_value(value.clone()).map_err(|error| {
        vec![ValidationIssue::new(
            "base.json",
            "base.invalid",
            error.to_string(),
        )]
    })?;

    let (issues, warnings) = validate_base_semantics(&base);
    if !issues.is_empty() {
        return Err(issues);
    }
    Ok(ParsedBase { base, warnings })
}

fn parse_typed<T: for<'de> Deserialize<'de>>(value: &Value, label: &str) -> Result<T, BaseError> {
    serde_json::from_value(value.clone())
        .map_err(|error| BaseError::invalid(format!("Invalid {label}: {error}")))
}

fn first_issue_error(issues: Vec<ValidationIssue>) -> BaseError {
    let message = issues
        .first()
        .map(|issue| issue.message.clone())
        .unwrap_or_else(|| "Invalid value".to_string());
    BaseError::with_issues("INVALID", message, issues)
}

pub fn parse_sync_policy_value(value: &Value) -> Result<SyncPolicy, BaseError> {
    let policy: SyncPolicy = parse_typed(value, "sync policy")?;
    let mut issues = Vec::new();
    validate_sync_policy_inner(&policy, "sync", &mut issues);
    if !issues.is_empty() {
        return Err(first_issue_error(issues));
    }
    Ok(policy)
}

pub fn parse_snapshot_policy_value(value: &Value) -> Result<SnapshotPolicy, BaseError> {
    let policy: SnapshotPolicy = parse_typed(value, "snapshot policy")?;
    let mut issues = Vec::new();
    validate_snapshot_policy_inner(&policy, "snapshot", &mut issues);
    if !issues.is_empty() {
        return Err(first_issue_error(issues));
    }
    Ok(policy)
}

pub fn parse_template_ref_value(value: &Value) -> Result<TemplateRef, BaseError> {
    let template: TemplateRef = parse_typed(value, "template reference")?;
    let mut issues = Vec::new();
    validate_template_ref_inner(&template, "template", &mut issues);
    if !issues.is_empty() {
        return Err(first_issue_error(issues));
    }
    Ok(template)
}

pub fn parse_device_value(value: &Value) -> Result<BaseDevice, BaseError> {
    let device: BaseDevice = parse_typed(value, "device")?;
    validate_device(&device)?;
    Ok(device)
}

pub fn validate_device(device: &BaseDevice) -> Result<(), BaseError> {
    let mut issues = Vec::new();
    validate_device_inner(device, "device", &mut issues);
    if issues.is_empty() {
        Ok(())
    } else {
        Err(first_issue_error(issues))
    }
}
