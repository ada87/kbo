import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KboMcpServer, runMcpServer } from '../src/mcp/kbo-server';
import { BaseDocumentStore } from '../src/vault/base-document-store';

type JsonResponse = {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

function writeBase(root: string, vaultPath: string): void {
  const base = {
    baseVersion: 1,
    schemaVersion: 1,
    createdAt: 1_760_000_000_000,
    devices: [{ id: 'pc-test', name: 'Test PC', platform: 'windows' }],
    vaults: [
      {
        id: 'demo',
        name: 'Demo',
        description: 'Demo vault',
        enabled: true,
        schemaVersion: 1,
        replicas: [
          {
            deviceId: 'pc-test',
            path: vaultPath,
            role: 'primary',
            enabled: true,
            status: 'ready',
          },
        ],
        createdAt: 1_760_000_000_000,
      },
    ],
    templates: [],
  };
  writeFileSync(join(root, 'base.json'), `${JSON.stringify(base, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'KBO-mcp-test-'));
  const vault = join(root, 'vault');

  try {
    mkdirSync(join(vault, 'notes'), { recursive: true });
    writeFileSync(join(vault, 'notes', 'alpha.md'), '# Alpha\n\nMCP needle\n');
    writeBase(root, vault);

    const store = new BaseDocumentStore({ baseRoot: root, deviceId: 'pc-test' });
    const readOnly = new KboMcpServer({ store, allowWrite: false });

    const initialize = (await readOnly.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    })) as JsonResponse;
    assert.equal(initialize.result?.protocolVersion, '2025-03-26');
    assert.equal((initialize.result?.serverInfo as { name: string }).name, 'kbo');

    const tools = (await readOnly.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    })) as JsonResponse;
    const toolNames = (tools.result?.tools as Array<{ name: string }>).map((tool) => tool.name);
    assert.deepEqual(toolNames.sort(), [
      'listRecent',
      'listVaults',
      'readDocument',
      'searchDocuments',
    ]);

    const vaults = (await readOnly.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'listVaults', arguments: {} },
    })) as JsonResponse;
    const vaultsPayload = vaults.result?.structuredContent as {
      base: { deviceId: string; path: string };
      vaults: Array<{ id: string; description: string }>;
    };
    assert.equal(vaultsPayload.base.deviceId, 'pc-test');
    assert.ok(vaultsPayload.base.path.endsWith('base.json'));
    assert.equal(vaultsPayload.vaults[0]?.id, 'demo');
    assert.equal(vaultsPayload.vaults[0]?.description, 'Demo vault');

    const search = (await readOnly.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'searchDocuments', arguments: { query: 'needle' } },
    })) as JsonResponse;
    assert.equal(search.error, undefined);
    const searchPayload = search.result?.structuredContent as {
      count: number;
      results: string[];
    };
    assert.equal(searchPayload.count, 1);
    assert.match(searchPayload.results[0] ?? '', /demo:notes\/alpha\.md/);

    const read = (await readOnly.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'readDocument', arguments: { id: 'notes/alpha.md' } },
    })) as JsonResponse;
    const readPayload = read.result?.structuredContent as {
      title: string;
      vaultId: string;
      id: string;
    };
    assert.equal(readPayload.title, 'Alpha');
    assert.equal(readPayload.vaultId, 'demo');
    assert.equal(readPayload.id, 'demo:notes/alpha.md');

    const denied = (await readOnly.handleMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'createDocument', arguments: { title: 'No', content: 'No' } },
    })) as JsonResponse;
    assert.equal(denied.result?.isError, true);

    const writable = new KboMcpServer({ store, allowWrite: true });
    const writableTools = (await writable.handleMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/list',
    })) as JsonResponse;
    const writableNames = (writableTools.result?.tools as Array<{ name: string }>).map(
      (tool) => tool.name,
    );
    assert.ok(writableNames.includes('createDocument'));

    const created = (await writable.handleMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'createDocument',
        arguments: { vaultId: 'demo', title: 'MCP Doc', content: 'body' },
      },
    })) as JsonResponse;
    const createdPayload = created.result?.structuredContent as { id: string };
    assert.match(createdPayload.id, /^demo:documents\/mcp-doc-\d+\.md$/);

    const input = (async function* (): AsyncGenerator<string> {
      yield `${JSON.stringify({
        jsonrpc: '2.0',
        id: 9,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      })}\n`;
      yield `${JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      })}\n`;
      yield `${JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/list',
      })}\n`;
    })();

    const lines: string[] = [];
    await runMcpServer(readOnly, input, (line) => lines.push(line));
    assert.equal(lines.length, 2);
    const responses = lines.map((line) => JSON.parse(line) as JsonResponse);
    assert.deepEqual(responses.map((response) => response.id), [9, 10]);

    const unknown = (await readOnly.handleMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'base/delete',
    })) as JsonResponse;
    assert.equal(unknown.error?.code, -32601);

    const notification = await readOnly.handleMessage({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    assert.equal(notification, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('kbo mcp: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
