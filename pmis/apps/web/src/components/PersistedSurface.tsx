import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { PersistedSurfaceClient, PersistedSurfaceRecord, PersistedSurfaceData } from '@/api/persistedSurface';
import { Select } from '@/components/ui/Select';

const TRANSITIONS = ['pending', 'awaiting-approval', 'approved', 'rejected', 'done', 'closed', 'stopped'];

/**
 * One persisted-surface component (jscpd wave 2): stored hierarchical
 * settings editor (global/tenant/project/role/user with preview, save,
 * rollback, export), scoped records with approval transitions, typed
 * operation forms (no JSON textarea), server-derived scope/grants, and
 * the out-of-scope declaration at the point of use. Each surface keeps
 * only its test-id/translation prefix and its settings-export path.
 */
export function PersistedSurface({ client, title, placeHref, placeLabel, prefix, exportHref }: {
  client: PersistedSurfaceClient; title: string; placeHref?: string; placeLabel?: string;
  prefix: string; exportHref: (group: string) => string;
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

  if (surface.isPending) return <div data-testid={`${prefix}-loading`}>{t(`${prefix}.loading`)}</div>;
  if (surface.isError) return <div data-testid={`${prefix}-error`} role="alert">{surface.error.message}</div>;
  const s: PersistedSurfaceData = surface.data;
  const selectedItem = item || s.items[0]?.item || '';
  const selectedOp = s.operations.find((o) => o.op === op) ?? s.operations[0];

  const guard = (fn: () => void) => { setError(''); try { fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };

  return (
    <main data-testid={`${prefix}-${s.group}-page`} className="space-y-6 p-4">
      <header>
        <h1>{title}</h1>
        {placeHref ? <p><Link className="underline" to={placeHref}>{placeLabel ?? placeHref}</Link></p> : null}
        <p data-testid={`${prefix}-scope`}>
          {t(`${prefix}.scope`)}: {s.scope.roles.join(', ') || '-'} · {t(`${prefix}.regions`)}:{' '}
          {s.scope.regions === null ? t(`${prefix}.all_regions`) : s.scope.regions.join(', ') || '-'}
        </p>
        <ul aria-label={t(`${prefix}.items`)}>
          {s.items.map((x) => (
            <li key={x.item}>
              <button type="button" className="btn" onClick={() => setItem(x.item)} aria-pressed={selectedItem === x.item}>
                {x.item} · {x.module}
              </button>
            </li>
          ))}
        </ul>
      </header>

      <section aria-label={t(`${prefix}.out_of_scope`)} data-testid={`${prefix}-out-of-scope`}>
        <h2>{t(`${prefix}.out_of_scope`)}</h2>
        <ul>{s.outOfScope.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>

      <section aria-label={t(`${prefix}.settings`)}>
        <h2>{t(`${prefix}.settings`)} ({s.settingsKey})</h2>
        <p>{t(`${prefix}.settings_layers`)}: {s.settingsScopes.join(' ← ')}</p>
        <pre data-testid={`${prefix}-settings-effective`}>{JSON.stringify(s.settings, null, 2)}</pre>
        <label>{t(`${prefix}.layer`)}
          <Select data-testid={`${prefix}-settings-scope`} value={scope} onChange={(e) => setScope(e.target.value)}>
            {s.settingsScopes.map((x) => <option key={x} value={x}>{x}</option>)}
          </Select>
        </label>
        <label>{t(`${prefix}.scope_id`)}
          <input data-testid={`${prefix}-settings-scope-id`} value={scopeId} onChange={(e) => setScopeId(e.target.value)} />
        </label>
        <label>{t(`${prefix}.settings_value`)}
          <textarea data-testid={`${prefix}-settings-value`} rows={6}
            value={settingsText || JSON.stringify(s.settings, null, 2)}
            onChange={(e) => setSettingsText(e.target.value)} />
        </label>
        <label>{t(`${prefix}.reason`)}
          <input data-testid={`${prefix}-settings-reason`} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid={`${prefix}-settings-save`} disabled={saveSettings.isPending}
          onClick={() => guard(() => saveSettings.mutate({
            scope, scopeId, value: JSON.parse(settingsText || JSON.stringify(s.settings)) as Record<string, unknown>, reason,
          }))}>
          {t(`${prefix}.save_settings`)}
        </button>
        <label>{t(`${prefix}.rollback_version`)}
          <input data-testid={`${prefix}-settings-version`} inputMode="numeric" value={toVersion} onChange={(e) => setToVersion(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid={`${prefix}-settings-rollback`} disabled={rollback.isPending}
          onClick={() => rollback.mutate({ scope, scopeId, toVersion: Number(toVersion), reason })}>
          {t(`${prefix}.rollback`)}
        </button>
        <a className="btn" href={exportHref(s.group)}>{t(`${prefix}.export`)}</a>
        {saveSettings.isSuccess ? <p data-testid={`${prefix}-settings-saved`}>{t(`${prefix}.saved`)}</p> : null}
      </section>

      <section aria-label={t(`${prefix}.operation`)}>
        <h2>{t(`${prefix}.operation`)}</h2>
        <label>{t(`${prefix}.operation`)}
          <Select data-testid={`${prefix}-op`} value={selectedOp?.op ?? ''} onChange={(e) => { setOp(e.target.value); setFields({}); }}>
            {s.operations.map((o) => <option key={o.op} value={o.op}>{o.item} · {o.op}</option>)}
          </Select>
        </label>
        {selectedOp?.fields.map((fld) => (
          <label key={fld.name}>{ar ? fld.label_ar : fld.label_en}
            {fld.type === 'select' ? (
              <Select data-testid={`${prefix}-field-${fld.name}`} value={fields[fld.name] ?? fld.options?.[0] ?? ''}
                onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })}>
                {fld.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </Select>
            ) : fld.type === 'textarea' ? (
              <textarea data-testid={`${prefix}-field-${fld.name}`} rows={4} value={fields[fld.name] ?? ''}
                onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })} />
            ) : fld.type === 'boolean' ? (
              <input type="checkbox" data-testid={`${prefix}-field-${fld.name}`} checked={fields[fld.name] === 'true'}
                onChange={(e) => setFields({ ...fields, [fld.name]: String(e.target.checked) })} />
            ) : (
              <input data-testid={`${prefix}-field-${fld.name}`} inputMode={fld.type === 'number' ? 'decimal' : undefined}
                value={fields[fld.name] ?? ''} onChange={(e) => setFields({ ...fields, [fld.name]: e.target.value })} />
            )}
          </label>
        ))}
        <button type="button" className="btn" data-testid={`${prefix}-run`} disabled={run.isPending || !selectedOp}
          onClick={() => selectedOp && run.mutate({ op: selectedOp.op, body: Object.fromEntries(
            selectedOp.fields.map((fld) => [fld.name, fld.type === 'number' ? Number(fields[fld.name] ?? 0)
              : fld.type === 'boolean' ? fields[fld.name] === 'true'
              : fields[fld.name] ?? fld.options?.[0] ?? ''])) })}>
          {t(`${prefix}.run`)}
        </button>
        {run.isError ? <div role="alert">{run.error.message}</div> : null}
        {run.data ? <pre data-testid={`${prefix}-result`}>{JSON.stringify(run.data.result, null, 2)}</pre> : null}
      </section>

      <section aria-label={t(`${prefix}.records`)}>
        <h2>{t(`${prefix}.records`)} · {selectedItem}</h2>
        <label>{t(`${prefix}.new_record_title`)}
          <input data-testid={`${prefix}-new-title`} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
        </label>
        <button type="button" className="btn" data-testid={`${prefix}-create-record`} disabled={createRecord.isPending || !newTitle.trim()}
          onClick={() => createRecord.mutate({ item: selectedItem, kind: 'manual', title: newTitle, payload: {}, links: [], status: 'open' })}>
          {t(`${prefix}.create_record`)}
        </button>
        {records.isPending ? <p>{t(`${prefix}.loading`)}</p> : null}
        <ul data-testid={`${prefix}-records`}>
          {(records.data?.items ?? []).map((r: PersistedSurfaceRecord) => (
            <li key={r.id}>
              <strong>{r.title || r.kind}</strong> · {r.kind} · {r.status} · v{r.version}
              {r.due_at ? <> · {t(`${prefix}.due`)}: {r.due_at}</> : null}
              <details><summary>{t(`${prefix}.diff`)}</summary><pre>{JSON.stringify(r.payload, null, 2)}</pre></details>
              {TRANSITIONS.map((to) => (
                <button key={to} type="button" className="btn" data-testid={`${prefix}-transition-${to}`}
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
