import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useUnifiedExport, useUnifiedLog, useUnifiedVerify } from '@/api/unifiedLog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * SEC27 item 7: one unified security+audit log over the same sources.
 * Search/filter by time, user, event, severity, outcome and project; a
 * timeline with links; retention/archive settings linked; a sealed export
 * with verification. Read-only by design: no edit or delete control exists.
 */
export function UnifiedLog() {
  const { t } = useTranslation();
  const toast = useToast();
  const [f, setF] = useState({ q: '', project_id: '', from: '', to: '', outcome: '', severity: '', source: 'all' });
  const [applied, setApplied] = useState<Record<string, string>>({});
  const q = useUnifiedLog(applied);
  const exp = useUnifiedExport();
  const verify = useUnifiedVerify();
  const [seal, setSeal] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="unilog-loading" />;
  const d = q.data;
  const field = (k: keyof typeof f, label: string, type = 'text') => (
    <label className="block text-sm">{t(label)}
      <input className="input mt-1 w-full" type={type} data-testid={`unilog-${k}`} value={f[k]}
        onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </label>
  );
  const apply = () => setApplied(Object.fromEntries(Object.entries(f).filter(([, val]) => val !== '')));
  return (
    <section className="card space-y-4 p-4" data-testid="page-unified-log">
      <div>
        <h2 className="font-bold">{t('unilog.title')}</h2>
        <p className="text-sm text-mute">{t('unilog.note')}</p>
        <p className="text-xs text-mute" data-testid="unilog-readonly">{t('unilog.readonly')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-4" data-testid="unilog-filters">
        {field('q', 'unilog.search')}
        {field('project_id', 'unilog.project')}
        {field('from', 'unilog.from', 'date')}
        {field('to', 'unilog.to', 'date')}
        <label className="block text-sm">{t('unilog.outcome')}
          <select className="input mt-1 w-full" data-testid="unilog-outcome" value={f.outcome}
            onChange={(e) => setF({ ...f, outcome: e.target.value })}>
            <option value="">{t('unilog.all')}</option>
            {['success', 'failure', 'info'].map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <label className="block text-sm">{t('unilog.severity')}
          <select className="input mt-1 w-full" data-testid="unilog-severity" value={f.severity}
            onChange={(e) => setF({ ...f, severity: e.target.value })}>
            <option value="">{t('unilog.all')}</option>
            {['info', 'low', 'medium', 'high', 'critical'].map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <label className="block text-sm">{t('unilog.source')}
          <select className="input mt-1 w-full" data-testid="unilog-source" value={f.source}
            onChange={(e) => setF({ ...f, source: e.target.value })}>
            {['all', 'audit', 'security'].map((o) => <option key={o} value={o}>{t(`unilog.source_${o}`)}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-accent" data-testid="unilog-apply" onClick={apply}>{t('unilog.apply')}</button>
        <button className="btn" data-testid="unilog-export" disabled={exp.isPending}
          onClick={() => exp.mutate(applied, { onSuccess: (r) => { setSeal(r.seal); toast(t('unilog.exported', { rows: r.rows })); } })}>
          {t('unilog.export')}
        </button>
        <Link className="btn" to="/admin/settings/security/retention" data-testid="unilog-retention-link">{t('unilog.retention')}</Link>
        <Link className="btn" to="/audit" data-testid="unilog-archive-link">{t('unilog.archive')}</Link>
      </div>
      {exp.data && (
        <div className="space-y-2 text-sm" data-testid="unilog-seal">
          <p>{t('unilog.seal')}: <span className="font-mono text-xs">{exp.data.seal}</span></p>
          <button className="btn" data-testid="unilog-verify"
            onClick={() => verify.mutate({ body: exp.data!.body, seal })}>{t('unilog.verify')}</button>
          {verify.data && <p data-testid="unilog-verify-result">{verify.data.valid ? t('unilog.seal_valid') : t('unilog.seal_invalid')}</p>}
        </div>
      )}
      <ol className="space-y-2" data-testid="unilog-timeline">
        {d.items.map((i) => (
          <li key={`${i.source}:${i.id}`} className="rounded border border-line p-3 text-sm" data-testid={`unilog-item-${i.source}-${i.id}`}>
            <p className="flex flex-wrap gap-2">
              <span className="font-mono text-xs">{i.at}</span>
              <span className="chip">{i.source}</span>
              <span className="chip" data-testid={`unilog-sev-${i.source}-${i.id}`}>{i.severity}</span>
              <span className="font-semibold">{i.event}</span>
              <span>{i.outcome}</span>
              {(i.actor ?? i.user) && <span>{(i.actor ?? i.user)!.display_name}</span>}
              {i.site_code && <span>{i.site_code}</span>}
            </p>
            {i.reason && <p className="text-mute">{i.reason}</p>}
            <p className="flex gap-3 text-xs">
              {Object.entries(i.links).map(([k, href]) => (
                <Link key={k} className="underline" to={href}>{t(`unilog.link_${k}`)}</Link>
              ))}
            </p>
            <details><summary>{t('unilog.detail')}</summary>
              <pre className="overflow-x-auto text-xs">{JSON.stringify(i.details ?? i.detail ?? { before: i.before ?? null, after: i.after ?? null }, null, 2)}</pre>
            </details>
          </li>
        ))}
      </ol>
      {d.items.length === 0 && <p className="text-sm text-mute" data-testid="unilog-empty">{t('unilog.empty')}</p>}
    </section>
  );
}
