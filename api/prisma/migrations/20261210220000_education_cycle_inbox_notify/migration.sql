-- La etapa de Educación vive en el ciclo: al cambiar (desde WA, ONE o Prospectia) se avisa a los chats
-- de esa persona para que la bandeja y el chat abierto la muestren sin recargar.
-- Mismo criterio que cycleConversationSql (persona + área + línea/programa).
CREATE FUNCTION notify_inbox_education_cycle() RETURNS trigger AS $$
DECLARE
  conversation_id integer;
BEGIN
  IF TG_OP = 'UPDATE' AND
     OLD.lead_status_id IS NOT DISTINCT FROM NEW.lead_status_id AND
     OLD.assigned_user_id IS NOT DISTINCT FROM NEW.assigned_user_id AND
     OLD.closed_at IS NOT DISTINCT FROM NEW.closed_at THEN
    RETURN NEW;
  END IF;
  FOR conversation_id IN
    SELECT v.id FROM conversations v
    JOIN contacts ct ON ct.id = v.contact_id AND ct.person_id = NEW.person_id
    WHERE v.business_area_id = NEW.business_area_id
      AND ((NEW.program_id IS NULL AND v.whatsapp_line_id IS NULL)
        OR EXISTS (SELECT 1 FROM whatsapp_lines line WHERE line.id = v.whatsapp_line_id
          AND line.business_area_id = NEW.business_area_id
          AND line.program_id IS NOT DISTINCT FROM NEW.program_id))
  LOOP
    PERFORM pg_notify('inbox_events', json_build_object(
      'k', 'conversation.updated', 'c', conversation_id, 'u', false, 'a', false
    )::text);
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER education_lead_cycles_inbox_notify
AFTER INSERT OR UPDATE ON education_lead_cycles
FOR EACH ROW EXECUTE FUNCTION notify_inbox_education_cycle();
