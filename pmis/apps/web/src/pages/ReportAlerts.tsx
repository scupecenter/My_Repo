import { Bell, BellOff } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAlertHits, useAlertSettings, useMuteAlert, useOpenAlerts, useSubscribeAlert } from '@/api/reportAlerts';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Instant (event-driven) report alerts (C1-6, migration 10281). The live strip shows the open hits (refreshed
 * every 30 seconds; the SSE feed at /reports/alerts/stream carries the same feed live); the log shows the hits of
 * one report; subscribing and muting are here. Firing goes through the one shared engine, never straight from a
 * schedule: an event re-evaluates the alert, dwell and cooldown apply, and the hit is logged on its own.
 */
export function ReportAlertsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const open = useOpenAlerts();
  const settings = useAlertSettings();
  const [reportKey, setReportKey] = useState('');
  const [alertKey, setAlertKey] = useState('');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const hits = useAlertHits(reportKey);
  const mute = useMuteAlert(alertKey || 'none');
  const subscribe = useSubscribeAlert(alertKey || 'none');
  const items = open.data?.items ?? [];
  const doSubscribe = () => {
    setErr(null);
    if (!alertKey.trim() || !reportKey.trim()) { setErr(t('reportAlerts.need_keys')); return; }
    subscribe.mutate({ report_key: reportKey.trim() }, { onSuccess: () => toast(t('reportAlerts.subscribed')), onError: (e) => setErr(errText(e, t)) });
  };
  const doMute = () => {
    setErr(null);
    if (!alertKey.trim() || !until || !reason.trim()) { setErr(t('reportAlerts.need_mute')); return; }
    mute.mutate({ until: new Date(until).toISOString(), reason: reason.trim() }, { onSuccess: () => toast(t('reportAlerts.muted')), onError: (e) => setErr(errText(e, t)) });
  };

  if (!open.data || !settings.data) return <div data-testid="page-report-alerts"><PageHeader title={t('reportAlerts.title')} subtitle={t('reportAlerts.subtitle')} /><QueryFallback queries={[open, settings]} testid="report-alerts-loading" /></div>;
  if (!settings.data.enabled) return <div data-testid="page-report-alerts"><PageHeader title={t('reportAlerts.title')} subtitle={t('reportAlerts.subtitle')} /><EmptyState title={t('reportAlerts.disabled')} /></div>;
  return (
    <div data-testid="page-report-alerts" className="space-y-4">
      <PageHeader title={t('reportAlerts.title')} subtitle={t('reportAlerts.subtitle')} />
      <p className="text-sm text-mute">{t('reportAlerts.limits', { rate: settings.data.rate_limit_per_recipient_per_hour, dwell: settings.data.default_dwell_seconds, cooldown: settings.data.default_cooldown_seconds })}</p>
      <section className="card space-y-2 p-4" aria-label={t('reportAlerts.strip')}>
        <h2 className="flex items-center gap-2 text-sm font-bold"><Bell size={16} aria-hidden /> {t('reportAlerts.strip')}</h2>
        {items.length === 0 ? <p className="text-sm text-mute" data-testid="report-alerts-none">{t('reportAlerts.none_open')}</p> : (
          <ul className="space-y-1 text-sm" data-testid="report-alerts-strip">
            {items.map((a) => (
              <li key={a.alert_key} className="flex flex-wrap gap-2"><span className="font-semibold">{a.alert_key}</span><span>{a.report_key}</span><span>{t(`reportAlerts.status_${a.status}`)}</span><span className="text-mute">{a.evaluated_at}</span>{a.muted_until && <span>{t('reportAlerts.muted_until', { until: a.muted_until })}</span>}</li>
            ))}
          </ul>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3 p-4" aria-label={t('reportAlerts.hits')}>
          <h2 className="text-sm font-bold">{t('reportAlerts.hits')}</h2>
          <label className="block text-sm">{t('reportAlerts.report_key')}
            <input className="input mt-1 w-full" value={reportKey} onChange={(e) => setReportKey(e.target.value)} data-testid="report-alerts-report-key" />
          </label>
          {reportKey.trim() && hits.data ? (
            hits.data.length === 0 ? <p className="text-sm text-mute" data-testid="report-alerts-hits-none">{t('reportAlerts.no_hits')}</p> : (
              <ul className="space-y-1 text-sm" data-testid="report-alerts-hits">
                {hits.data.map((h) => <li key={h.id}>{h.alert_key} — {t(`reportAlerts.status_${h.status}`)} — {h.evaluated_at}{h.note ? ` (${h.note})` : ''}</li>)}
              </ul>
            )
          ) : <p className="text-sm text-mute">{t('reportAlerts.pick_report')}</p>}
        </section>
        <section className="card space-y-3 p-4" aria-label={t('reportAlerts.manage')}>
          <h2 className="flex items-center gap-2 text-sm font-bold"><BellOff size={16} aria-hidden /> {t('reportAlerts.manage')}</h2>
          <label className="block text-sm">{t('reportAlerts.alert_key')}
            <input className="input mt-1 w-full" value={alertKey} onChange={(e) => setAlertKey(e.target.value)} data-testid="report-alerts-alert-key" />
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn" disabled={!alertKey.trim() || !reportKey.trim() || subscribe.isPending} onClick={doSubscribe} data-testid="report-alerts-subscribe">{t('reportAlerts.subscribe')}</button>
          </div>
          <label className="block text-sm">{t('reportAlerts.mute_until')}
            <input type="datetime-local" className="input mt-1 w-full" value={until} onChange={(e) => setUntil(e.target.value)} data-testid="report-alerts-mute-until" />
          </label>
          <label className="block text-sm">{t('reportAlerts.reason')}
            <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="report-alerts-mute-reason" />
          </label>
          <button type="button" className="btn" disabled={!alertKey.trim() || !until || !reason.trim() || mute.isPending} onClick={doMute} data-testid="report-alerts-mute">{t('reportAlerts.mute')}</button>
          {err && <p className="text-sm text-bad" role="alert" data-testid="report-alerts-error">{err}</p>}
        </section>
      </div>
    </div>
  );
}
