import crypto from 'node:crypto';
import { Pool } from 'pg';
import { attachDatabasePool } from '@neon/functions';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
});
attachDatabasePool(pool);

export const SECRET_KEY =
  process.env.SECRET_KEY || 'diabetescare-dev-secret-change-in-prod';

export const DEFAULT_RATES: Record<string, number> = {
  doctor_direct: 80.0,
  doctor_helper: 20.0,
  field_worker: 50.0,
  moderator: 20.0,
  doctor_validation: 30.0,
};

export const ALLOWED_ROLES = new Set([
  'doctor',
  'field_worker',
  'moderator',
  'admin',
  'patient',
]);
export const ALLOWED_WORKER_TYPES = new Set(['ASHA', 'ICDS', 'CHO']);
export const ALLOWED_SEGMENTS = new Set([
  'skin',
  'foot_ulcer',
  'retinopathy',
  'anemia',
  'jaundice',
]);
export const SIX_PHOTO_SEGMENTS = new Set(['anemia', 'jaundice']);

export const PHOTO_TYPE_BY_NUM: Record<number, string> = {
  1: 'distant',
  2: 'medium',
  3: 'close',
};
export const PHOTO_TYPE_BY_NUM_6: Record<number, string> = {
  1: 'eye_distant',
  2: 'eye_closer',
  3: 'eye_closeup',
  4: 'hand_distant',
  5: 'hand_closer',
  6: 'hand_closeup',
};

let jwksCache: ReturnType<typeof createRemoteJWKSet> | null = null;
export function getNeonJwks() {
  const url = process.env.NEON_AUTH_JWKS_URL;
  if (!url) return null;
  if (!jwksCache) {
    jwksCache = createRemoteJWKSet(new URL(url));
  }
  return jwksCache;
}

export async function verifyNeonAuthJwt(token: string) {
  const jwks = getNeonJwks();
  if (!jwks) {
    throw new Error('NEON_AUTH_JWKS_URL is not configured on this branch.');
  }
  const { payload } = await jwtVerify(token, jwks);
  return payload;
}

export function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s ? s : null;
}

export function normalizeSegment(raw: unknown): string {
  const base = String(raw || 'foot_ulcer')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_')
    .replace(/\s+/g, '_');
  const aliases: Record<string, string> = {
    ratinopathy: 'retinopathy',
    jundice: 'jaundice',
    footulcer: 'foot_ulcer',
    diabetic_foot: 'foot_ulcer',
    dfu: 'foot_ulcer',
  };
  const resolved = aliases[base] || base;
  if (!ALLOWED_SEGMENTS.has(resolved)) {
    throw new Error(
      `Invalid segment '${String(raw)}'. Choose from skin, foot_ulcer, retinopathy, anemia, jaundice.`
    );
  }
  return resolved;
}

// Byte-for-byte compatible with Python workflow_routes._hash_password / _verify_password
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const dk = crypto.pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex');
  return `pbkdf2_sha256$${salt}$${dk}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !password) return false;
  if (storedHash.startsWith('pbkdf2_sha256$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const dk = crypto.pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex');
    const a = Buffer.from(dk, 'utf8');
    const b = Buffer.from(expectedHex, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const a = Buffer.from(password, 'utf8');
  const b = Buffer.from(storedHash, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function b64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

export function createJwt(user: Record<string, any>, expiresHours = 24): string {
  const header = b64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const exp = Math.floor(Date.now() / 1000) + expiresHours * 3600;
  const payload = b64UrlEncode(
    JSON.stringify({
      sub: user.user_id,
      user_id: user.user_id,
      role: user.role,
      worker_type: user.worker_type ?? null,
      email: user.email ?? null,
      phone: user.phone ?? null,
      worker_id: user.worker_id ?? null,
      name: user.full_name,
      exp,
    })
  );
  const sig = b64UrlEncode(
    crypto.createHmac('sha256', SECRET_KEY).update(`${header}.${payload}`).digest()
  );
  return `${header}.${payload}.${sig}`;
}

export function decodeJwt(token: string): Record<string, any> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const expectedSig = b64UrlEncode(
      crypto.createHmac('sha256', SECRET_KEY).update(`${parts[0]}.${parts[1]}`).digest()
    );
    const a = Buffer.from(parts[2], 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (payload.exp && Date.now() / 1000 > Number(payload.exp)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function serializeUser(row: Record<string, any>): Record<string, any> {
  let profilePrefs: Record<string, any> = {};
  if (row.profile_prefs) {
    try {
      const parsed =
        typeof row.profile_prefs === 'string'
          ? JSON.parse(row.profile_prefs)
          : row.profile_prefs;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        profilePrefs = parsed;
      }
    } catch {
      profilePrefs = {};
    }
  }
  return {
    user_id: row.user_id,
    email: row.email ?? null,
    phone: row.phone ?? null,
    username: row.username ?? null,
    worker_id: row.worker_id ?? null,
    full_name: row.full_name,
    name: row.full_name,
    role: row.role,
    worker_type: row.worker_type ?? null,
    district: row.district || 'Paschim Medinipur',
    hub_name: row.hub_name || 'Midnapore Apex Hub (MMCH)',
    specialization: row.specialization ?? null,
    assigned_moderator_id: row.assigned_moderator_id ?? null,
    assigned_moderator_name: row.assigned_moderator_name ?? null,
    profile_prefs: profilePrefs,
    last_login_at: row.last_login_at ?? null,
    last_login_platform: row.last_login_platform ?? null,
    status: row.status || 'active',
    created_at: row.created_at,
  };
}

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureSchema(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const client = await pool.connect();
      try {
        await client.query(`
          CREATE TABLE IF NOT EXISTS app_users (
            user_id TEXT PRIMARY KEY,
            email TEXT,
            phone TEXT,
            username TEXT,
            worker_id TEXT,
            password_hash TEXT,
            full_name TEXT,
            role TEXT,
            worker_type TEXT,
            district TEXT,
            hub_name TEXT,
            specialization TEXT,
            assigned_moderator_id TEXT,
            assigned_moderator_name TEXT,
            profile_prefs TEXT,
            status TEXT DEFAULT 'active',
            created_at TEXT
          )
        `);
        await client.query(`
          ALTER TABLE app_users ADD COLUMN IF NOT EXISTS profile_prefs TEXT
        `);
        await client.query(`
          ALTER TABLE app_users ADD COLUMN IF NOT EXISTS last_login_at TEXT
        `);
        await client.query(`
          ALTER TABLE app_users ADD COLUMN IF NOT EXISTS last_login_platform TEXT
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS login_audit_logs (
            event_id TEXT PRIMARY KEY,
            event_type TEXT,
            user_id TEXT,
            full_name TEXT,
            role TEXT,
            worker_type TEXT,
            email TEXT,
            phone TEXT,
            username TEXT,
            worker_id TEXT,
            district TEXT,
            hub_name TEXT,
            status TEXT,
            platform TEXT,
            auth_method TEXT,
            detail TEXT,
            created_at TEXT
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS workflow_submissions (
            submission_id TEXT PRIMARY KEY,
            patient_id TEXT,
            submitted_by_user_id TEXT,
            submitted_by_name TEXT,
            submitter_role TEXT,
            worker_type TEXT,
            assigned_moderator_id TEXT,
            assigned_moderator_name TEXT,
            segment TEXT DEFAULT 'foot_ulcer',
            edit_request_status TEXT,
            edit_request_reason TEXT,
            edit_requested_at TEXT,
            edit_reviewed_by TEXT,
            edit_reviewed_at TEXT,
            last_edited_at TEXT,
            last_edited_by TEXT,
            status TEXT,
            is_followup INTEGER DEFAULT 0,
            original_submission_id TEXT,
            patient_name TEXT,
            patient_age INTEGER,
            patient_weight_kg REAL,
            bp_systolic INTEGER,
            bp_diastolic INTEGER,
            blood_sugar REAL,
            comorbidities_json TEXT,
            district TEXT,
            ai_quality_passed INTEGER,
            ai_quality_score REAL,
            ai_rejection_reason TEXT,
            ai_wagner_grade INTEGER,
            ai_area_cm2 REAL,
            moderator_id TEXT,
            moderator_name TEXT,
            moderator_decision TEXT,
            moderator_note TEXT,
            moderator_reviewed_at TEXT,
            doctor_id TEXT,
            doctor_name TEXT,
            diagnosis TEXT,
            severity TEXT,
            treatment_needed TEXT,
            medication TEXT,
            doctor_completed_at TEXT,
            created_at TEXT,
            updated_at TEXT
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS workflow_photos (
            photo_id TEXT PRIMARY KEY,
            submission_id TEXT,
            photo_number INTEGER,
            photo_type TEXT,
            file_url TEXT,
            annotated_url TEXT,
            quality_passed INTEGER,
            blur_score REAL,
            brightness_mean REAL,
            coin_detected INTEGER,
            created_at TEXT
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS workflow_reports (
            report_id TEXT PRIMARY KEY,
            submission_id TEXT,
            file_name TEXT,
            file_url TEXT,
            file_type TEXT,
            created_at TEXT
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS workflow_payments (
            payment_id TEXT PRIMARY KEY,
            submission_id TEXT,
            user_id TEXT,
            user_name TEXT,
            role TEXT,
            amount REAL,
            description TEXT,
            status TEXT DEFAULT 'credited',
            created_at TEXT,
            paid_at TEXT
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS workflow_rates (
            role TEXT PRIMARY KEY,
            amount REAL
          )
        `);
        await client.query(`
          CREATE TABLE IF NOT EXISTS workflow_media (
            media_id TEXT PRIMARY KEY,
            filename TEXT UNIQUE,
            submission_id TEXT,
            content_type TEXT,
            data_bytes BYTEA,
            size_bytes INTEGER,
            created_at TEXT
          )
        `);

        for (const [role, amt] of Object.entries(DEFAULT_RATES)) {
          await client.query(
            `INSERT INTO workflow_rates (role, amount) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [role, amt]
          );
        }

        const countRes = await client.query(`SELECT COUNT(*)::int AS cnt FROM app_users`);
        if ((countRes.rows[0]?.cnt ?? 0) === 0) {
          const nowIso = new Date().toISOString();
          const demos: Array<[string, string, string, string, string, string, string, string, string | null, string, string | null]> = [
            ['DOC_IITKGP_01', 'doctor@demo.in', '9831000001', 'doctor', 'DOC_IITKGP_01', 'doctor123', 'Dr. Clinical Specialist', 'doctor', null, 'Paschim Medinipur', 'Endocrinology & Diabetic Foot Care'],
            ['ASHA_WB_0042', 'asha@demo.in', '9831000002', 'asha001', 'ASHA_WB_0042', 'asha123', 'Shanta Roy', 'field_worker', 'ASHA', 'Paschim Medinipur', null],
            ['ICDS_WB_0010', 'icds@demo.in', '9831000003', 'icds001', 'ICDS_WB_0010', 'icds123', 'Ananya Das', 'field_worker', 'ICDS', 'Jhargram', null],
            ['CHO_WB_0015', 'cho@demo.in', '9831000006', 'cho001', 'CHO_WB_0015', 'cho123', 'Subhamita Pal', 'field_worker', 'CHO', 'Purba Medinipur', null],
            ['MOD_MMCH_01', 'moderator@demo.in', '9831000004', 'mod001', 'MOD_MMCH_01', 'mod123', 'Priya Banerjee', 'moderator', null, 'Paschim Medinipur', null],
            ['ADMIN_MMCH_01', 'admin@hospital.in', '9831000005', 'admin', 'ADMIN_MMCH_01', 'admin123', 'Hospital System Admin', 'admin', null, 'Paschim Medinipur', null],
            ['PAT_KGP_01', 'patient@demo.in', '9831000007', 'patient', 'PAT_KGP_01', 'patient123', 'Ramesh Chandra Sen', 'patient', null, 'Paschim Medinipur', null],
          ];
          for (const [uid, email, phone, uname, wid, pw, fname, role, wtype, dist, spec] of demos) {
            await client.query(
              `INSERT INTO app_users (
                 user_id, email, phone, username, worker_id, password_hash,
                 full_name, role, worker_type, district, specialization, status, created_at
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'active', $12)
               ON CONFLICT DO NOTHING`,
              [uid, email, phone, uname, wid, hashPassword(pw), fname, role, wtype, dist, spec, nowIso]
            );
          }
        }
      } finally {
        client.release();
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

export async function getRates(): Promise<Record<string, number>> {
  const rates = { ...DEFAULT_RATES };
  const res = await pool.query(`SELECT role, amount FROM workflow_rates`);
  for (const r of res.rows) {
    rates[r.role] = Number(r.amount);
  }
  return rates;
}

export async function recordPayment(
  submissionId: string,
  userId: string,
  userName: string,
  role: string,
  amount: number,
  description: string,
  paymentStatus = 'pending_credit'
): Promise<Record<string, any>> {
  const existing = await pool.query(
    `SELECT * FROM workflow_payments WHERE submission_id = $1 AND user_id = $2 AND role = $3 LIMIT 1`,
    [submissionId, userId, role]
  );
  if (existing.rows[0]) return existing.rows[0];
  const paymentId = `PAY_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const nowIso = new Date().toISOString();
  await pool.query(
    `INSERT INTO workflow_payments (
       payment_id, submission_id, user_id, user_name, role,
       amount, description, status, created_at, paid_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL)`,
    [paymentId, submissionId, userId, userName, role, amount, description, paymentStatus, nowIso]
  );
  return {
    payment_id: paymentId,
    submission_id: submissionId,
    user_id: userId,
    user_name: userName,
    role,
    amount,
    description,
    status: paymentStatus,
    created_at: nowIso,
    paid_at: null,
  };
}

export function hydrateSubmissionRow(
  s: Record<string, any>,
  photos: Record<string, any>[] = [],
  reports: Record<string, any>[] = [],
  payments: Record<string, any>[] = []
): Record<string, any> {
  let comorbidities: unknown[] = [];
  try {
    comorbidities = s.comorbidities_json ? JSON.parse(s.comorbidities_json) : [];
  } catch {
    comorbidities = [];
  }
  return {
    ...s,
    comorbidities,
    is_followup: Boolean(s.is_followup),
    ai_quality_passed:
      s.ai_quality_passed === null || s.ai_quality_passed === undefined
        ? null
        : Boolean(s.ai_quality_passed),
    photos: photos.map((p) => ({
      ...p,
      quality_passed: Boolean(p.quality_passed),
      coin_detected: Boolean(p.coin_detected),
    })),
    photo_count: photos.length,
    reports,
    payments,
  };
}

export async function fetchSubmissionFull(submissionId: string): Promise<Record<string, any> | null> {
  const subRes = await pool.query(
    `SELECT * FROM workflow_submissions WHERE submission_id = $1 LIMIT 1`,
    [submissionId]
  );
  const sub = subRes.rows[0];
  if (!sub) return null;
  const [photosRes, reportsRes, paymentsRes] = await Promise.all([
    pool.query(
      `SELECT * FROM workflow_photos WHERE submission_id = $1 ORDER BY photo_number ASC`,
      [submissionId]
    ),
    pool.query(
      `SELECT * FROM workflow_reports WHERE submission_id = $1 ORDER BY created_at ASC`,
      [submissionId]
    ),
    pool.query(
      `SELECT * FROM workflow_payments WHERE submission_id = $1 ORDER BY created_at ASC`,
      [submissionId]
    ),
  ]);
  return hydrateSubmissionRow(sub, photosRes.rows, reportsRes.rows, paymentsRes.rows);
}

export async function getUserFromAuthHeader(authHeader?: string | null): Promise<Record<string, any> | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const claims = decodeJwt(token);
  if (!claims) return null;
  const uid = claims.user_id || claims.sub;
  if (!uid) return null;
  const res = await pool.query(`SELECT * FROM app_users WHERE user_id = $1 LIMIT 1`, [uid]);
  return res.rows[0] ? serializeUser(res.rows[0]) : null;
}

export function uidHex(prefix: string, bytes = 5): string {
  return `${prefix}_${crypto.randomBytes(bytes).toString('hex').toUpperCase()}`;
}

export function getSheetFeedKey(): string {
  return crypto
    .createHmac('sha256', SECRET_KEY)
    .update('arogya-nidaan-live-sheet-v1')
    .digest('hex')
    .slice(0, 32);
}

export function verifySheetFeedKey(candidate?: string | null): boolean {
  const clean = cleanStr(candidate);
  if (!clean) return false;
  const expected = getSheetFeedKey();
  const a = Buffer.from(clean, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function recordLoginAuditEvent(opts: {
  event_type: string;
  user?: Record<string, any> | null;
  identifier?: string | null;
  role?: string | null;
  platform?: string | null;
  auth_method?: string | null;
  detail?: string | null;
}): Promise<void> {
  try {
    const eventId = uidHex('LOG', 5);
    const nowIso = new Date().toISOString();
    const u = opts.user || {};
    const row = {
      event_id: eventId,
      event_type: String(opts.event_type || 'login'),
      user_id: cleanStr(u.user_id) || cleanStr(opts.identifier) || null,
      full_name: cleanStr(u.full_name) || cleanStr(opts.identifier) || 'Unknown User',
      role: cleanStr(u.role) || cleanStr(opts.role) || null,
      worker_type: cleanStr(u.worker_type) || null,
      email: cleanStr(u.email) || null,
      phone: cleanStr(u.phone) || null,
      username: cleanStr(u.username) || null,
      worker_id: cleanStr(u.worker_id) || null,
      district: cleanStr(u.district) || 'Paschim Medinipur',
      hub_name: cleanStr(u.hub_name) || 'Midnapore Apex Hub (MMCH)',
      status: cleanStr(u.status) || null,
      platform: cleanStr(opts.platform) || 'website',
      auth_method: cleanStr(opts.auth_method) || 'password',
      detail: cleanStr(opts.detail) || null,
      created_at: nowIso,
    };

    await pool.query(
      `INSERT INTO login_audit_logs (
         event_id, event_type, user_id, full_name, role, worker_type,
         email, phone, username, worker_id, district, hub_name,
         status, platform, auth_method, detail, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        row.event_id,
        row.event_type,
        row.user_id,
        row.full_name,
        row.role,
        row.worker_type,
        row.email,
        row.phone,
        row.username,
        row.worker_id,
        row.district,
        row.hub_name,
        row.status,
        row.platform,
        row.auth_method,
        row.detail,
        row.created_at,
      ]
    );

    const webhookUrl = cleanStr(process.env.GOOGLE_SHEET_WEBHOOK_URL);
    if (webhookUrl) {
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
      }).catch(() => {});
    }
  } catch {
    // Non-blocking audit logging
  }
}
