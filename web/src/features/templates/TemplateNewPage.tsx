import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { WaBackLink } from '@/shared/ui/shell/WaBackLink'
import { apiClient } from '../../shared/api'
import { notify } from '@/shared/notify'
import type { TemplateAccount } from './templateAccounts'
import { TemplateForm } from './TemplateForm'
import { EMPTY_BUILDER, type TemplateBuilderState } from './templateFormUtils'
type TemplateDetail = {
  id: number
  name: string
  language: string
  category: string | null
  whatsapp_waba_id: number
  builder: TemplateBuilderState
}

export function TemplateNewPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const duplicateFrom = Number(searchParams.get('duplicate_from') || '')
  const [source, setSource] = useState<TemplateDetail | null>(null)
  const [accounts, setAccounts] = useState<TemplateAccount[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    apiClient.get<TemplateAccount[]>('/api/templates/accounts').then((result) => {
      if (!result.ok) {
        notify.error(result.error)
        setLoadFailed(true)
        return
      }
      setAccounts(result.data)
    })
  }, [])

  useEffect(() => {
    if (!Number.isInteger(duplicateFrom) || duplicateFrom <= 0) return
    apiClient.get<TemplateDetail>(`/api/templates/${duplicateFrom}`).then((result) => {
      if (!result.ok) {
        notify.error(result.error)
        setLoadFailed(true)
        return
      }
      setSource(result.data)
    })
  }, [duplicateFrom])

  const initialName = source ? `${source.name}_v2` : ''
  const initialLanguage = source?.language || 'es'
  const initialCategory = source?.category || 'MARKETING'
  const initialBuilder = source?.builder || EMPTY_BUILDER

  if (loadFailed) {
    return (
      <div className="space-y-3">
        <WaBackLink to="/templates" label="Volver a plantillas" />
        <p className="text-muted">No se pudo cargar el formulario de plantilla.</p>
      </div>
    )
  }

  if (!accounts || (duplicateFrom > 0 && !source)) {
    return <p className="text-muted">Cargando…</p>
  }

  const initialAccount =
    accounts.find((item) => item.id === source?.whatsapp_waba_id) ??
    accounts.find((item) => item.is_default) ??
    accounts[0]

  return (
    <div className="space-y-4">
      <WaBackLink to="/templates" label="Volver a plantillas" />
      <div>
        <h1 className="text-2xl font-semibold">
          {source ? 'Nueva versión de plantilla' : 'Nueva plantilla'}
        </h1>
        {source ? (
          <p className="text-sm text-muted">
            Basada en <span className="font-mono">{source.name}</span>. Usa otro
            nombre o idioma distinto al original
            {accounts.length > 1 ? ', o cambia dónde se usará' : ''}.
          </p>
        ) : null}
      </div>
      <TemplateForm
        mode="create"
        initialName={initialName}
        initialLanguage={initialLanguage}
        initialCategory={initialCategory}
        initialBuilder={initialBuilder}
        sourceTemplateId={source?.id}
        sourceName={source?.name}
        accounts={accounts}
        initialAccountId={initialAccount?.id}
        submitLabel={source ? 'Crear nueva versión' : 'Enviar a revisión Meta'}
        onSubmit={async (payload) => {
          const result = await apiClient.post<{ id: number }>('/api/templates', {
            name: payload.name,
            language: payload.language,
            category: payload.category,
            builder: payload.builder,
            source_template_id: payload.source_template_id,
            whatsapp_waba_id: payload.whatsapp_waba_id,
          })
          if (!result.ok) {
            throw new Error(result.error)
          }
          navigate(`/templates/${result.data.id}?flash=created`)
        }}
      />
    </div>
  )
}
