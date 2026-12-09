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
