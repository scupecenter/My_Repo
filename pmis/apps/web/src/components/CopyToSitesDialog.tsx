import * as Dialog from '@radix-ui/react-dialog';
import { Copy, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useCopyToSites, useCopyToSitesLimit, type CopyToSitesResult } from '@/api/registers';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { registerErrorMessage } from '@/lib/registerErrors';
import { DUPLICATE_WARNED_FIELDS } from './DuplicateNumberNote';
import { fieldLabel } from './RegisterFields';
import { MultiSiteInput } from './RegisterFieldTypes';
import { useToast } from './Toast';

/** The fields a copy can carry: typed by a person (not read only, not files, not custom). */
export const copyableFields = (def: RegisterDefinition) => def.fields.filter((f) => !f.read_only && f.type !== 'file' && !f.is_custom);

/**
 * m124 "Copy to sites": pick sites (the existing site search), tick the fields, give a reason, and see which sites were copied and which were skipped, with the
 * reason. Each copy is made by the server through the normal create path, so the rights, locks and warnings of every target site apply; nothing here decides them.
 */
export function CopyToSitesDialog({ def, record, open, onClose }: { def: RegisterDefinition; record: RegisterRecord; open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const copy = useCopyToSites(def.register_key);
  const limit = useCopyToSitesLimit();
  const fields = copyableFields(def);
  const skipByDefault = new Set(DUPLICATE_WARNED_FIELDS[def.register_key] ?? []);
  const [sites, setSites] = useState<string[]>([]);
  const [off, setOff] = useState<Set<string>>(() => new Set(skipByDefault));
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<CopyToSitesResult | null>(null);
  const max = limit.data?.max_sites ?? 25;
  const over = sites.length > max;
  const changed = off.size !== skipByDefault.size || [...off].some((c) => !skipByDefault.has(c));
  const toggle = (code: string) => setOff((o) => { const n = new Set(o); if (n.has(code)) n.delete(code); else n.add(code); return n; });
  const send = () => copy.mutate(
    { id: record.id, body: { site_ids: sites, reason: reason.trim(), ...(changed ? { fields: fields.filter((f) => !off.has(f.code)).map((f) => f.code) } : {}) } },
    { onSuccess: (r) => { setResult(r); toast(t('copySites.done', { copied: r.copied, skipped: r.skipped })); }, onError: (e) => toast(registerErrorMessage(t, e), 'err') },
  );
  const why = (code?: string) => (code ? t(`copySites.reason.${code}`, { defaultValue: code }) : '');
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="copy-sites-dialog" className="card fixed inset-x-0 top-[8%] z-[70] mx-auto max-h-[84vh] w-[min(560px,94vw)] space-y-3 overflow-y-auto p-5">
          <div className="flex items-start justify-between gap-2">
            <Dialog.Title className="font-bold">{t('copySites.title', { code: record.site_code ?? '' })}</Dialog.Title>
            <Dialog.Close asChild><button className="btn px-2" aria-label={t('common.close')} data-testid="copy-sites-close"><X size={16} /></button></Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-mute">{t('copySites.hint')}</Dialog.Description>
          {!result ? (
            <>
              <div>
                <label htmlFor="copy-sites-input" className="text-sm font-semibold">{t('copySites.sites')}</label>
                <MultiSiteInput id="copy-sites-input" value={sites} onChange={setSites} />
                <p className={`text-xs ${over ? 'text-lateInk' : 'text-mute'}`} data-testid="copy-sites-count">{t('copySites.count', { n: sites.length, max })}</p>
              </div>
              <fieldset className="space-y-1">
                <legend className="text-sm font-semibold">{t('copySites.fields')}</legend>
                <p className="text-xs text-mute">{t('copySites.fields_hint')}</p>
                <div className="grid max-h-48 gap-1 overflow-y-auto sm:grid-cols-2">
                  {fields.map((f) => (
                    <label key={f.code} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" data-testid={`copy-sites-field-${f.code}`} checked={!off.has(f.code)} onChange={() => toggle(f.code)} />
                      <span>{fieldLabel(f, i18n.language)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <label htmlFor="copy-sites-reason" className="text-sm font-semibold">{t('copySites.reason_label')}</label>
                <textarea id="copy-sites-reason" data-testid="copy-sites-reason" className="input" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
                <button type="button" className="btn btn-primary" data-testid="copy-sites-submit" disabled={copy.isPending || !sites.length || over || reason.trim().length < 3} onClick={send}><Copy size={16} />{t('copySites.submit', { n: sites.length })}</button>
              </div>
            </>
          ) : (
            <div className="space-y-2" data-testid="copy-sites-result">
              <p className="text-sm font-semibold" data-testid="copy-sites-summary">{t('copySites.done', { copied: result.copied, skipped: result.skipped })}</p>
              <ul className="space-y-1 text-sm">
                {result.items.map((i) => (
                  <li key={i.site_id} data-testid={`copy-sites-item-${i.site_code ?? i.site_id}`} className="flex flex-wrap items-center gap-2">
                    <b className="mono">{i.site_code ?? i.site_id}</b>
                    {i.status === 'copied' && i.record_id
                      ? <Link className="link" to={`/registers/${def.register_key}/records/${encodeURIComponent(i.record_id)}`} onClick={onClose}>{t('copySites.copied')}</Link>
                      : <span className="text-lateInk">{t('copySites.skipped')}: {why(i.reason)}</span>}
                    {i.warnings && i.warnings.length > 0 && <span className="chip bg-waitBg text-waitInk">{t('copySites.warning')}</span>}
                  </li>
                ))}
              </ul>
              <div className="flex justify-end"><button type="button" className="btn btn-primary" onClick={onClose}>{t('common.close')}</button></div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
