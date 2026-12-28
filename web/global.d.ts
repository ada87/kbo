declare const __APP_VERSION__: string;

declare module '*.css';

// Shared app and domain types. Component props and method-local types stay in their own files.

declare type OpenMode = 'reader' | 'agent' | 'workspace';

declare type UiPrefs = {
  version: 1;
  lastVaultId?: string;
  vaultModes: Record<string, OpenMode>;
  firstRunDone?: boolean;
  keybindings?: Record<string, string[]>;
};

declare type AddonId = 'secure' | 'materials' | 'clipboard' | 'inbox';

declare type Addons = {
  version: 1;
  enabled: Record<AddonId, boolean>;
};

declare type StartupState = {
  lastVaultId?: string;
  vaultCount: number;
  deviceId?: string;
  baseRemote?: string;
  defaultCoreVaultPath: string;
};

declare type CoreVaultManifest = {
  version: number;
  tag: string;
  id: string;
  name: string;
  description: string;
  createdAt: number;
};

declare type ReplicaRole = 'primary' | 'replica' | 'readonly' | 'archive';

declare type VaultSummary = {
  id: string;
  name: string;
  description: string;
  path: string;
  role: ReplicaRole;
  available: boolean;
};

declare type BaseDocumentSummary = {
  id: string;
  title: string;
  path: string;
  size: number;
  updatedAt: number;
  tags: string[];
  excerpt: string;
  vaultId: string;
  vaultName: string;
};

declare type BaseDocumentContent = BaseDocumentSummary & {
  createdAt: number;
  content: string;
};

// Base domain and API contracts

declare type Platform = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'other';
declare type ReplicaStatus = 'unknown' | 'ready' | 'syncing' | 'offline' | 'error';

declare type BaseDevice = {
  id: string;
  name: string;
  platform: Platform;
  appVersion?: string;
  lastSeen?: number;
  capabilities: string[];
};

declare type VaultReplica = {
  deviceId: string;
  path: string;
  role: ReplicaRole;
  enabled: boolean;
  lastSyncAt?: number;
  lastSyncError?: string;
  status: ReplicaStatus;
};

declare type GitRemoteConfig = {
  provider: 'git';
  url: string;
  branch: string;
  authType?: string;
  accountLabel?: string;
};

declare type WebdavRemoteConfig = {
  provider: 'webdav';
  url: string;
  root: string;
  authType?: string;
  accountLabel?: string;
};

declare type S3RemoteConfig = {
  provider: 's3';
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  authType?: string;
  accountLabel?: string;
};

declare type RemoteConfig = GitRemoteConfig | WebdavRemoteConfig | S3RemoteConfig;
declare type SyncDirection = 'push' | 'pull' | 'bidirectional';
declare type SyncTrigger = 'manual' | 'onOpen' | 'interval';
declare type SyncConflict = 'keep-both' | 'manual';

declare type SyncPolicy = {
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

declare type SnapshotTarget =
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

declare type SnapshotPolicy = {
  enabled: boolean;
  beforeSync: boolean;
  encryption: 'age-passphrase';
  retention: { daily: number; weekly: number; monthly: number };
  target?: SnapshotTarget;
};

declare type BackupPolicy = { snapshot: SnapshotPolicy };

declare type BaseVault = {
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

declare type Base = {
  baseVersion: number;
  schemaVersion: number;
  createdAt: number;
  devices: BaseDevice[];
  vaults: BaseVault[];
  templates: unknown[];
};

declare type BaseStoreStatus = {
  path: string;
  baseVersion: number;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  revision: string;
};

declare type BaseDoctorReport = {
  ok: boolean;
  checks: Array<{ id: string; level: 'ok' | 'warn' | 'error'; message: string }>;
  base?: Base;
};

declare type BaseSnapshot = {
  base: Base;
  status: BaseStoreStatus;
  doctor: BaseDoctorReport;
};

declare type AddDeviceInput = {
  id: string;
  name: string;
  platform: Platform;
  appVersion?: string;
  capabilities?: string[];
};

declare type AddVaultInput = {
  id: string;
  name: string;
  description?: string;
  path: string;
  deviceId: string;
  template?: unknown;
  sync?: unknown;
  snapshot?: unknown;
};

declare type AddReplicaInput = {
  vaultId: string;
  deviceId: string;
  path: string;
  role?: ReplicaRole;
};

declare type SyncVaultInput = {
  vaultId: string;
  deviceId?: string;
  dryRun?: boolean;
  passphrase?: string;
};

declare type CreateSnapshotInput = {
  vaultId: string;
  deviceId?: string;
  passphrase: string;
};

declare type ListSnapshotsInput = { vaultId: string; deviceId?: string };

declare type RestoreSnapshotInput = {
  vaultId: string;
  deviceId?: string;
  name: string;
  passphrase: string;
};

declare type SnapshotArtifact = {
  name: string;
  path: string;
  checksum: string;
  size: number;
  createdAt: number;
};

declare type BaseSnapshotOutcome = {
  vaultId: string;
  deviceId: string;
  ok: boolean;
  artifact?: SnapshotArtifact;
  retention?: unknown;
  error?: { code: string; message: string };
  startedAt: number;
  finishedAt: number;
};

declare type VaultSnapshotList = {
  vaultId: string;
  target: SnapshotTarget;
  artifacts: SnapshotArtifact[];
};

declare type BaseSyncOutcome = {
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

declare type SecretStatus = { initialized: boolean; unlocked: boolean; path: string };

declare type SecretMetadata = {
  id: string;
  name: string;
  scope: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  fieldNames: string[];
};

declare type RevealedSecret = { id: string; fields: Record<string, string> };

declare type BaseVaultListing = {
  base: { root: string; path: string; deviceId: string; createdAt: number };
  vaults: VaultSummary[];
};

// Materials

declare type MaterialKind = 'folder' | 'code' | 'env';
declare type MaterialVariable = { name: string; purpose: string };

declare type MaterialInput = {
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  enabled?: boolean;
  exclude?: string[];
};

declare type MaterialPatch = Partial<MaterialInput>;

declare type MaterialSummary = {
  id: string;
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  enabled: boolean;
  available: boolean;
  fileCount: number;
  truncated: boolean;
};

// AI

declare type AiMode = 'openai' | 'anthropic';

declare type AiPreset = {
  id: string;
  label: string;
  mode: AiMode;
  baseUrl: string;
  defaultModel?: string;
};

declare type AiProfile = {
  id: string;
  label: string;
  preset: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools: boolean;
  createdAt: number;
  updatedAt: number;
};

declare type AiProfileSummary = AiProfile & { keyState: 'ready' | 'missing' };

declare type AiProfileInput = {
  id?: string;
  label: string;
  preset?: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools?: boolean;
  apiKey?: string;
};

declare type AiDraftInput = {
  preset?: string;
  label?: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools?: boolean;
  apiKey: string;
};

declare type AiUsage = { inputTokens: number; outputTokens: number };

declare type AiScope =
  | { type: 'all' }
  | { type: 'vault'; vaultId: string }
  | { type: 'doc'; vaultId: string; path: string };

declare type AiMessagePart =
  | { type: 'text'; text: string; state?: string }
  | { type: 'reasoning'; text: string; state?: string }
  | {
      type: `tool-${string}`;
      toolCallId?: string;
      state?: string;
      input?: unknown;
      output?: unknown;
      errorText?: string;
    };

declare type AiChatMessage = {
  id: string;
  role: string;
  parts: AiMessagePart[];
  createdAt: number;
  error?: string;
};

declare type AiSession = {
  id: string;
  title: string;
  scope: AiScope;
  profileId: string;
  createdAt: number;
  updatedAt: number;
  usage: AiUsage;
  messages: AiChatMessage[];
};

declare type AiSessionSummary = {
  id: string;
  title: string;
  scope: AiScope;
  profileId: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  usage: AiUsage;
};

declare type AiStatus = {
  keyStore: 'os' | 'session';
  keyStoreAvailable: boolean;
  profileCount: number;
  defaultProfileId?: string;
  aiFile: string;
  sessionDir: string;
};

declare type AiChatRequest = {
  sessionId?: string;
  profileId?: string;
  text: string;
  scope?: AiScope;
};

declare type AiEvent =
  | { type: 'start'; session: AiSessionSummary; messageId: string }
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'tool-start'; callId: string; name: string; input: unknown }
  | { type: 'tool-result'; callId: string; ok: boolean; preview: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'done'; session: AiSession }
  | { type: 'aborted'; session: AiSession }
  | { type: 'error'; message: string };

declare type AiTestResult = {
  ok: boolean;
  latencyMs: number;
  model: string;
  message?: string;
};

declare type AiModelsResult = { ids: string[]; cached: boolean };
