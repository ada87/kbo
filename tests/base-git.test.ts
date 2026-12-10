import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { linkBase, readBaseGit } from '../src/base/git';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-git-'));

  try {
    const remote = join(root, 'remote.git');
    git(root, ['init', '--bare', remote]);

    const base = join(root, 'base');
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, 'base.json'), '{"baseVersion":1}\n');

    assert.deepEqual(await readBaseGit(base), { isGitRepo: false });

    const linked = await linkBase(base, remote, 'main');
    assert.equal(linked.isGitRepo, true);
    assert.equal(linked.remote, remote);
    assert.equal(linked.pushed, true, linked.error ?? '');
    assert.equal(git(remote, ['rev-parse', '--is-bare-repository']).trim(), 'true');
    assert.match(git(remote, ['log', '--oneline', 'main']), /initialize KBO base/);

    const info = await readBaseGit(base);
    assert.equal(info.isGitRepo, true);
    assert.equal(info.remote, remote);

    await assert.rejects(
      () => linkBase(base, join(root, 'other.git'), 'main'),
      /already syncs to/,
    );

    console.log('base git: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
