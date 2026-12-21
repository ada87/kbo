import type { FC } from 'react';
import { AssistantApp } from '../../assistant/AssistantApp';
import { AppShell } from '../../shell/AppShell';

export const Ai: FC = () => (
  <AppShell page="ai">
    <AssistantApp />
  </AppShell>
);
