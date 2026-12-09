import { z } from 'zod';
import {
  findSecretLikeKeys,
  issuesFromZod,
  type ValidationIssue,
  type ValidationResult,
} from '../shared/validation';
import { syncPolicySchema } from '../sync/config';
import { snapshotPolicySchema } from '../vault/snapshot';
import {
  templateRefSchema,
  templateRegistryEntrySchema,
} from './template';

export const deviceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  platform: z.enum(['windows', 'macos', 'linux', 'android', 'ios', 'other']),
  appVersion: z.string().min(1).optional(),
  lastSeen: z.number().int().optional(),
  capabilities: z.array(z.string().min(1)).default([]),
});

export const replicaSchema = z.object({
  deviceId: z.string().min(1),
  path: z.string().min(1),
  role: z.enum(['primary', 'replica', 'readonly', 'archive']).default('replica'),
  enabled: z.boolean().default(true),
  lastSyncAt: z.number().int().optional(),
  lastSyncError: z.string().max(500).optional(),
  status: z.enum(['unknown', 'ready', 'syncing', 'offline', 'error']).default('unknown'),
});

export const vaultSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().max(280).default(''),
  enabled: z.boolean().default(true),
  schemaVersion: z.number().int().positive().default(1),
  template: templateRefSchema.optional(),
  replicas: z.array(replicaSchema).min(1),
  sync: syncPolicySchema.optional(),
  backup: z
    .object({
      snapshot: snapshotPolicySchema,
    })
    .optional(),
  createdAt: z.number().int(),
});

export const baseSchema = z.object({
  baseVersion: z.literal(1),
  schemaVersion: z.literal(1),
  createdAt: z.number().int(),
  devices: z.array(deviceSchema).min(1),
  vaults: z.array(vaultSchema).default([]),
  templates: z.array(templateRegistryEntrySchema).default([]),
});

export type BaseDevice = z.infer<typeof deviceSchema>;
export type VaultReplica = z.infer<typeof replicaSchema>;
export type BaseVault = z.infer<typeof vaultSchema>;
export type Base = z.infer<typeof baseSchema>;

type SemanticCheck = {
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
};

function validateBaseSemantics(base: Base): SemanticCheck {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const deviceIds = new Set<string>();
  base.devices.forEach((device, index) => {
    if (deviceIds.has(device.id)) {
      errors.push({
        path: `devices[${index}].id`,
        code: 'device.duplicate-id',
        message: `Duplicate device id "${device.id}"`,
      });
    }
    deviceIds.add(device.id);
  });

  const vaultIds = new Set<string>();
  base.vaults.forEach((vault, vaultIndex) => {
    if (vaultIds.has(vault.id)) {
      errors.push({
        path: `vaults[${vaultIndex}].id`,
        code: 'vault.duplicate-id',
        message: `Duplicate vault id "${vault.id}"`,
      });
    }
    vaultIds.add(vault.id);

    let primaryCount = 0;
    const replicaDevices = new Set<string>();

    vault.replicas.forEach((replica, replicaIndex) => {
      if (replica.role === 'primary') primaryCount += 1;

      if (!deviceIds.has(replica.deviceId)) {
        errors.push({
          path: `vaults[${vaultIndex}].replicas[${replicaIndex}].deviceId`,
          code: 'replica.unknown-device',
          message: `Replica references unknown device "${replica.deviceId}"`,
        });
      }

      if (replicaDevices.has(replica.deviceId)) {
        errors.push({
          path: `vaults[${vaultIndex}].replicas[${replicaIndex}].deviceId`,
          code: 'replica.duplicate-device',
          message: `Vault "${vault.id}" has more than one replica on device "${replica.deviceId}"`,
        });
      }
      replicaDevices.add(replica.deviceId);
    });

    if (primaryCount > 1) {
      errors.push({
        path: `vaults[${vaultIndex}].replicas`,
        code: 'vault.multiple-primary',
        message: `Vault "${vault.id}" has more than one primary replica`,
      });
    }

    if (primaryCount === 0 && vault.enabled) {
      warnings.push({
        path: `vaults[${vaultIndex}].replicas`,
        code: 'vault.primary-missing',
        message: `Vault "${vault.id}" has no primary replica`,
      });
    }

    if (vault.backup?.snapshot.enabled && !vault.backup.snapshot.target) {
      errors.push({
        path: `vaults[${vaultIndex}].backup.snapshot.target`,
        code: 'snapshot.target-missing',
        message: `Vault "${vault.id}" has snapshots enabled but no target`,
      });
    }

    if (
      vault.sync &&
      vault.sync.remote.provider !== 'git' &&
      vault.sync.maxDelete === undefined
    ) {
      errors.push({
        path: `vaults[${vaultIndex}].sync.maxDelete`,
        code: 'sync.max-delete-missing',
        message: `Cloud sync for vault "${vault.id}" must define maxDelete`,
      });
    }
  });

  return { errors, warnings };
}

export function parseBase(input: unknown): ValidationResult<Base> {
  const secretIssues = findSecretLikeKeys(input);
  if (secretIssues.length > 0) {
    return { ok: false, issues: secretIssues };
  }

  const parsed = baseSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: issuesFromZod(parsed.error) };
  }

  const semantic = validateBaseSemantics(parsed.data);
  if (semantic.errors.length > 0) {
    return { ok: false, issues: semantic.errors };
  }

  return { ok: true, value: parsed.data, warnings: semantic.warnings };
}
