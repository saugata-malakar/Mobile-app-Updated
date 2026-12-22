import type {AppRole, PhotoAngleType, ScreeningSegment} from '../types/app';

export interface SegmentMeta {
  id: ScreeningSegment;
  label: string;
  photoCount: 3 | 6;
  description: string;
}

export const SCREENING_SEGMENTS: SegmentMeta[] = [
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
    description: '3 diabetic foot ulcer photos with reference coin beside area',
  },
  {
    id: 'retinopathy',
    label: 'Retinopathy',
    photoCount: 3,
    description: '3 eye / retinal screening photos (Distance, Closer, Even Closer)',
  },
  {
    id: 'anemia',
    label: 'Anemia (3 Eye + 3 Hand)',
    photoCount: 6,
    description: '6 photos: 3 Eye photos (pallor) + 3 Hand/Palm photos',
  },
  {
    id: 'jaundice',
    label: 'Jaundice (3 Eye + 3 Hand)',
    photoCount: 6,
    description: '6 photos: 3 Eye photos (sclera) + 3 Hand/Palm photos',
  },
];

export function normalizeSegmentKey(raw?: string | null): ScreeningSegment {
  const s = String(raw || 'foot_ulcer')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (s === 'ratinopathy') {
    return 'retinopathy';
  }
  if (s === 'jundice') {
    return 'jaundice';
  }
  if (s === 'footulcer' || s === 'dfu') {
    return 'foot_ulcer';
  }
  const found = SCREENING_SEGMENTS.find(item => item.id === s);
  return found ? found.id : 'foot_ulcer';
}

export function getSegmentMeta(raw?: string | null): SegmentMeta {
  const key = normalizeSegmentKey(raw);
  return SCREENING_SEGMENTS.find(item => item.id === key) || SCREENING_SEGMENTS[1];
}

export interface PhotoStepGuide {
  photoNumber: 1 | 2 | 3 | 4 | 5 | 6;
  photoType: PhotoAngleType;
  title: string;
  instruction: string;
  badge: string;
}

export function getPhotoProtocolForSegment(
  rawSegment?: string | null,
): PhotoStepGuide[] {
  const seg = normalizeSegmentKey(rawSegment);
  if (seg === 'anemia' || seg === 'jaundice') {
    const cond = seg === 'anemia' ? 'Anemia Pallor' : 'Jaundice Icterus';
    return [
      {
        photoNumber: 1,
        photoType: 'eye_distant',
        title: '1. Eye — Full View (Distance)',
        instruction: `Show both eyes & face cleanly in natural light (${cond} screening).`,
        badge: 'Eye 1',
      },
      {
        photoNumber: 2,
        photoType: 'eye_closer',
        title: '2. Eye — Medium View (Closer)',
        instruction: `Move closer so the eye & lower eyelid fill half the frame (${cond}).`,
        badge: 'Eye 2',
      },
      {
        photoNumber: 3,
        photoType: 'eye_closeup',
        title: '3. Eye — Close-up (Even Closer)',
        instruction:
          seg === 'anemia'
            ? 'Gently pull lower eyelid down in sharp focus for conjunctival pallor.'
            : 'Close-up of white sclera & eye corner in natural light for yellow tint.',
        badge: 'Eye 3',
      },
      {
        photoNumber: 4,
        photoType: 'hand_distant',
        title: '4. Hand / Palm — Full View (Distance)',
        instruction:
          'Show the open palm clearly beside a reference coin in bright lighting.',
        badge: 'Hand 1',
      },
      {
        photoNumber: 5,
        photoType: 'hand_closer',
        title: '5. Hand / Palm — Medium View (Closer)',
        instruction:
          'Move closer so the palm & creases fill half the frame beside the coin.',
        badge: 'Hand 2',
      },
      {
        photoNumber: 6,
        photoType: 'hand_closeup',
        title: '6. Hand / Palm — Close-up (Even Closer)',
        instruction:
          'Close-up of palm creases and nail beds in sharp natural-light focus.',
        badge: 'Hand 3',
      },
    ];
  }

  const label = getSegmentMeta(seg).label;
  return [
    {
      photoNumber: 1,
      photoType: 'distant',
      title: `Photo 1 · ${label} Full View`,
      instruction: `Full View (${label}) — Show whole area cleanly with reference coin beside it.`,
      badge: 'Distance',
    },
    {
      photoNumber: 2,
      photoType: 'medium',
      title: `Photo 2 · ${label} Medium View`,
      instruction: `Medium View (${label}) — Area fills half the frame. Keep coin visible.`,
      badge: 'Closer',
    },
    {
      photoNumber: 3,
      photoType: 'close',
      title: `Photo 3 · ${label} Close-up`,
      instruction: `Close-up (${label}) — Area & reference coin in crisp focus.`,
      badge: 'Close-up',
    },
  ];
}

export const HUB_OPTIONS = [
  'Midnapore Apex Hub (MMCH)',
  'IIT Kharagpur — BC Roy Technology Hospital',
  'Kharagpur Sub-Divisional Hospital',
  'Bankura Sammilani Medical College',
  'Jhargram Super Specialty Hospital',
  'Tamluk District Hospital',
  'Other',
];

export const V4_COLORS = {
  bg: '#0B1220',
  card: 'rgba(15, 23, 42, 0.8)',
  cardSolid: '#0F172A',
  cardBorder: 'rgba(148, 163, 184, 0.22)',
  primary: '#2563EB',
  success: '#22C55E',
  warning: '#F59E0B',
  danger: '#EF4444',
  text: '#F8FAFC',
  mutedText: 'rgba(248, 250, 252, 0.72)',
  inputBg: 'rgba(15, 23, 42, 0.65)',
  chipBg: 'rgba(30, 41, 59, 0.9)',
};

export const V4_LIGHT_COLORS = {
  bg: '#F1F5F9',
  card: '#FFFFFF',
  cardBorder: '#CBD5E1',
  primary: '#2563EB',
  primaryDark: '#1D4ED8',
  success: '#16A34A',
  warning: '#D97706',
  danger: '#DC2626',
  text: '#0F172A',
  mutedText: '#475569',
  inputBg: '#F8FAFC',
  chipBg: '#E2E8F0',
};

export type AppThemeMode = 'dark' | 'light';

export function getThemePalette(mode: AppThemeMode) {
  return mode === 'light' ? V4_LIGHT_COLORS : V4_COLORS;
}

export function roleDisplayTitle(role: AppRole): string {
  switch (role) {
    case 'doctor':
      return 'Doctor';
    case 'field_worker':
      return 'ASHA / ICDS / CHO';
    case 'moderator':
      return 'Moderator';
    case 'admin':
      return 'Admin';
  }
}

export function statusBadgeInfo(status: string): {
  label: string;
  color: string;
  bg: string;
} {
  const s = (status || '').toLowerCase();
  switch (s) {
    case 'draft':
      return {label: 'Submitted', color: '#93C5FD', bg: 'rgba(37, 99, 235, 0.2)'};
    case 'submitted':
      return {label: 'Submitted', color: '#93C5FD', bg: 'rgba(37, 99, 235, 0.2)'};
    case 'ai_reviewed':
      return {
        label: 'Moderator Review',
        color: '#F59E0B',
        bg: 'rgba(245, 158, 11, 0.18)',
      };
    case 'moderator_approved':
      return {
        label: 'Doctor Reviewing',
        color: '#60A5FA',
        bg: 'rgba(59, 130, 246, 0.2)',
      };
    case 'accepted':
      return {
        label: 'Accepted ✓',
        color: '#22C55E',
        bg: 'rgba(34, 197, 94, 0.18)',
      };
    case 'doctor_completed':
    case 'paid':
      return {
        label: 'Paid ✓',
        color: '#22C55E',
        bg: 'rgba(34, 197, 94, 0.18)',
      };
    case 'credited':
      return {
        label: 'Credited ✓',
        color: '#34D399',
        bg: 'rgba(16, 185, 129, 0.18)',
      };
    case 'pending_credit':
      return {
        label: 'Pending Admin Credit',
        color: '#FBBF24',
        bg: 'rgba(245, 158, 11, 0.18)',
      };
    case 'rejected':
    case 'moderator_rejected':
      return {
        label: 'Rejected ✗',
        color: '#EF4444',
        bg: 'rgba(239, 68, 68, 0.18)',
      };
    default:
      return {
        label: status || 'Pending',
        color: '#CBD5E1',
        bg: 'rgba(148, 163, 184, 0.18)',
      };
  }
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) {
    return 'Just now';
  }
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) {
      return iso;
    }
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
