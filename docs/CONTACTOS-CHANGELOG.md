# Contactos — changelog

Vigente: [CONTACTOS.md](./CONTACTOS.md).

## 2026-12-30 — Importación: segundo plano, segmento por categoría y celulares

- **Síntoma:** producción, un Excel de 5,860 filas dio «Error 504» aunque se guardó completo; se subió dos veces. Los 281 contactos de una sede quedaron sin segmento y sin aviso.
- **Causa:** `POST /api/contacts/import` respondía al terminar la última fila (unos 2 min 45 s) y el proxy corta a los 90 s. El segmento se validaba sin mirar la categoría y `replaceContactSegments` descartaba el que no era de ella.
- **Ahora:**
  - `POST /api/contacts/import` revisa el archivo, responde de inmediato y guarda en segundo plano. `GET /api/contacts/import/status` devuelve avance y resultado. Una segunda carga del mismo usuario recibe 409.
  - Una fila cuyo segmento no existe en su categoría se omite y sale en el análisis, con las categorías donde sí existe.
  - Con código 51 se exige celular de 9 dígitos que empiece con 9, también cuando viene la columna `prefix`.
  - El análisis alerta, sin bloquear, los números que no empiezan con 51: suelen venir de arrastrar `prefix` en Excel (51, 52, 53…).
  - Los errores al guardar indican la fila del archivo, no la posición entre las filas válidas.
- Sin migración. El avance se guarda en memoria: publicar a mitad de una carga la interrumpe.

## 2026-12-22 — Fusión teléfono + BSUID: DNI/correo repetido ya no tumba el mensaje entrante

- **Síntoma:** producción, `P2002` unique `(area, dni)` en `contacts.update` dentro de `mergeComplementaryContacts` (llamado por `WebhookService.persistInboundMessages`): la transacción fallaba y el mensaje no se guardaba.
- **Causa:** se soltaba el teléfono del contacto descartado antes de pasarlo al que se conserva, pero no el DNI ni el correo.
- **Ahora:** teléfono, DNI y correo que le falten al conservado se sueltan del descartado y se pasan. Si otro contacto ya tiene el valor (también por una ficha hermana de la persona en otra área), ese dato se queda en el descartado y la fusión sigue.
- Si el descartado comparte persona con fichas de otras áreas, antes se le da una persona propia: el trigger de `people` les habría vaciado teléfono, DNI y correo.

## 2026-11-03 — Conciencia cross-área (inbox)

- Persona unificada; ficha por área (sin unificar `contacts`).
- Inbox: no mostrar segmentos/lead de otra área; aviso `other_area_fichas` (“También tiene ficha en …”).
- Webhook + detalle de chat aseguran ficha del área del hilo (`PersonResolver`); campaña vincula `contact_id` del área si el log venía solo con teléfono.

## 2026-11-03 — Cierre residuales educacion_ca / educacion_ep

- Job master `GET/POST /api/admin/conflicts/education-alias-contacts`: fusiona por phone/BSUID (o crea ficha `educacion`) y **DELETE** del residual.
- Lectura DB Educación solo `educacion`; escritura con `educationWriteArea` en create/import; líneas nuevas no escriben `legacy_area` ca/ep.
- Scripts `consolidate-education.cjs` / `relabel-education-aliases.cjs` bloqueados salvo `ALLOW_LEGACY_EDU_SCRIPT=1`.
- Prod: residuales ca/ep absorbidos a 0. Impacto UX documentado en CONTACTOS.md § “Impacto para el usuario”.

## 2026-11-03 — Clones person_id + phone NULL (P2002 import/webhook)

- **Síntoma:** import Excel Educación → 500; Prisma `P2002` en `contacts.update` unique `(area, phone)`. Mismo error en `WebhookService.persistInboundMessages`.
- **Causa:** tras consolidación Educación, donantes seguían en `contacts` con el **mismo `person_id`**, `phone NULL`. El trigger `sync_person_contacts` al tocar nombre/identidad intentaba ponerles el teléfono del canónico → choque con `contacts_area_phone_uq`.
- **Código:** `move-donor-contact.util.ts` (mover FKs + DELETE donor); Conflictos “Unir” ya no deja el donante; `GET/POST /api/admin/conflicts/null-phone-clones`; import captura P2002 por fila.
- **Prod:** dry-run ~5407 grupos / ~7320 donors; apply por lotes → `groups_mergeable: 0`. No re-ejecutar `consolidate-education.cjs --apply`.

## 2026-10-26 — Consolidación Educación

- Script `consolidate-education.cjs --apply` en prod: ~5.7k grupos; fusionados + revisión en Administración → Conflictos.
- Una ficha activa por persona en `educacion`; no volver a `--apply`.
- Botones Conflictos: Unir / Dejar separadas; identidad: Guardar en persona / Dejar como está.
- *Nota posterior (2026-11-03):* el `--apply` dejaba donantes con `person_id` del canónico y `phone NULL` (no los borraba); eso generó los clones del incidente de noviembre.
