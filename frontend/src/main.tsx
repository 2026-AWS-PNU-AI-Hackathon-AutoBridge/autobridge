import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Providers from './app/providers';
import { BrowserRouter } from 'react-router';
import App from './app/App';

import './styles/tokens.css';
import './styles/global.css';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Providers>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </Providers>
  </StrictMode>,
);
