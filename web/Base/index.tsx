import { useEffect, useState, type FC } from 'react';
import { API } from '../utils/api';
import { BaseApp } from './BaseApp';
import type { BaseSnapshot } from './types';

const pageStyle = { padding: 24, fontFamily: 'Inter, Segoe UI, system-ui, sans-serif' };

export const Base: FC = () => {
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
};
