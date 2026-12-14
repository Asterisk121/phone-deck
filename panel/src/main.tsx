import { createRoot } from 'react-dom/client';
import { getKey } from './api';
import { reportErrors } from './errors';
import { App } from './App';
import { reloadWhenUpdated } from './refresh';
import { applyTheme, loadTheme } from './theme';

applyTheme(loadTheme()); // before the first paint, so the page never flashes the wrong style
reportErrors(getKey);
createRoot(document.getElementById('root')!).render(<App />);
reloadWhenUpdated();
