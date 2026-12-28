import { createRoot } from 'react-dom/client';
import './utils/icons';
import { Base } from './Base/index';
import './app.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');
createRoot(container).render(<Base />);
