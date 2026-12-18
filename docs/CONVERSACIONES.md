# Conversaciones

Inbox operativo: un hilo por **contacto + línea**. No es el dueño del ciclo de lead ni de la ficha.

Histórico: [CONVERSACIONES-CHANGELOG.md](./CONVERSACIONES-CHANGELOG.md). Relacionado: [LINEAS.md](./LINEAS.md), [CONTACTOS.md](./CONTACTOS.md), [LEADS.md](./LEADS.md), [IA-AJUSTES.md](./IA-AJUSTES.md).

## Modelo

| Pieza | Regla |
|-------|--------|
| Clave | Conversación por línea (`whatsapp_line_id`); no se fusionan entre sí |
| Persona | Vinculada a la ficha/persona; varias líneas ⇒ varios hilos |
| Ficha del área | `contact_id` debe ser ficha del **mismo área** que el chat. Inbound y apertura de detalle aseguran/crean esa ficha vía `PersonResolver` |
| Segmentos en cabecera | Solo de la ficha del área del chat. Si la persona tiene fichas en otras áreas, nota: “También tiene ficha en: …” (sin chips ajenos) |
| Asesor del chat | Asignación en el hilo | Cubrir el inbox **no** transfiere la venta ni la comisión |
| Asesor comercial | Ownership del **ciclo** ([LEADS.md](./LEADS.md)) | En Educación refleja el titular decidido en ONE por persona y programa. Leer, responder, cubrir o enviar plantillas conserva al titular, incluso si está sin asignar. |
| Pago ↔ ciclo | Chip en header/ficha si hay `payment_link` | Proxy [PAYMENT-LOOKUP-WA.md](./PAYMENT-LOOKUP-WA.md); no es columna del inbox |
| Modo | `bot` (IA si el área tiene bot) / `human` |

## Pantallas

- `/conversations` · `/conversations/:id` — lista + hilo
- Filtros: asignado / sin asignar, búsqueda, chips de segmento y anuncio; incluir o excluir segmentos, asesores y estados del lead
- Acciones: asignar, enviar plantilla (`templates.send_from_chat`), programar mensaje, notas rápidas, marcar no leído, adjuntos/descarga, export (permiso), bot ↔ humano

### Organización de la bandeja

- El botón de filas junto a **Chats** cambia la densidad entre compacta, normal y cómoda. La compacta oculta los metadatos de línea, teléfono y segmentos de cada fila. La estrella coloca una vista guardada al inicio.
- En escritorio se puede arrastrar el borde de la bandeja o enfocarlo con Tab y moverlo con las flechas. Inicio y Fin seleccionan los extremos. El doble clic restablece ese ancho. El menú de densidad permite restablecer todo el diseño.
- La ficha del contacto usa el detalle del chat actual. Desde 1280 px se acopla a la derecha con ancho regulable. Por debajo de ese ancho se abre superpuesta. El botón de edición respeta los permisos de contactos.
- La densidad, los anchos y las favoritas se guardan por usuario y área en este navegador. El aviso de cierre destaca chats activos con respuesta pendiente cuando quedan hasta dos horas de ventana. No cambia el orden de la cola.
- **Ctrl + K** o **⌘ + K** abre los comandos de navegación según permisos. En la bandeja también permite buscar vistas y chats de la página cargada. Para buscar en todo el historial se usa el buscador de chats.
- Fuera de los campos de escritura, **Alt + ↑/↓** recorre la página actual, **Alt + I** alterna la ficha y **Alt + A** abre la asignación si está permitida.

El enlace opcional al CRM de Educación requiere `canManageLeads` y una URL completa en `VITE_MALI_ONE_CRM_URL` al compilar la web (por ejemplo, en `web/.env.local`, con la ruta `/admin/crm-educacion`). Sin esa variable se oculta. Abre el módulo sin enviar identificadores ni datos del contacto. La ficha no consulta servicios de MALI ONE.

### Lectura del chat

Abre **Lectura del chat** desde el menú de cuenta, el botón de filas de la bandeja o la paleta de comandos. Prueba una fuente, un tamaño y un interlineado en la vista previa. **Guardar** aplica los cambios a los mensajes y al cuerpo de las campañas en el hilo. **Restablecer** recupera los valores iniciales en la vista previa. Cerrar sin guardar descarta los cambios.

- Fuentes disponibles — Inter, Source Sans 3, Atkinson Hyperlegible Next y la fuente del dispositivo.
- Tamaños — 14, 15, 16, 17, 18 y 20 px con la escala predeterminada del navegador.
- Interlineados — compacto (1,3), normal (1,5) y amplio (1,75).

Por defecto se usa Inter a 16 px con interlineado normal. La elección se guarda por usuario en este navegador y se comparte entre áreas. El editor conserva Inter a 16 px. La navegación, la bandeja y las horas mantienen su propia tipografía.

Los mensajes entrantes se alinean a la izquierda y los salientes a la derecha. El menú se muestra en el margen, siempre visible en pantallas táctiles. Los separadores y las horas usan la zona de Lima.

Cuando el chat dispone de 560 px de alto o menos, la flecha junto al nombre permite ampliar o contraer la cabecera. Si se está leyendo el historial, **Ir al final** vuelve al último mensaje. Al llegar al final, el hilo sigue los cambios de altura del teclado, las citas y los adjuntos.

## Composer (`InboxComposeBar`)

Barra de respuesta del hilo (texto, adjuntos, nota de voz, programar, notas rápidas).

| Pieza | Regla |
|-------|--------|
| Primario | Vacío → micrófono (grabar); con texto/adjunto/voz → enviar; al enviar → “…” |
| Adjuntos | Clip o drag & drop al composer; mismos tipos/límites (JPEG/PNG 5 MB, MP4 16 MB, audio 16 MB, PDF 25 MB) |
| Responsive (≤520px) | Fila 1: tools + notas (icono); fila 2: texto + programar + mic/enviar |
| Formato | Negrita (`*`) y cursiva (`_`) con Toggle shadcn; estado `pressed` según selección |
| Nota de voz | Grabar → detener (stop) o enviar directo → preview con player → enviar o descartar |
| Motion | Solo opacidad, corto: swap mic↔enviar, pulse del punto al grabar, fade in/out de grabación/preview/stop. Respeta `prefers-reduced-motion` |

## Ventana y medios

- Respuestas libres / IA: ventana de **24 h** desde el último inbound (reglas Meta).
- CTWA / botón FB: ventana de servicio extendida (72 h) en pricing Meta; ver [META-WABA.md](./META-WABA.md).
- Cada estado incluye una etiqueta. Un calendario azul indica un mensaje programado (`scheduled`) y un reloj indica que se está enviando (`pending`). Una marca gris indica envío (`sent`), dos grises indican entrega (`delivered`) y dos azules indican lectura (`read`). Si falla (`failed`), aparece una alerta roja y se ofrece **Reintentar** cuando está permitido.
- Descarga: `GET /conversations/:conversationId/messages/:messageId/download`.

## Mensajes programados

Envío diferido desde el composer (misma carga que reply: texto y/o adjunto; no plantillas). Requiere ventana 24 h abierta al programar. Zona horaria UI: `America/Lima`.

| Pieza | Regla |
|-------|--------|
| UI | Reloj entre el texto y enviar (solo con contenido) → modal fecha/hora (default: mañana 08:00) |
| Persistencia | `chat_messages` outbound con `raw_payload.status = scheduled` + `scheduled_at` |
| Cola | BullMQ `outbound` con `delay`; al vencer → `pending` y Graph. Si la ventana ya cerró → `failed` |
| Burbuja | Etiqueta “Programado para…” mientras esté pendiente; al enviar, estado normal de entrega |
| Timeline | Evento `conversation.message_scheduled`: “Mensaje programado para 26 nov 8:00 am - Ver” |
| Ver / cancelar | Modal con pendientes; cancelar borra mensaje + job (el evento de timeline permanece) |

API:

- `POST /conversations/:id/schedule` — body como reply + `scheduled_at` (ISO futuro, mín. +1 min)
- `GET /conversations/:id/scheduled-messages`
- `DELETE /conversations/:id/scheduled-messages/:messageId`

## Fuera de horario

Mensaje automático configurable por área cuando no hay atención humana ([IA-AJUSTES.md](./IA-AJUSTES.md)).
