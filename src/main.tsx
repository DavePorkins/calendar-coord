import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Optional PWA registration; app works normally without it.
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
);
