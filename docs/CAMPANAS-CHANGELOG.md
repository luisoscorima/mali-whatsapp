# Campañas — changelog

Vigente: [CAMPANAS.md](./CAMPANAS.md).

## 2026-12-23 — Pruebas del costo de campaña (local, sin commit)

- `campaign-pricing.util.spec.ts` pedía usar el cobro que informa Meta por mensaje, algo que nunca se programó: las 2 pruebas fallaban siempre. Ahora comprueban lo que hace el panel: entregados por la tarifa de lista según categoría y fecha. El cálculo no cambia.

## 2026-10 — Audiencia por categoría

- Filtro `category=` / `campaign_payload.categories`; reintentos no reconstruyen audiencia.
