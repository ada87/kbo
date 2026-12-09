import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { SnapshotArchive } from './snapshot-archive';
import type { SnapshotFileCipher } from './snapshot-crypto';
import type { SnapshotFileLister } from './snapshot-files';
import type { SnapshotStore } from './snapshot-store';
import { planSnapshotRetention, type SnapshotRetentionPlan } from './snapshot-retention';
import {
  createSnapshotPlan,
  parseSnapshotManifest,
  type SnapshotArtifact,
  type SnapshotFile,
  type SnapshotPolicy,
  type SnapshotTarget,
} from './snapshot';

export type SnapshotTrigger = 'manual' | 'pre-sync' | 'scheduled';

export type SnapshotServiceOptions = {
  sourceDir: string;
  files: SnapshotFileLister;
  archive: SnapshotArchive;
  cipher: SnapshotFileCipher;
  store: SnapshotStore;
  workRoot?: string;
  now?: () => number;
  exclude?: readonly string[];
};

export type CreateSnapshotRequest = {
  vaultId: string;
  policy: SnapshotPolicy;
  trigger: SnapshotTrigger;
  passphrase: string;
  target: SnapshotTarget;
  gitCommit?: string;
  provider?: string;
};

export type SnapshotRestoreRequest = {
  artifact: SnapshotArtifact;
  targetPath: string;
  passphrase: string;
};

export type SnapshotRestoreReport = {
  artifact: SnapshotArtifact;
  targetPath: string;
  files: number;
  backupPath?: string;
};

export type SnapshotServiceErrorCode =
  | 'POLICY_DISABLED'
  | 'TARGET_MISSING'
  | 'CHECKSUM_MISMATCH'
  | 'MANIFEST_INVALID'
  | 'CONTENT_MISMATCH';

export class SnapshotServiceError extends Error {
  readonly code: SnapshotServiceErrorCode;

  constructor(code: SnapshotServiceErrorCode, message: string) {
    super(message);
    this.name = 'SnapshotServiceError';
    this.code = code;
  }
}

const DEFAULT_EXCLUDES = ['.kbo/**', '.git/**'];

function isExcluded(path: string, patterns: readonly string[]): boolean {
  const normalized = path.replace(/\\/g, '/').replace(/^\/+/, '');
  return patterns.some((pattern) => {
    if (pattern.endsWith('/**')) {
      const root = pattern.slice(0, -3);
      return normalized === root || normalized.startsWith(`${root}/`);
    }
    return normalized === pattern;
  });
}

async function sha256File(path: string): Promise<string> {
  const content = await readFile(path);
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function sameFiles(
  expected: readonly SnapshotFile[],
  actual: readonly SnapshotFile[],
): string[] {
  const expectedByPath = new Map(expected.map((file) => [file.path, file]));
  const actualByPath = new Map(actual.map((file) => [file.path, file]));
  const problems: string[] = [];

  for (const [path, file] of expectedByPath) {
    const other = actualByPath.get(path);
    if (!other) {
      problems.push(`missing: ${path}`);
      continue;
    }
    if (file.size !== other.size || file.hash !== other.hash) {
      problems.push(`changed: ${path}`);
    }
  }

  for (const path of actualByPath.keys()) {
    if (!expectedByPath.has(path)) problems.push(`unexpected: ${path}`);
  }

  return problems;
}

export class SnapshotService {
  private readonly sourceDir: string;
  private readonly files: SnapshotFileLister;
  private readonly archive: SnapshotArchive;
  private readonly cipher: SnapshotFileCipher;
  private readonly store: SnapshotStore;
  private readonly workRoot: string;
  private readonly now: () => number;
  private readonly exclude: readonly string[];

  constructor(options: SnapshotServiceOptions) {
    this.sourceDir = options.sourceDir;
    this.files = options.files;
    this.archive = options.archive;
    this.cipher = options.cipher;
    this.store = options.store;
    this.workRoot = options.workRoot ?? tmpdir();
    this.now = options.now ?? (() => Date.now());
    this.exclude = options.exclude ?? DEFAULT_EXCLUDES;
  }

  async createSnapshot(request: CreateSnapshotRequest): Promise<SnapshotArtifact | null> {
    if (request.trigger !== 'manual' && !request.policy.enabled) {
      return null;
    }
    if (request.trigger === 'pre-sync' && !request.policy.beforeSync) {
      return null;
    }

    const files = (await this.files.list(this.sourceDir)).filter(
      (file) => !isExcluded(file.path, this.exclude),
    );
    const now = this.now();
    const plan = createSnapshotPlan({
      vaultId: request.vaultId,
      files,
      target: request.target,
      now,
      ...(request.gitCommit ? { gitCommit: request.gitCommit } : {}),
      ...(request.provider ? { provider: request.provider } : {}),
    });

    const work = await mkdtemp(join(this.workRoot, 'KBO-snapshot-'));
    try {
      const manifestPath = join(work, 'manifest.json');
      const tarPath = join(work, 'archive.tar.zst');
      const encryptedPath = join(work, plan.artifactName);

      await writeFile(manifestPath, `${JSON.stringify(plan.manifest, null, 2)}\n`, 'utf8');

      await this.archive.create({
        sourceDir: this.sourceDir,
        outputPath: tarPath,
        manifestPath,
        exclude: ['.kbo', '.git'],
      });

      await this.cipher.encrypt({
        sourcePath: tarPath,
        targetPath: encryptedPath,
        passphrase: request.passphrase,
      });

      const info = await stat(encryptedPath);
      const checksum = await sha256File(encryptedPath);

      return await this.store.save({
        sourcePath: encryptedPath,
        target: request.target,
        name: plan.artifactName,
        checksum,
        size: info.size,
        createdAt: now,
      });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  async restoreSnapshot(request: SnapshotRestoreRequest): Promise<SnapshotRestoreReport> {
    const work = await mkdtemp(join(this.workRoot, 'KBO-restore-'));
    try {
      const encryptedPath = join(work, 'artifact.age');
      const tarPath = join(work, 'artifact.tar.zst');
      const restoredDir = join(work, 'restored');

      await this.store.read(request.artifact, encryptedPath);

      const actualChecksum = await sha256File(encryptedPath);
      if (actualChecksum !== request.artifact.checksum) {
        throw new SnapshotServiceError(
          'CHECKSUM_MISMATCH',
          `Snapshot checksum mismatch: ${actualChecksum} != ${request.artifact.checksum}`,
        );
      }

      await this.cipher.decrypt({
        sourcePath: encryptedPath,
        targetPath: tarPath,
        passphrase: request.passphrase,
      });

      await this.archive.extract(tarPath, restoredDir);

      const manifestPath = join(restoredDir, 'manifest.json');
      const manifest = parseSnapshotManifest(JSON.parse(await readFile(manifestPath, 'utf8')));
      if (!manifest.ok) {
        throw new SnapshotServiceError(
          'MANIFEST_INVALID',
          manifest.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; '),
        );
      }

      const actualFiles = (await this.files.list(restoredDir)).filter(
        (file) => file.path !== 'manifest.json',
      );
      const problems = sameFiles(manifest.value.files, actualFiles);
      if (problems.length > 0) {
        throw new SnapshotServiceError(
          'CONTENT_MISMATCH',
          `Restored content does not match manifest: ${problems.slice(0, 5).join('; ')}`,
        );
      }

      await mkdir(dirname(request.targetPath), { recursive: true });
      const backupPath = `${request.targetPath}.bak-${this.now()}`;
      const targetExists = await pathExists(request.targetPath);
      let movedOld = false;

      try {
        if (targetExists) {
          await rename(request.targetPath, backupPath);
          movedOld = true;
        }
        await rename(restoredDir, request.targetPath);
      } catch (error) {
        if (movedOld) {
          await rename(backupPath, request.targetPath).catch(() => undefined);
        }
        throw error;
      }

      return {
        artifact: request.artifact,
        targetPath: request.targetPath,
        files: manifest.value.files.length,
        ...(targetExists ? { backupPath } : {}),
      };
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  async applyRetention(
    target: SnapshotTarget,
    policy: SnapshotPolicy,
  ): Promise<SnapshotRetentionPlan> {
    const artifacts = await this.store.list(target);
    const plan = planSnapshotRetention(artifacts, policy.retention);
    for (const artifact of plan.remove) {
      await this.store.remove(artifact);
    }
    return plan;
  }
}
