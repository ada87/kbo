import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { StartupState } from '../base/dispatch';
import { createBaseApi } from '../base/ui/api';
import type { VaultSummary } from '../vault/base-document-store';
import { routeForVault } from './shell/routing';
import { AddVaultFlow } from './vault/AddVaultFlow';
import { Button, Callout, Card, Field, TextInput } from './ui/kit';
import './app.css';

type Source = 'git' | 'webdav' | 's3';

const SOURCES: Array<{ id: Source; name: string; note: string; ready: boolean }> = [
  { id: 'git', name: 'Git', note: 'GitHub、自建服务；使用电脑上已有的登录', ready: true },
  { id: 'webdav', name: 'WebDAV', note: 'NAS、网盘等标准 WebDAV', ready: false },
  { id: 's3', name: 'S3', note: '对象存储，支持自定义地址', ready: false },
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function StepList({ connected, hasVault }: { connected: boolean; hasVault: boolean }): ReactElement {
  const items = [
    { title: '连接同步空间', note: '设备与知识库的清单放在这里' },
    { title: '添加知识库', note: '笔记留在你自己的目录里' },
    { title: '开始使用', note: '打开、搜索、问 AI' },
  ];
  const current = connected ? (hasVault ? 2 : 1) : 0;
  return (
    <ol className="mt-10 flex flex-col gap-5">
      {items.map((item, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li key={item.title} className="flex gap-4">
            <span
              className={`mt-0.5 flex h-6 w-6 flex-none items-center justify-center rounded-full border text-xs ${
                done
                  ? 'border-brand bg-brand text-on-brand'
                  : active
                    ? 'border-brand text-brand'
                    : 'border-line text-muted'
              }`}
            >
              {done ? '✓' : index + 1}
            </span>
            <div>
              <div className={`text-sm font-medium ${active || done ? 'text-ink' : 'text-muted'}`}>
                {item.title}
              </div>
              <div className="mt-0.5 text-xs text-muted">{item.note}</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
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
      const result = await api.linkBase(url.trim(), branch.trim() || 'main', firstUse ? 'create' : 'restore');
      setStartup((current) =>
        current ? { ...current, baseRemote: result.remote ?? url.trim() } : current,
      );
      if (result.restored) {
        setNotice('已恢复。正在打开管理页…');
        window.location.assign('/base.html');
        return;
      }
      setNotice(result.pushed ? '已连接，可以继续' : '已经准备好，但上传失败；检查登录状态或网络后重试');
      if (!result.pushed && result.error) setError(result.error);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };

  if (!startup) {
    return (
      <div className="min-h-screen bg-app text-ink">
        <div className="mx-auto max-w-5xl px-8 py-24 text-sm text-muted">
          {error ? `加载失败：${error}` : '加载中…'}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-app text-ink">
      <header className="border-b border-[#151b21] bg-[#242b33]">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-8 py-3.5">
          <img src="/logo.svg" alt="" className="h-7 w-7" />
          <span className="text-sm font-semibold tracking-[0.08em] text-white/90">KBO</span>
          <span className="text-xs text-white/45">本机优先的知识库</span>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 items-stretch gap-10 px-8 py-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className="flex flex-col rounded-lg border border-edge bg-card p-8 shadow-[inset_0_1px_0_rgba(255,255,255,.7)]">
          <h1 className="text-3xl font-semibold leading-tight">
            先把设备与知识库的清单
            <br />
            放到你自己的地方
          </h1>
          <p className="mt-4 max-w-md text-sm leading-6 text-muted">
            同步空间只保存清单：这台设备、有哪些知识库、怎么同步。笔记本身留在你的目录里，不上传、不联网。
          </p>
          <StepList connected={connected} hasVault={vaults.length > 0} />
          <p className="mt-10 max-w-sm text-xs leading-5 text-muted">
            没有账号，也不需要注册。你提供一个自己已有的位置，KBO 只负责把它当作清单的存放处。
          </p>

          <div className="mt-auto pt-10">
            <div className="rounded-md border border-edge bg-well p-4 shadow-[inset_0_1px_2px_rgba(11,17,23,.08)]">
              <div className="mb-3 text-[11px] tracking-[0.04em] text-muted">数据留在哪</div>
              <ul className="flex flex-col gap-3 text-xs">
                <li className="flex gap-3">
                  <span className="mt-1 h-2 w-2 flex-none rounded-[2px] bg-brand" />
                  <div>
                    <div className="font-medium text-ink">同步空间</div>
                    <div className="mt-0.5 text-muted">只保存设备与知识库的清单</div>
                  </div>
                </li>
                <li className="flex gap-3">
                  <span className="mt-1 h-2 w-2 flex-none rounded-[2px] bg-edge" />
                  <div>
                    <div className="font-medium text-ink">这台设备</div>
                    <div className="mt-0.5 text-muted">记录本机打开了哪些库</div>
                  </div>
                </li>
                <li className="flex gap-3">
                  <span className="mt-1 h-2 w-2 flex-none rounded-[2px] bg-signal" />
                  <div>
                    <div className="font-medium text-ink">知识库</div>
                    <div className="mt-0.5 text-muted">笔记正文留在你自己的目录</div>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <section className="flex flex-col gap-5">
          {!connected ? (
            <Card className="p-7">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold">连接同步空间</h2>
                  <p className="mt-1 max-w-md text-sm leading-6 text-muted">
                    {firstUse
                      ? '第一次使用：连接到你自己的备份位置，之后换电脑也能找回。'
                      : '之前用过：输入上次的位置，设备和知识库会自动出现。'}
                  </p>
                </div>
              </div>

              <form className="mt-6 flex flex-col gap-5" onSubmit={(event) => void connect(event)}>
                <div>
                  <div className="mb-2 text-sm font-medium">使用情况</div>
                  <div className="inline-flex rounded-lg border border-line p-1">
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
                </div>

                <div>
                  <div className="mb-2 text-sm font-medium">连接方式</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {SOURCES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={!item.ready}
                        className={`rounded-lg border p-3 text-left text-sm transition ${
                          source === item.id && item.ready ? 'border-brand bg-brand/5' : 'border-line'
                        } ${item.ready ? 'hover:border-brand' : 'cursor-not-allowed opacity-50'}`}
                        onClick={() => setSource(item.id)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{item.name}</span>
                          {item.ready ? null : <span className="text-[11px] text-muted">即将支持</span>}
                        </div>
                        <p className="mt-1 text-xs leading-5 text-muted">{item.note}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <Field
                  label="地址"
                  hint="使用电脑上已有的登录状态，不需要在这里填密码。"
                >
                  <TextInput
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="git@github.com:you/kbo-base.git"
                  />
                </Field>

                <details className="text-sm">
                  <summary className="cursor-pointer text-muted">更多选项</summary>
                  <div className="mt-3 max-w-xs">
                    <Field label="分支">
                      <TextInput value={branch} onChange={(event) => setBranch(event.target.value)} />
                    </Field>
                  </div>
                </details>

                {notice ? <Callout tone="warning">{notice}</Callout> : null}
                {error ? <Callout tone="danger">{error}</Callout> : null}

                <div className="flex items-center gap-4">
                  <Button type="submit" variant="primary" disabled={busy}>
                    {busy ? '连接中…' : firstUse ? '创建' : '连接'}
                  </Button>
                  <span className="text-xs text-muted">
                    {firstUse ? '第一次连接会创建新的清单。' : '会读取已有清单，不覆盖。'}
                  </span>
                </div>
              </form>
            </Card>
          ) : (
            <>
              <Card>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold">同步空间已连接</h2>
                    <p className="mt-1 break-all font-mono text-xs text-muted">{startup.baseRemote}</p>
                  </div>
                  <span className="rounded-full border border-line px-2.5 py-1 text-xs text-muted">
                    已连接
                  </span>
                </div>
              </Card>

              {vaults.length > 0 ? (
                <Card>
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold">已有知识库</h2>
                    <Button className="text-xs" onClick={() => window.location.assign('/base.html')}>
                      打开管理
                    </Button>
                  </div>
                  <div className="mt-3 flex flex-col">
                    {vaults.map((vault) => (
                      <div
                        key={vault.id}
                        className="flex items-center justify-between gap-4 border-t border-line py-3 text-sm first:border-t-0"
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
                ) : (
                  <p className="text-sm text-muted">设备尚未初始化，无法添加知识库。</p>
                )}
              </Card>
            </>
          )}
        </section>
      </main>

      <footer className="border-t border-[#151b21] bg-[#242b33]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-8 py-2 font-mono text-[11px] text-white/45">
          <span>{connected ? `已连接 · ${startup.baseRemote}` : '未连接'}</span>
          <span>
            {vaults.length} 个知识库 · KBO 0.1
          </span>
        </div>
      </footer>
    </div>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Welcome />);
