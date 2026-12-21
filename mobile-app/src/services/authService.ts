import RNFS from 'react-native-fs';
import {
  fetchWithTimeout,
  getApiBaseUrl,
  isMobileSandboxMode,
  isNetworkUnreachableError,
  setMobileSandboxMode,
} from '../config/api';
import * as sandbox from './mobileSandbox';
import type {
  AppRole,
  AuthSession,
  ModeratorOption,
  RegisterResult,
  UserProfile,
  WorkerType,
} from '../types/app';

const SESSION_FILE = `${RNFS.DocumentDirectoryPath}/diabetescare_v4_session.json`;
const SAVED_CREDS_FILE = `${RNFS.DocumentDirectoryPath}/diabetescare_saved_creds.json`;

let memorySession: AuthSession | null = null;

function mapApiUser(raw: any): UserProfile {
  const rawRole = String(raw?.role || 'field_worker').toLowerCase();
  const role: AppRole =
    rawRole === 'doctor' ||
    rawRole === 'field_worker' ||
    rawRole === 'moderator' ||
    rawRole === 'admin' ||
    rawRole === 'patient'
      ? rawRole
      : rawRole === 'asha' || rawRole === 'data_collector'
      ? 'field_worker'
      : rawRole === 'hospital_admin'
      ? 'admin'
      : 'field_worker';

  return {
    userId: String(raw?.user_id || raw?.id || ''),
    fullName:
      raw?.full_name ||
      raw?.name ||
      raw?.username ||
      raw?.email ||
      raw?.phone ||
      'User',
    email: raw?.email || undefined,
    phone: raw?.phone || undefined,
    username: raw?.username || undefined,
    workerId: raw?.worker_id || undefined,
    role,
    workerType: raw?.worker_type
      ? (String(raw.worker_type).toUpperCase() as WorkerType)
      : undefined,
    district: raw?.district || 'Paschim Medinipur',
    hubName: raw?.hub_name || raw?.hubName || 'Midnapore Apex Hub (MMCH)',
    specialization: raw?.specialization || undefined,
    assignedModeratorId: raw?.assigned_moderator_id || undefined,
    assignedModeratorName: raw?.assigned_moderator_name || undefined,
    profilePrefs: raw?.profile_prefs || raw?.profilePrefs || {},
    status: raw?.status || (raw?.is_active === false ? 'suspended' : 'active'),
    isActive: raw?.status ? raw.status === 'active' : raw?.is_active !== false,
  };
}

export async function saveAuthSession(session: AuthSession | null): Promise<void> {
  memorySession = session;
  try {
    if (!session) {
      const exists = await RNFS.exists(SESSION_FILE);
      if (exists) {
        await RNFS.unlink(SESSION_FILE);
      }
      return;
    }
    await RNFS.writeFile(SESSION_FILE, JSON.stringify(session), 'utf8');
  } catch {
    // Keep memorySession even if disk write fails.
  }
}

export async function getAuthSession(): Promise<AuthSession | null> {
  if (memorySession) {
    return memorySession;
  }
  try {
    const exists = await RNFS.exists(SESSION_FILE);
    if (!exists) {
      return null;
    }
    const raw = await RNFS.readFile(SESSION_FILE, 'utf8');
    const parsed = JSON.parse(raw) as AuthSession;
    if (parsed?.token && parsed?.user?.userId) {
      memorySession = parsed;
      return parsed;
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

export async function getAuthToken(): Promise<string | null> {
  const s = await getAuthSession();
  return s?.token || null;
}

export async function logoutV4(): Promise<void> {
  await saveAuthSession(null);
}

export async function saveLoginCredentials(
  role: AppRole,
  identifier: string,
  password: string,
): Promise<void> {
  try {
    let map: Record<string, {identifier: string; password: string}> = {};
    if (await RNFS.exists(SAVED_CREDS_FILE)) {
      const raw = await RNFS.readFile(SAVED_CREDS_FILE, 'utf8');
      map = JSON.parse(raw) || {};
    }
    map[role] = {identifier, password};
    await RNFS.writeFile(SAVED_CREDS_FILE, JSON.stringify(map), 'utf8');
  } catch {
    // ignore
  }
}

export async function getSavedLoginCredentials(
  role: AppRole,
): Promise<{identifier: string; password: string} | null> {
  try {
    if (!(await RNFS.exists(SAVED_CREDS_FILE))) {
      return null;
    }
    const raw = await RNFS.readFile(SAVED_CREDS_FILE, 'utf8');
    const map = JSON.parse(raw) || {};
    return map[role] || null;
  } catch {
    return null;
  }
}

export function getHomeRouteForRole(
  role: AppRole,
):
  | 'DoctorHome'
  | 'FieldWorkerHome'
  | 'ModeratorHome'
  | 'AdminHome'
  | 'DoctorCommandHub' {
  switch (role) {
    case 'doctor':
      return 'DoctorHome';
    case 'field_worker':
      return 'FieldWorkerHome';
    case 'moderator':
      return 'ModeratorHome';
    case 'admin':
      return 'AdminHome';
    case 'patient':
      return 'DoctorCommandHub';
  }
}

export function getHomeParamsForRole(user: UserProfile): any {
  if (user.role === 'patient') {
    return {
      userRole: 'patient',
      userProfile: {
        role: 'patient',
        name: user.fullName,
        title: 'Registered Cohort Patient',
        badge: 'Patient Portal',
        badgeColor: '#10B981',
        description:
          'Longitudinal wound journey, clinical prescriptions & teleconsultation.',
        icon: '🩹',
        mrnOrId: user.workerId || user.userId,
        facility: user.hubName || user.district || 'Midnapore Apex Hub',
      },
    };
  }
  return undefined;
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === 'string') {
      return body.detail;
    }
    if (typeof body?.message === 'string') {
      return body.message;
    }
    if (typeof body?.error === 'string') {
      return body.error;
    }
  } catch {
    // ignore
  }
  return `Request failed (HTTP ${res.status})`;
}

export interface RegisterV4Params {
  fullName: string;
  email?: string;
  phone?: string;
  username?: string;
  workerId?: string;
  password: string;
  role: AppRole;
  workerType?: WorkerType;
  district?: string;
  hubName?: string;
  specialization?: string;
  assignedModeratorId?: string;
}

export async function fetchPublicModerators(): Promise<ModeratorOption[]> {
  if (isMobileSandboxMode()) {
    return sandbox.sandboxListModerators();
  }
  try {
    const res = await fetchWithTimeout(
      `${getApiBaseUrl()}/api/v1/auth/moderators`,
      {},
      8000,
    );
    if (!res.ok) {
      return sandbox.sandboxListModerators();
    }
    const data = await res.json();
    setMobileSandboxMode(false);
    return Array.isArray(data?.moderators) ? data.moderators : [];
  } catch {
    setMobileSandboxMode(true);
    return sandbox.sandboxListModerators();
  }
}

export async function loginWithIdentifier(
  identifier: string,
  password: string,
  roleHint?: AppRole,
): Promise<AuthSession> {
  const trimmed = identifier.trim();
  const baseUrl = getApiBaseUrl();
  const body: Record<string, unknown> = {
    identifier: trimmed,
    password,
  };
  if (roleHint) {
    body.role = roleHint;
  }

  let payload: any = null;
  let token: string | undefined;
  if (isMobileSandboxMode()) {
    const offline = await sandbox.sandboxLogin(trimmed, password);
    payload = offline;
    token = offline.token;
  } else {
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/api/v1/auth/login`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(body),
        },
        8000,
      );

      if (!res.ok) {
        if (res.status === 404 || res.status === 405 || res.status >= 502) {
          throw new Error('Network request failed');
        }
        throw new Error(await parseErrorMessage(res));
      }

      const json = await res.json();
      payload = json?.data ?? json;
      token = payload?.token || payload?.access_token;
      setMobileSandboxMode(false);
    } catch (err) {
      if (!isNetworkUnreachableError(err)) {
        throw err;
      }
      setMobileSandboxMode(true);
      const offline = await sandbox.sandboxLogin(trimmed, password);
      payload = offline;
      token = offline.token;
    }
  }

  if (!token) {
    throw new Error('Server did not return an access token.');
  }

  const user = mapApiUser(payload?.user || payload);
  const session: AuthSession = {token, user};
  await saveAuthSession(session);
  await saveLoginCredentials(user.role, trimmed, password);
  return session;
}

export async function registerUserV4(
  params: RegisterV4Params,
): Promise<RegisterResult> {
  const baseUrl = getApiBaseUrl();
  const payload: Record<string, unknown> = {
    full_name: params.fullName.trim(),
    password: params.password,
    role: params.role,
  };
  if (params.email?.trim()) {
    payload.email = params.email.trim();
  }
  if (params.phone?.trim()) {
    payload.phone = params.phone.trim();
  }
  if (params.username?.trim()) {
    payload.username = params.username.trim();
  }
  if (params.workerId?.trim()) {
    payload.worker_id = params.workerId.trim();
  }
  if (params.hubName?.trim()) {
    payload.hub_name = params.hubName.trim();
  }
  if (params.district?.trim()) {
    payload.district = params.district.trim();
  }
  if (params.role === 'field_worker') {
    payload.worker_type = params.workerType || 'ASHA';
    if (params.assignedModeratorId?.trim()) {
      payload.assigned_moderator_id = params.assignedModeratorId.trim();
    }
  }
  if (params.role === 'doctor' && params.specialization?.trim()) {
    payload.specialization = params.specialization.trim();
  }

  let regJson: any;
  let regData: any;
  if (isMobileSandboxMode()) {
    const offline = await sandbox.sandboxRegister({
      full_name: params.fullName.trim(),
      email: params.email,
      phone: params.phone,
      username: params.username,
      worker_id: params.workerId,
      password: params.password,
      role: params.role,
      worker_type: params.workerType,
      district: params.district,
      hub_name: params.hubName,
      specialization: params.specialization,
      assigned_moderator_id: params.assignedModeratorId,
    });
    regJson = offline;
    regData = offline;
  } else {
    try {
      const regRes = await fetchWithTimeout(
        `${baseUrl}/api/v1/auth/register`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        },
        8000,
      );

      if (!regRes.ok) {
        if (regRes.status === 404 || regRes.status === 405 || regRes.status >= 502) {
          throw new Error('Network request failed');
        }
        throw new Error(await parseErrorMessage(regRes));
      }

      regJson = await regRes.json();
      regData = regJson?.data ?? regJson;
      setMobileSandboxMode(false);
    } catch (err) {
      if (!isNetworkUnreachableError(err)) {
        throw err;
      }
      setMobileSandboxMode(true);
      const offline = await sandbox.sandboxRegister({
        full_name: params.fullName.trim(),
        email: params.email,
        phone: params.phone,
        username: params.username,
        worker_id: params.workerId,
        password: params.password,
        role: params.role,
        worker_type: params.workerType,
        district: params.district,
        hub_name: params.hubName,
        specialization: params.specialization,
        assigned_moderator_id: params.assignedModeratorId,
      });
      regJson = offline;
      regData = offline;
    }
  }
  const user = mapApiUser(regData?.user || regData);
  const directToken = regData?.token || regData?.access_token;
  const isPending =
    Boolean(regData?.pending_approval) ||
    regJson?.status === 'pending' ||
    regData?.status === 'pending' ||
    user.status === 'pending' ||
    !directToken;

  if (isPending) {
    return {
      pendingApproval: true,
      status: String(regData?.status || regJson?.status || 'pending'),
      message:
        regData?.message ||
        'Account submitted for Admin verification. You can sign in once approved by an Administrator.',
      user,
    };
  }

  const session: AuthSession = {token: directToken, user};
  await saveAuthSession(session);
  const savedIdent =
    params.username?.trim() ||
    params.workerId?.trim() ||
    params.email?.trim() ||
    params.phone?.trim() ||
    user.workerId ||
    user.email ||
    '';
  if (savedIdent) {
    await saveLoginCredentials(user.role, savedIdent, params.password);
  }
  return {
    pendingApproval: false,
    status: 'active',
    session,
    user,
  };
}

export async function fetchCurrentProfile(): Promise<UserProfile | null> {
  const token = await getAuthToken();
  if (!token) {
    return null;
  }
  if (token.startsWith('offline_jwt_')) {
    setMobileSandboxMode(true);
    const offlineRaw = await sandbox.sandboxGetUserByToken(token);
    return offlineRaw ? mapApiUser(offlineRaw) : null;
  }
  try {
    const res = await fetchWithTimeout(
      `${getApiBaseUrl()}/api/v1/auth/me`,
      {
        headers: {Authorization: `Bearer ${token}`},
      },
      8000,
    );
    if (!res.ok) {
      return null;
    }
    const raw = await res.json();
    const user = mapApiUser(raw?.data ?? raw);
    await saveAuthSession({token, user});
    setMobileSandboxMode(false);
    return user;
  } catch {
    setMobileSandboxMode(true);
    const offlineRaw = await sandbox.sandboxGetUserByToken(token);
    return offlineRaw ? mapApiUser(offlineRaw) : null;
  }
}

export async function updateMyProfileV4(
  payload: Record<string, any>,
): Promise<UserProfile | null> {
  const token = await getAuthToken();
  if (!token) {
    return null;
  }
  if (token.startsWith('offline_jwt_')) {
    setMobileSandboxMode(true);
    const offlineRaw = await sandbox.sandboxUpdateMyProfile(token, payload);
    if (!offlineRaw) {
      return null;
    }
    const user = mapApiUser(offlineRaw);
    await saveAuthSession({token, user});
    return user;
  }
  try {
    const res = await fetchWithTimeout(
      `${getApiBaseUrl()}/api/v1/auth/me`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      },
      8000,
    );
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res));
    }
    const raw = await res.json();
    const user = mapApiUser(raw?.data ?? raw);
    await saveAuthSession({token, user});
    setMobileSandboxMode(false);
    return user;
  } catch (err: any) {
    if (!isNetworkUnreachableError(err)) {
      throw err;
    }
    setMobileSandboxMode(true);
    const offlineRaw = await sandbox.sandboxUpdateMyProfile(token, payload);
    if (!offlineRaw) {
      return null;
    }
    const user = mapApiUser(offlineRaw);
    await saveAuthSession({token, user});
    return user;
  }
}

// ── Legacy exports kept for existing screens ──────────────────────────────────
export type AuthTokens = {
  token: string;
  refresh_token: string;
  user_id: string;
  role: string;
};

export async function registerWithServer(
  phone: string,
  password: string,
  fullName: string,
  role: AppRole | 'asha' | 'patient',
): Promise<AuthTokens | null> {
  try {
    const mappedRole: AppRole =
      role === 'asha' || role === 'patient' ? 'field_worker' : role;
    const res = await registerUserV4({
      phone,
      password,
      fullName,
      role: mappedRole,
    });
    if (!res.session || res.pendingApproval) {
      return null;
    }
    return {
      token: res.session.token,
      refresh_token: '',
      user_id: res.session.user.userId,
      role: res.session.user.role,
    };
  } catch {
    return null;
  }
}

export async function loginWithServer(
  phone: string,
  password: string,
  role?: AppRole | 'asha' | 'patient',
): Promise<AuthTokens | null> {
  try {
    const mappedRole: AppRole | undefined =
      role === 'asha' || role === 'patient' ? 'field_worker' : role;
    const session = await loginWithIdentifier(phone, password, mappedRole);
    return {
      token: session.token,
      refresh_token: '',
      user_id: session.user.userId,
      role: session.user.role,
    };
  } catch {
    return null;
  }
}

export async function loginAshaWithServer(
  workerId: string,
  pin: string,
): Promise<AuthTokens | null> {
  return loginWithServer(workerId, pin, 'field_worker');
}

export async function logoutServer() {
  await logoutV4();
}
