-- ONE recibe el correo del asesor asignado (el id de usuario es local de WA) para propagar asesores.
CREATE OR REPLACE FUNCTION enqueue_education_cycle_shadow() RETURNS trigger AS $$
DECLARE
  event_row_id integer;
BEGIN
  IF TG_OP = 'UPDATE' AND
     OLD.lead_status_id IS NOT DISTINCT FROM NEW.lead_status_id AND
     OLD.assigned_user_id IS NOT DISTINCT FROM NEW.assigned_user_id AND
     OLD.closed_at IS NOT DISTINCT FROM NEW.closed_at AND
     OLD.close_reason IS NOT DISTINCT FROM NEW.close_reason THEN
    RETURN NEW;
  END IF;

  event_row_id := nextval(pg_get_serial_sequence('commercial_channel_outbox', 'id'));
  INSERT INTO commercial_channel_outbox
    (id, event_id, event_type, payload, occurred_at)
  VALUES (
    event_row_id, 'wa-cycle-' || NEW.id || '-event-' || event_row_id,
    'education.cycle.' || lower(TG_OP),
    jsonb_build_object(
      'source', 'mali-whatsapp', 'shadow', true, 'writer', 'wa',
      'wa_cycle_id', NEW.id, 'contact_id', NEW.contact_id,
      'management_area', NEW.area, 'program_id', NEW.program_id,
      'to_lead_status_id', NEW.lead_status_id,
      'to_stage_slug', (SELECT slug FROM lead_status_definitions WHERE id = NEW.lead_status_id),
      'from_stage_slug', CASE WHEN TG_OP = 'UPDATE'
        THEN (SELECT slug FROM lead_status_definitions WHERE id = OLD.lead_status_id) END,
      'to_assigned_user_id', NEW.assigned_user_id,
      'to_assigned_email', (SELECT lower(email) FROM users WHERE id = NEW.assigned_user_id),
      'closed_at', NEW.closed_at, 'close_reason', NEW.close_reason
    ), clock_timestamp()
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Aviso inmediato al confirmar: el envío a ONE no espera la siguiente vuelta (como un webhook).
CREATE OR REPLACE FUNCTION notify_commercial_channel_outbox() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('commercial_channel_outbox', '');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER notify_commercial_channel_outbox
AFTER INSERT ON commercial_channel_outbox
FOR EACH STATEMENT EXECUTE FUNCTION notify_commercial_channel_outbox();
