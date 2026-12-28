import { useEffect, useState, type FC } from 'react';
import {
  Card,
  Separator,
  Surface,
  Typography,
} from '@heroui/react';
import { Button } from 'ehi';
import { API, type CoreVaultInspect } from '../utils/api';
import { routeForVault } from '../utils/routing';
import { FolderPicker } from '../components/FolderPicker';
import { Notice } from './Notice';
import { useSetupStore } from './useSetup';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const Local: FC = () => {
  const defaultPath = useSetupStore((state) => state.startup?.defaultCoreVaultPath ?? '');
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

  return <Card className="w-full max-w-2xl gap-4 p-6">
    <Card.Header className="gap-1">
      <Card.Title>仅本机使用</Card.Title>
      <Card.Description>配置只保存在这台电脑</Card.Description>
    </Card.Header>
    <Separator />
    <Card.Content className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Typography weight="medium">选择核心库的位置</Typography>
        <Typography type="body-sm" color="muted">
          核心库会保存在本机文件夹中；空文件夹会被初始化，包含 corevault 标签的文件夹会自动按还原流程打开。
        </Typography>
      </div>

      <Surface variant="secondary" className="flex flex-col gap-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <Typography type="body-sm" weight="medium">
              默认目录
            </Typography>
            <Typography type="body-sm" color="muted">
              使用 KBO 管理的默认位置
            </Typography>
          </div>
          <Button
            variant="primary"
            type="button"
            isDisabled={busy !== null || defaultBlocked}
            loading={busy === 'default'}
            loadingText="处理中…"
            onPress={() => void setupCoreVault('default')}
          >
            {defaultInfo?.isCoreVault ? '还原并打开' : '初始化并使用'}
          </Button>
        </div>
        <Typography type="code" color="muted" className="block w-full break-all px-3 py-2 text-xs">
          {defaultPath || '正在读取默认目录…'}
        </Typography>
        {defaultInfo?.isCoreVault ? (
          <Notice>检测到已有核心库，将按还原流程打开。</Notice>
        ) : defaultBlocked ? (
          <Notice tone="danger">默认目录已有其它内容，不能使用。请改用指定文件夹。</Notice>
        ) : defaultInfo ? (
          <Notice>将在此初始化新的核心库。</Notice>
        ) : null}
      </Surface>

      <Surface variant="secondary" className="flex flex-col gap-3 rounded-2xl p-4">
        <div className="flex flex-col gap-1">
          <Typography type="body-sm" weight="medium">
            指定文件夹
          </Typography>
          <Typography type="body-sm" color="muted">
            选择一个空文件夹；已有 corevault 标签的文件夹会按还原流程打开
          </Typography>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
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
            variant="secondary"
            isDisabled={detecting || busy !== null || !path.trim()}
            loading={detecting}
            loadingText="检测中…"
            onPress={() => void inspectCustom()}
          >
            检测文件夹
          </Button>
        </div>

        {customError ? (
          <Notice tone="danger">{customError}</Notice>
        ) : customInfo?.isCoreVault ? (
          <Notice title="检测到 corevault 标签">
            检测到核心库「{customInfo.manifest?.name ?? customInfo.manifest?.id ?? '未命名'}」，将按还原流程打开。
          </Notice>
        ) : customInfo?.empty ? (
          <Notice>文件夹为空，可以初始化核心库。</Notice>
        ) : null}

        {customReady ? (
          <div className="flex justify-end">
            <Button
              variant="primary"
              type="button"
              isDisabled={busy !== null}
              loading={busy === 'custom'}
              loadingText="处理中…"
              onPress={() => void setupCoreVault('custom')}
            >
              {customInfo?.isCoreVault ? '还原并打开' : '初始化并使用'}
            </Button>
          </div>
        ) : null}
      </Surface>

      {error ? <Notice tone="danger">{error}</Notice> : null}
    </Card.Content>
  </Card>
};
