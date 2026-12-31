import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useSaveSiem, useSiemReplay, useSiemState, useSiemTest } from '@/api/siemGithub';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/** CON-11: Settings > Security > SIEM export. Presets, sealed token, CA, Test, lag, last error. */
const PRESETS = ['custom', 'splunk_hec', 'elastic', 'qradar_syslog', 'arcsight_syslog'] as const;
const STREAMS = ['audit', 'security', 'sign_in', 'admin'] as const;

export function SiemExportSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSiemState();
  const save = useSaveSiem();
  const test = useSiemTest();
  const replay = useSiemReplay();
  const [replayFrom, setReplayFrom] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});
  const [streams, setStreams] = useState<string[] | null>(null);
  const [reason, setReason] = useState('');
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="siem-loading" />;
  const cfg = q.data.config;
  const get = (k: string, fallback: string) => form[k] ?? fallback;
  const set = (k: string, v: string) => setForm({ ...form, [k]: v });
  const preset = get('preset', cfg.preset ?? 'custom');
  const onPreset = (p: string) => {
    const spec: Record<string, [string, string, string]> = {
      custom: ['https_json', 'ecs', 'Authorization'],
      splunk_hec: ['https_json', 'ecs', 'Authorization'],
      elastic: ['https_json', 'ecs', 'Authorization'],
      qradar_syslog: ['syslog_tls', 'cef', ''],
      arcsight_syslog: ['syslog_tls', 'cef', ''],
    };
    const [transport, format, header] = spec[p] ?? spec.custom!;
    setForm({ ...form, preset: p, transport, format, header_name: header });
  };
  const chosenStreams = streams ?? cfg.streams ?? [...STREAMS];
  return (
    <section className="card space-y-3 p-4" data-testid="page-siem-export">
      <h2 className="font-bold">{t('con11.siem_title')}</h2>
      <p className="text-sm text-mute">{t('con11.siem_note')}</p>
      <label className="block text-sm">{t('con11.preset')}
        <Select className="input ms-2" data-testid="siem-preset" value={preset} onChange={(e) => onPreset(e.target.value)}>
          {PRESETS.map((p) => <option key={p} value={p}>{t(`con11.preset_${p}`)}</option>)}
        </Select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="siem-enabled" checked={get('enabled', String(cfg.enabled)) === 'true'}
          onChange={(e) => set('enabled', String(e.target.checked))} />{t('con11.enabled')}
      </label>
      <label className="block text-sm">{t('con11.transport')}
        <Select className="input ms-2" data-testid="siem-transport" value={get('transport', cfg.transport)} onChange={(e) => set('transport', e.target.value)}>
          <option value="https_json">HTTPS JSON</option>
          <option value="syslog_tls">Syslog TLS</option>
        </Select>
      </label>
      <label className="block text-sm">{t('con11.format')}
        <Select className="input ms-2" data-testid="siem-format" value={get('format', cfg.format)} onChange={(e) => set('format', e.target.value)}>
          <option value="ecs">ECS</option>
          <option value="cef">CEF</option>
        </Select>
      </label>
      <input className="input w-full" data-testid="siem-endpoint" placeholder={t('con11.endpoint')}
        value={get('endpoint', cfg.endpoint ?? '')} onChange={(e) => set('endpoint', e.target.value)} />
      <input className="input w-full" data-testid="siem-token" type="password" autoComplete="new-password"
        placeholder={cfg.has_token ? t('con11.token_saved') : t('con11.token')}
        value={form.token ?? ''} onChange={(e) => set('token', e.target.value)} />
      <input className="input w-full" data-testid="siem-header" placeholder={t('con11.header_name')}
        value={get('header_name', cfg.header_name ?? 'Authorization')} onChange={(e) => set('header_name', e.target.value)} />
      <textarea className="input w-full" data-testid="siem-ca" rows={4} placeholder={t('con11.ca_pem')}
        value={get('ca_pem', cfg.ca_pem ?? '')} onChange={(e) => set('ca_pem', e.target.value)} />
      <div className="flex flex-wrap gap-3 text-sm" data-testid="siem-streams">
        {STREAMS.map((s) => (
          <label key={s} className="flex items-center gap-1">
            <input type="checkbox" data-testid={`siem-stream-${s}`} checked={chosenStreams.includes(s)}
              onChange={(e) => setStreams(e.target.checked ? [...chosenStreams, s] : chosenStreams.filter((x) => x !== s))} />
            {t(`con11.stream_${s}`)}
          </label>
        ))}
      </div>
      <label className="block text-sm">{t('con11.min_severity')}
        <Select className="input ms-2" data-testid="siem-severity" value={get('min_severity', cfg.min_severity ?? 'info')} onChange={(e) => set('min_severity', e.target.value)}>
          <option value="info">info</option><option value="warning">warning</option><option value="critical">critical</option>
        </Select>
      </label>
      <label className="block text-sm">{t('con11.lag_alert')}
        <input className="input ms-2 w-28" data-testid="siem-lag-alert" inputMode="numeric"
          value={get('lag_alert_seconds', String(cfg.lag_alert_seconds ?? 300))} onChange={(e) => set('lag_alert_seconds', e.target.value)} />
      </label>
      <input className="input w-full" data-testid="siem-reason" placeholder={t('con11.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="flex gap-2">
        <button className="btn btn-accent" data-testid="siem-save" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({
            enabled: get('enabled', String(cfg.enabled)) === 'true', preset,
            transport: get('transport', cfg.transport), format: get('format', cfg.format),
            endpoint: get('endpoint', cfg.endpoint ?? ''), header_name: get('header_name', cfg.header_name ?? ''),
            ca_pem: get('ca_pem', cfg.ca_pem ?? ''), streams: chosenStreams,
            min_severity: get('min_severity', cfg.min_severity ?? 'info'),
            lag_alert_seconds: Number(get('lag_alert_seconds', String(cfg.lag_alert_seconds ?? 300))),
            ...(form.token ? { token: form.token } : {}), reason,
          }, { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: () => { setForm({}); setReason(''); toast(t('con11.saved')); } })}>
          {t('con11.save')}
        </button>
        <button className="btn" data-testid="siem-test" disabled={test.isPending}
          onClick={() => test.mutate(undefined, {
            onError: (e) => toast(e.problem.detail ?? e.problem.code),
            onSuccess: () => toast(t('con11.test_sent')),
          })}>{t('con11.test')}</button>
      </div>
      <div className="space-y-1 text-sm" data-testid="siem-cursor">
        <label className="block text-sm">{t('con11.replay_from')}
          <input className="input ms-2 w-32" data-testid="siem-replay-from" inputMode="numeric"
            value={replayFrom} onChange={(e) => setReplayFrom(e.target.value)} />
        </label>
        {(q.data.cursor.items ?? []).map((c) => (
          <p key={c.stream}>
            {t(`con11.stream_${c.stream}`)} · {t('con11.cursor')} {c.last_id}
            {' · '}{t('con11.lag')} {c.lag_seconds === null || c.lag_seconds === undefined ? '—' : `${c.lag_seconds}s`}
            {c.last_error ? ` · ${t('con11.last_error')}: ${c.last_error}` : ''}
            <button className="btn ms-2" data-testid={`siem-replay-${c.stream}`}
              disabled={replay.isPending || reason.trim().length < 3}
              onClick={() => replay.mutate(
                { stream: c.stream, from_id: Number(replayFrom) || Math.max(1, c.last_id), reason },
                { onError: (e) => toast(e.problem.detail ?? e.problem.code),
                  onSuccess: () => toast(t('con11.replay_done')) })}>
              {t('con11.replay')}
            </button>
          </p>
        ))}
      </div>
    </section>
  );
}
