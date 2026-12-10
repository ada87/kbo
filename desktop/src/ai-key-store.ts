import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { safeStorage } from 'electron';
import type { AiKeyStore, AiKeyStoreKind } from '../../src/ai/key-store';
import { defaultAiKeysFile } from '../../src/paths';

type KeyFile = {
  version: 1;
  keys: Record<string, string>;
};

function keyFilePath(): string {
  return defaultAiKeysFile();
}

async function encryptionAvailable(): Promise<boolean> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
  if (
    process.platform === 'linux' &&
    safeStorage.getSelectedStorageBackend() === 'basic_text'
  ) {
    return false;
  }
  return true;
}

export class ElectronAiKeyStore implements AiKeyStore {
  readonly kind: AiKeyStoreKind = 'os';

  async isAvailable(): Promise<boolean> {
    return encryptionAvailable();
  }

  async get(profileId: string): Promise<string | undefined> {
    return (await this.read()).keys[profileId];
  }

  async has(profileId: string): Promise<boolean> {
    return Boolean(await this.get(profileId));
  }

  async set(profileId: string, apiKey: string): Promise<void> {
    if (!(await encryptionAvailable())) {
      throw new Error('OS credential storage is not available on this system');
    }
    const file = await this.read();
    file.keys[profileId] = apiKey;
    await this.write(file);
  }

  async remove(profileId: string): Promise<void> {
    const file = await this.read();
    if (!(profileId in file.keys)) return;
    delete file.keys[profileId];
    await this.write(file);
  }

  private async read(): Promise<KeyFile> {
    if (!(await encryptionAvailable())) return { version: 1, keys: {} };
    try {
      const decrypted = await safeStorage.decryptStringAsync(
        await readFile(keyFilePath()),
      );
      const parsed = JSON.parse(decrypted.result) as Partial<KeyFile>;
      if (parsed.version === 1 && parsed.keys && typeof parsed.keys === 'object') {
        return { version: 1, keys: parsed.keys };
      }
    } catch {
      // Missing or corrupt key file behaves like no saved keys.
    }
    return { version: 1, keys: {} };
  }

  private async write(file: KeyFile): Promise<void> {
    const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(file));
    const target = keyFilePath();
    await mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.tmp`;
    await writeFile(temporary, encrypted, { mode: 0o600 });
    await rename(temporary, target);
  }
}
