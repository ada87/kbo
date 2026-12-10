import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { SnapshotArtifact, SnapshotTarget } from './snapshot';

export type SnapshotStoreErrorCode =
  | 'UNSUPPORTED_TARGET'
  | 'NOT_FOUND'
  | 'CHECKSUM_MISMATCH'
  | 'IO';

export class SnapshotStoreError extends Error {
  readonly code: SnapshotStoreErrorCode;

  constructor(code: SnapshotStoreErrorCode, message: string) {
    super(message);
    this.name = 'SnapshotStoreError';
    this.code = code;
  }
}

export type SnapshotStoreSaveInput = {
  sourcePath: string;
  target: SnapshotTarget;
  name: string;
  checksum: string;
  size: number;
  createdAt: number;
};

export interface SnapshotStore {
  save(input: SnapshotStoreSaveInput): Promise<SnapshotArtifact>;
  list(target: SnapshotTarget): Promise<SnapshotArtifact[]>;
  read(artifact: SnapshotArtifact, destinationPath: string): Promise<void>;
  remove(artifact: SnapshotArtifact): Promise<void>;
}

async function sha256File(path: string): Promise<string> {
  const content = await readFile(path);
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

function localRoot(target: SnapshotTarget): string {
  if (target.kind !== 'local') {
    throw new SnapshotStoreError(
      'UNSUPPORTED_TARGET',
      `LocalSnapshotStore does not support target kind ${target.kind}`,
    );
  }
  return target.path;
}

export class LocalSnapshotStore implements SnapshotStore {
  async save(input: SnapshotStoreSaveInput): Promise<SnapshotArtifact> {
    const root = localRoot(input.target);
    await mkdir(root, { recursive: true });

    const actualChecksum = await sha256File(input.sourcePath);
    if (actualChecksum !== input.checksum) {
      throw new SnapshotStoreError(
        'CHECKSUM_MISMATCH',
        `Snapshot checksum mismatch before save: ${actualChecksum} != ${input.checksum}`,
      );
    }

    const destination = join(root, input.name);
    await copyFile(input.sourcePath, destination);

    return {
      name: input.name,
      path: destination,
      checksum: input.checksum,
      size: input.size,
      createdAt: input.createdAt,
    };
  }

  async list(target: SnapshotTarget): Promise<SnapshotArtifact[]> {
    const root = localRoot(target);
    let entries: string[];
    try {
      entries = await readdir(root);
    } catch {
      return [];
    }

    const artifacts: SnapshotArtifact[] = [];
    for (const name of entries) {
      if (!name.endsWith('.tar.zst.age')) continue;
      const path = join(root, name);
      const info = await stat(path);
      artifacts.push({
        name,
        path,
        checksum: await sha256File(path),
        size: info.size,
        createdAt: info.mtimeMs,
      });
    }

    artifacts.sort((left, right) => right.createdAt - left.createdAt);
    return artifacts;
  }

  async read(artifact: SnapshotArtifact, destinationPath: string): Promise<void> {
    await copyFile(artifact.path, destinationPath);
  }

  async remove(artifact: SnapshotArtifact): Promise<void> {
    try {
      await unlink(artifact.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}
