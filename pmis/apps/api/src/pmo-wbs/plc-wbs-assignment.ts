/**
 * PLC <-> WBS binding contract (carrier #3873, WBS/Sequence owner).
 *
 * #3873 owns the WBS tree, dependencies and Workflow linking; PLC owns the
 * stage and the project life-cycle copy (#3916). This module is only the
 * binding between them: a task or milestone binds to exactly one stage of
 * its own project copy and exactly one WBS package of the same project.
 * There is no second WBS editor and no parallel tree; the SQL doors
 * enforce the same checks server-side against the stored rows.
 *
 * Operational go-live and technical acceptance are different milestones;
 * neither substitutes for the other in evidence, decision or indicators.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message: string): never {
  throw new Error(`plc wbs assignment: ${message}`);
}

export interface PlcWbsNodeRef {
  id: string;
  /** Project that owns this WBS package, read server-side. */
  projectId: string;
  code: string;
  /** Stage code of the project copy this package is planned under, if set. */
  stageCode?: string | null;
}

export interface PlcTaskAssignment {
  projectId: string;
  stageCode: string;
  wbsPackageId: string;
  kind: 'task' | 'milestone';
  milestoneKind?: 'operational_go_live' | 'technical_acceptance' | 'other';
}

/**
 * Validate one assignment against the project copy's stage list and the
 * WBS package's owning project. A task of another project, a package of
 * another project, or a stage outside the frozen copy version is refused
 * (PLC-T18). A package already planned under a different stage is a
 * conflict that stops the save and names both stages; it is never moved
 * silently.
 */
export function validatePlcWbsAssignment(input: {
  projectId: string;
  copyStageCodes: string[];
  lifecycleVersion: number;
  assignment: PlcTaskAssignment;
  wbsPackage: PlcWbsNodeRef;
}): PlcTaskAssignment {
  const a = input.assignment;
  if (!UUID.test(input.projectId)) fail('projectId is a project id');
  if (a.projectId !== input.projectId) fail('assignment belongs to another project');
  if (!UUID.test(a.wbsPackageId) || a.wbsPackageId !== input.wbsPackage.id) {
    fail('wbsPackageId names the WBS package being bound');
  }
  if (input.wbsPackage.projectId !== input.projectId) {
    fail('WBS package belongs to another project; cross-project assignment is refused');
  }
  if (!input.copyStageCodes.includes(a.stageCode)) {
    fail(`stage ${a.stageCode} is not a stage of this project copy v${input.lifecycleVersion}`);
  }
  if (input.wbsPackage.stageCode && input.wbsPackage.stageCode !== a.stageCode) {
    fail(
      `WBS package ${input.wbsPackage.code} is planned under stage ${input.wbsPackage.stageCode}, not ${a.stageCode}; conflict stops the save`,
    );
  }
  if (a.kind === 'milestone' && !a.milestoneKind) {
    fail('a milestone names its kind (operational go-live is not technical acceptance)');
  }
  return a;
}

/** One stage, one package: a second binding for the same record is refused. */
export function assertSinglePlcBinding(existing: PlcTaskAssignment[], next: PlcTaskAssignment): void {
  const clash = existing.find(
    (e) => e.kind === next.kind && (e.stageCode !== next.stageCode || e.wbsPackageId !== next.wbsPackageId),
  );
  if (clash) {
    fail(
      `record already bound to stage ${clash.stageCode} / package ${clash.wbsPackageId}; one stage and one WBS package only`,
    );
  }
}
