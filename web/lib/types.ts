export type OpenMode = 'reader' | 'agent' | 'workspace';

export type UiPrefs = {
  version: 1;
  lastVaultId?: string;
  vaultModes: Record<string, OpenMode>;
  firstRunDone?: boolean;
  keybindings?: Record<string, string[]>;
};

export type AddonId = 'secure' | 'materials' | 'clipboard' | 'inbox';

export type Addons = {
  version: 1;
  enabled: Record<AddonId, boolean>;
};

export type Platform = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'other';
export type ReplicaRole = 'primary' | 'replica' | 'readonly' | 'archive';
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

export type StartupState = {
  lastVaultId?: string;
  vaultCount: number;
  deviceId?: string;
  baseRemote?: string;
};

export type VaultSummary = {
  id: string;
  name: string;
  description: string;
  path: string;
  role: ReplicaRole;
  available: boolean;
};

export type BaseVaultListing = {
  base: { root: string; path: string; deviceId: string; createdAt: number };
  vaults: VaultSummary[];
};

export type DocumentSummary = {
  id: string;
  title: string;
  path: string;
  size: number;
  updatedAt: number;
  tags: string[];
  excerpt: string;
};

export type DocumentContent = DocumentSummary & { createdAt: number; content: string };

export type BaseDocumentSummary = DocumentSummary & {
  vaultId: string;
  vaultName: string;
};

export type BaseDocumentContent = DocumentContent & {
  vaultId: string;
  vaultName: string;
};

export type DirectoryInfo = {
  path: string;
  name: string;
  exists: boolean;
  isDirectory: boolean;
  isGitRepo: boolean;
  gitRemote?: string;
  gitBranch?: string;
  fileCount: number;
  markdownCount: number;
  empty: boolean;
};

export type MaterialKind = 'folder' | 'code' | 'env';
export type MaterialVariable = { name: string; purpose: string };
export type MaterialInput = {
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  enabled?: boolean;
  exclude?: string[];
};
export type MaterialPatch = Partial<MaterialInput>;
export type MaterialSummary = {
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

export type AiMode = 'openai' | 'anthropic';

export type AiPreset = {
  id: string;
  label: string;
  mode: AiMode;
  baseUrl: string;
  defaultModel?: string;
};

export type AiProfile = {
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

export type AiProfileSummary = AiProfile & { keyState: 'ready' | 'missing' };

export type AiProfileInput = {
  id?: string;
  label: string;
  preset?: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools?: boolean;
  apiKey?: string;
};

export type AiDraftInput = {
  preset?: string;
  label?: string;
  mode: AiMode;
  baseUrl: string;
  model: string;
  tools?: boolean;
  apiKey: string;
};

export type AiUsage = { inputTokens: number; outputTokens: number };

export type AiScope =
  | { type: 'all' }
  | { type: 'vault'; vaultId: string }
  | { type: 'doc'; vaultId: string; path: string };

export type AiMessagePart =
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

export type AiChatMessage = {
  id: string;
  role: string;
  parts: AiMessagePart[];
  createdAt: number;
  error?: string;
};

export type AiSession = {
  id: string;
  title: string;
  scope: AiScope;
  profileId: string;
  createdAt: number;
  updatedAt: number;
  usage: AiUsage;
  messages: AiChatMessage[];
};

export type AiSessionSummary = {
  id: string;
  title: string;
  scope: AiScope;
  profileId: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  usage: AiUsage;
};

export type AiStatus = {
  keyStore: 'os' | 'session';
  keyStoreAvailable: boolean;
  profileCount: number;
  defaultProfileId?: string;
  aiFile: string;
  sessionDir: string;
};

export type AiChatRequest = {
  sessionId?: string;
  profileId?: string;
  text: string;
  scope?: AiScope;
};

export type AiEvent =
  | { type: 'start'; session: AiSessionSummary; messageId: string }
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'tool-start'; callId: string; name: string; input: unknown }
  | { type: 'tool-result'; callId: string; ok: boolean; preview: string }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'done'; session: AiSession }
  | { type: 'aborted'; session: AiSession }
  | { type: 'error'; message: string };

export type AiTestResult = {
  ok: boolean;
  latencyMs: number;
  model: string;
  message?: string;
};

export type AiModelsResult = { ids: string[]; cached: boolean };

export const AI_PRESETS: AiPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    mode: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'opencode-go',
    label: 'OpenCode Go',
    mode: 'openai',
    baseUrl: 'https://opencode.ai/zen/go/v1',
  },
  {
    id: 'opencode',
    label: 'OpenCode Zen',
    mode: 'openai',
    baseUrl: 'https://opencode.ai/zen/v1',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    mode: 'openai',
    baseUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    mode: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    mode: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  {
    id: 'moonshot',
    label: 'Moonshot / Kimi',
    mode: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
  },
  {
    id: 'glm',
    label: '智谱 GLM',
    mode: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    mode: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    mode: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
  },
  {
    id: 'custom',
    label: '自定义',
    mode: 'openai',
    baseUrl: '',
  },
];

export function findPreset(id: string): AiPreset | undefined {
  return AI_PRESETS.find((preset) => preset.id === id);
}
