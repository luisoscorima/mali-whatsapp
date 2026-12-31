import { GraduationCap, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiClient } from '@/shared/api'
import { courseStart, courseStartOptions, defaultPeriod, singlePeriodWarnings } from './payment-checks'
import { PaymentSection } from './PaymentSection'
import { scheduleAgeWarning } from './schedule-age'

export type SoldItem = { catalogRef: string; schedule?: string; sede?: string; version?: string; modality?: string }
type EpRow = { ref: string; nombre: string; crm: boolean; linea: string | null; grupos: string[] }
export type PurchaseOptions = {
  cursos: { id: string; nombre: string; horario?: string | null }[]
  programas: { id: string; nombre: string }[]
  /** Se guarda `nombre` (catálogo de ONE); en pantalla va `sige_nombre`. */
  sedes: { id: string; nombre: string; slug: string; sige_nombre?: string | null }[]
  ep?: EpRow[]
}
type Offer = {
  id: string; cursoId: string | null; curso: string; periodo: string; edad: string | null; horario: string
  fechaInicio: string; fechaFin: string; libres: number
}
/** Lo elegido para enviar a MALI ONE; null si aún no hay nada. `items` lo vuelve a elegir (prop `reported`); `pending`: queda un curso a medio elegir. */
export type Purchase = { label: string; body: { lines: object[] } | { item: object }; items: SoldItem[]; pending?: boolean } | null

const field = 'w-full rounded-lg border bg-transparent px-3 py-2 text-sm'
const scheduleOf = (row: Offer) => [row.edad, row.horario, row.periodo].filter(Boolean).join(' · ')
const ended = (row: Offer) => row.fechaFin < limaToday()
const same = (a?: string | null, b?: string | null) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase())
/** Meses pagados que aún no tienen curso en SIGE (Oportunidad Única): MALI ONE los recibe como la línea `meses:<n>`. */
const MAX_PENDING_MONTHS = 11
const pendingMonths = (ref: string) => {
  const months = Number(/^meses:(\d{1,2})$/.exec(ref)?.[1] ?? 0)
  return months <= MAX_PENDING_MONTHS ? months : 0
}
/** Hoy en Lima (UTC-5). */
const limaToday = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10)
const MODALITIES = [['presencial', 'Presencial'], ['virtual', 'Virtual'], ['hibrida', 'Híbrida']]

function Pick({ label, value, onChange, options, disabled }: {
  label: string; value: string; onChange: (value: string) => void; options: string[][]; disabled?: boolean
}) {
  return <label className="block text-sm">{label} *
    <select className={field} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
      <option value="">Elige…</option>
      {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  </label>
}

/**
 * Qué compra, igual que en MALI ONE. Cursos de Arte: sede → períodos → curso → horarios (copia de SIGE).
 * Extensión Profesional: programa → curso → versión → modalidad. Si el ciclo no dice la línea, se elige.
 */
export function InboxPurchaseFields({ cycleId, category, interestCourse, interestSede, student, options, reported, kept, disabled, confirm, onChange }: {
  cycleId: number
  category: string
  interestCourse?: string
  interestSede?: string
  student: { name: string | null; birthDate?: string | null }
  options: PurchaseOptions
  /** Lo reportado antes, si se corrige un pago observado. */
  reported: SoldItem[]
  /** Lo que Caja ya tiene de este pago: su horario vale aunque se haya llenado. */
  kept: SoldItem[]
  disabled: boolean
  confirm: (options: { title: string; description: string; confirmLabel: string; cancelLabel: string }) => Promise<boolean>
  onChange: (purchase: Purchase) => void
}) {
  const before = reported[0]
  const epRows: EpRow[] = options.ep ?? []
  const beforeEp = Boolean(before && epRows.some(row => row.ref === before.catalogRef))
  const [line, setLine] = useState(beforeEp ? 'ep' : before ? 'ca' : category === 'ep' || category === 'ca' ? category : '')

  const [ref, setRef] = useState(before?.catalogRef ?? (category === 'ep'
    ? epRows.find(row => row.crm && same(row.ref.startsWith('programa:') ? row.grupos[0] : row.nombre, interestCourse))?.ref
    : options.cursos.filter(row => same(row.nombre, interestCourse)).map(row => `curso:${row.id}`)[0]) ?? '')
  const [picked, setPicked] = useState('')
  const [version, setVersion] = useState(before?.version ?? '')
  const [modality, setModality] = useState(before?.modality ?? '')
  const rows = epRows.filter(row => row.crm || reported.some(item => item.catalogRef === row.ref))
  const program = rows.find(row => row.ref === ref)
  const group = program && !program.grupos.includes(picked) ? program.grupos[0] : picked
  /** Extensión Profesional: los demás cursos del pago; el que se está llenando sigue en el formulario. */
  const [epCart, setEpCart] = useState<SoldItem[]>(beforeEp ? reported.slice(1) : [])
  const epLabel = (item: SoldItem) => {
    const row = epRows.find(found => found.ref === item.catalogRef)
    return [row?.ref.startsWith('programa:') ? row.grupos[0] : row?.nombre ?? '—', item.version, item.modality].join(' · ')
  }
  // Los Cursos Libres llevan mes y año de inicio en lugar de versión.
  const epVersion = program?.linea === 'ACL' ? courseStart(version) ?? '' : version.trim()
  const epCurrent: SoldItem = { catalogRef: ref, version: epVersion, modality }
  // Con cursos ya agregados, el formulario puede quedar vacío, pero no a medias.
  const epBlank = !ref && !version.trim()
  const epRepeated = epCart.some(item => item.catalogRef === ref && same(item.version, epVersion) && item.modality === modality)
  const epComplete = Boolean(program && epVersion && modality) && !epRepeated
  const epItems = epComplete ? [...epCart, epCurrent] : epCart
  const clearEp = () => { setRef(''); setVersion('') }

  const [sedeId, setSedeId] = useState(options.sedes.find(row =>
    same(row.nombre, before?.sede ?? interestSede) || (!before && same(row.slug, interestSede)))?.id ?? '')
  const [allOffers, setAllOffers] = useState<Offer[]>()
  /** Los horarios que ya terminaron están ocultos hasta pedirlos. */
  const [showPast, setShowPast] = useState(false)
  const [failed, setFailed] = useState(false)
  const [syncedAt, setSyncedAt] = useState<string | null>(null)
  const [periods, setPeriods] = useState<string[]>([])
  const [courseId, setCourseId] = useState('')
  const [cart, setCart] = useState<Offer[]>([])
  // Un borrador o una corrección con un período terminado lo muestra sin pedirlo.
  const withPast = showPast || cart.some(ended) || periods.some(name => !allOffers?.some(row => row.periodo === name && !ended(row)))
  const offers = withPast ? allOffers : allOffers?.filter(row => !ended(row))
  /** Cursos reportados o del borrador que no volvieron: sin vacantes o cambiados en SIGE. */
  const [lost, setLost] = useState<SoldItem[]>([])
  const [schedule, setSchedule] = useState(before?.schedule ?? '')
  const isKept = (row: Offer) => kept.some(item => item.catalogRef === `curso:${row.cursoId}` && item.schedule === scheduleOf(row))
  /** Terminado: un pago tardío entra aunque esté lleno. */
  const selectable = (row: Offer) => row.libres > 0 || ended(row) || isKept(row)
  const [months, setMonths] = useState(String(reported.map(item => pendingMonths(item.catalogRef)).find(Boolean) ?? ''))
  useEffect(() => {
    setAllOffers(undefined); setShowPast(false); setFailed(false); setPeriods([]); setCourseId(''); setCart([]); setLost([])
    if (line !== 'ca' || !sedeId) return
    let active = true
    void apiClient.post<{ items: Offer[]; syncedAt: string | null }>('/api/leads/payments/options', { waCycleId: cycleId, sede_id: sedeId })
      .then(result => {
        if (!active) return
        if (!result.ok) { setFailed(true); return }
        const found = result.data.items.filter(row => row.cursoId)
        const prefilled = found.filter(row => selectable(row)
          && reported.some(item => item.catalogRef === `curso:${row.cursoId}` && item.schedule === scheduleOf(row)))
        setAllOffers(found)
        setSyncedAt(result.data.syncedAt)
        setCart(prefilled)
        const sedeName = options.sedes.find(row => row.id === sedeId)?.nombre
        if (found.length) setLost(reported.filter(item => item.catalogRef.startsWith('curso:') && (!item.sede || same(item.sede, sedeName))
          && !prefilled.some(row => item.catalogRef === `curso:${row.cursoId}` && item.schedule === scheduleOf(row))))
        const first = defaultPeriod(found.filter(row => !ended(row)), limaToday())
        setPeriods([...new Set(prefilled.length ? prefilled.map(row => row.periodo) : first ? [first] : [])])
      }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [line, sedeId, cycleId])

  /** Un pago es de una sola sede: cambiarla quita los cursos ya elegidos. */
  async function changeSede(id: string) {
    if (cart.length && !await confirm({
      title: '¿Cambiar de sede?', confirmLabel: 'Cambiar sede', cancelLabel: 'Seguir en esta sede',
      description: `Un pago es de una sola sede. Se quitará${cart.length > 1 ? 'n' : ''} de este pago: ${cart.map(row => row.curso).join(', ')}.`,
    })) return
    setSedeId(id)
  }

  const schedules = (offers ?? []).filter(row => row.cursoId === courseId && periods.includes(row.periodo))
  const forAge = (row: Offer) => !scheduleAgeWarning(null, student.birthDate, row.edad, row.fechaInicio)
  const otherAges = schedules.filter(row => !forAge(row))
  const scheduleCard = (row: Offer) => {
    const chosen = cart.some(item => item.id === row.id)
    const open = selectable(row)
    return <label key={row.id} className={`flex items-start gap-2 rounded-lg border px-3 py-2 ${chosen ? 'border-accent bg-accent/10' : 'border-line'} ${open ? '' : 'opacity-60'}`}>
      <input type="checkbox" className="mt-1" checked={chosen} disabled={!open}
        onChange={() => setCart(chosen ? cart.filter(item => item.id !== row.id) : [...cart, row])} />
      <span>
        <span className="block font-medium">{row.edad ?? 'Todas las edades'}{periods.length > 1 ? ` · ${row.periodo}` : ''}</span>
        <span className="block">{row.horario}</span>
        <span className="muted block text-xs">Del {row.fechaInicio} al {row.fechaFin}{ended(row) ? ' (ya terminó)' : ` · ${row.libres > 0 ? `${row.libres} vacantes` : open ? 'Llena, pero ya la reportaste' : 'Llena'}`}</span>
      </span>
    </label>
  }

  const courses = [...new Map((offers ?? []).filter(row => periods.includes(row.periodo)).map(row => [row.cursoId ?? '', row.curso]))]
    .sort((a, b) => a[1].localeCompare(b[1]))
  const manual = line === 'ca' && offers?.length === 0
  const sede = options.sedes.find(row => row.id === sedeId)?.nombre ?? ''
  const manualCourse = options.cursos.find(row => `curso:${row.id}` === ref)

  // Elegir el curso no lo agrega: falta marcar su horario.
  const courseWithoutSchedule = line === 'ca' && courseId && !cart.some(row => row.cursoId === courseId)
    ? offers?.find(row => row.cursoId === courseId)?.curso : undefined
  const emptyPeriods = cart.length ? periods.filter(name => !cart.some(row => row.periodo === name)) : []

  const monthCount = pendingMonths(`meses:${months}`)
  const monthsInvalid = Boolean(months) && !monthCount
  const monthItems: SoldItem[] = monthCount ? [{ catalogRef: `meses:${monthCount}` }] : []
  const monthLines = monthItems.map(item => ({ item: { catalog_ref: item.catalogRef } }))
  const monthLabel = monthCount ? [`${monthCount} ${monthCount === 1 ? 'mes' : 'meses'} por programar`] : []

  let purchase: Purchase = null
  if (line === 'ep' && epItems.length) {
    purchase = { pending: !epComplete && !epBlank, label: epItems.map(epLabel).join(' + '), items: epItems,
      body: { lines: epItems.map(item => ({ item: { catalog_ref: item.catalogRef, version: item.version, modality: item.modality } })) } }
  } else if (line === 'ca' && cart.length) {
    purchase = { pending: Boolean(courseWithoutSchedule) || monthsInvalid, label: [...cart.map(row => row.curso), ...monthLabel, sede].join(' · '),
      body: { lines: [...cart.map(row => ({ offer_id: row.id })), ...monthLines] },
      // Los que no volvieron siguen en el borrador: al reabrir vuelven a intentarse o a avisarse.
      items: [...cart.map(row => ({ catalogRef: `curso:${row.cursoId}`, schedule: scheduleOf(row), sede })), ...lost, ...monthItems] }
  } else if (manual && manualCourse && schedule.trim()) {
    purchase = {
      pending: monthsInvalid,
      label: [manualCourse.nombre, schedule.trim(), ...monthLabel, sede].join(' · '),
      body: { lines: [{ item: { catalog_ref: ref, schedule: schedule.trim(), sede } }, ...monthLines] },
      items: [{ catalogRef: ref, schedule: schedule.trim(), sede }, ...monthItems],
    }
  }
  const key = JSON.stringify(purchase)
  useEffect(() => onChange(JSON.parse(key) as Purchase), [key])

  return <PaymentSection Icon={GraduationCap} title="Qué compra"><fieldset className="space-y-3" disabled={disabled}>
    <legend className="sr-only">Qué compra</legend>
    {category !== 'ca' && category !== 'ep' && <Pick label="Línea" value={line} onChange={setLine}
      options={[['ca', 'Cursos de Arte'], ['ep', 'Extensión Profesional']]} />}
    {line === 'ep' && <>
      {epCart.length > 0 && <div className="space-y-1 rounded-lg border border-line p-3 text-sm">
        <p className="font-medium">Cursos ya agregados ({epCart.length})</p>
        <ul className="space-y-1">
          {epCart.map((item, index) => <li key={`${item.catalogRef}-${item.version}-${item.modality}`} className="flex items-center justify-between gap-2">
            <span>{epLabel(item)}</span>
            <span className="flex gap-1">
              {/* Lo completo del formulario ocupa su lugar en la lista. */}
              <button type="button" className="rounded-md border border-line p-1.5" aria-label={`Editar ${epLabel(item)}`}
                onClick={() => {
                  setEpCart(epCart.flatMap((row, at) => at !== index ? [row] : epComplete ? [epCurrent] : []))
                  setRef(item.catalogRef); setVersion(item.version ?? ''); setModality(item.modality ?? '')
                }}><Pencil size={16} /></button>
              <button type="button" className="rounded-md border border-line p-1.5 text-red-600" aria-label={`Quitar ${epLabel(item)}`}
                onClick={() => setEpCart(epCart.filter((_, at) => at !== index))}><Trash2 size={16} /></button>
            </span>
          </li>)}
        </ul>
        <p className="text-xs text-muted">{epBlank ? 'Elige otro curso o sigue con los ya agregados.' : epComplete ? 'El curso de abajo también va en este pago.' : 'Completa el curso de abajo o quítalo para seguir.'}</p>
      </div>}
      <Pick label="Programa" value={group} options={[...new Set(rows.flatMap(row => row.grupos))].map(name => [name, name])}
        onChange={value => { setPicked(value); if (!program?.grupos.includes(value)) setRef('') }} />
      <Pick label="Curso" value={ref} onChange={setRef} disabled={!group}
        options={rows.filter(row => row.grupos.includes(group)).map(row => [row.ref, row.nombre])} />
      {program?.linea === 'ACL'
        ? <Pick label="Inicio (mes y año)" value={epVersion} onChange={setVersion} options={courseStartOptions(limaToday(), version)} />
        : <label className="block text-sm">Versión *
          <input className={field} value={version} maxLength={80} placeholder="Ej. 54" onChange={event => setVersion(event.target.value)} />
        </label>}
      <Pick label="Modalidad" value={modality} onChange={setModality} options={MODALITIES} />
      {epRepeated && !epBlank && <p role="alert" className="text-sm text-bad">Ese curso ya está en el pago.</p>}
      <div className="flex flex-wrap gap-2 text-sm">
        <button type="button" className="rounded-lg border border-line px-3 py-1.5 disabled:opacity-60" disabled={!epComplete}
          onClick={() => { setEpCart(epItems); clearEp() }}>+ Agregar otro curso</button>
        {epCart.length > 0 && !epBlank && <button type="button" className="rounded-lg border border-line px-3 py-1.5" onClick={clearEp}>Quitar este curso</button>}
      </div>
    </>}
    {line === 'ca' && <>
      {lost.length > 0 && <p role="alert" className="text-sm text-bad">
        No {lost.length > 1 ? 'volvieron' : 'volvió'} a este pago: {lost.map(item => [options.cursos.find(row => `curso:${row.id}` === item.catalogRef)?.nombre ?? 'Curso', item.schedule].filter(Boolean).join(' · ')).join('; ')}. Sin vacantes o con cambios en SIGE: elige otro horario.{' '}
        <button type="button" className="font-medium underline" onClick={() => setLost([])}>Entendido</button></p>}
      <Pick label="Sede" value={sedeId} onChange={id => void changeSede(id)} options={options.sedes.map(row => [row.id, row.sige_nombre || row.nombre])} />
      {failed && <p role="alert" className="text-sm">No se pudieron cargar los horarios de MALI ONE. Vuelve a elegir la sede.</p>}
      {sedeId && !offers && !failed && <p role="status" className="text-sm">Cargando horarios…</p>}
      {Boolean(offers?.length) && <fieldset className="text-sm">
        <legend>Períodos (puedes marcar varios)</legend>
        <div className="flex flex-wrap gap-3">
          {[...new Set(offers?.map(row => row.periodo))].map(name => <label key={name} className="flex items-center gap-2">
            <input type="checkbox" checked={periods.includes(name)}
              onChange={event => setPeriods(event.target.checked ? [...periods, name] : periods.filter(value => value !== name))} /> {name}
          </label>)}
        </div>
      </fieldset>}
      {!withPast && allOffers?.some(ended) && <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-sm" onClick={() => setShowPast(true)}>Ver períodos anteriores</button>}
      {Boolean(offers?.length) && <Pick label="Curso" value={courseId} onChange={setCourseId} options={courses} />}
      {courseId && <fieldset className="space-y-2 text-sm">
        <legend>Horario (puedes elegir varios)</legend>
        <div className="max-h-64 space-y-2 overflow-y-auto">
          {schedules.filter(forAge).map(scheduleCard)}
          {otherAges.length > 0 && <details open={otherAges.length === schedules.length}>
            <summary className="cursor-pointer text-muted">Horarios para otras edades ({otherAges.length})</summary>
            <div className="mt-2 space-y-2">{otherAges.map(scheduleCard)}</div>
          </details>}
        </div>
        {syncedAt && schedules.some(row => !ended(row)) && <p className="muted text-xs">
          Vacantes según SIGE al {new Date(syncedAt).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Lima' })}</p>}
      </fieldset>}
      {cart.length > 0 && <ul className="divide-y divide-line rounded-lg border border-line px-3 text-sm" aria-label="En este pago">
        {cart.map(row => <li key={row.id} className="flex items-center justify-between gap-2 py-2">
          <span><span className="block font-medium">{row.curso}</span><span className="block text-xs text-muted">{scheduleOf(row)}</span></span>
          <button type="button" className="rounded-md border border-line p-1.5 text-red-600" aria-label={`Quitar ${row.curso}`}
            onClick={() => setCart(cart.filter(item => item.id !== row.id))}><Trash2 size={16} /></button>
        </li>)}
      </ul>}
      {[...new Set(cart.flatMap(row => scheduleAgeWarning(student.name, student.birthDate, row.edad, row.fechaInicio) ?? []))]
        .map(text => <p key={text} role="status" className="text-sm text-amber-600">{text}</p>)}
      {cart.length > 0 && <p className="text-xs text-muted">Para agregar otro curso o mes, elígelo y marca su horario.</p>}
      {courseWithoutSchedule && <div className="flex flex-wrap items-center gap-2 text-sm">
        <p role="alert" className="text-bad">Falta marcar el horario de {courseWithoutSchedule}: todavía no está en este pago.</p>
        <button type="button" className="rounded-lg border border-line px-3 py-1.5" onClick={() => setCourseId('')}>No agregar este curso</button>
      </div>}
      {emptyPeriods.length > 0 && <p role="status" className="text-sm text-amber-600">
        Marcaste {emptyPeriods.join(', ')}, pero no hay ningún curso de ese período en este pago.</p>}
      {emptyPeriods.length === 0 && singlePeriodWarnings(cart, offers ?? []).map(text => <p key={text} role="status" className="text-sm text-amber-600">{text}</p>)}
      {manual && <>
        <p className="text-sm">No hay horarios vigentes para esta sede en la copia de SIGE. Escribe el curso y el horario.</p>
        <Pick label="Curso" value={ref} onChange={value => {
          setRef(value)
          setSchedule(options.cursos.find(row => `curso:${row.id}` === value)?.horario ?? '')
        }} options={options.cursos.map(row => [`curso:${row.id}`, row.nombre])} />
        <label className="block text-sm">Horario *
          <input className={field} value={schedule} maxLength={120} onChange={event => setSchedule(event.target.value)} />
        </label>
      </>}
      {(cart.length > 0 || manual) && <label className="block text-sm">Meses por programar (opcional)
        <input className={field} type="number" min={1} max={MAX_PENDING_MONTHS} step={1} value={months} onChange={event => setMonths(event.target.value)} />
        <span className="text-xs text-muted">Pagados, pero aún sin curso. No cuentes los elegidos arriba. Llevan su propia boleta.</span>
        {monthsInvalid && <span role="alert" className="block text-bad">Escribe un número entero de 1 a {MAX_PENDING_MONTHS}.</span>}
      </label>}
    </>}
  </fieldset></PaymentSection>
}
