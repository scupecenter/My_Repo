/**
 * The one pure-rules guard set (jscpd wave 3): fail with the module's
 * own prefix, require a non-blank string, and parse an ISO instant,
 * exactly as each rules module did inline.
 */
export function makeRuleGuards(prefix: string): {
  fail: (message: string) => never;
  req: (value: string | null | undefined, label: string) => string;
  iso: (value: string, label: string) => number;
} {
  function fail(message: string): never {
    throw new Error(`${prefix}: ${message}`);
  }
  function req(value: string | null | undefined, label: string): string {
    if (!value || !value.trim()) fail(`${label} is required`);
    return value;
  }
  function iso(value: string, label: string): number {
    const t = Date.parse(value);
    if (Number.isNaN(t)) fail(`${label} must be an ISO instant`);
    return t;
  }
  return { fail, req, iso };
}
