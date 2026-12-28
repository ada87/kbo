import { createRoot } from 'react-dom/client';
import './utils/icons';
import { Workspace } from './Workspace/index';
import './app.css';
import './components/assistant.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
createRoot(root).render(<Workspace />);
