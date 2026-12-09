import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import type { GitCommandRunner } from '../sync/git/types';
import { SystemGitRunner } from '../sync/git/system-runner';
import {
  SystemTarRunner,
  validateArchiveEntries,
  type ArchiveCommandRunner,
} from '../vault/snapshot-archive';
import {
  getBuiltinTemplate,
  type BuiltinTemplate,
} from './template-builtins';
import {
  parseTemplateManifest,
  type TemplateManifest,
  type TemplateSource,
} from './template';

export type TemplateInstallResult = {
  manifest: TemplateManifest;
  source: string;
  checksum: string;
  packageDir: string;
  cacheDir: string;
  installedAt: number;
};

export type TemplateInstallErrorCode =
  | 'SOURCE_NOT_FOUND'
  | 'MANIFEST_INVALID'
  | 'UNSAFE_FILE'
  | 'SCRIPT_NOT_ALLOWED'
  | 'FILE_TOO_LARGE'
  | 'MISSING_FILE'
  | 'VERSION_CONFLICT'
  | 'CHECKSUM_MISMATCH'
  | 'GIT_FAILED'
  | 'ARCHIVE_FAILED'
  | 'IO';

export class TemplateInstallError extends Error {
  readonly code: TemplateInstallErrorCode;

  constructor(code: TemplateInstallErrorCode, message: string) {
    super(message);
    this.name = 'TemplateInstallError';
    this.code = code;
  }
}

export type TemplateInstallerOptions = {
  cacheRoot: string;
  workRoot?: string;
  git?: GitCommandRunner;
  tar?: ArchiveCommandRunner;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  now?: () => number;
};

const SCRIPT_EXTENSIONS = new Set([
  '.sh',
  '.bash',
  '.zsh',
  '.fish',
  '.ps1',
  '.bat',
  '.cmd',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.js',
  '.mjs',
  '.cjs',
  '.py',
  '.rb',
  '.pl',
  '.php',
]);

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.gitignore',
]);

function toPosix(path: string): string {
  return path.replace(/\\/g, '/');
}

function isGitPath(path: string): boolean {
  const normalized = toPosix(path);
  return normalized === '.git' || normalized.startsWith('.git/') || normalized.endsWith('/.git');
}

function extensionOf(path: string): string {
  const name = path.toLowerCase();
  const index = name.lastIndexOf('.');
  return index < 0 ? '' : name.slice(index);
}

async function pathStat(path: string): Promise<Awaited<ReturnType<typeof stat>> | undefined> {
  try {
    return await stat(path);
  } catch {
    return undefined;
  }
}

async function sha256File(path: string): Promise<string> {
  const content = await readFile(path);
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

export async function computeTemplateChecksum(packageDir: string): Promise<string> {
  const hash = createHash('sha256');
  const files: Array<{ relative: string; absolute: string }> = [];

  const walk = async (absolute: string, rel: string): Promise<void> => {
    const children = await readdir(absolute, { withFileTypes: true });
    children.sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      const childAbsolute = join(absolute, child.name);
      const childRel = rel ? `${rel}/${child.name}` : child.name;
      if (isGitPath(childRel)) continue;
      if (child.isSymbolicLink()) continue;
      if (child.isDirectory()) {
        await walk(childAbsolute, childRel);
        continue;
      }
      if (child.isFile()) files.push({ relative: childRel, absolute: childAbsolute });
    }
  };

  await walk(packageDir, '');
  files.sort((left, right) => left.relative.localeCompare(right.relative));

  for (const file of files) {
    const content = await readFile(file.absolute);
    const fileHash = createHash('sha256').update(content).digest('hex');
    hash.update(`${file.relative}\0${content.length}\0${fileHash}\n`);
  }

  return `sha256:${hash.digest('hex')}`;
}

export class TemplateInstaller {
  private readonly cacheRoot: string;
  private readonly workRoot: string;
  private readonly git: GitCommandRunner;
  private readonly tar: ArchiveCommandRunner;
  private readonly maxFileBytes: number;
  private readonly maxTotalBytes: number;
  private readonly now: () => number;

  constructor(options: TemplateInstallerOptions) {
    this.cacheRoot = options.cacheRoot;
    this.workRoot = options.workRoot ?? tmpdir();
    this.git = options.git ?? new SystemGitRunner();
    this.tar = options.tar ?? new SystemTarRunner();
    this.maxFileBytes = options.maxFileBytes ?? 10 * 1024 * 1024;
    this.maxTotalBytes = options.maxTotalBytes ?? 50 * 1024 * 1024;
    this.now = options.now ?? (() => Date.now());
  }

  async install(source: TemplateSource): Promise<TemplateInstallResult> {
    const materialized = await this.materialize(source);
    try {
      const manifest = await this.readAndValidateManifest(materialized.packageDir);
      const checksum = await computeTemplateChecksum(materialized.packageDir);
      const cacheDir = join(this.cacheRoot, manifest.id, manifest.version);

      const existing = await pathStat(cacheDir);
      if (existing) {
        const existingChecksum = await computeTemplateChecksum(cacheDir);
        if (existingChecksum !== checksum) {
          throw new TemplateInstallError(
            'VERSION_CONFLICT',
            `Template ${manifest.id}@${manifest.version} already exists with different content`,
          );
        }
        return {
          manifest,
          source: serializeSource(source),
          checksum,
          packageDir: cacheDir,
          cacheDir,
          installedAt: this.now(),
        };
      }

      await copyPackage(materialized.packageDir, cacheDir);
      return {
        manifest,
        source: serializeSource(source),
        checksum,
        packageDir: cacheDir,
        cacheDir,
        installedAt: this.now(),
      };
    } finally {
      await materialized.cleanup();
    }
  }

  private async materialize(
    source: TemplateSource,
  ): Promise<{ packageDir: string; cleanup: () => Promise<void> }> {
    if (source.kind === 'builtin') {
      const builtin = getBuiltinTemplate(source.id, source.version);
      if (!builtin) {
        throw new TemplateInstallError(
          'SOURCE_NOT_FOUND',
          `Builtin template ${source.id}@${source.version} not found`,
        );
      }
      return this.materializeBuiltin(builtin);
    }

    if (source.kind === 'local') {
      const info = await pathStat(source.path);
      if (!info?.isDirectory()) {
        throw new TemplateInstallError('SOURCE_NOT_FOUND', `Template directory not found: ${source.path}`);
      }
      return {
        packageDir: source.path,
        cleanup: async () => undefined,
      };
    }

    if (source.kind === 'git') {
      const work = await mkdtemp(join(this.workRoot, 'KBO-template-git-'));
      const result = await this.git.run({
        args: ['clone', source.url, work],
        timeoutMs: 120_000,
      });
      if (result.exitCode !== 0) {
        await rm(work, { recursive: true, force: true });
        throw new TemplateInstallError(
          'GIT_FAILED',
          result.stderr.trim() || 'git clone failed',
        );
      }
      if (source.ref) {
        const checkout = await this.git.run({
          args: ['-C', work, 'checkout', source.ref],
          timeoutMs: 60_000,
        });
        if (checkout.exitCode !== 0) {
          await rm(work, { recursive: true, force: true });
          throw new TemplateInstallError(
            'GIT_FAILED',
            checkout.stderr.trim() || `git checkout ${source.ref} failed`,
          );
        }
      }
      return {
        packageDir: work,
        cleanup: async () => rm(work, { recursive: true, force: true }),
      };
    }

    const archiveChecksum = await sha256File(source.url);
    if (source.checksum && archiveChecksum !== source.checksum) {
      throw new TemplateInstallError(
        'CHECKSUM_MISMATCH',
        `Template archive checksum mismatch: ${archiveChecksum} != ${source.checksum}`,
      );
    }

    const work = await mkdtemp(join(this.workRoot, 'KBO-template-archive-'));
    const listed = await this.tar.run(['-tf', source.url], 60_000);
    if (listed.exitCode !== 0) {
      await rm(work, { recursive: true, force: true });
      throw new TemplateInstallError(
        'ARCHIVE_FAILED',
        listed.stderr.trim() || 'tar list failed',
      );
    }
    try {
      validateArchiveEntries(listed.stdout.split(/\r?\n/).filter(Boolean));
    } catch (error) {
      await rm(work, { recursive: true, force: true });
      throw new TemplateInstallError(
        'UNSAFE_FILE',
        error instanceof Error ? error.message : String(error),
      );
    }

    const extracted = await this.tar.run(['-xf', source.url, '-C', work], 120_000);
    if (extracted.exitCode !== 0) {
      await rm(work, { recursive: true, force: true });
      throw new TemplateInstallError(
        'ARCHIVE_FAILED',
        extracted.stderr.trim() || 'tar extract failed',
      );
    }

    return {
      packageDir: work,
      cleanup: async () => rm(work, { recursive: true, force: true }),
    };
  }

  private async materializeBuiltin(
    builtin: BuiltinTemplate,
  ): Promise<{ packageDir: string; cleanup: () => Promise<void> }> {
    const work = await mkdtemp(join(this.workRoot, 'KBO-template-builtin-'));
    try {
      await writeFile(
        join(work, 'template.json'),
        `${JSON.stringify(builtin.manifest, null, 2)}\n`,
        'utf8',
      );
      for (const [path, content] of Object.entries(builtin.files)) {
        const absolute = join(work, path);
        await mkdir(dirname(absolute), { recursive: true });
        await writeFile(absolute, content, 'utf8');
      }
      return {
        packageDir: work,
        cleanup: async () => rm(work, { recursive: true, force: true }),
      };
    } catch (error) {
      await rm(work, { recursive: true, force: true });
      throw error;
    }
  }

  private async readAndValidateManifest(packageDir: string): Promise<TemplateManifest> {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(join(packageDir, 'template.json'), 'utf8')) as unknown;
    } catch (error) {
      throw new TemplateInstallError(
        'MANIFEST_INVALID',
        `Cannot read template.json: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const parsed = parseTemplateManifest(raw);
    if (!parsed.ok) {
      throw new TemplateInstallError(
        'MANIFEST_INVALID',
        parsed.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; '),
      );
    }

    const manifest = parsed.value;
    let totalBytes = 0;

    const walk = async (absolute: string, rel: string): Promise<void> => {
      const children = await readdir(absolute, { withFileTypes: true });
      for (const child of children) {
        const childAbsolute = join(absolute, child.name);
        const childRel = rel ? `${rel}/${child.name}` : child.name;
        if (isGitPath(childRel)) continue;

        if (child.isSymbolicLink()) {
          throw new TemplateInstallError('UNSAFE_FILE', `Template contains symlink: ${childRel}`);
        }
        if (child.isDirectory()) {
          await walk(childAbsolute, childRel);
          continue;
        }
        if (!child.isFile()) continue;

        if (SCRIPT_EXTENSIONS.has(extensionOf(childRel))) {
          throw new TemplateInstallError(
            'SCRIPT_NOT_ALLOWED',
            `Template contains executable/script file: ${childRel}`,
          );
        }

        const info = await stat(childAbsolute);
        if (info.size > this.maxFileBytes) {
          throw new TemplateInstallError(
            'FILE_TOO_LARGE',
            `Template file exceeds ${this.maxFileBytes} bytes: ${childRel}`,
          );
        }
        totalBytes += info.size;
        if (totalBytes > this.maxTotalBytes) {
          throw new TemplateInstallError(
            'FILE_TOO_LARGE',
            `Template exceeds ${this.maxTotalBytes} bytes total`,
          );
        }
      }
    };

    await walk(packageDir, '');

    for (const file of manifest.files) {
      const info = await pathStat(join(packageDir, file));
      if (!info) {
        throw new TemplateInstallError(
          'MISSING_FILE',
          `Template manifest lists missing path: ${file}`,
        );
      }
    }

    return manifest;
  }
}

async function copyPackage(source: string, destination: string): Promise<void> {
  await mkdir(destination, { recursive: true });
  await cp(source, destination, {
    recursive: true,
    filter: (path) => {
      const rel = relative(source, path);
      return !isGitPath(rel);
    },
  });
}

function serializeSource(source: TemplateSource): string {
  if (source.kind === 'builtin') return `builtin:${source.id}@${source.version}`;
  if (source.kind === 'local') return `local:${source.path}`;
  if (source.kind === 'git') return `git:${source.url}${source.ref ? `@${source.ref}` : ''}`;
  return `archive:${source.url}#${source.checksum}`;
}

export function templateFileExtension(path: string): string {
  return extensionOf(path);
}

export function isTemplateTextFile(path: string): boolean {
  return TEXT_EXTENSIONS.has(extensionOf(path));
}

export function templatePathSeparator(): string {
  return sep;
}
