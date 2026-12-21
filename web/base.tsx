import { createRoot } from 'react-dom/client';
import { Base } from './pages/Base';
import './app.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Base />);
