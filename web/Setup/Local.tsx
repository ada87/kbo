import { useEffect, useState, type FC, type ReactNode } from 'react';
import { Card, Radio, RadioGroup, Separator,Typography } from '@heroui/react';
import { ExclamationTriangleIcon, FolderOpenIcon, HomeModernIcon } from '@heroicons/react/24/outline';
import { API, type CoreVaultInspect } from '../utils/api';
import { routeForVault } from '../utils/routing';
import { FolderPicker } from '../components/FolderPicker';
import { useSetupStore } from './useSetup';
import { Page } from './Page';

type LocationMode = 'default' | 'custom';

function FormError({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs leading-relaxed text-danger"
    >
      <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

const OPTION_CLASS =
  'flex w-full items-start gap-3 rounded-xl border border-line bg-well/35 p-4 text-left transition-colors hover:border-edge/80 data-[selected=true]:border-brand data-[selected=true]:bg-elevated data-[selected=true]:shadow-[0_1px_2px_rgba(15,23,42,0.06)] data-[focus-visible=true]:ring-2 data-[focus-visible=true]:ring-brand/30';

const ICON_TILE =
  'flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand/20 bg-brand/10 text-brand';

const PRIMARY_BUTTON =
  'inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-transparent bg-brand px-5 text-sm font-semibold text-on-brand shadow-[0_1px_2px_rgba(31,111,235,0.28)] transition hover:brightness-105 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:pointer-events-none disabled:border-line disabled:bg-well disabled:text-muted disabled:shadow-none';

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
  // const customReady = Boolean(
  //   customInfo &&
  //   customInfo.exists &&
  //   customInfo.isDirectory &&
  //   (customInfo.empty || customInfo.isCoreVault),
  // );
  // const canNext = mode === 'default' ? !defaultBlocked : customReady && !detecting;

  return <Page onNext={() => { }} title='仅本机使用'
    desc={<span>请选择<b>核心库存储位置</b>, 说明数据将保存在本机，使用期间可以配置仓库进行同步。</span>}
  >


    <RadioGroup
      aria-label="选择核心库的位置"
      className="w-full gap-3"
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
          <span className="text-sm font-semibold text-ink">默认目录</span>
        </Radio.Content>
      </Radio>

      <Radio value="custom">
        <Radio.Content className={OPTION_CLASS}>
          <div className="flex h-9 shrink-0 items-center">
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="text-sm font-semibold text-ink">自定义目录</span>

            {mode === 'custom' ? (
              <div className="mt-2 flex flex-col gap-2">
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
                  <span className="inline-flex items-center gap-2 text-xs text-muted">
                    <span className="size-3.5 animate-spin rounded-full border-2 border-line border-t-brand" />
                    正在检测文件夹…
                  </span>
                ) : customError ? (
                  <FormError>{customError}</FormError>
                ) : null}
              </div>
            ) : null}
          </div>
        </Radio.Content>
      </Radio>
    </RadioGroup>

    {mode === 'default' && defaultBlocked ? (
      <FormError>默认目录已有其它内容，不能使用。请改用自定义目录。</FormError>
    ) : null}

    {error ? <FormError>{error}</FormError> : null}


  </Page>
};
