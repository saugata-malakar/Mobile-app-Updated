import { useEffect, useState } from 'react';
import {
  createSubmission,
  fetchMyPayments,
  fetchMySubmissions,
  fetchSubmissionDetail,
  getStoredUser,
  requestSubmissionEdit,
  submitWorkflowRecord,
  updateSubmission,
  uploadSubmissionPhoto,
} from '../services/api';
import {
  COMORBIDITY_OPTIONS,
  formatDateTime,
  formatRupees,
  getSegmentMeta,
  normalizeArray,
  normalizeSegmentKey,
  readFileAsBase64,
  SCREENING_SEGMENTS,
} from '../utils/workflowUtils';
import {
  CoinProtocolBanner,
  PhotoUploadProtocolGrid,
  PipelineTracker,
  SegmentBadge,
  StatusBadge,
} from '../components/WorkflowShared';

export default function FieldCollectorPortal() {
  const user = getStoredUser();
  const workerLabel = user?.worker_type || localStorage.getItem('worker_type') || 'ASHA';

  const [activeTab, setActiveTab] = useState('collect'); // 'collect' | 'history'
  const [mySubmissions, setMySubmissions] = useState([]);
  const [earnings, setEarnings] = useState({ total_earned: 0, paid: 0, pending: 0 });

  // Segment & Patient Details Form
  const [segment, setSegment] = useState('foot_ulcer');
  const [editingSubId, setEditingSubId] = useState('');
  const [isFollowup, setIsFollowup] = useState(false);
  const [patientId, setPatientId] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientAge, setPatientAge] = useState('');
  const [patientWeight, setPatientWeight] = useState('');
  const [bpSystolic, setBpSystolic] = useState('');
  const [bpDiastolic, setBpDiastolic] = useState('');
  const [bloodSugar, setBloodSugar] = useState('');
  const [district, setDistrict] = useState(user?.district || 'Paschim Medinipur');
  const [comorbidities, setComorbidities] = useState(['Type 2 Diabetes']);
  const [otherComorbidityText, setOtherComorbidityText] = useState('');

  // Draft Submission & Photos
  const [submissionId, setSubmissionId] = useState('');
  const [createdPatientId, setCreatedPatientId] = useState('');
  const [photosByNumber, setPhotosByNumber] = useState({});
  const [uploadingMap, setUploadingMap] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Edit Request Modal / Inline State
  const [editReqTarget, setEditReqTarget] = useState(null);
  const [editReqReason, setEditReqReason] = useState('');
  const [editReqBusy, setEditReqBusy] = useState(false);
  const [historyNotice, setHistoryNotice] = useState('');

  const segMeta = getSegmentMeta(segment);
  const requiredPhotoCount = segMeta.photoCount;

  const loadHistoryAndEarnings = async () => {
    try {
      const [subsRes, payRes] = await Promise.all([
        fetchMySubmissions(user?.user_id).catch(() => []),
        fetchMyPayments(user?.user_id).catch(() => null),
      ]);
      setMySubmissions(normalizeArray(subsRes, ['submissions', 'items']));
      if (payRes && typeof payRes === 'object') {
        const list = normalizeArray(payRes, ['payments', 'items']);
        const total = payRes.total_earned ?? list.reduce((s, p) => s + Number(p.amount || 0), 0);
        const paid = payRes.total_paid ?? list.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount || 0), 0);
        setEarnings({ total_earned: total, paid, pending: total - paid });
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchMySubmissions(user?.user_id).catch(() => []),
      fetchMyPayments(user?.user_id).catch(() => null),
    ]).then(([subsRes, payRes]) => {
      if (cancelled) return;
      setMySubmissions(normalizeArray(subsRes, ['submissions', 'items']));
      if (payRes && typeof payRes === 'object') {
        const list = normalizeArray(payRes, ['payments', 'items']);
        const total = payRes.total_earned ?? list.reduce((s, p) => s + Number(p.amount || 0), 0);
        const paid = payRes.total_paid ?? list.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount || 0), 0);
        setEarnings({ total_earned: total, paid, pending: total - paid });
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleComorbidity = (item) => {
    setComorbidities((prev) => {
      if (item === 'None') return ['None'];
      const cleaned = prev.filter((x) => x !== 'None');
      return cleaned.includes(item) ? cleaned.filter((x) => x !== item) : [...cleaned, item];
    });
  };

  const buildMergedComorbidities = () => {
    const base = comorbidities.filter((c) => c !== 'Other');
    if (comorbidities.includes('Other') && otherComorbidityText.trim()) {
      const custom = otherComorbidityText
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      return [...new Set([...base, ...custom])];
    }
    return base;
  };

  const ensureSubmissionDraft = async () => {
    if (submissionId) return submissionId;
    if (!patientName.trim() || !patientAge || !patientWeight || !bpSystolic || !bpDiastolic || !bloodSugar) {
      throw new Error('Please fill Patient Name, Age, Weight, Blood Pressure, and Blood Sugar before uploading photos.');
    }
    if (isFollowup && !patientId.trim()) {
      throw new Error('Please enter the existing Patient ID for a follow-up visit.');
    }
    const res = await createSubmission({
      segment,
      patient_name: patientName.trim(),
      patient_age: Number(patientAge),
      patient_weight_kg: Number(patientWeight),
      bp_systolic: Number(bpSystolic),
      bp_diastolic: Number(bpDiastolic),
      blood_sugar: Number(bloodSugar),
      comorbidities: buildMergedComorbidities(),
      district: district.trim(),
      is_followup: isFollowup ? 1 : 0,
      patient_id: isFollowup ? patientId.trim() : undefined,
      submitter_role: 'field_worker',
      worker_type: workerLabel,
    });
    const sub = res?.submission || res;
    const newId = sub?.submission_id;
    if (!newId) throw new Error('Backend did not return a submission_id.');
    setSubmissionId(newId);
    setCreatedPatientId(sub?.patient_id || '');
    return newId;
  };

  const handleSelectPhoto = async (step, file) => {
    setErrorMsg('');
    setSubmitResult(null);
    setUploadingMap((m) => ({ ...m, [step.number]: true }));
    try {
      const subId = await ensureSubmissionDraft();
      const base64 = await readFileAsBase64(file);
      const uploaded = await uploadSubmissionPhoto(subId, step.number, step.type, base64);
      setPhotosByNumber((prev) => ({
        ...prev,
        [step.number]: {
          ...(uploaded || {}),
          localPreview: base64,
        },
      }));
    } catch (err) {
      const msg = err?.response?.data?.detail || err?.message || 'Photo upload failed.';
      setErrorMsg(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } finally {
      setUploadingMap((m) => ({ ...m, [step.number]: false }));
    }
  };

  const handleFinalSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitResult(null);

    const neededNums = Array.from({ length: requiredPhotoCount }, (_, i) => i + 1);
    const missing = neededNums.filter((n) => !photosByNumber[n]);
    if (missing.length > 0) {
      setErrorMsg(
        requiredPhotoCount === 6
          ? `All 6 photos (3 Eye + 3 Hand) are required for ${segMeta.label}. Missing slots: ${missing.join(', ')}.`
          : 'All 3 photos (1. Distance, 2. Closer, 3. Even Closer) must be uploaded before submitting.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const subId = await ensureSubmissionDraft();
      if (editingSubId) {
        await updateSubmission(subId, {
          segment,
          patient_name: patientName.trim(),
          patient_age: Number(patientAge),
          patient_weight_kg: Number(patientWeight),
          bp_systolic: Number(bpSystolic),
          bp_diastolic: Number(bpDiastolic),
          blood_sugar: Number(bloodSugar),
          comorbidities: buildMergedComorbidities(),
          district: district.trim(),
        });
      }
      const res = await submitWorkflowRecord(subId);
      const sub = res?.submission || res || {};
      setSubmitResult({
        status: sub.status || 'ai_reviewed',
        ai_quality_passed: sub.ai_quality_passed ?? res?.ai_quality_passed ?? true,
        ai_rejection_reason: sub.ai_rejection_reason || res?.ai_rejection_reason || '',
        submission_id: subId,
        patient_id: sub.patient_id || createdPatientId,
      });
      setEditingSubId('');
      await loadHistoryAndEarnings();
    } catch (err) {
      const msg = err?.response?.data?.detail || err?.message || 'Submission failed.';
      setErrorMsg(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setSubmissionId('');
    setEditingSubId('');
    setCreatedPatientId('');
    setSegment('foot_ulcer');
    setPhotosByNumber({});
    setSubmitResult(null);
    setErrorMsg('');
    setPatientName('');
    setPatientAge('');
    setPatientWeight('');
    setBpSystolic('');
    setBpDiastolic('');
    setBloodSugar('');
    setPatientId('');
    setComorbidities(['Type 2 Diabetes']);
    setOtherComorbidityText('');
  };

  const startEditSubmission = async (item) => {
    setErrorMsg('');
    setSubmitResult(null);
    let full = item;
    try {
      const detail = await fetchSubmissionDetail(item.submission_id);
      if (detail) full = detail.submission ? { ...detail.submission, ...detail } : detail;
    } catch {
      // use list record
    }
    const segKey = normalizeSegmentKey(full.segment);
    setEditingSubId(full.submission_id);
    setSubmissionId(full.submission_id);
    setCreatedPatientId(full.patient_id || '');
    setPatientId(full.patient_id || '');
    setIsFollowup(Boolean(full.is_followup));
    setSegment(segKey);
    setPatientName(full.patient_name || '');
    setPatientAge(full.patient_age !== undefined && full.patient_age !== null ? String(full.patient_age) : '');
    setPatientWeight(full.patient_weight_kg !== undefined && full.patient_weight_kg !== null ? String(full.patient_weight_kg) : '');
    setBpSystolic(full.bp_systolic !== undefined && full.bp_systolic !== null ? String(full.bp_systolic) : '');
    setBpDiastolic(full.bp_diastolic !== undefined && full.bp_diastolic !== null ? String(full.bp_diastolic) : '');
    setBloodSugar(full.blood_sugar !== undefined && full.blood_sugar !== null ? String(full.blood_sugar) : '');
    setDistrict(full.district || user?.district || 'Paschim Medinipur');
    const loadedCom = Array.isArray(full.comorbidities) ? full.comorbidities : ['Type 2 Diabetes'];
    const presets = COMORBIDITY_OPTIONS.filter((x) => x !== 'Other');
    const customList = loadedCom.filter((c) => !presets.includes(c));
    setComorbidities([
      ...loadedCom.filter((c) => presets.includes(c)),
      ...(customList.length > 0 ? ['Other'] : []),
    ]);
    setOtherComorbidityText(customList.join(', '));

    const phMap = {};
    (full.photos || []).forEach((p, idx) => {
      const n = Number(p.photo_number || idx + 1);
      phMap[n] = p;
    });
    setPhotosByNumber(phMap);
    setActiveTab('collect');
  };

  const handleSubmitEditRequest = async () => {
    if (!editReqTarget || !editReqReason.trim()) return;
    setEditReqBusy(true);
    setHistoryNotice('');
    try {
      await requestSubmissionEdit(editReqTarget.submission_id, editReqReason.trim());
      setHistoryNotice(`✓ Edit request sent to Moderator for ${editReqTarget.submission_id}.`);
      setEditReqTarget(null);
      setEditReqReason('');
      await loadHistoryAndEarnings();
    } catch (err) {
      setHistoryNotice(err?.response?.data?.detail || err?.message || 'Could not send edit request.');
    } finally {
      setEditReqBusy(false);
    }
  };

  const uploadedCount = Array.from({ length: requiredPhotoCount }, (_, i) => i + 1).filter((n) =>
    Boolean(photosByNumber[n])
  ).length;

  return (
    <div className="space-y-6 max-w-6xl font-sans">
      {/* Header & Earnings */}
      <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded bg-teal-950 text-teal-300 border border-teal-700/60 text-[10px] font-bold uppercase">
              {workerLabel} Field Collector
            </span>
            <span className="text-xs text-slate-400">{district}</span>
          </div>
          <h2 className="text-xl font-bold text-white mt-1">
            ASHA / ICDS / CHO Data Collection Portal
          </h2>
          <p className="text-xs text-slate-400">
            Welcome, <strong className="text-slate-200">{user?.full_name || 'Field Worker'}</strong> · Earn{' '}
            <strong className="text-emerald-400">₹50</strong> per accepted record (₹50 Collector + ₹20 Moderator + ₹30 Doctor = ₹100)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="px-4 py-2 rounded-xl bg-[#0C152E] border border-emerald-700/50">
            <span className="block text-[10px] text-slate-400 uppercase font-bold">Total Earned</span>
            <span className="text-lg font-bold text-emerald-400">{formatRupees(earnings.total_earned)}</span>
          </div>
          <div className="inline-flex rounded-xl bg-[#0B132B] p-1 border border-[#23355E]">
            <button
              type="button"
              onClick={() => setActiveTab('collect')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold ${
                activeTab === 'collect' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              + Collect Record
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('history'); loadHistoryAndEarnings(); }}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold ${
                activeTab === 'history' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              My Submissions ({mySubmissions.length})
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'collect' ? (
        <form onSubmit={handleFinalSubmit} className="space-y-6">
          {/* Mandatory Field Collector Warning Banner */}
          <div className="p-4 rounded-xl bg-amber-950/35 border border-amber-600/50 flex items-start gap-3">
            <span className="text-xl shrink-0">⚠️</span>
            <div className="text-xs text-amber-100 space-y-1">
              <p className="font-bold uppercase tracking-wider text-amber-300">
                Field Collector Rule: Do NOT write diagnosis, severity, treatment, or medicine
              </p>
              <p className="text-amber-200/90">
                Your role is to record accurate patient vitals and capture/upload the 3 standardized photos with a coin beside the affected area.
                After AI quality verification and Moderator review, the attending Doctor will write the clinical diagnosis and prescription.
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-700/60 text-rose-200 text-xs font-semibold">
              ⚠ {errorMsg}
            </div>
          )}

          {submitResult && (
            <div
              className={`p-5 rounded-2xl border space-y-2 ${
                submitResult.ai_quality_passed
                  ? 'bg-emerald-950/35 border-emerald-600/60 text-emerald-100'
                  : 'bg-rose-950/35 border-rose-600/60 text-rose-100'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">
                  {submitResult.ai_quality_passed
                    ? '✅ AI Quality Check Passed — Sent to Moderator Review!'
                    : '❌ AI Quality Check Rejected — Please Retake & Resubmit'}
                </h3>
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
                >
                  + Start Next Patient
                </button>
              </div>
              <p className="text-xs">
                Submission ID: <strong className="font-mono">{submitResult.submission_id}</strong> · Patient ID:{' '}
                <strong className="font-mono">{submitResult.patient_id}</strong>
              </p>
              {submitResult.ai_quality_passed ? (
                <p className="text-xs text-emerald-300">
                  Pipeline: AI Check ✓ → Moderator Review (next) → Doctor Clinical Note → ₹50 credited to your account!
                </p>
              ) : (
                <p className="text-xs text-rose-300">
                  Reason: {submitResult.ai_rejection_reason || 'Blurry or incomplete photos. No payment credited.'}
                </p>
              )}
            </div>
          )}

          {/* Step 1: Patient Details */}
          <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  {editingSubId
                    ? `Editing Unlocked Submission (${editingSubId})`
                    : 'Step 1 · Select Segment & Patient Details'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {submissionId
                    ? `Active Record: ${submissionId} (${createdPatientId || 'Auto-assigned ID'}) · Segment: ${segMeta.label} (${requiredPhotoCount} photos)`
                    : 'First choose screening segment, then enter patient vitals before uploading photos'}
                </p>
              </div>

              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0C152E] border border-[#253966] text-xs font-semibold text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isFollowup}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setIsFollowup(e.target.checked)}
                  className="rounded text-blue-600"
                />
                <span>Follow-up Visit</span>
              </label>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0C152E] border border-blue-700/50 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-blue-300">
                  A. Select Screening Segment * ({requiredPhotoCount} Photos Required)
                </label>
                <SegmentBadge segment={segment} />
              </div>
              <select
                value={segment}
                disabled={Boolean(submissionId) && !editingSubId}
                onChange={(e) => {
                  const next = e.target.value;
                  setSegment(next);
                  const nextLimit = getSegmentMeta(next).photoCount;
                  if (nextLimit === 3) {
                    setPhotosByNumber((prev) => {
                      const trimmed = {};
                      [1, 2, 3].forEach((n) => {
                        if (prev[n]) trimmed[n] = prev[n];
                      });
                      return trimmed;
                    });
                  }
                }}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#091024] border border-[#253966] text-xs font-semibold text-white focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                {SCREENING_SEGMENTS.map((seg) => (
                  <option key={seg.id} value={seg.id}>
                    {seg.label} — {seg.description}
                  </option>
                ))}
              </select>
              {(segment === 'anemia' || segment === 'jaundice') && (
                <p className="text-[11px] text-amber-300 font-semibold">
                  📸 6 Image Slots Active: 3 Eye photos (Distance, Closer, Even Closer) + 3 Hand/Palm photos (Distance, Closer, Even Closer).
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {isFollowup && (
                <div>
                  <label className="block text-[10px] font-bold uppercase text-amber-300 mb-1">
                    Existing Patient ID *
                  </label>
                  <input
                    type="text"
                    value={patientId}
                    disabled={Boolean(submissionId) && !editingSubId}
                    onChange={(e) => setPatientId(e.target.value)}
                    placeholder="e.g. PAT_KGP_01"
                    className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-amber-600/60 text-xs text-white font-mono"
                  />
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Patient Full Name *</label>
                <input
                  type="text"
                  value={patientName}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setPatientName(e.target.value)}
                  placeholder="e.g. Ramesh Chandra Sen"
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Age (Years) *</label>
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={patientAge}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setPatientAge(e.target.value)}
                  placeholder="58"
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Weight (kg) *</label>
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  value={patientWeight}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setPatientWeight(e.target.value)}
                  placeholder="68.5"
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">BP Systolic (mmHg) *</label>
                <input
                  type="number"
                  min="50"
                  max="260"
                  value={bpSystolic}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setBpSystolic(e.target.value)}
                  placeholder="135"
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">BP Diastolic (mmHg) *</label>
                <input
                  type="number"
                  min="30"
                  max="160"
                  value={bpDiastolic}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setBpDiastolic(e.target.value)}
                  placeholder="85"
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Blood Sugar (mg/dL) *</label>
                <input
                  type="number"
                  step="0.1"
                  min="20"
                  value={bloodSugar}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setBloodSugar(e.target.value)}
                  placeholder="188"
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">District / Village</label>
                <input
                  type="text"
                  value={district}
                  disabled={Boolean(submissionId) && !editingSubId}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="Paschim Medinipur"
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1.5">Comorbidities</label>
              <div className="flex flex-wrap gap-2">
                {COMORBIDITY_OPTIONS.map((item) => {
                  const selected = comorbidities.includes(item);
                  return (
                    <button
                      key={item}
                      type="button"
                      disabled={Boolean(submissionId) && !editingSubId}
                      onClick={() => toggleComorbidity(item)}
                      className={`px-3 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                        selected
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-[#0C152E] text-slate-300 border-[#253966] hover:bg-[#162347]'
                      }`}
                    >
                      {selected ? '✓ ' : ''}
                      {item}
                    </button>
                  );
                })}
                </div>
              {comorbidities.includes('Other') && (
                <div className="mt-2.5">
                  <input
                    type="text"
                    value={otherComorbidityText}
                    disabled={Boolean(submissionId) && !editingSubId}
                    onChange={(e) => setOtherComorbidityText(e.target.value)}
                    placeholder="Write custom / other comorbidities (comma-separated, e.g. Thyroid, Asthma)..."
                    className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-blue-600/50 text-xs text-white placeholder-slate-500"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Step 2: Standardized 3 or 6 System Images */}
          <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Step 2 · Upload {requiredPhotoCount} Standardized Photos ({uploadedCount}/{requiredPhotoCount})
                </h3>
                <p className="text-[11px] text-slate-400">
                  {requiredPhotoCount === 6
                    ? 'Anemia / Jaundice Protocol: 3 Eye photos (1–3) + 3 Hand/Palm photos (4–6)'
                    : 'Sequence: 1. From a distance → 2. Closer → 3. Even closer (place coin beside affected area)'}
                </p>
              </div>
              {uploadedCount === requiredPhotoCount && (
                <span className="px-3 py-1 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-700/60 text-xs font-bold">
                  ✓ All {requiredPhotoCount} Photos Uploaded
                </span>
              )}
            </div>

            <CoinProtocolBanner />

            <PhotoUploadProtocolGrid
              segment={segment}
              photosByNumber={photosByNumber}
              uploadingMap={uploadingMap}
              onSelectFile={handleSelectPhoto}
            />
          </div>

          {/* Submit Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-5 rounded-2xl bg-[#111C38] border border-[#23355E]">
            <p className="text-xs text-slate-300">
              Submitting triggers automated AI Quality Check, then queues the record for Moderator review & Doctor validation.
            </p>
            <div className="flex gap-2">
              {submissionId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-2.5 rounded-xl bg-[#1A284D] hover:bg-[#23355E] text-slate-200 text-xs font-bold"
                >
                  Clear / New Form
                </button>
              )}
              <button
                type="submit"
                disabled={submitting || uploadedCount < requiredPhotoCount}
                className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow disabled:opacity-50"
              >
                {submitting
                  ? 'Running AI Quality Check…'
                  : editingSubId
                  ? 'Save Edited Record & Resubmit'
                  : 'Submit Record for AI & Moderator Review'}
              </button>
            </div>
          </div>
        </form>
      ) : (
        /* History & Pipeline Tracker Tab */
        <div className="p-5 rounded-2xl bg-[#111C38] border border-[#23355E] space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">My Field Submissions & Edit Requests</h3>
            <button
              type="button"
              onClick={loadHistoryAndEarnings}
              className="px-3 py-1.5 rounded-lg bg-[#1A284D] text-xs font-bold text-slate-200"
            >
              ↻ Refresh
            </button>
          </div>

          {historyNotice && (
            <div className="p-3 rounded-xl bg-blue-950/60 border border-blue-700/60 text-blue-200 text-xs font-semibold">
              {historyNotice}
            </div>
          )}

          {mySubmissions.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">You have not submitted any field records yet.</p>
          ) : (
            <div className="space-y-3">
              {mySubmissions.map((sub) => {
                const canDirectEdit =
                  ['draft', 'rejected'].includes(sub.status) || sub.edit_request_status === 'approved';
                const isEditPending = sub.edit_request_status === 'pending';
                return (
                  <div
                    key={sub.submission_id}
                    className="p-4 rounded-xl bg-[#0C152E] border border-[#23355E] flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-white">{sub.patient_name || 'Unnamed Patient'}</span>
                        <SegmentBadge segment={sub.segment} />
                        <StatusBadge status={sub.status} />
                        {sub.edit_request_status === 'approved' && (
                          <span className="px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-600/60 text-emerald-300 text-[10px] font-bold uppercase">
                            ✓ Edit Approved by Moderator
                          </span>
                        )}
                        {isEditPending && (
                          <span className="px-2 py-0.5 rounded bg-amber-950/70 border border-amber-600/60 text-amber-300 text-[10px] font-bold uppercase">
                            ⏳ Edit Pending Moderator
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 font-mono">
                        {sub.submission_id} · Patient {sub.patient_id} · {formatDateTime(sub.created_at)}
                      </p>
                      <PipelineTracker submission={sub} />
                      {(sub.ai_rejection_reason || sub.moderator_note) && (
                        <p className="text-[11px] text-slate-300">
                          Note: {sub.ai_rejection_reason || sub.moderator_note}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <p className="text-xs font-bold text-emerald-400">
                        {sub.status === 'accepted' || sub.status === 'paid' || sub.status === 'doctor_completed'
                          ? '₹50 Credited ✓'
                          : sub.status === 'rejected' || sub.status === 'moderator_rejected'
                          ? '₹0 (Rejected)'
                          : 'Pending ₹50'}
                      </p>
                      {canDirectEdit ? (
                        <button
                          type="button"
                          onClick={() => startEditSubmission(sub)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                        >
                          ✏️ Edit & Resubmit
                        </button>
                      ) : isEditPending ? (
                        <span className="text-[11px] text-amber-300 font-semibold">
                          Awaiting Moderator approval
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditReqTarget(sub);
                            setEditReqReason('');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold"
                        >
                          🔓 Request Edit from Moderator
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {editReqTarget && (
            <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
              <div className="bg-[#111C38] border border-[#253966] rounded-2xl max-w-md w-full p-5 space-y-3">
                <h4 className="text-sm font-bold text-white">
                  Request Edit Approval from Moderator
                </h4>
                <p className="text-xs text-slate-300">
                  Submission <strong className="font-mono">{editReqTarget.submission_id}</strong> ({editReqTarget.patient_name}). Explain what needs to be corrected:
                </p>
                <textarea
                  rows={3}
                  value={editReqReason}
                  onChange={(e) => setEditReqReason(e.target.value)}
                  placeholder="e.g. Correct blood sugar value and re-upload clearer Eye Photo #2"
                  className="w-full px-3 py-2 rounded-lg bg-[#0C152E] border border-[#253966] text-xs text-white"
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditReqTarget(null)}
                    className="px-3 py-1.5 rounded-lg bg-[#1A284D] text-slate-200 text-xs font-bold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={editReqBusy || !editReqReason.trim()}
                    onClick={handleSubmitEditRequest}
                    className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {editReqBusy ? 'Sending…' : 'Send Request to Moderator'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
