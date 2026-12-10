import { tool } from 'ai';
import { z } from 'zod';
import type { MaterialsService } from '../materials/service';

/**
 * Read-only tools over ordinary materials: local folders and code roots that
 * the user registered on this device. Environment entries expose names and
 * purposes only.
 */

export const MATERIAL_TOOL_NAMES = [
  'listMaterials',
  'searchMaterials',
  'readMaterial',
] as const;

export type MaterialToolName = (typeof MATERIAL_TOOL_NAMES)[number];

export function createMaterialTools(materials: MaterialsService) {
  return {
    listMaterials: tool({
      description:
        'List ordinary materials registered on this device: local folders, code roots and environment variable names. Materials are outside Vaults and are read-only.',
      inputSchema: z.object({}),
      execute: async () => {
        const entries = await materials.list();
        return {
          entries: entries.map((entry) => ({
            id: entry.id,
            name: entry.name,
            kind: entry.kind,
            enabled: entry.enabled,
            available: entry.available,
            ...(entry.path ? { path: entry.path } : {}),
            ...(entry.variables ? { variables: entry.variables } : {}),
          })),
        };
      },
    }),

    searchMaterials: tool({
      description:
        'Search text files inside registered ordinary materials. Returns file paths and matching lines, not full content. Call listMaterials first to get entry ids.',
      inputSchema: z.object({
        query: z.string().min(1).describe('Text to search for'),
        entryId: z.string().optional().describe('Restrict to one material entry'),
        limit: z.number().int().min(1).max(20).optional().describe('Default 10'),
      }),
      execute: async ({ query, entryId, limit }) => {
        const result = await materials.search({
          query,
          ...(entryId ? { entryId } : {}),
          ...(limit ? { limit } : {}),
        });
        return result;
      },
    }),

    readMaterial: tool({
      description:
        'Read one text file from a registered material root. The path must be relative to that root; content is truncated at 40,000 characters.',
      inputSchema: z.object({
        entryId: z.string().min(1).describe('Material entry id from listMaterials'),
        path: z.string().min(1).describe('File path relative to the material root'),
      }),
      execute: async ({ entryId, path }) => materials.read({ entryId, path }),
    }),
  };
}

export type MaterialTools = ReturnType<typeof createMaterialTools>;
