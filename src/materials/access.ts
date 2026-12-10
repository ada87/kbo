import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative as relativeTo, resolve, sep } from 'node:path';
import type {
  MaterialEntry,
  MaterialSearchHit,
  MaterialSearchResult,
} from './types';

/**
 * Read-only access to registered ordinary-material roots.
 *
 * Safety rules:
 * - only paths inside a registered root, resolved through realpath
 * - hidden files and directories are skipped (.git, .kbo, .env, ...)
 * - binary and oversized files are rejected, never partially parsed
 */

export type MaterialAccessCode =
  | 'UNAVAILABLE'
  | 'OUTSIDE_ROOT'
  | 'NOT_FOUND'
  | 'BINARY'
  | 'TOO_LARGE';

export class MaterialAccessError extends Error {
  readonly code: MaterialAccessCode;

  constructor(code: MaterialAccessCode, message: string) {
    super(message);
    this.name = 'MaterialAccessError';
    this.code = code;
  }
}

const MAX_FILES = 2000;
const MAX_DEPTH = 8;
const MAX_READ_CHARS = 40_000;
const MAX_READ_BYTES = 1_000_000;
const MAX_SEARCH_BYTES = 256_000;
const EXCERPT_LENGTH = 200;

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-cli',
  'dist-electron',
  'out',
  'target',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  '.venv',
  'venv',
  '__pycache__',
  'vendor',
]);

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.rst',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.jsonc',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.conf',
  '.css',
  '.scss',
  '.html',
  '.xml',
  '.svg',
  '.sql',
  '.sh',
  '.ps1',
  '.bat',
  '.py',
  '.rb',
  '.php',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.swift',
  '.cs',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.vue',
  '.svelte',
]);

type WalkedFile = {
  absolute: string;
  relative: string;
};

type WalkResult = {
  files: WalkedFile[];
  truncated: boolean;
};

function toRelative(value: string): string {
  return value.split(sep).join('/');
}

function isHidden(name: string): boolean {
  return name.startsWith('.');
}

function matchesExclude(relative: string, excludes: string[]): boolean {
  const segments = relative.split('/');
  return excludes.some((pattern) => {
    const trimmed = pattern.replace(/^\/+|\/+$/g, '');
    if (!trimmed) return false;
    if (trimmed.startsWith('.')) return relative.endsWith(trimmed);
    return relative === trimmed || segments.includes(trimmed);
  });
}

function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8000));
  return sample.includes(0);
}

function isTextFile(file: string): boolean {
  return TEXT_EXTENSIONS.has(extname(file).toLowerCase());
}

async function resolveRoot(path: string): Promise<string> {
  try {
    const root = await realpath(path);
    const info = await stat(root);
    if (!info.isDirectory()) {
      throw new MaterialAccessError('UNAVAILABLE', `Material path is not a directory: ${path}`);
    }
    return root;
  } catch (error) {
    if (error instanceof MaterialAccessError) throw error;
    throw new MaterialAccessError('UNAVAILABLE', `Material path is unavailable: ${path}`);
  }
}

async function walk(root: string, excludes: string[]): Promise<WalkResult> {
  const files: WalkedFile[] = [];
  const queue: Array<{ directory: string; depth: number }> = [{ directory: root, depth: 0 }];
  let truncated = false;

  while (queue.length > 0) {
    const current = queue.shift()!;
    let entries;
    try {
      entries = await readdir(current.directory, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const item of entries) {
      if (files.length >= MAX_FILES) {
        truncated = true;
        break;
      }
      if (isHidden(item.name)) continue;

      const absolute = join(current.directory, item.name);
      const relative = toRelative(relativeTo(root, absolute));

      if (item.isDirectory()) {
        if (SKIP_DIRS.has(item.name.toLowerCase())) continue;
        if (matchesExclude(relative, excludes)) continue;
        if (current.depth + 1 > MAX_DEPTH) continue;
        queue.push({ directory: absolute, depth: current.depth + 1 });
        continue;
      }
      if (!item.isFile()) continue;
      if (matchesExclude(relative, excludes)) continue;
      files.push({ absolute, relative });
    }
    if (truncated) break;
  }

  return { files, truncated };
}

async function resolveInside(root: string, relative: string): Promise<string> {
  const value = relative.trim();
  if (!value) throw new MaterialAccessError('NOT_FOUND', 'Material path is empty');
  if (isAbsolute(value)) {
    throw new MaterialAccessError('OUTSIDE_ROOT', 'Material path must be relative to its root');
  }
  const segments = value.split(/[\\/]/);
  if (segments.includes('..')) {
    throw new MaterialAccessError('OUTSIDE_ROOT', 'Material path must not contain ".."');
  }
  if (segments.some((segment) => isHidden(segment) || SKIP_DIRS.has(segment.toLowerCase()))) {
    throw new MaterialAccessError('NOT_FOUND', `Material path is not readable: ${value}`);
  }

  let target: string;
  try {
    target = await realpath(resolve(root, value));
  } catch {
    throw new MaterialAccessError('NOT_FOUND', `Material file not found: ${value}`);
  }
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new MaterialAccessError('OUTSIDE_ROOT', 'Material path resolves outside its root');
  }
  return target;
}

export async function countFiles(entry: MaterialEntry): Promise<{
  available: boolean;
  fileCount: number;
  truncated: boolean;
}> {
  if (!entry.path) return { available: false, fileCount: 0, truncated: false };
  try {
    const root = await resolveRoot(entry.path);
    const walked = await walk(root, entry.exclude);
    return { available: true, fileCount: walked.files.length, truncated: walked.truncated };
  } catch {
    return { available: false, fileCount: 0, truncated: false };
  }
}

export async function search(
  entry: MaterialEntry,
  query: string,
  limit: number,
): Promise<MaterialSearchResult> {
  if (!entry.path) return { hits: [], truncated: false };
  const root = await resolveRoot(entry.path);
  const walked = await walk(root, entry.exclude);
  const needle = query.toLowerCase();
  const hits: MaterialSearchHit[] = [];

  for (const file of walked.files) {
    if (hits.length >= limit) break;
    const name = file.relative.toLowerCase();
    if (name.includes(needle)) {
      hits.push({
        entryId: entry.id,
        entryName: entry.name,
        path: file.relative,
        line: 0,
        excerpt: 'filename match',
      });
      continue;
    }
    if (!isTextFile(file.absolute)) continue;

    let buffer: Buffer;
    try {
      const info = await stat(file.absolute);
      if (info.size > MAX_SEARCH_BYTES) continue;
      buffer = await readFile(file.absolute);
    } catch {
      continue;
    }
    if (looksBinary(buffer)) continue;

    const lines = buffer.toString('utf8').split(/\r?\n/);
    const index = lines.findIndex((line) => line.toLowerCase().includes(needle));
    if (index < 0) continue;
    hits.push({
      entryId: entry.id,
      entryName: entry.name,
      path: file.relative,
      line: index + 1,
      excerpt: lines[index]!.trim().slice(0, EXCERPT_LENGTH),
    });
  }

  return {
    hits,
    truncated: walked.truncated || hits.length >= limit,
  };
}

export async function read(
  entry: MaterialEntry,
  relative: string,
): Promise<{ path: string; content: string; truncated: boolean }> {
  if (!entry.path) throw new MaterialAccessError('UNAVAILABLE', 'Material has no filesystem path');
  const root = await resolveRoot(entry.path);
  const relativePath = toRelative(relative);
  if (matchesExclude(relativePath, entry.exclude)) {
    throw new MaterialAccessError('NOT_FOUND', `Material path is excluded: ${relative}`);
  }
  const target = await resolveInside(root, relativePath);

  const info = await stat(target);
  if (!info.isFile()) throw new MaterialAccessError('NOT_FOUND', `Material path is not a file: ${relative}`);
  if (info.size > MAX_READ_BYTES) {
    throw new MaterialAccessError('TOO_LARGE', `Material file is too large: ${relative}`);
  }

  const buffer = await readFile(target);
  if (looksBinary(buffer)) {
    throw new MaterialAccessError('BINARY', `Material file is not text: ${relative}`);
  }

  const text = buffer.toString('utf8');
  if (text.length <= MAX_READ_CHARS) {
    return { path: relativePath, content: text, truncated: false };
  }
  return {
    path: relativePath,
    content: `${text.slice(0, MAX_READ_CHARS)}\n\n[truncated by KBO at ${MAX_READ_CHARS} characters]`,
    truncated: true,
  };
}
