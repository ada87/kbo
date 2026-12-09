import path from 'node:path';
import { createBaseHttpServer } from '../src/base/http/server';
import { BaseSyncScheduler } from '../src/base/scheduler';

async function main(): Promise<void> {
  const root = process.env.KBO_BASE_ROOT ?? path.join(process.cwd(), '.kbo');
  const port = Number.parseInt(process.env.KBO_BASE_PORT ?? '5191', 10);
  const passphrase = process.env.KBO_SNAPSHOT_PASSPHRASE;

  const server = await createBaseHttpServer({ root, port });
  const scheduler = new BaseSyncScheduler({
    service: server.service,
    ...(passphrase ? { passphrase } : {}),
    log: (message) => console.log(`[sync] ${message}`),
  });
  await scheduler.start();

  console.log(`[base] listening on http://127.0.0.1:${server.port}`);
  console.log(`[base] root: ${root}`);

  const shutdown = (): void => {
    scheduler.stop();
    void server.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
