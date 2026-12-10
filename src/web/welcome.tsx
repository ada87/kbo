import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { StartupState } from '../base/dispatch';
import { createBaseApi } from '../base/ui/api';
import type { VaultSummary } from '../vault/base-document-store';
import { routeForVault } from './shell/routing';
import { AddVaultFlow } from './vault/AddVaultFlow';
import { Button, Callout, Field, TextInput } from './ui/kit';
import './app.css';

type Mode = 'create' | 'restore';
type Method = 'git' | 'webdav' | 's3';

const METHODS: Array<{ id: Method; name: string; ready: boolean }> = [
  { id: 'git', name: 'Git', ready: true },
  { id: 'webdav', name: 'WebDAV', ready: false },
  { id: 's3', name: 'S3', ready: false },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Row({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action: React.ReactNode;
}): ReactElement {
  return (
    <div className="flex items-center justify-between gap-6 px-6 py-5">
      <div className="min-w-0">
        <div className="text-[15px] font-medium">{title}</div>
        {detail ? <div className="mt-1 truncate text-[13px] text-muted">{detail}</div> : null}
      </div>
      <div className="flex flex-none items-center gap-2">{action}</div>
    </div>
  );
}

function Welcome(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [mode, setMode] = useState<Mode | null>(null);
  const [localMode, setLocalMode] = useState(false);
  const [method, setMethod] = useState<Method>('git');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.startup(), api.listVaults()])
      .then(([nextStartup, listing]) => {
        if (cancelled) return;
        setStartup(nextStartup);
        setVaults(listing.vaults);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(messageOf(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const connected = Boolean(startup?.baseRemote);

  const connect = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!mode) return;
    setError(null);
    setNotice(null);
    if (!url.trim()) {
      setError('请填写地址');
      return;
    }
    setBusy(true);
    try {
      const result = await api.linkBase(
        url.trim(),
        branch.trim() || 'main',
        mode === 'create' ? 'create' : 'restore',
      );
      setStartup((current) =>
        current ? { ...current, baseRemote: result.remote ?? url.trim() } : current,
      );
      if (result.restored) {
        window.location.assign('/base.html');
        return;
      }
      setMode(null);
      setNotice(result.pushed ? '已连接' : '上传失败，检查登录或网络');
      if (!result.pushed && result.error) setError(result.error);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-app text-ink">
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        <img src="/logo.svg" alt="" className="h-24 w-24" />
        <h1 className="mt-6 text-center text-[34px] font-semibold leading-tight">
          Knowledge Base Organizer
        </h1>
        <p className="mt-2 text-[13px] text-muted">0.1</p>

        {!startup ? (
          <p className="mt-10 text-sm text-muted">{error ? `加载失败：${error}` : '加载中'}</p>
        ) : connected ? (
          <section className="mt-10 w-full max-w-2xl overflow-hidden rounded-xl bg-card">
            <Row
              title="同步空间"
              detail={startup.baseRemote}
              action={
                <Button className="text-xs" onClick={() => window.location.assign('/base.html')}>
                  管理
                </Button>
              }
            />
            <div className="border-t border-line/60" />
            {vaults.map((vault) => (
              <div key={vault.id}>
                <Row
                  title={vault.name}
                  detail={vault.path}
                  action={
                    <Button
                      className="text-xs"
                      onClick={() => window.location.assign(routeForVault(vault.id, 'reader'))}
                    >
                      打开
                    </Button>
                  }
                />
                <div className="border-t border-line/60" />
              </div>
            ))}
            {startup.deviceId ? (
              <div className="p-6">
                <AddVaultFlow
                  api={api}
                  deviceId={startup.deviceId}
                  existingIds={vaults.map((vault) => vault.id)}
                  onCreated={(id) => window.location.assign(routeForVault(id, 'reader'))}
                />
              </div>
            ) : null}
          </section>
        ) : localMode ? (
          <section className="mt-10 w-full max-w-2xl overflow-hidden rounded-xl bg-card">
            <Row
              title="仅本机使用"
              detail="配置只保存在这台电脑"
              action={
                <Button className="text-xs" type="button" onClick={() => setLocalMode(false)}>
                  返回
                </Button>
              }
            />
            <div className="border-t border-line/60" />
            {startup.deviceId ? (
              <div className="p-6">
                <AddVaultFlow
                  api={api}
                  deviceId={startup.deviceId}
                  existingIds={vaults.map((vault) => vault.id)}
                  onCreated={(id) => window.location.assign(routeForVault(id, 'reader'))}
                />
              </div>
            ) : (
              <p className="px-6 py-5 text-sm text-muted">设备尚未初始化。</p>
            )}
            <div className="border-t border-line/60" />
            <div className="px-6 py-4 text-[13px] text-muted">之后可以再连接同步空间。</div>
          </section>
        ) : mode ? (
          <form className="mt-10 w-full max-w-2xl" onSubmit={(event) => void connect(event)}>
            <section className="overflow-hidden rounded-xl bg-card">
              <Row
                title={mode === 'create' ? '第一次使用' : '之前用过'}
                detail={mode === 'create' ? '连接到自己的备份位置' : '输入上次使用的信息'}
                action={
                  <Button className="text-xs" type="button" onClick={() => setMode(null)}>
                    返回
                  </Button>
                }
              />
              <div className="border-t border-line/60" />
              <div className="flex flex-col gap-5 px-6 py-5">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-[13px] text-muted">连接方式</span>
                  <div className="flex gap-2">
                    {METHODS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={!item.ready}
                        onClick={() => setMethod(item.id)}
                        className={`rounded-lg px-3 py-1.5 text-[13px] ${
                          method === item.id ? 'bg-brand text-on-brand' : 'bg-well text-muted'
                        } ${item.ready ? '' : 'cursor-not-allowed opacity-40'}`}
                      >
                        {item.name}
                      </button>
                    ))}
                  </div>
                </div>
                <Field label="地址">
                  <TextInput
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="git@github.com:you/kbo-base.git"
                  />
                </Field>
                <details className="text-[13px]">
                  <summary className="cursor-pointer text-muted">更多</summary>
                  <div className="mt-3 max-w-xs">
                    <Field label="分支">
                      <TextInput
                        value={branch}
                        onChange={(event) => setBranch(event.target.value)}
                      />
                    </Field>
                  </div>
                </details>
                {notice ? <Callout tone="warning">{notice}</Callout> : null}
                {error ? <Callout tone="danger">{error}</Callout> : null}
                <Button type="submit" variant="primary" className="w-full py-3" disabled={busy}>
                  {busy ? '连接中…' : mode === 'create' ? '创建' : '连接'}
                </Button>
              </div>
            </section>
          </form>
        ) : (
          <>
            <section className="mt-10 w-full max-w-2xl overflow-hidden rounded-xl bg-card">
              <Row
                title="第一次使用"
                detail="连接自己的备份位置，换电脑也能找回"
                action={
                  <Button variant="primary" onClick={() => setMode('create')}>
                    创建
                  </Button>
                }
              />
              <div className="border-t border-line/60" />
              <Row
                title="之前用过"
                detail="输入上次使用的信息"
                action={<Button onClick={() => setMode('restore')}>连接</Button>}
              />
              <div className="border-t border-line/60" />
              <Row
                title="仅本机使用"
                detail="先不同步，之后可以再连接"
                action={<Button onClick={() => setLocalMode(true)}>开始</Button>}
              />
              <div className="border-t border-line/60" />
              <div className="flex items-center justify-between gap-4 px-6 py-4">
                <span className="text-[13px] text-muted">连接方式</span>
                <div className="flex gap-2">
                  {METHODS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!item.ready}
                      onClick={() => setMethod(item.id)}
                      className={`rounded-lg px-3 py-1.5 text-[13px] ${
                        method === item.id ? 'bg-brand text-on-brand' : 'bg-well text-muted'
                      } ${item.ready ? '' : 'cursor-not-allowed opacity-40'}`}
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
              </div>
            </section>
            {error ? (
              <div className="mt-6 w-full max-w-2xl">
                <Callout tone="danger">{error}</Callout>
              </div>
            ) : null}
          </>
        )}
      </main>

      <footer className="border-t border-line/40">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-8 py-2 font-mono text-[11px] text-muted">
          <span>{connected ? '已连接' : localMode ? '仅本机' : '未连接'}</span>
          <span>{vaults.length} 个知识库</span>
        </div>
      </footer>
    </div>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Welcome />);
