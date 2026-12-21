/**
 * Project Life Cycle (PLC) template/reference wiring — carrier #3916.
 *
 * PLC-001..PLC-016: the numbered life-cycle reference, the default
 * six-stage telecom template and the per-project copy of it. The pure
 * rules already live in plc-core.ts and plc-foundation-rules.ts in this
 * carrier; this module composes them into the surface the API serves,
 * so the reference is readable and previewable instead of rule-only.
 *
 * PLC owns exactly the template/version and the project copy (stage +
 * version). It consumes the existing engines and never duplicates
 * them: gate decisions stay on the merged gate engine, quorum on the
 * merged policy engine, WBS/Sequence/Workflow in #3873, finance and
 * tolerance in #3914, change/closure in #3915, risk in #3869 and
 * notifications centralised in #3889 (PLC-001, Instinct binding
 * notes 2026-12-14). No parallel engine, no second decision
 * calculator, no new table, migration or permission key.
 *
 * Compute-only: every function here decides and builds records, it
 * writes nothing. A preview never publishes, activates, approves or
 * writes a project; the stored template/copy doors and the web and
 * mobile surfaces are the following waves in this same carrier.
 * AI/Ask stays proposal + diff + draft only and external data stays
 * governed read; no write outside the system in the first release.
 * No completion claim: PLC acceptance stays 0/72, PLC 0/140 complete.
 */
import {
  PLC_TELECOM_TEMPLATE,
  createPlcDraftCopy,
  plcFingerprint,
  previewPlcCopy,
  submitPlcCopy,
  type PlcProjectCopy,
  type PlcSiteHubList,
  type PlcSettingValue,
  type PlcStage,
  type PlcTemplate,
} from './plc-core';
import {
  PLC_CONCEPT_KINDS,
  PLC_TEMPLATE_SECTIONS,
  assertPlcConceptKind,
  assertPlcCopyCustomisation,
  assertPlcPlanScopeUnit,
  assertPlcPracticeReference,
  assertPlcTemplateComplete,
  assertPlcTemplatePreview,
  assertPlcTemplateTransition,
  buildPlcTemplateVersion,
  planPlcVersionMigration,
  plcTemplateSelectableForNewProject,
  type PlcCopyCustomisation,
  type PlcPlanScopeUnit,
  type PlcPracticeReference,
  type PlcTemplateState,
  type PlcTemplateVersionEdit,
  type PlcVersionMigration,
} from './plc-foundation-rules';

function fail(message: string): never {
  throw new Error(`plc template: ${message}`);
}

export const PLC_TEMPLATE_ITEMS = [
  'PLC-001', 'PLC-002', 'PLC-003', 'PLC-004', 'PLC-005', 'PLC-006',
  'PLC-007', 'PLC-008', 'PLC-009', 'PLC-010', 'PLC-011', 'PLC-012',
  'PLC-013', 'PLC-014', 'PLC-015', 'PLC-016',
] as const;

/** PLC-006: template states; approval and publishing are separate. */
const PLC_TEMPLATE_STATES: PlcTemplateState[] = [
  'draft', 'in_review', 'approved_unpublished', 'published',
  'suspended_for_new', 'archived',
];

/**
 * PLC-005: operational go-live and technical acceptance are different
 * milestones. Neither substitutes for the other in evidence, decision
 * or indicators, so each carries its own evidence key, decision and
 * indicator and a satisfied one never satisfies the other.
 */
const PLC_DISTINCT_MILESTONES = [
  {
    code: 'operational_go_live',
    nameEn: 'Operational go-live',
    nameAr: 'التشغيل الفعلي',
    evidenceKey: 'operational_go_live',
    substitutesFor: [] as string[],
  },
  {
    code: 'technical_acceptance',
    nameEn: 'Technical acceptance',
    nameAr: 'القبول الفني',
    evidenceKey: 'technical_acceptance',
    substitutesFor: [] as string[],
  },
] as const;

export function assertPlcMilestoneNotSubstitute(input: {
  satisfiedMilestone: string;
  claimedMilestone: string;
}): void {
  const codes = PLC_DISTINCT_MILESTONES.map((m) => m.code) as string[];
  if (!codes.includes(input.satisfiedMilestone) || !codes.includes(input.claimedMilestone)) {
    fail(`unknown milestone in ${input.satisfiedMilestone} -> ${input.claimedMilestone} (PLC-005)`);
  }
  if (input.satisfiedMilestone !== input.claimedMilestone) {
    fail(
      `${input.satisfiedMilestone} never substitutes for ${input.claimedMilestone} ` +
        'in evidence, decision or indicators (PLC-005)',
    );
  }
}

/**
 * PLC-001..PLC-008: the one numbered reference. Adaptable practice is
 * labelled as practice only (PLC-003); the telecom template is not
 * attributed to PMI/PMBOK or PRINCE2 and process groups are not
 * stages. Only a published template is selectable for a new project.
 */
export function plcTemplateCatalogue() {
  const stages = PLC_TELECOM_TEMPLATE.map((s) => ({ ...s }));
  return {
    items: [...PLC_TEMPLATE_ITEMS],
    reference: {
      owner: 'plc_template_and_project_copy_only',
      consumes: [
        'gate_decisions', 'quorum_policy', 'wbs_sequence_workflow',
        'finance_tolerance', 'change_closure', 'risk_issue',
        'central_notifications', 'permissions',
      ],
      parallelEngine: false,
      secondDecisionCalculator: false,
    },
    concepts: { ...PLC_CONCEPT_KINDS },
    practiceReferences: [
      { source: 'pmi_pmbok', use: 'adaptable_practice_only', claimsComplianceOrCertification: false },
      { source: 'prince2', use: 'adaptable_practice_only', claimsComplianceOrCertification: false },
      { source: 'telecom_template', use: 'default_template', attributedToPracticeSource: false },
    ],
    defaultTemplate: {
      code: 'telecom_default',
      version: 1,
      state: 'published' as PlcTemplateState,
      selectableForNewProject: plcTemplateSelectableForNewProject('published'),
      stages,
      distinctMilestones: PLC_DISTINCT_MILESTONES.map((m) => ({ ...m })),
      sections: [...PLC_TEMPLATE_SECTIONS],
      fingerprint: plcFingerprint({ code: 'telecom_default', version: 1, stages }),
    },
    templateStates: PLC_TEMPLATE_STATES.map((state) => ({
      state,
      selectableForNewProject: plcTemplateSelectableForNewProject(state),
    })),
    writes: false,
  };
}

export interface PlcTemplatePreviewInput {
  operation: 'preview' | 'copy' | 'import' | 'export';
  checksumVerified: boolean;
  autoPublish: boolean;
  autoActivate: boolean;
  /** Sections the candidate template carries; checked when supplied. */
  sections?: Record<string, unknown>;
  practice?: PlcPracticeReference;
  conceptChecks?: { kind: string; usedAs: string }[];
  /** A proposed edit of a published template (PLC-007). */
  versionEdit?: PlcTemplateVersionEdit;
  /** A proposed template state move (PLC-006). */
  transition?: { from: PlcTemplateState; to: PlcTemplateState };
  milestoneClaim?: { satisfiedMilestone: string; claimedMilestone: string };
}

/**
 * PLC-009 (+ PLC-002/003/005/006/007/008 guards): preview the default
 * template before selection in list, timeline and tree views.
 * Copy/import/export is checksum-verified and never publishes or
 * activates automatically; a published template is never edited in
 * place — an edit builds the next version with a diff preview.
 */
export function plcTemplatePreview(input: PlcTemplatePreviewInput) {
  assertPlcTemplatePreview({
    views: ['list', 'timeline', 'tree'],
    operation: input.operation,
    checksumVerified: input.checksumVerified,
    autoPublish: input.autoPublish,
    autoActivate: input.autoActivate,
  });
  for (const check of input.conceptChecks ?? []) {
    assertPlcConceptKind(check.kind, check.usedAs);
  }
  if (input.practice) assertPlcPracticeReference(input.practice);
  if (input.milestoneClaim) assertPlcMilestoneNotSubstitute(input.milestoneClaim);
  if (input.transition) assertPlcTemplateTransition(input.transition.from, input.transition.to);
  const sections = input.sections ? assertPlcTemplateComplete(input.sections) : [...PLC_TEMPLATE_SECTIONS];
  const nextVersion = input.versionEdit ? buildPlcTemplateVersion(input.versionEdit) : null;
  const stages = PLC_TELECOM_TEMPLATE.map((s, i) => ({ ...s, order: i + 1 }));
  return {
    operation: input.operation,
    views: {
      list: stages,
      timeline: stages.map((s) => ({
        code: s.code, order: s.order, gateKey: s.gateKey, ownerRole: s.ownerRole,
        entryEvidence: s.entryEvidence, exitEvidence: s.exitEvidence,
      })),
      tree: stages.map((s) => ({
        code: s.code,
        children: [
          { kind: 'gate', code: s.gateKey },
          ...s.exitEvidence.map((e) => ({ kind: 'evidence', code: e })),
        ],
      })),
    },
    distinctMilestones: PLC_DISTINCT_MILESTONES.map((m) => ({ ...m })),
    sections,
    nextVersion,
    checksum: plcFingerprint({ code: 'telecom_default', version: 1, stages: PLC_TELECOM_TEMPLATE }),
    publishes: false,
    activates: false,
    writes: false,
  };
}

export interface PlcProjectCopyPreviewInput {
  projectId: string;
  createdBy: string;
  template: PlcTemplate;
  /** Stages of the customised copy; defaults to the template stages. */
  copyStages?: PlcStage[];
  customisation: PlcCopyCustomisation;
  /** Reason per material customisation, kept in the approval pack. */
  materialReasons: Record<string, string>;
  settings: { category: string; values: PlcSettingValue[] }[];
  submittedBy: string;
  submittedAt: string;
  /** The live Site Hub list definition, read server-side by the caller; pinned into the copy at submit/approval. */
  siteHub?: { lists: PlcSiteHubList[]; definitionVersion: number };
  migration?: PlcVersionMigration;
  scopeUnits?: PlcPlanScopeUnit[];
}

/**
 * PLC-010..PLC-016: choosing a template copies it into an independent
 * project copy pinned to its source, version and fingerprint; a later
 * template edit never rewrites a standing project silently. The copy
 * is customised before approval inside locked floors (no mandatory
 * stage/gate/evidence deleted, no quorum/tolerance/governance floor
 * lowered), its diff against the template is shown before submit
 * with a reason for every material customisation, and submit freezes
 * the copy version, the settings matrix and the policy. A material
 * change after approval is a change request in #3915, never a write
 * over the frozen copy. Migration to a newer version is optional,
 * previewed, approved, explicitly mapped and atomic; sites, waves
 * and packages follow the one project plan with no parallel cycle.
 */
export function plcProjectCopyPreview(input: PlcProjectCopyPreviewInput) {
  assertPlcCopyCustomisation(input.customisation);
  const draft = createPlcDraftCopy({
    projectId: input.projectId,
    template: input.template,
    createdBy: input.createdBy,
  });
  const copy: PlcProjectCopy = input.copyStages
    ? {
        ...draft,
        stages: input.copyStages.map((s) => ({
          ...s, entryEvidence: [...s.entryEvidence], exitEvidence: [...s.exitEvidence],
        })),
        fingerprint: plcFingerprint({
          template: input.template.code, version: input.template.version, stages: input.copyStages,
        }),
      }
    : draft;
  const templateCodes = new Map(input.template.stages.map((s) => [s.code, s]));
  for (const stage of input.template.stages) {
    if (stage.mandatory && !copy.stages.some((s) => s.code === stage.code)) {
      fail(`mandatory stage ${stage.code} is never deleted from the project copy (PLC-012)`);
    }
  }
  const diff = previewPlcCopy(input.template, copy);
  const material = [...diff.addedStages, ...diff.removedStages, ...diff.changedStages];
  for (const code of material) {
    if (!input.materialReasons[code]?.trim()) {
      fail(`material customisation of ${code} carries its reason in the approval pack (PLC-013)`);
    }
  }
  void templateCodes;
  const snapshot = submitPlcCopy({
    copy,
    settings: input.settings,
    siteHub: input.siteHub,
    submittedBy: input.submittedBy,
    submittedAt: input.submittedAt,
  });
  const migration = input.migration ? planPlcVersionMigration(input.migration) : null;
  for (const unit of input.scopeUnits ?? []) assertPlcPlanScopeUnit(unit);
  return {
    copy: {
      projectId: copy.projectId,
      templateCode: copy.templateCode,
      lifecycleVersion: copy.lifecycleVersion,
      fingerprint: copy.fingerprint,
      currentStage: copy.currentStage,
      state: copy.state,
      stages: copy.stages,
      independentOfLaterTemplateEdits: true,
    },
    diff: { ...diff, materialReasons: input.materialReasons },
    frozenAtSubmit: {
      lifecycleVersion: snapshot.lifecycleVersion,
      fingerprint: snapshot.fingerprint,
      policy: snapshot.policy,
      siteHub: snapshot.siteHub ?? null,
      submittedBy: snapshot.submittedBy,
      submittedAt: snapshot.submittedAt,
      materialChangeAfterApproval: 'change_request_never_write_over',
    },
    migration,
    scopeUnits: (input.scopeUnits ?? []).map((u) => ({ kind: u.kind, projectId: u.projectId })),
    writes: false,
  };
}
