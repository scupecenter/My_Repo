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
import { MethodologyLinkagePanel } from './MethodologyLinkagePanel';
import type { UserPickerItem } from '@/api/types';

const COLUMNS = ['backlog', 'ready', 'in_progress', 'review', 'done'] as const;
const TABS = ['backlog', 'sprints', 'board', 'releases', 'agile_metrics'] as const;
const EXTRA_TABS = ['roles', 'switch', 'rollup', 'ai', 'absence', 'linkage'] as const;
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
  const [pending, setPending] = useState<{ item: AgileItem; column: string } | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const invalidate = () => void qc.invalidateQueries({ queryKey: methodologyKeys.board(id) });
  const move = useMutation<AgileItem, ApiError, { item: AgileItem; column: string; reason: string }>({
    mutationFn: ({ item, column, reason }) => api.put(`/projects/${id}/agile/work-items/${item.id}`,
      { version: item.version, body: { status: column, board_column: column, reason } }),
    onSettled: invalidate,
  });
  const create = useMutation<AgileItem, ApiError, { title: string; reason: string }>({
    mutationFn: ({ title, reason }) => api.post(`/projects/${id}/agile/work-items`,
      { body: { title, kind: 'story', status: 'backlog', reason } }),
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
  const [aiDecisions, setAiDecisions] = useState<Record<string, 'accepted' | 'rejected'>>({});
  const rollup = useMethodologyRollup((params.get('tab') ?? '') === 'rollup');
  const absence = useMethodologyAbsence(id, (params.get('tab') ?? '') === 'absence');
  const ai = useMethodologyAi(id);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="agile-page-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="agile-page-loading" />;
  const board = q.data;
  const eff = board.effective;
  const visible = TABS.filter((tab) => eff.visible_tabs.includes(tab));
  const requested = params.get('tab') ?? '';
  const active = visible.includes(requested as typeof TABS[number])
    || EXTRA_TABS.includes(requested as typeof EXTRA_TABS[number])
    ? requested : (visible[0] ?? 'roles');
  const byColumn = (col: string) => board.items.filter((i) => i.board_column === col && i.status !== 'cancelled');
  const card = (item: AgileItem) => (
    <article key={item.id} draggable data-testid={`agile-card-${item.id}`}
      className="space-y-1 rounded border border-line bg-surface p-2 text-sm"
      onDragStart={(e) => e.dataTransfer.setData('text/agile-item', item.id)}>
      <p className="font-medium">{item.title}</p>
      <p className="text-xs text-mute">
        {t(`methodology.kind_${item.kind}`)} · {item.priority}
        {item.story_points !== null ? ` · ${item.story_points} ${t('methodology.points')}` : ''}
        {item.due_at ? ` · ${t('methodology.due')}: ${item.due_at.slice(0, 10)}` : ''}
      </p>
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
        {EXTRA_TABS.map((tab) => (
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
        <section data-testid="agile-panel-board" className="grid gap-3 md:grid-cols-5">
          {COLUMNS.map((col) => (
            <div key={col} data-testid={`agile-column-${col}`} className="space-y-2 rounded border border-line p-2"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const item = board.items.find((i) => i.id === e.dataTransfer.getData('text/agile-item'));
                if (item && item.board_column !== col) setPending({ item, column: col });
              }}>
              <h2 className="font-semibold text-sm">{t(`methodology.column_${col}`)} ({byColumn(col).length})</h2>
              {byColumn(col).map(card)}
            </div>
          ))}
        </section>
      )}
      {active === 'sprints' && (
        <section data-testid="agile-panel-sprints" className="space-y-3 text-sm">
          <form className="card grid gap-2 p-3 md:grid-cols-3" data-testid="agile-sprint-create-form"
            onSubmit={(e) => { e.preventDefault(); ask(t('methodology.create_sprint'), (reason) =>
              api.post(`/projects/${id}/agile/sprints`, { body: { ...sprintForm,
                starts_on: sprintForm.starts_on || null, ends_on: sprintForm.ends_on || null,
                goal: sprintForm.goal || null, reason } })); }}>
            <label>{t('methodology.sprint_name')}<input required className="input mt-1 w-full" data-testid="agile-sprint-name"
              value={sprintForm.name} onChange={(e) => setSprintForm({ ...sprintForm, name: e.target.value })} /></label>
            <label>{t('methodology.sprint_goal')}<input className="input mt-1 w-full" data-testid="agile-sprint-goal"
              value={sprintForm.goal} onChange={(e) => setSprintForm({ ...sprintForm, goal: e.target.value })} /></label>
            <label>{t('methodology.status')}<Select className="input mt-1 w-full" data-testid="agile-sprint-status"
              value={sprintForm.status} onChange={(e) => setSprintForm({ ...sprintForm, status: e.target.value })}>
              {['planned', 'active'].map((s) => <option key={s} value={s}>{t(`methodology.sprint_${s}`)}</option>)}
            </Select></label>
            <label>{t('methodology.starts_on')}<input type="date" className="input mt-1 w-full" data-testid="agile-sprint-starts"
              value={sprintForm.starts_on} onChange={(e) => setSprintForm({ ...sprintForm, starts_on: e.target.value })} /></label>
            <label>{t('methodology.ends_on')}<input type="date" className="input mt-1 w-full" data-testid="agile-sprint-ends"
              value={sprintForm.ends_on} onChange={(e) => setSprintForm({ ...sprintForm, ends_on: e.target.value })} /></label>
            <label>{t('methodology.capacity_points')}<input type="number" min={0} className="input mt-1 w-full" data-testid="agile-sprint-capacity"
              value={sprintForm.capacity_points}
              onChange={(e) => setSprintForm({ ...sprintForm, capacity_points: Number(e.target.value) })} /></label>
            <button type="submit" className="btn btn-accent" data-testid="agile-sprint-create">{t('methodology.create_sprint')}</button>
          </form>
          {board.sprints.map((s: AgileSprint) => {
            const cf = closeForm[s.id] ?? { next: '', retro_notes: '' };
            const retro = s.retro as { notes?: string; draft_from?: Record<string, number> };
            return (
            <article key={s.id} className="card space-y-2 p-3" data-testid={`agile-sprint-${s.id}`}>
              <p className="font-semibold">{s.name} · {t(`methodology.sprint_${s.status}`)}</p>
              <p>{s.goal ?? ''}</p>
              <p>{t('methodology.committed')}: {s.committed_points} · {t('methodology.completed')}: {s.completed_points}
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
              {['standard', 'agile_release', 'hybrid_stage_gate'].map((m) =>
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
                    onClick={() => ask(t(`methodology.release_${s}`), (reason) =>
                      api.put(`/projects/${id}/agile/releases/${r.id}`,
                        { version: r.version, body: { status: s, reason } }))}>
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
            {board.burndown.slice(-7).map((d) => (
              <li key={d.day}><span dir="ltr">{d.day}</span>: {d.remaining_points} {t('methodology.remaining_points')}</li>
            ))}
          </ul>
          <h2 className="font-semibold">{t('methodology.velocity')}</h2>
          <ul>
            {board.metrics.velocity_history.map((v) => (
              <li key={v.sprint_id}>{v.name}: {v.velocity_points ?? '—'}</li>
            ))}
          </ul>
        </section>
      )}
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
                        onClick={() => setAiDecisions({ ...aiDecisions, [key]: 'accepted' })}>
                        {t('methodology.ai_accept')}</button>
                      <button type="button" className="btn" data-testid={`agile-ai-reject-${i}`}
                        onClick={() => setAiDecisions({ ...aiDecisions, [key]: 'rejected' })}>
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
      {active === 'linkage' && <MethodologyLinkagePanel projectId={id} />}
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
