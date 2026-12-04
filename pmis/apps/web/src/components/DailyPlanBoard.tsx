import { Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { DailyPlanRegion, DailyPlanRow } from '@/api/dailyPlan';
import { cellValue, type DpColumn } from '@/lib/dailyPlan';
import { intoLanes } from './BoardOptions';

/**
 * Daily Plan as a board (item 7): one column per region of the shown day, one card per site row (site, planned and actual work, a flag when the reason is
 * missing). It shows exactly the rows of the table (same filters, same scope); editing keeps the table's rule, the pencil opens the same row dialog
 * only where the plan can be edited. Read only otherwise.
 */
export function DailyPlanBoard({ rows, plans, regionName, canEdit, onEdit, fields, lane }: {
  rows: DailyPlanRow[]; plans: DailyPlanRegion[]; regionName: (p: DailyPlanRegion) => string; canEdit: (region: number) => boolean; onEdit: (r: DailyPlanRow) => void;
  /** the columns drawn as lines of a card (the Layout panel; default planned and actual work) */
  fields?: string[];
  /** the column whose value splits each region column into lanes ('' = no lanes) */
  lane?: string;
}) {
  const { t } = useTranslation();
  const lines = (fields ?? ['planned_work', 'actual_work']) as DpColumn[];
  const laneOf = lane ? (r: DailyPlanRow) => cellValue(r, lane as DpColumn, 0) : null;
  if (!rows.length) return <div className="card p-6 text-center text-sm text-mute" data-testid="daily-plan-empty">{t('dailyPlan.empty')}</div>;
  return (
    <div className="flex gap-3 overflow-x-auto pb-2" data-testid="daily-plan-board" dir="ltr">
      {plans.map((p) => {
        const mine = rows.filter((r) => r.region_id === p.region_id);
        return (
          <section key={p.region_id} className="card w-72 shrink-0 space-y-2 p-2" data-testid={`daily-plan-board-col-${p.region_id}`} aria-label={regionName(p)}>
            <h3 className="flex items-center justify-between text-sm font-bold"><span>{regionName(p)}</span><span className="chip">{mine.length}</span></h3>
            {intoLanes(mine, laneOf).map((l) => (<div key={`l:${l.name}`} className="space-y-2">
              {laneOf && <h4 className="border-b border-line pb-0.5 text-xs font-bold" data-testid={`daily-plan-board-lane-${p.region_id}-${l.name}`}>{l.name || t('tstd.group_blank')} <span className="font-normal text-mute">({l.cards.length})</span></h4>}
            {l.cards.map((r) => (
              <article key={r.site_id} className={`rounded border border-line p-2 text-sm ${r.reason_missing ? 'bg-lateBg/40' : 'bg-card2'}`} data-testid={`daily-plan-board-card-${r.site_code}`}>
                <div className="flex items-center justify-between gap-2">
                  <Link className="mono font-semibold text-accentText hover:underline" to={`/sites/${r.site_id}`}>{r.site_code}</Link>
                  {canEdit(r.region_id) && <button type="button" className="btn px-1.5 py-1" aria-label={t('dailyPlan.edit_row', { site: r.site_code })} data-testid={`daily-plan-board-edit-${r.site_code}`} onClick={() => onEdit(r)}><Pencil size={14} aria-hidden /></button>}
                </div>
                {lines.map((id) => cellValue(r, id, 0) ? <p key={id} className="mt-1 whitespace-pre-line text-xs" data-testid={`daily-plan-board-line-${r.site_code}-${id}`}><span className="text-mute">{t(`dailyPlan.col.${id}`)}: </span>{cellValue(r, id, 0)}</p> : null)}
                {r.reason_missing && <span className="chip mt-1 bg-lateBg text-lateInk">{t('dailyPlan.reason_needed')}</span>}
              </article>
            ))}
            </div>))}
          </section>
        );
      })}
    </div>
  );
}
