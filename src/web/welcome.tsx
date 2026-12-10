import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { StartupState } from '../base/dispatch';
import { createBaseApi } from '../base/ui/api';
import type { VaultSummary } from '../vault/base-document-store';
import { routeForVault } from './shell/routing';
import { AddVaultFlow } from './vault/AddVaultFlow';
import { Button, Callout, Card, Field, Steps, TextInput } from './ui/kit';
import './app.css';

type Source = 'git' | 'webdav' | 's3';

const SOURCES: Array<{ id: Source; name: string; note: string; ready: boolean }> = [
  { id: 'git', name: 'Git', note: '使用本机登录', ready: true },
  { id: 'webdav', name: 'WebDAV', note: '群晖、坚果云', ready: false },
  { id: 's3', name: 'S3', note: '对象存储', ready: false },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Welcome(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [firstUse, setFirstUse] = useState(true);
  const [source, setSource] = useState<Source>('git');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.startup(), api.listVaults()])
      .then(([nextStartup, listing]) => {
        if (cancelled) return;
        setStartup(nextStartup);
        setVaults(listing.vaults);
        setFirstUse(nextStartup.vaultCount === 0);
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
        firstUse ? 'create' : 'restore',
      );
      setStartup((current) =>
        current ? { ...current, baseRemote: result.remote ?? url.trim() } : current,
      );
      if (result.restored) {
        window.location.assign('/base.html');
        return;
      }
      setNotice(result.pushed ? '已连接' : '上传失败，检查登录或网络后重试');
      if (!result.pushed && result.error) setError(result.error);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  if (!startup) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-app text-sm text-muted">
        {error ? `加载失败：${error}` : '加载中'}
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-app text-ink">
      <header className="border-b border-[#151b21] bg-[#242b33]">
        <div className="mx-auto flex max-w-5xl items-center justify-center gap-3 px-8 py-3.5">
          <img src="/logo.svg" alt="" className="h-6 w-6" />
          <span className="text-[13px] font-medium tracking-[0.12em] text-white/85">
            Knowledge Base Organizer
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-8 px-8 pb-12 pt-10">
        <div className="flex flex-col gap-4">
          <h1 className="text-[40px] font-semibold leading-[1.18]">连接同步空间</h1>
          <Steps items={['连接', '添加知识库', '开始']} current={connected ? 1 : 0} />
        </div>

        {!connected ? (
          <Card>
            <form className="flex flex-col gap-5" onSubmit={(event) => void connect(event)}>
              <div className="inline-flex w-fit rounded-lg bg-well p-1">
                {['第一次用', '之前用过'].map((label, index) => {
                  const active = (index === 0) === firstUse;
                  return (
                    <button
                      key={label}
                      type="button"
                      className={`rounded-md px-3 py-1.5 text-sm ${active ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink'}`}
                      onClick={() => setFirstUse(index === 0)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {SOURCES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!item.ready}
                    className={`rounded-lg p-3 text-left text-sm transition ${
                      source === item.id && item.ready ? 'bg-brand/10' : 'bg-well'
                    } ${item.ready ? 'hover:bg-app' : 'cursor-not-allowed opacity-50'}`}
                    onClick={() => setSource(item.id)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{item.name}</span>
                      {item.ready ? null : <span className="text-[11px] text-muted">即将支持</span>}
                    </div>
                    <p className="mt-1 text-xs text-muted">{item.note}</p>
                  </button>
                ))}
              </div>

              <Field label="地址">
                <TextInput
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="git@github.com:you/kbo-base.git"
                />
              </Field>

              <details className="text-sm">
                <summary className="cursor-pointer text-muted">更多</summary>
                <div className="mt-3 max-w-xs">
                  <Field label="分支">
                    <TextInput value={branch} onChange={(event) => setBranch(event.target.value)} />
                  </Field>
                </div>
              </details>

              {notice ? <Callout tone="warning">{notice}</Callout> : null}
              {error ? <Callout tone="danger">{error}</Callout> : null}

              <Button type="submit" variant="primary" className="w-full py-3" disabled={busy}>
                {busy ? '连接中…' : firstUse ? '创建' : '连接'}
              </Button>
            </form>
          </Card>
        ) : (
          <>
            <Card>
              <div className="flex items-center justify-between gap-4">
                <span className="break-all font-mono text-xs text-muted">{startup.baseRemote}</span>
                <span className="text-xs text-muted">已连接</span>
              </div>
            </Card>

            {vaults.length > 0 ? (
              <Card>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">知识库</h2>
                  <Button className="text-xs" onClick={() => window.location.assign('/base.html')}>
                    管理
                  </Button>
                </div>
                <div className="mt-2 flex flex-col">
                  {vaults.map((vault) => (
                    <div
                      key={vault.id}
                      className="flex items-center justify-between gap-4 border-t border-line/60 py-3 text-sm first:border-t-0"
                    >
                      <div className="min-w-0">
                        <div className="font-medium">{vault.name}</div>
                        <div className="truncate font-mono text-xs text-muted">{vault.path}</div>
                      </div>
                      <Button
                        className="px-3 py-1.5 text-xs"
                        onClick={() => window.location.assign(routeForVault(vault.id, 'reader'))}
                      >
                        打开
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>
            ) : null}

            <Card>
              {startup.deviceId ? (
                <AddVaultFlow
                  api={api}
                  deviceId={startup.deviceId}
                  existingIds={vaults.map((vault) => vault.id)}
                  onCreated={(id) => window.location.assign(routeForVault(id, 'reader'))}
                />
              ) : null}
            </Card>
          </>
        )}
      </main>

      <footer className="border-t border-[#151b21] bg-[#242b33]">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-8 py-2 font-mono text-[11px] text-white/45">
          <span>{connected ? '已连接' : '未连接'}</span>
          <span>{vaults.length} 个知识库 · KBO 0.1</span>
        </div>
      </footer>
    </div>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Welcome />);
