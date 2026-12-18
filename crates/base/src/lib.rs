pub mod doctor;
pub mod error;
pub mod git;
pub mod paths;
pub mod schema;
pub mod service;
pub mod snapshot;
pub mod store;
pub mod sync;
pub mod util;
pub mod validation;

pub use doctor::{BaseDoctorReport, DoctorCheck, diagnose_base};
pub use error::BaseError;
pub use git::{BaseGitInfo, BaseLinkMode, BaseLinkResult, link_base, read_base_git};
pub use schema::{
    BackupPolicy, Base, BaseDevice, BaseVault, ParsedBase, Platform, RemoteConfig, ReplicaRole,
    ReplicaStatus, SnapshotPolicy, SnapshotRetention, SnapshotTarget, SyncConflict, SyncDirection,
    SyncPolicy, SyncTrigger, TemplateRef, TemplateRegistryEntry, VaultReplica, parse_base_value,
    parse_device_value, parse_snapshot_policy_value, parse_sync_policy_value,
    parse_template_ref_value, validate_base_semantics,
};
pub use service::{
    AddDeviceInput, AddReplicaInput, AddVaultInput, BaseService, BaseSnapshot, CreateSnapshotInput,
    CreateSnapshotResult, JoinAssignmentResult, JoinDeviceInput, JoinDeviceResult,
    ListSnapshotsInput, RestoreSnapshotInput, RestoreSnapshotResult, SyncVaultInput,
    SyncVaultResult, UpdateBackupInput, UpdateSyncInput, VaultAssignment,
};
pub use snapshot::{
    BaseSnapshotOutcome, CreateSnapshotRequest, RunVaultSnapshotInput, SnapshotArtifact,
    SnapshotFile, SnapshotManifest, SnapshotOutcomeError, SnapshotRestoreReport,
    SnapshotRetentionPlan, VaultSnapshotList, list_snapshot_files, list_snapshots,
    plan_snapshot_retention, restore_snapshot, run_vault_snapshot, save_snapshot,
};
pub use store::{BaseStoreStatus, FileBaseStore, VerifyResult};
pub use sync::{
    BaseSyncOutcome, RemoteEntry, RemoteSyncAction, RemoteSyncPlan, RemoteSyncReport,
    RunVaultSyncInput, SyncOutcomeError, run_vault_sync,
};
pub use validation::{ValidationIssue, find_secret_like_keys};
