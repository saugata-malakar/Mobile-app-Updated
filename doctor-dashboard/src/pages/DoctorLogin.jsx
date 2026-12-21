import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  autoDetectBackend,
  fetchPublicModerators,
  getApiBaseUrl,
  loginUser,
  persistUserSession,
  pingBackendHealth,
  registerUser,
  setApiBaseUrl,
  syncNeonAuthUser,
} from '../services/api';
import { HUB_OPTIONS } from '../utils/workflowUtils';
import { subscribePwaState, triggerPwaInstall } from '../utils/pwaInstall';
import {
  isNeonAuthEnabled,
  neonGetSession,
  neonGetToken,
  neonSignInEmail,
  neonSignInWithGoogle,
  neonSignOut,
  neonSignUpEmail,
} from '../lib/neonAuth';

const PENDING_GOOGLE_KEY = 'dc_pending_google_oauth';

const ROLES = [
  {
    id: 'doctor',
    title: 'Doctor',
    subtitle: 'Direct collection (₹80) & ASHA validation (₹30)',
    icon: '🩺',
    badge: 'Clinical Portal',
    demoIdentifier: 'doctor@demo.in',
    demoPassword: 'doctor123',
    demoLabel: 'Doctor Demo',
    border: 'border-blue-500/60',
    route: '/',
  },
  {
    id: 'field_worker',
    title: 'ASHA / ICDS / CHO',
    subtitle: 'Field data collection & 3-photo upload (₹50)',
    icon: '📋',
    badge: 'Field Collector',
    demoIdentifier: 'asha@demo.in',
    demoPassword: 'asha123',
    demoLabel: 'ASHA Demo',
    border: 'border-teal-500/60',
    route: '/field-collector',
  },
  {
    id: 'moderator',
    title: 'Moderator',
    subtitle: 'Verify ASHA submissions & photos (₹20)',
    icon: '🔍',
    badge: 'QA Review Portal',
    demoIdentifier: 'moderator@demo.in',
    demoPassword: 'mod123',
    demoLabel: 'Moderator Demo',
    border: 'border-violet-500/60',
    route: '/moderator',
  },
  {
    id: 'admin',
    title: 'Admin',
    subtitle: 'Full system, users, approvals & ₹ payouts',
    icon: '⚙️',
    badge: 'Admin Control',
    demoIdentifier: 'admin@hospital.in',
    demoPassword: 'admin123',
    demoLabel: 'Admin Demo',
    border: 'border-amber-500/60',
    route: '/admin-overview',
  },
  {
    id: 'patient',
    title: 'Patient',
    subtitle: 'Healing journey, wound history & teleconsult',
    icon: '🩹',
    badge: 'Patient Portal',
    demoIdentifier: 'patient@demo.in',
    demoPassword: 'patient123',
    demoLabel: 'Patient Demo',
    border: 'border-sky-500/60',
    route: '/patient-portal',
  },
];

const QUICK_DEMOS = [
  { label: '🩺 Doctor', role: 'doctor', identifier: 'doctor@demo.in', password: 'doctor123', name: 'Dr. Clinical Specialist' },
  { label: '📋 ASHA', role: 'field_worker', worker_type: 'ASHA', identifier: 'asha@demo.in', password: 'asha123', name: 'Manasi Roy (ASHA)' },
  { label: '📋 ICDS', role: 'field_worker', worker_type: 'ICDS', identifier: 'icds@demo.in', password: 'icds123', name: 'ICDS Worker Demo' },
  { label: '📋 CHO', role: 'field_worker', worker_type: 'CHO', identifier: 'cho@demo.in', password: 'cho123', name: 'CHO Officer Demo' },
  { label: '🔍 Moderator', role: 'moderator', identifier: 'moderator@demo.in', password: 'mod123', name: 'QA Moderator' },
  { label: '⚙️ Admin', role: 'admin', identifier: 'admin@hospital.in', password: 'admin123', name: 'System Admin' },
  { label: '🩹 Patient', role: 'patient', identifier: 'patient@demo.in', password: 'patient123', name: 'Ramesh Chandra Sen' },
];

function routeForRole(role) {
  switch (String(role || '').toLowerCase()) {
    case 'admin':
    case 'hospital_admin':
      return '/admin-overview';
    case 'moderator':
      return '/moderator';
    case 'field_worker':
      return '/field-collector';
    case 'patient':
      return '/patient-portal';
    default:
      return '/';
  }
}

function readApkLaunchMeta() {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (params.get('apk_google') !== '1') return null;
  const roleId = params.get('role') || 'doctor';
  const rObj = ROLES.find((r) => r.id === roleId) || ROLES[0];
  return {
    isApk: true,
    roleObj: rObj,
    role: rObj.id,
    district: params.get('district') || 'Paschim Medinipur',
    hubName: params.get('hub') || 'Midnapore Apex Hub (MMCH)',
    workerType: params.get('worker_type') || 'ASHA',
    assignedModeratorId: params.get('mod') || '',
  };
}

export default function DoctorLogin() {
  const navigate = useNavigate();
  const [apkLaunchMeta] = useState(() => readApkLaunchMeta());
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [selectedRole, setSelectedRole] = useState(() => apkLaunchMeta?.roleObj || ROLES[0]);

  // Login form state
  const [identifier, setIdentifier] = useState(ROLES[0].demoIdentifier);
  const [password, setPassword] = useState(ROLES[0].demoPassword);

  // Register form state
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [workerType, setWorkerType] = useState(() => apkLaunchMeta?.workerType || 'ASHA');
  const [district, setDistrict] = useState(() => apkLaunchMeta?.district || 'Paschim Medinipur');
  const [specialization, setSpecialization] = useState('Diabetology & Vascular Wound Care');
  const [hubOption, setHubOption] = useState(HUB_OPTIONS[0]);
  const [customHubName, setCustomHubName] = useState('');
  const [moderators, setModerators] = useState([]);
  const [assignedModeratorId, setAssignedModeratorId] = useState(
    () => apkLaunchMeta?.assignedModeratorId || '',
  );

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingNotice, setPendingNotice] = useState(null);
  const [backendStatus, setBackendStatus] = useState({ checked: false, connected: false, url: getApiBaseUrl() });
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverInput, setServerInput] = useState(getApiBaseUrl() || 'http://localhost:8000');
  const [pwaState, setPwaState] = useState({ canPrompt: false, isInstalled: false });
  const [showInstallHelp, setShowInstallHelp] = useState(false);

  // Neon Managed Better Auth state
  const neonAuthEnabled = isNeonAuthEnabled();
  const [neonAuthAction, setNeonAuthAction] = useState('signup'); // 'signup' | 'signin'
  const [neonName, setNeonName] = useState('');
  const [neonEmail, setNeonEmail] = useState('');
  const [neonPassword, setNeonPassword] = useState('');
  const [neonSession, setNeonSession] = useState(null);
  const [neonStatusMsg, setNeonStatusMsg] = useState(() =>
    apkLaunchMeta
      ? `Ready for Google Sign-In (${apkLaunchMeta.roleObj.title}) — you will return to the Android APK automatically.`
      : '',
  );
  const [apkGoogleMode] = useState(() => Boolean(apkLaunchMeta));
  const [apkDeepLink, setApkDeepLink] = useState('');

  useEffect(() => subscribePwaState(setPwaState), []);

  useEffect(() => {
    if (apkLaunchMeta) {
      try {
        localStorage.setItem(PENDING_GOOGLE_KEY, JSON.stringify(apkLaunchMeta));
      } catch {
        // ignore storage errors
      }
    }
    if (!neonAuthEnabled || typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search);
    let cancelled = false;

    const handleGoogleReturn = async () => {
      const isCallback = params.get('google_cb') === '1';
      if (isCallback) {
        window.history.replaceState({}, '', '/login');
      }
      const sess = await neonGetSession().catch(() => null);
      if (cancelled) return;
      setNeonSession(sess);

      if (isCallback && sess?.user) {
        setLoading(true);
        try {
          let pendingMeta = {};
          try {
            const raw = localStorage.getItem(PENDING_GOOGLE_KEY);
            if (raw) {
              pendingMeta = JSON.parse(raw);
              localStorage.removeItem(PENDING_GOOGLE_KEY);
            }
          } catch {
            pendingMeta = {};
          }
          const neonToken = await neonGetToken();
          if (!neonToken) throw new Error('Google session token missing. Please try again.');
          const u = sess.user;
          const targetRole = pendingMeta.role || selectedRole.id;
          const res = await syncNeonAuthUser({
            neon_token: neonToken,
            role: targetRole,
            name: u.name || u.email,
            email: u.email,
            district: pendingMeta.district || district || 'Paschim Medinipur',
            hub_name: pendingMeta.hubName || 'Midnapore Apex Hub (MMCH)',
            worker_type: targetRole === 'field_worker' ? pendingMeta.workerType || workerType : undefined,
            assigned_moderator_id:
              targetRole === 'field_worker' ? pendingMeta.assignedModeratorId || undefined : undefined,
            platform: pendingMeta.isApk ? 'apk' : 'website',
            auth_method: 'google_oauth',
          });

          if (pendingMeta.isApk) {
            const deepUrl = res?.token
              ? `arogyanidaan://auth?token=${encodeURIComponent(res.token)}`
              : `arogyanidaan://auth?status=pending&name=${encodeURIComponent(
                  res?.user?.full_name || u.name || u.email,
                )}&role=${encodeURIComponent(res?.user?.role || targetRole)}`;
            setApkDeepLink(deepUrl);
            window.location.href = deepUrl;
            if (!res?.token) {
              setPendingNotice({
                name: res?.user?.full_name || u.name || u.email,
                role: res?.user?.role || targetRole,
                workerId: res?.user?.worker_id || res?.user?.user_id || u.id,
                message:
                  res?.message ||
                  'Google account synced and sent to Admin for verification.',
              });
            }
            return;
          }

          if (res?.pending_approval || res?.user?.status === 'pending' || !res?.token) {
            setPendingNotice({
              name: res?.user?.full_name || u.name || u.email,
              role: res?.user?.role || targetRole,
              workerId: res?.user?.worker_id || res?.user?.user_id || u.id,
              message:
                res?.message ||
                'Google account synced to Neon Postgres. Admin can approve it on both Website & APK.',
            });
            return;
          }
          navigate(routeForRole(res?.user?.role || targetRole));
        } catch (err) {
          setErrorMsg(err?.response?.data?.detail || err?.message || 'Google authentication sync failed.');
        } finally {
          if (!cancelled) setLoading(false);
        }
      }
    };

    handleGoogleReturn();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neonAuthEnabled]);

  const handleInstallApp = async () => {
    const res = await triggerPwaInstall();
    if (res?.outcome === 'manual') {
      setShowInstallHelp((v) => !v);
    } else {
      setShowInstallHelp(false);
    }
  };

  const refreshModerators = async () => {
    try {
      const res = await fetchPublicModerators();
      const list = Array.isArray(res?.moderators) ? res.moderators : [];
      setModerators(list);
      setAssignedModeratorId((prev) => {
        if (prev && list.some((m) => m.user_id === prev)) return prev;
        return list[0]?.user_id || '';
      });
    } catch {
      // keep existing list
    }
  };

  useEffect(() => {
    let cancelled = false;
    autoDetectBackend().then((res) => {
      if (!cancelled) {
        setBackendStatus({ checked: true, connected: res.connected, url: res.url });
        if (res.url && !getApiBaseUrl()) setServerInput(res.url);
        refreshModerators();
      }
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (mode !== 'register') return undefined;
    let cancelled = false;
    fetchPublicModerators()
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res?.moderators) ? res.moderators : [];
        setModerators(list);
        setAssignedModeratorId((prev) => {
          if (prev && list.some((m) => m.user_id === prev)) return prev;
          return list[0]?.user_id || '';
        });
      })
      .catch(() => {
        // keep existing list
      });
    return () => { cancelled = true; };
  }, [mode, selectedRole.id]);

  const handleSaveServerUrl = async (urlVal) => {
    const clean = setApiBaseUrl(urlVal);
    setServerInput(clean || 'http://localhost:8000');
    const ok = await pingBackendHealth(clean);
    setBackendStatus({ checked: true, connected: ok, url: clean || window.location.origin });
    if (ok) setShowServerConfig(false);
  };

  const handleRoleSelect = (role) => {
    setSelectedRole(role);
    setErrorMsg('');
    if (mode === 'login') {
      const isDefaultDemo =
        !identifier.trim() ||
        ROLES.some((r) => r.demoIdentifier.toLowerCase() === identifier.trim().toLowerCase());
      if (isDefaultDemo) {
        setIdentifier(role.demoIdentifier);
        setPassword(role.demoPassword);
      }
    }
  };

  const performLogin = async (loginId, loginPass, roleHint) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await loginUser(loginId, loginPass, roleHint);
      const effectiveRole = data?.user?.role || data?.role || roleHint;
      navigate(routeForRole(effectiveRole));
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        err?.message ||
        'Authentication failed. Please check your credentials.';
      setErrorMsg(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMsg('Please enter your Email / Phone / Username / Worker ID and password.');
      return;
    }
    await performLogin(identifier.trim(), password, selectedRole.id);
  };

  const handleQuickDemo = async (demo) => {
    const roleObj = ROLES.find((r) => r.id === demo.role) || ROLES[0];
    setSelectedRole(roleObj);
    setMode('login');
    setIdentifier(demo.identifier);
    setPassword(demo.password);
    await performLogin(demo.identifier, demo.password, demo.role);
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    if (!neonAuthEnabled) {
      setErrorMsg('Google Authentication requires VITE_NEON_AUTH_URL configured.');
      return;
    }
    setLoading(true);
    try {
      let existingMeta = {};
      try {
        const raw = localStorage.getItem(PENDING_GOOGLE_KEY);
        if (raw) existingMeta = JSON.parse(raw);
      } catch {
        existingMeta = {};
      }
      const resolvedHub =
        (hubOption === 'Other' ? customHubName.trim() : hubOption) ||
        existingMeta.hubName ||
        'Midnapore Apex Hub (MMCH)';
      localStorage.setItem(
        PENDING_GOOGLE_KEY,
        JSON.stringify({
          isApk: Boolean(apkGoogleMode || existingMeta.isApk),
          role: selectedRole.id,
          district: district.trim() || existingMeta.district || 'Paschim Medinipur',
          hubName: resolvedHub,
          workerType: selectedRole.id === 'field_worker' ? workerType : undefined,
          assignedModeratorId:
            selectedRole.id === 'field_worker'
              ? assignedModeratorId || existingMeta.assignedModeratorId || undefined
              : undefined,
        }),
      );
      await neonSignInWithGoogle({
        callbackURL: `${window.location.origin}/login?google_cb=1`,
      });
    } catch (err) {
      setErrorMsg(err?.message || 'Could not launch Google Sign-In.');
      setLoading(false);
    }
  };

  const handleNeonAuthSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setNeonStatusMsg('');
    if (!neonEmail.trim() || !neonPassword) {
      setErrorMsg('Email and password are required for Neon Auth.');
      return;
    }
    if (neonAuthAction === 'signup' && !neonName.trim()) {
      setErrorMsg('Full Name is required to sign up with Neon Auth.');
      return;
    }
    setLoading(true);
    try {
      if (neonAuthAction === 'signup') {
        await neonSignUpEmail({
          name: neonName.trim(),
          email: neonEmail.trim(),
          password: neonPassword,
        });
        setNeonStatusMsg('Signed up with Neon Better Auth. Reading current session back…');
      } else {
        await neonSignInEmail({
          email: neonEmail.trim(),
          password: neonPassword,
        });
        setNeonStatusMsg('Signed in with Neon Better Auth.');
      }
      const current = await neonGetSession();
      setNeonSession(current);
      setNeonPassword('');
      // Immediately sync Neon Auth user into Postgres app_users so Admin on both Website & APK sees pending verification requests right away
      try {
        const neonToken = await neonGetToken();
        const u = current?.user;
        if (neonToken && u) {
          const resolvedHub =
            (hubOption === 'Other' ? customHubName.trim() : hubOption) || 'Midnapore Apex Hub';
          const syncRes = await syncNeonAuthUser({
            neon_token: neonToken,
            role: selectedRole.id,
            name: u.name || neonName.trim() || u.email,
            email: u.email,
            district,
            hub_name: resolvedHub,
            worker_type: selectedRole.id === 'field_worker' ? workerType : undefined,
            assigned_moderator_id:
              selectedRole.id === 'field_worker' ? assignedModeratorId || undefined : undefined,
          });
          if (syncRes?.pending_approval || syncRes?.user?.status === 'pending') {
            setPendingNotice({
              name: syncRes?.user?.full_name || u.name || u.email,
              role: syncRes?.user?.role || selectedRole.id,
              workerId: syncRes?.user?.worker_id || syncRes?.user?.user_id || u.id,
              message:
                syncRes?.message ||
                'Account synced to Neon Postgres and sent to Admin for verification (visible on both Website & APK).',
            });
            setNeonStatusMsg(
              'Signed up with Neon Auth & sent verification request to Admin (Website + APK).',
            );
          } else if (syncRes?.token) {
            setNeonStatusMsg('Verified Neon Auth account synced — click Enter Portal to open.');
          }
        }
      } catch {
        // Keep session card usable for manual Enter Portal retry
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Neon Auth request failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleNeonRefreshSession = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      const current = await neonGetSession();
      setNeonSession(current);
      setNeonStatusMsg(current?.user ? `Verified live Neon Auth session for ${current.user.email}.` : 'No active Neon Auth session found.');
    } catch (err) {
      setErrorMsg(err?.message || 'Could not read Neon Auth session.');
    } finally {
      setLoading(false);
    }
  };

  const handleNeonSignOut = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      await neonSignOut();
      setNeonSession(null);
      setNeonStatusMsg('Signed out from Neon Auth.');
    } catch (err) {
      setErrorMsg(err?.message || 'Sign-out failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleContinueWithNeonUser = async () => {
    if (!neonSession?.user) return;
    const u = neonSession.user;
    setLoading(true);
    setErrorMsg('');
    try {
      const neonToken = await neonGetToken();
      if (!neonToken) {
        throw new Error('Could not obtain Neon Auth token. Please sign in again.');
      }
      const resolvedHub =
        (hubOption === 'Other' ? customHubName.trim() : hubOption) || 'Midnapore Apex Hub';
      const res = await syncNeonAuthUser({
        neon_token: neonToken,
        role: selectedRole.id,
        name: u.name || u.email,
        email: u.email,
        district,
        hub_name: resolvedHub,
        worker_type: selectedRole.id === 'field_worker' ? workerType : undefined,
        assigned_moderator_id:
          selectedRole.id === 'field_worker' ? assignedModeratorId || undefined : undefined,
      });
      if (res?.pending_approval || res?.user?.status === 'pending' || !res?.token) {
        setPendingNotice({
          name: res?.user?.full_name || u.name || u.email,
          role: res?.user?.role || selectedRole.id,
          workerId: res?.user?.worker_id || res?.user?.user_id || u.id,
          message: res?.message || 'Account linked in Postgres and awaiting Admin verification.',
        });
        return;
      }
      navigate(routeForRole(res?.user?.role || selectedRole.id));
    } catch (err) {
      const msg = err?.response?.data?.detail || err?.message || 'Could not sync Neon Auth account with backend.';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    if (!fullName.trim() || !regPassword) {
      setErrorMsg('Full Name and Password are required.');
      return;
    }
    if (!regEmail.trim() && !regPhone.trim() && !regUsername.trim()) {
      setErrorMsg('Please provide at least one of Email, Phone Number, or Username / Worker ID.');
      return;
    }
    if (selectedRole.id === 'field_worker' && moderators.length > 0 && !assignedModeratorId) {
      setErrorMsg('Please select a Moderator from the dropdown under whom this Field Worker will report.');
      return;
    }
    setLoading(true);
    try {
      const payload = {
        full_name: fullName.trim(),
        email: regEmail.trim() || undefined,
        phone: regPhone.trim() || undefined,
        username: regUsername.trim() || undefined,
        worker_id: regUsername.trim() || undefined,
        password: regPassword,
        role: selectedRole.id,
        worker_type: selectedRole.id === 'field_worker' ? workerType : undefined,
        district: district.trim() || 'Paschim Medinipur',
        hub_name:
          (hubOption === 'Other' ? customHubName.trim() : hubOption) || 'Midnapore Apex Hub (MMCH)',
        assigned_moderator_id:
          selectedRole.id === 'field_worker' ? assignedModeratorId || undefined : undefined,
        specialization: selectedRole.id === 'doctor' ? specialization.trim() : undefined,
      };
      const data = await registerUser(payload);
      if (selectedRole.id === 'moderator') {
        await refreshModerators();
      }
      if (data?.pending_approval || data?.user?.status === 'pending' || !data?.token) {
        setPendingNotice({
          name: data?.name || fullName.trim(),
          role: selectedRole.title,
          workerId: data?.worker_id || data?.user_id || regUsername.trim() || regEmail.trim() || regPhone.trim(),
          message:
            data?.message ||
            'Your account has been registered and is awaiting Administrator verification before you can sign in.',
        });
        setMode('login');
        setIdentifier(regEmail.trim() || regPhone.trim() || regUsername.trim() || '');
        setPassword('');
        return;
      }
      const effectiveRole = data?.user?.role || data?.role || selectedRole.id;
      navigate(routeForRole(effectiveRole));
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        err?.message ||
        'Registration failed. Please check your details.';
      setErrorMsg(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } finally {
      setLoading(false);
    }
  };

  const handlePatientDemo = () => {
    persistUserSession({
      user_id: 'PAT_KGP_01',
      role: 'patient',
      full_name: 'Ramesh Chandra Sen',
      email: 'patient@demo.in',
      token: 'demo_token_patient',
      refresh_token: 'demo_refresh_token',
    });
    navigate('/patient-portal');
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center bg-[#0B132B] p-4 sm:p-6 font-sans">
      <div className="w-full max-w-4xl relative z-10">
        {/* Institutional Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-blue-900/30 border border-blue-700/40 text-blue-300 text-xs font-semibold tracking-wider uppercase mb-2.5">
            <span className="w-2 h-2 rounded-full bg-blue-400"></span>
            National Health Authority · ABDM & DPDP Act 2023 Compliant
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Arogya Nidaan — Unified Clinical & Field Portal
          </h1>
          <p className="text-slate-400 text-xs sm:text-sm mt-1 max-w-xl mx-auto">
            Single workstation for Doctors, ASHA / ICDS / CHO Field Collectors, QA Moderators, and Hospital Administrators
          </p>
        </div>

        {/* Main Card */}
        <div className="bg-[#111C38] border border-[#23355E] rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
          {/* Backend Connection Banner */}
          <div className="rounded-xl bg-[#0B132B] border border-[#23355E] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    !backendStatus.checked
                      ? 'bg-slate-400 animate-pulse'
                      : backendStatus.connected
                      ? 'bg-emerald-400'
                      : 'bg-amber-400'
                  }`}
                />
                {backendStatus.connected ? (
                  <span className="text-emerald-300 font-semibold">
                    FastAPI Backend Connected ({backendStatus.url || 'Same Origin'})
                  </span>
                ) : (
                  <span className="text-amber-300 font-semibold">
                    Static Cloud Mode (Browser Storage active — works without 405!) · Connect FastAPI (:8000) for multi-device sync
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!pwaState.isInstalled && (
                  <button
                    type="button"
                    onClick={handleInstallApp}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold shadow"
                  >
                    📲 {pwaState.canPrompt ? 'Install Mobile App' : 'Install App on Phone'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowServerConfig((v) => !v)}
                  className="px-2.5 py-1 rounded bg-[#162347] hover:bg-[#1E2F5E] border border-[#2A3F75] text-blue-300 text-[11px] font-bold"
                >
                  {showServerConfig ? 'Hide Server Config' : 'Configure Backend URL'}
                </button>
              </div>
            </div>

            {showInstallHelp && (
              <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-700/50 text-emerald-200 text-[11px] leading-relaxed">
                <strong>Install Once (Zero Future APK Sharing):</strong>{' '}
                On Android Chrome, tap <strong>⋮ (top right)</strong> → <strong>Install app</strong> (or <strong>Add to Home screen</strong>). On iPhone Safari, tap <strong>Share (↑)</strong> → <strong>Add to Home Screen</strong>. Future updates load automatically on refresh.
              </div>
            )}

            {showServerConfig && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1D2B52]">
                <input
                  type="text"
                  value={serverInput}
                  onChange={(e) => setServerInput(e.target.value)}
                  placeholder="http://localhost:8000 or https://your-api.onrender.com"
                  className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[#111C38] border border-[#253966] text-xs text-white font-mono"
                />
                <button
                  type="button"
                  onClick={() => handleSaveServerUrl(serverInput)}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
                >
                  Connect & Test
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveServerUrl('')}
                  className="px-3 py-1.5 rounded-lg bg-[#162347] hover:bg-[#1E2F5E] text-slate-300 text-xs font-semibold border border-[#253966]"
                >
                  Reset / Auto
                </button>
              </div>
            )}
          </div>

          {/* Sign In / Register Tabs */}
          <div className="flex items-center justify-between flex-wrap gap-3 border-b border-[#1E2E54] pb-4">
            <div className="inline-flex rounded-xl bg-[#0B132B] p-1 border border-[#23355E]">
              <button
                type="button"
                onClick={() => { setMode('login'); setErrorMsg(''); }}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
                  mode === 'login' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setErrorMsg(''); }}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
                  mode === 'register' ? 'bg-blue-600 text-white shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Register New Account
              </button>
              <button
                type="button"
                onClick={() => { setMode('neon-auth'); setErrorMsg(''); }}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
                  mode === 'neon-auth' ? 'bg-emerald-600 text-white shadow' : 'text-emerald-300/80 hover:text-white'
                }`}
              >
                🔐 Neon Email Auth
              </button>
            </div>

            <button
              type="button"
              onClick={handlePatientDemo}
              className="px-3 py-1.5 rounded-lg bg-[#0E1736] hover:bg-[#1A284D] border border-[#253966] text-sky-300 text-[11px] font-semibold transition-colors"
            >
              👤 Patient Portal Demo →
            </button>
          </div>

          {/* 4 Role Cards */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
              1. Select Your Role
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {ROLES.map((role) => {
                const isSelected = selectedRole.id === role.id;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => handleRoleSelect(role)}
                    className={`text-left p-3.5 rounded-xl transition-all border flex flex-col justify-between ${
                      isSelected
                        ? `bg-[#1A2C56] ${role.border} shadow-md ring-1 ring-blue-500/40`
                        : 'bg-[#142142] border-[#22335A] hover:bg-[#1A2C56]/70'
                    }`}
                  >
                    <div>
                      <span className="text-xl mb-1.5 block">{role.icon}</span>
                      <h3 className="text-xs font-bold text-white">{role.title}</h3>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{role.subtitle}</p>
                    </div>
                    <span className="inline-block mt-2.5 px-2 py-0.5 rounded text-[9px] font-semibold bg-[#23355E] text-slate-200 w-fit">
                      {role.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {pendingNotice && (
            <div className="p-4 rounded-xl bg-amber-950/60 border border-amber-500/60 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  ⏳ Registration Submitted — Pending Admin Verification
                </p>
                <span className="px-2 py-0.5 rounded bg-amber-900/60 text-amber-200 text-[10px] font-mono">
                  ID: {pendingNotice.workerId}
                </span>
              </div>
              <p className="text-xs text-amber-100 leading-relaxed">
                <strong>{pendingNotice.name}</strong> ({pendingNotice.role}) — {pendingNotice.message}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleQuickDemo(QUICK_DEMOS[5])}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold"
                >
                  Sign In as Admin to Verify Now →
                </button>
                <button
                  type="button"
                  onClick={() => setPendingNotice(null)}
                  className="px-3 py-1.5 rounded-lg bg-[#162347] hover:bg-[#1E2F5E] text-slate-200 text-[11px] font-semibold"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-700/60 text-rose-200 text-xs font-semibold">
              ⚠ {errorMsg}
            </div>
          )}

          {apkDeepLink && (
            <div className="p-4 rounded-xl bg-blue-950/50 border border-blue-600/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-blue-200">
                  📱 Google Authentication Complete — Return to Arogya Nidaan APK
                </p>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  If the Android app did not open automatically, tap the button below.
                </p>
              </div>
              <a
                href={apkDeepLink}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
              >
                Open Arogya Nidaan App →
              </a>
            </div>
          )}

          {apkGoogleMode && !apkDeepLink && (
            <div className="p-3.5 rounded-xl bg-sky-950/40 border border-sky-600/50 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-sky-200 font-semibold">
                📱 Completing Google Sign-In for Arogya Nidaan APK ({selectedRole.title})
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleSignIn}
                className="px-4 py-2 rounded-lg bg-white hover:bg-slate-100 text-slate-900 font-bold text-xs shadow"
              >
                🔵 Continue with Google
              </button>
            </div>
          )}

          {mode === 'neon-auth' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-950/25 border border-emerald-700/40 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-emerald-300 uppercase tracking-wider">
                    Neon Managed Better Auth (PostgreSQL Identity)
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {neonAuthEnabled
                      ? 'Connected to Neon Better Auth (`VITE_NEON_AUTH_URL`). Sign up or sign in with email & password.'
                      : 'Set VITE_NEON_AUTH_URL in .env.local / Vercel env vars to activate Neon Auth.'}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded text-[10px] font-bold uppercase ${
                    neonAuthEnabled ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40' : 'bg-amber-600/30 text-amber-200 border border-amber-500/40'
                  }`}
                >
                  {neonAuthEnabled ? '● Active' : '● Env Missing'}
                </span>
              </div>

              {neonStatusMsg && (
                <div className="p-3 rounded-lg bg-emerald-950/50 border border-emerald-600/50 text-emerald-200 text-xs font-semibold">
                  ✓ {neonStatusMsg}
                </div>
              )}

              {neonSession?.user ? (
                <div className="p-5 rounded-xl bg-[#0C152E] border border-emerald-600/50 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                        Active Neon Auth Session
                      </p>
                      <h4 className="text-base font-bold text-white mt-0.5">{neonSession.user.name || neonSession.user.email}</h4>
                      <p className="text-xs text-slate-300">{neonSession.user.email}</p>
                      <p className="text-[10px] text-slate-400 font-mono mt-1">
                        User ID: {neonSession.user.id} · Email Verified: {neonSession.user.emailVerified ? 'Yes' : 'Pending'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleContinueWithNeonUser}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow disabled:opacity-50"
                    >
                      Enter {selectedRole.title} Portal →
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleNeonRefreshSession}
                      className="px-3.5 py-2 rounded-lg bg-[#162347] hover:bg-[#1E2F5E] text-slate-200 font-bold text-xs border border-[#2A3F75] disabled:opacity-50"
                    >
                      ↻ Read Current User
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleNeonSignOut}
                      className="px-3.5 py-2 rounded-lg bg-rose-900/60 hover:bg-rose-800/70 text-rose-100 font-bold text-xs border border-rose-700/50 disabled:opacity-50"
                    >
                      Sign Out
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleNeonAuthSubmit} className="space-y-4">
                  <div className="inline-flex rounded-lg bg-[#0B132B] p-1 border border-[#23355E]">
                    <button
                      type="button"
                      onClick={() => { setNeonAuthAction('signup'); setErrorMsg(''); }}
                      className={`px-3 py-1.5 rounded text-xs font-bold ${
                        neonAuthAction === 'signup' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Email Sign Up
                    </button>
                    <button
                      type="button"
                      onClick={() => { setNeonAuthAction('signin'); setErrorMsg(''); }}
                      className={`px-3 py-1.5 rounded text-xs font-bold ${
                        neonAuthAction === 'signin' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Email Sign In
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {neonAuthAction === 'signup' && (
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                          Full Name *
                        </label>
                        <input
                          type="text"
                          value={neonName}
                          onChange={(e) => setNeonName(e.target.value)}
                          placeholder="e.g. Dr. Saugata Malakar"
                          required
                          className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 text-xs"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                        Email Address *
                      </label>
                      <input
                        type="email"
                        value={neonEmail}
                        onChange={(e) => setNeonEmail(e.target.value)}
                        placeholder="user@hospital.in"
                        required
                        className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                        Password *
                      </label>
                      <input
                        type="password"
                        value={neonPassword}
                        onChange={(e) => setNeonPassword(e.target.value)}
                        placeholder="Minimum 8 characters"
                        required
                        minLength={8}
                        className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 text-xs"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading || !neonAuthEnabled}
                    className="w-full py-3 px-4 rounded-lg font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors text-xs uppercase tracking-wider disabled:opacity-50 shadow"
                  >
                    {loading
                      ? 'Connecting to Neon Auth…'
                      : neonAuthAction === 'signup'
                      ? 'Create Account via Neon Auth'
                      : 'Sign In via Neon Auth'}
                  </button>

                  {neonAuthEnabled && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleGoogleSignIn}
                      className="w-full py-2.5 px-4 rounded-lg font-bold text-slate-900 bg-white hover:bg-slate-100 transition-colors text-xs flex items-center justify-center gap-2 shadow"
                    >
                      <span>🔵</span> Continue with Google ({selectedRole.title})
                    </button>
                  )}
                </form>
              )}
            </div>
          ) : mode === 'login' ? (
            <div className="space-y-5">
              <div className="p-3 rounded-xl bg-blue-950/35 border border-blue-700/40 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-blue-200 leading-snug">
                  <strong>Using your own Email ID?</strong> Enter your email &amp; password below, use{' '}
                  <strong>Continue with Google</strong>, or create an account in <strong>Register</strong> /{' '}
                  <strong>Neon Email Auth</strong> — once verified you can immediately add Patient &amp; Screening data.
                </p>
                <button
                  type="button"
                  onClick={() => { setIdentifier(''); setPassword(''); setErrorMsg(''); }}
                  className="px-2.5 py-1 rounded-lg bg-[#162347] hover:bg-[#1E2F5E] border border-[#2A3F75] text-[11px] font-bold text-sky-300 shrink-0"
                >
                  ✉️ Clear &amp; Type My Email ID
                </button>
              </div>
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                      Email, Phone, Username, or Worker ID
                    </label>
                    <input
                      type="text"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="e.g. doctor@demo.in, 9831000002, ASHA_WB_0042"
                      required
                      className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs font-medium"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                      Access Password
                    </label>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs font-medium"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 px-4 rounded-lg font-bold text-white bg-blue-600 hover:bg-blue-500 active:bg-blue-700 transition-colors flex items-center justify-center gap-2 text-xs uppercase tracking-wider disabled:opacity-50 shadow"
                >
                  {loading ? 'Authenticating…' : `Sign In as ${selectedRole.title}`}
                </button>

                {neonAuthEnabled && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleGoogleSignIn}
                    className="w-full py-2.5 px-4 rounded-lg font-bold text-slate-900 bg-white hover:bg-slate-100 transition-colors flex items-center justify-center gap-2 text-xs shadow"
                  >
                    <span>🔵</span> Continue with Google ({selectedRole.title})
                  </button>
                )}
              </form>

              {/* 1-Click Quick Login Buttons */}
              <div className="pt-4 border-t border-[#1C2C52]">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
                  1-Click Quick Demo Login (All 4 Roles & Field Subtypes)
                </p>
                <div className="flex flex-wrap gap-2">
                  {QUICK_DEMOS.map((demo) => (
                    <button
                      key={demo.identifier}
                      type="button"
                      disabled={loading}
                      onClick={() => handleQuickDemo(demo)}
                      className="px-3 py-1.5 rounded-lg bg-[#0C152E] hover:bg-[#192952] border border-[#253966] text-slate-200 text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      {demo.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleRegisterSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Dr. Anirban Sen / Manasi Roy"
                    required
                    className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Username / Worker ID
                  </label>
                  <input
                    type="text"
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    placeholder="e.g. ASHA_WB_0105 or dr_anirban"
                    className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Email Address (Use Your Own Email ID)
                  </label>
                  <input
                    type="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="name@hospital.in"
                    className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder="+91 98310 XXXXX"
                    className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    District / Block *
                  </label>
                  <input
                    type="text"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="Paschim Medinipur"
                    className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Hospital / Health Hub Center *
                  </label>
                  <select
                    value={hubOption}
                    onChange={(e) => setHubOption(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                  >
                    {HUB_OPTIONS.map((hub) => (
                      <option key={hub} value={hub}>
                        {hub}
                      </option>
                    ))}
                  </select>
                  {hubOption === 'Other' && (
                    <input
                      type="text"
                      value={customHubName}
                      onChange={(e) => setCustomHubName(e.target.value)}
                      placeholder="Write your Hospital / Sub-centre / Hub name..."
                      required
                      className="mt-2 w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                    />
                  )}
                </div>

                {selectedRole.id === 'field_worker' && (
                  <>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                        Field Worker Type *
                      </label>
                      <select
                        value={workerType}
                        onChange={(e) => setWorkerType(e.target.value)}
                        className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                      >
                        <option value="ASHA">ASHA (Accredited Social Health Activist)</option>
                        <option value="ICDS">ICDS (Anganwadi / Child Development)</option>
                        <option value="CHO">CHO (Community Health Officer)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                          Assign Under Moderator *
                        </label>
                        <button
                          type="button"
                          onClick={refreshModerators}
                          className="text-[11px] text-blue-400 hover:text-blue-300 font-semibold"
                        >
                          ↻ Refresh Moderators
                        </button>
                      </div>
                      <select
                        value={assignedModeratorId}
                        onChange={(e) => setAssignedModeratorId(e.target.value)}
                        required={moderators.length > 0}
                        className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                      >
                        {moderators.length === 0 ? (
                          <option value="">No moderators registered yet</option>
                        ) : (
                          moderators.map((m) => (
                            <option key={m.user_id} value={m.user_id}>
                              {m.full_name} ({m.worker_id || m.user_id})
                              {m.district ? ` · ${m.district}` : ''}
                              {m.status === 'pending' ? ' [Pending Admin Verify]' : ''}
                            </option>
                          ))
                        )}
                      </select>
                      <p className="text-[11px] text-slate-400 mt-1">
                        Submitted patient records from this field worker will route to the selected Moderator for review before Doctor validation.
                      </p>
                    </div>
                  </>
                )}

                {selectedRole.id === 'doctor' && (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                      Clinical Specialization
                    </label>
                    <input
                      type="text"
                      value={specialization}
                      onChange={(e) => setSpecialization(e.target.value)}
                      placeholder="e.g. Diabetology & Podiatric Wound Care"
                      className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                    />
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Create Password *
                  </label>
                  <input
                    type="password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Minimum 4 characters"
                    required
                    className="w-full px-3.5 py-2.5 bg-[#0C152E] border border-[#253966] text-white rounded-lg placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 text-xs"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 rounded-lg font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors text-xs uppercase tracking-wider disabled:opacity-50 shadow"
              >
                {loading ? 'Creating Account…' : `Register & Enter ${selectedRole.title} Portal`}
              </button>

              {neonAuthEnabled && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleSignIn}
                  className="w-full py-2.5 px-4 rounded-lg font-bold text-slate-900 bg-white hover:bg-slate-100 transition-colors flex items-center justify-center gap-2 text-xs shadow"
                >
                  <span>🔵</span> Register / Continue with Google ({selectedRole.title})
                </button>
              )}
            </form>
          )}
        </div>

        <div className="mt-5 text-center text-slate-500 text-[11px] space-y-0.5">
          <p>Indian Institute of Technology Kharagpur · Center for Healthcare Informatics</p>
          <p>Midnapore Medical College & Hospital · DPDP Act 2023 Statutory Standard</p>
        </div>
      </div>
    </div>
  );
}
