import { StageTimesRanking } from '@/components/StageTimes';
import { UserRoundCog } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { useRegions } from '@/api/sites';
import { useRegisterDefs } from '@/api/registers';
import type { UserRef } from '@/api/types';
import { useStateDurations, useTimeReport, useWorkload } from '@/api/x';
import { useDurationUnits } from '@/components/InsightPanels';
import { PlanBaselines } from '@/components/PlanBaselines';
import { PmoWbsPanel } from '@/components/PmoWbsPanel';
import { PageHeader, Toolbar } from '@/components/PageHeader';
import { PersonTag } from '@/components/PersonTag';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from '@/components/States';
import { ApiError } from '@/api/client';
import { heatLevel } from '@/lib/heat';
import { canReassign, fmtDuration } from '@/lib/x';
import { CoverDialog } from './Absence';

const TEAM_TONE: Record<string, string> = { cw: 'bg-openBg text-openInk', te: 'bg-waitBg text-waitInk', both: 'bg-card2 text-ink', none: 'bg-lockBg text-lockInk' };

function RegionSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t, i18n } = useTranslation();
  const regions = useRegions();
  return (
    <select className="input w-auto" aria-label={t('sites.all_regions')} data-testid="workload-region" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('sites.all_regions')}</option>
      {(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{(i18n.language === 'ar' && r.name_ar) || r.name_en}</option>)}
    </select>
  );
}

/** X5: open and late tasks per holder. A lead (the reassign right) opens the existing B12b reassign decision for one person from here. */
function WorkloadTable({ region, lead }: { region: string; lead: boolean }) {
  const { t } = useTranslation();
  const q = useWorkload({ region_id: region, stage_code: '' });
  const [act, setAct] = useState<UserRef | null>(null);
  if (q.isLoading) return <LoadingSkeleton testid="workload-loading" />;
  if (q.error instanceof ApiError && q.error.status === 403) return <NoPermission testid="workload-forbidden" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="workload-error" />;
  const { items, no_holder } = q.data;
  const maxOpen = Math.max(0, ...items.map((r) => r.open));
  type WRow = { kind: 'person'; p: (typeof items)[number] } | { kind: 'none' };
  const wrows: WRow[] = [...items.map((p) => ({ kind: 'person' as const, p })), ...(no_holder.open > 0 ? [{ kind: 'none' as const }] : [])];
  const levels = (r: (typeof items)[number]) => [['entry', 'L1'], ['review', 'L2'], ['approve', 'L2']].map(([k, l]) => ((r.by_level as Record<string, number | undefined>)[k as string] ? `${l}: ${(r.by_level as Record<string, number>)[k as string]}` : null)).filter(Boolean).join(' · ') || '—';
  const cols: StdCol<WRow>[] = [
    { id: 'person', label: t('workload.person'), w: 220, pinned: true, card: 'title', cell: (r) => (r.kind === 'person' ? <PersonTag name={r.p.holder.display_name} employeeId={r.p.holder.employee_id} /> : t('workload.no_holder')), text: (r) => (r.kind === 'person' ? r.p.holder.display_name : t('workload.no_holder')) },
    { id: 'team', label: t('workload.team'), w: 150, groupable: true, card: 'status', cell: (r) => (r.kind === 'person' ? <span className={`chip ${TEAM_TONE[r.p.team] ?? ''}`}>{t(`workload.team_${r.p.team}`)}</span> : null), text: (r) => (r.kind === 'person' ? t(`workload.team_${r.p.team}`) : '') },
    { id: 'open', label: t('workload.open'), w: 150, card: 'line', num: (r) => (r.kind === 'person' ? r.p.open : no_holder.open), text: (r) => String(r.kind === 'person' ? r.p.open : no_holder.open),
      cell: (r) => (r.kind === 'person' ? <span className="mono" data-testid="workload-open" data-heat={heatLevel(r.p.open, maxOpen)}><span className="inline-flex min-w-10 items-center gap-2"><span aria-hidden className="inline-block h-2 rounded bg-accent" style={{ width: `${Math.round((r.p.open / Math.max(maxOpen, 1)) * 64)}px`, opacity: 0.25 + heatLevel(r.p.open, maxOpen) * 0.19 }} />{r.p.open}</span></span> : <span className="mono">{no_holder.open}</span>) },
    { id: 'late', label: t('workload.late'), w: 100, card: 'line', num: (r) => (r.kind === 'person' ? r.p.late : no_holder.late), text: (r) => String(r.kind === 'person' ? r.p.late : no_holder.late),
      cell: (r) => { const n = r.kind === 'person' ? r.p.late : no_holder.late; return n > 0 ? <span className="chip bg-lateBg text-lateInk mono" data-testid="workload-late">{n}</span> : <span className="mono text-mute" data-testid="workload-late">0</span>; } },
    { id: 'levels', label: t('workload.by_level'), w: 170, cell: (r) => (r.kind === 'person' ? <span className="mono text-mute">{levels(r.p)}</span> : null), text: (r) => (r.kind === 'person' ? levels(r.p) : '') },
    { id: 'act', label: '', w: 150, action: true, cell: (r) => (lead && r.kind === 'person' ? <button className="btn px-2 py-1 text-xs" data-testid={`workload-reassign-${r.p.holder.employee_id ?? r.p.holder.id}`} onClick={() => setAct(r.p.holder)}><UserRoundCog size={14} aria-hidden />{t('workload.reassign')}</button> : null), text: () => '' },
  ];
  return (
    <>
      {!items.length && !no_holder.open ? <EmptyState testid="workload-empty" title={t('workload.empty')} /> : (
        <div data-testid="workload-table">
          <StandardTable screen="workload" testid="wl" cols={cols} rows={wrows} rowId={(r) => (r.kind === 'person' ? String(r.p.holder.id) : 'no-holder')}
            rowTestId={(r) => (r.kind === 'person' ? `workload-row-${r.p.holder.employee_id ?? r.p.holder.id}` : 'workload-no-holder')} noun="items" exportName="workload" />
        </div>
      )}
      <p className="mt-2 text-xs text-mute">{t(lead ? 'workload.reassign_hint' : 'workload.no_reassign_hint')}</p>
      {act && <CoverDialog personOnly decision="reassign" alert={{ holder: act }} onClose={() => setAct(null)} />}
    </>
  );
}

/** X4: how long tasks sat at each level, per person or per team (completed visits only). */
function TimeReport({ region }: { region: string }) {
  const { t } = useTranslation();
  const units = useDurationUnits();
  const [group, setGroup] = useState<'holder' | 'team'>('holder');
  const q = useTimeReport({ group_by: group, region_id: region, stage_code: '', from: '', to: '' });
  type TRow = NonNullable<typeof q.data>['items'][number];
  const lvOf = (r: TRow) => r.levels as Record<string, { visits: number; average_seconds: number } | undefined>;
  const tcols: StdCol<TRow>[] = [
    { id: 'who', label: group === 'holder' ? t('workload.person') : t('workload.team'), w: 220, pinned: true, card: 'title', cell: (r) => (r.holder ? <PersonTag name={r.holder.display_name} employeeId={r.holder.employee_id} /> : t(`workload.team_${r.team ?? 'none'}`)), text: (r) => (r.holder ? r.holder.display_name : t(`workload.team_${r.team ?? 'none'}`)) },
    ...(['entry', 'approve'] as const).map((k) => ({ id: k, label: `${t(`level.${k}`)} · ${t('tis.average')}`, w: 170, card: 'line' as const, cell: (r: TRow) => <span className="mono">{lvOf(r)[k] ? fmtDuration(lvOf(r)[k]!.average_seconds, units) : '—'}</span>, text: (r: TRow) => (lvOf(r)[k] ? fmtDuration(lvOf(r)[k]!.average_seconds, units) : '') })),
    { id: 'visits', label: t('tis.visits'), w: 100, card: 'line', cell: (r) => <span className="mono">{Object.values(lvOf(r)).reduce((a, x) => a + (x?.visits ?? 0), 0)}</span>, text: (r) => String(Object.values(lvOf(r)).reduce((a, x) => a + (x?.visits ?? 0), 0)), num: (r) => Object.values(lvOf(r)).reduce((a, x) => a + (x?.visits ?? 0), 0) },
  ];
  return (
    <section aria-label={t('tis.report_title')} data-testid="time-report">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="font-bold">{t('tis.report_title')}</h2>
        <div role="group" aria-label={t('tis.group_by')} className="inline-flex overflow-hidden rounded-md border border-line">
          {(['holder', 'team'] as const).map((g) => <button key={g} type="button" aria-pressed={group === g} data-testid={`time-group-${g}`} onClick={() => setGroup(g)} className={`px-3 py-1 text-sm ${group === g ? 'bg-accentSoft font-semibold text-accentText' : 'bg-card text-mute hover:bg-hover'}`}>{t(`tis.group_${g}`)}</button>)}
        </div>
      </div>
      {q.isLoading ? <LoadingSkeleton rows={3} testid="time-loading" /> : q.isError || !q.data ? <ErrorState onRetry={() => void q.refetch()} testid="time-error" /> : !q.data.items.length ? <EmptyState testid="time-empty" title={t('tis.report_empty')} /> : (
        <div data-testid="time-table">
          <StandardTable screen="time-report" testid="tm" cols={tcols} rows={q.data.items} rowId={(r) => String(r.holder?.id ?? r.team ?? '')} rowTestId={(r) => `time-row-${r.holder?.employee_id ?? r.team ?? ''}`} noun="items" exportName="time-report" />
        </div>
      )}
    </section>
  );
}

/** F1: how long tasks (per stage) or register records (per register) stay in each state: median and P85 working days, completed stays only. */
function StateDurations({ region }: { region: string }) {
  const { t, i18n } = useTranslation();
  const regions = useRegions().data ?? [];
  const defs = useRegisterDefs().data ?? [];
  const [entity, setEntity] = useState<'task' | 'register_record'>('task');
  const q = useStateDurations(entity, region);
  const rn = (id: number | null) => { const r = regions.find((x) => x.id === id); return id == null ? '—' : (i18n.language === 'ar' && r?.name_ar) || r?.name_en || String(id); };
  const gn = (g: string | null) => (g == null ? '—' : entity === 'task' ? t(`stage.${g}`, { defaultValue: g }) : regName(g));
  const regName = (k: string) => { const d = defs.find((x) => x.register_key === k); return (i18n.language === 'ar' && d?.name_ar) || d?.name_en || t(`sd.register_${k}`, { defaultValue: k }); };
  const stateName = (st: string) => (entity === 'task' ? t(`level.${st}`, { defaultValue: t(`regState.${st}`, { defaultValue: st }) }) : t(`regState.${st}`, { defaultValue: st }));
  type SRow = NonNullable<typeof q.data>['items'][number];
  const scols: StdCol<SRow>[] = [
    { id: 'group', label: t('sd.col_group'), w: 180, pinned: true, card: 'title', groupable: true, cell: (r) => gn(r.group_key), text: (r) => gn(r.group_key) },
    { id: 'state', label: t('sd.col_state'), w: 150, card: 'status', groupable: true, cell: (r) => stateName(r.state), text: (r) => stateName(r.state) },
    { id: 'region', label: t('sd.col_region'), w: 150, groupable: true, cell: (r) => rn(r.region_id), text: (r) => rn(r.region_id) },
    { id: 'count', label: t('sd.col_count'), w: 100, card: 'line', cell: (r) => <span className="mono">{r.count}</span>, text: (r) => String(r.count), num: (r) => r.count },
    { id: 'median', label: t('sd.col_median'), w: 110, card: 'line', cell: (r) => <span className="mono">{r.median_working_days}</span>, text: (r) => String(r.median_working_days) },
    { id: 'p85', label: t('sd.col_p85'), w: 110, cell: (r) => <span className="mono">{r.p85_working_days}</span>, text: (r) => String(r.p85_working_days) },
  ];
  return (
    <section aria-label={t('sd.title')} data-testid="state-durations">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="font-bold">{t('sd.title')}</h2>
        <div role="group" aria-label={t('sd.entity')} className="inline-flex overflow-hidden rounded-md border border-line">
          {(['task', 'register_record'] as const).map((e) => <button key={e} type="button" aria-pressed={entity === e} data-testid={`sd-entity-${e}`} onClick={() => setEntity(e)} className={`px-3 py-1 text-sm ${entity === e ? 'bg-accentSoft text-accentText' : 'text-mute'}`}>{t(`sd.entity_${e}`)}</button>)}
        </div>
      </div>
      <p className="mb-2 text-xs text-mute">{t('sd.note')}</p>
      {q.isLoading ? <LoadingSkeleton rows={3} testid="sd-loading" /> : q.isError || !q.data ? <ErrorState onRetry={() => void q.refetch()} testid="sd-error" /> : !q.data.items.length ? <EmptyState testid="sd-empty" title={t('sd.empty')} /> : (
        <div data-testid="sd-table">
          <StandardTable screen="state-durations" testid="sdt" cols={scols} rows={q.data.items} rowId={(r) => `${r.group_key}|${r.state}|${r.region_id}`} rowTestId={() => 'sd-row'} noun="items" exportName="state-durations" />
        </div>
      )}
    </section>
  );
}

export function Workload() {
  const { t } = useTranslation();
  const me = useMe(true);
  const [sp, setSp] = useSearchParams();
  const region = sp.get('region_id') ?? '';
  const setRegion = (v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set('region_id', v); else n.delete('region_id'); return n; }, { replace: true });
  return (
    <div data-testid="page-workload" className="space-y-4">
      <PageHeader title={t('workload.title')} subtitle={t('workload.subtitle')} />
      <Toolbar filters={<RegionSelect value={region} onChange={setRegion} />} />
      <WorkloadTable region={region} lead={canReassign(me.data)} />
      <TimeReport region={region} />
      <StageTimesRanking region={region} />
      <StateDurations region={region} />
      <PlanBaselines region={region} />
      <PmoWbsPanel region={region} />
    </div>
  );
}
