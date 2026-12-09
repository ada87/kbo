import type { S3RemoteConfig, WebDavRemoteConfig } from '../config';
import type {
  ProviderTestResult,
  RemoteEntry,
  RemoteRestoreReport,
  RemoteSyncAction,
  RemoteSyncPlan,
  RemoteSyncReport,
  RestoreInput,
  SyncProvider,
  SyncProviderCapabilities,
  SyncProviderOptions,
} from '../provider';
import {
  RcloneProviderError,
  isExcludedPath,
  rcloneRemotePath,
  rcloneRemoteSpec,
  type LocalFileLister,
  type RcloneBinding,
  type RcloneCommandResult,
  type RcloneCommandRunner,
} from './types';

type RcloneLsJsonEntry = {
  Path: string;
  Name: string;
  Size: number;
  ModTime?: string;
  IsDir: boolean;
  Hashes?: Record<string, string>;
};

export type CloudSyncProviderOptions = {
  remote: WebDavRemoteConfig | S3RemoteConfig;
  localPath: string;
  binding: RcloneBinding;
  runner: RcloneCommandRunner;
  localFiles: LocalFileLister;
  /** Required for cloud sync; refuse plans/deletes above this count. */
  maxDelete: number;
  allowDelete?: boolean;
  retries?: number;
  exclude?: readonly string[];
};

const DEFAULT_EXCLUDES = ['.kbo/**', '.git/**'];

function isAuthError(text: string): boolean {
  return /401|403|unauthorized|forbidden|accessdenied|authentication|invalid credentials|credential/i.test(
    text,
  );
}

function isNotFoundError(text: string): boolean {
  return /not found|no such bucket|doesn't exist|directory not found/i.test(text);
}

function hashEqual(left?: string, right?: string): boolean {
  if (!left || !right) return false;
  return left.replace(/^sha256:/, '') === right.replace(/^sha256:/, '');
}

function sameFile(left: RemoteEntry, right: RemoteEntry): boolean {
  if (hashEqual(left.hash, right.hash)) return true;
  if (left.hash && right.hash) return false;
  if (left.size !== undefined && right.size !== undefined && left.size !== right.size) {
    return false;
  }
  if (left.updatedAt === undefined || right.updatedAt === undefined) return true;
  return Math.abs(left.updatedAt - right.updatedAt) <= 2_000;
}

function zeroReport(provider: 'webdav' | 's3'): RemoteSyncReport {
  const now = Date.now();
  return {
    provider,
    uploaded: 0,
    downloaded: 0,
    deleted: 0,
    conflicts: 0,
    startedAt: now,
    finishedAt: now,
  };
}

export class CloudSyncProvider implements SyncProvider {
  readonly id: 'webdav' | 's3';
  readonly remote: WebDavRemoteConfig | S3RemoteConfig;
  readonly capabilities: SyncProviderCapabilities = {
    history: false,
    versioning: false,
    atomicRename: false,
    serverSideCopy: false,
  };

  private readonly localPath: string;
  private readonly binding: RcloneBinding;
  private readonly runner: RcloneCommandRunner;
  private readonly localFiles: LocalFileLister;
  private readonly maxDelete: number;
  private readonly allowDelete: boolean;
  private readonly retries: number;
  private readonly exclude: readonly string[];

  constructor(options: CloudSyncProviderOptions) {
    if (!Number.isInteger(options.maxDelete) || options.maxDelete <= 0) {
      throw new RcloneProviderError(
        'INVALID_REMOTE',
        'maxDelete must be a positive integer for cloud sync',
      );
    }

    this.remote = options.remote;
    this.id = options.remote.provider;
    this.localPath = options.localPath;
    this.binding = options.binding;
    this.runner = options.runner;
    this.localFiles = options.localFiles;
    this.maxDelete = options.maxDelete;
    this.allowDelete = options.allowDelete ?? false;
    this.retries = options.retries ?? 3;
    this.exclude = options.exclude ?? DEFAULT_EXCLUDES;
  }

  async testConnection(_options?: SyncProviderOptions): Promise<ProviderTestResult> {
    const startedAt = Date.now();

    try {
      const result = await this.runner.run({
        args: [
          'lsjson',
          rcloneRemoteSpec(this.binding),
          '--max-depth',
          '1',
          '--files-only',
        ],
        ...(this.binding.env ? { env: this.binding.env } : {}),
        timeoutMs: 20_000,
      });

      if (result.exitCode === 0) {
        return {
          ok: true,
          message: `connected to ${this.remote.provider}`,
          latencyMs: Date.now() - startedAt,
        };
      }

      if (isAuthError(result.stderr)) {
        return {
          ok: false,
          message: 'Authentication required for cloud storage on this device.',
          latencyMs: Date.now() - startedAt,
        };
      }

      if (isNotFoundError(result.stderr)) {
        return {
          ok: false,
          message: `Remote path not found: ${rcloneRemoteSpec(this.binding)}`,
          latencyMs: Date.now() - startedAt,
        };
      }

      return {
        ok: false,
        message: result.stderr.trim() || 'rclone lsjson failed',
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  async plan(
    direction: RemoteSyncPlan['direction'],
    _options?: SyncProviderOptions,
  ): Promise<RemoteSyncPlan> {
    const remoteEntries = await this.listRemote();
    const localEntries = (await this.localFiles.list(this.localPath))
      .map((entry) => ({ ...entry, path: entry.path.replace(/\\/g, '/') }))
      .filter((entry) => !isExcludedPath(entry.path, this.exclude));

    const localByPath = new Map(localEntries.map((entry) => [entry.path, entry]));
    const remoteByPath = new Map(
      remoteEntries
        .filter((entry) => !isExcludedPath(entry.path, this.exclude))
        .map((entry) => [entry.path, entry]),
    );
    const paths = new Set([...localByPath.keys(), ...remoteByPath.keys()]);

    const actions: RemoteSyncAction[] = [];
    for (const path of [...paths].sort((left, right) => left.localeCompare(right))) {
      const local = localByPath.get(path);
      const remote = remoteByPath.get(path);

      if (local && !remote) {
        actions.push(
          direction === 'pull'
            ? { type: 'conflict', path, local }
            : { type: 'upload', path, local },
        );
        continue;
      }
      if (!local && remote) {
        actions.push(
          direction === 'push'
            ? { type: 'conflict', path, remote }
            : { type: 'download', path, remote },
        );
        continue;
      }
      if (local && remote) {
        actions.push({
          type: sameFile(local, remote) ? 'unchanged' : 'conflict',
          path,
          local,
          remote,
        });
      }
    }

    const uploadCount = actions.filter((action) => action.type === 'upload').length;
    const downloadCount = actions.filter((action) => action.type === 'download').length;
    const conflictCount = actions.filter((action) => action.type === 'conflict').length;
    const deleteCount = actions.filter(
      (action) => action.type === 'delete-local' || action.type === 'delete-remote',
    ).length;

    return {
      provider: this.id,
      direction,
      actions: actions.filter((action) => action.type !== 'unchanged'),
      uploadCount,
      downloadCount,
      deleteCount,
      conflictCount,
      details: {
        localFiles: localEntries.length,
        remoteFiles: remoteByPath.size,
        maxDelete: this.maxDelete,
      },
    };
  }

  async apply(
    plan: RemoteSyncPlan,
    options?: SyncProviderOptions,
  ): Promise<RemoteSyncReport> {
    if (options?.dryRun) return zeroReport(this.id);

    const deletes = plan.actions.filter(
      (action) => action.type === 'delete-local' || action.type === 'delete-remote',
    );
    if (deletes.length > this.maxDelete) {
      throw new RcloneProviderError(
        'MAX_DELETE_EXCEEDED',
        `Plan would delete ${deletes.length} files; maxDelete is ${this.maxDelete}`,
      );
    }

    if (plan.conflictCount > 0) {
      throw new RcloneProviderError(
        'CONFLICT',
        'Cloud sync has conflicting files; resolve keep-both/manual before applying',
      );
    }

    if (deletes.length > 0 && !this.allowDelete) {
      throw new RcloneProviderError(
        'DELETE_DISABLED',
        'Delete propagation is disabled for this provider',
      );
    }

    const startedAt = Date.now();
    let uploaded = 0;
    let downloaded = 0;
    let deleted = 0;

    for (const action of plan.actions) {
      if (action.type === 'upload') {
        await this.copyTo(
          `${this.localPath.replace(/[\\/]+$/, '')}/${action.path}`,
          rcloneRemotePath(this.binding, action.path),
        );
        uploaded += 1;
        continue;
      }

      if (action.type === 'download') {
        await this.copyTo(
          rcloneRemotePath(this.binding, action.path),
          `${this.localPath.replace(/[\\/]+$/, '')}/${action.path}`,
        );
        downloaded += 1;
        continue;
      }

      if (action.type === 'delete-remote') {
        await this.runRclone(['deletefile', rcloneRemotePath(this.binding, action.path)]);
        deleted += 1;
        continue;
      }

      if (action.type === 'delete-local') {
        throw new RcloneProviderError(
          'DELETE_DISABLED',
          'Local delete propagation is not implemented for cloud sync',
        );
      }

      if (action.type === 'conflict') {
        throw new RcloneProviderError(
          'CONFLICT',
          `Conflict on ${action.path}; resolve before applying`,
        );
      }
    }

    return {
      provider: this.id,
      uploaded,
      downloaded,
      deleted,
      conflicts: 0,
      startedAt,
      finishedAt: Date.now(),
    };
  }

  async restore(input: RestoreInput): Promise<RemoteRestoreReport> {
    const startedAt = Date.now();

    if (input.dryRun) {
      const check = await this.testConnection();
      return {
        provider: this.id,
        restored: 0,
        skipped: check.ok ? 1 : 0,
        conflicts: 0,
        startedAt,
        finishedAt: Date.now(),
      };
    }

    await this.runRclone([
      'copy',
      rcloneRemoteSpec(this.binding),
      input.targetPath,
      '--create-empty-src-dirs',
      '--retries',
      String(this.retries),
    ]);

    return {
      provider: this.id,
      restored: 1,
      skipped: 0,
      conflicts: 0,
      startedAt,
      finishedAt: Date.now(),
    };
  }

  private async listRemote(): Promise<RemoteEntry[]> {
    const result = await this.runRclone([
      'lsjson',
      rcloneRemoteSpec(this.binding),
      '--recursive',
      '--files-only',
      '--hash',
      '--no-mimetype',
    ]);

    let parsed: unknown;
    try {
      parsed = JSON.parse(result.stdout || '[]') as unknown;
    } catch (error) {
      throw new RcloneProviderError(
        'COMMAND_FAILED',
        `Unable to parse rclone lsjson: ${error instanceof Error ? error.message : String(error)}`,
        result.stderr,
      );
    }

    if (!Array.isArray(parsed)) {
      throw new RcloneProviderError('COMMAND_FAILED', 'rclone lsjson did not return an array');
    }

    return parsed
      .filter((entry): entry is RcloneLsJsonEntry => {
        return (
          typeof entry === 'object' &&
          entry !== null &&
          typeof (entry as RcloneLsJsonEntry).Path === 'string' &&
          (entry as RcloneLsJsonEntry).IsDir === false
        );
      })
      .map((entry) => {
        const parsedTime = entry.ModTime ? Date.parse(entry.ModTime) : Number.NaN;
        const sha256 = entry.Hashes?.sha256;
        return {
          path: entry.Path.replace(/\\/g, '/'),
          kind: 'file' as const,
          size: entry.Size,
          ...(Number.isFinite(parsedTime) ? { updatedAt: parsedTime } : {}),
          ...(sha256 ? { hash: `sha256:${sha256}` } : {}),
        };
      });
  }

  private async copyTo(source: string, target: string): Promise<void> {
    await this.runRclone(['copyto', source, target, '--retries', String(this.retries)]);
  }

  private async runRclone(args: readonly string[]): Promise<RcloneCommandResult> {
    let result: RcloneCommandResult;
    try {
      result = await this.runner.run({
        args,
        ...(this.binding.env ? { env: this.binding.env } : {}),
        timeoutMs: 60_000,
      });
    } catch (error) {
      if (error instanceof RcloneProviderError) throw error;
      throw new RcloneProviderError(
        'COMMAND_FAILED',
        error instanceof Error ? error.message : String(error),
      );
    }

    if (result.exitCode !== 0) {
      if (isAuthError(result.stderr)) {
        throw new RcloneProviderError(
          'AUTH_REQUIRED',
          'Authentication required for cloud storage on this device.',
          result.stderr,
        );
      }
      if (isNotFoundError(result.stderr)) {
        throw new RcloneProviderError(
          'REMOTE_NOT_FOUND',
          `Remote path not found: ${rcloneRemoteSpec(this.binding)}`,
          result.stderr,
        );
      }
      throw new RcloneProviderError(
        'COMMAND_FAILED',
        `rclone ${args.join(' ')} failed: ${result.stderr.trim()}`,
        result.stderr,
      );
    }

    return result;
  }
}
