import type { SnapshotArtifact, SnapshotRetention } from './snapshot';

export type SnapshotRetentionPlan = {
  keep: SnapshotArtifact[];
  remove: SnapshotArtifact[];
};

function dayKey(createdAt: number): string {
  return new Date(createdAt).toISOString().slice(0, 10);
}

function monthKey(createdAt: number): string {
  return new Date(createdAt).toISOString().slice(0, 7);
}

function weekKey(createdAt: number): string {
  const date = new Date(createdAt);
  const utc = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function keepLatestBuckets(
  artifacts: readonly SnapshotArtifact[],
  limit: number,
  keyOf: (createdAt: number) => string,
): Set<string> {
  const keep = new Set<string>();
  if (limit <= 0) return keep;

  const seen = new Set<string>();
  for (const artifact of artifacts) {
    const key = keyOf(artifact.createdAt);
    if (seen.has(key)) continue;
    seen.add(key);
    keep.add(artifact.name);
    if (seen.size >= limit) break;
  }

  return keep;
}

/**
 * 7 daily / 4 weekly / 12 monthly 的交集：每个 bucket 保留最新一个，再取并集。
 * v1 不做增量/去重，只做粗粒度保留。
 */
export function planSnapshotRetention(
  artifacts: readonly SnapshotArtifact[],
  retention: SnapshotRetention,
): SnapshotRetentionPlan {
  const sorted = [...artifacts].sort((left, right) => right.createdAt - left.createdAt);

  const keepNames = new Set<string>([
    ...keepLatestBuckets(sorted, retention.daily, dayKey),
    ...keepLatestBuckets(sorted, retention.weekly, weekKey),
    ...keepLatestBuckets(sorted, retention.monthly, monthKey),
  ]);

  return {
    keep: sorted.filter((artifact) => keepNames.has(artifact.name)),
    remove: sorted.filter((artifact) => !keepNames.has(artifact.name)),
  };
}
