import type { OpenMode, UiPrefs } from '../../ui/prefs';

export function isMobileUserAgent(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
}

export function defaultOpenMode(mobile: boolean): OpenMode {
  return mobile ? 'reader' : 'agent';
}

export function openModeFor(
  vaultId: string,
  prefs: Pick<UiPrefs, 'vaultModes'> | undefined,
  mobile: boolean,
): OpenMode {
  return prefs?.vaultModes[vaultId] ?? defaultOpenMode(mobile);
}

export function routeForVault(vaultId: string, mode: OpenMode): string {
  const query = `vault=${encodeURIComponent(vaultId)}`;
  if (mode === 'agent') return `/assistant.html?${query}`;
  if (mode === 'workspace') return `/workspace.html?${query}`;
  return `/reader.html?${query}`;
}
