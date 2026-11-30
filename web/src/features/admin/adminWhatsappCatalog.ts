export type WhatsAppOverview = {
  vault_configured: boolean
  areas: {
    id: number
    slug: string
    label: string
    programs: { id: number; slug: string; label: string; active: boolean }[]
  }[]
  wabas: {
    id: number
    meta_waba_id: string
    label: string
    active: boolean
    app_subscription_status: string | null
  }[]
  lines: {
    id: number
    area_slug: string
    area_label: string
    program_id: number | null
    program_label: string | null
    label: string
    display_phone_number: string | null
    phone_number_id: string
    meta_waba_id: string
    is_default: boolean
    active: boolean
    registration_status: string
  }[]
}

export type WhatsAppLine = WhatsAppOverview['lines'][number]
export type WhatsAppWaba = WhatsAppOverview['wabas'][number]
export type LineAction = 'register' | 'validate' | 'activate' | 'deactivate' | 'category'
export type WabaAction = 'sync' | 'subscribe'

export function phoneDigits(number: string) {
  return number.replace(/\D/g, '')
}

function normalizeSearch(text: string) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

export function groupWhatsAppLines(data: WhatsAppOverview, search: string) {
  const query = normalizeSearch(search.trim())
  const numberQuery = /^[\d+()\s.-]+$/.test(query) ? phoneDigits(query) : ''
  const lines = data.lines.filter((line) =>
    !query ||
    [line.label, line.area_label, line.program_label ?? '', line.display_phone_number ?? '', line.phone_number_id]
      .some((value) => normalizeSearch(value).includes(query)) ||
    Boolean(numberQuery && phoneDigits(line.display_phone_number ?? '').includes(numberQuery)),
  )
  const areas = new Map(data.areas.map((area) => [area.slug, { label: area.label, programs: area.programs }]))
  for (const line of lines) {
    if (!areas.has(line.area_slug)) areas.set(line.area_slug, { label: line.area_label, programs: [] })
  }

  return Array.from(areas).flatMap(([slug, area]) => {
    const areaLines = lines.filter((line) => line.area_slug === slug)
    if (areaLines.length === 0) return []
    const showCategories = area.programs.some((program) => program.active) ||
      data.lines.some((line) => line.area_slug === slug && line.program_id !== null)
    const categories = new Map<number | null, { label: string | null; lines: WhatsAppLine[] }>()

    categories.set(null, { label: showCategories ? 'General' : null, lines: [] })
    for (const program of area.programs) categories.set(program.id, { label: program.label, lines: [] })
    for (const line of areaLines) {
      const category = categories.get(line.program_id)
      if (category) category.lines.push(line)
      else categories.set(line.program_id, { label: line.program_label || 'Sin categoría', lines: [line] })
    }

    return [{
      slug,
      label: area.label,
      categories: Array.from(categories, ([id, category]) => ({ id, ...category }))
        .filter((category) => category.lines.length > 0),
    }]
  })
}

export function registrationLabel(status: string) {
  switch (status) {
    case 'draft': return 'Pendiente de registro'
    case 'validated': return 'Validada en Meta'
    case 'invalid': return 'Revisión pendiente'
    default: return status
  }
}
