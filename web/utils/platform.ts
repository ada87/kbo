type TauriWindow = Window & { __TAURI_INTERNALS__?: unknown };

/** True when the renderer runs inside the Tauri desktop shell. */
export function isTauri(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as TauriWindow).__TAURI_INTERNALS__ === 'object';
}

/** Calls a Tauri command. Loaded lazily so browser paths never touch the Tauri API bundle. */
export async function tauriInvoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

/** Opens the native folder picker in the Tauri shell. Web has no absolute-path picker. */
export async function pickDirectory(title = '选择文件夹'): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({ directory: true, multiple: false, title });
  return typeof selected === 'string' ? selected : null;
}

/** Subscribes to a Tauri event; resolves to an unsubscribe function. */
export async function tauriListen<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, (envelope) => handler(envelope.payload));
}

/** Window controls. No-ops outside the Tauri desktop shell. */
export async function minimizeWindow(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().toggleMaximize();
}

export async function closeWindow(): Promise<void> {
  if (!isTauri()) {
    window.close();
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().close();
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().isMaximized();
}
