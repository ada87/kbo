import { spawn } from 'node:child_process';
import {
  GitProviderError,
  type GitCommand,
  type GitCommandResult,
  type GitCommandRunner,
  type SystemGitInfo,
} from './types';

/**
 * Desktop-only runner.
 *
 * - 不经过 shell；参数直接传给 git。
 * - 关闭交互式认证提示，认证失败快速返回。
 * - 统一 LC_ALL/LANG，方便解析输出。
 */
export class SystemGitRunner implements GitCommandRunner {
  readonly gitPath: string;

  constructor(gitPath = process.env.KBO_GIT?.trim() || 'git') {
    this.gitPath = gitPath;
  }

  run(command: GitCommand): Promise<GitCommandResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.gitPath, [...command.args], {
        cwd: command.cwd,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          LC_ALL: 'C',
          LANG: 'C',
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
            new GitProviderError(
              'COMMAND_FAILED',
              `git command timed out: ${command.args.join(' ')}`,
            ),
          );
        });
      }, command.timeoutMs ?? 30_000);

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
          reject(new GitProviderError('NOT_INSTALLED', error.message));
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

export async function detectSystemGit(
  runner: GitCommandRunner = new SystemGitRunner(),
): Promise<SystemGitInfo> {
  try {
    const result = await runner.run({
      args: ['--version'],
      timeoutMs: 5_000,
    });

    if (result.exitCode !== 0) return { available: false };

    const version = /git version ([^\s]+)/.exec(result.stdout)?.[1];
    return {
      available: true,
      ...(version ? { version } : {}),
    };
  } catch {
    return { available: false };
  }
}
