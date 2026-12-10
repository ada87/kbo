import {
  countMaterialFiles,
  MaterialAccessError,
  readMaterialFile,
  searchMaterialRoot,
} from './access';
import { MaterialsStore } from './store';
import type {
  MaterialEntry,
  MaterialInput,
  MaterialPatch,
  MaterialReadResult,
  MaterialSearchResult,
  MaterialSummary,
} from './types';

export type MaterialsServiceOptions = {
  store?: MaterialsStore;
};

export type MaterialSearchInput = {
  entryId?: string;
  query: string;
  limit?: number;
};

const DEFAULT_SEARCH_LIMIT = 10;
const MAX_SEARCH_LIMIT = 20;

export class MaterialsService {
  private readonly store: MaterialsStore;

  constructor(options: MaterialsServiceOptions = {}) {
    this.store = options.store ?? new MaterialsStore();
  }

  async list(): Promise<MaterialSummary[]> {
    const entries = await this.store.list();
    return Promise.all(entries.map((entry) => this.summarize(entry)));
  }

  async add(input: MaterialInput): Promise<MaterialSummary> {
    return this.summarize(await this.store.add(input));
  }

  async update(id: string, patch: MaterialPatch): Promise<MaterialSummary> {
    return this.summarize(await this.store.update(id, patch));
  }

  async remove(id: string): Promise<void> {
    await this.store.remove(id);
  }

  async search(input: MaterialSearchInput): Promise<MaterialSearchResult> {
    const query = input.query.trim();
    if (!query) throw new Error('Material search query is empty');
    const limit = Math.min(Math.max(input.limit ?? DEFAULT_SEARCH_LIMIT, 1), MAX_SEARCH_LIMIT);

    const entries = (await this.store.list()).filter(
      (entry) => entry.enabled && entry.kind !== 'env',
    );
    let targets = entries;
    if (input.entryId) {
      const entry = await this.store.get(input.entryId);
      if (!entry) throw new Error(`Material not found: ${input.entryId}`);
      if (!entry.enabled) throw new Error(`Material is disabled: ${entry.name}`);
      if (entry.kind === 'env') {
        throw new Error(`Environment materials have no files: ${entry.name}`);
      }
      targets = [entry];
    }

    const hits: MaterialSearchResult['hits'] = [];
    let truncated = false;
    for (const entry of targets) {
      if (hits.length >= limit) {
        truncated = true;
        break;
      }
      try {
        const result = await searchMaterialRoot(entry, query, limit - hits.length);
        hits.push(...result.hits);
        truncated = truncated || result.truncated;
      } catch (error) {
        if (!(error instanceof MaterialAccessError)) throw error;
      }
    }

    return { hits: hits.slice(0, limit), truncated };
  }

  async read(input: { entryId: string; path: string }): Promise<MaterialReadResult> {
    const entry = await this.store.get(input.entryId);
    if (!entry) throw new Error(`Material not found: ${input.entryId}`);
    if (!entry.enabled) throw new Error(`Material is disabled: ${entry.name}`);
    if (entry.kind === 'env') {
      throw new Error(`Environment materials have no files: ${entry.name}`);
    }
    const file = await readMaterialFile(entry, input.path);
    return {
      entryId: entry.id,
      entryName: entry.name,
      path: file.path,
      content: file.content,
      truncated: file.truncated,
    };
  }

  private async summarize(entry: MaterialEntry): Promise<MaterialSummary> {
    const scan =
      entry.kind === 'env'
        ? { available: true, fileCount: 0, truncated: false }
        : await countMaterialFiles(entry);
    return {
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      enabled: entry.enabled,
      ...(entry.path ? { path: entry.path } : {}),
      ...(entry.variables ? { variables: entry.variables } : {}),
      ...scan,
    };
  }
}
