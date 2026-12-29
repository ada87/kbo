import { isTauri, tauriInvoke } from './platform';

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

export type CoreVaultInspect = {
  path: string;
  exists: boolean;
  isDirectory: boolean;
  empty: boolean;
  isCoreVault: boolean;
  manifest?: CoreVaultManifest;
};

export type CoreVaultSetupResult = {
  vaultId: string;
  name: string;
  path: string;
  restored: boolean;
};

export type DirectoryEntry = {
  name: string;
  path: string;
  hidden: boolean;
};

export type DirectoryCrumb = {
  name: string;
  path: string | null;
};

export type DirectoryRoot = {
  name: string;
  path: string;
};

export type DirectoryListing = {
  kind: 'roots' | 'directory';
  home: string;
  roots?: DirectoryRoot[];
  path?: string;
  crumbs?: DirectoryCrumb[];
  entries: DirectoryEntry[];
  truncated: boolean;
};

type SyncVaultResponse = {
  snapshot: BaseSnapshot;
  outcome: BaseSyncOutcome;
};

type CreateSnapshotResponse = {
  snapshot: BaseSnapshot;
  outcome: BaseSnapshotOutcome;
};

type UpdateSyncInput = { vaultId: string; sync: Record<string, unknown> };
type UpdateBackupInput = { vaultId: string; snapshot: Record<string, unknown> };

type SaveSecretInput = {
  id: string;
  name: string;
  scope?: string;
  fields: Record<string, string>;
  notes?: string;
};

interface BaseApi {
  load(): Promise<BaseSnapshot>;
  addDevice(input: AddDeviceInput): Promise<BaseSnapshot>;
  addVault(input: AddVaultInput): Promise<BaseSnapshot>;
  addReplica(input: AddReplicaInput): Promise<BaseSnapshot>;
  updateSync(input: UpdateSyncInput): Promise<BaseSnapshot>;
  updateBackup(input: UpdateBackupInput): Promise<BaseSnapshot>;
  syncVault(input: SyncVaultInput): Promise<SyncVaultResponse>;
  createSnapshot(input: CreateSnapshotInput): Promise<CreateSnapshotResponse>;
  listSnapshots(input: ListSnapshotsInput): Promise<VaultSnapshotList>;
  restoreSnapshot(input: RestoreSnapshotInput): Promise<{ snapshot: BaseSnapshot; report: unknown }>;
  secretStatus(): Promise<SecretStatus>;
  secretInit(passphrase: string, remember?: boolean): Promise<SecretStatus>;
  secretUnlock(passphrase: string, remember?: boolean): Promise<SecretStatus>;
  secretLock(): Promise<SecretStatus>;
  listSecrets(): Promise<SecretMetadata[]>;
  saveSecret(input: SaveSecretInput): Promise<SecretMetadata>;
  removeSecret(id: string): Promise<void>;
  revealSecret(id: string): Promise<RevealedSecret>;
  listVaults(): Promise<BaseVaultListing>;
  listRecentDocuments(limit?: number, vaultId?: string): Promise<BaseDocumentSummary[]>;
  searchDocuments(query: string, limit?: number, vaultId?: string): Promise<BaseDocumentSummary[]>;
  readDocument(id: string, vaultId?: string): Promise<BaseDocumentContent>;
  aiStatus(): Promise<AiStatus>;
  aiProfiles(): Promise<AiProfileSummary[]>;
  aiSaveProfile(input: AiProfileInput): Promise<AiProfileSummary>;
  aiSetDefaultProfile(id: string): Promise<void>;
  aiRemoveProfile(id: string): Promise<void>;
  aiTestProfile(id: string): Promise<AiTestResult>;
  aiTestDraft(input: AiDraftInput): Promise<AiTestResult>;
  aiModelsDraft(input: AiDraftInput): Promise<AiModelsResult>;
  aiModels(id: string): Promise<AiModelsResult>;
  aiSessions(): Promise<AiSessionSummary[]>;
  aiSession(id: string): Promise<AiSession>;
  aiDeleteSession(id: string): Promise<void>;
  uiPrefs(): Promise<UiPrefs>;
  uiUpdatePrefs(patch: Partial<UiPrefs> & { lastVaultId?: string | null }): Promise<UiPrefs>;
  uiSetVaultMode(vaultId: string, mode: OpenMode): Promise<UiPrefs>;
  uiMarkOpened(vaultId: string, mode?: OpenMode): Promise<UiPrefs>;
  listMaterials(): Promise<MaterialSummary[]>;
  addMaterial(input: MaterialInput): Promise<MaterialSummary>;
  updateMaterial(id: string, patch: MaterialPatch): Promise<MaterialSummary>;
  removeMaterial(id: string): Promise<void>;
  addons(): Promise<Addons>;
  setAddons(patch: Partial<Record<keyof Addons['enabled'], boolean>>): Promise<Addons>;
  secureEnable(passphrase: string): Promise<SecretStatus>;
  secureDisable(): Promise<void>;
  secureChangePassphrase(current: string, next: string): Promise<SecretStatus>;
  startup(): Promise<StartupState>;
  listDirectories(path?: string): Promise<DirectoryListing>;
  coreVaultInspect(path?: string): Promise<CoreVaultInspect>;
  coreVaultSetup(path?: string): Promise<CoreVaultSetupResult>;
  detectVault(path: string): Promise<DirectoryInfo>;
  baseGit(): Promise<{ isGitRepo: boolean; remote?: string; branch?: string }>;
  linkBase(
    url: string,
    branch?: string,
    mode?: 'auto' | 'create' | 'restore' | 'local' | 'merge',
  ): Promise<{ isGitRepo: boolean; remote?: string; branch?: string; pushed: boolean; restored: boolean; error?: string; needsChoice?: boolean; localVaults?: number; remoteVaults?: number }>;
  doctor(): Promise<BaseSnapshot>;
}

type Send = <T>(action: string, payload?: unknown) => Promise<T>;

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Base API HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function docsUrl(action: string, payload: unknown): string | undefined {
  const input = (payload ?? {}) as {
    id?: string;
    query?: string;
    limit?: number;
    vaultId?: string;
  };
  const vault: Record<string, string> = input.vaultId ? { vaultId: input.vaultId } : {};
  switch (action) {
    case 'docsVaults':
      return '/api/docs/vaults';
    case 'docsRecent':
      return `/api/docs/recent?${new URLSearchParams({
        limit: String(input.limit ?? 20),
        ...vault,
      })}`;
    case 'docsSearch':
      return `/api/docs/search?${new URLSearchParams({
        q: input.query ?? '',
        limit: String(input.limit ?? 20),
        ...vault,
      })}`;
    case 'docsRead':
      return `/api/docs/read?${new URLSearchParams({ id: input.id ?? '', ...vault })}`;
    default:
      return undefined;
  }
}

function httpSend(): Send {
  return <T>(action: string, payload?: unknown): Promise<T> => {
    if (action === 'snapshot') return fetch('/api/base').then(readJson<T>);
    const url = docsUrl(action, payload);
    if (url) return fetch(url).then(readJson<T>);
    return fetch('/api/base', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload }),
    }).then(readJson<T>);
  };
}

function tauriSend(): Send {
  return <T>(action: string, payload?: unknown): Promise<T> =>
    tauriInvoke<T>('base_call', { action, payload: payload ?? null });
}

function createApi(send: Send): BaseApi {
  return {
    load: () => send('snapshot'),
    addDevice: (input) => send('addDevice', input),
    addVault: (input) => send('addVault', input),
    addReplica: (input) => send('addReplica', input),
    updateSync: (input) => send('updateSync', input),
    updateBackup: (input) => send('updateBackup', input),
    syncVault: (input) => send('sync', input),
    createSnapshot: (input) => send('createSnapshot', input),
    listSnapshots: (input) => send('listSnapshots', input),
    restoreSnapshot: (input) => send('restoreSnapshot', input),
    secretStatus: () => send('secretStatus'),
    secretInit: (passphrase, remember) => send('secretInit', { passphrase, remember }),
    secretUnlock: (passphrase, remember) => send('secretUnlock', { passphrase, remember }),
    secretLock: () => send('secretLock'),
    listSecrets: () => send('listSecrets'),
    saveSecret: (input) => send('saveSecret', input),
    removeSecret: (id) => send('removeSecret', { id }),
    revealSecret: (id) => send('revealSecret', { id }),
    listVaults: () => send('docsVaults'),
    listRecentDocuments: (limit, vaultId) => send('docsRecent', { limit, vaultId }),
    searchDocuments: (query, limit, vaultId) => send('docsSearch', { query, limit, vaultId }),
    readDocument: (id, vaultId) => send('docsRead', { id, vaultId }),
    aiStatus: () => send('aiStatus'),
    aiProfiles: () => send('aiProfiles'),
    aiSaveProfile: (input) => send('aiSaveProfile', input),
    aiSetDefaultProfile: (id) => send('aiSetDefaultProfile', { id }),
    aiRemoveProfile: (id) => send('aiRemoveProfile', { id }),
    aiTestProfile: (id) => send('aiTestProfile', { id }),
    aiTestDraft: (input) => send('aiTestDraft', input),
    aiModelsDraft: (input) => send('aiModelsDraft', input),
    aiModels: (id) => send('aiModels', { id }),
    aiSessions: () => send('aiSessions'),
    aiSession: (id) => send('aiSession', { id }),
    aiDeleteSession: (id) => send('aiDeleteSession', { id }),
    uiPrefs: () => send('uiPrefs'),
    uiUpdatePrefs: (patch) => send('uiUpdatePrefs', patch),
    uiSetVaultMode: (vaultId, mode) => send('uiSetVaultMode', { vaultId, mode }),
    uiMarkOpened: (vaultId, mode) => send('uiMarkOpened', { vaultId, mode }),
    listMaterials: () => send('materials'),
    addMaterial: (input) => send('materialsAdd', input),
    updateMaterial: (id, patch) => send('materialsUpdate', { ...patch, id }),
    removeMaterial: (id) => send('materialsRemove', { id }),
    addons: () => send('addons'),
    setAddons: (patch) => send('addonsSet', patch),
    secureEnable: (passphrase) => send('secureEnable', { passphrase }),
    secureDisable: () => send('secureDisable'),
    secureChangePassphrase: (current, next) => send('secureChangePassphrase', { current, next }),
    startup: () => send('startup'),
    listDirectories: (path) => send('dirList', path ? { path } : {}),
    coreVaultInspect: (path) => send('coreVaultInspect', path ? { path } : {}),
    coreVaultSetup: (path) => send('coreVaultSetup', path ? { path } : {}),
    detectVault: (path) => send('vaultDetect', { path }),
    baseGit: () => send('baseGit'),
    linkBase: (url, branch, mode) => send('baseLink', { url, branch, mode }),
    doctor: () => send('doctor'),
  };
}

export const API: BaseApi = createApi(isTauri() ? tauriSend() : httpSend());

export function canRememberSecrets(): boolean {
  return isTauri();
}

