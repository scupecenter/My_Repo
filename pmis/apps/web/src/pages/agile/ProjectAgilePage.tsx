import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import { METHODOLOGY_ROLES, methodologyKeys, useAgileBoard, useMethodologyAbsence,
  useMethodologyAi, useMethodologyRollup, type AgileItem, type AgileRelease,
  type AgileSprint, type Methodology } from '@/api/methodology';
import { PeoplePicker } from '@/components/PeoplePicker';
import { agingDays, ageHours, CeremoniesPanel, DefinitionsPanel, HybridPanel, ItemChecks,
  KanbanFlowPanel, WaterfallPanel } from './MethodologyPanels';
import type { AgileBoardConfig } from '@/api/methodology';
import { MethodologyLinkagePanel } from './MethodologyLinkagePanel';
import type { UserPickerItem } from '@/api/types';
import { useMe } from '@/api/hooks';

const COLUMNS = ['backlog', 'ready', 'in_progress', 'review', 'done'] as const;
const TABS = ['backlog', 'sprints', 'board', 'releases', 'agile_metrics'] as const;
const EXTRA_TABS = ['ceremonies', 'definitions', 'hybrid', 'waterfall', 'linkage',
  'roles', 'switch', 'rollup', 'ai', 'absence'] as const;
/** Extra tabs per methodology; hidden when irrelevant and the
 * hide_irrelevant_tabs setting is on (every key changes behaviour). */
const EXTRA_BY_METHOD: Record<Methodology, readonly string[]> = {
  waterfall: ['waterfall', 'linkage', 'roles', 'switch', 'rollup', 'ai'],
  scrum: ['ceremonies', 'definitions', 'linkage', 'roles', 'switch', 'rollup', 'ai', 'absence'],
  kanban: ['linkage', 'roles', 'switch', 'rollup', 'ai'],
  hybrid: [...EXTRA_TABS],
};
const METHODS: Methodology[] = ['waterfall', 'scrum', 'kanban', 'hybrid'];

/** Project Agile page (97033): Backlog / Sprints / Board / Releases /
 * Agile Metrics, shown per effective methodology. Drag-drop and a
 * keyboard move menu both save through the versioned work-item door;
 * a rejected move (WIP block, stale version) is shown, never hidden. */
export function ProjectAgilePage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useAgileBoard(id);
  const [pending, setPending] = useState<{ item: AgileItem; column: string; rank?: number } | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [laneFilter, setLaneFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const invalidate = () => void qc.invalidateQueries({ queryKey: methodologyKeys.board(id) });
  const move = useMutation<AgileItem, ApiError, { item: AgileItem; column: string; rank?: number; reason: string }>({
    mutationFn: ({ item, column, rank, reason }) => api.put(`/projects/${id}/agile/work-items/${item.id}`,
      { version: item.version, body: { status: column, board_column: column,
        ...(rank !== undefined ? { rank } : {}), reason } }),
    onSettled: invalidate,
  });
  const [itemForm, setItemForm] = useState({ kind: 'story', priority: 'medium',
    points: '', service_class: 'standard', swimlane: '', sprint_id: '',
    acceptance_criteria: '' });
  const create = useMutation<AgileItem, ApiError, { title: string; reason: string }>({
    mutationFn: ({ title, reason }) => api.post(`/projects/${id}/agile/work-items`,
      { body: { title, kind: itemForm.kind, status: 'backlog', priority: itemForm.priority,
        story_points: itemForm.points === '' ? null : Number(itemForm.points),
        service_class: itemForm.service_class,
        swimlane: itemForm.swimlane || null,
        acceptance_criteria: itemForm.acceptance_criteria.trim() || null,
        sprint_id: itemForm.sprint_id || null, reason } }),
    onSettled: invalidate,
  });
  const [action, setAction] = useState<{ title: string; run: (reason: string) => Promise<unknown> } | null>(null);
  const act = useMutation<unknown, ApiError, { title: string; run: (reason: string) => Promise<unknown>; reason: string }>({
    mutationFn: ({ run, reason }) => run(reason), onSettled: invalidate,
  });
  const ask = (title: string, run: (reason: string) => Promise<unknown>) => setAction({ title, run });
  const [sprintForm, setSprintForm] = useState({ name: '', goal: '', status: 'planned', starts_on: '', ends_on: '', capacity_points: 0 });
  const [closeForm, setCloseForm] = useState<Record<string, { next: string; retro_notes: string }>>({});
  const [releaseForm, setReleaseForm] = useState({ name: '', version_label: '', status: 'planned', target_date: '',
    handover_mode: 'agile_release', handover_record_ref: '', site_id: '', om_workflow_ref: '',
    governance_decision_ref: '', scope_change_percent: 0 });
  const [roleForm, setRoleForm] = useState<{ people: UserPickerItem[]; role: string; is_primary: boolean }>(
    { people: [], role: 'product_owner', is_primary: true });
  const [switchTo, setSwitchTo] = useState<Methodology>('scrum');
  const [handoverMode, setHandoverMode] = useState('agile_release');
  const me = useMe(true);
  const [ceremonyProposal, setCeremonyProposal] = useState<null | {
    sprintName: string; sprintId: string | null;
    rows: { kind: string; configKey: string; startsAt: string; duration: number }[];
  }>(null);
  const [aiDecisions, setAiDecisions] = useState<Record<string, 'accepted' | 'rejected'>>({});
  const rollup = useMethodologyRollup((params.get('tab') ?? '') === 'rollup');
  const absence = useMethodologyAbsence(id, (params.get('tab') ?? '') === 'absence');
  const ai = useMethodologyAi(id);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="agile-page-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="agile-page-loading" />;
  const board = q.data;
  const eff = board.effective;
  const visible = TABS.filter((tab) => eff.visible_tabs.includes(tab));
  const extraVisible = eff.config.hide_irrelevant_tabs
    ? EXTRA_TABS.filter((tab) => EXTRA_BY_METHOD[eff.delivery_methodology].includes(tab))
    : [...EXTRA_TABS];
  const saveConfig = (patch: AgileBoardConfig) => (reason: string) =>
    api.put(`/projects/${id}/methodology`, { version: eff.version, body: {
      agile_board_config: { ...(eff.agile_board_config ?? {}), ...patch }, reason } });
  const unitLabel = eff.config.scrum.estimation_unit === 'hours'
    ? t('methodology.hours') : t('methodology.points');
  const requested = params.get('tab') ?? '';
  const active = visible.includes(requested as typeof TABS[number])
    || extraVisible.includes(requested as typeof EXTRA_TABS[number])
    ? requested : (visible[0] ?? 'roles');
  const byColumn = (col: string) => board.items.filter((i) => i.board_column === col
    && i.status !== 'cancelled' && (laneFilter === '' || i.swimlane === laneFilter));
  const card = (item: AgileItem) => (
    <article key={item.id} draggable data-testid={`agile-card-${item.id}`}
      className="space-y-1 rounded border border-line bg-surface p-2 text-sm"
      onDragStart={(e) => e.dataTransfer.setData('text/agile-item', item.id)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.stopPropagation();
        const dragged = board.items.find((i) => i.id === e.dataTransfer.getData('text/agile-item'));
        if (!dragged || dragged.id === item.id) return;
        const siblings = byColumn(item.board_column).filter((i) => i.id !== dragged.id);
        const idx = siblings.findIndex((i) => i.id === item.id);
        const prev = idx > 0 ? siblings[idx - 1] : undefined;
        const rank = prev ? (prev.rank + item.rank) / 2 : item.rank - 1;
        setPending({ item: dragged, column: item.board_column, rank });
      }}>
      <p className="font-medium">{item.title}</p>
      <p className="text-xs text-mute">
        {t(`methodology.kind_${item.kind}`)} · {item.priority}
        {item.story_points !== null ? ` · ${item.story_points} ${unitLabel}` : ''}
        {item.due_at ? ` · ${t('methodology.due')}: ${item.due_at.slice(0, 10)}` : ''}
      </p>
      <p className="text-xs text-mute" data-testid={`agile-card-meta-${item.id}`}>
        {t(`methodology.service_${item.service_class}`)}
        {item.swimlane ? ` · ${item.swimlane}` : ''}
        {item.status !== 'done' && item.status !== 'cancelled'
          ? ` · ${agingDays(item)} ${t('methodology.days')}` : ''}
        {item.status !== 'done' && item.status !== 'cancelled'
          && ageHours(item) > (eff.config.kanban.sla_hours[
            item.service_class as keyof typeof eff.config.kanban.sla_hours] ?? Infinity)
          ? ` · ${t('methodology.sla_breach')}` : ''}
      </p>
      {(eff.delivery_methodology === 'scrum' || eff.delivery_methodology === 'hybrid') && (
        <ItemChecks board={board} item={item} ask={ask}
          save={(it, patch) => (reason) => api.put(
            `/projects/${id}/agile/work-items/${it.id}`,
            { version: it.version, body: { ...patch, reason } })} />)}
      <label className="block text-xs">{t('methodology.move_to')}
        <Select className="input mt-1 w-full" data-testid={`agile-move-${item.id}`} value={item.board_column}
          onChange={(e) => setPending({ item, column: e.target.value })}>
          {COLUMNS.map((c) => <option key={c} value={c}>{t(`methodology.column_${c}`)}</option>)}
        </Select></label>
    </article>
  );
  return (
    <main className="space-y-4 p-4" data-testid="page-project-agile">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="font-bold">{t('methodology.agile_title')} — <span dir="ltr">{eff.code}</span></h1>
        <span className="rounded border border-line px-2 py-0.5 text-xs" data-testid="agile-methodology-badge">
          {t(`methodology.${eff.delivery_methodology}`)}
        </span>
        <span className="rounded border border-line px-2 py-0.5 text-xs" data-testid="agile-handover-badge">
          {t('methodology.handover')}: {eff.handover_mode} · {eff.handover.open_releases} {t('methodology.open_releases')}
        </span>
        <Link className="text-sm underline" to="/admin/settings/pmo/methodology-agile">{t('methodology.settings_link')}</Link>
      </header>
      {eff.missing_required_roles.length > 0 && (
        <p role="alert" className="card p-3 text-sm" data-testid="agile-missing-roles">
          {t('methodology.missing_roles')}: {eff.missing_required_roles.join(', ')}
        </p>
      )}
      {board.wip_violations.map((v) => (
        <p key={v.column} role="alert" className="card p-3 text-sm" data-testid={`agile-wip-${v.column}`}>
          {t('methodology.wip_exceeded')}: {t(`methodology.column_${v.column}`)} {v.wip_count}/{v.wip_limit}
        </p>
      ))}
      <nav className="flex flex-wrap gap-2" aria-label={t('methodology.agile_title')}>
        {visible.map((tab) => (
          <button key={tab} type="button" data-testid={`agile-tab-${tab}`}
            className={tab === active ? 'btn btn-accent' : 'btn'}
            onClick={() => setParams({ tab })}>{t(`methodology.tab_${tab}`)}</button>
        ))}
        {extraVisible.map((tab) => (
          <button key={tab} type="button" data-testid={`agile-tab-${tab}`}
            className={tab === active ? 'btn btn-accent' : 'btn'}
            onClick={() => setParams({ tab })}>{t(`methodology.tab_${tab}`)}</button>
        ))}
      </nav>
      {active === 'backlog' && (
        <section data-testid="agile-panel-backlog" className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <input className="input" data-testid="agile-new-title" value={newTitle}
              placeholder={t('methodology.new_item')} onChange={(e) => setNewTitle(e.target.value)} />
            <Select className="input" data-testid="agile-new-kind" value={itemForm.kind}
              aria-label={t('methodology.kind')}
              onChange={(e) => setItemForm({ ...itemForm, kind: e.target.value })}>
              {['epic', 'feature', 'story', 'task', 'bug', 'spike'].map((k) =>
                <option key={k} value={k}>{t(`methodology.kind_${k}`)}</option>)}
            </Select>
            <Select className="input" data-testid="agile-new-priority" value={itemForm.priority}
              aria-label={t('methodology.priority')}
              onChange={(e) => setItemForm({ ...itemForm, priority: e.target.value })}>
              {['critical', 'high', 'medium', 'low'].map((k) =>
                <option key={k} value={k}>{t(`methodology.priority_${k}`)}</option>)}
            </Select>
            <input type="number" min={0} className="input" data-testid="agile-new-points"
              aria-label={unitLabel} placeholder={unitLabel} value={itemForm.points}
              onChange={(e) => setItemForm({ ...itemForm, points: e.target.value })} />
            <Select className="input" data-testid="agile-new-service-class" value={itemForm.service_class}
              aria-label={t('methodology.service_classes')}
              onChange={(e) => setItemForm({ ...itemForm, service_class: e.target.value })}>
              {eff.config.kanban.service_classes.map((c) =>
                <option key={c} value={c}>{t(`methodology.service_${c}`)}</option>)}
            </Select>
            <Select className="input" data-testid="agile-new-swimlane" value={itemForm.swimlane}
              aria-label={t('methodology.swimlanes')}
              onChange={(e) => setItemForm({ ...itemForm, swimlane: e.target.value })}>
              <option value="">{t('methodology.no_swimlane')}</option>
              {eff.config.kanban.swimlanes.map((lane) =>
                <option key={lane} value={lane}>{lane}</option>)}
            </Select>
            <Select className="input" data-testid="agile-new-sprint" value={itemForm.sprint_id}
              aria-label={t('methodology.tab_sprints')}
              onChange={(e) => setItemForm({ ...itemForm, sprint_id: e.target.value })}>
              <option value="">{t('methodology.no_sprint')}</option>
              {board.sprints.filter((sp) => sp.status !== 'closed' && sp.status !== 'cancelled')
                .map((sp) => <option key={sp.id} value={sp.id}>{sp.name}</option>)}
            </Select>
            <input className="input" data-testid="agile-new-ac"
              aria-label={t('methodology.acceptance_criteria')}
              placeholder={t('methodology.acceptance_criteria')}
              value={itemForm.acceptance_criteria}
              onChange={(e) => setItemForm({ ...itemForm, acceptance_criteria: e.target.value })} />
            <button type="button" className="btn btn-accent" data-testid="agile-create-item"
              disabled={!newTitle.trim()} onClick={() => setCreateOpen(true)}>{t('methodology.add_item')}</button>
          </div>
          <ul className="space-y-1 text-sm">
            {board.items.filter((i) => i.status === 'backlog').map((i) => (
              <li key={i.id}>{i.title} · {i.priority}{i.story_points !== null ? ` · ${i.story_points}` : ''}</li>
            ))}
          </ul>
        </section>
      )}
      {active === 'board' && (
        <section data-testid="agile-panel-board" className="space-y-3">
          <label className="block max-w-sm text-sm">{t('methodology.swimlanes')}
            <Select className="input mt-1 w-full" data-testid="agile-lane-filter" value={laneFilter}
              onChange={(e) => setLaneFilter(e.target.value)}>
              <option value="">{t('methodology.all_swimlanes')}</option>
              {eff.config.kanban.swimlanes.map((lane) =>
                <option key={lane} value={lane}>{lane}</option>)}
            </Select></label>
          <div className="grid gap-3 md:grid-cols-5">
          {COLUMNS.map((col) => (
            <div key={col} data-testid={`agile-column-${col}`} className="space-y-2 rounded border border-line p-2"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const item = board.items.find((i) => i.id === e.dataTransfer.getData('text/agile-item'));
                if (!item) return;
                const siblings = byColumn(col).filter((i) => i.id !== item.id);
                const rank = siblings.length > 0
                  ? Math.max(...siblings.map((i) => i.rank)) + 1 : 1;
                if (item.board_column !== col || item.rank !== rank) {
                  setPending({ item, column: col, rank });
                }
              }}>
              <h2 className="font-semibold text-sm">{t(`methodology.column_${col}`)} ({byColumn(col).length}
                {col !== 'done' && eff.config.kanban.wip_limits[col as 'backlog'] > 0
                  ? `/${eff.config.kanban.wip_limits[col as 'backlog']}` : ''})</h2>
              {byColumn(col).map(card)}
            </div>
          ))}
          </div>
        </section>
      )}
      {active === 'sprints' && (
        <section data-testid="agile-panel-sprints" className="space-y-3 text-sm">
          <form className="card grid gap-2 p-3 md:grid-cols-3" data-testid="agile-sprint-create-form"
            onSubmit={(e) => { e.preventDefault(); ask(t('methodology.create_sprint'), async (reason) => {
              const created = await api.post<{ id?: string }>(`/projects/${id}/agile/sprints`, { body: { ...sprintForm,
                starts_on: sprintForm.starts_on || null, ends_on: sprintForm.ends_on || null,
                goal: sprintForm.goal || null, reason } });
              // DOM-36: propose the four sprint ceremonies from the cadence
              // settings (agile_board_config.ceremonies) for human creation.
              const start = sprintForm.starts_on ? Date.parse(`${sprintForm.starts_on}T09:00:00Z`) : Date.now();
              const lengthMs = eff.config.scrum.sprint_length_days * 86_400_000;
              const ceremonies = eff.agile_board_config?.ceremonies ?? {};
              const at = (offsetMs: number) => new Date(start + offsetMs).toISOString();
              setCeremonyProposal({
                sprintName: sprintForm.name,
                sprintId: created?.id ?? null,
                rows: [
                  { kind: 'sprint_planning', configKey: 'planning', startsAt: at(0),
                    duration: ceremonies.planning?.duration_minutes ?? 120 },
                  { kind: 'backlog_refinement', configKey: 'refinement', startsAt: at(lengthMs / 2),
                    duration: ceremonies.refinement?.duration_minutes ?? 60 },
                  { kind: 'sprint_review', configKey: 'review', startsAt: at(lengthMs - 86_400_000),
                    duration: ceremonies.review?.duration_minutes ?? 60 },
                  { kind: 'sprint_retro', configKey: 'retro', startsAt: at(lengthMs - 43_200_000),
                    duration: ceremonies.retro?.duration_minutes ?? 45 },
                ],
              });
              return created;
            }); }}>
            <label>{t('methodology.sprint_name')}<input required className="input mt-1 w-full" data-testid="agile-sprint-name"
              value={sprintForm.name} onChange={(e) => setSprintForm({ ...sprintForm, name: e.target.value })} /></label>
            <label>{t('methodology.sprint_goal')}<input className="input mt-1 w-full" data-testid="agile-sprint-goal"
              value={sprintForm.goal} onChange={(e) => setSprintForm({ ...sprintForm, goal: e.target.value })} /></label>
            <label>{t('methodology.status')}<Select className="input mt-1 w-full" data-testid="agile-sprint-status"
              value={sprintForm.status} onChange={(e) => setSprintForm({ ...sprintForm, status: e.target.value })}>
              {['planned', 'active'].map((s) => <option key={s} value={s}>{t(`methodology.sprint_${s}`)}</option>)}
            </Select></label>
            <label>{t('methodology.starts_on')}<input type="date" className="input mt-1 w-full" data-testid="agile-sprint-starts"
              value={sprintForm.starts_on} onChange={(e) => {
                const start = e.target.value;
                const end = start ? new Date(Date.parse(start)
                  + (eff.config.scrum.sprint_length_days - 1) * 86_400_000)
                  .toISOString().slice(0, 10) : sprintForm.ends_on;
                setSprintForm({ ...sprintForm, starts_on: start, ends_on: end }); }} /></label>
            <label>{t('methodology.ends_on')}<input type="date" className="input mt-1 w-full" data-testid="agile-sprint-ends"
              value={sprintForm.ends_on} onChange={(e) => setSprintForm({ ...sprintForm, ends_on: e.target.value })} /></label>
            <label>{t('methodology.capacity_points')}<input type="number" min={0} className="input mt-1 w-full" data-testid="agile-sprint-capacity"
              value={sprintForm.capacity_points}
              onChange={(e) => setSprintForm({ ...sprintForm, capacity_points: Number(e.target.value) })} /></label>
            <button type="submit" className="btn btn-accent" data-testid="agile-sprint-create"
              disabled={sprintForm.status === 'active'
                && eff.config.scrum.require_sprint_goal !== false && !sprintForm.goal.trim()}>
              {t('methodology.create_sprint')}</button>
            {sprintForm.status === 'active' && !sprintForm.goal.trim() && (
              <p role="alert" data-testid="agile-sprint-goal-required">
                {t('methodology.sprint_goal_required')}</p>)}
          </form>
          {ceremonyProposal && (
            <section className="card space-y-2 p-3" data-testid="agile-ceremony-proposal">
              <h2 className="font-semibold">{t('methodology.ceremony_proposal_title', { sprint: ceremonyProposal.sprintName })}</h2>
              <ul className="space-y-1">
                {ceremonyProposal.rows.map((r) => (
                  <li key={r.kind} data-testid={`agile-ceremony-proposal-${r.kind}`} className="flex flex-wrap gap-2">
                    <span className="font-medium">{t(`methodology.ceremony_${r.kind}`)}</span>
                    <span dir="ltr">{r.startsAt.slice(0, 16).replace('T', ' ')}</span>
                    <span>{r.duration} {t('methodology.minutes')}</span>
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                <button type="button" className="btn btn-accent" data-testid="agile-ceremony-proposal-create"
                  onClick={() => ask(t('methodology.ceremony_proposal_create'), async (reason) => {
                    for (const r of ceremonyProposal.rows) {
                      const meeting = await api.post<{ id: string }>('/meetings', { body: {
                        title: `${ceremonyProposal.sprintName} — ${t(`methodology.ceremony_${r.kind}`)}`,
                        starts_at: r.startsAt,
                        ends_at: new Date(Date.parse(r.startsAt) + r.duration * 60_000).toISOString(),
                        provider: 'none', participants: [],
                      } });
                      await api.post(`/projects/${id}/methodology/ceremonies`, { body: {
                        meeting_id: meeting.id, ceremony_kind: r.kind,
                        sprint_id: ceremonyProposal.sprintId, reason } });
                    }
                    setCeremonyProposal(null);
                  })}>
                  {t('methodology.ceremony_proposal_create')}
                </button>
                <button type="button" className="btn" data-testid="agile-ceremony-proposal-dismiss"
                  onClick={() => setCeremonyProposal(null)}>
                  {t('methodology.ceremony_proposal_dismiss')}
                </button>
              </div>
            </section>
          )}
          {board.sprints.map((s: AgileSprint) => {
            const cf = closeForm[s.id] ?? { next: '', retro_notes: '' };
            const retro = s.retro as { notes?: string; draft_from?: Record<string, number> };
            return (
            <article key={s.id} className="card space-y-2 p-3" data-testid={`agile-sprint-${s.id}`}>
              <p className="font-semibold">{s.name} · {t(`methodology.sprint_${s.status}`)}</p>
              <p>{s.goal ?? ''}</p>
              <p data-testid={`agile-sprint-capacity-line-${s.id}`}>{t('methodology.capacity_points')}: {s.capacity_points} · {t('methodology.committed')}: {s.committed_points} · {t('methodology.completed')}: {s.completed_points}
                {s.capacity_points > 0 && s.committed_points > s.capacity_points
                  ? ` · ${t('methodology.over_capacity')}` : ''}
                {s.velocity_points !== null ? ` · ${t('methodology.velocity_snapshot')}: ${s.velocity_points}` : ''}</p>
              {retro.notes && <p data-testid={`agile-sprint-retro-${s.id}`}>{t('methodology.retro_notes')}: {retro.notes}</p>}
              {retro.draft_from && <p>{t('methodology.rollover')}: {retro.draft_from.rolled_over_items ?? 0}</p>}
              {s.status !== 'closed' && s.status !== 'cancelled' && (
                <div className="grid gap-2 md:grid-cols-3">
                  <label>{t('methodology.rollover_to')}
                    <Select className="input mt-1 w-full" data-testid={`agile-sprint-next-${s.id}`} value={cf.next}
                      onChange={(e) => setCloseForm({ ...closeForm, [s.id]: { ...cf, next: e.target.value } })}>
                      <option value="">{t('methodology.backlog_rollover')}</option>
                      {board.sprints.filter((x) => x.id !== s.id && x.status !== 'closed' && x.status !== 'cancelled')
                        .map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </Select></label>
                  <label>{t('methodology.retro_notes')}
                    <textarea className="input mt-1 w-full" data-testid={`agile-sprint-retro-input-${s.id}`} value={cf.retro_notes}
                      onChange={(e) => setCloseForm({ ...closeForm, [s.id]: { ...cf, retro_notes: e.target.value } })} /></label>
                  <div className="flex items-end gap-2">
                    {s.status === 'planned' && (
                      <button type="button" className="btn" data-testid={`agile-sprint-activate-${s.id}`}
                        disabled={eff.config.scrum.require_sprint_goal !== false && !s.goal}
                        title={eff.config.scrum.require_sprint_goal !== false && !s.goal
                          ? t('methodology.sprint_goal_required') : undefined}
                        onClick={() => ask(t('methodology.sprint_active'), (reason) =>
                          api.put(`/projects/${id}/agile/sprints/${s.id}`,
                            { version: s.version, body: { status: 'active', reason } }))}>
                        {t('methodology.sprint_active')}</button>)}
                    <button type="button" className="btn btn-accent" data-testid={`agile-sprint-close-${s.id}`}
                      onClick={() => ask(t('methodology.close_sprint'), (reason) =>
                        api.put(`/projects/${id}/agile/sprints/${s.id}`, { version: s.version, body: {
                          status: 'closed', next_sprint_id: cf.next || null,
                          retro: { notes: cf.retro_notes, went_well: [], improve: [], actions: [] }, reason } }))}>
                      {t('methodology.close_sprint')}</button>
                  </div>
                </div>)}
            </article>); })}
        </section>
      )}
      {active === 'releases' && (
        <section data-testid="agile-panel-releases" className="space-y-3 text-sm">
          <form className="card grid gap-2 p-3 md:grid-cols-3" data-testid="agile-release-create-form"
            onSubmit={(e) => { e.preventDefault(); ask(t('methodology.create_release'), (reason) =>
              api.post(`/projects/${id}/agile/releases`, { body: { ...releaseForm,
                version_label: releaseForm.version_label || null,
                target_date: releaseForm.target_date || null,
                handover_record_ref: releaseForm.handover_record_ref || null,
                site_id: releaseForm.site_id || null,
                om_workflow_ref: releaseForm.om_workflow_ref || null,
                governance_decision_ref: releaseForm.governance_decision_ref || null, reason } })); }}>
            <label>{t('methodology.release_name')}<input required className="input mt-1 w-full" data-testid="agile-release-name"
              value={releaseForm.name} onChange={(e) => setReleaseForm({ ...releaseForm, name: e.target.value })} /></label>
            <label>{t('methodology.version_label')}<input className="input mt-1 w-full" data-testid="agile-release-version"
              value={releaseForm.version_label} onChange={(e) => setReleaseForm({ ...releaseForm, version_label: e.target.value })} /></label>
            <label>{t('methodology.target_date')}<input type="date" className="input mt-1 w-full" data-testid="agile-release-target"
              value={releaseForm.target_date} onChange={(e) => setReleaseForm({ ...releaseForm, target_date: e.target.value })} /></label>
            <label>{t('methodology.handover_mode')}<Select className="input mt-1 w-full" data-testid="agile-release-handover-mode"
              value={releaseForm.handover_mode} onChange={(e) => setReleaseForm({ ...releaseForm, handover_mode: e.target.value })}>
              {['standard', 'agile_release',
                ...(eff.config.hybrid.stage_gates_enabled ? ['hybrid_stage_gate'] : [])].map((m) =>
                <option key={m} value={m}>{t(`methodology.handover_${m}`)}</option>)}
            </Select></label>
            <label>{t('methodology.site')}<Select className="input mt-1 w-full" data-testid="agile-release-site"
              value={releaseForm.site_id} onChange={(e) => setReleaseForm({ ...releaseForm, site_id: e.target.value })}>
              <option value="">{t('methodology.no_site')}</option>
              {(board.sites ?? []).map((s) => <option key={s.id} value={s.id}>{s.site_code} — {s.name}</option>)}
            </Select></label>
            <label>{t('methodology.handover_record')}<input className="input mt-1 w-full" data-testid="agile-release-handover-ref"
              value={releaseForm.handover_record_ref}
              onChange={(e) => setReleaseForm({ ...releaseForm, handover_record_ref: e.target.value })} /></label>
            <label>{t('methodology.om_workflow')}<input className="input mt-1 w-full" data-testid="agile-release-om-ref"
              value={releaseForm.om_workflow_ref}
              onChange={(e) => setReleaseForm({ ...releaseForm, om_workflow_ref: e.target.value })} /></label>
            <label>{t('methodology.scope_change_percent')}<input type="number" min={0} className="input mt-1 w-full"
              data-testid="agile-release-scope" value={releaseForm.scope_change_percent}
              onChange={(e) => setReleaseForm({ ...releaseForm, scope_change_percent: Number(e.target.value) })} /></label>
            <label>{t('methodology.governance_decision')}<input className="input mt-1 w-full" data-testid="agile-release-governance-ref"
              value={releaseForm.governance_decision_ref}
              onChange={(e) => setReleaseForm({ ...releaseForm, governance_decision_ref: e.target.value })} /></label>
            <p className="text-mute">{t('methodology.hybrid_gate_note')}: {eff.config.hybrid.fix_flex_tolerance_percent}%</p>
            <button type="submit" className="btn btn-accent" data-testid="agile-release-create">{t('methodology.create_release')}</button>
          </form>
          {board.releases.map((r: AgileRelease) => (
            <article key={r.id} className="card space-y-2 p-3" data-testid={`agile-release-${r.id}`}>
              <p className="font-semibold">{r.name}{r.version_label ? ` · ${r.version_label}` : ''} · {t(`methodology.release_${r.status}`)}</p>
              <p>{t('methodology.handover')}: {t(`methodology.handover_${r.handover_mode}`)}
                {r.handover_record_ref ? ` · ${r.handover_record_ref}` : ''}
                {r.site_id ? ` · ${(board.sites ?? []).find((s) => s.id === r.site_id)?.site_code ?? ''}` : ''}
                {r.om_workflow_ref ? ` · O&M: ${r.om_workflow_ref}` : ''}
                {` · ${t('methodology.scope_change_percent')}: ${r.scope_change_percent}%`}</p>
              <div className="flex flex-wrap gap-2">
                {['ready', 'released', 'handed_over', 'cancelled'].filter((s) => s !== r.status).map((s) => (
                  <button key={s} type="button" className="btn" data-testid={`agile-release-move-${s}-${r.id}`}
                    onClick={() => ask(t(`methodology.release_${s}`), async (reason) => {
                      const moved = await api.put(`/projects/${id}/agile/releases/${r.id}`,
                        { version: r.version, body: { status: s, reason } });
                      // DOM-36: a released release automatically opens its
                      // PAC handover batch and first custody transfer.
                      if (s === 'released' && me.data?.user.id) {
                        const owner = eff.roles.find((x) => x.role === 'release_manager' && x.is_primary)
                          ?? eff.roles.find((x) => x.role === 'release_manager');
                        const batch = await api.post<{ id: string }>(
                          `/projects/${id}/methodology/handover-batches`, { body: {
                            batch_code: `REL-${r.version_label ?? r.name}`.slice(0, 80),
                            acceptance_stage: 'pac', release_id: r.id, site_id: r.site_id,
                            owner_id: owner?.user_id ?? me.data.user.id,
                            due_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
                            om_workflow_ref: r.om_workflow_ref, reason } });
                        await api.post(
                          `/projects/${id}/methodology/handover-batches/${batch.id}/custody`, { body: {
                            from_user_id: me.data.user.id,
                            to_user_id: owner?.user_id ?? me.data.user.id,
                            asset_ref: `${r.name}${r.version_label ? ` ${r.version_label}` : ''}`,
                            reason } });
                      }
                      return moved;
                    })}>
                    {t(`methodology.release_${s}`)}</button>
                ))}
              </div>
            </article>
          ))}
        </section>
      )}
      {active === 'agile_metrics' && (
        <section data-testid="agile-panel-agile_metrics" className="space-y-2 text-sm">
          <ul>
            <li>{t('methodology.total_items')}: {board.metrics.total_items}</li>
            <li>{t('methodology.done_items')}: {board.metrics.done_items}</li>
            <li>{t('methodology.blocked_items')}: {board.metrics.blocked_items}</li>
            <li>{t('methodology.remaining_points')}: {board.metrics.remaining_points}</li>
            <li>{t('methodology.cycle_time')}: {board.metrics.avg_cycle_hours ?? '—'}</li>
            <li>{t('methodology.lead_time')}: {board.metrics.avg_lead_hours ?? '—'}</li>
          </ul>
          <h2 className="font-semibold">{t('methodology.burndown')}</h2>
          <ul data-testid="agile-burndown">
            {board.burndown.slice(-14).map((d) => {
              const max = Math.max(1, ...board.burndown.map((x) => x.remaining_points));
              return (
              <li key={d.day} className="flex items-center gap-2">
                <span dir="ltr">{d.day}</span>
                <span className="inline-block h-3 rounded bg-accent" aria-hidden
                  style={{ width: `${Math.round((d.remaining_points / max) * 160)}px` }} />
                <span>{d.remaining_points} {t('methodology.remaining_points')}
                  {d.ideal_remaining_points !== undefined
                    ? ` · ${t('methodology.ideal')}: ${Math.round(d.ideal_remaining_points)}` : ''}</span>
              </li>); })}
          </ul>
          <h2 className="font-semibold">{t('methodology.velocity')}</h2>
          <ul>
            {board.metrics.velocity_history.map((v) => (
              <li key={v.sprint_id}>{v.name}: {v.velocity_points ?? '—'}</li>
            ))}
          </ul>
          {(() => {
            const done = board.metrics.velocity_history
              .map((v) => v.velocity_points).filter((v): v is number => v !== null);
            if (done.length === 0) return null;
            const avg = done.reduce((a, b) => a + b, 0) / done.length;
            return <p data-testid="agile-velocity-forecast">
              {t('methodology.velocity_average')}: {avg.toFixed(1)}
              {avg > 0 ? ` · ${t('methodology.sprints_remaining')}: ${Math.ceil(board.metrics.remaining_points / avg)}` : ''}
            </p>;
          })()}
          <KanbanFlowPanel board={board} />
        </section>
      )}
      {active === 'ceremonies' && <CeremoniesPanel board={board} ask={ask} saveConfig={saveConfig} />}
      {active === 'definitions' && <DefinitionsPanel board={board} ask={ask} saveConfig={saveConfig} />}
      {active === 'hybrid' && <HybridPanel board={board} />}
      {active === 'waterfall' && <WaterfallPanel board={board} />}
      {active === 'linkage' && <MethodologyLinkagePanel projectId={id} />}
      {active === 'roles' && (
        <section data-testid="agile-panel-roles" className="space-y-3 text-sm">
          <div className="card grid gap-2 p-3 md:grid-cols-3">
            <PeoplePicker id="agile-role-person" single value={roleForm.people}
              onChange={(people) => setRoleForm({ ...roleForm, people })} />
            <label>{t('methodology.role')}<Select className="input mt-1 w-full" data-testid="agile-role-select"
              value={roleForm.role} onChange={(e) => setRoleForm({ ...roleForm, role: e.target.value })}>
              {METHODOLOGY_ROLES.map((r) => <option key={r} value={r}>{t(`methodology.role_${r}`)}</option>)}
            </Select></label>
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="agile-role-primary" checked={roleForm.is_primary}
                onChange={(e) => setRoleForm({ ...roleForm, is_primary: e.target.checked })} />
              {t('methodology.primary')}</label>
            <button type="button" className="btn btn-accent" data-testid="agile-role-add"
              disabled={roleForm.people.length === 0}
              onClick={() => ask(t('methodology.assign_role'), (reason) =>
                api.post(`/projects/${id}/methodology/roles`, { body: {
                  user_id: roleForm.people[0].id, role: roleForm.role,
                  is_primary: roleForm.is_primary, reason } }))}>
              {t('methodology.assign_role')}</button>
          </div>
          <ul className="space-y-1">
            {eff.roles.map((r) => (
              <li key={r.id} className="card flex flex-wrap items-center gap-2 p-3" data-testid={`agile-role-row-${r.id}`}>
                <span>{t(`methodology.role_${r.role}`)}: {r.display_name ?? r.employee_id ?? ''}</span>
                {r.is_primary && <span className="rounded border border-line px-2 text-xs">{t('methodology.primary')}</span>}
                <button type="button" className="btn" data-testid={`agile-role-remove-${r.id}`}
                  onClick={() => ask(t('methodology.remove_role'), (reason) =>
                    api.del(`/projects/${id}/methodology/roles/${r.id}`, { version: r.version, body: { reason } }))}>
                  {t('methodology.remove_role')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {active === 'switch' && (
        <section data-testid="agile-panel-switch" className="card space-y-3 p-4 text-sm">
          <p>{t('methodology.current_methodology')}: {t(`methodology.${eff.delivery_methodology}`)}</p>
          <p data-testid="agile-switch-allowed">{t('methodology.allow_switch_after_start')}:{' '}
            {eff.config.allow_switch_after_start ? t('methodology.yes') : t('methodology.no')}</p>
          {!eff.config.allow_switch_after_start
            && (board.sprints.length > 0 || board.items.length > 0 || board.releases.length > 0) && (
            <p role="alert" className="card p-3" data-testid="agile-switch-refusal">
              {t('methodology.switch_refused_started')}{' '}
              <Link className="text-accent hover:underline" data-testid="agile-switch-settings-link"
                to="/admin/settings/pmo/methodology-agile">
                {t('methodology.settings_link')}
              </Link>
            </p>
          )}
          <label className="block max-w-sm">{t('methodology.switch_to')}
            <Select className="input mt-1 w-full" data-testid="agile-switch-select" value={switchTo}
              onChange={(e) => setSwitchTo(e.target.value as Methodology)}>
              {METHODS.map((m) => <option key={m} value={m}>{t(`methodology.${m}`)}</option>)}
            </Select></label>
          <label className="block max-w-sm">{t('methodology.handover_mode')}
            <Select className="input mt-1 w-full" data-testid="agile-switch-handover" value={handoverMode}
              onChange={(e) => setHandoverMode(e.target.value)}>
              {['standard', 'agile_release', 'hybrid_stage_gate'].map((m) =>
                <option key={m} value={m}>{t(`methodology.handover_${m}`)}</option>)}
            </Select></label>
          <button type="button" className="btn btn-accent" data-testid="agile-switch-save"
            disabled={!eff.config.allow_switch_after_start
              && switchTo !== eff.delivery_methodology
              && (board.sprints.length > 0 || board.items.length > 0 || board.releases.length > 0)}
            onClick={() => ask(t('methodology.switch_to'), (reason) =>
              api.put(`/projects/${id}/methodology`, { version: eff.version, body: {
                delivery_methodology: switchTo, handover_mode: handoverMode, reason } }))}>
            {t('methodology.switch_to')}</button>
        </section>
      )}
      {active === 'rollup' && (
        <section data-testid="agile-panel-rollup" className="space-y-2 text-sm">
          {rollup.isError && <p role="alert" className="card p-3">{errText(rollup.error, t)}</p>}
          {!rollup.data && !rollup.isError && <QueryFallback queries={[rollup]} testid="agile-rollup-loading" />}
          {rollup.data && (
            <div data-testid="agile-rollup-table" role="table" aria-label={t('methodology.tab_rollup')}>
              <div role="row" className="grid grid-cols-6 gap-2 font-semibold">
                <span>{t('methodology.methodology')}</span><span>{t('methodology.projects')}</span>
                <span>{t('methodology.open_items')}</span><span>{t('methodology.done_items')}</span>
                <span>{t('methodology.remaining_points')}</span><span>{t('methodology.handed_over_releases')}</span>
              </div>
              {METHODS.map((m) => {
                const row = rollup.data.by_methodology.find((x) => x.delivery_methodology === m);
                return (
                  <div role="row" key={m} data-testid={`agile-rollup-${m}`} className="grid grid-cols-6 gap-2">
                    <span>{t(`methodology.${m}`)}</span><span>{row?.projects ?? 0}</span>
                    <span>{row?.open_items ?? 0}</span><span>{row?.done_items ?? 0}</span>
                    <span>{row?.remaining_points ?? 0}</span><span>{row?.handed_over_releases ?? 0}</span>
                  </div>); })}
            </div>)}
        </section>
      )}
      {active === 'ai' && (
        <section data-testid="agile-panel-ai" className="space-y-3 text-sm">
          <p>{t('methodology.ai_note')} · can_execute=false · {t('methodology.human_in_the_loop')}</p>
          <button type="button" className="btn btn-accent" data-testid="agile-ai-load" disabled={ai.isPending}
            onClick={() => ai.mutate({ scope: 'project' })}>{t('methodology.load_suggestions')}</button>
          {ai.isError && <p role="alert" className="card p-3">{errText(ai.error, t)}</p>}
          {ai.data && !ai.data.enabled && <p data-testid="agile-ai-disabled">{t('methodology.ai_disabled')}</p>}
          {ai.data?.suggestions.map((s, i) => {
            const key = `${s.kind}-${s.work_item_id ?? s.release_id ?? s.role ?? s.column ?? i}`;
            const decision = aiDecisions[key];
            return (
              <article key={key} className="card space-y-2 p-3" data-testid={`agile-ai-suggestion-${i}`}>
                <p>{document.documentElement.lang === 'ar' ? s.ar : s.en}</p>
                {decision
                  ? <p data-testid={`agile-ai-decision-${i}`}>{t(`methodology.ai_${decision}`)}</p>
                  : <div className="flex gap-2">
                      <button type="button" className="btn btn-accent" data-testid={`agile-ai-accept-${i}`}
                        onClick={() => ask(t('methodology.ai_accept'), (reason) =>
                          api.post(`/projects/${id}/methodology/ai-decisions`, { body: {
                            suggestion_key: key, kind: s.kind, decision: 'accepted',
                            suggestion: s, reason } })
                            .then(() => setAiDecisions({ ...aiDecisions, [key]: 'accepted' })))}>
                        {t('methodology.ai_accept')}</button>
                      <button type="button" className="btn" data-testid={`agile-ai-reject-${i}`}
                        onClick={() => ask(t('methodology.ai_reject'), (reason) =>
                          api.post(`/projects/${id}/methodology/ai-decisions`, { body: {
                            suggestion_key: key, kind: s.kind, decision: 'rejected',
                            suggestion: s, reason } })
                            .then(() => setAiDecisions({ ...aiDecisions, [key]: 'rejected' })))}>
                        {t('methodology.ai_reject')}</button>
                    </div>}
              </article>); })}
        </section>
      )}
      {active === 'absence' && (
        <section data-testid="agile-panel-absence" className="space-y-2 text-sm">
          {absence.isError && <p role="alert" className="card p-3">{errText(absence.error, t)}</p>}
          {!absence.data && !absence.isError && <QueryFallback queries={[absence]} testid="agile-absence-loading" />}
          {absence.data?.roles
            .filter((r) => r.role === 'product_owner' || r.role === 'scrum_master')
            .map((r) => (
              <article key={`${r.role}-${r.user_id}`} className="card p-3"
                data-testid={`agile-absence-${r.role}`}>
                <p>{t(`methodology.role_${r.role}`)}: {r.display_name ?? ''}</p>
                <p>{r.absent ? t('methodology.absent') : t('methodology.present')} ·{' '}
                  {r.covered ? t('methodology.covered') : t('methodology.not_covered')}
                  {r.delegate_display_name ? ` · ${t('methodology.delegate')}: ${r.delegate_display_name}` : ''}</p>
              </article>))}
          {absence.data && absence.data.missing_required_roles.length > 0 && (
            <p role="alert" id="agile-absence-missing-roles" className="card p-3">{t('methodology.missing_roles')}:{' '}
              {absence.data.missing_required_roles.map((r) => t(`methodology.role_${r}`)).join(', ')}</p>)}
        </section>
      )}
      {action && (
        <FormDialog open onClose={() => setAction(null)} testid="agile-action-dialog"
          title={action.title} busy={act.isPending}
          error={act.isError ? errText(act.error, t) : null}
          onSubmit={(reason) => act.mutate({ ...action, reason },
            { onSuccess: () => { toast(t('settings.audited')); setAction(null); } })} />
      )}
      {pending && (
        <FormDialog open onClose={() => setPending(null)} testid="agile-move-dialog"
          title={t('methodology.move_to')} busy={move.isPending}
          error={move.isError ? errText(move.error, t) : null}
          onSubmit={(reason) => move.mutate({ ...pending, reason },
            { onSuccess: () => { toast(t('settings.audited')); setPending(null); } })} />
      )}
      {createOpen && (
        <FormDialog open onClose={() => setCreateOpen(false)} testid="agile-create-dialog"
          title={t('methodology.add_item')} busy={create.isPending}
          error={create.isError ? errText(create.error, t) : null}
          onSubmit={(reason) => create.mutate({ title: newTitle.trim(), reason },
            { onSuccess: () => { toast(t('settings.audited')); setCreateOpen(false); setNewTitle(''); } })} />
      )}
    </main>
  );
}
