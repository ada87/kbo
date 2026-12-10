import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createBaseApi } from '../../src/base/ui/api';
import { routeForVault } from '../shell/routing';
import { AddVaultFlow } from '../vault/AddVaultFlow';
import { Button, Callout, Field, TextInput } from '../ui/kit';
import '../app.css';

import type { StartupState } from '../../src/base/dispatch';
import type { VaultSummary } from '../../src/vault/base-document-store';

type Method = 'git' | 'webdav' | 's3';
type Choice = 'local' | 'remote' | 'merge';

const METHODS: Array<{ id: Method; name: string; ready: boolean }> = [
  { id: 'git', name: 'Git', ready: true },
  { id: 'webdav', name: 'WebDAV', ready: false },
  { id: 's3', name: 'S3', ready: false },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Welcome(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [localMode, setLocalMode] = useState(false);
  const [syncMode, setSyncMode] = useState(false);
  const [conflict, setConflict] = useState<{ local: number; remote: number } | null>(null);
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

  const connect = async (event?: FormEvent, choice?: Choice): Promise<void> => {
    event?.preventDefault();
    setError(null);
    setNotice(null);
    if (!url.trim()) {
      setError('请填写地址');
      return;
    }
    setBusy(true);
    try {
      const mode = choice === 'remote' ? 'restore' : (choice ?? 'auto');
      const result = await api.linkBase(url.trim(), branch.trim() || 'main', mode);
      if (result.needsChoice) {
        setConflict({ local: result.localVaults ?? 0, remote: result.remoteVaults ?? 0 });
        return;
      }
      setConflict(null);
      setStartup((current) =>
        current ? { ...current, baseRemote: result.remote ?? url.trim() } : current,
      );
      if (result.restored) {
        window.location.assign('/base.html');
        return;
      }
      setNotice(result.pushed ? '已连接' : '上传失败，检查登录或网络');
      if (!result.pushed && result.error) setError(result.error);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col bg-app text-ink">
      <button
        type="button"
        aria-label="关闭"
        className="absolute right-3 top-2 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-lg text-muted hover:text-ink"
        onClick={() => window.close()}
      >
        ×
      </button>

      <div className="flex flex-1">
        {/* <aside className="w-64 shrink-0 overflow-auto border-r border-line/40 p-4">
          <div className="mb-2 px-2 text-[11px] tracking-[0.08em] text-muted">知识库</div>
          {vaults.length === 0 ? (
            <p className="px-2 text-[12px] text-muted">还没有知识库</p>
          ) : (
            vaults.map((vault) => (
              <button
                key={vault.id}
                type="button"
                className="mb-1 block w-full cursor-pointer rounded-lg px-3 py-2 text-left hover:bg-well"
                onClick={() => window.location.assign(routeForVault(vault.id, 'reader'))}
              >
                <div className="text-[13px] font-medium">{vault.name}</div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-muted">{vault.path}</div>
              </button>
            ))
          )}
        </aside> */}

        <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        <div className="flex items-center gap-5">
          <img src="/logo.svg" alt="" className="h-14 w-14" />
          <h1 className="text-[34px] font-semibold leading-tight">Knowledge Base Organizer</h1>
        </div>
        {connected || localMode || syncMode ? null : (
          <p className="mt-5 text-[15px] text-muted">首次使用，请选择同步方式</p>
        )}

        {!startup ? (
          <p className="mt-10 text-sm text-muted">{error ? `加载失败：${error}` : '加载中'}</p>
        ) : connected ? (
          <section className="mt-10 w-full max-w-2xl overflow-hidden rounded-xl bg-card">
            <div className="flex items-center justify-between gap-6 px-6 py-5">
              <div className="min-w-0">
                <div className="text-[15px] font-medium">同步空间</div>
                <div className="mt-1 truncate text-[13px] text-muted">{startup.baseRemote}</div>
              </div>
              <Button className="text-xs" onClick={() => window.location.assign('/base.html')}>
                管理
              </Button>
            </div>
            <div className="border-t border-line/60" />
            {vaults.map((vault) => (
              <div key={vault.id}>
                <div className="flex items-center justify-between gap-6 px-6 py-4">
                  <div className="min-w-0">
                    <div className="text-[15px] font-medium">{vault.name}</div>
                    <div className="mt-1 truncate font-mono text-[12px] text-muted">{vault.path}</div>
                  </div>
                  <Button
                    className="text-xs"
                    onClick={() => window.location.assign(routeForVault(vault.id, 'reader'))}
                  >
                    打开
                  </Button>
                </div>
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
            <div className="flex items-center justify-between gap-6 px-6 py-5">
              <div>
                <div className="text-[15px] font-medium">仅本机使用</div>
                <div className="mt-1 text-[13px] text-muted">配置只保存在这台电脑</div>
              </div>
              <Button className="text-xs" type="button" onClick={() => setLocalMode(false)}>
                返回
              </Button>
            </div>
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
            ) : null}
          </section>
        ) : (
          <>
            {!syncMode ? (
              <div className="mt-10 grid w-full max-w-2xl grid-cols-2 gap-4">
                <button
                  type="button"
                  className="cursor-pointer rounded-xl bg-card p-8 text-left"
                  onClick={() => setLocalMode(true)}
                >
                  <div className="text-[17px] font-medium">不同步</div>
                  <div className="mt-2 text-[13px] text-muted">只在本机上使用</div>
                </button>
                <button
                  type="button"
                  className="cursor-pointer rounded-xl bg-card p-8 text-left"
                  onClick={() => setSyncMode(true)}
                >
                  <div className="text-[17px] font-medium">使用个人仓库同步</div>
                  <div className="mt-2 text-[13px] text-muted">
                    支持 git / webdav / 各种云存储 / 网盘等
                  </div>
                </button>
              </div>
            ) : null}

            <section
              className={`mt-10 w-full max-w-2xl overflow-hidden rounded-xl bg-card ${syncMode ? '' : 'hidden'}`}
            >
              <div className="flex items-center justify-between px-6 py-4">
                <span className="text-[15px] font-medium">使用个人仓库同步</span>
                <Button className="text-xs" type="button" onClick={() => setSyncMode(false)}>
                  返回
                </Button>
              </div>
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
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-[13px] ${
                      method === item.id ? 'bg-brand text-on-brand' : 'bg-well text-muted'
                    } ${item.ready ? '' : 'cursor-not-allowed opacity-40'}`}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="border-t border-line/60" />
            <form className="flex flex-col gap-4 px-6 py-5" onSubmit={(event) => void connect(event)}>
              <Field label="地址" hint="没有用过的话，填一个新仓库地址即可。">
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
                    <TextInput value={branch} onChange={(event) => setBranch(event.target.value)} />
                  </Field>
                </div>
              </details>

              {conflict ? (
                <div className="flex flex-col gap-3">
                  <Callout tone="warning">
                    本地 {conflict.local} 个知识库，远端 {conflict.remote} 个。
                  </Callout>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => void connect(undefined, 'local')}>
                      全部使用本地
                    </Button>
                    <Button type="button" onClick={() => void connect(undefined, 'remote')}>
                      全部使用远端
                    </Button>
                    <Button type="button" variant="primary" onClick={() => void connect(undefined, 'merge')}>
                      智能合并
                    </Button>
                  </div>
                </div>
              ) : (
                <Button type="submit" variant="primary" className="w-full py-3" disabled={busy}>
                  {busy ? '连接中…' : '连接'}
                </Button>
              )}

              {notice ? <Callout tone="warning">{notice}</Callout> : null}
              {error ? <Callout tone="danger">{error}</Callout> : null}
            </form>
          </section>
          </>
        )}
      </main>
      </div>

      <footer className="border-t border-line/40">
        <div className="mx-auto grid max-w-5xl grid-cols-3 items-center px-8 py-2 font-mono text-[11px] text-muted">
          <span>{connected ? '已连接' : localMode ? '仅本机' : '未连接'}</span>
          <span className="text-center">0.1</span>
          <span className="text-right">{vaults.length} 个知识库</span>
        </div>
      </footer>
    </div>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Welcome />);
