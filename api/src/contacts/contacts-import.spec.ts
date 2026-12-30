import { ContactsService } from './contacts.service';
import { parseContactCsvBuffer } from './contacts-import.utils';

const HEADER = 'name,phone,segment,category,prefix\n';
const csv = (...rows: string[]) => Buffer.from(HEADER + rows.join('\n'));

function buildService() {
  const prisma = {
    segment_definitions: {
      findMany: jest.fn().mockResolvedValue([
        { id: 1, slug: 'la_molina', program: { slug: 'centro' } },
        { id: 2, slug: 'la_molina', program: { slug: 'ca' } },
        { id: 3, slug: 'clientes', program: null },
      ]),
    },
    contacts: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const auditLog = { write: jest.fn().mockResolvedValue(undefined) };
  const service = new ContactsService(prisma as never, auditLog as never);
  const importSingleRow = jest.fn();
  (service as unknown as { importSingleRow: jest.Mock }).importSingleRow = importSingleRow;
  return { service, importSingleRow, auditLog };
}

const user = { id: 14, area: 'educacion' } as never;
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('Importación de contactos', () => {
  it.each([
    ['94209668', '51', false],
    ['951924', '51', false],
    ['519875664', '51', false],
    ['51987654', '', false],
    ['987654321', '51', true],
    ['987654321', '', true],
    ['51987654321', '', true],
    ['5551234567', '1', true],
  ])('teléfono %s con prefijo "%s" → válido: %s', (phone, prefix, valid) => {
    const parsed = parseContactCsvBuffer(
      csv(`Ana,${phone},clientes,general,${prefix}`),
      new Set(['clientes']),
    );
    expect(parsed.rows).toHaveLength(valid ? 1 : 0);
    expect(parsed.errors).toHaveLength(valid ? 0 : 1);
  });

  it('avisa si el segmento no existe en la categoría de la fila', async () => {
    const { service } = buildService();
    const preview = await service.previewImport(
      'educacion',
      csv(
        'Ana,987654321,la_molina,centro,51',
        'Luz,987654322,la_molina,norte,51',
        'Eva,987654323,clientes,,51',
      ),
      'a.csv',
    );
    expect(preview.ready_to_import).toBe(2);
    expect(preview.error_samples).toEqual([
      {
        line: 3,
        message: 'El segmento la_molina no existe en la categoría norte; existe en: centro, ca',
      },
    ]);
  });

  it('alerta los números sin prefijo 51, como un prefix arrastrado en Excel, sin bloquearlos', async () => {
    const { service } = buildService();
    const preview = await service.previewImport(
      'educacion',
      csv(...[51, 52, 53, 54, 55].map((prefix, i) => `Ana,98765432${i},clientes,general,${prefix}`)),
      'a.csv',
    );
    expect(preview).toMatchObject({
      ready_to_import: 5,
      parse_errors: 0,
      foreign_phones: 4,
      foreign_phone_examples: [
        { line: 3, phone: '52987654321' },
        { line: 4, phone: '53987654322' },
        { line: 5, phone: '54987654323' },
      ],
    });
  });

  it('responde sin esperar el guardado, bloquea otra carga del mismo usuario y deja el resultado', async () => {
    const { service, importSingleRow, auditLog } = buildService();
    let release!: () => void;
    importSingleRow.mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
    const file = csv('Ana,987654321,clientes,general,51', 'Luz,987654322,la_molina,norte,51');

    const [first, second] = await Promise.allSettled([
      service.startImport(user, file, 'a.csv'),
      service.startImport(user, file, 'a.csv'),
    ]);
    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    expect(service.getImportJob(14)).toMatchObject({ status: 'running', total: 1, processed: 0 });
    expect(service.getImportJob(99)).toBeNull();

    release();
    await flush();
    expect(service.getImportJob(14)).toMatchObject({
      status: 'done',
      processed: 1,
      result: { imported: 1, errors: 1 },
    });
    expect(importSingleRow).toHaveBeenCalledTimes(1);
    expect(auditLog.write).toHaveBeenCalledTimes(1);
  });

  it('una falla inesperada termina la carga y permite repetirla', async () => {
    const { service, importSingleRow } = buildService();
    jest.spyOn((service as unknown as { logger: { error: () => void } }).logger, 'error').mockImplementation();
    importSingleRow.mockRejectedValueOnce(new Error('base caída'));
    const file = csv('Ana,987654321,clientes,general,51');
    await service.startImport(user, file, 'a.csv');
    await flush();
    expect(service.getImportJob(14)?.status).toBe('error');

    await service.startImport(user, file, 'a.csv');
    await flush();
    expect(service.getImportJob(14)?.status).toBe('done');
  });
});
