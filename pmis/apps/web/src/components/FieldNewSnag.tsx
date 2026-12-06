import { Camera, Image as ImageIcon, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SnagSeverity, SnagType } from '@/api/qc';

export interface NewSnagInput {
  snag_type_id: string;
  scope: 'CW' | 'TE';
  title: string;
  description?: string;
  severity: string;
}

/**
 * Field mode (GAP2-11): the form that reports a new snag from the site. It is small on purpose (a phone, one hand, a weak signal) and works from the
 * lists kept on the device: the types and severities the screen read while it still had a connection. Queueing the report (with or without a photo)
 * is the caller's job; nothing here touches the network.
 */
export function FieldNewSnag({ types, severities, onQueue, onCancel }: {
  types: SnagType[];
  severities: SnagSeverity[];
  onQueue: (input: NewSnagInput, file?: File, inApp?: boolean) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const [typeId, setTypeId] = useState('');
  const [scope, setScope] = useState<'CW' | 'TE'>('CW');
  const [severity, setSeverity] = useState('');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<{ file: File; inApp: boolean } | null>(null);
  const type = types.find((x) => x.id === typeId) ?? null;
  // a type bound to one stream fixes the scope; a type for both lets the person choose
  const fixedScope = type?.stream ?? null;
  const ready = !!type && title.trim().length >= 3 && !!severity;
  const typeName = (x: SnagType) => (ar && x.name_ar) || x.name_en;
  const sevName = (x: SnagSeverity) => (ar && x.name_ar) || x.name_en;
  return (
    <div className="space-y-3 rounded-xl border border-line bg-card2 p-3" data-testid="field-new-snag-panel">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t('field.new_snag')}</h3>
        <button type="button" className="btn px-2 py-1" data-testid="field-ns-cancel" aria-label={t('common.cancel')} onClick={onCancel}><X size={14} aria-hidden /></button>
      </div>
      <label className="block text-sm">{t('field.ns_type')}
        <select className="input mt-1" data-testid="field-ns-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
          <option value="">{t('field.ns_choose')}</option>
          {types.map((x) => <option key={x.id} value={x.id}>{typeName(x)}</option>)}
        </select>
      </label>
      {type && (
        fixedScope
          ? <p className="text-sm text-mute" data-testid="field-ns-scope-fixed">{t('field.ns_scope')}: {fixedScope}</p>
          : (
            <div className="flex items-center gap-2" data-testid="field-ns-scope">
              <span className="text-sm">{t('field.ns_scope')}</span>
              {(['CW', 'TE'] as const).map((s) => (
                <button key={s} type="button" className={`chip ${scope === s ? 'bg-accent text-white' : 'bg-card text-ink'}`} data-testid={`field-ns-scope-${s}`} aria-pressed={scope === s} onClick={() => setScope(s)}>{s}</button>
              ))}
            </div>
          )
      )}
      <label className="block text-sm">{t('field.ns_severity')}
        <select className="input mt-1" data-testid="field-ns-severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="">{t('field.ns_choose')}</option>
          {severities.map((x) => <option key={x.code} value={x.code}>{sevName(x)}</option>)}
        </select>
      </label>
      <label className="block text-sm">{t('field.ns_title')}
        <input className="input mt-1" data-testid="field-ns-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
      </label>
      <label className="block text-sm">{t('field.ns_note')}
        <textarea className="input mt-1" rows={2} data-testid="field-ns-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-mute">{t('field.ns_photo')}</span>
        <label className="btn cursor-pointer" data-testid="field-ns-take"><Camera size={14} aria-hidden />{t('field.take_photo')}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPhoto({ file: f, inApp: true }); }} /></label>
        <label className="btn cursor-pointer" data-testid="field-ns-gallery"><ImageIcon size={14} aria-hidden />{t('field.from_gallery')}
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPhoto({ file: f, inApp: false }); }} /></label>
        {photo && <span className="chip bg-card text-ink" data-testid="field-ns-photo-name">{photo.file.name}</span>}
      </div>
      <button
        type="button"
        className="btn btn-primary w-full"
        data-testid="field-ns-send"
        disabled={!ready}
        onClick={() => onQueue({ snag_type_id: typeId, scope: fixedScope ?? scope, title: title.trim(), ...(note.trim() ? { description: note.trim() } : {}), severity }, photo?.file, photo?.inApp)}
      >
        {t('field.ns_send')}
      </button>
    </div>
  );
}
