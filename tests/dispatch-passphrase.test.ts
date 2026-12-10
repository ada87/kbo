import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BaseService, CreateSnapshotInput, SyncVaultInput } from '../src/base/service';
import { dispatchBaseAction } from '../src/base/dispatch';
import { SecretSession } from '../src/secrets/session';
import { SecretStore } from '../src/secrets/store';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-dispatch-'));
  const secrets = new SecretSession(new SecretStore(join(root, 'secrets.enc')));

  try {
    const syncs: SyncVaultInput[] = [];
    const snapshots: CreateSnapshotInput[] = [];
    const service = {
      async syncVault(input: SyncVaultInput) {
        syncs.push(input);
        return { snapshot: {}, outcome: { ok: true } };
      },
      async createSnapshot(input: CreateSnapshotInput) {
        snapshots.push(input);
        return { snapshot: {}, outcome: { ok: true } };
      },
    } as unknown as BaseService;

    // Locked: no passphrase is injected.
    await dispatchBaseAction(service, 'sync', { vaultId: 'a' }, secrets);
    assert.equal(syncs[0]?.passphrase, undefined);

    await secrets.init('device-password');
    await dispatchBaseAction(service, 'sync', { vaultId: 'b' }, secrets);
    assert.equal(syncs[1]?.passphrase, 'device-password');

    await dispatchBaseAction(service, 'sync', { vaultId: 'c', passphrase: 'explicit' }, secrets);
    assert.equal(syncs[2]?.passphrase, 'explicit');

    await dispatchBaseAction(service, 'createSnapshot', { vaultId: 'd', passphrase: '' }, secrets);
    assert.equal(snapshots[0]?.passphrase, 'device-password');

    await dispatchBaseAction(service, 'createSnapshot', { vaultId: 'e', passphrase: 'explicit' }, secrets);
    assert.equal(snapshots[1]?.passphrase, 'explicit');

    await secrets.lock();
    await dispatchBaseAction(service, 'sync', { vaultId: 'f' }, secrets);
    assert.equal(syncs[3]?.passphrase, undefined);

    console.log('dispatch passphrase: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
