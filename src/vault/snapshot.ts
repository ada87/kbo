import { z } from 'zod';
import { s3ConnectionSchema, webdavConnectionSchema } from '../sync/config';
import { issuesFromZod, type ValidationResult } from '../shared/validation';

export const snapshotLocalTargetSchema = z.object({
  kind: z.literal('local'),
  path: z.string().min(1),
});

export const snapshotWebdavTargetSchema = webdavConnectionSchema.extend({
  kind: z.literal('webdav'),
});

export const snapshotS3TargetSchema = s3ConnectionSchema.extend({
  kind: z.literal('s3'),
});

export const snapshotTargetSchema = z.discriminatedUnion('kind', [
  snapshotLocalTargetSchema,
  snapshotWebdavTargetSchema,
  snapshotS3TargetSchema,
]);

export const snapshotRetentionSchema = z.object({
  daily: z.number().int().nonnegative().default(7),
  weekly: z.number().int().nonnegative().default(4),
  monthly: z.number().int().nonnegative().default(12),
});

export const snapshotPolicySchema = z.object({
  enabled: z.boolean().default(false),
  beforeSync: z.boolean().default(true),
  encryption: z.literal('age-passphrase').default('age-passphrase'),
  retention: snapshotRetentionSchema.default({
    daily: 7,
    weekly: 4,
    monthly: 12,
  }),
  target: snapshotTargetSchema.optional(),
});

export const snapshotFileSchema = z.object({
  path: z.string().min(1),
  size: z.number().int().nonnegative(),
  hash: z.string().min(1),
});

export const snapshotManifestSchema = z.object({
  schemaVersion: z.literal(1),
  vaultId: z.string().min(1),
  createdAt: z.number().int(),
  files: z.array(snapshotFileSchema),
  gitCommit: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
});

export const snapshotArtifactSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  checksum: z.string().min(1),
  size: z.number().int().nonnegative(),
  createdAt: z.number().int(),
});

export type SnapshotTarget = z.infer<typeof snapshotTargetSchema>;
export type SnapshotRetention = z.infer<typeof snapshotRetentionSchema>;
export type SnapshotPolicy = z.infer<typeof snapshotPolicySchema>;
export type SnapshotFile = z.infer<typeof snapshotFileSchema>;
export type SnapshotManifest = z.infer<typeof snapshotManifestSchema>;
export type SnapshotArtifact = z.infer<typeof snapshotArtifactSchema>;

export type CreateSnapshotPlanInput = {
  vaultId: string;
  files: readonly SnapshotFile[];
  target: SnapshotTarget;
  now: number;
  gitCommit?: string;
  provider?: string;
  dryRun?: boolean;
};

export type SnapshotPlan = {
  vaultId: string;
  artifactName: string;
  target: SnapshotTarget;
  manifest: SnapshotManifest;
  dryRun: boolean;
};

export type SnapshotCipherInput = {
  data: Uint8Array;
  passphrase: string;
};

/**
 * v1 使用 tar.zst + age passphrase；具体实现放到 native/CLI 层。
 * 这里只定义加密边界，避免把口令写进 Base。
 */
export interface SnapshotCipher {
  encrypt(input: SnapshotCipherInput): Promise<Uint8Array>;
  decrypt(input: SnapshotCipherInput): Promise<Uint8Array>;
}

export function parseSnapshotManifest(input: unknown): ValidationResult<SnapshotManifest> {
  const parsed = snapshotManifestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: issuesFromZod(parsed.error) };
  }
  return { ok: true, value: parsed.data, warnings: [] };
}

export function createSnapshotPlan(input: CreateSnapshotPlanInput): SnapshotPlan {
  const timestamp = new Date(input.now).toISOString().replace(/[:.]/g, '-');
  const manifest: SnapshotManifest = {
    schemaVersion: 1,
    vaultId: input.vaultId,
    createdAt: input.now,
    files: input.files.map((file) => ({ ...file })),
    ...(input.gitCommit ? { gitCommit: input.gitCommit } : {}),
    ...(input.provider ? { provider: input.provider } : {}),
  };

  return {
    vaultId: input.vaultId,
    artifactName: `${input.vaultId}-${timestamp}.tar.zst.age`,
    target: input.target,
    manifest,
    dryRun: input.dryRun ?? false,
  };
}
