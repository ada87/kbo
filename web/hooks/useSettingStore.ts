import { create } from 'zustand';

export type ThemeMode = 'system' | 'light' | 'dark';
export type LanguagePreference = 'system' | 'zh-CN' | 'en-US';

export const THEME_STORAGE_KEY = 'kbo-theme';
export const LANGUAGE_STORAGE_KEY = 'kbo-language';

type SettingState = {
  theme: ThemeMode;
  language: LanguagePreference;
  setTheme: (theme: ThemeMode) => void;
  setLanguage: (language: LanguagePreference) => void;
  cycleTheme: () => void;
};

function isThemeMode(value: string | null): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isLanguagePreference(value: string | null): value is LanguagePreference {
  return value === 'system' || value === 'zh-CN' || value === 'en-US';
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Ignore storage failures (private mode, file://, etc.).
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage failures (private mode, file://, etc.).
  }
}

function readStoredTheme(): ThemeMode {
  const stored = readStorage(THEME_STORAGE_KEY);
  return isThemeMode(stored) ? stored : 'system';
}

function readStoredLanguage(): LanguagePreference {
  const stored = readStorage(LANGUAGE_STORAGE_KEY);
  return isLanguagePreference(stored) ? stored : 'system';
}

function resolveTheme(theme: ThemeMode): 'light' | 'dark' {
  if (theme !== 'system') return theme;
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(theme: ThemeMode): void {
  document.documentElement.dataset.theme = resolveTheme(theme);
}

/** UI preferences shared by Setup, Reader, Base and AI pages. Never hold secrets here. */
export const useSettingStore = create<SettingState>((set, get) => ({
  theme: readStoredTheme(),
  language: readStoredLanguage(),
  setTheme: (theme) => {
    applyTheme(theme);
    writeStorage(THEME_STORAGE_KEY, theme);
    set({ theme });
  },
  setLanguage: (language) => {
    writeStorage(LANGUAGE_STORAGE_KEY, language);
    set({ language });
  },
  cycleTheme: () => {
    const { theme, setTheme } = get();
    setTheme(theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system');
  },
}));

// Apply before the first paint so a dark-theme user does not see a light flash.
if (typeof document !== 'undefined') applyTheme(useSettingStore.getState().theme);

// Keep open windows and HeroUI tokens in sync with system theme changes.
if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (useSettingStore.getState().theme === 'system') applyTheme('system');
  });
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY && isThemeMode(event.newValue)) {
      applyTheme(event.newValue);
      useSettingStore.setState({ theme: event.newValue });
    } else if (event.key === LANGUAGE_STORAGE_KEY && isLanguagePreference(event.newValue)) {
      useSettingStore.setState({ language: event.newValue });
    }
  });
}
