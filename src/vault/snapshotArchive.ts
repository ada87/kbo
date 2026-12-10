import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { basename, dirname } from 'node:path';

export type ArchiveCommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

export interface ArchiveCommandRunner {
  run(args: readonly string[], timeoutMs?: number): Promise<ArchiveCommandResult>;
}

export type SnapshotArchiveErrorCode =
  | 'NOT_INSTALLED'
  | 'COMMAND_FAILED'
  | 'UNSAFE_ENTRY';

export class SnapshotArchiveError extends Error {
  readonly code: SnapshotArchiveErrorCode;

  constructor(code: SnapshotArchiveErrorCode, message: string) {
    super(message);
    this.name = 'SnapshotArchiveError';
    this.code = code;
  }
}

export type CreateSnapshotArchiveInput = {
  sourceDir: string;
  outputPath: string;
  manifestPath?: string;
  exclude?: readonly string[];
};

export interface SnapshotArchive {
  create(input: CreateSnapshotArchiveInput): Promise<void>;
  list(archivePath: string): Promise<string[]>;
  extract(archivePath: string, targetDir: string): Promise<void>;
}

export class SystemTarRunner implements ArchiveCommandRunner {
  constructor(private readonly tarPath = process.env.KBO_TAR?.trim() || 'tar') {}

  run(args: readonly string[], timeoutMs = 120_000): Promise<ArchiveCommandResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.tarPath, [...args], {
        windowsHide: true,
        shell: false,
        env: {
          ...process.env,
          LC_ALL: 'C',
          LANG: 'C',
        },
      });

      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (callback: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback();
      };

      const timer = setTimeout(() => {
        child.kill();
        finish(() => {
          reject(
            new SnapshotArchiveError(
              'COMMAND_FAILED',
              `tar timed out: ${args.join(' ')}`,
            ),
          );
        });
      }, timeoutMs);

      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.on('data', (chunk: string) => {
        stderr += chunk;
      });

      child.on('error', (error: Error) => {
        finish(() => {
          reject(new SnapshotArchiveError('NOT_INSTALLED', error.message));
        });
      });

      child.on('close', (code: number | null) => {
        finish(() => {
          resolve({
            stdout,
            stderr,
            exitCode: code ?? 1,
          });
        });
      });
    });
  }
}

export function validateArchiveEntries(entries: readonly string[]): void {
  for (const entry of entries) {
    const normalized = entry.replace(/\\/g, '/');
    if (!normalized) continue;
    if (normalized.startsWith('/')) {
      throw new SnapshotArchiveError(
        'UNSAFE_ENTRY',
        `Archive contains absolute path: ${entry}`,
      );
    }
    if (/^[A-Za-z]:/.test(normalized)) {
      throw new SnapshotArchiveError(
        'UNSAFE_ENTRY',
        `Archive contains drive-letter path: ${entry}`,
      );
    }
    if (normalized.split('/').some((segment) => segment === '..')) {
      throw new SnapshotArchiveError(
        'UNSAFE_ENTRY',
        `Archive contains parent traversal: ${entry}`,
      );
    }
  }
}

export class TarZstdArchiver implements SnapshotArchive {
  private readonly runner: ArchiveCommandRunner;
  private readonly exclude: readonly string[];

  constructor(
    runner: ArchiveCommandRunner = new SystemTarRunner(),
    exclude: readonly string[] = ['.kbo', '.git'],
  ) {
    this.runner = runner;
    this.exclude = exclude;
  }

  async create(input: CreateSnapshotArchiveInput): Promise<void> {
    const args: string[] = ['--zstd', '-cf', input.outputPath];

    for (const pattern of input.exclude ?? this.exclude) {
      args.push('--exclude', pattern);
    }

    args.push('-C', input.sourceDir, '.');

    if (input.manifestPath) {
      args.push('-C', dirname(input.manifestPath), basename(input.manifestPath));
    }

    const result = await this.runner.run(args);
    if (result.exitCode !== 0) {
      throw new SnapshotArchiveError(
        'COMMAND_FAILED',
        result.stderr.trim() || 'tar create failed',
      );
    }
  }

  async list(archivePath: string): Promise<string[]> {
    const result = await this.runner.run(['--zstd', '-tf', archivePath]);
    if (result.exitCode !== 0) {
      throw new SnapshotArchiveError(
        'COMMAND_FAILED',
        result.stderr.trim() || 'tar list failed',
      );
    }

    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  async extract(archivePath: string, targetDir: string): Promise<void> {
    const entries = await this.list(archivePath);
    validateArchiveEntries(entries);

    await mkdir(targetDir, { recursive: true });
    const result = await this.runner.run(['--zstd', '-xf', archivePath, '-C', targetDir]);
    if (result.exitCode !== 0) {
      throw new SnapshotArchiveError(
        'COMMAND_FAILED',
        result.stderr.trim() || 'tar extract failed',
      );
    }
  }
}
