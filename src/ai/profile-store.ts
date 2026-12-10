import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AiMode, AiProfile, AiProfileInput } from './types';

export type AiProfilesFile = {
  version: 1;
  defaultProfileId?: string;
  profiles: AiProfile[];
};

export type AiProfileStoreOptions = {
  path?: string;
  now?: () => number;
};

export type AiProfileStoreErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'INVALID_FILE'
  | 'IO';

export class AiProfileStoreError extends Error {
  readonly code: AiProfileStoreErrorCode;

  constructor(code: AiProfileStoreErrorCode, message: string) {
    super(message);
    this.name = 'AiProfileStoreError';
    this.code = code;
  }
}

export function defaultAiFile(): string {
  const override = process.env.KBO_AI_FILE?.trim();
  return override || join(homedir(), '.kbo', 'ai.json');
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function isMode(value: unknown): value is AiMode {
  return value === 'openai' || value === 'anthropic';
}

function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new AiProfileStoreError('INVALID_INPUT', 'Base URL is empty');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new AiProfileStoreError('INVALID_INPUT', `Invalid Base URL: ${trimmed}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AiProfileStoreError('INVALID_INPUT', 'Base URL must use http or https');
  }
  return trimmed.replace(/\/+$/, '');
}

export function normalizeAiBaseUrl(value: string): string {
  return normalizeBaseUrl(value);
}

function generateId(): string {
  return `p_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function parseFile(text: string): AiProfilesFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AiProfileStoreError('INVALID_FILE', 'AI profile file is not valid JSON');
  }
  if (!raw || typeof raw !== 'object') {
    throw new AiProfileStoreError('INVALID_FILE', 'AI profile file is not an object');
  }

  const data = raw as { version?: unknown; defaultProfileId?: unknown; profiles?: unknown };
  if (data.version !== 1 || !Array.isArray(data.profiles)) {
    throw new AiProfileStoreError('INVALID_FILE', 'AI profile file has an unsupported shape');
  }

  const profiles: AiProfile[] = [];
  for (const item of data.profiles) {
    if (!item || typeof item !== 'object') continue;
    const profile = item as Partial<AiProfile>;
    if (
      typeof profile.id !== 'string' ||
      !ID_PATTERN.test(profile.id) ||
      typeof profile.label !== 'string' ||
      !profile.label.trim() ||
      !isMode(profile.mode) ||
      typeof profile.baseUrl !== 'string' ||
      typeof profile.model !== 'string' ||
      !profile.model.trim()
    ) {
      continue;
    }
    profiles.push({
      id: profile.id,
      label: profile.label.trim(),
      preset: typeof profile.preset === 'string' ? profile.preset : 'custom',
      mode: profile.mode,
      baseUrl: profile.baseUrl,
      model: profile.model.trim(),
      tools: profile.tools !== false,
      createdAt: typeof profile.createdAt === 'number' ? profile.createdAt : 0,
      updatedAt: typeof profile.updatedAt === 'number' ? profile.updatedAt : 0,
    });
  }

  const defaultProfileId =
    typeof data.defaultProfileId === 'string' &&
    profiles.some((profile) => profile.id === data.defaultProfileId)
      ? data.defaultProfileId
      : profiles[0]?.id;

  return {
    version: 1,
    ...(defaultProfileId ? { defaultProfileId } : {}),
    profiles,
  };
}

export class AiProfileStore {
  readonly path: string;
  private readonly now: () => number;

  constructor(options: AiProfileStoreOptions = {}) {
    this.path = options.path ?? defaultAiFile();
    this.now = options.now ?? (() => Date.now());
  }

  async load(): Promise<AiProfilesFile> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { version: 1, profiles: [] };
      }
      throw error;
    }
    return parseFile(text);
  }

  async list(): Promise<AiProfile[]> {
    return (await this.load()).profiles;
  }

  async get(id: string): Promise<AiProfile> {
    const profile = (await this.load()).profiles.find((item) => item.id === id);
    if (!profile) throw new AiProfileStoreError('NOT_FOUND', `AI profile not found: ${id}`);
    return profile;
  }

  async save(input: AiProfileInput): Promise<AiProfile> {
    const file = await this.load();
    const label = input.label.trim();
    const model = input.model.trim();
    if (!label) throw new AiProfileStoreError('INVALID_INPUT', 'Profile label is empty');
    if (!model) throw new AiProfileStoreError('INVALID_INPUT', 'Model id is empty');
    if (!isMode(input.mode)) {
      throw new AiProfileStoreError('INVALID_INPUT', 'Profile mode must be openai or anthropic');
    }
    const baseUrl = normalizeBaseUrl(input.baseUrl);

    const id = input.id ?? generateId();
    if (!ID_PATTERN.test(id)) {
      throw new AiProfileStoreError('INVALID_INPUT', `Invalid profile id: ${id}`);
    }

    const existing = file.profiles.find((profile) => profile.id === id);
    const timestamp = this.now();
    const profile: AiProfile = {
      id,
      label,
      preset: input.preset?.trim() || existing?.preset || 'custom',
      mode: input.mode,
      baseUrl,
      model,
      tools: input.tools ?? existing?.tools ?? true,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    };

    const profiles = existing
      ? file.profiles.map((item) => (item.id === id ? profile : item))
      : [...file.profiles, profile];

    await this.write({
      version: 1,
      defaultProfileId: file.defaultProfileId ?? id,
      profiles,
    });

    return profile;
  }

  async remove(id: string): Promise<void> {
    const file = await this.load();
    const profiles = file.profiles.filter((profile) => profile.id !== id);
    if (profiles.length === file.profiles.length) {
      throw new AiProfileStoreError('NOT_FOUND', `AI profile not found: ${id}`);
    }
    const defaultProfileId =
      file.defaultProfileId === id ? profiles[0]?.id : file.defaultProfileId;
    await this.write({
      version: 1,
      ...(defaultProfileId ? { defaultProfileId } : {}),
      profiles,
    });
  }

  async setDefault(id: string): Promise<void> {
    const file = await this.load();
    if (!file.profiles.some((profile) => profile.id === id)) {
      throw new AiProfileStoreError('NOT_FOUND', `AI profile not found: ${id}`);
    }
    await this.write({ ...file, defaultProfileId: id });
  }

  private async write(file: AiProfilesFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    await rename(temporary, this.path);
  }
}
