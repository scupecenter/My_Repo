import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterLink } from '@/api/p4c';
import type { RegisterField } from '@/api/types';
import { fieldLabel } from './RegisterFields';
import { RecordLinkSelect } from './P4cPanels';
import { Select } from '@/components/ui/Select';

/** The one site every picked record belongs to, or null when they differ (then the picker lists every record the caller may link to). */
export function commonSiteId(records: { site_id?: string | null }[]): string | null {
  const ids = new Set(records.map((r) => r.site_id ?? ''));
  const only = ids.size === 1 ? [...ids][0] : '';
  return only ? only : null;
}

/**
 * L-A5: bulk linking. One declared link field (Settings > Register links) and one target record are set on every selected record, through the same
 * edit path as the bulk "Set a field" (If-Match, locks, field rules, the link's own checks), so a record that cannot take the link is refused and listed.
 * Nothing new is stored: a link is the value of the link field. Choosing "no record" clears the link on all of them.
 */
export function BulkLinkDialog({ open, registerKey, count, siteId, links, fields, onClose, onApply }: {
  open: boolean; registerKey: string; count: number; siteId: string | null; links: RegisterLink[]; fields: RegisterField[]; onClose: () => void; onApply: (field: string, value: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState('');
  const [value, setValue] = useState<string | null>(null);
  const link = links.find((l) => l.field === code);
  const label = (c: string) => { const f = fields.find((x) => x.code === c); return f ? fieldLabel(f, i18n.language) : c; };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="bulk-link-dialog" className="card fixed inset-x-0 top-1/4 z-[70] mx-auto w-[min(460px,92vw)] space-y-3 p-5">
          <Dialog.Title className="font-bold">{t('registers.bulk_link_title', { count })}</Dialog.Title>
          <Dialog.Description className="text-sm text-mute">{t('registers.bulk_link_hint')}</Dialog.Description>
          <label htmlFor="bulk-link-field" className="text-sm font-semibold">{t('registers.bulk_link_field')}</label>
          <Select id="bulk-link-field" data-testid="bulk-link-field" className="input" value={code} onChange={(e) => { setCode(e.target.value); setValue(null); }}>
            <option value="">{t('registers.bulk_set_pick')}</option>
            {links.map((l) => <option key={l.field} value={l.field}>{label(l.field)}</option>)}
          </Select>
          {link && (
            <RecordLinkSelect key={code} registerKey={registerKey} field={code} siteId={siteId} value={value} onChange={setValue} editable
              targetLabel={link.target_register || link.target_source || undefined} />
          )}
          {link?.same_site && siteId === null && <p className="text-sm text-mute" data-testid="bulk-link-sites">{t('registers.bulk_link_sites')}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" data-testid="bulk-link-apply" disabled={!link} onClick={() => link && onApply(link.field, value)}>{t('registers.bulk_set_apply', { count })}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
