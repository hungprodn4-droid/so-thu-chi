import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import App from './App.tsx';
import { initAutoUpdateServiceWorker } from './lib/pwaAutoUpdate.ts';
import { initTheme } from './lib/theme.ts';

initTheme();
initAutoUpdateServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
