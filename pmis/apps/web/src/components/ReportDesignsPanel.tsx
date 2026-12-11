import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useReportDesigns, useRemoveReportDesign, useSaveReportDesign, type ReportDesign } from '@/api/reports';
import { Tip } from './Tip';

export type DesignOptions = NonNullable<ReportDesign['options']>;

/**
 * Saved designs of a report (R3): the display, period, grouping, calculated columns and colour rules under a name, private or shared with everyone read only. A design
 * holds options, never figures: opening one fills the page in and the run reads under the reader's own access. Only the owner updates or removes a design.
 */
export function ReportDesignsPanel({ reportKey, current, onOpen }: { reportKey: string; current: () => DesignOptions; onOpen: (o: DesignOptions) => void }) {
  const { t } = useTranslation();
  const list = useReportDesigns(reportKey);
  const save = useSaveReportDesign();
  const remove = useRemoveReportDesign();
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const items = list.data?.items ?? [];
  return (
    <details className="card p-3 print:hidden" data-testid="rc-designs">
      <summary className="cursor-pointer font-semibold"><Tip text={t('reportCenter.des_hint')}><span>{t('reportCenter.des_title')}</span></Tip></summary>
      <ul className="mt-2 space-y-1 text-sm" data-testid="rc-design-list">
        {items.length === 0 && <li className="text-mute">{t('reportCenter.des_none')}</li>}
        {items.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2" data-testid={`rc-design-${d.id}`}>
            <span className="font-semibold">{d.name}</span>
            <span className="text-mute">{d.mine ? t('reportCenter.des_mine') : t('reportCenter.des_by', { name: d.owner_name ?? '' })}{d.shared ? ` · ${t('reportCenter.des_shared_tag')}` : ''}</span>
            <button type="button" className="btn" data-testid={`rc-design-open-${d.id}`} onClick={() => onOpen(d.options)}>{t('reportCenter.des_open')}</button>
            {d.mine && <button type="button" className="btn" data-testid={`rc-design-update-${d.id}`} disabled={save.isPending} onClick={() => save.mutate({ id: d.id, report_key: reportKey, name: d.name, options: current(), shared: d.shared })}>{t('reportCenter.des_update')}</button>}
            {d.mine && <button type="button" className="btn ms-auto px-1" aria-label={t('reportCenter.lay_remove')} data-testid={`rc-design-remove-${d.id}`} onClick={() => remove.mutate(d.id)}><Trash2 size={12} /></button>}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="text-sm">{t('reportCenter.des_name')}<input className="input block" maxLength={80} data-testid="rc-design-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid="rc-design-shared" checked={shared} onChange={(e) => setShared(e.target.checked)} />{t('reportCenter.des_shared')}</label>
        <button type="button" className="btn btn-primary" data-testid="rc-design-save" disabled={!name.trim() || !reportKey || save.isPending} onClick={() => save.mutate({ report_key: reportKey, name: name.trim(), options: current(), shared }, { onSuccess: () => { setName(''); setShared(false); } })}>{t('reportCenter.des_save')}</button>
      </div>
      {save.isError && <p className="text-lateInk" role="alert" data-testid="rc-design-error">{t('reportCenter.des_failed')}</p>}
    </details>
  );
}
