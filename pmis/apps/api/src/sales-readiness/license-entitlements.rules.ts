// License entitlements (migration 9966): pure seat/module/grace rules.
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

/**
 * The licensed feature modules and the route prefixes that belong to them (9968). The global
 * LicenseModuleGuard judges every request through this one central map, so a feature route is
 * gated whether or not its controller remembered a decorator — there is no side path. Core,
 * settings, admin and sales-readiness routes are deliberately absent: existing data, the
 * settings screens and the license import door keep working under any license, and only new
 * use of a licensed feature module is refused. `pmo-integration` is the settings wiring screen
 * backend, so it stays with the settings surfaces. An explicit @LicenseModule decorator on a
 * handler still wins over the map.
 */
const LICENSED_ROUTE_MODULES: ReadonlyArray<readonly [string, string]> = [
  ["pmo", "pmo"],
  ["pmo-baseline", "pmo"],
  ["pmo-business-cases", "pmo"],
  ["pmo-demands", "pmo"],
  ["pmo-features", "pmo"],
  ["pmo-finance", "pmo"],
  ["pmo-funding-scenarios", "pmo"],
  ["pmo-reports", "pmo"],
  ["pmo-wbs", "pmo"],
  ["connect", "connect"],
  ["connect-mobile", "connect"],
];

export function licenseModuleForPath(path: string): string | null {
  const segments = (path.split("?")[0] ?? "").split("/").filter(Boolean);
  // The guard sees the real request path, which carries the global api/v1
  // prefix (app.factory.ts API_PREFIX): strip api and v1 together, or the
  // first segment would read "v1" and no feature route would ever match.
  const rest = segments[0] === "api" && segments[1] === "v1" ? segments.slice(2)
    : segments[0] === "api" ? segments.slice(1) : segments;
  const first = rest[0];
  if (!first) return null;
  for (const [prefix, module] of LICENSED_ROUTE_MODULES) {
    if (first === prefix) return module;
  }
  return null;
}
