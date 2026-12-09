import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CloudSyncProvider } from '../src/sync/cloud/provider';
import {
  detectSystemRclone,
  NodeLocalFileLister,
  SystemRcloneRunner,
} from '../src/sync/cloud/system-runner';
import { RcloneProviderError } from '../src/sync/cloud/types';

async function main(): Promise<void> {
  const detected = await detectSystemRclone(new SystemRcloneRunner());
  assert.equal(detected.available, true);

  const root = mkdtempSync(join(tmpdir(), 'KBO-rclone-'));
  const localPath = join(root, 'local');
  const remotePath = join(root, 'remote');
  const restorePath = join(root, 'restore');

  try {
    mkdirSync(join(localPath, 'notes'), { recursive: true });
    mkdirSync(remotePath, { recursive: true });
    writeFileSync(join(localPath, 'a.md'), '# A\n');
    writeFileSync(join(localPath, 'notes', 'b.md'), '# B\n');

    const provider = new CloudSyncProvider({
      remote: {
        provider: 'webdav',
        url: 'https://example.invalid',
        root: '/',
        authType: 'device-keychain',
      },
      localPath,
      binding: {
        remote: ':local',
        path: remotePath,
      },
      runner: new SystemRcloneRunner(),
      localFiles: new NodeLocalFileLister(),
      maxDelete: 10,
    });

    const connection = await provider.testConnection();
    assert.equal(connection.ok, true);

    const uploadPlan = await provider.plan('push');
    assert.equal(uploadPlan.uploadCount, 2);
    assert.equal(uploadPlan.conflictCount, 0);
    const uploaded = await provider.apply(uploadPlan);
    assert.equal(uploaded.uploaded, 2);
    assert.ok(existsSync(join(remotePath, 'a.md')));
    assert.ok(existsSync(join(remotePath, 'notes', 'b.md')));

    const unchanged = await provider.plan('push');
    assert.equal(unchanged.actions.length, 0);

    writeFileSync(join(localPath, 'a.md'), '# A changed\n');
    const conflict = await provider.plan('push');
    assert.equal(conflict.conflictCount, 1);
    await assert.rejects(
      () => provider.apply(conflict),
      (error: unknown) =>
        error instanceof RcloneProviderError && error.code === 'CONFLICT',
    );

    // 解决冲突后再测试下载路径
    writeFileSync(join(localPath, 'a.md'), '# A\n');
    writeFileSync(join(remotePath, 'remote.md'), '# From remote\n');
    const downloadPlan = await provider.plan('pull');
    assert.equal(downloadPlan.downloadCount, 1);
    await provider.apply(downloadPlan);
    assert.equal(readFileSync(join(localPath, 'remote.md'), 'utf8'), '# From remote\n');

    const restored = await provider.restore({ targetPath: restorePath });
    assert.equal(restored.restored, 1);
    assert.ok(existsSync(join(restorePath, 'a.md')));
    assert.ok(existsSync(join(restorePath, 'notes', 'b.md')));
    assert.ok(existsSync(join(restorePath, 'remote.md')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main()
  .then(() => {
    console.log('cloud provider integration: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
