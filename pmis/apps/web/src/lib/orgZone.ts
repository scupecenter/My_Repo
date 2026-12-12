/** The organisation time zone (setting calc.timezone, contract 0.15.2773). The shell sets it once the signed-in user's settings load; until then, and when the name is unknown, the default applies. */
export const ORG_ZONE_DEFAULT = 'Africa/Tripoli';
let zone = ORG_ZONE_DEFAULT;

export const getOrgZone = (): string => zone;

export function setOrgZone(name: string | null | undefined): void {
  if (!name) { zone = ORG_ZONE_DEFAULT; return; }
  try { new Intl.DateTimeFormat('en-CA', { timeZone: name }); zone = name; } catch { zone = ORG_ZONE_DEFAULT; }
}
