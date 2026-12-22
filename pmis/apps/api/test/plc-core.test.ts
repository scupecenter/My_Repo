/** PLC core vertical slice rules (carrier #3916). Pure: no database, no writes. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PLC_TELECOM_TEMPLATE,
  assertPlcDecisionAllowed,
  createPlcDraftCopy,
  isPlcSettingConflict,
  plcActivationReadiness,
  plcVisibleInSwitcher,
  previewPlcCopy,
  resolvePlcSetting,
  submitPlcCopy,
  validatePlcAssignment,
  type PlcTemplate,
} from '../src/pmo-path/plc-core';

const creator = randomUUID();
const template: PlcTemplate = {
  code: 'telecom_lifecycle',
  version: 1,
  status: 'published',
  stages: PLC_TELECOM_TEMPLATE,
};
const draftCopy = () =>
  createPlcDraftCopy({ projectId: randomUUID(), template, createdBy: creator });

describe('plc core: template to draft copy', () => {
  it('published 6-stage template creates an independent draft copy (PLC-T03/T05)', () => {
    const copy = draftCopy();
    expect(copy.state).toBe('draft');
    expect(copy.stages).toHaveLength(6);
    expect(copy.currentStage).toBe('intake_feasibility');
    expect(copy.lifecycleVersion).toBe(1);
    expect(plcVisibleInSwitcher(copy.state)).toBe(false);
  });

  it('a draft template cannot be chosen for a project (PLC-T02)', () => {
    expect(() =>
      createPlcDraftCopy({
        projectId: randomUUID(),
        template: { ...template, status: 'draft' },
        createdBy: creator,
      }),
    ).toThrow(/only a published template/);
  });

  it('preview diff names added, removed and changed stages before submit', () => {
    const copy = draftCopy();
    copy.stages = copy.stages.slice(0, 5);
    copy.stages[0] = { ...(copy.stages[0] as NonNullable<typeof copy.stages[0]>), mandatory: false };
    const diff = previewPlcCopy(template, copy);
    expect(diff.removedStages).toEqual(['closure_benefits']);
    expect(diff.changedStages).toEqual(['intake_feasibility']);
    expect(diff.versionPinned).toBe(1);
  });
});

describe('plc core: settings precedence per category', () => {
  it('mandatory at any level stays mandatory; optional below never cancels it', () => {
    const r = resolvePlcSetting('stage_gate_milestone_mandatory', [
      { level: 'organisation', source: 'org policy', value: true, locked: true },
      { level: 'project', source: 'project choice', value: false },
    ]);
    expect(isPlcSettingConflict(r)).toBe(false);
    if (!isPlcSettingConflict(r)) expect(r.value).toBe(true);
  });

  it('tolerance caps: the narrowest wins and a locked ceiling is not widened', () => {
    const r = resolvePlcSetting('tolerance_limits', [
      { level: 'system', source: 'system cap', value: 10, locked: true },
      { level: 'project', source: 'project cap', value: 25 },
    ]);
    if (!isPlcSettingConflict(r)) expect(r.value).toBe(10);
  });

  it('a locked higher constraint refused loosening names its source', () => {
    expect(() =>
      resolvePlcSetting('plc_activation_and_default_template', [
        { level: 'system', source: 'system switch', value: false, locked: true },
        { level: 'project', source: 'project switch', value: true },
      ]),
    ).toThrow(/locked constraint from system switch/);
  });

  it('conflict with no declared precedence stops and shows both sources', () => {
    const r = resolvePlcSetting('quorum_majority_veto_delegation', [
      { level: 'portfolio', source: 'portfolio board', value: 3, precedence: 1 },
      { level: 'project_type', source: 'type policy', value: 5, precedence: 1 },
    ]);
    expect(isPlcSettingConflict(r)).toBe(true);
    if (isPlcSettingConflict(r)) {
      expect(r.sources.map((s) => s.source)).toEqual(['portfolio board', 'type policy']);
    }
  });

  it('permissions intersect: any level denying denies', () => {
    const r = resolvePlcSetting('permissions_and_scope', [
      { level: 'organisation', source: 'org', value: true },
      { level: 'project', source: 'project', value: false },
    ]);
    if (!isPlcSettingConflict(r)) expect(r.value).toBe(false);
  });
});

describe('plc core: submit freeze and decision guard', () => {
  const settings = [
    {
      category: 'quorum_majority_veto_delegation',
      values: [{ level: 'system' as const, source: 'system quorum', value: 2, locked: true }],
    },
  ];

  it('submit freezes version and policy with a stable fingerprint (PLC-T25/T26)', () => {
    const copy = draftCopy();
    const a = submitPlcCopy({ copy, settings, submittedBy: creator, submittedAt: '2026-12-14T09:00:00Z' });
    const b = submitPlcCopy({ copy, settings, submittedBy: creator, submittedAt: '2026-12-14T10:00:00Z' });
    expect(a.lifecycleVersion).toBe(1);
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.policy.quorum_majority_veto_delegation?.value).toBe(2);
  });

  it('a settings conflict stops the submit and shows both sources', () => {
    expect(() =>
      submitPlcCopy({
        copy: draftCopy(),
        settings: [
          {
            category: 'quorum_majority_veto_delegation',
            values: [
              { level: 'portfolio', source: 'board A', value: 3, precedence: 1 },
              { level: 'portfolio', source: 'board B', value: 4, precedence: 1 },
            ],
          },
        ],
        submittedBy: creator,
        submittedAt: '2026-12-14T09:00:00Z',
      }),
    ).toThrow(/board A.*board B|submit stopped/);
  });

  it('submit pins the Site Hub list definition into the project copy (slice 1)', () => {
    const copy = draftCopy();
    const stage = copy.stages[0]!.code;
    const lists = [
      { key: 'hub', en: 'Site Hub', ar: 'مركز المواقع' },
      { key: 'cw', en: 'CW', ar: 'الأعمال المدنية', register_key: 'cw_register', field_codes: ['site_code'], stage_code: stage, package_code: 'WBS-1' },
      { key: 'custom_1', en: 'Custom 1', ar: 'مخصص 1' },
    ];
    const snapshot = submitPlcCopy({
      copy, settings, submittedBy: creator, submittedAt: '2026-12-14T09:00:00Z',
      siteHub: { lists, definitionVersion: 7 },
    });
    expect(snapshot.siteHub?.definition_version).toBe(7);
    expect(snapshot.siteHub?.lists[1]).toMatchObject({ register_key: 'cw_register', stage_code: stage, package_code: 'WBS-1' });
    lists[1]!.field_codes!.push('later_edit');
    expect(snapshot.siteHub?.lists[1]?.field_codes).toEqual(['site_code']); // pinned: later definition edits do not rewrite the project
    expect(() =>
      submitPlcCopy({
        copy: draftCopy(), settings, submittedBy: creator, submittedAt: '2026-12-14T09:00:00Z',
        siteHub: { lists: [{ key: 'cw', en: 'CW', ar: 'مدني', stage_code: 'not_a_stage_of_this_copy' }], definitionVersion: 7 },
      }),
    ).toThrow(/not a stage of this project copy/);
  });

  it('creator cannot approve own copy; revoked current right blocks (PLC-T29)', () => {
    const copy = draftCopy();
    const snapshot = submitPlcCopy({ copy, settings, submittedBy: creator, submittedAt: '2026-12-14T09:00:00Z' });
    expect(() =>
      assertPlcDecisionAllowed({ snapshot, copy, deciderId: creator, deciderCurrentlyAuthorised: true }),
    ).toThrow(/cannot approve their own/);
    expect(() =>
      assertPlcDecisionAllowed({ snapshot, copy, deciderId: randomUUID(), deciderCurrentlyAuthorised: false }),
    ).toThrow(/not current at decision time/);
    expect(() =>
      assertPlcDecisionAllowed({ snapshot, copy, deciderId: randomUUID(), deciderCurrentlyAuthorised: true }),
    ).not.toThrow();
  });
});

describe('plc core: separate activation and assignment', () => {
  it('no copy, no activation; approved-not-activated stays out of switcher (PLC-T01/T27/T28)', () => {
    expect(plcActivationReadiness({ copy: null, ownerAssigned: true, wbsLinked: true, gateDecisionRecorded: true }))
      .toEqual({ ready: false, missing: ['life_cycle_copy'] });
    const copy = { ...draftCopy(), state: 'approved_not_activated' as const };
    expect(plcVisibleInSwitcher(copy.state)).toBe(false);
    expect(plcActivationReadiness({ copy, ownerAssigned: true, wbsLinked: true, gateDecisionRecorded: true }).ready)
      .toBe(true);
  });

  it('task binds one stage and one same-project WBS package; cross-project refused (PLC-T18)', () => {
    const copy = draftCopy();
    const pkg = randomUUID();
    expect(
      validatePlcAssignment({
        copy,
        assignment: { projectId: copy.projectId, stageCode: 'execution_integration', wbsPackageId: pkg, kind: 'task' },
        wbsPackageProjectId: copy.projectId,
      }).stageCode,
    ).toBe('execution_integration');
    expect(() =>
      validatePlcAssignment({
        copy,
        assignment: { projectId: copy.projectId, stageCode: 'execution_integration', wbsPackageId: pkg, kind: 'task' },
        wbsPackageProjectId: randomUUID(),
      }),
    ).toThrow(/another project/);
    expect(() =>
      validatePlcAssignment({
        copy,
        assignment: { projectId: copy.projectId, stageCode: 'no_such_stage', wbsPackageId: pkg, kind: 'milestone', milestoneKind: 'operational_go_live' },
        wbsPackageProjectId: copy.projectId,
      }),
    ).toThrow(/not a stage/);
  });
});
