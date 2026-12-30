import { Fragment, useState, type ReactElement } from 'react';
import { FolderOpenIcon } from '@heroicons/react/24/outline';
import { Button, InputGroup } from '@heroui/react';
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

const SPINNER_CLASS =
  'size-3.5 shrink-0 animate-spin rounded-full border-2 border-line border-t-brand';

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
  placeholder = '点击选择文件夹',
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

  const openPicker = (): void => {
    if (disabled || picking) return;
    if (desktop) {
      void browse();
    } else {
      setBrowsing(true);
    }
  };

  const selectFromBrowser = (selected: string): void => {
    onChange(selected);
    onPicked?.(selected);
    setBrowsing(false);
  };

  return <Fragment>
    <InputGroup.Root
      variant="secondary"
      fullWidth
      isDisabled={disabled}
      className={desktop ? undefined : 'cursor-pointer'}
      onClick={desktop ? undefined : openPicker}
    >
      {/* <InputGroup.Prefix>
          <FolderOpenIcon
            className={`size-4 shrink-0 ${value ? 'text-brand' : 'text-muted/70'}`}
          />
        </InputGroup.Prefix> */}
      <InputGroup.Input
        aria-label={ariaLabel}
        value={value}
        readOnly={!desktop}
        title={value || undefined}
        placeholder={desktop ? placeholder : '未选择文件夹'}
        disabled={disabled}
        onChange={desktop ? (event) => onChange(event.target.value) : undefined}
        onBlur={desktop ? onBlur : undefined}
      />
      <InputGroup.Suffix
        className="pr-0"
        onClick={(event) => event.stopPropagation()}
      >
        <Button
          size="sm"
          // variant="ghost"
          isDisabled={disabled || picking}
          className="rounded-field"
          onPress={openPicker}
          
        >
          {picking ? (
            <Fragment>
              <span className={SPINNER_CLASS} />
              打开中…
            </Fragment>
          ) : (
            <Fragment>
              <FolderOpenIcon className="size-4" />
              选择文件夹
            </Fragment>
          )}
        </Button>
      </InputGroup.Suffix>
    </InputGroup.Root>
    {desktop ? null : (
      <FolderBrowserDialog
        open={browsing}
        title={title}
        onClose={() => setBrowsing(false)}
        onSelect={selectFromBrowser}
      />
    )}
  </Fragment>
}
