-- Catálogo de 10 etapas compartido con MALI ONE y Prospectia («Estados CRM» / mali_one_stage).
-- Conversión masiva: no se envía a ONE como cambio comercial (ONE migra sus propios datos).
ALTER TABLE "education_lead_cycles" DISABLE TRIGGER education_cycle_shadow_outbox;

INSERT INTO "lead_status_definitions" ("area", "slug", "label", "sort_order", "is_default", "is_terminal", "active")
SELECT a.area, s.slug, s.label, s.sort_order, s.is_default, s.is_terminal, true
FROM (VALUES ('educacion'), ('educacion_ca'), ('educacion_ep')) AS a(area)
CROSS JOIN (VALUES
  ('por_contactar', 'Por contactar', 0, true, false),
  ('contactado', 'Contactado', 10, false, false),
  ('evaluando', 'Evaluando', 20, false, false),
  ('interesado', 'Interesado', 30, false, false),
  ('promesa_de_compra', 'Promesa de compra', 40, false, false),
  ('pago_reportado', 'Pago reportado', 50, false, false),
  ('venta_exitosa', 'Venta exitosa', 60, false, true),
  ('no_interesado', 'No interesado', 70, false, true),
  ('sin_respuesta', 'Sin respuesta', 80, false, true),
  ('inactividad', 'Inactividad', 90, false, true)
) AS s(slug, label, sort_order, is_default, is_terminal)
ON CONFLICT ("area", "slug") DO UPDATE SET
  "label" = EXCLUDED."label",
  "sort_order" = EXCLUDED."sort_order",
  "is_default" = EXCLUDED."is_default",
  "is_terminal" = EXCLUDED."is_terminal",
  "active" = true,
  "updated_at" = NOW();

CREATE TEMP TABLE education_status_remap ON COMMIT DROP AS
SELECT src.id AS src_id, dest.id AS dest_id
FROM "lead_status_definitions" src
JOIN "lead_status_definitions" dest
  ON dest.area = src.area
 AND dest.slug = CASE src.slug
   WHEN 'nuevo' THEN 'por_contactar'
   WHEN 'esperando_respuesta' THEN 'contactado'
   WHEN 'en_conversacion' THEN 'evaluando'
   WHEN 'calificado' THEN 'evaluando'
   WHEN 'promesa_de_pago' THEN 'promesa_de_compra'
   WHEN 'promesa' THEN 'promesa_de_compra'
   WHEN 'convertido' THEN 'venta_exitosa'
   WHEN 'no_contesta' THEN 'sin_respuesta'
   WHEN 'perdido' THEN 'inactividad'
 END
WHERE src.area IN ('educacion', 'educacion_ca', 'educacion_ep');

UPDATE "education_lead_cycles" cycle
SET "lead_status_id" = m.dest_id, "updated_at" = NOW()
FROM education_status_remap m
WHERE cycle.lead_status_id = m.src_id;

UPDATE "contacts" c
SET "lead_status_id" = m.dest_id, "lead_status_updated_at" = NOW(), "updated_at" = NOW()
FROM education_status_remap m
WHERE c.lead_status_id = m.src_id;

-- La «venta exitosa» abierta de WA era el paso previo a Caja: ahora es Pago reportado.
UPDATE "education_lead_cycles" cycle
SET "lead_status_id" = dest.id, "updated_at" = NOW()
FROM "lead_status_definitions" cur
JOIN "lead_status_definitions" dest ON dest.area = cur.area AND dest.slug = 'pago_reportado'
WHERE cycle.lead_status_id = cur.id AND cur.slug = 'venta_exitosa' AND cycle.closed_at IS NULL;

-- Cerrados por pago asociado o cierre sin pago: Venta exitosa.
UPDATE "education_lead_cycles" cycle
SET "lead_status_id" = dest.id, "updated_at" = NOW()
FROM "lead_status_definitions" dest
WHERE dest.area = cycle.area AND dest.slug = 'venta_exitosa'
  AND cycle.closed_at IS NOT NULL AND cycle.close_reason IN ('paid', 'sold')
  AND cycle.lead_status_id IS DISTINCT FROM dest.id;

UPDATE "lead_status_definitions"
SET "active" = false, "is_default" = false, "updated_at" = NOW()
WHERE "area" IN ('educacion', 'educacion_ca', 'educacion_ep')
  AND "slug" IN ('nuevo', 'esperando_respuesta', 'en_conversacion', 'calificado',
    'promesa_de_pago', 'promesa', 'convertido', 'no_contesta', 'perdido');

ALTER TABLE "education_lead_cycles" ENABLE TRIGGER education_cycle_shadow_outbox;
