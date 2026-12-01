import { Snowflake, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegions } from '@/api/sites';
import { useCreatePlanFreeze, useHidePlanFreeze, usePlanFreezeReport, usePlanFreezes } from '@/api/x';
import { errText } from './FormDialog';
import { StandardTable } from './StandardTable';
import { EmptyState, ErrorState, LoadingSkeleton } from './States';

const days = (n: number | null | undefined) => (n === null || n === undefined ? '-' : n > 0 ? `+${n}` : String(n));

/**
 * Plan baselines (0.15.480): a System Admin freezes the plan (the approved baseline dates of every site) under a name; anyone with the dashboard view reads
 * the variance of what was done against it, per stage and region, and the worst rows. The official baselines are not touched; nothing here changes a date.
 */
type Rep = NonNullable<ReturnType<typeof usePlanFreezeReport>['data']>;
type StageRow = Rep['stages'][number];
type RegionRow = Rep['regions'][number];
type ContractorRow = NonNullable<Rep['contractors']>[number];

export function PlanBaselines({ region }: { region: string }) {
  const { t, i18n } = useTranslation();
  const list = usePlanFreezes();
  const regions = useRegions();
  const create = useCreatePlanFreeze();
  const hide = useHidePlanFreeze();
  const [pick, setPick] = useState('');
  const [label, setLabel] = useState('');
  const items = list.data?.items ?? [];
  const id = pick || items[0]?.id || '';
  const report = usePlanFreezeReport(id, region);
  const regionName = (rid: number) => { const r = (regions.data ?? []).find((x) => Number(x.id) === rid); return (r && ((i18n.language === 'ar' && r.name_ar) || r.name_en)) || String(rid); };
  if (list.isLoading) return <LoadingSkeleton rows={3} testid="planfreeze-loading" />;
  if (list.isError || !list.data) return <ErrorState onRetry={() => void list.refetch()} />;
  const r = report.data;
  return (
    <section className="card space-y-3 p-3" data-testid="plan-baselines" aria-label={t('planfreeze.title')}>
      <header>
        <h2 className="font-semibold">{t('planfreeze.title')}</h2>
        <p className="text-xs text-mute">{t('planfreeze.subtitle')}</p>
      </header>
      <div className="flex flex-wrap items-end gap-2">
        {items.length > 0 && (
          <label>{t('planfreeze.version')}
            <select className="input ms-1" data-testid="planfreeze-select" value={id} onChange={(e) => setPick(e.target.value)}>
              {items.map((f) => <option key={f.id} value={f.id}>{f.label} ({f.frozen_at.slice(0, 10)})</option>)}
            </select>
          </label>
        )}
        {list.data.can_freeze && (
          <>
            <label title={t('planfreeze.freeze_tip')}>{t('planfreeze.name')}
              <input className="input ms-1" data-testid="planfreeze-label" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primary" data-testid="planfreeze-create" title={t('planfreeze.freeze_tip')} disabled={create.isPending || label.trim().length === 0}
              onClick={() => create.mutate({ label: label.trim() }, { onSuccess: (x) => { setLabel(''); setPick(x.id); } })}><Snowflake size={14} />{t('planfreeze.freeze')}</button>
            {id && <button type="button" className="btn btn-ghost" data-testid="planfreeze-hide" title={t('planfreeze.hide_tip')} disabled={hide.isPending} onClick={() => hide.mutate(id, { onSuccess: () => setPick('') })}><Trash2 size={14} />{t('planfreeze.hide')}</button>}
          </>
        )}
      </div>
      {(create.isError || hide.isError) && <p role="alert" className="text-sm text-lateInk" data-testid="planfreeze-error">{errText(create.error ?? hide.error, t)}</p>}
      {items.length === 0 && <EmptyState title={t('planfreeze.empty')} />}
      {id && report.isLoading && <LoadingSkeleton rows={3} testid="planfreeze-report-loading" />}
      {id && report.isError && <ErrorState onRetry={() => void report.refetch()} />}
      {r && (
        <div className="space-y-3" data-testid="planfreeze-report">
          <p className="text-sm" data-testid="planfreeze-totals">{t('planfreeze.totals', { rows: r.totals.rows ?? 0, done: r.totals.done ?? 0, late: r.totals.done_late ?? 0, overdue: r.totals.open_overdue ?? 0, avg: days(r.totals.avg_days) })}</p>
          <p className="text-xs text-mute">{t('planfreeze.unit')}</p>
          <StandardTable<StageRow> screen="planfreeze-stages" testid="planfreeze-stages" ariaLabel={t('planfreeze.stage')} search={false} export={false} exportName="planfreeze-stages" noun="items"
            cols={[
              { id: 'stage', label: t('planfreeze.stage'), w: 220, pinned: true, text: (s) => (i18n.language === 'ar' && s.name_ar) || s.name_en || s.code, cell: (s) => (i18n.language === 'ar' && s.name_ar) || s.name_en || s.code },
              { id: 'done', label: t('planfreeze.done'), w: 90, text: (s) => `${s.done}/${s.rows}`, cell: (s) => `${s.done}/${s.rows}` },
              { id: 'late', label: t('planfreeze.late'), w: 90, text: (s) => String(s.done_late), cell: (s) => s.done_late },
              { id: 'overdue', label: t('planfreeze.overdue'), w: 90, text: (s) => String(s.open_overdue), cell: (s) => s.open_overdue },
              { id: 'avg', label: t('planfreeze.avg'), w: 90, text: (s) => String(days(s.avg_days)), cell: (s) => days(s.avg_days) },
              { id: 'worst', label: t('planfreeze.worst'), w: 90, text: (s) => String(days(s.worst_days)), cell: (s) => days(s.worst_days) },
            ]}
            rows={r.stages} rowId={(s) => s.code} rowTestId={(s) => `planfreeze-stage-${s.code}`} />
          <StandardTable<RegionRow> screen="planfreeze-regions" testid="planfreeze-regions" ariaLabel={t('planfreeze.region')} search={false} export={false} exportName="planfreeze-regions" noun="items"
            cols={[
              { id: 'region', label: t('planfreeze.region'), w: 220, pinned: true, text: (x) => regionName(x.region_id), cell: (x) => regionName(x.region_id) },
              { id: 'done', label: t('planfreeze.done'), w: 90, text: (x) => `${x.done}/${x.rows}`, cell: (x) => `${x.done}/${x.rows}` },
              { id: 'late', label: t('planfreeze.late'), w: 90, text: (x) => String(x.done_late), cell: (x) => x.done_late },
              { id: 'overdue', label: t('planfreeze.overdue'), w: 90, text: (x) => String(x.open_overdue), cell: (x) => x.open_overdue },
              { id: 'avg', label: t('planfreeze.avg'), w: 90, text: (x) => String(days(x.avg_days)), cell: (x) => days(x.avg_days) },
            ]}
            rows={r.regions} rowId={(x) => String(x.region_id)} />
          <div>
            <h3 className="text-sm font-semibold">{t('planfreeze.by_contractor')}</h3>
            <StandardTable<ContractorRow> screen="planfreeze-contractors" testid="planfreeze-contractors" ariaLabel={t('planfreeze.by_contractor')} search={false} export={false} exportName="planfreeze-contractors" noun="items"
              cols={[
                { id: 'contractor', label: t('planfreeze.contractor'), w: 220, pinned: true, text: (c) => c.contractor ?? t('planfreeze.no_contractor'), cell: (c) => c.contractor ?? t('planfreeze.no_contractor') },
                { id: 'done', label: t('planfreeze.done'), w: 90, text: (c) => `${c.done}/${c.rows}`, cell: (c) => `${c.done}/${c.rows}` },
                { id: 'late', label: t('planfreeze.late'), w: 90, text: (c) => String(c.done_late), cell: (c) => c.done_late },
                { id: 'overdue', label: t('planfreeze.overdue'), w: 90, text: (c) => String(c.open_overdue), cell: (c) => c.open_overdue },
                { id: 'avg', label: t('planfreeze.avg'), w: 90, text: (c) => String(days(c.avg_days)), cell: (c) => days(c.avg_days) },
                { id: 'worst', label: t('planfreeze.worst'), w: 90, text: (c) => String(days(c.worst_days)), cell: (c) => days(c.worst_days) },
              ]}
              rows={r.contractors ?? []} rowId={(c) => c.contractor ?? 'none'} rowTestId={(c) => `planfreeze-contractor-${c.contractor ?? 'none'}`} />
            {r.contractor_source && <p className="text-xs text-mute" data-testid="planfreeze-contractor-source">{t('planfreeze.contractor_source', { field: r.contractor_source.field })}</p>}
          </div>
          {r.worst.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">{t('planfreeze.worst_rows')}</h3>
              <ul className="text-sm" data-testid="planfreeze-worst">{r.worst.map((w) => (
                <li key={`${w.site_id}-${w.code}`}>{w.site_code} · {w.code} · {w.base}{w.open ? ` · ${t('planfreeze.still_open')}` : ` → ${w.actual ?? ''}`} · {days(w.days)}</li>
              ))}</ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
