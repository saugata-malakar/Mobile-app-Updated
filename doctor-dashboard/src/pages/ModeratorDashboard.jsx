import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  fetchModeratorEditRequests,
  fetchModeratorFieldWorkers,
  fetchModeratorQueue,
  fetchMyPayments,
  fetchSubmissionDetail,
  getStoredUser,
  moderatorApprove,
  moderatorApproveEdit,
  moderatorReject,
  moderatorRejectEdit,
  moderatorRevertApproval,
} from '../services/api';
import {
  formatDateTime,
  formatRupees,
  normalizeArray,
} from '../utils/workflowUtils';
import {
  RoleBadge,
  SegmentBadge,
  StatusBadge,
  ThreePhotoInspector,
} from '../components/WorkflowShared';

const REJECT_REASONS = [
  'Blurry / Out of focus photo(s)',
  'Reference coin missing or obscured',
  'Wound / body part cropped or covered',
  'Filter / edited / unnatural lighting',
  'Incomplete photo sequence (3 or 6 shots required)',
  'Suspected duplicate or mismatched patient record',
  'Other (specify below)',
];

const QUEUE_TABS = [
  { key: 'ai_reviewed', label: 'Pending Review' },
  { key: 'edit_requests', label: 'Edit Requests' },
  { key: 'moderator_approved', label: 'Approved' },
  { key: 'moderator_rejected', label: 'Rejected' },
  { key: 'all', label: 'All History' },
];

export default function ModeratorDashboard() {
  const user = getStoredUser();
  const [statusTab, setStatusTab] = useState('ai_reviewed');
  const [queue, setQueue] = useState([]);
  const [editRequests, setEditRequests] = useState([]);
  const [fieldWorkers, setFieldWorkers] = useState([]);
  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [selected, setSelected] = useState(null);
  const [earnings, setEarnings] = useState({ total_earned: 0, count: 0 });
  const [loading, setLoading] = useState(true);

  const [approveNote, setApproveNote] = useState('');
  const [rejectReasonKey, setRejectReasonKey] = useState(REJECT_REASONS[0]);
  const [rejectCustomText, setRejectCustomText] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const loadQueueAndEarnings = async (tab = statusTab, workerId = selectedWorkerId) => {
    setLoading(true);
    try {
      const [qRes, erRes, fwRes, pRes] = await Promise.all([
        tab === 'edit_requests'
          ? fetchModeratorEditRequests('all')
          : fetchModeratorQueue(tab, workerId),
        fetchModeratorEditRequests('pending').catch(() => ({ requests: [] })),
        fetchModeratorFieldWorkers().catch(() => ({ field_workers: [] })),
        fetchMyPayments(user?.user_id).catch(() => null),
      ]);
      const items =
        tab === 'edit_requests'
          ? normalizeArray(qRes, ['requests', 'submissions', 'items'])
          : normalizeArray(qRes, ['queue', 'submissions', 'items']);
      const pendingEdits = normalizeArray(erRes, ['requests', 'items']);
      const workers = normalizeArray(fwRes, ['field_workers', 'users', 'items']);
      setQueue(items);
      setEditRequests(pendingEdits);
      setFieldWorkers(workers);

      if (items.length > 0) {
        const keep = items.find((i) => i.submission_id === selected?.submission_id) || items[0];
        selectSubmission(keep);
      } else {
        setSelected(null);
      }

      if (pRes && typeof pRes === 'object') {
        const payList = normalizeArray(pRes, ['payments', 'items']);
        const total = pRes.total_earned ?? payList.reduce((acc, p) => acc + Number(p.amount || 0), 0);
        setEarnings({ total_earned: total, count: payList.length });
      }
    } catch (err) {
      setFeedback(err?.response?.data?.detail || 'Could not load moderator queue.');
    } finally {
      setLoading(false);
    }
  };

  const selectSubmission = async (item) => {
    setSelected(item);
    setApproveNote('');
    setRejectCustomText('');
    try {
      const full = await fetchSubmissionDetail(item.submission_id);
      if (full) {
        setSelected(full.submission ? { ...full.submission, ...full } : full);
      }
    } catch {
      // keep queue item data
    }
  };

  useEffect(() => {
    let cancelled = false;
    const syncModeratorQueue = (autoSelectFirst) => {
      Promise.all([
        statusTab === 'edit_requests'
          ? fetchModeratorEditRequests('all')
          : fetchModeratorQueue(statusTab, selectedWorkerId),
        fetchModeratorEditRequests('pending').catch(() => ({ requests: [] })),
        fetchModeratorFieldWorkers().catch(() => ({ field_workers: [] })),
        fetchMyPayments(user?.user_id).catch(() => null),
      ])
        .then(([qRes, erRes, fwRes, pRes]) => {
          if (cancelled) return;
          const items =
            statusTab === 'edit_requests'
              ? normalizeArray(qRes, ['requests', 'submissions', 'items'])
              : normalizeArray(qRes, ['queue', 'submissions', 'items']);
          const pendingEdits = normalizeArray(erRes, ['requests', 'items']);
          const workers = normalizeArray(fwRes, ['field_workers', 'users', 'items']);
          setQueue(items);
          setEditRequests(pendingEdits);
          setFieldWorkers(workers);
          if (autoSelectFirst) {
            if (items.length > 0) {
              const keep = items.find((i) => i.submission_id === selected?.submission_id) || items[0];
              selectSubmission(keep);
            } else {
              setSelected(null);
            }
          }
          if (pRes && typeof pRes === 'object') {
            const payList = normalizeArray(pRes, ['payments', 'items']);
            const total = pRes.total_earned ?? payList.reduce((acc, p) => acc + Number(p.amount || 0), 0);
            setEarnings({ total_earned: total, count: payList.length });
          }
        })
        .catch((err) => {
          if (!cancelled) setFeedback(err?.response?.data?.detail || 'Could not load moderator queue.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    syncModeratorQueue(true);
    const timer = setInterval(() => syncModeratorQueue(false), 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusTab, selectedWorkerId]);

  const handleEditDecision = async (decision) => {
    if (!selected) return;
    setActionBusy(true);
    setFeedback('');
    try {
      if (decision === 'approve') {
        await moderatorApproveEdit(selected.submission_id, approveNote.trim() || 'Edit approved by Moderator');
        setFeedback(`✓ Edit unlocked for ${selected.submission_id}! Field worker can now modify & resubmit.`);
      } else {
        await moderatorRejectEdit(selected.submission_id, rejectCustomText.trim() || 'Edit request declined');
        setFeedback(`✕ Edit request rejected for ${selected.submission_id}.`);
      }
      await loadQueueAndEarnings(statusTab);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || 'Failed to update edit request.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!selected) return;
    setActionBusy(true);
    setFeedback('');
    try {
      await moderatorApprove(selected.submission_id, approveNote.trim() || '3-photo protocol & coin verified.');
      setFeedback(`✓ Approved ${selected.submission_id}! Forwarded to Doctor Queue (incentive pending Admin credit).`);
      await loadQueueAndEarnings(statusTab);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || 'Failed to approve submission.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevertApproval = async () => {
    if (!selected) return;
    setActionBusy(true);
    setFeedback('');
    try {
      await moderatorRevertApproval(
        selected.submission_id,
        approveNote.trim() || 'Approval cancelled/reverted by moderator for re-verification.'
      );
      setFeedback(`↩️ Reverted ${selected.submission_id} back to Pending Review.`);
      await loadQueueAndEarnings(statusTab);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || 'Failed to revert approval.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReject = async () => {
    if (!selected) return;
    const finalReason =
      rejectReasonKey === 'Other (specify below)'
        ? rejectCustomText.trim()
        : rejectCustomText.trim()
        ? `${rejectReasonKey}: ${rejectCustomText.trim()}`
        : rejectReasonKey;

    if (!finalReason) {
      setFeedback('Please provide a rejection reason.');
      return;
    }

    setActionBusy(true);
    setFeedback('');
    try {
      await moderatorReject(selected.submission_id, finalReason);
      setFeedback(`✕ Rejected ${selected.submission_id} with reason: "${finalReason}".`);
      await loadQueueAndEarnings(statusTab);
    } catch (err) {
      setFeedback(err?.response?.data?.detail || 'Failed to reject submission.');
    } finally {
      setActionBusy(false);
    }
  };

  const isPendingReview = selected && String(selected.status).toLowerCase() === 'ai_reviewed';

  return (
    <div className="space-y-5 max-w-7xl font-sans">
      {/* Header + Earnings Strip */}
      <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-violet-400">
            Moderator QA Workstation · ₹20 per Verified Record
          </span>
          <h2 className="text-xl font-bold text-white mt-0.5">ASHA / ICDS / CHO Review Queue</h2>
          <p className="text-xs text-slate-400">
            Verify patient vitals, 3-shot image clarity & reference coin placement before forwarding to Doctor Clinical Note Queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="px-4 py-2 rounded-xl bg-[#0C152E] border border-emerald-700/50">
            <span className="block text-[10px] text-slate-400 uppercase font-bold">Moderator Earnings</span>
            <span className="text-base font-bold text-emerald-400">{formatRupees(earnings.total_earned)}</span>
            <span className="text-[10px] text-slate-400 ml-1.5">({earnings.count} payouts)</span>
          </div>
          <Link
            to="/field-collector"
            className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow"
          >
            ➕ Add Patient / Screening Data
          </Link>
          <button
            type="button"
            onClick={() => loadQueueAndEarnings(statusTab)}
            className="px-3.5 py-2.5 rounded-xl bg-[#1A284D] hover:bg-[#23355E] text-white text-xs font-bold border border-[#2A3F75]"
          >
            ↻ Refresh Queue
          </button>
        </div>
      </div>

      {/* Assigned Field Workers Panel */}
      <div className="p-4 rounded-2xl bg-[#111C38] border border-[#23355E] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
              👥 Field Workers Under You ({fieldWorkers.length})
            </h3>
            <p className="text-[11px] text-slate-400">
              Click any assigned ASHA / ICDS / CHO worker to filter their submitted records for review & Doctor forwarding.
            </p>
          </div>
          {selectedWorkerId && (
            <button
              type="button"
              onClick={() => setSelectedWorkerId('')}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold"
            >
              Show All My Workers
            </button>
          )}
        </div>

        {fieldWorkers.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">
            No ASHA / ICDS / CHO workers are registered under you yet. When a field worker selects your name at registration, they appear here automatically.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {fieldWorkers.map((fw) => {
              const isSelectedFw = selectedWorkerId === fw.user_id;
              return (
                <button
                  key={fw.user_id}
                  type="button"
                  onClick={() =>
                    setSelectedWorkerId((prev) => (prev === fw.user_id ? '' : fw.user_id))
                  }
                  className={`text-left p-3 rounded-xl border transition-all ${
                    isSelectedFw
                      ? 'bg-[#1D2E5E] border-amber-400 ring-1 ring-amber-400/50'
                      : 'bg-[#0C152E] border-[#22335A] hover:border-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white truncate">
                      {fw.full_name || fw.username}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-950/70 border border-emerald-700/50 text-emerald-300 text-[10px] font-bold">
                      {fw.worker_type || 'ASHA'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {fw.district || 'West Bengal'} · <span className="font-mono">{fw.worker_id || fw.user_id}</span>
                  </p>
                  <div className="flex items-center justify-between gap-2 mt-2 text-[10px]">
                    <span className="text-amber-300 font-bold">
                      {fw.pending_moderator_count ?? 0} pending
                    </span>
                    <span className="text-emerald-300 font-bold">
                      {fw.approved_count ?? 0} approved
                    </span>
                    <span className="text-slate-400">
                      {fw.total_submissions ?? 0} total
                    </span>
                    {fw.status !== 'active' && (
                      <span className="text-rose-300 uppercase font-bold">{fw.status}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {QUEUE_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setStatusTab(t.key)}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
              statusTab === t.key
                ? 'bg-violet-600 text-white border-violet-500 shadow'
                : 'bg-[#111C38] text-slate-300 border-[#23355E] hover:bg-[#1A284D]'
            }`}
          >
            {t.label}
            {t.key === 'edit_requests' && editRequests.length > 0 ? ` (${editRequests.length})` : ''}
          </button>
        ))}
      </div>

      {statusTab !== 'edit_requests' && editRequests.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-600/60 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-amber-200 font-semibold">
            🔓 <strong>{editRequests.length} field worker edit request(s)</strong> awaiting Moderator approval.
          </p>
          <button
            type="button"
            onClick={() => setStatusTab('edit_requests')}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
          >
            Review Edit Requests →
          </button>
        </div>
      )}

      {feedback && (
        <div className="p-3 rounded-xl bg-blue-950/50 border border-blue-700/50 text-blue-200 text-xs font-semibold">
          {feedback}
        </div>
      )}

      {/* Side-by-side Queue & Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left List */}
        <div className="lg:col-span-4 rounded-2xl bg-[#111C38] border border-[#23355E] overflow-hidden flex flex-col max-h-[75vh]">
          <div className="p-3.5 border-b border-[#1E2E54] bg-[#0E1736] flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Queue ({queue.length})
            </span>
          </div>

          <div className="overflow-y-auto divide-y divide-[#1A284D] flex-1">
            {loading ? (
              <p className="p-6 text-center text-xs text-slate-400">Loading queue…</p>
            ) : queue.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-400">No submissions in this queue.</p>
            ) : (
              queue.map((item) => {
                const isActive = selected?.submission_id === item.submission_id;
                return (
                  <button
                    key={item.submission_id}
                    type="button"
                    onClick={() => selectSubmission(item)}
                    className={`w-full text-left p-3.5 transition-colors space-y-1.5 ${
                      isActive ? 'bg-[#1B2D5B] border-l-4 border-l-violet-500' : 'hover:bg-[#152246]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white truncate">
                        {item.patient_name || 'Unnamed Patient'}
                      </span>
                      <RoleBadge role={item.submitter_role} workerType={item.worker_type} />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span className="font-mono">{item.patient_id}</span>
                      <span>{item.district || 'West Bengal'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                      <StatusBadge status={item.status} />
                      <SegmentBadge segment={item.segment} />
                      {item.edit_request_status === 'pending' && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-900/70 text-amber-200 text-[9px] font-bold uppercase">
                          Edit Req
                        </span>
                      )}
                      <span className="text-[10px] text-slate-500">{formatDateTime(item.created_at)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Inspector */}
        <div className="lg:col-span-8 rounded-2xl bg-[#111C38] border border-[#23355E] p-5 space-y-5">
          {!selected ? (
            <div className="py-16 text-center text-xs text-slate-400">
              Select an ASHA / ICDS / CHO submission from the left queue to inspect its photos and approve or reject.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1E2E54] pb-4">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg font-bold text-white">{selected.patient_name || 'Unnamed Patient'}</h3>
                    <SegmentBadge segment={selected.segment} />
                    <StatusBadge status={selected.status} />
                    <RoleBadge role={selected.submitter_role} workerType={selected.worker_type} />
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    Collected by <strong className="text-slate-200">{selected.submitted_by_name || selected.submitted_by_user_id}</strong> ·{' '}
                    <span className="font-mono">{selected.submission_id}</span> · Patient <span className="font-mono">{selected.patient_id}</span>
                  </p>
                </div>
                {selected.ai_quality_passed !== undefined && (
                  <span
                    className={`px-3 py-1 rounded-lg text-xs font-bold border ${
                      selected.ai_quality_passed
                        ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                        : 'bg-rose-950/60 text-rose-300 border-rose-700/60'
                    }`}
                  >
                    {selected.ai_quality_passed ? '✓ AI Quality Check Passed' : '✕ AI Quality Check Failed'}
                  </span>
                )}
              </div>

              {selected.edit_request_status === 'pending' && (
                <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/60 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      🔓 Field Worker Edit Request Pending Your Approval
                    </h4>
                    <span className="text-[10px] text-amber-200 font-mono">
                      Requested: {formatDateTime(selected.edit_requested_at)}
                    </span>
                  </div>
                  <p className="text-xs text-amber-100">
                    <strong>Reason:</strong> {selected.edit_request_reason || 'Needs correction'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleEditDecision('approve')}
                      className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                    >
                      ✓ Approve Edit Request (Unlock Form)
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => handleEditDecision('reject')}
                      className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold disabled:opacity-50"
                    >
                      ✕ Decline Edit Request
                    </button>
                  </div>
                </div>
              )}

              {/* Patient Vitals */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-[#0C152E] border border-[#23355E]">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Age / Weight</span>
                  <p className="text-xs font-bold text-white mt-0.5">
                    {selected.patient_age ?? '—'} yrs · {selected.patient_weight_kg ?? '—'} kg
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#0C152E] border border-[#23355E]">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Blood Pressure</span>
                  <p className="text-xs font-bold text-white mt-0.5">
                    {selected.bp_systolic ?? '—'}/{selected.bp_diastolic ?? '—'} mmHg
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[#0C152E] border border-[#23355E]">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Blood Sugar</span>
                  <p className="text-xs font-bold text-white mt-0.5">{selected.blood_sugar ?? '—'} mg/dL</p>
                </div>
                <div className="p-3 rounded-xl bg-[#0C152E] border border-[#23355E]">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Comorbidities</span>
                  <p className="text-xs font-semibold text-slate-200 mt-0.5 truncate">
                    {Array.isArray(selected.comorbidities)
                      ? selected.comorbidities.join(', ') || 'None'
                      : selected.comorbidities_json || 'None'}
                  </p>
                </div>
              </div>

              {/* Dynamic 3 or 6 Zoomable Photos */}
              <ThreePhotoInspector photos={selected.photos || []} segment={selected.segment} />

              {/* Review Actions */}
              {isPendingReview ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#1E2E54]">
                  {/* Approve Box */}
                  <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-700/40 space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                      Approve & Forward to Doctor (+₹20)
                    </h4>
                    <textarea
                      rows={2}
                      value={approveNote}
                      onChange={(e) => setApproveNote(e.target.value)}
                      placeholder="Optional QA verification note (e.g. All 3 angles clear, coin visible)…"
                      className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white placeholder-slate-500"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={handleApprove}
                      className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow disabled:opacity-50"
                    >
                      {actionBusy ? 'Processing…' : '✓ Approve Submission (Credit ₹20)'}
                    </button>
                  </div>

                  {/* Reject Box */}
                  <div className="p-4 rounded-xl bg-rose-950/20 border border-rose-700/40 space-y-3">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-rose-300">
                      Reject with Reason (₹0)
                    </h4>
                    <select
                      value={rejectReasonKey}
                      onChange={(e) => setRejectReasonKey(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                    >
                      {REJECT_REASONS.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={rejectCustomText}
                      onChange={(e) => setRejectCustomText(e.target.value)}
                      placeholder="Additional details for field collector…"
                      className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white placeholder-slate-500"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={handleReject}
                      className="w-full py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow disabled:opacity-50"
                    >
                      {actionBusy ? 'Processing…' : '✕ Reject Submission'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#0C152E] border border-[#23355E] flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
                  <div>
                    <strong>Review Outcome:</strong> {selected.moderator_decision || selected.status}{' '}
                    {selected.moderator_note ? `— "${selected.moderator_note}"` : ''}
                  </div>
                  {String(selected.status).toLowerCase() === 'moderator_approved' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={handleRevertApproval}
                      className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow disabled:opacity-50"
                    >
                      {actionBusy ? 'Reverting…' : '↩️ Cancel / Revert Approval'}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
