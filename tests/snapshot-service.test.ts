import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { TarZstdArchiver } from '../src/vault/snapshot-archive';
import {
  AgeSnapshotCipher,
  SnapshotCryptoError,
  SystemSnapshotCryptoRunner,
} from '../src/vault/snapshot-crypto';
import { NodeSnapshotFileLister } from '../src/vault/snapshot-files';
import {
  SnapshotService,
  SnapshotServiceError,
} from '../src/vault/snapshot-service';
import { LocalSnapshotStore } from '../src/vault/snapshot-store';
import type { SnapshotPolicy } from '../src/vault/snapshot';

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
  const cryptoPath = findCryptoBinary();
  const root = mkdtempSync(join(tmpdir(), 'KBO-snapshot-test-'));
  const vaultPath = join(root, 'vault');
  const backupsPath = join(root, 'backups');
  const workPath = join(root, 'work');
  const wrongRestorePath = join(root, 'wrong-restore');

  try {
    mkdirSync(join(vaultPath, 'notes'), { recursive: true });
    mkdirSync(join(vaultPath, 'attachments'), { recursive: true });
    mkdirSync(join(vaultPath, '.kbo'), { recursive: true });
    mkdirSync(backupsPath, { recursive: true });
    mkdirSync(workPath, { recursive: true });

    writeFileSync(join(vaultPath, 'notes', 'a.md'), '# A\n');
    writeFileSync(join(vaultPath, 'attachments', 'b.txt'), 'B\n');
    writeFileSync(join(vaultPath, '.kbo', 'index.sqlite'), 'excluded');

    const target = { kind: 'local' as const, path: backupsPath };
    const policy: SnapshotPolicy = {
      enabled: true,
      beforeSync: true,
      encryption: 'age-passphrase',
      retention: { daily: 7, weekly: 4, monthly: 12 },
      target,
    };

    const service = new SnapshotService({
      sourceDir: vaultPath,
      files: new NodeSnapshotFileLister(),
      archive: new TarZstdArchiver(),
      cipher: new AgeSnapshotCipher(new SystemSnapshotCryptoRunner(cryptoPath)),
      store: new LocalSnapshotStore(),
      workRoot: workPath,
      now: () => 1_760_000_000_000,
    });

    const artifact = await service.createSnapshot({
      vaultId: 'personal',
      policy,
      trigger: 'manual',
      passphrase: 'correct horse battery staple',
      target,
    });
    assert.ok(artifact);
    if (!artifact) return;

    assert.match(artifact.name, /^personal-.*\.tar\.zst\.age$/);
    assert.ok(existsSync(artifact.path));
    assert.match(artifact.checksum, /^sha256:[a-f0-9]{64}$/);

    const listed = await new LocalSnapshotStore().list(target);
    assert.equal(listed.length, 1);

    await assert.rejects(
      () =>
        service.restoreSnapshot({
          artifact,
          targetPath: wrongRestorePath,
          passphrase: 'wrong passphrase',
        }),
      (error: unknown) => error instanceof SnapshotCryptoError,
    );
    assert.equal(existsSync(wrongRestorePath), false);

    await assert.rejects(
      () =>
        service.restoreSnapshot({
          artifact: { ...artifact, checksum: `sha256:${'0'.repeat(64)}` },
          targetPath: wrongRestorePath,
          passphrase: 'correct horse battery staple',
        }),
      (error: unknown) =>
        error instanceof SnapshotServiceError && error.code === 'CHECKSUM_MISMATCH',
    );
    assert.equal(existsSync(wrongRestorePath), false);

    writeFileSync(join(vaultPath, 'notes', 'a.md'), '# A corrupted\n');
    rmSync(join(vaultPath, 'attachments', 'b.txt'));
    writeFileSync(join(vaultPath, 'extra.md'), 'extra\n');

    const restored = await service.restoreSnapshot({
      artifact,
      targetPath: vaultPath,
      passphrase: 'correct horse battery staple',
    });
    assert.equal(restored.files, 2);
    assert.ok(restored.backupPath && existsSync(restored.backupPath));
    assert.equal(readFileSync(join(vaultPath, 'notes', 'a.md'), 'utf8'), '# A\n');
    assert.equal(readFileSync(join(vaultPath, 'attachments', 'b.txt'), 'utf8'), 'B\n');
    assert.equal(existsSync(join(vaultPath, 'extra.md')), false);
    assert.equal(existsSync(join(vaultPath, '.kbo')), false);
    assert.equal(
      readFileSync(join(restored.backupPath, 'notes', 'a.md'), 'utf8'),
      '# A corrupted\n',
    );

    const preSyncDisabled = await service.createSnapshot({
      vaultId: 'personal',
      policy: { ...policy, enabled: false },
      trigger: 'pre-sync',
      passphrase: 'correct horse battery staple',
      target,
    });
    assert.equal(preSyncDisabled, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('snapshot service: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
