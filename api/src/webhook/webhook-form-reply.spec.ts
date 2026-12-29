import { extractFormReplyText, extractInboundMessagePreview } from './webhook-inbound.util';

const form = (answers: unknown) => ({
  type: 'interactive',
  interactive: {
    type: 'nfm_reply',
    nfm_reply: {
      name: 'flow',
      body: 'Sent',
      response_json: typeof answers === 'string' ? answers : JSON.stringify(answers),
    },
  },
});

describe('respuestas de formularios de WhatsApp', () => {
  it('muestra cada respuesta en el orden del formulario, sin datos técnicos', () => {
    expect(
      extractInboundMessagePreview(
        form({
          screen_0_Qu_cursos_te_interesan_3: ['2_Bailes_y_danzas', '0_Artes_plásticas'],
          flow_token: 'secreto',
          screen_0__0: 'Ana Paz',
          screen_0_Nmero_de_WhatsApp_2: '999888777',
          screen_0__1: '12_ana_paz@example.com',
          flow_id: '1',
        }),
      ),
    ).toEqual({
      messageType: 'interactive',
      bodyText: [
        '📋 Formulario',
        'Nombre: Ana Paz',
        'Correo: 12_ana_paz@example.com',
        'WhatsApp: 999888777',
        'Cursos de interés: Bailes y danzas, Artes plásticas',
      ].join('\n'),
    });
  });

  it('acepta otros formularios y omite lo vacío', () => {
    expect(
      extractFormReplyText(
        form({ screen_0_Email_1: 'a@b.pe', screen_0_Name_0: 'Ana', screen_1_Sede_0: '1_Surco', screen_1_Nota_1: '' }),
      ),
    ).toBe('📋 Formulario\nNombre: Ana\nCorreo: a@b.pe\nSede: Surco');
  });

  it('deja [Interactivo] si no se puede leer', () => {
    for (const bad of ['no es json', 'null', { flow_token: 'x' }]) {
      expect(extractInboundMessagePreview(form(bad)).bodyText).toBe('[Interactivo]');
    }
    expect(extractFormReplyText(null)).toBeNull();
  });
});
