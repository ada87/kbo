import { create } from 'zustand';

export type ThemeMode = 'system' | 'light' | 'dark';

export const THEME_STORAGE_KEY = 'kbo-theme';

type UiState = {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
};

function isThemeMode(value: string | null): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function readStoredTheme(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemeMode(stored)) return stored;
  } catch {
    // Ignore storage failures (private mode, file://, etc.).
  }
  return 'system';
}

export function applyTheme(theme: ThemeMode): void {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** UI preferences shared by the reader and the Base pages. Never hold secrets here. */
export const useUiStore = create<UiState>((set) => ({
  theme: readStoredTheme(),
  setTheme: (theme) => set({ theme }),
}));

// Apply before the first paint so a dark-theme user does not see a light flash.
if (typeof document !== 'undefined') applyTheme(useUiStore.getState().theme);

// Keep the reader and Base windows in sync when they are open side by side.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY && isThemeMode(event.newValue)) {
      useUiStore.getState().setTheme(event.newValue);
    }
  });
}
