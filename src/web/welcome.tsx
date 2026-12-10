import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { StartupState } from '../base/dispatch';
import { createBaseApi } from '../base/ui/api';
import type { VaultSummary } from '../vault/base-document-store';
import { routeForVault, startupTarget } from './shell/routing';
import './app.css';

function slugOf(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'vault';
}

function errorOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Welcome(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [gitUrl, setGitUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.startup(), api.listVaults()])
      .then(([nextStartup, listing]) => {
        if (cancelled) return;
        setStartup(nextStartup);
        setVaults(listing.vaults);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(errorOf(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const target = startup ? startupTarget(startup) : null;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    if (!startup?.deviceId) {
      setError('Base 设备尚未初始化');
      return;
    }
    if (!name.trim() || !path.trim()) {
      setError('名称和目录路径都是必填的');
      return;
    }
    setBusy(true);
    try {
      const id = slugOf(name);
      await api.addVault({
        id,
        name: name.trim(),
        path: path.trim(),
        deviceId: startup.deviceId,
        ...(gitUrl.trim()
          ? {
              sync: {
                enabled: true,
                remote: {
                  provider: 'git',
                  url: gitUrl.trim(),
                  branch: 'main',
                  authType: 'system-git',
                },
                direction: 'bidirectional',
                trigger: 'manual',
                conflict: 'keep-both',
                autoCommit: true,
                autoPush: false,
                intervalMinutes: 30,
                include: [],
                exclude: ['.git/**'],
              },
            }
          : {}),
      });
      window.location.assign('/base.html');
    } catch (caught) {
      setError(errorOf(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-app text-ink">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-12">
        <div className="mb-10 flex items-center gap-4">
          <img src="/logo.svg" alt="KBO" className="h-14 w-14" />
          <div>
            <h1 className="text-2xl font-semibold">KBO</h1>
            <p className="text-sm text-muted">本机优先的知识库</p>
          </div>
        </div>

        {target === 'vault' && startup?.lastVaultId ? (
          <section className="rounded-xl border border-line bg-card p-6">
            <h2 className="text-lg font-semibold">继续使用</h2>
            <p className="mt-1 text-sm text-muted">上一次打开的是 {startup.lastVaultId}。</p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="rounded-md bg-brand px-4 py-2 text-sm text-on-brand"
                onClick={() => window.location.assign(routeForVault(startup.lastVaultId!, 'reader'))}
              >
                打开 Vault
              </button>
              <button
                type="button"
                className="rounded-md border border-line px-4 py-2 text-sm"
                onClick={() => window.location.assign('/base.html')}
              >
                进入 Base
              </button>
            </div>
          </section>
        ) : null}

        {vaults.length > 0 ? (
          <section className="mt-6 rounded-xl border border-line bg-card p-6">
            <h2 className="text-lg font-semibold">已有 Vault</h2>
            <div className="mt-3 flex flex-col gap-2">
              {vaults.map((vault) => (
                <div key={vault.id} className="flex items-center justify-between gap-3 border-t border-line pt-2 text-sm">
                  <div>
                    <div className="font-medium">{vault.name}</div>
                    <div className="text-xs text-muted">{vault.path}</div>
                  </div>
                  <button
                    type="button"
                    className="rounded-md border border-line px-3 py-1.5 text-xs"
                    onClick={() => window.location.assign(routeForVault(vault.id, 'reader'))}
                  >
                    打开
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="mt-4 rounded-md bg-brand px-4 py-2 text-sm text-on-brand"
              onClick={() => window.location.assign('/base.html')}
            >
              进入 Base
            </button>
          </section>
        ) : null}

        <section className="mt-6 rounded-xl border border-line bg-card p-6">
          <h2 className="text-lg font-semibold">添加第一个 Vault</h2>
          <p className="mt-1 text-sm text-muted">
            登记一个已有目录，可同时填写 Git 远程地址用于同步。自动 clone 尚未接入，先在本机准备好目录。
          </p>
          <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
            <label className="flex flex-col gap-1 text-sm">
              名称
              <input
                className="rounded-md border border-line bg-transparent px-3 py-2"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如 notes"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              目录路径
              <input
                className="rounded-md border border-line bg-transparent px-3 py-2"
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="D:\notes"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Git 远程（可选）
              <input
                className="rounded-md border border-line bg-transparent px-3 py-2"
                value={gitUrl}
                onChange={(event) => setGitUrl(event.target.value)}
                placeholder="git@github.com:you/notes.git"
              />
            </label>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                className="rounded-md bg-brand px-4 py-2 text-sm text-on-brand disabled:opacity-50"
                disabled={busy}
              >
                {busy ? '创建中…' : '添加并进入 Base'}
              </button>
              <a className="text-sm text-muted underline" href="/base.html">
                直接打开 Base
              </a>
            </div>
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
          </form>
        </section>
      </div>
    </div>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Welcome />);
