import { useState, type FC } from 'react';
import { useTheme } from '../utils/useTheme';
import type { ThemeMode } from '../utils/uiStore';

type LanguagePreference = 'system' | 'zh-CN' | 'en-US';

const LANGUAGE_STORAGE_KEY = 'kbo-language';

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];

const LANGUAGE_OPTIONS: Array<{ value: LanguagePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en-US', label: 'English' },
];

function readLanguagePreference(): LanguagePreference {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'system' || stored === 'zh-CN' || stored === 'en-US') return stored;
  } catch {
    // Ignore storage failures (private mode, file://, etc.).
  }
  return 'system';
}

export const SettingsPopover: FC = () => {
  const { theme, setTheme } = useTheme();
  const [language, setLanguage] = useState<LanguagePreference>(readLanguagePreference);

  const selectLanguage = (next: LanguagePreference): void => {
    setLanguage(next);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures (private mode, file://, etc.).
    }
  };

  return (
    <div
      role="dialog"
      aria-label="设置"
      className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-line bg-card p-4 text-ink shadow-[0_16px_40px_rgba(0,0,0,0.18)]"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <div className="text-[13px] font-medium text-muted">外观</div>
          <div className="grid grid-cols-3 gap-1.5">
            {THEME_OPTIONS.map((option) => {
              const active = theme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  className={`cursor-pointer rounded-lg px-2 py-1.5 text-xs transition ${
                    active
                      ? 'bg-brand text-on-brand'
                      : 'bg-well text-muted hover:text-ink'
                  }`}
                  onClick={() => setTheme(option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Placeholder slot for the future i18n stage; stores the choice only. */}
        <div className="flex flex-col gap-2">
          <div className="text-[13px] font-medium text-muted">语言</div>
          <div className="grid grid-cols-3 gap-1.5">
            {LANGUAGE_OPTIONS.map((option) => {
              const active = language === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  className={`cursor-pointer rounded-lg px-2 py-1.5 text-xs transition ${
                    active
                      ? 'bg-brand text-on-brand'
                      : 'bg-well text-muted hover:text-ink'
                  }`}
                  onClick={() => selectLanguage(option.value)}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
