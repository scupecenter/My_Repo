import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useApplyPmoInitiationContext,
  useAssessPmoInitiationContext,
  useReleasePmoInitiationCommunication,
  useUndoPmoInitiationContext,
  type PmoInitiationApplyResult,
  type PmoInitiationContextInput,
  type PmoInitiationContextResult,
} from '@/api/pmoFeatures';
import {
  useProjectOrchestrationReadiness,
  type ProjectOrchestrationReadiness,
} from '@/api/pmoBaseline';
import { PageHeader } from '@/components/PageHeader';
import { useChangeBoards, useCreateChangeBoard, usePmoRefs, useWbsTemplates } from '@/api/pmoTail';
import { useSearchParams } from 'react-router-dom';

/**
 * Initiation surface (INIT-04): stakeholder/communications,
 * configuration items and a justified change request for one
 * project, assessed first, then applied live through the existing
 * doors. AI proposals stay drafts; release and decision need a real
 * approve grant, and the requester never decides. Notices ride the
 * unified notification centre only on release/decision.
 */
const IMPACTS = [
  'feasibility', 'scope', 'time', 'cost', 'quality', 'risk', 'gates',
  'milestones', 'wbs', 'sequence', 'contracts',
] as const;

export function PmoInitiation() {
  const { t } = useTranslation();
  const assess = useAssessPmoInitiationContext();
  const apply = useApplyPmoInitiationContext();
  const release = useReleasePmoInitiationCommunication();
  const undo = useUndoPmoInitiationContext();
  const [params] = useSearchParams();
  const refs = usePmoRefs(); const boards = useChangeBoards(); const createBoard = useCreateChangeBoard();
  const templates = useWbsTemplates();
  const [boardName, setBoardName] = useState('');
  const [portfolioId, setPortfolioId] = useState('');
  const [projectId, setProjectId] = useState(params.get('project') ?? '');
  const [boardId, setBoardId] = useState('');
  const [projectCode, setProjectCode] = useState('PMIS');
  const [stakeholderName, setStakeholderName] = useState('');
  const [stakeholderRole, setStakeholderRole] = useState('sponsor');
  const [ownerId, setOwnerId] = useState('');
  const [configName, setConfigName] = useState('');
  const [changeTitle, setChangeTitle] = useState('');
  const [justification, setJustification] = useState('');
  const [requestedBy, setRequestedBy] = useState('');
  const [proposedByAi, setProposedByAi] = useState(false);
  const [assessed, setAssessed] = useState<PmoInitiationContextResult | null>(null);
  const [applied, setApplied] = useState<PmoInitiationApplyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 202612310901: founding-chain readiness for the entered project (read only;
  // the chain itself is founded in the database on creation/approval).
  const readinessQuery = useProjectOrchestrationReadiness(
    /^[0-9a-fA-F-]{36}$/.test(projectId) ? projectId : '');
  const readiness: ProjectOrchestrationReadiness | undefined = readinessQuery.data;

  const context = (): PmoInitiationContextInput => ({
    proposed_by_ai: proposedByAi,
    stakeholders: [{
      id: 'sh-1', project_code: projectCode, phase_code: 'initiation',
      name: stakeholderName, role: stakeholderRole, influence: 5, interest: 4,
      owner_id: ownerId, channel: 'in-app', cadence: 'weekly',
      decision_rights: ['approve charter'],
    }],
    communications: [{
      id: 'cm-1', project_code: projectCode, stakeholder_ids: ['sh-1'],
      subject: t('pmo_initiation.kickoff'), channel: 'in-app', state: 'planned',
    }],
    configuration_items: [{
      id: 'ci-1', project_code: projectCode, name: configName, kind: 'document',
      version: 1, state: 'approved', owner_id: ownerId, baseline_version: 1,
      relations: [], approved_by: stakeholderName,
    }],
    change: changeTitle ? {
      id: 'cr-1', project_code: projectCode, title: changeTitle,
      justification, scope_in: [changeTitle], scope_out: [],
      impacts: Object.fromEntries(IMPACTS.map((d) => [d, `${d}: ${justification}`])),
      configuration_item_ids: ['ci-1'], notify_stakeholder_ids: ['sh-1'],
      requested_by: requestedBy, current_baseline_version: 1,
    } : null,
  });

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <main>
      <PageHeader title={t('pmo_initiation.title')} />
      <p>{t('pmo_initiation.note')}</p>
      <p><Link to="/pmo">{t('pmo_initiation.back')}</Link></p>
      <form onSubmit={(e) => e.preventDefault()}>
        {/* PMO-23: pickers from refs + inline board creation; no pasted ids. */}
        <div className="flex flex-wrap gap-2" data-testid="initiation-pickers">
          <select className="input" data-testid="portfolio-picker" value={portfolioId} onChange={(e) => setPortfolioId(e.target.value)}>
            <option value="">{t('pmo_initiation.portfolio_id')}</option>
            {((refs.data?.portfolios as { id: string; name_en?: string }[]) ?? []).map((p) => <option key={p.id} value={p.id}>{p.name_en ?? p.id}</option>)}
          </select>
          <select className="input" data-testid="project-picker" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">{t('pmo_initiation.project_id')}</option>
            {((refs.data?.projects as { id: string; name_en?: string; code?: string }[]) ?? []).map((p) => <option key={p.id} value={p.id}>{p.code ?? p.name_en ?? p.id}</option>)}
          </select>
          <select className="input" data-testid="board-picker" value={boardId} onChange={(e) => setBoardId(e.target.value)}>
            <option value="">{t('pmoTail.add')}</option>
            {(boards.data?.items ?? []).map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.name_en ?? b.id)}</option>)}
          </select>
          <input className="input" data-testid="board-name" value={boardName} onChange={(e) => setBoardName(e.target.value)} placeholder={t('pmoTail.add')} />
          <button type="button" className="btn" data-testid="board-create" disabled={!boardName.trim()}
            onClick={() => createBoard.mutate({ name_en: boardName, name_ar: boardName, reason: 'Create change board' })}>{t('pmoTail.add')}</button>
          <span className="text-sm text-mute" data-testid="wbs-template-count">{t('pmoTail.templates')}: {templates.data?.items.length ?? 0}</span>
        </div>
        <label>{t('pmo_initiation.portfolio_id')}
          <input value={portfolioId} onChange={(e) => setPortfolioId(e.target.value)} /></label>
        <label>{t('pmo_initiation.project_id')}
          <input value={projectId} onChange={(e) => setProjectId(e.target.value)} /></label>
        <label>{t('pmo_initiation.board_id')}
          <input value={boardId} onChange={(e) => setBoardId(e.target.value)} /></label>
        <label>{t('pmo_initiation.project_code')}
          <input value={projectCode} onChange={(e) => setProjectCode(e.target.value)} /></label>
        <label>{t('pmo_initiation.stakeholder_name')}
          <input value={stakeholderName} onChange={(e) => setStakeholderName(e.target.value)} /></label>
        <label>{t('pmo_initiation.stakeholder_role')}
          <input value={stakeholderRole} onChange={(e) => setStakeholderRole(e.target.value)} /></label>
        <label>{t('pmo_initiation.owner_id')}
          <input value={ownerId} onChange={(e) => setOwnerId(e.target.value)} /></label>
        <label>{t('pmo_initiation.config_name')}
          <input value={configName} onChange={(e) => setConfigName(e.target.value)} /></label>
        <label>{t('pmo_initiation.change_title')}
          <input value={changeTitle} onChange={(e) => setChangeTitle(e.target.value)} /></label>
        <label>{t('pmo_initiation.justification')}
          <input value={justification} onChange={(e) => setJustification(e.target.value)} /></label>
        <label>{t('pmo_initiation.requested_by')}
          <input value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} /></label>
        <label>
          <input type="checkbox" checked={proposedByAi}
            onChange={(e) => setProposedByAi(e.target.checked)} />
          {t('pmo_initiation.proposed_by_ai')}
        </label>
        <button type="button" onClick={() => void run(async () => {
          setAssessed(await assess.mutateAsync(context()));
        })}>{t('pmo_initiation.assess')}</button>
        <button type="button" onClick={() => void run(async () => {
          setApplied(await apply.mutateAsync({
            ...context(),
            portfolio_id: portfolioId,
            project_id: projectId || null,
            board_id: boardId || null,
            reason: t('pmo_initiation.apply_reason'),
            idempotency_key: `initiation-${projectCode}-${stakeholderName}`,
          }));
        })}>{t('pmo_initiation.apply')}</button>
        {applied && (
          <>
            <button type="button" onClick={() => void run(async () => {
              await release.mutateAsync({
                context_record_id: applied.context_record_id,
                communication_id: 'cm-1',
                reason: t('pmo_initiation.release_reason'),
                idempotency_key: `release-${applied.context_record_id}-cm-1`,
              });
            })}>{t('pmo_initiation.release')}</button>
            {applied.undoable && (
              <button type="button" onClick={() => void run(async () => {
                await undo.mutateAsync({
                  id: applied.context_record_id,
                  reason: t('pmo_initiation.undo_reason'),
                });
                setApplied(null);
              })}>{t('pmo_initiation.undo')}</button>
            )}
          </>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
      {assessed && (
        <section aria-label={t('pmo_initiation.assessed')}>
          <h2>{t('pmo_initiation.assessed')}</h2>
          <p>{t('pmo_initiation.dashboard_line', {
            stakeholders: assessed.dashboard.stakeholders,
            planned: assessed.dashboard.communications.planned,
            released: assessed.dashboard.communications.released,
          })}</p>
          <ul>
            {assessed.stakeholders.map((s, i) => (
              <li key={i}>{String(s.name)}: {s.strategy}</li>
            ))}
          </ul>
        </section>
      )}
      {readiness && (
        <section aria-label={t('pmo_initiation.orchestration_title')}>
          <h2>{t('pmo_initiation.orchestration_title')}</h2>
          <p>{readiness.ready
            ? t('pmo_initiation.orchestration_ready')
            : t('pmo_initiation.orchestration_missing', {
              missing: readiness.missing.join(', '),
            })}</p>
        </section>
      )}
      {applied && (
        <section aria-label={t('pmo_initiation.applied')}>
          <h2>{t('pmo_initiation.applied')}</h2>
          <p>{t('pmo_initiation.applied_line', {
            record: applied.context_record_id,
            change: applied.change_id ?? '-',
            plan: applied.communication_plan_id,
          })}</p>
        </section>
      )}
    </main>
  );
}
