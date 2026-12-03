import * as XLSX from 'xlsx';
import { businessAccessContext } from '../business-model/business-access.context';
import { buildContactCommunicationXlsxBuffer } from './contact-communication-export.util';
import { buildConversationHistoryXlsxBuffer, fetchConversationHistoryReport } from './conversation-history-report.util';
import { buildSegmentHistoryXlsxBuffer } from './segment-history-report.util';
import { reportExportSourceCells } from './report-export-source.util';

describe('report export source', () => {
  it.each([
    ['communications', buildContactCommunicationXlsxBuffer],
    ['conversation history', buildConversationHistoryXlsxBuffer],
    ['segment history', buildSegmentHistoryXlsxBuffer],
  ] as const)('identifies category and line in an empty %s workbook', (_name, build) => {
    const workbook = XLSX.read(build([], 'educacion'), { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    expect(sheet.A1.v).toBe('Categoría');
    expect(sheet.B1.v).toBe('Línea');
    expect(sheet.C1.v).toBeTruthy();
    expect(XLSX.utils.decode_range(sheet['!ref']!).e.r).toBe(0);
  });

  it('keeps the contact phone under its own header', () => {
    const record = {
      id: '1', created_at: '2026-10-21T12:00:00Z', created_display: '21/10/2026',
      contact_id: 12, phone: '001234567', name: 'Ana', last_name: 'Pérez',
      dni: '00112233', email: '', added: 'Cursos', removed: '',
      segments: 'Cursos', actor_email: 'test@example.test',
      category: 'ca',
      category_label: 'Cursos de Arte',
      whatsapp_line: '',
    };
    const buffer = buildSegmentHistoryXlsxBuffer(
      [
        record,
        {
          ...record,
          id: '2',
          name: 'Luis',
          category: 'ep',
          category_label: 'Extensión Profesional',
        },
      ],
      'educacion',
    );
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    expect(sheet.E1.v).toBe('Número');
    expect(sheet.A2.v).toBe('Cursos de Arte');
    expect(sheet.B2.v).toBe('Sin línea');
    expect(sheet.A3.v).toBe('Extensión Profesional');
    expect(sheet.E2).toMatchObject({ t: 's', v: '001234567' });
    expect(sheet.F2.v).toBe('Ana');
    expect(sheet.F3.v).toBe('Luis');
  });

  it('uses the row category and line, not the area phone', () => {
    expect(reportExportSourceCells('educacion', {
      category: 'general',
      whatsapp_line: 'Educación · 51900000000',
    })).toEqual(['General', 'Educación · 51900000000']);
    expect(reportExportSourceCells('educacion', {
      category: 'ca',
      category_label: 'Cursos de Arte',
    })).toEqual(['Cursos de Arte', 'Sin línea']);
    expect(reportExportSourceCells('educacion', {
      category: 'norte',
    })).toEqual(['NORTE', 'Sin línea']);
    expect(reportExportSourceCells('pam', {
      whatsapp_line: 'PAM · 51923998190',
    })).toEqual(['No aplica', 'PAM · 51923998190']);
    expect(reportExportSourceCells('educacion_ep')).toEqual(['Sin categoría', 'Sin línea']);
  });

  it('binds the same restricted lines for the conversation audit count and rows', async () => {
    const prisma = {
      $queryRawUnsafe: jest.fn().mockResolvedValueOnce([{ c: 0 }]).mockResolvedValueOnce([]),
      $queryRaw: jest.fn(),
      users: { findMany: jest.fn() },
    };
    await businessAccessContext.run({
      businessAreaId: 4,
      canonicalArea: 'educacion',
      mode: 'all',
      lineMode: 'restricted',
      programIds: [],
      lineIds: [],
      categorySlugs: null,
      segmentInclude: null,
      segmentExclude: [],
    }, () => fetchConversationHistoryReport(prisma, 'educacion', {}, { limit: 25 }));

    const [count, rows] = prisma.$queryRawUnsafe.mock.calls;
    expect(count[0]).toContain('conv.whatsapp_line_id = ANY($5::int[])');
    expect(rows[0]).toContain('conv.whatsapp_line_id = ANY($5::int[])');
    expect(rows[0]).toContain('LIMIT $6 OFFSET $7');
    expect(count[5]).toEqual([]);
    expect(rows.slice(5)).toEqual([[], 25, 0]);
  });
});
