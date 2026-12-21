import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchAdminLoginLogs, getStoredUser } from '../services/api';
import { formatDateTime } from '../utils/workflowUtils';
import { RoleBadge, StatusBadge } from '../components/WorkflowShared';

const ROLE_FILTERS = [
  { value: 'ALL', label: 'All Roles' },
  { value: 'admin', label: 'Admins' },
  { value: 'moderator', label: 'Moderators' },
  { value: 'doctor', label: 'Doctors' },
  { value: 'field_worker', label: 'ASHA / ICDS / CHO' },
  { value: 'patient', label: 'Patients' },
];

const EVENT_BADGE = {
  login: 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60',
  google_login: 'bg-sky-950/70 text-sky-300 border-sky-700/60',
  register: 'bg-amber-950/70 text-amber-300 border-amber-700/60',
  google_register: 'bg-indigo-950/70 text-indigo-300 border-indigo-700/60',
  admin_approved: 'bg-teal-950/70 text-teal-300 border-teal-700/60',
  admin_rejected: 'bg-rose-950/70 text-rose-300 border-rose-700/60',
  blocked_login: 'bg-orange-950/70 text-orange-300 border-orange-700/60',
  failed_login: 'bg-red-950/70 text-red-300 border-red-700/60',
  account_last_login: 'bg-slate-800 text-slate-200 border-slate-600',
  account_directory: 'bg-slate-800 text-slate-300 border-slate-600',
};

export default function AdminLoginLogsPage() {
  const currentUser = getStoredUser();
  const isLocalOwnerEmail =
    String(currentUser?.email || '').trim().toLowerCase() === 'malakarg95@gmail.com';
  const [data, setData] = useState({
    is_owner_gmail: isLocalOwnerEmail,
    sheet_owner_email: 'malakarg95@gmail.com',
    google_sheet_url: '',
    live_csv_url: '',
    total_events: 0,
    total_users: 0,
    rows: [],
  });
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [eventsOnly, setEventsOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      fetchAdminLoginLogs()
        .then((res) => {
          if (!cancelled && res) setData(res);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    poll();
    const timer = setInterval(poll, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const ownerUnlocked = Boolean(data?.is_owner_gmail) && isLocalOwnerEmail;
  const rows = ownerUnlocked && Array.isArray(data?.rows) ? data.rows : [];
  const filtered = rows.filter((r) => {
    if (roleFilter !== 'ALL' && String(r.role || '').toLowerCase() !== roleFilter) return false;
    if (eventsOnly && ['account_directory', 'account_last_login'].includes(r.event_type)) {
      return false;
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = [r.full_name, r.email, r.phone, r.username, r.worker_id, r.user_id, r.district, r.hub_name]
        .map((v) => String(v || '').toLowerCase())
        .join(' ');
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sheetFormula = data?.live_csv_url ? `=IMPORTDATA("${data.live_csv_url}")` : '';

  const copyText = async (label, val) => {
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopied(label);
      setTimeout(() => setCopied(''), 2500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  if (!loading && !ownerUnlocked) {
    return (
      <div className="max-w-2xl mx-auto mt-10 p-6 rounded-2xl bg-[#111C38] border border-amber-500/50 space-y-3 text-center font-sans">
        <p className="text-3xl">🔒</p>
        <h2 className="text-lg font-bold text-white">
          Private Live Login Sheet — Owner Access Only
        </h2>
        <p className="text-xs text-slate-300 leading-relaxed">
          This Google Sheet and live login directory is strictly locked to{' '}
          <strong className="text-emerald-300">malakarg95@gmail.com</strong>. You are currently signed in as{' '}
          <strong className="text-amber-200">{currentUser?.email || currentUser?.username || 'Admin'}</strong>.
        </p>
        <div className="pt-2">
          <Link
            to="/login"
            className="inline-block px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
          >
            🔵 Sign In with Google (malakarg95@gmail.com)
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-7xl font-sans">
      <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
            Live Audit &amp; Google Sheet Sync · {data.sheet_owner_email || 'malakarg95@gmail.com'}
          </span>
          <h2 className="text-xl font-bold text-white mt-0.5">
            Live All-Role Login &amp; Account Sheet (Website + APK)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Every Admin, Moderator, Doctor, ASHA/ICDS/CHO, and Patient login, registration, Google Sign-In, and Admin approval streams here live every 10s.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {data.google_sheet_url && (
            <a
              href={data.google_sheet_url}
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
            >
              📊 Open Google Sheet (malakarg95@gmail.com)
            </a>
          )}
          {data.live_csv_url && (
            <>
              <a
                href={data.live_csv_url}
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-2 rounded-lg bg-[#16254A] hover:bg-[#1E3366] text-emerald-300 border border-emerald-700/50 text-xs font-bold"
              >
                ⬇ Download Live CSV
              </a>
              <button
                type="button"
                onClick={() => copyText('formula', sheetFormula)}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
              >
                {copied === 'formula' ? '✓ Copied Sheet Formula' : '📋 Copy Google Sheet =IMPORTDATA()'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sheet Owner Setup Card */}
      {data.live_csv_url && (
        <div className="p-4 rounded-xl bg-emerald-950/25 border border-emerald-700/50 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-emerald-300">
              📊 Google Sheets Live Sync Formula for {data.sheet_owner_email || 'malakarg95@gmail.com'}
            </span>
            <span className="text-[11px] text-slate-400">
              {data.total_users} total accounts · {data.total_events} logged auth events
            </span>
          </div>
          <p className="text-[11px] text-slate-300">
            In Google Sheets (signed in as <strong>{data.sheet_owner_email || 'malakarg95@gmail.com'}</strong>), paste this in cell <strong>A1</strong> to keep a live auto-refreshing sheet of every login:
          </p>
          <code className="block p-2.5 rounded-lg bg-[#0B132B] border border-[#23355E] text-[11px] text-sky-300 font-mono break-all">
            {sheetFormula}
          </code>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {ROLE_FILTERS.map((rf) => (
            <button
              key={rf.value}
              type="button"
              onClick={() => setRoleFilter(rf.value)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                roleFilter === rf.value
                  ? 'bg-blue-600 text-white border-blue-500'
                  : 'bg-[#111C38] text-slate-300 border-[#23355E] hover:bg-[#1A284D]'
              }`}
            >
              {rf.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setEventsOnly((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
              eventsOnly
                ? 'bg-emerald-600 text-white border-emerald-500'
                : 'bg-[#111C38] text-slate-300 border-[#23355E]'
            }`}
          >
            {eventsOnly ? 'Showing Auth Events Only' : 'Include Account Snapshot'}
          </button>
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, email, phone, ID…"
          className="w-64 px-3 py-1.5 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </div>

      {/* Live Table */}
      <div className="rounded-2xl bg-[#111C38] border border-[#23355E] overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-400">Loading live login sheet…</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">No login records match this filter yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0E1736] text-[10px] uppercase text-slate-400 border-b border-[#23355E]">
                <tr>
                  <th className="py-3 px-3">Time (IST)</th>
                  <th className="py-3 px-3">Event</th>
                  <th className="py-3 px-3">Account &amp; IDs</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Email / Phone</th>
                  <th className="py-3 px-3">District &amp; Hub</th>
                  <th className="py-3 px-3">Platform / Auth</th>
                  <th className="py-3 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A284D]">
                {filtered.map((r, i) => {
                  const badgeCls =
                    EVENT_BADGE[r.event_type] || 'bg-slate-800 text-slate-200 border-slate-600';
                  return (
                    <tr key={`${r.user_id}-${r.created_at}-${i}`} className="hover:bg-[#162347]/50">
                      <td className="py-2.5 px-3 text-[11px] text-slate-300 whitespace-nowrap">
                        {r.event_time_ist || formatDateTime(r.created_at)}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${badgeCls}`}>
                          {String(r.event_type || '').replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="font-bold text-white">{r.full_name || '—'}</p>
                        <p className="text-[10px] text-slate-400 font-mono">
                          {r.worker_id || r.username || r.user_id}
                        </p>
                      </td>
                      <td className="py-2.5 px-3">
                        <RoleBadge role={r.role || 'user'} workerType={r.worker_type} />
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="text-slate-200">{r.email || '—'}</p>
                        <p className="text-[11px] text-slate-400 font-mono">{r.phone || '—'}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="text-[11px] text-blue-300">{r.hub_name || 'Midnapore Apex Hub (MMCH)'}</p>
                        <p className="text-[10px] text-slate-400">{r.district || 'Paschim Medinipur'}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <p className="text-[11px] text-slate-200 uppercase font-semibold">{r.platform || 'website'}</p>
                        <p className="text-[10px] text-slate-400">{r.auth_method || 'password'}</p>
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge status={r.status || 'active'} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
