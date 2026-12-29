import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { businessAccessContext } from '../business-model/business-access.context';
import { TemplatesService } from './templates.service';
import * as meta from './whatsapp-meta.util';
import * as media from './template-media.util';

const line = (id: number, wabaId: number, program: string | null, isDefault = false) => ({
  id,
  is_default: isDefault,
  waba: { id: wabaId, label: `Cuenta ${wabaId}` },
  program: program ? { label: program } : null,
});
const builder = { header: { type: 'none' }, body: { text: 'Hola' } };
const dto = { name: 'saludo', language: 'es', builder };

describe('TemplatesService: cuenta de Meta destino', () => {
  const lines = jest.fn();
  const templateFind = jest.fn();
  const upsert = jest.fn();
  const update = jest.fn();
  const metaIds: Record<number, string> = { 4: 'meta-4', 26: 'meta-26' };
  const service = new TemplatesService(
    {
      whatsapp_lines: { findMany: lines },
      whatsapp_templates: { findFirst: templateFind, upsert, update },
      whatsapp_wabas: {
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(
            where.id
              ? { meta_waba_id: metaIds[where.id] }
              : { id: Number(where.meta_waba_id.split('-')[1]) },
          ),
        ),
      },
    } as never,
    {} as never,
  );
  let createOnMeta: jest.SpyInstance;
  let catalog: jest.SpyInstance;

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    lines.mockResolvedValue([line(1, 4, null, true), line(2, 4, 'Norte'), line(3, 26, 'Sur'), line(4, 26, 'Sur')]);
    upsert.mockResolvedValue({ id: 9, status: 'PENDING' });
    update.mockResolvedValue({ id: 9, status: 'PENDING' });
    createOnMeta = jest
      .spyOn(meta, 'createMessageTemplateOnWaba')
      .mockResolvedValue({ id: 'x', status: 'PENDING' });
    catalog = jest.spyOn(meta, 'getConfiguredWhatsAppCatalogLines').mockReturnValue([
      { canonicalArea: 'educacion', wabaId: 'meta-4', token: 't4' },
      { canonicalArea: 'educacion', wabaId: 'meta-26', token: 't26' },
    ] as never);
    jest
      .spyOn(meta, 'getWhatsAppCredentialsForArea')
      .mockReturnValue({ token: 't4', phoneNumberId: 'p' } as never);
    jest.spyOn(meta, 'resolveWabaId').mockResolvedValue('meta-4');
  });

  it('agrupa las líneas por cuenta', async () => {
    await expect(service.listAccounts('educacion')).resolves.toEqual([
      { id: 4, label: 'Cuenta 4', is_default: true, programs: ['General', 'Norte'], line_count: 2 },
      { id: 26, label: 'Cuenta 26', is_default: false, programs: ['Sur'], line_count: 2 },
    ]);
  });

  it('crea en la cuenta elegida con su token, aunque el original se llame igual', async () => {
    templateFind.mockResolvedValue({ name: 'saludo', language: 'es', whatsapp_waba_id: 4 });
    await service.create('educacion', 1, { ...dto, source_template_id: 7, whatsapp_waba_id: 26 });
    expect(createOnMeta).toHaveBeenCalledWith(
      expect.objectContaining({ token: 't26', metaWabaId: 'meta-26' }),
    );
    expect(upsert.mock.calls[0][0].create.whatsapp_waba_id).toBe(26);
  });

  it('sin cuenta elegida usa la predeterminada y ahí no repite nombre', async () => {
    await service.create('educacion', 1, dto);
    expect(createOnMeta).toHaveBeenCalledWith(
      expect.objectContaining({ token: 't4', metaWabaId: 'meta-4' }),
    );
    templateFind.mockResolvedValue({ name: 'saludo', language: 'es', whatsapp_waba_id: 4 });
    await expect(
      service.create('educacion', 1, { ...dto, source_template_id: 7 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza una cuenta ajena o sin token, sin llamar a Meta', async () => {
    await expect(
      service.create('educacion', 1, { ...dto, whatsapp_waba_id: 3 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    catalog.mockReturnValue([]);
    await expect(
      service.create('educacion', 1, { ...dto, whatsapp_waba_id: 26 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createOnMeta).not.toHaveBeenCalled();
  });

  it('solo ofrece cuentas de las líneas permitidas', async () => {
    await businessAccessContext.run(
      { lineMode: 'restricted', lineIds: [3] } as never,
      () => service.listAccounts('educacion'),
    );
    expect(lines.mock.calls[0][0].where.id).toEqual({ in: [3] });
  });

  it('reenvía una edición a la cuenta de la plantilla', async () => {
    templateFind.mockResolvedValue({ id: 9, name: 'saludo', language: 'es', status: 'REJECTED', whatsapp_waba_id: 26 });
    await service.update('educacion', 1, 9, { builder });
    expect(createOnMeta).toHaveBeenCalledWith(
      expect.objectContaining({ token: 't26', metaWabaId: 'meta-26' }),
    );
  });

  it('vuelve a subir la imagen cuando Meta solo dejó su URL', async () => {
    jest.spyOn(media, 'downloadTemplateMediaFromUrl').mockResolvedValue({
      buffer: Buffer.from('x'), mimeType: 'image/png', format: 'IMAGE', filename: 'a.png',
    });
    const upload = jest.spyOn(meta, 'uploadTemplateHeaderHandle').mockResolvedValue('4::nuevo');
    await service.create('educacion', 1, {
      ...dto,
      whatsapp_waba_id: 26,
      builder: { ...builder, header: { type: 'image', exampleHandle: 'https://scontent.whatsapp.net/a.png' } },
    });
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ token: 't26' }));
    expect(createOnMeta.mock.calls[0][0].components[0].example.header_handle).toEqual(['4::nuevo']);
  });
});
