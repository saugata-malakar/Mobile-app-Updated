import {
  fetchWithTimeout,
  getApiBaseUrl,
  isMobileSandboxMode,
  isNetworkUnreachableError,
  setMobileSandboxMode,
} from '../config/api';
import * as sandbox from './mobileSandbox';
import type {
  AdminStats,
  AdminUserItem,
  CapturedPhoto,
  ClinicalNoteDraft,
  MedicalReportFile,
  ModeratorFieldWorkerItem,
  PatientDetailsDraft,
  PaymentItem,
  SubmissionPhotoItem,
  SubmissionRecord,
} from '../types/app';
import {getAuthSession, getAuthToken} from './authService';

async function authHeaders(
  extra?: Record<string, string>,
): Promise<Record<string, string>> {
  const token = await getAuthToken();
  const headers: Record<string, string> = {...(extra || {})};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (res.status === 404 || res.status === 405 || res.status >= 502) {
    throw new Error('Network request failed');
  }
  const text = await res.text();
  if (text && text.trim().toLowerCase().startsWith('<!doctype html')) {
    throw new Error('Network request failed');
  }
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {detail: text};
  }
  if (!res.ok) {
    const msg =
      (typeof data?.detail === 'string' && data.detail) ||
      (typeof data?.message === 'string' && data.message) ||
      (typeof data?.error === 'string' && data.error) ||
      `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return (data?.data !== undefined ? data.data : data) as T;
}

async function withWorkflowFallback<T>(
  remoteFn: () => Promise<T>,
  sandboxFn: () => Promise<T>,
): Promise<T> {
  const token = await getAuthToken();
  if (isMobileSandboxMode() || token?.startsWith('offline_jwt_')) {
    setMobileSandboxMode(true);
    return sandboxFn();
  }
  try {
    const res = await remoteFn();
    setMobileSandboxMode(false);
    return res;
  } catch (err) {
    if (isNetworkUnreachableError(err)) {
      setMobileSandboxMode(true);
      return sandboxFn();
    }
    throw err;
  }
}

export function resolvePhotoUri(
  photo?: Partial<SubmissionPhotoItem> | null,
): string | null {
  if (!photo) {
    return null;
  }
  if (photo.photo_data) {
    return photo.photo_data.startsWith('data:')
      ? photo.photo_data
      : `data:image/jpeg;base64,${photo.photo_data}`;
  }
  const url = photo.annotated_url || photo.file_url;
  if (!url) {
    return null;
  }
  if (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('data:') ||
    url.startsWith('file://') ||
    url.startsWith('content://')
  ) {
    return url;
  }
  const base = getApiBaseUrl();
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

export async function pingServerHealth(customUrl?: string): Promise<boolean> {
  const target = (customUrl || getApiBaseUrl()).replace(/\/+$/, '');
  try {
    const res = await fetchWithTimeout(`${target}/health`, {}, 8000);
    if (!res.ok) {
      setMobileSandboxMode(true);
      return false;
    }
    const text = await res.text();
    if (text.trim().toLowerCase().startsWith('<!doctype html')) {
      setMobileSandboxMode(true);
      return false;
    }
    setMobileSandboxMode(false);
    return true;
  } catch {
    setMobileSandboxMode(true);
    return false;
  }
}

export async function createSubmission(
  details: PatientDetailsDraft,
): Promise<SubmissionRecord> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/submissions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            segment: details.segment || 'foot_ulcer',
            patient_id:
              details.isFollowup && details.patientId?.trim()
                ? details.patientId.trim()
                : undefined,
            patient_name: details.patientName.trim() || 'Unnamed Patient',
            patient_age: details.age,
            patient_weight_kg: details.weightKg,
            patient_bp_systolic: details.bpSystolic,
            patient_bp_diastolic: details.bpDiastolic,
            bp_systolic: details.bpSystolic,
            bp_diastolic: details.bpDiastolic,
            patient_blood_sugar: details.bloodSugar,
            blood_sugar: details.bloodSugar,
            patient_comorbidities: details.comorbidities,
            comorbidities: details.comorbidities,
            district: details.district || session?.user.district || undefined,
            is_followup: details.isFollowup,
            submitted_by_user_id: session?.user.userId,
            submitter_role: session?.user.role,
            worker_type: session?.user.workerType,
          }),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxCreateSubmission(details, {
        userId: session?.user.userId,
        fullName: session?.user.fullName,
        role: session?.user.role,
        workerType: session?.user.workerType,
        district: session?.user.district,
      }),
  );
}

export async function updateSubmission(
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
): Promise<SubmissionRecord> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/submissions/${submissionId}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify(updates),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxUpdateSubmission(submissionId, updates, {
        userId: session?.user.userId,
        role: session?.user.role,
      }),
  );
}

export async function requestSubmissionEdit(
  submissionId: string,
  reason: string,
): Promise<SubmissionRecord> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/submissions/${submissionId}/request-edit`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({reason}),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () => sandbox.sandboxRequestEdit(submissionId, reason),
  );
}

export async function getModeratorEditRequests(
  status?: 'pending' | 'approved' | 'rejected' | 'all',
): Promise<SubmissionRecord[]> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const qs = status ? `?status=${encodeURIComponent(status)}` : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/edit-requests${qs}`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{requests: SubmissionRecord[]}>(res);
      return data.requests || [];
    },
    () => sandbox.sandboxGetModeratorEditRequests(status),
  );
}

export async function approveModeratorEditRequest(
  submissionId: string,
  note?: string,
): Promise<SubmissionRecord> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/${submissionId}/edit-approve`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(note ? {note} : {}),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxModeratorEditDecision(
        submissionId,
        'approved',
        {note},
        session?.user.fullName,
      ),
  );
}

export async function rejectModeratorEditRequest(
  submissionId: string,
  reason?: string,
): Promise<SubmissionRecord> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/${submissionId}/edit-reject`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(reason ? {reason} : {}),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxModeratorEditDecision(
        submissionId,
        'rejected',
        {reason},
        session?.user.fullName,
      ),
  );
}

export async function uploadSubmissionPhoto(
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
  return withWorkflowFallback(
    async () => {
      const baseUrl = getApiBaseUrl();
      if (photo.base64) {
        const headers = await authHeaders({'Content-Type': 'application/json'});
        const res = await fetchWithTimeout(
          `${baseUrl}/api/v1/submissions/${submissionId}/photos`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              photo_number: photo.photoNumber,
              photo_type: photo.photoType,
              image_base64: photo.base64,
            }),
          },
          15000,
        );
        return parseJsonOrThrow(res);
      }

      const headers = await authHeaders();
      const form = new FormData();
      form.append('photo_number', String(photo.photoNumber));
      form.append('photo_type', photo.photoType);
      form.append('file', {
        uri: photo.uri,
        type: photo.mimeType || 'image/jpeg',
        name: photo.fileName || `photo_${photo.photoNumber}.jpg`,
      } as any);

      const res = await fetchWithTimeout(
        `${baseUrl}/api/v1/submissions/${submissionId}/photos`,
        {
          method: 'POST',
          headers,
          body: form,
        },
        15000,
      );
      return parseJsonOrThrow(res);
    },
    () => sandbox.sandboxUploadPhoto(submissionId, photo),
  );
}

export async function uploadSubmissionReport(
  submissionId: string,
  report: MedicalReportFile,
): Promise<{report_id?: string; file_url?: string; file_name?: string}> {
  return withWorkflowFallback(
    async () => {
      const baseUrl = getApiBaseUrl();
      if (report.base64) {
        const headers = await authHeaders({'Content-Type': 'application/json'});
        const res = await fetchWithTimeout(
          `${baseUrl}/api/v1/submissions/${submissionId}/reports`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              file_base64: report.base64,
              file_name: report.fileName || 'medical_report.jpg',
              file_type: report.mimeType || 'image/jpeg',
            }),
          },
          15000,
        );
        return parseJsonOrThrow(res);
      }

      const headers = await authHeaders();
      const form = new FormData();
      form.append('file', {
        uri: report.uri,
        type: report.mimeType || 'image/jpeg',
        name: report.fileName || 'medical_report.jpg',
      } as any);

      const res = await fetchWithTimeout(
        `${baseUrl}/api/v1/submissions/${submissionId}/reports`,
        {
          method: 'POST',
          headers,
          body: form,
        },
        15000,
      );
      return parseJsonOrThrow(res);
    },
    () => sandbox.sandboxUploadReport(submissionId, report),
  );
}

export async function addClinicalNote(
  submissionId: string,
  note: ClinicalNoteDraft,
): Promise<void> {
  const session = await getAuthSession();
  await withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/submissions/${submissionId}/clinical-note`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            diagnosis: note.diagnosis,
            severity: note.severity || undefined,
            treatment_needed: note.treatmentNeeded || undefined,
            medication: note.medication || undefined,
          }),
        },
        5000,
      );
      await parseJsonOrThrow(res);
    },
    () =>
      sandbox.sandboxAddClinicalNote(submissionId, note, {
        userId: session?.user.userId,
        fullName: session?.user.fullName,
      }),
  );
}

export async function submitForAiCheck(
  submissionId: string,
): Promise<SubmissionRecord> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/submissions/${submissionId}/submit`,
        {
          method: 'POST',
          headers,
        },
        15000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () => sandbox.sandboxSubmitForAiCheck(submissionId),
  );
}

export async function getMySubmissions(): Promise<SubmissionRecord[]> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const qs = session?.user.userId
        ? `?user_id=${encodeURIComponent(session.user.userId)}`
        : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/submissions/my${qs}`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{submissions: SubmissionRecord[]}>(
        res,
      );
      return data.submissions || [];
    },
    () => sandbox.sandboxGetMySubmissions(session?.user.userId),
  );
}

export async function getSubmissionDetail(
  submissionId: string,
): Promise<SubmissionRecord> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/submissions/${submissionId}`,
        {headers},
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () => sandbox.sandboxGetSubmissionDetail(submissionId),
  );
}

export async function getMyPayments(): Promise<{
  payments: PaymentItem[];
  total_earned: number;
  total_pending: number;
}> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const qs = session?.user.userId
        ? `?user_id=${encodeURIComponent(session.user.userId)}`
        : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/payments/my${qs}`,
        {headers},
        5000,
      );
      return parseJsonOrThrow(res);
    },
    () => sandbox.sandboxGetMyPayments(session?.user.userId),
  );
}

// ── Moderator APIs ────────────────────────────────────────────────────────────
export async function getModeratorFieldWorkers(): Promise<
  ModeratorFieldWorkerItem[]
> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/field-workers`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{
        field_workers: ModeratorFieldWorkerItem[];
      }>(res);
      return data.field_workers || [];
    },
    () =>
      sandbox.sandboxGetModeratorFieldWorkers(
        session?.user.role === 'moderator' ? session.user.userId : undefined,
      ),
  );
}

export async function getModeratorQueue(
  status?: 'all' | 'ai_reviewed' | 'moderator_approved' | 'moderator_rejected',
  workerId?: string,
): Promise<SubmissionRecord[]> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const params: string[] = [];
      if (status) {
        params.push(`status=${encodeURIComponent(status)}`);
      }
      if (workerId) {
        params.push(`worker_id=${encodeURIComponent(workerId)}`);
      }
      const qs = params.length ? `?${params.join('&')}` : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/queue${qs}`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{queue: SubmissionRecord[]}>(res);
      return data.queue || [];
    },
    () =>
      sandbox.sandboxGetModeratorQueue(
        status,
        workerId,
        session?.user.role === 'moderator' ? session.user.userId : undefined,
      ),
  );
}

export async function approveModeratorSubmission(
  submissionId: string,
  note?: string,
): Promise<SubmissionRecord> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/${submissionId}/approve`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(note ? {note} : {}),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxApproveModeratorSubmission(submissionId, note, {
        userId: session?.user.userId,
        fullName: session?.user.fullName,
      }),
  );
}

export async function rejectModeratorSubmission(
  submissionId: string,
  reason: string,
): Promise<SubmissionRecord> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/${submissionId}/reject`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({reason}),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxRejectModeratorSubmission(submissionId, reason, {
        userId: session?.user.userId,
        fullName: session?.user.fullName,
      }),
  );
}

export async function revertModeratorApproval(
  submissionId: string,
  reason?: string,
): Promise<SubmissionRecord> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/moderator/${submissionId}/revert`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(reason ? {reason} : {}),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () => sandbox.sandboxRevertModeratorApproval(submissionId, reason),
  );
}

// ── Doctor Queue APIs ─────────────────────────────────────────────────────────
export async function getDoctorQueue(): Promise<SubmissionRecord[]> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/doctor/queue`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{queue: SubmissionRecord[]}>(res);
      return data.queue || [];
    },
    () => sandbox.sandboxGetDoctorQueue(),
  );
}

export async function validateDoctorSubmission(
  submissionId: string,
  note: ClinicalNoteDraft,
): Promise<SubmissionRecord> {
  const session = await getAuthSession();
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/doctor/${submissionId}/validate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            diagnosis: note.diagnosis,
            severity: note.severity || undefined,
            treatment_needed: note.treatmentNeeded || undefined,
            medication: note.medication || undefined,
          }),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxValidateDoctorSubmission(submissionId, note, {
        userId: session?.user.userId,
        fullName: session?.user.fullName,
      }),
  );
}

// ── Admin APIs ────────────────────────────────────────────────────────────────
export async function getAdminStats(): Promise<AdminStats> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/stats`,
        {headers},
        5000,
      );
      return parseJsonOrThrow<AdminStats>(res);
    },
    () => sandbox.sandboxGetAdminStats(),
  );
}

export async function getAdminLoginLogs(): Promise<{
  is_owner_gmail?: boolean;
  sheet_owner_email: string;
  google_sheet_url?: string;
  live_csv_url: string;
  total_events: number;
  total_users: number;
  rows: Array<Record<string, any>>;
}> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/login-logs`,
        {headers},
        8000,
      );
      return parseJsonOrThrow(res);
    },
    async () => {
      const users = await sandbox.sandboxGetAdminUsers();
      return {
        is_owner_gmail: false,
        sheet_owner_email: 'malakarg95@gmail.com',
        google_sheet_url: '',
        live_csv_url: '',
        total_events: 0,
        total_users: users.length,
        rows: users.map(u => ({
          event_time_ist: u.created_at,
          event_type: 'account_directory',
          role: u.role,
          worker_type: u.worker_type || '',
          full_name: u.full_name,
          user_id: u.user_id,
          username: u.username || '',
          worker_id: u.worker_id || '',
          email: u.email || '',
          phone: u.phone || '',
          status: u.status,
          district: u.district || 'Paschim Medinipur',
          hub_name: u.hub_name || 'Midnapore Apex Hub (MMCH)',
          platform: 'offline_device',
          auth_method: 'password',
        })),
      };
    },
  );
}

export async function getAdminUsers(
  role?: string,
  search?: string,
  status?: string,
): Promise<AdminUserItem[]> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const params: string[] = [];
      if (role) {
        params.push(`role=${encodeURIComponent(role)}`);
      }
      if (search) {
        params.push(`search=${encodeURIComponent(search)}`);
      }
      if (status) {
        params.push(`status=${encodeURIComponent(status)}`);
      }
      const qs = params.length ? `?${params.join('&')}` : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/users${qs}`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{users: AdminUserItem[]}>(res);
      return data.users || [];
    },
    () => sandbox.sandboxGetAdminUsers(role, search, status),
  );
}

export async function updateAdminUser(
  userId: string,
  updates: {
    status?: 'pending' | 'active' | 'rejected' | 'suspended';
    role?: string;
    district?: string;
    assigned_moderator_id?: string;
    new_password?: string;
  },
): Promise<AdminUserItem> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/users/${userId}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify(updates),
        },
        5000,
      );
      return parseJsonOrThrow<AdminUserItem>(res);
    },
    () => sandbox.sandboxUpdateAdminUser(userId, updates),
  );
}

export async function approveAdminUser(userId: string): Promise<AdminUserItem> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/users/${userId}/approve`,
        {
          method: 'POST',
          headers,
        },
        5000,
      );
      return parseJsonOrThrow<AdminUserItem>(res);
    },
    () => sandbox.sandboxUpdateAdminUser(userId, {status: 'active'}),
  );
}

export async function rejectAdminUser(
  userId: string,
  reason?: string,
): Promise<AdminUserItem> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/users/${userId}/reject`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(reason ? {reason} : {}),
        },
        5000,
      );
      return parseJsonOrThrow<AdminUserItem>(res);
    },
    () => sandbox.sandboxUpdateAdminUser(userId, {status: 'rejected'}),
  );
}

export async function getAdminSubmissions(
  status?: string,
  submitterRole?: string,
  search?: string,
): Promise<SubmissionRecord[]> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const params: string[] = [];
      if (status) {
        params.push(`status=${encodeURIComponent(status)}`);
      }
      if (submitterRole) {
        params.push(`role=${encodeURIComponent(submitterRole)}`);
        params.push(`submitter_role=${encodeURIComponent(submitterRole)}`);
      }
      if (search) {
        params.push(`search=${encodeURIComponent(search)}`);
      }
      const qs = params.length ? `?${params.join('&')}` : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/submissions${qs}`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{submissions: SubmissionRecord[]}>(
        res,
      );
      return data.submissions || [];
    },
    () => sandbox.sandboxGetAdminSubmissions(status, submitterRole, search),
  );
}

export async function overrideAdminSubmission(
  submissionId: string,
  decision: 'accepted' | 'rejected',
  reason?: string,
): Promise<SubmissionRecord> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/submissions/${submissionId}/override`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({status: decision, reason: reason || undefined}),
        },
        5000,
      );
      return parseJsonOrThrow<SubmissionRecord>(res);
    },
    () =>
      sandbox.sandboxOverrideAdminSubmission(submissionId, decision, reason),
  );
}

export async function getAdminPayments(
  role?: string,
  status?: string,
): Promise<PaymentItem[]> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const params: string[] = [];
      if (role) {
        params.push(`role=${encodeURIComponent(role)}`);
      }
      if (status) {
        params.push(`status=${encodeURIComponent(status)}`);
      }
      const qs = params.length ? `?${params.join('&')}` : '';
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/payments${qs}`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{payments: PaymentItem[]}>(res);
      return data.payments || [];
    },
    () => sandbox.sandboxGetAdminPayments(role, status),
  );
}

export async function creditAdminPayment(
  paymentId: string,
): Promise<PaymentItem> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/payments/${paymentId}/credit`,
        {
          method: 'POST',
          headers,
        },
        5000,
      );
      return parseJsonOrThrow<PaymentItem>(res);
    },
    () => sandbox.sandboxCreditAdminPayment(paymentId),
  );
}

export async function createManualAdminPayment(payload: {
  user_id: string;
  amount: number;
  description?: string;
  status?: string;
}): Promise<PaymentItem> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/payments/manual`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        },
        5000,
      );
      return parseJsonOrThrow<PaymentItem>(res);
    },
    () => sandbox.sandboxCreateManualAdminPayment(payload),
  );
}

export async function markAdminPaymentPaid(
  paymentId: string,
): Promise<PaymentItem> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders({'Content-Type': 'application/json'});
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/payments/${paymentId}/mark-paid`,
        {
          method: 'POST',
          headers,
        },
        5000,
      );
      return parseJsonOrThrow<PaymentItem>(res);
    },
    () => sandbox.sandboxMarkAdminPaymentPaid(paymentId),
  );
}

export async function getAdminRates(): Promise<Record<string, number>> {
  return withWorkflowFallback(
    async () => {
      const headers = await authHeaders();
      const res = await fetchWithTimeout(
        `${getApiBaseUrl()}/api/v1/admin/rates`,
        {headers},
        5000,
      );
      const data = await parseJsonOrThrow<{rates?: Record<string, number>}>(
        res,
      );
      return (data.rates || data) as Record<string, number>;
    },
    () => sandbox.sandboxGetAdminRates(),
  );
}
