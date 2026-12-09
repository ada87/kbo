import assert from 'node:assert/strict';
import {
  SnapshotArchiveError,
  validateArchiveEntries,
} from '../src/vault/snapshot-archive';

assert.doesNotThrow(() =>
  validateArchiveEntries(['.', './documents/a.md', 'attachments/b.png', 'manifest.json']),
);

for (const entry of ['../evil', '/etc/passwd', 'C:\\Windows\\system32', 'a/../../evil']) {
  assert.throws(
    () => validateArchiveEntries([entry]),
    (error: unknown) =>
      error instanceof SnapshotArchiveError && error.code === 'UNSAFE_ENTRY',
  );
}

console.log('snapshot archive: ok');
