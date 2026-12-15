import { useState } from 'react';
import { Gem, LogIn, KeyRound } from 'lucide-react';
import { api } from '../lib/api';

export function LoginPage({ onLoggedIn, appEnv }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await api.post('/api/auth/login', { username, password });
      onLoggedIn();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-stone-100 p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl border border-stone-200 shadow-sm p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-500 text-amber-950 flex items-center justify-center">
            <Gem className="w-6 h-6" />
          </div>
          <div>
            <div className="font-extrabold text-lg text-stone-900 leading-tight">Ameer Jewellery ERP</div>
            <div className="text-xs text-stone-500">Sign in to continue</div>
          </div>
        </div>
        {appEnv && appEnv !== 'production' && (
          <div className="text-[11px] font-bold uppercase tracking-wide bg-sky-50 text-sky-800 border border-sky-200 rounded-lg px-3 py-1.5 text-center">
            {appEnv} environment - test data only
          </div>
        )}
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-stone-600 mb-1">Username</label>
            <input
              autoFocus
              autoComplete="username"
              value={username}
              onChange={e => setUsername(e.target.value)}
              className="w-full px-3 py-2.5 border border-stone-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-600 mb-1">Password</label>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full px-3 py-2.5 border border-stone-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none"
            />
          </div>
          {error && <div className="text-xs text-red-600 font-semibold">{error}</div>}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-sm rounded-xl flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogIn className="w-4 h-4" /> {busy ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function ChangePasswordPage({ user, forced, onDone, onCancel }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (next !== confirm) return setError('New passwords do not match');
    setBusy(true);
    try {
      await api.post('/api/auth/change-password', { current_password: current, new_password: next });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const input = 'w-full px-3 py-2.5 border border-stone-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none';
  return (
    <div className={forced ? 'min-h-screen flex items-center justify-center bg-stone-100 p-4' : 'flex justify-center pt-6'}>
      <div className="w-full max-w-sm bg-white rounded-2xl border border-stone-200 shadow-sm p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <KeyRound className="w-5 h-5 text-amber-600" />
          <div>
            <div className="font-bold text-stone-900">Change password</div>
            <div className="text-xs text-stone-500">
              {forced ? `Welcome ${user?.full_name || user?.username}. Please set your own password to continue.` : `Signed in as ${user?.username}`}
            </div>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <input type="password" placeholder="Current password" autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} className={input} />
          <input type="password" placeholder="New password (min 8 characters)" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} className={input} />
          <input type="password" placeholder="Confirm new password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className={input} />
          {error && <div className="text-xs text-red-600 font-semibold">{error}</div>}
          <div className="flex gap-2">
            {!forced && (
              <button type="button" onClick={onCancel} className="flex-1 py-2.5 border border-stone-300 rounded-xl text-sm font-bold cursor-pointer">
                Cancel
              </button>
            )}
            <button type="submit" disabled={busy} className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold text-sm rounded-xl cursor-pointer">
              Save password
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
