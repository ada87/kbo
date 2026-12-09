import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBaseHttpServer } from '../src/base/http/server';

type Snapshot = {
  base: {
    devices: Array<{ id: string }>;
    vaults: Array<{
      id: string;
      description: string;
      sync?: { remote: { provider: string } };
      replicas: Array<{ status: string; lastSyncError?: string }>;
    }>;
  };
  status: { path: string };
  doctor: { ok: boolean };
};

type SyncPayload = {
  snapshot: Snapshot;
  outcome: { ok: boolean; error?: { code: string } };
};

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-http-'));
  const notARepo = join(root, 'not-a-repo');
  mkdirSync(notARepo, { recursive: true });
  const server = await createBaseHttpServer({
    root,
    port: 0,
    now: () => 1_760_000_000_000,
  });
  const base = `http://127.0.0.1:${server.port}`;

  try {
    const health = (await (await fetch(`${base}/health`)).json()) as {
      ok: boolean;
      name: string;
    };
    assert.equal(health.ok, true);
    assert.equal(health.name, 'kbo');
    assert.equal(existsSync(join(root, 'base.json')), true);

    const initial = (await (await fetch(`${base}/api/base`)).json()) as Snapshot;
    assert.equal(initial.base.devices[0]?.id, 'pc-local');

    const added = (await (
      await fetch(`${base}/api/base`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'addVault',
          payload: {
            id: 'personal',
            name: 'Personal',
            description: 'Personal knowledge vault',
            path: notARepo,
            deviceId: 'pc-local',
            sync: {
              remote: {
                provider: 'git',
                url: 'git@github.com:ada/personal.git',
                branch: 'main',
              },
            },
          },
        }),
      })
    ).json()) as Snapshot;
    assert.equal(added.base.vaults[0]?.id, 'personal');
    assert.equal(added.base.vaults[0]?.description, 'Personal knowledge vault');
    assert.equal(added.base.vaults[0]?.sync?.remote.provider, 'git');

    const doctor = (await (
      await fetch(`${base}/api/base`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'doctor' }),
      })
    ).json()) as Snapshot;
    assert.equal(doctor.doctor.ok, true);

    const persisted = (await (await fetch(`${base}/api/base`)).json()) as Snapshot;
    assert.equal(persisted.base.vaults.length, 1);

    const syncResponse = await fetch(`${base}/api/base`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync', payload: { vaultId: 'personal' } }),
    });
    assert.equal(syncResponse.status, 200);
    const syncPayload = (await syncResponse.json()) as SyncPayload;
    assert.equal(syncPayload.outcome.ok, false);
    assert.equal(syncPayload.outcome.error?.code, 'NOT_A_REPO');
    assert.equal(syncPayload.snapshot.base.vaults[0]?.replicas[0]?.status, 'error');
    assert.match(syncPayload.snapshot.base.vaults[0]?.replicas[0]?.lastSyncError ?? '', /NOT_A_REPO/);

    const unknown = await fetch(`${base}/api/base`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'base/delete' }),
    });
    assert.equal(unknown.status, 400);
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base http: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
