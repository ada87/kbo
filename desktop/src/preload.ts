import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('kboBase', {
  call: (action: string, payload?: unknown): Promise<unknown> =>
    ipcRenderer.invoke('base:call', action, payload),
});
