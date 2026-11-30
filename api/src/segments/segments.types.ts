export const SEGMENT_SLUG_REGEX = /^[a-z0-9_]{1,50}$/;
export const ASSIGNMENT_GROUP_REGEX = /^[a-z0-9_]{1,20}$/;

export const SEGMENT_COLOR_KEYS = [
  'teal',
  'emerald',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'fuchsia',
  'rose',
  'pink',
  'red',
  'orange',
  'amber',
  'lime',
  'slate',
] as const;

export type SegmentColorKey = (typeof SEGMENT_COLOR_KEYS)[number];

export function normalizeSegmentColorKey(raw: unknown): SegmentColorKey {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return (SEGMENT_COLOR_KEYS as readonly string[]).includes(value)
    ? (value as SegmentColorKey)
    : 'teal';
}

/** Normaliza grupo de asignación a slug corto; null si vacío. */
export function normalizeAssignmentGroup(raw: unknown): string | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return value || null;
}

export type SegmentDefinition = {
  id: number;
  slug: string;
  label: string;
  sort_order: number;
  color_key: string;
  active: boolean;
  show_in_filter: boolean;
  assignable: boolean;
  assignment_group: string | null;
  category: string;
  created_at: string;
  updated_at: string;
};

export const SEGMENT_SELECT = {
  id: true,
  slug: true,
  label: true,
  sort_order: true,
  color_key: true,
  active: true,
  show_in_filter: true,
  assignable: true,
  assignment_group: true,
  created_at: true,
  updated_at: true,
  program: { select: { slug: true } },
} as const;

export function mapSegmentRow(row: {
  id: number;
  slug: string;
  label: string;
  sort_order: number;
  color_key: string;
  active: boolean;
  show_in_filter: boolean;
  assignable: boolean;
  assignment_group: string | null;
  created_at: Date;
  updated_at: Date;
  program?: { slug: string } | null;
}): SegmentDefinition {
  const { program, ...rest } = row;
  return {
    ...rest,
    category: program?.slug?.trim() || 'general',
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export type SegmentMember = {
  id: number;
  name: string;
  last_name: string;
  phone: string;
  segment_slugs: string[];
  /** true si el contacto tiene otro vínculo en cualquier categoría */
  can_remove: boolean;
};

export type SegmentDetail = {
  segment: SegmentDefinition;
  members: SegmentMember[];
};
