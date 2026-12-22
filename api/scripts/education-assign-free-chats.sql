-- Chats sin asesor de un lead abierto que sí lo tiene (mismo programa que la línea): quedan a su nombre.
-- No toca chats que ya tienen asesor. Primero solo cuenta; para aplicar:
--   psql -v aplicar=1 -f education-assign-free-chats.sql > chats-asignados.txt
-- Guardar la salida: son los ids (todos estaban sin asesor), para poder deshacer.
\set ON_ERROR_STOP on
BEGIN;
UPDATE conversations c
SET assigned_user_id = lead.assigned_user_id, assigned_at = NOW(), updated_at = NOW()
FROM education_lead_cycles lead, contacts ct, whatsapp_lines line
WHERE lead.closed_at IS NULL AND lead.assigned_user_id IS NOT NULL
  AND c.assigned_user_id IS NULL AND c.business_area_id = lead.business_area_id
  AND ct.id = c.contact_id AND ct.person_id = lead.person_id
  AND line.id = c.whatsapp_line_id AND line.business_area_id = lead.business_area_id
  AND line.program_id IS NOT DISTINCT FROM lead.program_id
RETURNING c.id;
\if :{?aplicar}
  COMMIT;
\else
  ROLLBACK;
  \echo 'Sin aplicar: la cuenta de arriba es lo que se cambiaría'
\endif
