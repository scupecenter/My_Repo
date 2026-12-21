/** Initiation scope + AI creation drafts (carrier #3873). Pure. */
import { describe, expect, it } from 'vitest';
import {
  approveAiDraft,
  approveInitiationScope,
  assertInitiationScopeStatement,
  dedupeAiDraft,
  editAiDraft,
  proposeAiDraft,
  publishAiWorkflowDraft,
  rejectAiDraft,
  reviewAiDraft,
  undoAiDraftEdit,
  type AiDraftProposal,
  type InitiationScopeStatement,
} from '../src/pmo-wbs/initiation-scope-ai-draft-rules';

const scope: InitiationScopeStatement = {
  projectCode: 'PMIS-1', version: 1,
  statement: 'Deliver the site rollout for region A',
  scopeIn: ['site survey', 'tower installation'],
  exclusions: ['land purchase', 'core network'],
  requirements: [{
    id: 'REQ-1', text: 'Survey every site before installation',
    source: 'charter', acceptance: 'signed survey report per site',
    wbsPackageCode: '1.1', phaseCode: 'initiation',
  }],
  assumptions: ['access permits granted'], constraints: ['fixed launch date'],
  authorId: 'pm-1', status: 'draft',
};

const proposal: AiDraftProposal = {
  kind: 'task', requestText: 'add a survey task for site 7',
  title: 'Survey site 7',
  placement: { projectCode: 'PMIS-1', phaseCode: 'initiation', wbsPackageCode: '1.1' },
  attributes: { priority: 'high' },
  relations: [{ type: 'requirement', id: 'REQ-1' }],
  ownerId: 'eng-2', startDate: '2026-12-20', finishDate: '2026-12-22',
  dependencies: ['1.0'], evidence: ['survey template'], sources: ['charter v1'],
};

const draft = () => proposeAiDraft({
  id: 'd1', idempotencyKey: 'k1', payloadHash: 'h1', proposal,
  current: { title: 'Survey site 6' }, requestedBy: 'pm-1', at: '2026-12-14T13:47:00Z',
});

describe('initiation scope statement', () => {
  it('traces requirements to package/phase with exclusions named', () => {
    expect(assertInitiationScopeStatement(scope).exclusions).toContain('land purchase');
    expect(() => assertInitiationScopeStatement({ ...scope, exclusions: ['site survey'] }))
      .toThrow(/overlap/);
    expect(() => assertInitiationScopeStatement({
      ...scope, requirements: [{ ...scope.requirements[0]!, acceptance: '' }],
    })).toThrow(/acceptance/);
  });

  it('approval freezes the version and is never self-approval', () => {
    const approved = approveInitiationScope(scope, 'sponsor-1');
    expect(approved.status).toBe('approved');
    expect(() => approveInitiationScope(scope, 'pm-1')).toThrow(/never approves/);
    expect(() => approveInitiationScope(approved, 'sponsor-1')).toThrow(/frozen/);
  });
});

describe('AI creation drafts', () => {
  it('proposes placement/owner/dates/deps/evidence/sources with a diff, committing nothing', () => {
    const d = draft();
    expect(d.official).toBe(false);
    expect(d.committed).toBe(false);
    expect(d.sent).toBe(false);
    expect(d.activated).toBe(false);
    expect(d.diff).toContainEqual({ field: 'title', before: 'Survey site 6', after: 'Survey site 7' });
    expect(d.proposal.sources).toEqual(['charter v1']);
  });

  it('is idempotent: same key+payload replays, different payload conflicts', () => {
    const first = draft();
    expect(dedupeAiDraft(first, draft()).replayed).toBe(true);
    expect(() => dedupeAiDraft(first, { ...draft(), payloadHash: 'h2' })).toThrow(/idempotency/);
  });

  it('review, edit and undo work before approval only', () => {
    const edited = editAiDraft(draft(), 'rev-1', 'reviewer',
      { ...proposal, title: 'Survey site 7 (revised)' }, {}, '2026-12-14T14:00:00Z');
    expect(edited.proposal.title).toContain('revised');
    const undone = undoAiDraftEdit(edited, 'rev-1', 'reviewer', {}, '2026-12-14T14:01:00Z');
    expect(undone.proposal.title).toBe('Survey site 7');
    expect(undone.audit.map((e) => e.action)).toEqual(['proposed', 'edit', 'undo']);
  });

  it('only an authorized approver makes it official; reject needs a reason', () => {
    const inReview = reviewAiDraft(draft(), 'rev-1', 'reviewer', '2026-12-14T14:02:00Z');
    expect(() => approveAiDraft(inReview, 'pm-1', 'approver', ['approvals.approve'], 't'))
      .toThrow(/never approves/);
    expect(() => approveAiDraft(inReview, 'boss-1', 'approver', [], 't'))
      .toThrow(/approvals\.approve/);
    const approved = approveAiDraft(inReview, 'boss-1', 'approver', ['approvals.approve'], 't');
    expect(approved.official).toBe(true);
    expect(approved.sent).toBe(false);
    expect(() => editAiDraft(approved, 'rev-1', 'reviewer', proposal, {}, 't'))
      .toThrow(/no longer editable/);
    expect(() => rejectAiDraft(inReview, 'boss-1', 'approver', '', 't')).toThrow(/reason/);
    expect(rejectAiDraft(inReview, 'boss-1', 'approver', 'duplicate', 't').official).toBe(false);
  });

  it('workflow draft: definition, approval and publish stay separate', () => {
    const wf = proposeAiDraft({
      id: 'd2', idempotencyKey: 'k2', payloadHash: 'h9',
      proposal: { ...proposal, kind: 'workflow', title: 'Survey approval flow' },
      current: {}, requestedBy: 'pm-1', at: 't',
    });
    expect(() => publishAiWorkflowDraft(wf, 'pub-1', 'publisher', ['workflow_versions.edit'], 't'))
      .toThrow(/only after approval/);
    const approved = approveAiDraft(
      reviewAiDraft(wf, 'rev-1', 'reviewer', 't'),
      'boss-1', 'approver', ['workflow_versions.approve'], 't');
    expect(approved.activated).toBe(false);
    const published = publishAiWorkflowDraft(approved, 'pub-1', 'publisher',
      ['workflow_versions.edit'], 't');
    expect(published.state).toBe('published');
    expect(published.activated).toBe(true);
  });

  it('milestone and sequence proposals are shape-checked', () => {
    expect(() => proposeAiDraft({
      id: 'd3', idempotencyKey: 'k3', payloadHash: 'h3',
      proposal: { ...proposal, kind: 'milestone' },
      current: {}, requestedBy: 'pm-1', at: 't',
    })).toThrow(/point in time/);
    expect(() => proposeAiDraft({
      id: 'd4', idempotencyKey: 'k4', payloadHash: 'h4',
      proposal: { ...proposal, kind: 'sequence', dependencies: [] },
      current: {}, requestedBy: 'pm-1', at: 't',
    })).toThrow(/dependencies/);
  });
});
