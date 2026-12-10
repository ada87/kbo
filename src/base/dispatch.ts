import type { BaseDocumentStore } from '../vault/base-document-store';
import type { Assistant } from '../ai/assistant';
import type { AiDraftInput, AiProfileInput } from '../ai/types';
import type { AddonsStore } from '../addons/store';
import type { AddonsPatch } from '../addons/types';
import type { MaterialInput, MaterialPatch } from '../materials/types';
import type { MaterialsService } from '../materials/service';
import type { OpenMode, UiPrefsPatch, UiPrefsStore } from '../ui/prefs';
import { detectDirectory } from '../vault/detect';
import { linkBase, readBaseGit } from './git';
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

function requireDocs(docs: BaseDocumentStore | undefined): BaseDocumentStore {
  if (!docs) throw new Error('Documents are not available in this host');
  return docs;
}

function requireAssistant(assistant: Assistant | undefined): Assistant {
  if (!assistant) throw new Error('AI assistant is not available in this host');
  return assistant;
}

function requirePrefs(prefs: UiPrefsStore | undefined): UiPrefsStore {
  if (!prefs) throw new Error('UI preferences are not available in this host');
  return prefs;
}

function requireMaterials(materials: MaterialsService | undefined): MaterialsService {
  if (!materials) throw new Error('Materials are not available in this host');
  return materials;
}

function requireAddons(addons: AddonsStore | undefined): AddonsStore {
  if (!addons) throw new Error('Add-ons are not available in this host');
  return addons;
}

function requireBaseRoot(root: string | undefined): string {
  if (!root) throw new Error('Base root is not available in this host');
  return root;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * One device password: when the caller does not pass a snapshot passphrase,
 * reuse the unlocked Secure session instead of asking for a second secret.
 */
function withPassphrase<T extends { passphrase?: string }>(
  input: T,
  secrets: SecretSession | undefined,
): T {
  const provided = typeof input.passphrase === 'string' ? input.passphrase.trim() : '';
  if (provided) return input;
  const current = secrets?.current();
  return current ? { ...input, passphrase: current } : input;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Base ???? action ???HTTP ? Electron IPC ?????
 */
export type StartupState = {
  lastVaultId?: string;
  vaultCount: number;
  deviceId?: string;
  baseRemote?: string;
};

export async function dispatchBaseAction(
  service: BaseService,
  action: string,
  payload: unknown,
  secrets?: SecretSession,
  docs?: BaseDocumentStore,
  assistant?: Assistant,
  prefs?: UiPrefsStore,
  materials?: MaterialsService,
  addons?: AddonsStore,
  baseRoot?: string,
): Promise<unknown> {
  switch (action) {
    case 'snapshot':
      return service.snapshot();
    case 'startup': {
      const current = await service.snapshot();
      const prefsFile = await requirePrefs(prefs).load();
      const vaults = current.base.vaults.filter((vault) => vault.enabled);
      const ids = new Set(vaults.map((vault) => vault.id));
      const device = current.base.devices[0];
      const git = baseRoot ? await readBaseGit(baseRoot) : undefined;
      return {
        ...(prefsFile.lastVaultId && ids.has(prefsFile.lastVaultId)
          ? { lastVaultId: prefsFile.lastVaultId }
          : {}),
        vaultCount: vaults.length,
        ...(device ? { deviceId: device.id } : {}),
        ...(git?.remote ? { baseRemote: git.remote } : {}),
      } satisfies StartupState;
    }
    case 'docsVaults':
      return requireDocs(docs).listVaults();
    case 'docsRecent':
      return requireDocs(docs).listRecent(
        numberValue((payload as { limit?: unknown })?.limit) ?? 20,
        stringValue((payload as { vaultId?: unknown })?.vaultId),
      );
    case 'docsSearch':
      return requireDocs(docs).search(
        stringValue((payload as { query?: unknown })?.query) ?? '',
        numberValue((payload as { limit?: unknown })?.limit) ?? 20,
        stringValue((payload as { vaultId?: unknown })?.vaultId),
      );
    case 'docsRead':
      return requireDocs(docs).read(
        stringValue((payload as { id?: unknown })?.id) ?? '',
        stringValue((payload as { vaultId?: unknown })?.vaultId),
      );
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
    case 'secureEnable': {
      const passphrase =
        typeof (payload as { passphrase?: unknown })?.passphrase === 'string'
          ? (payload as { passphrase: string }).passphrase
          : '';
      if (!passphrase) throw new Error('Device password is required');
      const store = requireAddons(addons);
      if (await store.isEnabled('secure')) throw new Error('Secure is already enabled');
      const session = requireSecrets(secrets);
      const status = await session.status();
      const next = status.initialized
        ? await session.unlock(passphrase)
        : await session.init(passphrase);
      await store.set({ secure: true });
      return next;
    }
    case 'secureDisable':
      await requireSecrets(secrets).disable();
      await requireAddons(addons).set({ secure: false });
      return null;
    case 'secureChangePassphrase': {
      const body = payload as { current?: unknown; next?: unknown };
      const current = typeof body?.current === 'string' ? body.current : '';
      const next = typeof body?.next === 'string' ? body.next : '';
      if (!current || !next) throw new Error('Current and new passwords are required');
      return requireSecrets(secrets).changePassphrase(current, next);
    }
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
      return service.syncVault(withPassphrase(payload as SyncVaultInput, secrets));
    case 'createSnapshot':
      return service.createSnapshot(withPassphrase(payload as CreateSnapshotInput, secrets));
    case 'listSnapshots':
      return service.listSnapshots(payload as ListSnapshotsInput);
    case 'restoreSnapshot':
      return service.restoreSnapshot(withPassphrase(payload as RestoreSnapshotInput, secrets));
    case 'doctor':
      return service.snapshot();
    case 'aiStatus':
      return requireAssistant(assistant).status();
    case 'aiProfiles':
      return requireAssistant(assistant).listProfiles();
    case 'aiSaveProfile':
      return requireAssistant(assistant).saveProfile(payload as AiProfileInput);
    case 'aiSetDefaultProfile':
      return requireAssistant(assistant).setDefaultProfile(
        stringValue((payload as { id?: unknown })?.id) ?? '',
      );
    case 'aiRemoveProfile':
      return requireAssistant(assistant).removeProfile(
        stringValue((payload as { id?: unknown })?.id) ?? '',
      );
    case 'aiTestProfile':
      return requireAssistant(assistant).testProfile(
        stringValue((payload as { id?: unknown })?.id) ?? '',
      );
    case 'aiTestDraft':
      return requireAssistant(assistant).testDraft(payload as AiDraftInput);
    case 'aiModelsDraft':
      return requireAssistant(assistant).listModelsDraft(payload as AiDraftInput);
    case 'aiModels':
      return requireAssistant(assistant).listModels(
        stringValue((payload as { id?: unknown })?.id) ?? '',
      );
    case 'aiSessions':
      return requireAssistant(assistant).listSessions();
    case 'aiSession':
      return requireAssistant(assistant).getSession(
        stringValue((payload as { id?: unknown })?.id) ?? '',
      );
    case 'aiDeleteSession':
      return requireAssistant(assistant).deleteSession(
        stringValue((payload as { id?: unknown })?.id) ?? '',
      );
    case 'uiPrefs':
      return requirePrefs(prefs).load();
    case 'uiUpdatePrefs':
      return requirePrefs(prefs).update(payload as UiPrefsPatch);
    case 'uiSetVaultMode':
      return requirePrefs(prefs).setVaultMode(
        stringValue((payload as { vaultId?: unknown })?.vaultId) ?? '',
        (payload as { mode?: unknown })?.mode as OpenMode,
      );
    case 'uiMarkOpened':
      return requirePrefs(prefs).markOpened(
        stringValue((payload as { vaultId?: unknown })?.vaultId) ?? '',
        (payload as { mode?: unknown })?.mode as OpenMode | undefined,
      );
    case 'materials':
      return requireMaterials(materials).list();    case 'materialsAdd':
      return requireMaterials(materials).add(payload as MaterialInput);
    case 'materialsUpdate':
      return requireMaterials(materials).update(
        stringValue((payload as { id?: unknown })?.id) ?? '',
        payload as MaterialPatch,
      );
    case 'materialsRemove':
      return requireMaterials(materials).remove(
        stringValue((payload as { id?: unknown })?.id) ?? '',
      );
    case 'vaultDetect':
      return detectDirectory(stringValue((payload as { path?: unknown })?.path) ?? '');
    case 'baseGit':
      return readBaseGit(requireBaseRoot(baseRoot));
    case 'baseLink': {
      const body = payload as { url?: unknown; branch?: unknown; mode?: unknown };
      const url = stringValue(body?.url) ?? '';
      if (!url) throw new Error('Git remote is required');
      const raw = body?.mode;
      const mode =
        raw === 'auto' || raw === 'restore' || raw === 'local' || raw === 'merge'
          ? raw
          : 'create';
      return linkBase(
        requireBaseRoot(baseRoot),
        url,
        stringValue(body?.branch) ?? 'main',
        mode,
      );
    }
    case 'addons':
      return requireAddons(addons).load();    case 'addonsSet': {
      const patch = payload as AddonsPatch;
      if (Object.prototype.hasOwnProperty.call(patch, 'secure')) {
        throw new Error('Secure must be enabled or disabled with a device password');
      }
      return requireAddons(addons).set(patch);
    }
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}
