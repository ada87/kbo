import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * One-time adoption of files written by older builds that kept device-local
 * state under Electron's userData directory instead of KBO_HOME.
 *
 * Contract: docs/storage-layout.md section 2.2.
 */

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read a file from its current location, or migrate the legacy copy once.
 * The legacy file is removed only after the new file is durable.
 */
export async function adoptLegacyFile(
  target: string,
  legacy: string,
): Promise<Buffer | undefined> {
  const current = await readFile(target).catch(() => undefined);
  if (current) return current;

  const previous = await readFile(legacy).catch(() => undefined);
  if (!previous) return undefined;

  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp`;
  await writeFile(temporary, previous, { mode: 0o600 });
  await rename(temporary, target);
  await rm(legacy, { force: true }).catch(() => undefined);
  return previous;
}

/**
 * Move a legacy directory (for example the old `userData/base`) into its new
 * fixed location. Falls back to copy + delete when rename crosses volumes.
 */
export async function adoptLegacyDirectory(target: string, legacy: string): Promise<boolean> {
  if (await exists(target)) return false;
  if (!(await exists(legacy))) return false;

  await mkdir(path.dirname(target), { recursive: true });
  try {
    await rename(legacy, target);
  } catch {
    await cp(legacy, target, { recursive: true });
    await rm(legacy, { recursive: true, force: true });
  }
  return true;
}
