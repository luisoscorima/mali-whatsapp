-- Plazo de un ciclo sin interacción de ningún lado: EP 60 días; CA y demás programas 30.
CREATE FUNCTION education_window_days(p_program_id integer) RETURNS integer AS $$
  SELECT CASE WHEN (SELECT slug FROM business_programs WHERE id = p_program_id) = 'ep' THEN 60 ELSE 30 END;
$$ LANGUAGE sql STABLE;

-- El vencimiento se recalcula con la última interacción. Los ciclos históricos sin plazo (NULL) siguen sin él.
CREATE FUNCTION education_cycle_deadline() RETURNS trigger AS $$
BEGIN
  IF NEW.inactivity_deadline_at IS NOT NULL THEN
    NEW.inactivity_deadline_at := NEW.last_interaction_at + make_interval(days => education_window_days(NEW.program_id));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER education_cycle_deadline
BEFORE INSERT OR UPDATE OF last_interaction_at, inactivity_deadline_at, program_id ON education_lead_cycles
FOR EACH ROW EXECUTE FUNCTION education_cycle_deadline();

-- Cada mensaje del chat (nuestro o del cliente) renueva la última interacción de los ciclos abiertos
-- de esa persona en la línea. Un mensaje nuestro avisa a ONE como toque: un aviso por ciclo, día (Lima)
-- y tipo (chat o masivo); ONE cuenta un toque por canal al día.
CREATE FUNCTION education_cycle_message_touch() RETURNS trigger AS $$
DECLARE
  cycle_id integer;
  massive boolean := NEW.message_type = 'campaign';
BEGIN
  IF NEW.is_ai OR NEW.message_type IN ('system', 'reaction', 'unsupported') THEN
    RETURN NEW;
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
          || CASE WHEN massive THEN '-m' ELSE '-w' END,
        'wa.message.outbound',
        jsonb_build_object('waCycleId', cycle_id, 'conversationId', NEW.conversation_id,
          'messageId', NEW.wa_message_id, 'massive', massive),
        NEW.created_at)
      ON CONFLICT (event_id) DO NOTHING;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER education_cycle_message_touch
AFTER INSERT ON chat_messages
FOR EACH ROW EXECUTE FUNCTION education_cycle_message_touch();

-- Ciclos que solo viven en mali-whatsapp: el primer mensaje nuestro (no IA) pasa Por contactar → Contactado,
-- igual que en ONE. Queda en el historial del ciclo.
CREATE FUNCTION education_cycle_first_contact() RETURNS trigger AS $$
DECLARE
  cy record;
  target integer;
BEGIN
  IF NEW.direction <> 'outbound' OR NEW.is_ai OR NEW.message_type IN ('system', 'reaction', 'unsupported') THEN
    RETURN NEW;
  END IF;
  FOR cy IN
    SELECT c.id, c.contact_id, c.area, c.business_area_id, c.lead_status_id FROM conversations v
    JOIN contacts ct ON ct.id = v.contact_id
    JOIN education_lead_cycles c ON c.person_id = ct.person_id
      AND c.business_area_id = v.business_area_id AND c.closed_at IS NULL
    LEFT JOIN whatsapp_lines line ON line.id = v.whatsapp_line_id
    LEFT JOIN lead_status_definitions s ON s.id = c.lead_status_id
    WHERE v.id = NEW.conversation_id
      AND c.program_id IS NOT DISTINCT FROM line.program_id
      AND COALESCE(s.slug, 'por_contactar') = 'por_contactar'
  LOOP
    SELECT id INTO target FROM lead_status_definitions
    WHERE business_area_id = cy.business_area_id AND slug = 'contactado' AND active
    ORDER BY id LIMIT 1;
    CONTINUE WHEN target IS NULL;
    UPDATE education_lead_cycles SET lead_status_id = target, updated_at = now() WHERE id = cy.id;
    INSERT INTO audit_logs (event_type, message, actor_email, area, meta)
    VALUES ('education.lead.management', 'Primer intento de contacto', 'mali-whatsapp', cy.area,
      jsonb_build_object('contact_id', cy.contact_id, 'cycle_id', cy.id,
        'from_lead_status_id', cy.lead_status_id, 'to_lead_status_id', target,
        'note', 'Primer intento de contacto', 'source', 'mali_whatsapp'));
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER education_cycle_first_contact
AFTER INSERT ON chat_messages
FOR EACH ROW EXECUTE FUNCTION education_cycle_first_contact();

-- Fecha de la asignación vigente: ONE cuenta desde aquí los 3 días en Por contactar (se reinicia al reasignar).
ALTER TABLE education_lead_cycles ADD COLUMN assigned_at timestamptz;
UPDATE education_lead_cycles c SET assigned_at = COALESCE(
  (SELECT max(a.created_at) FROM audit_logs a
   WHERE a.event_type = 'education.lead.management' AND a.meta->>'cycle_id' = c.id::text
     AND a.meta->>'to_assigned_user_id' = c.assigned_user_id::text
     AND (a.meta->>'from_assigned_user_id') IS DISTINCT FROM (a.meta->>'to_assigned_user_id')),
  c.first_assigned_at, c.started_at)
WHERE c.assigned_user_id IS NOT NULL;

CREATE FUNCTION education_cycle_assigned_at() RETURNS trigger AS $$
BEGIN
  IF NEW.assigned_user_id IS NULL THEN
    NEW.assigned_at := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.assigned_user_id IS DISTINCT FROM NEW.assigned_user_id THEN
    NEW.assigned_at := now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER education_cycle_assigned_at
BEFORE INSERT OR UPDATE OF assigned_user_id ON education_lead_cycles
FOR EACH ROW EXECUTE FUNCTION education_cycle_assigned_at();

-- La última interacción de los ciclos abiertos se recupera del historial de chats (antes no se renovaba con cada mensaje).
UPDATE education_lead_cycles c SET last_interaction_at = m.at
FROM (
  SELECT cy.id, max(msg.created_at) AS at
  FROM education_lead_cycles cy
  JOIN contacts ct ON ct.person_id = cy.person_id
  JOIN conversations v ON v.contact_id = ct.id AND v.business_area_id = cy.business_area_id
  LEFT JOIN whatsapp_lines line ON line.id = v.whatsapp_line_id
  JOIN chat_messages msg ON msg.conversation_id = v.id
  WHERE cy.closed_at IS NULL AND cy.program_id IS NOT DISTINCT FROM line.program_id
    AND NOT msg.is_ai AND msg.message_type NOT IN ('system', 'reaction', 'unsupported')
  GROUP BY cy.id
) m
WHERE c.id = m.id AND m.at > c.last_interaction_at;
