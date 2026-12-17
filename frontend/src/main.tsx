/**
 * Application entry point for the PickleSet React SPA.
 * Mounts the root `<App />` component inside React StrictMode and imports global design tokens/styles.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
