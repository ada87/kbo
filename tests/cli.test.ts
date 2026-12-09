import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliIO } from '../src/cli/kbo';

function capture(): { io: CliIO; stdout: () => string; stderr: () => string } {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
    },
    stdout: () => out,
    stderr: () => err,
  };
}

function writeBase(root: string, vaultPath: string, backupPath: string): void {
  const base = {
    baseVersion: 1,
    schemaVersion: 1,
    createdAt: 1_760_000_000_000,
    devices: [{ id: 'pc-test', name: 'Test PC', platform: 'windows' }],
    vaults: [
      {
        id: 'demo',
        name: 'Demo',
        description: 'Demo vault',
        enabled: true,
        schemaVersion: 1,
        replicas: [
          {
            deviceId: 'pc-test',
            path: vaultPath,
            role: 'primary',
            enabled: true,
            status: 'ready',
          },
        ],
        sync: {
          enabled: true,
          remote: {
            provider: 'git',
            url: 'https://example.invalid/demo.git',
            branch: 'main',
            authType: 'system-git',
          },
          direction: 'bidirectional',
          trigger: 'manual',
          conflict: 'keep-both',
          autoCommit: true,
          autoPush: false,
          include: [],
          exclude: ['.kbo/**', '.git/**'],
        },
        backup: {
          snapshot: {
            enabled: true,
            beforeSync: true,
            encryption: 'age-passphrase',
            retention: { daily: 7, weekly: 4, monthly: 12 },
            target: { kind: 'local', path: backupPath },
          },
        },
        createdAt: 1_760_000_000_000,
      },
    ],
    templates: [],
  };
  writeFileSync(join(root, 'base.json'), `${JSON.stringify(base, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'KBO-cli-test-'));
  const vault = join(root, 'vault');
  const backups = join(root, 'backups');
  delete process.env.KBO_SNAPSHOT_PASSPHRASE;

  try {
    mkdirSync(join(vault, 'notes'), { recursive: true });
    mkdirSync(backups, { recursive: true });
    writeFileSync(
      join(vault, 'notes', 'alpha.md'),
      '---\ntitle: "Alpha"\ntags: ["demo"]\n---\n\nAlpha has a needle in it.\n',
    );
    writeBase(root, vault, backups);

    const vaults = capture();
    assert.equal(await runCli(['vaults', '--base', root, '--json'], vaults.io), 0);
    const vaultsPayload = JSON.parse(vaults.stdout()) as {
      base: { path: string; deviceId: string };
      vaults: Array<{ id: string; description: string; available: boolean }>;
    };
    assert.equal(vaultsPayload.base.deviceId, 'pc-test');
    assert.equal(vaultsPayload.vaults[0]?.id, 'demo');
    assert.equal(vaultsPayload.vaults[0]?.description, 'Demo vault');
    assert.equal(vaultsPayload.vaults[0]?.available, true);

    const list = capture();
    assert.equal(await runCli(['list', '--base', root, '--json'], list.io), 0);
    const listPayload = JSON.parse(list.stdout()) as {
      count: number;
      documents: Array<{ id: string; vaultId: string }>;
    };
    assert.equal(listPayload.count, 1);
    assert.equal(listPayload.documents[0]?.id, 'demo:notes/alpha.md');
    assert.equal(listPayload.documents[0]?.vaultId, 'demo');

    const search = capture();
    assert.equal(
      await runCli(['search', 'needle', '--base', root, '--json'], search.io),
      0,
    );
    const searchPayload = JSON.parse(search.stdout()) as {
      count: number;
      documents: Array<{ id: string }>;
    };
    assert.equal(searchPayload.count, 1);
    assert.equal(searchPayload.documents[0]?.id, 'demo:notes/alpha.md');

    const read = capture();
    assert.equal(
      await runCli(['read', 'demo:notes/alpha.md', '--base', root, '--json'], read.io),
      0,
    );
    const readPayload = JSON.parse(read.stdout()) as { title: string; content: string };
    assert.equal(readPayload.title, 'Alpha');
    assert.match(readPayload.content, /needle/);

    const denied = capture();
    assert.equal(
      await runCli(
        ['create', '--base', root, '--title', 'Denied', '--content', 'nope'],
        denied.io,
      ),
      1,
    );
    assert.match(denied.stderr(), /requires --allow-write/);

    const create = capture();
    assert.equal(
      await runCli(
        [
          'create',
          '--base',
          root,
          '--vault',
          'demo',
          '--title',
          'Created Doc',
          '--content',
          'created body',
          '--tags',
          'one,two',
          '--allow-write',
          '--json',
        ],
        create.io,
      ),
      0,
    );
    const created = JSON.parse(create.stdout()) as {
      id: string;
      vaultId: string;
      path: string;
      title: string;
    };
    assert.equal(created.vaultId, 'demo');
    assert.equal(created.title, 'Created Doc');
    assert.equal(created.id, `demo:${created.path}`);
    assert.ok(existsSync(join(vault, created.path)));
    assert.match(readFileSync(join(vault, created.path), 'utf8'), /created body/);

    const idempotentOne = capture();
    await runCli(
      [
        'create',
        '--base',
        root,
        '--vault',
        'demo',
        '--title',
        'Idempotent',
        '--content',
        'once',
        '--client-request-id',
        'req-1',
        '--allow-write',
        '--json',
      ],
      idempotentOne.io,
    );
    const first = JSON.parse(idempotentOne.stdout()) as { id: string };

    const idempotentTwo = capture();
    await runCli(
      [
        'create',
        '--base',
        root,
        '--vault',
        'demo',
        '--title',
        'Idempotent',
        '--content',
        'twice',
        '--client-request-id',
        'req-1',
        '--allow-write',
        '--json',
      ],
      idempotentTwo.io,
    );
    const second = JSON.parse(idempotentTwo.stdout()) as { id: string };
    assert.equal(second.id, first.id);

    const sync = capture();
    const syncCode = await runCli(['sync', '--base', root, '--plan', '--json'], sync.io);
    assert.equal(syncCode, 1);
    const syncPayload = JSON.parse(sync.stdout()) as {
      dryRun: boolean;
      outcomes: Array<{ ok: boolean; error?: { code: string } }>;
    };
    assert.equal(syncPayload.dryRun, true);
    assert.equal(syncPayload.outcomes[0]?.ok, false);
    assert.equal(syncPayload.outcomes[0]?.error?.code, 'NOT_A_REPO');

    const snapshotList = capture();
    assert.equal(
      await runCli(['snapshot', '--base', root, '--list', '--json'], snapshotList.io),
      0,
    );
    const snapshotPayload = JSON.parse(snapshotList.stdout()) as {
      lists: Array<{ vaultId: string; artifacts: unknown[] }>;
    };
    assert.equal(snapshotPayload.lists[0]?.vaultId, 'demo');
    assert.equal(snapshotPayload.lists[0]?.artifacts.length, 0);

    const snapshotCreate = capture();
    assert.equal(
      await runCli(['snapshot', '--base', root, '--json'], snapshotCreate.io),
      1,
    );
    const snapshotOutcome = JSON.parse(snapshotCreate.stdout()) as {
      outcomes: Array<{ ok: boolean; error?: { code: string } }>;
    };
    assert.equal(snapshotOutcome.outcomes[0]?.error?.code, 'EMPTY_PASSPHRASE');

    const fresh = join(root, 'fresh-base');
    const init = capture();
    assert.equal(
      await runCli(
        ['init', '--base', fresh, '--device', 'pc-a', '--name', 'A', '--json'],
        init.io,
      ),
      0,
    );
    const initPayload = JSON.parse(init.stdout()) as {
      base: { devices: Array<{ id: string }> };
      status: { path: string };
    };
    assert.equal(initPayload.base.devices[0]?.id, 'pc-a');
    assert.ok(existsSync(join(fresh, 'base.json')));

    const initAgain = capture();
    assert.equal(
      await runCli(['init', '--base', fresh, '--device', 'pc-b'], initAgain.io),
      1,
    );
    assert.match(initAgain.stderr(), /already exists/);

    const joinNoDevice = capture();
    assert.equal(await runCli(['join', '--base', fresh], joinNoDevice.io), 1);
    assert.match(joinNoDevice.stderr(), /requires --device/);

    const joinResult = capture();
    assert.equal(
      await runCli(
        ['join', '--base', fresh, '--device', 'pc-b', '--name', 'B', '--json'],
        joinResult.io,
      ),
      0,
    );
    const joinPayload = JSON.parse(joinResult.stdout()) as {
      deviceCreated: boolean;
      snapshot: { base: { devices: Array<{ id: string }> } };
    };
    assert.equal(joinPayload.deviceCreated, true);
    assert.equal(joinPayload.snapshot.base.devices.length, 2);

    const joinVault = capture();
    assert.equal(
      await runCli(
        [
          'join',
          '--base',
          root,
          '--device',
          'pc-new',
          '--name',
          'New',
          '--vault',
          `demo=${vault}`,
          '--json',
        ],
        joinVault.io,
      ),
      0,
    );
    const joinVaultPayload = JSON.parse(joinVault.stdout()) as {
      assignments: Array<{ replicaCreated: boolean; error?: string }>;
    };
    assert.equal(joinVaultPayload.assignments[0]?.replicaCreated, true);
    assert.equal(joinVaultPayload.assignments[0]?.error, undefined);

    const newDeviceList = capture();
    assert.equal(
      await runCli(['list', '--base', root, '--device', 'pc-new', '--json'], newDeviceList.io),
      0,
    );
    const newDevicePayload = JSON.parse(newDeviceList.stdout()) as {
      count: number;
      documents: Array<{ id: string }>;
    };
    assert.ok(newDevicePayload.count >= 1);
    assert.ok(newDevicePayload.documents.every((document) => document.id.startsWith('demo:')));

    const help = capture();
    assert.equal(await runCli(['help'], help.io), 0);
    assert.match(help.stdout(), /kbo 0.1.0/);

    const mcp = capture();
    mcp.io.stdin = (async function* (): AsyncGenerator<string> {
      yield `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      })}\n`;
      yield `${JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      })}\n`;
    })();
    assert.equal(await runCli(['mcp', '--base', root], mcp.io), 0);
    assert.equal(mcp.stdout().trim().split('\n').length, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('kbo cli: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
