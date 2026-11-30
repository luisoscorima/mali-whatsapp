import { type FormEvent, useId } from 'react'
import { Button } from '@/shared/ui/shadcn/button'
import {
  registrationLabel,
  type LineAction,
  type WabaAction,
  type WhatsAppLine,
  type WhatsAppOverview,
  type WhatsAppWaba,
} from './adminWhatsappCatalog'

const primaryButton = 'min-h-11 in-[html[data-theme=dark]]:text-wa-shell-bg supports-[color:contrast-color(red)]:[color:contrast-color(var(--accent))]'
const control = 'block min-h-10 w-full rounded-lg border border-line bg-input px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-accent'

export type LineDraft = {
  businessAreaId: string
  programId: string
  wabaId: string
  label: string
  phoneNumberId: string
}

export function CreateWhatsAppLineForm({
  data,
  draft,
  creating,
  onChange,
  onCancel,
  onSubmit,
}: {
  data: WhatsAppOverview
  draft: LineDraft
  creating: boolean
  onChange: (draft: LineDraft) => void
  onCancel: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const area = data.areas.find((item) => String(item.id) === draft.businessAreaId)
  const programs = area?.programs.filter((program) => program.active) ?? []

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
        <fieldset disabled={creating} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label className="min-w-0 space-y-1 text-sm">
            <span>Nombre</span>
            <input
              required
              className={control}
              value={draft.label}
              onChange={(event) => onChange({ ...draft, label: event.target.value })}
            />
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span>ID del número en Meta</span>
            <input
              required
              inputMode="numeric"
              className={control}
              value={draft.phoneNumberId}
              onChange={(event) => onChange({ ...draft, phoneNumberId: event.target.value })}
            />
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span>Área</span>
            <select
              required
              className={control}
              value={draft.businessAreaId}
              onChange={(event) => onChange({ ...draft, businessAreaId: event.target.value, programId: '' })}
            >
              <option value="">Seleccionar área</option>
              {data.areas.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          {area?.slug === 'educacion' ? (
            <label className="min-w-0 space-y-1 text-sm">
              <span>Categoría</span>
              <select
                className={control}
                value={draft.programId}
                onChange={(event) => onChange({ ...draft, programId: event.target.value })}
              >
                <option value="">General</option>
                {programs.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
          ) : null}
          <label className="min-w-0 space-y-1 text-sm sm:col-span-2">
            <span>Cuenta WABA</span>
            <select
              required
              className={control}
              value={draft.wabaId}
              onChange={(event) => onChange({ ...draft, wabaId: event.target.value })}
            >
              <option value="">Seleccionar cuenta</option>
              {data.wabas.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
        </fieldset>
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
        <Button variant="outline" className="min-h-11" disabled={creating} onClick={onCancel}>Cancelar</Button>
        <Button type="submit" className={primaryButton} disabled={creating}>
          {creating ? 'Creando…' : 'Crear borrador'}
        </Button>
      </footer>
    </form>
  )
}

export function WhatsAppLineDetails({
  line,
  waba,
  area,
  pending,
  onCategoryChange,
  onRegister,
  onValidate,
  onToggleActive,
}: {
  line: WhatsAppLine
  waba: WhatsAppWaba | undefined
  area: WhatsAppOverview['areas'][number] | undefined
  pending?: LineAction
  onCategoryChange: (programId: number | null) => void
  onRegister: () => void
  onValidate: () => void
  onToggleActive: () => void
}) {
  const categoryId = useId()
  const validated = line.registration_status === 'validated'
  const programs = area?.programs.filter((program) => program.active) ?? []
  const hasCurrentProgram = programs.some((program) => program.id === line.program_id)

  return (
    <>
      <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
        <section className="space-y-3 p-4 sm:p-5">
          <h3 className="text-sm font-semibold">Configuración de la línea</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 text-sm">
            <div className="min-w-0">
              <dt className="text-xs text-muted">Área</dt>
              <dd className="mt-1 wrap-anywhere">{line.area_label}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted">Cuenta WABA</dt>
              <dd className="mt-1 wrap-anywhere">{waba?.label || line.meta_waba_id}</dd>
              {waba ? <dd className="mt-0.5 wrap-anywhere text-xs text-muted tabular-nums">{waba.meta_waba_id}</dd> : null}
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted">ID del número en Meta</dt>
              <dd className="mt-1 wrap-anywhere tabular-nums">{line.phone_number_id}</dd>
            </div>
            {line.area_slug === 'educacion' && area ? (
              <div className="col-span-2 min-w-0 sm:col-span-1">
                <dt className="text-xs text-muted"><label htmlFor={categoryId}>Categoría</label></dt>
                <dd className="mt-1">
                  <select
                    id={categoryId}
                    className={control}
                    value={line.program_id ?? ''}
                    disabled={Boolean(pending)}
                    onChange={(event) => onCategoryChange(event.target.value ? Number(event.target.value) : null)}
                  >
                    <option value="">General</option>
                    {line.program_id !== null && !hasCurrentProgram ? (
                      <option value={line.program_id} disabled>{line.program_label || 'Categoría anterior'}</option>
                    ) : null}
                    {programs.map((program) => <option key={program.id} value={program.id}>{program.label}</option>)}
                  </select>
                  {pending === 'category' ? <p className="mt-1 text-xs text-muted" role="status">Guardando categoría…</p> : null}
                </dd>
              </div>
            ) : line.program_label ? (
              <div className="min-w-0">
                <dt className="text-xs text-muted">Categoría</dt>
                <dd className="mt-1 wrap-anywhere">{line.program_label}</dd>
              </div>
            ) : null}
          </dl>
        </section>
        <section className="space-y-2 p-4 sm:p-5">
          <h3 className="text-sm font-semibold">Registro en Cloud API</h3>
          <p className="text-sm">{registrationLabel(line.registration_status)}</p>
          {validated || line.active ? null : (
            <p className="text-sm text-muted">Registra el número con su PIN para habilitar la activación.</p>
          )}
        </section>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
        {validated ? (
          <Button variant="outline" className="min-h-11" disabled={Boolean(pending)} onClick={onValidate}>
            {pending === 'validate' ? 'Validando…' : 'Revalidar en Meta'}
          </Button>
        ) : (
          <Button className={primaryButton} disabled={Boolean(pending)} onClick={onRegister}>
            Registrar en Cloud API
          </Button>
        )}
        <Button
          variant={validated && !line.active ? 'default' : 'outline'}
          className={validated && !line.active ? primaryButton : 'min-h-11'}
          disabled={Boolean(pending) || (!line.active && !validated)}
          onClick={onToggleActive}
        >
          {pending === 'activate' || pending === 'deactivate' ? 'Guardando…' : line.active ? 'Desactivar' : 'Activar'}
        </Button>
      </footer>
    </>
  )
}

function subscriptionLabel(status: string | null) {
  switch (status) {
    case 'subscribed': return 'App suscrita'
    case 'not_subscribed': return 'App sin suscripción'
    case 'unknown':
    case null:
    case '': return 'Suscripción desconocida'
    default: return status
  }
}

export function WhatsAppWabaAccounts({
  data,
  actions,
  onSync,
  onSubscribe,
}: {
  data: WhatsAppOverview
  actions: Partial<Record<number, WabaAction>>
  onSync: (waba: WhatsAppWaba) => void
  onSubscribe: (waba: WhatsAppWaba) => void
}) {
  return (
    <section aria-labelledby="whatsapp-waba-title" className="flex min-h-80 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-wa-list-bg">
      <header className="shrink-0 space-y-1 border-b border-line px-4 py-3 sm:px-5 sm:py-4">
        <h2 id="whatsapp-waba-title" className="text-lg font-semibold">Cuentas de WhatsApp Business</h2>
        <p className="text-sm text-muted">Sincroniza números desde Meta y suscribe la aplicación para recibir mensajes entrantes.</p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {data.wabas.length ? (
          <ul className="divide-y divide-line">
            {data.wabas.map((waba) => {
              const action = actions[waba.id]
              return (
                <li key={waba.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                  <div className="min-w-0">
                    <h3 className="wrap-anywhere text-sm font-semibold">{waba.label}</h3>
                    <p className="mt-1 wrap-anywhere text-xs text-muted tabular-nums">{waba.meta_waba_id}</p>
                    <p className="mt-1 text-sm text-muted">
                      {waba.active ? 'Activa' : 'Inactiva'} · {subscriptionLabel(waba.app_subscription_status)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" className="min-h-11" disabled={Boolean(action)} onClick={() => onSubscribe(waba)}>
                      {action === 'subscribe' ? 'Suscribiendo…' : 'Suscribir app'}
                    </Button>
                    <Button variant="secondary" className="min-h-11" disabled={Boolean(action)} onClick={() => onSync(waba)}>
                      {action === 'sync' ? 'Sincronizando…' : 'Sincronizar con Meta'}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        ) : <p className="p-4 text-sm text-muted sm:p-5">No hay cuentas WABA configuradas.</p>}
        <p className="border-t border-line px-4 py-3 text-xs text-muted sm:px-5">
          {data.vault_configured
            ? 'La bóveda de tokens está configurada.'
            : 'Las líneas usan las variables de entorno porque la bóveda de tokens está sin configurar.'}
        </p>
      </div>
    </section>
  )
}
