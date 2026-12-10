import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AddonsStore } from '../src/addons/store';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-addons-'));
  const file = join(root, 'addons.json');

  try {
    const store = new AddonsStore({ path: file });

    const initial = await store.load();
    assert.deepEqual(initial, {
      version: 1,
      enabled: { secure: false, materials: false, clipboard: false, inbox: false },
    });
    assert.equal(await store.isEnabled('materials'), false);

    const enabled = await store.set({ materials: true });
    assert.equal(enabled.enabled.materials, true);
    assert.equal(enabled.enabled.secure, false);

    const saved = JSON.parse(readFileSync(file, 'utf8')) as {
      version: number;
      enabled: Record<string, boolean>;
    };
    assert.equal(saved.version, 1);
    assert.equal(saved.enabled.materials, true);

    const reloaded = await store.load();
    assert.equal(reloaded.enabled.materials, true);
    assert.equal(await store.isEnabled('materials'), true);

    const multiple = await store.set({ secure: true, clipboard: true });
    assert.equal(multiple.enabled.secure, true);
    assert.equal(multiple.enabled.clipboard, true);
    assert.equal(multiple.enabled.materials, true);

    await store.set({ materials: false });
    assert.equal((await store.load()).enabled.materials, false);

    // Unknown ids and corrupt files never turn anything on.
    writeFileSync(
      file,
      JSON.stringify({ version: 1, enabled: { secure: 'yes', unknown: true } }),
    );
    assert.equal((await store.load()).enabled.secure, false);
    assert.equal((await store.load()).enabled.materials, false);

    writeFileSync(file, '{broken');
    assert.deepEqual(await store.load(), initial);

    console.log('addons: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
