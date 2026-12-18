import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { ensureSchema, pool } from './db';
import { authRoutes } from './routes/auth';
import { workflowRoutes } from './routes/submissions';
import { adminRoutes } from './routes/admin';

const app = new Hono();

app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  })
);

app.use('*', async (_c, next) => {
  await ensureSchema();
  await next();
});

app.get('/', (c) =>
  c.json({
    status: 'ok',
    service: 'diabetescare-ai-neon-api',
    database: 'postgresql',
  })
);

app.get('/health', async (c) => {
  let dbConnected = false;
  let dbError: string | undefined;
  try {
    await pool.query('SELECT 1');
    dbConnected = true;
  } catch (err: any) {
    dbError = err?.message || 'Database ping failed';
  }
  return c.json({
    status: dbConnected ? 'ok' : 'degraded',
    service: 'diabetescare-ai-neon-api',
    runtime: 'neon-functions-nodejs',
    database: {
      backend: 'postgresql',
      pooled: true,
      connected: dbConnected,
      ...(dbError ? { error: dbError } : {}),
    },
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/v1/storage/status', async (c) => {
  const [usersRes, subsRes, photosRes, mediaRes] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS cnt FROM app_users`),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM workflow_submissions`),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM workflow_photos`),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM workflow_media`),
  ]);
  return c.json({
    databases: {
      postgresql_primary: {
        backend: 'postgresql',
        workflow_users: usersRes.rows[0]?.cnt ?? 0,
        workflow_submissions: subsRes.rows[0]?.cnt ?? 0,
        workflow_photos: photosRes.rows[0]?.cnt ?? 0,
        workflow_media_blobs: mediaRes.rows[0]?.cnt ?? 0,
      },
    },
  });
});

app.get('/stored_photos/:filename', async (c) => {
  const name = (c.req.param('filename') || '').split('/').pop() || '';
  if (!name) return c.json({ detail: 'Media file not found' }, 404);
  const res = await pool.query(
    `SELECT content_type, data_bytes FROM workflow_media WHERE filename = $1 LIMIT 1`,
    [name]
  );
  const row = res.rows[0];
  if (!row || !row.data_bytes) return c.json({ detail: 'Media file not found' }, 404);
  const bytes = Buffer.isBuffer(row.data_bytes) ? row.data_bytes : Buffer.from(row.data_bytes);
  return c.body(bytes, 200, {
    'Content-Type': row.content_type || 'application/octet-stream',
    'Cache-Control': 'public, max-age=86400',
  });
});

// Live Clinical Dashboard readbacks backed directly by Neon PostgreSQL
app.get('/api/v1/doctors/me/patients', async (c) => {
  const res = await pool.query(
    `SELECT * FROM workflow_submissions ORDER BY updated_at DESC LIMIT 100`
  );
  return c.json({
    status: 'success',
    data: {
      patients: res.rows.map((s) => ({
        patient_id: s.patient_id,
        id: s.patient_id,
        full_name: s.patient_name || s.patient_id,
        name: s.patient_name || s.patient_id,
        age: s.patient_age,
        district: s.district || 'Paschim Medinipur',
        bp_systolic: s.bp_systolic,
        bp_diastolic: s.bp_diastolic,
        blood_sugar: s.blood_sugar,
        wagner_grade: s.ai_wagner_grade || 1,
        risk_level: Number(s.ai_wagner_grade || 1) >= 2 ? 'HIGH' : 'MEDIUM',
        status: s.status,
        diagnosis: s.diagnosis,
        last_visit: (s.updated_at || s.created_at || '').slice(0, 10),
      })),
    },
  });
});

app.get('/api/v1/doctors/me/stats', async (c) => {
  const [subsRes, docRes] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'accepted')::int AS accepted, COUNT(*) FILTER (WHERE status = 'moderator_approved')::int AS pending_doc FROM workflow_submissions`),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM app_users WHERE role = 'field_worker' AND status = 'active'`),
  ]);
  const s = subsRes.rows[0] || {};
  return c.json({
    status: 'success',
    data: {
      total_patients: s.total || 0,
      high_risk_alerts: s.pending_doc || 0,
      pending_teleconsults: s.pending_doc || 0,
      healed_cases: s.accepted || 0,
      active_sessions: docRes.rows[0]?.cnt || 0,
    },
  });
});

app.get('/api/v1/asha/workers', async (c) => {
  const res = await pool.query(
    `SELECT user_id, full_name, worker_id, worker_type, district, hub_name, status, assigned_moderator_name
     FROM app_users WHERE role = 'field_worker' ORDER BY created_at DESC`
  );
  return c.json({ status: 'success', data: { workers: res.rows } });
});

app.route('/', authRoutes);
app.route('/', workflowRoutes);
app.route('/', adminRoutes);

app.onError((err, c) => {
  console.error('[NEON_API_ERROR]', err);
  return c.json({ detail: err?.message || 'Internal server error' }, 500);
});

export default app;
