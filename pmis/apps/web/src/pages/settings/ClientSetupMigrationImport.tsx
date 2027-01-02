import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  downloadClientImportReport, useApplyClientImport, useClientImportEntities, useClientImportRun, useClientImportRuns,
  useMigrationImportSettings, usePreviewClientImport, useSetMigrationImportSettings, useUndoClientImport,
  type ClientImportEntity, type ClientImportFormat, type ClientImportRun, type DuplicatePolicy, type MigrationImportSettings,
} from '@/api/clientSetupOnboarding';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

const ENTITIES: ClientImportEntity[] = ['sites', 'users', 'companies', 'document_types'];
const P = 'client-setup-import';

/** A label for a server value (run status, row action/status); unknown values are shown as they came. */
function useLabel() {
  const { t } = useTranslation();
  return (kind: string, value: string) => {
    const k = `clientSetup.${kind}_${value}`;
    const s = t(k);
    return s === k ? value : s;
  };
}
const errList = (errors: unknown): string => {
  if (!errors) return '';
  if (Array.isArray(errors)) return errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('; ');
  return typeof errors === 'string' ? errors : JSON.stringify(errors);
};

/** The settings card: the switch and every option of the migration / import feature, saved with a reason. */
function SettingsCard({ cur }: { cur: MigrationImportSettings }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetMigrationImportSettings();
  const [draft, setDraft] = useState(cur);
  const [open, setOpen] = useState(false);
  const dirty = JSON.stringify({ ...draft, version: 0, can_edit: true, updated_at: null, updated_by: null })
    !== JSON.stringify({ ...cur, version: 0, can_edit: true, updated_at: null, updated_by: null });
  useUnsavedGuard({ scope: 'settings', dirty, label: t('clientSetup.import_title') });
  const bool = (key: 'enabled' | 'allow_update_existing' | 'require_reason' | 'allow_undo' | 'notify_on_complete', label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={`${P}-${key}`} checked={draft[key]} disabled={!cur.can_edit}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
      {label}
    </label>
  );
  const num = (key: 'max_rows' | 'max_file_mb', label: string, min: number, max: number) => (
    <label className="text-sm">
      <span className="font-semibold">{label}</span>
      <input type="number" className="input ms-2 w-28" data-testid={`${P}-${key}`} min={min} max={max} value={draft[key]} disabled={!cur.can_edit}
        onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid={`${P}-settings`}>
      <h3 className="font-bold">{t('clientSetup.settings')}</h3>
      {bool('enabled', t('clientSetup.enabled'))}
      <fieldset className="space-y-1" disabled={!cur.can_edit}>
        <legend className="text-sm font-semibold">{t('clientSetup.allowed_entities')}</legend>
        <div className="flex flex-wrap gap-3">
          {ENTITIES.map((entity) => (
            <label key={entity} className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid={`${P}-entity-${entity}`} checked={draft.allowed_entities.includes(entity)}
                onChange={(e) => setDraft({ ...draft, allowed_entities: e.target.checked ? [...draft.allowed_entities, entity] : draft.allowed_entities.filter((x) => x !== entity) })} />
              {t(`clientSetup.entity_${entity}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-4">
        {num('max_rows', t('clientSetup.max_rows'), 1, 50000)}
        {num('max_file_mb', t('clientSetup.max_file_mb'), 1, 50)}
        <label className="text-sm">
          <span className="font-semibold">{t('clientSetup.duplicate_policy')}</span>
          <Select className="input ms-2 w-auto" data-testid={`${P}-duplicate_policy`} value={draft.duplicate_policy} disabled={!cur.can_edit}
            onChange={(e) => setDraft({ ...draft, duplicate_policy: e.target.value as DuplicatePolicy })}>
            {(['skip', 'update', 'fail'] as DuplicatePolicy[]).map((p) => <option key={p} value={p}>{t(`clientSetup.policy_${p}`)}</option>)}
          </Select>
        </label>
        <label className="text-sm">
          <span className="font-semibold">{t('clientSetup.default_region_code')}</span>
          <input className="input ms-2 w-32" data-testid={`${P}-default_region_code`} value={draft.default_region_code ?? ''} disabled={!cur.can_edit}
            onChange={(e) => setDraft({ ...draft, default_region_code: e.target.value.trim() || null })} />
        </label>
      </div>
      <div className="flex flex-wrap gap-4">
        {bool('allow_update_existing', t('clientSetup.allow_update_existing'))}
        {bool('require_reason', t('clientSetup.require_reason'))}
        {bool('allow_undo', t('clientSetup.allow_undo'))}
        {bool('notify_on_complete', t('clientSetup.notify_on_complete'))}
      </div>
      {cur.can_edit
        ? <button type="button" className="btn btn-accent" data-testid={`${P}-settings-save`} disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid={`${P}-readonly`}>{t('clientSetup.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${P}-settings-dialog`} title={t('clientSetup.import_title')}
          busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate(
            { version: cur.version, reason, enabled: draft.enabled, allowed_entities: draft.allowed_entities, max_rows: draft.max_rows, max_file_mb: draft.max_file_mb, duplicate_policy: draft.duplicate_policy, allow_update_existing: draft.allow_update_existing, require_reason: draft.require_reason, allow_undo: draft.allow_undo, default_region_code: draft.default_region_code, notify_on_complete: draft.notify_on_complete },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } },
          )} />
      )}
    </section>
  );
}

/** The counts and rows of one run, with Apply, Undo and the report download. */
function RunView({ run }: { run: ClientImportRun }) {
  const { t } = useTranslation();
  const toast = useToast();
  const label = useLabel();
  const apply = useApplyClientImport();
  const undo = useUndoClientImport();
  const [dialog, setDialog] = useState<'apply' | 'undo' | null>(null);
  const rows = run.rows ?? [];
  return (
    <section className="card space-y-3 p-4" data-testid={`${P}-run`}>
      <p className="text-sm font-semibold" data-testid={`${P}-counts`}>
        {t('clientSetup.counts', { ...run.counts })}
        {' · '}<span className="chip" data-testid={`${P}-run-status`}>{label('run_status', run.status)}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {run.status === 'previewed' && <button type="button" className="btn btn-accent" data-testid={`${P}-apply`} onClick={() => setDialog('apply')}>{t('clientSetup.apply')}</button>}
        {run.status === 'applied' && <button type="button" className="btn" data-testid={`${P}-undo`} onClick={() => setDialog('undo')}>{t('clientSetup.undo')}</button>}
        <button type="button" className="btn" data-testid={`${P}-report`} onClick={() => { void downloadClientImportReport(run.id).catch((e: unknown) => toast(errText(e, t))); }}>{t('clientSetup.report')}</button>
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <Table className="w-full text-sm" caption={t('clientSetup.import_title')} data-testid={`${P}-rows`}>
            <THead><Tr className="text-start text-mute">
              <Th className="p-1 text-start">{t('clientSetup.row_no')}</Th><Th className="p-1 text-start">{t('clientSetup.source_key')}</Th>
              <Th className="p-1 text-start">{t('clientSetup.action')}</Th><Th className="p-1 text-start">{t('clientSetup.status')}</Th>
              <Th className="p-1 text-start">{t('clientSetup.errors')}</Th><Th className="p-1 text-start">{t('clientSetup.target_id')}</Th>
            </Tr></THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.row_no} data-testid={`${P}-row-${r.row_no}`} className="border-t border-line">
                  <Td className="p-1">{r.row_no}</Td><Td className="p-1">{r.source_key ?? ''}</Td>
                  <Td className="p-1">{label('action', r.action)}</Td><Td className="p-1">{label('row_status', r.status)}</Td>
                  <Td className="p-1 text-lateInk">{errList(r.errors)}</Td><Td className="p-1">{r.target_id ?? ''}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      {dialog && (
        <FormDialog open onClose={() => setDialog(null)} testid={`${P}-${dialog}-dialog`}
          title={t(dialog === 'apply' ? 'clientSetup.apply' : 'clientSetup.undo')}
          busy={apply.isPending || undo.isPending}
          error={apply.isError ? errText(apply.error, t) : undo.isError ? errText(undo.error, t) : null}
          onSubmit={(reason) => {
            const done = { onSuccess: () => { toast(t('settings.audited')); setDialog(null); } };
            if (dialog === 'apply') apply.mutate({ id: run.id, version: run.version, reason }, done);
            else undo.mutate({ id: run.id, reason }, done);
          }}>
          <p className="text-sm text-mute">{t(dialog === 'apply' ? 'clientSetup.apply_note' : 'clientSetup.undo_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** Columns of a text file: the first line of CSV/TSV, or the keys of the first JSON object. */
function detectColumns(format: ClientImportFormat, text: string): string[] {
  try {
    if (format === 'json') {
      const parsed: unknown = JSON.parse(text);
      const first = Array.isArray(parsed) ? parsed[0] : (parsed as { rows?: unknown[] })?.rows?.[0];
      return first && typeof first === 'object' ? Object.keys(first as Record<string, unknown>) : [];
    }
    if (format === 'csv' || format === 'tsv') {
      const line = text.split(/\r?\n/).find((l) => l.trim()) ?? '';
      return line.split(format === 'tsv' ? '\t' : ',').map((c) => c.trim().replace(/^"|"$/g, '')).filter(Boolean);
    }
  } catch { return []; }
  return [];
}
const formatOf = (name: string): ClientImportFormat | null => {
  const ext = name.split('.').pop()?.toLowerCase();
  return ext === 'csv' || ext === 'tsv' || ext === 'json' || ext === 'xlsx' ? ext : null;
};
const toBase64 = async (file: File): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

/**
 * Settings, Client Setup > Migration / import (contract 0.15.10870, migration 10870): bring a client's existing
 * sites, users, companies or document types in from a CSV, TSV, JSON or XLSX file. Preview first (nothing is
 * written), then apply row by row, with a report and an undo. Off by default; System Admin only.
 */
export function ClientSetupMigrationImport() {
  const { t } = useTranslation();
  const toast = useToast();
  const label = useLabel();
  const settings = useMigrationImportSettings();
  const entities = useClientImportEntities();
  const runs = useClientImportRuns();
  const preview = usePreviewClientImport();
  const [entity, setEntity] = useState<ClientImportEntity>('sites');
  const [sourceName, setSourceName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [content, setContent] = useState<{ text?: string; base64?: string; columns: string[] }>({ columns: [] });
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = useClientImportRun(selectedId);
  const def = useMemo(() => entities.data?.items.find((x) => x.entity === entity), [entities.data, entity]);
  if (!settings.data) return <section className="card p-4" data-testid={`${P}-page`}><QueryFallback queries={[settings]} testid={`${P}-loading`} /></section>;
  const cur = settings.data;
  const format = file ? formatOf(file.name) : null;
  const run = selected.data ?? preview.data; // the read run wins, so Apply/Undo show their new status; the preview shows until it loads
  const pickFile = async (f: File | null) => {
    setFile(f); setMapping({});
    if (!f) { setContent({ columns: [] }); return; }
    const fmt = formatOf(f.name);
    if (fmt === 'xlsx') setContent({ base64: await toBase64(f), columns: [] });
    else if (fmt) { const text = await f.text(); setContent({ text, columns: detectColumns(fmt, text) }); }
    else setContent({ columns: [] });
  };
  const autoMap = (columns: string[]) => {
    const next: Record<string, string> = {};
    for (const field of def?.fields ?? []) {
      const hit = columns.find((c) => c.toLowerCase() === field.code.toLowerCase());
      if (hit) next[field.code] = hit;
    }
    return next;
  };
  const mapped = { ...autoMap(content.columns), ...mapping };
  const requiredMissing = (def?.fields ?? []).some((f) => f.required && !mapped[f.code]);
  const canPreview = cur.enabled && !!file && !!format && !!sourceName.trim() && !requiredMissing;
  return (
    <div className="space-y-4" data-testid={`${P}-page`}>
      <section className="card space-y-2 p-4">
        <h2 className="font-bold">{t('clientSetup.import_title')}</h2>
        <p className="text-sm text-mute">{t('clientSetup.import_note')}</p>
        {!cur.enabled && <p className="text-sm font-semibold" data-testid={`${P}-disabled`}>{t('clientSetup.disabled_note')}</p>}
      </section>
      <SettingsCard key={`${cur.version}-${cur.updated_at ?? ''}`} cur={cur} />
      <section className="card space-y-3 p-4" data-testid={`${P}-new`}>
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm">
            <span className="font-semibold">{t('clientSetup.entity')}</span>
            <Select className="input ms-2 w-auto" data-testid={`${P}-entity`} value={entity} onChange={(e) => { setEntity(e.target.value as ClientImportEntity); setMapping({}); }}>
              {ENTITIES.filter((x) => cur.allowed_entities.includes(x)).map((x) => <option key={x} value={x}>{t(`clientSetup.entity_${x}`)}</option>)}
            </Select>
          </label>
          <label className="text-sm">
            <span className="font-semibold">{t('clientSetup.source_name')}</span>
            <input className="input ms-2 w-56" data-testid={`${P}-source-name`} value={sourceName} placeholder={t('clientSetup.source_name_hint')}
              onChange={(e) => setSourceName(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="font-semibold">{t('clientSetup.file')}</span>
            <input type="file" className="ms-2" data-testid={`${P}-file`} accept=".csv,.tsv,.json,.xlsx"
              onChange={(e) => { void pickFile(e.target.files?.[0] ?? null); }} />
          </label>
        </div>
        <p className="text-xs text-mute">{t('clientSetup.file_hint')}</p>
        {def && (
          <fieldset className="space-y-2" data-testid={`${P}-mapping`}>
            <legend className="text-sm font-semibold">{t('clientSetup.mapping')}</legend>
            <p className="text-xs text-mute">{t('clientSetup.mapping_hint')}</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {def.fields.map((field) => (
                <li key={field.code} className="flex items-center justify-between gap-2 text-sm">
                  <label htmlFor={`${P}-map-${field.code}`}>{field.code}{field.required ? ' *' : ''}</label>
                  {content.columns.length > 0 ? (
                    <Select id={`${P}-map-${field.code}`} className="input w-48 py-1" data-testid={`${P}-map-${field.code}`} value={mapped[field.code] ?? ''}
                      onChange={(e) => setMapping({ ...mapping, [field.code]: e.target.value })}>
                      <option value="">{t('clientSetup.not_mapped')}</option>
                      {content.columns.map((c) => <option key={c} value={c}>{c}</option>)}
                    </Select>
                  ) : (
                    <input id={`${P}-map-${field.code}`} className="input w-48 py-1" data-testid={`${P}-map-${field.code}`} value={mapped[field.code] ?? ''}
                      placeholder={t('clientSetup.source_column')} onChange={(e) => setMapping({ ...mapping, [field.code]: e.target.value })} />
                  )}
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <button type="button" className="btn btn-accent" data-testid={`${P}-preview`} disabled={!canPreview} onClick={() => setOpen(true)}>{t('clientSetup.preview')}</button>
        {open && file && format && (
          <FormDialog open onClose={() => setOpen(false)} testid={`${P}-preview-dialog`} title={t('clientSetup.preview')}
            busy={preview.isPending} error={preview.isError ? errText(preview.error, t) : null}
            onSubmit={(reason) => preview.mutate(
              { entity, source_name: sourceName.trim(), file_name: file.name, format, content_text: content.text, content_base64: content.base64, mapping: Object.fromEntries(Object.entries(mapped).filter(([, v]) => v)), reason },
              { onSuccess: (r) => { toast(t('settings.audited')); setSelectedId(r.id); setOpen(false); } },
            )}>
            <p className="text-sm text-mute">{t('clientSetup.preview_note')}</p>
          </FormDialog>
        )}
      </section>
      {run && <RunView key={`${run.id}-${run.version}-${run.status}`} run={run} />}
      <section className="card space-y-2 p-4" data-testid={`${P}-runs`}>
        <h3 className="font-bold">{t('clientSetup.recent_runs')}</h3>
        {(runs.data?.items ?? []).length === 0
          ? <p className="text-sm text-mute">{t('clientSetup.no_runs')}</p>
          : (
            <ul className="space-y-1">
              {runs.data!.items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`${P}-run-item-${r.id}`}>
                  <span className="chip">{label('run_status', r.status)}</span>
                  <span>{t(`clientSetup.entity_${r.entity}`)}</span>
                  <span className="text-mute">{r.source_name} · {r.file_name} · {new Date(r.created_at).toLocaleString()}</span>
                  <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`${P}-open-${r.id}`} onClick={() => setSelectedId(r.id)}>{t('clientSetup.open_run')}</button>
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  );
}
