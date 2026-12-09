import assert from 'node:assert/strict';
import { GitSyncProvider } from '../src/sync/git/provider';
import {
  detectSystemGit,
  SystemGitRunner,
} from '../src/sync/git/system-runner';
import {
  GitProviderError,
  type GitCommand,
  type GitCommandResult,
  type GitCommandRunner,
} from '../src/sync/git/types';
import type { RemoteSyncPlan } from '../src/sync/provider';

const remote = {
  provider: 'git' as const,
  url: 'git@github.com:ada/personal.git',
  branch: 'main',
  authType: 'system-git' as const,
};

function ok(stdout = ''): GitCommandResult {
  return { stdout, stderr: '', exitCode: 0 };
}

class FakeRunner implements GitCommandRunner {
  readonly commands: string[][] = [];

  constructor(
    private readonly handler: (args: readonly string[]) => GitCommandResult | undefined,
  ) {}

  async run(command: GitCommand): Promise<GitCommandResult> {
    this.commands.push([...command.args]);
    const result = this.handler(command.args);
    if (!result) throw new Error(`unexpected git command: ${command.args.join(' ')}`);
    return result;
  }
}

function planRunner(ahead: number, behind: number, dirty = false): FakeRunner {
  return new FakeRunner((args) => {
    if (args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return ok('true\n');
    if (args[0] === 'status') {
      return ok(dirty ? '1 .M N... 100644 100644 100644 a b file.md\n' : '# branch.head main\n');
    }
    if (args[0] === 'fetch') return ok();
    if (args[0] === 'rev-list') return ok(`${ahead}\t${behind}\n`);
    if (args[0] === 'rev-parse' && args[1] === 'HEAD') return ok('localhash\n');
    if (args[0] === 'rev-parse' && args[1] === 'FETCH_HEAD') return ok('remotehash\n');
    return undefined;
  });
}

function plan(type: 'upload' | 'download' | 'conflict'): RemoteSyncPlan {
  return {
    provider: 'git',
    direction: type === 'download' ? 'pull' : 'push',
    actions: [{ type, path: '.' }],
    uploadCount: type === 'upload' ? 1 : 0,
    downloadCount: type === 'download' ? 1 : 0,
    deleteCount: 0,
    conflictCount: type === 'conflict' ? 1 : 0,
  };
}

async function main(): Promise<void> {
  const detected = await detectSystemGit(
    new FakeRunner((args) => (args[0] === '--version' ? ok('git version 2.45.0\n') : undefined)),
  );
  assert.deepEqual(detected, { available: true, version: '2.45.0' });

  const actualGit = await detectSystemGit(new SystemGitRunner());
  assert.equal(actualGit.available, true);

  const connectedRunner = new FakeRunner((args) => {
    if (args[0] === '--version') return ok('git version 2.45.0\n');
    if (args[0] === 'ls-remote') return ok('abc\trefs/heads/main\n');
    return undefined;
  });
  const connected = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: connectedRunner,
  }).testConnection();
  assert.equal(connected.ok, true);

  const authRunner = new FakeRunner((args) => {
    if (args[0] === '--version') return ok('git version 2.45.0\n');
    if (args[0] === 'ls-remote') {
      return {
        stdout: '',
        stderr:
          "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
        exitCode: 128,
      };
    }
    return undefined;
  });
  const auth = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: authRunner,
  }).testConnection();
  assert.equal(auth.ok, false);
  assert.match(auth.message, /Authentication required/);

  const missingBranchRunner = new FakeRunner((args) => {
    if (args[0] === '--version') return ok('git version 2.45.0\n');
    if (args[0] === 'ls-remote') return ok('');
    return undefined;
  });
  const missingBranch = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: missingBranchRunner,
  }).testConnection();
  assert.equal(missingBranch.ok, false);
  assert.match(missingBranch.message, /Branch main not found/);

  const uploadPlan = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: planRunner(2, 0),
  }).plan('push');
  assert.equal(uploadPlan.uploadCount, 1);
  assert.equal(uploadPlan.conflictCount, 0);
  assert.deepEqual(uploadPlan.details, {
    ahead: 2,
    behind: 0,
    dirty: false,
    head: 'localhash',
    remoteHead: 'remotehash',
  });

  const downloadPlan = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: planRunner(0, 2),
  }).plan('pull');
  assert.equal(downloadPlan.downloadCount, 1);

  const conflictPlan = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: planRunner(1, 1),
  }).plan('bidirectional');
  assert.equal(conflictPlan.conflictCount, 1);

  const unchangedPlan = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: planRunner(0, 0),
  }).plan('bidirectional');
  assert.equal(unchangedPlan.actions.length, 0);

  const dirtyPlan = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: planRunner(0, 0, true),
  }).plan('push');
  assert.equal(dirtyPlan.uploadCount, 1);

  const dirtyNoCommitPlan = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: planRunner(0, 0, true),
    autoCommit: false,
  }).plan('push');
  assert.equal(dirtyNoCommitPlan.conflictCount, 1);

  const pushDisabled = new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: planRunner(1, 0),
    allowPush: false,
  });
  await assert.rejects(
    () => pushDisabled.apply(plan('upload')),
    (error: unknown) => error instanceof GitProviderError && error.code === 'PUSH_DISABLED',
  );

  const pushRunner = new FakeRunner((args) => {
    if (args[0] === 'status') return ok('1 .M N... 100644 100644 100644 a b file.md\n');
    if (args[0] === 'add') return ok();
    if (args.includes('commit')) return ok();
    if (args[0] === 'push') return ok();
    return undefined;
  });
  const pushProvider = new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: pushRunner,
    allowPush: true,
  });
  const pushReport = await pushProvider.apply(plan('upload'));
  assert.equal(pushReport.uploaded, 1);
  assert.ok(pushRunner.commands.some((args) => args.includes('commit')));
  assert.ok(pushRunner.commands.some((args) => args[0] === 'push'));
  assert.ok(!pushRunner.commands.some((args) => args.includes('--force')));

  const cleanPushRunner = new FakeRunner((args) => {
    if (args[0] === 'status') return ok('# branch.head main\n');
    if (args[0] === 'push') return ok();
    return undefined;
  });
  const cleanPush = new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: cleanPushRunner,
    allowPush: true,
  });
  await cleanPush.apply(plan('upload'));
  assert.ok(!cleanPushRunner.commands.some((args) => args.includes('commit')));

  const downloadRunner = new FakeRunner((args) => {
    if (args[0] === 'merge') return ok();
    return undefined;
  });
  const download = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: downloadRunner,
  }).apply(plan('download'));
  assert.equal(download.downloaded, 1);
  assert.ok(downloadRunner.commands.some((args) => args[0] === 'merge' && args.includes('--ff-only')));

  const cloneRunner = new FakeRunner((args) => {
    if (args[0] === 'clone') return ok();
    return undefined;
  });
  const restored = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: cloneRunner,
  }).restore({ targetPath: 'D:\\Vaults\\restored' });
  assert.equal(restored.restored, 1);
  assert.ok(cloneRunner.commands.some((args) => args[0] === 'clone'));

  const dryRunner = new FakeRunner(() => undefined);
  const dry = await new GitSyncProvider({
    remote,
    localPath: 'D:\\Vaults\\personal',
    runner: dryRunner,
    allowPush: true,
  }).apply(plan('upload'), { dryRun: true });
  assert.equal(dry.uploaded, 0);
  assert.equal(dryRunner.commands.length, 0);
}

main()
  .then(() => {
    console.log('git provider: ok');
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
