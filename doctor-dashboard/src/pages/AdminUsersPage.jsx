import { useEffect, useRef, useState } from 'react';
import {
  approveAdminUser,
  fetchAdminUsers,
  rejectAdminUser,
  updateAdminUser,
} from '../services/api';
import { formatDateTime, normalizeArray } from '../utils/workflowUtils';
import { RoleBadge, StatusBadge } from '../components/WorkflowShared';

const ROLE_FILTERS = [
  { value: 'ALL', label: 'All Roles' },
  { value: 'doctor', label: 'Doctors' },
  { value: 'field_worker', label: 'ASHA / ICDS / CHO' },
  { value: 'moderator', label: 'Moderators' },
  { value: 'admin', label: 'Admins' },
  { value: 'patient', label: 'Patients' },
];

const STATUS_FILTERS = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'pending', label: '⏳ Pending Verification' },
  { value: 'active', label: '✓ Active / Verified' },
  { value: 'rejected', label: '✕ Rejected' },
  { value: 'suspended', label: '⛔ Suspended' },
];

export default function AdminUsersPage() {
  const [users, setUsers] = useState([]);
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [feedback, setFeedback] = useState('');
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPwInput, setResetPwInput] = useState('');
  const searchRef = useRef(search);

  useEffect(() => {
    searchRef.current = search;
  }, [search]);

  const loadUsers = async (r = roleFilter, s = search, st = statusFilter) => {
    setLoading(true);
    try {
      const res = await fetchAdminUsers(r, s, st);
      setUsers(normalizeArray(res, ['users', 'items']));
    } catch (err) {
      setFeedback(err?.response?.data?.detail || err?.message || 'Could not load users from backend.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const syncUsers = () => {
      fetchAdminUsers(roleFilter, searchRef.current, statusFilter)
        .then((res) => {
          if (!cancelled) setUsers(normalizeArray(res, ['users', 'items']));
        })
        .catch((err) => {
          if (!cancelled) setFeedback(err?.response?.data?.detail || err?.message || 'Could not load users from backend.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    syncUsers();
    const timer = setInterval(syncUsers, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [roleFilter, statusFilter]);

  const handleApprove = async (user) => {
    setBusyId(user.user_id);
    setFeedback('');
    try {
      await approveAdminUser(user.user_id);
      setUsers((prev) => prev.map((u) => (u.user_id === user.user_id ? { ...u, status: 'active' } : u)));
      setFeedback(`✓ Verified & approved ${user.full_name || user.user_id} (${user.role}). They can now sign in.`);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || err?.message || 'Failed to approve user.');
    } finally {
      setBusyId('');
    }
  };

  const handleReject = async (user) => {
    setBusyId(user.user_id);
    setFeedback('');
    try {
      await rejectAdminUser(user.user_id);
      setUsers((prev) => prev.map((u) => (u.user_id === user.user_id ? { ...u, status: 'rejected' } : u)));
      setFeedback(`✕ Rejected registration for ${user.full_name || user.user_id}.`);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || err?.message || 'Failed to reject user.');
    } finally {
      setBusyId('');
    }
  };

  const handleToggleStatus = async (user) => {
    const nextStatus = user.status === 'active' ? 'suspended' : 'active';
    setBusyId(user.user_id);
    setFeedback('');
    try {
      await updateAdminUser(user.user_id, { status: nextStatus });
      setUsers((prev) => prev.map((u) => (u.user_id === user.user_id ? { ...u, status: nextStatus } : u)));
      setFeedback(`Updated ${user.full_name || user.user_id} status to ${nextStatus}.`);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || err?.message || 'Failed to update user status.');
    } finally {
      setBusyId('');
    }
  };

  const handleRoleChange = async (user, nextRole) => {
    if (nextRole === user.role) return;
    setBusyId(user.user_id);
    setFeedback('');
    try {
      await updateAdminUser(user.user_id, { role: nextRole });
      setUsers((prev) => prev.map((u) => (u.user_id === user.user_id ? { ...u, role: nextRole } : u)));
      setFeedback(`Changed ${user.full_name || user.user_id} role to ${nextRole}.`);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || err?.message || 'Failed to change user role.');
    } finally {
      setBusyId('');
    }
  };

  const handleResetPasswordSubmit = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPwInput.length < 4) {
      setFeedback('Password must be at least 4 characters.');
      return;
    }
    setBusyId(resetTarget.user_id);
    setFeedback('');
    try {
      await updateAdminUser(resetTarget.user_id, { new_password: resetPwInput });
      setFeedback(
        `✓ Password updated for ${resetTarget.full_name || resetTarget.username || resetTarget.user_id}. They can sign in immediately.`,
      );
      setResetTarget(null);
      setResetPwInput('');
    } catch (err) {
      setFeedback(err?.response?.data?.detail || err?.message || 'Failed to reset user password.');
    } finally {
      setBusyId('');
    }
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadUsers(roleFilter, search, statusFilter);
  };

  const pendingCount = users.filter((u) => u.status === 'pending').length;

  return (
    <div className="space-y-5 max-w-7xl font-sans">
      <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400">Admin · Identity & Verification Gate</span>
          <h2 className="text-xl font-bold text-white mt-0.5">
            User Verification & Role Management
          </h2>
          <p className="text-xs text-slate-400">
            Every newly registered account (Doctor, ASHA/ICDS/CHO, Moderator, Admin, Patient) must be verified by Admin before sign-in.
          </p>
        </div>

        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, phone, worker ID…"
            className="w-64 px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
          >
            Search
          </button>
        </form>
      </div>

      {pendingCount > 0 && statusFilter !== 'pending' && (
        <div className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-600/60 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-amber-200 font-semibold">
            ⏳ <strong>{pendingCount} account(s)</strong> awaiting Admin verification!
          </p>
          <button
            type="button"
            onClick={() => setStatusFilter('pending')}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
          >
            Show Pending Only
          </button>
        </div>
      )}

      {/* Status & Role Filters */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((sf) => (
            <button
              key={sf.value}
              type="button"
              onClick={() => setStatusFilter(sf.value)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                statusFilter === sf.value
                  ? 'bg-amber-600 text-white border-amber-500'
                  : 'bg-[#111C38] text-slate-300 border-[#23355E] hover:bg-[#1A284D]'
              }`}
            >
              {sf.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {ROLE_FILTERS.map((rf) => (
            <button
              key={rf.value}
              type="button"
              onClick={() => setRoleFilter(rf.value)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                roleFilter === rf.value
                  ? 'bg-blue-600 text-white border-blue-500'
                  : 'bg-[#111C38] text-slate-300 border-[#23355E] hover:bg-[#1A284D]'
              }`}
            >
              {rf.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-blue-950/50 border border-blue-700/50 text-blue-200 text-xs font-semibold">
          {feedback}
        </div>
      )}

      {/* Users Table */}
      <div className="rounded-2xl bg-[#111C38] border border-[#23355E] overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-400">Loading registered accounts…</div>
        ) : users.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">No users matched the current filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0E1736] text-[10px] uppercase text-slate-400 border-b border-[#23355E]">
                <tr>
                  <th className="py-3 px-4">User & IDs</th>
                  <th className="py-3 px-4">Contact</th>
                      <th className="py-3 px-4">Role / Subtype</th>
                  <th className="py-3 px-4">Hub / District / Spec.</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Change Role</th>
                  <th className="py-3 px-4 text-right">Admin Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A284D]">
                {users.map((u) => {
                  const isPending = u.status === 'pending';
                  return (
                    <tr
                      key={u.user_id}
                      className={`hover:bg-[#162347]/50 ${isPending ? 'bg-amber-950/20' : ''}`}
                    >
                      <td className="py-3 px-4">
                        <p className="font-bold text-white">{u.full_name || u.username || 'Unnamed'}</p>
                        <p className="text-[10px] text-slate-400 font-mono">
                          {u.worker_id || u.username || u.user_id}
                        </p>
                        <p className="text-[10px] text-slate-500">{formatDateTime(u.created_at)}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-200">{u.email || '—'}</p>
                        <p className="text-[11px] text-slate-400 font-mono">{u.phone || '—'}</p>
                      </td>
                      <td className="py-3 px-4">
                        <RoleBadge role={u.role} workerType={u.worker_type} />
                        {u.role === 'field_worker' && (
                          <p className="text-[10px] text-amber-300 mt-1">
                            Mod: {u.assigned_moderator_name || u.assigned_moderator_id || 'Unassigned'}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-300">
                        <p className="text-[11px] font-semibold text-blue-300">
                          {u.hub_name || 'Midnapore Apex Hub'}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {u.district || u.specialization || '—'}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={u.status || 'active'} />
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.role}
                          disabled={busyId === u.user_id}
                          onChange={(e) => handleRoleChange(u, e.target.value)}
                          className="px-2 py-1 rounded bg-[#0C152E] border border-[#253966] text-xs text-white"
                        >
                          <option value="doctor">doctor</option>
                          <option value="field_worker">field_worker</option>
                          <option value="moderator">moderator</option>
                          <option value="admin">admin</option>
                          <option value="patient">patient</option>
                        </select>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {isPending && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === u.user_id}
                                onClick={() => handleApprove(u)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                              >
                                ✓ Verify & Approve
                              </button>
                              <button
                                type="button"
                                disabled={busyId === u.user_id}
                                onClick={() => handleReject(u)}
                                className="px-2.5 py-1 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-[11px] font-bold"
                              >
                                ✕ Reject
                              </button>
                            </>
                          )}
                          {!isPending && (
                            <button
                              type="button"
                              disabled={busyId === u.user_id}
                              onClick={() => handleToggleStatus(u)}
                              className={`px-3 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                u.status === 'active'
                                  ? 'bg-rose-950/60 hover:bg-rose-900 text-rose-300 border-rose-700/60'
                                  : 'bg-emerald-950/60 hover:bg-emerald-900 text-emerald-300 border-emerald-700/60'
                              }`}
                            >
                              {u.status === 'active' ? 'Suspend' : 'Activate'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === u.user_id}
                            onClick={() => {
                              setResetTarget(u);
                              setResetPwInput('');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-[#16254A] hover:bg-[#1E3366] text-blue-200 border border-[#2B437E] text-[11px] font-bold"
                          >
                            🔑 Reset PW
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPasswordSubmit}
            className="w-full max-w-md rounded-2xl bg-[#111C38] border border-[#253966] p-5 space-y-4 shadow-2xl"
          >
            <div>
              <h3 className="text-base font-bold text-white">Reset User Password</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {resetTarget.full_name || resetTarget.username} ({resetTarget.role} ·{' '}
                {resetTarget.worker_id || resetTarget.email || resetTarget.user_id})
              </p>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-300 uppercase mb-1">
                New Password (min 4 chars)
              </label>
              <input
                type="text"
                value={resetPwInput}
                onChange={(e) => setResetPwInput(e.target.value)}
                placeholder="Enter new login password..."
                required
                className="w-full px-3 py-2 rounded-lg bg-[#091024] border border-[#22335A] text-white text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setResetTarget(null);
                  setResetPwInput('');
                }}
                className="px-4 py-2 rounded-lg bg-[#1C2C52] hover:bg-[#243766] text-slate-200 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === resetTarget.user_id}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
              >
                Save New Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
