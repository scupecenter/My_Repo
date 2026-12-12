import { Download, Pencil, Printer } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditGeneratedDoc, useHandoverPackage } from '@/api/handover';
import { downloadGenerated, generatedHtml, printHtml } from '@/api/library';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { SitePicker } from './Forms';

type SiteHit = { id: string; site_code: string; name: string | null };

/** The handover package of a site: its generated documents, with "auto" and "edited" marks, print, download and a manual edit that is kept. */
export function HandoverPackagePanel() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const [site, setSite] = useState<SiteHit | null>(null);
  const [editing, setEditing] = useState<{ id: string; number: string; html: string } | null>(null);
  const pkg = useHandoverPackage(site?.id ?? null);
  const edit = useEditGeneratedDoc();
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="handover-package">
      <h2 className="font-bold">{t('handover.package_title')}</h2>
      <p className="text-sm text-mute">{t('handover.package_note')}</p>
      <SitePicker value={site} onChange={setSite} />
      {site && !pkg.data && <QueryFallback queries={[pkg]} testid="handover-package-loading" />}
      {pkg.data && (pkg.data.items.length === 0
        ? <p className="text-sm text-mute" data-testid="handover-package-empty">{t('handover.package_empty')}</p>
        : <ul className="space-y-2" data-testid="handover-package-list">
            {pkg.data.items.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 rounded border border-line p-2" data-testid={`handover-doc-${d.number}`}>
                <span className="mono font-semibold">{d.number}</span>
                <span>{(ar && d.name_ar) || d.name_en}</span>
                {d.origin === 'auto' && <span className="chip bg-accentSoft text-accentText" data-testid={`handover-auto-${d.number}`}>{t('handover.auto')}</span>}
                {d.edit_count > 0 && <span className="chip bg-card2 text-mute" data-testid={`handover-edited-${d.number}`}>{t('handover.edited', { n: d.edit_count })}</span>}
                {d.status === 'voided' && <span className="chip bg-card2 text-mute">{t('handover.voided')}</span>}
                {d.has_file && d.status === 'generated' && (
                  <span className="ms-auto flex gap-1">
                    <button type="button" className="btn min-h-11 px-2" aria-label={t('handover.print')} data-testid={`handover-print-${d.number}`} onClick={() => void generatedHtml(d.id, 'print').then(printHtml)}><Printer size={14} /></button>
                    <button type="button" className="btn min-h-11 px-2" aria-label={t('handover.download')} data-testid={`handover-download-${d.number}`} onClick={() => void downloadGenerated(d.id)}><Download size={14} /></button>
                    <button type="button" className="btn min-h-11 px-2" aria-label={t('handover.edit')} data-testid={`handover-edit-${d.number}`} onClick={() => void generatedHtml(d.id, 'view').then((h) => setEditing({ id: d.id, number: d.number, html: h }))}><Pencil size={14} /></button>
                  </span>
                )}
              </li>
            ))}
          </ul>)}
      {editing && (
        <FormDialog open onClose={() => setEditing(null)} testid="handover-edit-dialog" title={t('handover.edit_title', { number: editing.number })} busy={edit.isPending} error={edit.isError ? errText(edit.error, t) : null}
          onSubmit={(reason) => edit.mutate({ id: editing.id, html: editing.html, reason }, { onSuccess: () => { toast(t('settings.audited')); setEditing(null); } })}>
          <p className="mb-2 text-xs text-mute">{t('handover.edit_note')}</p>
          <textarea className="input mono min-h-64 w-full text-xs" dir="ltr" data-testid="handover-edit-html" value={editing.html} onChange={(e) => setEditing({ ...editing, html: e.target.value })} />
        </FormDialog>
      )}
    </section>
  );
}
