import assert from 'node:assert/strict';
import { planSnapshotRetention } from '../src/vault/snapshot-retention';
import type { SnapshotArtifact } from '../src/vault/snapshot';

function artifact(name: string, createdAt: number): SnapshotArtifact {
  return {
    name,
    path: `D:\\Backups\\${name}`,
    checksum: 'sha256:abc',
    size: 1,
    createdAt,
  };
}

const day = 86_400_000;
const jan1 = Date.UTC(2026, 0, 1);
const jan2 = Date.UTC(2026, 0, 2);
const jan3 = Date.UTC(2026, 0, 3);

const plan = planSnapshotRetention(
  [artifact('a.tar.zst.age', jan1), artifact('b.tar.zst.age', jan2), artifact('c.tar.zst.age', jan3)],
  { daily: 2, weekly: 1, monthly: 1 },
);
assert.deepEqual(
  plan.keep.map((item) => item.name),
  ['c.tar.zst.age', 'b.tar.zst.age'],
);
assert.deepEqual(plan.remove.map((item) => item.name), ['a.tar.zst.age']);

const sameDay = planSnapshotRetention(
  [artifact('old.tar.zst.age', jan1), artifact('new.tar.zst.age', jan1 + day / 2)],
  { daily: 1, weekly: 0, monthly: 0 },
);
assert.deepEqual(sameDay.keep.map((item) => item.name), ['new.tar.zst.age']);
assert.deepEqual(sameDay.remove.map((item) => item.name), ['old.tar.zst.age']);

const none = planSnapshotRetention([artifact('a.tar.zst.age', jan1)], {
  daily: 0,
  weekly: 0,
  monthly: 0,
});
assert.equal(none.keep.length, 0);
assert.equal(none.remove.length, 1);

console.log('snapshot retention: ok');
