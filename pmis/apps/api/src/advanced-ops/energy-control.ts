/** FEAT-11 energy and fuel control rules (pure; SQL door mirrors them). */

export function levelRiseLitres(
  levelBeforePct: number,
  levelAfterPct: number,
  tankCapacityLitres: number,
): number {
  return ((levelAfterPct - levelBeforePct) / 100) * tankCapacityLitres;
}

/** A delivery of 500 L with a level rise worth 400 L opens one anomaly. */
export function deliveryAnomaly(
  litresReceived: number,
  riseLitres: number,
  tolerancePct = 5,
): { anomaly: boolean; shortfall: number; lossPct: number } {
  const shortfall = litresReceived - riseLitres;
  return {
    anomaly: litresReceived > 0 && riseLitres < litresReceived * (1 - tolerancePct / 100),
    shortfall,
    lossPct: litresReceived > 0 ? (100 * shortfall) / litresReceived : 0,
  };
}

/** Expected burn from generator running hours against the tank drop. */
export function consumptionAnomaly(
  generatorHours: number,
  litresPerHour: number,
  levelDropLitres: number,
  tolerancePct = 5,
): boolean {
  const expected = generatorHours * litresPerHour;
  return expected > 0 && Math.abs(levelDropLitres - expected) > (expected * tolerancePct) / 100;
}

export interface BillKey {
  site_id: string;
  meter_no: string;
  period_start: string;
  period_end: string;
}

/** Same site, meter and period billed twice is a double bill. */
export function isDoubleBill(existing: BillKey[], candidate: BillKey): boolean {
  return existing.some(
    (b) =>
      b.site_id === candidate.site_id &&
      b.meter_no === candidate.meter_no &&
      b.period_start === candidate.period_start &&
      b.period_end === candidate.period_end,
  );
}

/** Bill outside tariff tolerance becomes a dispute. */
export function billDisputed(
  amount: number,
  kwh: number,
  pricePerKwh: number,
  tolerancePct = 10,
): { disputed: boolean; expected: number } {
  const expected = kwh * pricePerKwh;
  return {
    disputed: expected > 0 && Math.abs(amount - expected) > (expected * tolerancePct) / 100,
    expected,
  };
}

export function weakBattery(capacityPct: number, minCapacityPct = 70): boolean {
  return capacityPct < minCapacityPct;
}

/** ESG period equals the sum of the readings. */
export function esgPeriod(readings: {
  diesel_litres: number[];
  grid_kwh: number[];
  solar_kwh: number[];
}): { diesel_litres: number; grid_kwh: number; solar_kwh: number; co2e_kg: number } {
  const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
  const diesel = sum(readings.diesel_litres);
  const grid = sum(readings.grid_kwh);
  return {
    diesel_litres: diesel,
    grid_kwh: grid,
    solar_kwh: sum(readings.solar_kwh),
    co2e_kg: Math.round((diesel * 2.68 + grid * 0.7) * 10) / 10,
  };
}
