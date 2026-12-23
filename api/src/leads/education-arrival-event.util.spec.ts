import { educationArrivalEvent } from './education-arrival-event.util';

const entry = (over: Partial<Parameters<typeof educationArrivalEvent>[0]['entry']> = {}) => ({
  area: 'educacion',
  event_key: 'origin:42',
  occurred_at: new Date('2026-12-10T15:00:00Z'),
  program_id: 2,
  channel: 'meta_ctwa',
  source_key: 'ad-1',
  source_label: 'Gestión Cultural',
  classification: 'new',
  cycle_id: 900,
  contact_id: 77,
  contact: { name: ' Ana ', last_name: '', phone: '51987654321', email: null, dni: null, whatsapp_user_id: 'PE.123' },
  origin: { payload: { headline: 'Gestión Cultural', source_id: '1202486', curso: 'Fotografía' } },
  cycle: {
    lead_status: { slug: 'por_contactar' }, assigned_user: { email: 'kelly@mali.pe' },
    last_interaction_at: new Date('2026-10-01T12:00:00Z'), closed_at: null, close_reason: null,
  },
  ...over,
});

describe('educationArrivalEvent', () => {
  it('arma el evento con id estable, datos del contacto, del origen y del ciclo de mali-whatsapp', () => {
    const event = educationArrivalEvent({
      entry: entry(), category: 'ca', conversationId: 5, waUsername: null, waPhoneNumberId: '1460975343764373', firstMessageText: 'Hola, quiero info',
    });
    expect(event.eventId).toBe('wa-entry-educacion-origin:42');
    expect(event.eventType).toBe('education.lead.arrival');
    expect(event.payload).toMatchObject({
      area: 'educacion', category: 'ca', channel: 'meta_ctwa', source_label: 'Gestión Cultural',
      event_key: 'origin:42', wa_cycle_id: 900, wa_contact_id: 77, conversation_id: 5,
      phone: '51987654321', wa_user_id: 'PE.123', name: 'Ana', last_name: null,
      ad_headline: 'Gestión Cultural', ad_id: '1202486', course: 'Fotografía', form_name: null,
      first_message_text: 'Hola, quiero info', stage_slug: 'por_contactar', assigned_email: 'kelly@mali.pe',
      wa_phone_number_id: '1460975343764373',
      occurred_at: '2026-12-10T15:00:00.000Z',
      wa_last_interaction_at: '2026-10-01T12:00:00.000Z', wa_closed_at: null, wa_close_reason: null,
    });
  });

  it('una llegada duplicada sin ciclo ni origen también se avisa', () => {
    const event = educationArrivalEvent({
      entry: entry({ classification: 'duplicate', cycle_id: null, origin: null, cycle: null }),
      category: 'general', conversationId: null, waUsername: 'ana.mali', firstMessageText: null,
    });
    expect(event.payload).toMatchObject({
      classification: 'duplicate', wa_cycle_id: null, wa_username: 'ana.mali', wa_phone_number_id: null, ad_id: null, stage_slug: null, assigned_email: null,
    });
  });

  it('si el contacto quedó sin teléfono, avisa el celular que trae el mensaje', () => {
    const phoneOf = (phone: string | null) => educationArrivalEvent({
      entry: entry({ contact: { ...entry().contact, phone } }), category: 'ca', conversationId: 5, waUsername: null,
      firstMessageText: 'Hola', senderPhone: '51911111111',
    }).payload.phone;
    expect(phoneOf(null)).toBe('51911111111');
    expect(phoneOf('51987654321')).toBe('51987654321');
  });
});
