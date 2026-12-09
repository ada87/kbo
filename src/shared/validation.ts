import type { z } from 'zod';

export type ValidationIssue = {
  path: string;
  code: string;
  message: string;
};

export type ValidationResult<T> =
  | { ok: true; value: T; warnings: ValidationIssue[] }
  | { ok: false; issues: ValidationIssue[] };

export function issuesFromZod(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    code: issue.code,
    message: issue.message,
  }));
}

const SECRET_LIKE_KEYS = new Set([
  'token',
  'accesstoken',
  'refreshtoken',
  'password',
  'passphrase',
  'secret',
  'secretkey',
  'privatekey',
  'apikey',
  'accesskey',
  'credential',
  'credentials',
]);

/**
 * Base 配置里不允许出现凭据字段。
 *
 * 只检查 key，不扫描 value，避免把普通文本误判成凭据。
 * 必须在 zod parse 之前对原始输入调用，因为 zod 默认会丢弃未知字段。
 */
export function findSecretLikeKeys(value: unknown, path = ''): ValidationIssue[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findSecretLikeKeys(item, `${path}[${index}]`));
  }

  if (value === null || typeof value !== 'object') return [];

  return Object.entries(value).flatMap(([key, child]) => {
    const childPath = path ? `${path}.${key}` : key;
    const isSecret = SECRET_LIKE_KEYS.has(key.replace(/[_-]/g, '').toLowerCase());
    const issue = isSecret
      ? [
          {
            path: childPath,
            code: 'secret-like-key',
            message: `Base config must not contain credential-like field "${key}"`,
          },
        ]
      : [];

    return [...issue, ...findSecretLikeKeys(child, childPath)];
  });
}
