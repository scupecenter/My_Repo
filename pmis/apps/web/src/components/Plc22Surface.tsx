import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { Plc22Client, Plc22Field, Plc22Op, Plc22Record, Plc22SurfaceData } from '@/api/plc22';

const TRANSITIONS = ['pending', 'awaiting-approval', 'approved', 'rejected', 'done', 'closed', 'stopped'];

/**
 * Real PLC creation22 surface (PLC-041..PLC-062) in its place: stored hierarchical settings editor
 * (global/tenant/project/role/user with preview, save, rollback, export),
 * scoped records with approval transitions, typed operation forms (no JSON
 * textarea), server-derived scope/grants, and the out-of-scope declaration
 * at the point of use.
 */
export function Plc22Surface({ client, title, placeHref, placeLabel }: {
  client: Plc22Client; title: string; placeHref?: string; placeLabel?: string;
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

  if (surface.isPending) return <div data-testid="plc22-loading">{t('plc22.loading')}</div>;
  if (surface.isError) return <div data-testid="plc22-error" role="alert">{surface.error.message}</div>;
  const s: Plc22SurfaceData = surface.data;
  const selectedItem = item || s.items[0]?.item || '';
  const selectedOp: Plc22Op | undefined = s.operations.find((o) => o.op === op) ?? s.operations[0];

  const guard = (fn: () => void) => { setError(''); try { fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };

  return (
    <main data-testid={`plc22-${s.group}-page`} className="space-y-6 p-4">
      <header>
        <h1>{title}</h1>
        {placeHref ? <p><Link className="underline" to={placeHref}>{placeLabel ?? placeHref}</Link></p> : null}
        <p data-testid="plc22-scope">
          {t('plc22.scope')}: {s.scope.roles.join(', ') || '-'} · {t('plc22.regions')}:{' '}
          {s.scope.regions === null ? t('plc22.all_regions') : s.scope.regions.join(', ') || '-'}
        </p>
        <ul aria-label={t('plc22.items')}>
          {s.items.map((x) => (
            <li key={x.item}>
              <button type="button" className="btn" onClick={() => setItem(x.item)} aria-pressed={selectedItem === x.item}>
                {x.item} · {x.module}
              </button>
            </li>
          ))}
        </ul>
      </header>

      <section aria-label={t('plc22.out_of_scope')} data-testid="plc22-out-of-scope">
        <h2>{t('plc22.out_of_scope')}</h2>
        <ul>{s.outOfScope.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>

      <section aria-label={t('plc22.settings')}>
        <h2>{t('plc22.settings')} ({s.settingsKey})</h2>
        <p>{t('plc22.settings_layers')}: {s.settingsScopes.join(' ← ')}</p>
        <pre data-testid="plc22-settings-effective">{JSON.stringify(s.settings, null, 2)}</pre>
        <label>{t('plc22.layer')}
          <select data-testid="plc22-settings-scope" value={scope} onChange={(e) => setScope(e.target.value)}>
            {s.settingsScopes.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label>{t('plc22.scope_id')}
          <input data-testid="plc22-settings-scope-id" value={scopeId} onChange={(e) => setScopeId(e.target.value)} />
        </label>
        <label>{t('plc22.settings_value')}
          <textarea data-testid="plc22-settings-value" rows={6}
            value={settingsText || JSON.stringify(s.settings, null, 2)}
            onChange={(e) => setSettingsText(e.target.value)} />
        </label>
        <label>{t('plc22.reason')}
          <input data-testid="plc22-settings-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="plc22-settings-save" disabled={saveSettings.isPending}
          onClick={() => guard(() => saveSettings.mutate({
            scope, scopeId, value: JSON.parse(settingsText || JSON.stringify(s.settings)) as Record<string, unknown>, reason,
          }))}>
          {t('plc22.save_settings')}
        </button>
        <label>{t('plc22.rollback_version')}
          <input data-testid="plc22-settings-version" inputMode="numeric" value={toVersion} onChange={(e) => setToVersion(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="plc22-settings-rollback" disabled={rollback.isPending}
          onClick={() => rollback.mutate({ scope, scopeId, toVersion: Number(toVersion), reason })}>
          {t('plc22.rollback')}
        </button>
        <a className="btn" href={'/api/v1/pmo/plc-creation/settings/export'}>{t('plc22.export')}</a>
        {saveSettings.isSuccess ? <p data-testid="plc22-settings-saved">{t('plc22.saved')}</p> : null}
      </section>

      <section aria-label={t('plc22.operation')}>
        <h2>{t('plc22.operation')}</h2>
        <label>{t('plc22.operation')}
          <select data-testid="plc22-op" value={selectedOp?.op ?? ''} onChange={(e) => { setOp(e.target.value); setFields({}); }}>
            {s.operations.map((o) => <option key={o.op} value={o.op}>{o.item} · {o.op}</option>)}
          </select>
        </label>
        {selectedOp?.fields.map((fld: Plc22Field) => (
          <label key={fld.name}>{ar ? fld.label_ar : fld.label_en}
            {fld.type === 'select' ? (
              <select data-testid={`plc22-field-${fld.name}`} value={fields[fld.name] ?? fld.options?.[0] ?? ''}
                onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })}>
                {fld.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : fld.type === 'textarea' ? (
              <textarea data-testid={`plc22-field-${fld.name}`} rows={4} value={fields[fld.name] ?? ''}
                onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })} />
            ) : fld.type === 'boolean' ? (
              <input type="checkbox" data-testid={`plc22-field-${fld.name}`} checked={fields[fld.name] === 'true'}
                onChange={(e) => setFields({ ...fields, [fld.name]: String(e.target.checked) })} />
            ) : (
              <input data-testid={`plc22-field-${fld.name}`} inputMode={fld.type === 'number' ? 'decimal' : undefined}
                value={fields[fld.name] ?? ''} onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })} />
            )}
          </label>
        ))}
        <button type="button" className="btn" data-testid="plc22-run" disabled={run.isPending || !selectedOp}
          onClick={() => selectedOp && run.mutate({ op: selectedOp.op, body: Object.fromEntries(
            selectedOp.fields.map((fld) => [fld.name, fld.type === 'number' ? Number(fields[fld.name] ?? 0)
              : fld.type === 'boolean' ? fields[fld.name] === 'true'
              : fields[fld.name] ?? fld.options?.[0] ?? ''])) })}>
          {t('plc22.run')}
        </button>
        {run.isError ? <div role="alert">{run.error.message}</div> : null}
        {run.data ? <pre data-testid="plc22-result">{JSON.stringify(run.data.result, null, 2)}</pre> : null}
      </section>

      <section aria-label={t('plc22.records')}>
        <h2>{t('plc22.records')} · {selectedItem}</h2>
        <label>{t('plc22.new_record_title')}
          <input data-testid="plc22-new-title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid="plc22-create-record" disabled={createRecord.isPending || !newTitle.trim()}
          onClick={() => createRecord.mutate({ item: selectedItem, kind: 'manual', title: newTitle, payload: {}, links: [], status: 'open' })}>
          {t('plc22.create_record')}
        </button>
        {records.isPending ? <p>{t('plc22.loading')}</p> : null}
        <ul data-testid="plc22-records">
          {(records.data?.items ?? []).map((r: Plc22Record) => (
            <li key={r.id}>
              <strong>{r.title || r.kind}</strong> · {r.kind} · {r.status} · v{r.version}
              {r.due_at ? <> · {t('plc22.due')}: {r.due_at}</> : null}
              <details><summary>{t('plc22.diff')}</summary><pre>{JSON.stringify(r.payload, null, 2)}</pre></details>
              {TRANSITIONS.map((to) => (
                <button key={to} type="button" className="btn" data-testid={`plc22-transition-${to}`}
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
