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

/** Subscribes to a Tauri event; resolves to an unsubscribe function. */
export async function tauriListen<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, (envelope) => handler(envelope.payload));
}
