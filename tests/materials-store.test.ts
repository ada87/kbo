import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MaterialsStore } from '../src/materials/store';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-materials-store-'));
  const file = join(root, 'materials.json');

  try {
    const store = new MaterialsStore({ path: file, now: () => 1000 });

    const empty = await store.list();
    assert.deepEqual(empty, []);

    const folder = await store.add({ name: '设计稿', kind: 'folder', path: join(root, 'design') });
    assert.equal(folder.enabled, true);
    assert.equal(folder.kind, 'folder');
    assert.match(folder.id, /^mat_/);
    assert.equal(folder.createdAt, 1000);

    const env = await store.add({
      name: '本地服务',
      kind: 'env',
      variables: [{ name: 'DATABASE_URL', purpose: '本地 Postgres' }],
    });
    assert.equal(env.variables?.[0]?.name, 'DATABASE_URL');

    const saved = JSON.parse(readFileSync(file, 'utf8')) as { version: number; entries: unknown[] };
    assert.equal(saved.version, 1);
    assert.equal(saved.entries.length, 2);

    const disabled = await store.update(folder.id, { enabled: false });
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.createdAt, 1000);

    await store.remove(env.id);
    assert.deepEqual(
      (await store.list()).map((entry) => entry.name),
      ['设计稿'],
    );

    await assert.rejects(() => store.add({ name: '', kind: 'folder', path: root }));
    await assert.rejects(() => store.add({ name: '相对路径', kind: 'folder', path: 'notes' }));
    await assert.rejects(() => store.add({ name: '空环境', kind: 'env', variables: [] }));
    await assert.rejects(() =>
      store.add({
        name: '坏变量',
        kind: 'env',
        variables: [{ name: '1bad', purpose: '' }],
      }),
    );
    await assert.rejects(() => store.remove('mat_missing'));

    writeFileSync(file, '{not json');
    assert.deepEqual(await store.list(), []);

    console.log('materials store: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
