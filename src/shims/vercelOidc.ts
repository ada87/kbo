/**
 * KBO does not use the Vercel AI Gateway. The AI SDK root import pulls in
 * `@ai-sdk/gateway`, which imports `@vercel/oidc`; that package uses dynamic
 * `require` and breaks ESM bundles produced by esbuild.
 *
 * Bundling this stub keeps the gateway code inert without shipping OIDC.
 */
export function getContext(): { headers: Record<string, string> } {
  return { headers: {} };
}

export async function getVercelOidcToken(): Promise<string> {
  throw new Error('Vercel AI Gateway is not supported by KBO');
}
