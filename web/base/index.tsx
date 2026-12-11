import { useEffect, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { BaseSnapshot } from '../../src/base/service';
import { API } from '../../src/base/ui';
import { BaseApp } from './BaseApp';
import '../app.css';

const pageStyle = { padding: 24, fontFamily: 'Inter, Segoe UI, system-ui, sans-serif' };

function BasePage(): ReactElement {
  const [snapshot, setSnapshot] = useState<BaseSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    API.load()
      .then((next) => {
        if (!cancelled) setSnapshot(next);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : String(caught));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <main style={pageStyle}>
        <h1>Base</h1>
        <p>无法加载 Base：{error}</p>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main style={pageStyle}>
        <h1>Base</h1>
        <p>正在加载 Base…</p>
      </main>
    );
  }

  return <BaseApp initial={snapshot} />;
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<BasePage />);
