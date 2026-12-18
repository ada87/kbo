import { isTauri, tauriInvoke } from '../lib/platform';
import { chordFromKeyboard } from './commands';

const RESERVED_KEYS = ['r', 'p', ',', 'w', 't', 's', 'l'];

/** Browser shortcuts that the webview would otherwise consume before AppShell sees them. */
function isReservedChord(event: KeyboardEvent): boolean {
  if (event.key === 'F1') return true;
  const modifier = event.ctrlKey || event.metaKey;
  if (!modifier) return false;
  const key = event.key.toLowerCase();
  return RESERVED_KEYS.includes(key) || (event.shiftKey && (key === 'p' || key === 'f'));
}

function externalUrl(target: EventTarget | null): string | undefined {
  if (!(target instanceof Element)) return undefined;
  const anchor = target.closest('a[href]');
  const href = anchor?.getAttribute('href')?.trim();
  if (!href || !/^https?:\/\//i.test(href)) return undefined;
  return href;
}

/**
 * Desktop shell bridge for Tauri. Reserved chords are intercepted in the capture
 * phase and forwarded to AppShell; absolute http(s) links open in the OS browser.
 */
export function subscribeShellBridge(listener: (chord: string) => void): () => void {
  if (!isTauri()) return () => undefined;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || !isReservedChord(event)) return;
    const chord = chordFromKeyboard(event);
    if (!chord) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    listener(chord);
  };

  const onClick = (event: MouseEvent): void => {
    const url = externalUrl(event.target);
    if (!url) return;
    event.preventDefault();
    event.stopPropagation();
    void tauriInvoke('open_external', { url }).catch(() => undefined);
  };

  window.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('click', onClick, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('click', onClick, true);
  };
}
