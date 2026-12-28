import { useEffect, useState, type FC, type SVGProps } from 'react';
import { Popover, Typography } from '@heroui/react';
import { Button, ToggleButtonGroup } from 'ehi';
import { Cog6ToothIcon } from '@heroicons/react/24/outline';
import {
  closeWindow,
  isTauri,
  isWindowMaximized,
  minimizeWindow,
  toggleMaximizeWindow,
} from '../utils/platform';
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

const isThemeMode = (value: unknown): value is ThemeMode =>
  value === 'system' || value === 'light' || value === 'dark';

const isLanguagePreference = (value: unknown): value is LanguagePreference =>
  value === 'system' || value === 'zh-CN' || value === 'en-US';

const MinimizeIcon: FC<SVGProps<SVGSVGElement>> = (props) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" {...props}>
    <path d="M3 8h10" />
  </svg>
);

const MaximizeIcon: FC<SVGProps<SVGSVGElement>> = (props) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" {...props}>
    <rect x="3.5" y="3.5" width="9" height="9" rx="1" />
  </svg>
);

const RestoreIcon: FC<SVGProps<SVGSVGElement>> = (props) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" {...props}>
    <path d="M5.5 4.5V4a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-.5" />
    <rect x="3.5" y="5.5" width="7" height="7" rx="1" />
  </svg>
);

const CloseIcon: FC<SVGProps<SVGSVGElement>> = (props) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" {...props}>
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
  </svg>
);

const CONTROL_CLASS =
  'h-8 w-8 rounded-none text-muted hover:bg-surface hover:text-foreground active:transform-none';

const SettingsPopover: FC = () => {
  const theme = useSettingStore((state) => state.theme);
  const setTheme = useSettingStore((state) => state.setTheme);
  const language = useSettingStore((state) => state.language);
  const setLanguage = useSettingStore((state) => state.setLanguage);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Typography type="body-xs" color="muted" weight="medium">
          外观
        </Typography>
        <ToggleButtonGroup
          aria-label="外观"
          disallowEmptySelection
          fullWidth
          isDetached
          size="sm"
          value={theme}
          onChange={(value) => {
            if (isThemeMode(value)) setTheme(value);
          }}
          options={THEME_OPTIONS}
        />
      </div>

      {/* Placeholder slot for the future i18n stage; stores the choice only. */}
      <div className="flex flex-col gap-2">
        <Typography type="body-xs" color="muted" weight="medium">
          语言
        </Typography>
        <ToggleButtonGroup
          aria-label="语言"
          disallowEmptySelection
          fullWidth
          isDetached
          size="sm"
          value={language}
          onChange={(value) => {
            if (isLanguagePreference(value)) setLanguage(value);
          }}
          options={LANGUAGE_OPTIONS}
        />
      </div>
    </div>
  );
};

/** Viewport-anchored window controls shared by every page. */
export const WindowTool: FC = () => {
  // const desktop = isTauri();
  const desktop = true;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const sync = (): void => {
      void isWindowMaximized().then((value) => {
        if (active) setMaximized(value);
      });
    };
    sync();
    window.addEventListener('resize', sync);
    return () => {
      active = false;
      window.removeEventListener('resize', sync);
    };
  }, []);

  return (
    <div className="fixed right-0 top-0 z-50 flex items-center">
      <Popover>
        <Button
          isIconOnly
          variant="ghost"
          aria-label="设置"
          icon={Cog6ToothIcon}
          className={CONTROL_CLASS}
        />
        <Popover.Content placement="bottom" offset={8} className="w-72">
          <Popover.Dialog aria-label="设置">
            <SettingsPopover />
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
      {desktop ? (
        <>
          <Button
            isIconOnly
            variant="ghost"
            aria-label="最小化"
            icon={MinimizeIcon}
            className={CONTROL_CLASS}
            onPress={() => void minimizeWindow()}
          />
          <Button
            isIconOnly
            variant="ghost"
            aria-label={maximized ? '还原' : '最大化'}
            icon={maximized ? RestoreIcon : MaximizeIcon}
            className={CONTROL_CLASS}
            onPress={() => void toggleMaximizeWindow()}
          />
          <Button
            isIconOnly
            variant="ghost"
            aria-label="关闭"
            icon={CloseIcon}
            className={`${CONTROL_CLASS} hover:bg-danger hover:text-on-brand`}
            onPress={() => void closeWindow()}
          />
        </>
      ) : null}
    </div>
  );
};
