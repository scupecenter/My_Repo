/** PLC <-> WBS binding contract (carrier #3873). Pure: no database, no writes. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  assertSinglePlcBinding,
  validatePlcWbsAssignment,
} from '../src/pmo-wbs/plc-wbs-assignment';

const projectId = randomUUID();
const packageId = randomUUID();
const stages = ['intake_feasibility', 'execution_integration', 'test_operate_handover'];
const base = {
  projectId,
  copyStageCodes: stages,
  lifecycleVersion: 1,
  assignment: {
    projectId,
    stageCode: 'execution_integration',
    wbsPackageId: packageId,
    kind: 'task' as const,
  },
  wbsPackage: { id: packageId, projectId, code: '1.2', stageCode: 'execution_integration' },
};

describe('plc wbs assignment', () => {
  it('binds a task to one stage and one same-project WBS package', () => {
    expect(validatePlcWbsAssignment(base).stageCode).toBe('execution_integration');
  });

  it('refuses a WBS package of another project (PLC-T18)', () => {
    expect(() =>
      validatePlcWbsAssignment({
        ...base,
        wbsPackage: { ...base.wbsPackage, projectId: randomUUID() },
      }),
    ).toThrow(/another project/);
  });

  it('refuses a stage outside the frozen copy version', () => {
    expect(() =>
      validatePlcWbsAssignment({
        ...base,
        assignment: { ...base.assignment, stageCode: 'closure_benefits' },
      }),
    ).toThrow(/not a stage of this project copy v1/);
  });

  it('a package planned under another stage is a named conflict, never moved silently', () => {
    expect(() =>
      validatePlcWbsAssignment({
        ...base,
        wbsPackage: { ...base.wbsPackage, stageCode: 'test_operate_handover' },
      }),
    ).toThrow(/planned under stage test_operate_handover, not execution_integration/);
  });

  it('milestone kind is required; go-live is not technical acceptance', () => {
    expect(() =>
      validatePlcWbsAssignment({
        ...base,
        assignment: { ...base.assignment, kind: 'milestone' as const },
      }),
    ).toThrow(/names its kind/);
  });

  it('one stage and one package only: a second different binding is refused', () => {
    expect(() =>
      assertSinglePlcBinding([base.assignment], {
        ...base.assignment,
        stageCode: 'test_operate_handover',
      }),
    ).toThrow(/one stage and one WBS package only/);
  });
});
