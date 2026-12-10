import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { BaseSnapshot } from '../base/service';
import { BaseApp } from '../base/ui/BaseApp';
import { createBaseApi } from '../base/ui/api';
import { AppShell } from './shell/AppShell';
import './app.css';

function BasePage(): ReactElement {
  const api = useMemo(() => createBaseApi(), []);
  const [snapshot, setSnapshot] = useState<BaseSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .load()
      .then(setSnapshot)
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : String(caught)),
      );
  }, [api]);

  if (error) {
    return (
      <main style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <h1>Base</h1>
        <p>Failed to load Base: {error}</p>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <h1>Base</h1>
        <p>Loading Base…</p>
      </main>
    );
  }

  return <BaseApp initial={snapshot} api={api} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');

createRoot(root).render(
  <AppShell page="base">
    <BasePage />
  </AppShell>,
);
