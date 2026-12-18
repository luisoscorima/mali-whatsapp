import { type FormEvent, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { notify } from '@/shared/notify'
import { apiClient } from '@/shared/api'
import { ROLE_OPTIONS } from '@/shared/auth/permissions'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { Button } from '@/shared/ui/shadcn/button'
import { AdminUserAvatar } from './AdminUserAvatar'
import { restoreEditorScroll, type EditorScrollPosition } from './adminUserEditorScroll'
import type { AreaOption } from './areaLabels'

type AdminUserDetail = {
  id: number
  email: string
  picture?: string | null
  area: string
  role_slug: string | null
  is_master: boolean
  can_edit_ai_prompt: boolean
  can_view_audit_logs: boolean
  can_view_integration: boolean
  can_edit_business_hours: boolean
  can_view_reports: boolean
  can_assign_conversations: boolean
  can_manage_attributes: boolean
  can_manage_segments: boolean
  can_view_conversation_stats: boolean
  can_view_campaign_stats: boolean
  can_manage_leads: boolean
  extra_areas: string[]
  categories: string[]
  include_line_ids: number[]
  exclude_line_ids: number[]
  include_segment_ids: number[]
  exclude_segment_ids: number[]
}

type AccessLineOption = {
  id: number
  label: string
  display_phone_number: string | null
  program_slug: string
  program_label: string
}

type AccessSegmentOption = {
  id: number
  slug: string
  label: string
  program_slug: string
  program_label: string
}

type AdminUserEditorProps = {
  user: { id: number; email: string; picture?: string | null } | null
  scrollPane: RefObject<HTMLDivElement | null>
  initialScroll: EditorScrollPosition | null
  areaOptions: AreaOption[] | 'error' | null
  onReloadAreas: () => void
  saving: boolean
  onSavingChange: (saving: boolean) => void
  onChange: () => void
  onClose: () => void
  onSaved: () => void
}

function AccessCheckboxList({
  options,
  selected,
  onToggle,
}: {
  options: AreaOption[]
  selected: string[]
  onToggle: (slug: string) => void
}) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
      {options.map((item) => (
        <li key={item.slug}>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-surface-strong">
            <input
              type="checkbox"
              checked={selected.includes(item.slug)}
              onChange={() => onToggle(item.slug)}
            />
            {item.label}
          </label>
        </li>
      ))}
    </ul>
  )
}

function IncludeExcludeIdList({
  options,
  included,
  excluded,
  onToggleInclude,
  onToggleExclude,
}: {
  options: Array<{ id: number; label: string; group?: string; hint?: string }>
  included: number[]
  excluded: number[]
  onToggleInclude: (id: number) => void
  onToggleExclude: (id: number) => void
}) {
  const listId = useId()
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const groups = useMemo(() => {
    const ordered = [...options].sort((a, b) => {
      const rank = (group?: string) => {
        if (!group) return 2
        if (group === 'General') return 0
        return 1
      }
      return (
        rank(a.group) - rank(b.group) ||
        (a.group ?? '').localeCompare(b.group ?? '', 'es') ||
        a.label.localeCompare(b.label, 'es')
      )
    })
    const byGroup: Array<{ key: string; label: string; items: typeof ordered }> = []
    for (const item of ordered) {
      const label = item.group?.trim() || 'Sin categoría'
      const current = byGroup[byGroup.length - 1]
      if (!current || current.label !== label) {
        byGroup.push({ key: label, label, items: [item] })
      } else {
        current.items.push(item)
      }
    }
    return byGroup
  }, [options])

  if (!options.length) {
    return <p className="text-sm text-muted">No hay opciones activas.</p>
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <div
        className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-line bg-surface-strong px-3 py-1.5 text-xs font-medium text-muted"
        aria-hidden="true"
      >
        <span />
        <span className="min-w-11 text-center">Incluir</span>
        <span className="min-w-11 text-center">Excluir</span>
      </div>
      {groups.map((group, groupIndex) => {
        const includeCount = group.items.filter((item) => included.includes(item.id)).length
        const excludeCount = group.items.filter((item) => excluded.includes(item.id)).length
        const marked = includeCount + excludeCount
        const manuallySet = Object.prototype.hasOwnProperty.call(collapsed, group.key)
        const open = manuallySet ? !collapsed[group.key] : marked > 0
        const panelId = `${listId}-g${groupIndex}`
        const summary = [
          includeCount > 0 ? `${includeCount} incl.` : null,
          excludeCount > 0 ? `${excludeCount} excl.` : null,
        ].filter(Boolean).join(' · ') || `${group.items.length}`

        return (
          <section key={group.key} className="border-b border-line last:border-b-0">
            <h4>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between gap-3 bg-surface-strong px-3 py-2 text-left text-sm font-semibold hover:bg-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => setCollapsed((current) => ({ ...current, [group.key]: open }))}
              >
                <span>{group.label}</span>
                <span className="flex shrink-0 items-center gap-3 text-xs font-normal text-muted tabular-nums">
                  <span>{summary}</span>
                  <span
                    className={`size-1.5 border-r border-b border-current transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-45' : '-rotate-45'}`}
                    aria-hidden="true"
                  />
                </span>
              </button>
            </h4>
            {open ? (
              <ul id={panelId} className="divide-y divide-line" aria-label={group.label}>
                {group.items.map((item) => (
                  <li
                    key={item.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-2 text-sm hover:bg-surface-strong"
                  >
                    <span className="min-w-0">
                      <span className="block">{item.label}</span>
                      {item.hint ? <span className="block text-xs text-muted">{item.hint}</span> : null}
                    </span>
                    <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                      <span className="sr-only">Incluir {item.label}</span>
                      <input
                        type="checkbox"
                        checked={included.includes(item.id)}
                        onChange={() => onToggleInclude(item.id)}
                      />
                    </label>
                    <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                      <span className="sr-only">Excluir {item.label}</span>
                      <input
                        type="checkbox"
                        checked={excluded.includes(item.id)}
                        onChange={() => onToggleExclude(item.id)}
                      />
                    </label>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}

function toggleId(selected: number[], id: number): number[] {
  return selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]
}

export function AdminUserEditor({
  user,
  scrollPane,
  initialScroll,
  areaOptions,
  onReloadAreas,
  saving,
  onSavingChange,
  onChange,
  onClose,
  onSaved,
}: AdminUserEditorProps) {
  const userId = user?.id
  const isNew = !user
  const titleId = useId()
  const formId = useId()
  const areasHintId = useId()
  const categoriesHintId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const pendingScroll = useRef(initialScroll)
  const { confirm, confirmDialog } = useConfirmDialog()

  const [loading, setLoading] = useState(!isNew)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [email, setEmail] = useState(user?.email ?? '')
  const [picture, setPicture] = useState(user?.picture)
  const [originalAreas, setOriginalAreas] = useState<string[]>([])
  const [selectedAreas, setSelectedAreas] = useState<string[]>([])
  const [roleSlug, setRoleSlug] = useState('asesor_comercial')
  const [isMaster, setIsMaster] = useState(false)
  const [selectedCategories, setSelectedCategories] = useState<string[] | null>(null)
  const [originalCategories, setOriginalCategories] = useState<string[]>([])
  const [categoryOptions, setCategoryOptions] = useState<AreaOption[] | 'error' | null>(null)
  const [includeLineIds, setIncludeLineIds] = useState<number[]>([])
  const [excludeLineIds, setExcludeLineIds] = useState<number[]>([])
  const [includeSegmentIds, setIncludeSegmentIds] = useState<number[]>([])
  const [excludeSegmentIds, setExcludeSegmentIds] = useState<number[]>([])
  const [accessOptions, setAccessOptions] = useState<
    { lines: AccessLineOption[]; segments: AccessSegmentOption[] } | 'error' | null
  >(null)
  const availableAreas = Array.isArray(areaOptions) ? areaOptions : []
  const areas = availableAreas.map((item) => item.slug).filter((slug) => selectedAreas.includes(slug))
  const educationSelected = areas.includes('educacion')

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    if (!userId) return

    let cancelled = false
    setLoadFailed(false)

    setLoading(true)
    async function load() {
      const result = await apiClient.get<AdminUserDetail>(`/api/admin/users/${userId}`)
      if (cancelled) return
      setLoading(false)
      if (!result.ok) {
        notify.error(result.error)
        setLoadFailed(true)
        return
      }
      const user = result.data
      const areas = [...new Set([user.area, ...user.extra_areas])]
      setEmail(user.email)
      setPicture(user.picture)
      setOriginalAreas(areas)
      setSelectedAreas(areas)
      setIsMaster(user.is_master)
      setRoleSlug(
        user.is_master
          ? 'master'
          : user.role_slug && ROLE_OPTIONS.some((r) => r.slug === user.role_slug)
            ? user.role_slug
            : 'asesor_comercial',
      )
      setSelectedCategories(areas.includes('educacion') ? user.categories : null)
      setOriginalCategories(user.categories)
      setIncludeLineIds(user.include_line_ids ?? [])
      setExcludeLineIds(user.exclude_line_ids ?? [])
      setIncludeSegmentIds(user.include_segment_ids ?? [])
      setExcludeSegmentIds(user.exclude_segment_ids ?? [])
    }

    void load().catch(() => {
      if (cancelled) return
      setLoading(false)
      setLoadFailed(true)
    })

    return () => {
      cancelled = true
    }
  }, [loadAttempt, userId])

  useEffect(() => {
    if (!educationSelected || categoryOptions !== null) return
    let cancelled = false
    void apiClient
      .get<{ slug: string; label: string; active: boolean }[]>('/api/admin/areas/educacion/categories')
      .then((result) => {
        if (cancelled) return
        setCategoryOptions(result.ok ? result.data.filter((item) => item.active) : 'error')
      })
      .catch(() => {
        if (!cancelled) setCategoryOptions('error')
      })

    return () => {
      cancelled = true
    }
  }, [categoryOptions, educationSelected])

  useEffect(() => {
    if (!educationSelected || accessOptions !== null) return
    let cancelled = false
    void apiClient
      .get<{ lines: AccessLineOption[]; segments: AccessSegmentOption[] }>(
        '/api/admin/areas/educacion/access-options',
      )
      .then((result) => {
        if (cancelled) return
        setAccessOptions(result.ok ? result.data : 'error')
      })
      .catch(() => {
        if (!cancelled) setAccessOptions('error')
      })
    return () => {
      cancelled = true
    }
  }, [accessOptions, educationSelected])

  function toggleArea(slug: string) {
    setSelectedAreas((current) =>
      current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug],
    )
  }

  const availableCategories = Array.isArray(categoryOptions) ? categoryOptions : []
  const categories = availableCategories
    .map((item) => item.slug)
    .filter((slug) => selectedCategories === null || selectedCategories.includes(slug))
  const [originalArea] = originalAreas
  const area = areas.includes(originalArea) ? originalArea : areas[0]
  const accessReady = accessOptions !== null && accessOptions !== 'error'
  const lineOptions = accessReady ? accessOptions.lines : []
  const segmentOptions = accessReady ? accessOptions.segments : []
  const lineChoices = lineOptions.map((line) => ({
    id: line.id,
    label: `${line.label}${line.display_phone_number ? ` · ${line.display_phone_number}` : ''}`,
    group: line.program_label,
  }))
  const segmentChoices = segmentOptions.map((segment) => ({
    id: segment.id,
    label: segment.label,
    group: segment.program_label,
    hint: segment.slug,
  }))
  const needsAccessScope =
    educationSelected &&
    (!Array.isArray(categoryOptions) ||
      (availableCategories.length > 0 && !categories.length && !includeLineIds.length))

  // Asesor que deja CA o EP: termina lo que tiene en curso y lo demás pasa a «Para reasignar» en MALI ONE.
  const leftTeams = roleSlug === 'asesor_comercial'
    ? ['ca', 'ep'].filter((slug) => originalCategories.includes(slug) && !categories.includes(slug))
    : []

  function toggleCategory(slug: string) {
    setSelectedCategories(
      categories.includes(slug) ? categories.filter((item) => item !== slug) : [...categories, slug],
    )
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving || loading || loadFailed || !area || needsAccessScope) return
    onSavingChange(true)
    const effectiveRole = isMaster ? 'master' : roleSlug
    const educationCategories = availableCategories.length > 0 ? categories : undefined
    const body = {
      area,
      is_master: isMaster || effectiveRole === 'master',
      role_slug: effectiveRole,
      extra_areas: areas.filter((slug) => slug !== area),
      categories: educationSelected ? educationCategories : [],
      include_line_ids: educationSelected ? includeLineIds : [],
      exclude_line_ids: educationSelected ? excludeLineIds : [],
      include_segment_ids: educationSelected ? includeSegmentIds : [],
      exclude_segment_ids: educationSelected ? excludeSegmentIds : [],
    }

    try {
      const result = isNew
        ? await apiClient.post<AdminUserDetail>('/api/admin/users', { ...body, email })
        : await apiClient.patch<AdminUserDetail>(`/api/admin/users/${userId}`, body)
      if (!result.ok) {
        notify.error(result.error)
        return
      }
      onSaved()
    } catch {
      notify.error('No se pudo guardar el usuario.')
    } finally {
      onSavingChange(false)
    }
  }

  async function onDelete() {
    if (saving || !userId || !email) return
    if (
      !(await confirm({
        title: 'Eliminar usuario',
        description: `¿Eliminar ${email}?`,
        confirmLabel: 'Eliminar',
        tone: 'danger',
      }))
    ) {
      return
    }
    onSavingChange(true)
    try {
      const result = await apiClient.delete(`/api/admin/users/${userId}`)
      if (!result.ok) {
        notify.error(result.error)
        return
      }
      onSaved()
    } catch {
      notify.error('No se pudo eliminar el usuario.')
    } finally {
      onSavingChange(false)
    }
  }

  const ready = !loading && !loadFailed
  const layoutReady =
    ready &&
    areaOptions !== null &&
    (!educationSelected || (categoryOptions !== null && accessOptions !== null))

  useLayoutEffect(() => {
    if (!layoutReady || !scrollPane.current || !pendingScroll.current) return
    restoreEditorScroll(scrollPane.current, pendingScroll.current)
    pendingScroll.current = null
  }, [layoutReady, scrollPane])

  return (
    <>
      <section aria-labelledby={titleId} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-wa-list-bg">
        <header className="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3 sm:px-5 sm:py-4">
          {!isNew ? <AdminUserAvatar email={email} picture={picture} /> : null}
          <div className="min-w-0">
            <h2 ref={heading} id={titleId} tabIndex={-1} className="wrap-break-word text-lg font-semibold">
              {isNew ? 'Nuevo usuario' : email}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {isNew
                ? 'El usuario entrará con Google Workspace (@mali.pe).'
                : 'Configura sus áreas, categorías de Educación y rol.'}
            </p>
          </div>
        </header>

        <div
          ref={scrollPane}
          data-editor-ready={layoutReady || undefined}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
        >
          {loadFailed ? (
            <div className="text-sm text-muted" role="status">
              <p>No se pudo cargar el usuario.</p>
              <Button variant="outline" className="mt-2" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
                Reintentar
              </Button>
            </div>
          ) : !ready ? (
            <p className="text-sm text-muted" role="status">Cargando usuario…</p>
          ) : (
            <form
              id={formId}
              onSubmit={(e) => void onSubmit(e)}
              onChange={onChange}
              className="max-w-2xl"
            >
              <fieldset disabled={saving} className="min-w-0 space-y-4 accent-accent">
                {isNew ? (
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">Correo @mali.pe</span>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 text-sm"
                    />
                  </label>
                ) : null}

                <fieldset data-editor-section="areas" aria-describedby={areasHintId} className="space-y-2">
                  <legend className="text-sm font-medium">Áreas</legend>
                  {areaOptions === 'error' ? (
                    <>
                      <p id={areasHintId} role="status" className="text-sm text-muted">No se pudieron cargar las áreas.</p>
                      <Button variant="outline" onClick={onReloadAreas}>Reintentar</Button>
                    </>
                  ) : availableAreas.length > 0 ? (
                    <>
                      <p id={areasHintId} className="text-sm text-muted">Selecciona al menos un área.</p>
                      <AccessCheckboxList options={availableAreas} selected={areas} onToggle={toggleArea} />
                    </>
                  ) : (
                    <p id={areasHintId} role="status" className="text-sm text-muted">
                      {areaOptions ? 'No hay áreas activas.' : 'Cargando áreas…'}
                    </p>
                  )}
                </fieldset>

                {educationSelected && categoryOptions === 'error' ? (
                  <div className="space-y-2">
                    <p role="status" className="text-sm text-muted">No se pudieron cargar las categorías de Educación.</p>
                    <Button variant="outline" onClick={() => setCategoryOptions(null)}>
                      Reintentar
                    </Button>
                  </div>
                ) : null}
                {educationSelected && categoryOptions === null ? (
                  <p role="status" className="text-sm text-muted">Cargando categorías de Educación…</p>
                ) : null}
                {educationSelected && availableCategories.length > 0 ? (
                  <fieldset data-editor-section="education-categories" aria-describedby={categoriesHintId} className="space-y-2">
                    <legend className="text-sm font-medium">Categorías de Educación</legend>
                    <p id={categoriesHintId} className="text-sm text-muted">
                      Elige categorías y/o líneas sueltas. Puedes dar una sola línea sin marcar categoría.
                    </p>
                    <AccessCheckboxList options={availableCategories} selected={categories} onToggle={toggleCategory} />
                    {leftTeams.length ? (
                      <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                        Deja {leftTeams.map((slug) => slug.toUpperCase()).join(' y ')}: termina sus leads en curso, no recibe
                        nuevos de ahí y sus leads por contactar pasan a «Para reasignar» en MALI ONE.
                      </p>
                    ) : null}
                  </fieldset>
                ) : null}

                {educationSelected && accessOptions === 'error' ? (
                  <div className="space-y-2">
                    <p role="status" className="text-sm text-muted">No se pudieron cargar líneas y segmentos.</p>
                    <Button variant="outline" onClick={() => setAccessOptions(null)}>
                      Reintentar
                    </Button>
                  </div>
                ) : null}
                {educationSelected && accessOptions === null ? (
                  <p role="status" className="text-sm text-muted">Cargando líneas y segmentos…</p>
                ) : null}
                {educationSelected && accessReady ? (
                  <>
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">Líneas</legend>
                      <p className="text-sm text-muted">
                        Incluir da acceso extra (y a la categoría del número). Excluir lo quita del alcance de las categorías concedidas.
                      </p>
                      <IncludeExcludeIdList
                        options={lineChoices}
                        included={includeLineIds}
                        excluded={excludeLineIds}
                        onToggleInclude={(id) => {
                          setIncludeLineIds((current) => toggleId(current, id))
                          setExcludeLineIds((current) => current.filter((item) => item !== id))
                        }}
                        onToggleExclude={(id) => {
                          setExcludeLineIds((current) => toggleId(current, id))
                          setIncludeLineIds((current) => current.filter((item) => item !== id))
                        }}
                      />
                    </fieldset>
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">Segmentos</legend>
                      <p className="text-sm text-muted">
                        Incluir limita a contactos con al menos uno de ellos. Excluir oculta contactos con cualquiera de estos.
                      </p>
                      <IncludeExcludeIdList
                        options={segmentChoices}
                        included={includeSegmentIds}
                        excluded={excludeSegmentIds}
                        onToggleInclude={(id) => {
                          setIncludeSegmentIds((current) => toggleId(current, id))
                          setExcludeSegmentIds((current) => current.filter((item) => item !== id))
                        }}
                        onToggleExclude={(id) => {
                          setExcludeSegmentIds((current) => toggleId(current, id))
                          setIncludeSegmentIds((current) => current.filter((item) => item !== id))
                        }}
                      />
                    </fieldset>
                  </>
                ) : null}

                <label data-editor-section="role" className="block space-y-1">
                  <span className="text-sm font-medium">Rol</span>
                  <select
                    value={isMaster ? 'master' : roleSlug}
                    disabled={isMaster}
                    onChange={(e) => {
                      const next = e.target.value
                      setRoleSlug(next)
                      if (next === 'master') setIsMaster(true)
                    }}
                    className="min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 text-sm disabled:opacity-60"
                  >
                    {ROLE_OPTIONS.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-muted">
                    Detalle de permisos: docs/ROLES.md
                  </span>
                </label>

                <fieldset data-editor-section="options" className="space-y-2">
                  <legend className="text-sm font-medium">Opciones</legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={isMaster}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setIsMaster(checked)
                        if (checked) setRoleSlug('master')
                        else if (roleSlug === 'master') setRoleSlug('coordinador')
                      }}
                    />
                    Master (todos los permisos + admin)
                  </label>
                </fieldset>
              </fieldset>
            </form>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
          {!isNew && ready ? (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => void onDelete()}
              className="mr-auto min-h-11 text-bad hover:bg-bad/10"
            >
              Eliminar
            </Button>
          ) : null}
          <Button variant="outline" className="min-h-11" disabled={saving} onClick={onClose}>
            <span className="lg:hidden">Volver</span>
            <span className="hidden lg:inline">Cerrar</span>
          </Button>
          {ready ? (
            <Button
              type="submit"
              form={formId}
              disabled={saving || !area || needsAccessScope}
              className="min-h-11 in-[html[data-theme=dark]]:text-wa-shell-bg supports-[color:contrast-color(red)]:[color:contrast-color(var(--accent))]"
            >
              {saving ? 'Guardando…' : 'Guardar'}
            </Button>
          ) : null}
        </footer>
      </section>
      {confirmDialog}
    </>
  )
}
