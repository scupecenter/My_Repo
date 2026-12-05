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
import { PageHeader, Toolbar } from '@/components/PageHeader';
import { PersonTag } from '@/components/PersonTag';
import { EmptyState, ErrorState, LoadingSkeleton, NoPermission } from '@/components/States';
import { ApiError } from '@/api/client';
import { heatLevel } from '@/lib/heat';
import { canReassign, fmtDuration } from '@/lib/x';
import { CoverDialog } from './Absence';
import { StandardTable, type StdCol } from '@/components/StandardTable';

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
type WLRow = NonNullable<ReturnType<typeof useWorkload>['data']>['items'][number];
type WL = WLRow | { readonly noHolder: true; readonly open: number; readonly late: number };

function WorkloadTable({ region, lead }: { region: string; lead: boolean }) {
  const { t } = useTranslation();
  const q = useWorkload({ region_id: region, stage_code: '' });
  const [act, setAct] = useState<UserRef | null>(null);
  if (q.isLoading) return <LoadingSkeleton testid="workload-loading" />;
  if (q.error instanceof ApiError && q.error.status === 403) return <NoPermission testid="workload-forbidden" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} testid="workload-error" />;
  const { items, no_holder } = q.data;
  const wrows: WL[] = [...items, ...(no_holder.open > 0 ? [{ noHolder: true, open: no_holder.open, late: no_holder.late } as const] : [])];
  const wcols: StdCol<WL>[] = [
    { id: 'person', label: t('workload.person'), w: 220, pinned: true, cell: (r) => ('noHolder' in r ? <span className="bg-lockBg/40">{t('workload.no_holder')}</span> : <PersonTag name={r.holder.display_name} employeeId={r.holder.employee_id} />), text: (r) => ('noHolder' in r ? t('workload.no_holder') : r.holder.display_name) },
    { id: 'team', label: t('workload.team'), w: 130, cell: (r) => ('noHolder' in r ? null : <span className={`chip ${TEAM_TONE[r.team] ?? ''}`}>{t(`workload.team_${r.team}`)}</span>), text: (r) => ('noHolder' in r ? '' : t(`workload.team_${r.team}`)) },
    { id: 'open', label: t('workload.open'), w: 140, cell: (r) => ('noHolder' in r ? <span className="mono">{r.open}</span> : <span className="mono" data-testid="workload-open" data-heat={heatLevel(r.open, maxOpen)}><span className="inline-flex min-w-10 items-center gap-2"><span aria-hidden className="inline-block h-2 rounded bg-accent" style={{ width: `${Math.round((r.open / Math.max(maxOpen, 1)) * 64)}px`, opacity: 0.25 + heatLevel(r.open, maxOpen) * 0.19 }} />{r.open}</span></span>), text: (r) => String(r.open) },
    { id: 'late', label: t('workload.late'), w: 90, cell: (r) => ('noHolder' in r ? <span className="mono">{r.late}</span> : (r.late > 0 ? <span className="chip bg-lateBg text-lateInk mono" data-testid="workload-late">{r.late}</span> : <span className="mono text-mute" data-testid="workload-late">0</span>)), text: (r) => String(r.late) },
    { id: 'by_level', label: t('workload.by_level'), w: 180, cell: (r) => ('noHolder' in r ? null : <span className="mono text-mute">{[['entry', 'L1'], ['review', 'L2'], ['approve', 'L2']].map(([k, l]) => ((r.by_level as Record<string, number | undefined>)[k as string] ? `${l}: ${(r.by_level as Record<string, number>)[k as string]}` : null)).filter(Boolean).join(' · ') || '—'}</span>), text: () => '' },
    { id: 'actions', label: '', w: 120, action: true, text: () => '', cell: (r) => ('noHolder' in r ? null : <span className="text-end">{lead && <button className="btn px-2 py-1 text-xs" data-testid={`workload-reassign-${r.holder.employee_id ?? r.holder.id}`} onClick={() => setAct(r.holder)}><UserRoundCog size={14} aria-hidden />{t('workload.reassign')}</button>}</span>) },
  ];
  const maxOpen = Math.max(0, ...items.map((r) => r.open));
  return (
    <>
      {!items.length && !no_holder.open ? <EmptyState testid="workload-empty" title={t('workload.empty')} /> : (
        <StandardTable<WL> screen="workload" testid="workload-table" cols={wcols} rows={wrows}
          rowId={(r) => ('noHolder' in r ? 'no-holder' : r.holder.id)} rowTestId={(r) => ('noHolder' in r ? 'workload-no-holder' : `workload-row-${r.holder.employee_id ?? r.holder.id}`)}
          empty={t('workload.empty')} exportName="workload" noun="items" />
      )}
      <p className="mt-2 text-xs text-mute">{t(lead ? 'workload.reassign_hint' : 'workload.no_reassign_hint')}</p>
      {act && <CoverDialog personOnly decision="reassign" alert={{ holder: act }} onClose={() => setAct(null)} />}
    </>
  );
}

/** X4: how long tasks sat at each level, per person or per team (completed visits only). */
type TR = NonNullable<ReturnType<typeof useTimeReport>['data']>['items'][number];

function TimeReport({ region }: { region: string }) {
  const { t } = useTranslation();
  const units = useDurationUnits();
  const [group, setGroup] = useState<'holder' | 'team'>('holder');
  const q = useTimeReport({ group_by: group, region_id: region, stage_code: '', from: '', to: '' });
  const tcols: StdCol<TR>[] = [
    { id: 'who', label: group === 'holder' ? t('workload.person') : t('workload.team'), w: 220, pinned: true, cell: (r) => (r.holder ? <PersonTag name={r.holder.display_name} employeeId={r.holder.employee_id} /> : t(`workload.team_${r.team ?? 'none'}`)), text: (r) => (r.holder ? r.holder.display_name : (r.team ?? '')) },
    { id: 'entry', label: `${t('level.entry')} · ${t('tis.average')}`, w: 140, cell: (r) => <span className="mono">{(r.levels as Record<string, { visits: number; average_seconds: number } | undefined>).entry ? fmtDuration((r.levels as Record<string, { visits: number; average_seconds: number } | undefined>).entry!.average_seconds, units) : '—'}</span>, text: (r) => String((r.levels as Record<string, { average_seconds: number } | undefined>).entry?.average_seconds ?? '') },
    { id: 'approve', label: `${t('level.approve')} · ${t('tis.average')}`, w: 140, cell: (r) => <span className="mono">{(r.levels as Record<string, { visits: number; average_seconds: number } | undefined>).approve ? fmtDuration((r.levels as Record<string, { visits: number; average_seconds: number } | undefined>).approve!.average_seconds, units) : '—'}</span>, text: (r) => String((r.levels as Record<string, { average_seconds: number } | undefined>).approve?.average_seconds ?? '') },
    { id: 'visits', label: t('tis.visits'), w: 90, cell: (r) => <span className="mono">{Object.values(r.levels as Record<string, { visits: number } | undefined>).reduce((a, x) => a + (x?.visits ?? 0), 0)}</span>, text: (r) => String(Object.values(r.levels as Record<string, { visits: number } | undefined>).reduce((a, x) => a + (x?.visits ?? 0), 0)) },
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
        <StandardTable<TR> screen="time-report" testid="time-table" cols={tcols} rows={q.data.items}
          rowId={(r) => String(r.holder?.id ?? r.team ?? '')} rowTestId={(r) => `time-row-${r.holder?.employee_id ?? r.team ?? ''}`}
          empty={t('tis.report_empty')} exportName="time-report" noun="items" />
      )}
    </section>
  );
}

/** F1: how long tasks (per stage) or register records (per register) stay in each state: median and P85 working days, completed stays only. */
type SD = NonNullable<ReturnType<typeof useStateDurations>['data']>['items'][number];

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
  const scols: StdCol<SD>[] = [
    { id: 'group', label: t('sd.col_group'), w: 200, pinned: true, cell: (r) => gn(r.group_key), text: (r) => gn(r.group_key) },
    { id: 'state', label: t('sd.col_state'), w: 150, cell: (r) => stateName(r.state), text: (r) => stateName(r.state) },
    { id: 'region', label: t('sd.col_region'), w: 150, cell: (r) => rn(r.region_id), text: (r) => rn(r.region_id) },
    { id: 'count', label: t('sd.col_count'), w: 90, cell: (r) => <span className="mono">{r.count}</span>, text: (r) => String(r.count) },
    { id: 'median', label: t('sd.col_median'), w: 100, cell: (r) => <span className="mono">{r.median_working_days}</span>, text: (r) => String(r.median_working_days) },
    { id: 'p85', label: t('sd.col_p85'), w: 100, cell: (r) => <span className="mono">{r.p85_working_days}</span>, text: (r) => String(r.p85_working_days) },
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
        <StandardTable<SD> screen="state-durations" testid="sd-table" cols={scols} rows={q.data.items}
          rowId={(r) => `${r.group_key}|${r.state}|${r.region_id}`} rowTestId={() => 'sd-row'}
          empty={t('sd.empty')} exportName="state-durations" noun="items" />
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
    </div>
  );
}
