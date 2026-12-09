import { z } from 'zod';
import {
  findSecretLikeKeys,
  issuesFromZod,
  type ValidationIssue,
  type ValidationResult,
} from '../shared/validation';

export const BUILTIN_TEMPLATE_IDS = ['plain', 'llm-wiki'] as const;
export type BuiltinTemplateId = (typeof BUILTIN_TEMPLATE_IDS)[number];

export const templateIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
export const templateVersionSchema = z
  .string()
  .regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);

export const templateRefSchema = z.object({
  id: templateIdSchema,
  version: templateVersionSchema,
});

export const templateRegistryEntrySchema = templateRefSchema.extend({
  source: z.string().min(1),
  checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  installedAt: z.number().int().optional(),
});

export const templateVariableSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  required: z.boolean().default(false),
  default: z.string().optional(),
});

export const templateManifestSchema = z.object({
  id: templateIdSchema,
  name: z.string().min(1),
  version: templateVersionSchema,
  manifestVersion: z.literal(1),
  schemaVersion: z.number().int().positive(),
  minAppVersion: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  variables: z.array(templateVariableSchema).default([]),
  files: z.array(z.string().min(1)).min(1),
  permissions: z
    .object({
      scripts: z.boolean().default(false),
      network: z.boolean().default(false),
    })
    .default({ scripts: false, network: false }),
});

export const templateLockSchema = z.object({
  id: templateIdSchema,
  version: templateVersionSchema,
  source: z.string().min(1),
  checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  appliedAt: z.number().int(),
});

export type TemplateReference = z.infer<typeof templateRefSchema>;
export type TemplateRegistryEntry = z.infer<typeof templateRegistryEntrySchema>;
export type TemplateVariable = z.infer<typeof templateVariableSchema>;
export type TemplateManifest = z.infer<typeof templateManifestSchema>;
export type TemplateLock = z.infer<typeof templateLockSchema>;

export type TemplateSource =
  | { kind: 'builtin'; id: string; version: string }
  | { kind: 'local'; path: string }
  | { kind: 'git'; url: string; ref?: string }
  | { kind: 'archive'; url: string; checksum: string };

export type TemplateInstallRequest = {
  source: TemplateSource;
  expectedChecksum?: string;
};

export type TemplateApplyMode = 'new-vault' | 'add-missing' | 'upgrade';

export type TemplateFileDecision = {
  path: string;
  action: 'create' | 'skip' | 'conflict';
};

export type TemplateApplyPlan = {
  mode: TemplateApplyMode;
  template: TemplateReference;
  files: TemplateFileDecision[];
  conflicts: string[];
};

export function normalizeTemplatePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

export function templateFilePathIssue(path: string): string | null {
  if (path.length === 0) return 'empty path';
  if (path.trim() !== path) return 'leading/trailing whitespace';
  if (path.includes('\0')) return 'null byte';
  if (path.startsWith('/') || path.startsWith('\\')) return 'absolute path';
  if (/^[A-Za-z]:/.test(path)) return 'drive-letter path';

  const normalized = normalizeTemplatePath(path);
  if (normalized.split('/').some((segment) => segment === '..')) {
    return 'parent traversal';
  }

  return null;
}

export function validateTemplateFileList(files: readonly string[]): ValidationIssue[] {
  return files.flatMap((file, index) => {
    const problem = templateFilePathIssue(file);
    return problem
      ? [
          {
            path: `files[${index}]`,
            code: 'template.unsafe-path',
            message: `Unsafe template path "${file}": ${problem}`,
          },
        ]
      : [];
  });
}

export function parseTemplateManifest(input: unknown): ValidationResult<TemplateManifest> {
  const secretIssues = findSecretLikeKeys(input);
  if (secretIssues.length > 0) {
    return { ok: false, issues: secretIssues };
  }

  const parsed = templateManifestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: issuesFromZod(parsed.error) };
  }

  const issues: ValidationIssue[] = [];
  if (parsed.data.permissions.scripts) {
    issues.push({
      path: 'permissions.scripts',
      code: 'template.scripts',
      message: 'v1 does not allow executable template scripts',
    });
  }
  if (parsed.data.permissions.network) {
    issues.push({
      path: 'permissions.network',
      code: 'template.network',
      message: 'v1 does not allow templates to make network calls',
    });
  }
  issues.push(...validateTemplateFileList(parsed.data.files));

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, value: parsed.data, warnings: [] };
}

export function planTemplateApply(
  manifest: TemplateManifest,
  existingPaths: readonly string[],
  mode: TemplateApplyMode,
): TemplateApplyPlan {
  const existing = new Set(existingPaths.map(normalizeTemplatePath));
  const files = manifest.files.map((path): TemplateFileDecision => {
    const normalized = normalizeTemplatePath(path);
    if (!existing.has(normalized)) return { path: normalized, action: 'create' };
    if (mode === 'new-vault') return { path: normalized, action: 'conflict' };
    return { path: normalized, action: 'skip' };
  });

  return {
    mode,
    template: { id: manifest.id, version: manifest.version },
    files,
    conflicts: files.filter((file) => file.action === 'conflict').map((file) => file.path),
  };
}

export function createTemplateLock(
  manifest: TemplateManifest,
  source: string,
  checksum: string,
  appliedAt: number,
): TemplateLock {
  return {
    id: manifest.id,
    version: manifest.version,
    source,
    checksum,
    appliedAt,
  };
}
