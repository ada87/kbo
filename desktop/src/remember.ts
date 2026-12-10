import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import { defaultSecretsUnlockFile } from '../../src/paths';
import { adoptLegacyFile } from './legacy';

/**
 * Opt-in convenience: remember the Secrets device password in the OS credential
 * store (DPAPI on Windows, Keychain on macOS) so the AI assistant can start
 * without asking for the password on every launch.
 *
 * The `secrets.enc` file remains the source of truth. This file only contains
 * an OS-encrypted copy of the passphrase; deleting it returns to manual unlock.
 */
function rememberPath(): string {
  return defaultSecretsUnlockFile();
}

function legacyRememberPath(): string {
  return path.join(app.getPath('userData'), 'secrets-unlock.bin');
}

export async function rememberPassphrase(passphrase: string): Promise<boolean> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
  if (
    process.platform === 'linux' &&
    safeStorage.getSelectedStorageBackend() === 'basic_text'
  ) {
    return false;
  }
  const encrypted = await safeStorage.encryptStringAsync(passphrase);
  const target = rememberPath();
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, encrypted, { mode: 0o600 });
  return true;
}

export async function recallPassphrase(): Promise<string | undefined> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return undefined;
  if (
    process.platform === 'linux' &&
    safeStorage.getSelectedStorageBackend() === 'basic_text'
  ) {
    return undefined;
  }
  try {
    const target = rememberPath();
    const encrypted = await adoptLegacyFile(target, legacyRememberPath());
    if (!encrypted) return undefined;
    const decrypted = await safeStorage.decryptStringAsync(encrypted);
    if (decrypted.shouldReEncrypt) {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, await safeStorage.encryptStringAsync(decrypted.result), {
        mode: 0o600,
      });
    }
    return decrypted.result;
  } catch {
    return undefined;
  }
}

export async function forgetPassphrase(): Promise<void> {
  await rm(rememberPath(), { force: true });
  await rm(legacyRememberPath(), { force: true });
}
