import { useState, type ReactElement } from 'react';
import { Input } from '@heroui/react';
import { Button } from 'ehi';
import { isTauri, pickDirectory } from '../utils/platform';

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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Folder path input shared by Setup and Base. The Tauri shell adds a native
 * folder picker; browsers keep manual path entry because they cannot expose
 * absolute filesystem paths to the renderer.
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

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
      <Input
        className="min-w-0 flex-1"
        variant="secondary"
        aria-label={ariaLabel}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        disabled={disabled}
      />
      {desktop ? (
        <Button
          type="button"
          variant="secondary"
          isDisabled={disabled}
          loading={picking}
          loadingText="打开中…"
          onPress={() => void browse()}
        >
          选择文件夹
        </Button>
      ) : null}
    </div>
  );
}
