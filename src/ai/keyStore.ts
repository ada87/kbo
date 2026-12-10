export type AiKeyStoreKind = 'os' | 'session';

export interface AiKeyStore {
  readonly kind: AiKeyStoreKind;
  isAvailable(): Promise<boolean>;
  get(profileId: string): Promise<string | undefined>;
  has(profileId: string): Promise<boolean>;
  set(profileId: string, apiKey: string): Promise<void>;
  remove(profileId: string): Promise<void>;
}

/**
 * In-process key store for `kbo web` and tests.
 *
 * `kbo web` has no Electron safeStorage. Keys entered in the UI stay in memory
 * for this process; `KBO_AI_KEY` can seed a fallback key at startup.
 */
export class MemoryAiKeyStore implements AiKeyStore {
  readonly kind = 'session';
  private readonly keys: Record<string, string>;
  private readonly fallback?: string;

  constructor(initial: Record<string, string> = {}, fallback?: string) {
    this.keys = { ...initial };
    this.fallback = fallback?.trim() || undefined;
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async get(profileId: string): Promise<string | undefined> {
    return this.keys[profileId] ?? this.fallback;
  }

  async has(profileId: string): Promise<boolean> {
    return Boolean(await this.get(profileId));
  }

  async set(profileId: string, apiKey: string): Promise<void> {
    this.keys[profileId] = apiKey;
  }

  async remove(profileId: string): Promise<void> {
    delete this.keys[profileId];
  }
}

export function sessionAiKeyStoreFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): MemoryAiKeyStore {
  return new MemoryAiKeyStore({}, env.KBO_AI_KEY);
}
