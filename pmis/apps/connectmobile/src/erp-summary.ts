/**
 * ERP sync on Mobile (#3336, packages 19/20/21/22/31/47): the compact card
 * reads GET /integrations/erp/mobile-summary — counts only (items, entity
 * records, dead letters, outbox pending), never a record payload and never
 * a credential. The door itself needs admin.settings view on the server;
 * this client only shapes what the server already authorised.
 */
export const ERP_MOBILE_SUMMARY_PATH = '/integrations/erp/mobile-summary';

export interface ErpMobileSummary {
  kind: 'erp';
  enabled: boolean;
  provider: string;
  items: number;
  entities: { entity: string; count: number }[];
  entity_records: number;
  dead_letters: number;
  outbox_pending: number;
}

export interface ErpMobileSummaryCard {
  visible: boolean;
  provider: string;
  items: number;
  entityRecords: number;
  deadLetters: number;
  outboxPending: number;
  entities: { entity: string; count: number }[];
}

const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0;

/** Shape the server summary into the Mobile card; anything malformed hides. */
export function erpMobileSummaryCard(raw: unknown): ErpMobileSummaryCard {
  const r = (raw ?? {}) as Partial<ErpMobileSummary>;
  const entities = Array.isArray(r.entities)
    ? r.entities
        .filter((e): e is { entity: string; count: number } =>
          !!e && typeof e.entity === 'string' && e.entity.length > 0)
        .map((e) => ({ entity: e.entity, count: num(e.count) }))
    : [];
  return {
    visible: r.kind === 'erp' && r.enabled === true,
    provider: typeof r.provider === 'string' && r.provider ? r.provider : 'generic',
    items: num(r.items),
    entityRecords: num(r.entity_records) || entities.reduce((n, e) => n + e.count, 0),
    deadLetters: num(r.dead_letters),
    outboxPending: num(r.outbox_pending),
    entities,
  };
}

/** One authorised read of the ERP mobile summary through the app transport. */
export async function fetchErpMobileSummary(
  get: (path: string) => Promise<unknown>,
): Promise<ErpMobileSummaryCard> {
  return erpMobileSummaryCard(await get(ERP_MOBILE_SUMMARY_PATH));
}
