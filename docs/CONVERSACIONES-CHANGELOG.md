# Conversaciones — changelog

Vigente: [CONVERSACIONES.md](./CONVERSACIONES.md).

## 2026-12-29 — Filtrar por varias líneas a la vez (local, sin commit)

- «Línea» usa la misma lista con casillas y buscador que Asesor y Estado: se marcan varias y no se cierra. Cada línea elegida sale como etiqueta que se puede quitar.
- `line` se repite en `GET conversations` (`line=1&line=2`); la respuesta trae `line_ids` y conserva `line_id` para las pestañas abiertas antes de publicar. Las vistas guardadas con una línea siguen igual. Solo se aceptan líneas que el usuario puede ver. Sin migración; publicar API y web juntas.

## 2026-12-29 — «Ventana restante» también filtra las vencidas (local, sin commit)

- Nueva opción «Vencida (+24 h)»: chats cuyo último mensaje del cliente ya pasó las 24 horas. No incluye a quien nunca escribió.
- Se combina con los demás filtros, incluido el rango de fechas (15 días por defecto). `window_max=0` en `GET conversations`. Sin migración; publicar API y web juntas.

## 2026-12-29 — Los filtros caben en la pantalla y no se cierran al elegir (local, sin commit)

- El panel «Filtros», sus listas y los menús ajustan su alto al espacio libre y se desplazan por dentro. El límite está en `popover.tsx` y `dropdown-menu.tsx`, así que vale para toda la app.
- En el celular, el panel «Filtros» se abre hacia abajo: antes se salía 34 px por la izquierda.
- «Todos» y los rangos de fecha ya no cierran su lista; el calendario sí se cierra al aplicar. Vale también para el filtro de segmentos en Contactos y Campañas. Solo web; mismo arreglo en MALI ONE.

## 2026-12-29 — Mejor zoom, desplazamiento y salida al ver imágenes (local, sin commit)

- **Zoom:** la rueda o el pellizco acercan donde se apunta, hasta 500 % (antes saltaba de 50 en 50, hasta 300 %). Doble clic acerca o vuelve. También «+», «-» y «0».
- **Mover:** se arrastra con el ratón o el dedo, o con las flechas. La imagen no se pierde de vista.
- **Salir:** botón «Cerrar», Esc o un clic fuera de la imagen. Soltar un arrastre no cierra, y Esc cierra solo el visor, no el formulario de atrás.
- La imagen del chat se abre al tocarla. En «Reportar pago» el comprobante y los vouchers adicionales también se amplían (antes no, o abrían otra pestaña).
- `image-zoom.ts` (`useImageZoom`), igual en MALI ONE: cambiar los dos. El visor de PDF no cambió. Solo web.

## 2026-12-29 — El chat muestra las respuestas de los formularios de WhatsApp (local, sin commit)

- Los formularios (`nfm_reply`) salían como `[Interactivo]`. Ahora se ve «📋 Formulario» con cada pregunta y su respuesta (`extractFormReplyText`).
- Los recibidos antes se leen de `raw_payload` al abrir el chat, sin cambiar la base. En la vista previa de la bandeja, el buscador y la exportación, esos siguen como `[Interactivo]`.
- No se guarda nada en el contacto.
- Un `_` dentro de una palabra ya no se toma como cursiva: correos y enlaces con dos `_` los perdían en pantalla.

## 2026-12-23 — Reasignar un lead ya contactado pide un motivo (local, sin commit)

- Educación: si otro asesor ya contactó al cliente, al asignar desde el chat sale quién y cuándo, y Coordinación confirma con un motivo. En grupo no se mueven: se avisa cuántos quedaron para hacerlos uno por uno. Quien solo toma un chat recibe el aviso y no puede confirmar.
- `useConfirmDialog` suma `confirmWithReason`. Pruebas en `mali-one-assign-contacted.spec.ts`. **Publicar después de MALI ONE.**

## 2026-12-23 — Aviso cuando el pago es de otro curso (local, sin commit)

- Si el ciclo ya tiene un pago y se reporta un voucher de otro curso, MALI ONE lo pone en su propio ciclo (`own_cycle` en la respuesta). El mensaje al enviar lo dice. Ese ciclo no tiene chat: se sigue en MALI ONE. Sin migración.

## 2026-12-23 — El asesor abre todos los chats de sus leads (publicado el 23/12)

- El asesor de Educación abre los chats de sus ciclos abiertos en cualquier etapa, aunque no atienda la línea (antes, solo desde Promesa de compra). Solo esos chats. Si el lead se reasigna, deja de verlos.
- Incluye a quien no es asesor comercial y tiene leads asignados (ezurita en La Molina).
- `keptChats`: 11 a 40 ms en la copia local con los asesores de más carga, como antes. Sin migración. Comparado con producción (solo lectura): nadie pierde un chat y se abren 3.

## 2026-12-23 — El asesor abre el chat de sus ventas en curso (local, sin commit)

- Desde Promesa de compra, el asesor de Educación abre el chat de su propio ciclo aunque no atienda la línea. Solo ese chat: el resto de la línea sigue cerrado. Una venta deja de contar cuando el chat pasa a un ciclo nuevo o a otro asesor.
- El asesor que manda ONE se acepta en esas etapas sin mirar la línea. En una venta ya cerrada, el chat pasa a quien vendió.
- `keptChats` en `api/src/business-model/kept-chats.ts` (se calcula al leer la sesión, unos 8 ms). Sin migración. **Publicar enseguida de MALI ONE.** Pruebas en `segment-access.util.spec.ts` y `education-assignee-from-one.spec.ts`.

## 2026-12-23 — Un emoji cortado ya no pierde la auditoría ni bloquea una cita (local, sin commit)

- La vista previa se corta en 120 caracteres. Si el corte caía en medio de un emoji, Postgres rechazaba la fila (`unexpected end of hex escape`): la respuesta salía sin quedar en `audit_logs`, y no se podía responder citando un mensaje así. Ahora se quita la mitad suelta. ONE usa ese registro para saber quién respondió último.
- Lo perdido antes no se recupera. Sin migración. Pruebas en `audit-log.service.spec.ts` y `chat-reply.util.spec.ts`.

## 2026-12-22 — Entrar en local sin Google (local, sin commit)

- `GET /api/auth/dev-login?email=<correo>` abre la sesión de ese usuario. Solo con `LOCAL_DEV_AUTH=1` y `APP_BASE_URL` en localhost; en el servidor responde 404.
- `docker-compose.dev.yml` publica API, web, Postgres y Redis solo en `127.0.0.1`: otros equipos de la red no entran.

## 2026-12-22 — Aviso de edad al reportar un pago (local, sin commit)

- «Reportar pago» avisa, sin bloquear, si el alumno no tendrá la edad del horario al empezar el curso. Con MALI ONE actualizado, tampoco deja repetir en un hermano una operación que ya está en Caja o boleteada.

## 2026-12-22 — No se reportan pagos con un curso a medio elegir (local, sin commit)

- «Reportar pago» no deja enviar con un curso elegido sin horario marcado, avisa si un período marcado quedó sin cursos y dice qué cursos no volvieron al corregir porque ya no tienen vacantes. El borrador conserva los cursos ya agregados aunque haya otro a medio llenar.

## 2026-12-22 — Lista de chats lenta para asesores: JIT apagado (local, sin commit)

- Cargar la lista tardaba de 2 a 6 s: con los permisos por chat, Postgres estimaba las consultas muy caras y las compilaba (JIT) en cada llamada. Medido en producción (solo lectura): con JIT 2.120 ms, sin JIT 33 ms.
- Migración `20261222210000_jit_off` (`ALTER DATABASE … SET jit = off`). Se aplica al arrancar la API. Deshacer: `ALTER DATABASE … RESET jit`.
- **Aplicado en producción el 22/12 a las 15:48** (autorizado por el dueño) con `ALTER SYSTEM SET jit = off`, sin reiniciar. Después: 0 cargas de más de 0,5 s en 4 min (antes 115) con el mismo tráfico. Deshacer: `ALTER SYSTEM RESET jit; SELECT pg_reload_conf();`.

## 2026-12-22 — Varios cursos de Extensión Profesional en un pago (local, sin commit)

- «Reportar pago» permite agregar, editar y quitar varios programas o cursos de Extensión Profesional en un mismo pago, como ya se podía en Cursos de Arte. Al corregir un pago observado vuelven todos.

## 2026-12-22 — Comprobante al reportar el pago (local, sin commit)

- «Reportar pago» pide Boleta o Factura (RUC y razón social). Con boleta pregunta «¿A nombre de quién?»: el alumno (marcado al inicio) o el cliente del chat (padre, madre o apoderado). Antes no se enviaba ningún comprobante; al corregir un pago observado vuelve el que se reportó.
- Si el alumno es el mismo contacto, no se pregunta. Si la boleta sale a nombre del cliente y a su ficha en ONE le faltan nombres, apellidos o documento, se piden ahí y completan la ficha; lo que ONE ya tiene no se pisa.
- **Publicar MALI ONE antes que mali-whatsapp.**

## 2026-12-22 — Mensajes a una línea desactivada ya no se mezclan

- Un mensaje entrante queda siempre en el chat de la línea a la que llegó, aunque esté inactiva o sin credenciales. Antes se pegaba al chat del mismo contacto en otra línea y le cambiaba el número de respuesta. Los chats ya mezclados no se separan.
- Responder desde esa línea sigue fallando, y el chat ahora muestra el motivo junto a «Error de entrega».

## 2026-12-19 — Mensaje junto al formulario de pago

- El ícono de persona en los textos recibidos muestra el mensaje junto a los datos del alumno y el reporte de pago. En móvil se muestra arriba. Solo aparece en Educación, para quien puede trabajar el ciclo y en los estados habilitados para adjuntar comprobantes.
- El texto sirve de referencia visual y no se copia al reporte. Se destacan la carga de comprobantes y los campos obligatorios.
- La lista omite la etiqueta Bot. El encabezado conserva el modo de atención y el consumo mensual se identifica con un medidor.

## 2026-12-19 — Borrador de «Asociar pago» en la sesión

- Lo llenado en «Asociar pago» (qué compra completo, importe, operación, búsqueda en Tesorería, medio y nota) queda en la sesión del navegador por ciclo y vuelve al reabrir, con aviso y «Descartar borrador». Reutiliza el guardado de borradores del chat (`inboxDraftStorage`): se borra al cerrar la pestaña o la sesión, y al reportar el pago.
- La imagen subida no se guarda. Qué compra solo vuelve si estaba completo; un curso de SIGE sin vacantes no vuelve. Un borrador de un pago observado solo vuelve si esa observación sigue abierta.
- Sin botón Guardar en la base: ese está en «Reportar pago» de MALI ONE.

## 2026-12-18 — Aviso al no poder cambiar el participante del pago

- En «Asociar pago», si el ciclo tiene un pago en revisión de Caja o está cerrado, debajo de la lista de participante (bloqueada) se explica por qué y que otro alumno o curso se abre en MALI ONE con «Otro curso o alumno», con enlace a ONE (`VITE_MALI_ONE_CRM_URL`).

## 2026-12-18 — Chats del equipo que dejó

- El asesor que cambió de equipo sigue viendo y abriendo, en las líneas de la categoría que dejó, los chats de sus ciclos abiertos (también en tiempo real). La bandeja sin filtro de categoría los muestra; un ciclo cerrado ya no los abre.

## 2026-12-18 — Filtros incluir/excluir por asesor y estado

- «Filtros» de la bandeja permite incluir o excluir asesores (con «Sin asignar») y estados del lead (con «Sin estado»), igual que segmentos. El de asesor solo lo ve quien puede asignar.
- En Educación el estado es el del ciclo abierto del programa de la línea, el mismo que muestra la lista. Parámetros: `assignee`, `exclude_assignee`, `status`, `exclude_status` (0 = sin asignar o sin estado).
- «Incluir» y «Excluir» vuelven a quedar alineados con sus casillas. «Todos» limpia las dos columnas.

## 2026-12-18 — El asesor de Educación ve solo sus chats

- Lista, búsqueda, detalle, contactos, alertas y avisos en vivo se limitan a los chats asignados o con un ciclo suyo. Los demás roles no cambian.

## 2026-12-17 — «Reportar pago» desde imágenes

- Las imágenes del chat muestran «Reportar pago» (antes «Adjuntar comprobante») si el ciclo está en Promesa de compra, Pago reportado o Venta exitosa. Si ONE no responde, vale la etapa del chat.
- El visor de la imagen también tiene «Reportar pago»: cierra el visor y abre el modal con la imagen al lado del formulario.
- «Reportar pago» desde el estado permite subir un comprobante opcional (jpeg/png/webp, hasta 8 MB), que se ve al lado del formulario.

## 2026-12-16 — Cobertura en el encabezado

- La línea de ONE muestra quién cubre el chat y quién es titular. Se refresca al cambiar la asignación o recuperar el foco.

## 2026-12-16 — Puente asignación Educación → ONE

- Se reabre `can_assign_conversations` en Educación: coordinador/master (lista completa) y asesor (solo claim).
- `assignConversation` escribe en ONE y proyecta el titular; sin autoasignar por mensaje. Bulk solo coordinador.

## 2026-12-16 — Imagen del chat y matrícula en el formulario de pago

- Se envía el identificador del mensaje. La API comprueba la vinculación vigente con el ciclo y lee el objeto del almacenamiento de WA. ONE conserva una copia de hasta 8 MB.
- El formulario permite cambiar o crear participante, completar datos de boleta y reenviar un reporte observado. Adjuntar otra imagen sustituye la copia en el nuevo reporte y conserva la original en el anterior.

## 2026-12-16 — Copy Tesorería en asociar pago (local)

Checkbox visible: «No encuentro la operación en Tesorería» (antes «Treasury»).

## 2026-12-16 — Adjuntar comprobante desde imagen (local)

- En imágenes del chat, con ciclo ONE en Promesa de compra o Pago reportado: botón «Adjuntar comprobante» abre asociar pago con la URL de la media.

## 2026-12-16 — ONE sutil en cabecera y fecha flotante (local)

- El ciclo ONE va dentro del bloque de identidad del header (línea `ONE · etapa · asesor · Abrir ficha`), sin 3ª columna ni fila extra del grid. La próxima tarea queda en el `title`.
- Al scrollear el chat, un chip de fecha flotante sigue el día visible.

## 2026-12-15 — Pago por participante (local)

ONE indica los datos pendientes del participante y del contacto. El diálogo permite completarlos y volver al pago sin enviarlo automáticamente. Para cambiar de alumno se abre Familia en ONE y luego se usa Actualizar ficha. Un ciclo corresponde a un participante.

## 2026-12-15 — Titular por persona y programa (local)

En Educación la consulta del chat, la cobertura y las plantillas conservan el titular. La asignación individual y masiva se gestiona en ONE.

## 2026-12-13 — Iconos de navegación y chat

- Plantillas usa el icono de documento con líneas en la barra lateral, el menú móvil y la paleta de comandos.
- Conversaciones vuelve al globo redondo y Contactos a las dos siluetas. Campañas conserva el megáfono. En la navegación y el inicio de sesión, la luna activa el modo oscuro y el sol activa el modo claro.
- La navegación, el editor, la guía, los menús de mensaje y los controles de adjuntos usan Lucide. Se mantienen el símbolo de WhatsApp y los emojis del contenido y las reacciones.
- El pie del mensaje distingue enviado, entregado y leído con una marca, dos marcas y dos marcas azules. Se conservan las etiquetas y la opción de reintentar cuando corresponde.
- En modo oscuro se reduce el brillo del fondo de los mensajes salientes para mejorar el contraste de los estados. También se oscurecen los iconos de envío y micrófono sobre el botón de color.
- El editor y el menú de cada globo tienen áreas táctiles de al menos 44 × 44 px. Con poco espacio, el botón de notas muestra solo el icono y conserva su nombre accesible.

## 2026-12-13 — Tipografía de la interfaz

- Nuevo diálogo de lectura con vista previa, cuatro fuentes, seis tamaños y tres interlineados. Las preferencias se guardan por cuenta en el navegador. El cuerpo de los mensajes y el editor usan 16 px por defecto.
- Source Sans 3 y Atkinson Hyperlegible Next se sirven desde la web con sus licencias SIL OFL. Solo se cargan cuando se usan.
- Inter variable sustituye a Manrope en la web, incluido el chat. Las variantes latina normal y cursiva se sirven localmente, con fuentes del sistema y emojis como respaldo. Se conserva Ubuntu Mono para el texto monoespaciado.

## 2026-12-13 — Alineación de mensajes y teclado móvil

- Los globos reservan espacio lateral para el menú de acciones, visible en pantallas táctiles. La hora de Lima y el estado de envío comparten pie. La fecha completa se conserva en el título de la hora.
- Si el usuario estaba al final del hilo, la vista sigue el último mensaje al cambiar el tamaño del editor, girar la pantalla, cargar una imagen o ajustar los paneles. Al leer el historial se evita el salto automático al final.
- Con poca altura se compacta la cabecera y se puede ampliar con la flecha. Se extiende el tamaño de escritura de 16 px a móviles en horizontal y se respetan los márgenes seguros en la vista apaisada.

## 2026-12-13 — Productividad de la bandeja en escritorio y móvil

- Se unifican los controles de la bandeja y la navegación con shadcn, Tailwind y Lucide. La paleta de comandos con cmdk reutiliza los permisos del menú.
- Anchos ajustables, tres densidades, favoritas y aviso de cierre próximo para conversaciones pendientes. Las preferencias quedan en el navegador por usuario y área.
- Ficha contextual acoplada o superpuesta según el espacio, con acceso opcional al CRM de Educación. Se conservan los flujos actuales de atención, edición y asignación.
- El editor se distribuye según el ancho disponible en el chat. Los segmentos y filtros actualizan el contraste al cambiar de tema sin recargar.

## 2026-11-26 — Composer: drag & drop de adjuntos

- Soltar JPEG/PNG, MP4, audio o PDF en el composer (mismas reglas que el clip); highlight al arrastrar.

## 2026-11-26 — Composer: Toggle shadcn para negrita/cursiva

- Negrita y cursiva usan `Toggle` (`@radix-ui/react-toggle`); `pressed` según la selección.

## 2026-11-25 — Composer: motion ligero (nota de voz)

- UI: swap mic↔enviar, pulse al grabar, fade in/out de modos grabación/preview y aparición del stop (solo opacidad; sin blur/barras).
- Doc: sección Composer en [CONVERSACIONES.md](./CONVERSACIONES.md).

## 2026-11-25 — Mensajes programados en inbox

- Composer: reloj (con contenido) → programar texto/adjunto; default mañana 08:00 Lima.
- Burbuja programada + evento timeline “Mensaje programado para … - Ver”; modal listar/cancelar.
- API `POST/GET/DELETE …/schedule` y `…/scheduled-messages`; delay BullMQ outbound.
- Notas del asesor: íconos editar/eliminar; Variable/Añadir en la misma fila; textarea del composer con radio.

## 2026-11-18 — Indicador pago en inbox

- Header/ficha muestran vínculo `payment_link` cuando el ciclo tiene `EducacionSale` en ONE. Ver [PAYMENT-LOOKUP-WA.md](./PAYMENT-LOOKUP-WA.md).

## 2026-11-03 — Ficha del área + aviso cross-área

- Detalle: segmentos solo de ficha local; nota de otras fichas de la misma persona.
- Sin ficha del área: se crea/vincula al abrir o en inbound; ya no se pintan segmentos de Educación en un chat PAM.

## 2026-10 — Doc inicial

Inbox por línea; ownership de lead separado del hilo; consolidación conservó conversaciones/mensajes sin fusionar hilos.
