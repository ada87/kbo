import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BaseService } from '../src/base/service';
import { FileBaseStore } from '../src/base/store/file/store';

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

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-snapshot-'));
  const vaultPath = join(root, 'vault');
  const backupsPath = join(root, 'backups');
  const baseRoot = join(root, 'base');

  process.env.KBO_SNAPSHOT_CRYPTO = findCryptoBinary();

  try {
    mkdirSync(join(vaultPath, 'notes'), { recursive: true });
    mkdirSync(backupsPath, { recursive: true });
    writeFileSync(join(vaultPath, 'notes', 'a.md'), '# A\n\noriginal\n');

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
      path: vaultPath,
      deviceId: 'pc-test',
      snapshot: {
        enabled: true,
        beforeSync: true,
        encryption: 'age-passphrase',
        retention: { daily: 7, weekly: 4, monthly: 12 },
        target: { kind: 'local', path: backupsPath },
      },
    });

    const missingPassphrase = await service.createSnapshot({
      vaultId: 'demo',
      passphrase: '   ',
    });
    assert.equal(missingPassphrase.outcome.ok, false);
    assert.equal(missingPassphrase.outcome.error?.code, 'EMPTY_PASSPHRASE');

    const created = await service.createSnapshot({
      vaultId: 'demo',
      passphrase: 'correct horse battery staple',
    });
    assert.equal(created.outcome.ok, true, JSON.stringify(created.outcome.error));
    const artifact = created.outcome.artifact;
    assert.ok(artifact);
    assert.match(artifact.name, /^demo-.*\.tar\.zst\.age$/);
    assert.equal(existsSync(join(backupsPath, artifact.name)), true);
    assert.equal(created.outcome.retention?.remove.length, 0);

    const listed = await service.listSnapshots({ vaultId: 'demo' });
    assert.equal(listed.artifacts.length, 1);
    assert.equal(listed.artifacts[0]?.name, artifact.name);

    const baseText = readFileSync(join(baseRoot, 'base.json'), 'utf8');
    assert.equal(baseText.includes('correct horse battery staple'), false);

    writeFileSync(join(vaultPath, 'notes', 'a.md'), '# A\n\nchanged\n');

    const restored = await service.restoreSnapshot({
      vaultId: 'demo',
      name: artifact.name,
      passphrase: 'correct horse battery staple',
    });
    assert.equal(restored.report.artifact.name, artifact.name);
    assert.equal(restored.report.files, 1);
    assert.match(readFileSync(join(vaultPath, 'notes', 'a.md'), 'utf8'), /original/);
    assert.ok(restored.report.backupPath);
    assert.equal(existsSync(restored.report.backupPath), true);

    await assert.rejects(
      () =>
        service.restoreSnapshot({
          vaultId: 'demo',
          name: artifact.name,
          passphrase: 'wrong passphrase',
        }),
      /passphrase|decrypt|age/i,
    );

    await assert.rejects(
      () =>
        service.restoreSnapshot({
          vaultId: 'demo',
          name: 'missing.tar.zst.age',
          passphrase: 'correct horse battery staple',
        }),
      /not found/i,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base snapshot: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
