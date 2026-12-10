import { readFile, rm, stat } from 'node:fs/promises';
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
};

export type BaseLinkMode = 'create' | 'restore';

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
export async function linkBase(
  root: string,
  url: string,
  branch = 'main',
  mode: BaseLinkMode = 'create',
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

  if (mode === 'restore') {
    try {
      await run(['fetch', 'origin', branch], 120_000);
    } catch {
      throw new Error('这个地址里没有找到之前的知识库设置');
    }
    try {
      await run(['show', `FETCH_HEAD:base.json`]);
    } catch {
      throw new Error('这个地址里没有找到之前的知识库设置');
    }
    // The freshly created local base.json would block the checkout.
    await rm(join(root, 'base.json'), { force: true });
    await run(['checkout', '-B', branch, 'FETCH_HEAD']);
    return { isGitRepo: true, remote: target, branch, pushed: false, restored: true };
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
