import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBaseHttpServer } from '../src/base/http/server';

const TOKEN = 'test-token';

function writeBase(root: string, vaultPath: string): void {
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
        createdAt: 1_760_000_000_000,
      },
    ],
    templates: [],
  };
  writeFileSync(join(root, 'base.json'), `${JSON.stringify(base, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-web-test-'));
  const vault = join(root, 'vault');
  const staticDir = join(root, 'web');
  process.env.KBO_SECRETS_FILE = join(root, 'secrets.enc');

  try {
    mkdirSync(join(vault, 'notes'), { recursive: true });
    writeFileSync(join(vault, 'notes', 'alpha.md'), '# Alpha\n\nneedle in a haystack\n');
    writeBase(root, vault);

    mkdirSync(staticDir, { recursive: true });
    writeFileSync(join(staticDir, 'reader.html'), '<!doctype html><h1>KBO Reader</h1>');
    writeFileSync(join(staticDir, 'app.js'), 'console.log(1);\n');

    const server = await createBaseHttpServer({
      root,
      staticDir,
      token: TOKEN,
      port: 0,
      now: () => 1_760_000_000_000,
    });
    const base = `http://127.0.0.1:${server.port}`;

    try {
      const unauthorized = await fetch(`${base}/api/docs/vaults`);
      assert.equal(unauthorized.status, 401);

      const badToken = await fetch(`${base}/?token=wrong`, { redirect: 'manual' });
      assert.equal(badToken.status, 401);

      const bootstrap = await fetch(`${base}/?token=${TOKEN}`, { redirect: 'manual' });
      assert.equal(bootstrap.status, 302);
      const setCookie = bootstrap.headers.get('set-cookie') ?? '';
      assert.match(setCookie, /kbo_token=test-token/);
      const cookie = setCookie.split(';')[0] ?? '';

      const readerPage = await fetch(`${base}/reader.html`);
      assert.equal(readerPage.status, 200);
      assert.match(await readerPage.text(), /KBO Reader/);

      const asset = await fetch(`${base}/app.js`);
      assert.equal(asset.status, 200);

      const vaults = (await (
        await fetch(`${base}/api/docs/vaults`, { headers: { Cookie: cookie } })
      ).json()) as { vaults: Array<{ id: string }> };
      assert.equal(vaults.vaults[0]?.id, 'demo');

      const recent = (await (
        await fetch(`${base}/api/docs/recent?limit=10`, { headers: { Cookie: cookie } })
      ).json()) as Array<{ id: string }>;
      assert.equal(recent[0]?.id, 'demo:notes/alpha.md');

      const search = (await (
        await fetch(`${base}/api/docs/search?q=needle`, { headers: { Cookie: cookie } })
      ).json()) as Array<{ id: string }>;
      assert.equal(search[0]?.id, 'demo:notes/alpha.md');

      const document = (await (
        await fetch(`${base}/api/docs/read?id=demo:notes/alpha.md`, {
          headers: { Cookie: cookie },
        })
      ).json()) as { title: string; content: string };
      assert.equal(document.title, 'Alpha');
      assert.match(document.content, /needle/);

      const bearer = await fetch(`${base}/api/docs/vaults`, {
        headers: { Authorization: `Bearer ${TOKEN}` },
      });
      assert.equal(bearer.status, 200);

      const snapshot = (await (
        await fetch(`${base}/api/base`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'snapshot' }),
        })
      ).json()) as { base: { devices: Array<{ id: string }> } };
      assert.equal(snapshot.base.devices[0]?.id, 'pc-test');

      const secretCall = async (
        action: string,
        payload?: unknown,
      ): Promise<{ status: number; body: unknown }> => {
        const response = await fetch(`${base}/api/base`, {
          method: 'POST',
          headers: {
            Cookie: cookie,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action, payload }),
        });
        return { status: response.status, body: await response.json() };
      };

      const secretStatus = await secretCall('secretStatus');
      assert.equal((secretStatus.body as { initialized: boolean }).initialized, false);

      const initialized = await secretCall('secretInit', {
        passphrase: 'device-password',
      });
      assert.equal((initialized.body as { unlocked: boolean }).unlocked, true);

      const savedSecret = await secretCall('saveSecret', {
        id: 'test',
        name: 'Test',
        scope: 'global',
        fields: { value: 'secret-value' },
      });
      assert.equal(savedSecret.status, 200);

      const listedSecrets = await secretCall('listSecrets');
      assert.equal(JSON.stringify(listedSecrets.body).includes('secret-value'), false);

      const revealedSecret = await secretCall('revealSecret', { id: 'test' });
      assert.equal(
        (revealedSecret.body as { fields: { value: string } }).fields.value,
        'secret-value',
      );

      const locked = await secretCall('secretLock');
      assert.equal((locked.body as { unlocked: boolean }).unlocked, false);

      const lockedList = await secretCall('listSecrets');
      assert.equal(lockedList.status, 400);

      const traversal = await fetch(`${base}/..%2fbase.json`);
      assert.equal(traversal.status, 404);
    } finally {
      await server.close();
    }
  } finally {
    delete process.env.KBO_SECRETS_FILE;
    rmSync(root, { recursive: true, force: true });
  }

  console.log('kbo web: ok');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
