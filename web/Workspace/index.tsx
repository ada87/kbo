import { useEffect, useMemo, useState, type FC, type ReactElement } from 'react';
import { Card, Chip, Link } from '@heroui/react';
import { API } from '../utils/api';
import { AssistantMarkdown } from '../components/Markdown';
import { AppShell } from '../components/AppShell';
import { Notice } from '../components/Notice';

function formatTime(value: number): string {
  return new Date(value).toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function WorkspaceContent(): ReactElement {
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
        const listing = await API.listVaults();
        setVaultName(
          listing.vaults.find((vault) => vault.id === vaultId)?.name ?? vaultId,
        );
        setDocuments(await API.listRecentDocuments(100, vaultId));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    })();
  }, [vaultId]);

  const openDocument = async (document: BaseDocumentSummary): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setSelected(await API.readDocument(document.id, vaultId));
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
            <Chip size="sm" variant="soft" color="accent">
              {vaultName}
            </Chip>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <Link href={`/reader.html?${query}`} className="text-xs">
              Reader
            </Link>
            <Link href={`/ai.html?${query}`} className="text-xs">
              Agent
            </Link>
            <Link href="/base.html" className="text-xs">
              Base
            </Link>
          </div>
        </div>
        <div className="ai-scroll min-h-0 flex-1 overflow-y-auto p-2">
          {documents.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">没有可显示的文档。</p>
          ) : (
            <ul className="space-y-0.5">
              {documents.map((document) => (
                <li key={document.id}>
                  <Card.Root<'button'>
                    render={(props) => (
                      <button
                        type="button"
                        {...props}
                        onClick={() => void openDocument(document)}
                      />
                    )}
                    variant="transparent"
                    className={`w-full gap-0.5 rounded-md px-2 py-2 text-left hover:bg-card ${
                      selected?.id === document.id ? 'bg-card' : ''
                    }`}
                  >
                    <span className="truncate text-sm font-medium">{document.title}</span>
                    <span className="truncate text-[11px] text-muted">{document.path}</span>
                  </Card.Root>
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
            {error ? <Notice tone="danger">{error}</Notice> : null}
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

export const Workspace: FC = () => (
  <AppShell page="workspace" autoRouteLastVault>
    <WorkspaceContent />
  </AppShell>
);
