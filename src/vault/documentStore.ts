import type { Stats } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

export type DocumentSummary = {
  id: string;
  title: string;
  path: string;
  size: number;
  updatedAt: number;
  tags: string[];
  excerpt: string;
};

export type DocumentContent = DocumentSummary & {
  createdAt: number;
  content: string;
};

export type CreateDocumentInput = {
  title: string;
  content: string;
  format?: 'markdown' | 'text';
  tags?: string[];
  path?: string;
  clientRequestId?: string;
};

export type DocumentStoreErrorCode =
  | 'NOT_FOUND'
  | 'AMBIGUOUS'
  | 'UNSAFE_PATH'
  | 'DOCUMENT_EXISTS'
  | 'INVALID_INPUT'
  | 'IO';

export class DocumentStoreError extends Error {
  readonly code: DocumentStoreErrorCode;

  constructor(code: DocumentStoreErrorCode, message: string) {
    super(message);
    this.name = 'DocumentStoreError';
    this.code = code;
  }
}

const DOC_EXTENSIONS = new Set(['.md', '.markdown', '.txt']);
const IGNORED_DIRS = new Set(['.kbo', '.git', 'node_modules']);

function toPosix(path: string): string {
  return path.replace(/\\/g, '/');
}

function parseInlineList(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  const inner =
    trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  return inner
    .split(',')
    .map((item) => item.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

function parseFrontmatter(text: string): {
  data: Record<string, string | string[]>;
  body: string;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { data: {}, body: text };

  const data: Record<string, string | string[]> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    const raw = line.slice(separator + 1).trim();
    if (!key) continue;
    data[key] =
      key === 'tags'
        ? parseInlineList(raw)
        : raw.replace(/^["']|["']$/g, '');
  }

  return { data, body: text.slice(match[0].length) };
}

function titleFromBody(body: string, fallback: string): string {
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
  return heading || fallback;
}

function excerptFromBody(body: string): string {
  return body.replace(/\s+/g, ' ').trim().slice(0, 180);
}

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'untitled'
  );
}

function isDocumentPath(path: string): boolean {
  const name = path.toLowerCase();
  const index = name.lastIndexOf('.');
  return index >= 0 && DOC_EXTENSIONS.has(name.slice(index));
}

export interface DocumentStore {
  listRecent(limit?: number): Promise<DocumentSummary[]>;
  search(query: string, limit?: number): Promise<DocumentSummary[]>;
  read(id: string): Promise<DocumentContent>;
  create(input: CreateDocumentInput): Promise<DocumentContent>;
}

export class FsDocumentStore implements DocumentStore {
  private readonly root: string;
  private readonly now: () => number;

  constructor(options: { root: string; now?: () => number }) {
    this.root = resolve(options.root);
    this.now = options.now ?? (() => Date.now());
  }

  async listRecent(limit = 20): Promise<DocumentSummary[]> {
    const documents = await this.loadAll();
    return documents
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, Math.max(0, limit))
      .map(({ content: _content, createdAt: _createdAt, ...summary }) => summary);
  }

  async search(query: string, limit = 20): Promise<DocumentSummary[]> {
    const needle = query.trim().toLowerCase();
    if (!needle) throw new DocumentStoreError('INVALID_INPUT', 'Search query is empty');

    const matches: Array<{ document: DocumentContent; score: number }> = [];
    for (const document of await this.loadAll()) {
      const titleHit = document.title.toLowerCase().includes(needle);
      const bodyHit = document.content.toLowerCase().includes(needle);
      if (!titleHit && !bodyHit) continue;

      const index = document.content.toLowerCase().indexOf(needle);
      const start = Math.max(0, index - 60);
      const excerpt =
        index >= 0
          ? document.content.slice(start, index + needle.length + 120).replace(/\s+/g, ' ').trim()
          : document.excerpt;

      matches.push({
        document: { ...document, excerpt },
        score: (titleHit ? 2 : 0) + (bodyHit ? 1 : 0),
      });
    }

    return matches
      .sort((left, right) => {
        if (left.score !== right.score) return right.score - left.score;
        return right.document.updatedAt - left.document.updatedAt;
      })
      .slice(0, Math.max(0, limit))
      .map(({ document }) => {
        const { content: _content, createdAt: _createdAt, ...summary } = document;
        return summary;
      });
  }

  async read(id: string): Promise<DocumentContent> {
    const absolute = this.resolveId(id);
    let info: Stats;
    try {
      info = await stat(absolute);
    } catch {
      throw new DocumentStoreError('NOT_FOUND', `Document not found: ${id}`);
    }
    if (!info.isFile()) {
      throw new DocumentStoreError('NOT_FOUND', `Document is not a file: ${id}`);
    }

    const text = await readFile(absolute, 'utf8');
    return this.toContent(id, absolute, text, info);
  }

  async create(input: CreateDocumentInput): Promise<DocumentContent> {
    if (!input.title.trim()) {
      throw new DocumentStoreError('INVALID_INPUT', 'Document title is empty');
    }

    if (input.clientRequestId) {
      const existing = await this.readIdempotent(input.clientRequestId);
      if (existing) return this.read(existing);
    }

    const relativePath = this.resolveCreatePath(input);
    const absolute = this.resolveId(relativePath);

    try {
      await stat(absolute);
      throw new DocumentStoreError('DOCUMENT_EXISTS', `Document already exists: ${relativePath}`);
    } catch (error) {
      if (error instanceof DocumentStoreError) throw error;
    }

    const createdAt = this.now();
    const tags = (input.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
    const frontmatter = [
      '---',
      `title: ${JSON.stringify(input.title)}`,
      `createdAt: ${createdAt}`,
      ...(tags.length > 0 ? [`tags: ${JSON.stringify(tags)}`] : []),
      '---',
      '',
    ].join('\n');
    const content = `${frontmatter}${input.content.replace(/^\uFEFF/, '')}`;

    try {
      await mkdir(dirname(absolute), { recursive: true });
      await writeFile(absolute, content, 'utf8');
    } catch (error) {
      throw new DocumentStoreError(
        'IO',
        `Failed to create document: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (input.clientRequestId) {
      await this.writeIdempotent(input.clientRequestId, relativePath);
    }

    const info = await stat(absolute);
    return this.toContent(relativePath, absolute, content, info);
  }

  private async loadAll(): Promise<DocumentContent[]> {
    const documents: DocumentContent[] = [];

    const walk = async (absolute: string, rel: string): Promise<void> => {
      const entries = await readdir(absolute, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const childAbsolute = join(absolute, entry.name);
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;

        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          await walk(childAbsolute, childRel);
          continue;
        }
        if (!entry.isFile() || !isDocumentPath(entry.name)) continue;

        const info = await stat(childAbsolute);
        const text = await readFile(childAbsolute, 'utf8');
        documents.push(this.toContent(childRel, childAbsolute, text, info));
      }
    };

    await walk(this.root, '');
    return documents;
  }

  private toContent(
    id: string,
    absolute: string,
    text: string,
    info: Stats,
  ): DocumentContent {
    const { data, body } = parseFrontmatter(text);
    const fallback = basename(absolute).replace(/\.[^.]+$/, '');
    const title =
      typeof data.title === 'string' && data.title
        ? data.title
        : titleFromBody(body, fallback);
    const tags = Array.isArray(data.tags) ? data.tags : [];
    const createdAt =
      typeof data.createdAt === 'string' && Number.isFinite(Number(data.createdAt))
        ? Number(data.createdAt)
        : Number(info.birthtimeMs) || Number(info.mtimeMs);

    return {
      id: toPosix(id),
      title,
      path: toPosix(relative(this.root, absolute)),
      size: Number(info.size),
      updatedAt: Number(info.mtimeMs),
      createdAt,
      tags,
      excerpt: excerptFromBody(body),
      content: body,
    };
  }

  private resolveCreatePath(input: CreateDocumentInput): string {
    const requested = input.path?.trim();
    const candidate = requested
      ? requested
      : `documents/${slugify(input.title)}-${this.now()}.md`;
    const normalized = toPosix(candidate);
    const withExtension = isDocumentPath(normalized) ? normalized : `${normalized}.md`;
    this.resolveId(withExtension);
    return withExtension;
  }

  private resolveId(id: string): string {
    const normalized = toPosix(id).replace(/^\/+/, '');
    const segments = normalized.split('/');
    if (
      !normalized ||
      /^[A-Za-z]:/.test(normalized) ||
      segments.some((segment) => segment === '..' || segment === '') ||
      segments[0] === '.kbo' ||
      segments[0] === '.git'
    ) {
      throw new DocumentStoreError('UNSAFE_PATH', `Unsafe document path: ${id}`);
    }

    const absolute = resolve(this.root, normalized);
    const rel = relative(this.root, absolute);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new DocumentStoreError('UNSAFE_PATH', `Document escapes vault: ${id}`);
    }
    return absolute;
  }

  private async readIdempotent(requestId: string): Promise<string | undefined> {
    try {
      const raw = JSON.parse(
        await readFile(join(this.root, '.kbo', 'idempotency.json'), 'utf8'),
      ) as Record<string, string>;
      return raw[requestId];
    } catch {
      return undefined;
    }
  }

  private async writeIdempotent(requestId: string, id: string): Promise<void> {
    const path = join(this.root, '.kbo', 'idempotency.json');
    let data: Record<string, string> = {};
    try {
      data = JSON.parse(await readFile(path, 'utf8')) as Record<string, string>;
    } catch {
      data = {};
    }
    data[requestId] = id;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  }
}
