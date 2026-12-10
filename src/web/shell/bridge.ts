export type ShellBridge = {
  onKey(listener: (chord: string) => void): () => void;
};

declare global {
  interface Window {
    kboShell?: ShellBridge;
  }
}

export function subscribeShellBridge(listener: (chord: string) => void): () => void {
  if (typeof window === 'undefined' || !window.kboShell) return () => undefined;
  return window.kboShell.onKey(listener);
}
