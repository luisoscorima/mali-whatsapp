import {
  isPaymentReportedStatusSlug,
  isSaleStatusSlug,
  missingFieldsForVentaExitosa,
  statusClosesEducationCycle,
} from './education-lead-sale-ready.util';

describe('education-lead-sale-ready', () => {
  const readyContact = {
    name: 'Ana',
    last_name: 'Pérez',
    phone: '51999999999',
    email: 'ana@mali.pe',
    dni: '12345678',
    whatsapp_user_id: null as string | null,
  };

  it('distingue pago reportado de venta exitosa', () => {
    expect(isPaymentReportedStatusSlug('pago_reportado')).toBe(true);
    expect(isPaymentReportedStatusSlug('venta_exitosa')).toBe(false);
    expect(isSaleStatusSlug('venta_exitosa')).toBe(true);
    expect(isSaleStatusSlug('convertido')).toBe(true);
    expect(isSaleStatusSlug('promesa_de_compra')).toBe(false);
  });

  it('pago reportado no cierra ciclo; perdido sí', () => {
    expect(statusClosesEducationCycle('pago_reportado')).toBe(false);
    expect(statusClosesEducationCycle('perdido')).toBe(true);
    expect(statusClosesEducationCycle('no_interesado')).toBe(true);
    expect(statusClosesEducationCycle('sin_respuesta')).toBe(true);
    expect(statusClosesEducationCycle('inactividad')).toBe(true);
    expect(statusClosesEducationCycle('promesa_de_compra')).toBe(false);
    expect(statusClosesEducationCycle('interesado')).toBe(false);
  });

  it('pasa con ficha completa y categoría', () => {
    expect(missingFieldsForVentaExitosa(readyContact, { program_id: 2 })).toEqual([]);
  });

  it('acepta whatsapp_user_id sin teléfono', () => {
    expect(
      missingFieldsForVentaExitosa(
        { ...readyContact, phone: null, whatsapp_user_id: 'bsuid:abc' },
        { program_id: 1 },
      ),
    ).toEqual([]);
  });

  it('lista faltantes', () => {
    expect(
      missingFieldsForVentaExitosa(
        { name: 'Lead', last_name: '', phone: null, email: null, dni: null },
        { area: 'educacion' },
      ),
    ).toEqual(['nombre', 'apellido', 'dni', 'email', 'telefono']);
  });

  it('exige apellido aunque el nombre esté completo', () => {
    expect(
      missingFieldsForVentaExitosa(
        { ...readyContact, last_name: '' },
        { program_id: 2 },
      ),
    ).toEqual(['apellido']);
  });

  it('acepta General (educacion sin program_id) como categoría', () => {
    expect(
      missingFieldsForVentaExitosa(readyContact, {
        area: 'educacion',
        program_id: null,
      }),
    ).toEqual([]);
  });

  it('acepta area educacion_ca como categoría', () => {
    expect(
      missingFieldsForVentaExitosa(readyContact, { area: 'educacion_ca', program_id: null }),
    ).toEqual([]);
  });

  it('sigue pidiendo categoría si no hay area ni program', () => {
    expect(missingFieldsForVentaExitosa(readyContact, {})).toEqual(['categoria']);
  });
});
