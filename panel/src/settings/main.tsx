import { createRoot } from 'react-dom/client';
import { reportErrors } from '../errors';
import { SettingsApp } from './SettingsApp';
import { applyTheme, loadTheme } from '../theme';

document.documentElement.dataset.page = 'settings'; // lets a style keep its painted backdrop (and its animated layers) off a page that is mostly text
applyTheme(loadTheme());
// Not wrapped in StrictMode on purpose: the sign-in code in the address bar works exactly once.
reportErrors(() => sessionStorage.getItem('phonebox.settingsToken'));
createRoot(document.getElementById('root')!).render(<SettingsApp />);
