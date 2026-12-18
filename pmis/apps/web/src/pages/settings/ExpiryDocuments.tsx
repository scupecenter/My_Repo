import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ExpiryDocumentsInput, useExpiryDocuments, useSetExpiryDocuments } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings, Alerts, Document expiry (migration 1590, contract 0.15.1590, ENG-1): the in-app notice before the expiry date of approved documents whose type tracks expiry
 * (the RF licence document included). Off by default. Lead days, the repeat of the "expired" notice, and the document types to cover (none chosen = every type that tracks
 * expiry). System Admin edits; saving needs a reason and step-up. Contractor team safety certificates and company documents already have their own alert (Settings, Contractors).
 */
export function ExpiryDocuments() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useExpiryDocuments(), set = useSetExpiryDocuments();
  const [draft, setDraft] = useState<(ExpiryDocumentsInput & { leadText: string }) | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="expiry-documents-loading" />;
  const cur = q.data;
  const base = { enabled: cur.enabled, lead_days: cur.lead_days, repeat_days: cur.repeat_days, types: cur.types, recipients: cur.recipients ?? 'matrix', leadText: cur.lead_days.join(', ') };
  const d = draft ?? base;
  const patch = (p: Partial<typeof base>) => setDraft({ ...d, ...p });
  const lead = d.leadText.split(/[\s,;]+/).filter(Boolean).map(Number);
  const body: ExpiryDocumentsInput = { enabled: d.enabled, lead_days: lead, repeat_days: d.repeat_days, types: d.types, recipients: d.recipients };
  const dirty = draft !== null && JSON.stringify(body) !== JSON.stringify({ enabled: cur.enabled, lead_days: cur.lead_days, repeat_days: cur.repeat_days, types: cur.types, recipients: cur.recipients ?? 'matrix' });
  const errs = fieldErrors(set.error);
  const off = !cur.can_edit;
  return (
    <section className="card space-y-3 p-4" data-testid="page-expiry-documents">
      <UnsavedGuard scope="settings" dirty={dirty && lead.every((n) => Number.isFinite(n))} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, reason, ...body }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <h2 className="font-bold">{t('expiryDocs.title')}</h2>
      <p className="text-sm text-mute">{t('expiryDocs.note')}</p>
      <p className="mono text-xs text-mute" data-testid="expiry-documents-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="expiry-documents-enabled" disabled={off} checked={d.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />{t('expiryDocs.enabled')}</label>
      <label className="block text-sm">{t('expiryDocs.lead')}
        <input className="input ms-2 w-48" dir="ltr" data-testid="expiry-documents-lead" disabled={off} value={d.leadText} onChange={(e) => patch({ leadText: e.target.value })} placeholder="30, 14, 7" />
      </label>
      <label className="block text-sm">{t('expiryDocs.repeat')}
        <input className="input ms-2 w-24" type="number" min={0} max={90} dir="ltr" data-testid="expiry-documents-repeat" disabled={off} value={d.repeat_days} onChange={(e) => patch({ repeat_days: Number(e.target.value) })} />
      </label>
      <p className="text-xs text-mute">{t('expiryDocs.repeat_note')}</p>
      <label className="block text-sm">{t('expiryDocs.recipients')}
        <select className="input ms-2" data-testid="expiry-documents-recipients" disabled={off} value={d.recipients} onChange={(e) => patch({ recipients: e.target.value as 'matrix' | 'responsible' | 'both' })}>
          <option value="matrix">{t('expiryDocs.rec_matrix')}</option>
          <option value="responsible">{t('expiryDocs.rec_responsible')}</option>
          <option value="both">{t('expiryDocs.rec_both')}</option>
        </select>
      </label>
      <p className="text-xs text-mute">{t('expiryDocs.recipients_note')}</p>
      <p className="text-sm">{t('expiryDocs.types')}</p>
      <ul className="grid gap-1" data-testid="expiry-documents-types">
        {cur.type_catalogue.length === 0 && <li className="text-sm text-mute">{t('expiryDocs.no_types')}</li>}
        {cur.type_catalogue.map((c) => (
          <li key={c.code}>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={`expiry-documents-type-${c.code}`} disabled={off} checked={d.types.includes(c.code)}
              onChange={(e) => patch({ types: e.target.checked ? [...d.types, c.code] : d.types.filter((x) => x !== c.code) })} />
              <span className="mono text-xs" dir="ltr">{c.code}</span> {c.name_en}</label>
          </li>
        ))}
      </ul>
      {Object.keys(errs).map((p) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {errs[p]}</p>)}
      {cur.can_edit && <button className="btn btn-accent" data-testid="expiry-documents-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="expiry-documents-dialog" title={t('expiryDocs.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, ...body }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('expiryDocs.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
