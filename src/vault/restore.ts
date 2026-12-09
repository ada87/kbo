import type { GitRemoteConfig, RemoteConfig } from '../sync/config';
import type { SnapshotArtifact } from './snapshot';

export type RestoreSource =
  | {
      kind: 'snapshot';
      artifact: SnapshotArtifact;
      requiresPassphrase: true;
    }
  | {
      kind: 'git';
      remote: GitRemoteConfig;
      ref?: string;
    }
  | {
      kind: 'remote';
      remote: RemoteConfig;
    };

export type RestoreStep =
  | { kind: 'pause-sync'; reason: string }
  | { kind: 'fetch'; source: RestoreSource }
  | { kind: 'verify'; checks: readonly string[] }
  | { kind: 'swap'; from: string; to: string }
  | { kind: 'reindex'; vaultId: string }
  | { kind: 'audit'; action: 'restore' }
  | { kind: 'resume-readonly'; vaultId: string };

export type RestorePlan = {
  vaultId: string;
  targetPath: string;
  source: RestoreSource;
  steps: RestoreStep[];
  requiresConfirmation: true;
};

export type PlanRestoreInput = {
  vaultId: string;
  targetPath: string;
  source: RestoreSource;
  tempPath?: string;
};

/**
 * 恢复流程只生成计划，不执行 IO。
 *
 * 顺序固定为：暂停同步 -> 获取 -> 校验 -> 原子替换 -> 重建索引 -> 审计 -> 只读打开。
 * 任何一步失败都不得覆盖现有 Vault。
 */
export function planRestore(input: PlanRestoreInput): RestorePlan {
  const tempPath = input.tempPath ?? `${input.targetPath}.restore-tmp`;

  return {
    vaultId: input.vaultId,
    targetPath: input.targetPath,
    source: input.source,
    requiresConfirmation: true,
    steps: [
      { kind: 'pause-sync', reason: 'restore in progress' },
      { kind: 'fetch', source: input.source },
      { kind: 'verify', checks: ['manifest', 'hash', 'schema'] },
      { kind: 'swap', from: tempPath, to: input.targetPath },
      { kind: 'reindex', vaultId: input.vaultId },
      { kind: 'audit', action: 'restore' },
      { kind: 'resume-readonly', vaultId: input.vaultId },
    ],
  };
}
