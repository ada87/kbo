import { useEffect } from 'react';
import { applyTheme, THEME_STORAGE_KEY, useUiStore, type ThemeMode } from './ui-store';

export function useTheme(): {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  cycleTheme: () => void;
} {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage failures (private mode, file://, etc.).
    }
  }, [theme]);

  return {
    theme,
    setTheme,
    cycleTheme: () =>
      setTheme(theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system'),
  };
}
