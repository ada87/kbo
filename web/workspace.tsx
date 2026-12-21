import { createRoot } from 'react-dom/client';
import { Workspace } from './Workspace/index';
import './app.css';
import './assistant/assistant.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
createRoot(root).render(<Workspace />);
