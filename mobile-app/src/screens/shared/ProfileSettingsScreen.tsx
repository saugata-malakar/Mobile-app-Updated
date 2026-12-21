import React, {useCallback, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {
  AppRole,
  ModeratorOption,
  PaymentItem,
  UserProfile,
  WorkerType,
} from '../../types/app';
import {
  fetchCurrentProfile,
  fetchPublicModerators,
  getAuthSession,
  updateMyProfileV4,
} from '../../services/authService';
import {getMyPayments} from '../../services/v4WorkflowService';
import {HUB_OPTIONS, V4_COLORS} from '../../theme/v4Theme';

type Props = {
  navigation: NativeStackNavigationProp<any>;
};

const DEPARTMENTS = [
  'Department of Diabetology & Metabolic Disorders',
  'Department of Podiatric Surgery & Diabetic Foot Clinic',
  'Department of Vascular & Endovascular Surgery',
  'Department of Community Medicine & Rural Outreach',
  'Department of General Surgery & Wound Healing Center',
  'Department of Endocrinology & Clinical Nutrition',
  'Other',
];

const WORKER_TYPES: WorkerType[] = ['ASHA', 'ICDS', 'CHO'];
const LANGUAGE_OPTIONS = ['English', 'Bengali (বাংলা)', 'Hindi'];

function resolveDepartmentSelection(rawDept?: string) {
  const clean = String(rawDept || '').trim();
  const baseChoices = DEPARTMENTS.filter(d => d !== 'Other');
  if (!clean) {
    return {option: baseChoices[0], custom: ''};
  }
  const exact = baseChoices.find(
    d => d.toLowerCase() === clean.toLowerCase(),
  );
  if (exact) {
    return {option: exact, custom: ''};
  }
  return {option: 'Other', custom: clean};
}

const ROLE_COPY: Record<
  AppRole,
  {kicker: string; title: string; section: string; saveLabel: string}
> = {
  doctor: {
    kicker: 'CLINICIAN PROFILE & PRACTICE',
    title: 'Doctor Profile & Affiliation',
    section: 'CLINICIAN CREDENTIALS & HOSPITAL',
    saveLabel: 'Save Doctor Profile & Affiliation',
  },
  field_worker: {
    kicker: 'FIELD COLLECTOR PROFILE & EARNINGS',
    title: 'My Collector Profile',
    section: 'COLLECTOR CREDENTIALS & MODERATOR',
    saveLabel: 'Save Field Collector Profile',
  },
  moderator: {
    kicker: 'QA MODERATOR PROFILE & QUEUE',
    title: 'QA Moderator Profile',
    section: 'MODERATOR COVERAGE & QA PREFERENCES',
    saveLabel: 'Save Moderator Profile & QA Settings',
  },
  admin: {
    kicker: 'ADMIN PROFILE & GOVERNANCE',
    title: 'Administrator Profile',
    section: 'GOVERNANCE & VERIFICATION CONTROLS',
    saveLabel: 'Save Administrator Profile',
  },
  patient: {
    kicker: 'PATIENT CARE PROFILE',
    title: 'My Care Profile & Preferences',
    section: 'MY CARE & TELECONSULT PREFERENCES',
    saveLabel: 'Save Care Profile & Preferences',
  },
};

function resolveHubSelection(rawHub?: string) {
  const clean = String(rawHub || '').trim();
  const baseChoices = HUB_OPTIONS.filter(h => h !== 'Other');
  if (!clean) {
    return {option: baseChoices[0], custom: ''};
  }
  const exact = baseChoices.find(h => h.toLowerCase() === clean.toLowerCase());
  if (exact) {
    return {option: exact, custom: ''};
  }
  return {option: 'Other', custom: clean};
}

export default function ProfileSettingsScreen({navigation}: Props) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Common Fields (Paschim Medinipur default for ALL roles)
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [district, setDistrict] = useState('Paschim Medinipur');
  const [hubOption, setHubOption] = useState(HUB_OPTIONS[0]);
  const [customHubName, setCustomHubName] = useState('');
  const [hubPickerOpen, setHubPickerOpen] = useState(false);

  // Doctor Fields
  const [selectedDept, setSelectedDept] = useState(DEPARTMENTS[0]);
  const [customDeptName, setCustomDeptName] = useState('');
  const [deptPickerOpen, setDeptPickerOpen] = useState(false);
  const [medicalRegNo, setMedicalRegNo] = useState('');
  const [specialization, setSpecialization] = useState(
    'Diabetology & Vascular Wound Care',
  );
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [smsAlerts, setSmsAlerts] = useState(true);
  const [autoEscalate, setAutoEscalate] = useState(true);

  // Field Worker Fields
  const [workerType, setWorkerType] = useState<WorkerType>('ASHA');
  const [blockArea, setBlockArea] = useState('');
  const [moderators, setModerators] = useState<ModeratorOption[]>([]);
  const [assignedModeratorId, setAssignedModeratorId] = useState('');
  const [modPickerOpen, setModPickerOpen] = useState(false);
  const [coinChecklist, setCoinChecklist] = useState(true);
  const [editUnlockAlerts, setEditUnlockAlerts] = useState(true);
  const [bilingualPrompts, setBilingualPrompts] = useState(true);

  // Moderator Fields
  const [coverageZone, setCoverageZone] = useState(
    'Paschim Medinipur — Kharagpur & Midnapore Blocks',
  );
  const [deskNote, setDeskNote] = useState('');
  const [highlightLowQuality, setHighlightLowQuality] = useState(true);
  const [editRequestAlerts, setEditRequestAlerts] = useState(true);
  const [prioritizeDistrict, setPrioritizeDistrict] = useState(true);

  // Admin Fields
  const [adminDesignation, setAdminDesignation] = useState(
    'Hospital & Platform System Administrator',
  );
  const [enforceVerifyGate, setEnforceVerifyGate] = useState(true);
  const [pendingBadgeAlert, setPendingBadgeAlert] = useState(true);
  const [auditExportTimestamps, setAuditExportTimestamps] = useState(true);

  // Patient Fields
  const [emergencyContact, setEmergencyContact] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState(
    LANGUAGE_OPTIONS[0],
  );
  const [dressingReminder, setDressingReminder] = useState(true);
  const [teleconsultSms, setTeleconsultSms] = useState(true);

  // Earnings
  const [totalEarned, setTotalEarned] = useState(0);
  const [pendingCredit, setPendingCredit] = useState(0);
  const [payments, setPayments] = useState<PaymentItem[]>([]);

  const applyUser = useCallback((u: UserProfile) => {
    setUser(u);
    const p = u.profilePrefs || {};
    const hub = resolveHubSelection(u.hubName);
    setFullName(u.fullName || '');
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
    if (u.specialization) setSpecialization(u.specialization);
    if (p.email_alerts !== undefined) setEmailAlerts(Boolean(p.email_alerts));
    if (p.sms_alerts !== undefined) setSmsAlerts(Boolean(p.sms_alerts));
    if (p.auto_escalate !== undefined) setAutoEscalate(Boolean(p.auto_escalate));

    if (u.workerType) setWorkerType(u.workerType);
    if (p.block_area !== undefined) setBlockArea(p.block_area || '');
    if (u.assignedModeratorId !== undefined) {
      setAssignedModeratorId(u.assignedModeratorId || '');
    }
    if (p.coin_checklist !== undefined) {
      setCoinChecklist(Boolean(p.coin_checklist));
    }
    if (p.edit_unlock_alerts !== undefined) {
      setEditUnlockAlerts(Boolean(p.edit_unlock_alerts));
    }
    if (p.bilingual_prompts !== undefined) {
      setBilingualPrompts(Boolean(p.bilingual_prompts));
    }

    if (p.coverage_zone) setCoverageZone(p.coverage_zone);
    if (p.desk_note !== undefined) setDeskNote(p.desk_note || '');
    if (p.highlight_low_quality !== undefined) {
      setHighlightLowQuality(Boolean(p.highlight_low_quality));
    }
    if (p.edit_request_alerts !== undefined) {
      setEditRequestAlerts(Boolean(p.edit_request_alerts));
    }
    if (p.prioritize_district !== undefined) {
      setPrioritizeDistrict(Boolean(p.prioritize_district));
    }

    if (p.designation) setAdminDesignation(p.designation);
    if (p.enforce_verify_gate !== undefined) {
      setEnforceVerifyGate(Boolean(p.enforce_verify_gate));
    }
    if (p.pending_badge_alert !== undefined) {
      setPendingBadgeAlert(Boolean(p.pending_badge_alert));
    }
    if (p.audit_export_timestamps !== undefined) {
      setAuditExportTimestamps(Boolean(p.audit_export_timestamps));
    }

    if (p.emergency_contact !== undefined) {
      setEmergencyContact(p.emergency_contact || '');
    }
    if (p.preferred_language) setPreferredLanguage(p.preferred_language);
    if (p.dressing_reminder !== undefined) {
      setDressingReminder(Boolean(p.dressing_reminder));
    }
    if (p.teleconsult_sms !== undefined) {
      setTeleconsultSms(Boolean(p.teleconsult_sms));
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const session = await getAuthSession();
      if (session?.user) {
        applyUser(session.user);
      }
      const fresh = await fetchCurrentProfile().catch(() => null);
      if (fresh) {
        applyUser(fresh);
      }
      const activeRole = (fresh?.role || session?.user?.role || 'doctor') as AppRole;
      if (activeRole !== 'patient') {
        const payRes = await getMyPayments().catch(() => ({
          payments: [],
          total_earned: 0,
          total_pending: 0,
        }));
        setPayments(payRes.payments || []);
        setTotalEarned(Number(payRes.total_earned || 0));
        setPendingCredit(Number(payRes.total_pending || 0));
      }
      if (activeRole === 'field_worker') {
        const mods = await fetchPublicModerators().catch(() => []);
        setModerators(mods);
      }
    } finally {
      setLoading(false);
    }
  }, [applyUser]);

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [loadAll]),
  );

  const role: AppRole = user?.role || 'doctor';
  const copy = ROLE_COPY[role] || ROLE_COPY.doctor;

  const handleSave = async () => {
    setSaving(true);
    const resolvedHub =
      (hubOption === 'Other' ? customHubName.trim() : hubOption) ||
      'Midnapore Apex Hub (MMCH)';
    const resolvedDistrict = district.trim() || 'Paschim Medinipur';

    const resolvedDept =
      (selectedDept === 'Other' ? customDeptName.trim() : selectedDept) ||
      DEPARTMENTS[0];

    let rolePrefs: Record<string, any> = {};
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
      const updated = await updateMyProfileV4({
        full_name: fullName.trim() || user?.fullName,
        phone: phone.trim(),
        district: resolvedDistrict,
        hub_name: resolvedHub,
        specialization: role === 'doctor' ? specialization.trim() : undefined,
        worker_type: role === 'field_worker' ? workerType : undefined,
        assigned_moderator_id:
          role === 'field_worker' ? assignedModeratorId : undefined,
        profile_prefs: rolePrefs,
      });
      if (updated) {
        applyUser(updated);
      }
      Alert.alert(
        'Saved & Synced ✓',
        'Profile and role preferences saved to Neon Postgres and synced across Website & APK.',
      );
    } catch (err: any) {
      Alert.alert('Save Failed', err?.message || 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={V4_COLORS.bg} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.topRow}>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={styles.backText}>← Back</Text>
          </TouchableOpacity>
          <Text style={styles.kicker}>{copy.kicker}</Text>
        </View>

        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.sub}>
          Synced live across Website &amp; Android APK · Default District:
          Paschim Medinipur
        </Text>

        {loading ? (
          <ActivityIndicator color="#60A5FA" style={{marginTop: 28}} />
        ) : (
          <>
            {/* Identity Summary */}
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>
                  {fullName || user?.fullName || 'User'}
                </Text>
                <View style={styles.rolePill}>
                  <Text style={styles.rolePillText}>
                    {role === 'field_worker'
                      ? `${workerType} WORKER`
                      : role.toUpperCase()}
                  </Text>
                </View>
              </View>
              <Text style={styles.metaText}>
                ID: {user?.workerId || user?.username || user?.userId || '—'}
              </Text>
              <Text style={styles.metaText}>
                {user?.email || 'No email'}
                {phone ? ` · ${phone}` : ''}
              </Text>
              <Text style={[styles.metaText, {color: '#93C5FD', marginTop: 4}]}>
                📍 District: {district || 'Paschim Medinipur'} ·{' '}
                {(hubOption === 'Other' ? customHubName : hubOption) ||
                  'Midnapore Apex Hub (MMCH)'}
              </Text>
              {role === 'field_worker' && (
                <Text style={[styles.metaText, {color: '#FDE68A', marginTop: 2}]}>
                  Reporting Moderator:{' '}
                  {moderators.find(m => m.user_id === assignedModeratorId)
                    ?.full_name ||
                    user?.assignedModeratorName ||
                    user?.assignedModeratorId ||
                    'Not Assigned'}
                </Text>
              )}
            </View>

            {/* Earnings Card (Non-Patient Only) */}
            {role !== 'patient' && (
              <View style={styles.earningsCard}>
                <View>
                  <Text style={styles.earningsLabel}>Credited by Admin</Text>
                  <Text style={styles.earningsAmount}>
                    ₹{totalEarned.toFixed(0)}
                  </Text>
                  <Text style={styles.earningsPending}>
                    Pending Credit: ₹{pendingCredit.toFixed(0)}
                  </Text>
                </View>
                <Text style={styles.earningsMeta}>
                  {payments.length} ledger entries
                </Text>
              </View>
            )}

            {/* Main Role-Specific Form */}
            <View style={styles.card}>
              <Text style={styles.sectionHeader}>{copy.section}</Text>

              <Text style={styles.label}>Full Name</Text>
              <TextInput
                value={fullName}
                onChangeText={setFullName}
                placeholder="Full Name"
                placeholderTextColor="#64748B"
                style={styles.input}
              />

              <Text style={styles.label}>Phone Number</Text>
              <TextInput
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                placeholder="+91 98310 XXXXX"
                placeholderTextColor="#64748B"
                style={styles.input}
              />

              <Text style={styles.label}>
                District (Default: Paschim Medinipur)
              </Text>
              <TextInput
                value={district}
                onChangeText={setDistrict}
                placeholder="Paschim Medinipur"
                placeholderTextColor="#64748B"
                style={styles.input}
              />

              <View style={styles.labelWithAction}>
                <Text style={[styles.label, {marginTop: 0, marginBottom: 0}]}>
                  {role === 'doctor'
                    ? 'Hospital Branch / Telemedicine Node'
                    : role === 'admin'
                    ? 'Primary Oversight Hub'
                    : 'Attached Hospital / Health Hub'}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    if (hubOption !== 'Other') {
                      setCustomHubName(hubOption);
                      setHubOption('Other');
                    }
                  }}>
                  <Text style={styles.inlineEditLink}>✎ Edit Hospital</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.dropdownBtn}
                onPress={() => setHubPickerOpen(true)}>
                <Text style={styles.dropdownText} numberOfLines={1}>
                  {hubOption === 'Other' && customHubName.trim()
                    ? `Custom: ${customHubName.trim()}`
                    : hubOption}
                </Text>
                <Text style={styles.dropdownArrow}>▼</Text>
              </TouchableOpacity>
              {hubOption === 'Other' && (
                <TextInput
                  value={customHubName}
                  onChangeText={setCustomHubName}
                  placeholder="Type your exact Hospital / Clinic name..."
                  placeholderTextColor="#64748B"
                  style={[styles.input, {marginTop: 8}]}
                />
              )}

              {/* DOCTOR SPECIFIC */}
              {role === 'doctor' && (
                <>
                  <View style={styles.labelWithAction}>
                    <Text style={[styles.label, {marginTop: 0, marginBottom: 0}]}>
                      Clinical Department
                    </Text>
                    <TouchableOpacity
                      onPress={() => {
                        if (selectedDept !== 'Other') {
                          setCustomDeptName(selectedDept);
                          setSelectedDept('Other');
                        }
                      }}>
                      <Text style={styles.inlineEditLink}>
                        ✎ Edit Department
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity
                    style={styles.dropdownBtn}
                    onPress={() => setDeptPickerOpen(true)}>
                    <Text style={styles.dropdownText} numberOfLines={1}>
                      {selectedDept === 'Other' && customDeptName.trim()
                        ? `Custom: ${customDeptName.trim()}`
                        : selectedDept === 'Other'
                        ? 'Other (Type Custom Department Below)'
                        : selectedDept}
                    </Text>
                    <Text style={styles.dropdownArrow}>▼</Text>
                  </TouchableOpacity>
                  {selectedDept === 'Other' && (
                    <TextInput
                      value={customDeptName}
                      onChangeText={setCustomDeptName}
                      placeholder="Type your exact Clinical Department name..."
                      placeholderTextColor="#64748B"
                      style={[styles.input, {marginTop: 8}]}
                    />
                  )}

                  <Text style={styles.label}>
                    Medical Council / NMC Registration #
                  </Text>
                  <TextInput
                    value={medicalRegNo}
                    onChangeText={setMedicalRegNo}
                    placeholder="e.g. WBMC/NMC #78421-A"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />

                  <Text style={styles.label}>Clinical Specialisation</Text>
                  <TextInput
                    value={specialization}
                    onChangeText={setSpecialization}
                    placeholder="Diabetology & Vascular Wound Care"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />

                  <Text style={[styles.sectionHeader, {marginTop: 16}]}>
                    CLINICAL ESCALATION &amp; DISPATCH
                  </Text>
                  <SwitchRow
                    label="RED ulcer progression email alerts (>10% area)"
                    value={emailAlerts}
                    onValueChange={setEmailAlerts}
                  />
                  <SwitchRow
                    label="Instant SMS broadcast to on-call podiatrist"
                    value={smsAlerts}
                    onValueChange={setSmsAlerts}
                  />
                  <SwitchRow
                    label="Auto-route Wagner Grade 3+ to Vascular Surgery"
                    value={autoEscalate}
                    onValueChange={setAutoEscalate}
                  />
                </>
              )}

              {/* FIELD WORKER SPECIFIC */}
              {role === 'field_worker' && (
                <>
                  <Text style={styles.label}>Field Worker Cadre</Text>
                  <View style={styles.chipRow}>
                    {WORKER_TYPES.map(wt => {
                      const active = workerType === wt;
                      return (
                        <TouchableOpacity
                          key={wt}
                          style={[styles.chip, active && styles.chipActive]}
                          onPress={() => setWorkerType(wt)}>
                          <Text
                            style={[
                              styles.chipText,
                              active && styles.chipTextActive,
                            ]}>
                            {wt}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={styles.label}>
                    Block / Gram Panchayat / Sub-Centre
                  </Text>
                  <TextInput
                    value={blockArea}
                    onChangeText={setBlockArea}
                    placeholder="e.g. Kharagpur I / Sabong Sub-Centre"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />

                  <Text style={styles.label}>Assigned Reporting Moderator</Text>
                  <TouchableOpacity
                    style={styles.dropdownBtn}
                    onPress={() => setModPickerOpen(true)}>
                    <Text style={styles.dropdownText} numberOfLines={1}>
                      {(() => {
                        const m = moderators.find(
                          x => x.user_id === assignedModeratorId,
                        );
                        if (m) {
                          return `${m.full_name} (${m.worker_id || m.user_id})`;
                        }
                        return (
                          user?.assignedModeratorName ||
                          'Select Reporting Moderator ▼'
                        );
                      })()}
                    </Text>
                    <Text style={styles.dropdownArrow}>▼</Text>
                  </TouchableOpacity>

                  <Text style={[styles.sectionHeader, {marginTop: 16}]}>
                    FIELD COLLECTION PREFERENCES
                  </Text>
                  <SwitchRow
                    label="Show 3-shot / 6-shot ₹5 coin checklist before capture"
                    value={coinChecklist}
                    onValueChange={setCoinChecklist}
                  />
                  <SwitchRow
                    label="Notify when Moderator unlocks edit request"
                    value={editUnlockAlerts}
                    onValueChange={setEditUnlockAlerts}
                  />
                  <SwitchRow
                    label="Bilingual Bengali (বাংলা) + English prompts"
                    value={bilingualPrompts}
                    onValueChange={setBilingualPrompts}
                  />
                </>
              )}

              {/* MODERATOR SPECIFIC */}
              {role === 'moderator' && (
                <>
                  <Text style={styles.label}>
                    QA Coverage Zone / Blocks Supervised
                  </Text>
                  <TextInput
                    value={coverageZone}
                    onChangeText={setCoverageZone}
                    placeholder="Paschim Medinipur — Kharagpur & Midnapore Blocks"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />

                  <Text style={styles.label}>QA Review Desk / Shift Note</Text>
                  <TextInput
                    value={deskNote}
                    onChangeText={setDeskNote}
                    placeholder="e.g. Morning QA Shift"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />

                  <Text style={[styles.sectionHeader, {marginTop: 16}]}>
                    QA MODERATION PREFERENCES
                  </Text>
                  <SwitchRow
                    label="Highlight blurry or missing-coin photos first"
                    value={highlightLowQuality}
                    onValueChange={setHighlightLowQuality}
                  />
                  <SwitchRow
                    label="Instant alerts for ASHA/ICDS/CHO edit requests"
                    value={editRequestAlerts}
                    onValueChange={setEditRequestAlerts}
                  />
                  <SwitchRow
                    label={`Prioritize ${district || 'Paschim Medinipur'} cases`}
                    value={prioritizeDistrict}
                    onValueChange={setPrioritizeDistrict}
                  />
                </>
              )}

              {/* ADMIN SPECIFIC */}
              {role === 'admin' && (
                <>
                  <Text style={styles.label}>Administrative Designation</Text>
                  <TextInput
                    value={adminDesignation}
                    onChangeText={setAdminDesignation}
                    placeholder="Hospital & Platform System Administrator"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />

                  <Text style={[styles.sectionHeader, {marginTop: 16}]}>
                    VERIFICATION &amp; AUDIT CONTROLS
                  </Text>
                  <SwitchRow
                    label="Require Admin verification gate for all sign-ups"
                    value={enforceVerifyGate}
                    onValueChange={setEnforceVerifyGate}
                  />
                  <SwitchRow
                    label="Live 10s pending-approval notifications (Web + APK)"
                    value={pendingBadgeAlert}
                    onValueChange={setPendingBadgeAlert}
                  />
                  <SwitchRow
                    label="Include audit & payout timestamps in CSV/JSON exports"
                    value={auditExportTimestamps}
                    onValueChange={setAuditExportTimestamps}
                  />
                </>
              )}

              {/* PATIENT SPECIFIC */}
              {role === 'patient' && (
                <>
                  <Text style={styles.label}>
                    Emergency Contact (Name &amp; Phone)
                  </Text>
                  <TextInput
                    value={emergencyContact}
                    onChangeText={setEmergencyContact}
                    placeholder="e.g. Sunita Sen · +91 98310 XXXXX"
                    placeholderTextColor="#64748B"
                    style={styles.input}
                  />

                  <Text style={styles.label}>Preferred Language</Text>
                  <View style={styles.chipRow}>
                    {LANGUAGE_OPTIONS.map(lang => {
                      const active = preferredLanguage === lang;
                      return (
                        <TouchableOpacity
                          key={lang}
                          style={[styles.chip, active && styles.chipActive]}
                          onPress={() => setPreferredLanguage(lang)}>
                          <Text
                            style={[
                              styles.chipText,
                              active && styles.chipTextActive,
                            ]}>
                            {lang}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={[styles.sectionHeader, {marginTop: 16}]}>
                    CARE &amp; REMINDER PREFERENCES
                  </Text>
                  <SwitchRow
                    label="Wound dressing & blood-sugar check reminders"
                    value={dressingReminder}
                    onValueChange={setDressingReminder}
                  />
                  <SwitchRow
                    label="Doctor teleconsult & prescription SMS alerts"
                    value={teleconsultSms}
                    onValueChange={setTeleconsultSms}
                  />
                </>
              )}

              <TouchableOpacity
                style={[styles.saveBtn, saving && {opacity: 0.6}]}
                disabled={saving}
                onPress={handleSave}>
                <Text style={styles.saveBtnText}>
                  {saving ? 'Syncing to Neon Postgres…' : copy.saveLabel}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>

      {/* Hub Picker Modal */}
      <Modal
        visible={hubPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setHubPickerOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Select Hospital / Health Hub</Text>
            <ScrollView style={{maxHeight: 300}}>
              {HUB_OPTIONS.map(hub => (
                <TouchableOpacity
                  key={hub}
                  style={[
                    styles.modalOption,
                    hub === hubOption && styles.modalOptionActive,
                  ]}
                  onPress={() => {
                    setHubOption(hub);
                    setHubPickerOpen(false);
                  }}>
                  <Text style={styles.modalOptionText}>
                    {hub === hubOption ? '✓ ' : ''}
                    {hub}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setHubPickerOpen(false)}>
              <Text style={styles.modalCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Department Picker Modal */}
      <Modal
        visible={deptPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setDeptPickerOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Select Clinical Department</Text>
            <ScrollView style={{maxHeight: 300}}>
              {DEPARTMENTS.map(dept => (
                <TouchableOpacity
                  key={dept}
                  style={[
                    styles.modalOption,
                    dept === selectedDept && styles.modalOptionActive,
                  ]}
                  onPress={() => {
                    setSelectedDept(dept);
                    setDeptPickerOpen(false);
                  }}>
                  <Text style={styles.modalOptionText}>
                    {dept === selectedDept ? '✓ ' : ''}
                    {dept}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setDeptPickerOpen(false)}>
              <Text style={styles.modalCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Moderator Picker Modal */}
      <Modal
        visible={modPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setModPickerOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Select Reporting Moderator</Text>
            <ScrollView style={{maxHeight: 300}}>
              {moderators.map(m => (
                <TouchableOpacity
                  key={m.user_id}
                  style={[
                    styles.modalOption,
                    m.user_id === assignedModeratorId &&
                      styles.modalOptionActive,
                  ]}
                  onPress={() => {
                    setAssignedModeratorId(m.user_id);
                    setModPickerOpen(false);
                  }}>
                  <Text style={styles.modalOptionText}>
                    {m.user_id === assignedModeratorId ? '✓ ' : ''}
                    {m.full_name} ({m.worker_id || m.user_id})
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setModPickerOpen(false)}>
              <Text style={styles.modalCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function SwitchRow({
  label,
  value,
  onValueChange,
}: {
  label: string;
  value: boolean;
  onValueChange: (val: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.switchLabel}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{false: '#334155', true: '#2563EB'}}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {flex: 1, backgroundColor: V4_COLORS.bg},
  scroll: {padding: 18, paddingBottom: 42},
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  backText: {color: '#60A5FA', fontWeight: '800', fontSize: 13},
  kicker: {
    fontSize: 10,
    fontWeight: '800',
    color: '#93C5FD',
    letterSpacing: 0.8,
  },
  title: {fontSize: 22, fontWeight: '900', color: V4_COLORS.text},
  sub: {fontSize: 11, color: V4_COLORS.mutedText, marginTop: 2, marginBottom: 14},
  card: {
    backgroundColor: V4_COLORS.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    padding: 16,
    marginBottom: 14,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {fontSize: 16, fontWeight: '900', color: '#FFFFFF', flex: 1},
  rolePill: {
    backgroundColor: 'rgba(37, 99, 235, 0.25)',
    borderColor: 'rgba(96, 165, 250, 0.45)',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  rolePillText: {fontSize: 10, fontWeight: '800', color: '#93C5FD'},
  metaText: {fontSize: 12, color: V4_COLORS.mutedText, marginTop: 3},
  earningsCard: {
    backgroundColor: 'rgba(34, 197, 94, 0.14)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.4)',
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  earningsLabel: {color: '#86EFAC', fontSize: 12, fontWeight: '800'},
  earningsAmount: {color: '#FFFFFF', fontSize: 26, fontWeight: '900', marginTop: 2},
  earningsPending: {color: '#FDE68A', fontSize: 11, marginTop: 2},
  earningsMeta: {color: V4_COLORS.mutedText, fontSize: 12, fontWeight: '700'},
  sectionHeader: {
    fontSize: 11,
    fontWeight: '900',
    color: '#60A5FA',
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    color: '#CBD5E1',
    textTransform: 'uppercase',
    marginTop: 10,
    marginBottom: 5,
  },
  labelWithAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    marginBottom: 5,
  },
  inlineEditLink: {color: '#60A5FA', fontSize: 11, fontWeight: '800'},
  input: {
    backgroundColor: V4_COLORS.inputBg,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 13,
  },
  dropdownBtn: {
    backgroundColor: V4_COLORS.inputBg,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dropdownText: {color: '#FFFFFF', fontSize: 13, flex: 1},
  dropdownArrow: {color: '#94A3B8', fontSize: 11},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2},
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V4_COLORS.cardBorder,
    backgroundColor: V4_COLORS.chipBg,
  },
  chipActive: {backgroundColor: '#2563EB', borderColor: '#60A5FA'},
  chipText: {fontSize: 12, fontWeight: '700', color: '#CBD5E1'},
  chipTextActive: {color: '#FFFFFF'},
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(148, 163, 184, 0.14)',
  },
  switchLabel: {flex: 1, fontSize: 12, color: '#E2E8F0', lineHeight: 17},
  saveBtn: {
    marginTop: 16,
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  saveBtnText: {color: '#FFFFFF', fontSize: 13, fontWeight: '900'},
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.8)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#0F172A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.3)',
    padding: 16,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
    marginBottom: 10,
  },
  modalOption: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
    marginBottom: 8,
  },
  modalOptionActive: {
    backgroundColor: 'rgba(37, 99, 235, 0.25)',
    borderColor: '#60A5FA',
  },
  modalOptionText: {color: '#F8FAFC', fontSize: 13, fontWeight: '700'},
  modalCloseBtn: {
    marginTop: 6,
    backgroundColor: '#334155',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  modalCloseText: {color: '#FFFFFF', fontWeight: '800', fontSize: 13},
});
