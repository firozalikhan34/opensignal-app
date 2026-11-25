import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, PlugZap, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { BrokerOverview } from '../types';

export const BrokerSettings: React.FC = () => {
  const [overview, setOverview] = useState<BrokerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Upstox form state
  const [upEnabled, setUpEnabled] = useState(false);
  const [upApiKey, setUpApiKey] = useState('');
  const [upApiSecret, setUpApiSecret] = useState('');
  const [upAccessToken, setUpAccessToken] = useState('');
  const [upRedirectUri, setUpRedirectUri] = useState('');
  const [savingUp, setSavingUp] = useState(false);
  const [testingUp, setTestingUp] = useState(false);

  // Angel One form state
  const [angEnabled, setAngEnabled] = useState(false);
  const [angApiKey, setAngApiKey] = useState('');
  const [angClientCode, setAngClientCode] = useState('');
  const [angMpin, setAngMpin] = useState('');
  const [angTotpSecret, setAngTotpSecret] = useState('');
  const [angTotpCode, setAngTotpCode] = useState('');
  const [angJwtToken, setAngJwtToken] = useState('');
  const [angFeedToken, setAngFeedToken] = useState('');
  const [showManualJwt, setShowManualJwt] = useState(false);
  const [savingAng, setSavingAng] = useState(false);
  const [generatingAng, setGeneratingAng] = useState(false);
  const [testingAng, setTestingAng] = useState(false);

  const loadBrokers = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<BrokerOverview>('/api/admin/brokers');
      setOverview(res);
      setUpEnabled(res.upstox.enabled);
      setUpRedirectUri(res.upstox.redirectUri);
      setAngEnabled(res.angelone.enabled);
      setAngClientCode(res.angelone.clientCode);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load broker configs',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBrokers();
  }, []);

  const handleSaveUpstox = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUp(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        '/api/admin/brokers/upstox',
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: upEnabled,
            apiKey: upApiKey,
            apiSecret: upApiSecret,
            accessToken: upAccessToken,
            redirectUri: upRedirectUri,
          }),
        }
      );
      setUpApiKey('');
      setUpApiSecret('');
      setUpAccessToken('');
      setFeedback({ type: 'ok', text: res.message });
      await loadBrokers();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save Upstox config',
      });
    } finally {
      setSavingUp(false);
    }
  };

  const handleSaveAngelOne = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAng(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        '/api/admin/brokers/angelone',
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: angEnabled,
            apiKey: angApiKey,
            clientCode: angClientCode,
            mpin: angMpin,
            totpSecret: angTotpSecret,
            jwtToken: angJwtToken,
            feedToken: angFeedToken,
          }),
        }
      );
      setAngApiKey('');
      setAngMpin('');
      setAngJwtToken('');
      setAngFeedToken('');
      setAngTotpSecret('');
      setFeedback({ type: 'ok', text: res.message });
      await loadBrokers();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save Angel One config',
      });
    } finally {
      setSavingAng(false);
    }
  };

  const handleGenerateAngelSession = async () => {
    setGeneratingAng(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        '/api/admin/brokers/angelone/generate-session',
        {
          method: 'POST',
          body: JSON.stringify({
            apiKey: angApiKey,
            clientCode: angClientCode,
            mpin: angMpin,
            totpSecret: angTotpSecret,
            totpCode: angTotpCode,
          }),
        }
      );
      if (res.ok) {
        setAngApiKey('');
        setAngMpin('');
        setAngTotpSecret('');
        setAngTotpCode('');
      }
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
      await loadBrokers();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to generate Angel One JWT session',
      });
    } finally {
      setGeneratingAng(false);
    }
  };

  const handleTest = async (provider: 'upstox' | 'angelone') => {
    setFeedback(null);
    if (provider === 'upstox') setTestingUp(true);
    else setTestingAng(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>(
        `/api/admin/brokers/${provider}/test`,
        { method: 'POST' }
      );
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
      await loadBrokers();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Connection test failed',
      });
    } finally {
      setTestingUp(false);
      setTestingAng(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        <div className="h-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
          Broker Market Data APIs (Upstox & Angel One)
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
          Configure read-only market quote credentials. Credentials stay on the server and are never exposed to trader clients.
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Upstox v2 Configuration */}
        <form
          onSubmit={handleSaveUpstox}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Upstox Developer API (v2)
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Status: {overview?.upstox.lastStatus || 'Not configured'}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={upEnabled}
                onChange={(e) => setUpEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600"
              />
              <span>Enable Feed</span>
            </label>
          </div>

          <div>
            <label htmlFor="up-apikey" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              API Key {overview?.upstox.hasApiKey && `(Saved: ${overview.upstox.apiKeyMasked})`}
            </label>
            <input
              id="up-apikey"
              type="text"
              value={upApiKey}
              onChange={(e) => setUpApiKey(e.target.value)}
              placeholder={overview?.upstox.hasApiKey ? 'Leave blank to keep saved key' : 'Enter Upstox API Key'}
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="up-secret" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              API Secret {overview?.upstox.apiSecretMasked && `(Saved: ${overview.upstox.apiSecretMasked})`}
            </label>
            <input
              id="up-secret"
              type="password"
              value={upApiSecret}
              onChange={(e) => setUpApiSecret(e.target.value)}
              placeholder={overview?.upstox.apiSecretMasked ? 'Leave blank to keep saved secret' : 'Enter Upstox API Secret'}
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="up-token" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Access Token {overview?.upstox.hasAccessToken && `(Saved: ${overview.upstox.accessTokenMasked})`}
            </label>
            <input
              id="up-token"
              type="password"
              value={upAccessToken}
              onChange={(e) => setUpAccessToken(e.target.value)}
              placeholder={overview?.upstox.hasAccessToken ? 'Leave blank to keep saved token' : 'Paste daily OAuth Access Token'}
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="up-redirect" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Redirect URI (optional)
            </label>
            <input
              id="up-redirect"
              type="url"
              value={upRedirectUri}
              onChange={(e) => setUpRedirectUri(e.target.value)}
              placeholder="https://your-app-domain/callback"
              className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={savingUp}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {savingUp ? 'Saving...' : 'Save Upstox Config'}
            </button>
            <button
              type="button"
              onClick={() => handleTest('upstox')}
              disabled={testingUp}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span>{testingUp ? 'Testing...' : 'Test Live Connection'}</span>
            </button>
          </div>
        </form>

        {/* Angel One SmartAPI Configuration */}
        <form
          onSubmit={handleSaveAngelOne}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Angel One SmartAPI
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Status: {overview?.angelone.lastStatus || 'Not configured'}
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={angEnabled}
                onChange={(e) => setAngEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600"
              />
              <span>Enable Feed</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ang-apikey" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                SmartAPI Key {overview?.angelone.hasApiKey && `(${overview.angelone.apiKeyMasked})`}
              </label>
              <input
                id="ang-apikey"
                type="text"
                value={angApiKey}
                onChange={(e) => setAngApiKey(e.target.value)}
                placeholder={overview?.angelone.hasApiKey ? 'Leave blank to keep saved key' : 'Enter SmartAPI Key'}
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label htmlFor="ang-client" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Client Code
              </label>
              <input
                id="ang-client"
                type="text"
                value={angClientCode}
                onChange={(e) => setAngClientCode(e.target.value)}
                placeholder="e.g. A123456"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="ang-mpin" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                4-Digit MPIN {overview?.angelone.hasMpin && '(Saved)'}
              </label>
              <input
                id="ang-mpin"
                type="password"
                inputMode="numeric"
                value={angMpin}
                onChange={(e) => setAngMpin(e.target.value)}
                placeholder={overview?.angelone.hasMpin ? 'Leave blank to keep MPIN' : 'Trading MPIN'}
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label htmlFor="ang-totp" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                TOTP Secret Key {overview?.angelone.hasTotpSecret && `(${overview.angelone.totpSecretMasked})`}
              </label>
              <input
                id="ang-totp"
                type="password"
                value={angTotpSecret}
                onChange={(e) => setAngTotpSecret(e.target.value)}
                placeholder={overview?.angelone.hasTotpSecret ? 'Keep saved secret' : 'Base32 TOTP secret'}
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                <span className="font-sans font-medium text-slate-800 dark:text-slate-200">Auto-Generated Session: </span>
                {overview?.angelone.hasJwtToken
                  ? `JWT (${overview.angelone.jwtTokenMasked})${
                      overview.angelone.hasFeedToken ? ` · Feed (${overview.angelone.feedTokenMasked})` : ''
                    }`
                  : 'Not generated yet'}
              </div>
              <button
                type="button"
                onClick={() => setShowManualJwt((v) => !v)}
                className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline self-start sm:self-auto cursor-pointer"
              >
                {showManualJwt ? 'Hide manual token fields' : 'Optional manual override'}
              </button>
            </div>

            {!overview?.angelone.hasTotpSecret && (
              <div>
                <label htmlFor="ang-totp-code" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  One-Time 6-Digit TOTP (if not saving TOTP Secret)
                </label>
                <input
                  id="ang-totp-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={angTotpCode}
                  onChange={(e) => setAngTotpCode(e.target.value)}
                  placeholder="Optional 6-digit authenticator code"
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}

            {showManualJwt && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label htmlFor="ang-jwt" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Manual JWT Token
                  </label>
                  <input
                    id="ang-jwt"
                    type="password"
                    value={angJwtToken}
                    onChange={(e) => setAngJwtToken(e.target.value)}
                    placeholder="Auto-filled on Generate Session"
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="ang-feed" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Manual Feed Token
                  </label>
                  <input
                    id="ang-feed"
                    type="password"
                    value={angFeedToken}
                    onChange={(e) => setAngFeedToken(e.target.value)}
                    placeholder="Auto-filled on Generate Session"
                    className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="submit"
              disabled={savingAng}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {savingAng ? 'Saving...' : 'Save Config'}
            </button>
            <button
              type="button"
              onClick={handleGenerateAngelSession}
              disabled={generatingAng}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{generatingAng ? 'Generating...' : 'Generate JWT Session'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleTest('angelone')}
              disabled={testingAng}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span>{testingAng ? 'Testing...' : 'Test Connection'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
