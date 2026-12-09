import {
  type AddDeviceInput,
  type AddReplicaInput,
  type AddVaultInput,
  type BaseService,
  type CreateSnapshotInput,
  type ListSnapshotsInput,
  type RestoreSnapshotInput,
  type SyncVaultInput,
  type UpdateBackupInput,
  type UpdateSyncInput,
} from './service';

/**
 * Base ???? action ???HTTP ? Electron IPC ?????
 */
export async function dispatchBaseAction(
  service: BaseService,
  action: string,
  payload: unknown,
): Promise<unknown> {
  switch (action) {
    case 'snapshot':
      return service.snapshot();
    case 'addDevice':
      return service.addDevice(payload as AddDeviceInput);
    case 'addVault':
      return service.addVault(payload as AddVaultInput);
    case 'addReplica':
      return service.addReplica(payload as AddReplicaInput);
    case 'updateSync':
      return service.updateSync(payload as UpdateSyncInput);
    case 'updateBackup':
      return service.updateBackup(payload as UpdateBackupInput);
    case 'sync':
      return service.syncVault(payload as SyncVaultInput);
    case 'createSnapshot':
      return service.createSnapshot(payload as CreateSnapshotInput);
    case 'listSnapshots':
      return service.listSnapshots(payload as ListSnapshotsInput);
    case 'restoreSnapshot':
      return service.restoreSnapshot(payload as RestoreSnapshotInput);
    case 'doctor':
      return service.snapshot();
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}
