import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { defaultAddonsFile } from '../paths';
import { ADDON_IDS, type AddonId, type Addons, type AddonsPatch } from './types';

export type AddonsStoreOptions = {
  path?: string;
};

function emptyAddons(): Addons {
  return {
    version: 1,
    enabled: {
      secure: false,
      materials: false,
      clipboard: false,
      inbox: false,
    },
  };
}

function parseAddons(text: string): Addons {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (raw.version !== 1) throw new Error('Add-ons file has an unsupported version');

  const addons = emptyAddons();
  const enabled = raw.enabled;
  if (enabled && typeof enabled === 'object') {
    for (const id of ADDON_IDS) {
      if ((enabled as Record<string, unknown>)[id] === true) addons.enabled[id] = true;
    }
  }
  return addons;
}

/**
 * Device-local activation state. A missing or corrupt file means "everything
 * off": add-ons never fail open.
 */
export class AddonsStore {
  readonly path: string;

  constructor(options: AddonsStoreOptions = {}) {
    this.path = options.path ?? defaultAddonsFile();
  }

  async load(): Promise<Addons> {
    try {
      return parseAddons(await readFile(this.path, 'utf8'));
    } catch {
      return emptyAddons();
    }
  }

  async isEnabled(id: AddonId): Promise<boolean> {
    return (await this.load()).enabled[id];
  }

  async set(patch: AddonsPatch): Promise<Addons> {
    const addons = await this.load();
    for (const id of ADDON_IDS) {
      const value = patch[id];
      if (value !== undefined) addons.enabled[id] = value;
    }
    await this.save(addons);
    return addons;
  }

  private async save(addons: Addons): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(addons, null, 2)}\n`, 'utf8');
    await rename(temporary, this.path);
  }
}
