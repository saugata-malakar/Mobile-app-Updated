import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { registerPwaServiceWorker } from './utils/pwaInstall';
import { applyTheme, getTheme } from './utils/theme';

applyTheme(getTheme());
registerPwaServiceWorker();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
