import { z } from 'zod';
import {
  issuesFromZod,
  type ValidationIssue,
  type ValidationResult,
} from '../shared/validation';
import { parseBase, type Base } from './schema';

export const BASE_PORTABLE_FORMAT = 'kbo-base';

export const basePortableManifestSchema = z.object({
  format: z.literal(BASE_PORTABLE_FORMAT),
  manifestVersion: z.literal(1),
  baseVersion: z.literal(1),
  schemaVersion: z.literal(1),
  exportedAt: z.number().int(),
  appVersion: z.string().min(1),
  checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/),
});

const basePortableArtifactSchema = z.object({
  manifest: basePortableManifestSchema,
  base: z.unknown(),
});

export type BasePortableManifest = z.infer<typeof basePortableManifestSchema>;

export type BasePortableArtifact = {
  manifest: BasePortableManifest;
  base: Base;
};

export type BaseHasher = {
  sha256Hex(input: string): Promise<string>;
};

/**
 * PC GUI / Node 默认使用 Web Crypto。
 * React Native 或测试环境可以注入自己的 hasher。
 */
export const webCryptoHasher: BaseHasher = {
  async sha256Hex(input: string): Promise<string> {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      throw new Error('Web Crypto is unavailable; inject a BaseHasher');
    }

    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(input));
    const hex = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    return `sha256:${hex}`;
  },
};

/**
 * 稳定序列化：对象 key 排序，数组保持顺序，忽略 undefined。
 * Base 配置很小，稳定 JSON 足够做 checksum 和 diff。
 */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));

  return `{${entries
    .map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`)
    .join(',')}}`;
}

export type ExportBaseOptions = {
  appVersion: string;
  now: number;
  hasher?: BaseHasher;
};

export async function exportBasePortable(
  base: Base,
  options: ExportBaseOptions,
): Promise<ValidationResult<BasePortableArtifact>> {
  const validated = parseBase(base);
  if (!validated.ok) return validated;

  const hasher = options.hasher ?? webCryptoHasher;
  const checksum = await hasher.sha256Hex(stableStringify(validated.value));

  return {
    ok: true,
    value: {
      manifest: {
        format: BASE_PORTABLE_FORMAT,
        manifestVersion: 1,
        baseVersion: 1,
        schemaVersion: 1,
        exportedAt: options.now,
        appVersion: options.appVersion,
        checksum,
      },
      base: validated.value,
    },
    warnings: validated.warnings,
  };
}

export type ImportBaseOptions = {
  hasher?: BaseHasher;
};

export async function importBasePortable(
  input: unknown,
  options: ImportBaseOptions = {},
): Promise<ValidationResult<Base>> {
  const parsed = basePortableArtifactSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: issuesFromZod(parsed.error) };
  }

  const base = parseBase(parsed.data.base);
  if (!base.ok) return base;

  const hasher = options.hasher ?? webCryptoHasher;
  const actual = await hasher.sha256Hex(stableStringify(base.value));
  if (actual !== parsed.data.manifest.checksum) {
    const issue: ValidationIssue = {
      path: 'manifest.checksum',
      code: 'base.checksum-mismatch',
      message: 'Base checksum does not match the exported content',
    };
    return { ok: false, issues: [issue] };
  }

  return {
    ok: true,
    value: base.value,
    warnings: base.warnings,
  };
}
