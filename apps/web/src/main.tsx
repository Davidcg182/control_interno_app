import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, createApp } from '@/app';
import './index.css';

const { router, queryClient } = createApp({
  navigateExternal: (url) => {
    window.location.assign(url);
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(
  <StrictMode>
    <App router={router} queryClient={queryClient} />
  </StrictMode>,
);
