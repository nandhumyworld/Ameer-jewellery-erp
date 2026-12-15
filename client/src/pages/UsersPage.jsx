import { useEffect, useState } from 'react';
import { UserPlus, Users, ShieldCheck, KeyRound, Power } from 'lucide-react';
import { api } from '../lib/api';

const ROLE_BADGE = {
  ADMIN: 'bg-red-100 text-red-800',
  OWNER: 'bg-amber-100 text-amber-900',
  STAFF: 'bg-stone-200 text-stone-800'
};

export default function UsersPage({ currentUser }) {
  const [users, setUsers] = useState([]);
  const [features, setFeatures] = useState([]);
  const [matrix, setMatrix] = useState({ OWNER: {}, STAFF: {} });
  const [form, setForm] = useState({ username: '', full_name: '', role: 'STAFF', password: '' });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    const [u, f] = await Promise.all([api.get('/api/users'), api.get('/api/users/features')]);
    setUsers(u);
    setFeatures(f.features);
    setMatrix(f.matrix);
  };

  useEffect(() => {
    load().catch(err => setError(err.message));
  }, []);

  const flash = (text) => {
    setError('');
    setMsg(text);
    setTimeout(() => setMsg(''), 3000);
  };

  const createUser = async (e) => {
    e.preventDefault();
    try {
      await api.post('/api/users', form);
      flash(`User "${form.username}" created. They must change the password at first login.`);
      setForm({ username: '', full_name: '', role: 'STAFF', password: '' });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const updateUser = async (u, changes, okText) => {
    try {
      await api.patch(`/api/users/${u.id}`, changes);
      flash(okText);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const resetPassword = (u) => {
    const pw = window.prompt(`New temporary password for ${u.username} (min 8 characters):`);
    if (pw) updateUser(u, { new_password: pw }, `Password reset for ${u.username}. They must change it at next login.`);
  };

  const toggleFeature = async (role, key, enabled) => {
    try {
      await api.put('/api/users/features', { role, feature_key: key, enabled });
      setMatrix(m => ({ ...m, [role]: { ...m[role], [key]: enabled } }));
    } catch (err) {
      setError(err.message);
    }
  };

  const input = 'w-full px-2.5 py-2 border border-stone-300 rounded-lg text-xs';

  return (
    <div className="space-y-4">
      {msg && <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-bold">{msg}</div>}
      {error && <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-2.5 rounded-xl text-xs font-bold">{error}</div>}

      <div className="grid lg:grid-cols-3 gap-4">
        {/* Create user */}
        <form onSubmit={createUser} className="bg-white rounded-xl border border-stone-200 shadow-xs p-4 space-y-2.5">
          <div className="flex items-center gap-2 font-bold text-sm text-stone-900">
            <UserPlus className="w-4 h-4 text-amber-600" /> Add login
          </div>
          <input className={input} placeholder="Username (e.g. ravi)" value={form.username} onChange={e => setForm(f => ({ ...f, username: e.target.value.toLowerCase() }))} />
          <input className={input} placeholder="Full name" value={form.full_name} onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))} />
          <select className={`${input} bg-white`} value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))}>
            <option value="STAFF">STAFF</option>
            <option value="OWNER">OWNER</option>
            <option value="ADMIN">ADMIN</option>
          </select>
          <input className={input} type="text" placeholder="Temporary password (min 8)" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} />
          <button type="submit" className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-lg cursor-pointer">
            Create user
          </button>
        </form>

        {/* Users list */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
          <div className="p-3.5 border-b border-stone-200 flex items-center gap-2 font-bold text-sm">
            <Users className="w-4 h-4 text-amber-600" /> Users ({users.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-stone-50 text-stone-500 border-b">
                <tr>
                  <th className="px-3 py-2">Username</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Role</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Last login</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {users.map(u => {
                  const self = u.id === currentUser?.id;
                  return (
                    <tr key={u.id} className={u.is_active ? '' : 'opacity-50'}>
                      <td className="px-3 py-2 font-mono font-bold">{u.username}{self && ' (you)'}</td>
                      <td className="px-3 py-2">{u.full_name}</td>
                      <td className="px-3 py-2">
                        <select
                          disabled={self}
                          value={u.role}
                          onChange={e => updateUser(u, { role: e.target.value }, `${u.username} is now ${e.target.value}`)}
                          className={`px-2 py-1 rounded font-bold ${ROLE_BADGE[u.role]}`}
                        >
                          <option>ADMIN</option>
                          <option>OWNER</option>
                          <option>STAFF</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">{u.is_active ? 'Active' : 'Disabled'}{u.must_change_password && u.is_active ? ' · must change password' : ''}</td>
                      <td className="px-3 py-2 text-stone-500">{u.last_login_at || '-'}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                        <button onClick={() => resetPassword(u)} className="px-2 py-1 border border-stone-300 rounded font-bold inline-flex items-center gap-1 cursor-pointer">
                          <KeyRound className="w-3 h-3" /> Reset
                        </button>
                        {!self && (
                          <button
                            onClick={() => updateUser(u, { is_active: !u.is_active }, `${u.username} ${u.is_active ? 'disabled' : 'enabled'}`)}
                            className={`px-2 py-1 rounded font-bold inline-flex items-center gap-1 cursor-pointer ${u.is_active ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}
                          >
                            <Power className="w-3 h-3" /> {u.is_active ? 'Disable' : 'Enable'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Role feature switches */}
      <div className="bg-white rounded-xl border border-stone-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-stone-200">
          <div className="flex items-center gap-2 font-bold text-sm">
            <ShieldCheck className="w-4 h-4 text-amber-600" /> Features by role
          </div>
          <div className="text-[11px] text-stone-500 mt-0.5">
            ADMIN always has every feature and manages users. Turn features on or off for OWNER and STAFF - changes apply on their next page load.
          </div>
        </div>
        <table className="w-full text-xs text-left">
          <thead className="bg-stone-50 text-stone-500 border-b">
            <tr>
              <th className="px-3 py-2">Feature</th>
              <th className="px-3 py-2 text-center w-28">OWNER</th>
              <th className="px-3 py-2 text-center w-28">STAFF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {features.map(f => (
              <tr key={f.key}>
                <td className="px-3 py-2 font-medium">{f.label}</td>
                {['OWNER', 'STAFF'].map(role => (
                  <td key={role} className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-amber-600 cursor-pointer"
                      checked={Boolean(matrix[role]?.[f.key])}
                      onChange={e => toggleFeature(role, f.key, e.target.checked)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
