import type { GitRemoteConfig } from '../config';
import type {
  ProviderTestResult,
  RemoteEntry,
  RemoteRestoreReport,
  RemoteSyncAction,
  RemoteSyncActionType,
  RemoteSyncPlan,
  RemoteSyncReport,
  RestoreInput,
  SyncProvider,
  SyncProviderCapabilities,
  SyncProviderOptions,
} from '../provider';
import {
  GitProviderError,
  type GitCommandResult,
  type GitCommandRunner,
} from './types';

export type GitSyncProviderOptions = {
  remote: GitRemoteConfig;
  localPath: string;
  runner: GitCommandRunner;
  /** 默认 true；关闭时工作区有未提交改动会拒绝 upload。 */
  autoCommit?: boolean;
  /** 默认 false；必须显式允许才会 push。 */
  allowPush?: boolean;
  agentName?: string;
  agentEmail?: string;
};

function isAuthError(text: string): boolean {
  return /authentication failed|permission denied|could not read username|could not read password|terminal prompts disabled|publickey/i.test(
    text,
  );
}

function decideAction(
  direction: RemoteSyncPlan['direction'],
  ahead: number,
  behind: number,
): RemoteSyncActionType {
  if (ahead === 0 && behind === 0) return 'unchanged';
  if (direction === 'push') return ahead > 0 && behind === 0 ? 'upload' : 'conflict';
  if (direction === 'pull') return behind > 0 && ahead === 0 ? 'download' : 'conflict';
  if (ahead > 0 && behind > 0) return 'conflict';
  return ahead > 0 ? 'upload' : 'download';
}

function zeroReport(provider: 'git'): RemoteSyncReport {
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

export class GitSyncProvider implements SyncProvider {
  readonly id = 'git';
  readonly remote: GitRemoteConfig;
  readonly capabilities: SyncProviderCapabilities = {
    history: true,
    versioning: false,
    atomicRename: false,
    serverSideCopy: false,
  };

  private readonly localPath: string;
  private readonly runner: GitCommandRunner;
  private readonly autoCommit: boolean;
  private readonly allowPush: boolean;
  private readonly agentName: string;
  private readonly agentEmail: string;

  constructor(options: GitSyncProviderOptions) {
    this.remote = options.remote;
    this.localPath = options.localPath;
    this.runner = options.runner;
    this.autoCommit = options.autoCommit ?? true;
    this.allowPush = options.allowPush ?? false;
    this.agentName = options.agentName ?? 'KBO Agent';
    this.agentEmail = options.agentEmail ?? 'agent@KBO.local';
  }

  async testConnection(_options?: SyncProviderOptions): Promise<ProviderTestResult> {
    const startedAt = Date.now();

    try {
      const version = await this.runner.run({
        args: ['--version'],
        timeoutMs: 5_000,
      });
      if (version.exitCode !== 0) {
        return { ok: false, message: 'git is not available' };
      }

      const result = await this.runner.run({
        args: ['ls-remote', '--heads', this.remote.url, this.remote.branch],
        timeoutMs: 15_000,
      });

      if (result.exitCode === 0) {
        const expected = `refs/heads/${this.remote.branch}`;
        if (result.stdout.split('\n').some((line) => line.includes(expected))) {
          return {
            ok: true,
            message: `connected to ${this.remote.url}#${this.remote.branch}`,
            latencyMs: Date.now() - startedAt,
          };
        }

        return {
          ok: false,
          message: `Branch ${this.remote.branch} not found on ${this.remote.url}`,
          latencyMs: Date.now() - startedAt,
        };
      }

      if (isAuthError(result.stderr)) {
        return {
          ok: false,
          message: 'Authentication required. Configure git credential helper or SSH key on this device.',
          latencyMs: Date.now() - startedAt,
        };
      }

      return {
        ok: false,
        message: result.stderr.trim() || 'git ls-remote failed',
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
    await this.ensureRepo();

    const status = await this.runGit(['status', '--porcelain=v2', '--branch'], this.localPath);
    const dirty = status.stdout
      .split('\n')
      .some((line) => line.length > 0 && !line.startsWith('#'));

    await this.runGit(
      ['fetch', '--quiet', this.remote.url, this.remote.branch],
      this.localPath,
    );

    const counts = await this.runGit(
      ['rev-list', '--left-right', '--count', 'HEAD...FETCH_HEAD'],
      this.localPath,
    );
    const [aheadText, behindText] = counts.stdout.trim().split(/\s+/);
    const ahead = Number.parseInt(aheadText ?? '0', 10) || 0;
    const behind = Number.parseInt(behindText ?? '0', 10) || 0;

    const head = await this.revParse('HEAD');
    const remoteHead = await this.revParse('FETCH_HEAD');
    let type = decideAction(direction, ahead, behind);

    if (dirty) {
      if (direction === 'pull' || behind > 0 || !this.autoCommit) {
        type = 'conflict';
      } else if (ahead === 0) {
        type = 'upload';
      }
    }

    const localEntry: RemoteEntry | undefined = head
      ? { path: '.', kind: 'directory', hash: head }
      : undefined;
    const remoteEntry: RemoteEntry | undefined = remoteHead
      ? { path: '.', kind: 'directory', hash: remoteHead }
      : undefined;

    const actions: RemoteSyncAction[] =
      type === 'unchanged'
        ? []
        : [
            {
              type,
              path: '.',
              ...(localEntry ? { local: localEntry } : {}),
              ...(remoteEntry ? { remote: remoteEntry } : {}),
            },
          ];

    return {
      provider: 'git',
      direction,
      actions,
      uploadCount: type === 'upload' ? 1 : 0,
      downloadCount: type === 'download' ? 1 : 0,
      deleteCount: 0,
      conflictCount: type === 'conflict' ? 1 : 0,
      details: {
        ahead,
        behind,
        dirty,
        head: head ?? null,
        remoteHead: remoteHead ?? null,
      },
    };
  }

  async apply(
    plan: RemoteSyncPlan,
    options?: SyncProviderOptions,
  ): Promise<RemoteSyncReport> {
    if (options?.dryRun) return zeroReport('git');

    const action = plan.actions[0];
    if (!action || action.type === 'unchanged') return zeroReport('git');

    const startedAt = Date.now();

    if (action.type === 'conflict') {
      throw new GitProviderError(
        'CONFLICT',
        'Local and remote histories diverge; rebase or merge manually',
      );
    }

    if (action.type === 'upload') {
      if (!this.allowPush) {
        throw new GitProviderError(
          'PUSH_DISABLED',
          'Push is disabled for this provider; pass allowPush: true for an explicit sync',
        );
      }

      const dirty = await this.isDirty();
      if (dirty) {
        if (!this.autoCommit) {
          throw new GitProviderError(
            'DIRTY_WORKTREE',
            'Working tree has uncommitted changes and autoCommit is disabled',
          );
        }

        await this.runGit(['add', '-A'], this.localPath);
        await this.runGit(
          [
            '-c',
            `user.name=${this.agentName}`,
            '-c',
            `user.email=${this.agentEmail}`,
            'commit',
            '-m',
            `KBO: sync ${new Date(startedAt).toISOString()}`,
          ],
          this.localPath,
        );
      }

      await this.runGit(
        ['push', '--porcelain', this.remote.url, `HEAD:${this.remote.branch}`],
        this.localPath,
      );

      return {
        provider: 'git',
        uploaded: 1,
        downloaded: 0,
        deleted: 0,
        conflicts: 0,
        startedAt,
        finishedAt: Date.now(),
      };
    }

    if (action.type === 'download') {
      await this.runGit(['merge', '--ff-only', 'FETCH_HEAD'], this.localPath);

      return {
        provider: 'git',
        uploaded: 0,
        downloaded: 1,
        deleted: 0,
        conflicts: 0,
        startedAt,
        finishedAt: Date.now(),
      };
    }

    return zeroReport('git');
  }

  async restore(input: RestoreInput): Promise<RemoteRestoreReport> {
    const startedAt = Date.now();

    if (input.dryRun) {
      const check = await this.testConnection();
      return {
        provider: 'git',
        restored: 0,
        skipped: check.ok ? 1 : 0,
        conflicts: 0,
        startedAt,
        finishedAt: Date.now(),
      };
    }

    await this.runGit(
      [
        'clone',
        '--branch',
        this.remote.branch,
        '--single-branch',
        this.remote.url,
        input.targetPath,
      ],
      undefined,
    );

    return {
      provider: 'git',
      restored: 1,
      skipped: 0,
      conflicts: 0,
      startedAt,
      finishedAt: Date.now(),
    };
  }

  private async ensureRepo(): Promise<void> {
    const result = await this.runGit(
      ['rev-parse', '--is-inside-work-tree'],
      this.localPath,
      true,
    );

    if (result.exitCode !== 0 || result.stdout.trim() !== 'true') {
      throw new GitProviderError(
        'NOT_A_REPO',
        `Not a git work tree: ${this.localPath}`,
        result.stderr,
      );
    }
  }

  private async isDirty(): Promise<boolean> {
    const status = await this.runGit(['status', '--porcelain=v2', '--branch'], this.localPath);
    return status.stdout
      .split('\n')
      .some((line) => line.length > 0 && !line.startsWith('#'));
  }

  private async revParse(ref: string): Promise<string | undefined> {
    const result = await this.runGit(['rev-parse', ref], this.localPath, true);
    return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined;
  }

  private async runGit(
    args: readonly string[],
    cwd: string | undefined,
    allowFailure = false,
  ): Promise<GitCommandResult> {
    let result: GitCommandResult;
    try {
      result = await this.runner.run({
        args,
        ...(cwd ? { cwd } : {}),
        timeoutMs: 30_000,
      });
    } catch (error) {
      if (error instanceof GitProviderError) throw error;
      throw new GitProviderError(
        'COMMAND_FAILED',
        error instanceof Error ? error.message : String(error),
      );
    }

    if (result.exitCode !== 0 && !allowFailure) {
      if (isAuthError(result.stderr)) {
        throw new GitProviderError(
          'AUTH_REQUIRED',
          'Authentication required. Configure git credential helper or SSH key on this device.',
          result.stderr,
        );
      }
      throw new GitProviderError(
        'COMMAND_FAILED',
        `git ${args.join(' ')} failed: ${result.stderr.trim()}`,
        result.stderr,
      );
    }

    return result;
  }
}
