/** FEAT-08 spectrum, station licences and emission rules (pure; SQL mirrors). */

export interface LicenceWindow {
  state: string;
  valid_from: string;
  valid_to: string;
}

export function licenceValidOn(licence: LicenceWindow, day: string): boolean {
  return (
    licence.state === 'active' &&
    licence.valid_from <= day &&
    licence.valid_to >= day
  );
}

export interface SpectrumCheck {
  valid: boolean;
  missing: Array<{ record: string; detail: string }>;
}

/** The check names every missing record; block mode refuses On-Air. */
export function onAirGate(
  check: SpectrumCheck,
  gateMode: 'warn' | 'block',
): { allowed: boolean; refusal: string | null; warnings: string[] } {
  const names = check.missing.map((m) => `${m.record} (${m.detail})`);
  if (!check.valid && gateMode === 'block') {
    return {
      allowed: false,
      refusal: `On-Air refused: missing ${names.join('; ')}`,
      warnings: names,
    };
  }
  return { allowed: true, refusal: null, warnings: names };
}

/** A design band outside the licensed range is refused. */
export function bandWithinLicence(
  licence: { band_low_mhz: number; band_high_mhz: number },
  designLowMhz: number,
  designHighMhz: number,
): boolean {
  return (
    designLowMhz >= licence.band_low_mhz &&
    designHighMhz <= licence.band_high_mhz &&
    designHighMhz > designLowMhz
  );
}

/** Expiry radar bucket: 30, 90 or 180 days; null when beyond the radar. */
export function expiryBucket(daysLeft: number): 30 | 90 | 180 | null {
  if (daysLeft <= 30) return 30;
  if (daysLeft <= 90) return 90;
  if (daysLeft <= 180) return 180;
  return null;
}

/** Changed power or antenna height asks for a new emission assessment. */
export function reassessmentDue(
  before: { power_w: number | null; antenna_height_m: number | null },
  after: { power_w: number | null; antenna_height_m: number | null },
): boolean {
  return (
    before.power_w !== after.power_w ||
    before.antenna_height_m !== after.antenna_height_m
  );
}
