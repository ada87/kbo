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
} from '../../vault/base-document-store';

export type SyncVaultResponse = {
  snapshot: BaseSnapshot;
  outcome: BaseSyncOutcome;
};

export type BaseBridge = {
  call(action: string, payload?: unknown): Promise<unknown>;
};

declare global {
  interface Window {
    kboBase?: BaseBridge;
  }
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
  secretInit(passphrase: string): Promise<SecretStatus>;
  secretUnlock(passphrase: string): Promise<SecretStatus>;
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
  | { action: 'secretInit'; payload: { passphrase: string } }
  | { action: 'secretUnlock'; payload: { passphrase: string } }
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
  | { action: 'doctor'; payload?: undefined };

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Base API HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export function createBaseHttpApi(baseUrl = '/api/base'): BaseApi {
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
    secretInit: (passphrase) => send({ action: 'secretInit', payload: { passphrase } }),
    secretUnlock: (passphrase) => send({ action: 'secretUnlock', payload: { passphrase } }),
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
    secretInit: (passphrase) => call('secretInit', { passphrase }),
    secretUnlock: (passphrase) => call('secretUnlock', { passphrase }),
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
    doctor: () => call('doctor'),
  };
}

/**
 * Electron ??? preload IPC;???????? HTTP API?
 */
export function createBaseApi(): BaseApi {
  if (typeof window !== 'undefined' && window.kboBase) {
    return createIpcApi(window.kboBase);
  }
  return createBaseHttpApi();
}
