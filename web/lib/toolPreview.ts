export function describeToolInput(name: string, input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const value = input as Record<string, unknown>;
  if (name === 'searchDocuments' && typeof value.query === 'string') {
    return `“${value.query}”`;
  }
  if (name === 'searchMaterials' && typeof value.query === 'string') {
    return `“${value.query}”`;
  }
  if (name === 'readDocument' && typeof value.id === 'string') {
    return value.id;
  }
  if (name === 'readMaterial' && typeof value.path === 'string') {
    return value.path;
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
  if (name === 'listMaterials') {
    const entries = Array.isArray(value.entries) ? value.entries : [];
    return `${entries.length} 个材料`;
  }
  if (name === 'searchMaterials') {
    const hits = Array.isArray(value.hits) ? value.hits : [];
    const truncated = value.truncated === true ? ' · 已截断' : '';
    return `${hits.length} 个匹配` + truncated;
  }
  if (name === 'readMaterial') {
    const entryName = typeof value.entryName === 'string' ? value.entryName : '';
    const path = typeof value.path === 'string' ? value.path : '';
    const truncated = value.truncated === true ? ' · 已截断' : '';
    return [entryName, path].filter(Boolean).join(' · ') + truncated;
  }
  return '';
}
