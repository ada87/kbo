import type { OpenMode, UiPrefs } from '../../src/ui/prefs';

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

export type StartupTarget = 'welcome' | 'base' | 'vault';

/**
 * Startup decision: last vault wins; otherwise an existing library opens Base,
 * and a machine with no vaults lands in Welcome.
 */
export function startupTarget(state: {
  lastVaultId?: string;
  vaultCount: number;
}): StartupTarget {
  if (state.lastVaultId) return 'vault';
  return state.vaultCount > 0 ? 'base' : 'welcome';
}
