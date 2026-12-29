import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { Modal } from 'ehi';
import {
  ChevronRightIcon,
  ComputerDesktopIcon,
  ExclamationTriangleIcon,
  EyeIcon,
  EyeSlashIcon,
  FolderIcon,
  FolderOpenIcon,
  HomeIcon,
  InformationCircleIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { API, type DirectoryCrumb, type DirectoryListing } from '../utils/api';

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

const ICON_BUTTON =
  'inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-well hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:pointer-events-none disabled:opacity-40';

const ROW_CLASS =
  'group flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50';

const SECONDARY_BUTTON =
  'inline-flex h-9 items-center justify-center rounded-lg border border-edge/70 bg-card px-4 text-sm font-medium text-ink shadow-[0_1px_1px_rgba(15,23,42,0.05)] transition-colors hover:bg-well focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:pointer-events-none disabled:opacity-50';

const PRIMARY_BUTTON =
  'inline-flex h-9 items-center justify-center rounded-lg border border-transparent bg-brand px-4 text-sm font-semibold text-on-brand shadow-[0_1px_2px_rgba(31,111,235,0.28)] transition hover:brightness-105 active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:pointer-events-none disabled:border-line disabled:bg-well disabled:text-muted disabled:shadow-none';

const SPINNER = 'size-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-brand';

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
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-brand/20 bg-brand/10 text-brand">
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
            <button type="button" className={ICON_BUTTON} aria-label="关闭" title="关闭" onClick={onClose}>
              <XMarkIcon className="size-4" />
            </button>
          </div>
          <nav
            aria-label="当前位置"
            className="kbo-scroll flex items-center gap-0.5 overflow-x-auto rounded-lg border border-line bg-well/55 px-1.5 py-1 text-[13px]"
          >
            {directory ? (
              (directory.crumbs ?? []).map((crumb, index) => {
                const current = index === (directory.crumbs ?? []).length - 1;
                const isHome = crumb.path === directory.home;
                return (
                  <span key={crumb.path ?? 'drives'} className="inline-flex shrink-0 items-center gap-0.5">
                    {index > 0 ? <ChevronRightIcon className="size-3 text-muted/70" /> : null}
                    <button
                      type="button"
                      className={`inline-flex h-7 max-w-[180px] items-center gap-1 rounded-md px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-50 ${
                        current
                          ? 'border border-line bg-elevated font-medium text-ink shadow-[0_1px_1px_rgba(15,23,42,0.05)]'
                          : 'border border-transparent text-muted hover:bg-elevated hover:text-ink'
                      }`}
                      aria-current={current ? 'location' : undefined}
                      disabled={loading}
                      onClick={() => void load(crumb.path ?? undefined)}
                    >
                      {isHome ? <HomeIcon className="size-3.5 shrink-0" /> : null}
                      <span className="truncate">{crumbLabel(crumb, directory.home)}</span>
                    </button>
                  </span>
                );
              })
            ) : listing?.kind === 'roots' ? (
              <span className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-elevated px-2 font-medium text-ink shadow-[0_1px_1px_rgba(15,23,42,0.05)]">
                <ComputerDesktopIcon className="size-3.5 text-muted" />
                此电脑
              </span>
            ) : (
              <span className="inline-flex h-7 items-center px-2 text-muted">正在定位…</span>
            )}
          </nav>
        </div>
      }
      headerClassName="w-full p-0"
      footer={
        <div className="flex w-full items-center gap-2.5 border-t border-line bg-well/35 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
            {directory ? <span className="tabular-nums">{visible.length} 个文件夹</span> : null}
            {directory && (hasHidden || showHidden) ? (
              <button
                type="button"
                className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:pointer-events-none disabled:opacity-50 ${
                  showHidden
                    ? 'border-edge/70 bg-elevated text-ink'
                    : 'border-transparent text-muted hover:bg-elevated hover:text-ink'
                }`}
                aria-pressed={showHidden}
                disabled={loading}
                onClick={() => setShowHidden((value) => !value)}
              >
                {showHidden ? <EyeIcon className="size-3.5" /> : <EyeSlashIcon className="size-3.5" />}
                {showHidden ? '隐藏隐藏文件夹' : '显示隐藏文件夹'}
              </button>
            ) : null}
          </div>
          <span className="flex-1" />
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
            取消
          </button>
          <button type="button" className={PRIMARY_BUTTON} disabled={!canSelect} onClick={choose}>
            选择此文件夹
          </button>
        </div>
      }
      footerClassName="w-full p-0"
      dialogClassName="flex max-h-[min(620px,calc(100dvh-40px))] w-full flex-col overflow-hidden rounded-2xl border border-edge/70 bg-elevated text-ink shadow-[0_28px_70px_-24px_rgba(15,23,42,0.55)]"
      bodyClassName="flex min-h-0 flex-1 flex-col p-0"
    >
      <div className="kbo-scroll min-h-0 flex-1 overflow-y-auto p-3">
        {loading && listing === null ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-muted">
            <span className="size-5 animate-spin rounded-full border-2 border-line border-t-brand" />
            正在读取文件夹…
          </div>
        ) : null}
        {loading && listing !== null ? (
          <div className="mb-2 flex items-center gap-2 rounded-lg border border-line bg-well/50 px-3 py-2 text-xs text-muted">
            <span className={SPINNER} />
            正在读取文件夹…
          </div>
        ) : null}
        {listing !== null && rows.length > 0 ? (
          <div className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line bg-well/35">
            {rows.map((row) => (
              <button
                key={row.path}
                type="button"
                className={ROW_CLASS}
                disabled={loading}
                onClick={() => void load(row.path)}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line/80 bg-elevated text-muted shadow-[0_1px_1px_rgba(15,23,42,0.04)] transition-colors group-hover:border-brand/25 group-hover:bg-brand/10 group-hover:text-brand">
                  {row.isRoot ? (
                    <ComputerDesktopIcon className="size-4" />
                  ) : (
                    <FolderIcon className="size-4" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{row.name}</span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted/70 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
              </button>
            ))}
          </div>
        ) : null}
        {listing !== null && rows.length === 0 && !loading ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-well/25 px-6 py-10 text-center">
            <span className="flex size-10 items-center justify-center rounded-full border border-line bg-elevated text-muted">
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
          </div>
        ) : null}
        {directory?.truncated ? (
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-line bg-well/40 px-3 py-2 text-xs text-muted">
            <InformationCircleIcon className="size-4 shrink-0" />
            文件夹过多，仅显示前 1000 个。
          </div>
        ) : null}
      </div>
      {error ? (
        <div
          role="alert"
          className="mx-3 mb-3 flex items-start gap-2.5 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs text-danger"
        >
          <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 flex-1 leading-relaxed">{error}</span>
          <button
            type="button"
            className="shrink-0 rounded-md border border-danger/30 bg-elevated px-2 py-1 text-[11px] font-medium text-danger transition-colors hover:bg-danger/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/40"
            onClick={() => void load(lastPathRef.current)}
          >
            重试
          </button>
        </div>
      ) : null}
    </Modal>
  );
}
