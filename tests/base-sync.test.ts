import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BaseService } from '../src/base/service';
import { FileBaseStore } from '../src/base/store/file/store';

const PASSPHRASE = 'test-passphrase';

function findCryptoBinary(): string {
  const candidates = [
    process.env.KBO_SNAPSHOT_CRYPTO,
    resolve(process.cwd(), 'native/target/release/snapshot-crypto.exe'),
    resolve(process.cwd(), 'native/target/release/snapshot-crypto'),
  ].filter((value): value is string => Boolean(value));

  const found = candidates.find((candidate) => existsSync(candidate));
  assert.ok(found, 'snapshot-crypto binary not found; build native/snapshot-crypto first');
  return found;
}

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

function commitAll(path: string, message: string): void {
  git(['add', '.'], path);
  git(
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', message],
    path,
  );
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-sync-'));
  const remotePath = join(root, 'remote.git');
  const workPath = join(root, 'work');
  const otherPath = join(root, 'other');
  const baseRoot = join(root, 'base');
  const backupsPath = join(root, 'backups');

  process.env.KBO_SNAPSHOT_CRYPTO = findCryptoBinary();

  try {
    mkdirSync(backupsPath, { recursive: true });
    git(['init', '--bare', '--initial-branch=main', remotePath]);
    git(['clone', remotePath, workPath]);
    git(['checkout', '-B', 'main'], workPath);
    writeFileSync(join(workPath, 'notes.md'), '# Notes\n');
    commitAll(workPath, 'init');
    git(['push', '-u', 'origin', 'main'], workPath);

    const store = new FileBaseStore({ root: baseRoot });
    const service = new BaseService({
      store,
      defaultDevice: { id: 'pc-test', name: 'Test PC', platform: 'windows' },
      now: () => 1_760_000_000_000,
    });

    await service.ensureInitialized();
    await service.addVault({
      id: 'demo',
      name: 'Demo',
      description: 'Sync target',
      path: workPath,
      deviceId: 'pc-test',
      sync: {
        remote: {
          provider: 'git',
          url: remotePath,
          branch: 'main',
          authType: 'system-git',
        },
        direction: 'bidirectional',
        autoCommit: true,
        autoPush: true,
      },
      snapshot: {
        enabled: true,
        beforeSync: true,
        encryption: 'age-passphrase',
        retention: { daily: 7, weekly: 4, monthly: 12 },
        target: { kind: 'local', path: backupsPath },
      },
    });

    writeFileSync(join(workPath, 'notes.md'), '# Notes\n\nlocal change\n');

    const plan = await service.syncVault({ vaultId: 'demo', dryRun: true });
    assert.equal(plan.outcome.ok, true);
    assert.equal(plan.outcome.plan?.uploadCount, 1);
    assert.equal(plan.outcome.report, undefined);
    assert.equal(git(['--git-dir', remotePath, 'rev-list', '--count', 'main']).trim(), '1');
    assert.equal(
      plan.snapshot.base.vaults[0]?.replicas[0]?.lastSyncAt,
      undefined,
      'dry run must not write sync state',
    );

    await assert.rejects(
      () => service.syncVault({ vaultId: 'demo' }),
      /passphrase is missing/,
    );

    const synced = await service.syncVault({ vaultId: 'demo', passphrase: PASSPHRASE });
    assert.equal(synced.outcome.ok, true);
    assert.equal(synced.outcome.report?.uploaded, 1);
    assert.equal(git(['--git-dir', remotePath, 'rev-list', '--count', 'main']).trim(), '2');
    assert.ok(readdirSync(backupsPath).length >= 1, 'pre-sync snapshot must be written');

    const replica = synced.snapshot.base.vaults[0]?.replicas[0];
    assert.equal(replica?.status, 'ready');
    assert.equal(typeof replica?.lastSyncAt, 'number');
    assert.equal(replica?.lastSyncError, undefined);

    const unchanged = await service.syncVault({ vaultId: 'demo', passphrase: PASSPHRASE });
    assert.equal(unchanged.outcome.ok, true);
    assert.equal(unchanged.outcome.plan?.uploadCount, 0);
    assert.equal(unchanged.outcome.plan?.downloadCount, 0);

    git(['clone', remotePath, otherPath]);
    writeFileSync(join(otherPath, 'remote.md'), '# Remote\n');
    commitAll(otherPath, 'remote change');
    git(['push', 'origin', 'main'], otherPath);

    writeFileSync(join(workPath, 'local.md'), '# Local\n');
    commitAll(workPath, 'local change');

    const conflict = await service.syncVault({ vaultId: 'demo', passphrase: PASSPHRASE });
    assert.equal(conflict.outcome.ok, false);
    assert.equal(conflict.outcome.error?.code, 'CONFLICT');
    const conflictedReplica = conflict.snapshot.base.vaults[0]?.replicas[0];
    assert.equal(conflictedReplica?.status, 'error');
    assert.match(conflictedReplica?.lastSyncError ?? '', /CONFLICT/);

    const persisted = await store.load();
    assert.match(persisted.vaults[0]?.replicas[0]?.lastSyncError ?? '', /CONFLICT/);

    await service.updateSync({
      vaultId: 'demo',
      sync: {
        remote: {
          provider: 'webdav',
          url: 'https://dav.example.com',
          root: '/demo',
        },
        maxDelete: 10,
      },
    });
    const unsupported = await service.syncVault({
      vaultId: 'demo',
      passphrase: PASSPHRASE,
    });
    assert.equal(unsupported.outcome.ok, false);
    assert.equal(unsupported.outcome.error?.code, 'NOT_IMPLEMENTED');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base sync: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
