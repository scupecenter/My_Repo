import { Pin } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { usePinList } from '@/lib/pins';
import { recPinKey } from '@/lib/pinKeys';
import { PINNED_RECORDS_MAX, setRecordPinned, visitRecord, type RecRef } from '@/lib/recordMemory';

/** Item 5: records the visit (recent list, last seen state) and shows the pin button of a record page. */
export function RecordPin({ rec, signature }: { rec: RecRef; signature: string }) {
  const { t } = useTranslation();
  useEffect(() => { visitRecord(rec, signature); }, [rec.id, rec.code, rec.name, rec.path, signature]); // eslint-disable-line react-hooks/exhaustive-deps -- visit recorded per record identity fields and signature, not per object identity
  const { pins, setPins, ready, full: listFull } = usePinList();
  const key = recPinKey(rec.id);
  const on = pins.includes(key);
  const count = pins.filter((k) => k.startsWith('rec.site.')).length;
  const full = !on && (count >= PINNED_RECORDS_MAX || listFull);
  return (
    <button type="button" className="btn btn-sm" data-testid="record-pin" aria-pressed={on} disabled={full || !ready}
      title={full ? t('records.pin_full', { max: PINNED_RECORDS_MAX }) : undefined}
      onClick={() => { setRecordPinned(rec, signature, !on); setPins(on ? pins.filter((k) => k !== key) : [...pins, key]); }}>
      <Pin size={14} aria-hidden className={on ? 'fill-current text-accentText' : ''} />
      {t(on ? 'records.unpin' : 'records.pin')}
    </button>
  );
}
