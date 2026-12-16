import i18n, { ensureLanguage } from './i18n'; // initialise i18next before any component renders
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css'; // design tokens: load before any other CSS
import './styles/app.css';
import App from './App';

// Wait for the reader's language before the first paint, so nobody sees a
// frame of English first. ensureLanguage never rejects.
void ensureLanguage(i18n.language).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
