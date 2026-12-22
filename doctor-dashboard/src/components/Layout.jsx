import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { clearAuth, fetchAdminStats, getApiBaseUrl, getStoredUser, isSandboxMode } from '../services/api';
import { subscribePwaState, triggerPwaInstall } from '../utils/pwaInstall';
import { getTheme, toggleTheme } from '../utils/theme';

export default function Layout({ doctor, children }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pwaState, setPwaState] = useState({ canPrompt: false, isInstalled: false });
  const [theme, setThemeState] = useState(() => getTheme());

  useEffect(() => subscribePwaState(setPwaState), []);
  useEffect(() => {
    const onTheme = (e) => setThemeState(e.detail || getTheme());
    window.addEventListener('arogya-theme-changed', onTheme);
    return () => window.removeEventListener('arogya-theme-changed', onTheme);
  }, []);

  const [, setProfileTick] = useState(0);
  useEffect(() => {
    const onUpdate = () => setProfileTick((v) => v + 1);
    window.addEventListener('arogya-profile-updated', onUpdate);
    return () => window.removeEventListener('arogya-profile-updated', onUpdate);
  }, []);

  const storedUser = getStoredUser();
  const currentRole = (storedUser?.role || localStorage.getItem('user_role') || 'doctor').toLowerCase();
  const workerType = storedUser?.worker_type || localStorage.getItem('worker_type') || '';
  const displayName = storedUser?.full_name || storedUser?.name || doctor?.name;
  const isAdmin = currentRole === 'admin' || currentRole === 'hospital_admin';
  const isOwnerGmail = (storedUser?.email || '').trim().toLowerCase() === 'malakarg95@gmail.com';
  const [pendingUserCount, setPendingUserCount] = useState(0);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let cancelled = false;
    const pollPending = () => {
      fetchAdminStats()
        .then((s) => {
          if (!cancelled && s && typeof s === 'object') {
            setPendingUserCount(Number(s.pending_users || 0));
          }
        })
        .catch(() => {});
    };
    pollPending();
    const timer = setInterval(pollPending, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isAdmin]);

  const logout = () => {
    clearAuth();
    navigate('/login');
  };

  let navItems;
  let roleTitle = 'Attending Physician';
  let roleBadge = 'Diabetology Lead';

  if (currentRole === 'admin' || currentRole === 'hospital_admin') {
    roleTitle = 'System Administrator';
    roleBadge = 'Full Platform Oversight & Verification';
    navItems = [
      { to: '/admin-overview', label: 'Admin Control Center', icon: '⚙️' },
      {
        to: '/admin/users',
        label: 'Verify & Manage Users',
        icon: '👥',
        badge: pendingUserCount > 0 ? pendingUserCount : null,
      },
      { to: '/admin/submissions', label: 'Submissions & Photos', icon: '🖼️' },
      ...(isOwnerGmail ? [{ to: '/admin/login-logs', label: 'Private Login Sheet (malakarg95)', icon: '📊' }] : []),
      { to: '/admin/payments', label: 'Payments & ₹ Ledger', icon: '💰' },
      { to: '/', label: 'Doctor Triage Hub', icon: '⚡' },
      { to: '/doctor/collect', label: 'Doctor Record Upload', icon: '🩺' },
      { to: '/doctor/validate-queue', label: 'Doctor Validation Queue', icon: '✅' },
      { to: '/moderator', label: 'Moderator QA Queue', icon: '🔍' },
      { to: '/field-collector', label: 'ASHA / ICDS / CHO Portal', icon: '📋' },
      { to: '/patient-portal', label: 'Patient Healing View', icon: '🩹' },
      { to: '/dpdp', label: 'DPDP Audit Logs', icon: '🛡️' },
      { to: '/asha', label: 'Field Workforce Metrics', icon: '👩‍⚕️' },
      { to: '/settings', label: 'Settings', icon: '🔧' },
    ];
  } else if (currentRole === 'moderator') {
    roleTitle = 'QA Moderator';
    roleBadge = '₹20 / Approved Record';
    navItems = [
      { to: '/moderator', label: 'Moderator Review Queue', icon: '🔍' },
      { to: '/field-collector', label: 'Add Patient / Screening Data', icon: '➕' },
      { to: '/settings', label: 'Profile & Earnings', icon: '💰' },
    ];
  } else if (currentRole === 'field_worker') {
    roleTitle = `${workerType || 'ASHA'} Field Collector`;
    roleBadge = '₹50 / Accepted Record';
    navItems = [
      { to: '/field-collector', label: 'Data Collection Portal', icon: '📋' },
      { to: '/settings', label: 'Profile & Earnings', icon: '💰' },
    ];
  } else if (currentRole === 'patient') {
    roleTitle = storedUser?.full_name || 'Patient Portal';
    roleBadge = storedUser?.email || storedUser?.worker_id || 'MRN: PAT_KGP_01';
    navItems = [
      { to: '/patient-portal', label: 'My Healing Journey', icon: '🩹' },
      { to: '/field-collector', label: 'Add Screening / Patient Data', icon: '➕' },
      { to: '/teleconsults', label: 'Join Govt Teleconsult', icon: '📹' },
      { to: '/mobile-simulator', label: 'Mobile Camera Capture Flow', icon: '📱' },
      { to: '/patients/PAT_KGP_01', label: 'Full Wound Trajectory', icon: '📈' },
      { to: '/settings', label: 'My Care Preferences', icon: '⚙️' },
    ];
  } else {
    // Doctor (default)
    navItems = [
      { to: '/', label: 'Clinical Triage Hub', icon: '⚡' },
      { to: '/doctor/collect', label: 'Submit Patient Record (₹80)', icon: '🩺' },
      { to: '/doctor/validate-queue', label: 'Validate ASHA Queue (₹30)', icon: '✅' },
      { to: '/patients/PAT_KGP_01', label: 'Wound Trajectory & Overrides', icon: '🩹' },
      { to: '/teleconsults', label: 'National Teleconsult (eSanjeevani)', icon: '📹' },
      { to: '/mobile-simulator', label: 'Mobile Field App Simulator', icon: '📱' },
      { to: '/department', label: 'Department Registry', icon: '🏥' },
      { to: '/analytics', label: 'Informatics & AI Models', icon: '📊' },
      { to: '/dpdp', label: 'DPDP Compliance Audit', icon: '🛡️' },
      { to: '/settings', label: 'Practitioner Settings', icon: '⚙️' },
    ];
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#0B132B] text-slate-100 flex font-sans relative">
      {/* Mobile Drawer Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/65 md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 ${
          collapsed ? 'w-20' : 'w-64'
        } ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        } md:translate-x-0 md:static bg-[#0E1736] border-r border-[#1D2B52] transition-all duration-200 flex flex-col justify-between shrink-0 select-none`}
      >
        <div>
          <div className="p-4 border-b border-[#1D2B52] flex items-center justify-between">
            {!collapsed ? (
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-blue-500"></span>
                  <h1 className="font-bold text-sm tracking-tight text-white">Arogya Nidaan</h1>
                </div>
                <p className="text-[10px] text-slate-400 mt-0.5 font-medium">IIT Kharagpur & MMCH</p>
              </div>
            ) : (
              <span className="mx-auto font-black text-blue-400 text-lg">AN</span>
            )}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCollapsed(!collapsed)}
                className="hidden md:inline-block text-slate-400 hover:text-white p-1 rounded hover:bg-[#1A284D] text-xs"
                title="Toggle sidebar"
              >
                {collapsed ? '▶' : '◀'}
              </button>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="md:hidden text-slate-300 hover:text-white p-1.5 rounded hover:bg-[#1A284D] text-xs font-bold"
                title="Close menu"
              >
                ✕
              </button>
            </div>
          </div>

          <nav className="p-2 space-y-1 overflow-y-auto max-h-[calc(100vh-140px)]">
            {navItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileNavOpen(false)}
                  className={`flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                    active
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-slate-300 hover:bg-[#162347] hover:text-white'
                  }`}
                  title={collapsed ? item.label : undefined}
                >
                  <span className="text-base shrink-0">{item.icon}</span>
                  {!collapsed && (
                    <span className="flex-1 flex items-center justify-between gap-2 min-w-0">
                      <span className="truncate">{item.label}</span>
                      {item.badge ? (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500 text-slate-950 shrink-0">
                          {item.badge}
                        </span>
                      ) : null}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* User Card & Logout */}
        <div className="p-3 border-t border-[#1D2B52] bg-[#0A1128]">
          {!collapsed ? (
            <div>
              <div className="mb-2.5">
                <p className="text-xs font-bold text-white truncate">{displayName || roleTitle}</p>
                <p className="text-[10px] text-slate-400 truncate">
                  {storedUser?.specialization || roleBadge}
                </p>
              </div>
              <button
                type="button"
                onClick={logout}
                className="w-full py-1.5 px-2.5 rounded bg-[#162347] hover:bg-rose-900/40 hover:text-rose-300 text-slate-300 font-semibold text-xs border border-[#23355E] transition-colors flex items-center justify-center gap-1.5"
              >
                <span>🚪</span> Sign Out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={logout}
              className="w-full py-2 text-slate-400 hover:text-rose-300 text-sm flex justify-center"
              title="Sign Out"
            >
              🚪
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="min-h-[3.5rem] bg-[#0E1736] border-b border-[#1D2B52] px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 select-none">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden px-2.5 py-1.5 rounded-lg bg-[#16254A] border border-[#253966] text-white text-xs font-bold"
              aria-label="Open menu"
            >
              ☰
            </button>
            <span className="px-2 py-1 rounded bg-[#16254A] border border-[#253966] text-blue-300 text-[11px] sm:text-xs font-semibold truncate max-w-[140px] sm:max-w-none">
              {roleTitle}
            </span>
            <span className="text-slate-500 text-xs hidden sm:inline">|</span>
            <span className="text-slate-400 text-xs hidden sm:inline truncate max-w-[300px] md:max-w-none">
              {storedUser?.hub_name || 'Midnapore Apex Hub (MMCH)'} · {storedUser?.district || 'Paschim Medinipur'} · {displayName || 'Active Session'}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => setThemeState(toggleTheme())}
              className="px-2.5 py-1 rounded-lg bg-[#16254A] hover:bg-[#1E3366] text-slate-200 border border-[#253966] font-bold text-xs flex items-center gap-1 transition-colors"
              title="Toggle Dark / Light Theme"
            >
              <span>{theme === 'light' ? '🌙' : '☀️'}</span>
              <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
            {!pwaState.isInstalled && (
              <button
                type="button"
                onClick={async () => {
                  const res = await triggerPwaInstall();
                  if (res?.outcome === 'manual') {
                    window.alert(
                      'To install Arogya Nidaan on your phone (auto-updates on refresh):\n\n• Android Chrome: Tap ⋮ (top right) → "Install app" or "Add to Home screen"\n• iPhone Safari: Tap Share (↑) → "Add to Home Screen"'
                    );
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border border-emerald-600/50 font-bold text-xs flex items-center gap-1 transition-colors"
              >
                <span>📲</span> {pwaState.canPrompt ? 'Install App' : 'Add to Phone'}
              </button>
            )}
            {currentRole === 'doctor' && (
              <Link
                to="/doctor/collect"
                className="px-3 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/35 text-blue-300 border border-blue-600/50 font-bold text-xs flex items-center gap-1.5 transition-colors"
              >
                <span>🩺</span> Submit Record
              </Link>
            )}
            {(currentRole === 'admin' || currentRole === 'hospital_admin') && (
              <Link
                to="/admin/submissions"
                className="px-3 py-1 rounded-lg bg-amber-600/20 hover:bg-amber-600/35 text-amber-300 border border-amber-600/50 font-bold text-xs flex items-center gap-1.5 transition-colors"
              >
                <span>🖼️</span> Inspect Submissions
              </Link>
            )}
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <span className={`w-2 h-2 rounded-full ${isSandboxMode() ? 'bg-amber-400' : 'bg-emerald-400'}`}></span>
              <span className="hidden md:inline">
                {isSandboxMode()
                  ? 'Browser Sandbox Mode'
                  : `FastAPI Connected${getApiBaseUrl() ? '' : ' (:8000)'}`}
              </span>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#0B132B]">
          {children}
        </main>
      </div>
    </div>
  );
}
