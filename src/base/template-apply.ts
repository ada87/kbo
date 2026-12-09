import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  createTemplateLock,
  templateFilePathIssue,
  type TemplateLock,
  type TemplateManifest,
} from './template';
import { isTemplateTextFile } from './template-installer';

export type ApplyTemplateInput = {
  targetPath: string;
  packageDir: string;
  manifest: TemplateManifest;
  variables?: Readonly<Record<string, string>>;
  source: string;
  checksum: string;
  now: number;
};

export type ApplyTemplateResult = {
  targetPath: string;
  lock: TemplateLock;
  files: string[];
};

export type TemplateApplyErrorCode =
  | 'TARGET_EXISTS'
  | 'MISSING_VARIABLE'
  | 'UNSAFE_PATH'
  | 'APPLY_FAILED';

export class TemplateApplyError extends Error {
  readonly code: TemplateApplyErrorCode;

  constructor(code: TemplateApplyErrorCode, message: string) {
    super(message);
    this.name = 'TemplateApplyError';
    this.code = code;
  }
}

function resolveVariables(
  manifest: TemplateManifest,
  provided: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const variable of manifest.variables) {
    const value = provided?.[variable.key] ?? variable.default;
    if (variable.required && !value) {
      throw new TemplateApplyError(
        'MISSING_VARIABLE',
        `Missing required template variable: ${variable.key}`,
      );
    }
    if (value !== undefined) values[variable.key] = value;
  }
  return values;
}

function substitute(text: string, values: Readonly<Record<string, string>>): string {
  let result = text;
  for (const [key, value] of Object.entries(values)) {
    result = result.split(`{{${key}}}`).join(value);
  }
  return result;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 只支持 new-vault：先写到临时目录，成功后再 rename 到 targetPath。
 * 不覆盖已有目录；add-missing/upgrade 后续再做。
 */
export async function applyTemplateToNewVault(
  input: ApplyTemplateInput,
): Promise<ApplyTemplateResult> {
  if (await exists(input.targetPath)) {
    throw new TemplateApplyError(
      'TARGET_EXISTS',
      `Target vault already exists: ${input.targetPath}`,
    );
  }

  const variables = resolveVariables(input.manifest, input.variables);
  const tempPath = `${input.targetPath}.tmp-${input.now}-${randomUUID()}`;

  try {
    await mkdir(tempPath, { recursive: true });

    for (const file of input.manifest.files) {
      const problem = templateFilePathIssue(file);
      if (problem) {
        throw new TemplateApplyError(
          'UNSAFE_PATH',
          `Unsafe template path ${file}: ${problem}`,
        );
      }

      const sourcePath = join(input.packageDir, file);
      const targetPath = join(tempPath, file);
      const info = await stat(sourcePath);

      if (info.isDirectory()) {
        await mkdir(targetPath, { recursive: true });
        continue;
      }
      if (!info.isFile()) {
        throw new TemplateApplyError(
          'APPLY_FAILED',
          `Template path is not a regular file: ${file}`,
        );
      }

      await mkdir(dirname(targetPath), { recursive: true });
      if (isTemplateTextFile(file)) {
        const text = await readFile(sourcePath, 'utf8');
        await writeFile(targetPath, substitute(text, variables), 'utf8');
      } else {
        await copyFile(sourcePath, targetPath);
      }
    }

    const lock = createTemplateLock(
      input.manifest,
      input.source,
      input.checksum,
      input.now,
    );
    await writeFile(
      join(tempPath, 'template.lock'),
      `${JSON.stringify(lock, null, 2)}\n`,
      'utf8',
    );

    await mkdir(dirname(input.targetPath), { recursive: true });
    await rename(tempPath, input.targetPath);

    return {
      targetPath: input.targetPath,
      lock,
      files: [...input.manifest.files],
    };
  } catch (error) {
    await rm(tempPath, { recursive: true, force: true });
    if (error instanceof TemplateApplyError) throw error;
    throw new TemplateApplyError(
      'APPLY_FAILED',
      error instanceof Error ? error.message : String(error),
    );
  }
}
