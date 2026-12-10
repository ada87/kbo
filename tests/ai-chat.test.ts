import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AddonsStore } from '../src/addons/store';
import { Assistant } from '../src/ai/assistant';
import { MemoryAiKeyStore } from '../src/ai/key-store';
import { AiModelCache } from '../src/ai/model-cache';
import { AiProfileStore } from '../src/ai/profile-store';
import { AiSessionStore } from '../src/ai/session-store';
import { MaterialsService } from '../src/materials/service';
import { MaterialsStore } from '../src/materials/store';
import type { AiEvent, AiSession } from '../src/ai/types';
import { BaseDocumentStore } from '../src/vault/base-document-store';
import { FileBaseStore } from '../src/base/store/file/store';
import { BaseService } from '../src/base/service';
import { FsDocumentStore } from '../src/vault/document-store';

type ChatRequest = {
  model?: string;
  messages?: Array<{ role?: string; content?: unknown }>;
  tools?: unknown[];
};

type FakeProvider = {
  baseUrl: string;
  requests: ChatRequest[];
  close: () => Promise<void>;
};

function chunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function toolNames(tools: unknown[] | undefined): string[] {
  return (tools ?? [])
    .map((item) => {
      const value = item as { function?: { name?: string }; name?: string };
      return value.function?.name ?? value.name ?? '';
    })
    .filter(Boolean);
}

function textChunk(text: string): string {
  return chunk({
    id: 'chatcmpl-fake',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-model',
    choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
  });
}

function toolCallChunk(): string {
  return chunk({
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
                name: 'searchDocuments',
                arguments: JSON.stringify({ query: 'KBO', limit: 3 }),
              },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  });
}

function finishChunk(reason: string): string {
  return chunk({
    id: 'chatcmpl-fake',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-model',
    choices: [{ index: 0, delta: {}, finish_reason: reason }],
  });
}

async function startFakeProvider(): Promise<FakeProvider> {
  const requests: ChatRequest[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (part) => {
      body += part;
    });
    req.on('end', () => {
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [{ id: 'fake-model' }, { id: 'other-model' }],
          }),
        );
        return;
      }

      const parsed = body ? (JSON.parse(body) as ChatRequest & { stream?: boolean }) : {};
      requests.push(parsed);
      const last = parsed.messages?.[parsed.messages.length - 1];
      const hasToolResult = last?.role === 'tool';

      if (parsed.stream !== true) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-fake',
            object: 'chat.completion',
            created: 0,
            model: 'fake-model',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'OK' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });

      if (hasToolResult) {
        res.write(textChunk('Found '));
        res.write(textChunk('KBO.'));
        res.write(finishChunk('stop'));
      } else {
        res.write(toolCallChunk());
        res.write(finishChunk('tool_calls'));
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  await new Promise<void>((resolveListen) => {
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('Missing server address');

  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: async () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-ai-chat-'));
  const provider = await startFakeProvider();

  try {
    const baseRoot = join(root, 'base');
    const vaultDir = join(root, 'vault');
    mkdirSync(vaultDir, { recursive: true });

    const store = new FileBaseStore({ root: baseRoot });
    const service = new BaseService({ store, now: () => 1000 });
    await service.ensureInitialized();
    await service.addVault({
      id: 'notes',
      name: 'Notes',
      description: 'Test vault',
      path: vaultDir,
      deviceId: 'pc-local',
    });

    const fsDocs = new FsDocumentStore({ root: vaultDir });
    await fsDocs.create({
      title: 'Hello KBO',
      content: 'KBO test document about local knowledge.',
    });

    const keyStore = new MemoryAiKeyStore();

    const materialRoot = join(root, 'material-root');
    mkdirSync(materialRoot, { recursive: true });
    writeFileSync(join(materialRoot, 'note.md'), '# Material\n');
    const materials = new MaterialsService({
      store: new MaterialsStore({ path: join(root, 'materials.json') }),
    });
    await materials.add({ name: '源码', kind: 'code', path: materialRoot });

    const addons = new AddonsStore({ path: join(root, 'addons.json') });

    const assistant = new Assistant({
      docs: new BaseDocumentStore({ baseRoot, deviceId: 'pc-local' }),
      keyStore,
      materials,
      addons,
      profileStore: new AiProfileStore({ path: join(root, 'ai.json') }),
      sessionStore: new AiSessionStore({ dir: join(root, 'sessions') }),
      modelCache: new AiModelCache({ path: join(root, 'models.json') }),
      now: () => 5000,
    });

    const profile = await assistant.saveProfile({
      label: 'Fake',
      preset: 'custom',
      mode: 'openai',
      baseUrl: provider.baseUrl,
      model: 'fake-model',
      tools: true,
      apiKey: 'sk-test',
    });
    assert.equal(profile.keyState, 'ready');

    const models = await assistant.listModels(profile.id);
    assert.deepEqual(models.ids, ['fake-model', 'other-model']);
    assert.equal(models.cached, false);
    const cachedModels = await assistant.listModels(profile.id);
    assert.equal(cachedModels.cached, true);

    const tested = await assistant.testProfile(profile.id);
    assert.equal(tested.ok, true);
    assert.equal(tested.message, 'OK');

    const draftInput = {
      mode: 'openai' as const,
      baseUrl: provider.baseUrl,
      model: 'fake-model',
      apiKey: 'sk-test',
      tools: true,
    };
    const draftModels = await assistant.listModelsDraft(draftInput);
    assert.deepEqual(draftModels.ids, ['fake-model', 'other-model']);
    const draftTest = await assistant.testDraft(draftInput);
    assert.equal(draftTest.ok, true);

    const chatRequestsBefore = provider.requests.length;
    const events: AiEvent[] = [];
    await assistant.streamChat({ text: 'Find KBO' }, (event) => events.push(event));

    assert.ok(events.some((event) => event.type === 'start'));
    assert.ok(events.some((event) => event.type === 'tool-start'));
    assert.ok(events.some((event) => event.type === 'tool-result'));
    const done = events.find((event) => event.type === 'done') as
      | Extract<AiEvent, { type: 'done' }>
      | undefined;
    assert.ok(done, 'expected a done event');
    assert.equal(done.session.messages.length, 2);
    assert.ok(done.session.messages[1]?.parts.some((part) => part.type === 'text'));

    const text = done.session.messages[1]?.parts
      .filter((part) => part.type === 'text')
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('');
    assert.equal(text, 'Found KBO.');

    assert.equal(provider.requests.length - chatRequestsBefore, 2);
    assert.equal(provider.requests[chatRequestsBefore]?.model, 'fake-model');
    assert.ok(provider.requests[chatRequestsBefore]?.tools?.length);

    const firstTools = toolNames(provider.requests[chatRequestsBefore]?.tools);
    assert.ok(firstTools.includes('searchDocuments'));
    assert.equal(firstTools.includes('listMaterials'), false, 'materials are off by default');

    await addons.set({ materials: true });
    const beforeMaterials = provider.requests.length;
    await assistant.streamChat({ text: 'List materials' }, () => undefined);
    const materialTools = toolNames(provider.requests[beforeMaterials]?.tools);
    assert.ok(materialTools.includes('listMaterials'));
    assert.ok(materialTools.includes('searchMaterials'));
    assert.ok(materialTools.includes('readMaterial'));
    assert.ok(
      (provider.requests[chatRequestsBefore + 1]?.messages ?? []).some(
        (message) => message.role === 'tool',
      ),
    );

    const sessions = await assistant.listSessions();
    assert.equal(sessions.length, 2);
    const stored = await assistant.getSession(done.session.id);
    assert.equal(stored.messages.length, 2);
    assert.ok(stored.usage.inputTokens >= 0);

    await assistant.deleteSession(stored.id);
    const other = sessions.find((session) => session.id !== stored.id);
    assert.ok(other);
    await assistant.deleteSession(other.id);
    assert.equal((await assistant.listSessions()).length, 0);

    console.log('ai chat: ok');
  } finally {
    await provider.close();
    rmSync(root, { recursive: true, force: true });
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
