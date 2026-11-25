import React, { useEffect, useState } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AuthUser } from '../types';

interface UserManagementProps {
  currentAdminId: string;
}

export const UserManagement: React.FC<UserManagementProps> = ({ currentAdminId }) => {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'user' | 'admin'>('user');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ users: AuthUser[] }>('/api/admin/users');
      setUsers(res.users);
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load users',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const handleRegisterUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setMessage(null);
    try {
      const res = await apiRequest<{ user: AuthUser }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, role }),
      });
      setUsers((prev) => [res.user, ...prev]);
      setName('');
      setEmail('');
      setPassword('');
      setRole('user');
      setMessage({ type: 'ok', text: `Registered ${res.user.email} (${res.user.role}).` });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to register user',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (u: AuthUser) => {
    setMessage(null);
    const nextStatus = u.status === 'active' ? 'suspended' : 'active';
    try {
      const res = await apiRequest<{ user: AuthUser }>(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update user status',
      });
    }
  };

  const handleDeleteUser = async (u: AuthUser) => {
    setMessage(null);
    try {
      await apiRequest(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      setUsers((prev) => prev.filter((item) => item.id !== u.id));
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to remove user',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
          User Registration & Access Control
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
          Register new trader or administrator accounts and manage active platform access.
        </p>
      </div>

      {message && (
        <div
          className={`px-4 py-3 text-sm rounded-xl border ${
            message.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800/80'
              : 'bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-200 border-red-200 dark:border-red-800/80'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleRegisterUser}
          className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-slate-700 dark:text-slate-300" />
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Add / Register User
            </h3>
          </div>

          <div>
            <label htmlFor="usr-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Full Name
            </label>
            <input
              id="usr-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Priya Sharma"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="usr-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Email Address
            </label>
            <input
              id="usr-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="priya@firm.in"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="usr-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Temporary Password (min 6 chars)
            </label>
            <input
              id="usr-pass"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Role</label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['user', 'admin'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer capitalize ${
                    role === r
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {r === 'user' ? 'Trader User' : 'Admin'}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            {submitting ? 'Registering...' : 'Register Account'}
          </button>
        </form>

        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Registered Accounts ({users.length})
            </h3>
          </div>

          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">Loading users...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 hidden sm:table-cell">Created</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {users.map((u) => {
                    const isSelf = u.id === currentAdminId;
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{u.name}</div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{u.email}</div>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono uppercase text-slate-700 dark:text-slate-300">
                          {u.role}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          <span
                            className={`font-medium ${
                              u.status === 'active'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {u.status === 'active' ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 hidden sm:table-cell">
                          {new Date(u.createdAt).toLocaleDateString('en-IN')}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => handleToggleStatus(u)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              {u.status === 'active' ? 'Suspend' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => handleDeleteUser(u)}
                              aria-label={`Delete ${u.email}`}
                              className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30 rounded-md hover:bg-red-50 dark:hover:bg-red-950/60 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
