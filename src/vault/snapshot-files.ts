import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SnapshotFile } from './snapshot';

export interface SnapshotFileLister {
  list(root: string): Promise<SnapshotFile[]>;
}

async function hashFile(path: string): Promise<string> {
  const content = await readFile(path);
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

export class NodeSnapshotFileLister implements SnapshotFileLister {
  async list(root: string): Promise<SnapshotFile[]> {
    const files: SnapshotFile[] = [];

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
        files.push({
          path: childRelative.replace(/\\/g, '/'),
          size: info.size,
          hash: await hashFile(childAbsolute),
        });
      }
    };

    await walk(root, '');
    files.sort((left, right) => left.path.localeCompare(right.path));
    return files;
  }
}
