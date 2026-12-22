import { Hono } from 'hono';
import {
  ALLOWED_ROLES,
  ALLOWED_WORKER_TYPES,
  cleanStr,
  createJwt,
  getUserFromAuthHeader,
  hashPassword,
  pool,
  recordLoginAuditEvent,
  serializeUser,
  uidHex,
  verifyNeonAuthJwt,
  verifyPassword,
} from '../db';

export const authRoutes = new Hono();

export const ALLOWED_ADMIN_EMAILS = new Set([
  'malakarg95@gmail.com',
  'sovantrade@gmail.com',
]);

export function isAllowedAdminEmail(email?: string | null): boolean {
  const clean = String(email || '').trim().toLowerCase();
  return Boolean(clean && ALLOWED_ADMIN_EMAILS.has(clean));
}

export async function requireUser(
  authHeader: string | undefined,
  allowedRoles?: Set<string>
): Promise<{ user?: Record<string, any>; error?: { status: number; detail: string } }> {
  const user = await getUserFromAuthHeader(authHeader);
  if (!user) {
    return { error: { status: 401, detail: 'Authentication required' } };
  }
  if (user.status !== 'active') {
    return {
      error: {
        status: 403,
        detail: `Account is ${user.status || 'inactive'}. Contact administrator.`,
      },
    };
  }
  if (user.role === 'admin' && !isAllowedAdminEmail(user.email)) {
    return {
      error: {
        status: 403,
        detail: 'Admin access is restricted strictly to authorized email accounts only.',
      },
    };
  }
  if (allowedRoles && user.role !== 'admin' && !allowedRoles.has(user.role)) {
    return {
      error: {
        status: 403,
        detail: `Restricted to roles: ${Array.from(allowedRoles).sort().join(', ')}`,
      },
    };
  }
  return { user };
}

authRoutes.get('/api/v1/auth/moderators', async (c) => {
  const res = await pool.query(
    `SELECT user_id, full_name, worker_id, district, hub_name, status
     FROM app_users
     WHERE role = 'moderator'
       AND LOWER(COALESCE(status, 'active')) NOT IN ('rejected', 'suspended')
     ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, created_at DESC`
  );
  return c.json({ moderators: res.rows });
});

authRoutes.post('/api/v1/auth/register', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const role = String(body.role || 'field_worker').trim().toLowerCase();
  if (!ALLOWED_ROLES.has(role)) {
    return c.json(
      { detail: `Invalid role '${role}'. Allowed: ${Array.from(ALLOWED_ROLES).sort().join(', ')}` },
      400
    );
  }

  let workerType = cleanStr(body.worker_type);
  if (role === 'field_worker') {
    workerType = (workerType || 'ASHA').toUpperCase();
    if (!ALLOWED_WORKER_TYPES.has(workerType)) {
      return c.json({ detail: 'worker_type must be ASHA, ICDS, or CHO' }, 400);
    }
  } else {
    workerType = null;
  }

  const email = cleanStr(body.email)?.toLowerCase() ?? null;
  const phone = cleanStr(body.phone);
  const username = cleanStr(body.username);
  let workerId = cleanStr(body.worker_id);
  const fullName = cleanStr(body.full_name);
  const password = String(body.password || '');

  if (role === 'admin' && !isAllowedAdminEmail(email)) {
    return c.json(
      { detail: 'Admin registration is disabled. Only authorized Admin email accounts can access Admin.' },
      403
    );
  }

  if (!fullName) {
    return c.json({ detail: 'full_name is required' }, 400);
  }
  if (!email && !phone && !username && !workerId) {
    return c.json(
      { detail: 'Provide at least one of email, phone, username, or worker_id' },
      400
    );
  }
  if (password.length < 4) {
    return c.json({ detail: 'Password must be at least 4 characters' }, 400);
  }

  const prefixMap: Record<string, string> = {
    doctor: 'DOC',
    field_worker: workerType || 'ASHA',
    moderator: 'MOD',
    admin: 'ADM',
    patient: 'PAT',
  };
  const userId = uidHex(prefixMap[role] || 'USR', 4);
  if (!workerId) workerId = userId;

  const district = cleanStr(body.district) || 'Paschim Medinipur';
  const hubName = cleanStr(body.hub_name) || 'Midnapore Apex Hub (MMCH)';
  const specialization = cleanStr(body.specialization);
  const nowIso = new Date().toISOString();
  const requestedModId = cleanStr(body.assigned_moderator_id);

  let assignedModId: string | null = null;
  let assignedModName: string | null = null;
  if (role === 'field_worker' && requestedModId) {
    const modRes = await pool.query(
      `SELECT user_id, full_name FROM app_users WHERE LOWER(user_id) = LOWER($1) AND role = 'moderator' LIMIT 1`,
      [requestedModId]
    );
    if (!modRes.rows[0]) {
      return c.json({ detail: 'Selected Moderator was not found' }, 400);
    }
    assignedModId = modRes.rows[0].user_id;
    assignedModName = modRes.rows[0].full_name;
  }

  for (const [fieldName, val] of [
    ['email', email],
    ['phone', phone],
    ['username', username],
    ['worker_id', workerId],
  ] as const) {
    if (!val) continue;
    const dup = await pool.query(
      `SELECT user_id FROM app_users WHERE LOWER(COALESCE(${fieldName}, '')) = LOWER($1) LIMIT 1`,
      [val]
    );
    if (dup.rows[0]) {
      return c.json(
        { detail: `An account with this ${fieldName} already exists.` },
        409
      );
    }
  }

  await pool.query(
    `INSERT INTO app_users (
       user_id, email, phone, username, worker_id, password_hash,
       full_name, role, worker_type, district, hub_name, specialization,
       assigned_moderator_id, assigned_moderator_name, status, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'pending', $15)`,
    [
      userId,
      email,
      phone,
      username,
      workerId,
      hashPassword(password),
      fullName,
      role,
      workerType,
      district,
      hubName,
      specialization,
      assignedModId,
      assignedModName,
      nowIso,
    ]
  );

  const rowRes = await pool.query(`SELECT * FROM app_users WHERE user_id = $1`, [userId]);
  const user = serializeUser(rowRes.rows[0]);
  await recordLoginAuditEvent({
    event_type: 'register',
    user,
    platform: cleanStr(body.platform) || 'website',
    auth_method: 'password',
    detail: 'Registered — awaiting Admin verification',
  });
  return c.json(
    {
      status: 'pending_verification',
      data: {
        user,
        role: user.role,
        pending_approval: true,
        message: 'Registration received. Your account is pending Admin verification before login.',
      },
    },
    201
  );
});

authRoutes.post('/api/v1/auth/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ident =
    cleanStr(body.identifier) ||
    cleanStr(body.email) ||
    cleanStr(body.phone) ||
    cleanStr(body.username) ||
    cleanStr(body.worker_id);

  if (!ident) {
    return c.json({ detail: 'Provide email, phone, username, or worker_id' }, 400);
  }

  const identDigits = ident.replace(/[^0-9]/g, '');
  const tail10 = identDigits.length >= 10 ? identDigits.slice(-10) : '';
  const reqRole = cleanStr(body.role)?.toLowerCase() || '';
  const platform = cleanStr(body.platform) || 'website';

  const res = await pool.query(
    `SELECT * FROM app_users
     WHERE LOWER(COALESCE(user_id, '')) = LOWER($1)
        OR LOWER(COALESCE(email, '')) = LOWER($1)
        OR LOWER(COALESCE(phone, '')) = LOWER($1)
        OR LOWER(COALESCE(username, '')) = LOWER($1)
        OR LOWER(COALESCE(worker_id, '')) = LOWER($1)
        OR ($2 <> '' AND LENGTH(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g')) >= 10
            AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = $2)
     ORDER BY CASE WHEN LOWER(COALESCE(role, '')) = $3 THEN 0 ELSE 1 END,
              CASE WHEN LOWER(COALESCE(status, 'active')) = 'active' THEN 0 ELSE 1 END,
              created_at DESC`,
    [ident, tail10, reqRole]
  );

  const rawPw = String(body.password || '');
  const trimmedPw = rawPw.trim();
  const row =
    res.rows.find((r) => verifyPassword(rawPw, r.password_hash)) ||
    (trimmedPw && trimmedPw !== rawPw
      ? res.rows.find((r) => verifyPassword(trimmedPw, r.password_hash))
      : undefined);

  if (!row) {
    const hasNeonOnly = res.rows.length > 0 && res.rows.every((r) => !r.password_hash);
    await recordLoginAuditEvent({
      event_type: 'failed_login',
      user: res.rows[0] || null,
      identifier: ident,
      role: reqRole || null,
      platform,
      auth_method: 'password',
      detail: hasNeonOnly ? 'Neon/Google account without local password' : 'Invalid credentials',
    });
    if (hasNeonOnly) {
      return c.json(
        {
          detail:
            'This account was registered via Google / Neon Auth without a local password. Click "Continue with Google" or ask Admin to set a password.',
        },
        401
      );
    }
    return c.json({ detail: 'Invalid credentials' }, 401);
  }

  if (reqRole && row.role !== reqRole && !(reqRole === 'admin' && row.role === 'admin')) {
    await recordLoginAuditEvent({
      event_type: 'blocked_login',
      user: row,
      platform,
      auth_method: 'password',
      detail: `Role mismatch (selected '${reqRole}', account '${row.role}')`,
    });
    return c.json(
      { detail: `Account belongs to role '${row.role}', not '${reqRole}'` },
      403
    );
  }
  if (row.role === 'admin' && !isAllowedAdminEmail(row.email)) {
    await recordLoginAuditEvent({
      event_type: 'blocked_login',
      user: row,
      platform,
      auth_method: 'password',
      detail: 'Blocked: unauthorized admin email',
    });
    return c.json(
      { detail: 'Admin login is strictly restricted to authorized email IDs only (malakarg95@gmail.com, sovantrade@gmail.com).' },
      403
    );
  }
  if (row.status === 'pending') {
    await recordLoginAuditEvent({
      event_type: 'blocked_login',
      user: row,
      platform,
      auth_method: 'password',
      detail: 'Blocked: pending Admin verification',
    });
    return c.json(
      { detail: 'Account is pending Admin verification. Please wait for Administrator approval before logging in.' },
      403
    );
  }
  if (row.status !== 'active') {
    await recordLoginAuditEvent({
      event_type: 'blocked_login',
      user: row,
      platform,
      auth_method: 'password',
      detail: `Blocked: account is ${row.status}`,
    });
    return c.json(
      { detail: `Account is ${row.status}. Contact Administrator.` },
      403
    );
  }

  const nowLogin = new Date().toISOString();
  await pool.query(
    `UPDATE app_users SET last_login_at = $1, last_login_platform = $2 WHERE user_id = $3`,
    [nowLogin, platform, row.user_id]
  );
  row.last_login_at = nowLogin;
  row.last_login_platform = platform;

  const user = serializeUser(row);
  await recordLoginAuditEvent({
    event_type: 'login',
    user,
    platform,
    auth_method: 'password',
    detail: 'Signed in successfully',
  });
  const token = createJwt(row);
  return c.json({
    status: 'success',
    data: {
      token,
      refresh_token: token,
      role: user.role,
      user_id: user.user_id,
      name: user.full_name,
      worker_type: user.worker_type,
      user,
    },
  });
});

authRoutes.get('/api/v1/auth/me', async (c) => {
  const { user, error } = await requireUser(c.req.header('authorization'));
  if (error) return c.json({ detail: error.detail }, error.status as any);
  return c.json({ status: 'success', data: user });
});

async function handleUpdateMyProfile(c: any) {
  const { user, error } = await requireUser(c.req.header('authorization'));
  if (error || !user) return c.json({ detail: error?.detail || 'Unauthorized' }, (error?.status || 401) as any);

  const body = await c.req.json().catch(() => ({}));
  const nextFullName = cleanStr(body.full_name ?? body.name) || user.full_name;
  const nextPhone = body.phone !== undefined ? cleanStr(body.phone) : user.phone;
  const nextDistrict = cleanStr(body.district) || user.district || 'Paschim Medinipur';
  const nextHubName = cleanStr(body.hub_name) || user.hub_name || 'Midnapore Apex Hub (MMCH)';
  const nextSpecialization =
    body.specialization !== undefined ? cleanStr(body.specialization) : user.specialization;

  let nextWorkerType = user.worker_type ?? null;
  if (user.role === 'field_worker' && body.worker_type !== undefined) {
    const cand = cleanStr(body.worker_type)?.toUpperCase();
    if (cand && !ALLOWED_WORKER_TYPES.has(cand)) {
      return c.json({ detail: 'worker_type must be ASHA, ICDS, or CHO' }, 400);
    }
    if (cand) nextWorkerType = cand;
  }

  let nextModId = user.assigned_moderator_id ?? null;
  let nextModName = user.assigned_moderator_name ?? null;
  if (user.role === 'field_worker' && body.assigned_moderator_id !== undefined) {
    const reqMod = cleanStr(body.assigned_moderator_id);
    if (!reqMod) {
      nextModId = null;
      nextModName = null;
    } else {
      const modRes = await pool.query(
        `SELECT user_id, full_name FROM app_users WHERE LOWER(user_id) = LOWER($1) AND role = 'moderator' LIMIT 1`,
        [reqMod]
      );
      if (!modRes.rows[0]) {
        return c.json({ detail: 'Selected Moderator was not found' }, 400);
      }
      nextModId = modRes.rows[0].user_id;
      nextModName = modRes.rows[0].full_name;
    }
  }

  const basePrefs =
    user.profile_prefs && typeof user.profile_prefs === 'object' ? user.profile_prefs : {};
  const incomingPrefs =
    body.profile_prefs && typeof body.profile_prefs === 'object' && !Array.isArray(body.profile_prefs)
      ? body.profile_prefs
      : {};
  const mergedPrefs = { ...basePrefs, ...incomingPrefs };

  await pool.query(
    `UPDATE app_users
     SET full_name = $1,
         phone = $2,
         district = $3,
         hub_name = $4,
         specialization = $5,
         worker_type = $6,
         assigned_moderator_id = $7,
         assigned_moderator_name = $8,
         profile_prefs = $9
     WHERE user_id = $10`,
    [
      nextFullName,
      nextPhone,
      nextDistrict,
      nextHubName,
      nextSpecialization,
      nextWorkerType,
      nextModId,
      nextModName,
      JSON.stringify(mergedPrefs),
      user.user_id,
    ]
  );

  const updatedRes = await pool.query(`SELECT * FROM app_users WHERE user_id = $1 LIMIT 1`, [
    user.user_id,
  ]);
  const updatedUser = serializeUser(updatedRes.rows[0]);
  return c.json({ status: 'success', data: updatedUser });
}

authRoutes.patch('/api/v1/auth/me', handleUpdateMyProfile);
authRoutes.put('/api/v1/auth/profile', handleUpdateMyProfile);

authRoutes.post('/api/v1/auth/neon-sync', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const neonToken = cleanStr(body.neon_token) ||
    cleanStr(c.req.header('authorization')?.replace(/^Bearer\s+/i, ''));
  if (!neonToken) {
    return c.json({ detail: 'neon_token is required' }, 400);
  }

  let claims: Record<string, any>;
  try {
    claims = await verifyNeonAuthJwt(neonToken);
  } catch (err: any) {
    return c.json({ detail: err?.message || 'Invalid Neon Auth JWT' }, 401);
  }

  const verifiedClaimEmail = cleanStr(claims.email)?.toLowerCase();
  const email = verifiedClaimEmail || cleanStr(body.email)?.toLowerCase();
  if (!email) {
    return c.json({ detail: 'Neon Auth token missing email claim' }, 400);
  }
  const isVerifiedAdminEmail = isAllowedAdminEmail(verifiedClaimEmail);

  const platform = cleanStr(body.platform) || 'website';
  const authMethod = cleanStr(body.auth_method) || 'google_oauth';

  const existing = await pool.query(
    `SELECT * FROM app_users WHERE LOWER(COALESCE(email, '')) = LOWER($1) LIMIT 1`,
    [email]
  );

  if (existing.rows[0]) {
    const row = existing.rows[0];
    if (isVerifiedAdminEmail && (row.status !== 'active' || row.role !== 'admin')) {
      const nowAdminLogin = new Date().toISOString();
      await pool.query(
        `UPDATE app_users
         SET status = 'active', role = 'admin', last_login_at = $1, last_login_platform = $2
         WHERE user_id = $3`,
        [nowAdminLogin, platform, row.user_id]
      );
      row.status = 'active';
      row.role = 'admin';
      row.last_login_at = nowAdminLogin;
      row.last_login_platform = platform;
    }
    if (row.role === 'admin' && !isAllowedAdminEmail(row.email)) {
      return c.json(
        { detail: 'Admin login is strictly restricted to authorized email IDs only.' },
        403
      );
    }
    if (row.status !== 'active') {
      const pendingUser = serializeUser(row);
      await recordLoginAuditEvent({
        event_type: 'blocked_login',
        user: pendingUser,
        platform,
        auth_method: authMethod,
        detail: `Google/Neon login waiting on Admin (${row.status})`,
      });
      return c.json({
        status: 'pending_verification',
        data: {
          user: pendingUser,
          pending_approval: row.status === 'pending',
          message: `Account is ${row.status}. Admin approval is required before clinical portal access.`,
        },
      });
    }
    const nowLogin = new Date().toISOString();
    await pool.query(
      `UPDATE app_users SET last_login_at = $1, last_login_platform = $2 WHERE user_id = $3`,
      [nowLogin, platform, row.user_id]
    );
    row.last_login_at = nowLogin;
    row.last_login_platform = platform;
    const user = serializeUser(row);
    await recordLoginAuditEvent({
      event_type: 'google_login',
      user,
      platform,
      auth_method: authMethod,
      detail: 'Signed in via Google / Neon Auth',
    });
    const token = createJwt(row);
    return c.json({ status: 'success', data: { token, refresh_token: token, role: user.role, user } });
  }

  const requestedRole = String(body.role || 'doctor').trim().toLowerCase();
  if (requestedRole === 'admin' && !isVerifiedAdminEmail) {
    return c.json(
      { detail: 'Admin access is restricted strictly to authorized email accounts only.' },
      403
    );
  }
  const role = isVerifiedAdminEmail ? 'admin' : ALLOWED_ROLES.has(requestedRole) ? requestedRole : 'doctor';
  const workerType =
    role === 'field_worker'
      ? (cleanStr(body.worker_type) || 'ASHA').toUpperCase()
      : null;
  let assignedModId: string | null = null;
  let assignedModName: string | null = null;
  const reqModId = cleanStr(body.assigned_moderator_id);
  if (role === 'field_worker' && reqModId) {
    const modRes = await pool.query(
      `SELECT user_id, full_name FROM app_users WHERE LOWER(user_id) = LOWER($1) AND role = 'moderator' LIMIT 1`,
      [reqModId]
    );
    if (modRes.rows[0]) {
      assignedModId = modRes.rows[0].user_id;
      assignedModName = modRes.rows[0].full_name;
    }
  }

  const fullName = cleanStr(claims.name || body.name || email.split('@')[0]) || 'Clinician';
  const prefix = role === 'field_worker' ? workerType || 'ASHA' : role.slice(0, 3).toUpperCase();
  const userId =
    verifiedClaimEmail === 'malakarg95@gmail.com'
      ? 'ADM_OWNER_01'
      : verifiedClaimEmail === 'sovantrade@gmail.com'
      ? 'ADM_SOVAN_01'
      : uidHex(prefix, 4);
  const nowIso = new Date().toISOString();
  const initialStatus = isVerifiedAdminEmail ? 'active' : 'pending';

  await pool.query(
    `INSERT INTO app_users (
       user_id, email, username, worker_id, password_hash,
       full_name, role, worker_type, district, hub_name,
       assigned_moderator_id, assigned_moderator_name, status, last_login_at, last_login_platform, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT DO NOTHING`,
    [
      userId,
      email,
      email.split('@')[0],
      userId,
      '',
      fullName,
      role,
      workerType,
      cleanStr(body.district) || 'Paschim Medinipur',
      cleanStr(body.hub_name) || 'Midnapore Apex Hub (MMCH)',
      assignedModId,
      assignedModName,
      initialStatus,
      isVerifiedAdminEmail ? nowIso : null,
      isVerifiedAdminEmail ? platform : null,
      nowIso,
    ]
  );

  const created = await pool.query(`SELECT * FROM app_users WHERE LOWER(COALESCE(email, '')) = LOWER($1) LIMIT 1`, [email]);
  const createdRow = created.rows[0];
  const user = serializeUser(createdRow);
  if (isVerifiedAdminEmail && createdRow) {
    await recordLoginAuditEvent({
      event_type: 'google_login',
      user,
      platform,
      auth_method: authMethod,
      detail: 'Authorized Admin signed in via Google / Neon Auth',
    });
    const token = createJwt(createdRow);
    return c.json({ status: 'success', data: { token, refresh_token: token, role: user.role, user } });
  }
  await recordLoginAuditEvent({
    event_type: 'google_register',
    user,
    platform,
    auth_method: authMethod,
    detail: 'Registered via Google / Neon Auth — pending Admin verification',
  });
  return c.json(
    {
      status: 'pending_verification',
      data: {
        user,
        pending_approval: true,
        message: 'Google account linked. Pending Admin verification before clinical portal access.',
      },
    },
    201
  );
});
