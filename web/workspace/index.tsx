import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type {
  BaseDocumentContent,
  BaseDocumentSummary,
} from '../../src/vault/base-document-store';
import { createBaseApi } from '../../src/base/ui/api';
import { AssistantMarkdown } from '../assistant/Markdown';
import { AppShell } from '../shell/AppShell';
import '../app.css';
import '../assistant/assistant.css';

function formatTime(value: number): string {
  return new Date(value).toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function WorkspacePage(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const vaultId = useMemo(
    () => new URLSearchParams(window.location.search).get('vault') ?? '',
    [],
  );
  const [vaultName, setVaultName] = useState(vaultId);
  const [documents, setDocuments] = useState<BaseDocumentSummary[]>([]);
  const [selected, setSelected] = useState<BaseDocumentContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!vaultId) return;
    void (async () => {
      try {
        const listing = await api.listVaults();
        setVaultName(
          listing.vaults.find((vault) => vault.id === vaultId)?.name ?? vaultId,
        );
        setDocuments(await api.listRecentDocuments(100, vaultId));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    })();
  }, [api, vaultId]);

  const openDocument = async (document: BaseDocumentSummary): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setSelected(await api.readDocument(document.id, vaultId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const query = `vault=${encodeURIComponent(vaultId)}`;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-app text-ink">
      <aside className="flex w-80 shrink-0 flex-col border-r border-line">
        <div className="border-b border-line p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-lg font-semibold">Workspace</div>
              <div className="text-xs text-muted">preview · read-only</div>
            </div>
            <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[10px] text-brand">
              {vaultName}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <a className="underline underline-offset-2" href={`/reader.html?${query}`}>
              Reader
            </a>
            <a className="underline underline-offset-2" href={`/assistant.html?${query}`}>
              Agent
            </a>
            <a className="underline underline-offset-2" href="/base.html">
              Base
            </a>
          </div>
        </div>
        <div className="ai-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {documents.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">没有可显示的文档。</p>
          ) : (
            <ul className="space-y-0.5">
              {documents.map((document) => (
                <li key={document.id}>
                  <button
                    type="button"
                    className={`w-full rounded-md px-2 py-2 text-left hover:bg-card ${
                      selected?.id === document.id ? 'bg-card' : ''
                    }`}
                    onClick={() => void openDocument(document)}
                  >
                    <div className="truncate text-sm font-medium">{document.title}</div>
                    <div className="truncate text-[11px] text-muted">
                      {document.path}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <div className="truncate text-sm text-muted">
            {selected ? `${vaultName} / ${selected.path}` : '选择左侧文档预览'}
          </div>
          <div className="text-xs text-muted">
            {selected ? formatTime(selected.updatedAt) : ''}
          </div>
        </header>
        <div className="ai-scroll min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-6 py-8">
            {error ? (
              <div className="ai-error rounded-md px-3 py-2 text-sm">{error}</div>
            ) : null}
            {busy ? <div className="text-sm text-muted">加载中…</div> : null}
            {selected ? (
              <>
                <h1 className="text-2xl font-semibold">{selected.title}</h1>
                <div className="mt-1 text-xs text-muted">
                  {selected.vaultName} · {selected.path}
                </div>
                <div className="mt-6">
                  <AssistantMarkdown text={selected.content} />
                </div>
              </>
            ) : (
              <div className="mt-16 text-center text-sm text-muted">
                <p className="text-lg font-medium text-ink">Workspace preview</p>
                <p className="mt-2">
                  v1 先提供文档列表和只读预览；文件树、编辑器和终端在后续阶段实现。
                </p>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

createRoot(root).render(
  <AppShell page="workspace" autoRouteLastVault>
    <WorkspacePage />
  </AppShell>,
);
