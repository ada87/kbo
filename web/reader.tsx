import { createRoot } from 'react-dom/client';
import './utils/icons';
import { Reader } from './Reader/index';
import './reader.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
createRoot(root).render(<Reader />);
