-- wa_message_id llega a 180 caracteres: con 80 casi ninguna respuesta del cliente («wa.message.inbound:» + wamid) se guardaba.
ALTER TABLE "commercial_channel_outbox" ALTER COLUMN "event_id" TYPE VARCHAR(255);
