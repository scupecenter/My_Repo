/** 0.15.1376 (grid Excel b3): the visible columns the totals row asks the server for - the number-typed fields.
 * XL-6 e2: a computed column totals like the number it stores (the server's whitelist is the stored field_type). */
export const TOTAL_TYPES = ['number', 'currency', 'percentage', 'computed'];

export function totalColCodes(cols: { id: string }[], fields: { code: string; type: string }[]): string[] {
  return cols
    .filter((c) => c.id.startsWith('f:'))
    .map((c) => c.id.slice(2))
    .filter((code) => fields.some((x) => x.code === code && TOTAL_TYPES.includes(x.type)));
}
