import type { ReactElement } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

function linkifyCitations(text: string): string {
  return text.replace(
    /\[\[([a-zA-Z0-9_-]+)[:/]([^\]\n]+)\]\]/g,
    (_match, vaultId: string, path: string) => {
      const href = `/reader.html?vault=${encodeURIComponent(vaultId)}&path=${encodeURIComponent(path)}`;
      return `[${path}](${href})`;
    },
  );
}

export function AssistantMarkdown({ text }: { text: string }): ReactElement {
  return (
    <div className="ai-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children, ...props }) => {
            const external = href?.startsWith('http://') || href?.startsWith('https://');
            return (
              <a
                {...props}
                href={href}
                {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="ai-table-wrap">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {linkifyCitations(text)}
      </ReactMarkdown>
    </div>
  );
}
