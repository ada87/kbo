import assert from 'node:assert/strict';
import {
  runHooks,
  type HookDecision,
  type SyncHookEvent,
  type SyncLifecycleHook,
} from '../src/sync/hooks';

async function main(): Promise<void> {
  const preflight: SyncHookEvent = {
    type: 'sync.preflight',
    vaultId: 'personal',
    provider: 'git',
    attempt: 1,
  };

  function hook(
    id: string,
    kind: SyncLifecycleHook['kind'],
    run: SyncLifecycleHook['run'],
  ): SyncLifecycleHook {
    return {
      id,
      phase: 'sync.preflight',
      kind,
      run,
    };
  }

  const abort: HookDecision = { action: 'abort', reason: 'stop' };

  const guardFirst = await runHooks(
    [
      hook('guard-a', 'guard', async () => abort),
      hook('guard-b', 'guard', async () => ({ action: 'continue' })),
    ],
    preflight,
    { now: 1 },
  );
  assert.equal(guardFirst.decision.action, 'abort');
  assert.equal(guardFirst.records.length, 1);
  assert.equal(guardFirst.records[0]?.hookId, 'guard-a');

  const observerError = await runHooks(
    [
      hook('observer-a', 'observer', async () => {
        throw new Error('notify failed');
      }),
      hook('guard-b', 'guard', async () => ({ action: 'continue' })),
    ],
    preflight,
    { now: 1 },
  );
  assert.equal(observerError.decision.action, 'continue');
  assert.equal(observerError.records.length, 2);
  assert.equal(observerError.records[0]?.status, 'error');
  assert.equal(observerError.records[1]?.status, 'ok');

  const guardError = await runHooks(
    [
      hook('guard-a', 'guard', async () => {
        throw new Error('check failed');
      }),
    ],
    preflight,
    { now: 1 },
  );
  assert.equal(guardError.decision.action, 'abort');
  assert.equal(guardError.records[0]?.status, 'error');

  const noHooks = await runHooks([], preflight, { now: 1 });
  assert.equal(noHooks.decision.action, 'continue');
  assert.equal(noHooks.records.length, 0);
}

main()
  .then(() => {
    console.log('sync hooks: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
