import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { apiClient } from '@/shared/api'
import { useIntervalWhenVisible } from '@/shared/hooks/useIntervalWhenVisible'
import { useUnsavedChangesGuard } from '@/shared/hooks/useUnsavedChangesGuard'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { Button } from '@/shared/ui/shadcn/button'
import { canonicalArea } from '@/shared/area/category-selection'
import { ROLE_OPTIONS } from '@/shared/auth/permissions'
import { AdminUserEditor } from './AdminUserEditor'
import { AdminUserAvatar } from './AdminUserAvatar'
import { readEditorScroll, type EditorScrollPosition } from './adminUserEditorScroll'
import { areaLabel, type AreaOption } from './areaLabels'

const ONLINE_POLL_MS = 20_000
const NO_ROLE = 'sin_rol'
const EMPTY_FILTERS = { status: '', area: '', role: '', category: '' }
const STATUS_OPTIONS = [
  { slug: 'online', label: 'En línea' },
  { slug: 'offline', label: 'Fuera de línea' },
]

type AdminUserListItem = {
  id: number
  email: string
  picture?: string | null
  area: string
  extra_areas: string[]
  categories: string[]
  role_slug: string | null
  is_master: boolean
}

type AdminOnlineUsersResult = {
  users: { email: string }[]
}

type Editor = { mode: 'create' } | { mode: 'edit'; user: AdminUserListItem }

function roleOf(user: AdminUserListItem) {
  return user.is_master ? 'master' : user.role_slug ?? NO_ROLE
}

function areasOf(user: AdminUserListItem) {
  return [user.area, ...user.extra_areas].map(canonicalArea)
}

function UserFilterSelect({ label, value, options, onChange }: {
  label: string
  value: string
  options: readonly AreaOption[]
  onChange: (value: string) => void
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted">
      {label}
      <select
        className="min-h-11 min-w-0 w-full rounded-lg border border-line bg-input px-2 text-sm font-normal text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Cualquiera</option>
        {options.map((option) => (
          <option key={option.slug} value={option.slug}>{option.label}</option>
        ))}
      </select>
    </label>
  )
}

export function AdminUsersShell() {
  const [users, setUsers] = useState<AdminUserListItem[] | null>(null)
  const [areaOptions, setAreaOptions] = useState<AreaOption[] | 'error' | null>(null)
  const [categoryOptions, setCategoryOptions] = useState<AreaOption[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [online, setOnline] = useState<AdminOnlineUsersResult | null>(null)
  const [onlineFailed, setOnlineFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const usersRequestId = useRef(0)
  const onlineRequestId = useRef(0)
  const search = useRef<HTMLInputElement>(null)
  const restoreFocus = useRef(false)
  const listPane = useRef<HTMLDivElement>(null)
  const listScrollTop = useRef(0)
  const editorPane = useRef<HTMLDivElement>(null)
  const editorScroll = useRef<EditorScrollPosition | null>(null)
  const { confirm, confirmDialog } = useConfirmDialog()

  function loadUsers() {
    const id = ++usersRequestId.current
    setLoadFailed(false)
    void apiClient.get<AdminUserListItem[]>('/api/admin/users')
      .then((result) => {
        if (id !== usersRequestId.current) return
        if (result.ok) setUsers(result.data)
        else setLoadFailed(true)
      })
      .catch(() => {
        if (id === usersRequestId.current) setLoadFailed(true)
      })
  }

  function loadOnline() {
    const id = ++onlineRequestId.current
    void apiClient.get<AdminOnlineUsersResult>('/api/admin/online-users')
      .then((result) => {
        if (id !== onlineRequestId.current) return
        setOnline(result.ok ? result.data : null)
        setOnlineFailed(!result.ok)
      })
      .catch(() => {
        if (id !== onlineRequestId.current) return
        setOnline(null)
        setOnlineFailed(true)
      })
  }

  function load() {
    loadUsers()
    loadOnline()
  }

  async function loadAreas() {
    setAreaOptions(null)
    try {
      const result = await apiClient.get<AreaOption[]>('/api/admin/areas')
      setAreaOptions(result.ok ? result.data : 'error')
    } catch {
      setAreaOptions('error')
    }
  }

  useEffect(() => {
    load()
    void loadAreas()
    const controller = new AbortController()
    void apiClient.get<Array<AreaOption & { active: boolean }>>(
      '/api/admin/areas/educacion/categories',
      { signal: controller.signal },
    ).then((result) => {
      if (result.ok && !controller.signal.aborted) {
        setCategoryOptions(result.data.filter((category) => category.active))
      }
    }).catch(() => {
      // Los slugs de las asignaciones siguen disponibles como opciones.
    })
    return () => controller.abort()
  }, [])

  useIntervalWhenVisible(loadOnline, ONLINE_POLL_MS)
  useUnsavedChangesGuard(dirty)

  useLayoutEffect(() => {
    if (!editor && restoreFocus.current) {
      restoreFocus.current = false
      search.current?.focus({ preventScroll: true })
      if (listPane.current) listPane.current.scrollTop = listScrollTop.current
    }
  }, [editor])

  const onlineEmails = useMemo(
    () => new Set((online?.users ?? []).map((u) => u.email.toLowerCase())),
    [online?.users],
  )

  const filterOptions = useMemo(() => {
    const areas = new Map((Array.isArray(areaOptions) ? areaOptions : [])
      .map(({ slug, label }) => [slug, label]))
    const roles = new Map<string, string>(ROLE_OPTIONS.map(({ slug, label }) => [slug, label]))
    roles.set(NO_ROLE, 'Sin rol asignado')
    const categories = new Map(categoryOptions.map(({ slug, label }) => [slug, label]))

    for (const user of users ?? []) {
      for (const area of areasOf(user)) {
        if (!areas.has(area)) areas.set(area, areaLabel(area))
      }
      const role = roleOf(user)
      if (!roles.has(role)) roles.set(role, role)
      for (const category of user.categories) {
        if (!categories.has(category)) {
          categories.set(category, category === 'general' ? 'General' : category.toUpperCase())
        }
      }
    }

    return { areas, roles, categories }
  }, [areaOptions, categoryOptions, users])

  const filtered = useMemo(() => {
    if (!users || (filters.status && !online)) return null
    const q = query.trim().toLowerCase()
    return users.filter((user) => {
      const userAreas = areasOf(user)
      const role = roleOf(user)
      if (filters.area && !userAreas.includes(filters.area)) return false
      if (filters.role && role !== filters.role) return false
      if (filters.category && !user.categories.includes(filters.category)) return false
      if (filters.status && onlineEmails.has(user.email.toLowerCase()) !== (filters.status === 'online')) {
        return false
      }
      return (
        !q ||
        user.email.toLowerCase().includes(q) ||
        userAreas.some((area) => filterOptions.areas.get(area)?.toLowerCase().includes(q)) ||
        filterOptions.roles.get(role)?.toLowerCase().includes(q)
      )
    })
  }, [filterOptions, filters, online, onlineEmails, query, users])

  const hasFilters = Boolean(query.trim() || Object.values(filters).some(Boolean))

  function setFilter(field: keyof typeof EMPTY_FILTERS, value: string) {
    setFilters((current) => ({ ...current, [field]: value }))
  }

  function rememberEditorScroll() {
    if (editor?.mode !== 'edit') return
    const position = readEditorScroll(editorPane.current)
    if (position) editorScroll.current = position
  }

  function closeEditor() {
    rememberEditorScroll()
    restoreFocus.current = true
    setDirty(false)
    setEditor(null)
  }

  async function changeEditor(next: Editor | null) {
    if (saving) return
    if (editor?.mode === 'create' && next?.mode === 'create') return
    if (editor?.mode === 'edit' && next?.mode === 'edit' && editor.user.id === next.user.id) return
    if (dirty) {
      const discard = await confirm({
        title: 'Descartar cambios',
        description: 'Los cambios de este usuario se perderán si sales del editor.',
        confirmLabel: 'Descartar cambios',
        cancelLabel: 'Seguir editando',
      })
      if (!discard) return
    }
    if (!next) {
      closeEditor()
      return
    }
    if (!editor && listPane.current) listScrollTop.current = listPane.current.scrollTop
    if (next.mode === 'create') editorScroll.current = null
    else rememberEditorScroll()
    setDirty(false)
    setEditor(next)
  }

  const selectedUser = editor?.mode === 'edit' ? editor.user : null

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className={`flex flex-wrap items-center justify-between gap-3 ${editor ? 'max-lg:hidden' : ''}`}>
        <p className="text-sm text-muted">Gestiona los usuarios, sus áreas y sus roles.</p>
        <Button
          className="min-h-11 in-[html[data-theme=dark]]:text-wa-shell-bg supports-[color:contrast-color(red)]:[color:contrast-color(var(--accent))]"
          disabled={saving || editor?.mode === 'create'}
          onClick={() => void changeEditor({ mode: 'create' })}
        >
          Nuevo usuario
        </Button>
      </div>

      <div className="grid min-h-80 flex-1 grid-rows-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
        <section
          aria-label="Lista de usuarios"
          className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-wa-list-bg ${editor ? 'max-lg:hidden' : ''}`}
        >
          <div className="shrink-0 space-y-3 border-b border-line p-3">
            <label className="block">
              <span className="sr-only">Buscar usuarios</span>
              <input
                ref={search}
                type="search"
                className="min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
                placeholder="Buscar por email, área o rol…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <UserFilterSelect label="Estado" value={filters.status} options={STATUS_OPTIONS} onChange={(value) => setFilter('status', value)} />
              <UserFilterSelect
                label="Área"
                value={filters.area}
                options={[...filterOptions.areas].map(([slug, label]) => ({ slug, label }))}
                onChange={(value) => setFilter('area', value)}
              />
              <UserFilterSelect
                label="Rol"
                value={filters.role}
                options={[...filterOptions.roles].map(([slug, label]) => ({ slug, label }))}
                onChange={(value) => setFilter('role', value)}
              />
              <UserFilterSelect
                label="Categoría"
                value={filters.category}
                options={[...filterOptions.categories].map(([slug, label]) => ({ slug, label }))}
                onChange={(value) => setFilter('category', value)}
              />
            </div>
            {hasFilters ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span role="status">{filtered && users ? `${filtered.length} de ${users.length} usuarios` : ''}</span>
                <Button variant="ghost" size="sm" onClick={() => {
                  setQuery('')
                  setFilters(EMPTY_FILTERS)
                }}>Limpiar filtros</Button>
              </div>
            ) : null}
          </div>

          <div
            ref={listPane}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            onScroll={({ currentTarget }) => {
              if (currentTarget.clientHeight > 0) listScrollTop.current = currentTarget.scrollTop
            }}
          >
            {!filtered ? (
              <div className="p-4 text-sm text-muted" role="status">
                {loadFailed || (users && onlineFailed) ? (
                  <>
                    <p>{loadFailed ? 'No se pudo cargar la lista de usuarios.' : 'No se pudo verificar quién está en línea.'}</p>
                    <Button variant="outline" className="mt-2" onClick={load}>
                      Reintentar
                    </Button>
                  </>
                ) : users ? 'Consultando el estado en línea…' : 'Cargando usuarios…'}
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-4 text-sm text-muted" role="status">
                {users?.length === 0 ? 'Aún no hay usuarios.' : 'Ningún usuario coincide con los filtros.'}
              </div>
            ) : (
              <ul className="space-y-1 p-2">
                {filtered.map((user) => {
                  const isOnline = onlineEmails.has(user.email.toLowerCase())
                  const isSelected = selectedUser?.id === user.id
                  const roleLabel = user.role_slug ? filterOptions.roles.get(roleOf(user)) : null

                  return (
                    <li key={user.id}>
                      <button
                        type="button"
                        aria-current={isSelected || undefined}
                        disabled={saving}
                        onClick={() => void changeEditor({ mode: 'edit', user })}
                        className={`flex w-full min-w-0 items-center gap-3 rounded-lg border px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-wait ${isSelected ? 'border-line bg-accent-soft' : 'border-transparent hover:bg-surface-strong'}`}
                      >
                        <AdminUserAvatar email={user.email} picture={user.picture} />
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="flex min-w-0 items-center gap-2">
                            {isOnline ? (
                              <span className="admin-online-dot inline-block shrink-0" title="En línea">
                                <span className="sr-only">En línea</span>
                              </span>
                            ) : null}
                            <span className="truncate text-sm font-semibold" title={user.email}>{user.email}</span>
                          </span>
                          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            <span>{filterOptions.areas.get(canonicalArea(user.area))}</span>
                            {roleLabel && !user.is_master ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{roleLabel}</span>
                              </>
                            ) : null}
                            {user.is_master ? <span className="area-pill area-pill--master area-pill--menu">Master</span> : null}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </section>

        {editor ? (
          <AdminUserEditor
            key={selectedUser?.id ?? 'create'}
            user={selectedUser}
            scrollPane={editorPane}
            initialScroll={editorScroll.current}
            areaOptions={areaOptions}
            onReloadAreas={() => void loadAreas()}
            saving={saving}
            onSavingChange={setSaving}
            onChange={() => setDirty(true)}
            onClose={() => void changeEditor(null)}
            onSaved={() => {
              closeEditor()
              load()
            }}
          />
        ) : (
          <div className="hidden place-content-center rounded-xl border border-line bg-wa-list-bg px-6 text-center lg:grid">
            <p className="text-sm font-semibold">Selecciona un usuario</p>
            <p className="mt-1 text-sm text-muted">Sus áreas y su rol aparecerán aquí.</p>
          </div>
        )}
      </div>
      {confirmDialog}
    </div>
  )
}
