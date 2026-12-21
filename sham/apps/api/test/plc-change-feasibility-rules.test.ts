/** PLC change/feasibility rules (carrier #3915). Pure. */
import { describe, expect, it } from 'vitest';
import {
  PLC_CHANGE_IMPACT_DIMENSIONS,
  PLC_CHANGE_SETTINGS_DEFAULTS,
  assessPlcChangeFeasibility,
  plcChangeSettingsFromStored,
  approvePlcChange,
  assertPlcChangeRequest,
  assertPlcGateFeasibilityReview,
  assertPlcMandatoryGateFeasibility,
  type PlcChangeRequest,
} from '../src/pmo-features/plc-change-feasibility-rules';

const change: PlcChangeRequest = {
  id: 'cr1', projectId: 'p1', title: 'add site', reason: 'coverage',
  requestedBy: 'pm',
  impacts: Object.fromEntries(
    PLC_CHANGE_IMPACT_DIMENSIONS.map((dimension) => [dimension, `${dimension} assessed`]),
  ),
};

describe('plc change and feasibility', () => {
  it('PLC-072 every impact dimension is assessed before approval', () => {
    expect(assertPlcChangeRequest(change).id).toBe('cr1');
    expect(() => assertPlcChangeRequest({
      ...change, impacts: { scope: 'assessed' },
    })).toThrow(/assesses impact on: feasibility/);
  });
  it('PLC-072 approval creates a new baseline and keeps the previous', () => {
    expect(approvePlcChange({
      change, approved: true, approverId: 'board', currentBaselineVersion: 3,
      previousBaselineRetained: true, writesOverPreviousBaseline: false,
    })).toEqual({ newBaselineVersion: 4, previousBaselineVersion: 3 });
    expect(() => approvePlcChange({
      change, approved: true, approverId: 'pm', currentBaselineVersion: 3,
      previousBaselineRetained: true, writesOverPreviousBaseline: false,
    })).toThrow(/never approves their own/);
    expect(() => approvePlcChange({
      change, approved: true, approverId: 'board', currentBaselineVersion: 3,
      previousBaselineRetained: false, writesOverPreviousBaseline: true,
    })).toThrow(/keeps the previous/);
  });
  it('PLC-073 mandatory gate feasibility uses an updated rationale', () => {
    const review = {
      gateKey: 'planning_gate', gateMandatory: true, verdict: 'continue' as const,
      updatedRationale: 'demand confirmed, cost within tolerance at planning gate',
      initialRationale: 'initial demand estimate',
      reviewedBy: 'pmo', evidenceRefs: ['feasibility-v2'],
    };
    expect(assertPlcGateFeasibilityReview(review).verdict).toBe('continue');
    expect(() => assertPlcGateFeasibilityReview({
      ...review, updatedRationale: review.initialRationale,
    })).toThrow(/never a copy/);
    expect(() => assertPlcMandatoryGateFeasibility({
      gateMandatory: true, review: null,
    })).toThrow(/every mandatory gate/);
    expect(assertPlcMandatoryGateFeasibility({
      gateMandatory: true, review: { ...review, verdict: 'stop' },
    })).toEqual({ verdict: 'stop', gateMayProceed: false });
  });
  it('PLC-072/073 stored-settings assess is compute-only and refuses closed', () => {
    const input = {
      change, approved: true, approverId: 'board', currentBaselineVersion: 3,
      previousBaselineRetained: true, writesOverPreviousBaseline: false,
      gateMandatory: true,
      review: {
        gateKey: 'planning_gate', gateMandatory: true, verdict: 'continue' as const,
        updatedRationale: 'demand confirmed at planning gate',
        initialRationale: 'initial demand estimate',
        reviewedBy: 'pmo', evidenceRefs: ['feasibility-v2'],
      },
    };
    // Off by default and kill switch both refuse closed.
    expect(() => assessPlcChangeFeasibility(PLC_CHANGE_SETTINGS_DEFAULTS, input))
      .toThrow(/disabled in the stored settings/);
    const on = plcChangeSettingsFromStored({ plc_change_enabled: true, plc_kill_switch: true });
    expect(() => assessPlcChangeFeasibility(on, input)).toThrow(/disabled/);
    // A locked guard stored false is never honoured.
    const stored = plcChangeSettingsFromStored({
      plc_change_enabled: true, plc_require_all_impacts: false,
    });
    expect(stored.plc_require_all_impacts).toBe(true);
    expect(assessPlcChangeFeasibility(
      plcChangeSettingsFromStored({ plc_change_enabled: true }), input,
    )).toEqual({
      items: ['PLC-072', 'PLC-073'], changeAssessed: true,
      newBaselineVersion: 4, previousBaselineVersion: 3,
      feasibilityVerdict: 'continue', gateMayProceed: true, writes: false,
    });
    expect(() => assessPlcChangeFeasibility(
      plcChangeSettingsFromStored({ plc_change_enabled: true }),
      { ...input, review: null },
    )).toThrow(/every mandatory gate/);
  });
});
