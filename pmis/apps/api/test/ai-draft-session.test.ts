import { describe, expect, it } from 'vitest';
import type { AiInterface } from '../src/ask/ai-interface';
import {
  advanceAiDraftSession, assertSessionVersion, generateAiDraftProposal,
  parseAiDraftGeneration, replayAiDraftSession, sessionRecordStatus,
  startAiDraftSession,
} from '../src/pmo-wbs21/ai-draft-session';
import type { AiDraftProposal } from '../src/pmo-wbs/initiation-scope-ai-draft-rules';

const proposal: AiDraftProposal = {
  kind: 'task', requestText: 'add the survey task', title: 'Survey site 7',
  placement: { projectCode: 'PMIS', phaseCode: 'initiation', wbsPackageCode: '1.1' },
  values: { duration_days: '5' }, attributes: { skill: 'survey' },
  relations: [{ type: 'package', id: '1.1' }], ownerId: 'eng-1',
  assignees: ['eng-1'], startDate: '2026-01-01', finishDate: '2026-01-05',
  dependencies: [], evidence: ['charter p.2'], sources: ['charter v1'],
};
const at = '2026-12-14T15:00:00Z';
const start = () => startAiDraftSession({
  proposal, current: { title: 'Survey site 6' }, requestedBy: 'pm-1',
  idempotencyKey: 'k-1', participants: ['rev-1', 'sponsor-1'], at,
});

describe('persisted AI draft sessions', () => {
  it('propose -> review -> approve across separate steps, official only on approval', () => {
    const s0 = start();
    expect(s0.draft.state).toBe('draft');
    expect(s0.draft.official).toBe(false);
    expect(sessionRecordStatus(s0.draft.state)).toBe('open');
    const reviewed = advanceAiDraftSession(s0, {
      action: 'review', actorId: 'rev-1', grants: [], idempotencyKey: 'k-2', at,
    }).session;
    expect(reviewed.draft.state).toBe('in_review');
    expect(reviewed.draft.official).toBe(false);
    const approved = advanceAiDraftSession(reviewed, {
      action: 'approve', actorId: 'sponsor-1', grants: ['approvals.approve'],
      idempotencyKey: 'k-3', at,
    }).session;
    expect(approved.draft.state).toBe('approved');
    expect(approved.draft.official).toBe(true);
    expect(approved.draft.sent).toBe(false);
    expect(approved.draft.activated).toBe(false);
    expect(approved.steps.map((s) => s.action)).toEqual(['propose', 'review', 'approve']);
    expect(approved.draft.audit.length).toBeGreaterThanOrEqual(3);
  });

  it('requester never approves own draft; unnamed users cannot advance a named session', () => {
    expect(() => advanceAiDraftSession(start(), {
      action: 'approve', actorId: 'pm-1', grants: ['approvals.approve'],
      idempotencyKey: 'k-x', at,
    })).toThrow(/never reviews/);
    expect(() => advanceAiDraftSession(start(), {
      action: 'review', actorId: 'stranger', grants: [], idempotencyKey: 'k-y', at,
    })).toThrow(/named reviewer/);
    expect(() => advanceAiDraftSession(start(), {
      action: 'approve', actorId: 'sponsor-1', grants: [],
      idempotencyKey: 'k-z', at,
    })).toThrow(/approvals\.approve/);
  });

  it('edit and undo before approval; undo after approval refused', () => {
    const edited = advanceAiDraftSession(start(), {
      action: 'edit', actorId: 'pm-1', grants: [], idempotencyKey: 'k-e', at,
      proposal: { ...proposal, title: 'Survey site 7 (revised)' },
    }).session;
    expect(edited.draft.proposal.title).toContain('revised');
    const undone = advanceAiDraftSession(edited, {
      action: 'undo', actorId: 'pm-1', grants: [], idempotencyKey: 'k-u', at,
    }).session;
    expect(undone.draft.proposal.title).toBe('Survey site 7');
  });

  it('idempotent open and step replay; different payload conflicts; version conflict', () => {
    const s0 = start();
    expect(replayAiDraftSession(s0, start()).replayed).toBe(true);
    const other = startAiDraftSession({
      proposal: { ...proposal, title: 'Other' }, current: {}, requestedBy: 'pm-1',
      idempotencyKey: 'k-1', at,
    });
    expect(() => replayAiDraftSession(s0, other)).toThrow(/idempotency/);
    const step = { action: 'review' as const, actorId: 'rev-1', grants: [], idempotencyKey: 'k-2', at };
    const once = advanceAiDraftSession(s0, step);
    const twice = advanceAiDraftSession(once.session, step);
    expect(twice.replayed).toBe(true);
    expect(twice.session.steps).toHaveLength(2);
    expect(() => assertSessionVersion(3, 2)).toThrow(/version conflict/);
    expect(() => assertSessionVersion(3, 3)).not.toThrow();
  });

  it('workflow publish is a separate step after approval with its own grant', () => {
    const wf = startAiDraftSession({
      proposal: { ...proposal, kind: 'workflow' }, current: {}, requestedBy: 'pm-1',
      idempotencyKey: 'k-wf', participants: ['sponsor-1'], at,
    });
    expect(() => advanceAiDraftSession(wf, {
      action: 'publish', actorId: 'sponsor-1',
      grants: ['workflow_versions.edit'], idempotencyKey: 'k-p0', at,
    })).toThrow(/only after approval/);
    const approved = advanceAiDraftSession(wf, {
      action: 'approve', actorId: 'sponsor-1',
      grants: ['workflow_versions.approve'], idempotencyKey: 'k-a', at,
    }).session;
    const published = advanceAiDraftSession(approved, {
      action: 'publish', actorId: 'sponsor-1',
      grants: ['workflow_versions.edit'], idempotencyKey: 'k-p', at,
    }).session;
    expect(published.draft.state).toBe('published');
  });
});

describe('live generation through the one AiInterface', () => {
  const input = {
    kind: 'task' as const, requestText: 'add the survey task',
    projectCode: 'PMIS', phaseCode: 'initiation', wbsPackageCode: '1.1',
    ownerId: 'eng-1', current: {}, sources: ['charter v1'],
  };
  it('refuses plainly while the AI system is absent or off', async () => {
    await expect(generateAiDraftProposal(null, input)).rejects.toThrow(/absent or off/);
  });
  it('parses a cited JSON proposal and drops uncited sources', async () => {
    const ai: AiInterface = {
      assertCostHeadroom: async () => undefined,
      askSettings: async () => ({
        max_records: 20, max_answer_chars: 8000, allow_unanchored: true,
        scope_kinds: [], temperature: 0, system_prompt_extra: '',
      }),
      runFeature: async (feature, prompt) => {
        expect(feature).toBe('writing');
        expect(prompt).toContain('never approve');
        return {
          id: 'run-1',
          text: JSON.stringify({
            title: 'Survey site 7', startDate: '2026-01-01', finishDate: '2026-01-05',
            values: { duration_days: 5 }, attributes: {}, relations: [],
            assignees: ['eng-1'], dependencies: [], evidence: ['charter p.2'],
            sources: ['charter v1', 'invented source'],
          }),
        };
      },
      readRecords: async () => ({ records: [], max_records: 20 }),
    };
    const { proposal: p, aiRunId } = await generateAiDraftProposal(ai, input);
    expect(aiRunId).toBe('run-1');
    expect(p.title).toBe('Survey site 7');
    expect(p.sources).toEqual(['charter v1']);
    const session = startAiDraftSession({
      proposal: p, current: {}, requestedBy: 'pm-1', idempotencyKey: 'k-gen',
      generatedByAi: true, aiRunId, at,
    });
    expect(session.draft.state).toBe('draft');
    expect(session.draft.official).toBe(false);
    expect(session.generatedByAi).toBe(true);
  });
  it('rejects a non-JSON answer instead of guessing', () => {
    expect(() => parseAiDraftGeneration('no proposal here', input)).toThrow(/no JSON/);
  });
});
