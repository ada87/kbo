import assert from 'node:assert/strict';
import { CloudSyncProvider } from '../src/sync/cloud/provider';
import { detectSystemRclone } from '../src/sync/cloud/system-runner';
import {
  RcloneProviderError,
  rcloneRemoteSpec,
  type LocalFileLister,
  type RcloneCommand,
  type RcloneCommandResult,
  type RcloneCommandRunner,
} from '../src/sync/cloud/types';
import type { RemoteEntry, RemoteSyncPlan } from '../src/sync/provider';

const remote = {
  provider: 'webdav' as const,
  url: 'https://dav.example.com',
  root: '/vaults/personal',
  authType: 'device-keychain' as const,
};

function ok(stdout = ''): RcloneCommandResult {
  return { stdout, stderr: '', exitCode: 0 };
}

class FakeRunner implements RcloneCommandRunner {
  readonly commands: string[][] = [];

  constructor(
    private readonly handler: (args: readonly string[]) => RcloneCommandResult | undefined,
  ) {}

  async run(command: RcloneCommand): Promise<RcloneCommandResult> {
    this.commands.push([...command.args]);
    const result = this.handler(command.args);
    if (!result) throw new Error(`unexpected rclone command: ${command.args.join(' ')}`);
    return result;
  }
}

class FakeLister implements LocalFileLister {
  constructor(private readonly entries: RemoteEntry[]) {}

  async list(): Promise<RemoteEntry[]> {
    return this.entries;
  }
}

function lsjson(entries: Array<{ path: string; size: number; hash?: string }>): string {
  return JSON.stringify(
    entries.map((entry) => ({
      Path: entry.path,
      Name: entry.path.split('/').pop() ?? entry.path,
      Size: entry.size,
      ModTime: '2026-12-08T00:00:00Z',
      IsDir: false,
      ...(entry.hash
        ? { Hashes: { sha256: entry.hash.replace(/^sha256:/, '') } }
        : {}),
    })),
  );
}

function deletePlan(count: number): RemoteSyncPlan {
  return {
    provider: 'webdav',
    direction: 'push',
    actions: Array.from({ length: count }, (_, index) => ({
      type: 'delete-remote' as const,
      path: `old-${index}.md`,
    })),
    uploadCount: 0,
    downloadCount: 0,
    deleteCount: count,
    conflictCount: 0,
  };
}

async function main(): Promise<void> {
  const detected = await detectSystemRclone(
    new FakeRunner((args) => (args[0] === 'version' ? ok('rclone v1.74.4\n') : undefined)),
  );
  assert.deepEqual(detected, { available: true, version: '1.74.4' });

  assert.equal(
    rcloneRemoteSpec({ remote: ':local', path: '/tmp/vault' }),
    ':local:/tmp/vault',
  );
  assert.equal(
    rcloneRemoteSpec({ remote: ':local', path: '/tmp/vault///' }),
    ':local:/tmp/vault',
  );

  const connectedRunner = new FakeRunner((args) => {
    if (args[0] === 'lsjson') return ok('[]');
    return undefined;
  });
  const connected = await new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: connectedRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
  }).testConnection();
  assert.equal(connected.ok, true);

  const s3Provider = new CloudSyncProvider({
    remote: {
      provider: 's3',
      endpoint: 'https://s3.example.com',
      region: 'us-east-1',
      bucket: 'KBO',
      prefix: 'vaults/personal',
      pathStyle: true,
      authType: 'device-keychain',
    },
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-s3', path: 'vaults/personal' },
    runner: connectedRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
  });
  assert.equal(s3Provider.id, 's3');
  assert.equal((await s3Provider.testConnection()).ok, true);

  const authRunner = new FakeRunner((args) => {
    if (args[0] === 'lsjson') return { stdout: '', stderr: '401 Unauthorized', exitCode: 1 };
    return undefined;
  });
  const auth = await new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: authRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
  }).testConnection();
  assert.equal(auth.ok, false);
  assert.match(auth.message, /Authentication required/);

  const notFoundRunner = new FakeRunner((args) => {
    if (args[0] === 'lsjson') {
      return { stdout: '', stderr: 'directory not found', exitCode: 3 };
    }
    return undefined;
  });
  const notFound = await new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: notFoundRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
  }).testConnection();
  assert.equal(notFound.ok, false);
  assert.match(notFound.message, /Remote path not found/);

  const localEntries: RemoteEntry[] = [
    { path: 'a.md', kind: 'file', size: 10, hash: 'sha256:aaa' },
    { path: 'same.md', kind: 'file', size: 5, hash: 'sha256:same' },
    { path: 'conflict.md', kind: 'file', size: 1, hash: 'sha256:local' },
    { path: '.kbo/index.sqlite', kind: 'file', size: 99, hash: 'sha256:index' },
  ];
  const remoteEntries = lsjson([
    { path: 'same.md', size: 5, hash: 'sha256:same' },
    { path: 'conflict.md', size: 1, hash: 'sha256:remote' },
    { path: 'remote.md', size: 7, hash: 'sha256:remote-file' },
    { path: '.kbo/index.sqlite', size: 99, hash: 'sha256:index' },
  ]);
  const planRunner = new FakeRunner((args) => {
    if (args[0] === 'lsjson') return ok(remoteEntries);
    return undefined;
  });
  const provider = new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: planRunner,
    localFiles: new FakeLister(localEntries),
    maxDelete: 10,
  });
  const plan = await provider.plan('bidirectional');
  assert.equal(plan.uploadCount, 1);
  assert.equal(plan.downloadCount, 1);
  assert.equal(plan.conflictCount, 1);
  assert.equal(plan.actions.some((action) => action.path === '.kbo/index.sqlite'), false);
  assert.equal(plan.details?.maxDelete, 10);

  const pushPlan = await provider.plan('push');
  assert.equal(pushPlan.uploadCount, 1);
  assert.equal(pushPlan.downloadCount, 0);
  assert.equal(pushPlan.conflictCount, 2);

  const pullPlan = await provider.plan('pull');
  assert.equal(pullPlan.uploadCount, 0);
  assert.equal(pullPlan.downloadCount, 1);
  assert.equal(pullPlan.conflictCount, 2);

  const overLimit = new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: new FakeRunner(() => undefined),
    localFiles: new FakeLister([]),
    maxDelete: 2,
    allowDelete: true,
  });
  await assert.rejects(
    () => overLimit.apply(deletePlan(3)),
    (error: unknown) =>
      error instanceof RcloneProviderError && error.code === 'MAX_DELETE_EXCEEDED',
  );

  const deleteDisabled = new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: new FakeRunner(() => undefined),
    localFiles: new FakeLister([]),
    maxDelete: 10,
    allowDelete: false,
  });
  await assert.rejects(
    () => deleteDisabled.apply(deletePlan(1)),
    (error: unknown) =>
      error instanceof RcloneProviderError && error.code === 'DELETE_DISABLED',
  );

  const deleteRunner = new FakeRunner((args) => {
    if (args[0] === 'deletefile') return ok();
    return undefined;
  });
  const deleteAllowed = new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: deleteRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
    allowDelete: true,
  });
  const deleted = await deleteAllowed.apply(deletePlan(1));
  assert.equal(deleted.deleted, 1);

  const applyRunner = new FakeRunner((args) => {
    if (args[0] === 'copyto') return ok();
    return undefined;
  });
  const applyProvider = new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: applyRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
  });
  const applied = await applyProvider.apply({
    provider: 'webdav',
    direction: 'bidirectional',
    actions: [
      { type: 'upload', path: 'a.md' },
      { type: 'download', path: 'b.md' },
    ],
    uploadCount: 1,
    downloadCount: 1,
    deleteCount: 0,
    conflictCount: 0,
  });
  assert.equal(applied.uploaded, 1);
  assert.equal(applied.downloaded, 1);
  assert.equal(applyRunner.commands.filter((args) => args[0] === 'copyto').length, 2);

  const dryRunner = new FakeRunner(() => undefined);
  const dry = await new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: dryRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
  }).apply(
    {
      provider: 'webdav',
      direction: 'bidirectional',
      actions: [{ type: 'upload', path: 'a.md' }],
      uploadCount: 1,
      downloadCount: 0,
      deleteCount: 0,
      conflictCount: 0,
    },
    { dryRun: true },
  );
  assert.equal(dry.uploaded, 0);
  assert.equal(dryRunner.commands.length, 0);

  const restoreRunner = new FakeRunner((args) => {
    if (args[0] === 'copy') return ok();
    return undefined;
  });
  const restored = await new CloudSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    binding: { remote: 'test-remote', path: 'vaults/personal' },
    runner: restoreRunner,
    localFiles: new FakeLister([]),
    maxDelete: 10,
  }).restore({ targetPath: 'D:\\Vaults\\restored' });
  assert.equal(restored.restored, 1);
  assert.ok(restoreRunner.commands.some((args) => args[0] === 'copy'));

  assert.throws(
    () =>
      new CloudSyncProvider({
        remote,
        localPath: 'D:\\Vaults\\personal',
        binding: { remote: 'test-remote', path: 'vaults/personal' },
        runner: new FakeRunner(() => undefined),
        localFiles: new FakeLister([]),
        maxDelete: 0,
      }),
    (error: unknown) =>
      error instanceof RcloneProviderError && error.code === 'INVALID_REMOTE',
  );
}

main()
  .then(() => {
    console.log('cloud provider: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
