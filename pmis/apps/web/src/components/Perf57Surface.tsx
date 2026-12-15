import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { Perf57Client, Perf57Record, Perf57SurfaceData } from '@/api/perf57';

const TRANSITIONS = ['pending', 'awaiting-approval', 'approved', 'rejected', 'done', 'closed', 'stopped'];

/**
 * Real perf57 measurement surface (PERF-05/PERF-07) in its place inside
 * Settings > Data > API performance: stored hierarchical settings editor
 * (preview, save, rollback, export), scoped measurement/N+1 records with
 * transitions, typed operation forms, server-derived scope/grants, and the
 * safe-performance boundary at the point of use.
 */
export function Perf57Surface({ client, title, placeHref, placeLabel }: {
  client: Perf57Client; title: string; placeHref?: string; placeLabel?: string;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const surface = client.useSurface();
  const [item, setItem] = useState('');
  const records = client.useRecords(item);
  const run = client.useRun();
  const saveSettings = client.useSaveSettings();
  const rollback = client.useRollbackSettings();
  const transition = client.useTransition();
  const createRecord = client.useCreateRecord();
  const [op, setOp] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [scope, setScope] = useState('user');
  const [scopeId, setScopeId] = useState('');
  const [settingsText, setSettingsText] = useState('');
  const [reason, setReason] = useState('');
  const [toVersion, setToVersion] = useState('1');
  const [newTitle, setNewTitle] = useState('');
  const [error, setError] = useState('');

  if (surface.isPending) return <div data-testid="perf57-loading">{t('perf57.loading')}</div>;
  if (surface.isError) return <div data-testid="perf57-error" role="alert">{surface.error.message}</div>;
  const s: Perf57SurfaceData = surface.data;
  const selectedItem = item || s.items[0]?.item || '';
  const selectedOp = s.operations.find((o) => o.op === op) ?? s.operations[0];

  const guard = (fn: () => void) => { setError(''); try { fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };

  return (
    <main data-testid={`perf57-${s.group}-page`} className="space-y-6 p-4">
      <header>
        <h1>{title}</h1>
        {placeHref ? <p><Link className="underline" to={placeHref}>{placeLabel ?? placeHref}</Link></p> : null}
        <p data-testid="perf57-scope">
          {t('perf57.scope')}: {s.scope.roles.join(', ') || '-'} · {t('perf57.regions')}:{' '}
          {s.scope.regions === null ? t('perf57.all_regions') : s.scope.regions.join(', ') || '-'}
        </p>
        <ul aria-label={t('perf57.items')}>
          {s.items.map((x) => (
            <li key={x.item}>
              <button type="button" className="btn" onClick={() => setItem(x.item)} aria-pressed={selectedItem === x.item}>
                {x.item} · {x.module}
              </button>
            </li>
          ))}
        </ul>
      </header>

      <section aria-label={t('perf57.out_of_scope')} data-testid="perf57-out-of-scope">
        <h2>{t('perf57.out_of_scope')}</h2>
        <ul>{s.outOfScope.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>

      <section aria-label={t('perf57.settings')}>
        <h2>{t('perf57.settings')} ({s.settingsKey})</h2>
        <p>{t('perf57.settings_layers')}: {s.settingsScopes.join(' ← ')}</p>
        <pre data-testid="perf57-settings-effective">{JSON.stringify(s.settings, null, 2)}</pre>
        <label>{t('perf57.layer')}
          <select data-testid="perf57-settings-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
            {s.settingsScopes.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label>{t('perf57.scope_id')}
          <input data-testid="perf57-settings-scope-id" value={scopeId} onChange={(e) => setScopeId(e.target.value)} />
        </label>
        <label>{t('perf57.settings_value')}
          <textarea data-testid="perf57-settings-value" rows={6}
            value={settingsText || JSON.stringify(s.settings, null, 2)}
            onChange={(e) => setSettingsText(e.target.value)} />
        </label>
        <label>{t('perf57.reason')}
          <input data-testid="perf57-settings-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="perf57-settings-save" disabled={saveSettings.isPending}
          onClick={() => guard(() => saveSettings.mutate({
            scope, scopeId, value: JSON.parse(settingsText || JSON.stringify(s.settings)) as Record<string, unknown>, reason,
          }))}>
          {t('perf57.save_settings')}
        </button>
        <label>{t('perf57.rollback_version')}
          <input data-testid="perf57-settings-version" inputMode="numeric" value={toVersion} onChange={(e) => setToVersion(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="perf57-settings-rollback" disabled={rollback.isPending}
          onClick={() => rollback.mutate({ scope, scopeId, toVersion: Number(toVersion), reason })}>
          {t('perf57.rollback')}
        </button>
        <a className="btn" href={'/api/v1/pmo/settings/perf57/settings/export'}>{t('perf57.export')}</a>
        {saveSettings.isSuccess ? <p data-testid="perf57-settings-saved">{t('perf57.saved')}</p> : null}
      </section>

      <section aria-label={t('perf57.operation')}>
        <h2>{t('perf57.operation')}</h2>
        <label>{t('perf57.operation')}
          <select data-testid="perf57-op" value={selectedOp?.op ?? ''} onChange={(e) => { setOp(e.target.value); setFields({}); }}>
            {s.operations.map((o) => <option key={o.op} value={o.op}>{o.item} · {o.op}</option>)}
          </select>
        </label>
        {selectedOp?.fields.map((fld) => (
          <label key={fld.name}>{ar ? fld.label_ar : fld.label_en}
            {fld.type === 'select' ? (
              <select data-testid={`perf57-field-${fld.name}`} value={fields[fld.name] ?? fld.options?.[0] ?? ''}
                onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })}>
                {fld.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : fld.type === 'textarea' ? (
              <textarea data-testid={`perf57-field-${fld.name}`} rows={4} value={fields[fld.name] ?? ''}
                onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })} />
            ) : fld.type === 'boolean' ? (
              <input type="checkbox" data-testid={`perf57-field-${fld.name}`} checked={fields[fld.name] === 'true'}
                onChange={(e) => setFields({ ...fields, [fld.name]: String(e.target.checked) })} />
            ) : (
              <input data-testid={`perf57-field-${fld.name}`} inputMode={fld.type === 'number' ? 'decimal' : undefined}
                value={fields[fld.name] ?? ''} onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })} />
            )}
          </label>
        ))}
        <button type="button" className="btn" data-testid="perf57-run" disabled={run.isPending || !selectedOp}
          onClick={() => selectedOp && run.mutate({ op: selectedOp.op, body: Object.fromEntries(
            selectedOp.fields.map((fld) => [fld.name, fld.type === 'number' ? Number(fields[fld.name] ?? 0)
              : fld.type === 'boolean' ? fields[fld.name] === 'true'
              : fields[fld.name] ?? fld.options?.[0] ?? ''])) })}>
          {t('perf57.run')}
        </button>
        {run.isError ? <div role="alert">{run.error.message}</div> : null}
        {run.data ? <pre data-testid="perf57-result">{JSON.stringify(run.data.result, null, 2)}</pre> : null}
      </section>

      <section aria-label={t('perf57.records')}>
        <h2>{t('perf57.records')} · {selectedItem}</h2>
        <label>{t('perf57.new_record_title')}
          <input data-testid="perf57-new-title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="perf57-create-record" disabled={createRecord.isPending || !newTitle.trim()}
          onClick={() => createRecord.mutate({ item: selectedItem, kind: 'manual', title: newTitle, payload: {}, links: [], status: 'open' })}>
          {t('perf57.create_record')}
        </button>
        {records.isPending ? <p>{t('perf57.loading')}</p> : null}
        <ul data-testid="perf57-records">
          {(records.data?.items ?? []).map((r: Perf57Record) => (
            <li key={r.id}>
              <strong>{r.title || r.kind}</strong> · {r.kind} · {r.status} · v{r.version}
              {r.due_at ? <> · {t('perf57.due')}: {r.due_at}</> : null}
              <details><summary>{t('perf57.diff')}</summary><pre>{JSON.stringify(r.payload, null, 2)}</pre></details>
              {TRANSITIONS.map((to) => (
                <button key={to} type="button" className="btn" data-testid={`perf57-transition-${to}`}
                  disabled={transition.isPending}
                  onClick={() => transition.mutate({ id: r.id, to, reason: reason || `transition to ${to}`, patch: {} })}>
                  {to}
                </button>
              ))}
            </li>
          ))}
        </ul>
      </section>
      {error ? <div role="alert">{error}</div> : null}
    </main>
  );
}
