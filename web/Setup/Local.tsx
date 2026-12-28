import { useEffect, useState, type FC } from 'react';
import {
  Card,
  Radio,
  RadioGroup,
  Separator,
  Spinner,
  Surface,
  Typography,
} from '@heroui/react';
import { Button } from 'ehi';
import { API, type CoreVaultInspect } from '../utils/api';
import { routeForVault } from '../utils/routing';
import { FolderPicker } from '../components/FolderPicker';
import { Notice } from './Notice';
import { useSetupStore } from './useSetup';

type LocationMode = 'default' | 'custom';

const OPTION_CLASS =
  'flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-left transition-colors data-[selected=true]:border-accent data-[selected=true]:bg-accent-soft data-[hovered=true]:bg-surface-hover data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-focus';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const Local: FC = () => {
  const defaultPath = useSetupStore((state) => state.startup?.defaultCoreVaultPath ?? '');
  const [mode, setMode] = useState<LocationMode>('default');
  const [defaultInfo, setDefaultInfo] = useState<CoreVaultInspect | null>(null);
  const [path, setPath] = useState('');
  const [customInfo, setCustomInfo] = useState<CoreVaultInspect | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!defaultPath) return;
    let cancelled = false;
    void API.coreVaultInspect(defaultPath)
      .then((info) => {
        if (!cancelled) setDefaultInfo(info);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [defaultPath]);

  useEffect(() => {
    if (mode !== 'custom') {
      setDetecting(false);
      return;
    }
    const trimmed = path.trim();
    if (!trimmed) {
      setCustomInfo(null);
      setCustomError(null);
      setDetecting(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setDetecting(true);
      setCustomError(null);
      void API.coreVaultInspect(trimmed)
        .then((info) => {
          if (cancelled) return;
          setCustomInfo(info);
          if (!info.exists) {
            setCustomError('文件夹不存在，请检查路径');
          } else if (!info.isDirectory) {
            setCustomError('该路径不是文件夹');
          } else if (!info.isCoreVault && !info.empty) {
            setCustomError('不能选择已存在内容的文件夹（仅支持空文件夹或包含 corevault 标签的核心库）');
          }
        })
        .catch((caught: unknown) => {
          if (cancelled) return;
          setCustomInfo(null);
          setCustomError(messageOf(caught));
        })
        .finally(() => {
          if (!cancelled) setDetecting(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setDetecting(false);
    };
  }, [mode, path]);

  const setupCoreVault = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await API.coreVaultSetup(mode === 'default' ? undefined : path.trim());
      window.location.assign(routeForVault(result.vaultId, 'reader'));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  const defaultBlocked = Boolean(
    defaultInfo &&
      defaultInfo.exists &&
      (!defaultInfo.isDirectory || (!defaultInfo.empty && !defaultInfo.isCoreVault)),
  );
  const customReady = Boolean(
    customInfo &&
      customInfo.exists &&
      customInfo.isDirectory &&
      (customInfo.empty || customInfo.isCoreVault),
  );
  const canNext = mode === 'default' ? !defaultBlocked : customReady && !detecting;

  return (
    <Card className="w-full max-w-2xl gap-4 p-6">
      <Card.Header className="gap-1">
        <Card.Title>仅本机使用</Card.Title>
        <Card.Description>配置只保存在这台电脑</Card.Description>
      </Card.Header>
      <Separator />
      <Card.Content className="flex flex-col gap-5">
        <Typography weight="medium">选择核心库的位置</Typography>

        <RadioGroup
          aria-label="选择核心库的位置"
          className="w-full gap-3 **:data-[slot=radio]:mt-0"
          name="core-vault-location"
          value={mode}
          variant="secondary"
          onChange={(value) => {
            if (value === 'default' || value === 'custom') {
              setMode(value);
              setError(null);
            }
          }}
        >
          <Radio value="default">
            <Radio.Content className={OPTION_CLASS}>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              <span className="font-medium">默认目录</span>
            </Radio.Content>
          </Radio>
          <Radio value="custom">
            <Radio.Content className={OPTION_CLASS}>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              <span className="font-medium">自定义目录</span>
            </Radio.Content>
          </Radio>
        </RadioGroup>

        {mode === 'custom' ? (
          <Surface variant="secondary" className="flex flex-col gap-3 rounded-2xl p-4">
            <FolderPicker
              value={path}
              onChange={(next) => {
                setPath(next);
                setCustomInfo(null);
                setCustomError(null);
              }}
              onError={(message) => setCustomError(message)}
              ariaLabel="核心库文件夹路径"
              placeholder="例如 D:\KBO\main"
              disabled={busy}
            />
            {detecting ? (
              <div className="flex items-center gap-2">
                <Spinner size="sm" />
                <Typography type="body-sm" color="muted">
                  正在检测文件夹…
                </Typography>
              </div>
            ) : customError ? (
              <Notice tone="danger">{customError}</Notice>
            ) : null}
          </Surface>
        ) : defaultBlocked ? (
          <Notice tone="danger">默认目录已有其它内容，不能使用。请改用自定义目录。</Notice>
        ) : null}

        {error ? <Notice tone="danger">{error}</Notice> : null}

        <div className="flex justify-end">
          <Button
            variant="primary"
            type="button"
            isDisabled={busy || !canNext}
            loading={busy}
            loadingText="处理中…"
            onPress={() => void setupCoreVault()}
          >
            下一步
          </Button>
        </div>
      </Card.Content>
    </Card>
  );
};
