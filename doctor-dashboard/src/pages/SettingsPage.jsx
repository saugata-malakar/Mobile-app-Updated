import { useEffect, useState } from 'react';
import {
  fetchCurrentUser,
  fetchMyPayments,
  fetchPublicModerators,
  getStoredUser,
  updateMyProfile,
} from '../services/api';
import {
  formatDateTime,
  formatRupees,
  HUB_OPTIONS,
  normalizeArray,
} from '../utils/workflowUtils';
import {
  RoleBadge,
  StatusBadge,
} from '../components/WorkflowShared';

const DEPARTMENTS = [
  'Department of Diabetology & Metabolic Disorders',
  'Department of Podiatric Surgery & Diabetic Foot Clinic',
  'Department of Vascular & Endovascular Surgery',
  'Department of Community Medicine & Rural Outreach',
  'Department of General Surgery & Wound Healing Center',
  'Department of Endocrinology & Clinical Nutrition',
  'Other',
];

const WORKER_TYPES = ['ASHA', 'ICDS', 'CHO'];
const LANGUAGE_OPTIONS = ['English', 'Bengali (বাংলা)', 'Hindi'];

function resolveDepartmentSelection(rawDept) {
  const clean = String(rawDept || '').trim();
  const baseChoices = DEPARTMENTS.filter((d) => d !== 'Other');
  if (!clean) return { option: baseChoices[0], custom: '' };
  const exact = baseChoices.find((d) => d.toLowerCase() === clean.toLowerCase());
  if (exact) return { option: exact, custom: '' };
  return { option: 'Other', custom: clean };
}

const ROLE_META = {
  doctor: {
    kicker: 'Clinician Profile, Affiliation & Clinical Preferences',
    title: 'Doctor Profile & Practice Settings',
    sectionTitle: 'Clinician Credentials & Hospital Affiliation',
    saveLabel: 'Save Doctor Profile & Affiliation',
  },
  field_worker: {
    kicker: 'Field Collector Profile, Earnings & Moderator Mapping',
    title: 'My Field Collector Profile & Earnings',
    sectionTitle: 'Field Collector Credentials & Moderator Mapping',
    saveLabel: 'Save Field Collector Profile',
  },
  moderator: {
    kicker: 'QA Moderator Profile, Earnings & Queue Preferences',
    title: 'My QA Moderator Profile & Earnings',
    sectionTitle: 'QA Moderator Profile & Review Preferences',
    saveLabel: 'Save Moderator Profile & QA Settings',
  },
  admin: {
    kicker: 'System Administrator Profile & Platform Governance',
    title: 'Administrator Profile & Governance Settings',
    sectionTitle: 'Administrator Profile & Platform Governance',
    saveLabel: 'Save Administrator Profile & Settings',
  },
  patient: {
    kicker: 'Patient Care Profile & Teleconsult Preferences',
    title: 'My Care Profile & Preferences',
    sectionTitle: 'My Care Profile & Teleconsult Preferences',
    saveLabel: 'Save Care Profile & Preferences',
  },
};

function resolveHubSelection(rawHub) {
  const clean = String(rawHub || '').trim();
  const baseChoices = HUB_OPTIONS.filter((h) => h !== 'Other');
  if (!clean) return { option: baseChoices[0], custom: '' };
  const exact = baseChoices.find((h) => h.toLowerCase() === clean.toLowerCase());
  if (exact) return { option: exact, custom: '' };
  return { option: 'Other', custom: clean };
}

export default function SettingsPage() {
  const [user, setUser] = useState(() => getStoredUser());
  const rawRole = (user?.role || localStorage.getItem('user_role') || 'doctor').toLowerCase();
  const role = rawRole === 'hospital_admin' ? 'admin' : rawRole;
  const meta = ROLE_META[role] || ROLE_META.doctor;

  const initialPrefs = user?.profile_prefs || {};
  const initialHub = resolveHubSelection(user?.hub_name);
  const initialDept = resolveDepartmentSelection(initialPrefs.department);

  // Common Profile Fields (all roles, District defaults to Paschim Medinipur)
  const [fullName, setFullName] = useState(user?.full_name || user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [district, setDistrict] = useState(user?.district || 'Paschim Medinipur');
  const [hubOption, setHubOption] = useState(initialHub.option);
  const [customHubName, setCustomHubName] = useState(initialHub.custom);

  // Doctor Fields
  const [selectedDept, setSelectedDept] = useState(initialDept.option);
  const [customDeptName, setCustomDeptName] = useState(initialDept.custom);
  const [medicalRegNo, setMedicalRegNo] = useState(initialPrefs.medical_reg_no || '');
  const [specialisation, setSpecialisation] = useState(
    user?.specialization || 'Diabetology & Vascular Wound Care',
  );
  const [emailAlerts, setEmailAlerts] = useState(initialPrefs.email_alerts ?? true);
  const [smsAlerts, setSmsAlerts] = useState(initialPrefs.sms_alerts ?? true);
  const [autoEscalate, setAutoEscalate] = useState(initialPrefs.auto_escalate ?? true);

  // Field Worker Fields
  const [workerType, setWorkerType] = useState(user?.worker_type || 'ASHA');
  const [blockArea, setBlockArea] = useState(initialPrefs.block_area || '');
  const [moderators, setModerators] = useState([]);
  const [assignedModeratorId, setAssignedModeratorId] = useState(
    user?.assigned_moderator_id || '',
  );
  const [coinChecklist, setCoinChecklist] = useState(initialPrefs.coin_checklist ?? true);
  const [editUnlockAlerts, setEditUnlockAlerts] = useState(initialPrefs.edit_unlock_alerts ?? true);
  const [bilingualPrompts, setBilingualPrompts] = useState(initialPrefs.bilingual_prompts ?? true);

  // Moderator Fields
  const [coverageZone, setCoverageZone] = useState(
    initialPrefs.coverage_zone || 'Paschim Medinipur — Kharagpur & Midnapore Blocks',
  );
  const [deskNote, setDeskNote] = useState(initialPrefs.desk_note || '');
  const [highlightLowQuality, setHighlightLowQuality] = useState(
    initialPrefs.highlight_low_quality ?? true,
  );
  const [editRequestAlerts, setEditRequestAlerts] = useState(
    initialPrefs.edit_request_alerts ?? true,
  );
  const [prioritizeDistrict, setPrioritizeDistrict] = useState(
    initialPrefs.prioritize_district ?? true,
  );

  // Admin Fields
  const [adminDesignation, setAdminDesignation] = useState(
    initialPrefs.designation || 'Hospital & Platform System Administrator',
  );
  const [enforceVerifyGate, setEnforceVerifyGate] = useState(
    initialPrefs.enforce_verify_gate ?? true,
  );
  const [pendingBadgeAlert, setPendingBadgeAlert] = useState(
    initialPrefs.pending_badge_alert ?? true,
  );
  const [auditExportTimestamps, setAuditExportTimestamps] = useState(
    initialPrefs.audit_export_timestamps ?? true,
  );

  // Patient Fields
  const [emergencyContact, setEmergencyContact] = useState(initialPrefs.emergency_contact || '');
  const [preferredLanguage, setPreferredLanguage] = useState(
    initialPrefs.preferred_language || LANGUAGE_OPTIONS[0],
  );
  const [dressingReminder, setDressingReminder] = useState(
    initialPrefs.dressing_reminder ?? true,
  );
  const [teleconsultSms, setTeleconsultSms] = useState(initialPrefs.teleconsult_sms ?? true);

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [payments, setPayments] = useState([]);
  const [totals, setTotals] = useState({
    total_earned: 0,
    total_paid: 0,
    pending: 0,
    pending_credit: 0,
  });

  const applyUserToState = (u) => {
    if (!u) return;
    setUser(u);
    const p = u.profile_prefs || {};
    const hub = resolveHubSelection(u.hub_name);
    setFullName(u.full_name || u.name || '');
    setPhone(u.phone || '');
    setDistrict(u.district || 'Paschim Medinipur');
    setHubOption(hub.option);
    setCustomHubName(hub.custom);

    if (p.department) {
      const deptSel = resolveDepartmentSelection(p.department);
      setSelectedDept(deptSel.option);
      setCustomDeptName(deptSel.custom);
    }
    if (p.medical_reg_no !== undefined) setMedicalRegNo(p.medical_reg_no || '');
    if (u.specialization) setSpecialisation(u.specialization);
    if (p.email_alerts !== undefined) setEmailAlerts(Boolean(p.email_alerts));
    if (p.sms_alerts !== undefined) setSmsAlerts(Boolean(p.sms_alerts));
    if (p.auto_escalate !== undefined) setAutoEscalate(Boolean(p.auto_escalate));

    if (u.worker_type) setWorkerType(u.worker_type);
    if (p.block_area !== undefined) setBlockArea(p.block_area || '');
    if (u.assigned_moderator_id !== undefined) {
      setAssignedModeratorId(u.assigned_moderator_id || '');
    }
    if (p.coin_checklist !== undefined) setCoinChecklist(Boolean(p.coin_checklist));
    if (p.edit_unlock_alerts !== undefined) setEditUnlockAlerts(Boolean(p.edit_unlock_alerts));
    if (p.bilingual_prompts !== undefined) setBilingualPrompts(Boolean(p.bilingual_prompts));

    if (p.coverage_zone) setCoverageZone(p.coverage_zone);
    if (p.desk_note !== undefined) setDeskNote(p.desk_note || '');
    if (p.highlight_low_quality !== undefined) {
      setHighlightLowQuality(Boolean(p.highlight_low_quality));
    }
    if (p.edit_request_alerts !== undefined) setEditRequestAlerts(Boolean(p.edit_request_alerts));
    if (p.prioritize_district !== undefined) setPrioritizeDistrict(Boolean(p.prioritize_district));

    if (p.designation) setAdminDesignation(p.designation);
    if (p.enforce_verify_gate !== undefined) setEnforceVerifyGate(Boolean(p.enforce_verify_gate));
    if (p.pending_badge_alert !== undefined) setPendingBadgeAlert(Boolean(p.pending_badge_alert));
    if (p.audit_export_timestamps !== undefined) {
      setAuditExportTimestamps(Boolean(p.audit_export_timestamps));
    }

    if (p.emergency_contact !== undefined) setEmergencyContact(p.emergency_contact || '');
    if (p.preferred_language) setPreferredLanguage(p.preferred_language);
    if (p.dressing_reminder !== undefined) setDressingReminder(Boolean(p.dressing_reminder));
    if (p.teleconsult_sms !== undefined) setTeleconsultSms(Boolean(p.teleconsult_sms));
  };

  useEffect(() => {
    let cancelled = false;
    fetchCurrentUser()
      .then((fresh) => {
        if (!cancelled && fresh) applyUserToState(fresh);
      })
      .catch(() => {});

    if (role !== 'patient') {
      fetchMyPayments(user?.user_id)
        .then((res) => {
          if (cancelled) return;
          const list = normalizeArray(res, ['payments', 'items']);
          setPayments(list);
          const total =
            res?.total_earned ??
            list
              .filter((p) => p.status === 'credited' || p.status === 'paid')
              .reduce((s, p) => s + Number(p.amount || 0), 0);
          const paid =
            res?.total_paid ??
            list.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount || 0), 0);
          const pendingCredit =
            res?.total_pending_credit ??
            list
              .filter((p) => p.status === 'pending_credit')
              .reduce((s, p) => s + Number(p.amount || 0), 0);
          setTotals({
            total_earned: total,
            total_paid: paid,
            pending: Math.max(0, total - paid),
            pending_credit: pendingCredit,
          });
        })
        .catch(() => {});
    }

    if (role === 'field_worker') {
      fetchPublicModerators()
        .then((res) => {
          if (!cancelled) {
            setModerators(normalizeArray(res, ['moderators', 'users', 'items']));
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [role, user?.user_id]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg('');
    setErrorMsg('');

    const resolvedHub =
      (hubOption === 'Other' ? customHubName.trim() : hubOption) || 'Midnapore Apex Hub (MMCH)';
    const resolvedDistrict = district.trim() || 'Paschim Medinipur';

    const resolvedDept =
      (selectedDept === 'Other' ? customDeptName.trim() : selectedDept) || DEPARTMENTS[0];

    let rolePrefs = {};
    if (role === 'doctor') {
      rolePrefs = {
        department: resolvedDept,
        medical_reg_no: medicalRegNo.trim(),
        email_alerts: emailAlerts,
        sms_alerts: smsAlerts,
        auto_escalate: autoEscalate,
      };
    } else if (role === 'field_worker') {
      rolePrefs = {
        block_area: blockArea.trim(),
        coin_checklist: coinChecklist,
        edit_unlock_alerts: editUnlockAlerts,
        bilingual_prompts: bilingualPrompts,
      };
    } else if (role === 'moderator') {
      rolePrefs = {
        coverage_zone: coverageZone.trim(),
        desk_note: deskNote.trim(),
        highlight_low_quality: highlightLowQuality,
        edit_request_alerts: editRequestAlerts,
        prioritize_district: prioritizeDistrict,
      };
    } else if (role === 'admin') {
      rolePrefs = {
        designation: adminDesignation.trim(),
        enforce_verify_gate: enforceVerifyGate,
        pending_badge_alert: pendingBadgeAlert,
        audit_export_timestamps: auditExportTimestamps,
      };
    } else if (role === 'patient') {
      rolePrefs = {
        emergency_contact: emergencyContact.trim(),
        preferred_language: preferredLanguage,
        dressing_reminder: dressingReminder,
        teleconsult_sms: teleconsultSms,
      };
    }

    try {
      const updated = await updateMyProfile({
        full_name: fullName.trim() || user?.full_name,
        phone: phone.trim(),
        district: resolvedDistrict,
        hub_name: resolvedHub,
        specialization: role === 'doctor' ? specialisation.trim() : undefined,
        worker_type: role === 'field_worker' ? workerType : undefined,
        assigned_moderator_id: role === 'field_worker' ? assignedModeratorId : undefined,
        profile_prefs: rolePrefs,
      });
      if (updated) applyUserToState(updated);
      setSavedMsg('✓ Profile & preferences saved and synced to Neon Postgres (Website + APK).');
      setTimeout(() => setSavedMsg(''), 4000);
    } catch (err) {
      setErrorMsg(err?.response?.data?.detail || err?.message || 'Could not save profile changes.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl font-sans">
      <div>
        <span className="text-[10px] font-bold uppercase tracking-wider text-blue-400">
          {meta.kicker}
        </span>
        <h2 className="text-xl sm:text-2xl font-bold text-white mt-0.5">{meta.title}</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          Tailored for your active portal role and synchronized live across Website &amp; Android APK.
        </p>
      </div>

      {/* Role-Aware Identity & Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="md:col-span-2 p-4 rounded-2xl bg-[#111C38] border border-[#23355E] space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase text-slate-400">Active Profile</span>
            <RoleBadge role={role} workerType={workerType || user?.worker_type} />
          </div>
          <p className="text-base font-bold text-white">{fullName || user?.full_name || 'User'}</p>
          <p className="text-xs text-slate-400 font-mono">
            ID: {user?.worker_id || user?.username || user?.user_id || 'DEMO'}
          </p>
          <p className="text-xs text-slate-400">
            {user?.email || '—'} {phone ? `· ${phone}` : ''}
          </p>
          <p className="text-xs text-blue-300">
            📍 District: <strong>{district || 'Paschim Medinipur'}</strong> ·{' '}
            {(hubOption === 'Other' ? customHubName : hubOption) || 'Midnapore Apex Hub (MMCH)'}
          </p>
          {role === 'field_worker' && (
            <p className="text-xs text-amber-300">
              Reporting Moderator:{' '}
              {moderators.find((m) => m.user_id === assignedModeratorId)?.full_name ||
                user?.assigned_moderator_name ||
                user?.assigned_moderator_id ||
                'Not Assigned'}
            </p>
          )}
        </div>

        {role !== 'patient' ? (
          <>
            <div className="p-4 rounded-2xl bg-[#111C38] border border-emerald-700/40">
              <span className="text-[10px] font-bold uppercase text-slate-400">Credited by Admin</span>
              <p className="text-2xl font-bold text-emerald-400 mt-1">
                {formatRupees(totals.total_earned)}
              </p>
              <p className="text-[10px] text-amber-300 mt-0.5">
                Pending Admin Credit: {formatRupees(totals.pending_credit)}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[#111C38] border border-[#23355E]">
              <span className="text-[10px] font-bold uppercase text-slate-400">
                Paid / Unpaid Credited
              </span>
              <p className="text-lg font-bold text-white mt-1">
                {formatRupees(totals.total_paid)}{' '}
                <span className="text-xs text-amber-400">/ {formatRupees(totals.pending)}</span>
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">{payments.length} ledger entries</p>
            </div>
          </>
        ) : (
          <>
            <div className="p-4 rounded-2xl bg-[#111C38] border border-sky-700/40">
              <span className="text-[10px] font-bold uppercase text-slate-400">Care Territory</span>
              <p className="text-sm font-bold text-sky-300 mt-1">
                {district || 'Paschim Medinipur'}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {(hubOption === 'Other' ? customHubName : hubOption) || 'Midnapore Apex Hub (MMCH)'}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-red-950/30 border border-red-700/50 flex flex-col justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase text-red-300">24×7 Emergency SOS</span>
                <p className="text-xs text-slate-300 mt-1">Severe foot pain, fever or spreading redness</p>
              </div>
              <a
                href="tel:112"
                className="mt-2 inline-block text-center py-1.5 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-extrabold"
              >
                CALL 112 / 108
              </a>
            </div>
          </>
        )}
      </div>

      {/* Role-Specific Profile & Preferences Form */}
      <form
        onSubmit={handleSave}
        className="p-6 rounded-2xl bg-[#111C38] border border-[#23355E] shadow-xl space-y-5"
      >
        <h3 className="text-sm font-bold text-white uppercase tracking-wider">{meta.sectionTitle}</h3>

        {/* Shared Core Identity & Territory (Paschim Medinipur Default for All) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
              Full Name
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
              Phone Number
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98310 XXXXX"
              className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
              District (Default: Paschim Medinipur)
            </label>
            <input
              type="text"
              value={district}
              onChange={(e) => setDistrict(e.target.value)}
              placeholder="Paschim Medinipur"
              className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-[11px] font-bold text-slate-400 uppercase">
                {role === 'doctor'
                  ? 'Hospital Branch / Telemedicine Node'
                  : role === 'admin'
                  ? 'Primary Oversight Hub'
                  : 'Attached Hospital / Health Hub'}
              </label>
              <button
                type="button"
                onClick={() => {
                  if (hubOption !== 'Other') {
                    setCustomHubName(hubOption);
                    setHubOption('Other');
                  }
                }}
                className="text-[10px] font-bold text-blue-400 hover:text-blue-300"
              >
                ✎ Edit Hospital
              </button>
            </div>
            <select
              value={hubOption}
              onChange={(e) => setHubOption(e.target.value)}
              className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
            >
              {HUB_OPTIONS.map((h) => (
                <option key={h} value={h} className="bg-[#0B132B] text-white">
                  {h}
                </option>
              ))}
            </select>
            {hubOption === 'Other' && (
              <input
                type="text"
                value={customHubName}
                onChange={(e) => setCustomHubName(e.target.value)}
                placeholder="Type your exact Hospital / Clinic / Health Hub name..."
                className="mt-2 w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
              />
            )}
          </div>

          {/* ── DOCTOR-ONLY FIELDS ── */}
          {role === 'doctor' && (
            <>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[11px] font-bold text-slate-400 uppercase">
                    Clinical Department
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedDept !== 'Other') {
                        setCustomDeptName(selectedDept);
                        setSelectedDept('Other');
                      }
                    }}
                    className="text-[10px] font-bold text-blue-400 hover:text-blue-300"
                  >
                    ✎ Edit Department
                  </button>
                </div>
                <select
                  value={selectedDept}
                  onChange={(e) => setSelectedDept(e.target.value)}
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d} className="bg-[#0B132B] text-white">
                      {d === 'Other' ? 'Other (Edit / Custom Department Name)' : d}
                    </option>
                  ))}
                </select>
                {selectedDept === 'Other' && (
                  <input
                    type="text"
                    value={customDeptName}
                    onChange={(e) => setCustomDeptName(e.target.value)}
                    placeholder="Type your exact Clinical Department name..."
                    className="mt-2 w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                  />
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  Medical Council / NMC Registration #
                </label>
                <input
                  type="text"
                  value={medicalRegNo}
                  onChange={(e) => setMedicalRegNo(e.target.value)}
                  placeholder="e.g. WBMC/NMC #78421-A"
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs font-mono focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  Clinical Specialisation
                </label>
                <input
                  type="text"
                  value={specialisation}
                  onChange={(e) => setSpecialisation(e.target.value)}
                  placeholder="Diabetology & Vascular Wound Care"
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {/* ── FIELD WORKER (ASHA / ICDS / CHO) FIELDS ── */}
          {role === 'field_worker' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  Field Worker Cadre / Type
                </label>
                <select
                  value={workerType}
                  onChange={(e) => setWorkerType(e.target.value)}
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                  {WORKER_TYPES.map((wt) => (
                    <option key={wt} value={wt} className="bg-[#0B132B] text-white">
                      {wt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  Block / Gram Panchayat / Sub-Centre
                </label>
                <input
                  type="text"
                  value={blockArea}
                  onChange={(e) => setBlockArea(e.target.value)}
                  placeholder="e.g. Kharagpur I / Sabong Sub-Centre"
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  Assigned Reporting Moderator
                </label>
                <select
                  value={assignedModeratorId}
                  onChange={(e) => setAssignedModeratorId(e.target.value)}
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                  <option value="">-- Select Moderator --</option>
                  {moderators.map((m) => (
                    <option key={m.user_id} value={m.user_id} className="bg-[#0B132B] text-white">
                      {m.full_name} ({m.worker_id || m.user_id})
                      {m.district ? ` · ${m.district}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {/* ── MODERATOR FIELDS ── */}
          {role === 'moderator' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  QA Coverage Zone / Blocks Supervised
                </label>
                <input
                  type="text"
                  value={coverageZone}
                  onChange={(e) => setCoverageZone(e.target.value)}
                  placeholder="e.g. Paschim Medinipur — Kharagpur & Midnapore Blocks"
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  QA Review Desk / Shift Note
                </label>
                <input
                  type="text"
                  value={deskNote}
                  onChange={(e) => setDeskNote(e.target.value)}
                  placeholder="e.g. Morning QA Shift · ASHA & CHO intake"
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {/* ── ADMIN FIELDS ── */}
          {role === 'admin' && (
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                Administrative Designation
              </label>
              <input
                type="text"
                value={adminDesignation}
                onChange={(e) => setAdminDesignation(e.target.value)}
                placeholder="Hospital & Platform System Administrator"
                className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
              />
            </div>
          )}

          {/* ── PATIENT FIELDS ── */}
          {role === 'patient' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  Emergency Contact (Name &amp; Phone)
                </label>
                <input
                  type="text"
                  value={emergencyContact}
                  onChange={(e) => setEmergencyContact(e.target.value)}
                  placeholder="e.g. Sunita Sen · +91 98310 XXXXX"
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase">
                  Preferred Consultation Language
                </label>
                <select
                  value={preferredLanguage}
                  onChange={(e) => setPreferredLanguage(e.target.value)}
                  className="w-full px-3 py-2 bg-[#091024] border border-[#22335A] rounded-md text-white text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none"
                >
                  {LANGUAGE_OPTIONS.map((lang) => (
                    <option key={lang} value={lang} className="bg-[#0B132B] text-white">
                      {lang}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>

        {/* Role-Specific Checkboxes */}
        <div className="pt-4 border-t border-[#1D2B52] space-y-3">
          {role === 'doctor' && (
            <>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Clinical Escalation &amp; Dispatch
              </h4>
              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={emailAlerts}
                    onChange={(e) => setEmailAlerts(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Email dispatch for RED grade urgent ulcer progression (&gt;10% area expansion)
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smsAlerts}
                    onChange={(e) => setSmsAlerts(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Instant SMS broadcast to on-call attending podiatrist
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoEscalate}
                    onChange={(e) => setAutoEscalate(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Automated triage routing to Vascular Surgery on Wagner Grade 3+
                  </span>
                </label>
              </div>
            </>
          )}

          {role === 'field_worker' && (
            <>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Field Collection Workflow Preferences
              </h4>
              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={coinChecklist}
                    onChange={(e) => setCoinChecklist(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Show 3-shot / 6-shot ₹5 coin reference checklist before photo capture
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editUnlockAlerts}
                    onChange={(e) => setEditUnlockAlerts(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Notify when Moderator unlocks an edit request or returns a photo set
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bilingualPrompts}
                    onChange={(e) => setBilingualPrompts(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Enable bilingual Bengali (বাংলা) + English patient screening guidance
                  </span>
                </label>
              </div>
            </>
          )}

          {role === 'moderator' && (
            <>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                QA Moderation Queue Preferences
              </h4>
              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={highlightLowQuality}
                    onChange={(e) => setHighlightLowQuality(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Highlight blurry, dark, or missing reference coin frames in QA review
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editRequestAlerts}
                    onChange={(e) => setEditRequestAlerts(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Alert immediately when assigned field workers request submission edits
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prioritizeDistrict}
                    onChange={(e) => setPrioritizeDistrict(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Prioritize {district || 'Paschim Medinipur'} field submissions first in queue
                  </span>
                </label>
              </div>
            </>
          )}

          {role === 'admin' && (
            <>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Verification &amp; Audit Controls
              </h4>
              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enforceVerifyGate}
                    onChange={(e) => setEnforceVerifyGate(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Require Admin verification gate before any new account sign-in
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pendingBadgeAlert}
                    onChange={(e) => setPendingBadgeAlert(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Auto-poll every 10s and show live pending verification count across Web + APK
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={auditExportTimestamps}
                    onChange={(e) => setAuditExportTimestamps(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Include verification &amp; ₹ payout timestamps in Admin CSV/JSON exports
                  </span>
                </label>
              </div>
            </>
          )}

          {role === 'patient' && (
            <>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Care &amp; Reminder Preferences
              </h4>
              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dressingReminder}
                    onChange={(e) => setDressingReminder(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Remind me for scheduled wound dressing changes &amp; morning blood sugar checks
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teleconsultSms}
                    onChange={(e) => setTeleconsultSms(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 bg-[#091024] border-[#22335A]"
                  />
                  <span className="text-xs text-slate-300">
                    Send Doctor teleconsult joining links &amp; prescription updates via SMS/Phone
                  </span>
                </label>
              </div>
            </>
          )}
        </div>

        {errorMsg && (
          <div className="p-2.5 bg-red-950/50 border border-red-700/60 rounded-md text-red-300 text-xs font-semibold">
            {errorMsg}
          </div>
        )}
        {savedMsg && (
          <div className="p-2.5 bg-emerald-950/40 border border-emerald-700/50 rounded-md text-emerald-300 text-xs font-semibold">
            {savedMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white font-bold text-xs shadow transition-colors"
        >
          {saving ? 'Saving to Neon Postgres…' : meta.saveLabel}
        </button>
      </form>

      {/* Personal Payout Ledger (Hidden for Patient) */}
      {role !== 'patient' && (
        <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            My ₹ Earnings History
          </h3>
          {payments.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">No earnings logged on this account yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[10px] uppercase text-slate-400 border-b border-[#1E2E54]">
                  <tr>
                    <th className="py-2 pr-3">Submission</th>
                    <th className="py-2 pr-3">Description</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1A284D]">
                  {payments.map((p) => (
                    <tr key={p.payment_id}>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-300">
                        {p.submission_id}
                      </td>
                      <td className="py-2 pr-3 text-slate-200">{p.description || p.role}</td>
                      <td className="py-2 pr-3 font-bold text-emerald-400">
                        {formatRupees(p.amount)}
                      </td>
                      <td className="py-2 pr-3">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="py-2 text-[11px] text-slate-400">
                        {formatDateTime(p.paid_at || p.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
