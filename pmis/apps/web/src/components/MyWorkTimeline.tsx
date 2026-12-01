import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMyTimeline } from '@/api/calendarFeed';

const KINDS = ['planned', 'permit_expiry', 'dlp_end', 'tool_calibration', 'meeting', 'field_trip', 'vehicle_due', 'pm_due', 'expiry_radar', 'issue_due', 'invoice_due', 'deliverable_due'];
const DAYS = 30;
const iso = (d: Date) => d.toLocaleDateString('en-CA');

/** WH-13: my own dated lines (the ones my calendar feed carries) for the next 30 days, in the app. Read only: it shows what the person already owns. */
export function MyWorkTimeline() {
  const { t } = useTranslation();
  const q = useMyTimeline();
  // when the card was opened, like FreezePanel: a line dated meanwhile stays in the window until the next open
  const [{ from, to }] = useState(() => { const n = Date.now(); return { from: iso(new Date(n)), to: iso(new Date(n + DAYS * 86_400_000)) }; });
  const items = (q.data?.items ?? []).filter((x) => x.date >= from && x.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.uid.localeCompare(b.uid));
  const days = [...new Set(items.map((x) => x.date))];
  return (
    <details className="card p-3" data-testid="my-work-timeline">
      <summary className="cursor-pointer text-sm font-semibold" title={t('myWorkTimeline.hint')}>{t('myWorkTimeline.title', { n: items.length })}</summary>
      <div className="mt-2 space-y-2">
        {q.isLoading ? <p className="text-mute text-sm">{t('common.loading')}</p> : items.length === 0 ? <p className="text-mute text-sm" data-testid="my-work-timeline-empty">{t('myWorkTimeline.empty')}</p> : days.map((d) => (
          <div key={d}>
            <div className="text-xs font-semibold text-mute">{d}</div>
            <ul className="text-sm">
              {items.filter((x) => x.date === d).map((x) => (
                <li key={x.uid} className="flex flex-wrap items-baseline gap-2" data-testid="my-work-timeline-line">
                  <span className="chip">{x.kind === 'expiry_radar' ? x.title : KINDS.includes(x.kind) ? t(`myWorkTimeline.kind.${x.kind}`) : x.kind}</span>
                  {x.site_code && <span className="font-semibold">{x.site_code}</span>}
                  <span>{x.kind === 'expiry_radar' ? x.code : x.title}</span>
                  {x.kind !== 'expiry_radar' && x.code && <span className="text-mute">{x.code}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}
