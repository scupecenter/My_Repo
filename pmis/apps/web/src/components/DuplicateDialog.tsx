import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDuplicateRecord } from '@/api/registers';
import { useRecordDuplicateSettings } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { SitePicker } from './RegisterFields';

/**
 * R3-9: "Duplicate" with options, for every register (migration 0972). Copies (1 up to the Settings limit), copy the files, copy the links, make the copies on another site. The server makes
 * each copy through the normal create path, so rights, locks and the audit apply. "Edit first" keeps the older flow: the new-record form opens filled from the record and nothing is saved yet.
 */
export function DuplicateDialog({ registerKey, recordId, siteScoped, onClose, onEditFirst }: { registerKey: string; recordId: string; siteScoped: boolean; onClose: () => void; onEditFirst: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const lim = useRecordDuplicateSettings();
  const dup = useDuplicateRecord(registerKey);
  const max = lim.data?.max_copies ?? 10;
  const [copies, setCopies] = useState(1);
  const [files, setFiles] = useState(false);
  const [links, setLinks] = useState(true);
  const [site, setSite] = useState<{ id: string; code: string } | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const bad = !Number.isInteger(copies) || copies < 1 || copies > max;
  const plain = copies === 1 && !files && links && !site;
  const run = () => dup.mutate({ id: recordId, copies, copy_files: files, copy_links: links, target_site_id: site?.id ?? null }, {
    onSuccess: (r) => {
      toast(t('dupRecord.done', { count: r.items.length }));
      if (r.skipped_files.length) { setSkipped(r.skipped_files.map((x) => x.name)); toast(t('dupRecord.skipped', { count: r.skipped_files.length }), 'err'); } else onClose();
    },
  });
  return (
    <FormDialog open onClose={onClose} testid="dup-record-dialog" title={t('dupRecord.title')} withReason={false} busy={dup.isPending} disabled={bad} submitLabel={t('dupRecord.make')} error={dup.isError ? errText(dup.error, t) : null} onSubmit={run}>
      <div className="space-y-3 text-sm">
        <label className="flex items-center justify-between gap-2" htmlFor="dup-copies">
          <span className="font-semibold">{t('dupRecord.copies', { max })}</span>
          <input id="dup-copies" data-testid="dup-copies" type="number" min={1} max={max} className="input w-24" value={copies} onChange={(e) => setCopies(Number(e.target.value))} />
        </label>
        {bad && <p role="alert" className="text-lateInk" data-testid="dup-copies-error">{t('dupRecord.copies_range', { max })}</p>}
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="dup-files" checked={files} onChange={(e) => setFiles(e.target.checked)} />{t('dupRecord.files')}</label>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="dup-links" checked={links} onChange={(e) => setLinks(e.target.checked)} />{t('dupRecord.links')}</label>
        {siteScoped && (
          <div>
            <p className="font-semibold">{t('dupRecord.site')}</p>
            <SitePicker value={site} onChange={(s) => setSite(s ? { id: s.id, code: s.code } : null)} />
            <p className="text-xs text-mute">{t('dupRecord.site_hint')}</p>
          </div>
        )}
        {skipped.length > 0 && <p role="status" className="text-lateInk" data-testid="dup-skipped">{t('dupRecord.skipped_list', { list: skipped.join(', ') })}</p>}
        {plain && <button type="button" className="btn" data-testid="dup-edit-first" onClick={onEditFirst}>{t('dupRecord.edit_first')}</button>}
      </div>
    </FormDialog>
  );
}
