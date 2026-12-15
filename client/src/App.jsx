import { useState, useEffect } from 'react';
import {
  PackagePlus, Tag, Receipt, ScanSearch, MoonStar, BookText,
  FileSpreadsheet, ShieldAlert, Wifi, Save, Gem, Printer, Users, LogOut, KeyRound
} from 'lucide-react';
import { api } from './lib/api';
import { setShopName } from './lib/shop';
import StockPage from './pages/StockPage';
import TagDesignerPage from './pages/TagDesignerPage';
import BillingPage from './pages/BillingPage';
import AuditPage from './pages/AuditPage';
import ClosingPage from './pages/ClosingPage';
import LedgersPage from './pages/LedgersPage';
import ExcelPage from './pages/ExcelPage';
import AdminDeletePage from './pages/AdminDeletePage';
import UsersPage from './pages/UsersPage';
import { LoginPage, ChangePasswordPage } from './pages/LoginPage';
import PrinterSettingsPage from './pages/PrinterSettingsPage';

// "feature" must match the server's feature keys (server/features.js). USERS is admin-only.
const NAV_ITEMS = [
  { id: 'BILLING', label: 'Billing & POS', icon: Receipt, feature: 'BILLING' },
  { id: 'STOCK', label: 'Stock & Tag Print', icon: PackagePlus, feature: 'STOCK' },
  { id: 'AUDIT', label: 'Staff Audit', icon: ScanSearch, feature: 'AUDIT' },
  { id: 'TAG_DESIGNER', label: 'Tag Designer', icon: Tag, feature: 'TAG_DESIGNER' },
  { id: 'PRINTERS', label: 'Printer Settings', icon: Printer, feature: 'PRINTERS' },
  { id: 'CLOSING', label: 'Night Closing', icon: MoonStar, feature: 'CLOSING' },
  { id: 'LEDGERS', label: 'Karigar & Cash', icon: BookText, feature: 'LEDGERS' },
  { id: 'EXCEL', label: 'Excel & Sales', icon: FileSpreadsheet, feature: 'EXCEL' },
  { id: 'RETIRE', label: 'Retire Items', icon: ShieldAlert, feature: 'RETIRE' },
  { id: 'USERS', label: 'Users & Roles', icon: Users, adminOnly: true }
];

export default function App() {
  const [auth, setAuth] = useState({ loading: true, user: null, appEnv: '' });
  const [showChangePassword, setShowChangePassword] = useState(false);

  const loadMe = async () => {
    try {
      const me = await api.get('/api/auth/me');
      setAuth({ loading: false, user: me.user, appEnv: me.appEnv });
    } catch {
      setAuth(a => ({ ...a, loading: false, user: null }));
    }
  };

  useEffect(() => {
    document.title = 'Ameer Jewellery ERP';
    loadMe();
    const onUnauthorized = () => setAuth(a => ({ ...a, user: null }));
    window.addEventListener('aj-unauthorized', onUnauthorized);
    return () => window.removeEventListener('aj-unauthorized', onUnauthorized);
  }, []);

  const logout = async () => {
    try { await api.post('/api/auth/logout'); } catch { /* ignore */ }
    setAuth(a => ({ ...a, user: null }));
  };

  if (auth.loading) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-stone-500">Loading...</div>;
  }
  if (!auth.user) {
    return <LoginPage appEnv={auth.appEnv} onLoggedIn={loadMe} />;
  }
  if (auth.user.must_change_password) {
    return <ChangePasswordPage forced user={auth.user} onDone={loadMe} />;
  }
  return (
    <Shell
      user={auth.user}
      appEnv={auth.appEnv}
      onLogout={logout}
      showChangePassword={showChangePassword}
      setShowChangePassword={setShowChangePassword}
    />
  );
}

function Shell({ user, appEnv, onLogout, showChangePassword, setShowChangePassword }) {
  const can = (feature) => user.role === 'ADMIN' || user.features.includes(feature);
  const navItems = NAV_ITEMS.filter(item => (item.adminOnly ? user.role === 'ADMIN' : can(item.feature)));
  const [activeTab, setActiveTab] = useState(navItems[0]?.id || 'BILLING');
  const [settings, setSettings] = useState({});
  const [tagSettings, setTagSettings] = useState({});
  const [printerSettings, setPrinterSettings] = useState({});
  const [networkInfo, setNetworkInfo] = useState({ urls: [] });
  const [ratesDraft, setRatesDraft] = useState({ rate_gold_916: '7450', rate_gold_18k: '6120', rate_silver: '96' });
  const [rateSaved, setRateSaved] = useState(false);

  const loadBootstrap = async () => {
    try {
      const [cfg, net, printers] = await Promise.all([
        api.get('/api/settings'),
        api.get('/api/system/network-info'),
        api.get('/api/printers')
      ]);
      setSettings(cfg.settings || {});
      setShopName(cfg.settings?.shop_name);
      setTagSettings(cfg.tagSettings || {});
      setPrinterSettings(printers || {});
      setRatesDraft({
        rate_gold_916: cfg.settings?.rate_gold_916 || '7450',
        rate_gold_18k: cfg.settings?.rate_gold_18k || '6120',
        rate_silver: cfg.settings?.rate_silver || '96'
      });
      setNetworkInfo(net);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadBootstrap();
  }, []);

  const lanIp = networkInfo.ips?.[0]?.address;
  const lanUrl = lanIp ? `http://${lanIp}:${window.location.port || networkInfo.port || 3001}` : '';

  const saveRates = async (e) => {
    e.preventDefault();
    if (!can('RATES')) return;
    const res = await api.put('/api/settings', ratesDraft);
    setSettings(res.settings);
    setRateSaved(true);
    setTimeout(() => setRateSaved(false), 2000);
  };

  return (
    <div className="min-h-screen flex flex-col bg-stone-100 text-stone-900">
      {/* Top Header */}
      {appEnv && appEnv !== 'production' && (
        <div className="bg-sky-600 text-white text-[11px] font-bold text-center py-1 uppercase tracking-wider no-print">
          {appEnv} environment - for testing only
        </div>
      )}
      <header className="bg-amber-950 text-amber-50 border-b border-amber-900 shadow-sm no-print">
        <div className="max-w-[1440px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-amber-950 flex items-center justify-center shadow-xs">
              <Gem className="w-5 h-5" />
            </div>
            <div>
              <div className="font-extrabold text-base tracking-wide leading-tight">
                ESTIMATE BILL
              </div>
              <div className="text-[11px] text-amber-200/80">
                Jewellery Billing & Inventory Management
              </div>
            </div>
          </div>

          {/* Live Daily Metal Rates Bar (editable only with the RATES feature) */}
          <form onSubmit={saveRates} className="flex flex-wrap items-center gap-2 bg-amber-900/60 px-3 py-1.5 rounded-xl border border-amber-800 text-xs">
            <label className="flex items-center gap-1">
              <span className="text-amber-200 font-semibold">916:</span>
              <input
                type="number"
                readOnly={!can('RATES')}
                value={ratesDraft.rate_gold_916}
                onChange={e => setRatesDraft(r => ({ ...r, rate_gold_916: e.target.value }))}
                className="w-16 px-1.5 py-0.5 bg-amber-950 border border-amber-700 rounded text-white font-bold text-right"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-amber-200 font-semibold">18K:</span>
              <input
                type="number"
                readOnly={!can('RATES')}
                value={ratesDraft.rate_gold_18k}
                onChange={e => setRatesDraft(r => ({ ...r, rate_gold_18k: e.target.value }))}
                className="w-16 px-1.5 py-0.5 bg-amber-950 border border-amber-700 rounded text-white font-bold text-right"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-amber-200 font-semibold">Silver:</span>
              <input
                type="number"
                readOnly={!can('RATES')}
                value={ratesDraft.rate_silver}
                onChange={e => setRatesDraft(r => ({ ...r, rate_silver: e.target.value }))}
                className="w-14 px-1.5 py-0.5 bg-amber-950 border border-amber-700 rounded text-white font-bold text-right"
              />
            </label>
            {can('RATES') && <button
              type="submit"
              className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-amber-950 font-bold rounded flex items-center gap-1 cursor-pointer"
            >
              <Save className="w-3 h-3" />
              {rateSaved ? 'Saved!' : 'Update'}
            </button>}
          </form>

          {/* LAN IP Indicator for Staff Phones/Tablets */}
          {lanUrl && (
            <div className="hidden xl:flex items-center gap-1.5 text-[11px] bg-amber-900/50 border border-amber-800 px-2.5 py-1.5 rounded-lg text-amber-100 font-mono">
              <Wifi className="w-3.5 h-3.5 text-emerald-400" />
              <span>LAN: {lanUrl}</span>
            </div>
          )}

          {/* Signed-in user */}
          <div className="flex items-center gap-2 text-xs">
            <div className="text-right leading-tight">
              <div className="font-bold">{user.full_name || user.username}</div>
              <div className="text-[10px] text-amber-200/80 uppercase tracking-wide">{user.role}</div>
            </div>
            <button
              onClick={() => setShowChangePassword(true)}
              title="Change password"
              className="p-1.5 rounded-lg bg-amber-900/60 border border-amber-800 hover:bg-amber-800 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onLogout}
              title="Log out"
              className="p-1.5 rounded-lg bg-amber-900/60 border border-amber-800 hover:bg-amber-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Navigation Strip */}
        <nav className="bg-white text-stone-700 border-b border-stone-200">
          <div className="max-w-[1440px] mx-auto px-3 flex items-center gap-1 overflow-x-auto py-1.5">
            {navItems.map(item => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => { setActiveTab(item.id); setShowChangePassword(false); }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto p-4">
        {showChangePassword && (
          <ChangePasswordPage
            user={user}
            onDone={() => setShowChangePassword(false)}
            onCancel={() => setShowChangePassword(false)}
          />
        )}
        {!showChangePassword && <>
        {activeTab === 'BILLING' && <BillingPage settings={settings} printerSettings={printerSettings} />}
        {activeTab === 'STOCK' && <StockPage tagSettings={tagSettings} printerSettings={printerSettings} />}
        {activeTab === 'TAG_DESIGNER' && (
          <TagDesignerPage tagSettings={tagSettings} printerSettings={printerSettings} onSaved={ts => setTagSettings(ts)} />
        )}
        {activeTab === 'PRINTERS' && (
          <PrinterSettingsPage printerSettings={printerSettings} tagSettings={tagSettings} onSaved={ps => setPrinterSettings(ps)} />
        )}
        {activeTab === 'AUDIT' && (
          <AuditPage networkInfo={{ ...networkInfo, urls: lanUrl ? [lanUrl] : [] }} printerSettings={printerSettings} />
        )}
        {activeTab === 'CLOSING' && <ClosingPage />}
        {activeTab === 'LEDGERS' && <LedgersPage />}
        {activeTab === 'EXCEL' && <ExcelPage />}
        {activeTab === 'RETIRE' && <AdminDeletePage user={user} />}
        {activeTab === 'USERS' && <UsersPage currentUser={user} />}
        </>}
      </main>
    </div>
  );
}
