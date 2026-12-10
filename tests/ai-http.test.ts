import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBaseHttpServer } from '../src/base/http/server';
import type { AiEvent } from '../src/ai/types';

type ChatRequest = {
  messages?: Array<{ role?: string }>;
};

async function startFakeProvider(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (part) => {
      body += part;
    });
    req.on('end', () => {
      const parsed = body ? (JSON.parse(body) as ChatRequest) : {};
      const hasToolResult = parsed.messages?.[parsed.messages.length - 1]?.role === 'tool';
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      if (hasToolResult) {
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-fake',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'fake-model',
            choices: [{ index: 0, delta: { content: 'Done.' }, finish_reason: null }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-fake',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'fake-model',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\n`,
        );
      } else {
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-fake',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'fake-model',
            choices: [
              {
                index: 0,
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_1',
                      type: 'function',
                      function: {
                        name: 'listVaults',
                        arguments: '{}',
                      },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-fake',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'fake-model',
            choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          })}\n\n`,
        );
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('Missing provider address');
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: async () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-ai-http-'));
  const provider = await startFakeProvider();
  const previous = {
    ai: process.env.KBO_AI_FILE,
    sessions: process.env.KBO_AI_SESSIONS_DIR,
    models: process.env.KBO_AI_MODELS_FILE,
  };
  process.env.KBO_AI_FILE = join(root, 'ai.json');
  process.env.KBO_AI_SESSIONS_DIR = join(root, 'sessions');
  process.env.KBO_AI_MODELS_FILE = join(root, 'models.json');

  const server = await createBaseHttpServer({ root, port: 0, now: () => 1000 });
  const base = `http://127.0.0.1:${server.port}`;
  const post = async (action: string, payload?: unknown): Promise<unknown> =>
    (
      await fetch(`${base}/api/base`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload }),
      })
    ).json();

  try {
    const vaultDir = join(root, 'vault');
    mkdirSync(vaultDir, { recursive: true });
    await post('addVault', {
      id: 'notes',
      name: 'Notes',
      path: vaultDir,
      deviceId: 'pc-local',
    });

    const saved = (await post('aiSaveProfile', {
      label: 'Fake',
      preset: 'custom',
      mode: 'openai',
      baseUrl: provider.baseUrl,
      model: 'fake-model',
      tools: true,
      apiKey: 'sk-test',
    })) as { keyState: string };
    assert.equal(saved.keyState, 'ready');

    const status = (await post('aiStatus')) as {
      profileCount: number;
      keyStore: string;
      keyStoreAvailable: boolean;
    };
    assert.equal(status.profileCount, 1);
    assert.equal(status.keyStore, 'session');
    assert.equal(status.keyStoreAvailable, true);

    const response = await fetch(`${base}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'List vaults' }),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
    const text = await response.text();
    const events = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => JSON.parse(line.slice(5).trim()) as AiEvent);
    assert.ok(events.some((event) => event.type === 'tool-start'));
    assert.ok(events.some((event) => event.type === 'tool-result'));
    const done = events.find((event) => event.type === 'done');
    assert.ok(done && done.type === 'done');
    assert.equal(done.session.messages.length, 2);

    const sessions = (await post('aiSessions')) as Array<{ id: string }>;
    assert.equal(sessions.length, 1);
    const session = await post('aiSession', { id: sessions[0]!.id });
    assert.ok(session);

    console.log('ai http: ok');
  } finally {
    await server.close();
    await provider.close();
    rmSync(root, { recursive: true, force: true });
    process.env.KBO_AI_FILE = previous.ai;
    process.env.KBO_AI_SESSIONS_DIR = previous.sessions;
    process.env.KBO_AI_MODELS_FILE = previous.models;
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
