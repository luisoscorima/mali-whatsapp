# Leads — changelog

Vigente: [LEADS.md](./LEADS.md).

## 2026-12-31 — Asignar desde el chat a quien ya atendió al cliente (local, sin commit)

- Coordinación puede dar el chat a quien ya atendió a ese cliente, aunque no atienda la línea: MALI ONE lo comprueba y aquí se acepta (`joined`). Abre solo esos chats.
- `conversations.service.ts`. Sin migración. **Publicar después de MALI ONE.**

## 2026-12-30 — «Reportar pago» por partes (local, sin commit)

- El formulario va en cajas con icono: Alumno, Qué compra, Pago, Boleta o factura y Nota para Caja, en el mismo orden que MALI ONE. «¿Qué paga este voucher?» son tarjetas, no una lista desplegable. Mismos datos y validaciones.
- `PaymentSection.tsx` (nuevo), `InboxAssociatePaymentDialog.tsx`, `InboxPurchaseFields.tsx`. Sin API ni migración.

## 2026-12-30 — Alerta de número ya usado: igual para todos los medios y con confirmación (local, sin commit)

- Si un N° de operación ya está en una boleta, sale una alerta con la boleta, el nombre y el importe (el texto lo arma MALI ONE: **publicar después**), y al enviar pide confirmar con «Aceptar» o «Cancelar». No bloquea.
- Antes se saltaba tarjeta, efectivo, beca y planilla, y solo miraba el primer voucher. Ahora mira todos. `InboxAssociatePaymentDialog.tsx`. Sin migración.

## 2026-12-30 — «Reportar pago» pregunta qué paga el voucher (local, sin commit)

- Si el ciclo ya tiene otro pago, el asesor elige: parte de una compra que aún no tiene boleta (se suma a la misma fila de Caja), el saldo de una compra con boleta, o una compra nueva. Antes decía «Reportar otro pago» y MALI ONE lo adivinaba por el curso.
- Un pago de varios alumnos se corrige en MALI ONE: aquí sale el enlace a su ficha.
- `InboxAssociatePaymentDialog.tsx`; `POST payments/associate` acepta `newPurchase` y lo pasa a MALI ONE. Sin migración. **Publicar después de MALI ONE.**

## 2026-12-30 — «Ver períodos anteriores» en «Reportar pago» (local, sin commit)

- MALI ONE entrega también los horarios de SIGE terminados desde el mes anterior, para pagos tardíos y correcciones. Aquí están ocultos hasta pulsar «Ver períodos anteriores» y salen con «(ya terminó)», sin vacantes. Se pueden elegir aunque estén llenos; los vigentes llenos siguen bloqueados.
- Un borrador o una corrección con un horario terminado lo muestra sin pedirlo.
- `InboxPurchaseFields.tsx`. Sin API ni migración. **Publicar antes que MALI ONE:** la versión anterior los mostraría sin ocultar.

## 2026-12-30 — MALI ONE sabe quién ya escribió en un ciclo cerrado (publicado el 30/12)

- `GET /api/crm/education/cycles/:id/history` suma `replies`: correo y última fecha de cada asesor que escribió por las líneas del programa del ciclo, desde 24 horas antes de su inicio. No cuentan el bot ni los masivos.
- Vale también para ciclos ya cerrados aquí: el aviso único del 23/12 solo cubrió los abiertos, y MALI ONE llegó a pasar a otra persona un lead ya contactado.
- `crm.controller.ts`. Sin migración. **Publicar antes que MALI ONE.**

## 2026-12-29 — Datos del contacto editados en MALI ONE y bloqueo de los números del MALI (publicado el 30/12)

- `PATCH /api/crm/education/cycles/:id/contact` acepta `overwrite: true` y `phone`: cada campo que viene reemplaza al de aquí, y vacío lo borra. Sin `overwrite` todo sigue igual.
- `kept` dice qué no cambió: `chat` (el cliente se reconoce por ese número y cambiarlo abriría otro contacto), `otro_contacto` o `linea`. Los valores anteriores quedan en la auditoría `contact.updated_from_one`.
- Crear, editar o importar un contacto con el número de una línea de WhatsApp del MALI da un error (`mali-line.util.ts`), en todas las áreas.
- `management-catalogs` suma `line_phones`. Sin migración. **Publicar antes que MALI ONE.**

## 2026-12-29 — «Iniciar ciclo» avisa a MALI ONE quién ya respondió (publicado el 29/12)

- Si un asesor respondió antes de pulsar «Iniciar ciclo», el lead se repartía a otro: el aviso `wa.message.outbound` solo sale con un ciclo abierto.
- Ahora `startAttention` envía ese aviso con la primera respuesta de las últimas 24 horas, posterior al ciclo anterior y de la misma línea de programa. No cuentan el bot ni los masivos.
- `education-lead-workflow.service.ts`. Prueba en `education-lead-start-attention.spec.ts`. Sin migración. Necesita también la versión del 29/12 de MALI ONE; el orden da igual.

## 2026-12-23 — «Reportar pago» acepta varios vouchers (publicado el 23/12)

- Primero pregunta cuántos alumnos cubre el pago. Uno se reporta aquí; dos o más abren la ficha en MALI ONE. No pregunta al corregir ni al seguir un borrador.
- «Participante» pasa a «Alumno de este pago» y aclara que elegir otro reemplaza al actual, no lo suma.
- «+ Agregar otro voucher»: importe, medio, N° de operación, fecha e imagen de cada uno. Deben sumar lo mismo que el pago. Vuelven al corregir; el borrador los guarda sin la imagen.
- `InboxAssociatePaymentDialog.tsx`, `leads.controller.ts` (`vouchers`), `mali-one-payment.service.ts`; el límite de `payments/associate` pasa de 12 a 25 MB. Sin migración. **Publicar después de MALI ONE:** su versión anterior rechaza el campo.

## 2026-12-23 — MALI ONE sabe quién escribió cada mensaje (publicado el 23/12)

- El aviso `wa.message.outbound` lleva `actorEmail`. Hay uno por ciclo, día y autor (antes, uno por ciclo y día). Con eso ONE deja el lead libre a quien lo contacta primero y no deja que se lo quiten.
- Migración `20261223230000_education_message_author`: cambia `education_cycle_message_touch` y envía una sola vez quién ya escribió en los ciclos abiertos (`wa.contact.history`). **Publicar después de MALI ONE:** su versión anterior descarta ese historial.

## 2026-12-23 — «Reportar pago» pide la fecha del pago (publicado el 23/12)

- El asesor escribe el día que sale en el voucher, junto al N° de operación; no puede ser futuro. Caja ya no lo llena: lo compara. Vuelve al corregir y al recuperar el borrador.
- `InboxAssociatePaymentDialog.tsx`, `leads.controller.ts` (`paidOn`) y `mali-one-payment.service.ts`. **Publicar después de MALI ONE:** su versión anterior rechaza el campo.

## 2026-12-23 — El asesor del lead recibe también el otro chat de su cliente (publicado el 23/12)

- Cuando ONE avisa que es otro chat del mismo cliente (`joined`), se acepta al asesor sin mirar la línea ni el rol (ezurita es supervisora). Sin ese aviso la línea se exige igual. `applyAssigneeFromOne`, `CrmEducationAssigneeDto`; prueba en `education-assignee-from-one.spec.ts`.
- Quién lo abre: ver [CONVERSACIONES-CHANGELOG.md](./CONVERSACIONES-CHANGELOG.md).

## 2026-12-23 — El aviso a MALI ONE lleva el celular del mensaje (publicado el 23/12)

- Si el celular ya es de otro contacto (el cliente escribió a otra línea, con otro BSUID), el contacto nuevo sigue sin teléfono aquí, pero la llegada le avisa el número a ONE, que la une a la ficha del cliente. `education-arrival-event.util.ts`.

## 2026-12-23 — Opciones como botones, sin círculos (local, sin commit)

- Boleta o factura, a nombre de quién, envío de campañas, ámbito de atributos y nodo inicial de flujos se eligen con un botón rectangular con visto (`shared/ui/RadioCard.tsx`). Funciona igual con teclado. Solo visual.

## 2026-12-23 — «Reportar pago»: corregir antes de Caja y ayudas (local, sin commit)

- Un pago que Caja aún no revisa se puede corregir desde el chat: el envío nuevo reemplaza al anterior. Para descartarlo se usa la ficha de MALI ONE.
- Cursos Libres: el inicio se elige por mes y año. Horarios: primero los de la edad del alumno, y se marca el próximo período que no empezó. Cambiar de sede pregunta antes de quitar los cursos. Al corregir, el horario ya reportado vale aunque se haya llenado.
- El botón dice qué falta, un PDF se rechaza al elegirlo, el RUC se valida con su último dígito y los datos del participante sin guardar vuelven si se cierra la ventana.
- `InboxAssociatePaymentDialog.tsx`, `InboxPurchaseFields.tsx` y `payment-checks.ts`. Publicar después de la API de MALI ONE.

## 2026-12-23 — Observación de Caja a la vista (local, sin commit)

- En «Reportar pago», lo que observó Caja sale en un recuadro rojo bajo la lista de observaciones (`InboxAssociatePaymentDialog.tsx`). Solo visual; se publica en cualquier orden.

## 2026-12-23 — Cortes al publicar y correo incompleto (local, sin commit)

- Si el servidor se reinicia, las lecturas se reintentan solas hasta 30 segundos (`fetchRetrying` en `api-client.ts`); lo que guarda no. Una pestaña abierta desde antes de publicar se recarga sola si le faltan archivos (`main.tsx`).
- Al completar los datos del pago, un correo sin su final («ana@gmail») se corrige antes de enviarlo.

## 2026-12-23 — «Retomar» un lead cerrado en ONE (local, sin commit)

- Si la migración cerró el lead por inactividad solo en ONE, la cabecera del chat dice «Cerrado en ONE por inactividad» con el botón «Retomar». Lo usa su asesor o quien gestiona leads; sin asesor, primero se asigna.
- `POST /api/leads/one/cycle/resume` (`waCycleId`): ONE reabre y asigna al asesor del chat; aquí no cambia nada del ciclo. Publicar después de ONE: sin su `can_resume` el botón no aparece. Prueba en `leads-resume-one.spec.ts`.

## 2026-12-23 — Avisos al reportar un pago (local, sin commit)

- Ninguno bloquea; mismas reglas que MALI ONE, copiadas en `web/src/features/conversations/payment-checks.ts`.
- PagoEfectivo pide «Código CIP» (9 dígitos) y Enlace Niubiz «N° de transacción» (15 o 16). Avisa si la operación ya está en una boleta de SIGE y si un curso va en un solo período y también se ofrece en uno posterior.
- La búsqueda en SIGE la hace ONE: `POST /api/leads/payments/options` con `operation`. Publicar después de ONE; con un ONE anterior solo falta ese aviso.

## 2026-12-23 — Meses por programar al reportar el pago (local, sin commit)

- En «Qué compra», con un curso de Cursos de Arte elegido, el asesor puede indicar los meses que el cliente ya paga y aún no tienen curso en SIGE (1 a 11). Viajan a MALI ONE como la línea `meses:<n>` y vuelven al corregir un pago observado. Publicar después de ONE.

## 2026-12-22 — Los chats del lead siguen a su asesor (local, sin commit)

- Al enlazar un chat a un lead con asesor, el chat libre queda a su nombre (no se quita a quien ya lo tenga).
- `PATCH crm/education/cycles/:id/assignee` sobre un ciclo cerrado pasa el último chat al asesor si atiende la línea y la persona no tiene otro ciclo abierto del programa (sigue respondiendo `ciclo_cerrado`). MALI ONE además lo envía al ciclo abierto unido.
- Chats libres anteriores: `api/scripts/education-assign-free-chats.sql` (sin `-v aplicar=1` solo cuenta).

## 2026-12-22 — La línea del curso llega desde MALI ONE (local, sin commit)

- `PATCH crm/education/cycles/:id/program` (`program_slug`: `ca` | `ep`) completa el programa de un ciclo abierto sin programa y sin chat. No mueve un ciclo de CA a EP ni duplica el abierto del programa. Publicar antes que ONE.

## 2026-12-21 — Medio de pago obligatorio al reportar (local, sin commit)

- En «Asociar pago» se oculta «No encuentro la operación en Tesorería» y la búsqueda en Tesorería (`SHOW_TREASURY_SEARCH = false`; la lógica sigue). El asesor elige el medio de pago de la lista, sin preselección, y el botón de enviar queda bloqueado sin medio. MALI ONE también lo exige (`Elige el medio de pago`). Publicar junto con ONE.

## 2026-12-20 — Nacimiento y distrito al reportar el pago (local, sin commit)

- El formulario «Datos para reportar el pago» pide además fecha de nacimiento y distrito (o departamento, fuera de Lima), que MALI ONE ahora exige. `POST leads/payments/complete` recibe `birthDate`, `district` y `department`. Publicar junto con ONE.

## 2026-12-18 — Asesor desde ONE según la línea del chat

- `PATCH crm/education/cycles/:id/assignee` (y «Tomar lead») exige que el asesor pueda abrir la línea del último chat del ciclo, también con `relaxProgramCheck` (motivo `asesor_sin_acceso_a_la_linea`). Acepta las líneas del equipo que dejó (devolver un lead tras una cobertura) y a quien tiene la línea incluida a mano aunque sea coordinador (ezurita en La Molina). Sin chat, revisa la categoría como antes.
- El mismo asesor responde `sin_cambio` antes de revisar permisos.
- `management-catalogs` envía por asesor `lines` (phone_number_id que puede abrir, con las del equipo que dejó; `null` = todas), `included_lines` y `exit_categories`. `queue-snapshot` envía `wa_phone_number_id` del chat del ciclo. Publicar antes que ONE.

## 2026-12-18 — Aviso de ficha repetida al reportar el pago

- «Reportar pago» avisa si el cliente ya tiene otra ficha en MALI ONE con un ciclo abierto del mismo programa, y no deja reportar hasta que coordinación lo resuelva en ONE (Coordinador → Conflictos). Corregir un pago observado por Caja sigue permitido.
- Usa `duplicate_notice` de `payments/options` de ONE. Sin esa versión de ONE el formulario funciona como antes.

## 2026-12-18 — Buscador de captaciones y ciclos

- Busca también por DNI, correo, curso y sede del contacto, con varias palabras en cualquier orden, sin distinguir tildes y con teléfonos escritos con espacios o +51.
- Columna calculada `search_text` en `contacts` y `contact_attributes` (migración `20261218200000_contact_search_text`). La mantiene Postgres; no se escribe. Lo usa el Historial de captaciones de MALI ONE.
- La búsqueda se resuelve una sola vez (`searchIds`) y los conteos usan esos ids: de 400–600 ms a 110–230 ms en local. Con más de 5.000 coincidencias filtra por texto en cada conteo.

## 2026-12-18 — Solo 4 estados a mano

- El selector de estado (chat, ficha del contacto y hoja del contacto) ofrece solo Evaluando, Interesado, Promesa de compra y No interesado, además de «Iniciar ciclo» y «Reportar pago». La etapa actual automática (Por contactar, Contactado…) se ve, pero no se elige.
- Por contactar, Contactado, Sin respuesta e Inactividad las pone MALI ONE; ONE ignora esas etapas si llegan de mali-whatsapp. Publicar junto con MALI ONE.

## 2026-12-18 — Un solo formulario de datos para reportar el pago

- «Datos para reportar el pago» es un único formulario: con un participante que ya existe se prellena con lo que tiene ONE (sin editar) y los campos que faltan quedan vacíos con borde rojo; con «+ Nuevo participante» se muestra vacío y un solo botón lo crea y guarda celular y correo del contacto si faltaban.
- Ya no se lista «Faltan …» ni hay un segundo formulario para crear participante.
- Usa `payment_data.values` del resumen del ciclo de ONE: publicar junto con MALI ONE (sin esa versión el formulario sale sin prellenar, pero funciona).

## 2026-12-18 — «Qué compra» igual que en MALI ONE

- «Reportar pago» muestra el formulario según la línea del ciclo; si el ciclo es general, el asesor la elige.
- Cursos de Arte: sede, períodos (varios), curso y horarios (varios) de la copia de SIGE en MALI ONE. Extensión Profesional: programa, curso, versión (o inicio en Cursos Libres) y modalidad.
- `payments/options` acepta `sede_id` y `payments/associate` acepta `lines`. Necesita la versión de MALI ONE con esos campos: publicar junto con MALI ONE.

## 2026-12-18 — Datos del alumno y del contacto al reportar pago

- «Reportar pago» pide tipo de documento y género del alumno, como MALI ONE. Si el documento ya tiene ficha en ONE, pregunta antes de usarla.
- `PATCH /api/crm/education/cycles/:id/contact`: cuando el cliente es el alumno, ONE actualiza nombre y apellido del contacto; correo y DNI solo si están vacíos (ninguno se copia si ya es de otro contacto). No toca celular, `opt_in` ni `opt_in_email`. El nombre anterior queda en `audit_logs` (`contact.updated_from_one`).
- Publicar junto con MALI ONE.

## 2026-12-18 — El asesor asignado reporta el pago de su ciclo

- «Reportar pago» (estado, imagen del chat y visor), el pago vinculado y el panel de ONE ya no exigen el permiso de leads: basta ser el asesor asignado al ciclo (`education_lead_cycles.assigned_user_id`). Quien gestiona leads sigue pudiendo en cualquier ciclo de su área.
- Rutas: `GET one/cycle`, `GET payments/link`, `POST payments/complete|options|associate` usan `assertCanWorkCycle`. La ficha del chat trae `lead_cycle_assigned_user_id`.

## 2026-12-18 — Línea de WhatsApp en la llegada a ONE

- `education.lead.arrival` trae `wa_phone_number_id`: el id de Meta de la línea por la que escribió el contacto. ONE lo traduce a la sede de interés (cada línea de Norte, Centro y Sur es una sede).

## 2026-12-17 — Comprobante subido al reportar pago

- `POST /api/leads/payments/associate` acepta `proofImage` (base64) cuando el asesor sube la imagen desde «Reportar pago» del estado. Con `proofMessageId` se sigue usando la imagen del chat. ONE valida tipo (jpeg/png/webp) y 8 MB.
- Solo esa ruta admite JSON de hasta 12 MB (`api/src/main.ts`); el resto mantiene el límite por defecto.

## 2026-12-17 — No leídos para ONE más rápido

- `GET /api/crm/education/unread-cycles` parte de los chats no leídos y no de todos los ciclos abiertos: de ~1,2 s a ~10 ms, con el mismo resultado.

## 2026-12-17 — Respuestas de clientes que no llegaban a ONE

- La cola de salida rechazaba los eventos con identificador de mensaje largo (`event_id` de 80 caracteres). Migración `20261217100000_commercial_outbox_event_id_length`: 255.
- El evento lleva la hora real del mensaje.
- `api/scripts/reenviar-respuestas-one-2026-12.sql` reenvía la última respuesta de cada chat desde el 04/12 (ensayo por defecto; `-v aplicar=1` guarda). Sin ejecutar.

## 2026-12-16 — Endpoint ligero de no leídos (Pendientes ONE)

- `GET /api/crm/education/unread-cycles`: solo ciclos abiertos de Educación con `inbox_unread` (enlace activo o conversación del ciclo). Respuesta `{ items: [{ id, contact_id }] }`.
- MALI ONE lo usa en Pendientes en lugar del `queue-snapshot` paginado.

## 2026-12-16 — Cobertura de Educación

- El resumen de ONE distingue al titular del asesor que cubre la ausencia. WA resuelve sus nombres por separado. La reasignación al terminar la cobertura la publica ONE por la cola existente.

## 2026-12-16 — Puente asignación chat → ONE (hasta el corte)

- En Educación se reabre el picker de asesor: coordinador/master ve la lista completa; asesor solo se ve a sí mismo (claim si el ciclo está libre).
- Cada asignación llama a ONE (`POST .../internal/cycles/by-wa/:id/assign`) y proyecta el titular en WA. Sin autoasignar al escribir.
- Elegibilidad relajada en el puente (ONE + proyección WA): no exige grant estricto de programa; basta directorio/correo.
- Bulk en Educación solo coordinador/master.

## 2026-12-16 — Participante y corrección por reporte

- `payments/options` valida el acceso al ciclo y delega en ONE el catálogo, la familia y la selección o creación del alumno.
- `payments/associate` envía el detalle vendido, el reporte que se corrige y, si corresponde, la copia del comprobante. ONE conserva la autoridad comercial.

## 2026-12-16 — Comprobante adjunto al asociar pago (local)

`POST /api/leads/payments/associate` acepta `proofUrl` (URL de la imagen del chat) y la reenvía a MALI ONE para Caja.

## 2026-12-16 — Participante al reportar pago (local)

Si el participante es el contacto, se editan los datos faltantes en el chat. Si es otra persona, no se edita identidad ahí: enlace a Familia en ONE.

## 2026-12-16 — Medios sin Treasury ampliados (local)

Catálogo de 12 medios al reportar pago sin operación en Treasury; el N° de operación es obligatorio en todos.

## 2026-12-15 — Evidencia de titular para la bandeja de ONE (local)

- `POST /api/crm/education/cycles/owner-review` y `education-owner-review.ts`: toma, último envío vinculado y participantes.
- `PATCH .../assignee` acepta `review_version` para no aplicar un titular si la evidencia cambió.

## 2026-12-15 — Pago por participante (local)

ONE indica los datos pendientes del participante y del contacto. El diálogo permite completarlos y volver al pago sin enviarlo automáticamente. Para cambiar de alumno se abre Familia en ONE y luego se usa Actualizar ficha. Un ciclo corresponde a un participante.

## 2026-12-15 — Titular por persona y programa (local)

Se retiran la reserva y el reparto local de Educación. Se valida el programa al recibir al titular de ONE y se actualizan únicamente las líneas correspondientes.

## 2026-12-15 — Solo MALI ONE asigna asesor y reconoce enlaces en Educación

- Los ciclos de Educación nacen sin asesor: `recordEntry` ya no hereda el asesor del ciclo anterior ni el del chat, y «abrir
  nuevo» en `reviewEntry` tampoco. MALI ONE pone el asesor anterior de la persona o lo deja para el reparto, y lo envía de vuelta.
- El webhook ya no reconoce los enlaces de ONE en Educación (`maybeAttributeMaliOneLinkOrigin` sigue para las demás áreas, como
  PAM). MALI ONE los reconoce con el primer mensaje de la llegada.

## 2026-12-15 — Ya no se consulta la autoridad comercial de ONE

- Se retira `logCommercialAuthorityOnce` de `leads/mali-one-channel-event.service.ts`: solo dejaba en el log el valor de
  `internal/commercial-authority`, endpoint que ONE retira (todos los ciclos se gestionan en ONE).

## 2026-12-14 — El chat muestra el ciclo según MALI ONE (fase 5)

- Nueva ruta `GET /api/leads/one/cycle?waCycleId=` (mismos permisos que `payments/link`). Pide a ONE
  `internal/cycles/by-wa/:id` y traduce el correo del asesor y la etapa a los nombres de mali-whatsapp.
- La cabecera del chat de Educación muestra el bloque «En MALI ONE»: etapa, asesor, próxima tarea y el enlace
  «Abrir ficha en ONE». Es de solo lectura; el selector de etapas permitidas sigue igual. Si ONE no responde, el
  bloque no aparece y el chat sigue.
- El bloque ocupa su propia fila en la cabecera (`web/src/styles/inbox.css`, `.inbox-chat-header-context--one`).

## 2026-12-13 — Solo coordinadores asignan chats (fase 5)

- El rol `supervisor` ya no tiene `conversations.assign`; ahora solo lo tienen `coordinador` y `master`. Asignar un chat
  de Educación cambia el asesor del ciclo, y esa decisión queda para coordinación. Los usuarios sin rol siguen con su
  permiso heredado (`can_assign_conversations`).

## 2026-12-13 — El reparto automático de Educación pasa a MALI ONE (fase 5)

- ONE ya no llama a `POST /api/crm/education/distribute`: reparte sus propios ciclos y copia el asesor aquí por
  `PATCH education/cycles/:id/assignee`. El endpoint sigue existiendo hasta retirarlo.
- `GET /api/crm/education/management-catalogs` devuelve por asesor `role`, `programs` (ca, ep…) y `all_programs`
  (membresía de Educación con acceso a todo), la misma regla que `userWorksArea` usa para aceptar el asesor.

## 2026-12-13 — mali-whatsapp ya no vence ciclos de Educación (fase 5)

- Se quitó el job `expire-education-leads` y `expireDueCycles`. Vencía cada ciclo 60 días después de la llegada, en todas
  las categorías y aunque la persona siguiera activa, y empujaba ese cierre a ONE.
- Ahora cierra ONE por inactividad (Extensión profesional 60 días, Cursos de arte y otros 30, contados desde la última
  interacción) y copia el cierre aquí. `inactivity_deadline_at` se sigue guardando, pero ya no cierra nada.

## 2026-12-13 — Reenvío de llegadas históricas a MALI ONE (fase 4)

- `POST /api/crm/education/one-arrivals/backfill?after=&limit=&apply=1` (token de servicio CRM): reenvía las llegadas ya
  registradas por tandas, con el mismo evento `education.lead.arrival`. Sin `apply=1` solo cuenta.
- El evento lleva el estado del ciclo: `wa_last_interaction_at`, `wa_closed_at`, `wa_close_reason`. ONE decide con eso si
  el ciclo histórico entra abierto o cerrado. mali-whatsapp no cambia sus ciclos.
- `meta.leadgen` y `tiktok.leadgen` se omiten cuando la llegada del mismo formulario ya está en la cola.

## 2026-12-12 — Cada llegada se avisa a MALI ONE (fase 3)

- `recordEntry` encola `education.lead.arrival` en `commercial_channel_outbox` por cada llegada, nueva o duplicada.
  Id estable `wa-entry-{area}-{event_key}`: un reintento no duplica en ONE.
- Lleva canal y etiqueta tal cual, contacto, primer mensaje, formulario/anuncio/`utm_campaign`, y etapa y asesor del
  ciclo de mali-whatsapp. Arma el evento `education-arrival-event.util.ts`.
- ONE crea o une el ciclo y su captación. mali-whatsapp sigue asignando y reconociendo enlaces hasta la fase 5.

## 2026-11-18 — Option A: cierre por pago + indicador

- `venta_exitosa` / `convertido` ya no cierran el ciclo al marcarse; cierre con pago positivo (`paid`), “cerrar sin pago” (`sold`) o perdido/no interesado.
- Associate: política Treasury (positivo cierra; **Autorizada** cierra + obs; Por pagar asocia+obs sin cerrar; negativo rechaza). Ver [PAYMENT-LOOKUP-WA.md](./PAYMENT-LOOKUP-WA.md).
- Identificador `payment_link` (ONE `EducacionSale`) en Oportunidades, Treasury y WA header/ficha.
- API: `GET /api/leads/payments/link`, `POST /api/leads/attention/close-without-payment`.
- Ventas históricas cerradas sin pago: CTA asociar (attention/current también devuelve el último ciclo cerrado).

## 2026-11-18 — Plan canónico F0–F1 (destino ONE, WA estable)

- Docs: destino vs transición; asesor ≠ chat; inventario [CRM-CONSUMERS.md](./CRM-CONSUMERS.md); runbook [CUTOVER-COMERCIAL.md](./CUTOVER-COMERCIAL.md).
- Ciclos: vistas `stale` (3 días) y `solo_contacto`; campos `promise_at` / `lost_reason`.
- Outbox `commercial_channel_outbox` (scaffolding F4).

## 2026-11-04 — SLA editable (horario + meta)

- Config en Ajustes (`/settings/sla` / `GET|PATCH /api/settings/education-sla`); defaults 10 min y horario RQ.
- Job y reportería leen `app_settings` (`educacion`/`education_sla`).

## 2026-11-04 — SLA primera respuesta (10 min hábiles)

- Reloj desde `started_at`; responde = `first_human_reply_at`; fuera de horario Lima no corre.
- Cumple ≤ meta (default 10); alerta solo si > meta. Job `education-sla-first-reply` prefiltra con `latestStartTimeForBreach` (no atasca el batch con overnight aún válidos).
- Centro de avisos del inbox: chats + leads (nuevo/SLA) + toggle de notificaciones del navegador; toast al incumplir (SPA, sin recargar).
- Reportería: promedio / % / por asesor (`/api/reports/education-sla`); pestaña solo si el usuario es Educación.

## 2026-10-30 — Canal Botones web (`web_button`)

- Card Hub y filtro aparte de Widget / Links / Orgánico.
- Match: `ref:web_*` o prefijo «Hola MALI Educación! Vengo desde la web».
- Backfill `POST /api/leads/web-buttons/backfill` y script `leads-backfill-web-buttons.cjs`.

## 2026-10-30 — Hub Meta y «Solo contacto»

- Card **Meta** unifica Instant Forms + CTWA; canal de fila sigue separado.
- `came_with_inbound` = ella inicia el hilo (no cuenta respuesta a campaña outbound).
- Área canónica `educacion` en identidad/captación; CA/EP solo categoría.
- Script `leads-cleanup-false-organic.cjs` para orgánicos falsos históricos.

## 2026-10-29 — Piloto atención v1

- Flag `leads.attention_v1=1` en producción; lifecycle, conflictos abiertos resueltos, índices únicos.
- Ensayo de migración lifecycle en copia; bases lead/contacto cerradas el mismo día.

## 2026-10-28 — Corte 0 / plan atención

- Inventario ligero Educación; plan de separación identidad / ciclo / reclamación (parte ya en lifecycle).
