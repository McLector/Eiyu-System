import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';

import RootPage from './RootPage';
import RequireAuth from './RequireAuth';
import ProtectedLayout from './ProtectedLayout';
import AuthPage from './pages/AuthPage';
import PasswordRecoveryPage from './pages/PasswordRecoveryPage';
import AuthCallbackPage from './pages/AuthCallbackPage';
import BoardPage from './pages/BoardPage';
import SettingsPage from './pages/SettingsPage';
import LegalPage from './pages/LegalPage';
import { lazyPage } from './lib/lazy-route';

export const routes: RouteObject[] = [
  { path: '/', element: <RootPage /> },
  // Public for everyone, signed in or not: Google's consent screen links here.
  { path: '/privacy', element: <LegalPage documentId="privacy" /> },
  { path: '/terms', element: <LegalPage documentId="terms" /> },
  { path: '/auth', element: <AuthPage /> },
  { path: '/auth/recovery', element: <PasswordRecoveryPage /> },
  { path: '/auth/callback', element: <AuthCallbackPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <ProtectedLayout />,
        children: [
          { path: '/board', element: <BoardPage /> },
          // Fetched on first visit: Status carries the charts library, which is a quarter of the app.
          { path: '/status', ...lazyPage(() => import('./pages/StatusPage')) },
          { path: '/longquests', ...lazyPage(() => import('./web/WebLongQuests')) },
          { path: '/gym', ...lazyPage(() => import('./web/WebGym')) },
          { path: '/settings', element: <SettingsPage /> },
          { path: '/history', ...lazyPage(() => import('./pages/HistoryPage')) },
          { path: '/quest-editor/:id?', ...lazyPage(() => import('./pages/QuestEditorPage')) },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
];

export const router = createBrowserRouter(routes);
