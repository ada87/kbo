import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GitSyncProvider } from '../src/sync/git/provider';
import { SystemGitRunner } from '../src/sync/git/system-runner';

function git(args: readonly string[], cwd?: string): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
      LANG: 'C',
    },
  });
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'KBO-git-'));
  const remotePath = join(root, 'remote.git');
  const workPath = join(root, 'work');
  const restoredPath = join(root, 'restored');

  try {
    git(['init', '--bare', '--initial-branch=main', remotePath]);
    git(['clone', remotePath, workPath]);
    git(['checkout', '-B', 'main'], workPath);
    mkdirSync(join(workPath, 'notes'));
    writeFileSync(join(workPath, 'notes', 'hello.md'), '# Hello\n');
    git(['add', '.'], workPath);
    git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'],
      workPath,
    );
    git(['push', '-u', 'origin', 'main'], workPath);

    const provider = new GitSyncProvider({
      remote: {
        provider: 'git',
        url: remotePath,
        branch: 'main',
        authType: 'system-git',
      },
      localPath: workPath,
      runner: new SystemGitRunner(),
      allowPush: true,
      autoCommit: true,
    });

    const connection = await provider.testConnection();
    assert.equal(connection.ok, true);

    // 未提交改动 -> dirty 触发 upload；apply 自动 commit + push
    writeFileSync(join(workPath, 'notes', 'hello.md'), '# Hello\n\nupdated\n');
    const dirtyPlan = await provider.plan('push');
    assert.equal(dirtyPlan.uploadCount, 1);
    assert.equal(dirtyPlan.conflictCount, 0);

    const report = await provider.apply(dirtyPlan);
    assert.equal(report.uploaded, 1);

    const remoteContent = git(['--git-dir', remotePath, 'show', 'main:notes/hello.md']);
    assert.match(remoteContent, /updated/);

    const cleanPlan = await provider.plan('push');
    assert.equal(cleanPlan.actions.length, 0);

    const restored = await provider.restore({ targetPath: restoredPath });
    assert.equal(restored.restored, 1);
    assert.ok(existsSync(join(restoredPath, 'notes', 'hello.md')));
    assert.match(readFileSync(join(restoredPath, 'notes', 'hello.md'), 'utf8'), /updated/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('git provider integration: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
