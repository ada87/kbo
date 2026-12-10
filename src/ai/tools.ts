import { tool } from 'ai';
import { z } from 'zod';
import type { BaseDocumentStore } from '../vault/base-document-store';
import type { AiScope } from './types';

const READ_LIMIT = 40_000;

export const READ_TOOL_NAMES = [
  'listVaults',
  'searchDocuments',
  'listRecent',
  'readDocument',
] as const;

export type ReadToolName = (typeof READ_TOOL_NAMES)[number];

function truncateContent(content: string): { content: string; truncated: boolean } {
  if (content.length <= READ_LIMIT) return { content, truncated: false };
  return {
    content: `${content.slice(0, READ_LIMIT)}\n\n[truncated by KBO at ${READ_LIMIT} characters]`,
    truncated: true,
  };
}

function summaryOf(document: {
  id: string;
  vaultId: string;
  vaultName: string;
  title: string;
  path: string;
  updatedAt: number;
  tags: string[];
  excerpt: string;
}): Record<string, unknown> {
  return {
    id: document.id,
    vaultId: document.vaultId,
    vaultName: document.vaultName,
    title: document.title,
    path: document.path,
    updatedAt: document.updatedAt,
    tags: document.tags,
    excerpt: document.excerpt.slice(0, 300),
  };
}

export function createReadTools(docs: BaseDocumentStore, scope?: AiScope) {
  const scopedVault = (requested?: string): string | undefined => {
    if (!scope || scope.type === 'all') return requested;
    if (requested && requested !== scope.vaultId) {
      throw new Error(`Requested vault is outside the current scope: ${requested}`);
    }
    return scope.vaultId;
  };

  const assertInScope = (id: string): void => {
    if (!scope || scope.type === 'all') return;
    const separator = id.indexOf(':');
    if (separator > 0 && id.slice(0, separator) !== scope.vaultId) {
      throw new Error(`Requested document is outside the current scope: ${id}`);
    }
  };

  return {
    listVaults: tool({
      description:
        'List the Vaults registered in this Base. Call this first when the user asks across the library.',
      inputSchema: z.object({}),
      execute: async () => {
        const listing = await docs.listVaults();
        return {
          vaults: listing.vaults.map((vault) => ({
            id: vault.id,
            name: vault.name,
            description: vault.description,
            role: vault.role,
            available: vault.available,
          })),
        };
      },
    }),

    searchDocuments: tool({
      description:
        'Search document titles and bodies. Returns matching documents with excerpts, not full content.',
      inputSchema: z.object({
        query: z.string().min(1).describe('Text to search for'),
        limit: z.number().int().min(1).max(30).optional().describe('Default 15'),
        vaultId: z.string().optional().describe('Restrict to one Vault'),
      }),
      execute: async ({ query, limit, vaultId }) => {
        const documents = await docs.search(query, limit ?? 15, scopedVault(vaultId));
        return { documents: documents.map(summaryOf) };
      },
    }),

    listRecent: tool({
      description: 'List recently updated documents.',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(30).optional().describe('Default 15'),
        vaultId: z.string().optional().describe('Restrict to one Vault'),
      }),
      execute: async ({ limit, vaultId }) => {
        const documents = await docs.listRecent(limit ?? 15, scopedVault(vaultId));
        return { documents: documents.map(summaryOf) };
      },
    }),

    readDocument: tool({
      description:
        'Read one document by id. The id is "<vaultId>:<relative path>"; a bare relative path also works when vaultId is given. Content is truncated at 40,000 characters.',
      inputSchema: z.object({
        id: z.string().min(1).describe('Document id or vault-relative path'),
        vaultId: z.string().optional().describe('Vault id when id is only a path'),
      }),
      execute: async ({ id, vaultId }) => {
        assertInScope(id);
        const document = await docs.read(id, scopedVault(vaultId));
        const { content, truncated } = truncateContent(document.content);
        return {
          id: document.id,
          vaultId: document.vaultId,
          vaultName: document.vaultName,
          title: document.title,
          path: document.path,
          updatedAt: document.updatedAt,
          tags: document.tags,
          truncated,
          content,
        };
      },
    }),
  };
}

export type ReadTools = ReturnType<typeof createReadTools>;
