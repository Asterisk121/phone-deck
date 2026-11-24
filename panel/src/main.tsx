import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyTheme, loadTheme } from './theme';

applyTheme(loadTheme()); // before the first paint, so the page never flashes the wrong style
createRoot(document.getElementById('root')!).render(<App />);
