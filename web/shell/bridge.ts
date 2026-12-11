export type ShellBridge = {
  onKey(listener: (chord: string) => void): () => void;
};

export function subscribeShellBridge(listener: (chord: string) => void): () => void {
  const bridge =
    typeof window === 'undefined'
      ? undefined
      : (window.KBO?.shell as ShellBridge | undefined);
  if (!bridge) return () => undefined;
  return bridge.onKey(listener);
}
