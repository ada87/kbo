/**
 * Single preload bridge. Electron exposes one `window.KBO` object; each
 * consumer casts the slice it needs.
 */
declare global {
  interface Window {
    KBO?: {
      base?: unknown;
      ai?: unknown;
      shell?: unknown;
    };
  }
}

export {};
