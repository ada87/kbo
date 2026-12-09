import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliIO } from '../src/cli/kbo';
import { SecretStore, SecretStoreError } from '../src/secrets/store';

const PASSPHRASE = 'test-passphrase';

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

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-secrets-'));
  const secretsPath = join(root, 'secrets.enc');
  const store = new SecretStore(secretsPath);

  try {
    await store.init(PASSPHRASE);
    assert.equal(await store.exists(), true);

    const raw = readFileSync(secretsPath, 'utf8');
    assert.equal(raw.includes(PASSPHRASE), false);
    assert.equal(raw.includes('issuer-value'), false);

    await store.set(PASSPHRASE, {
      id: 'apple-asc',
      name: 'Apple App Store Connect',
      scope: 'service:apple',
      fields: {
        issuerId: 'issuer-value',
        keyId: 'key-value',
        p8: '-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----',
      },
      notes: '',
      createdAt: 0,
      updatedAt: 0,
    });

    const listed = await store.list(PASSPHRASE);
    assert.equal(listed.length, 1);
    assert.deepEqual(listed[0]?.fieldNames, ['issuerId', 'keyId', 'p8']);
    assert.equal('fields' in (listed[0] as object), false);

    const item = await store.get(PASSPHRASE, 'apple-asc');
    assert.equal(item.fields.issuerId, 'issuer-value');

    await assert.rejects(
      () => store.get('wrong-passphrase', 'apple-asc'),
      (error: unknown) => {
        assert.ok(error instanceof SecretStoreError);
        assert.equal(error.code, 'INVALID_PASSPHRASE');
        return true;
      },
    );

    await store.set(PASSPHRASE, {
      id: 'openai',
      name: 'OpenAI',
      scope: 'global',
      fields: { value: 'sk-test' },
      notes: '',
      createdAt: 0,
      updatedAt: 0,
    });
    assert.equal((await store.list(PASSPHRASE)).length, 2);

    await store.remove(PASSPHRASE, 'openai');
    assert.equal((await store.list(PASSPHRASE)).length, 1);

    process.env.KBO_SECRETS_FILE = secretsPath;
    process.env.KBO_SECRETS_PASSPHRASE = PASSPHRASE;

    const init = capture();
    assert.equal(await runCli(['secret', 'init'], init.io), 1);
    assert.match(init.stderr(), /ALREADY_INITIALIZED/);

    const set = capture();
    set.io.stdin = (async function* (): AsyncGenerator<string> {
      yield JSON.stringify({ value: 'cli-secret' });
    })();
    assert.equal(
      await runCli(
        ['secret', 'set', 'cli', '--name', 'CLI', '--scope', 'global', '--stdin'],
        set.io,
      ),
      0,
    );

    const list = capture();
    assert.equal(await runCli(['secret', 'list', '--json'], list.io), 0);
    const listPayload = JSON.parse(list.stdout()) as {
      items: Array<{ id: string; fieldNames: string[] }>;
    };
    assert.equal(listPayload.items[0]?.id, 'apple-asc');
    assert.equal(listPayload.items.some((item) => item.id === 'cli'), true);

    const metadata = capture();
    assert.equal(await runCli(['secret', 'get', 'cli', '--json'], metadata.io), 0);
    assert.equal(metadata.stdout().includes('cli-secret'), false);

    const revealed = capture();
    assert.equal(
      await runCli(['secret', 'get', 'cli', '--reveal', '--yes', '--json'], revealed.io),
      0,
    );
    assert.match(revealed.stdout(), /cli-secret/);

    const deniedReveal = capture();
    assert.equal(
      await runCli(['secret', 'get', 'cli', '--reveal', '--json'], deniedReveal.io),
      1,
    );
    assert.match(deniedReveal.stderr(), /requires --yes/);

    const outputPath = join(root, 'run-output.txt');
    process.env.KBO_TEST_OUT = outputPath;
    const run = capture();
    assert.equal(
      await runCli(
        [
          'secret',
          'run',
          '--env',
          'OUT=cli.value',
          '--',
          'node',
          '-e',
          "require('fs').writeFileSync(process.env.KBO_TEST_OUT, process.env.OUT)",
        ],
        run.io,
      ),
      0,
    );
    assert.equal(readFileSync(outputPath, 'utf8'), 'cli-secret');
    delete process.env.KBO_TEST_OUT;

    const removed = capture();
    assert.equal(await runCli(['secret', 'remove', 'cli', '--yes'], removed.io), 0);
  } finally {
    delete process.env.KBO_SECRETS_FILE;
    delete process.env.KBO_SECRETS_PASSPHRASE;
    rmSync(root, { recursive: true, force: true });
  }

  console.log('secrets: ok');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
