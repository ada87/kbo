import { createRoot } from 'react-dom/client';
import { Ai } from './pages/Ai';
import './app.css';
import './assistant/assistant.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Ai />);
