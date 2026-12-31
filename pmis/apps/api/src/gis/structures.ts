// FEAT-20: tower and roof capacity record rules. The system records an
// engineer's assessment result; it does not calculate structural safety.
// Adding load beyond the last approved assessment limit is blocked until
// a newer assessment is approved.

export interface StructureLoad {
  id: string; heightM: number; windAreaM2: number; weightKg: number;
  state: 'existing' | 'proposed' | 'removed';
}

export function loadUnits(loads: StructureLoad[]): number {
  return Math.round(loads.filter((l) => l.state !== 'removed')
    .reduce((s, l) => s + l.windAreaM2 * Math.max(1, l.heightM / 10) + l.weightKg / 1000, 0) * 100) / 100;
}

export interface CapacityCheck {
  allowed: boolean; projectedUtilisationPct: number;
  requiresNewAnalysis: boolean; reason: string;
}

export function checkCapacity(input: {
  maxLoadUnits: number; currentLoadUnits: number; addedLoadUnits: number;
  assessmentUtilisationPct: number | null; assessmentValid: boolean;
  limitPct: number;
}): CapacityCheck {
  const projected = input.maxLoadUnits > 0
    ? Math.round((10000 * (input.currentLoadUnits + input.addedLoadUnits))
      / input.maxLoadUnits) / 100
    : 100;
  if (!input.assessmentValid || input.assessmentUtilisationPct === null) {
    return {
      allowed: false, projectedUtilisationPct: projected, requiresNewAnalysis: true,
      reason: 'No valid approved structural assessment; a new analysis is required.',
    };
  }
  if (projected > input.limitPct) {
    return {
      allowed: false, projectedUtilisationPct: projected, requiresNewAnalysis: true,
      reason: 'Projected utilisation is above the limit; blocked until a newer assessment is approved.',
    };
  }
  return {
    allowed: true, projectedUtilisationPct: projected, requiresNewAnalysis: false,
    reason: 'Within the last approved assessment limit.',
  };
}

export function freeHeightBands(
  heightM: number, loads: StructureLoad[], bandM = 5,
): Array<{ fromM: number; toM: number; free: boolean }> {
  const bands = [];
  for (let from = 0; from < heightM; from += bandM) {
    const to = Math.min(heightM, from + bandM);
    bands.push({
      fromM: from, toM: to,
      free: !loads.some((l) => l.state !== 'removed' && l.heightM >= from && l.heightM < to),
    });
  }
  return bands;
}

export function inspectionOverdue(nextDue: string | null, today: string): boolean {
  return nextDue !== null && nextDue < today;
}
