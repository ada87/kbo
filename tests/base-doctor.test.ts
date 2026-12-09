import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diagnoseBase } from '../src/base/doctor';
import { FileBaseStore } from '../src/base/store/file/store';

const baseSample = {
  baseVersion: 1,
  schemaVersion: 1,
  createdAt: 1_760_000_000_000,
  devices: [{ id: 'pc-win', name: 'Windows PC', platform: 'windows' }],
  vaults: [
    {
      id: 'personal',
      name: 'Personal',
      description: '',
      createdAt: 1_760_000_000_000,
      template: { id: 'llm-wiki', version: '1.0.0' },
      replicas: [
        { deviceId: 'pc-win', path: 'D:\\Vaults\\personal', role: 'primary' },
      ],
      sync: {
        remote: { provider: 'git', url: 'git@github.com:ada/personal.git' },
      },
    },
  ],
};

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-doctor-'));
  const store = new FileBaseStore({ root });

  try {
    const missing = await diagnoseBase(store);
    assert.equal(missing.ok, false);
    assert.ok(missing.checks.some((check) => check.id === 'base.file'));

    await store.save(baseSample);
    const clean = await diagnoseBase(store);
    assert.equal(clean.ok, true);
    assert.ok(clean.checks.some((check) => check.id === 'base.file' && check.level === 'ok'));
    assert.ok(clean.checks.some((check) => check.id === 'base.version'));

    const unregistered = {
      ...baseSample,
      vaults: [
        {
          ...baseSample.vaults[0]!,
          template: { id: 'custom-template', version: '1.0.0' },
        },
      ],
    };
    await store.save(unregistered);
    const missingTemplate = await diagnoseBase(store);
    assert.equal(missingTemplate.ok, true);
    assert.ok(
      missingTemplate.checks.some((check) => check.id === 'base.template-missing'),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base doctor: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
