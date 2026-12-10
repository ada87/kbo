import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { BaseDocumentStore } from '../../vault/base-document-store';
import { DocumentStoreError } from '../../vault/document-store';
import { Assistant } from '../../ai/assistant';
import { AiModelCache } from '../../ai/model-cache';
import { sessionAiKeyStoreFromEnv } from '../../ai/key-store';
import { AiProfileStore } from '../../ai/profile-store';
import { AiSessionStore } from '../../ai/session-store';
import type { AiChatRequest } from '../../ai/types';
import { SecretSession } from '../../secrets/session';
import { AddonsStore } from '../../addons/store';
import { MaterialsService } from '../../materials/service';
import { MaterialsStore } from '../../materials/store';
import { UiPrefsStore } from '../../ui/prefs';
import { dispatchBaseAction } from '../dispatch';
import { BaseService } from '../service';
import { FileBaseStore } from '../store/file/store';

export type BaseHttpServerOptions = {
  root: string;
  host?: string;
  port?: number;
  staticDir?: string;
  /** 设置后，/api/* 需要 cookie 或 Bearer token。 */
  token?: string;
  now?: () => number;
  aiFile?: string;
  aiSessionsDir?: string;
  aiModelsFile?: string;
  uiFile?: string;
  materialsFile?: string;
  addonsFile?: string;
};

export type BaseHttpServer = {
  server: Server;
  port: number;
  service: BaseService;
  secrets: SecretSession;
  close(): Promise<void>;
};

const COOKIE_NAME = 'kbo_token';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 2 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolveBody(body));
    req.on('error', reject);
  });
}

function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return undefined;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function isLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const host = hostHeader.split(':')[0]?.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

function authorized(req: IncomingMessage, token: string | undefined): boolean {
  if (!token) return true;

  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    return safeEqual(header.slice(7).trim(), token);
  }

  const cookie = parseCookie(req.headers.cookie, COOKIE_NAME);
  return cookie !== undefined && safeEqual(cookie, token);
}

function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === `http://${req.headers.host}`;
}

async function serveStatic(
  root: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const requested = pathname === '/' ? '/reader.html' : pathname;
  const absolute = resolve(root, `.${requested}`);

  if (absolute !== root && !absolute.startsWith(`${root}${sep}`)) return false;

  let content: Buffer;
  try {
    content = await readFile(absolute);
  } catch {
    return false;
  }

  res.writeHead(200, {
    'Content-Type': MIME_TYPES[extname(absolute).toLowerCase()] ?? 'application/octet-stream',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });

  if (req.method === 'HEAD') res.end();
  else res.end(content);
  return true;
}

/**
 * Base HTTP contract + optional static UI + optional token auth.
 *
 * GET  /health
 * GET  /api/base
 * POST /api/base { action, payload }
 * GET  /api/docs/vaults
 * GET  /api/docs/recent?limit&vaultId
 * GET  /api/docs/search?q&limit&vaultId
 * GET  /api/docs/read?id&vaultId
 */
export async function createBaseHttpServer(
  options: BaseHttpServerOptions,
): Promise<BaseHttpServer> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 5191;
  const staticDir = options.staticDir ? resolve(options.staticDir) : undefined;

  const store = new FileBaseStore({ root: options.root });
  const service = new BaseService({
    store,
    ...(options.now ? { now: options.now } : {}),
  });
  await service.ensureInitialized();

  const docs = new BaseDocumentStore({ baseRoot: options.root });
  const secrets = new SecretSession();
  const prefs = new UiPrefsStore(options.uiFile ? { path: options.uiFile } : {});
  const addons = new AddonsStore(options.addonsFile ? { path: options.addonsFile } : {});
  const materials = new MaterialsService({
    store: new MaterialsStore(options.materialsFile ? { path: options.materialsFile } : {}),
  });
  const assistant = new Assistant({
    docs,
    keyStore: sessionAiKeyStoreFromEnv(),
    materials,
    addons,
    profileStore: new AiProfileStore(options.aiFile ? { path: options.aiFile } : {}),
    sessionStore: new AiSessionStore(
      options.aiSessionsDir ? { dir: options.aiSessionsDir } : {},
    ),
    modelCache: new AiModelCache(options.aiModelsFile ? { path: options.aiModelsFile } : {}),
  });

  const server = createServer((req, res) => {
    void (async () => {
      try {
        if (!isLocalHost(req.headers.host)) {
          sendJson(res, 403, { error: 'Host not allowed' });
          return;
        }

        const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        const pathname = requestUrl.pathname;

        if (options.token && req.method === 'GET') {
          const provided = requestUrl.searchParams.get('token');
          if (provided !== null) {
            if (!safeEqual(provided, options.token)) {
              sendJson(res, 401, { error: 'Invalid token' });
              return;
            }
            requestUrl.searchParams.delete('token');
            res.writeHead(302, {
              'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(options.token)}; HttpOnly; SameSite=Strict; Path=/`,
              Location: `${requestUrl.pathname}${requestUrl.search}`,
              'Cache-Control': 'no-store',
            });
            res.end();
            return;
          }
        }

        if (req.method === 'GET' && pathname === '/health') {
          sendJson(res, 200, { ok: true, name: 'kbo', version: 1 });
          return;
        }

        if (pathname.startsWith('/api/') && !authorized(req, options.token)) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/base') {
          sendJson(res, 200, await service.snapshot());
          return;
        }

        if (req.method === 'POST' && pathname === '/api/base') {
          if (!sameOrigin(req)) {
            sendJson(res, 403, { error: 'Origin not allowed' });
            return;
          }
          const body = JSON.parse(await readBody(req)) as {
            action?: unknown;
            payload?: unknown;
          };
          const action = typeof body.action === 'string' ? body.action : '';
          const result = await dispatchBaseAction(
            service,
            action,
            body.payload,
            secrets,
            docs,
            assistant,
            prefs,
            materials,
            addons,
            options.root,
          );
          sendJson(res, 200, result === undefined ? null : result);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/ai/chat') {
          if (!sameOrigin(req)) {
            sendJson(res, 403, { error: 'Origin not allowed' });
            return;
          }
          const body = JSON.parse(await readBody(req)) as AiChatRequest;
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-store',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          const controller = new AbortController();
          req.on('close', () => controller.abort());
          try {
            await assistant.streamChat(
              body,
              (event) => {
                if (!res.destroyed && !res.writableEnded) {
                  res.write(`data: ${JSON.stringify(event)}\n\n`);
                }
              },
              controller.signal,
            );
          } catch (error) {
            if (!res.destroyed && !res.writableEnded) {
              res.write(
                `data: ${JSON.stringify({ type: 'error', message: error instanceof Error ? error.message : String(error) })}\n\n`,
              );
            }
          } finally {
            if (!res.destroyed) res.end();
          }
          return;
        }

        if (req.method === 'GET' && pathname === '/api/docs/vaults') {
          sendJson(res, 200, await docs.listVaults());
          return;
        }

        if (req.method === 'GET' && pathname === '/api/docs/recent') {
          const limit = numberParam(requestUrl, 'limit', 20);
          const vaultId = requestUrl.searchParams.get('vaultId') ?? undefined;
          sendJson(res, 200, await docs.listRecent(limit, vaultId));
          return;
        }

        if (req.method === 'GET' && pathname === '/api/docs/search') {
          const query = requestUrl.searchParams.get('q') ?? '';
          const limit = numberParam(requestUrl, 'limit', 20);
          const vaultId = requestUrl.searchParams.get('vaultId') ?? undefined;
          sendJson(res, 200, await docs.search(query, limit, vaultId));
          return;
        }

        if (req.method === 'GET' && pathname === '/api/docs/read') {
          const id = requestUrl.searchParams.get('id') ?? '';
          const vaultId = requestUrl.searchParams.get('vaultId') ?? undefined;
          sendJson(res, 200, await docs.read(id, vaultId));
          return;
        }

        if (pathname === '/api/base' || pathname.startsWith('/api/docs/') || pathname === '/api/ai/chat') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        if (
          staticDir &&
          (req.method === 'GET' || req.method === 'HEAD') &&
          (await serveStatic(staticDir, pathname, req, res))
        ) {
          return;
        }

        sendJson(res, 404, { error: 'Not found' });
      } catch (error) {
        if (error instanceof DocumentStoreError) {
          const status = error.code === 'NOT_FOUND' ? 404 : 400;
          sendJson(res, status, {
            error: error.message,
            code: error.code,
          });
          return;
        }
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolveListen());
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;

  return {
    server,
    port: boundPort,
    service,
    secrets,
    close: async () => {
      await new Promise<void>((resolveClose, reject) => {
        server.close((error) => (error ? reject(error) : resolveClose()));
      });
    },
  };
}

function numberParam(url: URL, name: string, fallback: number): number {
  const raw = url.searchParams.get(name);
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
