import type { SnapshotArtifact, SnapshotPolicy, SnapshotTarget } from '../vault/snapshot';
import { TarZstdArchiver, SnapshotArchiveError } from '../vault/snapshot-archive';
import {
  AgeSnapshotCipher,
  SnapshotCryptoError,
  SystemSnapshotCryptoRunner,
} from '../vault/snapshot-crypto';
import { NodeSnapshotFileLister } from '../vault/snapshot-files';
import type { SnapshotRetentionPlan } from '../vault/snapshot-retention';
import {
  SnapshotService,
  SnapshotServiceError,
  type SnapshotRestoreReport,
  type SnapshotTrigger,
} from '../vault/snapshot-service';
import { LocalSnapshotStore, SnapshotStoreError } from '../vault/snapshot-store';

export type BaseSnapshotOutcome = {
  vaultId: string;
  deviceId: string;
  ok: boolean;
  artifact?: SnapshotArtifact;
  retention?: SnapshotRetentionPlan;
  error?: { code: string; message: string };
  startedAt: number;
  finishedAt: number;
};

export type RunVaultSnapshotInput = {
  vaultId: string;
  deviceId: string;
  replicaPath: string;
  policy: SnapshotPolicy;
  passphrase: string;
  trigger?: SnapshotTrigger;
};

function errorCode(error: unknown): string {
  if (
    error instanceof SnapshotServiceError ||
    error instanceof SnapshotCryptoError ||
    error instanceof SnapshotArchiveError ||
    error instanceof SnapshotStoreError
  ) {
    return error.code;
  }
  return 'SNAPSHOT_FAILED';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createService(sourceDir: string): SnapshotService {
  return new SnapshotService({
    sourceDir,
    files: new NodeSnapshotFileLister(),
    archive: new TarZstdArchiver(),
    cipher: new AgeSnapshotCipher(new SystemSnapshotCryptoRunner()),
    store: new LocalSnapshotStore(),
  });
}

/**
 * ? Vault ??????????? Base ????
 *
 * passphrase ?????????,?????? base.json,?????? argv?
 */
export async function runVaultSnapshot(
  input: RunVaultSnapshotInput,
): Promise<BaseSnapshotOutcome> {
  const startedAt = Date.now();
  const base = {
    vaultId: input.vaultId,
    deviceId: input.deviceId,
    startedAt,
  };

  const target = input.policy.target;
  if (!target) {
    return {
      ...base,
      ok: false,
      error: { code: 'TARGET_MISSING', message: 'Snapshot policy has no target' },
      finishedAt: Date.now(),
    };
  }

  if (input.passphrase.trim().length === 0) {
    return {
      ...base,
      ok: false,
      error: { code: 'EMPTY_PASSPHRASE', message: 'Snapshot passphrase is required' },
      finishedAt: Date.now(),
    };
  }

  try {
    const service = createService(input.replicaPath);
    const artifact = await service.createSnapshot({
      vaultId: input.vaultId,
      policy: input.policy,
      target,
      passphrase: input.passphrase,
      trigger: input.trigger ?? 'manual',
    });

    if (!artifact) {
      return {
        ...base,
        ok: false,
        error: {
          code: 'POLICY_DISABLED',
          message: 'Snapshot policy is disabled for this trigger',
        },
        finishedAt: Date.now(),
      };
    }

    const retention = await service.applyRetention(target, input.policy);
    return {
      ...base,
      ok: true,
      artifact,
      retention,
      finishedAt: Date.now(),
    };
  } catch (error) {
    return {
      ...base,
      ok: false,
      error: { code: errorCode(error), message: errorMessage(error) },
      finishedAt: Date.now(),
    };
  }
}

export type VaultSnapshotList = {
  vaultId: string;
  target: SnapshotTarget;
  artifacts: SnapshotArtifact[];
};

export async function listVaultSnapshots(input: {
  vaultId: string;
  policy: SnapshotPolicy;
}): Promise<VaultSnapshotList> {
  const target = input.policy.target;
  if (!target) {
    throw new SnapshotServiceError('TARGET_MISSING', 'Snapshot policy has no target');
  }

  const artifacts = await new LocalSnapshotStore().list(target);
  return {
    vaultId: input.vaultId,
    target,
    artifacts: artifacts.sort((left, right) => right.createdAt - left.createdAt),
  };
}

export type RestoreVaultSnapshotInput = {
  vaultId: string;
  deviceId: string;
  replicaPath: string;
  policy: SnapshotPolicy;
  name: string;
  passphrase: string;
};

export async function restoreVaultSnapshot(
  input: RestoreVaultSnapshotInput,
): Promise<SnapshotRestoreReport> {
  const target = input.policy.target;
  if (!target) {
    throw new SnapshotServiceError('TARGET_MISSING', 'Snapshot policy has no target');
  }
  if (input.passphrase.trim().length === 0) {
    throw new SnapshotCryptoError('EMPTY_PASSPHRASE', 'Snapshot passphrase is required');
  }

  const artifacts = await new LocalSnapshotStore().list(target);
  const artifact = artifacts.find((item) => item.name === input.name);
  if (!artifact) {
    throw new SnapshotStoreError('NOT_FOUND', `Snapshot not found: ${input.name}`);
  }

  const service = createService(input.replicaPath);
  return service.restoreSnapshot({
    artifact,
    targetPath: input.replicaPath,
    passphrase: input.passphrase,
  });
}
