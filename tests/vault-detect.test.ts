import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectDirectory, parseGitConfig } from '../src/vault/detect';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-detect-'));

  try {
    const config = parseGitConfig(
      [
        '[core]',
        '  repositoryformatversion = 0',
        '[remote "origin"]',
        '  url = git@github.com:ada/notes.git',
        '  fetch = +refs/heads/*:refs/remotes/origin/*',
        '[branch "main"]',
        '  remote = origin',
        '  merge = refs/heads/main',
      ].join('\n'),
    );
    assert.equal(config.remote, 'git@github.com:ada/notes.git');
    assert.equal(config.branch, 'main');

    const missing = await detectDirectory(join(root, 'missing'));
    assert.equal(missing.exists, false);

    const plain = join(root, 'plain');
    mkdirSync(join(plain, 'notes'), { recursive: true });
    writeFileSync(join(plain, 'notes', 'a.md'), '# A');
    writeFileSync(join(plain, 'notes', 'b.txt'), 'b');
    const plainInfo = await detectDirectory(plain);
    assert.equal(plainInfo.exists, true);
    assert.equal(plainInfo.isDirectory, true);
    assert.equal(plainInfo.isGitRepo, false);
    assert.equal(plainInfo.fileCount, 2);
    assert.equal(plainInfo.markdownCount, 1);
    assert.equal(plainInfo.name, 'plain');

    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    writeFileSync(
      join(repo, '.git', 'config'),
      '[remote "origin"]\n  url = https://example.com/notes.git\n[branch "dev"]\n  merge = refs/heads/dev\n',
    );
    const repoInfo = await detectDirectory(repo);
    assert.equal(repoInfo.isGitRepo, true);
    assert.equal(repoInfo.gitRemote, 'https://example.com/notes.git');
    assert.equal(repoInfo.gitBranch, 'dev');
    assert.equal(repoInfo.empty, true);

    console.log('vault detect: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
