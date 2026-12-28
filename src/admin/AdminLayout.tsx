import React from 'react';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import { ThemeToggle } from '../components/ThemeToggle';
import type { AuthUser } from '../types';
import { BrokerSettings } from './BrokerSettings';
import { ResearchControl } from './ResearchControl';
import { SmtpSettings } from './SmtpSettings';
import { UserManagement } from './UserManagement';

interface AdminLayoutProps {
  user: AuthUser;
  currentPath: string;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  user,
  currentPath,
  onNavigate,
  onLogout,
}) => {
  if (user.role !== 'admin') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-red-700 dark:text-red-400">
            <ShieldAlert className="w-5 h-5" />
            <h1 className="font-display text-lg font-bold">Administrator Access Required</h1>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Signed in as <span className="font-mono">{user.email}</span> (Trader role). Please switch to an administrator account to access <span className="font-mono">/admin</span>.
          </p>
          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white rounded-lg cursor-pointer"
            >
              Return to Dashboard
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeSection = currentPath.startsWith('/admin/users')
    ? 'users'
    : currentPath.startsWith('/admin/brokers')
    ? 'brokers'
    : currentPath.startsWith('/admin/smtp')
    ? 'smtp'
    : 'research';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col transition-colors">
      <header className="sticky top-0 z-30 h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => onNavigate('/admin')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            SignalDesk Admin
          </button>

          <nav className="flex items-center gap-5 sm:gap-6 text-sm font-medium text-slate-600 dark:text-slate-400 overflow-x-auto">
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSection === 'research' ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4' : ''
              }`}
            >
              Overview
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/brokers')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSection === 'brokers' ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4' : ''
              }`}
            >
              Broker APIs
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/smtp')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSection === 'smtp' ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4' : ''
              }`}
            >
              Email SMTP
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/users')}
              className={`hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeSection === 'users' ? 'text-slate-900 dark:text-slate-100 underline underline-offset-4' : ''
              }`}
            >
              Users
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Trader App</span>
            </button>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        {activeSection === 'research' && <ResearchControl />}
        {activeSection === 'brokers' && <BrokerSettings />}
        {activeSection === 'smtp' && <SmtpSettings adminEmail={user.email} />}
        {activeSection === 'users' && <UserManagement currentAdminId={user.id} />}
      </main>
    </div>
  );
};
