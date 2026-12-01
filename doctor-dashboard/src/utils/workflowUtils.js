export const SCREENING_SEGMENTS = [
  {
    id: 'skin',
    label: 'Skin',
    photoCount: 3,
    description: '3 standardized skin lesion photos (Distance, Closer, Even Closer)',
  },
  {
    id: 'foot_ulcer',
    label: 'Foot Ulcer',
    photoCount: 3,
    description: '3 standardized diabetic foot ulcer photos with reference coin',
  },
  {
    id: 'retinopathy',
    label: 'Retinopathy',
    photoCount: 3,
    description: '3 standardized eye / retinal screening photos (Distance, Closer, Even Closer)',
  },
  {
    id: 'anemia',
    label: 'Anemia (3 Eye + 3 Hand)',
    photoCount: 6,
    description: '6 photos required: 3 Eye photos (conjunctiva pallor) + 3 Hand/Palm photos',
  },
  {
    id: 'jaundice',
    label: 'Jaundice (3 Eye + 3 Hand)',
    photoCount: 6,
    description: '6 photos required: 3 Eye photos (sclera icterus) + 3 Hand/Palm photos',
  },
];

export function normalizeSegmentKey(raw) {
  const s = String(raw || 'foot_ulcer').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'ratinopathy') return 'retinopathy';
  if (s === 'jundice') return 'jaundice';
  if (s === 'footulcer' || s === 'dfu') return 'foot_ulcer';
  return SCREENING_SEGMENTS.some((x) => x.id === s) ? s : 'foot_ulcer';
}

export function getSegmentMeta(raw) {
  const key = normalizeSegmentKey(raw);
  return SCREENING_SEGMENTS.find((x) => x.id === key) || SCREENING_SEGMENTS[1];
}

export function getPhotoProtocolStepsForSegment(segment) {
  const seg = normalizeSegmentKey(segment);
  if (seg === 'anemia' || seg === 'jaundice') {
    const label = seg === 'anemia' ? 'Anemia Pallor' : 'Jaundice Icterus';
    return [
      {
        number: 1,
        type: 'eye_distant',
        group: 'Eye',
        title: '1. Eye — From a Distance',
        shortTitle: 'Eye Distance',
        instruction: `Show both eyes & face cleanly in even natural light (${label} check).`,
        tip: 'No beauty filters or harsh flash glare on the eyes.',
      },
      {
        number: 2,
        type: 'eye_closer',
        group: 'Eye',
        title: '2. Eye — Closer',
        shortTitle: 'Eye Closer',
        instruction: `Move closer so the eye & lower eyelid fill half the frame (${label} check).`,
        tip: 'Hold camera steady; keep iris/sclera & lower eyelid sharp.',
      },
      {
        number: 3,
        type: 'eye_closeup',
        group: 'Eye',
        title: '3. Eye — Even Closer',
        shortTitle: 'Eye Close-up',
        instruction:
          seg === 'anemia'
            ? 'Gently pull lower eyelid down in clear focus to inspect conjunctival pallor.'
            : 'Close-up of white sclera & eye corner in natural light for yellow tint check.',
        tip: 'Tap to focus directly on the lower eyelid/sclera.',
      },
      {
        number: 4,
        type: 'hand_distant',
        group: 'Hand',
        title: '4. Hand / Palm — From a Distance',
        shortTitle: 'Hand Distance',
        instruction: 'Show the full open palm beside a reference coin under even lighting.',
        tip: 'Relax fingers flat; keep coin beside palm for color/scale.',
      },
      {
        number: 5,
        type: 'hand_closer',
        group: 'Hand',
        title: '5. Hand / Palm — Closer',
        shortTitle: 'Hand Closer',
        instruction: 'Move closer so the palm & palm creases fill half the frame beside coin.',
        tip: 'Avoid shadows across the palm lines.',
      },
      {
        number: 6,
        type: 'hand_closeup',
        group: 'Hand',
        title: '6. Hand / Palm — Even Closer',
        shortTitle: 'Hand Close-up',
        instruction: 'Close-up of palm creases and nail beds in sharp natural-light focus.',
        tip: 'Capture true skin color without camera beauty enhancement.',
      },
    ];
  }

  const segLabel = getSegmentMeta(seg).label;
  return PHOTO_PROTOCOL_STEPS.map((step) => ({
    ...step,
    group: segLabel,
    title: `${step.number}. ${segLabel} — ${step.title.replace(/^\d+\.\s*/, '')}`,
  }));
}

export const PHOTO_PROTOCOL_STEPS = [
  {
    number: 1,
    type: 'distant',
    title: '1. From a Distance',
    shortTitle: 'Distance View',
    instruction: 'Shows the whole body part (e.g. full foot/limb). Place a reference coin flat beside the affected area.',
    tip: 'Keep camera steady, good even light, no fingers covering lesion or coin.',
  },
  {
    number: 2,
    type: 'medium',
    title: '2. Closer',
    shortTitle: 'Closer View',
    instruction: 'Move closer so the affected area fills about half the frame, with the reference coin clearly visible beside it.',
    tip: 'Hold parallel to skin surface to minimize perspective distortion.',
  },
  {
    number: 3,
    type: 'close',
    title: '3. Even Closer',
    shortTitle: 'Even Closer',
    instruction: 'Close-up in sharp focus so wound margins, tissue color, and the adjacent reference coin fill the frame.',
    tip: 'Tap to focus. Avoid flash glare, filters, or cropping out the wound edge.',
  },
];

export const HUB_OPTIONS = [
  'Midnapore Apex Hub (MMCH)',
  'IIT Kharagpur — BC Roy Technology Hospital',
  'Kharagpur Sub-Divisional Hospital',
  'Bankura Sammilani Medical College',
  'Jhargram Super Specialty Hospital',
  'Tamluk District Hospital',
  'Other',
];

export const COMORBIDITY_OPTIONS = [
  'Type 2 Diabetes',
  'Type 1 Diabetes',
  'Hypertension',
  'Kidney Disease',
  'Heart Disease',
  'Neuropathy',
  'Peripheral Artery Disease',
  'Other',
  'None',
];

export function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

export function normalizeArray(payload, keys = ['items', 'submissions', 'users', 'payments', 'queue']) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const k of keys) {
    if (Array.isArray(payload[k])) return payload[k];
  }
  return [];
}

export function formatRupees(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
