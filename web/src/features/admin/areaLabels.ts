export const AREA_OPTIONS = [
  { slug: 'ti', label: 'TI (dev)' },
  { slug: 'pam', label: 'PAM' },
  { slug: 'patronato', label: 'Patronato' },
  { slug: 'educacion', label: 'Educación' },
] as const

export type AreaOption = { slug: string; label: string }

export function areaLabel(slug: string): string {
  return AREA_OPTIONS.find((item) => item.slug === slug)?.label ?? slug
}
