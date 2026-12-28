import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Mail,
  RefreshCw,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { EmailEventType, SmtpOverview, SmtpSecurityMode } from '../types';

interface SmtpSettingsProps {
  adminEmail: string;
}

const EVENT_LABELS: Record<EmailEventType, string> = {
  NEW_RECOMMENDATION: 'New Rec',
  ALERT_TRIGGERED: 'User Alert',
  RECOMMENDATION_TRIGGERED: 'Target / SL',
  MARKET_NEWS: 'Market News',
  TEST: 'Test',
};

const SMTP_PRESETS: Array<{
  label: string;
  host: string;
  port: number;
  security: SmtpSecurityMode;
}> = [
  { label: 'Gmail', host: 'smtp.gmail.com', port: 587, security: 'starttls' },
  { label: 'Outlook / 365', host: 'smtp.office365.com', port: 587, security: 'starttls' },
  { label: 'Zoho', host: 'smtp.zoho.in', port: 465, security: 'ssl' },
  { label: 'Brevo', host: 'smtp-relay.brevo.com', port: 587, security: 'starttls' },
];

export const SmtpSettings: React.FC<SmtpSettingsProps> = ({ adminEmail }) => {
  const [overview, setOverview] = useState<SmtpOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState<string>('587');
  const [security, setSecurity] = useState<SmtpSecurityMode>('starttls');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromName, setFromName] = useState('SignalDesk Alerts');
  const [fromEmail, setFromEmail] = useState('');
  const [replyTo, setReplyTo] = useState('');

  const [notifyNewRecommendation, setNotifyNewRecommendation] = useState(true);
  const [notifyAlertTriggered, setNotifyAlertTriggered] = useState(true);
  const [notifyRecommendationTriggered, setNotifyRecommendationTriggered] = useState(true);
  const [notifyMarketNews, setNotifyMarketNews] = useState(true);

  const [testRecipient, setTestRecipient] = useState(adminEmail || '');

  const loadConfig = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<SmtpOverview>('/api/admin/smtp');
      setOverview(res);
      setEnabled(res.enabled);
      setHost(res.host);
      setPort(String(res.port || 587));
      setSecurity(res.security || 'starttls');
      setUsername(res.username);
      setFromName(res.fromName || 'SignalDesk Alerts');
      setFromEmail(res.fromEmail);
      setReplyTo(res.replyTo || '');
      setNotifyNewRecommendation(res.notifyNewRecommendation);
      setNotifyAlertTriggered(res.notifyAlertTriggered);
      setNotifyRecommendationTriggered(res.notifyRecommendationTriggered);
      setNotifyMarketNews(res.notifyMarketNews);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load SMTP configuration',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  const applyPreset = (preset: (typeof SMTP_PRESETS)[number]) => {
    setHost(preset.host);
    setPort(String(preset.port));
    setSecurity(preset.security);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/admin/smtp', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          host: host.trim(),
          port: Number(port) || 587,
          security,
          username: username.trim(),
          password,
          fromName: fromName.trim(),
          fromEmail: fromEmail.trim(),
          replyTo: replyTo.trim(),
          notifyNewRecommendation,
          notifyAlertTriggered,
          notifyRecommendationTriggered,
          notifyMarketNews,
        }),
      });
      setPassword('');
      setFeedback({ type: 'ok', text: res.message });
      await loadConfig();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save SMTP settings',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setTesting(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/admin/smtp/test', {
        method: 'POST',
        body: JSON.stringify({
          recipient: testRecipient.trim(),
          host: host.trim(),
          port: Number(port) || 587,
          security,
          username: username.trim(),
          password,
          fromName: fromName.trim(),
          fromEmail: fromEmail.trim(),
          replyTo: replyTo.trim(),
        }),
      });
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
      await loadConfig();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to send test email',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleClearLogs = async () => {
    setClearingLogs(true);
    try {
      await apiRequest('/api/admin/smtp/logs', { method: 'DELETE' });
      await loadConfig();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear delivery logs',
      });
    } finally {
      setClearingLogs(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="space-y-6">
        <div className="h-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        <div className="h-48 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
            Email SMTP Configuration &amp; Auto Alerts
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
            Automatically email registered users on new recommendations, triggered alerts, target/SL hits, and high-impact market news.
          </p>
        </div>
        <div className="flex items-center gap-3 self-start sm:self-center shrink-0">
          <div className="text-right text-xs">
            <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {overview?.eligibleRecipients ?? 0} Active Recipients
            </div>
            <div className="text-slate-500 dark:text-slate-400">
              {overview?.enabled ? 'Auto-email ON' : 'Auto-email OFF'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadConfig()}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Refresh SMTP status"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 text-sm rounded-xl border flex items-center gap-2.5 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800/80'
              : 'bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-200 border-red-200 dark:border-red-800/80'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main SMTP Settings Form */}
        <form
          onSubmit={handleSave}
          className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  SMTP Server Settings
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Status: {overview?.lastStatus || 'Not configured'}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600"
              />
              <span>Enable Auto Emails</span>
            </label>
          </div>

          {/* Provider Presets */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400">Quick presets:</span>
            {SMTP_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(p)}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-6">
              <label htmlFor="smtp-host" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                SMTP Host
              </label>
              <input
                id="smtp-host"
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="smtp.gmail.com"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="smtp-port" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Port
              </label>
              <input
                id="smtp-port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => {
                  const val = e.target.value;
                  setPort(val);
                  if (val === '465') setSecurity('ssl');
                  else if (val === '587' || val === '2525') setSecurity('starttls');
                }}
                placeholder="587"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="sm:col-span-3">
              <label htmlFor="smtp-security" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Security
              </label>
              <select
                id="smtp-security"
                value={security}
                onChange={(e) => {
                  const next = e.target.value as SmtpSecurityMode;
                  setSecurity(next);
                  if (next === 'ssl' && (port === '587' || port === '25' || port === '2525')) {
                    setPort('465');
                  } else if (next === 'starttls' && port === '465') {
                    setPort('587');
                  }
                }}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="starttls">STARTTLS</option>
                <option value="ssl">SSL / TLS</option>
                <option value="none">None</option>
              </select>
            </div>
          </div>

          {port === '25' && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Port 25 is blocked on most cloud servers and causes connection timeouts. Use port <span className="font-mono font-semibold">587</span> (STARTTLS) or <span className="font-mono font-semibold">465</span> (SSL/TLS).
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="smtp-user" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                SMTP Username
              </label>
              <input
                id="smtp-user"
                type="text"
                autoComplete="off"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="alerts@yourdomain.com"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label htmlFor="smtp-pass" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                SMTP Password / App Password{' '}
                {overview?.hasPassword && `(Saved: ${overview.passwordMasked})`}
              </label>
              <input
                id="smtp-pass"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={overview?.hasPassword ? 'Leave blank to keep saved password' : 'Enter SMTP / App password'}
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="smtp-from-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                From Name
              </label>
              <input
                id="smtp-from-name"
                type="text"
                value={fromName}
                onChange={(e) => setFromName(e.target.value)}
                placeholder="SignalDesk Alerts"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label htmlFor="smtp-from-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                From Email
              </label>
              <input
                id="smtp-from-email"
                type="email"
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
                placeholder="alerts@yourdomain.com"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label htmlFor="smtp-reply-to" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Reply-To (Optional)
              </label>
              <input
                id="smtp-reply-to"
                type="email"
                value={replyTo}
                onChange={(e) => setReplyTo(e.target.value)}
                placeholder="support@yourdomain.com"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            SMTP credentials stay on the server only and are never exposed to trader clients. For Gmail, generate a 16-character App Password with 2-Step Verification enabled.
          </p>

          <div className="pt-1">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save SMTP Settings'}
            </button>
          </div>
        </form>

        {/* Right Column: Auto Notification Triggers + Test Email */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Automatic Email Triggers
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Choose which events auto-email registered users (click Save SMTP Settings after changing).
              </p>
            </div>

            <div className="space-y-3">
              {[
                {
                  id: 'trig-new-rec',
                  checked: notifyNewRecommendation,
                  onChange: setNotifyNewRecommendation,
                  title: 'New Qualified Recommendations',
                  desc: 'Sends entry, T1, T2, SL & thesis for new Stocks, F&O & Commodities calls to all active users.',
                },
                {
                  id: 'trig-alert',
                  checked: notifyAlertTriggered,
                  onChange: setNotifyAlertTriggered,
                  title: 'Custom User Alerts Triggered',
                  desc: 'Emails the user immediately when their Price, RSI, VWAP, or MACD alert condition fires.',
                },
                {
                  id: 'trig-rec-hit',
                  checked: notifyRecommendationTriggered,
                  onChange: setNotifyRecommendationTriggered,
                  title: 'Recommendation Hit (Target 1 / 2 / SL)',
                  desc: 'Notifies all active users when a tracked recommendation reaches Target 1, Target 2, or Stop Loss.',
                },
                {
                  id: 'trig-news',
                  checked: notifyMarketNews,
                  onChange: setNotifyMarketNews,
                  title: 'Big Market-Impact News Announcements',
                  desc: 'Detects RBI, Fed/FOMC, Budget, CPI/GDP, tariff, geopolitical, SEBI & crude oil shocks automatically.',
                },
              ].map((item) => (
                <label
                  key={item.id}
                  htmlFor={item.id}
                  className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                >
                  <input
                    id={item.id}
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => item.onChange(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleSendTest}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3"
          >
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Verify Delivery
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Save your SMTP settings first, then send a live test email.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="email"
                required
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                placeholder="you@example.com"
                className="flex-1 px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={testing}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testing ? 'Sending...' : 'Send Test Email'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Email Delivery Logs */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Email Delivery Log ({overview?.recentLogs.length ?? 0})
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Latest automated recommendation, alert, target/SL hit, market news, and test messages
            </p>
          </div>
          {(overview?.recentLogs.length ?? 0) > 0 && (
            <button
              type="button"
              disabled={clearingLogs}
              onClick={handleClearLogs}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>

        {(overview?.recentLogs.length ?? 0) === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No emails sent yet. Save your SMTP server details and send a test email to confirm delivery.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">Time (IST)</th>
                  <th className="py-2.5 px-3">Event</th>
                  <th className="py-2.5 px-3">Recipient</th>
                  <th className="py-2.5 px-3">Subject</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview!.recentLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {EVENT_LABELS[log.eventType] || log.eventType}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {log.recipient}
                    </td>
                    <td className="py-2.5 px-3 text-slate-900 dark:text-slate-100">
                      <div>{log.subject}</div>
                      {log.error && (
                        <div className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">
                          {log.error}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <span
                        className={`font-mono font-semibold ${
                          log.status === 'SENT'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
