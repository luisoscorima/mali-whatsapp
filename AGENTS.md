# Instrucciones para agentes (Codex, Claude y otros)

## Reglas del dueño del repo

- **Nunca hacer commit, push ni PR.** Dejar todos los cambios en local, sin commitear.
- **Probar cada cambio en local** antes de darlo por terminado. Nunca tocar la base ni los servicios de producción.
- Responder y documentar en español.
- Cambios mínimos: reutilizar lo que ya existe en el código antes de escribir algo nuevo.
- La documentación de cada módulo está en `docs/` (por ejemplo `docs/LEADS.md`); si cambias un módulo, actualiza su
  `*-CHANGELOG.md`.

## Trabajo en curso: CRM Educación pasa a MALI ONE

MALI ONE (`C:\Users\LUIS GUSTAVO\Documents\PROYECTOS WEB\MALI-ONE`) pasa a ser el único CRM de Educación. mali-whatsapp queda
como sistema que recibe leads y canal donde se conversa.

- Estado del flujo y lo que falta: `MALI-ONE/docs/crm-educacion.md`
- Reglas de negocio: `MALI-ONE/docs/crm-educacion/negocio.md`
- Código de los dos repos, integraciones, publicación y pruebas: `MALI-ONE/docs/crm-educacion/tecnico.md`

mali-whatsapp avisa cada llegada a ONE con `education.lead.arrival` (`recordEntry` en
`api/src/leads/education-lead-workflow.service.ts`). Su reconocimiento de enlaces, «Tomar lead» y la tabla de ciclos siguen
activos hasta que se retiren (ver los pendientes en `crm-educacion.md`).

## Pruebas

En `api`: `npm test` (Jest, archivos `*.spec.ts`).
