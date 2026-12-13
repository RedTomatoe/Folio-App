import React from 'react';
import type { AcademicAvatarId } from '../types/folio';

export interface AcademicAvatarOption {
  id: AcademicAvatarId;
  label: string;
  discipline: string;
  bgClass: string;
  fgClass: string;
  ringClass: string;
}

export const ACADEMIC_AVATAR_OPTIONS: readonly AcademicAvatarOption[] = [
  {
    id: 'atom',
    label: 'Atomic Orbitals',
    discipline: 'Physics',
    bgClass: 'bg-sky-50',
    fgClass: 'text-sky-700',
    ringClass: 'ring-sky-200',
  },
  {
    id: 'microscope',
    label: 'Optical Microscope',
    discipline: 'Biology',
    bgClass: 'bg-emerald-50',
    fgClass: 'text-emerald-700',
    ringClass: 'ring-emerald-200',
  },
  {
    id: 'dna',
    label: 'Double Helix',
    discipline: 'Genetics',
    bgClass: 'bg-indigo-50',
    fgClass: 'text-indigo-700',
    ringClass: 'ring-indigo-200',
  },
  {
    id: 'telescope',
    label: 'Observatory Dome',
    discipline: 'Astronomy',
    bgClass: 'bg-slate-100',
    fgClass: 'text-slate-800',
    ringClass: 'ring-slate-300',
  },
  {
    id: 'flask',
    label: 'Erlenmeyer Flask',
    discipline: 'Chemistry',
    bgClass: 'bg-amber-50',
    fgClass: 'text-amber-700',
    ringClass: 'ring-amber-200',
  },
  {
    id: 'compass',
    label: 'Drafting Compass',
    discipline: 'Mathematics',
    bgClass: 'bg-rose-50',
    fgClass: 'text-rose-700',
    ringClass: 'ring-rose-200',
  },
  {
    id: 'manuscript',
    label: 'Archive Codex',
    discipline: 'Humanities',
    bgClass: 'bg-stone-100',
    fgClass: 'text-stone-700',
    ringClass: 'ring-stone-300',
  },
  {
    id: 'circuit',
    label: 'Logic Lattice',
    discipline: 'Computer Science',
    bgClass: 'bg-teal-50',
    fgClass: 'text-teal-700',
    ringClass: 'ring-teal-200',
  },
] as const;

export function getAvatarOption(avatarId?: AcademicAvatarId | string | null): AcademicAvatarOption {
  return (
    ACADEMIC_AVATAR_OPTIONS.find((opt) => opt.id === avatarId) || ACADEMIC_AVATAR_OPTIONS[0]
  );
}

function AvatarGlyph({ id }: { id: AcademicAvatarId }) {
  switch (id) {
    case 'microscope':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <path d="M6 19h12" />
          <path d="M8 19a6 6 0 0 0 8-8.5" />
          <path d="M12.5 4.5l3 3-4.5 4.5-3-3z" />
          <path d="M14.5 3.5l2 2" />
          <path d="M8 14h4" />
        </svg>
      );
    case 'dna':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <path d="M7 4c0 5 10 5 10 10s-10 5-10 6" />
          <path d="M17 4c0 5-10 5-10 10s10 5 10 6" />
          <path d="M8.5 7h7" />
          <path d="M8.5 17h7" />
          <path d="M9.5 12h5" />
        </svg>
      );
    case 'telescope':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <path d="M4 13l13-6 2.5 5-13 6z" />
          <path d="M17 7l2-1 2 4-2 1" />
          <path d="M12 13l-2.5 7" />
          <path d="M12 13l3 7" />
          <path d="M12 13v7" />
        </svg>
      );
    case 'flask':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <path d="M9 3h6" />
          <path d="M10 3v5.5L5.5 17.5A2 2 0 0 0 7.3 20h9.4a2 2 0 0 0 1.8-2.5L14 8.5V3" />
          <path d="M7.5 15h9" />
          <circle cx="11" cy="17.2" r="0.6" fill="currentColor" />
        </svg>
      );
    case 'compass':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <circle cx="12" cy="6" r="2" />
          <path d="M12 3v1" />
          <path d="M10.8 7.8L6.5 20" />
          <path d="M13.2 7.8L17.5 20" />
          <path d="M8 14.5a7.5 7.5 0 0 0 8 0" />
        </svg>
      );
    case 'manuscript':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <path d="M6 4h10a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1z" />
          <path d="M9 8h6" />
          <path d="M9 12h6" />
          <path d="M9 16h4" />
        </svg>
      );
    case 'circuit':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <rect x="8" y="8" width="8" height="8" rx="1.5" />
          <path d="M10 4v4M14 4v4M10 16v4M14 16v4M4 10h4M4 14h4M16 10h4M16 14h4" />
        </svg>
      );
    case 'atom':
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-[58%] h-[58%]">
          <circle cx="12" cy="12" r="1.4" fill="currentColor" />
          <ellipse cx="12" cy="12" rx="8.5" ry="3.4" transform="rotate(30 12 12)" />
          <ellipse cx="12" cy="12" rx="8.5" ry="3.4" transform="rotate(-30 12 12)" />
          <ellipse cx="12" cy="12" rx="8.5" ry="3.4" transform="rotate(90 12 12)" />
        </svg>
      );
  }
}

export const AcademicAvatar: React.FC<{
  avatarId?: AcademicAvatarId | string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ avatarId, size = 'sm', className = '' }) => {
  const opt = getAvatarOption(avatarId);
  const sizeClass =
    size === 'xs'
      ? 'w-5 h-5'
      : size === 'sm'
        ? 'w-7 h-7'
        : size === 'md'
          ? 'w-9 h-9'
          : 'w-12 h-12';

  return (
    <span
      title={`${opt.label} (${opt.discipline})`}
      className={`inline-flex items-center justify-center rounded-full shrink-0 ring-1 ${opt.bgClass} ${opt.fgClass} ${opt.ringClass} ${sizeClass} ${className}`}
    >
      <AvatarGlyph id={opt.id} />
    </span>
  );
};
