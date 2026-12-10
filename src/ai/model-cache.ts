import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type AiModelCacheEntry = {
  ids: string[];
  fetchedAt: number;
};

type AiModelCacheFile = {
  version: 1;
  entries: Record<string, AiModelCacheEntry>;
};

export function defaultModelsFile(): string {
  const override = process.env.KBO_AI_MODELS_FILE?.trim();
  return override || join(homedir(), '.kbo', 'ai', 'models.json');
}

export class AiModelCache {
  readonly path: string;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: { path?: string; ttlMs?: number; now?: () => number } = {}) {
    this.path = options.path ?? defaultModelsFile();
    this.ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000;
    this.now = options.now ?? (() => Date.now());
  }

  async get(profileId: string): Promise<AiModelCacheEntry | undefined> {
    const entry = (await this.load()).entries[profileId];
    if (!entry) return undefined;
    if (this.now() - entry.fetchedAt > this.ttlMs) return undefined;
    return entry;
  }

  async set(profileId: string, ids: string[]): Promise<void> {
    const file = await this.load();
    file.entries[profileId] = { ids, fetchedAt: this.now() };
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    await rename(temporary, this.path);
  }

  async clear(profileId: string): Promise<void> {
    const file = await this.load();
    if (!file.entries[profileId]) return;
    delete file.entries[profileId];
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    await rename(temporary, this.path);
  }

  private async load(): Promise<AiModelCacheFile> {
    try {
      const raw = JSON.parse(await readFile(this.path, 'utf8')) as Partial<AiModelCacheFile>;
      if (raw.version === 1 && raw.entries && typeof raw.entries === 'object') {
        return { version: 1, entries: raw.entries };
      }
    } catch {
      // Missing or corrupt cache is not an error; it is rebuilt on demand.
    }
    return { version: 1, entries: {} };
  }
}
