import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseDocumentStore } from '../src/vault/base-document-store';
import { DocumentStoreError } from '../src/vault/document-store';

function writeBase(root: string, vaults: Array<{ id: string; path: string; description: string }>): void {
  const base = {
    baseVersion: 1,
    schemaVersion: 1,
    createdAt: 1_760_000_000_000,
    devices: [{ id: 'pc-test', name: 'Test PC', platform: 'windows' }],
    vaults: vaults.map((vault) => ({
      id: vault.id,
      name: vault.id.toUpperCase(),
      description: vault.description,
      enabled: true,
      schemaVersion: 1,
      replicas: [
        {
          deviceId: 'pc-test',
          path: vault.path,
          role: 'primary',
          enabled: true,
          status: 'ready',
        },
      ],
      createdAt: 1_760_000_000_000,
    })),
    templates: [],
  };
  writeFileSync(join(root, 'base.json'), `${JSON.stringify(base, null, 2)}\n`, 'utf8');
}

async function expectError(
  work: Promise<unknown>,
  code: DocumentStoreError['code'],
): Promise<void> {
  await assert.rejects(work, (error: unknown) => {
    assert.ok(error instanceof DocumentStoreError, 'expected DocumentStoreError');
    assert.equal(error.code, code);
    return true;
  });
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-base-docs-'));
  const vaultA = join(root, 'vault-a');
  const vaultB = join(root, 'vault-b');

  try {
    mkdirSync(join(vaultA, 'notes'), { recursive: true });
    mkdirSync(join(vaultB, 'notes'), { recursive: true });

    writeFileSync(join(vaultA, 'notes', 'alpha.md'), '# Alpha\n\nneedle in a\n');
    writeFileSync(join(vaultA, 'notes', 'shared.md'), '# Shared A\n\nneedle shared\n');
    writeFileSync(join(vaultB, 'notes', 'shared.md'), '# Shared B\n\nneedle shared\n');

    writeBase(root, [
      { id: 'vault-a', path: vaultA, description: 'First vault' },
      { id: 'vault-b', path: vaultB, description: 'Second vault' },
    ]);

    const store = new BaseDocumentStore({ baseRoot: root, deviceId: 'pc-test' });

    const listing = await store.listVaults();
    assert.equal(listing.base.deviceId, 'pc-test');
    assert.equal(listing.vaults.length, 2);
    assert.equal(listing.vaults[0]?.description, 'First vault');
    assert.equal(listing.vaults[0]?.available, true);

    const recent = await store.listRecent(10);
    assert.equal(recent.length, 3);
    assert.ok(recent.every((document) => document.id.includes(':')));

    const search = await store.search('needle', 10);
    assert.equal(search.length, 3);
    assert.deepEqual(
      search.map((document) => document.id).sort(),
      ['vault-a:notes/alpha.md', 'vault-a:notes/shared.md', 'vault-b:notes/shared.md'],
    );

    const scopedSearch = await store.search('needle', 10, 'vault-b');
    assert.equal(scopedSearch.length, 1);
    assert.equal(scopedSearch[0]?.id, 'vault-b:notes/shared.md');

    const prefixed = await store.read('vault-a:notes/alpha.md');
    assert.equal(prefixed.title, 'Alpha');
    assert.equal(prefixed.vaultId, 'vault-a');

    const bare = await store.read('notes/alpha.md');
    assert.equal(bare.vaultId, 'vault-a');

    await expectError(store.read('notes/shared.md'), 'AMBIGUOUS');
    await expectError(store.read('vault-a:notes/missing.md'), 'NOT_FOUND');
    await expectError(store.read('notes/alpha.md', 'vault-b'), 'NOT_FOUND');
    await expectError(store.search('needle', 10, 'vault-z'), 'NOT_FOUND');

    await expectError(
      store.create({ title: 'No vault', content: 'body' }),
      'INVALID_INPUT',
    );

    const created = await store.create({
      vaultId: 'vault-b',
      title: 'Created',
      content: 'created body',
    });
    assert.equal(created.vaultId, 'vault-b');
    assert.match(created.id, /^vault-b:documents\/created-\d+\.md$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('base documents: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
