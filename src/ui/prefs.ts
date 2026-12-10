import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type OpenMode = 'reader' | 'agent' | 'workspace';

export type UiPrefs = {
  version: 1;
  lastVaultId?: string;
  /** Per-device open mode; never written to base.json. */
  vaultModes: Record<string, OpenMode>;
  firstRunDone?: boolean;
  /** Per-device keymap overrides; absent command ids use defaults. */
  keybindings?: Record<string, string[]>;
};

export type UiPrefsPatch = {
  lastVaultId?: string | null;
  vaultModes?: Record<string, OpenMode>;
  firstRunDone?: boolean;
  keybindings?: Record<string, string[]>;
};

export function defaultUiFile(): string {
  const override = process.env.KBO_UI_FILE?.trim();
  return override || join(homedir(), '.kbo', 'ui.json');
}

function isOpenMode(value: unknown): value is OpenMode {
  return value === 'reader' || value === 'agent' || value === 'workspace';
}

function emptyPrefs(): UiPrefs {
  return { version: 1, vaultModes: {} };
}

function parsePrefs(text: string): UiPrefs {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('UI preferences file is not valid JSON');
  }
  if (!raw || typeof raw !== 'object') throw new Error('UI preferences file is invalid');
  const data = raw as Record<string, unknown>;
  if (data.version !== 1) throw new Error('UI preferences file has an unsupported version');

  const vaultModes: Record<string, OpenMode> = {};
  if (data.vaultModes && typeof data.vaultModes === 'object') {
    for (const [vaultId, mode] of Object.entries(data.vaultModes)) {
      if (vaultId.trim() && isOpenMode(mode)) vaultModes[vaultId] = mode;
    }
  }

  return {
    version: 1,
    ...(typeof data.lastVaultId === 'string' && data.lastVaultId.trim()
      ? { lastVaultId: data.lastVaultId }
      : {}),
    ...(data.firstRunDone === true ? { firstRunDone: true } : {}),
    ...(data.keybindings && typeof data.keybindings === 'object'
      ? { keybindings: normalizeKeybindings(data.keybindings) }
      : {}),
    vaultModes,
  };
}

function normalizeKeybindings(
  value: object,
): Record<string, string[]> | undefined {
  const result: Record<string, string[]> = {};
  for (const [commandId, raw] of Object.entries(value)) {
    if (!commandId.trim() || !Array.isArray(raw)) continue;
    const keys = raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    result[commandId] = keys;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export class UiPrefsStore {
  readonly path: string;

  constructor(options: { path?: string } = {}) {
    this.path = options.path ?? defaultUiFile();
  }

  async load(): Promise<UiPrefs> {
    try {
      return parsePrefs(await readFile(this.path, 'utf8'));
    } catch {
      // UI preferences are disposable local state; a missing or corrupt file
      // falls back to defaults instead of blocking the shell.
      return emptyPrefs();
    }
  }

  async update(patch: UiPrefsPatch): Promise<UiPrefs> {
    const current = await this.load();
    const nextModes = { ...current.vaultModes };
    if (patch.vaultModes) {
      for (const [vaultId, mode] of Object.entries(patch.vaultModes)) {
        if (!vaultId.trim()) throw new Error('Vault id is empty');
        if (!isOpenMode(mode)) throw new Error(`Invalid open mode: ${String(mode)}`);
        nextModes[vaultId] = mode;
      }
    }
    const next: UiPrefs = {
      ...current,
      ...(patch.vaultModes ? { vaultModes: nextModes } : {}),
      ...(patch.firstRunDone !== undefined ? { firstRunDone: patch.firstRunDone } : {}),
    };

    if (patch.keybindings !== undefined) {
      const keybindings = normalizeKeybindings(patch.keybindings);
      if (keybindings) next.keybindings = keybindings;
      else delete next.keybindings;
    }

    if (patch.lastVaultId === null) {
      delete next.lastVaultId;
    } else if (typeof patch.lastVaultId === 'string' && patch.lastVaultId.trim()) {
      next.lastVaultId = patch.lastVaultId;
    }

    await this.write(next);
    return next;
  }

  async setVaultMode(vaultId: string, mode: OpenMode): Promise<UiPrefs> {
    if (!vaultId.trim()) throw new Error('Vault id is empty');
    if (!isOpenMode(mode)) throw new Error(`Invalid open mode: ${String(mode)}`);
    return this.update({ vaultModes: { [vaultId]: mode } });
  }

  async markOpened(vaultId: string, mode?: OpenMode): Promise<UiPrefs> {
    return this.update({
      lastVaultId: vaultId,
      firstRunDone: true,
      ...(mode ? { vaultModes: { [vaultId]: mode } } : {}),
    });
  }

  private async write(prefs: UiPrefs): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(prefs, null, 2)}\n`, 'utf8');
    await rename(temporary, this.path);
  }
}
