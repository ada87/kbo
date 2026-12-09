import type {
  BaseCreateDocumentInput,
  BaseDocumentStore,
  BaseDocumentSummary,
} from '../vault/base-document-store';
import { DocumentStoreError } from '../vault/document-store';

export type KboMcpServerOptions = {
  store: BaseDocumentStore;
  allowWrite: boolean;
  name?: string;
  version?: string;
};

type JsonRpcId = string | number | null;

type JsonRpcRequest = {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: unknown;
};

type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const SUPPORTED_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRequest(value: unknown): JsonRpcRequest | undefined {
  if (!isObject(value)) return undefined;
  if (value.jsonrpc !== '2.0' || typeof value.method !== 'string') return undefined;
  if (
    value.id !== undefined &&
    typeof value.id !== 'string' &&
    typeof value.id !== 'number' &&
    value.id !== null
  ) {
    return undefined;
  }
  return value as JsonRpcRequest;
}

function errorResponse(id: JsonRpcId, code: number, message: string): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
}

function resultResponse(id: JsonRpcId, result: unknown): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    result,
  };
}

function textResult(value: unknown, isError = false): Record<string, unknown> {
  return {
    content: [
      {
        type: 'text',
        text: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
    ...(isError ? {} : { structuredContent: value }),
  };
}

function summaryText(document: BaseDocumentSummary): string {
  const tags = document.tags.length > 0 ? ` [${document.tags.join(', ')}]` : '';
  return `${document.id}${tags}\n${document.title}\n${document.excerpt}`;
}

const VAULT_ID_HINT =
  'Documents are addressed as "<vaultId>:<relative path>". Call listVaults first; pass vaultId when you know it, otherwise the whole Base is searched.';

export class KboMcpServer {
  private readonly store: BaseDocumentStore;
  private readonly allowWrite: boolean;
  private readonly name: string;
  private readonly version: string;

  constructor(options: KboMcpServerOptions) {
    this.store = options.store;
    this.allowWrite = options.allowWrite;
    this.name = options.name ?? 'kbo';
    this.version = options.version ?? '0.1.0';
  }

  async handleLine(line: string): Promise<Record<string, unknown> | null> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      return errorResponse(null, -32700, 'Parse error');
    }

    return this.handleMessage(parsed);
  }

  async handleMessage(message: unknown): Promise<Record<string, unknown> | null> {
    const request = asRequest(message);
    if (!request) {
      return errorResponse(null, -32600, 'Invalid Request');
    }

    const isNotification = request.id === undefined;
    const id = request.id ?? null;

    if (isNotification) {
      // notifications/initialized, notifications/cancelled, etc.
      return null;
    }

    switch (request.method) {
      case 'initialize': {
        const params = isObject(request.params) ? request.params : {};
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : DEFAULT_PROTOCOL_VERSION;

        return resultResponse(id, {
          protocolVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: this.name,
            version: this.version,
          },
        });
      }

      case 'ping':
        return resultResponse(id, {});

      case 'tools/list':
        return resultResponse(id, { tools: this.tools() });

      case 'tools/call': {
        const response = await this.callTool(id, request.params);
        return response.jsonrpc === '2.0' ? response : resultResponse(id, response);
      }

      case 'resources/list':
        return resultResponse(id, { resources: [] });

      case 'prompts/list':
        return resultResponse(id, { prompts: [] });

      default:
        return errorResponse(id, -32601, `Method not found: ${request.method}`);
    }
  }

  private tools(): ToolDefinition[] {
    const tools: ToolDefinition[] = [
      {
        name: 'listVaults',
        description:
          'List the Base and every Vault available on this device. Call this first. Returns base metadata and each vault id, name, description and local path. Prefer passing vaultId to other tools once you know it.',
        inputSchema: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
      },
      {
        name: 'searchDocuments',
        description: `Search document titles and contents. ${VAULT_ID_HINT}`,
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', minLength: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100 },
            vaultId: { type: 'string', minLength: 1 },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
      {
        name: 'readDocument',
        description: `Read one document by id. ${VAULT_ID_HINT}`,
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', minLength: 1 },
            vaultId: { type: 'string', minLength: 1 },
          },
          required: ['id'],
          additionalProperties: false,
        },
      },
      {
        name: 'listRecent',
        description: `List recently updated documents. ${VAULT_ID_HINT}`,
        inputSchema: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 100 },
            vaultId: { type: 'string', minLength: 1 },
          },
          additionalProperties: false,
        },
      },
    ];

    if (this.allowWrite) {
      tools.push({
        name: 'createDocument',
        description:
          'Create a Markdown document in a vault. Requires explicit write access. Pass vaultId; it is mandatory when the Base has more than one vault.',
        inputSchema: {
          type: 'object',
          properties: {
            vaultId: { type: 'string', minLength: 1 },
            title: { type: 'string', minLength: 1 },
            content: { type: 'string' },
            format: { type: 'string', enum: ['markdown', 'text'] },
            tags: { type: 'array', items: { type: 'string' } },
            path: { type: 'string' },
            clientRequestId: { type: 'string' },
          },
          required: ['title', 'content'],
          additionalProperties: false,
        },
      });
    }

    return tools;
  }

  private async callTool(
    id: JsonRpcId,
    params: unknown,
  ): Promise<Record<string, unknown>> {
    if (!isObject(params) || typeof params.name !== 'string') {
      return errorResponse(id, -32602, 'Invalid tools/call params');
    }

    const name = params.name;
    const args = isObject(params.arguments) ? params.arguments : {};
    const vaultId = typeof args.vaultId === 'string' ? args.vaultId : undefined;

    try {
      if (name === 'listVaults') {
        return textResult(await this.store.listVaults());
      }

      if (name === 'searchDocuments') {
        const query = typeof args.query === 'string' ? args.query : '';
        if (!query.trim()) return textResult('query is required', true);
        const limit = typeof args.limit === 'number' ? args.limit : 20;
        const results = await this.store.search(query, limit, vaultId);
        return textResult({
          query,
          vaultId: vaultId ?? null,
          count: results.length,
          results: results.map(summaryText),
        });
      }

      if (name === 'readDocument') {
        const documentId = typeof args.id === 'string' ? args.id : '';
        if (!documentId) return textResult('id is required', true);
        const document = await this.store.read(documentId, vaultId);
        return textResult({
          id: document.id,
          vaultId: document.vaultId,
          vaultName: document.vaultName,
          title: document.title,
          tags: document.tags,
          updatedAt: document.updatedAt,
          content: document.content,
        });
      }

      if (name === 'listRecent') {
        const limit = typeof args.limit === 'number' ? args.limit : 20;
        const documents = await this.store.listRecent(limit, vaultId);
        return textResult({
          vaultId: vaultId ?? null,
          count: documents.length,
          documents: documents.map(summaryText),
        });
      }

      if (name === 'createDocument') {
        if (!this.allowWrite) {
          return textResult('Write is disabled; start kbo mcp with --allow-write', true);
        }
        const title = typeof args.title === 'string' ? args.title : '';
        const content = typeof args.content === 'string' ? args.content : '';
        if (!title) return textResult('title is required', true);

        const input: BaseCreateDocumentInput = {
          title,
          content,
          ...(vaultId ? { vaultId } : {}),
          ...(args.format === 'markdown' || args.format === 'text'
            ? { format: args.format }
            : {}),
          ...(Array.isArray(args.tags)
            ? { tags: args.tags.filter((tag): tag is string => typeof tag === 'string') }
            : {}),
          ...(typeof args.path === 'string' ? { path: args.path } : {}),
          ...(typeof args.clientRequestId === 'string'
            ? { clientRequestId: args.clientRequestId }
            : {}),
        };
        const document = await this.store.create(input);
        return textResult({
          id: document.id,
          vaultId: document.vaultId,
          title: document.title,
          path: document.path,
          createdAt: document.createdAt,
          updatedAt: document.updatedAt,
        });
      }

      return textResult(`Unknown tool: ${name}`, true);
    } catch (error) {
      if (error instanceof DocumentStoreError) {
        return textResult(`${error.code}: ${error.message}`, true);
      }
      return textResult(error instanceof Error ? error.message : String(error), true);
    }
  }
}

export async function runMcpServer(
  server: KboMcpServer,
  input: AsyncIterable<string>,
  write: (line: string) => void,
): Promise<void> {
  let buffer = '';

  const consume = async (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const response = await server.handleLine(trimmed);
    if (response) write(`${JSON.stringify(response)}\n`);
  };

  for await (const chunk of input) {
    buffer += chunk;
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      await consume(line);
      index = buffer.indexOf('\n');
    }
  }

  if (buffer.trim()) await consume(buffer);
}
