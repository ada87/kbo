import assert from 'node:assert/strict';
import React from 'react';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { BaseService } from '../src/base/service';
import { FileBaseStore } from '../src/base/store/file/store';
import { BaseApp } from '../src/base/ui/BaseApp';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-ui-'));
  const store = new FileBaseStore({ root });
  const service = new BaseService({
    store,
    defaultDevice: { id: 'pc-win', name: 'Windows PC', platform: 'windows' },
    now: () => 1_760_000_000_000,
  });

  try {
    await service.ensureInitialized();
    await service.addVault({
      id: 'personal',
      name: 'Personal',
      description: 'Personal knowledge vault',
      path: 'D:\\Vaults\\personal',
      deviceId: 'pc-win',
      sync: {
        remote: {
          provider: 'git',
          url: 'git@github.com:ada/personal.git',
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

    const snapshot = await service.snapshot();
    const html = renderToStaticMarkup(<BaseApp initial={snapshot} />);

    for (const text of [
      'Base',
      'Doctor',
      'Devices',
      'Vaults',
      'Replicas',
      'Sync',
      'Backup',
      'Windows PC',
      'personal',
      'Personal knowledge vault',
      'pc-win',
      'git',
      'snapshot: on',
      'base.json',
    ]) {
      assert.ok(html.includes(text), `missing UI text: ${text}`);
    }

    assert.ok(html.includes('Run Doctor'));
    assert.ok(html.includes('Add vault'));
    assert.ok(html.includes('one-line description for agents'));
    assert.ok(html.includes('Sync now'));
    assert.ok(html.includes('Plan'));
    assert.ok(html.includes('Snapshot now'));
    assert.ok(html.includes('age passphrase (snapshot / pre-sync, not saved)'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base ui: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
