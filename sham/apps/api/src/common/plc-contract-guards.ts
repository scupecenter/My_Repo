/** The one PLC contract guard pair: require a condition, and a non-empty trimmed string. */
export function req(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
export function nonEmpty(v: string | undefined | null, msg: string): string {
  req(typeof v === 'string' && v.trim().length > 0, msg);
  return (v as string).trim();
}
