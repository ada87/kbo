import { useEffect, useState, type FC } from 'react';
import { API, type CoreVaultInspect } from '../utils/api';
import { routeForVault } from '../utils/routing';
import { Button, Callout } from '../components/kit';
import { FolderPicker } from '../components/FolderPicker';

type LocalModeProps = {
  startup: StartupState;
  onBack: () => void;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const LocalMode: FC<LocalModeProps> = ({ startup, onBack }) => {
  const defaultPath = startup.defaultCoreVaultPath;
  const [defaultInfo, setDefaultInfo] = useState<CoreVaultInspect | null>(null);
  const [path, setPath] = useState('');
  const [customInfo, setCustomInfo] = useState<CoreVaultInspect | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [busy, setBusy] = useState<'default' | 'custom' | null>(null);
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

  const inspectCustom = async (rawPath = path): Promise<void> => {
    const trimmed = rawPath.trim();
    if (!trimmed) {
      setCustomInfo(null);
      setCustomError('请填写文件夹路径');
      return;
    }
    setDetecting(true);
    setCustomError(null);
    try {
      const info = await API.coreVaultInspect(trimmed);
      setCustomInfo(info);
      if (!info.exists) {
        setCustomError('文件夹不存在，请检查路径');
      } else if (!info.isDirectory) {
        setCustomError('该路径不是文件夹');
      } else if (!info.isCoreVault && !info.empty) {
        setCustomError('不能选择已存在内容的文件夹（仅支持空文件夹或包含 corevault 标签的核心库）');
      }
    } catch (caught) {
      setCustomInfo(null);
      setCustomError(messageOf(caught));
    } finally {
      setDetecting(false);
    }
  };

  const setupCoreVault = async (target: 'default' | 'custom'): Promise<void> => {
    setBusy(target);
    setError(null);
    try {
      const result = await API.coreVaultSetup(target === 'default' ? undefined : path.trim());
      window.location.assign(routeForVault(result.vaultId, 'reader'));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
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

  return (
    <section className="w-full max-w-2xl overflow-hidden rounded-xl bg-card">
      <div className="flex items-center justify-between gap-6 px-6 py-5">
        <div>
          <div className="text-[15px] font-medium">仅本机使用</div>
          <div className="mt-1 text-[13px] text-muted">配置只保存在这台电脑</div>
        </div>
        <Button className="text-xs" type="button" onClick={onBack}>
          返回
        </Button>
      </div>
      <div className="border-t border-line/60" />
      <div className="flex flex-col gap-5 p-6">
        <div>
          <div className="text-[15px] font-medium">选择核心库的位置</div>
          <p className="mt-1 text-[13px] text-muted">
            核心库会保存在本机文件夹中；空文件夹会被初始化，包含 corevault 标签的文件夹会自动按还原流程打开。
          </p>
        </div>

        <div className="rounded-xl border border-line p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[15px] font-medium">默认目录</div>
              <div className="mt-1 text-[13px] text-muted">使用 KBO 管理的默认位置</div>
            </div>
            <Button
              variant="primary"
              type="button"
              disabled={busy !== null || defaultBlocked}
              onClick={() => void setupCoreVault('default')}
            >
              {busy === 'default'
                ? '处理中…'
                : defaultInfo?.isCoreVault
                  ? '还原并打开'
                  : '初始化并使用'}
            </Button>
          </div>
          <div className="mt-3 break-all rounded-lg bg-well px-3 py-2 font-mono text-xs text-muted">
            {defaultPath || '正在读取默认目录…'}
          </div>
          {defaultInfo?.isCoreVault ? (
            <div className="mt-3">
              <Callout tone="info">检测到已有核心库，将按还原流程打开。</Callout>
            </div>
          ) : defaultBlocked ? (
            <div className="mt-3">
              <Callout tone="danger">默认目录已有其它内容，不能使用。请改用指定文件夹。</Callout>
            </div>
          ) : defaultInfo ? (
            <div className="mt-3">
              <Callout tone="info">将在此初始化新的核心库。</Callout>
            </div>
          ) : null}
        </div>

        <div className="rounded-xl border border-line p-4">
          <div className="text-[15px] font-medium">指定文件夹</div>
          <div className="mt-1 text-[13px] text-muted">
            选择一个空文件夹；已有 corevault 标签的文件夹会按还原流程打开
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <FolderPicker
              value={path}
              onChange={(next) => {
                setPath(next);
                setCustomInfo(null);
                setCustomError(null);
              }}
              onPicked={(selected) => void inspectCustom(selected)}
              onError={(message) => setCustomError(message)}
              onBlur={() => {
                if (path.trim() && !customInfo && !detecting) void inspectCustom();
              }}
              ariaLabel="核心库文件夹路径"
              placeholder="例如 D:\KBO\main"
              disabled={busy !== null}
            />
            <Button
              type="button"
              disabled={detecting || busy !== null || !path.trim()}
              onClick={() => void inspectCustom()}
            >
              {detecting ? '检测中…' : '检测文件夹'}
            </Button>
          </div>

          {customError ? (
            <div className="mt-3">
              <Callout tone="danger">{customError}</Callout>
            </div>
          ) : customInfo?.isCoreVault ? (
            <div className="mt-3">
              <Callout tone="info" title="检测到 corevault 标签">
                检测到核心库「{customInfo.manifest?.name ?? customInfo.manifest?.id ?? '未命名'}」，将按还原流程打开。
              </Callout>
            </div>
          ) : customInfo?.empty ? (
            <div className="mt-3">
              <Callout tone="info">文件夹为空，可以初始化核心库。</Callout>
            </div>
          ) : null}

          {customReady ? (
            <div className="mt-4 flex justify-end">
              <Button
                variant="primary"
                type="button"
                disabled={busy !== null}
                onClick={() => void setupCoreVault('custom')}
              >
                {busy === 'custom'
                  ? '处理中…'
                  : customInfo?.isCoreVault
                    ? '还原并打开'
                    : '初始化并使用'}
              </Button>
            </div>
          ) : null}
        </div>

        {error ? <Callout tone="danger">{error}</Callout> : null}
      </div>
    </section>
  );
};
