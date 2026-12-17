/**
 * The one pure-rules guard set (jscpd wave 3): fail with the module's
 * own prefix, require a non-blank string, and parse an ISO instant,
 * exactly as each rules module did inline.
 */
export function makeRuleGuards(prefix: string): {
  fail: (message: string) => never;
  req: (value: string | null | undefined, label: string) => string;
  reqTrim: (value: string | null | undefined, label: string) => string;
  reqList: (values: string[], label: string) => string[];
  iso: (value: string, label: string) => number;
} {
  function fail(message: string): never {
    throw new Error(`${prefix}: ${message}`);
  }
  function req(value: string | null | undefined, label: string): string {
    if (!value || !value.trim()) fail(`${label} is required`);
    return value;
  }
  function reqTrim(value: string | null | undefined, label: string): string {
    if (!value || !value.trim()) fail(`${label} is required`);
    return value.trim();
  }
  function reqList(values: string[], label: string): string[] {
    const clean = values.map((v) => v.trim()).filter(Boolean);
    if (!clean.length) fail(`${label} needs at least one entry`);
    return clean;
  }
  function iso(value: string, label: string): number {
    const t = Date.parse(value);
    if (Number.isNaN(t)) fail(`${label} must be an ISO instant`);
    return t;
  }
  return { fail, req, reqTrim, reqList, iso };
}

/**
 * The one primary-role rule (PRINCE2): one Board Executive, several
 * Sponsors with one primary, one committee chair primary, one primary
 * PM; the primary Sponsor is the Executive and neither delegates to
 * themselves as PM. Returns the three primaries for the caller.
 */
export function assertPrimaryRoles<A extends { userId: string; role: string; isPrimary?: boolean }>(
  assignments: A[],
  fail: (message: string) => never,
): { executive: A | undefined; sponsor: A | undefined; pm: A | undefined } {
  const primaries = (role: string) =>
    assignments.filter((a) => a.role === role && a.isPrimary);
  if (primaries('executive').length > 1) fail('one Board Executive per project (PRINCE2)');
  if (primaries('sponsor').length > 1) fail('several Sponsors, one primary');
  if (primaries('committee_chair').length > 1) fail('one committee chair primary');
  if (primaries('project_manager').length > 1) fail('one primary PM per project');
  const executive = primaries('executive')[0];
  const sponsor = primaries('sponsor')[0];
  const pm = primaries('project_manager')[0];
  if (executive && sponsor && executive.userId !== sponsor.userId) {
    fail('the primary Sponsor is the Executive');
  }
  if (executive && pm && executive.userId === pm.userId) {
    fail('the Executive delegates to the PM; they are never the same person');
  }
  if (sponsor && pm && sponsor.userId === pm.userId) {
    fail('the Sponsor signs the Charter and delegates; the PM is another person');
  }
  return { executive, sponsor, pm };
}
