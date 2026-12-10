export function describeToolInput(name: string, input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const value = input as Record<string, unknown>;
  if (name === 'searchDocuments' && typeof value.query === 'string') {
    return `“${value.query}”`;
  }
  if (name === 'readDocument' && typeof value.id === 'string') {
    return value.id;
  }
  return '';
}

export function describeToolResult(name: string, output: unknown): string {
  if (!output || typeof output !== 'object') return '';
  const value = output as Record<string, unknown>;

  if (name === 'listVaults') {
    const vaults = Array.isArray(value.vaults) ? value.vaults : [];
    return `${vaults.length} 个 Vault`;
  }
  if (name === 'searchDocuments' || name === 'listRecent') {
    const documents = Array.isArray(value.documents) ? value.documents : [];
    return `${documents.length} 篇文档`;
  }
  if (name === 'readDocument') {
    const title = typeof value.title === 'string' ? value.title : '';
    const path = typeof value.path === 'string' ? value.path : '';
    const truncated = value.truncated === true ? ' · 已截断' : '';
    return [title, path].filter(Boolean).join(' · ') + truncated;
  }
  return '';
}
