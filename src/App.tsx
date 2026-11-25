import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from './admin/AdminLayout';
import { LoginView } from './components/LoginView';
import { setAuthToken } from './lib/api';
import { ThemeProvider } from './lib/theme';
import type { AuthUser } from './types';
import { UserDashboard } from './user/UserDashboard';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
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
    setAuthToken(null);
    setUser(null);
  }, []);

  const isAdminRoute = currentPath.startsWith('/admin');

  return (
    <ThemeProvider>
      {!user ? (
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
