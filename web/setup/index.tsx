import { useEffect, useState, type FC } from 'react';
import { createRoot } from 'react-dom/client';
import { API } from '../../src/base/ui/api';
import { Welcome } from './Welcome';
import { LocalMode } from './LocalMode';
import { SyncMode } from './SyncMode';

import type { StartupState } from '../../src/base/dispatch';
import type { VaultSummary } from '../../src/vault/baseDocumentStore';
import '../app.css';

type Step = 'welcome' | 'local' | 'sync';


const Setup: FC = () => {
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const [step, setStep] = useState<Step>('welcome');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
  }, []);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([API.startup(), API.listVaults()])
      .then(([nextStartup, listing]) => {
        if (cancelled) return;
        setStartup(nextStartup);
        setVaults(listing.vaults);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

      <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        {!startup ? (
          <p className="text-sm text-muted">{error ? `加载失败：${error}` : '加载中'}</p>
        ) : step === 'welcome' ? (
          <Welcome onLocal={() => setStep('local')} onSync={() => setStep('sync')} />
        ) : step === 'local' ? (
          <LocalMode  startup={startup} vaults={vaults} onBack={() => setStep('welcome')} />
        ) : (
          <SyncMode
            onBack={() => setStep('welcome')}
            onDone={(remote) =>
              setStartup((current) => (current ? { ...current, baseRemote: remote } : current))
            }
          />
        )}
      </main>

      <footer className="border-t border-line/40 py-1 text-center font-mono text-[11px] text-muted">
        version 0.1
      </footer>
    </div>
  );
};


createRoot(document.getElementById('root')!).render(<Setup />);
