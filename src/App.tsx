import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from './admin/AdminLayout';
import { LoginView } from './components/LoginView';
import { apiRequest, setAuthToken } from './lib/api';
import { ThemeProvider } from './lib/theme';
import type { AuthUser } from './types';
import { UserDashboard } from './user/UserDashboard';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [restoringSession, setRestoringSession] = useState(true);
  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      try {
        const res = await apiRequest<{ token?: string; user: AuthUser }>('/api/auth/me');
        if (!active) return;
        if (res.token) {
          setAuthToken(res.token);
        }
        setUser(res.user);
      } catch {
        if (!active) return;
        setAuthToken(null);
        setUser(null);
      } finally {
        if (active) {
          setRestoringSession(false);
        }
      }
    };
    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setCurrentPath(nextPath);
  }, []);

  const handleAuthenticated = useCallback(
    (authedUser: AuthUser) => {
      setUser(authedUser);
      if (authedUser.role === 'admin' && currentPath.startsWith('/admin')) {
        navigate(currentPath);
      } else if (authedUser.role === 'admin' && currentPath === '/admin') {
        navigate('/admin');
      }
    },
    [currentPath, navigate]
  );

  const handleLogout = useCallback(() => {
    void apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
  }, []);

  const isAdminRoute = currentPath.startsWith('/admin');

  return (
    <ThemeProvider>
      {restoringSession ? (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
          <div className="text-center space-y-2">
            <div className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              SignalDesk
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Restoring session...
            </div>
          </div>
        </div>
      ) : !user ? (
        <LoginView
          isAdminRoute={isAdminRoute}
          onAuthenticated={handleAuthenticated}
          onNavigate={navigate}
        />
      ) : isAdminRoute ? (
        <AdminLayout
          user={user}
          currentPath={currentPath}
          onNavigate={navigate}
          onLogout={handleLogout}
        />
      ) : (
        <UserDashboard
          user={user}
          onLogout={handleLogout}
          onNavigate={navigate}
          onUserUpdate={setUser}
        />
      )}
    </ThemeProvider>
  );
}
