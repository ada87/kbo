import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    writeFileSync(join(base, 'base.json'), '{"baseVersion":1,"source":"remote"}\n');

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

    const restored = join(root, 'restored');
    mkdirSync(restored, { recursive: true });
    writeFileSync(join(restored, 'base.json'), '{"baseVersion":1,"source":"local-stale"}\n');
    const result = await linkBase(restored, remote, 'main', 'restore');
    assert.equal(result.restored, true);
    assert.equal(result.remote, remote);
    assert.match(readFileSync(join(restored, 'base.json'), 'utf8'), /"source":"remote"/);

    const empty = join(root, 'empty.git');
    git(root, ['init', '--bare', empty]);
    const fresh = join(root, 'fresh');
    mkdirSync(fresh, { recursive: true });
    writeFileSync(join(fresh, 'base.json'), '{}\n');
    await assert.rejects(
      () => linkBase(fresh, empty, 'main', 'restore'),
      /没有找到/,
    );

    console.log('base git: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
