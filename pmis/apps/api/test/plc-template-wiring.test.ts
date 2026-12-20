/** PLC template/reference wiring (carrier #3916). Pure: no database, no writes. */
import { describe, expect, it } from 'vitest';
import { PLC_TELECOM_TEMPLATE } from '../src/pmo-path/plc-core';
import {
  PLC_TEMPLATE_ITEMS,
  assertPlcMilestoneNotSubstitute,
  plcProjectCopyPreview,
  plcTemplateCatalogue,
  plcTemplatePreview,
} from '../src/pmo-path/plc-template-wiring';

const projectId = '11111111-1111-4111-8111-111111111111';
const creator = '22222222-2222-4222-8222-222222222222';
const submitter = '33333333-3333-4333-8333-333333333333';

const customisation = {
  beforeApproval: true,
  explicitlyPermitted: true,
  addsOptional: [],
  disablesOptional: [],
  reorders: false,
  removesMandatory: [],
  quorum: 2,
  quorumFloor: 2,
  toleranceCap: 10,
  toleranceFloor: 5,
  governanceFloorBreached: false,
};

function copyInput(overrides: Record<string, unknown> = {}) {
  return {
    projectId,
    createdBy: creator,
    template: {
      code: 'telecom_default',
      version: 1,
      status: 'published' as const,
      stages: PLC_TELECOM_TEMPLATE.map((s) => ({ ...s })),
    },
    customisation,
    materialReasons: {},
    settings: [
      {
        category: 'stage_gate_milestone_mandatory',
        values: [{ level: 'system' as const, source: 'system default', value: true, locked: true }],
      },
    ],
    submittedBy: submitter,
    submittedAt: '2026-12-14T10:00:00Z',
    ...overrides,
  };
}

describe('plc template wiring: reference and catalogue', () => {
  it('PLC-001..PLC-008 catalogue is one reference over existing engines', () => {
    const c = plcTemplateCatalogue();
    expect(c.items).toEqual([...PLC_TEMPLATE_ITEMS]);
    expect(c.items).toHaveLength(16);
    expect(c.reference.parallelEngine).toBe(false);
    expect(c.reference.secondDecisionCalculator).toBe(false);
    expect(c.defaultTemplate.stages).toHaveLength(6);
    expect(c.defaultTemplate.selectableForNewProject).toBe(true);
    expect(c.templateStates.filter((s) => s.selectableForNewProject).map((s) => s.state))
      .toEqual(['published']);
    expect(c.writes).toBe(false);
  });

  it('PLC-004 every default stage has entry, exit, evidence, gate and owner', () => {
    for (const s of plcTemplateCatalogue().defaultTemplate.stages) {
      expect(s.entryEvidence.length).toBeGreaterThan(0);
      expect(s.exitEvidence.length).toBeGreaterThan(0);
      expect(s.gateKey).toBeTruthy();
      expect(s.ownerRole).toBeTruthy();
    }
  });

  it('PLC-005 go-live and technical acceptance never substitute', () => {
    expect(() => assertPlcMilestoneNotSubstitute({
      satisfiedMilestone: 'operational_go_live', claimedMilestone: 'technical_acceptance',
    })).toThrow(/never substitutes/);
    expect(() => assertPlcMilestoneNotSubstitute({
      satisfiedMilestone: 'technical_acceptance', claimedMilestone: 'technical_acceptance',
    })).not.toThrow();
  });
});

describe('plc template wiring: preview guards', () => {
  const base = { operation: 'preview' as const, checksumVerified: true, autoPublish: false, autoActivate: false };

  it('PLC-009 preview offers list, timeline and tree and writes nothing', () => {
    const p = plcTemplatePreview(base);
    expect(p.views.list).toHaveLength(6);
    expect(p.views.timeline.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(p.views.tree[0]?.children[0]).toEqual({ kind: 'gate', code: 'feasibility_gate' });
    expect(p.publishes).toBe(false);
    expect(p.activates).toBe(false);
    expect(p.writes).toBe(false);
    expect(p.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('PLC-009 unverified import and auto-publish are refused', () => {
    expect(() => plcTemplatePreview({ ...base, operation: 'import', checksumVerified: false }))
      .toThrow(/checksum-verified/);
    expect(() => plcTemplatePreview({ ...base, operation: 'copy', autoPublish: true }))
      .toThrow(/never publishes or activates/);
  });

  it('PLC-002/003/006/007/008 guards run inside the preview', () => {
    expect(() => plcTemplatePreview({ ...base, conceptChecks: [{ kind: 'stage', usedAs: 'wbs' }] }))
      .toThrow(/not synonyms/);
    expect(() => plcTemplatePreview({
      ...base,
      practice: {
        source: 'prince2', label: 'x', claimsComplianceOrCertification: true,
        processGroupUsedAsStage: false, telecomTemplateAttributedToSource: false,
      },
    })).toThrow(/adaptable practice only/);
    expect(() => plcTemplatePreview({ ...base, transition: { from: 'draft', to: 'published' } }))
      .toThrow(/separate steps/);
    expect(() => plcTemplatePreview({
      ...base,
      versionEdit: {
        currentVersion: 1, currentState: 'published', proposedVersion: 1,
        impactClass: 'minor', changeDescription: 'edit in place', diffPreviewed: true, payload: {},
      },
    })).toThrow(/never edited in place|greater than/);
    const next = plcTemplatePreview({
      ...base,
      versionEdit: {
        currentVersion: 1, currentState: 'published', proposedVersion: 2,
        impactClass: 'major', changeDescription: 'new stage', diffPreviewed: true, payload: { v: 2 },
      },
    });
    expect(next.nextVersion?.version).toBe(2);
    expect(() => plcTemplatePreview({ ...base, sections: { stages: [1] } }))
      .toThrow(/missing sections/);
  });
});

describe('plc template wiring: project copy preview', () => {
  it('PLC-010/013/014 copy is pinned, diffed and frozen at submit', () => {
    const r = plcProjectCopyPreview(copyInput());
    expect(r.copy.templateCode).toBe('telecom_default');
    expect(r.copy.lifecycleVersion).toBe(1);
    expect(r.copy.independentOfLaterTemplateEdits).toBe(true);
    expect(r.diff.addedStages).toEqual([]);
    expect(r.frozenAtSubmit.lifecycleVersion).toBe(1);
    expect(r.frozenAtSubmit.materialChangeAfterApproval)
      .toBe('change_request_never_write_over');
    expect(r.writes).toBe(false);
  });

  it('Site Hub slice 1: submit pins the live list definition; a newer definition never rewrites the pinned copy', () => {
    const lists = [
      { key: 'hub', en: 'Site Hub', ar: 'مركز المواقع' },
      { key: 'cw', en: 'CW', ar: 'الأعمال المدنية', register_key: 'procurement', field_codes: ['scope'], stage_code: 'execution_integration', package_code: 'WBS-1' },
    ];
    const r = plcProjectCopyPreview(copyInput({ siteHub: { lists, definitionVersion: 7 } }));
    expect(r.frozenAtSubmit.siteHub?.definition_version).toBe(7);
    expect(r.frozenAtSubmit.siteHub?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(r.frozenAtSubmit.siteHub?.lists[1]).toMatchObject({ register_key: 'procurement', stage_code: 'execution_integration' });
    lists[1]!.field_codes!.push('later_edit');
    const newer = plcProjectCopyPreview(copyInput({
      siteHub: { lists: [{ key: 'hub', en: 'Renamed Hub', ar: 'مركز جديد' }], definitionVersion: 8 },
    }));
    expect(newer.frozenAtSubmit.siteHub?.definition_version).toBe(8);
    expect(r.frozenAtSubmit.siteHub?.definition_version).toBe(7);
    expect(r.frozenAtSubmit.siteHub?.lists[1]?.field_codes).toEqual(['scope']);
    expect(newer.frozenAtSubmit.siteHub?.fingerprint).not.toBe(r.frozenAtSubmit.siteHub?.fingerprint);
    // a stage that is not a stage of this copy is refused, never pinned
    expect(() => plcProjectCopyPreview(copyInput({
      siteHub: { lists: [{ key: 'cw', en: 'CW', ar: 'الأعمال المدنية', stage_code: 'no_such_stage' }], definitionVersion: 7 },
    }))).toThrow(/not a stage of this project copy/);
  });

  it('PLC-010 a draft template is never selectable for a project', () => {
    const input = copyInput();
    input.template = { ...input.template, status: 'draft' as never };
    expect(() => plcProjectCopyPreview(input)).toThrow(/only a published template/);
  });

  it('PLC-011/012 mandatory removal and lowered floors are refused', () => {
    expect(() => plcProjectCopyPreview(copyInput({
      customisation: { ...customisation, removesMandatory: ['design_readiness'] },
    }))).toThrow(/never deleted/);
    expect(() => plcProjectCopyPreview(copyInput({
      customisation: { ...customisation, quorum: 1 },
    }))).toThrow(/quorum is never lowered/);
    const stages = PLC_TELECOM_TEMPLATE.filter((s) => s.code !== 'design_readiness');
    expect(() => plcProjectCopyPreview(copyInput({ copyStages: stages })))
      .toThrow(/mandatory stage design_readiness is never deleted/);
  });

  it('PLC-013 a material customisation needs its reason in the pack', () => {
    const stages = PLC_TELECOM_TEMPLATE.map((s) =>
      s.code === 'design_readiness' ? { ...s, ownerRole: 'delivery_lead' } : { ...s });
    expect(() => plcProjectCopyPreview(copyInput({ copyStages: stages })))
      .toThrow(/carries its reason/);
    const r = plcProjectCopyPreview(copyInput({
      copyStages: stages,
      materialReasons: { design_readiness: 'delivery owns readiness on this project' },
    }));
    expect(r.diff.changedStages).toEqual(['design_readiness']);
  });

  it('PLC-015/016 migration is atomic and scope units follow one plan', () => {
    const r = plcProjectCopyPreview(copyInput({
      migration: {
        previewedImpact: true, approved: true,
        elementMapping: [{ from: 'design_readiness', to: 'design_readiness' }],
        unmappedElements: [], previousVersionRetained: true, revalidated: true,
      },
      scopeUnits: [{
        kind: 'site', projectId, planProjectId: projectId, hasParallelLifecycle: false,
        progressDiffersWithinStage: true, settingsAllowDivergentProgress: true,
        gatesRespected: true,
      }],
    }));
    expect(r.migration?.apply).toBe('all');
    expect(r.scopeUnits).toEqual([{ kind: 'site', projectId }]);
    expect(() => plcProjectCopyPreview(copyInput({
      scopeUnits: [{
        kind: 'wave', projectId, planProjectId: projectId, hasParallelLifecycle: true,
        progressDiffersWithinStage: false, settingsAllowDivergentProgress: false,
        gatesRespected: true,
      }],
    }))).toThrow(/parallel life cycle/);
  });
});
