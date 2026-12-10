import { createRoot } from 'react-dom/client';
import { AssistantApp } from './assistant/AssistantApp';
import { AppShell } from './shell/AppShell';
import './app.css';
import './assistant/assistant.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(
  <AppShell page="assistant">
    <AssistantApp />
  </AppShell>,
);
