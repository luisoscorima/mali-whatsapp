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

- Propuesta aprobada: `MALI-ONE/docs/crm-educacion/propuesta-origen-leads.md`
- Siguiente paso (fase 3) y dónde está el código en los dos repos: `MALI-ONE/docs/crm-educacion/fase-3-traspaso.md`

En la fase 3, mali-whatsapp solo agrega el evento `education.lead.arrival` en `api/src/leads/education-lead-workflow.service.ts`
(`recordEntry`). No retira todavía la asignación, el reconocimiento de enlaces ni los ciclos propios: eso es la fase 5.

## Pruebas

En `api`: `npm test` (Jest, archivos `*.spec.ts`).
