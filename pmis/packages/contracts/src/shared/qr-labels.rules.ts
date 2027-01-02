/**
 * QR labels (Master item 178, migration 999685): the pure rules shared by the API doors.
 * The database decides rights, project scope and token state; these rules only shape
 * what may be printed and how a scanned value is read. Price and sensitive fields are
 * never label content: a label carries the code and, when the setting allows, the name.
 */

export const QR_ENTITY_TYPES = [
  'site',
  'warehouse_lot',
  'warehouse_serial',
  'tools_equipment',
  'vehicle',
  'as_built',
  'deliverables',
  'asset',
] as const;
type QrEntityType = (typeof QR_ENTITY_TYPES)[number];

export const QR_LABEL_SIZES = ['small', 'medium', 'large', 'thermal_58', 'thermal_80'] as const;
type QrLabelSize = (typeof QR_LABEL_SIZES)[number];

export const QR_PRINT_FORMATS = ['sheet', 'pdf', 'thermal_58', 'thermal_80'] as const;
export type QrPrintFormat = (typeof QR_PRINT_FORMATS)[number];

/** Fields that must never reach a printed label, whatever a caller sends. */
const QR_FORBIDDEN_LABEL_FIELDS = [
  'price', 'unit_price', 'amount', 'cost', 'total', 'currency', 'salary', 'phone',
  'email', 'national_id', 'iban', 'secret', 'token_hash', 'password',
] as const;

export interface QrLabelPrint {
  id: string;
  entity_type: QrEntityType;
  entity_id: string;
  code: string;
  name?: string | null;
  name_ar?: string | null;
  project_id?: string | null;
  status: 'active' | 'revoked';
  generation: number;
  label_size: QrLabelSize;
  include_name: boolean;
  scan_path: string | null;
  target_path: string;
}

/**
 * The only fields a printed label may carry, named once and checked against
 * QrLabelPrint at compile time so a renamed field cannot silently drift
 * between the print shape and this allow-list.
 */
const PRINTABLE_LABEL_KEYS = [
  'id',
  'entity_type',
  'entity_id',
  'code',
  'name',
  'name_ar',
  'project_id',
  'status',
  'generation',
  'label_size',
  'include_name',
  'scan_path',
  'target_path',
] as const satisfies readonly (keyof QrLabelPrint)[];

/** Keep only printable label fields; anything sensitive a door might add is dropped here. */
export function printableLabel(raw: Record<string, unknown>): QrLabelPrint {
  const out: Record<string, unknown> = {};
  for (const k of PRINTABLE_LABEL_KEYS) {
    if (k in raw) out[k] = raw[k];
  }
  if (out.include_name !== true) {
    out.name = null;
    out.name_ar = null;
  }
  return out as unknown as QrLabelPrint;
}

/** True when a payload carries a forbidden label field (used by tests and the print door). */
export function hasForbiddenLabelField(raw: Record<string, unknown>): boolean {
  return QR_FORBIDDEN_LABEL_FIELDS.some((f) => f in raw && raw[f] !== null && raw[f] !== undefined);
}

const TOKEN_RE = /^[0-9a-f]{64}$/;

/**
 * Read a scanned value: a full /qr/<token> address, a bare token, or anything else
 * (null). The token alone grants nothing; resolve re-checks auth, project and rights.
 */
export function scanTarget(value: string): { token: string } | null {
  const v = value.trim();
  if (TOKEN_RE.test(v)) return { token: v };
  const m = v.match(/\/qr\/([0-9a-f]{64})(?:[?#].*)?$/);
  return m ? { token: m[1]! } : null;
}

/** Thermal page width in millimetres for a print format, null for sheet/PDF (A4). */
export function thermalWidthMm(format: QrPrintFormat): number | null {
  if (format === 'thermal_58') return 58;
  if (format === 'thermal_80') return 80;
  return null;
}
