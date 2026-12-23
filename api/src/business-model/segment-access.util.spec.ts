import { Prisma } from '@prisma/client';
import {
  businessAccessContext,
  type BusinessAccessScope,
  type SegmentAccessRef,
} from './business-access.context';
import { conversationAccessPredicate, conversationAccessWhere, inboxConversationPredicate, segmentAccessContactWhere } from '../config/business-scope';
import {
  auditContactSegmentAccessSql,
  contactHasGrantedSegmentSql,
  contactSegmentsAllowedByAccess,
  filterSegmentsByAccess,
  hasSegmentIncludeAcl,
  segmentNoneAllowedByAccess,
} from './segment-access.util';

const ref = (id: number, slug: string): SegmentAccessRef => ({
  id,
  slug,
  programId: null,
});

function scope(partial: {
  segmentInclude?: SegmentAccessRef[] | null;
  segmentExclude?: SegmentAccessRef[];
}): BusinessAccessScope {
  return {
    businessAreaId: 1,
    canonicalArea: 'educacion',
    mode: 'restricted',
    lineMode: 'restricted',
    programIds: [],
    lineIds: [],
    categorySlugs: null,
    segmentInclude: partial.segmentInclude ?? null,
    segmentExclude: partial.segmentExclude ?? [],
  };
}

function withAccess<T>(access: BusinessAccessScope | undefined, fn: () => T): T {
  return businessAccessContext.run(access, fn);
}

describe('asesor de Educación', () => {
  const own = { ...scope({}), ownUserId: 7 };

  it('solo abre chats asignados a él o con un ciclo abierto suyo', () => {
    expect(withAccess(own, conversationAccessWhere).AND).toEqual([
      { OR: [
        { assigned_user_id: 7 },
        { education_lead_links: { some: { unlinked_at: null, cycle: { closed_at: null, assigned_user_id: 7 } } } },
      ] },
    ]);
    expect(withAccess(own, () => conversationAccessPredicate('c')).sql).toContain('c.assigned_user_id = ');
    expect(withAccess(own, segmentAccessContactWhere)).toEqual({ OR: [
      { conversations: { some: { assigned_user_id: 7 } } },
      { education_lead_cycles: { some: { assigned_user_id: 7 } } },
      { conversations: { none: {} }, education_lead_cycles: { none: {} } },
    ] });
  });

  it('abre además los chats de sus ventas en curso, no el resto de esas líneas', () => {
    const kept = { ...own, lineIds: [5], keptConversationIds: [86287], keptLineIds: [52], keptCategorySlugs: ['centro'], categorySlugs: ['ca'] };
    const where = withAccess(kept, conversationAccessWhere);
    expect(where.whatsapp_line_id).toBeUndefined();
    expect((where.AND as unknown[]).at(-1)).toEqual({ OR: [{ whatsapp_line_id: { in: [5] } }, { id: { in: [86287] } }] });
    const sql = withAccess(kept, () => conversationAccessPredicate('c'));
    expect(sql.sql).toContain('c.id IN (');
    expect(sql.values).toContain(86287);
    expect(sql.values).not.toContain(52);
    // Con un filtro de categoría que no son todas las suyas, no se cuelan.
    expect(withAccess(kept, () => inboxConversationPredicate('c', 'educacion', ['ca'])).values.filter((v) => v === 86287)).toHaveLength(2);
    expect(withAccess({ ...kept, categorySlugs: ['ca', 'general'] }, () => inboxConversationPredicate('c', 'educacion', ['ca'])).values.filter((v) => v === 86287)).toHaveLength(1);
  });

  it('los demás roles no se recortan por asignación', () => {
    expect(withAccess(scope({}), conversationAccessWhere).AND).toBeUndefined();
    expect(withAccess(scope({}), () => conversationAccessPredicate('c')).sql).not.toContain('assigned_user_id');
  });
});

describe('ACL de segmentos', () => {
  const vip = ref(1, 'vip');
  const moroso = ref(2, 'moroso');
  const otro = ref(3, 'otro');

  it('sin scope (master / proceso en cola) no recorta nada', () => {
    const items = [{ id: 1 }, { id: 2 }];
    expect(withAccess(undefined, () => filterSegmentsByAccess(items))).toEqual(
      items,
    );
  });

  it('exclusión de segmentos conserva conversaciones sin contacto y respeta líneas vacías', () => {
    expect(withAccess(scope({ segmentExclude: [moroso] }), conversationAccessWhere)).toEqual({
      whatsapp_line_id: { in: [] },
      AND: [{ OR: [{ contact_id: null }, { contacts: { is: expect.any(Object) } }] }],
    });
  });

  it('inclusión de segmentos requiere contacto en conversaciones', () => {
    expect(withAccess(scope({ segmentInclude: [vip] }), conversationAccessWhere)).toEqual({
      whatsapp_line_id: { in: [] },
      contacts: { is: expect.any(Object) },
    });
  });

  it('catálogo: deja solo los incluidos y quita los excluidos', () => {
    const items = [{ id: 1 }, { id: 2 }, { id: 3 }];
    expect(
      withAccess(scope({ segmentInclude: [vip, moroso] }), () =>
        filterSegmentsByAccess(items),
      ),
    ).toEqual([{ id: 1 }, { id: 2 }]);
    expect(
      withAccess(scope({ segmentExclude: [moroso] }), () =>
        filterSegmentsByAccess(items),
      ),
    ).toEqual([{ id: 1 }, { id: 3 }]);
  });

  describe('filtro de reporte por segmento', () => {
    // Mismo slug en dos categorías: 'prueba' de CA (id 10) y de EP (id 11).
    const pruebaCa: SegmentAccessRef = { id: 10, slug: 'prueba', programId: 1 };
    const pruebaEp: SegmentAccessRef = { id: 11, slug: 'prueba', programId: 2 };
    const build = (access: BusinessAccessScope | undefined) =>
      withAccess(access, () =>
        contactHasGrantedSegmentSql(Prisma.raw('c.id'), ['prueba']),
      );

    it('sin ACL filtra por slug como antes, sin unir definiciones', () => {
      for (const access of [undefined, scope({})]) {
        const sql = build(access);
        expect(sql.text).not.toContain('segment_definitions');
        expect(sql.values).toEqual([['prueba']]);
      }
    });

    it('include: solo cuenta la definición concedida, no el slug de otra categoría', () => {
      const sql = build(scope({ segmentInclude: [pruebaCa] }));
      expect(sql.text).toContain('JOIN segment_definitions sdf');
      expect(sql.text).toContain('sdf.program_id IS NOT DISTINCT FROM csf.program_id');
      expect(sql.text).toMatch(/sdf\.id IN \(\$2\)/);
      expect(sql.values).toEqual([['prueba'], 10]);
    });

    it('exclude: excluir una categoría no bloquea el mismo slug en la otra', () => {
      const sql = build(scope({ segmentExclude: [pruebaEp] }));
      expect(sql.text).toMatch(/sdf\.id NOT IN \(\$2\)/);
      expect(sql.values).toEqual([['prueba'], 11]);
    });
  });

  it('"sin segmento" solo es visible si no hay segmentos incluidos', () => {
    expect(
      withAccess(scope({ segmentExclude: [moroso] }), segmentNoneAllowedByAccess),
    ).toBe(true);
    expect(
      withAccess(scope({ segmentInclude: [vip] }), segmentNoneAllowedByAccess),
    ).toBe(false);
    expect(
      withAccess(scope({ segmentInclude: [vip] }), hasSegmentIncludeAcl),
    ).toBe(true);
  });

  it('contacto: necesita un incluido y ningún excluido', () => {
    const access = scope({ segmentInclude: [vip], segmentExclude: [moroso] });
    expect(
      withAccess(access, () => contactSegmentsAllowedByAccess([vip.id])),
    ).toBe(true);
    expect(withAccess(access, () => contactSegmentsAllowedByAccess([]))).toBe(
      false,
    );
    expect(
      withAccess(access, () =>
        contactSegmentsAllowedByAccess([vip.id, moroso.id]),
      ),
    ).toBe(false);
  });

  describe('filtro Prisma de contactos', () => {
    it('sin scope o sin ACL de segmentos no añade nada', () => {
      expect(withAccess(undefined, segmentAccessContactWhere)).toBeUndefined();
      expect(withAccess(scope({}), segmentAccessContactWhere)).toBeUndefined();
    });

    it('include: exige un segmento concedido de la misma área', () => {
      expect(
        withAccess(scope({ segmentInclude: [vip] }), segmentAccessContactWhere),
      ).toEqual({
        contact_segments: {
          some: {
            OR: [{ business_area_id: 1, segment_slug: 'vip', program_id: null }],
          },
        },
      });
    });

    it('include + exclude: combina ambos con AND', () => {
      expect(
        withAccess(
          scope({ segmentInclude: [vip], segmentExclude: [moroso] }),
          segmentAccessContactWhere,
        ),
      ).toEqual({
        AND: [
          {
            contact_segments: {
              some: {
                OR: [{ business_area_id: 1, segment_slug: 'vip', program_id: null }],
              },
            },
          },
          {
            NOT: {
              contact_segments: {
                some: {
                  OR: [
                    { business_area_id: 1, segment_slug: 'moroso', program_id: null },
                  ],
                },
              },
            },
          },
        ],
      });
    });
  });

  describe('fragmento SQL de bitácoras', () => {
    const expr = '(meta->>\'contact_id\')::int';

    it('sin scope o sin ACL de segmentos no añade nada', () => {
      expect(withAccess(undefined, () => auditContactSegmentAccessSql(expr))).toBe('');
      expect(withAccess(scope({}), () => auditContactSegmentAccessSql(expr))).toBe('');
    });

    it('include genera EXISTS con los ids concedidos', () => {
      const sql = withAccess(scope({ segmentInclude: [vip, otro] }), () =>
        auditContactSegmentAccessSql(expr),
      );
      expect(sql.startsWith(' AND (')).toBe(true);
      expect(sql).toContain('EXISTS (');
      expect(sql).not.toContain('NOT EXISTS');
      expect(sql).toContain('access_sd.id IN (1,3)');
      expect(sql).toContain(`access_cs.contact_id = (${expr})`);
    });

    it('exclude genera NOT EXISTS con los ids excluidos', () => {
      const sql = withAccess(scope({ segmentExclude: [moroso] }), () =>
        auditContactSegmentAccessSql(expr),
      );
      expect(sql).toContain('NOT EXISTS (');
      expect(sql).toContain('access_sdx.id IN (2)');
      expect(sql).not.toContain('access_sd.id IN');
    });

    it('include + exclude van unidos con AND', () => {
      const sql = withAccess(
        scope({ segmentInclude: [vip], segmentExclude: [moroso] }),
        () => auditContactSegmentAccessSql(expr),
      );
      expect(sql).toMatch(/EXISTS \([\s\S]*\) AND NOT EXISTS \(/);
    });
  });
});
