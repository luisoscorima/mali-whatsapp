import { useEffect, useMemo, useState } from 'react'
import { apiClient } from '@/shared/api'
import { notify } from '@/shared/notify'
import { Button } from '@/shared/ui/shadcn/button'

type AdminRolesCatalog = {
  readonly: true
  note: string
  groups: {
    id: string
    label: string
    permissions: { code: string; label: string }[]
  }[]
  roles: {
    slug: string
    label: string
    permission_codes: string[]
  }[]
}

export function AdminRolesPage() {
  const [catalog, setCatalog] = useState<AdminRolesCatalog | 'error' | null>(null)
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null)
  const [permQuery, setPermQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [showCodes, setShowCodes] = useState(false)

  async function loadCatalog() {
    setCatalog(null)
    try {
      const result = await apiClient.get<AdminRolesCatalog>('/api/admin/roles')
      if (!result.ok) {
        notify.error(result.error)
        setCatalog('error')
        return
      }
      setCatalog(result.data)
      setSelectedSlug(result.data.roles[0]?.slug ?? null)
    } catch {
      setCatalog('error')
    }
  }

  useEffect(() => {
    void loadCatalog()
  }, [])

  const selected = catalog && catalog !== 'error'
    ? catalog.roles.find((role) => role.slug === selectedSlug)
    : undefined
  const granted = useMemo(() => new Set(selected?.permission_codes), [selected])

  if (catalog === 'error') {
    return (
      <div className="space-y-3 text-sm text-muted" role="status">
        <p>No se pudo cargar el catálogo de roles.</p>
        <Button variant="outline" onClick={() => void loadCatalog()}>Reintentar</Button>
      </div>
    )
  }
  if (!catalog) return <p className="text-sm text-muted" role="status">Cargando roles…</p>
  if (!selected) return <p className="text-sm text-muted">No hay roles disponibles.</p>

  const query = permQuery.trim().toLowerCase()
  const groups = catalog.groups.map((group) => ({
    ...group,
    permissions: group.permissions.filter((permission) =>
      permission.label.toLowerCase().includes(query) ||
      permission.code.toLowerCase().includes(query),
    ),
  })).filter((group) => group.permissions.length > 0)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <p className="text-sm text-muted">{catalog.note}</p>

      <div className="grid min-h-80 flex-1 grid-rows-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
        <section aria-labelledby="admin-roles-list-title" className="hidden min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-wa-list-bg lg:flex">
          <h2 id="admin-roles-list-title" className="shrink-0 border-b border-line px-4 py-3 text-sm font-semibold">
            Roles disponibles
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <ul className="space-y-1 p-2">
              {catalog.roles.map((role) => {
                const active = role.slug === selectedSlug
                const count = role.permission_codes.length
                return (
                  <li key={role.slug}>
                    <button
                      type="button"
                      aria-current={active || undefined}
                      onClick={() => setSelectedSlug(role.slug)}
                      className={`flex w-full min-w-0 flex-col gap-1 rounded-lg border px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${active ? 'border-line bg-accent-soft' : 'border-transparent hover:bg-surface-strong'}`}
                    >
                      <span className="wrap-anywhere text-sm font-semibold">{role.label}</span>
                      <span className="text-xs text-muted">{count} {count === 1 ? 'permiso' : 'permisos'}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </section>

        <section aria-labelledby="admin-role-detail-title" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-wa-list-bg">
          <header className="shrink-0 space-y-3 border-b border-line px-4 py-3 sm:px-5 sm:py-4">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <label className="block w-full lg:hidden">
                <span className="sr-only">Seleccionar rol</span>
                <select
                  value={selected.slug}
                  onChange={(event) => setSelectedSlug(event.target.value)}
                  className="min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {catalog.roles.map((role) => (
                    <option key={role.slug} value={role.slug}>{role.label}</option>
                  ))}
                </select>
              </label>
              <div className="min-w-0">
                <h2 id="admin-role-detail-title" className="wrap-anywhere text-lg font-semibold max-lg:sr-only">
                  {selected.label}
                </h2>
                <p className="text-sm text-muted lg:mt-1">
                  {granted.size} {granted.size === 1 ? 'permiso concedido' : 'permisos concedidos'}
                </p>
              </div>
              <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm text-muted">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={showCodes}
                  onChange={(event) => setShowCodes(event.target.checked)}
                />
                Mostrar códigos
              </label>
            </div>

            <label className="block">
              <span className="sr-only">Buscar permiso</span>
              <input
                type="search"
                className="min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
                placeholder="Buscar permiso…"
                value={permQuery}
                onChange={(event) => setPermQuery(event.target.value)}
              />
            </label>
          </header>

          <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
            {groups.length === 0 ? (
              <p className="px-4 py-5 text-sm text-muted sm:px-5" role="status">
                {query ? 'Ningún permiso coincide con la búsqueda.' : 'El catálogo no tiene permisos.'}
              </p>
            ) : groups.map((group) => {
              const open = Boolean(query) || !collapsed[group.id]
              const grantedCount = group.permissions.filter((permission) => granted.has(permission.code)).length

              return (
                <section key={group.id}>
                  <h3>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent enabled:hover:bg-surface-strong sm:px-5"
                      onClick={() => setCollapsed((current) => ({ ...current, [group.id]: !current[group.id] }))}
                      aria-expanded={open}
                      disabled={Boolean(query)}
                    >
                      <span>{group.label}</span>
                      <span className="flex shrink-0 items-center gap-3 text-xs font-normal text-muted tabular-nums">
                        <span>{grantedCount}/{group.permissions.length}</span>
                        {!query ? (
                          <span className={`size-1.5 border-r border-b border-current ${open ? 'rotate-45' : '-rotate-45'}`} aria-hidden="true" />
                        ) : null}
                      </span>
                    </button>
                  </h3>

                  {open ? (
                    <ul className="space-y-1 px-4 pb-3 sm:px-5">
                      {group.permissions.map((permission) => {
                        const allowed = granted.has(permission.code)
                        return (
                          <li key={permission.code} className={`flex items-start gap-2.5 py-1 text-sm ${allowed ? 'text-ink' : 'text-muted'}`}>
                            <span aria-hidden="true" className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded ${allowed ? 'bg-accent-soft text-accent' : 'text-muted'}`}>
                              <span className={allowed ? 'h-2 w-1 rotate-45 border-r border-b border-current' : 'w-2 border-t border-current'} />
                            </span>
                            <span className="min-w-0 wrap-anywhere">
                              {permission.label}
                              <span className="sr-only">{allowed ? ' (concedido)' : ' (sin acceso)'}</span>
                              {showCodes ? <code className="block text-xs text-muted">{permission.code}</code> : null}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  ) : null}
                </section>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
