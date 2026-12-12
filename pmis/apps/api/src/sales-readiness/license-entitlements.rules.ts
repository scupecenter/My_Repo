// License entitlements (migration 9935): pure seat/module/grace rules.
export function seatState(seatLimit: number | null, seatsUsed: number, enforce: boolean) {
  return {
    seats_remaining: seatLimit === null ? null : Math.max(seatLimit - seatsUsed, 0),
    exceeded: seatLimit !== null && seatsUsed > seatLimit,
    allowed: seatLimit === null || seatsUsed <= seatLimit || !enforce,
  };
}

export function moduleAllowed(modules: string[], module: string, enforce: boolean): boolean {
  const licensed = modules.length === 0 || modules.includes(module);
  return licensed || !enforce;
}

export function inGrace(expiresAt: string | null, graceDays: number, now: Date = new Date()): boolean {
  if (!expiresAt) return false;
  const exp = new Date(expiresAt).getTime();
  return exp < now.getTime() && exp + graceDays * 86400000 >= now.getTime();
}
