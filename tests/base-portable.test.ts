import assert from 'node:assert/strict';
import {
  exportBasePortable,
  importBasePortable,
} from '../src/base/portable';

const base = {
  baseVersion: 1,
  schemaVersion: 1,
  createdAt: 1,
  devices: [
    {
      id: 'pc-win',
      name: 'Windows PC',
      platform: 'windows',
    },
  ],
  vaults: [
    {
      id: 'personal',
      name: 'Personal',
      createdAt: 1,
      replicas: [
        {
          deviceId: 'pc-win',
          path: 'D:\\Vaults\\personal',
          role: 'primary',
        },
      ],
      sync: {
        remote: {
          provider: 'git',
          url: 'git@github.com:ada/personal.git',
        },
      },
    },
  ],
};

async function main(): Promise<void> {
  const exported = await exportBasePortable(base, {
    appVersion: '0.1.0',
    now: 1_760_000_000_000,
  });
  assert.equal(exported.ok, true);
  if (!exported.ok) return;

  assert.match(exported.value.manifest.checksum, /^sha256:[a-f0-9]{64}$/);

  const imported = await importBasePortable(exported.value);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.value.vaults[0]?.id, 'personal');
  }

  const tampered = {
    ...exported.value,
    base: {
      ...exported.value.base,
      vaults: exported.value.base.vaults.map((vault) => ({
        ...vault,
        name: 'Tampered',
      })),
    },
  };
  const tamperedResult = await importBasePortable(tampered);
  assert.equal(tamperedResult.ok, false);
  if (!tamperedResult.ok) {
    assert.ok(
      tamperedResult.issues.some((issue) => issue.code === 'base.checksum-mismatch'),
    );
  }

  const invalidManifest = {
    ...exported.value,
    manifest: {
      ...exported.value.manifest,
      format: 'not-KBO',
    },
  };
  const invalidResult = await importBasePortable(invalidManifest);
  assert.equal(invalidResult.ok, false);
}

main()
  .then(() => {
    console.log('base portable: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
