import type { FC } from 'react';
import { AssistantApp } from './AssistantApp';
import { AppShell } from '../components/AppShell';

export const Ai: FC = () => (
  <AppShell page="ai">
    <AssistantApp />
  </AppShell>
);
