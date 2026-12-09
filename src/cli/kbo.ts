import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBaseHttpServer } from '../base/http/server';
import { BaseSyncScheduler } from '../base/scheduler';
import type { BaseDevice } from '../base/schema';
import { BaseService } from '../base/service';
import type { BaseSnapshotOutcome } from '../base/snapshot';
import type { BaseSyncOutcome } from '../base/sync';
import { FileBaseStore } from '../base/store/file/store';
import { KboMcpServer, runMcpServer } from '../mcp/kbo-server';
import {
  SecretStore,
  SecretStoreError,
  type SecretItem,
} from '../secrets/store';
import {
  BaseDocumentStore,
  type BaseCreateDocumentInput,
  type BaseDocumentSummary,
} from '../vault/base-document-store';
import { DocumentStoreError } from '../vault/document-store';

export type CliIO = {
  stdout(text: string): void;
  stderr(text: string): void;
  stdin?: AsyncIterable<string>;
};

type ParsedArgs = {
  command?: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
};

const VERSION = '0.1.0';

const HELP = `kbo ${VERSION}

Usage:
  kbo web --base <path> [--port 0] [--no-open] [--no-sync]
  kbo init --base <path> [--device <id>] [--name <name>] [--platform <p>] [--json]
  kbo join --base <path> --device <id> [--name <name>] [--platform <p>] [--vault <id>=<path>] [--clone] [--json]
  kbo vaults --base <path> [--json]
  kbo list --base <path> [--vault <id>] [--limit 20] [--json]
  kbo search <query> --base <path> [--vault <id>] [--limit 20] [--json]
  kbo read <id> --base <path> [--vault <id>] [--json]
  kbo create --base <path> --vault <id> --title <title> --content <text> --allow-write [--path <relative>] [--tags a,b] [--json]
  kbo sync --base <path> [--vault <id>] [--device <id>] [--plan] [--passphrase-env <NAME>] [--json]
  kbo snapshot --base <path> [--vault <id>] [--device <id>] [--list] [--json]
  kbo snapshot --base <path> --vault <id> --restore <name> [--json]
  kbo mcp --base <path> [--device <id>] [--allow-write]
  kbo secret init [--force]
  kbo secret list [--json]
  kbo secret set <id> --name <name> [--scope <scope>] (--fields-file <path> | --stdin)
  kbo secret get <id> [--reveal --yes] [--json]
  kbo secret remove <id> --yes
  kbo secret run --env KEY=<id>[.<field>] -- <command...>

Notes:
  - --base points at the directory that contains base.json, or set KBO_BASE_ROOT.
  - Document ids look like "<vaultId>:<relative path>".
  - create requires --allow-write.
  - web serves a local UI and read-only document API; it prints a one-time URL with a token.
  - sync and snapshot are Base management actions; they are not exposed over MCP.
  - snapshot reads the passphrase from --passphrase-env (default KBO_SNAPSHOT_PASSPHRASE).
  - secret uses KBO_SECRETS_PASSPHRASE; values are never taken from argv.
  - mcp is read-only unless --allow-write is passed.
  - Base management is never exposed.
`;

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let command: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;

    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      const key = (equals >= 0 ? arg.slice(2, equals) : arg.slice(2)).trim();
      if (!key) continue;
      if (equals >= 0) {
        flags[key] = arg.slice(equals + 1);
        continue;
      }
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        index += 1;
      } else {
        flags[key] = true;
      }
      continue;
    }

    if (!command) {
      command = arg;
    } else {
      positionals.push(arg);
    }
  }

  return { command, positionals, flags };
}

function stringFlag(parsed: ParsedArgs, name: string): string | undefined {
  const value = parsed.flags[name];
  return typeof value === 'string' ? value : undefined;
}

function booleanFlag(parsed: ParsedArgs, name: string): boolean {
  return parsed.flags[name] === true || parsed.flags[name] === 'true';
}

function numberFlag(parsed: ParsedArgs, name: string, fallback: number): number {
  const value = stringFlag(parsed, name);
  if (!value) return fallback;
  const parsedValue = Number.parseInt(value, 10);
  return Number.isFinite(parsedValue) && parsedValue > 0 ? parsedValue : fallback;
}

function printJson(io: CliIO, value: unknown): void {
  io.stdout(`${JSON.stringify(value, null, 2)}\n`);
}

function printSummary(io: CliIO, document: BaseDocumentSummary): void {
  const tags = document.tags.length > 0 ? ` [${document.tags.join(', ')}]` : '';
  io.stdout(`${document.id}${tags}\n  ${document.title}\n  ${document.excerpt}\n`);
}

function requireBase(parsed: ParsedArgs): string {
  const base = stringFlag(parsed, 'base') ?? process.env.KBO_BASE_ROOT;
  if (!base) throw new Error('Missing --base <path> or KBO_BASE_ROOT');
  return base;
}

const PLATFORMS = ['windows', 'macos', 'linux', 'android', 'ios', 'other'] as const;

function currentPlatform(): BaseDevice['platform'] {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'linux') return 'linux';
  return 'other';
}

function platformFlag(parsed: ParsedArgs): BaseDevice['platform'] {
  const value = stringFlag(parsed, 'platform');
  return value && (PLATFORMS as readonly string[]).includes(value)
    ? (value as BaseDevice['platform'])
    : currentPlatform();
}

function openBrowser(url: string): void {
  const [command, ...args] =
    process.platform === 'win32'
      ? ['cmd.exe', '/c', 'start', '', url]
      : process.platform === 'darwin'
        ? ['open', url]
        : ['xdg-open', url];

  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.unref();
}

function resolveWebDist(): string {
  const candidates = [
    process.env.KBO_WEB_DIST,
    fileURLToPath(new URL('../dist', import.meta.url)),
    fileURLToPath(new URL('../../dist', import.meta.url)),
    path.resolve(process.cwd(), 'dist'),
  ].filter((value): value is string => Boolean(value));

  return (
    candidates.find((candidate) => existsSync(path.join(candidate, 'reader.html'))) ??
    candidates[0] ??
    path.resolve(process.cwd(), 'dist')
  );
}

function collectFlagValues(argv: readonly string[], name: string): string[] {
  const prefix = `--${name}`;
  const values: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;
    if (arg === prefix) {
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        values.push(next);
        index += 1;
      }
      continue;
    }
    if (arg.startsWith(`${prefix}=`)) {
      values.push(arg.slice(prefix.length + 1));
    }
  }

  return values;
}

function secretPassphrase(): string {
  const passphrase = process.env.KBO_SECRETS_PASSPHRASE?.trim();
  if (!passphrase) {
    throw new Error(
      'Missing KBO_SECRETS_PASSPHRASE; interactive unlock is not implemented yet',
    );
  }
  return passphrase;
}

async function readStdinText(io: CliIO): Promise<string> {
  const input = io.stdin ?? process.stdin;
  let text = '';
  for await (const chunk of input) text += chunk;
  return text;
}

function parseSecretFields(text: string): Record<string, string> {
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Secret fields must be a JSON object of string values');
  }

  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!key.trim() || typeof value !== 'string') {
      throw new Error('Secret fields must be a JSON object of string values');
    }
    fields[key] = value;
  }
  if (Object.keys(fields).length === 0) {
    throw new Error('Secret fields must not be empty');
  }
  return fields;
}

async function runSecretCli(
  parsed: ParsedArgs,
  argsBeforeSeparator: readonly string[],
  childArgv: readonly string[],
  io: CliIO,
): Promise<number> {
  const subcommand = parsed.positionals[0];
  if (
    !subcommand ||
    !['init', 'list', 'set', 'get', 'remove', 'run'].includes(subcommand)
  ) {
    throw new Error('Unknown secret command. Use init/list/set/get/remove/run.');
  }

  const store = new SecretStore();
  const passphrase = secretPassphrase();

  if (subcommand === 'init') {
    await store.init(passphrase, { force: booleanFlag(parsed, 'force') });
    io.stdout(`initialized ${store.path}\n`);
    return 0;
  }

  if (subcommand === 'list') {
    const items = await store.list(passphrase);
    if (booleanFlag(parsed, 'json')) {
      printJson(io, { items });
    } else {
      for (const item of items) {
        io.stdout(
          `${item.id} · ${item.name} · ${item.scope} · ${item.fieldNames.join(', ')}\n`,
        );
      }
      if (items.length === 0) io.stdout('(no secrets)\n');
    }
    return 0;
  }

  if (subcommand === 'set') {
    const id = parsed.positionals[1];
    if (!id) throw new Error('secret set requires <id>');

    const fieldsFile = stringFlag(parsed, 'fields-file');
    const useStdin = booleanFlag(parsed, 'stdin');
    if (fieldsFile && useStdin) {
      throw new Error('Use either --fields-file or --stdin, not both');
    }
    if (!fieldsFile && !useStdin) {
      throw new Error('secret set requires --fields-file <path> or --stdin');
    }

    const text = fieldsFile
      ? (await readFile(fieldsFile, 'utf8'))
      : await readStdinText(io);
    const fields = parseSecretFields(text);
    const now = Date.now();
    const item: SecretItem = {
      id,
      name: stringFlag(parsed, 'name') ?? id,
      scope: stringFlag(parsed, 'scope') ?? 'global',
      fields,
      notes: stringFlag(parsed, 'notes') ?? '',
      createdAt: now,
      updatedAt: now,
    };

    await store.set(passphrase, item);
    io.stdout(`saved ${item.id} (${Object.keys(fields).join(', ')})\n`);
    return 0;
  }

  if (subcommand === 'get') {
    const id = parsed.positionals[1];
    if (!id) throw new Error('secret get requires <id>');

    const reveal = booleanFlag(parsed, 'reveal');
    if (reveal && !booleanFlag(parsed, 'yes')) {
      throw new Error('secret get --reveal requires --yes');
    }

    const item = await store.get(passphrase, id, { touch: reveal });
    if (!reveal) {
      const metadata = {
        id: item.id,
        name: item.name,
        scope: item.scope,
        fieldNames: Object.keys(item.fields),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      };
      if (booleanFlag(parsed, 'json')) printJson(io, metadata);
      else io.stdout(`${item.id} · ${item.name} · ${Object.keys(item.fields).join(', ')}\n`);
      return 0;
    }

    if (booleanFlag(parsed, 'json')) {
      printJson(io, { id: item.id, fields: item.fields });
    } else {
      for (const [name, value] of Object.entries(item.fields)) {
        io.stdout(`${name}=${value}\n`);
      }
    }
    return 0;
  }

  if (subcommand === 'remove') {
    const id = parsed.positionals[1];
    if (!id) throw new Error('secret remove requires <id>');
    if (!booleanFlag(parsed, 'yes')) {
      throw new Error('secret remove requires --yes');
    }
    await store.remove(passphrase, id);
    io.stdout(`removed ${id}\n`);
    return 0;
  }

  if (subcommand === 'run') {
    if (childArgv.length === 0) {
      throw new Error('secret run requires -- <command...>');
    }

    const specs = collectFlagValues(argsBeforeSeparator, 'env');
    if (specs.length === 0) {
      throw new Error('secret run requires at least one --env KEY=<id>[.<field>]');
    }

    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const spec of specs) {
      const separator = spec.indexOf('=');
      if (separator <= 0) throw new Error(`Invalid --env spec: ${spec}`);
      const envName = spec.slice(0, separator);
      const reference = spec.slice(separator + 1);
      const dot = reference.indexOf('.');
      const id = dot > 0 ? reference.slice(0, dot) : reference;
      const field = dot > 0 ? reference.slice(dot + 1) : undefined;

      const item = await store.get(passphrase, id, { touch: true });
      const value = field
        ? item.fields[field]
        : item.fields.value ?? (Object.keys(item.fields).length === 1 ? Object.values(item.fields)[0] : undefined);
      if (value === undefined) {
        throw new Error(
          `Secret ${id} has no field ${field ?? 'value'}; fields: ${Object.keys(item.fields).join(', ')}`,
        );
      }
      env[envName] = value;
    }

    const child = spawn(childArgv[0]!, childArgv.slice(1), {
      stdio: 'inherit',
      env,
      shell: false,
    });

    return await new Promise<number>((resolveChild, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolveChild(code ?? 1));
    });
  }

  return 1;
}

function createStore(parsed: ParsedArgs): BaseDocumentStore {
  return new BaseDocumentStore({
    baseRoot: requireBase(parsed),
    ...(stringFlag(parsed, 'device') ? { deviceId: stringFlag(parsed, 'device') } : {}),
  });
}

function createInput(parsed: ParsedArgs, content: string): BaseCreateDocumentInput {
  const tags = stringFlag(parsed, 'tags');
  const vaultId = stringFlag(parsed, 'vault');
  return {
    title: stringFlag(parsed, 'title') ?? '',
    content,
    ...(vaultId ? { vaultId } : {}),
    ...(tags
      ? { tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean) }
      : {}),
    ...(stringFlag(parsed, 'path') ? { path: stringFlag(parsed, 'path') } : {}),
    ...(stringFlag(parsed, 'client-request-id')
      ? { clientRequestId: stringFlag(parsed, 'client-request-id') }
      : {}),
  };
}

async function readContentFlag(parsed: ParsedArgs, io: CliIO): Promise<string> {
  const file = stringFlag(parsed, 'content-file');
  if (file) {
    if (file === '-') {
      let content = '';
      if (io.stdin) {
        for await (const chunk of io.stdin) content += chunk;
      }
      return content;
    }
    return readFile(file, 'utf8');
  }
  return stringFlag(parsed, 'content') ?? '';
}

export async function runCli(argv: readonly string[], io: CliIO): Promise<number> {
  const separatorIndex = argv.indexOf('--');
  const argsBeforeSeparator = separatorIndex >= 0 ? argv.slice(0, separatorIndex) : argv;
  const childArgv = separatorIndex >= 0 ? argv.slice(separatorIndex + 1) : [];
  const parsed = parseArgs(argsBeforeSeparator);

  if (booleanFlag(parsed, 'help') || !parsed.command || parsed.command === 'help') {
    io.stdout(HELP);
    return 0;
  }

  if (parsed.command === 'version' || booleanFlag(parsed, 'version')) {
    io.stdout(`${VERSION}\n`);
    return 0;
  }

  try {
    if (parsed.command === 'secret') {
      return await runSecretCli(parsed, argsBeforeSeparator, childArgv, io);
    }

    if (parsed.command === 'web') {
      const root = requireBase(parsed);
      const staticDir = resolveWebDist();
      if (!existsSync(path.join(staticDir, 'reader.html'))) {
        throw new Error(`Web UI not built at ${staticDir}; run "pnpm web:build" first`);
      }

      const token = randomBytes(24).toString('base64url');
      const server = await createBaseHttpServer({
        root,
        port: numberFlag(parsed, 'port', 0),
        staticDir,
        token,
      });

      const scheduler = new BaseSyncScheduler({
        service: server.service,
        ...(process.env.KBO_SNAPSHOT_PASSPHRASE
          ? { passphrase: process.env.KBO_SNAPSHOT_PASSPHRASE }
          : {}),
        log: (message) => io.stdout(`[sync] ${message}\n`),
      });
      if (!booleanFlag(parsed, 'no-sync')) await scheduler.start();

      const url = `http://127.0.0.1:${server.port}/?token=${encodeURIComponent(token)}`;
      io.stdout(`KBO web: ${url}\n`);
      io.stdout(`Base: ${root}\n`);

      if (!booleanFlag(parsed, 'no-open')) openBrowser(url);

      const shutdown = (): void => {
        scheduler.stop();
        void server.close().finally(() => process.exit(0));
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);

      await new Promise<never>(() => undefined);
    }

    if (parsed.command === 'init') {
      const store = new FileBaseStore({ root: requireBase(parsed) });
      if (!(await store.isEmpty())) {
        throw new Error(`Base already exists at ${store.path}`);
      }

      const deviceId = stringFlag(parsed, 'device') ?? 'pc-local';
      const service = new BaseService({
        store,
        defaultDevice: {
          id: deviceId,
          name: stringFlag(parsed, 'name') ?? deviceId,
          platform: platformFlag(parsed),
        },
      });
      await service.ensureInitialized();
      const snapshot = await service.snapshot();

      if (booleanFlag(parsed, 'json')) {
        printJson(io, snapshot);
      } else {
        io.stdout(`created ${snapshot.status.path}\ndevice: ${deviceId}\n`);
      }
      return 0;
    }

    if (parsed.command === 'join') {
      const deviceId = stringFlag(parsed, 'device');
      if (!deviceId) throw new Error('join requires --device <id>');

      const assignmentFlag = stringFlag(parsed, 'vault');
      const assignments: Array<{ vaultId: string; path: string; clone: boolean }> = [];
      if (assignmentFlag) {
        const separator = assignmentFlag.indexOf('=');
        const vaultId = separator > 0 ? assignmentFlag.slice(0, separator).trim() : '';
        const path = separator > 0 ? assignmentFlag.slice(separator + 1).trim() : '';
        if (!vaultId || !path) {
          throw new Error('--vault must be <vaultId>=<path>');
        }
        assignments.push({
          vaultId,
          path,
          clone: booleanFlag(parsed, 'clone'),
        });
      }

      const service = new BaseService({
        store: new FileBaseStore({ root: requireBase(parsed) }),
      });
      const result = await service.joinDevice({
        device: {
          id: deviceId,
          name: stringFlag(parsed, 'name') ?? deviceId,
          platform: platformFlag(parsed),
        },
        assignments,
      });

      if (booleanFlag(parsed, 'json')) {
        printJson(io, result);
      } else {
        io.stdout(
          `device: ${deviceId}${result.deviceCreated ? ' (created)' : ' (updated)'}\n`,
        );
        for (const assignment of result.assignments) {
          io.stdout(
            `${assignment.vaultId}: ${assignment.path}${assignment.replicaCreated ? ' (replica created)' : ''}${assignment.cloned ? ' (cloned)' : ''}\n`,
          );
          if (assignment.error) io.stdout(`  ${assignment.error}\n`);
        }
        if (result.assignments.length === 0) {
          const vaults =
            result.snapshot.base.vaults.map((vault) => vault.id).join(', ') || 'none';
          io.stdout(`no vault assigned; available: ${vaults}\n`);
        }
      }

      return result.assignments.every((assignment) => !assignment.error) ? 0 : 1;
    }

    if (parsed.command === 'vaults') {
      const listing = await createStore(parsed).listVaults();
      if (booleanFlag(parsed, 'json')) {
        printJson(io, listing);
      } else {
        io.stdout(`base: ${listing.base.path}\n`);
        io.stdout(`device: ${listing.base.deviceId}\n`);
        for (const vault of listing.vaults) {
          const state = vault.available ? '' : ' (unavailable)';
          io.stdout(
            `\n${vault.id}${state}\n  ${vault.name}\n  ${vault.description || '(no description)'}\n  ${vault.path} · ${vault.role}\n`,
          );
        }
      }
      return 0;
    }

    if (parsed.command === 'sync') {
      const service = new BaseService({
        store: new FileBaseStore({ root: requireBase(parsed) }),
      });
      const vaultId = stringFlag(parsed, 'vault');
      const deviceId = stringFlag(parsed, 'device');
      const dryRun = booleanFlag(parsed, 'plan');
      const passphraseEnv =
        stringFlag(parsed, 'passphrase-env') ?? 'KBO_SNAPSHOT_PASSPHRASE';
      const passphrase = process.env[passphraseEnv];

      const snapshot = await service.snapshot();
      const targets = vaultId
        ? [vaultId]
        : snapshot.base.vaults
            .filter((vault) => vault.enabled && vault.sync?.enabled)
            .map((vault) => vault.id);

      if (targets.length === 0) {
        throw new Error('No vault has an enabled sync policy');
      }

      const outcomes: BaseSyncOutcome[] = [];
      for (const id of targets) {
        const { outcome } = await service.syncVault({
          vaultId: id,
          dryRun,
          ...(deviceId ? { deviceId } : {}),
          ...(passphrase ? { passphrase } : {}),
        });
        outcomes.push(outcome);
      }

      if (booleanFlag(parsed, 'json')) {
        printJson(io, { dryRun, outcomes });
      } else {
        for (const outcome of outcomes) {
          io.stdout(
            `${outcome.vaultId}: ${outcome.ok ? 'ok' : 'failed'} · ${outcome.provider}${outcome.dryRun ? ' (plan)' : ''}\n`,
          );
          if (outcome.plan) {
            io.stdout(
              `  upload ${outcome.plan.uploadCount} · download ${outcome.plan.downloadCount} · conflict ${outcome.plan.conflictCount}\n`,
            );
          }
          if (outcome.error) {
            io.stdout(`  ${outcome.error.code}: ${outcome.error.message}\n`);
          }
        }
      }

      return outcomes.every((outcome) => outcome.ok) ? 0 : 1;
    }

    if (parsed.command === 'snapshot') {
      const service = new BaseService({
        store: new FileBaseStore({ root: requireBase(parsed) }),
      });
      const vaultId = stringFlag(parsed, 'vault');
      const deviceId = stringFlag(parsed, 'device');
      const device = deviceId ? { deviceId } : {};
      const json = booleanFlag(parsed, 'json');

      if (booleanFlag(parsed, 'list')) {
        const snapshotState = await service.snapshot();
        const targets = vaultId
          ? [vaultId]
          : snapshotState.base.vaults.map((vault) => vault.id);

        const lists = [];
        for (const id of targets) {
          lists.push(await service.listSnapshots({ vaultId: id, ...device }));
        }

        if (json) {
          printJson(io, { lists });
        } else {
          for (const list of lists) {
            io.stdout(`${list.vaultId} (${list.target.kind})\n`);
            if (list.artifacts.length === 0) io.stdout('  (none)\n');
            for (const artifact of list.artifacts) {
              io.stdout(
                `  ${artifact.name} · ${artifact.size} bytes · ${new Date(artifact.createdAt).toISOString()}\n`,
              );
            }
          }
        }
        return 0;
      }

      const passphraseEnv =
        stringFlag(parsed, 'passphrase-env') ?? 'KBO_SNAPSHOT_PASSPHRASE';
      const passphrase = process.env[passphraseEnv] ?? '';

      const restoreName = stringFlag(parsed, 'restore');
      if (restoreName) {
        if (!vaultId) throw new Error('--restore requires --vault <id>');
        const result = await service.restoreSnapshot({
          vaultId,
          name: restoreName,
          passphrase,
          ...device,
        });

        if (json) {
          printJson(io, result);
        } else {
          io.stdout(
            `restored ${result.report.artifact.name} → ${result.report.targetPath}\n`,
          );
        }
        return 0;
      }

      const snapshotState = await service.snapshot();
      const targets = vaultId
        ? [vaultId]
        : snapshotState.base.vaults
            .filter((vault) => vault.backup?.snapshot.enabled)
            .map((vault) => vault.id);

      if (targets.length === 0) {
        throw new Error('No vault has an enabled snapshot policy');
      }

      const outcomes: BaseSnapshotOutcome[] = [];
      for (const id of targets) {
        const { outcome } = await service.createSnapshot({
          vaultId: id,
          passphrase,
          ...device,
        });
        outcomes.push(outcome);
      }

      if (json) {
        printJson(io, { outcomes });
      } else {
        for (const outcome of outcomes) {
          io.stdout(
            `${outcome.vaultId}: ${outcome.ok ? 'ok' : 'failed'}${outcome.artifact ? ` · ${outcome.artifact.name}` : ''}\n`,
          );
          if (outcome.error) {
            io.stdout(`  ${outcome.error.code}: ${outcome.error.message}\n`);
          }
        }
      }

      return outcomes.every((outcome) => outcome.ok) ? 0 : 1;
    }

    const store = createStore(parsed);
    const vaultId = stringFlag(parsed, 'vault');
    if (parsed.command === 'list') {
      const documents = await store.listRecent(numberFlag(parsed, 'limit', 20), vaultId);
      if (booleanFlag(parsed, 'json')) {
        printJson(io, { count: documents.length, documents });
      } else {
        for (const document of documents) printSummary(io, document);
      }
      return 0;
    }

    if (parsed.command === 'search') {
      const query = parsed.positionals[0];
      if (!query) throw new Error('Missing search query');
      const documents = await store.search(query, numberFlag(parsed, 'limit', 20), vaultId);
      if (booleanFlag(parsed, 'json')) {
        printJson(io, { query, count: documents.length, documents });
      } else {
        for (const document of documents) printSummary(io, document);
      }
      return 0;
    }

    if (parsed.command === 'read') {
      const id = parsed.positionals[0];
      if (!id) throw new Error('Missing document id');
      const document = await store.read(id, vaultId);
      if (booleanFlag(parsed, 'json')) printJson(io, document);
      else io.stdout(`${document.id}\n${document.title}\n\n${document.content}\n`);
      return 0;
    }

    if (parsed.command === 'create') {
      if (!booleanFlag(parsed, 'allow-write')) {
        throw new Error('create requires --allow-write');
      }
      const content = await readContentFlag(parsed, io);
      const document = await store.create(createInput(parsed, content));
      if (booleanFlag(parsed, 'json')) printJson(io, document);
      else io.stdout(`created ${document.id}\n`);
      return 0;
    }

    if (parsed.command === 'mcp') {
      const server = new KboMcpServer({
        store,
        allowWrite: booleanFlag(parsed, 'allow-write'),
      });
      await runMcpServer(server, io.stdin ?? process.stdin, (line) => io.stdout(line));
      return 0;
    }

    io.stderr(`Unknown command: ${parsed.command}\n\n${HELP}`);
    return 1;
  } catch (error) {
    if (error instanceof SecretStoreError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      return 1;
    }
    if (error instanceof DocumentStoreError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      return 1;
    }
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
