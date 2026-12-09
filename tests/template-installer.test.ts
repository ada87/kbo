import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyTemplateToNewVault, TemplateApplyError } from '../src/base/template-apply';
import {
  TemplateInstallError,
  TemplateInstaller,
} from '../src/base/template-installer';
import { SystemGitRunner } from '../src/sync/git/system-runner';

const manifest = {
  id: 'local-demo',
  name: 'Local Demo',
  version: '1.0.0',
  manifestVersion: 1,
  schemaVersion: 1,
  description: 'Local template test',
  variables: [
    {
      key: 'title',
      label: 'Title',
      required: true,
    },
  ],
  files: ['README.md', 'AGENTS.md', 'notes/.keep'],
  permissions: {
    scripts: false,
    network: false,
  },
};

function writeTemplate(
  root: string,
  overrides: Partial<typeof manifest> = {},
  extraFiles: Record<string, string> = {},
): string {
  const dir = join(root, `template-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(dir, 'notes'), { recursive: true });
  writeFileSync(
    join(dir, 'template.json'),
    JSON.stringify({ ...manifest, ...overrides }, null, 2),
  );
  writeFileSync(join(dir, 'README.md'), '# {{title}}\n');
  writeFileSync(join(dir, 'AGENTS.md'), '# Conventions\n');
  writeFileSync(join(dir, 'notes', '.keep'), '');
  for (const [path, content] of Object.entries(extraFiles)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

function sha256File(path: string): string {
  return `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
}

function git(args: readonly string[], cwd?: string): void {
  execFileSync('git', [...args], {
    cwd,
    stdio: 'pipe',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'KBO-template-test-'));
  const cacheRoot = join(root, 'cache');
  const workRoot = join(root, 'work');
  const installer = new TemplateInstaller({
    cacheRoot,
    workRoot,
    git: new SystemGitRunner(),
    now: () => 1_760_000_000_000,
  });

  try {
    mkdirSync(workRoot, { recursive: true });

    // local import + apply
    const localDir = writeTemplate(root);
    const installedLocal = await installer.install({ kind: 'local', path: localDir });
    assert.equal(installedLocal.manifest.id, 'local-demo');
    assert.match(installedLocal.checksum, /^sha256:[a-f0-9]{64}$/);
    assert.ok(existsSync(installedLocal.packageDir));

    const localVault = join(root, 'vault-local');
    const appliedLocal = await applyTemplateToNewVault({
      targetPath: localVault,
      packageDir: installedLocal.packageDir,
      manifest: installedLocal.manifest,
      variables: { title: 'Personal Notes' },
      source: installedLocal.source,
      checksum: installedLocal.checksum,
      now: 1_760_000_000_001,
    });
    assert.equal(readFileSync(join(localVault, 'README.md'), 'utf8'), '# Personal Notes\n');
    assert.ok(existsSync(join(localVault, 'AGENTS.md')));
    assert.ok(existsSync(join(localVault, 'notes', '.keep')));
    assert.equal(appliedLocal.lock.id, 'local-demo');
    assert.equal(
      JSON.parse(readFileSync(join(localVault, 'template.lock'), 'utf8')).checksum,
      installedLocal.checksum,
    );

    await assert.rejects(
      () =>
        applyTemplateToNewVault({
          targetPath: localVault,
          packageDir: installedLocal.packageDir,
          manifest: installedLocal.manifest,
          variables: { title: 'Again' },
          source: installedLocal.source,
          checksum: installedLocal.checksum,
          now: 1_760_000_000_002,
        }),
      (error: unknown) =>
        error instanceof TemplateApplyError && error.code === 'TARGET_EXISTS',
    );

    await assert.rejects(
      () =>
        applyTemplateToNewVault({
          targetPath: join(root, 'vault-missing-variable'),
          packageDir: installedLocal.packageDir,
          manifest: installedLocal.manifest,
          variables: {},
          source: installedLocal.source,
          checksum: installedLocal.checksum,
          now: 1_760_000_000_003,
        }),
      (error: unknown) =>
        error instanceof TemplateApplyError && error.code === 'MISSING_VARIABLE',
    );

    // checksum deterministic
    const installedAgain = await installer.install({ kind: 'local', path: localDir });
    assert.equal(installedAgain.checksum, installedLocal.checksum);

    // same id/version with changed content -> conflict
    writeFileSync(join(localDir, 'README.md'), '# {{title}} changed\n');
    await assert.rejects(
      () => installer.install({ kind: 'local', path: localDir }),
      (error: unknown) =>
        error instanceof TemplateInstallError && error.code === 'VERSION_CONFLICT',
    );

    // builtin
    const builtin = await installer.install({
      kind: 'builtin',
      id: 'plain',
      version: '1.0.0',
    });
    const builtinVault = join(root, 'vault-builtin');
    await applyTemplateToNewVault({
      targetPath: builtinVault,
      packageDir: builtin.packageDir,
      manifest: builtin.manifest,
      variables: { title: 'Builtin Vault' },
      source: builtin.source,
      checksum: builtin.checksum,
      now: 1_760_000_000_004,
    });
    assert.equal(readFileSync(join(builtinVault, 'README.md'), 'utf8'), '# Builtin Vault\n\nA plain KBO.\n');

    const wikiBuiltin = await installer.install({
      kind: 'builtin',
      id: 'llm-wiki',
      version: '1.0.0',
    });
    const wikiVault = join(root, 'vault-wiki');
    await applyTemplateToNewVault({
      targetPath: wikiVault,
      packageDir: wikiBuiltin.packageDir,
      manifest: wikiBuiltin.manifest,
      variables: { title: 'Wiki Vault' },
      source: wikiBuiltin.source,
      checksum: wikiBuiltin.checksum,
      now: 1_760_000_000_007,
    });
    assert.ok(existsSync(join(wikiVault, 'raw', '.keep')));
    assert.ok(existsSync(join(wikiVault, 'wiki', 'index.md')));
    assert.ok(existsSync(join(wikiVault, 'template.lock')));

    // script rejection
    const scriptDir = writeTemplate(root, { id: 'script-demo' }, { 'evil.sh': 'rm -rf /' });
    await assert.rejects(
      () => installer.install({ kind: 'local', path: scriptDir }),
      (error: unknown) =>
        error instanceof TemplateInstallError && error.code === 'SCRIPT_NOT_ALLOWED',
    );

    // missing manifest file
    const missingDir = writeTemplate(root, {
      id: 'missing-demo',
      files: ['README.md', 'missing.md'],
    });
    await assert.rejects(
      () => installer.install({ kind: 'local', path: missingDir }),
      (error: unknown) =>
        error instanceof TemplateInstallError && error.code === 'MISSING_FILE',
    );

    // archive import
    const archiveSource = writeTemplate(root, { id: 'archive-demo' });
    const archivePath = join(root, 'template.tar');
    execFileSync('tar', ['-cf', archivePath, '-C', archiveSource, '.'], { stdio: 'pipe' });
    const archiveChecksum = sha256File(archivePath);
    const installedArchive = await installer.install({
      kind: 'archive',
      url: archivePath,
      checksum: archiveChecksum,
    });
    const archiveVault = join(root, 'vault-archive');
    await applyTemplateToNewVault({
      targetPath: archiveVault,
      packageDir: installedArchive.packageDir,
      manifest: installedArchive.manifest,
      variables: { title: 'Archive Vault' },
      source: installedArchive.source,
      checksum: installedArchive.checksum,
      now: 1_760_000_000_005,
    });
    assert.equal(readFileSync(join(archiveVault, 'README.md'), 'utf8'), '# Archive Vault\n');

    // git import
    const gitSource = writeTemplate(root, { id: 'git-demo' });
    git(['init'], gitSource);
    git(['checkout', '-B', 'main'], gitSource);
    git(['add', '.'], gitSource);
    git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'template'],
      gitSource,
    );
    const installedGit = await installer.install({
      kind: 'git',
      url: gitSource,
      ref: 'main',
    });
    assert.equal(installedGit.manifest.id, 'git-demo');
    assert.equal(existsSync(join(installedGit.packageDir, '.git')), false);
    const gitVault = join(root, 'vault-git');
    await applyTemplateToNewVault({
      targetPath: gitVault,
      packageDir: installedGit.packageDir,
      manifest: installedGit.manifest,
      variables: { title: 'Git Vault' },
      source: installedGit.source,
      checksum: installedGit.checksum,
      now: 1_760_000_000_006,
    });
    assert.equal(
      readFileSync(join(gitVault, 'README.md'), 'utf8').replace(/\r\n/g, '\n'),
      '# Git Vault\n',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('template installer: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
