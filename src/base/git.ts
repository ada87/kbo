import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SystemGitRunner } from '../sync/git/system-runner';
import type { GitCommandRunner } from '../sync/git/types';
import { parseGitConfig } from '../vault/detect';

export type BaseGitInfo = {
  isGitRepo: boolean;
  remote?: string;
  branch?: string;
};

export type BaseLinkResult = BaseGitInfo & {
  pushed: boolean;
  restored: boolean;
  error?: string;
  needsChoice?: boolean;
  localVaults?: number;
  remoteVaults?: number;
};

export type BaseLinkMode = 'auto' | 'create' | 'restore' | 'local' | 'merge';

export async function readBaseGit(root: string): Promise<BaseGitInfo> {
  try {
    const info = await stat(join(root, '.git'));
    if (!info.isDirectory() && !info.isFile()) return { isGitRepo: false };
  } catch {
    return { isGitRepo: false };
  }

  try {
    const config = parseGitConfig(await readFile(join(root, '.git', 'config'), 'utf8'));
    return {
      isGitRepo: true,
      ...(config.remote ? { remote: config.remote } : {}),
      ...(config.branch ? { branch: config.branch } : {}),
    };
  } catch {
    return { isGitRepo: true };
  }
}

/**
 * A Base must be syncable: turn the local base root into a Git repo and push it
 * to the remote the user provides. Existing remotes are never overwritten.
 */
type BaseFile = {
  devices?: Array<{ id?: unknown }>;
  vaults?: Array<{ id?: unknown }>;
} & Record<string, unknown>;

async function readLocalBase(root: string): Promise<BaseFile | undefined> {
  try {
    return JSON.parse(await readFile(join(root, 'base.json'), 'utf8')) as BaseFile;
  } catch {
    return undefined;
  }
}

function mergeList(
  remote: Array<Record<string, unknown>> | undefined,
  local: Array<Record<string, unknown>> | undefined,
): Array<Record<string, unknown>> {
  const merged = new Map<string, Record<string, unknown>>();
  for (const item of remote ?? []) merged.set(String(item.id), item);
  for (const item of local ?? []) merged.set(String(item.id), item);
  return [...merged.values()];
}

function mergeBase(local: BaseFile, remote: BaseFile): BaseFile {
  return {
    ...remote,
    devices: mergeList(remote.devices, local.devices),
    vaults: mergeList(remote.vaults, local.vaults),
  } as BaseFile;
}

export async function linkBase(
  root: string,
  url: string,
  branch = 'main',
  mode: BaseLinkMode = 'auto',
  runner: GitCommandRunner = new SystemGitRunner(),
): Promise<BaseLinkResult> {
  const target = url.trim();
  if (!target) throw new Error('Git remote is required');

  const current = await readBaseGit(root);
  if (current.remote && current.remote !== target) {
    throw new Error(`Base already syncs to ${current.remote}; use that remote instead`);
  }

  const run = async (args: string[], timeoutMs = 30_000): Promise<string> => {
    const result = await runner.run({ args, cwd: root, timeoutMs });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr.trim() || `git ${args[0]} failed with code ${result.exitCode}`);
    }
    return result.stdout;
  };

  if (!current.isGitRepo) {
    await run(['init', '-b', branch]);
  }
  if (!current.remote) {
    await run(['remote', 'add', 'origin', target]);
  }

  const local = await readLocalBase(root);
  const localVaults = local?.vaults?.length ?? 0;

  const fetchBase = async (): Promise<BaseFile | undefined> => {
    try {
      await run(['fetch', 'origin', branch], 120_000);
    } catch (error) {
      const text = error instanceof Error ? error.message : '';
      if (/couldn't find remote ref|not found/i.test(text)) return undefined;
      throw error;
    }
    try {
      return JSON.parse(await run(['show', 'FETCH_HEAD:base.json'])) as BaseFile;
    } catch {
      return undefined;
    }
  };

  let strategy = mode;
  if (strategy === 'auto') {
    const remote = await fetchBase();
    if (!remote) {
      strategy = 'create';
    } else if (localVaults > 0) {
      return {
        isGitRepo: true,
        remote: target,
        branch,
        pushed: false,
        restored: false,
        needsChoice: true,
        localVaults,
        remoteVaults: remote.vaults?.length ?? 0,
      };
    } else {
      strategy = 'restore';
    }
  }

  if (strategy === 'restore') {
    try {
      await run(['fetch', 'origin', branch], 120_000);
      await run(['show', 'FETCH_HEAD:base.json']);
    } catch {
      throw new Error('这个地址里没有找到之前的知识库设置');
    }
    await rm(join(root, 'base.json'), { force: true });
    await run(['checkout', '-B', branch, 'FETCH_HEAD']);
    return { isGitRepo: true, remote: target, branch, pushed: false, restored: true };
  }

  if (strategy === 'local' || strategy === 'merge') {
    await run(['add', 'base.json']);
    const staged = await run(['status', '--porcelain']);
    if (staged.trim()) {
      await run([
        '-c',
        'user.name=KBO',
        '-c',
        'user.email=kbo@localhost',
        'commit',
        '-m',
        'chore: local KBO base',
      ]);
    }
    const remote = await fetchBase();
    if (!remote) {
      strategy = 'create';
    } else {
      await run(['merge', '--allow-unrelated-histories', '-s', 'ours', 'FETCH_HEAD']);
      if (strategy === 'merge' && local) {
        await writeFile(join(root, 'base.json'), `${JSON.stringify(mergeBase(local, remote), null, 2)}\n`);
      }
      await run(['add', 'base.json']);
      const status = await run(['status', '--porcelain']);
      if (status.trim()) {
        await run([
          '-c',
          'user.name=KBO',
          '-c',
          'user.email=kbo@localhost',
          'commit',
          '-m',
          'chore: merge local KBO base',
        ]);
      }
      const push = await runner.run({
        args: ['push', 'origin', branch],
        cwd: root,
        timeoutMs: 120_000,
      });
      return {
        isGitRepo: true,
        remote: target,
        branch,
        pushed: push.exitCode === 0,
        restored: false,
        ...(push.exitCode === 0 ? {} : { error: push.stderr.trim() || 'git push failed' }),
      };
    }
  }

  await run(['add', 'base.json']);
  const status = await run(['status', '--porcelain']);
  if (status.trim()) {
    await run([
      '-c',
      'user.name=KBO',
      '-c',
      'user.email=kbo@localhost',
      'commit',
      '-m',
      'chore: initialize KBO base',
    ]);
  }

  const push = await runner.run({ args: ['push', '-u', 'origin', branch], cwd: root, timeoutMs: 120_000 });
  return {
    isGitRepo: true,
    remote: target,
    branch,
    pushed: push.exitCode === 0,
    restored: false,
    ...(push.exitCode === 0 ? {} : { error: push.stderr.trim() || 'git push failed' }),
  };
}
