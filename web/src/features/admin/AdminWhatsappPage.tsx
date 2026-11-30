import { type FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { apiClient, type ApiResponse } from '@/shared/api'
import { notify } from '@/shared/notify'
import { useConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { WaBackButton } from '@/shared/ui/shell/WaBackLink'
import { Button } from '@/shared/ui/shadcn/button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui/shadcn/dialog'
import {
  CreateWhatsAppLineForm,
  type LineDraft,
  WhatsAppLineDetails,
  WhatsAppWabaAccounts,
} from './AdminWhatsappPanels'
import {
  groupWhatsAppLines,
  phoneDigits,
  type LineAction,
  type WabaAction,
  type WhatsAppLine,
  type WhatsAppOverview,
  type WhatsAppWaba,
} from './adminWhatsappCatalog'

const emptyDraft: LineDraft = { businessAreaId: '', programId: '', wabaId: '', label: '', phoneNumberId: '' }
const primaryButton = 'min-h-11 in-[html[data-theme=dark]]:text-wa-shell-bg supports-[color:contrast-color(red)]:[color:contrast-color(var(--accent))]'

type Panel = { type: 'line'; id: number } | { type: 'create' }
type Workspace = 'lines' | 'wabas'

/** Convención MALI: PIN = 6 primeros dígitos del número nacional (sin 51). */
function defaultPinFromDisplayPhone(displayPhone: string | null): string {
  const digits = phoneDigits(displayPhone ?? '')
  const national = digits.startsWith('51') && digits.length > 8 ? digits.slice(2) : digits
  return national.slice(0, 6)
}

export function AdminWhatsappPage() {
  const { confirm, confirmDialog } = useConfirmDialog()
  const [data, setData] = useState<WhatsAppOverview | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [workspace, setWorkspace] = useState<Workspace>('lines')
  const [panel, setPanel] = useState<Panel | null>(null)
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState(emptyDraft)
  const [creating, setCreating] = useState(false)
  const [lineActions, setLineActions] = useState<Partial<Record<number, LineAction>>>({})
  const [wabaActions, setWabaActions] = useState<Partial<Record<number, WabaAction>>>({})
  const [registerLine, setRegisterLine] = useState<WhatsAppLine | null>(null)
  const [registerPin, setRegisterPin] = useState('')
  const requestId = useRef(0)
  const listPane = useRef<HTMLDivElement>(null)
  const listTop = useRef(0)
  const searchInput = useRef<HTMLInputElement>(null)
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const restoreListFocus = useRef(false)

  const grouped = useMemo(() => data ? groupWhatsAppLines(data, search) : [], [data, search])
  const selected = panel?.type === 'line' ? data?.lines.find((line) => line.id === panel.id) : undefined
  const showCreate = panel?.type === 'create'
  const hasDetail = showCreate || Boolean(selected)
  const registering = registerLine !== null && lineActions[registerLine.id] === 'register'

  async function load() {
    const id = ++requestId.current
    setLoadFailed(false)
    try {
      const result = await apiClient.get<WhatsAppOverview>('/api/admin/whatsapp')
      if (id !== requestId.current) return
      if (result.ok) {
        setData(result.data)
        return
      }
      notify.error(result.error)
    } catch {
      if (id === requestId.current) notify.error('No se pudo cargar el catálogo de líneas.')
    }
    if (id === requestId.current) setLoadFailed(true)
  }

  useEffect(() => {
    void load()
  }, [])

  useLayoutEffect(() => {
    if (workspace !== 'lines') return
    if (listPane.current?.clientHeight) listPane.current.scrollTop = listTop.current
    if (hasDetail) detailHeading.current?.focus({ preventScroll: true })
    else if (restoreListFocus.current) {
      restoreListFocus.current = false
      searchInput.current?.focus({ preventScroll: true })
    }
  }, [workspace, panel, hasDetail])

  function rememberListScroll() {
    if (listPane.current?.clientHeight) listTop.current = listPane.current.scrollTop
  }

  function openPanel(next: Panel | null) {
    if (creating) return
    rememberListScroll()
    restoreListFocus.current = next === null
    setPanel(next)
  }

  function changeWorkspace(next: Workspace) {
    if (workspace === next) return
    rememberListScroll()
    setWorkspace(next)
  }

  async function runLineAction(
    line: WhatsAppLine,
    action: LineAction,
    send: () => Promise<ApiResponse<unknown>>,
    success: string,
  ) {
    if (lineActions[line.id]) return false
    setLineActions((current) => ({ ...current, [line.id]: action }))
    try {
      const result = await send()
      if (!result.ok) {
        notify.error(result.error)
        return false
      }
      notify.success(success)
      await load()
      return true
    } catch {
      notify.error('No se pudo completar la acción de la línea.')
      return false
    } finally {
      setLineActions((current) => ({ ...current, [line.id]: undefined }))
    }
  }

  async function runWabaAction<T>(
    waba: WhatsAppWaba,
    action: WabaAction,
    send: () => Promise<ApiResponse<T>>,
    success: (result: T) => string,
  ) {
    if (wabaActions[waba.id]) return
    setWabaActions((current) => ({ ...current, [waba.id]: action }))
    try {
      const result = await send()
      if (!result.ok) {
        notify.error(result.error)
        return
      }
      notify.success(success(result.data))
      await load()
    } catch {
      notify.error('No se pudo completar la acción de la cuenta WABA.')
    } finally {
      setWabaActions((current) => ({ ...current, [waba.id]: undefined }))
    }
  }

  async function syncWaba(waba: WhatsAppWaba) {
    const accepted = await confirm({
      title: 'Sincronizar números con Meta',
      description: `Consulta la cuenta «${waba.label}» en Meta. Los números nuevos se importan como borradores inactivos. La sincronización conserva las líneas existentes.`,
      confirmLabel: 'Sincronizar',
    })
    if (!accepted) return
    await runWabaAction(waba, 'sync', () => apiClient.post<{
      created: unknown[]
      updated: unknown[]
      unchanged: unknown[]
      missing_in_meta: unknown[]
      skipped: unknown[]
      meta_count: number
    }>(`/api/admin/whatsapp/wabas/${waba.id}/sync-lines`, {}), (result) => {
      const parts = [
        `${result.meta_count} en Meta`,
        `${result.created.length} nuevas`,
        `${result.updated.length} actualizadas`,
        `${result.unchanged.length} sin cambios`,
      ]
      if (result.missing_in_meta.length) parts.push(`${result.missing_in_meta.length} solo en MALI`)
      if (result.skipped.length) parts.push(`${result.skipped.length} omitidas`)
      return `Sincronización completada. ${parts.join(' · ')}.`
    })
  }

  async function subscribeWaba(waba: WhatsAppWaba) {
    const accepted = await confirm({
      title: 'Suscribir app a la WABA',
      description: `Suscribe esta aplicación a «${waba.label}» para recibir webhooks de mensajes entrantes.`,
      confirmLabel: 'Suscribir',
    })
    if (!accepted) return
    await runWabaAction(
      waba,
      'subscribe',
      () => apiClient.post<{ inspection?: { appSubscriptionStatus?: string } }>(
        `/api/admin/whatsapp/wabas/${waba.id}/subscribe`,
        {},
      ),
      (result) => result.inspection?.appSubscriptionStatus === 'subscribed'
        ? 'Aplicación suscrita a la cuenta WABA.'
        : 'Solicitud de suscripción enviada. Consulta el estado de la cuenta WABA.',
    )
  }

  async function setLineActive(line: WhatsAppLine) {
    const active = !line.active
    if (!active) {
      const accepted = await confirm({
        title: 'Desactivar línea',
        description: `«${line.label}» dejará de enviar y recibir mensajes por este número.`,
        confirmLabel: 'Desactivar',
        tone: 'danger',
      })
      if (!accepted) return
    }
    const action = active ? 'activate' : 'deactivate'
    await runLineAction(
      line,
      action,
      () => apiClient.post(`/api/admin/whatsapp/lines/${line.id}/${action}`, {}),
      active ? 'Línea activada.' : 'Línea desactivada.',
    )
  }

  async function submitRegister() {
    if (!registerLine || !/^\d{6}$/.test(registerPin)) return
    const ok = await runLineAction(
      registerLine,
      'register',
      () => apiClient.post(`/api/admin/whatsapp/lines/${registerLine.id}/register`, { pin: registerPin }),
      'Número registrado en Cloud API. Ya puedes activar la línea.',
    )
    if (ok) {
      setRegisterLine(null)
      setRegisterPin('')
    }
  }

  async function createLine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (creating) return
    setCreating(true)
    try {
      const result = await apiClient.post<{ id: number }>('/api/admin/whatsapp/lines', {
        business_area_id: Number(draft.businessAreaId),
        program_id: draft.programId ? Number(draft.programId) : null,
        waba_id: Number(draft.wabaId),
        label: draft.label,
        phone_number_id: draft.phoneNumberId,
      })
      if (!result.ok) {
        notify.error(result.error)
        return
      }
      setDraft(emptyDraft)
      notify.success('Línea creada como borrador. Regístrala en Cloud API para activarla.')
      await load()
      setPanel({ type: 'line', id: result.data.id })
    } catch {
      notify.error('No se pudo crear la línea.')
    } finally {
      setCreating(false)
    }
  }

  if (!data) return loadFailed ? (
    <div className="space-y-3 text-sm text-muted" role="status">
      <p>No se pudo cargar el catálogo de líneas.</p>
      <Button variant="outline" onClick={() => void load()}>Reintentar</Button>
    </div>
  ) : <p className="text-sm text-muted" role="status">Cargando líneas…</p>

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className={`flex flex-wrap items-center justify-between gap-3 ${workspace === 'lines' && hasDetail ? 'max-lg:hidden' : ''}`}>
        <nav aria-label="Gestión de WhatsApp" className="flex flex-wrap items-center gap-2">
          <Button
            variant={workspace === 'lines' ? 'secondary' : 'ghost'}
            aria-pressed={workspace === 'lines'}
            onClick={() => changeWorkspace('lines')}
          >
            Catálogo de líneas
          </Button>
          <Button
            variant={workspace === 'wabas' ? 'secondary' : 'ghost'}
            aria-pressed={workspace === 'wabas'}
            onClick={() => changeWorkspace('wabas')}
          >
            Cuentas WABA
          </Button>
        </nav>
        {workspace === 'lines' ? (
          <Button className={primaryButton} disabled={creating || showCreate} onClick={() => openPanel({ type: 'create' })}>
            Nueva línea
          </Button>
        ) : null}
      </div>
      {loadFailed ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 text-sm text-muted" role="status">
          <span>No se pudo actualizar el catálogo.</span>
          <Button variant="outline" size="sm" onClick={() => void load()}>Reintentar</Button>
        </div>
      ) : null}

      {workspace === 'wabas' ? (
        <WhatsAppWabaAccounts
          data={data}
          actions={wabaActions}
          onSync={(waba) => void syncWaba(waba)}
          onSubscribe={(waba) => void subscribeWaba(waba)}
        />
      ) : (
        <div className="grid min-h-80 flex-1 grid-rows-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]">
          <section
            aria-label="Lista de líneas"
            className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-wa-list-bg ${hasDetail ? 'max-lg:hidden' : ''}`}
          >
            <div className="shrink-0 border-b border-line p-3">
              <label className="block">
                <span className="sr-only">Buscar línea</span>
                <input
                  ref={searchInput}
                  type="search"
                  className="min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent"
                  placeholder="Buscar nombre, número o área…"
                  value={search}
                  onChange={(event) => {
                    listTop.current = 0
                    if (listPane.current) listPane.current.scrollTop = 0
                    setSearch(event.target.value)
                  }}
                />
              </label>
            </div>
            <div
              ref={listPane}
              className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain"
              onScroll={rememberListScroll}
            >
              {grouped.length === 0 ? (
                <p className="p-4 text-sm text-muted" role="status">
                  {search.trim() ? 'Ninguna línea coincide con la búsqueda.' : 'Todavía no hay líneas en el catálogo.'}
                </p>
              ) : grouped.map((area) => (
                <section key={area.slug} className="space-y-1 p-2">
                  <h2 className="px-2 pt-1 text-sm font-semibold">{area.label}</h2>
                  {area.categories.map((category) => (
                    <div key={category.id ?? 'general'}>
                      {category.label ? <h3 className="px-2 py-1 text-xs text-muted">{category.label}</h3> : null}
                      <ul className="space-y-1">
                        {category.lines.map((line) => {
                          const active = selected?.id === line.id
                          return (
                            <li key={line.id}>
                              <button
                                type="button"
                                aria-current={active || undefined}
                                disabled={creating}
                                onClick={() => openPanel({ type: 'line', id: line.id })}
                                className={`flex w-full min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${active ? 'border-line bg-accent-soft' : 'border-transparent hover:bg-surface-strong'}`}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-semibold" title={line.label}>{line.label}</span>
                                  <span className="block truncate text-xs text-muted tabular-nums">
                                    {line.display_phone_number || line.phone_number_id}
                                  </span>
                                </span>
                                <span className={`shrink-0 rounded-full px-2 py-1 text-xs ${line.active ? 'bg-accent-soft text-ink' : 'bg-surface-strong text-muted'}`}>
                                  {line.active ? 'Activa' : line.registration_status === 'draft' ? 'Borrador' : 'Inactiva'}
                                </span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          </section>

          {hasDetail ? (
            <section aria-labelledby="whatsapp-line-detail-title" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-wa-list-bg">
              <header className="flex shrink-0 items-start gap-3 border-b border-line px-4 py-3 sm:px-5 sm:py-4">
                <div className="lg:hidden">
                  <WaBackButton label="Volver a la lista de líneas" onClick={() => openPanel(null)} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 ref={detailHeading} id="whatsapp-line-detail-title" tabIndex={-1} className="wrap-anywhere text-lg font-semibold">
                    {showCreate ? 'Nueva línea' : selected?.label}
                  </h2>
                  <p className="mt-1 wrap-anywhere text-sm text-muted tabular-nums">
                    {showCreate ? 'Se crea como borrador. Puedes registrarla en Cloud API después.' : selected?.display_phone_number || 'Sin número visible'}
                  </p>
                </div>
                {selected ? (
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className={`rounded-full px-2 py-1 text-xs ${selected.active ? 'bg-accent-soft text-ink' : 'bg-surface-strong text-muted'}`}>
                      {selected.active ? 'Activa' : 'Inactiva'}
                    </span>
                    {selected.is_default ? <span className="text-xs text-muted">Predeterminada</span> : null}
                  </div>
                ) : null}
              </header>
              {showCreate ? (
                <CreateWhatsAppLineForm
                  data={data}
                  draft={draft}
                  creating={creating}
                  onChange={setDraft}
                  onCancel={() => openPanel(null)}
                  onSubmit={(event) => void createLine(event)}
                />
              ) : selected ? (
                <WhatsAppLineDetails
                  key={selected.id}
                  line={selected}
                  waba={data.wabas.find((waba) => waba.meta_waba_id === selected.meta_waba_id)}
                  area={data.areas.find((area) => area.slug === selected.area_slug)}
                  pending={lineActions[selected.id]}
                  onCategoryChange={(programId) => void runLineAction(
                    selected,
                    'category',
                    () => apiClient.patch(`/api/admin/whatsapp/lines/${selected.id}/category`, { program_id: programId }),
                    'Categoría actualizada.',
                  )}
                  onRegister={() => {
                    setRegisterPin(defaultPinFromDisplayPhone(selected.display_phone_number))
                    setRegisterLine(selected)
                  }}
                  onValidate={() => void runLineAction(
                    selected,
                    'validate',
                    () => apiClient.post(`/api/admin/whatsapp/lines/${selected.id}/validate`, {}),
                    'Línea validada contra Meta.',
                  )}
                  onToggleActive={() => void setLineActive(selected)}
                />
              ) : null}
            </section>
          ) : (
            <div className="hidden place-content-center rounded-xl border border-line bg-wa-list-bg px-6 text-center lg:grid">
              <p className="text-sm font-semibold">Selecciona una línea</p>
              <p className="mt-1 text-sm text-muted">Aquí verás su configuración y las acciones disponibles.</p>
            </div>
          )}
        </div>
      )}

      {confirmDialog}
      <Dialog
        open={registerLine !== null}
        onOpenChange={(open) => {
          if (!open && !registering) {
            setRegisterLine(null)
            setRegisterPin('')
          }
        }}
      >
        <DialogContent className="w-[min(96vw,420px)]">
          <DialogHeader>
            <DialogTitle>Registrar en Cloud API</DialogTitle>
            <DialogDescription>
              {registerLine ? `Introduce el PIN del número «${registerLine.label}». Puedes cambiar el PIN sugerido si ya configuraste otro en Meta.` : null}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => {
            event.preventDefault()
            void submitRegister()
          }} className="flex min-h-0 flex-col">
            <DialogBody>
              <label className="block space-y-1 text-sm">
                <span>PIN de 6 dígitos</span>
                <input
                  className="block min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 tracking-widest"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  disabled={registering}
                  value={registerPin}
                  onChange={(event) => setRegisterPin(phoneDigits(event.target.value).slice(0, 6))}
                />
              </label>
            </DialogBody>
            <DialogFooter>
              <DialogClose disabled={registering}>Cancelar</DialogClose>
              <Button type="submit" className={primaryButton} disabled={registering || registerPin.length !== 6}>
                {registering ? 'Registrando…' : 'Registrar'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
