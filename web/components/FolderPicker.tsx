import { useState, type ReactElement } from 'react';
import { FolderOpenIcon } from '@heroicons/react/24/outline';
import { isTauri, pickDirectory } from '../utils/platform';
import { FolderBrowserDialog } from './FolderBrowserDialog';

type FolderPickerProps = {
  value: string;
  onChange: (value: string) => void;
  onPicked?: (path: string) => void;
  onError?: (message: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  title?: string;
};

const FIELD_CLASS =
  'flex h-10 min-w-0 flex-1 items-center gap-2 rounded-lg border border-edge/70 bg-well/45 px-3 transition-colors focus-within:border-brand focus-within:bg-elevated focus-within:ring-2 focus-within:ring-brand/15';

const INPUT_CLASS =
  'min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted/80 disabled:cursor-not-allowed';

const PICK_BUTTON_CLASS =
  'inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-edge/70 bg-card px-3.5 text-sm font-medium text-ink shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition-colors hover:bg-well focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:pointer-events-none disabled:opacity-50';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Folder path input shared by Setup and Base. The Tauri shell uses the native
 * folder picker; browsers browse folders through the local API and never edit
 * the path by hand.
 */
export function FolderPicker({
  value,
  onChange,
  onPicked,
  onError,
  onBlur,
  placeholder = '例如 D:\\KBO\\main',
  ariaLabel = '文件夹路径',
  disabled = false,
  title = '选择文件夹',
}: FolderPickerProps): ReactElement {
  const desktop = isTauri();
  const [picking, setPicking] = useState(false);
  const [browsing, setBrowsing] = useState(false);

  const browse = async (): Promise<void> => {
    if (!desktop || picking || disabled) return;
    setPicking(true);
    try {
      const selected = await pickDirectory(title);
      if (selected) {
        onChange(selected);
        onPicked?.(selected);
      }
    } catch (caught) {
      onError?.(messageOf(caught));
    } finally {
      setPicking(false);
    }
  };

  const selectFromBrowser = (selected: string): void => {
    onChange(selected);
    onPicked?.(selected);
    setBrowsing(false);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
      <div className={FIELD_CLASS}>
        <FolderOpenIcon className={`size-4 shrink-0 ${value ? 'text-brand' : 'text-muted/70'}`} />
        <input
          className={INPUT_CLASS}
          aria-label={ariaLabel}
          value={value}
          readOnly={!desktop}
          title={value || undefined}
          placeholder={desktop ? placeholder : '未选择文件夹'}
          disabled={disabled}
          onChange={desktop ? (event) => onChange(event.target.value) : undefined}
          onBlur={desktop ? onBlur : undefined}
        />
      </div>
      <button
        type="button"
        className={PICK_BUTTON_CLASS}
        disabled={disabled || picking}
        onClick={() => {
          if (desktop) {
            void browse();
          } else {
            setBrowsing(true);
          }
        }}
      >
        {picking ? (
          <span className="size-3.5 animate-spin rounded-full border-2 border-line border-t-brand" />
        ) : (
          <FolderOpenIcon className="size-4 text-muted" />
        )}
        {picking ? '打开中…' : '选择文件夹'}
      </button>
      {desktop ? null : (
        <FolderBrowserDialog
          open={browsing}
          title={title}
          onClose={() => setBrowsing(false)}
          onSelect={selectFromBrowser}
        />
      )}
    </div>
  );
}
