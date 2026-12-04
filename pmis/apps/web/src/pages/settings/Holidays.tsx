import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useCalendar, useHolidays } from '@/api/settings';

/** SET-PROP-10: the working calendar at a glance, read only. Weekend days and holidays come from the existing calendar endpoints; every edit stays on Settings > SLA > Calendar. */
export interface MonthRow { month: number; days: number; weekend: number; holidays: number; working: number }

/** Working days of a month: days, minus weekend days, minus holidays that fall on a working day (a holiday on a weekend counts once). */
export function monthRows(year: number, weekend: number[], dates: string[]): MonthRow[] {
  const hol = new Set(dates);
  return Array.from({ length: 12 }, (_, m) => {
    const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    let we = 0, ho = 0;
    for (let d = 1; d <= days; d++) {
      const dow = new Date(Date.UTC(year, m, d)).getUTCDay();
      const iso = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (weekend.includes(dow)) we++;
      else if (hol.has(iso)) ho++;
    }
    return { month: m, days, weekend: we, holidays: ho, working: days - we - ho };
  });
}

export function Holidays() {
  const { t, i18n } = useTranslation();
  const [year, setYear] = useState(2026);
  const list = useHolidays(year), cal = useCalendar();
  const ar = i18n.language === 'ar';
  const wk = cal.data?.weekend_days ?? [5, 6];
  const items = list.data?.items ?? [];
  const sum = list.data?.summary;
  const rows = monthRows(year, wk, items.map((h) => h.date));
  const total = rows.reduce((a, r) => ({ days: a.days + r.days, weekend: a.weekend + r.weekend, holidays: a.holidays + r.holidays, working: a.working + r.working }), { days: 0, weekend: 0, holidays: 0, working: 0 });
  const monthName = (m: number) => new Intl.DateTimeFormat(ar ? 'ar' : 'en', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year, m, 1)));
  return (
    <div data-testid="page-holidays" className="space-y-4">
      {sum?.next_year_table_empty && <div role="status" className="flex gap-2 rounded-md bg-lateBg p-3 text-sm text-lateInk" data-testid="hol-banner-empty"><AlertTriangle size={16} />{t('cal.banner_empty', { year: sum.next_year })}</div>}
      <section className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="me-auto font-bold">{t('holSum.title')}</h2>
          <label className="flex items-center gap-1 text-sm">{t('holSum.year')}<input type="number" className="input w-24" data-testid="hol-year" value={year} min={2000} max={2100} onChange={(e) => { const y = Number(e.target.value); if (y >= 2000 && y <= 2100) setYear(y); }} /></label>
          <NavLink to="/admin/settings/sla/calendar" className="btn" data-testid="hol-open-calendar">{t('holSum.edit_in_calendar')}</NavLink>
        </div>
        <p className="text-sm text-mute">{t('holSum.weekend_is', { days: wk.map((d) => t(`weekday.${d}`)).join(ar ? '، ' : ', ') })}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="hol-months">
            <thead><tr className="text-start"><th className="text-start">{t('holSum.month')}</th><th>{t('holSum.days')}</th><th>{t('holSum.weekend')}</th><th>{t('holSum.holidays')}</th><th>{t('holSum.working')}</th></tr></thead>
            <tbody>
              {rows.map((r) => <tr key={r.month} data-testid={`hol-month-${r.month + 1}`}><td>{monthName(r.month)}</td><td className="text-center">{r.days}</td><td className="text-center">{r.weekend}</td><td className="text-center">{r.holidays}</td><td className="text-center font-semibold">{r.working}</td></tr>)}
              <tr className="font-bold" data-testid="hol-total"><td>{t('holSum.total')}</td><td className="text-center">{total.days}</td><td className="text-center">{total.weekend}</td><td className="text-center">{total.holidays}</td><td className="text-center">{total.working}</td></tr>
            </tbody>
          </table>
        </div>
        <p className="text-xs text-mute">{t('holSum.note')}</p>
      </section>
      <section className="card p-4">
        <h2 className="mb-2 font-bold">{t('holSum.list_title', { year })}</h2>
        {list.isLoading ? <p className="text-sm text-mute">{t('common.loading', { defaultValue: '...' })}</p> : items.length === 0 ? <p className="text-sm text-mute" data-testid="hol-none">{t('holSum.none')}</p> : (
          <ul className="space-y-1 text-sm" data-testid="hol-list">
            {items.map((h) => <li key={h.id} className="flex flex-wrap gap-2" data-testid={`hol-row-${h.date}`}><span className="tabular-nums">{h.date}</span><span>{ar && h.name_ar ? h.name_ar : h.name_en}</span><span className="text-mute">{t(`cal.kind_${h.kind}`, { defaultValue: h.kind })}</span>{h.tentative && <span className="text-waitInk">{t('holSum.tentative')}</span>}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
