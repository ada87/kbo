export type GitCommand = {
  args: readonly string[];
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
};

export type GitCommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

export interface GitCommandRunner {
  run(command: GitCommand): Promise<GitCommandResult>;
}

export type SystemGitInfo = {
  available: boolean;
  version?: string;
};

export type GitProviderErrorCode =
  | 'NOT_INSTALLED'
  | 'NOT_A_REPO'
  | 'AUTH_REQUIRED'
  | 'PUSH_DISABLED'
  | 'DIRTY_WORKTREE'
  | 'CONFLICT'
  | 'COMMAND_FAILED';

export class GitProviderError extends Error {
  readonly code: GitProviderErrorCode;
  readonly stderr?: string;

  constructor(code: GitProviderErrorCode, message: string, stderr?: string) {
    super(message);
    this.name = 'GitProviderError';
    this.code = code;
    this.stderr = stderr;
  }
}
