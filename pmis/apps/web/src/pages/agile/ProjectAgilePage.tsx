import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';
import { methodologyKeys, useAgileBoard, type AgileItem } from '@/api/methodology';

const COLUMNS = ['backlog', 'ready', 'in_progress', 'review', 'done'] as const;
const TABS = ['backlog', 'sprints', 'board', 'releases', 'agile_metrics'] as const;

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
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="agile-page-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="agile-page-loading" />;
  const board = q.data;
  const eff = board.effective;
  const visible = TABS.filter((tab) => eff.visible_tabs.includes(tab));
  const active = visible.includes((params.get('tab') ?? '') as typeof TABS[number])
    ? (params.get('tab') as string) : (visible[0] ?? 'board');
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
        <section data-testid="agile-panel-sprints" className="space-y-2 text-sm">
          {board.sprints.map((s) => (
            <article key={s.id} className="card p-3">
              <p className="font-semibold">{s.name} · {t(`methodology.sprint_${s.status}`)}</p>
              <p>{s.goal ?? ''}</p>
              <p>{t('methodology.committed')}: {s.committed_points} · {t('methodology.completed')}: {s.completed_points}
                {s.velocity_points !== null ? ` · ${t('methodology.velocity')}: ${s.velocity_points}` : ''}</p>
            </article>
          ))}
        </section>
      )}
      {active === 'releases' && (
        <section data-testid="agile-panel-releases" className="space-y-2 text-sm">
          {board.releases.map((r) => (
            <article key={r.id} className="card p-3">
              <p className="font-semibold">{r.name}{r.version_label ? ` · ${r.version_label}` : ''} · {t(`methodology.release_${r.status}`)}</p>
              <p>{t('methodology.handover')}: {r.handover_mode}
                {r.handover_record_ref ? ` · ${r.handover_record_ref}` : ''}
                {r.om_workflow_ref ? ` · O&M: ${r.om_workflow_ref}` : ''}</p>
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
