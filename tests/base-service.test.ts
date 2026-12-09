import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseService } from '../src/base/service';
import { FileBaseStore } from '../src/base/store/file/store';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-service-'));
  const store = new FileBaseStore({ root });
  const service = new BaseService({
    store,
    defaultDevice: { id: 'pc-win', name: 'Windows PC', platform: 'windows' },
    now: () => 1_760_000_000_000,
  });

  try {
    await service.ensureInitialized();
    let snapshot = await service.snapshot();
    assert.equal(snapshot.base.devices.length, 1);
    assert.equal(snapshot.base.devices[0]?.id, 'pc-win');
    assert.equal(snapshot.doctor.ok, true);
    assert.ok(snapshot.status.path.endsWith('base.json'));

    snapshot = await service.addDevice({
      id: 'pc-mac',
      name: 'Mac',
      platform: 'macos',
    });
    assert.equal(snapshot.base.devices.length, 2);

    snapshot = await service.addVault({
      id: 'personal',
      name: 'Personal',
      description: 'Personal knowledge vault',
      path: 'D:\\Vaults\\personal',
      deviceId: 'pc-win',
      sync: {
        remote: {
          provider: 'git',
          url: 'git@github.com:ada/personal.git',
          branch: 'main',
        },
      },
      snapshot: {
        enabled: true,
        beforeSync: true,
        encryption: 'age-passphrase',
        retention: { daily: 7, weekly: 4, monthly: 12 },
        target: { kind: 'local', path: 'D:\\Backups' },
      },
    });
    assert.equal(snapshot.base.vaults.length, 1);
    assert.equal(snapshot.base.vaults[0]?.description, 'Personal knowledge vault');
    assert.equal(snapshot.base.vaults[0]?.replicas[0]?.role, 'primary');

    snapshot = await service.addReplica({
      vaultId: 'personal',
      deviceId: 'pc-mac',
      path: '/Users/ada/Vaults/personal',
      role: 'readonly',
    });
    assert.equal(snapshot.base.vaults[0]?.replicas.length, 2);

    snapshot = await service.updateSync({
      vaultId: 'personal',
      sync: {
        remote: {
          provider: 'webdav',
          url: 'https://dav.example.com',
          root: '/personal',
        },
        maxDelete: 25,
      },
    });
    assert.equal(snapshot.base.vaults[0]?.sync?.remote.provider, 'webdav');
    assert.equal(snapshot.base.vaults[0]?.sync?.maxDelete, 25);

    snapshot = await service.updateBackup({
      vaultId: 'personal',
      snapshot: {
        enabled: true,
        beforeSync: false,
        encryption: 'age-passphrase',
        retention: { daily: 3, weekly: 2, monthly: 1 },
        target: { kind: 'local', path: 'D:\\Backups2' },
      },
    });
    assert.equal(snapshot.base.vaults[0]?.backup?.snapshot.beforeSync, false);
    assert.equal(snapshot.base.vaults[0]?.backup?.snapshot.retention.daily, 3);

    const doctor = await service.runDoctor();
    assert.equal(doctor.ok, true);
    assert.ok(doctor.checks.some((check) => check.id === 'base.file'));

    const persisted = await new FileBaseStore({ root }).load();
    assert.equal(persisted.devices.length, 2);
    assert.equal(persisted.vaults[0]?.sync?.remote.provider, 'webdav');

    await assert.rejects(
      () =>
        service.addDevice({
          id: 'pc-win',
          name: 'Duplicate',
          platform: 'windows',
        }),
      /already exists/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base service: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
