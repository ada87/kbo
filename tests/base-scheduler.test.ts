import assert from 'node:assert/strict';
import type { BaseSnapshot, SyncVaultInput } from '../src/base/service';
import { BaseSyncScheduler } from '../src/base/scheduler';

type Trigger = 'manual' | 'onOpen' | 'interval';

function vault(id: string, trigger: Trigger, intervalMinutes = 30) {
  return {
    id,
    name: id,
    description: '',
    enabled: true,
    schemaVersion: 1,
    replicas: [
      {
        deviceId: 'pc',
        path: `/tmp/${id}`,
        role: 'primary',
        enabled: true,
        status: 'unknown',
      },
    ],
    sync: {
      enabled: true,
      remote: {
        provider: 'git',
        url: 'https://example.invalid/vault.git',
        branch: 'main',
        authType: 'system-git',
      },
      direction: 'bidirectional',
      trigger,
      intervalMinutes,
      conflict: 'keep-both',
      autoCommit: true,
      autoPush: false,
      include: [],
      exclude: ['.git/**'],
    },
    createdAt: 0,
  };
}

const snapshot = {
  base: {
    baseVersion: 1,
    schemaVersion: 1,
    createdAt: 0,
    devices: [{ id: 'pc', name: 'PC', platform: 'windows', capabilities: [] }],
    vaults: [
      vault('onopen', 'onOpen'),
      vault('interval', 'interval', 5),
      vault('manual', 'manual'),
      { ...vault('disabled', 'onOpen'), enabled: false },
    ],
    templates: [],
  },
  status: { path: '/tmp/base.json' },
  doctor: { ok: true, checks: [] },
} as unknown as BaseSnapshot;

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function main(): Promise<void> {
  const calls: Array<{ vaultId: string; passphrase?: string }> = [];
  let failVault: string | undefined;

  const service = {
    async snapshot(): Promise<BaseSnapshot> {
      return snapshot;
    },
    async syncVault(input: SyncVaultInput) {
      calls.push({
        vaultId: input.vaultId,
        ...(input.passphrase ? { passphrase: input.passphrase } : {}),
      });
      if (input.vaultId === failVault) throw new Error('boom');
      return { outcome: { ok: true } };
    },
  };

  const scheduled: Array<{ ms: number; run: () => void }> = [];
  let cleared = 0;
  const timers = {
    set(callback: () => void, ms: number) {
      scheduled.push({ ms, run: callback });
      return scheduled.length;
    },
    clear() {
      cleared += 1;
    },
  };

  const scheduler = new BaseSyncScheduler({
    service,
    passphrase: async () => 'secret',
    timers,
  });

  await scheduler.start();
  await flush();

  assert.deepEqual(calls.map((call) => call.vaultId), ['onopen']);
  assert.equal(calls[0]?.passphrase, 'secret');
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0]?.ms, 5 * 60_000);

  scheduled[0]!.run();
  await flush();
  await flush();

  assert.deepEqual(calls.map((call) => call.vaultId), ['onopen', 'interval']);
  assert.equal(scheduled.length, 2);

  failVault = 'onopen';
  const results = await scheduler.runOnce('onOpen');
  assert.equal(results[0]?.ok, false);
  assert.match(results[0]?.error ?? '', /boom/);

  scheduler.stop();
  assert.ok(cleared >= 1);

  failVault = undefined;
  const afterStop = await scheduler.runOnce('onOpen');
  assert.equal(afterStop[0]?.ok, true);

  const lockedCalls: Array<string | undefined> = [];
  const locked = new BaseSyncScheduler({
    service: {
      async snapshot(): Promise<BaseSnapshot> {
        return snapshot;
      },
      async syncVault(input: SyncVaultInput) {
        lockedCalls.push(input.passphrase);
        return { outcome: { ok: true } };
      },
    },
    passphrase: async () => undefined,
    timers,
  });
  await locked.runOnce('onOpen');
  assert.deepEqual(lockedCalls, [undefined]);

  console.log('base scheduler: ok');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
