import { z } from 'zod';

export const SYNC_PROVIDER_IDS = ['git', 'webdav', 's3'] as const;
export type SyncProviderId = (typeof SYNC_PROVIDER_IDS)[number];

export const SYNC_AUTH_TYPES = ['system-git', 'system-rclone', 'device-keychain'] as const;
export type SyncAuthType = (typeof SYNC_AUTH_TYPES)[number];

const accountLabelSchema = z.string().min(1).max(80).optional();

export const gitRemoteConfigSchema = z.object({
  provider: z.literal('git'),
  url: z.string().min(1),
  branch: z.string().min(1).default('main'),
  authType: z.literal('system-git').default('system-git'),
  accountLabel: accountLabelSchema,
});

export const webdavConnectionSchema = z.object({
  url: z.string().url(),
  root: z.string().default('/'),
  authType: z.enum(['system-rclone', 'device-keychain']).default('system-rclone'),
  accountLabel: accountLabelSchema,
});

export const webdavRemoteConfigSchema = webdavConnectionSchema.extend({
  provider: z.literal('webdav'),
});

export const s3ConnectionSchema = z.object({
  endpoint: z.string().url(),
  region: z.string().min(1),
  bucket: z.string().min(1),
  prefix: z.string().default(''),
  pathStyle: z.boolean().default(false),
  authType: z.enum(['system-rclone', 'device-keychain']).default('system-rclone'),
  accountLabel: accountLabelSchema,
});

export const s3RemoteConfigSchema = s3ConnectionSchema.extend({
  provider: z.literal('s3'),
});

export const remoteConfigSchema = z.discriminatedUnion('provider', [
  gitRemoteConfigSchema,
  webdavRemoteConfigSchema,
  s3RemoteConfigSchema,
]);

export const syncDirectionSchema = z.enum(['push', 'pull', 'bidirectional']);
export const syncTriggerSchema = z.enum(['manual', 'onOpen', 'interval']);
export const syncConflictSchema = z.enum(['keep-both', 'manual']);

export const syncPolicySchema = z.object({
  enabled: z.boolean().default(true),
  remote: remoteConfigSchema,
  direction: syncDirectionSchema.default('bidirectional'),
  trigger: syncTriggerSchema.default('manual'),
  intervalMinutes: z.number().int().min(5).max(1440).default(30),
  conflict: syncConflictSchema.default('keep-both'),
  autoCommit: z.boolean().default(true),
  autoPush: z.boolean().default(false),
  maxDelete: z.number().int().positive().optional(),
  include: z.array(z.string()).default([]),
  exclude: z.array(z.string()).default(['.kbo/**', '.git/**']),
});

export type GitRemoteConfig = z.infer<typeof gitRemoteConfigSchema>;
export type WebDavRemoteConfig = z.infer<typeof webdavRemoteConfigSchema>;
export type S3RemoteConfig = z.infer<typeof s3RemoteConfigSchema>;
export type RemoteConfig = z.infer<typeof remoteConfigSchema>;
export type SyncDirection = z.infer<typeof syncDirectionSchema>;
export type SyncTrigger = z.infer<typeof syncTriggerSchema>;
export type SyncConflictPolicy = z.infer<typeof syncConflictSchema>;
export type SyncPolicy = z.infer<typeof syncPolicySchema>;
