import { createRoot } from 'react-dom/client';
import './utils/icons';
import { Ai } from './Ai/index';
import './app.css';
import './components/assistant.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Ai />);
