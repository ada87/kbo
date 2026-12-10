import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BaseService, BaseSnapshot } from '../src/base/service';
import { dispatchBaseAction, type StartupState } from '../src/base/dispatch';
import { UiPrefsStore } from '../src/ui/prefs';
import { startupTarget } from '../src/web/shell/routing';

function baseWith(vaultIds: string[]): BaseSnapshot {
  return {
    base: {
      baseVersion: 1,
      schemaVersion: 1,
      createdAt: 0,
      devices: [{ id: 'pc', name: 'PC', platform: 'windows', capabilities: [] }],
      vaults: vaultIds.map((id) => ({ id, name: id, enabled: true, replicas: [] })),
      templates: [],
    },
    status: { path: '/tmp/base.json' },
    doctor: { ok: true, checks: [] },
  } as unknown as BaseSnapshot;
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-startup-'));

  try {
    // Routing decision, independent of the host.
    assert.equal(startupTarget({ vaultCount: 0 }), 'welcome');
    assert.equal(startupTarget({ vaultCount: 2 }), 'base');
    assert.equal(startupTarget({ vaultCount: 0, lastVaultId: 'notes' }), 'vault');

    const prefs = new UiPrefsStore({ path: join(root, 'ui.json') });
    const service = {
      async snapshot() {
        return baseWith(['notes', 'work']);
      },
    } as unknown as BaseService;

    const empty = (await dispatchBaseAction(
      service,
      'startup',
      undefined,
      undefined,
      undefined,
      undefined,
      prefs,
    )) as StartupState;
    assert.equal(empty.vaultCount, 2);
    assert.equal(empty.lastVaultId, undefined);
    assert.equal(empty.deviceId, 'pc');

    await prefs.markOpened('work', 'reader');
    const resumed = (await dispatchBaseAction(
      service,
      'startup',
      undefined,
      undefined,
      undefined,
      undefined,
      prefs,
    )) as StartupState;
    assert.equal(resumed.lastVaultId, 'work');

    // A stale last vault that no longer exists must not be resumed.
    await prefs.markOpened('deleted', 'reader');
    const stale = (await dispatchBaseAction(
      service,
      'startup',
      undefined,
      undefined,
      undefined,
      undefined,
      prefs,
    )) as StartupState;
    assert.equal(stale.lastVaultId, undefined);

    console.log('startup: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
