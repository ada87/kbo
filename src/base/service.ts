import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { syncPolicySchema } from '../sync/config';
import { GitSyncProvider } from '../sync/git/provider';
import { SystemGitRunner } from '../sync/git/system-runner';
import { snapshotPolicySchema } from '../vault/snapshot';
import type { SnapshotRestoreReport } from '../vault/snapshot-service';
import { diagnoseBase, type BaseDoctorReport } from './doctor';
import {
  baseSchema,
  deviceSchema,
  replicaSchema,
  type Base,
  type BaseDevice,
  type BaseVault,
  type VaultReplica,
} from './schema';
import { runVaultSync, type BaseSyncOutcome } from './sync';
import {
  listVaultSnapshots,
  restoreVaultSnapshot,
  runVaultSnapshot,
  type BaseSnapshotOutcome,
  type VaultSnapshotList,
} from './snapshot';
import {
  FileBaseStore,
  type BaseStoreStatus,
} from './store/file/store';
import { templateRefSchema } from './template';

export type BaseSnapshot = {
  base: Base;
  status: BaseStoreStatus;
  doctor: BaseDoctorReport;
};

export type AddDeviceInput = {
  id: string;
  name: string;
  platform: BaseDevice['platform'];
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
  role?: 'primary' | 'replica' | 'readonly' | 'archive';
};

export type UpdateSyncInput = {
  vaultId: string;
  sync: unknown;
};

export type UpdateBackupInput = {
  vaultId: string;
  snapshot: unknown;
};

export type SyncVaultInput = {
  vaultId: string;
  deviceId?: string;
  dryRun?: boolean;
  passphrase?: string;
};

export type SyncVaultResult = {
  snapshot: BaseSnapshot;
  outcome: BaseSyncOutcome;
};

export type CreateSnapshotInput = {
  vaultId: string;
  deviceId?: string;
  passphrase: string;
};

export type CreateSnapshotResult = {
  snapshot: BaseSnapshot;
  outcome: BaseSnapshotOutcome;
};

export type ListSnapshotsInput = {
  vaultId: string;
  deviceId?: string;
};

export type RestoreSnapshotInput = {
  vaultId: string;
  deviceId?: string;
  name: string;
  passphrase: string;
};

export type RestoreSnapshotResult = {
  snapshot: BaseSnapshot;
  report: SnapshotRestoreReport;
};

export type VaultAssignment = {
  vaultId: string;
  path: string;
  clone?: boolean;
};

export type JoinDeviceInput = {
  device: AddDeviceInput;
  assignments?: VaultAssignment[];
};

export type JoinAssignmentResult = {
  vaultId: string;
  path: string;
  replicaCreated: boolean;
  cloned: boolean;
  error?: string;
};

export type JoinDeviceResult = {
  snapshot: BaseSnapshot;
  deviceCreated: boolean;
  assignments: JoinAssignmentResult[];
};

export type BaseServiceErrorCode = 'NOT_FOUND' | 'CONFLICT' | 'INVALID';

export class BaseServiceError extends Error {
  readonly code: BaseServiceErrorCode;

  constructor(code: BaseServiceErrorCode, message: string) {
    super(message);
    this.name = 'BaseServiceError';
    this.code = code;
  }
}

export type BaseServiceOptions = {
  store: FileBaseStore;
  defaultDevice?: AddDeviceInput;
  now?: () => number;
};

function currentPlatform(): BaseDevice['platform'] {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'linux') return 'linux';
  return 'other';
}

type DirectoryState = 'missing' | 'empty' | 'non-empty' | 'file';

async function directoryState(path: string): Promise<DirectoryState> {
  try {
    const info = await stat(path);
    if (!info.isDirectory()) return 'file';
    const entries = await readdir(path);
    return entries.length === 0 ? 'empty' : 'non-empty';
  } catch {
    return 'missing';
  }
}

async function cloneVaultRepo(
  vault: BaseVault,
  targetPath: string,
): Promise<{ cloned: boolean; error?: string }> {
  const remote = vault.sync?.remote;
  if (!remote || remote.provider !== 'git') {
    return { cloned: false, error: 'Only git vaults can be cloned' };
  }

  const state = await directoryState(targetPath);
  if (state === 'file') {
    return { cloned: false, error: `Target path is a file: ${targetPath}` };
  }
  if (state === 'non-empty') {
    const alreadyRepo = await stat(join(targetPath, '.git')).then(
      (info) => info.isDirectory(),
      () => false,
    );
    return alreadyRepo
      ? { cloned: false }
      : { cloned: false, error: `Target directory is not empty: ${targetPath}` };
  }

  try {
    const provider = new GitSyncProvider({
      remote,
      localPath: targetPath,
      runner: new SystemGitRunner(),
      allowPush: false,
    });
    await provider.restore({ targetPath });
    return { cloned: true };
  } catch (error) {
    return {
      cloned: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export class BaseService {
  private readonly store: FileBaseStore;
  private readonly defaultDevice: AddDeviceInput;
  private readonly now: () => number;
  private readonly syncing = new Set<string>();

  constructor(options: BaseServiceOptions) {
    this.store = options.store;
    this.defaultDevice =
      options.defaultDevice ?? {
        id: 'pc-local',
        name: 'This PC',
        platform: currentPlatform(),
      };
    this.now = options.now ?? (() => Date.now());
  }

  async ensureInitialized(): Promise<void> {
    if (!(await this.store.isEmpty())) return;

    const device = deviceSchema.parse(this.defaultDevice);
    const base = baseSchema.parse({
      baseVersion: 1,
      schemaVersion: 1,
      createdAt: this.now(),
      devices: [device],
      vaults: [],
      templates: [],
    });
    await this.store.save(base);
  }

  async snapshot(): Promise<BaseSnapshot> {
    const base = await this.store.load();
    const status = await this.store.status();
    const doctor = await diagnoseBase(this.store);
    return { base, status, doctor };
  }

  async addDevice(input: AddDeviceInput): Promise<BaseSnapshot> {
    const base = await this.store.load();
    if (base.devices.some((device) => device.id === input.id)) {
      throw new BaseServiceError('CONFLICT', `Device already exists: ${input.id}`);
    }

    const device = deviceSchema.parse(input);
    base.devices.push(device);
    await this.store.save(base);
    return this.snapshot();
  }

  async addVault(input: AddVaultInput): Promise<BaseSnapshot> {
    const base = await this.store.load();
    if (base.vaults.some((vault) => vault.id === input.id)) {
      throw new BaseServiceError('CONFLICT', `Vault already exists: ${input.id}`);
    }
    if (!base.devices.some((device) => device.id === input.deviceId)) {
      throw new BaseServiceError('NOT_FOUND', `Unknown device: ${input.deviceId}`);
    }

    const vault: BaseVault = {
      id: input.id,
      name: input.name,
      description: input.description ?? '',
      enabled: true,
      schemaVersion: 1,
      replicas: [
        {
          deviceId: input.deviceId,
          path: input.path,
          role: 'primary',
          enabled: true,
          status: 'unknown',
        },
      ],
      ...(input.template ? { template: templateRefSchema.parse(input.template) } : {}),
      ...(input.sync ? { sync: syncPolicySchema.parse(input.sync) } : {}),
      ...(input.snapshot
        ? { backup: { snapshot: snapshotPolicySchema.parse(input.snapshot) } }
        : {}),
      createdAt: this.now(),
    };

    base.vaults.push(vault);
    await this.store.save(base);
    return this.snapshot();
  }

  async addReplica(input: AddReplicaInput): Promise<BaseSnapshot> {
    const base = await this.store.load();
    const vault = base.vaults.find((item) => item.id === input.vaultId);
    if (!vault) {
      throw new BaseServiceError('NOT_FOUND', `Unknown vault: ${input.vaultId}`);
    }
    if (!base.devices.some((device) => device.id === input.deviceId)) {
      throw new BaseServiceError('NOT_FOUND', `Unknown device: ${input.deviceId}`);
    }
    if (vault.replicas.some((replica) => replica.deviceId === input.deviceId)) {
      throw new BaseServiceError(
        'CONFLICT',
        `Vault ${input.vaultId} already has a replica on ${input.deviceId}`,
      );
    }

    vault.replicas.push(
      replicaSchema.parse({
        deviceId: input.deviceId,
        path: input.path,
        role: input.role ?? 'replica',
      }),
    );
    await this.store.save(base);
    return this.snapshot();
  }

  async updateSync(input: UpdateSyncInput): Promise<BaseSnapshot> {
    const base = await this.store.load();
    const vault = base.vaults.find((item) => item.id === input.vaultId);
    if (!vault) {
      throw new BaseServiceError('NOT_FOUND', `Unknown vault: ${input.vaultId}`);
    }
    vault.sync = syncPolicySchema.parse(input.sync);
    await this.store.save(base);
    return this.snapshot();
  }

  async updateBackup(input: UpdateBackupInput): Promise<BaseSnapshot> {
    const base = await this.store.load();
    const vault = base.vaults.find((item) => item.id === input.vaultId);
    if (!vault) {
      throw new BaseServiceError('NOT_FOUND', `Unknown vault: ${input.vaultId}`);
    }
    vault.backup = { snapshot: snapshotPolicySchema.parse(input.snapshot) };
    await this.store.save(base);
    return this.snapshot();
  }

  async syncVault(input: SyncVaultInput): Promise<SyncVaultResult> {
    const { vault, replica, deviceId } = await this.resolveVaultContext(input);

    const policy = vault.sync;
    if (!policy?.enabled) {
      throw new BaseServiceError('INVALID', `Vault has no enabled sync policy: ${vault.id}`);
    }

    if (this.syncing.has(vault.id)) {
      throw new BaseServiceError('CONFLICT', `Sync already running for vault ${vault.id}`);
    }

    const dryRun = input.dryRun === true;
    this.syncing.add(vault.id);

    try {
      if (!dryRun) {
        await this.preSyncSnapshot(vault, replica, input.passphrase);
      }

      const outcome = await runVaultSync({
        vaultId: vault.id,
        deviceId,
        replicaPath: replica.path,
        policy,
        dryRun,
      });

      if (!dryRun) {
        await this.writeReplicaState(vault.id, deviceId, outcome);
      }

      return { snapshot: await this.snapshot(), outcome };
    } finally {
      this.syncing.delete(vault.id);
    }
  }

  async createSnapshot(input: CreateSnapshotInput): Promise<CreateSnapshotResult> {
    const { vault, replica, deviceId } = await this.resolveVaultContext(input);
    const policy = this.requireSnapshotPolicy(vault);

    const outcome = await runVaultSnapshot({
      vaultId: vault.id,
      deviceId,
      replicaPath: replica.path,
      policy,
      passphrase: input.passphrase,
    });

    return { snapshot: await this.snapshot(), outcome };
  }

  async listSnapshots(input: ListSnapshotsInput): Promise<VaultSnapshotList> {
    const { vault } = await this.resolveVaultContext(input);
    const policy = this.requireSnapshotPolicy(vault);
    return listVaultSnapshots({ vaultId: vault.id, policy });
  }

  async restoreSnapshot(input: RestoreSnapshotInput): Promise<RestoreSnapshotResult> {
    const { vault, replica } = await this.resolveVaultContext(input);
    const policy = this.requireSnapshotPolicy(vault);

    const report = await restoreVaultSnapshot({
      vaultId: vault.id,
      deviceId: replica.deviceId,
      replicaPath: replica.path,
      policy,
      name: input.name,
      passphrase: input.passphrase,
    });

    return { snapshot: await this.snapshot(), report };
  }

  async joinDevice(input: JoinDeviceInput): Promise<JoinDeviceResult> {
    const base = await this.store.load();
    const device = deviceSchema.parse({
      ...input.device,
      lastSeen: this.now(),
    });

    const existing = base.devices.find((item) => item.id === device.id);
    const deviceCreated = !existing;
    if (existing) {
      existing.name = device.name;
      existing.platform = device.platform;
      existing.lastSeen = device.lastSeen;
      if (device.appVersion) existing.appVersion = device.appVersion;
    } else {
      base.devices.push(device);
    }

    const assignments: JoinAssignmentResult[] = [];
    for (const assignment of input.assignments ?? []) {
      const vault = base.vaults.find((item) => item.id === assignment.vaultId);
      if (!vault) {
        assignments.push({
          vaultId: assignment.vaultId,
          path: assignment.path,
          replicaCreated: false,
          cloned: false,
          error: `Unknown vault: ${assignment.vaultId}`,
        });
        continue;
      }

      const existingReplica = vault.replicas.find(
        (item) => item.deviceId === device.id,
      );
      const replicaCreated = !existingReplica;
      if (existingReplica) {
        existingReplica.path = assignment.path;
        existingReplica.enabled = true;
      } else {
        vault.replicas.push(
          replicaSchema.parse({
            deviceId: device.id,
            path: assignment.path,
            role: 'replica',
          }),
        );
      }

      const cloneResult = assignment.clone
        ? await cloneVaultRepo(vault, assignment.path)
        : { cloned: false };

      assignments.push({
        vaultId: vault.id,
        path: assignment.path,
        replicaCreated,
        cloned: cloneResult.cloned,
        ...(cloneResult.error ? { error: cloneResult.error } : {}),
      });
    }

    await this.store.save(base);
    return {
      snapshot: await this.snapshot(),
      deviceCreated,
      assignments,
    };
  }

  async runDoctor(): Promise<BaseDoctorReport> {
    return diagnoseBase(this.store);
  }

  private async preSyncSnapshot(
    vault: BaseVault,
    replica: VaultReplica,
    passphrase: string | undefined,
  ): Promise<void> {
    const policy = vault.backup?.snapshot;
    if (!policy?.enabled || !policy.beforeSync) return;

    if (!passphrase || passphrase.trim().length === 0) {
      throw new BaseServiceError(
        'INVALID',
        `Vault ${vault.id} requires a pre-sync snapshot; passphrase is missing`,
      );
    }

    const outcome = await runVaultSnapshot({
      vaultId: vault.id,
      deviceId: replica.deviceId,
      replicaPath: replica.path,
      policy,
      passphrase,
      trigger: 'pre-sync',
    });

    if (!outcome.ok) {
      throw new BaseServiceError(
        'INVALID',
        `Pre-sync snapshot failed: ${outcome.error?.code ?? 'UNKNOWN'}: ${outcome.error?.message ?? ''}`,
      );
    }
  }

  private async writeReplicaState(
    vaultId: string,
    deviceId: string,
    outcome: BaseSyncOutcome,
  ): Promise<void> {
    const fresh = await this.store.load();
    const freshReplica = fresh.vaults
      .find((item) => item.id === vaultId)
      ?.replicas.find((item) => item.deviceId === deviceId);

    if (!freshReplica) return;

    if (outcome.ok) {
      freshReplica.status = 'ready';
      freshReplica.lastSyncAt = outcome.finishedAt;
      delete freshReplica.lastSyncError;
    } else {
      freshReplica.status = 'error';
      freshReplica.lastSyncError = outcome.error
        ? `${outcome.error.code}: ${outcome.error.message}`.slice(0, 500)
        : 'Sync failed';
    }

    await this.store.save(fresh);
  }

  private requireSnapshotPolicy(vault: BaseVault) {
    const policy = vault.backup?.snapshot;
    if (!policy?.enabled) {
      throw new BaseServiceError(
        'INVALID',
        `Vault has no enabled snapshot policy: ${vault.id}`,
      );
    }
    if (!policy.target) {
      throw new BaseServiceError(
        'INVALID',
        `Snapshot policy for ${vault.id} has no target`,
      );
    }
    return policy;
  }

  private async resolveVaultContext(input: {
    vaultId: string;
    deviceId?: string;
  }): Promise<{
    base: Base;
    deviceId: string;
    vault: BaseVault;
    replica: VaultReplica;
  }> {
    const base = await this.store.load();
    const deviceId = this.resolveDeviceId(base, input.deviceId);
    const vault = base.vaults.find((item) => item.id === input.vaultId);
    if (!vault) {
      throw new BaseServiceError('NOT_FOUND', `Unknown vault: ${input.vaultId}`);
    }
    if (!vault.enabled) {
      throw new BaseServiceError('INVALID', `Vault is disabled: ${vault.id}`);
    }

    const replica = vault.replicas.find((item) => item.deviceId === deviceId);
    if (!replica) {
      throw new BaseServiceError(
        'NOT_FOUND',
        `Vault ${vault.id} has no replica on device ${deviceId}`,
      );
    }
    if (!replica.enabled) {
      throw new BaseServiceError(
        'INVALID',
        `Replica of ${vault.id} on ${deviceId} is disabled`,
      );
    }

    return { base, deviceId, vault, replica };
  }

  private resolveDeviceId(base: Base, requested?: string): string {
    const deviceId =
      requested ?? process.env.KBO_DEVICE_ID ?? base.devices[0]?.id;

    if (!deviceId) {
      throw new BaseServiceError('INVALID', 'Base has no devices');
    }
    if (!base.devices.some((device) => device.id === deviceId)) {
      throw new BaseServiceError(
        'NOT_FOUND',
        `Unknown device "${deviceId}"; Base knows: ${base.devices.map((device) => device.id).join(', ')}`,
      );
    }
    return deviceId;
  }
}
