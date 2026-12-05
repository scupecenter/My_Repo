import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useHseConfig, useHseExposure, useHseRates, useRemoveHseExposure, useSetHseExposure, type HseGroup } from '@/api/hseIncidents';
import { SitePicker } from '@/components/RegisterFields';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const GROUPS: HseGroup[] = ['month', 'site', 'region', 'severity', 'type'];
const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * HSE incidents (contract 0.15.2300, N-125): the incident rates, the hours behind them and a one-tap way to report. Only shown when the module is switched on in Settings.
 * The incidents themselves are records of the Incidents & Security register; a corrective action there is a task when its task link is set.
 */
export function HseIncidents() {
  const { t } = useTranslation();
  const toast = useToast();
  const cfg = useHseConfig();
  const today = new Date();
  const [from, setFrom] = useState(iso(new Date(today.getFullYear(), 0, 1)));
  const [to, setTo] = useState(iso(today));
  const [group, setGroup] = useState<HseGroup>('month');
  const on = cfg.data?.enabled === true;
  const rates = useHseRates(from, to, group, on);
  const exp = useHseExposure(from, to, on);
  const set = useSetHseExposure();
  const rm = useRemoveHseExposure();
  const [site, setSite] = useState<{ id: string; code: string } | null>(null);
  const [month, setMonth] = useState(iso(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [hours, setHours] = useState('');
  if (!cfg.data) return <QueryFallback queries={[cfg]} testid="hse-loading" />;
  if (!on) return <section className="card p-4" data-testid="hse-off"><p>{t('hse.off')}</p></section>;
  const hoursOk = /^\d{1,9}(\.\d{1,2})?$/.test(hours);
  const total = (rates.data?.items ?? []).reduce((a, r) => ({ n: a.n + r.incidents, rec: a.rec + r.recordable, ld: a.ld + r.lost_days, h: a.h + r.hours }), { n: 0, rec: 0, ld: 0, h: 0 });
  const overall = total.h > 0 ? Math.round((total.rec * cfg.data.rate_base_hours / total.h) * 100) / 100 : null;
  return (
    <div className="space-y-4" data-testid="hse-page">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{t('hse.title')}</h1>
        <Link to="/registers/incidents?record=new" className="btn btn-accent min-h-[48px] px-5 text-base" data-testid="hse-report">{t('hse.report')}</Link>
      </header>
      <section className="card flex flex-wrap items-end gap-3 p-4">
        <label className="text-sm">{t('hse.from')}<input type="date" className="input mt-1 block" data-testid="hse-from" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm">{t('hse.to')}<input type="date" className="input mt-1 block" data-testid="hse-to" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="text-sm">{t('hse.group_by')}
          <select className="input mt-1 block" data-testid="hse-group" value={group} onChange={(e) => setGroup(e.target.value as HseGroup)}>
            {GROUPS.map((g) => <option key={g} value={g}>{t(`hse.g_${g}`)}</option>)}
          </select>
        </label>
      </section>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="hse-cards">
        <div className="card p-3"><div className="text-xs text-mute">{t('hse.incidents')}</div><div className="text-2xl font-bold" data-testid="hse-total">{total.n}</div></div>
        <div className="card p-3"><div className="text-xs text-mute">{t('hse.recordable')}</div><div className="text-2xl font-bold">{total.rec}</div></div>
        <div className="card p-3"><div className="text-xs text-mute">{t('hse.lost_days')}</div><div className="text-2xl font-bold">{total.ld}</div></div>
        <div className="card p-3"><div className="text-xs text-mute">{t('hse.rate', { base: cfg.data.rate_base_hours })}</div><div className="text-2xl font-bold" data-testid="hse-rate">{overall ?? t('hse.no_hours')}</div></div>
      </section>
      <section className="card overflow-x-auto p-0">
        {!rates.data ? <QueryFallback queries={[rates]} testid="hse-rates-loading" /> : rates.data.items.length === 0 ? <p className="p-4 text-sm text-mute" data-testid="hse-empty">{t('hse.empty')}</p> : (
          <table className="w-full text-sm" data-testid="hse-table">
            <thead><tr><th className="p-2 text-start">{t(`hse.g_${group}`)}</th><th className="p-2">{t('hse.incidents')}</th><th className="p-2">{t('hse.recordable')}</th><th className="p-2">{t('hse.injured')}</th><th className="p-2">{t('hse.lost_days')}</th><th className="p-2">{t('hse.hours')}</th><th className="p-2">{t('hse.rate_short')}</th></tr></thead>
            <tbody>
              {rates.data.items.map((r) => (
                <tr key={r.group_key} className="border-t" data-testid={`hse-row-${r.group_key}`}>
                  <td className="p-2">{r.label}</td><td className="p-2 text-center">{r.incidents}</td><td className="p-2 text-center">{r.recordable}</td><td className="p-2 text-center">{r.injured}</td>
                  <td className="p-2 text-center">{r.lost_days}</td><td className="p-2 text-center">{r.hours}</td><td className="p-2 text-center">{r.rate ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="card space-y-3 p-4" data-testid="hse-exposure">
        <h2 className="font-bold">{t('hse.exposure')}</h2>
        <p className="text-sm text-mute">{t('hse.exposure_note')}</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] text-sm">{t('hse.site')}<SitePicker value={site} onChange={(s) => setSite(s ? { id: s.id, code: s.code } : null)} /></div>
          <label className="text-sm">{t('hse.month')}<input type="date" className="input mt-1 block" data-testid="hse-month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
          <label className="text-sm">{t('hse.hours')}<input inputMode="decimal" className="input mt-1 block w-32" data-testid="hse-hours" value={hours} onChange={(e) => setHours(e.target.value)} aria-invalid={hours !== '' && !hoursOk} /></label>
          <button type="button" className="btn btn-accent min-h-[44px]" data-testid="hse-exposure-save" disabled={!site || !hoursOk || set.isPending}
            onClick={() => set.mutate({ site_id: site!.id, month, hours: Number(hours) }, { onSuccess: () => { setHours(''); toast(t('hse.saved')); } })}>{t('common.save')}</button>
        </div>
        {set.isError && <p role="alert" className="text-sm text-lateInk">{errText(set.error, t)}</p>}
        <ul className="divide-y" data-testid="hse-exposure-list">
          {(exp.data?.items ?? []).map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>{e.site_code} - {e.month.slice(0, 7)} - {e.hours}</span>
              <button type="button" className="btn min-h-[44px]" data-testid={`hse-exposure-rm-${e.id}`} onClick={() => rm.mutate(e.id)}>{t('hse.remove')}</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
