import type { RemoteConfig, SyncDirection, SyncProviderId } from './config';

export type RemoteEntry = {
  path: string;
  kind: 'file' | 'directory';
  size?: number;
  updatedAt?: number;
  etag?: string;
  hash?: string;
};

export type RemoteSyncActionType =
  | 'upload'
  | 'download'
  | 'delete-local'
  | 'delete-remote'
  | 'conflict'
  | 'unchanged';

export type RemoteSyncAction = {
  type: RemoteSyncActionType;
  path: string;
  local?: RemoteEntry;
  remote?: RemoteEntry;
};

export type RemoteSyncPlan = {
  provider: SyncProviderId;
  direction: SyncDirection;
  actions: RemoteSyncAction[];
  uploadCount: number;
  downloadCount: number;
  deleteCount: number;
  conflictCount: number;
  /** Provider-specific plan details; never used for control flow by the orchestrator. */
  details?: Record<string, unknown>;
};

export type RemoteSyncReport = {
  provider: SyncProviderId;
  uploaded: number;
  downloaded: number;
  deleted: number;
  conflicts: number;
  startedAt: number;
  finishedAt: number;
};

export type RemoteRestoreReport = {
  provider: SyncProviderId;
  restored: number;
  skipped: number;
  conflicts: number;
  startedAt: number;
  finishedAt: number;
};

export type ProviderTestResult = {
  ok: boolean;
  message: string;
  latencyMs?: number;
};

export type SyncProviderCapabilities = {
  /** Git has commit history; WebDAV/S3 generally do not. */
  history: boolean;
  /** Provider-side object versioning, e.g. S3 bucket versioning. */
  versioning: boolean;
  atomicRename: boolean;
  serverSideCopy: boolean;
};

export type SyncProviderOptions = {
  dryRun?: boolean;
  signal?: AbortSignal;
};

export type RestoreInput = {
  targetPath: string;
  tempPath?: string;
  dryRun?: boolean;
  signal?: AbortSignal;
};

/**
 * Provider-level contract.
 *
 * Implementations:
 * - GitSyncProvider: system git on desktop, libgit2 fallback/mobile
 * - CloudSyncProvider: WebDAV/S3, v1 backed by rclone behind this interface
 *
 * The interface deliberately knows nothing about Base management.
 */
export interface SyncProvider {
  readonly id: SyncProviderId;
  readonly remote: RemoteConfig;
  readonly capabilities: SyncProviderCapabilities;

  testConnection(options?: SyncProviderOptions): Promise<ProviderTestResult>;
  plan(direction: SyncDirection, options?: SyncProviderOptions): Promise<RemoteSyncPlan>;
  apply(plan: RemoteSyncPlan, options?: SyncProviderOptions): Promise<RemoteSyncReport>;
  restore(input: RestoreInput): Promise<RemoteRestoreReport>;
}

export type SyncProviderFactory = (remote: RemoteConfig) => SyncProvider;
