import type { SecretSession, SaveSecretInput } from '../secrets/session';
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

function requireSecrets(secrets: SecretSession | undefined): SecretSession {
  if (!secrets) throw new Error('Secrets are not available in this host');
  return secrets;
}

/**
 * Base ???? action ???HTTP ? Electron IPC ?????
 */
export async function dispatchBaseAction(
  service: BaseService,
  action: string,
  payload: unknown,
  secrets?: SecretSession,
): Promise<unknown> {
  switch (action) {
    case 'snapshot':
      return service.snapshot();
    case 'secretStatus':
      return requireSecrets(secrets).status();
    case 'secretInit':
      return requireSecrets(secrets).init(
        typeof (payload as { passphrase?: unknown })?.passphrase === 'string'
          ? (payload as { passphrase: string }).passphrase
          : '',
      );
    case 'secretUnlock':
      return requireSecrets(secrets).unlock(
        typeof (payload as { passphrase?: unknown })?.passphrase === 'string'
          ? (payload as { passphrase: string }).passphrase
          : '',
      );
    case 'secretLock':
      return requireSecrets(secrets).lock();
    case 'listSecrets':
      return requireSecrets(secrets).list();
    case 'saveSecret':
      return requireSecrets(secrets).save(payload as SaveSecretInput);
    case 'removeSecret':
      return requireSecrets(secrets).remove(
        typeof (payload as { id?: unknown })?.id === 'string'
          ? (payload as { id: string }).id
          : '',
      );
    case 'revealSecret':
      return requireSecrets(secrets).reveal(
        typeof (payload as { id?: unknown })?.id === 'string'
          ? (payload as { id: string }).id
          : '',
      );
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
