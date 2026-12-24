import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAckApiPerfAlert, useApiPerf, useSaveApiPerf, type ApiPerfSettings as Cfg } from '@/api/settingsCoverage';
import { errText, FormDialog } from '@/components/FormDialog';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Perf57Surface } from '@/components/Perf57Surface';
import { perf57Client } from '@/api/perf57';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { StandardTable } from '@/components/StandardTable';
import { Select } from '@/components/ui/Select';

const BOOLS = ['enabled', 'nplus1_enabled', 'alerts_enabled', 'regression_enabled'] as const;
// Ranges are the door's own (migration 11987): the admin only chooses, nothing out of range is offered.
const NUMS = [
  ['sample_rate_percent', 0, 100], ['retention_days', 1, 365], ['flush_interval_seconds', 1, 3600],
  ['max_buffer_samples', 10, 100000], ['config_refresh_seconds', 5, 3600],
  ['budget_max_queries', 1, 10000], ['budget_max_db_ms', 1, 600000], ['budget_max_total_ms', 1, 600000],
  ['nplus1_threshold', 2, 1000], ['alert_window_minutes', 1, 1440], ['alert_min_occurrences', 1, 10000],
  ['regression_recent_minutes', 5, 10080], ['regression_baseline_hours', 1, 2160],
  ['regression_min_samples', 1, 100000], ['regression_ratio_percent', 101, 10000],
  ['regression_min_delta_ms', 0, 600000], ['regression_cooldown_minutes', 1, 10080],
] as const;
const CHANNELS = ['in_app', 'email', 'sms', 'whatsapp'] as const;

/**
 * Settings > Data > API performance (11987): the measurement settings (sampling, retention, query
 * budget warn-first or enforce, N+1, aggregated alerts, regression), the per-route p50/p95/p99 with
 * database/application split and query counts, and the aggregated alerts with acknowledgement.
 * Only safe labels are shown (method, route template, timings, counts, fingerprint).
 */
export function ApiPerfSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const [windowHours, setWindowHours] = useState(24);
  const q = useApiPerf(windowHours);
  const save = useSaveApiPerf();
  const ack = useAckApiPerfAlert();
  const [draft, setDraft] = useState<Cfg | null>(null);
  const [excludedText, setExcludedText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [ackId, setAckId] = useState<string | null>(null);
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null || excludedText !== null, label: t('apiPerf.title') });
  if (!q.data) return <section className="card p-4" data-testid="page-api-perf-settings"><QueryFallback queries={[q]} testid="api-perf-loading" /></section>;
  const row = draft ?? q.data.settings;
  const ro = !row.can_edit;
  const set = (patch: Partial<Cfg>) => setDraft({ ...row, ...patch });
  const excluded = excludedText ?? row.excluded_routes.join(', ');
  const submit = (reason: string) => save.mutate(
    { ...row, excluded_routes: excluded.split(',').map((r) => r.trim()).filter(Boolean), reason },
    { onSuccess: () => { toast(t('apiPerf.saved')); setOpen(false); setDraft(null); setExcludedText(null); } },
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-api-perf-settings">
      <h2 className="font-bold">{t('apiPerf.title')}</h2>
      <p className="text-sm text-mute">{t('apiPerf.note')}</p>
      {BOOLS.map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid={`ap-${k}`} checked={row[k]} disabled={ro} onChange={(e) => set({ [k]: e.target.checked } as Partial<Cfg>)} />{t(`apiPerf.${k}`)}
        </label>
      ))}
      <div>
        <label className="block text-sm font-semibold" htmlFor="ap-budget_mode">{t('apiPerf.budget_mode')}</label>
        <Select id="ap-budget_mode" data-testid="ap-budget_mode" className="input" value={row.budget_mode} disabled={ro}
          onChange={(e) => set({ budget_mode: e.target.value as Cfg['budget_mode'] })}>
          <option value="warn">{t('apiPerf.mode_warn')}</option>
          <option value="enforce">{t('apiPerf.mode_enforce')}</option>
        </Select>
      </div>
      {NUMS.map(([k, lo, hi]) => (
        <div key={k}>
          <label className="block text-sm font-semibold" htmlFor={`ap-${k}`}>{t(`apiPerf.${k}`)} ({lo}–{hi})</label>
          <input id={`ap-${k}`} data-testid={`ap-${k}`} className="input" type="number" min={lo} max={hi} value={row[k]} disabled={ro}
            onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<Cfg>)} />
        </div>
      ))}
      <fieldset>
        <legend className="text-sm font-semibold">{t('apiPerf.alert_channels')}</legend>
        {CHANNELS.map((ch) => (
          <label key={ch} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`ap-channel-${ch}`} disabled={ro} checked={row.alert_channels.includes(ch)}
              onChange={(e) => set({ alert_channels: e.target.checked ? [...row.alert_channels, ch] : row.alert_channels.filter((x) => x !== ch) })} />
            {t(`apiPerf.channel_${ch}`)}
          </label>
        ))}
      </fieldset>
      <div>
        <label className="block text-sm font-semibold" htmlFor="ap-excluded_routes">{t('apiPerf.excluded_routes')}</label>
        <input id="ap-excluded_routes" data-testid="ap-excluded_routes" className="input" value={excluded} disabled={ro}
          onChange={(e) => setExcludedText(e.target.value)} />
        <p className="text-sm text-mute">{t('apiPerf.excluded_hint')}</p>
      </div>
      <button type="button" className="btn btn-accent" data-testid="ap-save" disabled={ro} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <div>
        <label className="block text-sm font-semibold" htmlFor="ap-window">{t('apiPerf.window_hours')}</label>
        <Select id="ap-window" data-testid="ap-window" className="input" value={windowHours} onChange={(e) => setWindowHours(Number(e.target.value))}>
          <option value={24}>24</option>
          <option value={168}>168</option>
          <option value={720}>720</option>
        </Select>
      </div>
      <h3 className="font-bold">{t('apiPerf.routes')}</h3>
      {q.data.routes.length === 0 ? <EmptyState title={t('apiPerf.no_routes')} testid="api-perf-no-routes" /> : (
        <StandardTable screen="api-perf-routes" exportName="api-perf-routes" testid="api-perf-routes" rows={q.data.routes}
          rowId={(r) => `${r.method} ${r.route}`} rowTestId={(r) => `api-perf-route-${q.data.routes.indexOf(r)}`}
          cols={[
            { id: 'route', label: t('apiPerf.route'), w: 260, cell: (r) => `${r.method} ${r.route}`, text: (r) => `${r.method} ${r.route}` },
            { id: 'samples', label: t('apiPerf.samples'), w: 90, cell: (r) => r.samples, text: (r) => String(r.samples) },
            { id: 'p50', label: t('apiPerf.p50'), w: 80, cell: (r) => r.p50_ms, text: (r) => String(r.p50_ms) },
            { id: 'p95', label: t('apiPerf.p95'), w: 80, cell: (r) => r.p95_ms, text: (r) => String(r.p95_ms) },
            { id: 'p99', label: t('apiPerf.p99'), w: 80, cell: (r) => r.p99_ms, text: (r) => String(r.p99_ms) },
            { id: 'db_p95', label: t('apiPerf.db_p95'), w: 90, cell: (r) => r.db_p95_ms, text: (r) => String(r.db_p95_ms) },
            { id: 'app_p95', label: t('apiPerf.app_p95'), w: 90, cell: (r) => r.app_p95_ms, text: (r) => String(r.app_p95_ms) },
            { id: 'avg_queries', label: t('apiPerf.avg_queries'), w: 110, cell: (r) => r.avg_queries, text: (r) => String(r.avg_queries) },
            { id: 'max_queries', label: t('apiPerf.max_queries'), w: 110, cell: (r) => r.max_queries, text: (r) => String(r.max_queries) },
            { id: 'nplus1_requests', label: t('apiPerf.nplus1_requests'), w: 130, cell: (r) => r.nplus1_requests, text: (r) => String(r.nplus1_requests) },
            { id: 'budget_breaches', label: t('apiPerf.budget_breaches'), w: 130, cell: (r) => r.budget_breaches, text: (r) => String(r.budget_breaches) },
          ]} />
      )}
      <h3 className="font-bold">{t('apiPerf.alerts')}</h3>
      {q.data.alerts.length === 0 ? <EmptyState title={t('apiPerf.no_alerts')} testid="api-perf-no-alerts" /> : (
        <ul className="space-y-2" data-testid="api-perf-alerts">
          {q.data.alerts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`api-perf-alert-${a.id}`}>
              <span>{a.created_at} · {a.kind} · {a.method} {a.route}{a.fingerprint ? ` · ${a.fingerprint}` : ''} · {a.occurrences}/{a.window_minutes}m · {a.status}</span>
              {a.status === 'open' && <button type="button" className="btn" data-testid={`ap-ack-${a.id}`} onClick={() => setAckId(a.id)}>{t('apiPerf.ack')}</button>}
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('apiPerf.title')} testid="ap-save-dialog" busy={save.isPending}
        error={save.error ? errText(save.error, t) : null} onSubmit={submit}>
        <p className="text-sm">{t('apiPerf.confirm')}</p>
      </FormDialog>
      <FormDialog open={ackId !== null} onClose={() => setAckId(null)} title={t('apiPerf.ack')} testid="ap-ack-dialog" busy={ack.isPending}
        error={ack.error ? errText(ack.error, t) : null}
        onSubmit={(reason) => { if (ackId) ack.mutate({ id: ackId, reason }, { onSuccess: () => setAckId(null) }); }}>
        <p className="text-sm">{t('apiPerf.confirm')}</p>
      </FormDialog>
      <Perf57Surface client={perf57Client()} title={t('perf57.title')} />
    </section>
  );
}
