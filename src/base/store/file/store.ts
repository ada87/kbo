import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  findSecretLikeKeys,
  type ValidationIssue,
  type ValidationResult,
} from '../../../shared/validation';
import { parseBase, type Base } from '../../schema';

export class BaseStoreError extends Error {
  readonly issues: ValidationIssue[];

  constructor(message: string, issues: ValidationIssue[] = []) {
    super(message);
    this.name = 'BaseStoreError';
    this.issues = issues;
  }
}

export type BaseStoreStatus = {
  path: string;
  baseVersion: number;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  revision: string;
};

function revisionOf(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/**
 * Base ??????? Git ????
 *
 * root/base.json ?? Base ?????????????????????
 * ?????????,???????;Base ????????
 */
export class FileBaseStore {
  readonly root: string;
  readonly path: string;

  constructor(options: { root: string }) {
    this.root = resolve(options.root);
    this.path = join(this.root, 'base.json');
  }

  async isEmpty(): Promise<boolean> {
    try {
      await stat(this.path);
      return false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
      throw error;
    }
  }

  async load(): Promise<Base> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new BaseStoreError('Base is not initialized', [
          {
            path: 'base.json',
            code: 'base.missing',
            message: `No base.json at ${this.path}`,
          },
        ]);
      }
      throw error;
    }

    const parsed = this.parse(text);
    if (!parsed.ok) {
      throw new BaseStoreError('Base content is invalid', parsed.issues);
    }
    return parsed.value;
  }

  async save(base: Base): Promise<void> {
    const parsed = parseBase(base);
    if (!parsed.ok) {
      const detail = parsed.issues[0]?.message;
      throw new BaseStoreError(
        detail ? `Refusing to save invalid Base: ${detail}` : 'Refusing to save invalid Base',
        parsed.issues,
      );
    }

    const secrets = findSecretLikeKeys(parsed.value);
    if (secrets.length > 0) {
      throw new BaseStoreError('Refusing to save Base with credential-like fields', secrets);
    }

    await mkdir(this.root, { recursive: true });
    const text = `${JSON.stringify(parsed.value, null, 2)}\n`;
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, text, 'utf8');
    await rename(temporary, this.path);
  }

  async status(): Promise<BaseStoreStatus> {
    const [text, info] = await Promise.all([
      readFile(this.path, 'utf8'),
      stat(this.path),
    ]);
    const parsed = this.parse(text);
    if (!parsed.ok) {
      throw new BaseStoreError('Base content is invalid', parsed.issues);
    }

    return {
      path: this.path,
      baseVersion: parsed.value.baseVersion,
      schemaVersion: parsed.value.schemaVersion,
      createdAt: parsed.value.createdAt,
      updatedAt: Number(info.mtimeMs),
      revision: revisionOf(text),
    };
  }

  async verify(): Promise<ValidationResult<Base>> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {
          ok: false,
          issues: [
            {
              path: 'base.json',
              code: 'base.missing',
              message: `No base.json at ${this.path}`,
            },
          ],
        };
      }
      throw error;
    }

    return this.parse(text);
  }

  private parse(text: string): ValidationResult<Base> {
    let raw: unknown;
    try {
      raw = JSON.parse(text) as unknown;
    } catch (error) {
      return {
        ok: false,
        issues: [
          {
            path: 'base.json',
            code: 'base.invalid-json',
            message: error instanceof Error ? error.message : String(error),
          },
        ],
      };
    }

    return parseBase(raw);
  }
}
