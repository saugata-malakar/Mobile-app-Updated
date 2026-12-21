import { Hono } from 'hono';
import {
  cleanStr,
  DEFAULT_RATES,
  fetchSubmissionFull,
  getRates,
  hashPassword,
  hydrateSubmissionRow,
  pool,
  recordPayment,
  serializeUser,
  uidHex,
} from '../db';
import { requireUser } from './auth';

export const adminRoutes = new Hono();

adminRoutes.get('/api/v1/admin/stats', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const [usersRes, subsRes, todayRes, payRes, totalPayRes] = await Promise.all([
    pool.query(`SELECT role, status, COUNT(*)::int AS cnt FROM app_users GROUP BY role, status`),
    pool.query(`SELECT status, COUNT(*)::int AS cnt FROM workflow_submissions GROUP BY status`),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM workflow_submissions WHERE created_at LIKE $1`, [
      `${todayPrefix}%`,
    ]),
    pool.query(`SELECT role, COALESCE(SUM(amount), 0)::float AS total FROM workflow_payments GROUP BY role`),
    pool.query(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM workflow_payments`),
  ]);

  let totalUsers = 0;
  let pendingUsers = 0;
  const usersByRole: Record<string, number> = {};
  for (const r of usersRes.rows) {
    const cnt = Number(r.cnt);
    totalUsers += cnt;
    usersByRole[r.role] = (usersByRole[r.role] || 0) + cnt;
    if (r.status === 'pending') pendingUsers += cnt;
  }

  let totalSubmissions = 0;
  const subsByStatus: Record<string, number> = {};
  for (const r of subsRes.rows) {
    const cnt = Number(r.cnt);
    totalSubmissions += cnt;
    subsByStatus[r.status] = cnt;
  }

  const payoutsByRole: Record<string, number> = {};
  for (const r of payRes.rows) {
    payoutsByRole[r.role] = Number(r.total);
  }

  return c.json({
    total_users: totalUsers,
    pending_users: pendingUsers,
    users_by_role: usersByRole,
    total_submissions: totalSubmissions,
    today_submissions: Number(todayRes.rows[0]?.cnt || 0),
    pending_ai: subsByStatus.draft || 0,
    pending_moderator: subsByStatus.ai_reviewed || 0,
    pending_doctor: subsByStatus.moderator_approved || 0,
    accepted_count: subsByStatus.accepted || 0,
    rejected_count: (subsByStatus.rejected || 0) + (subsByStatus.moderator_rejected || 0),
    total_payouts: Number(totalPayRes.rows[0]?.total || 0),
    payouts_by_role: payoutsByRole,
    submissions_by_status: subsByStatus,
  });
});

adminRoutes.get('/api/v1/admin/users', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);

  const role = cleanStr(c.req.query('role'));
  const status = cleanStr(c.req.query('status'));
  const search = cleanStr(c.req.query('search'));

  const conds: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  if (role && role.toUpperCase() !== 'ALL') {
    conds.push(`role = $${idx++}`);
    params.push(role.toLowerCase());
  }
  if (status && status.toUpperCase() !== 'ALL') {
    conds.push(`status = $${idx++}`);
    params.push(status.toLowerCase());
  }
  if (search) {
    const p = `$${idx++}`;
    params.push(`%${search}%`);
    conds.push(
      `(COALESCE(full_name, '') ILIKE ${p} OR COALESCE(email, '') ILIKE ${p}
        OR COALESCE(phone, '') ILIKE ${p} OR COALESCE(username, '') ILIKE ${p}
        OR COALESCE(worker_id, '') ILIKE ${p} OR COALESCE(district, '') ILIKE ${p})`
    );
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await pool.query(
    `SELECT * FROM app_users ${where}
     ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC`,
    params
  );
  return c.json({ users: res.rows.map(serializeUser) });
});

async function patchAdminUser(userId: string, body: Record<string, any>) {
  const curRes = await pool.query(`SELECT * FROM app_users WHERE user_id = $1 LIMIT 1`, [userId]);
  if (!curRes.rows[0]) return null;

  const updates: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  const setCol = (col: string, val: unknown) => {
    updates.push(`${col} = $${idx++}`);
    params.push(val);
  };

  if (body.status !== undefined) setCol('status', String(body.status).trim().toLowerCase());
  if (body.role !== undefined) setCol('role', String(body.role).trim().toLowerCase());
  if (body.district !== undefined) setCol('district', cleanStr(body.district));
  if (body.hub_name !== undefined) setCol('hub_name', cleanStr(body.hub_name));
  const rawPw = body.new_password ?? body.password;
  if (rawPw !== undefined && String(rawPw).length > 0) {
    if (String(rawPw).length < 4) {
      throw new Error('Password must be at least 4 characters');
    }
    setCol('password_hash', hashPassword(String(rawPw)));
  }
  if (body.worker_type !== undefined) {
    setCol('worker_type', cleanStr(body.worker_type)?.toUpperCase() ?? null);
  }
  if (body.assigned_moderator_id !== undefined) {
    const modId = cleanStr(body.assigned_moderator_id);
    if (modId) {
      const modRes = await pool.query(
        `SELECT user_id, full_name FROM app_users WHERE LOWER(user_id) = LOWER($1) AND role = 'moderator' LIMIT 1`,
        [modId]
      );
      if (!modRes.rows[0]) throw new Error('Selected Moderator was not found');
      setCol('assigned_moderator_id', modRes.rows[0].user_id);
      setCol('assigned_moderator_name', modRes.rows[0].full_name);
    } else {
      setCol('assigned_moderator_id', null);
      setCol('assigned_moderator_name', null);
    }
  }

  if (updates.length) {
    params.push(userId);
    await pool.query(
      `UPDATE app_users SET ${updates.join(', ')} WHERE user_id = $${idx}`,
      params
    );
  }
  const updated = await pool.query(`SELECT * FROM app_users WHERE user_id = $1 LIMIT 1`, [userId]);
  return updated.rows[0] ? serializeUser(updated.rows[0]) : null;
}

adminRoutes.patch('/api/v1/admin/users/:userId', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const body = await c.req.json().catch(() => ({}));
  try {
    const user = await patchAdminUser(c.req.param('userId'), body);
    if (!user) return c.json({ detail: 'User not found' }, 404);
    return c.json({ user });
  } catch (err: any) {
    return c.json({ detail: err.message }, 400);
  }
});

adminRoutes.post('/api/v1/admin/users/:userId/approve', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const user = await patchAdminUser(c.req.param('userId'), { status: 'active' });
  if (!user) return c.json({ detail: 'User not found' }, 404);
  return c.json({ user });
});

adminRoutes.post('/api/v1/admin/users/:userId/reject', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const user = await patchAdminUser(c.req.param('userId'), { status: 'rejected' });
  if (!user) return c.json({ detail: 'User not found' }, 404);
  return c.json({ user });
});

adminRoutes.get('/api/v1/admin/submissions', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);

  const status = cleanStr(c.req.query('status'));
  const role = cleanStr(c.req.query('role'));
  const search = cleanStr(c.req.query('search'));
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') || 100)));

  const conds: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  if (status && status.toUpperCase() !== 'ALL') {
    conds.push(`status = $${idx++}`);
    params.push(status.toLowerCase());
  }
  if (role && role.toUpperCase() !== 'ALL') {
    conds.push(`submitter_role = $${idx++}`);
    params.push(role.toLowerCase());
  }
  if (search) {
    const p = `$${idx++}`;
    params.push(`%${search}%`);
    conds.push(
      `(COALESCE(patient_id, '') ILIKE ${p} OR COALESCE(patient_name, '') ILIKE ${p} OR COALESCE(submitted_by_name, '') ILIKE ${p})`
    );
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit);

  const subRes = await pool.query(
    `SELECT * FROM workflow_submissions ${where} ORDER BY created_at DESC LIMIT $${idx}`,
    params
  );
  const ids = subRes.rows.map((r) => r.submission_id);
  const [photosRes, reportsRes, paysRes] = ids.length
    ? await Promise.all([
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
      ])
    : [{ rows: [] }, { rows: [] }, { rows: [] }];

  const mapBy = (rows: any[]) => {
    const m: Record<string, any[]> = {};
    for (const r of rows) (m[r.submission_id] ||= []).push(r);
    return m;
  };
  const pMap = mapBy(photosRes.rows);
  const rMap = mapBy(reportsRes.rows);
  const payMap = mapBy(paysRes.rows);

  return c.json({
    submissions: subRes.rows.map((s) =>
      hydrateSubmissionRow(s, pMap[s.submission_id] || [], rMap[s.submission_id] || [], payMap[s.submission_id] || [])
    ),
  });
});

adminRoutes.post('/api/v1/admin/submissions/:subId/override', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const subId = c.req.param('subId');
  const sub = await fetchSubmissionFull(subId);
  if (!sub) return c.json({ detail: 'Submission not found' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const targetStatus = String(body.decision || body.status || '').trim().toLowerCase();
  if (!['accepted', 'rejected'].includes(targetStatus)) {
    return c.json({ detail: "status must be 'accepted' or 'rejected'" }, 400);
  }
  const nowIso = new Date().toISOString();
  await pool.query(
    `UPDATE workflow_submissions
     SET status = $1,
         ai_rejection_reason = $2,
         moderator_note = COALESCE($3, moderator_note),
         updated_at = $4
     WHERE submission_id = $5`,
    [
      targetStatus,
      targetStatus === 'rejected' ? cleanStr(body.reason) || 'Rejected by Admin override' : null,
      cleanStr(body.reason),
      nowIso,
      subId,
    ]
  );

  if (targetStatus === 'accepted') {
    const rates = await getRates();
    if (sub.submitter_role === 'doctor') {
      await recordPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, 'doctor', rates.doctor_direct, 'Doctor Submission (Admin Override)');
    } else {
      await recordPayment(subId, sub.submitted_by_user_id, sub.submitted_by_name, sub.worker_type || 'field_worker', rates.field_worker, 'Field Worker Submission (Admin Override)');
    }
  }
  return c.json(await fetchSubmissionFull(subId));
});

adminRoutes.get('/api/v1/admin/payments', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);

  const status = cleanStr(c.req.query('status'));
  const role = cleanStr(c.req.query('role'));
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') || 100)));
  const conds: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  if (status && status.toUpperCase() !== 'ALL') {
    conds.push(`status = $${idx++}`);
    params.push(status.toLowerCase());
  }
  if (role && role.toUpperCase() !== 'ALL') {
    conds.push(`role = $${idx++}`);
    params.push(role.toLowerCase());
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit);

  const res = await pool.query(
    `SELECT * FROM workflow_payments ${where} ORDER BY created_at DESC LIMIT $${idx}`,
    params
  );
  const totalAmount = res.rows.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  return c.json({ payments: res.rows, total_amount: totalAmount });
});

adminRoutes.post('/api/v1/admin/payments/:paymentId/credit', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const paymentId = c.req.param('paymentId');
  const res = await pool.query(
    `UPDATE workflow_payments SET status = 'credited' WHERE payment_id = $1 RETURNING *`,
    [paymentId]
  );
  if (!res.rows[0]) return c.json({ detail: 'Payment not found' }, 404);
  return c.json({ payment: res.rows[0] });
});

adminRoutes.post('/api/v1/admin/payments/manual', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const body = await c.req.json().catch(() => ({}));
  const uid = cleanStr(body.user_id);
  const amount = Number(body.amount);
  if (!uid || !Number.isFinite(amount) || amount <= 0) {
    return c.json({ detail: 'Valid user_id and positive amount required' }, 400);
  }
  const uRes = await pool.query(
    `SELECT user_id, full_name, role FROM app_users WHERE LOWER(user_id) = LOWER($1) LIMIT 1`,
    [uid]
  );
  if (!uRes.rows[0]) return c.json({ detail: 'Target user not found' }, 404);
  const target = uRes.rows[0];
  const st = ['credited', 'paid', 'pending_credit'].includes(String(body.status || 'credited').toLowerCase())
    ? String(body.status || 'credited').toLowerCase()
    : 'credited';
  const nowIso = new Date().toISOString();
  const paymentId = uidHex('PAY');
  const inserted = await pool.query(
    `INSERT INTO workflow_payments (
       payment_id, submission_id, user_id, user_name, role,
       amount, description, status, created_at, paid_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [
      paymentId,
      cleanStr(body.submission_id),
      target.user_id,
      target.full_name,
      cleanStr(body.role) || target.role,
      amount,
      cleanStr(body.description) || 'Manual Admin Credit',
      st,
      nowIso,
      st === 'paid' ? nowIso : null,
    ]
  );
  return c.json({ payment: inserted.rows[0] }, 201);
});

adminRoutes.post('/api/v1/admin/payments/:paymentId/mark-paid', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const res = await pool.query(
    `UPDATE workflow_payments SET status = 'paid', paid_at = $1 WHERE payment_id = $2 RETURNING *`,
    [new Date().toISOString(), c.req.param('paymentId')]
  );
  if (!res.rows[0]) return c.json({ detail: 'Payment not found' }, 404);
  return c.json({ payment: res.rows[0] });
});

adminRoutes.get('/api/v1/admin/rates', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  return c.json({ rates: await getRates() });
});

adminRoutes.put('/api/v1/admin/rates', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const body = await c.req.json().catch(() => ({}));
  for (const [k, v] of Object.entries(body || {})) {
    if (k in DEFAULT_RATES && Number.isFinite(Number(v))) {
      await pool.query(
        `INSERT INTO workflow_rates (role, amount) VALUES ($1, $2)
         ON CONFLICT (role) DO UPDATE SET amount = EXCLUDED.amount`,
        [k, Number(v)]
      );
    }
  }
  return c.json({ rates: await getRates() });
});

adminRoutes.get('/api/v1/admin/export', async (c) => {
  const { error } = await requireUser(c.req.header('authorization'), new Set(['admin']));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  const format = String(c.req.query('format') || 'json').trim().toLowerCase();

  const [usersRes, subsRes, photosRes, reportsRes, paysRes, mediaRes, rates] = await Promise.all([
    pool.query(`SELECT * FROM app_users ORDER BY created_at DESC`),
    pool.query(`SELECT * FROM workflow_submissions ORDER BY created_at DESC`),
    pool.query(`SELECT * FROM workflow_photos ORDER BY photo_number ASC`),
    pool.query(`SELECT * FROM workflow_reports ORDER BY created_at ASC`),
    pool.query(`SELECT * FROM workflow_payments ORDER BY created_at DESC`),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM workflow_media`),
    getRates(),
  ]);

  const mapBy = (rows: any[]) => {
    const m: Record<string, any[]> = {};
    for (const r of rows) (m[r.submission_id] ||= []).push(r);
    return m;
  };
  const pMap = mapBy(photosRes.rows);
  const rMap = mapBy(reportsRes.rows);
  const payMap = mapBy(paysRes.rows);
  const submissions = subsRes.rows.map((s) =>
    hydrateSubmissionRow(s, pMap[s.submission_id] || [], rMap[s.submission_id] || [], payMap[s.submission_id] || [])
  );

  if (format === 'csv') {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const cols = [
      'submission_id', 'patient_id', 'patient_name', 'patient_age', 'patient_weight_kg',
      'bp_systolic', 'bp_diastolic', 'blood_sugar', 'segment', 'comorbidities',
      'district', 'status', 'submitter_role', 'submitted_by_name', 'assigned_moderator_name',
      'photo_count', 'photo_urls', 'ai_quality_passed', 'ai_quality_score', 'ai_wagner_grade',
      'diagnosis', 'severity', 'treatment_needed', 'medication', 'doctor_name', 'created_at', 'updated_at',
    ];
    const lines = [cols.join(',')];
    for (const s of submissions) {
      lines.push(
        [
          s.submission_id, s.patient_id, s.patient_name, s.patient_age, s.patient_weight_kg,
          s.bp_systolic, s.bp_diastolic, s.blood_sugar, s.segment, (s.comorbidities || []).join('; '),
          s.district, s.status, s.submitter_role, s.submitted_by_name, s.assigned_moderator_name,
          s.photo_count, (s.photos || []).map((p: any) => p.file_url || '').join(' | '),
          s.ai_quality_passed, s.ai_quality_score, s.ai_wagner_grade,
          s.diagnosis, s.severity, s.treatment_needed, s.medication, s.doctor_name, s.created_at, s.updated_at,
        ]
          .map(esc)
          .join(',')
      );
    }
    return c.body(lines.join('\n'), 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="arogya_nidaan_clinical_export.csv"',
    });
  }

  return c.json({
    exported_at: new Date().toISOString(),
    database_backend: 'postgresql',
    summary: {
      users_count: usersRes.rows.length,
      submissions_count: submissions.length,
      photos_count: photosRes.rows.length,
      reports_count: reportsRes.rows.length,
      media_blobs_count: Number(mediaRes.rows[0]?.cnt || 0),
      payments_count: paysRes.rows.length,
    },
    users: usersRes.rows.map(serializeUser),
    submissions,
    payments: paysRes.rows,
    rates,
  });
});
