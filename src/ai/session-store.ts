import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AiChatMessage, AiScope, AiSession, AiSessionSummary, AiUsage } from './types';

export type AiSessionStoreOptions = {
  dir?: string;
  now?: () => number;
};

export function defaultSessionsDir(): string {
  const override = process.env.KBO_AI_SESSIONS_DIR?.trim();
  return override || join(homedir(), '.kbo', 'ai', 'sessions');
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_MESSAGES = 200;

function emptyUsage(): AiUsage {
  return { inputTokens: 0, outputTokens: 0 };
}

function isScope(value: unknown): value is AiScope {
  if (!value || typeof value !== 'object') return false;
  const scope = value as { type?: unknown; vaultId?: unknown; path?: unknown };
  if (scope.type === 'all') return true;
  if (scope.type === 'vault') return typeof scope.vaultId === 'string';
  if (scope.type === 'doc') {
    return typeof scope.vaultId === 'string' && typeof scope.path === 'string';
  }
  return false;
}

function titleFromMessages(messages: AiChatMessage[]): string {
  const first = messages.find((message) => message.role === 'user');
  const text = first?.parts.find((part) => part.type === 'text');
  const value = text && 'text' in text ? text.text : '';
  const title = value.replace(/\s+/g, ' ').trim().slice(0, 48);
  return title || 'New chat';
}

function parseSession(text: string): AiSession {
  const raw = JSON.parse(text) as Partial<AiSession>;
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof raw.id !== 'string' ||
    !ID_PATTERN.test(raw.id) ||
    typeof raw.title !== 'string' ||
    typeof raw.profileId !== 'string' ||
    !Array.isArray(raw.messages) ||
    !isScope(raw.scope)
  ) {
    throw new Error('AI session file is invalid');
  }

  return {
    id: raw.id,
    title: raw.title || titleFromMessages(raw.messages),
    scope: raw.scope,
    profileId: raw.profileId,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    usage: {
      inputTokens: raw.usage?.inputTokens ?? 0,
      outputTokens: raw.usage?.outputTokens ?? 0,
    },
    messages: raw.messages,
  };
}

export function summarizeSession(session: AiSession): AiSessionSummary {
  return {
    id: session.id,
    title: session.title,
    scope: session.scope,
    profileId: session.profileId,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    messageCount: session.messages.length,
    usage: session.usage,
  };
}

export class AiSessionStore {
  readonly dir: string;
  private readonly now: () => number;

  constructor(options: AiSessionStoreOptions = {}) {
    this.dir = options.dir ?? defaultSessionsDir();
    this.now = options.now ?? (() => Date.now());
  }

  create(input: { profileId: string; scope?: AiScope; title?: string }): AiSession {
    const id = `s_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const timestamp = this.now();
    return {
      id,
      title: input.title?.trim() || 'New chat',
      scope: input.scope ?? { type: 'all' },
      profileId: input.profileId,
      createdAt: timestamp,
      updatedAt: timestamp,
      usage: emptyUsage(),
      messages: [],
    };
  }

  async list(limit = 100): Promise<AiSessionSummary[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }

    const sessions: AiSession[] = [];
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        sessions.push(parseSession(await readFile(join(this.dir, name), 'utf8')));
      } catch {
        // Ignore unreadable or partially written sessions; they are local cache-like data.
      }
    }

    return sessions
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, Math.max(0, limit))
      .map(summarizeSession);
  }

  async get(id: string): Promise<AiSession> {
    this.assertId(id);
    let text: string;
    try {
      text = await readFile(join(this.dir, `${id}.json`), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new Error(`AI session not found: ${id}`);
      }
      throw error;
    }
    return parseSession(text);
  }

  async save(session: AiSession): Promise<void> {
    this.assertId(session.id);
    const messages = session.messages.slice(-MAX_MESSAGES);
    const data: AiSession = { ...session, messages };
    await mkdir(this.dir, { recursive: true });
    const path = join(this.dir, `${session.id}.json`);
    const temporary = `${path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    await rename(temporary, path);
  }

  async remove(id: string): Promise<void> {
    this.assertId(id);
    await rm(join(this.dir, `${id}.json`), { force: true });
  }

  private assertId(id: string): void {
    if (!ID_PATTERN.test(id)) throw new Error(`Invalid AI session id: ${id}`);
  }
}
