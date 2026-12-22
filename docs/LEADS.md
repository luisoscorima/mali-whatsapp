# Leads

Fuente de verdad de captación, ownership y operación de leads multicanal (Educación). Reemplaza el Sheet BBDD 2026 EP (“Filtrador de Leads”) sin crear un segundo CRM de prospectos.

Relacionado: [CRM-API.md](./CRM-API.md) (contrato HTTP), [AREAS.md](./AREAS.md) · [CATEGORIAS.md](./CATEGORIAS.md) · [LINEAS.md](./LINEAS.md) · [CONTACTOS.md](./CONTACTOS.md), [META-WABA.md](./META-WABA.md) (setup Lead Ads).

Histórico: [LEADS-CHANGELOG.md](./LEADS-CHANGELOG.md). Si chocan, **manda este**.

---

## Quién guarda qué

### Destino de producto (acordado)

| Pieza | Dueño destino | Notas |
|-------|---------------|--------|
| Mensajería, inbox, plantillas, campañas WA | **mali-whatsapp** | Superficie diaria del asesor; **no puede caerse** en el camino crítico |
| Personas comerciales, oportunidades, reglas 60 días | **MALI ONE** (tras cutover) | Hoy el motor sigue en WA (transición) |
| Venta, aplicación de cobro, postventa | **MALI ONE** | Treasury = operaciones crudas; Caja aplica |
| Lookup código de transacción (UX asesor) | API ONE; proxy WA `GET/POST /api/leads/payments/*` | El asesor no entra a `/treasury`. Detalle: [PAYMENT-LOOKUP-WA.md](./PAYMENT-LOOKUP-WA.md) |

**Destino UX:** el asesor vive en mali-whatsapp (etapa, ficha, chat, asociar código). CRM Educación = jefes / Caja / ops.

**Transición UX:** el asesor puede usar CRM Educación **solo** para (1) alta de lead no captado y (2) asociar código de pago. Etapa y ficha siguen **solo en WA**.

### Hoy (transición)

| Pieza | Dónde | Rol |
|-------|--------|-----|
| **Motor comercial (hoy)** | mali-whatsapp | Persona, orígenes, ciclos, ownership, estados, SLA |
| **Vitrina / jefes** | MALI ONE (CRM Educación) | Listar, asignar, revisar, reportar vía CRM API. Sin BD paralela de leads |
| **Captura web** | MALI ONE | Widget → `EducacionLead` (buffer) → sync `channel=widget` a WA |
| **Chat / campañas WA** | mali-whatsapp | Casa del asesor; cambios aditivos y reversibles |

WhatsApp **reemplaza el Excel**. En transición el motor comercial sigue en WA; el destino es ONE como CRM sin tumbar la mensajería.

**Regla dura:** un solo escritor por dato. Asesor comercial ≠ responsable del chat.

### Qué hacía el Sheet (referencia)

Menú Apps Script sobre hojas `Subir leads` → `Condensado` → hojas por asesora:

1. **Verificar números** — busca teléfono en bases; la regla vigente usa 60 días exactos desde la última interacción válida.
2. **Copiar al Condensado** — staging → BD operativa.
3. **Distribuir a asesores** — copia a hoja de asesora + email.
4. **Alertas** — leads con asesor y estado vacío +N días.
5. **Reportes** — semanal / mensual / anual / por fechas, **agrupados por fuente**, email a jefes.
6. **Historial** de distribuciones.

---

## Modelo

Alineado con [AREAS.md](./AREAS.md) / [CATEGORIAS.md](./CATEGORIAS.md) / [LINEAS.md](./LINEAS.md):

| Pieza | Qué es |
|-------|--------|
| **Área** | Tenant canónico: solo `educacion` para identidad y captación nuevas |
| **Categoría** | **General** (`program_id` nulo), **CA** o **EP** (`business_programs`). No es un área |
| **Línea** | Número WA; varias por categoría; la conversación es por línea |
| **Persona** (`people`) | Identidad perenne, una sola en el sistema |
| **Ficha** (`contacts`) | Una ficha activa por persona en `educacion` |
| **Origen** (`contact_origins`) | Evento de captación (canal + categoría). Contador del Hub |
| **Entrada** (`education_lead_entries`) | Intento gestionable, ventana 60 días, hacia una categoría |
| **Ciclo** (`education_lead_cycles`) | Atención de una categoría: asesor, **estado** y **calificación**. Estado y score **no** viven en `contacts` (una ficha, varios ciclos) |

**Objetivo duro:** no hay fichas ni captación en `educacion_ca` / `educacion_ep` como área. Solo **`educacion`** + categoría (`program_id` / `program_key` ca|ep|general). Los aliases en API se traducen a categoría; la lectura DB es solo `educacion`.

**Fuente de verdad operativa (Educación):**
| Dato | Dónde |
|------|--------|
| Identidad / ficha | `contacts` (+ `people`) |
| Estado del lead | `education_lead_cycles.lead_status_id` |
| Calificación | `education_lead_cycles.lead_score` |
| Asesor del lead | `education_lead_cycles.assigned_user_id` (el chat puede reflejarlo) |
| `contacts.lead_status_*` / `contacts.lead_score` | Legado; en Educación no se usan |

| Producto Meta / TikTok | Qué es |
|------------------------|--------|
| **Instant Form** | Llenó un formulario Lead Ads (FB/IG o TikTok) |
| **CTWA** | Escribió por WhatsApp desde un anuncio (`referral`) |
| `meta_leadgen_*` / `meta_ctwa_*` / `tiktok_*` | Detalle por canal |
| `meta_lead_form_routes` / `tiktok_lead_form_routes` | `form_id` → área canónica + `program_key`; `area_locked` bloquea el resync |

La persona es única. CTWA e Instant Form no son dos CRMs: son orígenes de la misma persona si la identidad coincide. Pueden repetirse los intentos. La persona, no.

### Identidad

Match global, en este orden: identidad de WhatsApp (BSUID) → teléfono → DNI → email. Si hay una persona, el lead se asocia a su ficha de Educación. Si no hay, se crean la persona y la ficha. Si las claves chocan, el intento queda en `person_identity_reviews`. Hace falta al menos uno de teléfono, DNI, email o identidad de WhatsApp.

Si el contacto ya existe, se conservan los datos y se rellenan huecos. Instant Form de Meta y TikTok son la excepción: reemplazan el nombre (y el apellido si el form lo trae) para no dejar el alias de WhatsApp de un CTWA previo.

En WhatsApp el nombre es el perfil (`wa_profile_name`). Vacío si no hay, para que Chats use perfil o teléfono. El placeholder `Lead` se reemplaza.

### Canales (`contact_origins.channel`)

`meta_lead_form` · `meta_ctwa` · `widget` · `web_button` · `mali_one_link` · `tiktok` · `organic_wa` · `import` · `other`

`import` = históricos del Sheet / carga masiva. `other` = respaldo y **alta manual ONE** (`source_key`: `manual_call` | `manual_historical` | `manual_organic` vía `POST /api/crm/education/leads/manual`). El canal `manual` ya no se acepta en altas nuevas. El asesor **no** crea leads en el inbox; solo edita contactos y opera el ciclo.

**RQ0015:** si el alta manual coincide por teléfono/DNI/email con una ficha Educación → `409 already_exists` (no segunda persona).

**RQ0017:** `PATCH .../status` (inbox) y `.../management` a `venta_exitosa` / `convertido` exigen ficha mínima (nombre y apellido usables, DNI, email, teléfono/WA, categoría). Si falta algo → `400 missing_fields` y el estado no cambia; la UI abre la ficha para completar y reintenta al guardar.

### Cierre del ciclo (Educación) — Option A

`venta_exitosa` / `convertido` son terminales **comerciales** (`is_terminal` en catálogo) pero **no** ponen `closed_at` al marcarse. El ciclo sigue abierto hasta:

1. **Pago asociado que cierra** (Treasury positivo o **Autorizada** → `close_reason: paid`; Autorizada además deja obs en caja), o
2. **Cerrar sin pago** (`POST /api/leads/attention/close-without-payment`, motivos `credito` \| `fuera_treasury` \| `otro` → `close_reason: sold`), o
3. **Pérdida** (`perdido` / `no_interesado` / `vencido` → cierran al cambiar estado).

Cobros **Por pagar / pending** se asocian con observación **sin** cerrar; **Autorizada** asocia, cierra y deja obs; negativos no se asocian. Detalle: [PAYMENT-LOOKUP-WA.md](./PAYMENT-LOOKUP-WA.md).

El indicador visual de vínculo pago↔ciclo (`payment_link`) vive en ONE (`EducacionSale`) y se muestra en Oportunidades, Treasury y el header/ficha del inbox.

---

## Cómo leer el Hub (`/leads`)

Las cards cuentan **eventos de origen**, no personas únicas.

| Card | Canales BD | Qué agrupa |
|------|------------|------------|
| **Meta** | `meta_lead_form` + `meta_ctwa` | Todo FB/IG Ads (form + click-to-WA) |
| **Widget web** | `widget` | Formularios MALI ONE |
| **Botones web** | `web_button` | `wa.me` / WordPress (no widget) |
| **Links / QR** | `mali_one_link` | WA prellenado del catálogo MALI ONE |
| **TikTok** | `tiktok` | Instant Forms TikTok Ads |
| **WhatsApp orgánico** | `organic_wa` | Chat sin otra atribución comercial en la ficha |

Filtro `?channel=meta` = Instant Forms + CTWA. En cada fila, la columna Canal sigue diciendo Instant Forms o Click-to-WhatsApp.

Rutas operativas (no son cards separadas): `/leads/meta-forms`, `/leads/meta-ctwa`, `/leads/tiktok-forms`.

### Canal vs “Solo contacto” / con chat

Son dos ejes distintos:

1. **Canal** = cómo se captó el lead (form, CTWA, widget, …).
2. **`came_with_inbound`** (etiqueta “Solo contacto” en Chat) = si **ella abrió la conversación** en esa captación.

| Situación | Canal | Chat |
|-----------|-------|------|
| Llenó Instant Form y no escribió | Instant Forms | Solo contacto |
| Llenó Instant Form y **ella** abrió WA después | Instant Forms | Con chat (sigue siendo Instant Forms, **no** pasa a CTWA) |
| Respondió a una campaña outbound nuestra | Instant Forms (si el origen es el form) | Sigue Solo contacto |
| Entró desde anuncio Click-to-WhatsApp | Click-to-WhatsApp | Con chat (siempre) |
| Widget: solo datos / ella abre WA | Widget | Solo contacto / con chat (misma regla: ella inicia el hilo) |
| TikTok form ± ella escribe | TikTok | Igual que Instant Form Meta |

**Regla:** responder a una campaña **no** convierte un form en “contacto + chat”. Tiene que haber un hilo cuyo **primer mensaje sea inbound** en o después de la captura del origen (holgura ~5 min). Código: `api/src/leads/lead-origin.util.ts`.

### Meta: Instant Forms vs CTWA

En el Hub = **una card Meta**. En BD = dos canales de ingesta.

| | Instant Forms | CTWA |
|--|---------------|------|
| Acción | Llena form FB/IG | Abre WA y escribe desde el anuncio |
| Ingestión | Webhook Page `leadgen` + Graph | Webhook WA `referral` |
| Canal | `meta_lead_form` | `meta_ctwa` |
| Habitual en Chat | Solo contacto | Contacto + conversación |
| Categoría | `form_id` → route (`program_key`) | Línea (`program_id`: General / CA / EP) |
| Área de ficha | `educacion` | `educacion` |

Un Instant Form **no se convierte** en CTWA si después hay chat: el canal marca la captación; la etiqueta de chat marca si ella inició el hilo.

La Página Facebook **MALI Educación** (`1684299678482303`) cubre General, CA y EP: el Page ID no separa categorías.

---

## Flujo de captación

Solo entra a este CRM el área canónica **`educacion`**. Un origen de otra área (widget sin área → `ti`) queda en contactos/orígenes: sin clasificación aquí.

```text
Conector o inbound de WhatsApp
        ↓
Área canónica educacion + categoría (línea o form)
        ↓
Contacto (crear o enlazar) + contact_origins
        ↓
education_lead_entries (+ ciclo si corresponde)
        ↓
link-cycle a ONE (si hay oportunidad abierta; si falla, el chat sigue)
        ↓
CRM Educación en MALI ONE
```

La clasificación de 60 días ocurre al crear la entrada.

### Orígenes

| Canal | Cuándo se registra | Área / categoría |
|-------|--------------------|------------------|
| `meta_lead_form` | Webhook Lead Ads o backfill | Ficha `educacion`. Categoría por nombre del form → `program_key` (CA / EP / General). Override `area_locked` |
| `tiktok` | Webhook o backfill Instant Form | Igual que Meta Instant Form |
| `meta_ctwa` | Inbound WA con `referral` | Ficha `educacion`. Categoría por línea |
| `widget` | `POST /crm/origins` (MALI ONE ya no copia su ficha web desde el 15/12) | Body → `educacion` si es Educación; si no viene área → `ti` |
| `web_button` | Primer inbound: `ref:web_*` o prefijo «Hola MALI Educación! Vengo desde la web» | Ficha `educacion`; categoría por línea |
| `mali_one_link` | Primer mensaje sin CTWA ni web_button que matchea catálogo. En Educación ya no se atribuye aquí: llega como `organic_wa` y lo reconoce MALI ONE (desde el 15/12) | Ficha `educacion`; categoría por línea |
| `organic_wa` | Inbound solo si la ficha/conversación **no** tienen otro origen comercial | Ficha `educacion`; categoría por línea |
| `import` / `other` | `POST /crm/origins` | La del body |

El widget persiste en `EducacionLead` (reintento) y sincroniza origen `widget`, sin atributos `source` / `fuente` / `curso` en esa sync. PAM sigue con atributos de pago.

### Botones web (WordPress / wa.me)

Distinto del **widget** y de CTWA Ads. Meta no manda `referral`; la señal va en el texto del primer mensaje:

1. **Fuerte:** `ref:web` / `ref:web_ca` / `ref:web_ep` / … en el prefill del botón.
2. **Puente:** cuerpo con ancla `¡Hola MALI Educación! Vengo desde la web` (copy histórico del sitio).

Orden de atribución inbound: CTWA → **web_button** → mali_one_link → orgánico.

Al alta (`upsertOrigin` con `conversation_id`), `program_id` se toma de la **línea WA** si no viene `program_slug`. Así `recordOrigin` y el `recordInbound` del mismo mensaje operan la misma categoría (no General + CA).

Backfill canal: `POST /api/leads/web-buttons/backfill` (dry-run) / `?apply=1`, o  
`node api/scripts/leads-backfill-web-buttons.cjs` / `--apply`.

Backfill dobles (General huérfano + CA/EP del mismo origen):  
`POST /api/leads/cycles/backfill-duplicate-general` (dry-run) / `?apply=1`, o  
`node api/scripts/leads-backfill-duplicate-general.cjs` / `--apply`.  
Cierra el General (`close_reason=superseded_by_category`) y rellena `origin.program_id` si faltaba. No toca pares CA+EP legítimos.

### Links y QR de MALI ONE

`mali_one_link` se atribuye al **enviar** el WA prellenado, no al clic del acortador. Cuerpo con `ref:{slug}` al inicio (`ref:{slug} · mensaje`); históricos pueden traerlo al final. Sin `ref:`, texto normalizado (≥12 caracteres) vs catálogo. Varios links con el mismo texto → el más exacto + marca ambiguo. Con `referral` de anuncio no se evalúa como link. Los `ref:web_*` van a **web_button**, no aquí.

Backfill: `POST /api/leads/mali-one-links/backfill` (dry-run); `?apply=1` reclasifica orgánicos coincidentes sin abrir ciclo.

### Orgánico y la sesión de 24 horas

Si la ficha canónica ya tiene Instant Form, CTWA, widget, botón web, TikTok o link (por `contact_id`, teléfono o BSUID en `educacion`):

- **no** se crea `organic_wa`;
- si esa atribución es de las últimas 24 h, la entrada CRM lleva ese canal;
- si es más vieja, la entrada puede ir como `organic_wa` **sin** nueva fila de origen.

Limpieza de orgánicos falsos históricos (form/TikTok previo + orgánico espurio):  
`node api/scripts/leads-cleanup-false-organic.cjs` (dry-run) / `--apply`.

Misma conversación o entrada del mismo contacto en 24 h: no otra entrada; solo `last_interaction_at` (salvo conflicto). Un saliente no amplía la ventana de 60 días.

### Prospectia (solo en MALI ONE)

Prospectia (Chatwoot) vive en ONE: ingesta, check e import. WA no llama a Prospectia ni escribe orígenes `prospectia`.

Tras `recordEntry`, `MaliOneOpportunityLinkService` intenta `POST .../internal/opportunities/link-cycle` si el teléfono/email ya tiene oportunidad ONE abierta; si ONE cae, el chat sigue. Columnas `prospectia_*` en entradas WA quedan sin uso (sin migración de drop).

### Clasificación

Cada entrada se compara con el ciclo previo del contacto en esa categoría/contexto:

| Situación | Clasificación | Asesor |
|-----------|---------------|--------|
| Sin historial | `new` / `new_number` | Sin asesor. ONE resuelve continuidad y reparto |
| ≤60 días (ciclo abierto, incl. venta sin pago aún) | `duplicate` / `same_advisor` | Mismo ciclo; actualiza interacción |
| >60 días | `new` / `reassignable` | Ciclo nuevo sin asesor (lo pone MALI ONE: el anterior habilitado de la persona en el mismo programa o el reparto); `requires_review` |
| Ciclo **cerrado** (`closed_at`) o pérdida (`perdido` / `no_interesado` / `vencido`) | `new` / `reassignable` | Reabre oportunidad (captación comercial explícita) |
| `no_interesado` legacy sin `closed_at` y ≤60 días | trata como cerrado comercial | Igual |

Nota: `venta_exitosa` **sin** `closed_at` no cuenta como ciclo cerrado (Option A: espera pago).

Revisión: `PATCH .../entries/:id/review` (`open_new` / `keep_existing` / `dismiss`). Gestión: `PATCH .../contacts/:id/management` (rechaza cambios de `assigned_user_id`).

MALI ONE decide el titular por persona y programa. Un cambio de CA conserva EP, incluso para un asesor con ambos accesos.
El ciclo nuevo nace sin titular y limpia la asignación anterior de sus chats. Solo el endpoint de sincronización
`PATCH /api/crm/education/cycles/:id/assignee` acepta la decisión de ONE (opcional `review_version` de
`POST /api/crm/education/cycles/owner-review`). Exige que el asesor pueda abrir la línea del último chat del ciclo (o, sin
chat, la categoría); acepta las líneas del equipo que dejó y a quien tiene la línea incluida a mano. Refleja el titular en todas
las líneas del mismo programa. Un correo nulo explícito libera la asignación. Leer, responder y cubrir no transfieren el ciclo.
Un chat libre que se enlaza a un lead con titular queda a su nombre. Si el ciclo ya está cerrado aquí y la persona no tiene otro
abierto del programa, ese endpoint pasa el último chat al asesor que atiende la línea (responde `ciclo_cerrado`).
Cuando ONE deduce la línea por el curso, `PATCH /api/crm/education/cycles/:id/program` completa un ciclo abierto sin programa y sin chat
(con chat, el programa lo define la línea).

---

## SLA de primera respuesta

Meta configurable (default **10 minutos hábiles**) desde `education_lead_cycles.started_at` hasta `first_human_reply_at` (primer outbound humano).

Horario hábil configurable (default America/Lima: L–V 08:30–20:00, sáb 08:30–18:00, dom 09:00–18:00). Fuera de franja el reloj no avanza. UI: **Ajustes → SLA primera respuesta** (`/settings/sla`); API `GET/PATCH /api/settings/education-sla` y `POST .../reset-alerts` (master: reinicia desde ahora y purga alertas históricas `sla_first_reply` + `new_lead`). Persistido en `app_settings` (`educacion` / `education_sla`), con `alerts_since` para no alertar el backlog SLA.

- **Cumple** si la 1.ª respuesta humana llega en **≤ meta** min hábiles.
- **Alerta** (`sla_first_reply`) solo si el ciclo empezó **≥ alerts_since** y ya pasaron **> meta** min hábiles sin respuesta (el job no cuenta ciclos que aún están dentro del margen, p. ej. overnight).
- UI: campanita del inbox = leads (nuevos/SLA), **1 aviso por ciclo abierto** (no se deduplica por contacto: CA y EP legítimos deben verse). Chats sin leer van en el rail / filtro. Toast de leads off por defecto (toggle Avisos). `GET /api/leads/alerts`.
- Métricas: vitrina en **MALI ONE → CRM Educación → Oportunidades** (`GET /api/crm/education/sla`); espejo en WhatsApp Reportería solo área Educación (`GET /api/reports/education-sla`).

Código: `api/src/leads/education-lead-sla.util.ts`, `education-sla-config.util.ts`.

## Operación

### Hub

- `/leads` — cards (Meta unificada) + listado (`curso`, fuente, programa, chat, fechas).
- `/leads/meta-forms` — rutas, sync Graph, backfill Instant Forms.
- `/leads/meta-ctwa` — anuncios CTWA.
- `/leads/tiktok-forms` — sync/backfill TikTok; listado también en `/leads?channel=tiktok`.
- Ficha de contacto: orígenes y opt-in. La ruta `/anuncios` ya no existe.

### Instant Forms → categoría (General / CA / EP)

`meta_lead_form_routes` / util `lead-form-area.util.ts`. API: `GET/PATCH .../meta-forms/routes`, `POST .../meta-forms/sync-forms`.

| Nombre del form | Categoría |
|-----------------|-----------|
| Empieza con `Cursos de Arte` | CA |
| Contiene `[FORM EP]` / `FORM EP` | EP |
| Resto | General |

- Override UI → `area_locked`.
- Seeds: `1678089499945954` → CA; `1577538393930907` → EP.
- **CTWA → categoría:** línea (`whatsapp_lines.program_id`), no form.

No hay `META_PAGE_*_CA` / `_EP`. Separación por `form_id` o por línea, no por otro Page token.

### Dónde poner el Page token

**Administración → Credenciales Meta** (`/admin/meta`): un Page ID y un Page access token de MALI Educación. El token de WhatsApp y el Phone Number ID son por línea/credencial de línea.

| Qué tienes | Debugger “Tipo” | ¿Lead Ads en Credenciales Meta? | ¿`subscribed_apps`? |
|------------|-----------------|---------------------|---------------------|
| System user | System User | No | No |
| Token MALI Educación | Page | Sí | Sí |

Detalle: [META-WABA.md](./META-WABA.md) § Lead Ads / Instant Forms.

Respaldo opcional:

```env
META_PAGE_ACCESS_TOKEN=...
META_PAGE_ID=1684299678482303
```

Caso de uso app Meta: Lead Ads + WhatsApp. Webhook Page + `leadgen`.

### Backfill Instant Forms Meta

UI → `POST /api/leads/meta-forms/backfill` con el `form_id`. Page access token obligatorio. Crea los leads que faltan y, en los que ya existen y Graph todavía devuelve, completa `payload.meta` y `raw` (campaña, anuncio, conjunto, plataforma) sin abrir otro ingreso. Lo mismo en TikTok: `POST /api/leads/tiktok-forms/backfill`. El webhook sigue omitiendo un id repetido.

En el alta, las respuestas quedan en el payload; si la pregunta nombra curso o programa → `payload.curso`.

### Nombres de anuncios CTWA

`POST /api/meta-ads/sync-names`: Graph batch para filas sin `display_name`. No pisa nombres manuales ni `clid:…`.

### Ads Manager (referencia)

| Cuenta publicitaria | Categoría típica | Forms | WA thank-you |
|---------------------|------------------|-------|--------------|
| MALI - Cursos de arte | CA | `Cursos de Arte - …` | 902043388 |
| MALI - Arte y cultura | EP | `[FORM EP] - …` | 922172157 |

El form crea el lead. Si el anuncio ofrece chatear al final, el mensaje entra por la línea (puede ser CTWA o inbound posterior al form).

### TikTok Instant Forms

- App Marketing API; cuenta leads `TIKTOK_ADVERTISER_ID` (CA y EP juntas).
- Categoría por nombre de form (misma regla que Meta). UI `/leads/tiktok-forms`.
- Webhook `POST/GET {APP_BASE_URL}/webhook/tiktok` → `channel=tiktok`.
- Seeds de forms; forms nuevos por webhook. Env: `TIKTOK_ACCESS_TOKEN`, `TIKTOK_ADVERTISER_ID`, app id/secret.
- Chat: misma marca Solo contacto / con chat que Meta Instant Form (ella inicia el hilo).

---

## Qué falta para apagar el Sheet

El CRM Educación en MALI ONE ya muestra Contactos y Oportunidades. Pagos y Campañas: «Próximamente». El MVP aún no sustituye del todo el flujo diario del Sheet.

| Capacidad | Estado | Notas |
|-----------|--------|--------|
| Ownership del ciclo | Hecho | Un asesor por ciclo |
| Ventana 60 días y clasificación | Hecho | |
| Distribuir números sin historial | Hecho | |
| Reglas extra de conflicto | Pendiente | |
| Alerta sin gestionar (+N días) | Falta | Distinto del SLA 10 min |
| SLA primera respuesta (10 min) | Hecho | Minutos hábiles Lima; alert `sla_first_reply`; reportería |
| Reportes por fuente + email | Falta | SES desde ONE |
| Estados EP del Sheet | Pendiente | Alinear catálogo |
| Curso en listado | Hecho | `payload.curso` |

### Fases

**Fase 1** — casi cerrada: ciclos, 60 días, reparto; faltan estados EP, conflictos extra y reportes.

**Fase 2** — operación completa: alertas, reportes SES, apagar espejo Sheet (`EDUCACION_LEADS_SHEETS_ENABLED=false`).

### Pendiente operativo (Meta y TikTok)

1. Page token tipo Page y lead de prueba.
2. Sync + backfill de forms clave.
3. CTWA: sync de nombres.
4. TikTok: suscripción LEAD, sync, backfill, prueba.

### Qué no hacer

- Recrear en ONE otra BD tipo Condensado.
- Tratar CTWA e Instant Form como CRMs distintos (sí son canales distintos; misma persona).
- Poner la verdad de la asignación solo en conversaciones.
- Usar `educacion_ca` / `educacion_ep` como área de ficha o captación nueva.
- Contar como “con chat” una respuesta a campaña outbound.

---

## Archivos clave

| Área | Path |
|------|------|
| Ingest Instant Forms Meta | `api/src/leads/meta-leadgen.service.ts` |
| Rutas form→categoría | `api/src/leads/lead-form-area.util.ts` |
| Orígenes, orgánico, enrich chat | `api/src/leads/leads.service.ts` |
| Solo contacto vs con chat | `api/src/leads/lead-origin.util.ts` |
| Identidad inbound canónica | `api/src/webhook/webhook.service.ts`, `api/src/meta-settings/meta-settings.store.ts` |
| Botones web | `api/src/leads/web-button-match.util.ts` |
| Links MALI ONE | `api/src/leads/mali-one-link-match.util.ts` |
| Backfill web | `api/scripts/leads-backfill-web-buttons.cjs` |
| CTWA sync nombres | `api/src/meta-ads/meta-ads.service.ts` |
| TikTok ingest | `api/src/leads/tiktok-leadgen.service.ts` |
| Limpieza orgánicos falsos | `api/scripts/leads-cleanup-false-organic.cjs` |
| UI Hub | `web/src/features/leads/LeadsHubPage.tsx` |
| UI forms / TikTok / CTWA | `MetaFormsPage.tsx`, `TikTokFormsPage.tsx`, `web/src/features/meta-ads/*` |
| Etiquetas canal | `web/src/features/leads/originDisplay.ts` |
