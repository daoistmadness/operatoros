import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { getRouter } from './router';

const router = getRouter();

const root = document.getElementById('root');
if (!root) throw new Error('OperatorOS document is missing its root element.');

createRoot(root).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);

if (process.env.NODE_ENV === 'development') {
  const reload = new EventSource('/__dev/reload');
  reload.onmessage = (event) => {
    if (event.data === 'reload') window.location.reload();
  };
}
