import assert from 'node:assert/strict';
import { mkdirSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptLegacyDirectory, adoptLegacyFile } from '../desktop/src/legacy';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-legacy-'));

  try {
    const legacyDir = join(root, 'userData');
    mkdirSync(legacyDir, { recursive: true });

    // File adoption: legacy is read once, written to the new path and removed.
    const legacyFile = join(legacyDir, 'ai-keys.bin');
    const targetFile = join(root, 'home', 'ai-keys.bin');
    writeFileSync(legacyFile, Buffer.from('encrypted-blob'));

    const adopted = await adoptLegacyFile(targetFile, legacyFile);
    assert.ok(adopted);
    assert.equal(adopted.toString(), 'encrypted-blob');
    assert.equal(readFileSync(targetFile, 'utf8'), 'encrypted-blob');
    assert.equal(existsSync(legacyFile), false);

    // The current file wins; a later legacy copy is ignored.
    writeFileSync(legacyFile, Buffer.from('stale-blob'));
    const again = await adoptLegacyFile(targetFile, legacyFile);
    assert.equal(again?.toString(), 'encrypted-blob');
    assert.equal(readFileSync(targetFile, 'utf8'), 'encrypted-blob');
    rmSync(legacyFile, { force: true });

    // Nothing anywhere behaves like no saved data.
    const missing = await adoptLegacyFile(join(root, 'home', 'absent.bin'), join(legacyDir, 'absent.bin'));
    assert.equal(missing, undefined);

    // Directory adoption: move once, never overwrite an existing target.
    const legacyBase = join(legacyDir, 'base');
    const targetBase = join(root, 'home', 'base');
    mkdirSync(legacyBase, { recursive: true });
    writeFileSync(join(legacyBase, 'base.json'), '{}');

    assert.equal(await adoptLegacyDirectory(targetBase, legacyBase), true);
    assert.equal(readFileSync(join(targetBase, 'base.json'), 'utf8'), '{}');
    assert.equal(existsSync(legacyBase), false);
    assert.equal(await adoptLegacyDirectory(targetBase, legacyBase), false);

    const occupied = join(root, 'occupied');
    mkdirSync(occupied, { recursive: true });
    writeFileSync(join(occupied, 'keep.txt'), 'keep');
    mkdirSync(legacyBase, { recursive: true });
    writeFileSync(join(legacyBase, 'base.json'), '{"legacy":true}');
    assert.equal(await adoptLegacyDirectory(occupied, legacyBase), false);
    assert.equal(readFileSync(join(occupied, 'keep.txt'), 'utf8'), 'keep');

    console.log('desktop legacy: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main();
