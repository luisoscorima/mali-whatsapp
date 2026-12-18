# CRM API — contrato interno (MALI ONE ↔ WhatsApp)

Contrato HTTP (no es un concepto de UI). Dominios: [CONTACTOS.md](./CONTACTOS.md), [LEADS.md](./LEADS.md), [AREAS.md](./AREAS.md), [CATEGORIAS.md](./CATEGORIAS.md), [LINEAS.md](./LINEAS.md). Índice: [README.md](./README.md).

Fuente de verdad de la **persona** (`people`) y de su **ficha por área** (`contacts`). La captación de Educación es un lead: `contact_origins` más `education_lead_entries`, asociado a la persona y a una categoría (`ca` o `ep`).

MALI ONE es el puesto de trabajo de fichas, leads y líneas. Es dueño del **producto** (membresías, pagos) y del **mailing** (SES). No mantiene una BD paralela de personas ni de leads. El chat sigue en mali-whatsapp.

El contrato canónico de Educación es `area: "educacion"` y `categoria: "ca" | "ep"`. Los alias `educacion_ca` y `educacion_ep` siguen aceptándose y se traducen a esa categoría.

## Autenticación

Header (preferido):

```http
X-Crm-Service-Token: <CRM_SERVICE_TOKEN>
```

Alternativa:

```http
Authorization: Bearer <CRM_SERVICE_TOKEN>
```

Misma clave en:

- WhatsApp: `CRM_SERVICE_TOKEN`
- MALI ONE: `WHATSAPP_CRM_SERVICE_TOKEN`
- Base URL WhatsApp API: `WHATSAPP_CRM_BASE_URL` (ej. `https://whatsapp.mali.pe` o `http://localhost:4000`)

La administración de WABA y líneas (`/api/admin/whatsapp`) usa otro secreto, `WHATSAPP_ADMIN_SERVICE_TOKEN`, en el header `X-Whatsapp-Admin-Service-Token`. No sirve el token de CRM ni la sesión de un asesor. Un master de esta aplicación también puede llamar esos endpoints con su JWT.

## Endpoints

### `POST /api/crm/origins`

Ingestión de **evento de lead** (widget Educación, etc.). Match de persona: **phone → dni → email** (al menos uno). No escribe attrs de origen de campaña.

```json
{
  "area": "educacion",
  "categoria": "ep",
  "channel": "widget",
  "external_id": "educacion-lead-cuid",
  "source_key": "lead-form",
  "source_label": "Conversemos",
  "name": "Ana",
  "last_name": "Pérez",
  "phone": "51999888777",
  "email": "ana@example.com",
  "dni": "12345678",
  "opt_in": true,
  "opt_in_email": true,
  "payload": {
    "curso": "Historia del arte",
    "curso_url": "https://…",
    "fuente": "Web MALI Educación",
    "programa": "extensionprofesional"
  }
}
```

La persona se resuelve en todo el sistema: identidad de WhatsApp, teléfono, DNI, correo. Si ya existe, el lead se le asocia y se abre o reutiliza la ficha de Educación. Si no existe, se crean la persona y la ficha. Un conflicto de identidad no crea otra persona: queda en `person_identity_reviews`.

`categoria` (o el alias `educacion_ca` / `educacion_ep`, o `programa`) fija la categoría del intento. Los atributos del cuerpo siguen siendo de área. Los de la categoría van en `atributos_categoria`.

Respuesta: `{ contact_id, origin_id, created }`. `contact_id` es la ficha del área.

Leads: [LEADS.md](./LEADS.md).

### `POST /api/crm/sync`

Upsert de contacto desde producto (`PamRegistration`).

```json
{
  "area": "pam",
  "name": "Ana",
  "last_name": "Pérez",
  "phone": "51999888777",
  "email": "ana@example.com",
  "dni": "12345678",
  "opt_in": true,
  "opt_in_email": true,
  "external_id": "clx...",
  "attributes": {
    "plan": "amigo",
    "frecuencia": "yearly",
    "mp_status": "approved",
    "expiry": "2027-07-21",
    "payment_id": "clx..."
  },
  "segment_slugs": ["amigo"]
}
```

- Teléfono: E.164 **sin** `+`.
- Match de persona global: identidad de WhatsApp, teléfono, DNI, correo. La ficha es una por persona y área canónica.
- Columnas nativas de la persona: `name`, `last_name`, `email`, `dni` (opcional).
- `attributes`: datos del área (`contact_attributes` sin categoría), incluido `mali_one_id` si hay `external_id`.
- `atributos_categoria`: datos de la categoría. Hace falta `categoria` o `programa`.
- `segment_slugs`: asigna segmentos de la ficha (p. ej. plan PAM → `amigo`, `circulo`, `comunidad`).

### `POST /api/crm/send-template`

Envía plantilla WhatsApp **APPROVED** (p. ej. bienvenida PAM desde MALI ONE).

```json
{
  "area": "pam",
  "phone": "51999888777",
  "template_name": "bienvenida_pam",
  "idempotency_key": "clx...",
  "body_params": ["Ana", "Amigo"],
  "header_media_url": "https://…/logo.png"
}
```

- Idempotente por `idempotency_key` (attr `pam_wa_template_sent` en contacto).
- Requiere contacto existente con ese teléfono en el área.
- Bienvenida PAM: `body_params` = `[Nombre, Plan]` (= contacto.name + attr CRM `plan`).
- `header_media_url` solo si la plantilla tiene cabecera IMAGE/VIDEO/DOCUMENT.
- Si Meta falla, la respuesta 400 incluye el mensaje de error de Graph (también en `campaign_logs.response`).

### `PATCH /api/crm/contacts/:id?area=pam`

Edición parcial de persona + attrs + `segment_slugs` (bidireccional desde MALI ONE).

### `GET /api/crm/contacts`

Listado CRM (contactos activos del área). Incluye `dni`, `email`, `segment_slugs`, `attributes`, `phone` (nullable), `whatsapp_user_id` (BSUID) y `wa_username` (alias visible si WhatsApp lo proporcionó). `q` busca también BSUID y `@username`.

Query: `area`, `q`, `segment`, `has_email`, `opt_in_email`, `attr_key`, `attr_value`, `page`, `limit`.

### `GET /api/crm/education/contacts`

Listado unificado para CRM Educación en MALI ONE. `area=all` (por defecto) consulta **`educacion`**. Los alias `educacion_ca` / `educacion_ep` se aceptan como filtro de **categoría**, no como segunda tabla de fichas. Admite `q`, `segment`, `has_email`, `opt_in_email`, `attr_key`, `attr_value`, `page` y `limit` (máximo 2000).

Respuesta: `{ ok: true, data: { area, items, total, page, limit, pages } }`. Cada item tiene `contact_id`, `person_id`, **`area`**, `categorias`, nombre, `phone` nullable, `whatsapp_user_id`, `wa_username`, email, DNI, consentimientos, `segment_slugs`, `attributes` (del área), `atributos_categoria`, fechas, `assigned_user_id`, `assigned_user_label`, `lead_status_id` y `lead_status_label`. El estado vigente de una categoría es el de su ciclo. En Educación **no** se usa `contacts.lead_status_id` (espejo legado anulado). La columna **Número** de MALI ONE representa `area`, no el teléfono del contacto; la columna **Usuario WhatsApp** muestra el alias y BSUID sin fingir un teléfono. Cada edición usa `contact_id` y `area`. Los datos de persona y segmentos se editan vía `PATCH /api/crm/contacts/:id?area=…`; asesor y estado del ciclo de la categoría vía el endpoint de gestión de Educación.

### `GET /api/crm/education/leads`

Entradas de captación en **`educacion`** (categoría vía `program_key` / filtro de alias), una fila por `education_lead_entries.id`. Cada entrada puede apuntar a un origen y a un ciclo; los regresos orgánicos tras 60 días generan entrada nueva. `area=all` por defecto; admite alias ca/ep como categoría, más `channel`, `q`, `view`, `unassigned`, `page` y `limit` (máximo 200). `view=recent` (por defecto) = últimos 60 días; otras vistas son subconjuntos; `view=all` abre historial. `unassigned=true` es filtro adicional.

Respuesta: `{ ok: true, data: { items, counts, total, page, limit, pages } }`. Cada entrada incluye clasificación (`new`, `duplicate`, `conflict` o `dismissed`), regla de asignación (`new_number`, `same_advisor`, `reassignable` o `conflict`), `phone` nullable, `whatsapp_user_id`, `wa_username`, snapshot del asesor/estado/último contacto previos, asesor y estado del ciclo actual, `is_current_cycle`, contacto, fuente y fechas. Los ciclos históricos son de solo lectura. `counts` incluye `recent`, `new_number`, `duplicate`, `reassignable`, `conflict`, `in_progress`, `unassigned` y `eligible` (solo números sin historial, sin asesor y con ciclo actual).

Para `organic_wa`, el webhook registra una captación solo si la ficha canónica (`educacion`) no tiene otro origen comercial (por `contact_id`, teléfono o BSUID). El identificador `conversation:{id}` evita duplicados y `first_seen_at` toma la fecha del primer mensaje entrante. Detalle de canales, Hub Meta y “Solo contacto” vs chat: [LEADS.md](./LEADS.md).

La ventana de **60 días exactos** compara cada nueva entrada con la última interacción entrante/captación previa del contacto en Educación; un mensaje saliente no amplía la ventana. Sin historial: número nuevo, elegible para reparto automático. Hasta 60 días: mismo asesor/ciclo, salvo conflicto. Más de 60 días: abre ciclo nuevo con el **asesor anterior conservado y pendiente de confirmación o cambio directo**; el estado del lead se reinicia. Nunca se borra una asignación existente como paso intermedio. `convertido`/`venta_exitosa`, o `no_interesado` dentro de 60 días, son las reglas iniciales de conflicto. El estado y la calificación de ciclos anteriores permanecen en el historial.

### `GET /api/crm/education/cycles`

Listado operativo de oportunidades para MALI ONE, con una fila por `education_lead_cycles.id`. Admite `area`, `channel`, `q`, `view`, `page` y `limit` (máximo 200). Las vistas son `open` (por defecto), `closed`, `review` y `unassigned`; `review` contiene ciclos abiertos cuyo asesor retenido requiere confirmación. Los conflictos de reingreso sin decisión siguen siendo entradas y se consultan con `GET /api/crm/education/leads?view=conflict`.

Respuesta: `{ ok: true, data: { items, counts, total, page, limit, pages } }`. `counts` devuelve `open`, `closed`, `review` y `unassigned` bajo los mismos filtros de área, canal y búsqueda. Cada ciclo incluye contacto, asesor, estado, fechas, origen/canal de la captación más reciente, regla de asignación, curso o interés extraído del payload y conversación activa si existe.

### `GET /api/crm/education/sla`

KPI de primera respuesta para la vitrina MALI ONE. Query: `area` (`all` / `educacion` / `educacion_ca` / `educacion_ep`), `from`, `to` (YMD Lima; default 15 días). Devuelve promedio de minutos hábiles, `%` ≤ 10 min, conteos y filas por asesor.

### Gestión de leads Educación

- `GET /api/crm/education/users`: usuarios de todas las áreas con rol, categorías y líneas de Educación. `editable` = pertenece a Educación y no es Master.
- `PATCH /api/crm/education/users/:id`: `{ role_slug?, team?: "ca"|"ep", actor_email }`. El actor debe ser coordinador o Master, y no puede cambiarse a sí mismo. `team` cambia CA por EP y conserva general y zonas.
- `GET /api/crm/education/management-catalogs`: usuarios habilitados por área y estados activos por área.
- `PATCH /api/crm/education/contacts/:id/management?area=educacion[_ca|_ep]`: `{ assigned_user_id?: number, lead_status_id?: number|null, lead_id?: number, actor_email?: string }`. Actualiza el ciclo indicado (o el actual si no se envía `lead_id`) y refleja la asignación en el chat, si existe. Enviar el mismo `assigned_user_id` confirma el asesor retenido tras un reingreso; otro ID lo reasigna directamente. `assigned_user_id: null` se rechaza.
- **RQ0017 — candado a venta exitosa:** si el nuevo estado es `venta_exitosa` o `convertido`, la ficha debe tener nombre y apellido usables, DNI, email, teléfono o identidad WhatsApp, y categoría (program_id del ciclo o área CA/EP). Si falta algo → `400` con cuerpo `{ code: "missing_fields", message, missing_fields: ["dni"|"email"|"nombre"|"apellido"|"telefono"|"categoria", ...] }`. El ciclo **no** cambia de estado. Completar la ficha (`PATCH` contacto) y reintentar.
- **Cierre del ciclo (Option A):** marcar `venta_exitosa` / `convertido` **no** setea `closed_at`. El ciclo cierra cuando associate devuelve `closesCycle` (positivo o Autorizada), con `POST /api/leads/attention/close-without-payment`, o al pasar a `perdido` / `no_interesado` / `vencido`. Ver [PAYMENT-LOOKUP-WA.md](./PAYMENT-LOOKUP-WA.md).
- **RQ0015 — alta manual:** `POST /api/crm/education/leads/manual` con `{ source_key: "manual_call"|"manual_historical"|"manual_organic", categoria: "ca"|"ep", name, last_name?, phone?, email?, dni?, curso?, actor_email? }` (al menos un identificador). Persistencia: canal `other` + `source_key`. Si ya hay ficha Educación por teléfono/DNI/email → `409` `{ code: "already_exists", contact_id, cycle_id, assigned_user_label, lead_status_label, ... }` sin crear otro lead. Éxito: `{ contact_id, origin_id, cycle_id, created: true }`. El inbox de WhatsApp no crea leads.
- `POST /api/crm/education/distribute`: `{ area: "all"|..., channel?, q?, actor_email? }`. Reparte **solo números sin historial previo** con ciclo actual sin asesor ni conflicto entre usuarios provisionados de rol `asesor_comercial` habilitados en cada área, según carga reciente de ciclos abiertos. Los regresos tras 60 días se asignan manualmente. Es idempotente respecto a ciclos ya asignados y devuelve total y distribución por área.
- `PATCH /api/crm/education/entries/:id/review?area=...`: `{ action: "open_new"|"keep_existing"|"dismiss", actor_email? }`. Resuelve manualmente un conflicto.

La migración `20260924100000_education_lead_cycles` crea ciclos y entradas, y recupera orígenes más regresos orgánicos históricos separados por más de 60 días. Los ciclos antiguos sin snapshot de estado/asesor conservan esos campos vacíos; el ciclo más reciente hereda los valores actuales del contacto y chat. Se aplica al desplegar, no desde la pantalla.

### `GET /api/crm/audience`

Audiencia email (opt-in) para mailing SES.

### `GET /api/crm/attribute-definitions?area=pam`

Catálogo (activo e inactivo) para columnas dinámicas en CRM PAM.

### `POST /api/crm/attribute-definitions`

Crear definición (`scope: area|segment`, `slug`, `label`, `field_type`, `options` si es `select`, …).

### `PATCH /api/crm/attribute-definitions/:id?area=pam`

Actualizar label / tipo / options / active.

## Ownership (PAM)

| Capa | Sistema |
|------|---------|
| CRM / contactos | WhatsApp |
| Producto (membresías, MP, históricos) | MALI ONE |
| Vitrina widget | MALI ONE (público; no es CRM) |
| Mailing SES + boletines | MALI ONE |
| Campañas / inbox WhatsApp | WhatsApp |

Sync: **ONE → WhatsApp** en alta/cambio de `PamRegistration` y al vincular históricos. Edición de persona/attrs también desde ONE vía `PATCH`.
