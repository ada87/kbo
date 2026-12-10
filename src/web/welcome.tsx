import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { StartupState } from '../base/dispatch';
import { createBaseApi } from '../base/ui/api';
import type { VaultSummary } from '../vault/base-document-store';
import { routeForVault } from './shell/routing';
import { AddVaultFlow } from './vault/AddVaultFlow';
import { BaseLinkForm } from './vault/BaseLinkForm';
import './app.css';

function errorOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Welcome(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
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

  if (error) {
    return <p className="p-8 text-sm text-red-600">加载失败：{error}</p>;
  }

  if (!startup) {
    return <p className="p-8 text-sm text-muted">加载中…</p>;
  }

  return (
    <div className="min-h-screen bg-app text-ink">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-6 px-6 py-12">
        <div className="flex items-center gap-4">
          <img src="/logo.svg" alt="KBO" className="h-14 w-14" />
          <div>
            <h1 className="text-2xl font-semibold">KBO</h1>
            <p className="text-sm text-muted">本机优先的知识库</p>
          </div>
        </div>

        <BaseLinkForm
          api={api}
          remote={startup.baseRemote}
          onLinked={(remote) => setStartup((current) => (current ? { ...current, baseRemote: remote } : current))}
        />

        {startup.baseRemote ? (
          <>
            {startup.lastVaultId ? (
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
              <section className="rounded-xl border border-line bg-card p-6">
                <h2 className="text-lg font-semibold">已有 Vault</h2>
                <div className="mt-3 flex flex-col gap-2">
                  {vaults.map((vault) => (
                    <div
                      key={vault.id}
                      className="flex items-center justify-between gap-3 border-t border-line pt-2 text-sm"
                    >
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

            <section className="rounded-xl border border-line bg-card p-6">
              {startup.deviceId ? (
                <AddVaultFlow
                  api={api}
                  deviceId={startup.deviceId}
                  existingIds={vaults.map((vault) => vault.id)}
                  onCreated={() => window.location.assign('/base.html')}
                />
              ) : (
                <p className="text-sm text-muted">设备尚未初始化，无法添加 Vault。</p>
              )}
            </section>
          </>
        ) : null}
      </div>
    </div>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Welcome />);
