// Local browser-persisted clinical workflow store used automatically when the
// website is opened on static hosting (e.g. Vercel) without an external FastAPI backend.

const KEY_USERS = 'dc_sandbox_users_v1';
const KEY_SUBS = 'dc_sandbox_subs_v1';
const KEY_PAYS = 'dc_sandbox_pays_v1';
const KEY_RATES = 'dc_sandbox_rates_v1';

const DEFAULT_RATES = {
  doctor_direct: 80,
  doctor_helper: 20,
  field_worker: 50,
  moderator: 20,
  doctor_validation: 30,
};

const SEEDED_USERS = [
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
    status: 'active',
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
    assigned_moderator_id: 'MOD_MMCH_01',
    assigned_moderator_name: 'QA Moderator',
    status: 'active',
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
    assigned_moderator_id: 'MOD_MMCH_01',
    assigned_moderator_name: 'QA Moderator',
    status: 'active',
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
    district: 'Bankura',
    assigned_moderator_id: 'MOD_MMCH_01',
    assigned_moderator_name: 'QA Moderator',
    status: 'active',
    created_at: '2026-10-01T09:15:00.000Z',
  },
  {
    user_id: 'MOD_MMCH_01',
    email: 'moderator@demo.in',
    phone: '9831000004',
    username: 'mod001',
    worker_id: 'MOD_MMCH_01',
    password: 'mod123',
    full_name: 'QA Moderator',
    role: 'moderator',
    district: 'Paschim Medinipur',
    status: 'active',
    created_at: '2026-10-01T09:20:00.000Z',
  },
  {
    user_id: 'ADMIN_MMCH_01',
    email: 'admin@hospital.in',
    phone: '9831000005',
    username: 'admin',
    worker_id: 'ADMIN_MMCH_01',
    password: 'admin123',
    full_name: 'System Admin',
    role: 'admin',
    district: 'Paschim Medinipur',
    status: 'active',
    created_at: '2026-10-01T09:25:00.000Z',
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
    status: 'active',
    created_at: '2026-10-01T09:30:00.000Z',
  },
];

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors on huge base64 strings
  }
}

function getUsers() {
  const existing = readJson(KEY_USERS, null);
  if (Array.isArray(existing) && existing.length > 0) return existing;
  writeJson(KEY_USERS, SEEDED_USERS);
  return [...SEEDED_USERS];
}

function getSubs() {
  return readJson(KEY_SUBS, []);
}

function getPays() {
  return readJson(KEY_PAYS, []);
}

function getRates() {
  return { ...DEFAULT_RATES, ...readJson(KEY_RATES, DEFAULT_RATES) };
}

function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}

function currentSessionUser() {
  try {
    const raw = localStorage.getItem('user_profile');
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return {
    user_id: localStorage.getItem('user_id') || 'DOC_IITKGP_01',
    role: localStorage.getItem('user_role') || 'doctor',
    full_name: localStorage.getItem('user_name') || 'Clinical User',
    worker_type: localStorage.getItem('worker_type') || '',
  };
}

function sanitizeUser(u) {
  if (!u) return null;
  const copy = { ...u };
  delete copy.password;
  return copy;
}

function addPayment(submissionId, userId, userName, role, amount, description, initialStatus = 'pending_credit') {
  const pays = getPays();
  const exists = pays.some(
    (p) => p.submission_id === submissionId && p.role === role && p.description === description
  );
  if (exists) return;
  pays.unshift({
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
  writeJson(KEY_PAYS, pays);
}

export function sandboxRegister(payload) {
  const users = getUsers();
  const email = (payload.email || '').trim().toLowerCase();
  const phone = (payload.phone || '').trim();
  const username = (payload.username || '').trim().toLowerCase();
  const workerId = (payload.worker_id || '').trim().toUpperCase();

  const dup = users.find(
    (u) =>
      (email && (u.email || '').toLowerCase() === email) ||
      (phone && (u.phone || '') === phone) ||
      (username && (u.username || '').toLowerCase() === username) ||
      (workerId && (u.worker_id || '').toUpperCase() === workerId)
  );
  if (dup) {
    throw new Error('An account with that email, phone, username, or worker ID already exists.');
  }

  const role = (payload.role || 'field_worker').toLowerCase();
  const prefix =
    role === 'doctor' ? 'DOC' : role === 'moderator' ? 'MOD' : role === 'admin' ? 'ADM' : role === 'patient' ? 'PAT' : 'FW';
  let assignedModId = payload.assigned_moderator_id?.trim() || '';
  let assignedModName = '';
  if (role === 'field_worker' && assignedModId) {
    const modUser = users.find(
      (u) =>
        u.role === 'moderator' &&
        (u.user_id === assignedModId || u.worker_id === assignedModId || u.username === assignedModId)
    );
    if (modUser) {
      assignedModId = modUser.user_id;
      assignedModName = modUser.full_name;
    }
  } else {
    assignedModId = '';
  }

  const newUser = {
    user_id: uid(prefix),
    email: payload.email?.trim() || '',
    phone: payload.phone?.trim() || '',
    username: payload.username?.trim() || '',
    worker_id: payload.worker_id?.trim() || uid(prefix),
    password: payload.password || '123456',
    full_name: payload.full_name?.trim() || 'New User',
    role,
    worker_type: role === 'field_worker' ? payload.worker_type || 'ASHA' : '',
    district: payload.district?.trim() || 'Paschim Medinipur',
    hub_name: payload.hub_name?.trim() || 'Midnapore Apex Hub',
    specialization: payload.specialization?.trim() || '',
    assigned_moderator_id: assignedModId || null,
    assigned_moderator_name: assignedModName || null,
    status: 'pending',
    created_at: new Date().toISOString(),
  };

  users.unshift(newUser);
  writeJson(KEY_USERS, users);

  const safe = sanitizeUser(newUser);
  return {
    pending_approval: true,
    status: 'pending',
    role: safe.role,
    user_id: safe.user_id,
    name: safe.full_name,
    assigned_moderator_id: safe.assigned_moderator_id,
    assigned_moderator_name: safe.assigned_moderator_name,
    user: safe,
    message: 'Registration submitted. An Administrator must verify and approve your account before login.',
    sandbox_mode: true,
  };
}

export function sandboxListModerators() {
  const mods = getUsers()
    .filter((u) => u.role === 'moderator' && !['rejected', 'suspended'].includes(u.status))
    .map(sanitizeUser);
  mods.sort((a, b) => (a.status === 'active' ? -1 : 1) - (b.status === 'active' ? -1 : 1));
  return { moderators: mods };
}

export function sandboxLogin(identifier, password) {
  const users = getUsers();
  const idClean = String(identifier || '').trim().toLowerCase();
  const match = users.find(
    (u) =>
      (u.email || '').toLowerCase() === idClean ||
      (u.phone || '').toLowerCase() === idClean ||
      (u.username || '').toLowerCase() === idClean ||
      (u.worker_id || '').toLowerCase() === idClean
  );

  if (!match || match.password !== password) {
    throw new Error('Invalid identifier or password.');
  }
  if (match.status === 'pending') {
    throw new Error('Account is pending Admin verification. An Administrator must approve your account before you can sign in.');
  }
  if (match.status === 'rejected') {
    throw new Error('Your account registration was rejected by the Administrator.');
  }
  if (match.status === 'suspended') {
    throw new Error('Account is suspended by Administrator.');
  }

  const safe = sanitizeUser(match);
  return {
    token: `sandbox_jwt_${match.user_id}`,
    refresh_token: `sandbox_ref_${match.user_id}`,
    role: safe.role,
    user_id: safe.user_id,
    name: safe.full_name,
    user: safe,
    sandbox_mode: true,
  };
}

export function sandboxUpdateMyProfile(payload = {}) {
  const cu = currentSessionUser();
  const users = getUsers();
  const idx = users.findIndex((u) => u.user_id === cu.user_id);
  const existing = idx >= 0 ? users[idx] : { ...cu };
  const mergedPrefs = {
    ...(existing.profile_prefs && typeof existing.profile_prefs === 'object' ? existing.profile_prefs : {}),
    ...(payload.profile_prefs && typeof payload.profile_prefs === 'object' ? payload.profile_prefs : {}),
  };
  let nextModName = existing.assigned_moderator_name || null;
  const nextModId =
    existing.role === 'field_worker' && payload.assigned_moderator_id !== undefined
      ? payload.assigned_moderator_id || null
      : existing.assigned_moderator_id || null;
  if (existing.role === 'field_worker' && nextModId) {
    const modUser = users.find((u) => u.user_id === nextModId);
    if (modUser) nextModName = modUser.full_name;
  } else if (existing.role === 'field_worker' && payload.assigned_moderator_id === '') {
    nextModName = null;
  }

  const updated = {
    ...existing,
    full_name: payload.full_name?.trim() || existing.full_name,
    phone: payload.phone !== undefined ? payload.phone?.trim() || '' : existing.phone,
    district: payload.district?.trim() || existing.district || 'Paschim Medinipur',
    hub_name: payload.hub_name?.trim() || existing.hub_name || 'Midnapore Apex Hub (MMCH)',
    specialization:
      payload.specialization !== undefined ? payload.specialization?.trim() || '' : existing.specialization,
    worker_type:
      existing.role === 'field_worker' && payload.worker_type
        ? String(payload.worker_type).toUpperCase()
        : existing.worker_type,
    assigned_moderator_id: nextModId,
    assigned_moderator_name: nextModName,
    profile_prefs: mergedPrefs,
  };
  if (idx >= 0) {
    users[idx] = updated;
    writeJson(KEY_USERS, users);
  }
  const safe = {
    ...sanitizeUser(updated),
    profile_prefs: mergedPrefs,
  };
  return safe;
}

export function sandboxCreateSubmission(payload) {
  const cu = currentSessionUser();
  const users = getUsers();
  const submitterId = payload.submitted_by_user_id || cu.user_id;
  const submitterUser = users.find((u) => u.user_id === submitterId) || cu;
  const subs = getSubs();
  const now = new Date().toISOString();
  const seg = String(payload.segment || 'foot_ulcer').toLowerCase().replace(/[\s-]+/g, '_');
  const sub = {
    submission_id: uid('SUB'),
    patient_id: payload.patient_id?.trim() || uid('PAT_KGP'),
    submitted_by_user_id: submitterId,
    submitted_by_name: payload.submitted_by_name || cu.full_name,
    submitter_role: payload.submitter_role || cu.role || 'field_worker',
    worker_type: payload.worker_type || cu.worker_type || '',
    assigned_moderator_id: submitterUser?.assigned_moderator_id || null,
    assigned_moderator_name: submitterUser?.assigned_moderator_name || null,
    segment: ['skin', 'foot_ulcer', 'retinopathy', 'anemia', 'jaundice'].includes(seg) ? seg : 'foot_ulcer',
    edit_request_status: null,
    edit_request_reason: null,
    status: 'draft',
    is_followup: payload.is_followup ? 1 : 0,
    patient_name: payload.patient_name || 'Patient',
    patient_age: payload.patient_age,
    patient_weight_kg: payload.patient_weight_kg,
    bp_systolic: payload.bp_systolic ?? payload.patient_bp_systolic,
    bp_diastolic: payload.bp_diastolic ?? payload.patient_bp_diastolic,
    blood_sugar: payload.blood_sugar ?? payload.patient_blood_sugar,
    comorbidities: payload.comorbidities ?? payload.patient_comorbidities ?? [],
    district: payload.district || 'Paschim Medinipur',
    photos: [],
    reports: [],
    created_at: now,
    updated_at: now,
  };
  subs.unshift(sub);
  writeJson(KEY_SUBS, subs);
  return { submission: sub, ...sub };
}

async function analyzeImageInBrowser(dataUri) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { blur_score: 0, brightness_mean: 0, coin_detected: false, quality_passed: false, rejection_reasons: ['No image canvas'] };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 220;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(16, Math.round((img.width || maxDim) * scale));
        const h = Math.max(16, Math.round((img.height || maxDim) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);
        const n = w * h;
        const lum = new Float32Array(n);
        let sumL = 0;
        let blueCount = 0;
        for (let i = 0; i < n; i++) {
          const r = data[i * 4];
          const g = data[i * 4 + 1];
          const b = data[i * 4 + 2];
          const y = 0.299 * r + 0.587 * g + 0.114 * b;
          lum[i] = y;
          sumL += y;
          if (b > 115 && b - r > 35 && b - g > 20) blueCount++;
        }
        const meanL = sumL / n;
        let varL = 0;
        for (let i = 0; i < n; i++) {
          const d = lum[i] - meanL;
          varL += d * d;
        }
        const stdL = Math.sqrt(varL / n);

        let lapSum = 0;
        let lapSq = 0;
        let lapN = 0;
        let grayMetallicEdge = 0;
        for (let y = 1; y < h - 1; y++) {
          for (let x = 1; x < w - 1; x++) {
            const idx = y * w + x;
            const lap = 4 * lum[idx] - lum[idx - 1] - lum[idx + 1] - lum[idx - w] - lum[idx + w];
            lapSum += lap;
            lapSq += lap * lap;
            lapN++;
            if (Math.abs(lap) > 28) {
              const r = data[idx * 4];
              const g = data[idx * 4 + 1];
              const b = data[idx * 4 + 2];
              if (Math.max(r, g, b) - Math.min(r, g, b) < 16 && lum[idx] > 105 && lum[idx] < 225) {
                grayMetallicEdge++;
              }
            }
          }
        }
        const lapMean = lapSum / Math.max(1, lapN);
        const lapVar = Math.max(0, lapSq / Math.max(1, lapN) - lapMean * lapMean);
        const blurScore = Number((lapVar / 8.5).toFixed(1));
        const brightMean = Number(meanL.toFixed(1));
        const bluePct = blueCount / n;
        const metalEdgePct = grayMetallicEdge / Math.max(1, lapN);
        const coinDetected = (bluePct >= 0.008 && bluePct <= 0.18) || (metalEdgePct >= 0.015 && metalEdgePct <= 0.12);

        const reasons = [];
        if (stdL < 6) reasons.push('blank or uniform image');
        if (brightMean < 25) reasons.push('image is too dark');
        else if (brightMean > 245) reasons.push('image is severely overexposed');
        if (blurScore < 12) reasons.push('image is blurry');

        resolve({
          blur_score: blurScore,
          brightness_mean: brightMean,
          coin_detected: coinDetected,
          quality_passed: reasons.length === 0,
          rejection_reasons: reasons,
        });
      } catch {
        resolve({ blur_score: 65.0, brightness_mean: 128.0, coin_detected: false, quality_passed: true, rejection_reasons: [] });
      }
    };
    img.onerror = () => resolve({ blur_score: 0, brightness_mean: 0, coin_detected: false, quality_passed: false, rejection_reasons: ['Unreadable image'] });
    img.src = dataUri;
  });
}

export async function sandboxUploadPhoto(subId, photoNumber, photoType, base64Data) {
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  const dataUri = base64Data?.startsWith('data:')
    ? base64Data
    : `data:image/jpeg;base64,${base64Data}`;
  const metrics = await analyzeImageInBrowser(dataUri);
  const photo = {
    photo_id: uid('PHT'),
    submission_id: subId,
    photo_number: Number(photoNumber),
    photo_type: photoType || (photoNumber === 1 ? 'distant' : photoNumber === 2 ? 'medium' : 'close'),
    file_url: dataUri,
    annotated_url: dataUri,
    quality_passed: metrics.quality_passed,
    rejection_reasons: metrics.rejection_reasons,
    blur_score: metrics.blur_score,
    brightness_mean: metrics.brightness_mean,
    coin_detected: metrics.coin_detected,
    created_at: new Date().toISOString(),
  };
  sub.photos = (sub.photos || []).filter((p) => p.photo_number !== Number(photoNumber));
  sub.photos.push(photo);
  sub.photos.sort((a, b) => a.photo_number - b.photo_number);
  sub.updated_at = new Date().toISOString();
  writeJson(KEY_SUBS, subs);
  return photo;
}

export function sandboxUploadReport(subId, fileName, fileType, base64Data) {
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  const dataUri = base64Data?.startsWith('data:')
    ? base64Data
    : `data:${fileType || 'application/octet-stream'};base64,${base64Data}`;
  const rep = {
    report_id: uid('RPT'),
    submission_id: subId,
    file_name: fileName,
    file_type: fileType,
    file_url: dataUri,
    created_at: new Date().toISOString(),
  };
  sub.reports = sub.reports || [];
  sub.reports.push(rep);
  writeJson(KEY_SUBS, subs);
  return rep;
}

export function sandboxSaveClinicalNote(subId, notePayload) {
  const cu = currentSessionUser();
  if (cu.role === 'field_worker') {
    throw new Error('Field collectors cannot write clinical notes.');
  }
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  sub.doctor_id = cu.user_id;
  sub.doctor_name = cu.full_name;
  sub.diagnosis = notePayload.diagnosis;
  sub.severity = notePayload.severity;
  sub.treatment_needed = notePayload.treatment_needed;
  sub.medication = notePayload.medication;
  sub.updated_at = new Date().toISOString();
  writeJson(KEY_SUBS, subs);
  return sub;
}

export function sandboxSubmitRecord(subId) {
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  const seg = String(sub.segment || 'foot_ulcer').toLowerCase();
  const requiredCount = seg === 'anemia' || seg === 'jaundice' ? 6 : 3;
  const photos = sub.photos || [];
  if (photos.length < requiredCount) {
    sub.status = 'rejected';
    sub.ai_quality_passed = false;
    sub.ai_rejection_reason =
      requiredCount === 6
        ? `All 6 photos (3 Eye + 3 Hand) are required for ${seg}.`
        : 'All 3 photos (Distance, Closer, Even Closer) are required.';
    writeJson(KEY_SUBS, subs);
    return sub;
  }
  const failedPhotos = photos.filter((p) => p.quality_passed === false);
  const avgBlur = photos.reduce((s, p) => s + Number(p.blur_score || 0), 0) / Math.max(1, photos.length);
  const computedScore = Number(Math.min(1.0, Math.max(0.1, avgBlur / 200)).toFixed(3));
  if (failedPhotos.length > 0) {
    sub.status = 'rejected';
    sub.ai_quality_passed = false;
    sub.ai_quality_score = computedScore;
    sub.ai_rejection_reason = `AI Quality Check failed on photo(s) ${failedPhotos.map((p) => p.photo_number).join(', ')} (blur/lighting/blank). Please retake.`;
    writeJson(KEY_SUBS, subs);
    return sub;
  }

  const rates = getRates();
  const now = new Date().toISOString();
  sub.ai_quality_passed = true;
  sub.ai_quality_score = computedScore;
  if (sub.edit_request_status === 'approved') {
    sub.edit_request_status = 'completed';
  }
  sub.updated_at = now;

  if (sub.submitter_role === 'doctor') {
    if (!sub.diagnosis?.trim()) {
      throw new Error('Clinical note (diagnosis) is required before submitting as a doctor.');
    }
    sub.status = 'accepted';
    sub.doctor_completed_at = now;
    addPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, 'doctor', rates.doctor_direct, 'Doctor Direct Submission Accepted');
    addPayment(subId, 'HELPER_TEAM', 'Clinic Helper / Assistant', 'helper', rates.doctor_helper, 'Assistant/Helper Share');
  } else {
    sub.status = 'ai_reviewed';
  }
  writeJson(KEY_SUBS, subs);
  return sub;
}

export function sandboxUpdateSubmission(subId, payload) {
  const cu = currentSessionUser();
  const subs = getSubs();
  const idx = subs.findIndex((s) => s.submission_id === subId);
  if (idx < 0) throw new Error('Submission not found');
  const sub = subs[idx];
  const isDocOrAdmin = cu.role === 'doctor' || cu.role === 'admin';
  const canWorkerEdit =
    cu.role === 'field_worker' &&
    sub.submitted_by_user_id === cu.user_id &&
    (['draft', 'rejected'].includes(sub.status) || sub.edit_request_status === 'approved');
  if (!isDocOrAdmin && !canWorkerEdit) {
    throw new Error('Field workers must request and receive Moderator approval before editing submitted data.');
  }

  const nextSeg = payload.segment
    ? String(payload.segment).toLowerCase().replace(/[\s-]+/g, '_')
    : sub.segment || 'foot_ulcer';
  const updated = {
    ...sub,
    ...payload,
    segment: nextSeg,
    last_edited_at: new Date().toISOString(),
    last_edited_by: cu.user_id,
    updated_at: new Date().toISOString(),
  };
  if (nextSeg !== 'anemia' && nextSeg !== 'jaundice') {
    updated.photos = (updated.photos || []).filter((p) => Number(p.photo_number) <= 3);
  }
  subs[idx] = updated;
  writeJson(KEY_SUBS, subs);
  return updated;
}

export function sandboxRequestEdit(subId, reason) {
  const subs = getSubs();
  const idx = subs.findIndex((s) => s.submission_id === subId);
  if (idx < 0) throw new Error('Submission not found');
  if (!String(reason || '').trim()) throw new Error('Edit request reason is required.');
  subs[idx] = {
    ...subs[idx],
    edit_request_status: 'pending',
    edit_request_reason: String(reason).trim(),
    edit_requested_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  writeJson(KEY_SUBS, subs);
  return subs[idx];
}

export function sandboxModeratorEditRequests(statusFilter = 'pending') {
  const cu = currentSessionUser();
  const users = getUsers();
  let list = getSubs().filter((s) => s.submitter_role === 'field_worker' && s.edit_request_status);
  if (cu.role === 'moderator') {
    list = list.filter((s) => {
      const ownerUser = users.find((u) => u.user_id === s.submitted_by_user_id);
      const assignedMod = s.assigned_moderator_id || ownerUser?.assigned_moderator_id || '';
      return !assignedMod || assignedMod === cu.user_id;
    });
  }
  if (statusFilter && statusFilter !== 'all') {
    list = list.filter((s) => s.edit_request_status === statusFilter);
  }
  return { requests: list };
}

export function sandboxModeratorEditDecision(subId, decision, noteOrReason) {
  const cu = currentSessionUser();
  const subs = getSubs();
  const idx = subs.findIndex((s) => s.submission_id === subId);
  if (idx < 0) throw new Error('Submission not found');
  subs[idx] = {
    ...subs[idx],
    edit_request_status: decision === 'approve' ? 'approved' : 'rejected',
    edit_reviewed_by: cu.full_name || cu.user_id,
    edit_reviewed_at: new Date().toISOString(),
    moderator_note: noteOrReason || subs[idx].moderator_note,
    updated_at: new Date().toISOString(),
  };
  writeJson(KEY_SUBS, subs);
  return subs[idx];
}

export function sandboxMySubmissions(userId) {
  const cu = currentSessionUser();
  const id = userId || cu.user_id;
  return { submissions: getSubs().filter((s) => s.submitted_by_user_id === id) };
}

export function sandboxGetSubmission(subId) {
  return getSubs().find((s) => s.submission_id === subId) || null;
}

export function sandboxModeratorFieldWorkers() {
  const cu = currentSessionUser();
  const users = getUsers().map(sanitizeUser);
  const subs = getSubs();
  const isMod = cu.role === 'moderator';
  const workers = users
    .filter((u) => u.role === 'field_worker' && (!isMod || u.assigned_moderator_id === cu.user_id))
    .map((u) => {
      const wSubs = subs.filter((s) => s.submitted_by_user_id === u.user_id);
      return {
        ...u,
        total_submissions: wSubs.length,
        pending_moderator_count: wSubs.filter((s) => s.status === 'ai_reviewed').length,
        approved_count: wSubs.filter((s) => ['moderator_approved', 'accepted'].includes(s.status)).length,
        rejected_count: wSubs.filter((s) => ['moderator_rejected', 'rejected'].includes(s.status)).length,
      };
    });
  return { field_workers: workers };
}

export function sandboxModeratorQueue(status = 'ai_reviewed', workerId = '') {
  const cu = currentSessionUser();
  const users = getUsers();
  let subs = getSubs().filter((s) => s.submitter_role === 'field_worker');
  if (cu.role === 'moderator') {
    subs = subs.filter((s) => {
      const ownerUser = users.find((u) => u.user_id === s.submitted_by_user_id);
      const assignedMod = s.assigned_moderator_id || ownerUser?.assigned_moderator_id || '';
      return !assignedMod || assignedMod === cu.user_id;
    });
  }
  if (workerId) {
    subs = subs.filter((s) => s.submitted_by_user_id === workerId);
  }
  if (!status || status === 'all') {
    return { queue: subs.filter((s) => ['ai_reviewed', 'moderator_approved', 'moderator_rejected', 'accepted'].includes(s.status)) };
  }
  return { queue: subs.filter((s) => s.status === status) };
}

export function sandboxModeratorApprove(subId, note) {
  const cu = currentSessionUser();
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  sub.status = 'moderator_approved';
  sub.moderator_id = cu.user_id;
  sub.moderator_name = cu.full_name;
  sub.moderator_decision = 'approved';
  sub.moderator_note = note || 'Approved by moderator';
  sub.moderator_reviewed_at = new Date().toISOString();
  writeJson(KEY_SUBS, subs);
  addPayment(subId, cu.user_id, cu.full_name, 'moderator', getRates().moderator, 'Moderator Verification');
  return sub;
}

export function sandboxModeratorReject(subId, reason) {
  const cu = currentSessionUser();
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  sub.status = 'moderator_rejected';
  sub.moderator_id = cu.user_id;
  sub.moderator_name = cu.full_name;
  sub.moderator_decision = 'rejected';
  sub.moderator_note = reason;
  sub.moderator_reviewed_at = new Date().toISOString();
  writeJson(KEY_SUBS, subs);
  return sub;
}

export function sandboxModeratorRevert(subId, reason = '') {
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  if (sub.status !== 'moderator_approved') {
    throw new Error('Only moderator-approved records can be reverted.');
  }
  sub.status = 'ai_reviewed';
  sub.moderator_decision = 'reverted';
  sub.moderator_note = reason || 'Approval cancelled/reverted by moderator';
  sub.moderator_reviewed_at = new Date().toISOString();
  writeJson(KEY_SUBS, subs);
  const pays = getPays().filter(
    (p) => !(p.submission_id === subId && p.role === 'moderator' && p.status !== 'paid')
  );
  writeJson(KEY_PAYS, pays);
  return sub;
}

export function sandboxDoctorQueue() {
  return { queue: getSubs().filter((s) => s.status === 'moderator_approved' && s.submitter_role === 'field_worker') };
}

export function sandboxDoctorValidate(subId, notePayload) {
  const cu = currentSessionUser();
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  sub.status = 'accepted';
  sub.doctor_id = cu.user_id;
  sub.doctor_name = cu.full_name;
  sub.diagnosis = notePayload.diagnosis;
  sub.severity = notePayload.severity;
  sub.treatment_needed = notePayload.treatment_needed;
  sub.medication = notePayload.medication;
  sub.doctor_completed_at = new Date().toISOString();
  writeJson(KEY_SUBS, subs);
  const rates = getRates();
  addPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, 'field_worker', rates.field_worker, 'Field Collector Record Accepted');
  addPayment(subId, cu.user_id, cu.full_name, 'doctor', rates.doctor_validation, 'Doctor Clinical Note & Validation');
  return sub;
}

export function sandboxMyPayments(userId) {
  const cu = currentSessionUser();
  const id = userId || cu.user_id;
  const rows = getPays().filter((p) => p.user_id === id);
  const total_pending_credit = rows.filter((p) => p.status === 'pending_credit').reduce((s, p) => s + Number(p.amount || 0), 0);
  const total_credited = rows.filter((p) => p.status === 'credited').reduce((s, p) => s + Number(p.amount || 0), 0);
  const total_paid = rows.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount || 0), 0);
  return {
    payments: rows,
    total_earned: total_credited + total_paid,
    total_paid,
    total_credited,
    total_pending_credit,
  };
}

export function sandboxAdminStats() {
  const users = getUsers();
  const subs = getSubs();
  const pays = getPays();
  const users_by_role = {};
  users.forEach((u) => {
    users_by_role[u.role] = (users_by_role[u.role] || 0) + 1;
  });
  const subs_by_status = {};
  subs.forEach((s) => {
    subs_by_status[s.status] = (subs_by_status[s.status] || 0) + 1;
  });
  const today = new Date().toISOString().slice(0, 10);
  const today_submissions = subs.filter((s) => String(s.created_at || '').startsWith(today)).length;
  const payouts_by_role = {};
  pays.forEach((p) => {
    payouts_by_role[p.role] = (payouts_by_role[p.role] || 0) + Number(p.amount || 0);
  });
  return {
    total_users: users.length,
    users_by_role,
    pending_users: users.filter((u) => u.status === 'pending').length,
    total_submissions: subs.length,
    today_submissions,
    pending_moderator: subs_by_status.ai_reviewed || 0,
    pending_doctor: subs_by_status.moderator_approved || 0,
    accepted_count: subs_by_status.accepted || 0,
    rejected_count: (subs_by_status.rejected || 0) + (subs_by_status.moderator_rejected || 0),
    submissions_by_status: subs_by_status,
    total_payouts: pays.reduce((sum, p) => sum + Number(p.amount || 0), 0),
    payouts_by_role,
  };
}

export function sandboxAdminUsers(role, search, statusFilter) {
  let list = getUsers().map(sanitizeUser);
  if (role && role !== 'ALL') {
    list = list.filter((u) => String(u.role).toLowerCase() === String(role).toLowerCase());
  }
  if (statusFilter && statusFilter !== 'ALL') {
    list = list.filter((u) => String(u.status).toLowerCase() === String(statusFilter).toLowerCase());
  }
  if (search) {
    const q = search.toLowerCase();
    list = list.filter((u) =>
      [u.full_name, u.email, u.phone, u.username, u.worker_id, u.district]
        .some((v) => String(v || '').toLowerCase().includes(q))
    );
  }
  list.sort((a, b) => (a.status === 'pending' ? -1 : 1) - (b.status === 'pending' ? -1 : 1));
  return { users: list };
}

export function sandboxAdminUpdateUser(userId, payload) {
  const users = getUsers();
  const idx = users.findIndex((u) => u.user_id === userId);
  if (idx < 0) throw new Error('User not found');
  const next = { ...users[idx], ...payload };
  const rawPw = payload?.new_password ?? payload?.password;
  if (rawPw !== undefined && String(rawPw).length >= 4) {
    next.password = String(rawPw);
  }
  delete next.new_password;
  if ('assigned_moderator_id' in payload) {
    if (!payload.assigned_moderator_id) {
      next.assigned_moderator_id = null;
      next.assigned_moderator_name = null;
    } else {
      const mod = users.find((u) => u.user_id === payload.assigned_moderator_id && u.role === 'moderator');
      if (mod) {
        next.assigned_moderator_id = mod.user_id;
        next.assigned_moderator_name = mod.full_name;
      }
    }
  }
  users[idx] = next;
  writeJson(KEY_USERS, users);
  return { user: sanitizeUser(users[idx]) };
}

export function sandboxAdminSubmissions(filters = {}) {
  let list = getSubs();
  if (filters.status && filters.status !== 'ALL') {
    list = list.filter((s) => s.status === filters.status);
  }
  if (filters.role && filters.role !== 'ALL') {
    list = list.filter((s) => s.submitter_role === filters.role);
  }
  if (filters.search) {
    const q = filters.search.toLowerCase();
    list = list.filter((s) =>
      [s.patient_id, s.patient_name, s.submitted_by_name]
        .some((v) => String(v || '').toLowerCase().includes(q))
    );
  }
  return { submissions: list };
}

export function sandboxAdminOverride(subId, decision, reason) {
  const subs = getSubs();
  const sub = subs.find((s) => s.submission_id === subId);
  if (!sub) throw new Error('Submission not found');
  sub.status = decision;
  sub.moderator_note = reason || sub.moderator_note;
  if (decision === 'rejected') sub.ai_rejection_reason = reason;
  writeJson(KEY_SUBS, subs);
  if (decision === 'accepted') {
    const rates = getRates();
    if (sub.submitter_role === 'doctor') {
      addPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, 'doctor', rates.doctor_direct, 'Admin Override Accepted (Doctor)');
    } else {
      addPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, 'field_worker', rates.field_worker, 'Admin Override Accepted (Collector)');
    }
  }
  return sub;
}

export function sandboxAdminPayments(filters = {}) {
  let list = getPays();
  if (filters.role && filters.role !== 'ALL') {
    list = list.filter((p) => p.role === filters.role);
  }
  if (filters.status && filters.status !== 'ALL') {
    list = list.filter((p) => p.status === filters.status);
  }
  return { payments: list, total_amount: list.reduce((s, p) => s + Number(p.amount || 0), 0) };
}

export function sandboxAdminCreditPayment(paymentId) {
  const pays = getPays();
  const p = pays.find((x) => x.payment_id === paymentId);
  if (!p) throw new Error('Payment not found');
  if (p.status !== 'paid') {
    p.status = 'credited';
  }
  writeJson(KEY_PAYS, pays);
  return { payment: p };
}

export function sandboxAdminCreateManualPayment(payload) {
  const users = getUsers();
  const recipient = users.find((u) => u.user_id === payload.user_id);
  if (!recipient) throw new Error('Recipient user not found');
  const amt = Number(payload.amount || 0);
  if (!amt || amt <= 0) throw new Error('Amount must be positive');
  const st = payload.status === 'paid' ? 'paid' : payload.status === 'pending_credit' ? 'pending_credit' : 'credited';
  const entry = {
    payment_id: uid('PAY'),
    submission_id: payload.submission_id || uid('MANUAL'),
    user_id: recipient.user_id,
    user_name: recipient.full_name,
    role: payload.role || recipient.role,
    amount: amt,
    description: payload.description || 'Manual Payout Credited by Admin',
    status: st,
    created_at: new Date().toISOString(),
    paid_at: st === 'paid' ? new Date().toISOString() : null,
  };
  const pays = getPays();
  pays.unshift(entry);
  writeJson(KEY_PAYS, pays);
  return { payment: entry };
}

export function sandboxAdminMarkPaid(paymentId) {
  const pays = getPays();
  const p = pays.find((x) => x.payment_id === paymentId);
  if (!p) throw new Error('Payment not found');
  p.status = 'paid';
  p.paid_at = new Date().toISOString();
  writeJson(KEY_PAYS, pays);
  return { payment: p };
}

export function sandboxGetRates() {
  return { rates: getRates() };
}

export function sandboxUpdateRates(ratesPayload) {
  const next = { ...getRates(), ...ratesPayload };
  writeJson(KEY_RATES, next);
  return { rates: next };
}
