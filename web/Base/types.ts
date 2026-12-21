export type Platform = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'other';
export type ReplicaStatus = 'unknown' | 'ready' | 'syncing' | 'offline' | 'error';

export type BaseDevice = {
  id: string;
  name: string;
  platform: Platform;
  appVersion?: string;
  lastSeen?: number;
  capabilities: string[];
};

export type VaultReplica = {
  deviceId: string;
  path: string;
  role: ReplicaRole;
  enabled: boolean;
  lastSyncAt?: number;
  lastSyncError?: string;
  status: ReplicaStatus;
};

export type GitRemoteConfig = {
  provider: 'git';
  url: string;
  branch: string;
  authType?: string;
  accountLabel?: string;
};

export type WebdavRemoteConfig = {
  provider: 'webdav';
  url: string;
  root: string;
  authType?: string;
  accountLabel?: string;
};

export type S3RemoteConfig = {
  provider: 's3';
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  authType?: string;
  accountLabel?: string;
};

export type RemoteConfig = GitRemoteConfig | WebdavRemoteConfig | S3RemoteConfig;
export type SyncDirection = 'push' | 'pull' | 'bidirectional';
export type SyncTrigger = 'manual' | 'onOpen' | 'interval';
export type SyncConflict = 'keep-both' | 'manual';

export type SyncPolicy = {
  enabled: boolean;
  remote: RemoteConfig;
  direction: SyncDirection;
  trigger: SyncTrigger;
  intervalMinutes: number;
  conflict: SyncConflict;
  autoCommit: boolean;
  autoPush: boolean;
  maxDelete?: number;
  include: string[];
  exclude: string[];
};

export type SnapshotTarget =
  | { kind: 'local'; path: string }
  | {
      kind: 'webdav';
      url: string;
      root: string;
      authType: string;
      accountLabel?: string;
    }
  | {
      kind: 's3';
      endpoint: string;
      region: string;
      bucket: string;
      prefix: string;
      pathStyle: boolean;
      authType: string;
      accountLabel?: string;
    };

export type SnapshotPolicy = {
  enabled: boolean;
  beforeSync: boolean;
  encryption: 'age-passphrase';
  retention: { daily: number; weekly: number; monthly: number };
  target?: SnapshotTarget;
};

export type BackupPolicy = { snapshot: SnapshotPolicy };

export type BaseVault = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  schemaVersion: number;
  template?: { id: string; version: string };
  replicas: VaultReplica[];
  sync?: SyncPolicy;
  backup?: BackupPolicy;
  createdAt: number;
};

export type Base = {
  baseVersion: number;
  schemaVersion: number;
  createdAt: number;
  devices: BaseDevice[];
  vaults: BaseVault[];
  templates: unknown[];
};

export type BaseStoreStatus = {
  path: string;
  baseVersion: number;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  revision: string;
};

export type BaseDoctorReport = {
  ok: boolean;
  checks: Array<{ id: string; level: 'ok' | 'warn' | 'error'; message: string }>;
  base?: Base;
};

export type BaseSnapshot = {
  base: Base;
  status: BaseStoreStatus;
  doctor: BaseDoctorReport;
};

export type AddDeviceInput = {
  id: string;
  name: string;
  platform: Platform;
  appVersion?: string;
  capabilities?: string[];
};

export type AddVaultInput = {
  id: string;
  name: string;
  description?: string;
  path: string;
  deviceId: string;
  template?: unknown;
  sync?: unknown;
  snapshot?: unknown;
};

export type AddReplicaInput = {
  vaultId: string;
  deviceId: string;
  path: string;
  role?: ReplicaRole;
};

export type SyncVaultInput = {
  vaultId: string;
  deviceId?: string;
  dryRun?: boolean;
  passphrase?: string;
};

export type CreateSnapshotInput = {
  vaultId: string;
  deviceId?: string;
  passphrase: string;
};

export type ListSnapshotsInput = { vaultId: string; deviceId?: string };
export type RestoreSnapshotInput = {
  vaultId: string;
  deviceId?: string;
  name: string;
  passphrase: string;
};

export type SnapshotArtifact = {
  name: string;
  path: string;
  checksum: string;
  size: number;
  createdAt: number;
};

export type BaseSnapshotOutcome = {
  vaultId: string;
  deviceId: string;
  ok: boolean;
  artifact?: SnapshotArtifact;
  retention?: unknown;
  error?: { code: string; message: string };
  startedAt: number;
  finishedAt: number;
};

export type VaultSnapshotList = {
  vaultId: string;
  target: SnapshotTarget;
  artifacts: SnapshotArtifact[];
};

export type BaseSyncOutcome = {
  vaultId: string;
  deviceId: string;
  provider: 'git' | 'webdav' | 's3';
  dryRun: boolean;
  ok: boolean;
  plan?: {
    uploadCount: number;
    downloadCount: number;
    deleteCount: number;
    conflictCount: number;
    actions: unknown[];
  };
  report?: unknown;
  error?: { code: string; message: string };
  startedAt: number;
  finishedAt: number;
};

export type SecretStatus = { initialized: boolean; unlocked: boolean; path: string };

export type SecretMetadata = {
  id: string;
  name: string;
  scope: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  fieldNames: string[];
};

export type RevealedSecret = { id: string; fields: Record<string, string> };
export type BaseVaultListing = {
  base: { root: string; path: string; deviceId: string; createdAt: number };
  vaults: VaultSummary[];
};
