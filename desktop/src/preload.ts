import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('kboBase', {
  call: (action: string, payload?: unknown): Promise<unknown> =>
    ipcRenderer.invoke('base:call', action, payload),
});

contextBridge.exposeInMainWorld('kboAi', {
  start: (request: unknown): Promise<{ requestId: string }> =>
    ipcRenderer.invoke('ai:start', request),
  stop: (requestId: string): Promise<boolean> =>
    ipcRenderer.invoke('ai:stop', requestId),
  onEvent: (listener: (payload: unknown) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown): void => listener(payload);
    ipcRenderer.on('ai:event', handler);
    return () => ipcRenderer.removeListener('ai:event', handler);
  },
});

contextBridge.exposeInMainWorld('kboShell', {
  onKey: (listener: (chord: string) => void): (() => void) => {
    const handler = (_event: unknown, chord: unknown): void => {
      if (typeof chord === 'string') listener(chord);
    };
    ipcRenderer.on('shell:key', handler);
    return () => ipcRenderer.removeListener('shell:key', handler);
  },
});
