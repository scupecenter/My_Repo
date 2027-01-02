import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { CEREMONIES, type AgileBoard, type AgileBoardConfig, type AgileItem,
  type Ceremony, type CeremonyState } from '@/api/methodology';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

type Ask = (title: string, run: (reason: string) => Promise<unknown>) => void;
type SaveConfig = (patch: AgileBoardConfig) => (reason: string) => Promise<unknown>;

const DAY = 86_400_000;
const open = (i: AgileItem) => i.status !== 'done' && i.status !== 'cancelled';

/** Whole days an open item has been aging, from start (or creation). */
export function agingDays(item: AgileItem, now = Date.now()): number {
  const from = Date.parse(item.started_at ?? item.created_at);
  return Number.isNaN(from) ? 0 : Math.max(0, Math.floor((now - from) / DAY));
}
/** Hours since creation for SLA comparison against kanban.sla_hours. */
export function ageHours(item: AgileItem, now = Date.now()): number {
  const from = Date.parse(item.created_at);
  return Number.isNaN(from) ? 0 : Math.max(0, (now - from) / 3_600_000);
}
/** Completed items per ISO week (Monday key), oldest first, last 8 weeks. */
export function throughputByWeek(items: AgileItem[]): { week: string; done: number }[] {
  const counts = new Map<string, number>();
  for (const i of items) {
    if (!i.completed_at) continue;
    const d = new Date(i.completed_at);
    if (Number.isNaN(d.getTime())) continue;
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(),
      d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
    const key = monday.toISOString().slice(0, 10);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b))
    .slice(-8).map(([week, done]) => ({ week, done }));
}
/** CFD rows pivoted to one row per day with a count per status. */
export function cfdSeries(cfd: AgileBoard['cfd']): { day: string; byStatus: Record<string, number>; total: number }[] {
  const days = new Map<string, Record<string, number>>();
  for (const row of cfd) {
    const by = days.get(row.day) ?? {};
    if (row.status !== undefined) {
      by[row.status] = (by[row.status] ?? 0) + (row.events ?? 0);
    } else {
      for (const st of ['backlog', 'ready', 'in_progress', 'review', 'blocked', 'done'] as const) {
        by[st] = row[st] ?? 0;
      }
    }
    days.set(row.day, by);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-14)
    .map(([day, byStatus]) => ({ day, byStatus,
      total: Object.values(byStatus).reduce((a, b) => a + b, 0) }));
}
export const agingBuckets = (items: AgileItem[], now = Date.now()) => {
  const buckets = [0, 0, 0, 0];
  for (const i of items.filter(open)) {
    const d = agingDays(i, now);
    buckets[d <= 7 ? 0 : d <= 14 ? 1 : d <= 30 ? 2 : 3] += 1;
  }
  return buckets;
};

const DEFAULT_CEREMONY: Record<Ceremony, CeremonyState> = {
  planning: { cadence_days: 14, duration_minutes: 120, last_held_on: null, notes: '' },
  daily: { cadence_days: 1, duration_minutes: 15, last_held_on: null, notes: '' },
  refinement: { cadence_days: 7, duration_minutes: 60, last_held_on: null, notes: '' },
  review: { cadence_days: 14, duration_minutes: 60, last_held_on: null, notes: '' },
  retro: { cadence_days: 14, duration_minutes: 60, last_held_on: null, notes: '' },
};

/** The five Scrum ceremonies: cadence, duration, last held and notes,
 * saved per project through agile_board_config (real methodology door).
 * Review/retro also surface the active and last closed sprint records. */
export function CeremoniesPanel({ board, ask, saveConfig }: {
  board: AgileBoard; ask: Ask; saveConfig: SaveConfig;
}) {
  const { t } = useTranslation();
  const saved = board.effective.agile_board_config?.ceremonies ?? {};
  const [draft, setDraft] = useState<Partial<Record<Ceremony, CeremonyState>>>({});
  const state = (c: Ceremony): CeremonyState => draft[c] ?? saved[c] ?? DEFAULT_CEREMONY[c];
  // Decision 11: ceremony edits are a local draft until Save (which asks for
  // a reason), so leaving with unsaved changes goes through the shared guard.
  useUnsavedGuard({ scope: 'pages', label: t('methodology.title'),
    dirty: CEREMONIES.some((c) => draft[c] !== undefined
      && JSON.stringify(draft[c]) !== JSON.stringify(saved[c] ?? DEFAULT_CEREMONY[c])) });
  const active = board.sprints.find((s) => s.id === board.active_sprint_id);
  const lastClosed = [...board.sprints].reverse().find((s) => s.status === 'closed');
  return (
    <section data-testid="agile-panel-ceremonies" className="space-y-3 text-sm">
      {board.effective.missing_required_roles.length > 0 && (
        <p role="alert" className="card p-3" data-testid="agile-ceremonies-missing-roles">
          {t('methodology.missing_roles')}: {board.effective.missing_required_roles
            .map((r) => t(`methodology.role_${r}`)).join(', ')}
        </p>)}
      {active && (
        <p className="card p-3" data-testid="agile-ceremonies-active-sprint">
          {active.name} · {t('methodology.sprint_goal')}: {active.goal ?? '—'} ·{' '}
          {t('methodology.capacity_points')}: {active.capacity_points} ·{' '}
          {t('methodology.committed')}: {active.committed_points}
        </p>)}
      {CEREMONIES.map((c) => {
        const v = state(c);
        const set = (patch: Partial<CeremonyState>) =>
          setDraft({ ...draft, [c]: { ...v, ...patch } });
        return (
          <article key={c} className="card space-y-2 p-3" data-testid={`agile-ceremony-${c}`}>
            <h2 className="font-semibold">{t(`methodology.ceremony_${c}`)}</h2>
            <p className="text-mute">{t(`methodology.ceremony_${c}_note`)}</p>
            <div className="grid gap-2 md:grid-cols-4">
              <label>{t('methodology.ceremony_cadence_days')}
                <input type="number" min={1} max={90} className="input mt-1 w-full"
                  data-testid={`agile-ceremony-${c}-cadence`} value={v.cadence_days}
                  onChange={(e) => set({ cadence_days: Number(e.target.value) })} /></label>
              <label>{t('methodology.ceremony_duration_minutes')}
                <input type="number" min={5} max={480} className="input mt-1 w-full"
                  data-testid={`agile-ceremony-${c}-duration`} value={v.duration_minutes}
                  onChange={(e) => set({ duration_minutes: Number(e.target.value) })} /></label>
              <label>{t('methodology.ceremony_last_held')}
                <input type="date" className="input mt-1 w-full"
                  data-testid={`agile-ceremony-${c}-last`} value={v.last_held_on ?? ''}
                  onChange={(e) => set({ last_held_on: e.target.value || null })} /></label>
              <label>{t('methodology.ceremony_notes')}
                <input className="input mt-1 w-full" data-testid={`agile-ceremony-${c}-notes`}
                  value={v.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
            </div>
            {c === 'review' && lastClosed && (
              <p data-testid="agile-ceremony-review-record">
                {t('methodology.ceremony_last_review')}: {lastClosed.name} ·{' '}
                {t('methodology.completed')}: {lastClosed.completed_points}
                {lastClosed.velocity_points !== null
                  ? ` · ${t('methodology.velocity_snapshot')}: ${lastClosed.velocity_points}` : ''}
              </p>)}
            {c === 'retro' && lastClosed && typeof lastClosed.retro.notes === 'string'
              && lastClosed.retro.notes !== '' && (
              <p data-testid="agile-ceremony-retro-record">
                {t('methodology.retro_notes')}: {lastClosed.retro.notes}
              </p>)}
            <button type="button" className="btn btn-accent" data-testid={`agile-ceremony-${c}-save`}
              disabled={!draft[c]}
              onClick={() => ask(t(`methodology.ceremony_${c}`), saveConfig({
                ceremonies: { ...saved, [c]: v } }))}>
              {t('common.save')}</button>
          </article>);
      })}
    </section>
  );
}

/** Definition of Done / Ready checklists, saved through the same door;
 * readiness is checked live against backlog items lacking an estimate. */
export function DefinitionsPanel({ board, ask, saveConfig }: {
  board: AgileBoard; ask: Ask; saveConfig: SaveConfig;
}) {
  const { t } = useTranslation();
  const cfg = board.effective.agile_board_config ?? {};
  const [draft, setDraft] = useState<{ dod?: string; dor?: string }>({});
  useUnsavedGuard({ scope: 'pages', label: t('methodology.title'),
    dirty: (draft.dor !== undefined && draft.dor !== (cfg.definition_of_ready ?? []).join('\n'))
      || (draft.dod !== undefined && draft.dod !== (cfg.definition_of_done ?? []).join('\n')) });
  const unit = board.effective.config.scrum.estimation_unit;
  const unestimated = board.items.filter((i) => open(i) && i.status === 'backlog'
    && (unit === 'hours' ? i.estimate_hours === null : i.story_points === null));
  const block = (key: 'dod' | 'dor', field: 'definition_of_done' | 'definition_of_ready') => {
    const lines = (cfg[field] ?? []).join('\n');
    const value = draft[key] ?? lines;
    return (
      <article className="card space-y-2 p-3" data-testid={`agile-${key}`}>
        <h2 className="font-semibold">{t(`methodology.${field}`)}</h2>
        <ul className="list-disc ps-5">
          {(cfg[field] ?? []).map((line) => <li key={line}>{line}</li>)}
        </ul>
        <label className="block">{t('methodology.definition_lines')}
          <textarea className="input mt-1 w-full" rows={5} data-testid={`agile-${key}-input`}
            value={value} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} /></label>
        <button type="button" className="btn btn-accent" data-testid={`agile-${key}-save`}
          disabled={draft[key] === undefined || draft[key] === lines}
          onClick={() => ask(t(`methodology.${field}`), saveConfig({
            [field]: value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 50) }))}>
          {t('common.save')}</button>
      </article>);
  };
  const dor = board.effective.config.scrum.dor;
  const dod = board.effective.config.scrum.dod;
  return (
    <section data-testid="agile-panel-definitions" className="space-y-3 text-sm">
      <p className="card p-3" data-testid="agile-definition-modes">
        {t('methodology.definition_of_ready')}: {t(`methodology.mode_${dor?.mode ?? 'block'}`)}
        {dor ? ` · ${dor.checklist.join(', ')}` : ''} ·{' '}
        {t('methodology.definition_of_done')}: {t(`methodology.mode_${dod?.mode ?? 'block'}`)}
        {dod ? ` · ${dod.checklist.join(', ')}` : ''}
      </p>
      <p className="card p-3" data-testid="agile-dor-unestimated">
        {t('methodology.dor_unestimated')}: {unestimated.length}
        {unestimated.length > 0 ? ` — ${unestimated.map((i) => i.title).join(', ')}` : ''}
      </p>
      {block('dor', 'definition_of_ready')}
      {block('dod', 'definition_of_done')}
    </section>
  );
}

const CFD_STATUSES = ['backlog', 'ready', 'in_progress', 'review', 'done', 'blocked'] as const;

/** Kanban flow analytics from the real board payload: CFD, aging,
 * throughput, service classes with SLA breaches, and WIP per column. */
export function KanbanFlowPanel({ board }: { board: AgileBoard }) {
  const { t } = useTranslation();
  const cfg = board.effective.config.kanban;
  const cfd = cfdSeries(board.cfd);
  const buckets = agingBuckets(board.items);
  const throughput = throughputByWeek(board.items);
  const aging = board.items.filter(open)
    .map((i) => ({ item: i, days: agingDays(i) }))
    .sort((a, b) => b.days - a.days).slice(0, 10);
  const breaches = board.items.filter(open).filter((i) => {
    const sla = cfg.sla_hours[i.service_class as keyof typeof cfg.sla_hours];
    return sla !== undefined && ageHours(i) > sla;
  });
  const flow = board.flow_metrics;
  return (
    <div className="space-y-3" data-testid="agile-kanban-flow">
      {flow && (
        <ul data-testid="agile-flow-metrics">
          <li>{t('methodology.lead_time')}: {flow.lead_cycle.avg_lead_hours ?? '—'} ·{' '}
            {t('methodology.median')}: {flow.lead_cycle.median_lead_hours ?? '—'} ·{' '}
            p85: {flow.lead_cycle.p85_lead_hours ?? '—'}</li>
          <li>{t('methodology.cycle_time')}: {flow.lead_cycle.avg_cycle_hours ?? '—'} ·{' '}
            {t('methodology.median')}: {flow.lead_cycle.median_cycle_hours ?? '—'} ·{' '}
            p85: {flow.lead_cycle.p85_cycle_hours ?? '—'}</li>
          <li>{t('methodology.throughput')}: {flow.throughput.done_in_window} /{' '}
            {flow.throughput.window_days} {t('methodology.days')} ·{' '}
            {Number(flow.throughput.avg_per_day).toFixed(2)}/{t('methodology.day')}</li>
          {flow.active_sprint_capacity && (
            <li data-testid="agile-flow-capacity">
              {flow.active_sprint_capacity.name}: {flow.active_sprint_capacity.committed_points} /{' '}
              {flow.active_sprint_capacity.capacity_points}
              {flow.active_sprint_capacity.utilization_percent !== null
                ? ` (${flow.active_sprint_capacity.utilization_percent}%)` : ''}
              {flow.active_sprint_capacity.over_capacity
                ? ` · ${t('methodology.over_capacity')}` : ''}</li>)}
          <li>{t('methodology.velocity_average')} ({flow.velocity.window}):{' '}
            {flow.velocity.avg_velocity_points ?? '—'}</li>
        </ul>)}
      {flow && flow.aging_wip.length > 0 && (
        <ul data-testid="agile-flow-aging">
          {flow.aging_wip.slice(0, 10).map((a) => (
            <li key={a.work_item_id}>{a.title} · {a.age_hours}h / SLA {a.sla_hours}h
              {a.sla_breached ? ` · ${t('methodology.sla_breach')}` : ''}
              {a.aging_warn ? ` · ${t('methodology.aging_warn')}` : ''}</li>))}
        </ul>)}
      <h2 className="font-semibold">{t('methodology.cfd')}</h2>
      <div role="table" aria-label={t('methodology.cfd')} data-testid="agile-cfd">
        <div role="row" className="grid grid-cols-7 gap-2 font-semibold">
          <span>{t('methodology.day')}</span>
          {CFD_STATUSES.map((s) => <span key={s}>{t(`methodology.column_${s === 'blocked' ? 'in_progress' : s}`)}{s === 'blocked' ? ` (${t('methodology.blocked_items')})` : ''}</span>)}
        </div>
        {cfd.map((row) => (
          <div role="row" key={row.day} className="grid grid-cols-7 gap-2" data-testid={`agile-cfd-${row.day}`}>
            <span dir="ltr">{row.day}</span>
            {CFD_STATUSES.map((s) => <span key={s}>{row.byStatus[s] ?? 0}</span>)}
          </div>))}
      </div>
      <h2 className="font-semibold">{t('methodology.aging')}</h2>
      <ul data-testid="agile-aging-buckets">
        {['0-7', '8-14', '15-30', '>30'].map((label, i) => (
          <li key={label}><span dir="ltr">{label}</span> {t('methodology.days')}: {buckets[i]}</li>))}
      </ul>
      <ul data-testid="agile-aging-oldest">
        {aging.map(({ item, days }) => (
          <li key={item.id}>{item.title} · {days} {t('methodology.days')} ·{' '}
            {t(`methodology.service_${item.service_class}`)}</li>))}
      </ul>
      <h2 className="font-semibold">{t('methodology.throughput')}</h2>
      <ul data-testid="agile-throughput">
        {throughput.map((w) => (
          <li key={w.week}><span dir="ltr">{w.week}</span>: {w.done} {t('methodology.done_items')}</li>))}
      </ul>
      <h2 className="font-semibold">{t('methodology.service_classes')}</h2>
      <ul data-testid="agile-service-classes">
        {cfg.service_classes.map((c) => (
          <li key={c}>{t(`methodology.service_${c}`)}:{' '}
            {board.items.filter((i) => open(i) && i.service_class === c).length} ·{' '}
            {t('methodology.sla_hours')}: {cfg.sla_hours[c as keyof typeof cfg.sla_hours]}</li>))}
      </ul>
      <p role={breaches.length > 0 ? 'alert' : undefined} data-testid="agile-sla-breaches">
        {t('methodology.sla_breaches')}: {breaches.length}
        {breaches.length > 0 ? ` — ${breaches.map((i) => i.title).join(', ')}` : ''}
      </p>
      <h2 className="font-semibold">{t('methodology.wip_limit')}</h2>
      <ul data-testid="agile-wip-columns">
        {(['backlog', 'ready', 'in_progress', 'review'] as const).map((col) => (
          <li key={col}>{t(`methodology.column_${col}`)}:{' '}
            {board.items.filter((i) => i.board_column === col && open(i)).length}
            {cfg.wip_limits[col] > 0 ? ` / ${cfg.wip_limits[col]}` : ''} ·{' '}
            {t(`methodology.wip_${cfg.wip_mode}`)}</li>))}
      </ul>
    </div>
  );
}

/** Unified Hybrid screen: Fix (stage gates, tolerance, escalation,
 * governance decisions) over Flex (sprints, backlog, velocity). */
export function HybridPanel({ board }: { board: AgileBoard }) {
  const { t } = useTranslation();
  const hybrid = board.effective.config.hybrid;
  const active = board.sprints.find((s) => s.id === board.active_sprint_id);
  return (
    <section data-testid="agile-panel-hybrid" className="space-y-3 text-sm">
      <article className="card space-y-2 p-3" data-testid="agile-hybrid-fix">
        <h2 className="font-semibold">{t('methodology.hybrid_fix')}</h2>
        <p>{t('methodology.stage_gates_enabled')}:{' '}
          {hybrid.stage_gates_enabled ? t('methodology.yes') : t('methodology.no')}</p>
        <p>{t('methodology.fix_flex_tolerance')}: {hybrid.fix_flex_tolerance_percent}%</p>
        <p>{t('methodology.escalation_authority')}:{' '}
          {t(`methodology.authority_${hybrid.escalation_authority}`)}</p>
        <p className="flex gap-3">
          <Link className="underline" to="/pmo/gates">{t('methodology.stage_gates_link')}</Link>
          <Link className="underline" to="/steering-committee">{t('methodology.steering_link')}</Link>
        </p>
        <ul data-testid="agile-hybrid-releases">
          {board.releases.map((r) => {
            const within = r.scope_change_percent <= hybrid.fix_flex_tolerance_percent;
            return (
              <li key={r.id} data-testid={`agile-hybrid-release-${r.id}`}>
                {r.name} · {t(`methodology.release_${r.status}`)} ·{' '}
                {t('methodology.scope_change_percent')}: {r.scope_change_percent}% ·{' '}
                {within ? t('methodology.within_tolerance')
                  : `${t('methodology.exceeds_tolerance')} — ${t('methodology.escalate_to')} ${t(`methodology.authority_${hybrid.escalation_authority}`)}`}
                {r.governance_decision_ref
                  ? ` · ${t('methodology.governance_decision')}: ${r.governance_decision_ref}` : ''}
              </li>);
          })}
        </ul>
      </article>
      {board.hybrid_rollup && (
        <article className="card space-y-2 p-3" data-testid="agile-hybrid-rollup">
          <h2 className="font-semibold">{t('methodology.hybrid_rollup')}</h2>
          <p>{t('methodology.combined_progress')}:{' '}
            {board.hybrid_rollup.combined_progress_percent ?? '—'}% ·{' '}
            {t('methodology.agile_track')}: {board.hybrid_rollup.agile_track.progress_percent ?? '—'}%
            ({board.hybrid_rollup.agile_track.done_items}/{board.hybrid_rollup.agile_track.items}) ·{' '}
            {t('methodology.stage_gate_track')}: {board.hybrid_rollup.stage_gate_track.progress_percent ?? '—'}%
            ({board.hybrid_rollup.stage_gate_track.wbs_nodes} WBS /{' '}
            {board.hybrid_rollup.stage_gate_track.task_instances})</p>
          <p>{t('methodology.agile_track_weight')}:{' '}
            {board.hybrid_rollup.agile_track_weight_percent}% ·{' '}
            {t('methodology.auto_rollup')}:{' '}
            {board.hybrid_rollup.auto_rollup ? t('methodology.yes') : t('methodology.no')} ·{' '}
            {t('methodology.linked_excluded')}:{' '}
            {board.hybrid_rollup.stage_gate_track.linked_excluded_from_track}</p>
          <ul data-testid="agile-hybrid-links">
            {board.hybrid_rollup.links.map((l) => (
              <li key={l.work_item_id}>{l.title} · {l.status}
                {l.wbs_code ? ` · WBS ${l.wbs_code}` : ''}
                {l.task_state ? ` · ${l.task_state}` : ''}</li>))}
          </ul>
        </article>)}
      <article className="card space-y-2 p-3" data-testid="agile-hybrid-flex">
        <h2 className="font-semibold">{t('methodology.hybrid_flex')}</h2>
        {active
          ? <p>{active.name} · {t('methodology.sprint_goal')}: {active.goal ?? '—'} ·{' '}
              {t('methodology.committed')}: {active.committed_points} /{' '}
              {t('methodology.capacity_points')}: {active.capacity_points}</p>
          : <p>{t('methodology.no_active_sprint')}</p>}
        <p>{t('methodology.total_items')}: {board.metrics.total_items} ·{' '}
          {t('methodology.done_items')}: {board.metrics.done_items} ·{' '}
          {t('methodology.remaining_points')}: {board.metrics.remaining_points}</p>
        <ul data-testid="agile-hybrid-velocity">
          {board.metrics.velocity_history.map((v) => (
            <li key={v.sprint_id}>{v.name}: {v.velocity_points ?? '—'}</li>))}
        </ul>
      </article>
    </section>
  );
}

/** Waterfall governance surface: MS stage gates, Steering Committee
 * and CCB decisions stay in their existing screens; this panel shows
 * the live scheme, authority and decision references and links out. */
export function WaterfallPanel({ board }: { board: AgileBoard }) {
  const { t } = useTranslation();
  const cfg = board.effective.config;
  return (
    <section data-testid="agile-panel-waterfall" className="space-y-3 text-sm">
      <article className="card space-y-2 p-3">
        <h2 className="font-semibold">{t('methodology.waterfall')}</h2>
        <p>{t('methodology.workflow_scheme')}: {t('methodology.scheme_waterfall_ms')}</p>
        <p>{t('methodology.stage_gates_enabled')}:{' '}
          {cfg.hybrid.stage_gates_enabled ? t('methodology.yes') : t('methodology.no')}</p>
        <p>{t('methodology.escalation_authority')}:{' '}
          {t(`methodology.authority_${cfg.hybrid.escalation_authority}`)}</p>
        <p className="flex gap-3">
          <Link className="underline" to="/pmo/gates" data-testid="agile-waterfall-gates-link">
            {t('methodology.stage_gates_link')}</Link>
          <Link className="underline" to="/steering-committee" data-testid="agile-waterfall-steering-link">
            {t('methodology.steering_link')}</Link>
        </p>
        <p className="text-mute">{t('methodology.ccb_note')}</p>
        <ul data-testid="agile-waterfall-decisions">
          {board.releases.filter((r) => r.governance_decision_ref).map((r) => (
            <li key={r.id}>{r.name} · {t('methodology.governance_decision')}:{' '}
              {r.governance_decision_ref}</li>))}
        </ul>
      </article>
    </section>
  );
}

/** Acceptance criteria + DoR/DoD checklist state for one work item.
 * Saving writes acceptance_criteria, dor_checked and dod_checked through
 * the versioned work-item door; the DB enforces Ready/Done gates. */
export function ItemChecks({ board, item, ask, save }: {
  board: AgileBoard; item: AgileItem; ask: Ask;
  save: (item: AgileItem, patch: Record<string, unknown>) => (reason: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const dorList = board.effective.config.scrum.dor?.checklist ?? [];
  const dodList = board.effective.config.scrum.dod?.checklist ?? [];
  const [ac, setAc] = useState(item.acceptance_criteria ?? '');
  const [dor, setDor] = useState<string[]>(item.dor_checked ?? []);
  const [dod, setDod] = useState<string[]>(item.dod_checked ?? []);
  const sameSet = (a: string[], b: string[]) =>
    [...a].sort((x, y) => x.localeCompare(y)).join('\n') === [...b].sort((x, y) => x.localeCompare(y)).join('\n');
  useUnsavedGuard({ scope: 'pages', label: t('methodology.acceptance_criteria'),
    dirty: ac !== (item.acceptance_criteria ?? '')
      || !sameSet(dor, item.dor_checked ?? []) || !sameSet(dod, item.dod_checked ?? []) });
  const toggle = (list: string[], set: (v: string[]) => void, key: string, on: boolean) =>
    set(on ? [...list, key] : list.filter((x) => x !== key));
  const checks = (label: string, list: string[], checked: string[],
    set: (v: string[]) => void, prefix: string) => (
    <fieldset className="space-y-1">
      <legend className="text-xs font-semibold">{label}</legend>
      {list.map((key) => (
        <label key={key} className="flex items-center gap-2 text-xs">
          <input type="checkbox" data-testid={`${prefix}-${item.id}-${key}`}
            checked={checked.includes(key)}
            onChange={(e) => toggle(checked, set, key, e.target.checked)} />
          {key}</label>))}
    </fieldset>);
  return (
    <details data-testid={`agile-checks-${item.id}`}>
      <summary className="cursor-pointer text-xs">
        {t('methodology.acceptance_criteria')}: {item.acceptance_criteria ? '✓' : '—'} ·{' '}
        DoR {dor.length}/{dorList.length} · DoD {dod.length}/{dodList.length}
      </summary>
      <div className="space-y-2 pt-2">
        <label className="block text-xs">{t('methodology.acceptance_criteria')}
          <textarea className="input mt-1 w-full" rows={2}
            data-testid={`agile-ac-${item.id}`} value={ac}
            onChange={(e) => setAc(e.target.value)} /></label>
        {checks(t('methodology.definition_of_ready'), dorList, dor, setDor, 'agile-dor')}
        {checks(t('methodology.definition_of_done'), dodList, dod, setDod, 'agile-dod')}
        <button type="button" className="btn" data-testid={`agile-checks-save-${item.id}`}
          onClick={() => ask(t('methodology.acceptance_criteria'), save(item, {
            acceptance_criteria: ac.trim() || null, dor_checked: dor, dod_checked: dod }))}>
          {t('common.save')}</button>
      </div>
    </details>
  );
}
