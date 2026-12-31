import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  blockedReasons, bookingKinds, canAccept, evaluateCandidates,
  type DispatchCandidate,
} from '../src/gis/field-dispatch';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312320_feat26_field_dispatch.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312320_feat26_field_dispatch/migration.sql'),
  'utf8');

const base: DispatchCandidate = {
  workKind: 'ticket', workId: 'W-1', requiredSkill: 'climbing',
  towerWork: true, teamId: 'T-1', personName: 'Ali',
  skillValidUntil: '2027-12-31', certificateValidUntil: '2027-12-31',
  permitValid: true, accessValid: true, partsReserved: true,
  vehicleId: 'V-1', vehicleLegal: true, weatherOk: true,
  hoursUsed: 2, hoursLimit: 12, travelKm: 20, loadCount: 1,
};

describe('FEAT-26 field dispatch', () => {
  it('accept: expired climbing certificate is never proposed, reason shown', () => {
    const expired = { ...base, certificateValidUntil: '2026-01-01' };
    expect(blockedReasons(expired, '2026-12-31'))
      .toContain('climbing_certificate_expired');
    const [result] = evaluateCandidates([expired], '2026-12-31');
    expect(result?.state).toBe('blocked');
    expect(sql).toContain('climbing_certificate_expired');
  });

  it('accept: accepting one proposal makes all bookings or none', () => {
    expect(bookingKinds()).toEqual(['team', 'vehicle', 'parts', 'permit']);
    expect(canAccept({ state: 'proposed', blockedReasons: [] }, [], 'T-1', 'V-1'))
      .toBe(true);
    expect(canAccept({ state: 'proposed', blockedReasons: [] },
      [{ kind: 'vehicle', ref: 'V-1' }], 'T-1', 'V-1')).toBe(false);
    expect(canAccept(
      { state: 'blocked', blockedReasons: ['permit_missing'] }, [], 'T-1', 'V-1'))
      .toBe(false);
    expect(sql).toContain('all bookings or none');
    expect(sql).toContain("INSERT INTO public.dispatch_bookings");
  });

  it('every block is collected together and clear candidates rank by score', () => {
    const blocked = blockedReasons({
      ...base, permitValid: false, partsReserved: false, vehicleLegal: false,
      weatherOk: false, hoursUsed: 12, accessValid: false,
      skillValidUntil: '2026-01-01',
    }, '2026-12-31');
    expect(blocked).toEqual(expect.arrayContaining([
      'skill_expired:climbing', 'permit_missing', 'access_missing',
      'parts_not_reserved', 'vehicle_not_legal', 'weather_unsafe',
      'hours_limit_reached',
    ]));
    const ranked = evaluateCandidates(
      [{ ...base, travelKm: 80 }, { ...base, personName: 'Omar', travelKm: 5 }],
      '2026-12-31');
    expect(ranked[0]?.candidate.personName).toBe('Omar');
    expect(ranked[0]?.state).toBe('proposed');
  });

  it('migration+mirror identical; runs, proposals, bookings, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'dispatch_runs', 'dispatch_candidates', 'dispatch_proposals',
      'dispatch_bookings', 'dispatch_blocked_reasons', 'dispatch_evaluate',
      'dispatch_proposal_accept', 'dispatch.auto', '"enabled":false',
      'DISPATCHER', 'OM_MANAGER', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});
