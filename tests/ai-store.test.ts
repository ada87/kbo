import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiModelCache } from '../src/ai/model-cache';
import { aiAttributionHeaders } from '../src/ai/provider';
import { AiProfileStore, AiProfileStoreError } from '../src/ai/profile-store';
import { AiSessionStore, summarizeSession } from '../src/ai/session-store';

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'kbo-ai-store-'));
  try {
    const profiles = new AiProfileStore({
      path: join(root, 'ai.json'),
      now: () => 1000,
    });

    assert.deepEqual(await profiles.list(), []);
    const created = await profiles.save({
      label: 'Fake',
      preset: 'custom',
      mode: 'openai',
      baseUrl: 'http://127.0.0.1:9/v1',
      model: 'fake-model',
      tools: false,
    });
    assert.match(created.id, /^p_/);
    assert.equal(created.tools, false);

    const listed = await profiles.list();
    assert.equal(listed.length, 1);
    assert.equal((await profiles.load()).defaultProfileId, created.id);

    const updated = await profiles.save({
      id: created.id,
      label: 'Fake 2',
      preset: 'custom',
      mode: 'openai',
      baseUrl: 'http://127.0.0.1:9/v1/',
      model: 'fake-model-2',
    });
    assert.equal(updated.label, 'Fake 2');
    assert.equal(updated.baseUrl, 'http://127.0.0.1:9/v1');
    assert.equal(updated.createdAt, 1000);
    assert.equal((await profiles.list()).length, 1);

    await assert.rejects(
      () =>
        profiles.save({
          label: 'Bad',
          mode: 'openai',
          baseUrl: 'file:///tmp/x',
          model: 'm',
        }),
      (error: unknown) => {
        assert.ok(error instanceof AiProfileStoreError);
        assert.equal(error.code, 'INVALID_INPUT');
        return true;
      },
    );

    const sessions = new AiSessionStore({
      dir: join(root, 'sessions'),
      now: () => 2000,
    });
    assert.deepEqual(await sessions.list(), []);
    const session = sessions.create({ profileId: created.id, scope: { type: 'all' } });
    assert.match(session.id, /^s_/);
    session.messages.push({
      id: 'm1',
      role: 'user',
      createdAt: 2000,
      parts: [{ type: 'text', text: 'Hello world' }],
    });
    session.updatedAt = 2001;
    await sessions.save(session);

    const summaries = await sessions.list();
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0]?.title, 'New chat');
    assert.equal(summaries[0]?.messageCount, 1);

    const loaded = await sessions.get(session.id);
    assert.equal(summarizeSession(loaded).id, session.id);
    assert.equal(loaded.messages[0]?.role, 'user');

    await sessions.remove(session.id);
    assert.deepEqual(await sessions.list(), []);

    const cache = new AiModelCache({ path: join(root, 'models.json'), now: () => 3000 });
    assert.equal(await cache.get('p1'), undefined);
    await cache.set('p1', ['a', 'b']);
    assert.deepEqual((await cache.get('p1'))?.ids, ['a', 'b']);

    const opencodeHeaders = aiAttributionHeaders(
      'https://opencode.ai/zen/go/v1',
      'session-1',
    );
    assert.equal(opencodeHeaders['x-opencode-session'], 'ses_session-1');
    assert.equal(opencodeHeaders['User-Agent'], 'kbo/0.1.0');
    assert.equal(
      aiAttributionHeaders('https://opencode.ai/zen/go/v1')['x-opencode-session']?.startsWith(
        'ses_',
      ),
      true,
    );
    const openrouterHeaders = aiAttributionHeaders('https://openrouter.ai/api/v1');
    assert.equal(openrouterHeaders['X-OpenRouter-Title'], 'kbo/0.1.0');
    assert.deepEqual(aiAttributionHeaders('https://api.openai.com/v1'), {});

    console.log('ai store: ok');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
