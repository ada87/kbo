import type { Send } from './type';

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Base API HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

type DocsInput = { id?: string; query?: string; limit?: number; vaultId?: string };

function docsUrl(action: string, payload: unknown): string | undefined {
  const input = (payload ?? {}) as DocsInput;
  const vault: Record<string, string> = input.vaultId ? { vaultId: input.vaultId } : {};
  switch (action) {
    case 'docsVaults':
      return '/api/docs/vaults';
    case 'docsRecent':
      return `/api/docs/recent?${new URLSearchParams({ limit: String(input.limit ?? 20), ...vault })}`;
    case 'docsSearch':
      return `/api/docs/search?${new URLSearchParams({ q: input.query ?? '', limit: String(input.limit ?? 20), ...vault })}`;
    case 'docsRead':
      return `/api/docs/read?${new URLSearchParams({ id: input.id ?? '', ...vault })}`;
    default:
      return undefined;
  }
}

/** Browser transport: document reads are GET, every other action is one POST. */
export function httpSend(baseUrl = '/api/base'): Send {
  return <T>(action: string, payload?: unknown): Promise<T> => {
    if (action === 'snapshot') return fetch(baseUrl).then(readJson<T>);
    const url = docsUrl(action, payload);
    if (url) return fetch(url).then(readJson<T>);
    return fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload }),
    }).then(readJson<T>);
  };
}
