import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { RemoteEntry } from '../provider';
import {
  RcloneProviderError,
  type LocalFileLister,
  type RcloneCommand,
  type RcloneCommandResult,
  type RcloneCommandRunner,
} from './types';

export class SystemRcloneRunner implements RcloneCommandRunner {
  readonly rclonePath: string;

  constructor(rclonePath = process.env.KBO_RCLONE?.trim() || 'rclone') {
    this.rclonePath = rclonePath;
  }

  run(command: RcloneCommand): Promise<RcloneCommandResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.rclonePath, [...command.args], {
        cwd: command.cwd,
        env: {
          ...process.env,
          ...command.env,
        },
        windowsHide: true,
        shell: false,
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
            new RcloneProviderError(
              'COMMAND_FAILED',
              `rclone command timed out: ${command.args.join(' ')}`,
            ),
          );
        });
      }, command.timeoutMs ?? 60_000);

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
          reject(new RcloneProviderError('NOT_INSTALLED', error.message));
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

export type SystemRcloneInfo = {
  available: boolean;
  version?: string;
};

export async function detectSystemRclone(
  runner: RcloneCommandRunner = new SystemRcloneRunner(),
): Promise<SystemRcloneInfo> {
  try {
    const result = await runner.run({
      args: ['version'],
      timeoutMs: 10_000,
    });
    if (result.exitCode !== 0) return { available: false };

    const version = /rclone v([^\s]+)/.exec(result.stdout)?.[1];
    return {
      available: true,
      ...(version ? { version } : {}),
    };
  } catch {
    return { available: false };
  }
}

async function hashFile(path: string): Promise<string> {
  const content = await readFile(path);
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

export class NodeLocalFileLister implements LocalFileLister {
  async list(root: string): Promise<RemoteEntry[]> {
    const entries: RemoteEntry[] = [];

    const walk = async (absolute: string, relative: string): Promise<void> => {
      const children = await readdir(absolute, { withFileTypes: true });
      for (const child of children) {
        const childAbsolute = join(absolute, child.name);
        const childRelative = relative ? `${relative}/${child.name}` : child.name;

        if (child.isSymbolicLink()) continue;
        if (child.isDirectory()) {
          await walk(childAbsolute, childRelative);
          continue;
        }
        if (!child.isFile()) continue;

        const info = await stat(childAbsolute);
        entries.push({
          path: childRelative.replace(/\\/g, '/'),
          kind: 'file',
          size: info.size,
          updatedAt: info.mtimeMs,
          hash: await hashFile(childAbsolute),
        });
      }
    };

    await walk(root, '');
    entries.sort((left, right) => left.path.localeCompare(right.path));
    return entries;
  }
}
