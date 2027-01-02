import * as Dialog from '@radix-ui/react-dialog';
import { Download, FilePlus2, ListChecks, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type ApiError } from '@/api/client';
import { downloadGeneratedZip, OUTPUT_FORMATS, useFormReadiness, useGenerateBulk, type BulkResult, type LibraryForm, type OutputFormat, type Readiness } from '@/api/library';
import { useDownloadGate } from '@/lib/downloadGate';
import { useToast } from '@/components/Toast';

const errText = (e: ApiError | null | undefined) => (e ? (e.problem?.errors?.map((x) => x.message).join(' ') || e.problem?.detail || e.message) : '');

/**
 * Library > Forms, "Several sites" (documents-grids plan 1e, 2b, 2e): paste Site IDs, see for each whether the form may be generated now and why not,
 * generate the ready ones in one go, and take the copies as one zip in the form you choose. Each copy is generated exactly like a single one.
 */
export function BulkGenerateDialog({ form, onClose }: { form: LibraryForm; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const gate = useDownloadGate();
  const [text, setText] = useState('');
  const [remarks, setRemarks] = useState('');
  const [fmt, setFmt] = useState<OutputFormat>('pdf');
  const [checked, setChecked] = useState<Readiness[] | null>(null);
  const [made, setMade] = useState<BulkResult[] | null>(null);
  const [unknown, setUnknown] = useState<string[]>([]);
  const check = useFormReadiness();
  const gen = useGenerateBulk();

  /** The pasted Site IDs (any separator) resolved to sites by the list search; the ones that match nothing are named. */
  async function resolve(): Promise<string[]> {
    const codes = [...new Set(text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 100);
    const ids: string[] = [];
    const missing: string[] = [];
    for (const c of codes) {
      const r = await api.get<{ items: { id: string; site_code: string }[] }>('/sites', { query: { q: c, limit: 5 } }).then((x) => x.items, () => []);
      const hit = r.find((s) => s.site_code.toLowerCase() === c.toLowerCase());
      if (hit) ids.push(hit.id); else missing.push(c);
    }
    setUnknown(missing);
    return ids;
  }
  const run = async (what: 'check' | 'generate') => {
    const ids = what === 'generate' && checked ? checked.filter((x) => x.ready).map((x) => x.site_id) : await resolve();
    if (!ids.length) { toast(t('lib.bulk_none'), 'err'); return; }
    if (what === 'check') check.mutate({ templateId: form.id, siteIds: ids }, { onSuccess: (r) => { setChecked(r.items); setMade(null); }, onError: (e) => toast(errText(e), 'err') });
    else gen.mutate({ templateId: form.id, siteIds: ids, remarks }, { onSuccess: (r) => { setMade(r.items); toast(t('lib.bulk_done', { count: r.generated_count })); }, onError: (e) => toast(errText(e), 'err') });
  };
  const okIds = (made ?? []).filter((x) => x.ok && x.document).map((x) => (x.document as { id: string }).id);
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/40" />
        <Dialog.Content data-testid="lib-bulk-dialog" className="card fixed inset-x-0 top-[6vh] z-[70] mx-auto max-h-[88vh] w-[min(820px,96vw)] space-y-3 overflow-auto p-4">
          <div className="flex items-center gap-2">
            <Dialog.Title className="text-base font-bold">{t('lib.bulk_title', { name: form.name_en })}</Dialog.Title>
            <Dialog.Close className="btn ms-auto px-2 py-1" aria-label={t('common.close')}><X size={14} /></Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-mute">{t('lib.bulk_sub')}</Dialog.Description>
          <label className="block text-sm font-semibold">{t('lib.bulk_sites')}
            <textarea className="input mt-1 h-24 w-full font-mono" data-testid="lib-bulk-sites" placeholder={t('lib.bulk_sites_ph')} value={text} onChange={(e) => { setText(e.target.value); setChecked(null); setMade(null); }} />
          </label>
          <label className="block text-sm font-semibold">{t('lib.remarks')}
            <input className="input mt-1 w-full" data-testid="lib-bulk-remarks" value={remarks} maxLength={1000} onChange={(e) => setRemarks(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn" data-testid="lib-bulk-check" title={t('lib.bulk_check_hint')} disabled={!text.trim() || check.isPending} onClick={() => void run('check')}><ListChecks size={14} />{t('lib.bulk_check')}</button>
            <button type="button" className="btn btn-primary" data-testid="lib-bulk-generate" title={t('lib.bulk_generate_hint')} disabled={!checked?.some((x) => x.ready) || gen.isPending || !!made} onClick={() => void run('generate')}><FilePlus2 size={14} />{t('lib.bulk_generate')}</button>
            {!!okIds.length && (<>
              <select className="input" data-testid="lib-bulk-format" aria-label={t('lib.format')} title={t('lib.format_hint')} value={fmt} onChange={(e) => setFmt(e.target.value as OutputFormat)}>{OUTPUT_FORMATS.map((f) => <option key={f} value={f}>{t(`lib.fmt_${f}`)}</option>)}</select>
              <button type="button" className="btn" data-testid="lib-bulk-zip" title={gate.note(gate.generatedLocked) || t('lib.bulk_zip_hint')} disabled={gate.generatedLocked}
                onClick={() => void downloadGeneratedZip(okIds, fmt).catch((e) => toast(errText(e as ApiError), 'err'))}><Download size={14} />{t('lib.bulk_zip')}</button>
            </>)}
          </div>
          {!!unknown.length && <p className="text-sm text-lateInk" role="alert" data-testid="lib-bulk-unknown">{t('lib.bulk_unknown', { ids: unknown.join(', ') })}</p>}
          {checked && !made && (
            <table className="w-full text-sm" data-testid="lib-bulk-readiness">
              <thead className="bg-card2 text-mute"><tr><th className="p-2 text-start">{t('lib.bulk_site')}</th><th className="p-2 text-start">{t('lib.bulk_state')}</th></tr></thead>
              <tbody>{checked.map((r) => (
                <tr key={r.site_id} className="border-t border-line" data-testid={`lib-bulk-row-${r.site_code}`} data-ready={r.ready}>
                  <td className="mono p-2">{r.site_code}</td>
                  <td className="p-2">{r.ready ? <span className="chip bg-doneBg text-doneInk">{t('lib.bulk_ready')}</span> : <><span className="chip bg-lateBg text-lateInk">{t('lib.bulk_blocked')}</span> {r.reason}</>}</td>
                </tr>))}</tbody>
            </table>
          )}
          {made && (
            <table className="w-full text-sm" data-testid="lib-bulk-results">
              <thead className="bg-card2 text-mute"><tr><th className="p-2 text-start">{t('lib.bulk_site')}</th><th className="p-2 text-start">{t('lib.number')}</th></tr></thead>
              <tbody>{made.map((r) => (
                <tr key={r.site_id} className="border-t border-line" data-testid={`lib-bulk-result-${r.site_code}`} data-ok={r.ok}>
                  <td className="mono p-2">{r.site_code}</td>
                  <td className="p-2">{r.ok ? <b className="mono">{r.document?.number}</b> : <span className="text-lateInk">{r.error?.detail}</span>}</td>
                </tr>))}</tbody>
            </table>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
