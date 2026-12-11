import type {
  AddDeviceInput,
  AddReplicaInput,
  AddVaultInput,
  BaseSnapshot,
  CreateSnapshotInput,
  CreateSnapshotResult,
  ListSnapshotsInput,
  RestoreSnapshotInput,
  RestoreSnapshotResult,
  SyncVaultInput,
  UpdateBackupInput,
  UpdateSyncInput,
} from '../service';
import type { VaultSnapshotList } from '../snapshot';
import type { BaseGitInfo, BaseLinkResult } from '../git';
import type { DirectoryInfo } from '../../vault/detect';
import type { BaseSyncOutcome } from '../sync';
import type {
  RevealedSecret,
  SaveSecretInput,
  SecretStatus,
} from '../../secrets/session';
import type { SecretMetadata } from '../../secrets/store';
import type {
  BaseDocumentContent,
  BaseDocumentSummary,
  BaseVaultListing,
} from '../../vault/baseDocumentStore';
import type {
  AiDraftInput,
  AiModelsResult,
  AiProfileInput,
  AiProfileSummary,
  AiSession,
  AiSessionSummary,
  AiStatus,
  AiTestResult,
} from '../../ai/types';
import type { OpenMode, UiPrefs, UiPrefsPatch } from '../../ui/prefs';
import type { Addons, AddonsPatch } from '../../addons/types';
import type { StartupState } from '../dispatch';
import type {
  MaterialInput,
  MaterialPatch,
  MaterialSummary,
} from '../../materials/types';

export type SyncVaultResponse = {
  snapshot: BaseSnapshot;
  outcome: BaseSyncOutcome;
};

export type BaseBridge = {
  call(action: string, payload?: unknown): Promise<unknown>;
};

function baseBridge(): BaseBridge | undefined {
  return typeof window === 'undefined' ? undefined : (window.KBO?.base as BaseBridge | undefined);
}

export interface BaseApi {
  load(): Promise<BaseSnapshot>;
  addDevice(input: AddDeviceInput): Promise<BaseSnapshot>;
  addVault(input: AddVaultInput): Promise<BaseSnapshot>;
  addReplica(input: AddReplicaInput): Promise<BaseSnapshot>;
  updateSync(input: UpdateSyncInput): Promise<BaseSnapshot>;
  updateBackup(input: UpdateBackupInput): Promise<BaseSnapshot>;
  syncVault(input: SyncVaultInput): Promise<SyncVaultResponse>;
  createSnapshot(input: CreateSnapshotInput): Promise<CreateSnapshotResult>;
  listSnapshots(input: ListSnapshotsInput): Promise<VaultSnapshotList>;
  restoreSnapshot(input: RestoreSnapshotInput): Promise<RestoreSnapshotResult>;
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
  searchDocuments(
    query: string,
    limit?: number,
    vaultId?: string,
  ): Promise<BaseDocumentSummary[]>;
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
  uiUpdatePrefs(patch: UiPrefsPatch): Promise<UiPrefs>;
  uiSetVaultMode(vaultId: string, mode: OpenMode): Promise<UiPrefs>;
  uiMarkOpened(vaultId: string, mode?: OpenMode): Promise<UiPrefs>;
  listMaterials(): Promise<MaterialSummary[]>;
  addMaterial(input: MaterialInput): Promise<MaterialSummary>;
  updateMaterial(id: string, patch: MaterialPatch): Promise<MaterialSummary>;
  removeMaterial(id: string): Promise<void>;
  addons(): Promise<Addons>;
  setAddons(patch: AddonsPatch): Promise<Addons>;
  secureEnable(passphrase: string): Promise<SecretStatus>;
  secureDisable(): Promise<void>;
  secureChangePassphrase(current: string, next: string): Promise<SecretStatus>;
  startup(): Promise<StartupState>;
  detectVault(path: string): Promise<DirectoryInfo>;
  baseGit(): Promise<BaseGitInfo>;
  linkBase(url: string, branch?: string, mode?: 'auto' | 'create' | 'restore' | 'local' | 'merge'): Promise<BaseLinkResult>;
  doctor(): Promise<BaseSnapshot>;
}

type Action =
  | { action: 'addDevice'; payload: AddDeviceInput }
  | { action: 'addVault'; payload: AddVaultInput }
  | { action: 'addReplica'; payload: AddReplicaInput }
  | { action: 'updateSync'; payload: UpdateSyncInput }
  | { action: 'updateBackup'; payload: UpdateBackupInput }
  | { action: 'sync'; payload: SyncVaultInput }
  | { action: 'createSnapshot'; payload: CreateSnapshotInput }
  | { action: 'listSnapshots'; payload: ListSnapshotsInput }
  | { action: 'restoreSnapshot'; payload: RestoreSnapshotInput }
  | { action: 'secretStatus'; payload?: undefined }
  | { action: 'secretInit'; payload: { passphrase: string; remember?: boolean } }
  | { action: 'secretUnlock'; payload: { passphrase: string; remember?: boolean } }
  | { action: 'secretLock'; payload?: undefined }
  | { action: 'listSecrets'; payload?: undefined }
  | { action: 'saveSecret'; payload: SaveSecretInput }
  | { action: 'removeSecret'; payload: { id: string } }
  | { action: 'revealSecret'; payload: { id: string } }
  | { action: 'docsVaults'; payload?: undefined }
  | { action: 'docsRecent'; payload: { limit?: number; vaultId?: string } }
  | {
    action: 'docsSearch';
    payload: { query: string; limit?: number; vaultId?: string };
  }
  | { action: 'docsRead'; payload: { id: string; vaultId?: string } }
  | { action: 'aiStatus'; payload?: undefined }
  | { action: 'aiProfiles'; payload?: undefined }
  | { action: 'aiSaveProfile'; payload: AiProfileInput }
  | { action: 'aiSetDefaultProfile'; payload: { id: string } }
  | { action: 'aiRemoveProfile'; payload: { id: string } }
  | { action: 'aiTestProfile'; payload: { id: string } }
  | { action: 'aiTestDraft'; payload: AiDraftInput }
  | { action: 'aiModelsDraft'; payload: AiDraftInput }
  | { action: 'aiModels'; payload: { id: string } }
  | { action: 'aiSessions'; payload?: undefined }
  | { action: 'aiSession'; payload: { id: string } }
  | { action: 'aiDeleteSession'; payload: { id: string } }
  | { action: 'uiPrefs'; payload?: undefined }
  | { action: 'uiUpdatePrefs'; payload: UiPrefsPatch }
  | { action: 'uiSetVaultMode'; payload: { vaultId: string; mode: OpenMode } }
  | { action: 'uiMarkOpened'; payload: { vaultId: string; mode?: OpenMode } }
  | { action: 'materials'; payload?: undefined }
  | { action: 'materialsAdd'; payload: MaterialInput }
  | { action: 'materialsUpdate'; payload: MaterialPatch & { id: string } }
  | { action: 'materialsRemove'; payload: { id: string } }
  | { action: 'addons'; payload?: undefined }
  | { action: 'addonsSet'; payload: AddonsPatch }
  | { action: 'secureEnable'; payload: { passphrase: string } }
  | { action: 'secureDisable'; payload?: undefined }
  | { action: 'secureChangePassphrase'; payload: { current: string; next: string } }
  | { action: 'startup'; payload?: undefined }
  | { action: 'vaultDetect'; payload: { path: string } }
  | { action: 'baseGit'; payload?: undefined }
  | { action: 'baseLink'; payload: { url: string; branch?: string } }
  | { action: 'doctor'; payload?: undefined };

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Base API HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function createBaseHttpApi(baseUrl = '/api/base'): BaseApi {
  const send = async <T>(body: Action): Promise<T> =>
    readJson<T>(
      await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );

  return {
    load: async () => readJson<BaseSnapshot>(await fetch(baseUrl)),
    addDevice: (input) => send({ action: 'addDevice', payload: input }),
    addVault: (input) => send({ action: 'addVault', payload: input }),
    addReplica: (input) => send({ action: 'addReplica', payload: input }),
    updateSync: (input) => send({ action: 'updateSync', payload: input }),
    updateBackup: (input) => send({ action: 'updateBackup', payload: input }),
    syncVault: (input) => send({ action: 'sync', payload: input }),
    createSnapshot: (input) => send({ action: 'createSnapshot', payload: input }),
    listSnapshots: (input) => send({ action: 'listSnapshots', payload: input }),
    restoreSnapshot: (input) => send({ action: 'restoreSnapshot', payload: input }),
    secretStatus: () => send({ action: 'secretStatus' }),
    secretInit: (passphrase, remember) =>
      send({ action: 'secretInit', payload: { passphrase, ...(remember ? { remember } : {}) } }),
    secretUnlock: (passphrase, remember) =>
      send({ action: 'secretUnlock', payload: { passphrase, ...(remember ? { remember } : {}) } }),
    secretLock: () => send({ action: 'secretLock' }),
    listSecrets: () => send({ action: 'listSecrets' }),
    saveSecret: (input) => send({ action: 'saveSecret', payload: input }),
    removeSecret: (id) => send({ action: 'removeSecret', payload: { id } }),
    revealSecret: (id) => send({ action: 'revealSecret', payload: { id } }),
    listVaults: async () =>
      readJson<BaseVaultListing>(await fetch('/api/docs/vaults')),
    listRecentDocuments: async (limit = 20, vaultId) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (vaultId) params.set('vaultId', vaultId);
      return readJson<BaseDocumentSummary[]>(await fetch(`/api/docs/recent?${params}`));
    },
    searchDocuments: async (query, limit = 20, vaultId) => {
      const params = new URLSearchParams({ q: query, limit: String(limit) });
      if (vaultId) params.set('vaultId', vaultId);
      return readJson<BaseDocumentSummary[]>(await fetch(`/api/docs/search?${params}`));
    },
    readDocument: async (id, vaultId) => {
      const params = new URLSearchParams({ id });
      if (vaultId) params.set('vaultId', vaultId);
      return readJson<BaseDocumentContent>(await fetch(`/api/docs/read?${params}`));
    },
    aiStatus: () => send({ action: 'aiStatus' }),
    aiProfiles: () => send({ action: 'aiProfiles' }),
    aiSaveProfile: (input) => send({ action: 'aiSaveProfile', payload: input }),
    aiSetDefaultProfile: (id) =>
      send({ action: 'aiSetDefaultProfile', payload: { id } }),
    aiRemoveProfile: (id) => send({ action: 'aiRemoveProfile', payload: { id } }),
    aiTestProfile: (id) => send({ action: 'aiTestProfile', payload: { id } }),
    aiTestDraft: (input) => send({ action: 'aiTestDraft', payload: input }),
    aiModelsDraft: (input) => send({ action: 'aiModelsDraft', payload: input }),
    aiModels: (id) => send({ action: 'aiModels', payload: { id } }),
    aiSessions: () => send({ action: 'aiSessions' }),
    aiSession: (id) => send({ action: 'aiSession', payload: { id } }),
    aiDeleteSession: (id) => send({ action: 'aiDeleteSession', payload: { id } }),
    uiPrefs: () => send({ action: 'uiPrefs' }),
    uiUpdatePrefs: (patch) => send({ action: 'uiUpdatePrefs', payload: patch }),
    uiSetVaultMode: (vaultId, mode) =>
      send({ action: 'uiSetVaultMode', payload: { vaultId, mode } }),
    uiMarkOpened: (vaultId, mode) =>
      send({ action: 'uiMarkOpened', payload: { vaultId, ...(mode ? { mode } : {}) } }),
    listMaterials: () => send({ action: 'materials' }),
    addMaterial: (input) => send({ action: 'materialsAdd', payload: input }),
    updateMaterial: (id, patch) => send({ action: 'materialsUpdate', payload: { ...patch, id } }),
    removeMaterial: (id) => send({ action: 'materialsRemove', payload: { id } }),
    addons: () => send({ action: 'addons' }),
    setAddons: (patch) => send({ action: 'addonsSet', payload: patch }),
    secureEnable: (passphrase) => send({ action: 'secureEnable', payload: { passphrase } }),
    secureDisable: () => send({ action: 'secureDisable' }),
    secureChangePassphrase: (current, next) =>
      send({ action: 'secureChangePassphrase', payload: { current, next } }),
    startup: () => send({ action: 'startup' }),
    detectVault: (path) => send({ action: 'vaultDetect', payload: { path } }),
    baseGit: () => send({ action: 'baseGit' }),
    linkBase: (url, branch, mode) =>
      send({ action: 'baseLink', payload: { url, ...(branch ? { branch } : {}), ...(mode ? { mode } : {}) } }),
    doctor: () => send({ action: 'doctor' }),
  };
}

function createIpcApi(bridge: BaseBridge): BaseApi {
  const call = <T>(action: string, payload?: unknown): Promise<T> =>
    bridge.call(action, payload) as Promise<T>;

  return {
    load: () => call<BaseSnapshot>('snapshot'),
    addDevice: (input) => call('addDevice', input),
    addVault: (input) => call('addVault', input),
    addReplica: (input) => call('addReplica', input),
    updateSync: (input) => call('updateSync', input),
    updateBackup: (input) => call('updateBackup', input),
    syncVault: (input) => call('sync', input),
    createSnapshot: (input) => call('createSnapshot', input),
    listSnapshots: (input) => call('listSnapshots', input),
    restoreSnapshot: (input) => call('restoreSnapshot', input),
    secretStatus: () => call('secretStatus'),
    secretInit: (passphrase, remember) =>
      call('secretInit', { passphrase, ...(remember ? { remember } : {}) }),
    secretUnlock: (passphrase, remember) =>
      call('secretUnlock', { passphrase, ...(remember ? { remember } : {}) }),
    secretLock: () => call('secretLock'),
    listSecrets: () => call('listSecrets'),
    saveSecret: (input) => call('saveSecret', input),
    removeSecret: (id) => call('removeSecret', { id }),
    revealSecret: (id) => call('revealSecret', { id }),
    listVaults: () => call('docsVaults'),
    listRecentDocuments: (limit, vaultId) => call('docsRecent', { limit, vaultId }),
    searchDocuments: (query, limit, vaultId) =>
      call('docsSearch', { query, limit, vaultId }),
    readDocument: (id, vaultId) => call('docsRead', { id, vaultId }),
    aiStatus: () => call('aiStatus'),
    aiProfiles: () => call('aiProfiles'),
    aiSaveProfile: (input) => call('aiSaveProfile', input),
    aiSetDefaultProfile: (id) => call('aiSetDefaultProfile', { id }),
    aiRemoveProfile: (id) => call('aiRemoveProfile', { id }),
    aiTestProfile: (id) => call('aiTestProfile', { id }),
    aiTestDraft: (input) => call('aiTestDraft', input),
    aiModelsDraft: (input) => call('aiModelsDraft', input),
    aiModels: (id) => call('aiModels', { id }),
    aiSessions: () => call('aiSessions'),
    aiSession: (id) => call('aiSession', { id }),
    aiDeleteSession: (id) => call('aiDeleteSession', { id }),
    uiPrefs: () => call('uiPrefs'),
    uiUpdatePrefs: (patch) => call('uiUpdatePrefs', patch),
    uiSetVaultMode: (vaultId, mode) => call('uiSetVaultMode', { vaultId, mode }),
    uiMarkOpened: (vaultId, mode) => call('uiMarkOpened', { vaultId, mode }),
    listMaterials: () => call('materials'),
    addMaterial: (input) => call('materialsAdd', input),
    updateMaterial: (id, patch) => call('materialsUpdate', { ...patch, id }),
    removeMaterial: (id) => call('materialsRemove', { id }),
    addons: () => call('addons'),
    setAddons: (patch) => call('addonsSet', patch),
    secureEnable: (passphrase) => call('secureEnable', { passphrase }),
    secureDisable: () => call('secureDisable'),
    secureChangePassphrase: (current, next) => call('secureChangePassphrase', { current, next }),
    startup: () => call('startup'),
    detectVault: (path) => call('vaultDetect', { path }),
    baseGit: () => call('baseGit'),
    linkBase: (url, branch, mode) => call('baseLink', { url, branch, mode }),
    doctor: () => call('doctor'),
  };
}

/**
 * Electron ??? preload IPC;???????? HTTP API?
 */
function createBaseApi(): BaseApi {
  const bridge = baseBridge();
  if (bridge) return createIpcApi(bridge);
  return createBaseHttpApi();
}

export const API = createBaseApi();
/** Only the Electron shell can ask the OS credential store to remember the passphrase. */
export function canRememberSecrets(): boolean {
  return Boolean(baseBridge());
}
