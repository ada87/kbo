import { readFile, stat } from 'node:fs/promises';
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
  error?: string;
};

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

  if (!current.remote) {
    await run(['remote', 'add', 'origin', target]);
  }

  const push = await runner.run({ args: ['push', '-u', 'origin', branch], cwd: root, timeoutMs: 120_000 });
  return {
    isGitRepo: true,
    remote: target,
    branch,
    pushed: push.exitCode === 0,
    ...(push.exitCode === 0 ? {} : { error: push.stderr.trim() || 'git push failed' }),
  };
}
