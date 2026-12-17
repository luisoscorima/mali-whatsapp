-- Reenvía a MALI ONE las respuestas de clientes que no se guardaron en la cola (event_id de 80 caracteres).
-- Ejecutar DESPUÉS de publicar mali-whatsapp (migración 20261217100000) y MALI ONE:
--   psql -v ON_ERROR_STOP=1 -f reenviar-respuestas-one-2026-12.sql               → ensayo: cuenta y deshace
--   psql -v ON_ERROR_STOP=1 -v aplicar=1 -f reenviar-respuestas-one-2026-12.sql  → guarda
-- Basta la última respuesta de cada chat: ONE quita los toques anteriores a ella y conserva los posteriores.
-- Se puede repetir: event_id es único.
\if :{?aplicar}
\else
  \set aplicar 0
\endif
BEGIN;
WITH ultima AS (
  SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.id, m.wa_message_id, m.created_at
  FROM chat_messages m JOIN conversations c ON c.id = m.conversation_id
  WHERE c.area = 'educacion' AND m.direction = 'inbound' AND m.wa_message_id IS NOT NULL
    AND m.created_at >= '2026-12-04' -- primer toque enviado a ONE
  ORDER BY m.conversation_id, m.created_at DESC, m.id DESC
), con_ciclo AS (
  SELECT u.*, (
    SELECT l.cycle_id FROM education_lead_conversation_links l JOIN education_lead_cycles y ON y.id = l.cycle_id
    WHERE l.conversation_id = u.conversation_id AND l.unlinked_at IS NULL AND y.closed_at IS NULL
    ORDER BY l.linked_at DESC, l.id DESC LIMIT 1
  ) AS ciclo FROM ultima u
), reenviadas AS (
  INSERT INTO commercial_channel_outbox (event_id, event_type, occurred_at, payload)
  SELECT 'wa.message.inbound:' || wa_message_id, 'wa.message.ambiguous', created_at, jsonb_build_object(
    'conversationId', conversation_id, 'messageId', wa_message_id, 'chatMessageId', id, 'clearCycleLink', false,
    'attribution', 'ambiguous', 'attributionReason', 'reenvio_2026_12', 'opportunityCandidates', jsonb_build_array(ciclo),
    'preserveOwner', true)
  FROM con_ciclo WHERE ciclo IS NOT NULL
  ON CONFLICT (event_id) DO NOTHING
  RETURNING 1
)
SELECT count(*) AS respuestas_reenviadas FROM reenviadas;
\if :aplicar
COMMIT;
\else
ROLLBACK;
\endif
