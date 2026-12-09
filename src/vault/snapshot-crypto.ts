import { spawn } from 'node:child_process';

export type SnapshotCryptoCommand = {
  args: readonly string[];
  stdin: string;
  timeoutMs?: number;
};

export type SnapshotCryptoResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
};

export interface SnapshotCryptoRunner {
  run(command: SnapshotCryptoCommand): Promise<SnapshotCryptoResult>;
}

export type SnapshotCryptoErrorCode =
  | 'NOT_INSTALLED'
  | 'EMPTY_PASSPHRASE'
  | 'COMMAND_FAILED';

export class SnapshotCryptoError extends Error {
  readonly code: SnapshotCryptoErrorCode;

  constructor(code: SnapshotCryptoErrorCode, message: string) {
    super(message);
    this.name = 'SnapshotCryptoError';
    this.code = code;
  }
}

export type SnapshotFileCipherInput = {
  sourcePath: string;
  targetPath: string;
  passphrase: string;
};

export interface SnapshotFileCipher {
  encrypt(input: SnapshotFileCipherInput): Promise<void>;
  decrypt(input: SnapshotFileCipherInput): Promise<void>;
}

/**
 * Age passphrase encryption is provided by the native snapshot-crypto helper
 * (Rust age crate). The passphrase is written to stdin, never argv/env.
 */
export class SystemSnapshotCryptoRunner implements SnapshotCryptoRunner {
  readonly cryptoPath: string;

  constructor(
    cryptoPath = process.env.KBO_SNAPSHOT_CRYPTO?.trim() || 'snapshot-crypto',
  ) {
    this.cryptoPath = cryptoPath;
  }

  run(command: SnapshotCryptoCommand): Promise<SnapshotCryptoResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.cryptoPath, [...command.args], {
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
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
            new SnapshotCryptoError(
              'COMMAND_FAILED',
              `snapshot-crypto timed out: ${command.args.join(' ')}`,
            ),
          );
        });
      }, command.timeoutMs ?? 120_000);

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
          reject(new SnapshotCryptoError('NOT_INSTALLED', error.message));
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

      child.stdin?.end(command.stdin);
    });
  }
}

export class AgeSnapshotCipher implements SnapshotFileCipher {
  private readonly runner: SnapshotCryptoRunner;

  constructor(runner: SnapshotCryptoRunner = new SystemSnapshotCryptoRunner()) {
    this.runner = runner;
  }

  async encrypt(input: SnapshotFileCipherInput): Promise<void> {
    await this.run('encrypt', input);
  }

  async decrypt(input: SnapshotFileCipherInput): Promise<void> {
    await this.run('decrypt', input);
  }

  private async run(
    action: 'encrypt' | 'decrypt',
    input: SnapshotFileCipherInput,
  ): Promise<void> {
    if (!input.passphrase) {
      throw new SnapshotCryptoError('EMPTY_PASSPHRASE', 'Snapshot passphrase is empty');
    }

    const result = await this.runner.run({
      args: [action, input.sourcePath, input.targetPath],
      stdin: `${input.passphrase}\n`,
    });

    if (result.exitCode !== 0) {
      throw new SnapshotCryptoError(
        'COMMAND_FAILED',
        result.stderr.trim() || `snapshot-crypto ${action} failed`,
      );
    }
  }
}
