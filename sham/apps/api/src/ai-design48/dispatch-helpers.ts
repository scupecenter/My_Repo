import { createHash } from 'node:crypto';

/**
 * One owner for the dispatch body helpers (jscpd wave 3): every
 * ai-design48/governance52/qal22/wbs21 dispatch reads its operation
 * body through these, with the same missing-field and number errors.
 */
export type Body = Record<string, unknown>;

export const str = (b: Body, k: string): string => {
  const v = b[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`);
  return v.trim();
};
export const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
export const optStr = (b: Body, k: string): string | undefined =>
  typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : undefined;
export const csvText = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
export const csv = (b: Body, k: string): string[] => csvText(opt(b, k));
export const bool = (b: Body, k: string): boolean => b[k] === true || b[k] === 'true';
export const num = (b: Body, k: string): number => {
  const v = Number(b[k]);
  if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`);
  return v;
};
export const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
export const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
export const numOrZero = (b: Body, k: string): number =>
  typeof b[k] === 'number' && Number.isFinite(b[k] as number) ? (b[k] as number) : 0;
export const strictBool = (b: Body, k: string): boolean => b[k] === true;
export const listText = (b: Body, k: string): string[] =>
  opt(b, k).split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
export const numbersIn = (text: string): string[] => text.match(/\d+(?:[.,]\d+)?%?/g) ?? [];

/** The dispatch head: find the operation, require its permission, and bind the record saver to its item. */
export function dispatchHead<S extends { item: string; write: boolean }>(
  ops: S[],
  op: string,
  store: {
    require: (ctx: never, item: string, mode: 'edit' | 'view') => void;
    saveRecord: (r: { item: string; kind: string; title: string; payload: Record<string, unknown>; status: string; links: Array<Record<string, unknown>>; dueAt: string | null }) => unknown;
  },
  ctx: never,
): {
  spec: S;
  save: (kind: string, title: string, payload: Record<string, unknown>, status?: string, links?: Array<Record<string, unknown>>, dueAt?: string | null) => unknown;
} {
  const spec = ops.find((o) => (o as { op?: string }).op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  const save = (kind: string, title: string, payload: Record<string, unknown>, status = 'awaiting-approval',
    links: Array<Record<string, unknown>> = [], dueAt: string | null = null) =>
    store.saveRecord({ item: spec.item, kind, title, payload, status, links, dueAt });
  return { spec, save };
}
