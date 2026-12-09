import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BrowserWindow,
  app,
  ipcMain,
  net,
  protocol,
  shell,
} from 'electron';
import { dispatchBaseAction } from '../../src/base/dispatch';
import { BaseSyncScheduler } from '../../src/base/scheduler';
import { BaseService } from '../../src/base/service';
import { FileBaseStore } from '../../src/base/store/file/store';
import { SecretSession } from '../../src/secrets/session';
import { BaseDocumentStore } from '../../src/vault/base-document-store';

const squirrelStartup = require('electron-squirrel-startup') as boolean;
if (squirrelStartup) app.quit();

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

app.setAppUserModelId('com.xdnote.kbo');

let service: BaseService | undefined;
let scheduler: BaseSyncScheduler | undefined;
let secrets: SecretSession | undefined;
let mainWindow: BrowserWindow | undefined;
let quitting = false;

const smoke = process.env.KBO_DESKTOP_SMOKE === '1';

function resolveStaticDir(): string {
  return (
    process.env.KBO_STATIC_DIR?.trim() ||
    (app.isPackaged
      ? path.join(process.resourcesPath, 'dist')
      : path.resolve(__dirname, '..', '..', 'dist'))
  );
}

function resolveBaseRoot(): string {
  return (
    process.env.KBO_BASE_ROOT?.trim() ||
    path.join(app.getPath('userData'), 'base')
  );
}

function serveAsset(staticDir: string, request: Request): Promise<Response> {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(request.url).pathname);
  } catch {
    return Promise.resolve(new Response('Bad request', { status: 400 }));
  }
  if (pathname === '/') pathname = '/reader.html';

  const target = path.resolve(staticDir, `.${pathname}`);
  if (target !== staticDir && !target.startsWith(`${staticDir}${path.sep}`)) {
    return Promise.resolve(new Response('Not found', { status: 404 }));
  }

  return net
    .fetch(pathToFileURL(target).toString())
    .catch(() => new Response('Not found', { status: 404 }));
}

async function openWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    show: !smoke,
    backgroundColor: '#f4f6f8',
    title: 'KBO',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`[kbo] preload error: ${preloadPath}: ${error.message}`);
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://')) event.preventDefault();
  });

  mainWindow.on('closed', () => {
    mainWindow = undefined;
  });

  await mainWindow.loadURL('app://kbo/reader.html');

  if (smoke) {
    const deadline = Date.now() + 10_000;
    let body = '';

    while (Date.now() < deadline) {
      body = (await mainWindow.webContents.executeJavaScript(
        'document.body.innerText',
      )) as string;

      if (body.includes('Devices') && body.includes('Doctor')) break;
      if (body.includes('KBO') && body.includes('Own your knowledge base')) break;
      if (body.includes('Failed to load Base')) {
        throw new Error(`Desktop smoke failed: ${body}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    if (!body.includes('KBO')) {
      throw new Error(
        `Desktop smoke failed: UI did not finish loading (${body.slice(0, 120)})`,
      );
    }

    const bridge = (await mainWindow.webContents.executeJavaScript(
      'typeof window.kboBase',
    )) as string;
    console.log(`[kbo] bridge: ${bridge}`);
    if (bridge !== 'object') {
      throw new Error('Desktop smoke failed: preload bridge is missing');
    }

    await new Promise((resolve) => setTimeout(resolve, 1500));
    const docCount = (await mainWindow.webContents.executeJavaScript(
      'document.querySelectorAll(".doc-item").length',
    )) as number;
    console.log(`[kbo] reader documents: ${docCount}`);
    if (docCount === 0) {
      throw new Error('Desktop smoke failed: reader did not load documents');
    }

    await mainWindow.loadURL('app://kbo/base.html');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const adminBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!adminBody.includes('Secrets')) {
      throw new Error(
        `Desktop smoke failed: Base page missing Secrets (${adminBody.slice(0, 160)})`,
      );
    }

    console.log('[kbo] desktop smoke: ok');
    app.quit();
  }
}

async function start(): Promise<void> {
  const root = resolveBaseRoot();
  const staticDir = resolveStaticDir();
  const passphrase = process.env.KBO_SNAPSHOT_PASSPHRASE?.trim();

  const store = new FileBaseStore({ root });
  service = new BaseService({ store });
  secrets = new SecretSession();
  const docs = new BaseDocumentStore({ baseRoot: root });
  await service.ensureInitialized();

  scheduler = new BaseSyncScheduler({
    service,
    ...(passphrase ? { passphrase } : {}),
    log: (message) => console.log(`[sync] ${message}`),
  });
  await scheduler.start();

  ipcMain.handle('base:call', (_event, action: unknown, payload: unknown) => {
    if (typeof action !== 'string') {
      throw new Error('Invalid Base action');
    }
    return dispatchBaseAction(service!, action, payload, secrets, docs);
  });

  protocol.handle('app', (request) => serveAsset(staticDir, request));

  console.log(`[kbo] root: ${root}`);
  console.log(`[kbo] ui: ${staticDir}`);

  await openWindow();
}

async function shutdown(): Promise<void> {
  scheduler?.stop();
  scheduler = undefined;
  ipcMain.removeHandler('base:call');
  service = undefined;
  secrets = undefined;
}

const hasLock = app.requestSingleInstanceLock();

if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(start).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (smoke) {
      console.error(`[kbo] desktop smoke failed: ${message}`);
      app.exit(1);
      return;
    }
    console.error(message);
    app.quit();
  });

  app.on('activate', () => {
    if (mainWindow || !service) return;
    void openWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    void shutdown().finally(() => app.exit(0));
  });
}
