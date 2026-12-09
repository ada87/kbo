import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileBaseStore } from '../src/base/store/file/store';

const baseSample = {
  baseVersion: 1,
  schemaVersion: 1,
  createdAt: 1_760_000_000_000,
  devices: [
    { id: 'pc-win', name: 'Windows PC', platform: 'windows' },
    { id: 'pc-mac', name: 'Mac', platform: 'macos' },
  ],
  vaults: [
    {
      id: 'personal',
      name: 'Personal',
      description: 'Personal knowledge vault',
      createdAt: 1_760_000_000_000,
      template: { id: 'llm-wiki', version: '1.0.0' },
      replicas: [
        { deviceId: 'pc-win', path: 'D:\\Vaults\\personal', role: 'primary' },
        { deviceId: 'pc-mac', path: '/Users/ada/Vaults/personal', role: 'readonly' },
      ],
      sync: {
        remote: { provider: 'git', url: 'git@github.com:ada/personal.git' },
      },
      backup: {
        snapshot: {
          enabled: true,
          target: { kind: 'local', path: 'D:\\Backups' },
        },
      },
    },
  ],
  templates: [
    {
      id: 'llm-wiki',
      version: '1.0.0',
      source: 'builtin:llm-wiki@1.0.0',
      checksum: `sha256:${'a'.repeat(64)}`,
    },
  ],
};

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-store-'));
  const store = new FileBaseStore({ root });

  try {
    assert.equal(await store.isEmpty(), true);
    assert.equal(existsSync(join(root, 'base.json')), false);

    await store.save(baseSample);

    const path = join(root, 'base.json');
    assert.equal(existsSync(path), true);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.endsWith('\n'));

    const loaded = await store.load();
    assert.equal(loaded.vaults[0]?.id, 'personal');
    assert.equal(loaded.vaults[0]?.description, 'Personal knowledge vault');
    assert.equal(loaded.vaults[0]?.sync?.remote.provider, 'git');
    assert.equal(loaded.vaults[0]?.backup?.snapshot.target?.kind, 'local');
    assert.equal(loaded.vaults[0]?.replicas.length, 2);
    assert.equal(loaded.templates[0]?.id, 'llm-wiki');

    const status = await store.status();
    const expected = `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
    assert.equal(status.revision, expected);
    assert.equal(status.baseVersion, 1);
    assert.equal(status.schemaVersion, 1);

    const verified = await store.verify();
    assert.equal(verified.ok, true);

    writeFileSync(path, '{ not json');
    const broken = await store.verify();
    assert.equal(broken.ok, false);
    if (!broken.ok) {
      assert.ok(broken.issues.some((issue) => issue.code === 'base.invalid-json'));
    }

    await assert.rejects(
      () => store.save({ ...baseSample, devices: [] }),
      /invalid Base/i,
    );

    await store.save(baseSample);
    await assert.rejects(
      () =>
        store.save({
          ...baseSample,
          vaults: [
            {
              ...baseSample.vaults[0]!,
              sync: {
                ...baseSample.vaults[0]!.sync,
                token: 'must-not-be-stored',
              },
            },
          ],
        } as never),
      /credential/i,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base store: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
