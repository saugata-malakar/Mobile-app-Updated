import RNFS from 'react-native-fs';
import type {
  AdminStats,
  AdminUserItem,
  AppRole,
  CapturedPhoto,
  ClinicalNoteDraft,
  MedicalReportFile,
  ModeratorFieldWorkerItem,
  ModeratorOption,
  PatientDetailsDraft,
  PaymentItem,
  ScreeningSegment,
  SubmissionPhotoItem,
  SubmissionRecord,
} from '../types/app';
import {normalizeSegmentKey} from '../theme/v4Theme';

const SANDBOX_FILE = `${RNFS.DocumentDirectoryPath}/diabetescare_mobile_sandbox_v1.json`;

interface StoredUserRecord extends AdminUserItem {
  password: string;
  hub_name?: string;
}

interface SandboxState {
  users: StoredUserRecord[];
  submissions: SubmissionRecord[];
  payments: PaymentItem[];
  rates: Record<string, number>;
}

interface StoredUserWithPrefs extends StoredUserRecord {
  profile_prefs?: Record<string, any>;
}

const DEFAULT_RATES: Record<string, number> = {
  doctor_direct: 80,
  doctor_helper: 20,
  field_worker: 50,
  moderator: 20,
  doctor_validation: 30,
};

const SEEDED_USERS: StoredUserRecord[] = [
  {
    user_id: 'DOC_IITKGP_01',
    email: 'doctor@demo.in',
    phone: '9831000001',
    username: 'doctor',
    worker_id: 'DOC_IITKGP_01',
    password: 'doctor123',
    full_name: 'Dr. Clinical Specialist',
    role: 'doctor',
    specialization: 'Diabetology & Podiatric Surgery',
    district: 'Paschim Medinipur',
    hub_name: 'Midnapore Apex Hub (MMCH)',
    status: 'active',
    is_active: true,
    created_at: '2026-10-01T09:00:00.000Z',
  },
  {
    user_id: 'ASHA_WB_0042',
    email: 'asha@demo.in',
    phone: '9831000002',
    username: 'asha001',
    worker_id: 'ASHA_WB_0042',
    password: 'asha123',
    full_name: 'Manasi Roy (ASHA)',
    role: 'field_worker',
    worker_type: 'ASHA',
    district: 'Paschim Medinipur',
    hub_name: 'Midnapore Apex Hub (MMCH)',
    assigned_moderator_id: 'MOD_MMCH_01',
    assigned_moderator_name: 'Priya Banerjee',
    status: 'active',
    is_active: true,
    created_at: '2026-10-01T09:05:00.000Z',
  },
  {
    user_id: 'ICDS_WB_0010',
    email: 'icds@demo.in',
    phone: '9831000003',
    username: 'icds001',
    worker_id: 'ICDS_WB_0010',
    password: 'icds123',
    full_name: 'ICDS Worker Demo',
    role: 'field_worker',
    worker_type: 'ICDS',
    district: 'Jhargram',
    hub_name: 'Midnapore Apex Hub (MMCH)',
    assigned_moderator_id: 'MOD_MMCH_01',
    assigned_moderator_name: 'Priya Banerjee',
    status: 'active',
    is_active: true,
    created_at: '2026-10-01T09:10:00.000Z',
  },
  {
    user_id: 'CHO_WB_0015',
    email: 'cho@demo.in',
    phone: '9831000006',
    username: 'cho001',
    worker_id: 'CHO_WB_0015',
    password: 'cho123',
    full_name: 'CHO Officer Demo',
    role: 'field_worker',
    worker_type: 'CHO',
    district: 'Purba Medinipur',
    hub_name: 'Midnapore Apex Hub (MMCH)',
    assigned_moderator_id: 'MOD_MMCH_01',
    assigned_moderator_name: 'Priya Banerjee',
    status: 'active',
    is_active: true,
    created_at: '2026-10-01T09:12:00.000Z',
  },
  {
    user_id: 'MOD_MMCH_01',
    email: 'moderator@demo.in',
    phone: '9831000004',
    username: 'mod001',
    worker_id: 'MOD_MMCH_01',
    password: 'mod123',
    full_name: 'Priya Banerjee',
    role: 'moderator',
    district: 'Paschim Medinipur',
    hub_name: 'Midnapore Apex Hub (MMCH)',
    status: 'active',
    is_active: true,
    created_at: '2026-10-01T09:15:00.000Z',
  },
  {
    user_id: 'ADMIN_MMCH_01',
    email: 'admin@hospital.in',
    phone: '9831000005',
    username: 'admin',
    worker_id: 'ADMIN_MMCH_01',
    password: 'admin123',
    full_name: 'Hospital System Admin',
    role: 'admin',
    district: 'Paschim Medinipur',
    hub_name: 'Midnapore Apex Hub (MMCH)',
    status: 'active',
    is_active: true,
    created_at: '2026-10-01T09:20:00.000Z',
  },
  {
    user_id: 'PAT_KGP_01',
    email: 'patient@demo.in',
    phone: '9831000007',
    username: 'patient',
    worker_id: 'PAT_KGP_01',
    password: 'patient123',
    full_name: 'Ramesh Chandra Sen',
    role: 'patient',
    district: 'Paschim Medinipur',
    hub_name: 'Midnapore Apex Hub (MMCH)',
    status: 'active',
    is_active: true,
    created_at: '2026-10-01T09:25:00.000Z',
  },
];

let cachedState: SandboxState | null = null;

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}

async function loadState(): Promise<SandboxState> {
  if (cachedState) {
    return cachedState;
  }
  try {
    const exists = await RNFS.exists(SANDBOX_FILE);
    if (exists) {
      const raw = await RNFS.readFile(SANDBOX_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SandboxState>;
      if (Array.isArray(parsed.users) && parsed.users.length > 0) {
        cachedState = {
          users: parsed.users,
          submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
          payments: Array.isArray(parsed.payments) ? parsed.payments : [],
          rates: {...DEFAULT_RATES, ...(parsed.rates || {})},
        };
        return cachedState;
      }
    }
  } catch {
    // fallback to seed
  }
  cachedState = {
    users: SEEDED_USERS.map(u => ({...u})),
    submissions: [],
    payments: [],
    rates: {...DEFAULT_RATES},
  };
  await saveState(cachedState);
  return cachedState;
}

async function saveState(state: SandboxState): Promise<void> {
  cachedState = state;
  try {
    await RNFS.writeFile(SANDBOX_FILE, JSON.stringify(state), 'utf8');
  } catch {
    // keep in memory
  }
}

function sanitizeUser(u: StoredUserRecord): any {
  const copy: any = {...u};
  delete copy.password;
  copy.name = u.full_name;
  return copy;
}

function addPayment(
  state: SandboxState,
  submissionId: string,
  userId: string,
  userName: string,
  role: string,
  amount: number,
  description: string,
  initialStatus: string = 'pending_credit',
): void {
  const exists = state.payments.some(
    p =>
      p.submission_id === submissionId &&
      p.user_id === userId &&
      p.role === role,
  );
  if (exists) {
    return;
  }
  state.payments.unshift({
    payment_id: uid('PAY'),
    submission_id: submissionId,
    user_id: userId,
    user_name: userName,
    role,
    amount: Number(amount),
    description,
    status: initialStatus,
    created_at: new Date().toISOString(),
    paid_at: null,
  });
}

// ── Auth & Moderators ────────────────────────────────────────────────────────

export async function sandboxListModerators(): Promise<ModeratorOption[]> {
  const state = await loadState();
  const mods = state.users
    .filter(
      u =>
        u.role === 'moderator' &&
        !['rejected', 'suspended'].includes(String(u.status || '')),
    )
    .map(u => ({
      user_id: u.user_id,
      full_name: u.full_name || 'Moderator',
      username: u.username,
      worker_id: u.worker_id,
      district: u.district,
      status: u.status,
    }));
  mods.sort(
    (a, b) =>
      (a.status === 'active' ? -1 : 1) - (b.status === 'active' ? -1 : 1),
  );
  return mods;
}

export async function sandboxRegister(payload: {
  full_name: string;
  email?: string;
  phone?: string;
  username?: string;
  worker_id?: string;
  password: string;
  role: AppRole;
  worker_type?: string;
  district?: string;
  hub_name?: string;
  specialization?: string;
  assigned_moderator_id?: string;
}): Promise<{pending_approval: boolean; status: string; message: string; user: any}> {
  const state = await loadState();
  const email = (payload.email || '').trim().toLowerCase();
  const phone = (payload.phone || '').trim();
  const username = (payload.username || '').trim().toLowerCase();
  const workerId = (payload.worker_id || '').trim().toUpperCase();

  const dup = state.users.find(
    u =>
      (email && (u.email || '').toLowerCase() === email) ||
      (phone && (u.phone || '') === phone) ||
      (username && (u.username || '').toLowerCase() === username) ||
      (workerId && (u.worker_id || '').toUpperCase() === workerId),
  );
  if (dup) {
    throw new Error(
      'An account with that email, phone number, username, or worker ID already exists.',
    );
  }

  const role = (payload.role || 'field_worker').toLowerCase();
  const prefix =
    role === 'doctor'
      ? 'DOC'
      : role === 'moderator'
      ? 'MOD'
      : role === 'admin'
      ? 'ADMIN'
      : role === 'patient'
      ? 'PAT'
      : (payload.worker_type || 'FW').toUpperCase();

  let assignedModId: string | undefined;
  let assignedModName: string | undefined;
  if (role === 'field_worker' && payload.assigned_moderator_id) {
    const mod = state.users.find(
      u =>
        u.role === 'moderator' &&
        (u.user_id === payload.assigned_moderator_id ||
          u.worker_id === payload.assigned_moderator_id ||
          u.username === payload.assigned_moderator_id),
    );
    if (mod) {
      assignedModId = mod.user_id;
      assignedModName = mod.full_name || 'Moderator';
    }
  }

  const newId = workerId || uid(prefix);
  const newUser: StoredUserRecord = {
    user_id: newId,
    email: payload.email?.trim() || '',
    phone: payload.phone?.trim() || '',
    username: payload.username?.trim() || '',
    worker_id: newId,
    password: payload.password,
    full_name: payload.full_name.trim(),
    role,
    worker_type: role === 'field_worker' ? payload.worker_type || 'ASHA' : '',
    district: payload.district?.trim() || 'Paschim Medinipur',
    hub_name: payload.hub_name?.trim() || 'Midnapore Apex Hub (MMCH)',
    specialization: payload.specialization?.trim() || '',
    assigned_moderator_id: assignedModId,
    assigned_moderator_name: assignedModName,
    status: 'pending',
    is_active: false,
    created_at: new Date().toISOString(),
  };

  state.users.unshift(newUser);
  await saveState(state);

  return {
    pending_approval: true,
    status: 'pending',
    message:
      'Account registered on device and awaiting Administrator verification. Sign in as Admin (admin / admin123) on this device to verify, or connect to your live server.',
    user: sanitizeUser(newUser),
  };
}

export async function sandboxLogin(
  identifier: string,
  password: string,
): Promise<{token: string; user: any}> {
  const state = await loadState();
  const idClean = identifier.trim().toLowerCase();
  const match = state.users.find(
    u =>
      (u.email || '').toLowerCase() === idClean ||
      (u.phone || '').toLowerCase() === idClean ||
      (u.username || '').toLowerCase() === idClean ||
      (u.worker_id || '').toLowerCase() === idClean,
  );
  if (!match || match.password !== password) {
    throw new Error('Invalid identifier or password.');
  }
  if (match.status === 'pending') {
    throw new Error(
      'Account is pending Admin verification. An Administrator must approve your account before signing in.',
    );
  }
  if (match.status === 'rejected') {
    throw new Error('Your account registration was rejected by Administrator.');
  }
  if (match.status === 'suspended') {
    throw new Error('Account is suspended by Administrator.');
  }
  return {
    token: `offline_jwt_${match.user_id}`,
    user: sanitizeUser(match),
  };
}

export async function sandboxGetUserByToken(token: string): Promise<any | null> {
  if (!token) {
    return null;
  }
  const state = await loadState();
  const uidPart = token.replace(/^offline_jwt_/, '');
  const u = state.users.find(x => x.user_id === uidPart);
  return u ? sanitizeUser(u) : null;
}

export async function sandboxUpdateMyProfile(
  token: string,
  payload: Record<string, any>,
): Promise<any | null> {
  const state = await loadState();
  const uidPart = (token || '').replace(/^offline_jwt_/, '');
  const idx = state.users.findIndex(x => x.user_id === uidPart);
  if (idx < 0) {
    return null;
  }
  const existing = state.users[idx] as StoredUserWithPrefs;
  const mergedPrefs = {
    ...(existing.profile_prefs || {}),
    ...(payload.profile_prefs && typeof payload.profile_prefs === 'object'
      ? payload.profile_prefs
      : {}),
  };
  let nextModName = existing.assigned_moderator_name;
  const nextModId =
    existing.role === 'field_worker' && payload.assigned_moderator_id !== undefined
      ? payload.assigned_moderator_id || undefined
      : existing.assigned_moderator_id;
  if (existing.role === 'field_worker' && nextModId) {
    const mod = state.users.find(u => u.user_id === nextModId);
    if (mod) {
      nextModName = mod.full_name || 'Moderator';
    }
  } else if (
    existing.role === 'field_worker' &&
    payload.assigned_moderator_id === ''
  ) {
    nextModName = undefined;
  }

  const updated: StoredUserWithPrefs = {
    ...existing,
    full_name: payload.full_name?.trim() || existing.full_name,
    phone:
      payload.phone !== undefined
        ? payload.phone?.trim() || ''
        : existing.phone,
    district:
      payload.district?.trim() || existing.district || 'Paschim Medinipur',
    hub_name:
      payload.hub_name?.trim() ||
      existing.hub_name ||
      'Midnapore Apex Hub (MMCH)',
    specialization:
      payload.specialization !== undefined
        ? payload.specialization?.trim() || ''
        : existing.specialization,
    worker_type:
      existing.role === 'field_worker' && payload.worker_type
        ? String(payload.worker_type).toUpperCase()
        : existing.worker_type,
    assigned_moderator_id: nextModId,
    assigned_moderator_name: nextModName,
    profile_prefs: mergedPrefs,
  };
  state.users[idx] = updated;
  await saveState(state);
  return sanitizeUser(updated);
}

// ── Submissions & Photos ─────────────────────────────────────────────────────

export async function sandboxCreateSubmission(
  details: PatientDetailsDraft,
  actor?: {
    userId?: string;
    fullName?: string;
    role?: string;
    workerType?: string;
    district?: string;
  },
): Promise<SubmissionRecord> {
  const state = await loadState();
  const owner = state.users.find(u => u.user_id === actor?.userId);
  const now = new Date().toISOString();
  const seg = normalizeSegmentKey(details.segment);
  const sub: SubmissionRecord = {
    submission_id: uid('SUB'),
    patient_id:
      details.isFollowup && details.patientId?.trim()
        ? details.patientId.trim()
        : uid('PAT_KGP'),
    submitted_by_user_id: actor?.userId || 'DOC_IITKGP_01',
    submitted_by_name: actor?.fullName || owner?.full_name || 'Clinical User',
    submitter_role: actor?.role || owner?.role || 'doctor',
    worker_type: actor?.workerType || owner?.worker_type || '',
    assigned_moderator_id: owner?.assigned_moderator_id || null,
    assigned_moderator_name: owner?.assigned_moderator_name || null,
    segment: seg,
    edit_request_status: null,
    edit_request_reason: null,
    status: 'draft',
    is_followup: details.isFollowup ? 1 : 0,
    patient_name: details.patientName.trim() || 'Unnamed Patient',
    patient_age: details.age,
    patient_weight_kg: details.weightKg,
    bp_systolic: details.bpSystolic,
    bp_diastolic: details.bpDiastolic,
    patient_bp_systolic: details.bpSystolic,
    patient_bp_diastolic: details.bpDiastolic,
    blood_sugar: details.bloodSugar,
    patient_blood_sugar: details.bloodSugar,
    comorbidities: details.comorbidities || [],
    patient_comorbidities: details.comorbidities || [],
    district: details.district || owner?.district || 'Paschim Medinipur',
    photos: [],
    reports: [],
    payments: [],
    created_at: now,
    updated_at: now,
  };
  state.submissions.unshift(sub);
  await saveState(state);
  return sub;
}

export async function sandboxUpdateSubmission(
  submissionId: string,
  updates: {
    segment?: string;
    patient_name?: string;
    patient_age?: number;
    patient_weight_kg?: number;
    bp_systolic?: number;
    bp_diastolic?: number;
    blood_sugar?: number;
    comorbidities?: string[];
    district?: string;
    diagnosis?: string;
    severity?: string;
    treatment_needed?: string;
    medication?: string;
  },
  actor?: {userId?: string; role?: string},
): Promise<SubmissionRecord> {
  const state = await loadState();
  const idx = state.submissions.findIndex(s => s.submission_id === submissionId);
  if (idx < 0) {
    throw new Error('Submission not found');
  }
  const sub = state.submissions[idx];
  const isDocOrAdmin = actor?.role === 'doctor' || actor?.role === 'admin';
  const canWorkerEdit =
    actor?.role === 'field_worker' &&
    (['draft', 'rejected'].includes(sub.status) ||
      sub.edit_request_status === 'approved');
  if (!isDocOrAdmin && !canWorkerEdit) {
    throw new Error(
      'Field workers must request and receive Moderator approval before editing.',
    );
  }
  const nextSeg: ScreeningSegment = updates.segment
    ? normalizeSegmentKey(updates.segment)
    : normalizeSegmentKey(sub.segment);

  const now = new Date().toISOString();
  const next: SubmissionRecord = {
    ...sub,
    ...updates,
    segment: nextSeg,
    patient_comorbidities: updates.comorbidities ?? sub.patient_comorbidities,
    last_edited_at: now,
    last_edited_by: actor?.userId || null,
    updated_at: now,
  };
  if (nextSeg !== 'anemia' && nextSeg !== 'jaundice') {
    next.photos = (next.photos || []).filter(p => p.photo_number <= 3);
  }
  state.submissions[idx] = next;
  await saveState(state);
  return next;
}

export async function sandboxRequestEdit(
  submissionId: string,
  reason: string,
): Promise<SubmissionRecord> {
  const state = await loadState();
  const idx = state.submissions.findIndex(s => s.submission_id === submissionId);
  if (idx < 0) {
    throw new Error('Submission not found');
  }
  const now = new Date().toISOString();
  state.submissions[idx] = {
    ...state.submissions[idx],
    edit_request_status: 'pending',
    edit_request_reason: reason.trim(),
    edit_requested_at: now,
    updated_at: now,
  };
  await saveState(state);
  return state.submissions[idx];
}

export async function sandboxUploadPhoto(
  submissionId: string,
  photo: CapturedPhoto,
): Promise<{
  photo_id?: string;
  file_url?: string;
  annotated_url?: string;
  quality_passed?: boolean;
  blur_score?: number;
  coin_detected?: boolean;
  message?: string;
}> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  const uri = photo.base64
    ? photo.base64.startsWith('data:')
      ? photo.base64
      : `data:image/jpeg;base64,${photo.base64}`
    : photo.uri;

  // Honest offline quality metric derived from file size/data length; coin detection requires live OpenCV server
  const byteEstimate = photo.base64 ? Math.round((photo.base64.length * 3) / 4) : 45000;
  const blurScore = Number(Math.min(185, Math.max(42, byteEstimate / 1200)).toFixed(1));
  const passed = byteEstimate > 1200;

  const entry: SubmissionPhotoItem = {
    photo_id: uid('PHT'),
    photo_number: photo.photoNumber,
    photo_type: photo.photoType,
    file_url: uri,
    annotated_url: uri,
    quality_passed: passed,
    blur_score: blurScore,
    brightness_mean: 128,
    coin_detected: false,
  };
  sub.photos = (sub.photos || []).filter(
    p => p.photo_number !== photo.photoNumber,
  );
  sub.photos.push(entry);
  sub.photos.sort((a, b) => a.photo_number - b.photo_number);
  sub.photo_count = sub.photos.length;
  sub.updated_at = new Date().toISOString();
  await saveState(state);

  return {
    photo_id: entry.photo_id,
    file_url: uri,
    annotated_url: uri,
    quality_passed: passed,
    blur_score: blurScore,
    coin_detected: false,
    message: 'Saved on device (offline mode). Connect live server for OpenCV coin calibration.',
  };
}

export async function sandboxUploadReport(
  submissionId: string,
  report: MedicalReportFile,
): Promise<{report_id?: string; file_url?: string; file_name?: string}> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  const repId = uid('RPT');
  const rep = {
    report_id: repId,
    file_name: report.fileName || 'medical_report.jpg',
    file_type: report.mimeType || 'image/jpeg',
    file_url: report.base64
      ? `data:${report.mimeType || 'image/jpeg'};base64,${report.base64}`
      : report.uri,
    created_at: new Date().toISOString(),
  };
  sub.reports = sub.reports || [];
  sub.reports.push(rep);
  await saveState(state);
  return {report_id: repId, file_url: rep.file_url, file_name: rep.file_name};
}

export async function sandboxAddClinicalNote(
  submissionId: string,
  note: ClinicalNoteDraft,
  actor?: {userId?: string; fullName?: string},
): Promise<void> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  sub.diagnosis = note.diagnosis;
  sub.severity = note.severity || null;
  sub.treatment_needed = note.treatmentNeeded || null;
  sub.medication = note.medication || null;
  sub.doctor_id = actor?.userId || sub.doctor_id;
  sub.doctor_name = actor?.fullName || sub.doctor_name;
  sub.updated_at = new Date().toISOString();
  await saveState(state);
}

export async function sandboxSubmitForAiCheck(
  submissionId: string,
): Promise<SubmissionRecord> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  const seg = normalizeSegmentKey(sub.segment);
  const reqCount = seg === 'anemia' || seg === 'jaundice' ? 6 : 3;
  const photos = sub.photos || [];
  if (photos.length < reqCount) {
    sub.status = 'rejected';
    sub.ai_quality_passed = false;
    sub.ai_rejection_reason =
      reqCount === 6
        ? `All 6 photos (3 Eye + 3 Hand) are required for ${seg}.`
        : 'All 3 photos (Distance, Closer, Even Closer) are required.';
    await saveState(state);
    return sub;
  }

  const now = new Date().toISOString();
  const avgBlur =
    photos.reduce((s, p) => s + Number(p.blur_score || 80), 0) / photos.length;
  sub.ai_quality_passed = true;
  sub.ai_quality_score = Number(Math.min(1, Math.max(0.1, avgBlur / 200)).toFixed(3));
  if (sub.edit_request_status === 'approved') {
    sub.edit_request_status = 'completed';
  }
  sub.updated_at = now;

  if (sub.submitter_role === 'doctor') {
    if (!sub.diagnosis?.trim()) {
      throw new Error('Clinical note (diagnosis) is required for doctors.');
    }
    sub.status = 'accepted';
    sub.doctor_completed_at = now;
    addPayment(
      state,
      sub.submission_id,
      sub.submitted_by_user_id || 'DOC_IITKGP_01',
      sub.submitted_by_name || 'Doctor',
      'doctor',
      state.rates.doctor_direct,
      'Doctor Direct Submission Accepted',
    );
    addPayment(
      state,
      sub.submission_id,
      'HELPER_SYSTEM',
      'Clinical Helper / Assistant',
      'doctor_helper',
      state.rates.doctor_helper,
      'Assistant/Helper Share',
    );
  } else {
    sub.status = 'ai_reviewed';
  }
  sub.payments = state.payments.filter(
    p => p.submission_id === sub.submission_id,
  );
  await saveState(state);
  return sub;
}

export async function sandboxGetMySubmissions(
  userId?: string,
): Promise<SubmissionRecord[]> {
  const state = await loadState();
  if (!userId) {
    return state.submissions;
  }
  return state.submissions.filter(s => s.submitted_by_user_id === userId);
}

export async function sandboxGetSubmissionDetail(
  submissionId: string,
): Promise<SubmissionRecord> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  return {
    ...sub,
    payments: state.payments.filter(p => p.submission_id === submissionId),
  };
}

export async function sandboxGetMyPayments(userId?: string): Promise<{
  payments: PaymentItem[];
  total_earned: number;
  total_pending: number;
}> {
  const state = await loadState();
  const rows = userId
    ? state.payments.filter(p => p.user_id === userId)
    : state.payments;
  const creditedAndPaid = rows
    .filter(p => p.status === 'credited' || p.status === 'paid')
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const pendingCred = rows
    .filter(p => p.status === 'pending_credit' || p.status === 'credited')
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  return {
    payments: rows,
    total_earned: creditedAndPaid,
    total_pending: pendingCred,
  };
}

// ── Moderator & Doctor Validation ────────────────────────────────────────────

export async function sandboxGetModeratorFieldWorkers(
  moderatorId?: string,
): Promise<ModeratorFieldWorkerItem[]> {
  const state = await loadState();
  return state.users
    .filter(
      u =>
        u.role === 'field_worker' &&
        (!moderatorId || u.assigned_moderator_id === moderatorId),
    )
    .map(u => {
      const subs = state.submissions.filter(
        s => s.submitted_by_user_id === u.user_id,
      );
      return {
        user_id: u.user_id,
        full_name: u.full_name,
        username: u.username,
        worker_id: u.worker_id,
        worker_type: u.worker_type,
        district: u.district,
        phone: u.phone,
        email: u.email,
        status: u.status,
        assigned_moderator_id: u.assigned_moderator_id,
        assigned_moderator_name: u.assigned_moderator_name,
        total_submissions: subs.length,
        pending_moderator_count: subs.filter(s => s.status === 'ai_reviewed').length,
        approved_count: subs.filter(s =>
          ['moderator_approved', 'accepted'].includes(s.status),
        ).length,
        rejected_count: subs.filter(s =>
          ['moderator_rejected', 'rejected'].includes(s.status),
        ).length,
      };
    });
}

export async function sandboxGetModeratorQueue(
  status?: string,
  workerId?: string,
  moderatorId?: string,
): Promise<SubmissionRecord[]> {
  const state = await loadState();
  let list = state.submissions.filter(s => {
    if (s.submitter_role !== 'field_worker') {
      return false;
    }
    if (!moderatorId) {
      return true;
    }
    const assigned =
      s.assigned_moderator_id ||
      state.users.find(u => u.user_id === s.submitted_by_user_id)
        ?.assigned_moderator_id;
    return !assigned || assigned === moderatorId;
  });
  if (workerId) {
    list = list.filter(s => s.submitted_by_user_id === workerId);
  }
  if (!status || status === 'all') {
    return list.filter(s =>
      [
        'ai_reviewed',
        'moderator_approved',
        'moderator_rejected',
        'accepted',
      ].includes(s.status),
    );
  }
  return list.filter(s => s.status === status);
}

export async function sandboxGetModeratorEditRequests(
  status?: string,
): Promise<SubmissionRecord[]> {
  const state = await loadState();
  let list = state.submissions.filter(
    s => s.submitter_role === 'field_worker' && Boolean(s.edit_request_status),
  );
  if (status && status !== 'all') {
    list = list.filter(s => s.edit_request_status === status);
  }
  return list;
}

export async function sandboxModeratorEditDecision(
  submissionId: string,
  decision: 'approved' | 'rejected',
  payload?: {note?: string; reason?: string},
  actorName?: string,
): Promise<SubmissionRecord> {
  const state = await loadState();
  const idx = state.submissions.findIndex(s => s.submission_id === submissionId);
  if (idx < 0) {
    throw new Error('Submission not found');
  }
  const now = new Date().toISOString();
  state.submissions[idx] = {
    ...state.submissions[idx],
    edit_request_status: decision,
    edit_reviewed_by: actorName || 'Moderator',
    edit_reviewed_at: now,
    moderator_note:
      payload?.note || payload?.reason || state.submissions[idx].moderator_note,
    updated_at: now,
  };
  await saveState(state);
  return state.submissions[idx];
}

export async function sandboxApproveModeratorSubmission(
  submissionId: string,
  note?: string,
  actor?: {userId?: string; fullName?: string},
): Promise<SubmissionRecord> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  const now = new Date().toISOString();
  sub.status = 'moderator_approved';
  sub.moderator_id = actor?.userId || 'MOD_MMCH_01';
  sub.moderator_name = actor?.fullName || 'Moderator';
  sub.moderator_decision = 'approved';
  sub.moderator_note = note || 'Approved by moderator';
  sub.moderator_reviewed_at = now;
  sub.updated_at = now;
  addPayment(
    state,
    sub.submission_id,
    actor?.userId || 'MOD_MMCH_01',
    actor?.fullName || 'Moderator',
    'moderator',
    state.rates.moderator,
    'Moderator Verification',
  );
  await saveState(state);
  return sub;
}

export async function sandboxRejectModeratorSubmission(
  submissionId: string,
  reason: string,
  actor?: {userId?: string; fullName?: string},
): Promise<SubmissionRecord> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  const now = new Date().toISOString();
  sub.status = 'moderator_rejected';
  sub.moderator_id = actor?.userId || 'MOD_MMCH_01';
  sub.moderator_name = actor?.fullName || 'Moderator';
  sub.moderator_decision = 'rejected';
  sub.moderator_note = reason;
  sub.moderator_reviewed_at = now;
  sub.updated_at = now;
  await saveState(state);
  return sub;
}

export async function sandboxRevertModeratorApproval(
  submissionId: string,
  reason?: string,
): Promise<SubmissionRecord> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  if (sub.status !== 'moderator_approved') {
    throw new Error('Only moderator_approved submissions can be reverted.');
  }
  const now = new Date().toISOString();
  sub.status = 'ai_reviewed';
  sub.moderator_decision = 'reverted';
  sub.moderator_note = reason || 'Approval cancelled/reverted by moderator';
  sub.moderator_reviewed_at = now;
  sub.updated_at = now;
  state.payments = state.payments.filter(
    p =>
      !(
        p.submission_id === submissionId &&
        p.role === 'moderator' &&
        p.status !== 'paid'
      ),
  );
  await saveState(state);
  return sub;
}

export async function sandboxGetDoctorQueue(): Promise<SubmissionRecord[]> {
  const state = await loadState();
  return state.submissions.filter(
    s => s.status === 'moderator_approved' && s.submitter_role === 'field_worker',
  );
}

export async function sandboxValidateDoctorSubmission(
  submissionId: string,
  note: ClinicalNoteDraft,
  actor?: {userId?: string; fullName?: string},
): Promise<SubmissionRecord> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  const now = new Date().toISOString();
  sub.status = 'accepted';
  sub.doctor_id = actor?.userId || 'DOC_IITKGP_01';
  sub.doctor_name = actor?.fullName || 'Doctor';
  sub.diagnosis = note.diagnosis;
  sub.severity = note.severity || null;
  sub.treatment_needed = note.treatmentNeeded || null;
  sub.medication = note.medication || null;
  sub.doctor_completed_at = now;
  sub.updated_at = now;
  addPayment(
    state,
    sub.submission_id,
    sub.submitted_by_user_id || 'ASHA_WB_0042',
    sub.submitted_by_name || 'Field Collector',
    'field_worker',
    state.rates.field_worker,
    'Field Collector Record Accepted',
  );
  addPayment(
    state,
    sub.submission_id,
    actor?.userId || 'DOC_IITKGP_01',
    actor?.fullName || 'Doctor',
    'doctor',
    state.rates.doctor_validation,
    'Doctor Clinical Note & Validation',
  );
  await saveState(state);
  return sub;
}

// ── Admin Endpoints ──────────────────────────────────────────────────────────

export async function sandboxGetAdminStats(): Promise<AdminStats> {
  const state = await loadState();
  const users_by_role: Record<string, number> = {};
  state.users.forEach(u => {
    users_by_role[u.role] = (users_by_role[u.role] || 0) + 1;
  });
  const submissions_by_status: Record<string, number> = {};
  state.submissions.forEach(s => {
    submissions_by_status[s.status] = (submissions_by_status[s.status] || 0) + 1;
  });
  const payouts_by_role: Record<string, number> = {};
  state.payments.forEach(p => {
    payouts_by_role[p.role] = (payouts_by_role[p.role] || 0) + Number(p.amount || 0);
  });
  return {
    total_users: state.users.length,
    pending_users: state.users.filter(u => u.status === 'pending').length,
    users_by_role,
    total_submissions: state.submissions.length,
    today_submissions: state.submissions.length,
    pending_moderator: submissions_by_status.ai_reviewed || 0,
    pending_doctor: submissions_by_status.moderator_approved || 0,
    accepted_count: submissions_by_status.accepted || 0,
    rejected_count:
      (submissions_by_status.rejected || 0) +
      (submissions_by_status.moderator_rejected || 0),
    submissions_by_status,
    total_payouts: state.payments.reduce((s, p) => s + Number(p.amount || 0), 0),
    payouts_by_role,
  };
}

export async function sandboxGetAdminUsers(
  role?: string,
  search?: string,
  status?: string,
): Promise<AdminUserItem[]> {
  const state = await loadState();
  let list = state.users.map(sanitizeUser);
  if (role) {
    list = list.filter(u => u.role === role);
  }
  if (status) {
    list = list.filter(u => String(u.status || '').toLowerCase() === status.toLowerCase());
  }
  if (search) {
    const q = search.toLowerCase();
    list = list.filter(u =>
      [u.full_name, u.email, u.phone, u.username, u.worker_id, u.district].some(
        v => String(v || '').toLowerCase().includes(q),
      ),
    );
  }
  list.sort(
    (a, b) =>
      (a.status === 'pending' ? -1 : 1) - (b.status === 'pending' ? -1 : 1),
  );
  return list;
}

export async function sandboxUpdateAdminUser(
  userId: string,
  updates: {
    status?: 'pending' | 'active' | 'rejected' | 'suspended';
    role?: string;
    district?: string;
    assigned_moderator_id?: string;
    new_password?: string;
  },
): Promise<AdminUserItem> {
  const state = await loadState();
  const idx = state.users.findIndex(u => u.user_id === userId);
  if (idx < 0) {
    throw new Error('User not found');
  }
  const u = state.users[idx];
  if (updates.new_password && updates.new_password.length >= 4) {
    u.password = updates.new_password;
  }
  if (updates.status) {
    u.status = updates.status;
    u.is_active = updates.status === 'active';
  }
  if (updates.role) {
    u.role = updates.role;
  }
  if (updates.district !== undefined) {
    u.district = updates.district;
  }
  if (updates.assigned_moderator_id !== undefined) {
    const mod = state.users.find(
      m => m.user_id === updates.assigned_moderator_id && m.role === 'moderator',
    );
    u.assigned_moderator_id = mod?.user_id || null;
    u.assigned_moderator_name = mod?.full_name || null;
  }
  state.users[idx] = u;
  await saveState(state);
  return sanitizeUser(u);
}

export async function sandboxGetAdminSubmissions(
  status?: string,
  submitterRole?: string,
  search?: string,
): Promise<SubmissionRecord[]> {
  const state = await loadState();
  let list = [...state.submissions];
  if (status) {
    list = list.filter(s => s.status === status);
  }
  if (submitterRole) {
    list = list.filter(s => s.submitter_role === submitterRole);
  }
  if (search) {
    const q = search.toLowerCase();
    list = list.filter(s =>
      [s.patient_id, s.patient_name, s.submitted_by_name].some(v =>
        String(v || '').toLowerCase().includes(q),
      ),
    );
  }
  return list;
}

export async function sandboxOverrideAdminSubmission(
  submissionId: string,
  decision: 'accepted' | 'rejected',
  reason?: string,
): Promise<SubmissionRecord> {
  const state = await loadState();
  const sub = state.submissions.find(s => s.submission_id === submissionId);
  if (!sub) {
    throw new Error('Submission not found');
  }
  sub.status = decision;
  sub.moderator_note = reason || sub.moderator_note;
  if (decision === 'rejected') {
    sub.ai_rejection_reason = reason || sub.ai_rejection_reason;
  }
  if (decision === 'accepted') {
    if (sub.submitter_role === 'doctor') {
      addPayment(
        state,
        sub.submission_id,
        sub.submitted_by_user_id || 'DOC_IITKGP_01',
        sub.submitted_by_name || 'Doctor',
        'doctor',
        state.rates.doctor_direct,
        'Admin Override Accepted (Doctor)',
      );
    } else {
      addPayment(
        state,
        sub.submission_id,
        sub.submitted_by_user_id || 'ASHA_WB_0042',
        sub.submitted_by_name || 'Field Collector',
        'field_worker',
        state.rates.field_worker,
        'Admin Override Accepted (Collector)',
      );
    }
  }
  await saveState(state);
  return sub;
}

export async function sandboxGetAdminPayments(
  role?: string,
  status?: string,
): Promise<PaymentItem[]> {
  const state = await loadState();
  let list = [...state.payments];
  if (role) {
    list = list.filter(p => p.role === role);
  }
  if (status) {
    list = list.filter(p => p.status === status);
  }
  return list;
}

export async function sandboxCreditAdminPayment(
  paymentId: string,
): Promise<PaymentItem> {
  const state = await loadState();
  const p = state.payments.find(x => x.payment_id === paymentId);
  if (!p) {
    throw new Error('Payment not found');
  }
  if (p.status !== 'paid') {
    p.status = 'credited';
  }
  await saveState(state);
  return p;
}

export async function sandboxCreateManualAdminPayment(payload: {
  user_id: string;
  amount: number;
  description?: string;
  status?: string;
}): Promise<PaymentItem> {
  const state = await loadState();
  const u = state.users.find(x => x.user_id === payload.user_id);
  if (!u) {
    throw new Error('Recipient user not found');
  }
  const st = payload.status || 'credited';
  const entry: PaymentItem = {
    payment_id: uid('PAY'),
    submission_id: uid('MANUAL'),
    user_id: u.user_id,
    user_name: u.full_name,
    role: u.role,
    amount: Number(payload.amount),
    description: payload.description || 'Manual Payout Credited by Admin',
    status: st,
    created_at: new Date().toISOString(),
    paid_at: st === 'paid' ? new Date().toISOString() : null,
  };
  state.payments.unshift(entry);
  await saveState(state);
  return entry;
}

export async function sandboxMarkAdminPaymentPaid(
  paymentId: string,
): Promise<PaymentItem> {
  const state = await loadState();
  const p = state.payments.find(x => x.payment_id === paymentId);
  if (!p) {
    throw new Error('Payment not found');
  }
  p.status = 'paid';
  p.paid_at = new Date().toISOString();
  await saveState(state);
  return p;
}

export async function sandboxGetAdminRates(): Promise<Record<string, number>> {
  const state = await loadState();
  return state.rates;
}
