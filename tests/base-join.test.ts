import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseService } from '../src/base/service';
import { FileBaseStore } from '../src/base/store/file/store';
import { BaseDocumentStore } from '../src/vault/base-document-store';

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
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-join-'));
  const remotePath = join(root, 'remote.git');
  const seedPath = join(root, 'seed');
  const baseRoot = join(root, 'base');
  const joinedPath = join(root, 'joined');

  try {
    git(['init', '--bare', '--initial-branch=main', remotePath]);
    git(['clone', remotePath, seedPath]);
    git(['checkout', '-B', 'main'], seedPath);
    writeFileSync(join(seedPath, 'hello.md'), '# Hello\n');
    git(['add', '.'], seedPath);
    git(
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'],
      seedPath,
    );
    git(['push', '-u', 'origin', 'main'], seedPath);

    const store = new FileBaseStore({ root: baseRoot });
    const service = new BaseService({
      store,
      defaultDevice: { id: 'pc-a', name: 'A', platform: 'windows' },
      now: () => 1_760_000_000_000,
    });

    await service.ensureInitialized();
    await service.addVault({
      id: 'demo',
      name: 'Demo',
      path: seedPath,
      deviceId: 'pc-a',
      sync: {
        remote: {
          provider: 'git',
          url: remotePath,
          branch: 'main',
          authType: 'system-git',
        },
      },
    });
    await service.addVault({
      id: 'cloud',
      name: 'Cloud',
      path: join(root, 'cloud-a'),
      deviceId: 'pc-a',
      sync: {
        remote: {
          provider: 'webdav',
          url: 'https://dav.example.com',
          root: '/cloud',
        },
        maxDelete: 10,
      },
    });

    const joined = await service.joinDevice({
      device: { id: 'pc-b', name: 'B', platform: 'linux' },
      assignments: [{ vaultId: 'demo', path: joinedPath, clone: true }],
    });

    assert.equal(joined.deviceCreated, true);
    assert.equal(joined.assignments[0]?.replicaCreated, true);
    assert.equal(joined.assignments[0]?.cloned, true, joined.assignments[0]?.error);
    assert.equal(existsSync(join(joinedPath, 'hello.md')), true);

    const replica = joined.snapshot.base.vaults
      .find((vault) => vault.id === 'demo')
      ?.replicas.find((item) => item.deviceId === 'pc-b');
    assert.equal(replica?.role, 'replica');
    assert.equal(replica?.path, joinedPath);

    const docs = new BaseDocumentStore({ baseRoot, deviceId: 'pc-b' });
    const listing = await docs.listVaults();
    assert.deepEqual(
      listing.vaults.map((vault) => vault.id),
      ['demo'],
    );
    const read = await docs.read('demo:hello.md');
    assert.equal(read.title, 'Hello');

    const again = await service.joinDevice({
      device: { id: 'pc-b', name: 'B2', platform: 'linux' },
      assignments: [{ vaultId: 'demo', path: joinedPath, clone: true }],
    });
    assert.equal(again.deviceCreated, false);
    assert.equal(again.assignments[0]?.replicaCreated, false);
    assert.equal(again.assignments[0]?.cloned, false);
    assert.equal(again.assignments[0]?.error, undefined);
    assert.equal(again.snapshot.base.devices.length, 2);
    assert.equal(
      again.snapshot.base.vaults
        .find((vault) => vault.id === 'demo')
        ?.replicas.filter((item) => item.deviceId === 'pc-b').length,
      1,
    );

    const unknown = await service.joinDevice({
      device: { id: 'pc-c', name: 'C', platform: 'windows' },
      assignments: [{ vaultId: 'missing', path: join(root, 'missing') }],
    });
    assert.match(unknown.assignments[0]?.error ?? '', /Unknown vault/);

    const cloud = await service.joinDevice({
      device: { id: 'pc-c', name: 'C', platform: 'windows' },
      assignments: [{ vaultId: 'cloud', path: join(root, 'cloud-c'), clone: true }],
    });
    assert.equal(cloud.assignments[0]?.cloned, false);
    assert.match(cloud.assignments[0]?.error ?? '', /Only git vaults/);

    const cloudListing = await new BaseDocumentStore({
      baseRoot,
      deviceId: 'pc-c',
    }).listVaults();
    assert.equal(cloudListing.vaults.find((vault) => vault.id === 'cloud')?.available, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base join: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
