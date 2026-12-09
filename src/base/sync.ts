import type { SyncPolicy } from '../sync/config';
import { GitSyncProvider } from '../sync/git/provider';
import { SystemGitRunner } from '../sync/git/system-runner';
import { GitProviderError } from '../sync/git/types';
import type { RemoteSyncPlan, RemoteSyncReport } from '../sync/provider';

export type BaseSyncOutcome = {
  vaultId: string;
  deviceId: string;
  provider: SyncPolicy['remote']['provider'];
  dryRun: boolean;
  ok: boolean;
  plan?: RemoteSyncPlan;
  report?: RemoteSyncReport;
  error?: { code: string; message: string };
  startedAt: number;
  finishedAt: number;
};

export type RunVaultSyncInput = {
  vaultId: string;
  deviceId: string;
  replicaPath: string;
  policy: SyncPolicy;
  dryRun: boolean;
};

function failed(
  input: RunVaultSyncInput,
  startedAt: number,
  code: string,
  message: string,
): BaseSyncOutcome {
  return {
    vaultId: input.vaultId,
    deviceId: input.deviceId,
    provider: input.policy.remote.provider,
    dryRun: input.dryRun,
    ok: false,
    error: { code, message },
    startedAt,
    finishedAt: Date.now(),
  };
}

/**
 * ? Vault ????????? Git push/fetch?? Base ????
 *
 * ???? Git?????????? WebDAV/S3 ???,?????
 */
export async function runVaultSync(input: RunVaultSyncInput): Promise<BaseSyncOutcome> {
  const startedAt = Date.now();

  if (input.policy.remote.provider !== 'git') {
    return failed(
      input,
      startedAt,
      'NOT_IMPLEMENTED',
      `Sync execution is not wired for ${input.policy.remote.provider} yet; only git is supported`,
    );
  }

  const provider = new GitSyncProvider({
    remote: input.policy.remote,
    localPath: input.replicaPath,
    runner: new SystemGitRunner(),
    autoCommit: input.policy.autoCommit,
    allowPush: input.policy.autoPush,
  });

  try {
    const plan = await provider.plan(input.policy.direction);

    const base = {
      vaultId: input.vaultId,
      deviceId: input.deviceId,
      provider: input.policy.remote.provider,
      dryRun: input.dryRun,
      plan,
      startedAt,
      finishedAt: Date.now(),
    } as const;

    if (plan.conflictCount > 0) {
      return {
        ...base,
        ok: false,
        error: {
          code: 'CONFLICT',
          message: 'Local and remote histories diverge; resolve them before syncing',
        },
      };
    }

    if (input.dryRun) {
      return { ...base, ok: true };
    }

    const report = await provider.apply(plan);
    return { ...base, ok: true, report, finishedAt: Date.now() };
  } catch (error) {
    if (error instanceof GitProviderError) {
      return { ...failed(input, startedAt, error.code, error.message) };
    }
    return failed(
      input,
      startedAt,
      'SYNC_FAILED',
      error instanceof Error ? error.message : String(error),
    );
  }
}
