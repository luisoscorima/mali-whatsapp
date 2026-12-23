import { MaliOnePaymentService } from './mali-one-payment.service';

describe('asignar en ONE un lead ya contactado', () => {
  const body = { code: 'lead_contactado', message: 'Ya lo contactó ana@example.test (22/12).', contacted_by: [] };
  const input = { waCycleId: 5, advisorEmail: 'zoe@example.test', actorEmail: 'coord@example.test' };
  const service = Object.assign(Object.create(MaliOnePaymentService.prototype) as MaliOnePaymentService, {
    assertConfigured: () => ({ base: 'http://one.test', token: 't' }),
  });
  const original = global.fetch;
  afterEach(() => { global.fetch = original; });
  const responseOf = (extra: object) => service.assignByWaCycle({ ...input, ...extra })
    .then(() => null, (error: { getResponse: () => object }) => error.getResponse());

  it('coordinación recibe el código que abre la confirmación; quien toma un chat, solo el aviso', async () => {
    global.fetch = jest.fn().mockImplementation(async () => new Response(JSON.stringify(body), { status: 409 }));
    expect(await responseOf({})).toEqual(body);
    const claim = await responseOf({ claimOnly: true });
    expect(claim).toMatchObject({ message: body.message });
    expect(claim).not.toHaveProperty('code');
  });

  it('envía la confirmación con el motivo', async () => {
    const send = jest.fn().mockImplementation(async () => new Response('{}', { status: 200 }));
    global.fetch = send;
    await service.assignByWaCycle({ ...input, confirmContacted: true, reason: 'Vacaciones' });
    const [[, options]] = send.mock.calls as Array<[string, { body: string }]>;
    expect(JSON.parse(options.body)).toMatchObject({ confirm_contacted: true, reason: 'Vacaciones' });
  });
});
