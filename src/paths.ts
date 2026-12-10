import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Device-local KBO paths. Every default location lives here so that CLI,
 * `kbo web` and the Electron shell read and write the same files.
 *
 * Layout contract: docs/storage-layout.md
 */

type PathEnv = Record<string, string | undefined>;

function override(env: PathEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Root of device-local KBO state. PC defaults to `~/.kbo`; the mobile app
 * passes its container directory through `KBO_HOME`.
 */
export function kboHome(env: PathEnv = process.env): string {
  return override(env, 'KBO_HOME') ?? join(homedir(), '.kbo');
}

export function kboPath(relative: string, env: PathEnv = process.env): string {
  return join(kboHome(env), relative);
}

/** Base control plane; fixed per device, overridable for existing clones. */
export function defaultBaseRoot(env: PathEnv = process.env): string {
  return override(env, 'KBO_BASE_ROOT') ?? kboPath('base', env);
}

export function defaultUiFile(env: PathEnv = process.env): string {
  return override(env, 'KBO_UI_FILE') ?? kboPath('ui.json', env);
}

export function defaultAiFile(env: PathEnv = process.env): string {
  return override(env, 'KBO_AI_FILE') ?? kboPath('ai.json', env);
}

export function defaultAiSessionsDir(env: PathEnv = process.env): string {
  return override(env, 'KBO_AI_SESSIONS_DIR') ?? kboPath(join('ai', 'sessions'), env);
}

export function defaultAiModelsFile(env: PathEnv = process.env): string {
  return override(env, 'KBO_AI_MODELS_FILE') ?? kboPath(join('ai', 'models.json'), env);
}

export function defaultSecretsFile(env: PathEnv = process.env): string {
  return override(env, 'KBO_SECRETS_FILE') ?? kboPath('secrets.enc', env);
}

export function defaultMaterialsFile(env: PathEnv = process.env): string {
  return override(env, 'KBO_MATERIALS_FILE') ?? kboPath('materials.json', env);
}

export function defaultAddonsFile(env: PathEnv = process.env): string {
  return override(env, 'KBO_ADDONS_FILE') ?? kboPath('addons.json', env);
}

/** OS-encrypted secrets; only meaningful inside the Electron shell. */
export function defaultAiKeysFile(env: PathEnv = process.env): string {
  return kboPath('ai-keys.bin', env);
}

export function defaultSecretsUnlockFile(env: PathEnv = process.env): string {
  return kboPath('secrets-unlock.bin', env);
}
