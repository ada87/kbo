import path from 'node:path';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  BrowserWindow,
  app,
  ipcMain,
  net,
  protocol,
  shell,
} from 'electron';
import { Assistant } from '../../src/ai/assistant';
import type { AiChatRequest } from '../../src/ai/types';
import { ElectronAiKeyStore } from './ai-key-store';
import { AddonsStore } from '../../src/addons/store';
import { dispatchBaseAction } from '../../src/base/dispatch';
import { BaseSyncScheduler } from '../../src/base/scheduler';
import { BaseService } from '../../src/base/service';
import { FileBaseStore } from '../../src/base/store/file/store';
import { MaterialsService } from '../../src/materials/service';
import { SecretSession } from '../../src/secrets/session';
import { BaseDocumentStore } from '../../src/vault/base-document-store';
import { UiPrefsStore } from '../../src/ui/prefs';
import { defaultBaseRoot } from '../../src/paths';
import {
  forgetPassphrase,
  recallPassphrase,
  rememberPassphrase,
} from './remember';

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
let assistant: Assistant | undefined;
let mainWindow: BrowserWindow | undefined;
let quitting = false;
const activeChats = new Map<string, AbortController>();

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
  return process.env.KBO_BASE_ROOT?.trim() || defaultBaseRoot();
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
  const icon = path.resolve(__dirname, '..', 'assets', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 800,
    frame: false,
    resizable: false,
    show: !smoke,
    backgroundColor: '#121417',
    title: 'KBO',
    autoHideMenuBar: true,
    ...(existsSync(icon) ? { icon } : {}),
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

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const modifier = input.control || input.meta;
    const key = input.key.toLowerCase();
    const reserved =
      (modifier &&
        ['r', 'p', ',', 'w', 't', 's', 'l'].includes(key)) ||
      (modifier && input.shift && ['p', 'f'].includes(key)) ||
      input.key === 'F1';

    if (!reserved) return;

    const parts: string[] = [];
    if (modifier) parts.push('Ctrl');
    if (input.alt) parts.push('Alt');
    if (input.shift) parts.push('Shift');
    parts.push(
      input.key === ' '
        ? 'Space'
        : input.key.length === 1
          ? input.key.toUpperCase()
          : input.key,
    );

    event.preventDefault();
    mainWindow?.webContents.send('shell:key', parts.join('+'));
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
    if (!adminBody.includes('Devices') || !adminBody.includes('Doctor')) {
      throw new Error(
        `Desktop smoke failed: Base page did not render (${adminBody.slice(0, 160)})`,
      );
    }
    console.log(`[kbo] secrets card: ${adminBody.includes('Secrets') ? 'on' : 'off'}`);

    await mainWindow.loadURL('app://kbo/welcome.html');
    await new Promise((resolve) => setTimeout(resolve, 900));
    const welcomeBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!welcomeBody.includes('使用个人仓库同步')) {
      throw new Error(
        `Desktop smoke failed: welcome page did not render (${welcomeBody.slice(0, 160)})`,
      );
    }
    console.log('[kbo] welcome page: ok');

    const aiBridge = (await mainWindow.webContents.executeJavaScript(
      'typeof window.kboAi',
    )) as string;
    if (aiBridge !== 'object') {
      throw new Error('Desktop smoke failed: AI preload bridge is missing');
    }

    await mainWindow.loadURL('app://kbo/assistant.html');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const assistantBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!assistantBody.includes('KBO') || !assistantBody.includes('Assistant')) {
      throw new Error(
        `Desktop smoke failed: assistant page did not render (${assistantBody.slice(0, 160)})`,
      );
    }

    const shellBridge = (await mainWindow.webContents.executeJavaScript(
      'typeof window.kboShell',
    )) as string;
    if (shellBridge !== 'object') {
      throw new Error('Desktop smoke failed: shell preload bridge is missing');
    }

    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'L',
      modifiers: ['control'],
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const activeTag = (await mainWindow.webContents.executeJavaScript(
      'document.activeElement?.tagName',
    )) as string;
    if (activeTag !== 'TEXTAREA') {
      throw new Error(`Desktop smoke failed: Ctrl+L did not focus the composer (${activeTag})`);
    }

    await mainWindow.webContents.executeJavaScript(`(() => {
      const textarea = document.querySelector('textarea');
      if (!textarea) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(textarea, 'smoke draft');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'N',
      modifiers: ['control', 'alt'],
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const draftValue = (await mainWindow.webContents.executeJavaScript(
      'document.querySelector("textarea")?.value',
    )) as string;
    if (draftValue !== '') {
      throw new Error('Desktop smoke failed: Ctrl+Alt+N did not start a new chat');
    }

    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'R',
      modifiers: ['control'],
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const switcherBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!switcherBody.includes('Switch Vault')) {
      throw new Error('Desktop smoke failed: Ctrl+R did not open the vault switcher');
    }

    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'Escape',
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: ',',
      modifiers: ['control'],
    });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const settingsBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!settingsBody.includes('Vault 打开方式')) {
      throw new Error('Desktop smoke failed: Ctrl+, did not open settings');
    }
    if (!settingsBody.includes('附功能') || !settingsBody.includes('普通资料')) {
      throw new Error('Desktop smoke failed: settings is missing the add-ons section');
    }
    const materialsPanel = (await mainWindow.webContents.executeJavaScript(
      'Boolean(document.querySelector(".kbo-shell-form"))',
    )) as boolean;
    console.log(`[kbo] materials panel: ${materialsPanel ? 'on' : 'off'}`);

    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'Escape',
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'P',
      modifiers: ['control', 'shift'],
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const paletteBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!paletteBody.includes('Command Palette')) {
      throw new Error('Desktop smoke failed: Ctrl+Shift+P did not open the palette');
    }

    mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'P',
      modifiers: ['control'],
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const quickBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!quickBody.includes('Quick Open')) {
      throw new Error('Desktop smoke failed: Ctrl+P did not open Quick Open');
    }

    mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'F',
      modifiers: ['control', 'shift'],
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const searchBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!searchBody.includes('Search All Vaults')) {
      throw new Error('Desktop smoke failed: Ctrl+Shift+F did not open global search');
    }

    mainWindow.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'K',
      modifiers: ['control'],
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    mainWindow.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: 'S',
      modifiers: ['control'],
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const shortcutsBody = (await mainWindow.webContents.executeJavaScript(
      'document.body.innerText',
    )) as string;
    if (!shortcutsBody.includes('Keyboard Shortcuts')) {
      throw new Error('Desktop smoke failed: Ctrl+K Ctrl+S did not open shortcut settings');
    }

    console.log('[kbo] desktop smoke: ok');
    app.quit();
  }
}

async function start(): Promise<void> {
  const root = resolveBaseRoot();
  const staticDir = resolveStaticDir();

  const store = new FileBaseStore({ root });
  service = new BaseService({ store });
  secrets = new SecretSession();
  const remembered = await recallPassphrase();
  if (remembered) {
    try {
      await secrets.unlock(remembered);
      console.log('[kbo] secrets: unlocked from OS credential store');
    } catch {
      await forgetPassphrase();
    }
  }
  const docs = new BaseDocumentStore({ baseRoot: root });
  const prefs = new UiPrefsStore();
  const addons = new AddonsStore();
  const materials = new MaterialsService();
  assistant = new Assistant({ docs, keyStore: new ElectronAiKeyStore(), materials, addons });
  await service.ensureInitialized();

  scheduler = new BaseSyncScheduler({
    service,
    passphrase: async () => secrets?.current(),
    log: (message) => console.log(`[sync] ${message}`),
  });
  await scheduler.start();

  ipcMain.handle('base:call', async (_event, action: unknown, payload: unknown) => {
    if (typeof action !== 'string') {
      throw new Error('Invalid Base action');
    }
    const result = await dispatchBaseAction(
      service!,
      action,
      payload,
      secrets,
      docs,
      assistant,
      prefs,
      materials,
      addons,
      root,
    );

    if (action === 'secretInit' || action === 'secretUnlock') {
      const body = payload as { passphrase?: unknown; remember?: unknown };
      if (typeof body?.passphrase === 'string' && body.remember === true) {
        await rememberPassphrase(body.passphrase).catch((error: unknown) => {
          console.error(
            `[kbo] failed to remember device password: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }
    }
    if (action === 'secretLock') {
      await forgetPassphrase().catch((error: unknown) => {
        console.error(
          `[kbo] failed to forget device password: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
    if (action === 'secureDisable' || action === 'secureChangePassphrase') {
      await forgetPassphrase().catch((error: unknown) => {
        console.error(
          `[kbo] failed to forget device password: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
    return result;
  });

  ipcMain.handle('ai:start', (event, request: unknown) => {
    if (!assistant) throw new Error('AI assistant is not ready');
    const requestId = randomUUID();
    const controller = new AbortController();
    activeChats.set(requestId, controller);
    void assistant
      .streamChat(
        request as AiChatRequest,
        (aiEvent) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('ai:event', { requestId, event: aiEvent });
          }
        },
        controller.signal,
      )
      .catch((error: unknown) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('ai:event', {
            requestId,
            event: {
              type: 'error',
              message: error instanceof Error ? error.message : String(error),
            },
          });
        }
      })
      .finally(() => {
        activeChats.delete(requestId);
      });
    return { requestId };
  });

  ipcMain.handle('ai:stop', (_event, requestId: unknown) => {
    if (typeof requestId !== 'string') return false;
    activeChats.get(requestId)?.abort();
    return true;
  });

  protocol.handle('app', (request) => serveAsset(staticDir, request));

  console.log(`[kbo] root: ${root}`);
  console.log(`[kbo] ui: ${staticDir}`);

  await openWindow();
}

async function shutdown(): Promise<void> {
  scheduler?.stop();
  scheduler = undefined;
  for (const controller of activeChats.values()) controller.abort();
  activeChats.clear();
  ipcMain.removeHandler('base:call');
  ipcMain.removeHandler('ai:start');
  ipcMain.removeHandler('ai:stop');
  service = undefined;
  secrets = undefined;
  assistant = undefined;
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
