import type { FC } from 'react';
import {
  useSettingStore,
  type LanguagePreference,
  type ThemeMode,
} from '../hooks/useSettingStore';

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

export const SettingsPopover: FC = () => {
  const theme = useSettingStore((state) => state.theme);
  const setTheme = useSettingStore((state) => state.setTheme);
  const language = useSettingStore((state) => state.language);
  const setLanguage = useSettingStore((state) => state.setLanguage);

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
                  onClick={() => setLanguage(option.value)}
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
