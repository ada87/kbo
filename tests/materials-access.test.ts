import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MaterialAccessError } from '../src/materials/access';
import { MaterialsService } from '../src/materials/service';
import { MaterialsStore } from '../src/materials/store';

function write(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-materials-access-'));
  const home = join(root, 'code');

  try {
    write(join(home, 'notes', 'a.md'), '# Notes\n\nThe needle is here.\n');
    write(join(home, 'src', 'b.ts'), 'export const needle = 1;\n');
    write(join(home, 'src', 'app.min.js'), 'const needle=1;\n');
    write(join(home, 'mysrc', 'x.md'), 'needle in mysrc\n');
    write(join(home, 'node_modules', 'pkg', 'c.js'), 'needle inside deps\n');
    write(join(home, '.hidden', 'd.md'), 'needle inside hidden\n');
    write(join(home, 'assets', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));
    write(join(home, 'huge.txt'), 'needle ' + 'x'.repeat(1_100_000));

    const service = new MaterialsService({
      store: new MaterialsStore({ path: join(root, 'materials.json') }),
    });

    const code = await service.add({ name: '源码', kind: 'code', path: home });
    assert.equal(code.available, true);
    assert.equal(code.fileCount, 6, 'skips node_modules and hidden files');

    const found = await service.search({ query: 'needle' });
    const paths = found.hits.map((hit) => hit.path).sort();
    assert.deepEqual(paths, ['mysrc/x.md', 'notes/a.md', 'src/app.min.js', 'src/b.ts']);
    assert.equal(found.hits.find((hit) => hit.path === 'notes/a.md')?.line, 3);

    const filenameMatch = await service.search({ query: 'logo' });
    assert.deepEqual(
      filenameMatch.hits.map((hit) => hit.path),
      ['assets/logo.png'],
    );

    const read = await service.read({ entryId: code.id, path: 'notes/a.md' });
    assert.match(read.content, /needle/);
    assert.equal(read.truncated, false);

    await assert.rejects(
      () => service.read({ entryId: code.id, path: '../outside.md' }),
      (error: unknown) =>
        error instanceof MaterialAccessError && error.code === 'OUTSIDE_ROOT',
    );
    await assert.rejects(
      () => service.read({ entryId: code.id, path: join(root, 'code', 'notes', 'a.md') }),
      (error: unknown) =>
        error instanceof MaterialAccessError && error.code === 'OUTSIDE_ROOT',
    );
    await assert.rejects(
      () => service.read({ entryId: code.id, path: 'assets/logo.png' }),
      (error: unknown) => error instanceof MaterialAccessError && error.code === 'BINARY',
    );
    await assert.rejects(
      () => service.read({ entryId: code.id, path: 'missing.md' }),
      (error: unknown) => error instanceof MaterialAccessError && error.code === 'NOT_FOUND',
    );
    await assert.rejects(
      () => service.read({ entryId: code.id, path: 'node_modules/pkg/c.js' }),
      (error: unknown) => error instanceof MaterialAccessError && error.code === 'NOT_FOUND',
    );
    await assert.rejects(
      () => service.read({ entryId: code.id, path: '.hidden/d.md' }),
      (error: unknown) => error instanceof MaterialAccessError && error.code === 'NOT_FOUND',
    );

    const excluded = await service.add({
      name: '仅文档',
      kind: 'folder',
      path: home,
      exclude: ['src'],
    });
    const excludedSearch = await service.search({ entryId: excluded.id, query: 'needle' });
    assert.deepEqual(
      excludedSearch.hits.map((hit) => hit.path).sort(),
      ['mysrc/x.md', 'notes/a.md'],
      'excluding src must not exclude mysrc',
    );

    const suffix = await service.add({
      name: '忽略压缩文件',
      kind: 'folder',
      path: home,
      exclude: ['.min.js'],
    });
    const suffixSearch = await service.search({ entryId: suffix.id, query: 'needle' });
    assert.deepEqual(
      suffixSearch.hits.map((hit) => hit.path).sort(),
      ['mysrc/x.md', 'notes/a.md', 'src/b.ts'],
    );

    const env = await service.add({
      name: '环境',
      kind: 'env',
      variables: [{ name: 'API_BASE_URL', purpose: '本地 API' }],
    });
    await assert.rejects(() => service.read({ entryId: env.id, path: 'anything' }));

    await service.update(code.id, { enabled: false });
    await assert.rejects(
      () => service.search({ entryId: code.id, query: 'needle' }),
      /disabled/,
    );
    await assert.rejects(() => service.read({ entryId: code.id, path: 'notes/a.md' }));

    await service.remove(excluded.id);
    const remaining = await service.list();
    const names = remaining.map((entry) => entry.name);
    assert.equal(names.length, 3);
    assert.ok(names.includes('源码') && names.includes('环境') && names.includes('忽略压缩文件'));

    const unavailable = await service.add({
      name: '不存在',
      kind: 'folder',
      path: join(root, 'missing-dir'),
    });
    assert.equal(unavailable.available, false);

    console.log('materials access: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
