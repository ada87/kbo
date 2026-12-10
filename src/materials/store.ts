import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, dirname } from 'node:path';
import { defaultMaterialsFile } from '../paths';
import type {
  MaterialEntry,
  MaterialInput,
  MaterialKind,
  MaterialPatch,
  MaterialVariable,
} from './types';

type MaterialsFile = {
  version: 1;
  entries: MaterialEntry[];
};

export type MaterialsStoreOptions = {
  path?: string;
  now?: () => number;
};

const KINDS: MaterialKind[] = ['folder', 'code', 'env'];

function isKind(value: unknown): value is MaterialKind {
  return KINDS.includes(value as MaterialKind);
}

function normalizeVariables(value: unknown): MaterialVariable[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      name: typeof item.name === 'string' ? item.name.trim() : '',
      purpose: typeof item.purpose === 'string' ? item.purpose.trim() : '',
    }))
    .filter((item) => item.name.length > 0);
}

function normalizeExclude(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

function validateInput(input: MaterialInput): {
  name: string;
  kind: MaterialKind;
  path?: string;
  variables?: MaterialVariable[];
  exclude: string[];
} {
  const name = input.name?.trim();
  if (!name) throw new Error('Material name is required');
  if (!isKind(input.kind)) throw new Error(`Invalid material kind: ${String(input.kind)}`);

  if (input.kind === 'env') {
    const variables = normalizeVariables(input.variables);
    if (variables.length === 0) {
      throw new Error('Environment material needs at least one variable name');
    }
    for (const variable of variables) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable.name)) {
        throw new Error(`Invalid environment variable name: ${variable.name}`);
      }
    }
    return { name, kind: input.kind, variables, exclude: [] };
  }

  const root = input.path?.trim();
  if (!root) throw new Error('Material path is required');
  if (!isAbsolute(root)) throw new Error('Material path must be absolute');
  return { name, kind: input.kind, path: root, exclude: normalizeExclude(input.exclude) };
}

function parseEntry(raw: unknown): MaterialEntry | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const data = raw as Record<string, unknown>;
  if (typeof data.id !== 'string' || !data.id.trim()) return undefined;
  if (typeof data.name !== 'string' || !data.name.trim()) return undefined;
  if (!isKind(data.kind)) return undefined;

  const entry: MaterialEntry = {
    id: data.id,
    name: data.name.trim(),
    kind: data.kind,
    enabled: data.enabled !== false,
    exclude: normalizeExclude(data.exclude),
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
  };

  if (data.kind === 'env') {
    const variables = normalizeVariables(data.variables);
    if (variables.length === 0) return undefined;
    entry.variables = variables;
  } else {
    if (typeof data.path !== 'string' || !isAbsolute(data.path)) return undefined;
    entry.path = data.path;
  }
  return entry;
}

export class MaterialsStore {
  readonly path: string;
  private readonly now: () => number;

  constructor(options: MaterialsStoreOptions = {}) {
    this.path = options.path ?? defaultMaterialsFile();
    this.now = options.now ?? (() => Date.now());
  }

  async load(): Promise<MaterialsFile> {
    try {
      const parsed = JSON.parse(await readFile(this.path, 'utf8')) as Record<string, unknown>;
      if (parsed?.version !== 1 || !Array.isArray(parsed.entries)) return { version: 1, entries: [] };
      const entries = parsed.entries
        .map(parseEntry)
        .filter((entry): entry is MaterialEntry => Boolean(entry));
      return { version: 1, entries };
    } catch {
      // Materials are device-local convenience state; a corrupt file must not
      // block the shell.
      return { version: 1, entries: [] };
    }
  }

  async list(): Promise<MaterialEntry[]> {
    return (await this.load()).entries;
  }

  async get(id: string): Promise<MaterialEntry | undefined> {
    return (await this.load()).entries.find((entry) => entry.id === id);
  }

  async add(input: MaterialInput): Promise<MaterialEntry> {
    const file = await this.load();
    const valid = validateInput(input);
    const timestamp = this.now();
    const entry: MaterialEntry = {
      id: `mat_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      name: valid.name,
      kind: valid.kind,
      enabled: input.enabled !== false,
      exclude: valid.exclude,
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(valid.path ? { path: valid.path } : {}),
      ...(valid.variables ? { variables: valid.variables } : {}),
    };
    file.entries.push(entry);
    await this.save(file);
    return entry;
  }

  async update(id: string, patch: MaterialPatch): Promise<MaterialEntry> {
    const file = await this.load();
    const index = file.entries.findIndex((entry) => entry.id === id);
    if (index < 0) throw new Error(`Material not found: ${id}`);
    const current = file.entries[index]!;

    const merged: MaterialInput = {
      name: patch.name ?? current.name,
      kind: patch.kind ?? current.kind,
      enabled: patch.enabled ?? current.enabled,
      ...(current.path ? { path: current.path } : {}),
      ...(current.variables ? { variables: current.variables } : {}),
      ...(current.exclude ? { exclude: current.exclude } : {}),
      ...patch,
    };
    const valid = validateInput(merged);
    const next: MaterialEntry = {
      id: current.id,
      name: valid.name,
      kind: valid.kind,
      enabled: merged.enabled !== false,
      exclude: valid.exclude,
      createdAt: current.createdAt,
      updatedAt: this.now(),
      ...(valid.path ? { path: valid.path } : {}),
      ...(valid.variables ? { variables: valid.variables } : {}),
    };
    file.entries[index] = next;
    await this.save(file);
    return next;
  }

  async remove(id: string): Promise<void> {
    const file = await this.load();
    const next = file.entries.filter((entry) => entry.id !== id);
    if (next.length === file.entries.length) throw new Error(`Material not found: ${id}`);
    file.entries = next;
    await this.save(file);
  }

  private async save(file: MaterialsFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
    await rename(temporary, this.path);
  }
}
