import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

/**
 * Inspect a candidate Vault directory before registering it.
 *
 * Read-only: never creates, clones or repairs anything.
 */
export type DirectoryInfo = {
  path: string;
  name: string;
  exists: boolean;
  isDirectory: boolean;
  isGitRepo: boolean;
  gitRemote?: string;
  gitBranch?: string;
  fileCount: number;
  markdownCount: number;
  empty: boolean;
};

const MAX_FILES = 2000;
const SKIP = new Set(['.git', '.kbo', 'node_modules', 'dist', 'build', 'target', '.venv']);

type GitConfig = {
  remote?: string;
  branch?: string;
};

export function parseGitConfig(text: string): GitConfig {
  let remote: string | undefined;
  let branch: string | undefined;
  let section = '';

  const unquote = (value: string): string => value.replace(/\\(["\\])/g, '$1');

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = header[1] ?? '';
      continue;
    }
    const url = /^url\s*=\s*(.+)$/.exec(line);
    if (url && /^remote "origin"$/.test(section)) {
      remote = unquote(url[1]!.trim());
      continue;
    }
    const merge = /^merge\s*=\s*refs\/heads\/(.+)$/.exec(line);
    if (merge) {
      branch = unquote(merge[1]!.trim());
    }
  }

  return { ...(remote ? { remote } : {}), ...(branch ? { branch } : {}) };
}

async function readGitConfig(root: string): Promise<GitConfig> {
  try {
    return parseGitConfig(await readFile(join(root, '.git', 'config'), 'utf8'));
  } catch {
    return {};
  }
}

export async function detectDirectory(path: string): Promise<DirectoryInfo> {
  const name = basename(path.replace(/[\\/]+$/, '')) || path;
  const base: DirectoryInfo = {
    path,
    name,
    exists: false,
    isDirectory: false,
    isGitRepo: false,
    fileCount: 0,
    markdownCount: 0,
    empty: false,
  };

  let info;
  try {
    info = await stat(path);
  } catch {
    return base;
  }
  if (!info.isDirectory()) return { ...base, exists: true };

  let entries: string[] = [];
  try {
    entries = await readdir(path);
  } catch {
    return { ...base, exists: true, isDirectory: true };
  }

  const isGitRepo = entries.includes('.git');
  const git = isGitRepo ? await readGitConfig(path) : {};
  const counts = { files: 0, markdown: 0 };
  const queue: Array<{ dir: string; depth: number }> = [{ dir: path, depth: 0 }];

  while (queue.length > 0 && counts.files < MAX_FILES) {
    const current = queue.shift()!;
    let children;
    try {
      children = await readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (counts.files >= MAX_FILES) break;
      if (child.name.startsWith('.') || SKIP.has(child.name.toLowerCase())) continue;
      if (child.isDirectory()) {
        if (current.depth < 8) queue.push({ dir: join(current.dir, child.name), depth: current.depth + 1 });
        continue;
      }
      if (!child.isFile()) continue;
      counts.files += 1;
      if (/\.(md|markdown)$/i.test(child.name)) counts.markdown += 1;
    }
  }

  return {
    ...base,
    exists: true,
    isDirectory: true,
    isGitRepo,
    ...(git.remote ? { gitRemote: git.remote } : {}),
    ...(git.branch ? { gitBranch: git.branch } : {}),
    fileCount: counts.files,
    markdownCount: counts.markdown,
    empty: entries.every((entry) => entry === '.git'),
  };
}
