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
import { DataTable } from '@/components/DataTable';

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
  return (
    <>
      {!items.length && !no_holder.open ? <EmptyState testid="workload-empty" title={t('workload.empty')} /> : (
        <DataTable<(typeof items)[number]> className="card w-full text-sm" testid="workload-table" headRowClass="text-start text-mute" thClass="text-start font-semibold" tdClass="" rows={items} rowKey={(r) => r.holder.id}
          rowClass="border-t border-line" rowTestId={(r) => `workload-row-${r.holder.employee_id ?? r.holder.id}`}
          tail={no_holder.open > 0 ? <tr className="border-t border-line bg-lockBg/40" data-testid="workload-no-holder"><td className="p-2" colSpan={2}>{t('workload.no_holder')}</td><td className="mono">{no_holder.open}</td><td className="mono">{no_holder.late}</td><td colSpan={2} /></tr> : null}
          cols={[
            { id: 'p', head: t('workload.person'), th: 'p-2', td: 'p-2', cell: (r) => <PersonTag name={r.holder.display_name} employeeId={r.holder.employee_id} /> },
            { id: 't', head: t('workload.team'), cell: (r) => <span className={`chip ${TEAM_TONE[r.team] ?? ''}`}>{t(`workload.team_${r.team}`)}</span> },
            { id: 'o', head: t('workload.open'), td: 'mono', tdAttrs: (r) => ({ 'data-testid': 'workload-open', 'data-heat': String(heatLevel(r.open, maxOpen)) }), cell: (r) => <span className="inline-flex min-w-10 items-center gap-2"><span aria-hidden className="inline-block h-2 rounded bg-accent" style={{ width: `${Math.round((r.open / Math.max(maxOpen, 1)) * 64)}px`, opacity: 0.25 + heatLevel(r.open, maxOpen) * 0.19 }} />{r.open}</span> },
            { id: 'l', head: t('workload.late'), cell: (r) => (r.late > 0 ? <span className="chip bg-lateBg text-lateInk mono" data-testid="workload-late">{r.late}</span> : <span className="mono text-mute" data-testid="workload-late">0</span>) },
            { id: 'lv', head: t('workload.by_level'), td: 'mono text-mute', cell: (r) => [['entry', 'L1'], ['review', 'L2'], ['approve', 'L2']].map(([k, l]) => ((r.by_level as Record<string, number | undefined>)[k as string] ? `${l}: ${(r.by_level as Record<string, number>)[k as string]}` : null)).filter(Boolean).join(' · ') || '—' },
            { id: 'a', head: null, td: 'p-2 text-end', cell: (r) => lead && <button className="btn px-2 py-1 text-xs" data-testid={`workload-reassign-${r.holder.employee_id ?? r.holder.id}`} onClick={() => setAct(r.holder)}><UserRoundCog size={14} aria-hidden />{t('workload.reassign')}</button> },
          ]} />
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
  return (
    <section aria-label={t('tis.report_title')} data-testid="time-report">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="font-bold">{t('tis.report_title')}</h2>
        <div role="group" aria-label={t('tis.group_by')} className="inline-flex overflow-hidden rounded-md border border-line">
          {(['holder', 'team'] as const).map((g) => <button key={g} type="button" aria-pressed={group === g} data-testid={`time-group-${g}`} onClick={() => setGroup(g)} className={`px-3 py-1 text-sm ${group === g ? 'bg-accentSoft font-semibold text-accentText' : 'bg-card text-mute hover:bg-hover'}`}>{t(`tis.group_${g}`)}</button>)}
        </div>
      </div>
      {q.isLoading ? <LoadingSkeleton rows={3} testid="time-loading" /> : q.isError || !q.data ? <ErrorState onRetry={() => void q.refetch()} testid="time-error" /> : !q.data.items.length ? <EmptyState testid="time-empty" title={t('tis.report_empty')} /> : (
        <DataTable<{ r: NonNullable<typeof q.data>['items'][number]; i: number }> className="card w-full text-sm" testid="time-table" thClass="text-start font-semibold text-mute" tdClass="" rows={q.data.items.map((r, i) => ({ r, i }))} rowKey={({ r, i }) => String(r.holder?.id ?? r.team ?? i)}
          rowClass="border-t border-line" rowTestId={({ r, i }) => `time-row-${r.holder?.employee_id ?? r.team ?? i}`}
          cols={[
            { id: 'p', head: group === 'holder' ? t('workload.person') : t('workload.team'), th: 'p-2', td: 'p-2', cell: ({ r }) => (r.holder ? <PersonTag name={r.holder.display_name} employeeId={r.holder.employee_id} /> : t(`workload.team_${r.team ?? 'none'}`)) },
            ...(['entry', 'approve'] as const).map((k) => ({ id: k, head: <>{t(`level.${k}`)} · {t('tis.average')}</>, td: 'mono', cell: ({ r }: { r: NonNullable<typeof q.data>['items'][number] }) => { const lv = r.levels as Record<string, { visits: number; average_seconds: number } | undefined>; return lv[k] ? fmtDuration(lv[k]!.average_seconds, units) : '—'; } })),
            { id: 'v', head: t('tis.visits'), td: 'mono', cell: ({ r }) => Object.values(r.levels as Record<string, { visits: number } | undefined>).reduce((a, x) => a + (x?.visits ?? 0), 0) },
          ]} />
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
        <DataTable<{ r: NonNullable<typeof q.data>['items'][number]; i: number }> className="card w-full text-sm" testid="sd-table" thClass="p-2 text-start font-semibold text-mute" rows={q.data.items.map((r, i) => ({ r, i }))} rowKey={({ r, i }) => `${r.group_key}|${r.state}|${r.region_id}|${i}`}
          rowClass="border-t border-line" rowTestId={() => 'sd-row'}
          cols={[
            { id: 'group', head: t('sd.col_group'), cell: ({ r }) => gn(r.group_key) },
            { id: 'state', head: t('sd.col_state'), cell: ({ r }) => stateName(r.state) },
            { id: 'region', head: t('sd.col_region'), cell: ({ r }) => rn(r.region_id) },
            { id: 'count', head: t('sd.col_count'), td: 'mono', cell: ({ r }) => r.count },
            { id: 'median', head: t('sd.col_median'), td: 'mono', cell: ({ r }) => r.median_working_days },
            { id: 'p85', head: t('sd.col_p85'), td: 'mono', cell: ({ r }) => r.p85_working_days },
          ]} />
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
