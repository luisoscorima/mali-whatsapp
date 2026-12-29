# Plantillas — changelog

Vigente: [PLANTILLAS.md](./PLANTILLAS.md).

## 2026-12-29 — Elegir la cuenta de Meta al crear (publicado el 29/12)

- Crear enviaba siempre a la cuenta de la línea predeterminada; las líneas de Centro y Sur (otra cuenta) se quedaban sin plantillas.
- Si el área tiene más de una cuenta, el formulario pregunta «¿Dónde se usará?» (`GET /api/templates/accounts`) y envía `whatsapp_waba_id`. La lista muestra la cuenta de cada plantilla.
- Al duplicar hacia otra cuenta se permite el mismo nombre e idioma. Si la cabecera solo tiene la URL que devuelve Meta tras un Sync, el archivo se descarga y se vuelve a subir.
- Reenviar una plantilla editada usa el token y la cuenta de esa plantilla.

## 2026-10 — Unique-by-WABA y consolidación Educación

En consolidación Educación: plantillas con mismo nombre e idioma → se conserva la fila de `educacion` y se retiran copias CA/EP. Las campañas guardan el **nombre**, no el id.
