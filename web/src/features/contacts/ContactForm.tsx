import { type FormEvent, type ReactNode, useMemo, useState } from 'react'
import { useAppUser } from '@/app/appOutletContext'
import { categoryLabel, useCategoryScope } from '@/shared/area/useCategoryScope'
import { notify } from '@/shared/notify'
import { SegmentFilterSelect } from '../segments/SegmentFilterSelect'
import {
  getApplicableAttributeDefinitions,
  groupByCategory,
  inputTypeForField,
  type AttributeFieldDefinition,
} from './contactFormUtils'
import { PhonePrefixSelect } from './PhonePrefixSelect'
import {
  DEFAULT_PHONE_PREFIX,
  digitsOnly,
  validatePhoneLocal,
} from './phonePrefixOptions'

type SegmentOption = {
  id: number
  slug: string
  label: string
  color_key?: string
  category?: string
}

type ContactFormValues = {
  name: string
  last_name: string
  phone: string
  phone_prefix: string
  phone_local: string
  whatsapp_user_id?: string | null
  wa_username?: string | null
  email: string
  dni: string
  segments: string[]
  attributes: Record<string, string>
}

type ContactFormProps = {
  mode: 'create' | 'edit'
  segments: SegmentOption[]
  attributeDefinitions: AttributeFieldDefinition[]
  initial: ContactFormValues
  saving?: boolean
  actions?: ReactNode
  /** id del <form> para submit externo (p. ej. SheetFooter). */
  formId?: string
  /** Oculta el botón Guardar del cuerpo (usar footer del sheet). */
  hideSubmit?: boolean
  onSubmit: (values: ContactFormValues) => void
  leadStatusOptions?: Array<{ id: number; label: string }>
  leadStatusId?: number | null
  leadStatusBusy?: boolean
  onLeadStatusChange?: (statusId: number) => void
}

const NATIVE_ATTR_SLUGS = new Set(['dni', 'email', 'correo'])

/** Quita espacios invisibles / NBSP que rompen type=email del navegador. */
function sanitizeEmailInput(value: string): string {
  return value
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, '')
}

function normalizeEmailForSubmit(value: string): string {
  return sanitizeEmailInput(value)
    .trim()
    .replace(/^["']+|["']+$/g, '')
}

export function ContactForm({
  mode,
  segments,
  attributeDefinitions,
  initial,
  saving = false,
  actions,
  formId,
  hideSubmit = false,
  onSubmit,
  leadStatusOptions,
  leadStatusId = null,
  leadStatusBusy = false,
  onLeadStatusChange,
}: ContactFormProps) {
  const categoryScope = useCategoryScope()
  const user = useAppUser()
  // Con segmentos incluidos (ACL), un contacto sin segmento permitido dejaría
  // de ser visible para el usuario: ahí el segmento sigue siendo obligatorio.
  const segmentRequired =
    !user?.isMaster && Boolean(user?.businessAccess?.segmentInclude?.length)
  const defaultSegment =
    segmentRequired && segments.length === 1 ? segments[0] : null
  const [name, setName] = useState(initial.name)
  const [lastName, setLastName] = useState(initial.last_name)
  const [phonePrefix, setPhonePrefix] = useState(
    () => digitsOnly(initial.phone_prefix) || DEFAULT_PHONE_PREFIX,
  )
  const [phoneLocal, setPhoneLocal] = useState(() => digitsOnly(initial.phone_local))
  const [email, setEmail] = useState(() => normalizeEmailForSubmit(initial.email))
  const [dni, setDni] = useState(initial.dni)
  const [selectedSegments, setSelectedSegments] = useState<string[]>(
    initial.segments,
  )
  const [attributes, setAttributes] = useState<Record<string, string>>(
    initial.attributes,
  )
  const [segmentsError, setSegmentsError] = useState('')
  const [phoneError, setPhoneError] = useState('')

  const applicableDefs = useMemo(
    () =>
      getApplicableAttributeDefinitions(
        attributeDefinitions,
        selectedSegments,
      ).filter((d) => !NATIVE_ATTR_SLUGS.has(d.slug)),
    [attributeDefinitions, selectedSegments],
  )
  const attributeGroups = useMemo(() => groupByCategory(applicableDefs), [applicableDefs])
  const showCategory = attributeGroups.length > 1

  const showSegmentCategory = useMemo(() => {
    const cats = new Set(
      segments.map((s) => s.category || 'general').filter(Boolean),
    )
    return cats.size > 1
  }, [segments])

  const filterSegments = useMemo(
    () =>
      segments.map((seg) => ({
        slug: seg.slug,
        label: seg.label,
        color_key: seg.color_key ?? 'slate',
        group: showSegmentCategory
          ? categoryLabel(seg.category, categoryScope.options)
          : undefined,
      })),
    [segments, showSegmentCategory, categoryScope.options],
  )

  // Sin segmentos en la categoría solo se bloquea a quien los necesita.
  const disabled = segmentRequired && segments.length === 0
  const phoneLocked = mode === 'edit' && Boolean(initial.phone)

  function toggleSegment(slug: string) {
    setSelectedSegments((prev) => {
      const next = prev.includes(slug)
        ? prev.filter((s) => s !== slug)
        : [...prev, slug]
      if (next.length > 0) setSegmentsError('')
      return next
    })
  }

  function setAttribute(slug: string, value: string) {
    setAttributes((prev) => ({ ...prev, [slug]: value }))
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    let segmentsToSave = selectedSegments
    if (segmentsToSave.length < 1 && segmentRequired) {
      if (!defaultSegment) {
        setSegmentsError('Indica al menos un segmento')
        return
      }
      segmentsToSave = [defaultSegment.slug]
    }
    setSegmentsError('')
    const prefixDigits = digitsOnly(phonePrefix)
    const localDigits = digitsOnly(phoneLocal)
    const phoneValidation = localDigits || !initial.whatsapp_user_id
      ? validatePhoneLocal(prefixDigits, localDigits)
      : null
    if (phoneValidation) {
      setPhoneError(phoneValidation)
      return
    }
    setPhoneError('')
    if (selectedSegments.length < 1) {
      notify.info(
        defaultSegment
          ? `Sin segmento elegido: se asigna «${defaultSegment.label}» por defecto.`
          : 'Se guarda el contacto sin segmento.',
      )
    }
    onSubmit({
      name,
      last_name: lastName,
      phone: localDigits ? `${prefixDigits}${localDigits}` : '',
      phone_prefix: prefixDigits,
      phone_local: localDigits,
      whatsapp_user_id: initial.whatsapp_user_id,
      email: normalizeEmailForSubmit(email),
      dni,
      segments: segmentsToSave,
      attributes,
    })
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="max-w-lg space-y-4">
      <label className="block text-sm">
        <span className="text-muted">Nombre</span>
        <input
          type="text"
          required
          maxLength={120}
          value={name}
          disabled={disabled}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2"
        />
      </label>

      <label className="block text-sm">
        <span className="text-muted">Apellido (opcional)</span>
        <input
          type="text"
          maxLength={120}
          value={lastName}
          disabled={disabled}
          onChange={(e) => setLastName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2"
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="block text-sm sm:col-span-1">
          <span className="text-muted">Prefijo país</span>
          <PhonePrefixSelect
            value={phonePrefix}
            disabled={disabled || phoneLocked}
            onChange={setPhonePrefix}
          />
        </div>
        <label className="block text-sm sm:col-span-2">
          <span className="text-muted">Celular</span>
          <input
            type="text"
            required={!initial.whatsapp_user_id}
            inputMode="numeric"
            placeholder="987654321"
            value={phoneLocal}
            disabled={disabled || phoneLocked}
            onChange={(e) => {
              setPhoneLocal(digitsOnly(e.target.value))
              if (phoneError) setPhoneError('')
            }}
            className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2"
          />
          {phoneError ? (
            <p className="mt-1 text-xs text-bad">{phoneError}</p>
          ) : null}
        </label>
      </div>
      {phoneLocked ? (
        <p className="text-xs text-muted">
          El teléfono de este contacto no se puede cambiar. Para otro número, crea un contacto nuevo.
        </p>
      ) : null}

      {mode === 'edit' || initial.wa_username ? (
        <label className="block text-sm">
          <span className="text-muted">Username de WhatsApp</span>
          <input
            type="text"
            readOnly
            aria-readonly="true"
            value={
              initial.wa_username
                ? `@${initial.wa_username.replace(/^@/, '')}`
                : ''
            }
            className="mt-1 w-full cursor-default rounded-lg border border-line bg-bg px-3 py-2 text-muted"
          />
          <p className="mt-1 text-xs text-muted">
            WhatsApp actualiza este dato automáticamente cuando lo incluye en el webhook.
          </p>
        </label>
      ) : null}

      <label className="block text-sm">
        <span className="text-muted">Email (opcional)</span>
        <input
          type="text"
          inputMode="email"
          autoComplete="email"
          maxLength={255}
          value={email}
          disabled={disabled}
          onChange={(e) => setEmail(sanitizeEmailInput(e.target.value))}
          className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2"
        />
      </label>

      <label className="block text-sm">
        <span className="text-muted">DNI (opcional)</span>
        <input
          type="text"
          maxLength={32}
          value={dni}
          disabled={disabled}
          onChange={(e) => setDni(e.target.value)}
          className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2 font-mono"
        />
      </label>

      <fieldset className="space-y-2 text-sm" disabled={disabled}>
        <legend className="font-medium">Segmentos</legend>
        {segments.length === 0 ? (
          <p className="text-muted">
            {segmentRequired
              ? 'No tienes segmentos permitidos en esta categoría; pide que te asignen uno.'
              : 'Esta categoría no tiene segmentos.'}
          </p>
        ) : (
          <SegmentFilterSelect
            variant="form"
            segments={filterSegments}
            selectedSlugs={selectedSegments}
            onToggle={toggleSegment}
            onClearAll={() => {
              setSelectedSegments([])
            }}
            disabled={disabled}
          />
        )}
        <p className="text-xs text-muted">
          {!segmentRequired
            ? 'Opcional: elige uno o varios.'
            : defaultSegment
              ? `Si no eliges, se asigna «${defaultSegment.label}» por defecto.`
              : 'Obligatorio: elige uno o varios.'}
        </p>
        {!segmentRequired && segments.length > 0 && selectedSegments.length === 0 ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">Se guardará sin segmento.</p>
        ) : null}
        {segmentsError ? (
          <p className="text-xs text-bad">{segmentsError}</p>
        ) : null}
      </fieldset>

      {leadStatusOptions && leadStatusOptions.length > 0 && onLeadStatusChange ? (
        <label className="block text-sm">
          <span className="text-muted">Estado del lead</span>
          <select
            value={leadStatusId ?? ''}
            disabled={disabled || leadStatusBusy}
            onChange={(e) => {
              const id = Number(e.target.value)
              if (id > 0) onLeadStatusChange(id)
            }}
            className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2"
          >
            <option value="" disabled>
              {leadStatusId ? '—' : 'Elegir estado'}
            </option>
            {leadStatusOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <div className="space-y-3 text-sm">
        <p className="font-medium">
          Atributos{' '}
          <span className="font-normal text-muted">
            (opcional
            {applicableDefs.length > 0 ? ` · ${applicableDefs.length}` : ''})
          </span>
        </p>
        {applicableDefs.length === 0 ? (
          <p className="text-muted">
            {selectedSegments.length === 0 && mode === 'create'
              ? 'Selecciona segmentos para ver atributos específicos.'
              : 'No hay campos definidos.'}
          </p>
        ) : (
          attributeGroups.map((group) => {
            const fields = group.items.map((def) => (
              <label
                key={`${def.category || 'general'}:${def.slug}:${def.segment_slug ?? ''}`}
                className="block"
              >
                <span className="text-muted">
                  {def.label}
                  {def.segment_slug ? ` · ${def.segment_slug}` : ''}
                  {def.required ? ' *' : ''}
                </span>
                {def.field_type === 'select' ? (
                  <select
                    required={def.required && !disabled}
                    disabled={disabled}
                    value={attributes[def.slug] ?? ''}
                    onChange={(e) => setAttribute(def.slug, e.target.value)}
                    className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2"
                  >
                    <option value="">{def.required ? '—' : ''}</option>
                    {(def.options ?? []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                    {attributes[def.slug] &&
                    !(def.options ?? []).includes(attributes[def.slug]) ? (
                      <option value={attributes[def.slug]}>
                        {attributes[def.slug]}
                      </option>
                    ) : null}
                  </select>
                ) : (
                  <input
                    type={inputTypeForField(def.field_type)}
                    maxLength={500}
                    required={def.required && !disabled}
                    disabled={disabled}
                    value={attributes[def.slug] ?? ''}
                    onChange={(e) => setAttribute(def.slug, e.target.value)}
                    className="mt-1 w-full rounded-lg border border-line bg-bg px-3 py-2"
                  />
                )}
              </label>
            ))

            if (!showCategory) {
              return (
                <div key={group.key} className="space-y-3">
                  {fields}
                </div>
              )
            }

            return (
              <details key={group.key} className="space-y-3">
                <summary className="cursor-pointer font-medium">
                  {categoryLabel(group.key, categoryScope.options)}
                  <span className="font-normal text-muted">
                    {' '}
                    · {group.items.length}
                  </span>
                </summary>
                <div className="mt-3 space-y-3">{fields}</div>
              </details>
            )
          })
        )}
      </div>

      {hideSubmit ? (
        actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={disabled || saving}
            className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-60"
          >
            {saving ? 'Guardando…' : mode === 'create' ? 'Guardar' : 'Guardar cambios'}
          </button>
          {actions}
        </div>
      )}
    </form>
  )
}
