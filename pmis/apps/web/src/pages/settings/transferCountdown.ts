/** C1-11 (migration 10302): the import countdown on the web, the same 10 seconds the server enforces. */
export const TRANSFER_COUNTDOWN_SECONDS = 10;

export function transferCountdownRemaining(validatedAt: string, now: Date = new Date()): number {
  const at = new Date(validatedAt).getTime();
  if (Number.isNaN(at)) return TRANSFER_COUNTDOWN_SECONDS;
  return Math.max(0, TRANSFER_COUNTDOWN_SECONDS - Math.floor((now.getTime() - at) / 1000));
}
