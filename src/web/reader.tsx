import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './reader.css';

type Vault = {
  id: string;
  name: string;
  description: string;
  path: string;
  role: string;
  available: boolean;
};

type DocSummary = {
  id: string;
  vaultId: string;
  vaultName: string;
  title: string;
  path: string;
  excerpt: string;
  updatedAt: number;
  tags: string[];
};

type Doc = DocSummary & {
  content: string;
};

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function formatTime(value: number): string {
  return new Date(value).toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function Reader(): ReactElement {
  const [vaults, setVaults] = useState<Vault[]>([]);
  const [vaultId, setVaultId] = useState('');
  const [docs, setDocs] = useState<DocSummary[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system');

  useEffect(() => {
    const stored = localStorage.getItem('kbo-theme');
    if (stored === 'light' || stored === 'dark') setTheme(stored);
  }, []);

  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    localStorage.setItem('kbo-theme', theme);
  }, [theme]);

  useEffect(() => {
    void (async () => {
      try {
        const listing = await getJson<{ vaults: Vault[] }>('/api/docs/vaults');
        const available = listing.vaults.filter((vault) => vault.available);
        setVaults(available);
        setVaultId(available[0]?.id ?? '');
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    })();
  }, []);

  useEffect(() => {
    if (!vaultId && vaults.length === 0) return;

    void (async () => {
      setBusy(true);
      setError(null);
      try {
        const params = new URLSearchParams({ limit: '50' });
        if (vaultId) params.set('vaultId', vaultId);
        setDocs(await getJson<DocSummary[]>(`/api/docs/recent?${params}`));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setBusy(false);
      }
    })();
  }, [vaultId, vaults.length]);

  const openDocument = async (id: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ id });
      if (vaultId) params.set('vaultId', vaultId);
      const document = await getJson<Doc>(`/api/docs/read?${params}`);
      setSelected(document);
      window.document.title = `${document.title} · KBO`;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const submitSearch = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;

    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ q: text, limit: '30' });
      if (vaultId) params.set('vaultId', vaultId);
      setDocs(await getJson<DocSummary[]>(`/api/docs/search?${params}`));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const clearSearch = async (): Promise<void> => {
    setQuery('');
    setBusy(true);
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (vaultId) params.set('vaultId', vaultId);
      setDocs(await getJson<DocSummary[]>(`/api/docs/recent?${params}`));
    } finally {
      setBusy(false);
    }
  };

  const currentVault = useMemo(
    () => vaults.find((vault) => vault.id === vaultId),
    [vaults, vaultId],
  );

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-name">KBO</div>
          <div className="brand-tagline">Own your knowledge base.</div>
        </div>

        <div className="controls">
          <select
            className="vault-select"
            value={vaultId}
            onChange={(event) => {
              setVaultId(event.target.value);
              setSelected(null);
            }}
          >
            {vaults.map((vault) => (
              <option key={vault.id} value={vault.id}>
                {vault.name}
              </option>
            ))}
          </select>

          <form className="search" onSubmit={(event) => void submitSearch(event)}>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索标题和正文"
            />
            <button type="submit">搜索</button>
          </form>
          {query ? (
            <button type="button" className="link-button" onClick={() => void clearSearch()}>
              清除搜索
            </button>
          ) : null}
        </div>

        <div className="doc-list">
          {docs.map((document) => (
            <button
              type="button"
              key={document.id}
              className={`doc-item ${selected?.id === document.id ? 'active' : ''}`}
              onClick={() => void openDocument(document.id)}
            >
              <span className="doc-title">{document.title}</span>
              <span className="doc-meta">
                {document.vaultName} · {formatTime(document.updatedAt)}
              </span>
              <span className="doc-excerpt">{document.excerpt}</span>
            </button>
          ))}
          {docs.length === 0 && !busy ? <div className="empty">没有文档</div> : null}
        </div>

        <div className="sidebar-footer">
          <a className="footer-link" href="/base.html">
            Base
          </a>
          {' · '}
          {currentVault ? `${currentVault.id} · ${currentVault.role}` : 'no vault'}
        </div>
      </aside>

      <main className="main">
        <div className="topbar">
          {selected ? (
            <>
              <span className="crumb">{selected.vaultName}</span>
              <span className="crumb-sep">/</span>
              <span className="crumb">{selected.path}</span>
            </>
          ) : (
            <span className="crumb">选择一篇文档开始阅读</span>
          )}
          <button
            type="button"
            className="theme-toggle"
            onClick={() =>
              setTheme((value) =>
                value === 'system' ? 'light' : value === 'light' ? 'dark' : 'system',
              )
            }
          >
            {theme === 'system' ? '跟随系统' : theme === 'light' ? '浅色' : '深色'}
          </button>
        </div>

        {error ? <div className="error">{error}</div> : null}

        {selected ? (
          <article className="article">
            <h1 className="article-title">{selected.title}</h1>
            <div className="article-meta">
              {selected.vaultName} · {formatTime(selected.updatedAt)}
              {selected.tags.length > 0 ? ` · ${selected.tags.join(', ')}` : ''}
            </div>
            <div className="markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{selected.content}</ReactMarkdown>
            </div>
          </article>
        ) : (
          <div className="placeholder">
            <h1>KBO</h1>
            <p>知识库已经启动。左侧选择 Vault 和文档。</p>
            <p className="muted">
              所有内容来自本机 Vault，不上传、不联网；关闭终端即停止服务。
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

createRoot(root).render(<Reader />);
