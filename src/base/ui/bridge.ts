import type { Send } from './type';

export type BaseBridge = {
  call(action: string, payload?: unknown): Promise<unknown>;
};

export function baseBridge(): BaseBridge | undefined {
  return typeof window === 'undefined' ? undefined : (window.KBO?.base as BaseBridge | undefined);
}

/** Electron transport: every action goes through the preload IPC bridge. */
export function ipcSend(bridge: BaseBridge): Send {
  return <T>(action: string, payload?: unknown): Promise<T> =>
    bridge.call(action, payload) as Promise<T>;
}
