import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Modal } from 'ehi';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  Spinner,
} from '@heroui/react';
import {
  ChevronRightIcon,
  ComputerDesktopIcon,
  EyeIcon,
  EyeSlashIcon,
  FolderIcon,
  FolderOpenIcon,
  HomeIcon,
  InformationCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { API, type DirectoryCrumb, type DirectoryListing } from '../utils/api';
import { Notice } from './Notice';

type FolderBrowserDialogProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  onSelect: (path: string) => void;
};

type BrowserRow = {
  path: string;
  name: string;
  isRoot: boolean;
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function crumbLabel(crumb: DirectoryCrumb, home: string): string {
  return crumb.path === home ? '主目录' : crumb.name;
}

/**
 * Select-only folder browser for the web shell. Windows starts at the drive
 * list; other platforms start at the user's home directory.
 */
export function FolderBrowserDialog({
  open,
  title,
  onClose,
  onSelect,
}: FolderBrowserDialogProps): ReactElement {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const requestRef = useRef(0);
  const lastPathRef = useRef<string | undefined>(undefined);

  const load = useCallback(async (path?: string): Promise<void> => {
    const request = ++requestRef.current;
    lastPathRef.current = path;
    setLoading(true);
    setError(null);
    try {
      const next = await API.listDirectories(path);
      if (request !== requestRef.current) return;
      setListing(next);
    } catch (caught) {
      if (request !== requestRef.current) return;
      setError(messageOf(caught));
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      requestRef.current += 1;
      lastPathRef.current = undefined;
      setListing(null);
      setLoading(false);
      setError(null);
      setShowHidden(false);
      return;
    }
    setListing(null);
    setError(null);
    setShowHidden(false);
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [open, load]);

  const directory = listing?.kind === 'directory' ? listing : null;
  const roots = listing?.kind === 'roots' ? listing.roots ?? [] : [];
  const entries = listing?.entries ?? [];
  const visible = showHidden ? entries : entries.filter((entry) => !entry.hidden);
  const hasHidden = entries.some((entry) => entry.hidden);
  const canSelect = Boolean(directory?.path) && !loading;
  const rows: BrowserRow[] =
    listing?.kind === 'roots'
      ? roots.map((root) => ({ path: root.path, name: root.name, isRoot: true }))
      : visible.map((entry) => ({ path: entry.path, name: entry.name, isRoot: false }));

  const choose = (): void => {
    if (!directory?.path) return;
    onSelect(directory.path);
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      size="lg"
      closeIcon={null}
      backdropClassName="bg-slate-950/55 backdrop-blur-[2px]"
      header={
        <div className="flex w-full flex-col gap-3">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
              <FolderOpenIcon className="size-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold leading-5 tracking-[-0.01em] text-ink">
                {title}
              </span>
              <p className="mt-0.5 text-xs leading-4 text-muted">
                浏览并选择文件夹，不能手动输入路径
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              isIconOnly
              className="rounded-lg"
              aria-label="关闭"
              onPress={onClose}
            >
              <XMarkIcon className="size-4" />
            </Button>
          </div>
          <nav
            aria-label="当前位置"
            className="kbo-scroll flex items-center gap-0.5 overflow-x-auto rounded-lg bg-well/50 px-1.5 py-1 text-[13px]"
          >
            {directory ? (
              (directory.crumbs ?? []).map((crumb, index) => {
                const current = index === (directory.crumbs ?? []).length - 1;
                const isHome = crumb.path === directory.home;
                return (
                  <span key={crumb.path ?? 'drives'} className="inline-flex shrink-0 items-center gap-0.5">
                    {index > 0 ? <ChevronRightIcon className="size-3 text-muted/70" /> : null}
                    <Button
                      size="sm"
                      variant={current ? 'secondary' : 'ghost'}
                      isDisabled={loading}
                      className="max-w-[180px] justify-start gap-1 rounded-md px-2 text-[13px]"
                      aria-current={current ? 'location' : undefined}
                      onPress={() => void load(crumb.path ?? undefined)}
                    >
                      {isHome ? <HomeIcon className="size-3.5 shrink-0" /> : null}
                      <span className="truncate">{crumbLabel(crumb, directory.home)}</span>
                    </Button>
                  </span>
                );
              })
            ) : listing?.kind === 'roots' ? (
              <Chip size="sm" variant="soft" color="default" className="my-0.5">
                <ComputerDesktopIcon className="size-3.5 text-muted" />
                此电脑
              </Chip>
            ) : (
              <span className="inline-flex h-7 items-center px-2 text-muted">正在定位…</span>
            )}
          </nav>
        </div>
      }
      headerClassName="w-full p-0"
      footer={
        <div className="flex w-full items-center gap-2.5 bg-well/30 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
            {directory ? <span className="tabular-nums">{visible.length} 个文件夹</span> : null}
            {directory && (hasHidden || showHidden) ? (
              <Button
                size="sm"
                variant={showHidden ? 'secondary' : 'ghost'}
                className="rounded-md px-2 text-[11px]"
                aria-pressed={showHidden}
                isDisabled={loading}
                onPress={() => setShowHidden((value) => !value)}
              >
                {showHidden ? <EyeIcon className="size-3.5" /> : <EyeSlashIcon className="size-3.5" />}
                {showHidden ? '隐藏隐藏文件夹' : '显示隐藏文件夹'}
              </Button>
            ) : null}
          </div>
          <span className="flex-1" />
          <Button variant="secondary" onPress={onClose}>
            取消
          </Button>
          <Button variant="primary" isDisabled={!canSelect} onPress={choose}>
            选择此文件夹
          </Button>
        </div>
      }
      footerClassName="w-full p-0"
      dialogClassName="flex max-h-[min(620px,calc(100dvh-40px))] w-full flex-col overflow-hidden rounded-2xl bg-elevated text-ink shadow-[0_28px_70px_-24px_rgba(15,23,42,0.55)]"
      bodyClassName="flex min-h-0 flex-1 flex-col p-0"
    >
      <div className="kbo-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {loading && listing === null ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-muted">
            <Spinner color="accent" />
            正在读取文件夹…
          </div>
        ) : null}
        {loading && listing !== null ? (
          <div className="mb-2 flex items-center gap-2 rounded-lg bg-well/45 px-3 py-2 text-xs text-muted">
            <Spinner size="sm" color="current" />
            正在读取文件夹…
          </div>
        ) : null}
        {listing !== null && rows.length > 0 ? (
          <div className="flex flex-col gap-0.5 rounded-xl bg-well/35 p-1">
            {rows.map((row) => (
              <Card.Root<'button'>
                key={row.path}
                variant="transparent"
                render={(props) => (
                  <button
                    type="button"
                    {...props}
                    disabled={loading}
                    onClick={() => void load(row.path)}
                  />
                )}
                className="group w-full flex-row items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-elevated hover:shadow-[0_1px_2px_rgba(15,23,42,0.05)] focus-visible:bg-elevated focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition-colors group-hover:bg-brand/10 group-hover:text-brand">
                  {row.isRoot ? (
                    <ComputerDesktopIcon className="size-4" />
                  ) : (
                    <FolderIcon className="size-4" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{row.name}</span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted/70 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
              </Card.Root>
            ))}
          </div>
        ) : null}
        {listing !== null && rows.length === 0 && !loading ? (
          <EmptyState className="flex flex-col items-center justify-center gap-2 rounded-xl bg-well/30 px-6 py-10 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-elevated text-muted shadow-[0_1px_2px_rgba(15,23,42,0.06)]">
              <FolderIcon className="size-5" />
            </span>
            <span className="text-sm font-medium text-ink">
              {listing.kind === 'roots' ? '未找到可用磁盘' : '这里没有子文件夹'}
            </span>
            {listing.kind === 'directory' ? (
              <p className="max-w-xs text-xs leading-relaxed text-muted">
                可以直接选择当前文件夹，或点击上方路径返回上一级。
              </p>
            ) : null}
          </EmptyState>
        ) : null}
        {directory?.truncated ? (
          <div className="mt-2 flex items-center gap-2 rounded-lg bg-well/40 px-3 py-2 text-xs text-muted">
            <InformationCircleIcon className="size-4 shrink-0" />
            文件夹过多，仅显示前 1000 个。
          </div>
        ) : null}
      </div>
      {error ? (
        <div className="mx-3 mb-3">
          <Notice tone="danger">
            <span className="block pr-16">{error}</span>
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              onPress={() => void load(lastPathRef.current)}
            >
              重试
            </Button>
          </Notice>
        </div>
      ) : null}
    </Modal>
  );
}
