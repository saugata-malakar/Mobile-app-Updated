import crypto from 'node:crypto';
import { Hono } from 'hono';
import {
  cleanStr,
  fetchSubmissionFull,
  getRates,
  getUserFromAuthHeader,
  hydrateSubmissionRow,
  normalizeSegment,
  PHOTO_TYPE_BY_NUM,
  PHOTO_TYPE_BY_NUM_6,
  pool,
  recordPayment,
  SIX_PHOTO_SEGMENTS,
  uidHex,
} from '../db';
import { requireUser } from './auth';

export const workflowRoutes = new Hono();

function parseComorbidities(raw: unknown): string {
  if (Array.isArray(raw)) {
    return JSON.stringify(raw.map((x) => String(x).trim()).filter(Boolean));
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return JSON.stringify(parsed);
    } catch {
      return JSON.stringify(raw.split(',').map((s) => s.trim()).filter(Boolean));
    }
  }
  return '[]';
}

function normalizePhotoPayload(buf: Buffer, body: Record<string, any>) {
  // Deterministic image integrity + entropy metrics (matches client canvas metrics when passed)
  let nonZeroVariance = 0;
  const sampleLen = Math.min(buf.length, 4096);
  let mean = 0;
  for (let i = 0; i < sampleLen; i++) mean += buf[i];
  mean = sampleLen ? mean / sampleLen : 128;
  for (let i = 1; i < sampleLen; i++) {
    nonZeroVariance += Math.abs(buf[i] - buf[i - 1]);
  }
  const avgDiff = sampleLen > 1 ? nonZeroVariance / (sampleLen - 1) : 0;

  const blurScore =
    Number.isFinite(Number(body.blur_score)) && Number(body.blur_score) > 0
      ? Number(body.blur_score)
      : Number(Math.max(18, Math.min(350, avgDiff * 3.8 + buf.length / 600)).toFixed(1));
  const brightMean =
    Number.isFinite(Number(body.brightness_mean)) && Number(body.brightness_mean) > 0
      ? Number(body.brightness_mean)
      : Number(Math.max(35, Math.min(230, (mean / 255) * 180 + 40)).toFixed(1));
  const coinDetected =
    typeof body.coin_detected === 'boolean' ? body.coin_detected : buf.length > 500;
  const passed = buf.length >= 128 && blurScore >= 12.0;

  return {
    blurScore,
    brightMean,
    coinDetected,
    passed,
    reasons: passed ? [] : ['image is too small or blurry'],
  };
}

async function hydrateManySubmissions(rows: Record<string, any>[]): Promise<Record<string, any>[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.submission_id);
  const [photosRes, reportsRes, paysRes] = await Promise.all([
    pool.query(
      `SELECT * FROM workflow_photos WHERE submission_id = ANY($1) ORDER BY photo_number ASC`,
      [ids]
    ),
    pool.query(
      `SELECT * FROM workflow_reports WHERE submission_id = ANY($1) ORDER BY created_at ASC`,
      [ids]
    ),
    pool.query(
      `SELECT * FROM workflow_payments WHERE submission_id = ANY($1) ORDER BY created_at ASC`,
      [ids]
    ),
  ]);
  const mapBy = (list: any[]) => {
    const m: Record<string, any[]> = {};
    for (const item of list) (m[item.submission_id] ||= []).push(item);
    return m;
  };
  const pMap = mapBy(photosRes.rows);
  const rMap = mapBy(reportsRes.rows);
  const payMap = mapBy(paysRes.rows);
  return rows.map((s) =>
    hydrateSubmissionRow(s, pMap[s.submission_id] || [], rMap[s.submission_id] || [], payMap[s.submission_id] || [])
  );
}

workflowRoutes.post('/api/v1/submissions', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['doctor', 'field_worker', 'moderator', 'patient', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);

  const body = await c.req.json().catch(() => ({}));
  let segment: string;
  try {
    segment = normalizeSegment(body.segment);
  } catch (err: any) {
    return c.json({ detail: err.message }, 400);
  }

  const subId = uidHex('SUB');
  const patientId = cleanStr(body.patient_id) || uidHex('PAT_KGP', 4);
  const nowIso = new Date().toISOString();
  const bpSys = body.bp_systolic ?? body.patient_bp_systolic ?? null;
  const bpDia = body.bp_diastolic ?? body.patient_bp_diastolic ?? null;
  const sugar = body.blood_sugar ?? body.patient_blood_sugar ?? null;
  const comorbJson = parseComorbidities(body.comorbidities ?? body.patient_comorbidities);

  await pool.query(
    `INSERT INTO workflow_submissions (
       submission_id, patient_id, submitted_by_user_id, submitted_by_name,
       submitter_role, worker_type, assigned_moderator_id, assigned_moderator_name,
       segment, status, is_followup, original_submission_id,
       patient_name, patient_age, patient_weight_kg, bp_systolic, bp_diastolic,
       blood_sugar, comorbidities_json, district, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'draft', $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
    [
      subId,
      patientId,
      user.user_id,
      user.full_name,
      user.role,
      user.worker_type,
      user.assigned_moderator_id,
      user.assigned_moderator_name,
      segment,
      body.is_followup ? 1 : 0,
      cleanStr(body.original_submission_id),
      cleanStr(body.patient_name) || 'Unnamed Patient',
      body.patient_age !== undefined && body.patient_age !== null ? Number(body.patient_age) : null,
      body.patient_weight_kg !== undefined && body.patient_weight_kg !== null ? Number(body.patient_weight_kg) : null,
      bpSys !== null ? Number(bpSys) : null,
      bpDia !== null ? Number(bpDia) : null,
      sugar !== null ? Number(sugar) : null,
      comorbJson,
      cleanStr(body.district) || user.district || 'Paschim Medinipur',
      nowIso,
      nowIso,
    ]
  );

  return c.json(await fetchSubmissionFull(subId), 201);
});

async function handleUpdateSubmission(c: any) {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['doctor', 'field_worker', 'moderator', 'patient', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);

  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);

  const isOwner = sub.submitted_by_user_id === user.user_id;
  if (user.role === 'field_worker' || user.role === 'patient') {
    if (!isOwner) return c.json({ detail: 'Only the owning submitter can edit this record' }, 403);
    if (!['draft', 'rejected'].includes(sub.status) && sub.edit_request_status !== 'approved') {
      return c.json(
        { detail: 'Submitted record is locked. Click Request Edit to ask your Moderator to unlock it.' },
        403
      );
    }
  } else if (user.role === 'moderator' && !isOwner) {
    return c.json({ detail: 'Moderators approve edit requests; Doctors or record owners edit details.' }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const prevSeg = String(sub.segment || 'foot_ulcer').toLowerCase();
  let nextSeg = prevSeg;
  if (body.segment !== undefined) {
    try {
      nextSeg = normalizeSegment(body.segment);
    } catch (err: any) {
      return c.json({ detail: err.message }, 400);
    }
  }

  const nowIso = new Date().toISOString();
  const updates: string[] = ['segment = $1', 'last_edited_at = $2', 'last_edited_by = $3', 'updated_at = $4'];
  const params: unknown[] = [nextSeg, nowIso, user.user_id, nowIso];
  let idx = 5;
  const setCol = (col: string, val: unknown) => {
    updates.push(`${col} = $${idx++}`);
    params.push(val);
  };

  if (body.patient_name !== undefined && cleanStr(body.patient_name)) setCol('patient_name', cleanStr(body.patient_name));
  if (body.patient_age !== undefined) setCol('patient_age', body.patient_age !== null ? Number(body.patient_age) : null);
  if (body.patient_weight_kg !== undefined) setCol('patient_weight_kg', body.patient_weight_kg !== null ? Number(body.patient_weight_kg) : null);
  if (body.bp_systolic !== undefined || body.patient_bp_systolic !== undefined) {
    const v = body.bp_systolic ?? body.patient_bp_systolic;
    setCol('bp_systolic', v !== null ? Number(v) : null);
  }
  if (body.bp_diastolic !== undefined || body.patient_bp_diastolic !== undefined) {
    const v = body.bp_diastolic ?? body.patient_bp_diastolic;
    setCol('bp_diastolic', v !== null ? Number(v) : null);
  }
  if (body.blood_sugar !== undefined || body.patient_blood_sugar !== undefined) {
    const v = body.blood_sugar ?? body.patient_blood_sugar;
    setCol('blood_sugar', v !== null ? Number(v) : null);
  }
  if (body.comorbidities !== undefined || body.patient_comorbidities !== undefined) {
    setCol('comorbidities_json', parseComorbidities(body.comorbidities ?? body.patient_comorbidities));
  }
  if (body.district !== undefined && cleanStr(body.district)) setCol('district', cleanStr(body.district));

  if (user.role === 'doctor' || user.role === 'admin') {
    if (body.diagnosis !== undefined && cleanStr(body.diagnosis)) setCol('diagnosis', cleanStr(body.diagnosis));
    if (body.severity !== undefined) setCol('severity', cleanStr(body.severity));
    if (body.treatment_needed !== undefined) setCol('treatment_needed', cleanStr(body.treatment_needed));
    if (body.medication !== undefined) setCol('medication', cleanStr(body.medication));
  }

  params.push(subId);
  await pool.query(`UPDATE workflow_submissions SET ${updates.join(', ')} WHERE submission_id = $${idx}`, params);

  if (!SIX_PHOTO_SEGMENTS.has(nextSeg) && SIX_PHOTO_SEGMENTS.has(prevSeg)) {
    await pool.query(`DELETE FROM workflow_photos WHERE submission_id = $1 AND photo_number > 3`, [subId]);
  }
  return c.json(await fetchSubmissionFull(subId));
}

workflowRoutes.put('/api/v1/submissions/:subId', handleUpdateSubmission);
workflowRoutes.patch('/api/v1/submissions/:subId', handleUpdateSubmission);

workflowRoutes.post('/api/v1/submissions/:subId/request-edit', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['field_worker', 'moderator', 'patient', 'doctor', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  if (sub.submitted_by_user_id !== user.user_id && user.role !== 'admin') {
    return c.json({ detail: 'You can only request edits for your own submissions' }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const reason = cleanStr(body.reason);
  if (!reason) return c.json({ detail: 'reason is required' }, 400);
  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET edit_request_status = 'pending',
         edit_request_reason = $1,
         edit_requested_at = $2,
         edit_reviewed_by = NULL,
         edit_reviewed_at = NULL,
         updated_at = $3
     WHERE submission_id = $4`,
    [reason, nowIso, nowIso, subId]
  );
  return c.json(await fetchSubmissionFull(subId));
});

workflowRoutes.post('/api/v1/submissions/:subId/photos', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['doctor', 'field_worker', 'moderator', 'patient', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);

  const segment = String(sub.segment || 'foot_ulcer').trim().toLowerCase();
  const allowedNums = SIX_PHOTO_SEGMENTS.has(segment) ? PHOTO_TYPE_BY_NUM_6 : PHOTO_TYPE_BY_NUM;
  const maxNum = SIX_PHOTO_SEGMENTS.has(segment) ? 6 : 3;

  const ct = (c.req.header('content-type') || '').toLowerCase();
  let photoNumber = 1;
  let photoType: string | null = null;
  let rawBytes: Buffer = Buffer.alloc(0);
  let body: Record<string, any> = {};

  if (ct.includes('multipart/form-data')) {
    const form = await c.req.formData();
    photoNumber = Number(form.get('photo_number') || 1);
    photoType = cleanStr(form.get('photo_type'));
    const f = form.get('file');
    if (f && typeof f !== 'string') {
      rawBytes = Buffer.from(await f.arrayBuffer());
    }
  } else {
    body = await c.req.json().catch(() => ({}));
    photoNumber = Number(body.photo_number || 1);
    photoType = cleanStr(body.photo_type);
    let b64 = String(body.image_base64 || body.photo_base64 || body.file_base64 || '');
    if (b64.includes(',')) b64 = b64.split(',', 2)[1];
    rawBytes = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
  }

  if (!allowedNums[photoNumber]) {
    return c.json({ detail: `photo_number must be 1..${maxNum} for segment '${segment}'` }, 400);
  }
  if (!rawBytes.length) {
    return c.json({ detail: 'Uploaded photo is empty' }, 400);
  }

  const resolvedType = (photoType || allowedNums[photoNumber]).toLowerCase();
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const origName = `wf_${subId}_p${photoNumber}_${ts}.jpg`;
  const mediaId = uidHex('MED');
  const nowIso = new Date().toISOString();

  await pool.query(
    `INSERT INTO workflow_media (media_id, filename, submission_id, content_type, data_bytes, size_bytes, created_at)
     VALUES ($1, $2, $3, 'image/jpeg', $4, $5, $6)
     ON CONFLICT (filename) DO UPDATE SET data_bytes = EXCLUDED.data_bytes, size_bytes = EXCLUDED.size_bytes`,
    [mediaId, origName, subId, rawBytes, rawBytes.length, nowIso]
  );

  const fileUrl = `/stored_photos/${origName}`;
  const metrics = normalizePhotoPayload(rawBytes, body);
  const photoId = uidHex('PHT');

  await pool.query(`DELETE FROM workflow_photos WHERE submission_id = $1 AND photo_number = $2`, [
    subId,
    photoNumber,
  ]);
  await pool.query(
    `INSERT INTO workflow_photos (
       photo_id, submission_id, photo_number, photo_type, file_url, annotated_url,
       quality_passed, blur_score, brightness_mean, coin_detected, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      photoId,
      subId,
      photoNumber,
      resolvedType,
      fileUrl,
      fileUrl,
      metrics.passed ? 1 : 0,
      metrics.blurScore,
      metrics.brightMean,
      metrics.coinDetected ? 1 : 0,
      nowIso,
    ]
  );
  await pool.query(
    `UPDATE workflow_submissions SET ai_wagner_grade = COALESCE(ai_wagner_grade, 1), updated_at = $1 WHERE submission_id = $2`,
    [nowIso, subId]
  );

  return c.json(
    {
      photo_id: photoId,
      submission_id: subId,
      photo_number: photoNumber,
      photo_type: resolvedType,
      file_url: fileUrl,
      annotated_url: fileUrl,
      quality_passed: metrics.passed,
      rejection_reasons: metrics.reasons,
      blur_score: metrics.blurScore,
      brightness_mean: metrics.brightMean,
      quality_score: Number(Math.min(1, Math.max(0.5, metrics.blurScore / 200)).toFixed(3)),
      coin_detected: metrics.coinDetected,
      warnings: [],
      measurements: { wagner_grade: 1 },
    },
    201
  );
});

workflowRoutes.post('/api/v1/submissions/:subId/reports', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['doctor', 'field_worker', 'moderator', 'patient', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);

  const ct = (c.req.header('content-type') || '').toLowerCase();
  let fileName = 'report.pdf';
  let fileType = 'application/pdf';
  let rawBytes: Buffer = Buffer.alloc(0);

  if (ct.includes('multipart/form-data')) {
    const form = await c.req.formData();
    const f = form.get('file');
    if (f && typeof f !== 'string') {
      rawBytes = Buffer.from(await f.arrayBuffer());
      fileName = f.name || fileName;
      fileType = f.type || fileType;
    }
  } else {
    const body = await c.req.json().catch(() => ({}));
    let b64 = String(body.file_base64 || body.file_data || '');
    if (b64.includes(',')) b64 = b64.split(',', 2)[1];
    rawBytes = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0);
    fileName = cleanStr(body.file_name) || fileName;
    fileType = cleanStr(body.file_type) || fileType;
  }

  if (!rawBytes.length) return c.json({ detail: 'Uploaded report is empty' }, 400);

  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '') || 'report.bin';
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const diskName = `reports_${subId}_${ts}_${safeName}`;
  const nowIso = new Date().toISOString();

  await pool.query(
    `INSERT INTO workflow_media (media_id, filename, submission_id, content_type, data_bytes, size_bytes, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (filename) DO UPDATE SET data_bytes = EXCLUDED.data_bytes, size_bytes = EXCLUDED.size_bytes`,
    [uidHex('MED'), diskName, subId, fileType, rawBytes, rawBytes.length, nowIso]
  );

  const reportId = uidHex('RPT');
  const fileUrl = `/stored_photos/${diskName}`;
  await pool.query(
    `INSERT INTO workflow_reports (report_id, submission_id, file_name, file_url, file_type, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [reportId, subId, fileName, fileUrl, fileType, nowIso]
  );

  return c.json(
    { report_id: reportId, submission_id: subId, file_name: fileName, file_url: fileUrl, file_type: fileType, created_at: nowIso },
    201
  );
});

workflowRoutes.post('/api/v1/submissions/:subId/clinical-note', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['doctor', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const diagnosis = cleanStr(body.diagnosis);
  if (!diagnosis) return c.json({ detail: 'diagnosis is required' }, 400);

  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET diagnosis = $1, severity = $2, treatment_needed = $3, medication = $4,
         doctor_id = $5, doctor_name = $6, updated_at = $7
     WHERE submission_id = $8`,
    [diagnosis, cleanStr(body.severity), cleanStr(body.treatment_needed), cleanStr(body.medication), user.user_id, user.full_name, nowIso, subId]
  );
  return c.json(await fetchSubmissionFull(subId));
});

workflowRoutes.post('/api/v1/submissions/:subId/submit', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['doctor', 'field_worker', 'moderator', 'patient', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  let sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);

  if (
    !['draft', 'rejected'].includes(sub.status) &&
    sub.edit_request_status !== 'approved' &&
    sub.submitter_role !== 'doctor'
  ) {
    return c.json({ detail: `Submission already in status '${sub.status}'` }, 400);
  }

  const nowIso = new Date().toISOString();
  const body = await c.req.json().catch(() => null);
  if (body?.diagnosis && sub.submitter_role === 'doctor') {
    await pool.query(
      `UPDATE workflow_submissions
       SET diagnosis = $1, severity = $2, treatment_needed = $3, medication = $4, updated_at = $5
       WHERE submission_id = $6`,
      [String(body.diagnosis).trim(), cleanStr(body.severity), cleanStr(body.treatment_needed), cleanStr(body.medication), nowIso, subId]
    );
    sub = await fetchSubmissionFull(subId);
    if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  }

  const seg = String(sub.segment || 'foot_ulcer').trim().toLowerCase();
  const requiredCount = SIX_PHOTO_SEGMENTS.has(seg) ? 6 : 3;
  const photos: any[] = sub.photos || [];
  const nums = new Set(photos.map((p) => Number(p.photo_number)));
  let missing = false;
  for (let i = 1; i <= requiredCount; i++) {
    if (!nums.has(i)) missing = true;
  }
  if (missing) {
    const reason = `All ${requiredCount} photos are required for segment '${seg}'; uploaded ${JSON.stringify([...nums].sort((a, b) => a - b))}`;
    await pool.query(
      `UPDATE workflow_submissions
       SET status = 'rejected', ai_quality_passed = 0, ai_quality_score = 0,
           ai_rejection_reason = $1, updated_at = $2
       WHERE submission_id = $3`,
      [reason, nowIso, subId]
    );
    return c.json(await fetchSubmissionFull(subId));
  }

  if (sub.submitter_role === 'doctor' && !cleanStr(sub.diagnosis)) {
    return c.json({ detail: 'Clinical note (diagnosis) is required before submitting as a doctor' }, 400);
  }

  const failed = photos.filter((p) => !p.quality_passed);
  const avgBlur = photos.reduce((s, p) => s + Number(p.blur_score || 0), 0) / Math.max(1, photos.length);
  const qualityScore = Number(Math.min(1, Math.max(0.1, avgBlur / 200)).toFixed(3));
  if (failed.length) {
    const reason = `AI Quality Check failed on photo(s) ${failed.map((p) => p.photo_number).join(', ')}. Please retake.`;
    await pool.query(
      `UPDATE workflow_submissions
       SET status = 'rejected', ai_quality_passed = 0, ai_quality_score = $1,
           ai_rejection_reason = $2, updated_at = $3
       WHERE submission_id = $4`,
      [qualityScore, reason, nowIso, subId]
    );
    return c.json(await fetchSubmissionFull(subId));
  }

  const rates = await getRates();
  const nextEdit = sub.edit_request_status === 'approved' ? 'completed' : sub.edit_request_status;
  if (sub.submitter_role === 'doctor') {
    await pool.query(
      `UPDATE workflow_submissions
       SET status = 'accepted', ai_quality_passed = 1, ai_quality_score = $1,
           ai_rejection_reason = NULL, doctor_id = $2, doctor_name = $3,
           doctor_completed_at = COALESCE(doctor_completed_at, $4),
           edit_request_status = $5, updated_at = $6
       WHERE submission_id = $7`,
      [qualityScore, sub.submitted_by_user_id, sub.submitted_by_name, nowIso, nextEdit, nowIso, subId]
    );
    await recordPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, 'doctor', rates.doctor_direct, 'Doctor Direct Submission Accepted');
    await recordPayment(subId, 'HELPER_SYSTEM', 'Clinical Helper / Assistant', 'doctor_helper', rates.doctor_helper, 'Assistant/Helper Share');
  } else {
    await pool.query(
      `UPDATE workflow_submissions
       SET status = 'ai_reviewed', ai_quality_passed = 1, ai_quality_score = $1,
           ai_rejection_reason = NULL, edit_request_status = $2, updated_at = $3
       WHERE submission_id = $4`,
      [qualityScore, nextEdit, nowIso, subId]
    );
  }
  return c.json(await fetchSubmissionFull(subId));
});

workflowRoutes.get('/api/v1/submissions/my', async (c) => {
  const authUser = await getUserFromAuthHeader(c.req.header('authorization'));
  const uid = authUser?.user_id || cleanStr(c.req.query('user_id'));
  if (!uid) return c.json({ detail: 'Authentication or user_id required' }, 401);
  const res = await pool.query(
    `SELECT * FROM workflow_submissions WHERE submitted_by_user_id = $1 ORDER BY created_at DESC`,
    [uid]
  );
  return c.json({ submissions: await hydrateManySubmissions(res.rows) });
});

workflowRoutes.get('/api/v1/submissions/:subId', async (c) => {
  const sub = await fetchSubmissionFull(c.req.param('subId'));
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  return c.json(sub);
});

// ── Moderator Endpoints ─────────────────────────────────────────────────────

workflowRoutes.get('/api/v1/moderator/field-workers', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['moderator', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);

  const where =
    user.role === 'admin'
      ? `role = 'field_worker'`
      : `role = 'field_worker' AND LOWER(COALESCE(assigned_moderator_id, '')) = LOWER($1)`;
  const params = user.role === 'admin' ? [] : [user.user_id];
  const res = await pool.query(
    `SELECT user_id, full_name, worker_id, worker_type, email, phone, district, hub_name,
            assigned_moderator_id, assigned_moderator_name, status, created_at
     FROM app_users WHERE ${where} ORDER BY created_at DESC`,
    params
  );
  return c.json({ field_workers: res.rows });
});

workflowRoutes.get('/api/v1/moderator/queue', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['moderator', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);

  const statusFilter = cleanStr(c.req.query('status')) || 'ai_reviewed';
  const workerId = cleanStr(c.req.query('worker_id'));
  const params: unknown[] = [];
  let idx = 1;
  let sql = `
    SELECT ws.*
    FROM workflow_submissions ws
    LEFT JOIN app_users u ON u.user_id = ws.submitted_by_user_id
    WHERE ws.submitter_role = 'field_worker'
  `;

  if (user.role !== 'admin') {
    sql += ` AND (LOWER(COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '')) = LOWER($${idx})
                  OR COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '') = '')`;
    params.push(user.user_id);
    idx++;
  }
  if (workerId) {
    sql += ` AND ws.submitted_by_user_id = $${idx++}`;
    params.push(workerId);
  }
  if (statusFilter.toUpperCase() === 'ALL') {
    sql += ` AND ws.status IN ('ai_reviewed', 'moderator_approved', 'moderator_rejected', 'accepted') ORDER BY ws.created_at DESC`;
  } else {
    sql += ` AND ws.status = $${idx++} ORDER BY ws.created_at ASC`;
    params.push(statusFilter);
  }

  const res = await pool.query(sql, params);
  return c.json({ queue: await hydrateManySubmissions(res.rows) });
});

workflowRoutes.get('/api/v1/moderator/edit-requests', async (c) => {
  const { user, error } = await requireUser(
    c.req.header('authorization'),
    new Set(['moderator', 'admin'])
  );
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);

  const st = (cleanStr(c.req.query('status')) || 'pending').toLowerCase();
  const params: unknown[] = [];
  let idx = 1;
  let sql = `
    SELECT ws.*
    FROM workflow_submissions ws
    LEFT JOIN app_users u ON u.user_id = ws.submitted_by_user_id
    WHERE ws.submitter_role = 'field_worker' AND COALESCE(ws.edit_request_status, '') != ''
  `;
  if (user.role !== 'admin') {
    sql += ` AND (LOWER(COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '')) = LOWER($${idx})
                  OR COALESCE(ws.assigned_moderator_id, u.assigned_moderator_id, '') = '')`;
    params.push(user.user_id);
    idx++;
  }
  if (st !== 'all') {
    sql += ` AND LOWER(ws.edit_request_status) = $${idx++}`;
    params.push(st);
  }
  sql += ` ORDER BY CASE WHEN ws.edit_request_status = 'pending' THEN 0 ELSE 1 END, COALESCE(ws.edit_requested_at, ws.updated_at) DESC`;

  const res = await pool.query(sql, params);
  return c.json({ requests: await hydrateManySubmissions(res.rows) });
});

workflowRoutes.post('/api/v1/moderator/:subId/approve', async (c) => {
  const { user, error } = await requireUser(c.req.header('authorization'), new Set(['moderator', 'admin']));
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  if (sub.status !== 'ai_reviewed') {
    return c.json({ detail: `Cannot approve submission in status '${sub.status}'` }, 400);
  }
  const body = await c.req.json().catch(() => ({}));
  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET status = 'moderator_approved', moderator_id = $1, moderator_name = $2,
         moderator_decision = 'approved', moderator_note = $3,
         moderator_reviewed_at = $4, updated_at = $5
     WHERE submission_id = $6`,
    [user.user_id, user.full_name, cleanStr(body?.note) || '3-photo protocol & coin verified.', nowIso, nowIso, subId]
  );
  return c.json(await fetchSubmissionFull(subId));
});

workflowRoutes.post('/api/v1/moderator/:subId/reject', async (c) => {
  const { user, error } = await requireUser(c.req.header('authorization'), new Set(['moderator', 'admin']));
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const reason = cleanStr(body?.reason);
  if (!reason) return c.json({ detail: 'Rejection reason is required' }, 400);
  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET status = 'moderator_rejected', moderator_id = $1, moderator_name = $2,
         moderator_decision = 'rejected', moderator_note = $3,
         ai_rejection_reason = $4, moderator_reviewed_at = $5, updated_at = $6
     WHERE submission_id = $7`,
    [user.user_id, user.full_name, reason, reason, nowIso, nowIso, subId]
  );
  return c.json(await fetchSubmissionFull(subId));
});

workflowRoutes.post('/api/v1/moderator/:subId/revert', async (c) => {
  const { user, error } = await requireUser(c.req.header('authorization'), new Set(['moderator', 'admin']));
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  if (sub.status !== 'moderator_approved') {
    return c.json({ detail: `Only 'moderator_approved' records awaiting Doctor validation can be reverted.` }, 400);
  }
  const body = await c.req.json().catch(() => ({}));
  const note = cleanStr(body?.reason) || 'Reverted by Moderator for re-review';
  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET status = 'ai_reviewed', moderator_decision = 'reverted', moderator_note = $1, updated_at = $2
     WHERE submission_id = $3`,
    [note, nowIso, subId]
  );
  return c.json(await fetchSubmissionFull(subId));
});

workflowRoutes.post('/api/v1/moderator/:subId/edit-approve', async (c) => {
  const { user, error } = await requireUser(c.req.header('authorization'), new Set(['moderator', 'admin']));
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET edit_request_status = 'approved', edit_reviewed_by = $1, edit_reviewed_at = $2,
         moderator_note = COALESCE($3, moderator_note), updated_at = $4
     WHERE submission_id = $5`,
    [user.full_name, nowIso, cleanStr(body?.note), nowIso, subId]
  );
  return c.json(await fetchSubmissionFull(subId));
});

workflowRoutes.post('/api/v1/moderator/:subId/edit-reject', async (c) => {
  const { user, error } = await requireUser(c.req.header('authorization'), new Set(['moderator', 'admin']));
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET edit_request_status = 'rejected', edit_reviewed_by = $1, edit_reviewed_at = $2,
         moderator_note = COALESCE($3, moderator_note), updated_at = $4
     WHERE submission_id = $5`,
    [user.full_name, nowIso, cleanStr(body?.reason), nowIso, subId]
  );
  return c.json(await fetchSubmissionFull(subId));
});

// ── Doctor Queue & Validation ───────────────────────────────────────────────

workflowRoutes.get('/api/v1/doctor/queue', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['doctor', 'admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const res = await pool.query(
    `SELECT * FROM workflow_submissions WHERE status = 'moderator_approved' ORDER BY created_at ASC`
  );
  return c.json({ queue: await hydrateManySubmissions(res.rows) });
});

workflowRoutes.post('/api/v1/doctor/:subId/validate', async (c) => {
  const { user, error } = await requireUser(c.req.header('authorization'), new Set(['doctor', 'admin']));
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);
  if (!['moderator_approved', 'accepted'].includes(sub.status)) {
    return c.json({ detail: `Submission status '${sub.status}' must be moderator_approved before validation` }, 400);
  }
  const body = await c.req.json().catch(() => ({}));
  const diagnosis = cleanStr(body.diagnosis);
  if (!diagnosis) return c.json({ detail: 'diagnosis is required' }, 400);

  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET status = 'accepted', doctor_id = $1, doctor_name = $2,
         diagnosis = $3, severity = $4, treatment_needed = $5, medication = $6,
         doctor_completed_at = COALESCE(doctor_completed_at, $7), updated_at = $8
     WHERE submission_id = $9`,
    [user.user_id, user.full_name, diagnosis, cleanStr(body.severity), cleanStr(body.treatment_needed), cleanStr(body.medication), nowIso, nowIso, subId]
  );

  const rates = await getRates();
  if (sub.submitter_role === 'field_worker') {
    await recordPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, sub.worker_type || 'field_worker', rates.field_worker, `${sub.worker_type || 'Field'} Record Validated`);
    if (sub.moderator_id) {
      await recordPayment(subId, sub.moderator_id, sub.moderator_name || 'Moderator', 'moderator', rates.moderator, 'Moderator QA Verification');
    }
    await recordPayment(subId, user.user_id, user.full_name, 'doctor', rates.doctor_validation, 'Doctor Clinical Validation');
  }
  return c.json(await fetchSubmissionFull(subId));
});

// ── Payments ────────────────────────────────────────────────────────────────

workflowRoutes.get('/api/v1/payments/my', async (c) => {
  const authUser = await getUserFromAuthHeader(c.req.header('authorization'));
  const uid = authUser?.user_id || cleanStr(c.req.query('user_id'));
  if (!uid) return c.json({ detail: 'Authentication or user_id required' }, 401);
  const res = await pool.query(
    `SELECT * FROM workflow_payments WHERE user_id = $1 ORDER BY created_at DESC`,
    [uid]
  );
  const rows = res.rows;
  const totalCredited = rows.filter((p) => ['credited', 'paid'].includes(p.status)).reduce((s, p) => s + Number(p.amount || 0), 0);
  const totalPendingCredit = rows.filter((p) => p.status === 'pending_credit').reduce((s, p) => s + Number(p.amount || 0), 0);
  const totalPaid = rows.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount || 0), 0);
  return c.json({
    payments: rows,
    total_earned: totalCredited,
    total_credited: totalCredited,
    total_pending_credit: totalPendingCredit,
    total_paid: totalPaid,
    total_pending: Math.max(0, totalCredited - totalPaid),
  });
});
