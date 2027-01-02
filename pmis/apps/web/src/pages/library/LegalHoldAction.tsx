import { Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLegalHoldOps, useLegalHolds } from '@/api/legalHolds';
import type { LibraryArchiveRow } from '@/api/library';
import { FormDialog, errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { Tip } from '@/components/Tip';
import { Select } from '@/components/ui/Select';

/**
 * Item 19 (contract 0.15.1370): the legal hold action of an Archive row, for the System Admin only (the server asks the same of a delegate and a fresh
 * step-up). The lock shows when the file or its site is held. The dialog places a hold on the file (all its versions) or on the site, or releases the
 * one that exists for the chosen scope, always with a reason.
 */
export function LegalHoldAction({ r }: { r: LibraryArchiveRow }) {
  const { t } = useTranslation();
  const toast = useToast();
  const holds = useLegalHolds('active');
  const { place, release } = useLegalHoldOps();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<'file' | 'site'>(r.file_id ? 'file' : 'site');
  const fileHold = r.file_id ? holds.data?.find((h) => h.scope === 'file' && h.file_id === r.file_id) : undefined;
  const siteHold = holds.data?.find((h) => h.scope === 'site' && h.site_id === r.site_id);
  const chosen = scope === 'file' ? fileHold : siteHold;
  const held = !!fileHold || !!siteHold;
  const busy = place.isPending || release.isPending;
  const err = place.isError ? errText(place.error, t) : release.isError ? errText(release.error, t) : null;
  const done = (key: string) => { setOpen(false); toast(t(key)); };
  return (
    <>
      <Tip text={t(held ? 'lh.row_held' : 'lh.row_action')}>
        <button type="button" className="btn px-1.5 py-0.5" aria-label={t(held ? 'lh.row_held' : 'lh.row_action')} data-testid={`lh-row-action-${r.key}`} data-held={held ? '1' : '0'} onClick={() => setOpen(true)}>
          {held ? <Lock size={14} /> : <LockOpen size={14} />}
        </button>
      </Tip>
      <FormDialog open={open} onClose={() => setOpen(false)} title={chosen ? t('lh.release') : t('lh.place')} testid={`lh-row-dialog-${r.key}`} busy={busy} error={err}
        submitLabel={chosen ? t('lh.release') : t('lh.place_btn')}
        onSubmit={(reason) => (chosen
          ? release.mutate({ id: chosen.id, reason }, { onSuccess: () => done('lh.released') })
          : place.mutate({ scope, target_id: scope === 'file' ? r.file_id! : r.site_id, reason }, { onSuccess: () => done('lh.placed') }))}>
        <label className="block text-sm font-semibold">{t('lh.scope')}
          <Select className="input mt-1 block" data-testid="lh-row-scope" value={scope} title={t('lh.scope_hint')} onChange={(e) => setScope(e.target.value as 'file' | 'site')}>
            {r.file_id && <option value="file">{t('lh.scope_file')}: {r.doc_code}</option>}
            <option value="site">{t('lh.scope_site')}: {r.site_code}</option>
          </Select></label>
        <p className="mt-2 text-sm text-mute">{chosen ? t('lh.release_note') : t('lh.place_hint')}</p>
      </FormDialog>
    </>
  );
}
