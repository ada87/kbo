import { useEffect, useRef, useState, type FC } from 'react';
import { Cog6ToothIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { API } from '../utils/api';
import { isTauri } from '../utils/platform';
import { Welcome } from './Welcome';
import { LocalMode } from './LocalMode';
import { SyncMode } from './SyncMode';
import { SettingsPopover } from './SettingsPopover';

type Step = 'welcome' | 'local' | 'sync' | 'restore';

// 1. 仅本机使用           -    只在本地电脑上运行，不同步
// 2. 自部署主库           -    将main vault放置自部署服务内，支持 webdav, git, s3 等同步方式 
// 3. 从之前的主仓库还原    -    非首次使用，从旧的valut还原，支持 webdav, git, s3 等同步方式 

export const Setup: FC = () => {
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [step, setStep] = useState<Step>('welcome');
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const desktop = isTauri();

  useEffect(() => {
    let cancelled = false;
    void API.startup()
      .then((nextStartup) => {
        if (cancelled) return;
        setStartup(nextStartup);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const handlePointerDown = (event: MouseEvent): void => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [settingsOpen]);

  return (
    <div className="relative flex min-h-screen flex-col bg-app text-ink">
      <header className="flex items-center justify-between gap-4 px-8 pt-7 sm:px-10">
        <div className="flex items-center gap-3">
          <img
            src="/logo.svg"
            alt=""
            className="h-10 w-10"
            style={{ filter: 'var(--kbo-logo-filter)' }}
          />
          <h1 className="text-[16px] font-medium leading-tight text-muted">
            Knowledge Base Organizer
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <div ref={settingsRef} className="relative">
            <button
              type="button"
              aria-label="设置"
              title="设置"
              aria-haspopup="dialog"
              aria-expanded={settingsOpen}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-muted transition hover:bg-card hover:text-ink"
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <Cog6ToothIcon className="h-5 w-5" aria-hidden="true" />
            </button>
            {settingsOpen ? <SettingsPopover /> : null}
          </div>
          {desktop ? (
            <button
              type="button"
              aria-label="关闭"
              title="关闭"
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-muted transition hover:bg-card hover:text-ink"
              onClick={() => window.close()}
            >
              <XMarkIcon className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        {!startup ? (
          <p className="text-sm text-muted">{error ? `加载失败：${error}` : '加载中'}</p>
        ) : step === 'welcome' ? (
          <Welcome
            onLocal={() => setStep('local')}
            onSync={() => setStep('sync')}
            onRestore={() => setStep('restore')}
          />
        ) : step === 'local' ? (
          <LocalMode startup={startup} onBack={() => setStep('welcome')} />
        ) : (
          <SyncMode
            mode={step === 'restore' ? 'restore' : 'sync'}
            onBack={() => setStep('welcome')}
            onDone={(remote) =>
              setStartup((current) => (current ? { ...current, baseRemote: remote } : current))
            }
          />
        )}
      </main>

      <footer className="border-t border-line/40 py-1 text-center font-mono text-[11px] text-muted">
        version {__APP_VERSION__}
      </footer>
    </div>
  );
};