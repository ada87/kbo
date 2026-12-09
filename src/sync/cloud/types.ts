import type { RemoteEntry } from '../provider';

export type RcloneCommand = {
  args: readonly string[];
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
};

export type RcloneCommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

export interface RcloneCommandRunner {
  run(command: RcloneCommand): Promise<RcloneCommandResult>;
}

export interface LocalFileLister {
  list(root: string): Promise<RemoteEntry[]>;
}

export type RcloneBinding = {
  /** Named rclone remote, or an on-the-fly remote like ":local". */
  remote: string;
  /** Path inside the remote. Empty string means remote root. */
  path: string;
  /** Device-local env; never persisted in Base. */
  env?: Record<string, string>;
};

export type RcloneProviderErrorCode =
  | 'NOT_INSTALLED'
  | 'AUTH_REQUIRED'
  | 'REMOTE_NOT_FOUND'
  | 'CONFLICT'
  | 'MAX_DELETE_EXCEEDED'
  | 'DELETE_DISABLED'
  | 'COMMAND_FAILED'
  | 'INVALID_REMOTE';

export class RcloneProviderError extends Error {
  readonly code: RcloneProviderErrorCode;
  readonly stderr?: string;

  constructor(code: RcloneProviderErrorCode, message: string, stderr?: string) {
    super(message);
    this.name = 'RcloneProviderError';
    this.code = code;
    this.stderr = stderr;
  }
}

export function rcloneRemoteSpec(binding: RcloneBinding): string {
  const path = binding.path.replace(/^\/+|\/+$/g, '');
  return path ? `${binding.remote}:${path}` : `${binding.remote}:`;
}

export function rcloneRemotePath(binding: RcloneBinding, path: string): string {
  const relative = path.replace(/^\/+/, '');
  return relative
    ? `${rcloneRemoteSpec(binding)}/${relative}`
    : rcloneRemoteSpec(binding);
}

export function isExcludedPath(path: string, patterns: readonly string[]): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\/+/, '');
  return patterns.some((pattern) => {
    if (pattern.endsWith('/**')) {
      const root = pattern.slice(0, -3);
      return normalized === root || normalized.startsWith(`${root}/`);
    }
    if (pattern.endsWith('/*')) {
      return normalized.startsWith(pattern.slice(0, -1));
    }
    return normalized === pattern;
  });
}
