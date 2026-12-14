/** PLC change/feasibility rules (carrier #3915). Pure. */
import { describe, expect, it } from 'vitest';
import {
  PLC_CHANGE_IMPACT_DIMENSIONS,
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
});
