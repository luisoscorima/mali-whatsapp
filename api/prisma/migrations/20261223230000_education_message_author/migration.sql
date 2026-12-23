-- ONE necesita saber quién escribió: el lead es del primer asesor que lo contacta y nadie se lo quita sin decidirlo.
-- Publicar antes MALI ONE (reconoce 'wa.contact.history').

-- El aviso lleva el correo del asesor. Hay uno por ciclo, día (Lima), tipo y autor; ONE cuenta un toque por canal al día.
CREATE OR REPLACE FUNCTION education_cycle_message_touch() RETURNS trigger AS $$
DECLARE
  cycle_id integer;
  massive boolean := NEW.message_type = 'campaign';
  sender_id integer := CASE WHEN NEW.raw_payload->'_mali_sender'->>'user_id' ~ '^[0-9]{1,9}$'
    THEN (NEW.raw_payload->'_mali_sender'->>'user_id')::integer END;
  sender_email text;
BEGIN
  IF NEW.is_ai OR NEW.message_type IN ('system', 'reaction', 'unsupported') THEN
    RETURN NEW;
  END IF;
  IF NEW.direction = 'outbound' AND NOT massive AND sender_id IS NOT NULL THEN
    SELECT lower(email) INTO sender_email FROM users WHERE id = sender_id;
  END IF;
  FOR cycle_id IN
    SELECT cy.id FROM conversations v
    JOIN contacts ct ON ct.id = v.contact_id
    JOIN education_lead_cycles cy ON cy.person_id = ct.person_id
      AND cy.business_area_id = v.business_area_id AND cy.closed_at IS NULL
    LEFT JOIN whatsapp_lines line ON line.id = v.whatsapp_line_id
    WHERE v.id = NEW.conversation_id
      AND cy.program_id IS NOT DISTINCT FROM line.program_id
  LOOP
    UPDATE education_lead_cycles SET last_interaction_at = NEW.created_at, updated_at = now()
    WHERE id = cycle_id AND last_interaction_at < NEW.created_at;
    IF NEW.direction = 'outbound' THEN
      INSERT INTO commercial_channel_outbox (event_id, event_type, payload, occurred_at)
      VALUES (
        'wa-touch-' || cycle_id || '-' || to_char(NEW.created_at AT TIME ZONE 'America/Lima', 'YYYYMMDD')
          || CASE WHEN massive THEN '-m' ELSE '-w' END || CASE WHEN sender_email IS NULL THEN '' ELSE '-' || sender_id END,
        'wa.message.outbound',
        jsonb_build_object('waCycleId', cycle_id, 'conversationId', NEW.conversation_id,
          'messageId', NEW.wa_message_id, 'massive', massive, 'actorEmail', sender_email),
        NEW.created_at)
      ON CONFLICT (event_id) DO NOTHING;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Una sola vez: quién ya escribió en los ciclos abiertos, de 50 en 50 (ONE tarda menos de lo que espera cada aviso). En ONE no cuenta como toque.
INSERT INTO commercial_channel_outbox (event_id, event_type, payload, occurred_at)
SELECT 'wa-contact-history-' || part, 'wa.contact.history', jsonb_build_object('contacts', jsonb_agg(contact)), now()
FROM (
  SELECT (row_number() OVER (ORDER BY cy.id, u.id) - 1) / 50 AS part,
    jsonb_build_object('waCycleId', cy.id, 'email', lower(u.email), 'at', max(m.created_at)) AS contact
  FROM education_lead_cycles cy
  JOIN contacts ct ON ct.person_id = cy.person_id
  JOIN conversations v ON v.contact_id = ct.id AND v.business_area_id = cy.business_area_id
  LEFT JOIN whatsapp_lines line ON line.id = v.whatsapp_line_id
  JOIN chat_messages m ON m.conversation_id = v.id AND m.created_at >= cy.started_at
  JOIN users u ON u.id = CASE WHEN m.raw_payload->'_mali_sender'->>'user_id' ~ '^[0-9]{1,9}$'
    THEN (m.raw_payload->'_mali_sender'->>'user_id')::integer END
  WHERE cy.closed_at IS NULL AND cy.program_id IS NOT DISTINCT FROM line.program_id
    AND m.direction = 'outbound' AND NOT m.is_ai AND m.message_type NOT IN ('system', 'reaction', 'unsupported', 'campaign')
  GROUP BY cy.id, u.id, u.email
) found
GROUP BY part
ON CONFLICT (event_id) DO NOTHING;
