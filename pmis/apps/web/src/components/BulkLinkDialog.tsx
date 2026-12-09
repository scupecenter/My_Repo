import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterLinkOptions, type RegisterLink } from '@/api/p4c';
import type { RegisterField } from '@/api/types';
import { fieldLabel } from './RegisterFields';

/**
 * LH-16: link or unlink many records at once. The link is one declared link field (Settings > Register links); the target comes from the same picker as the
 * record form (`link-options`); every record is saved through the same edit path as the drawer (If-Match, field rules, locks, the link's own check).
 * The preview says how many of the selected records can be changed before anything is saved.
 */
export function BulkLinkDialog({ open, registerKey, count, links, fields, canChange, onClose, onApply }: {
  open: boolean; registerKey: string; count: number; links: RegisterLink[]; fields: RegisterField[];
  canChange: (field: string) => number; onClose: () => void; onApply: (field: string, value: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const [field, setField] = useState('');
  const [mode, setMode] = useState<'link' | 'unlink'>('link');
  const [target, setTarget] = useState('');
  const usable = links.filter((l) => fields.some((f) => f.code === l.field && !f.read_only));
  const options = useRegisterLinkOptions(registerKey, field, null, open && !!field && mode === 'link');
  const ok = field ? canChange(field) : 0;
  const ready = !!field && ok > 0 && (mode === 'unlink' || !!target);
  const labelOf = (code: string) => { const f = fields.find((x) => x.code === code); return f ? fieldLabel(f, i18n.language) : code; };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="bulk-link-dialog" className="card fixed inset-x-0 top-1/4 z-[70] mx-auto w-[min(460px,92vw)] space-y-3 p-5">
          <Dialog.Title className="font-bold">{t('registers.bulk_link_title', { count })}</Dialog.Title>
          <Dialog.Description className="text-sm text-mute">{t('registers.bulk_link_hint')}</Dialog.Description>
          <label htmlFor="bulk-link-field" className="text-sm font-semibold">{t('registers.bulk_link_field')}</label>
          <select id="bulk-link-field" data-testid="bulk-link-field" className="input" value={field} onChange={(e) => { setField(e.target.value); setTarget(''); }}>
            <option value="">{t('registers.bulk_link_pick')}</option>
            {usable.map((l) => <option key={l.field} value={l.field}>{labelOf(l.field)}</option>)}
          </select>
          <div role="radiogroup" aria-label={t('registers.bulk_link_mode')} className="flex gap-4 text-sm">
            {(['link', 'unlink'] as const).map((m) => (
              <label key={m} className="flex items-center gap-2"><input type="radio" name="bulk-link-mode" data-testid={`bulk-link-mode-${m}`} checked={mode === m} onChange={() => setMode(m)} />{t(`registers.bulk_link_${m}`)}</label>
            ))}
          </div>
          {mode === 'link' && field && (
            <select data-testid="bulk-link-target" aria-label={t('registers.bulk_link_target')} className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{t('registers.bulk_link_target_pick')}</option>
              {(options.data ?? []).map((i) => <option key={i.entity_id} value={i.entity_id}>{i.label}</option>)}
            </select>
          )}
          {field && <p className="text-sm" data-testid="bulk-link-preview" role="status">{t('registers.bulk_link_preview', { ok, count, refused: count - ok })}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" data-testid="bulk-link-apply" disabled={!ready} onClick={() => ready && onApply(field, mode === 'link' ? target : null)}>{t(`registers.bulk_link_apply_${mode}`, { count: ok })}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
